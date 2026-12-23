-- Xpress staff-assisted inventory. The physical branch owns the only on-hand count.
-- Keep xpress_stock outside the Data API's exposed schemas.
create schema xpress_stock;
revoke all on schema xpress_stock from public, anon, authenticated;
grant usage on schema xpress_stock to authenticated;

create table xpress_stock.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 100),
  mode text not null check (mode in ('shared','allocated')),
  active boolean not null default false
);
create table xpress_stock.members (
  shop_id uuid not null references xpress_stock.shops,
  staff_id uuid not null references auth.users(id) on delete cascade deferrable initially immediate,
  duty text not null check (duty in ('xpress','merchant','till')),
  primary key (staff_id, shop_id)
);
create index members_by_shop on xpress_stock.members(shop_id);
create table xpress_stock.items (
  shop_id uuid not null references xpress_stock.shops,
  sku text not null check (sku=btrim(sku) and length(sku) between 1 and 100),
  product_id text not null check (product_id=btrim(product_id) and length(product_id) between 1 and 200),
  variant text not null check (variant=btrim(variant) and length(variant) between 1 and 120),
  label text not null check (length(btrim(label)) between 1 and 150),
  on_hand integer not null default 0 check(on_hand between 0 and 1000000),
  version bigint not null default 0,
  counted_at timestamptz,
  enabled boolean not null default false,
  review boolean not null default false,
  primary key(shop_id,sku),
  unique(shop_id,product_id,variant)
);
create table xpress_stock.tickets (
  shop_id uuid not null references xpress_stock.shops,
  kind text not null check (kind in ('hold','sale','count')),
  ref text not null check(ref ~ '^[A-Za-z0-9][A-Za-z0-9_./:-]{0,79}$'),
  state text not null check(state in ('held','sold','cancelled','counted')),
  lines jsonb not null,
  opened_by uuid not null,
  opened_at timestamptz not null,
  expires_at timestamptz,
  closed_by uuid,
  closed_at timestamptz,
  primary key(shop_id,kind,ref),
  check ((kind='hold')=(expires_at is not null))
);
create index active_holds on xpress_stock.tickets(shop_id,expires_at) where state='held';
create index recent_tickets on xpress_stock.tickets(shop_id,opened_at desc);
create table xpress_stock.movements (
  shop_id uuid not null,
  sku text not null,
  version bigint not null,
  actor uuid not null,
  action text not null check (action in ('hold','sale','count','confirm','cancel')),
  ref text not null,
  quantity integer not null,
  before_qty integer not null,
  after_qty integer not null,
  occurred_at timestamptz not null,
  primary key(shop_id,sku,version),
  foreign key(shop_id,sku) references xpress_stock.items
);
create index movements_recent on xpress_stock.movements(shop_id,occurred_at desc);
alter table xpress_stock.shops enable row level security;
alter table xpress_stock.members enable row level security;
alter table xpress_stock.items enable row level security;
alter table xpress_stock.tickets enable row level security;
alter table xpress_stock.movements enable row level security;
-- No direct client table access. Functions below are the entire staff interface.
revoke all on all tables in schema xpress_stock from public, anon, authenticated;

-- Expiry is evaluated at read/write time. No scheduled job can delay release.
create function xpress_stock.reserved(p_shop uuid,p_sku text,p_at timestamptz)
returns integer language sql stable security invoker set search_path='' as $$
  select coalesce(sum((l->>'qty')::integer),0)::integer
    from xpress_stock.tickets t cross join lateral jsonb_array_elements(t.lines) l
   where t.shop_id=p_shop and t.state='held' and t.expires_at>p_at and l->>'sku'=p_sku
$$;

create function xpress_stock.snapshot()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare who uuid := auth.uid(); at_time timestamptz := statement_timestamp();
begin
  if who is null then raise exception 'SIGN_IN_REQUIRED'; end if;
  return jsonb_build_object('at',at_time,'shops',coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',s.id,'name',s.name,'mode',s.mode,'duty',m.duty,
      'items',coalesce((
        select jsonb_agg(jsonb_build_object(
         'sku',i.sku,'product',i.product_id,'variant',i.variant,'label',i.label,
         'qty',i.on_hand,'version',i.version,'counted',i.counted_at,
         'review',i.review,'fresh',coalesce(i.counted_at>at_time-interval '24 hours',false),
         'held',xpress_stock.reserved(s.id,i.sku,at_time)) order by i.label,i.sku)
        from xpress_stock.items i where i.shop_id=s.id and i.enabled
      ),'[]'::jsonb),
      'holds',coalesce((
        select jsonb_agg(jsonb_build_object('ref',t.ref,'lines',t.lines,'expires',t.expires_at)
                         order by t.expires_at) from xpress_stock.tickets t
         where t.shop_id=s.id and t.state='held' and t.expires_at>at_time
      ),'[]'::jsonb),
      'recent',coalesce((
        select jsonb_agg(row_to_json(logline) order by logline.at desc) from (
          select v.sku,v.action,v.ref,v.quantity as qty,v.after_qty as remaining,v.occurred_at as at
          from xpress_stock.movements v where v.shop_id=s.id order by v.occurred_at desc limit 20
        ) logline
      ),'[]'::jsonb)
    ) order by s.name,s.id) from xpress_stock.members m join xpress_stock.shops s on s.id=m.shop_id
    where m.staff_id=who and s.active
  ),'[]'::jsonb));
end $$;

-- All mutations for a physical shop take the same transaction-scoped row lock.
-- Different shops remain independent. Only one all-or-nothing ticket per reference.
create function xpress_stock.move(p_shop uuid,p_action text,p_ref text,p_lines jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  who uuid := auth.uid(); duty_name text; branch_mode text; k text; now_at timestamptz;
  ticket xpress_stock.tickets%rowtype; item xpress_stock.items%rowtype;
  entry jsonb; canonical jsonb; n integer; new_qty integer; locked_qty integer;
  shortage boolean := false; outcome text; deadline timestamptz; closing boolean; already boolean;
begin
  if who is null then raise exception 'SIGN_IN_REQUIRED'; end if;
  if current_setting('transaction_isolation')<>'read committed' then raise exception 'READ_COMMITTED_REQUIRED'; end if;
  if p_action is null or p_action not in ('hold','sale','count','confirm','cancel')
     or p_ref is null or p_ref !~ '^[A-Za-z0-9][A-Za-z0-9_./:-]{0,79}$'
     then raise exception 'INVALID_REQUEST'; end if;
  select m.duty,s.mode into duty_name,branch_mode
    from xpress_stock.members m join xpress_stock.shops s on s.id=m.shop_id
    where m.staff_id=who and m.shop_id=p_shop and s.active
    for update of s for share of m;
  if not found then raise exception 'NO_STOCK_ACCESS'; end if;
  if (p_action in ('hold','confirm','cancel') and duty_name<>'xpress')
     or (p_action='sale' and branch_mode='allocated') then raise exception 'ACTION_NOT_ALLOWED'; end if;
  closing := p_action in ('confirm','cancel');
  k := case when closing then 'hold' else p_action end;
  select * into ticket from xpress_stock.tickets where shop_id=p_shop and kind=k and ref=p_ref;
  already := found;
  if closing then
    if p_lines is distinct from '[]'::jsonb then raise exception 'INVALID_LINES'; end if;
    if not already then raise exception 'UNKNOWN_HOLD'; end if;
    canonical := ticket.lines;
  else
    if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'INVALID_LINES'; end if;
    if jsonb_array_length(p_lines) not between 1 and 100 then raise exception 'INVALID_LINES'; end if;
    for entry in select value from jsonb_array_elements(p_lines) loop
      if jsonb_typeof(entry) is distinct from 'object' or jsonb_typeof(entry->'sku') is distinct from 'string'
         or length(entry->>'sku') not between 1 and 100
         or jsonb_typeof(entry->'qty') is distinct from 'number' or (entry->>'qty') !~ '^[0-9]{1,7}$'
         then raise exception 'INVALID_LINES'; end if;
      if (entry->>'qty')::int>1000000 or (k<>'count' and (entry->>'qty')::int=0)
         then raise exception 'INVALID_LINES'; end if;
      if k='count' and (jsonb_typeof(entry->'version') is distinct from 'number'
         or (entry->>'version') !~ '^[0-9]{1,16}$') then raise exception 'VERSION_REQUIRED'; end if;
      if (entry - (case when k='count' then array['sku','qty','version'] else array['sku','qty'] end)) <> '{}'::jsonb
         then raise exception 'INVALID_LINES'; end if;
    end loop;
    select jsonb_agg(l order by l->>'sku'),count(distinct l->>'sku') into canonical,n
      from jsonb_array_elements(p_lines) l;
    if n<>jsonb_array_length(p_lines) then raise exception 'DUPLICATE_SKU'; end if;
    if already and (ticket.lines<>canonical or (k='sale' and ticket.opened_by<>who)) then
      raise exception 'REFERENCE_CONFLICT'; end if;
  end if;
  if already and (not closing or ticket.state<>'held') then
    if closing and ((p_action='confirm' and ticket.state<>'sold') or
                    (p_action='cancel' and ticket.state<>'cancelled')) then raise exception 'HOLD_CLOSED'; end if;
    outcome := case when ticket.state='held' and ticket.expires_at<=clock_timestamp()
                    then 'expired' else ticket.state end;
    return jsonb_build_object('state',outcome,'ref',p_ref,'repeat',true,'expires',ticket.expires_at);
  end if;
  -- Lock before sampling time. A waiting transaction may cross a hold deadline.
  perform 1 from xpress_stock.items i where i.shop_id=p_shop and i.sku in
      (select l->>'sku' from jsonb_array_elements(canonical) l) order by i.sku for update;
  now_at := clock_timestamp();
  if closing and ticket.expires_at<=now_at then raise exception 'HOLD_EXPIRED'; end if;
  outcome := case p_action when 'hold' then 'held' when 'count' then 'counted'
              when 'cancel' then 'cancelled' else 'sold' end;
  if p_action='hold' then deadline:=now_at+interval '15 minutes'; end if;
  for entry in select value from jsonb_array_elements(canonical) loop
    select * into item from xpress_stock.items where shop_id=p_shop and sku=entry->>'sku';
    if not found or (not item.enabled and p_action<>'cancel') then raise exception 'UNKNOWN_SKU'; end if;
    n := (entry->>'qty')::integer;
    locked_qty := xpress_stock.reserved(p_shop,item.sku,now_at);
    new_qty := item.on_hand;
    if p_action='count' then
      if item.version<>(entry->>'version')::bigint then raise exception 'STALE_COUNT'; end if;
      if n<locked_qty then shortage:=true; end if;
      new_qty := n;
    elsif item.review and p_action<>'cancel' then raise exception 'RECOUNT_REQUIRED';
    elsif p_action in ('hold','sale') then
      if p_action='hold' and (item.counted_at is null or item.counted_at<=now_at-interval '24 hours')
          then raise exception 'COUNT_REQUIRED'; end if;
      if n>item.on_hand-locked_qty then raise exception 'INSUFFICIENT_STOCK'; end if;
      if p_action='sale' then new_qty:=new_qty-n; end if;
    elsif p_action='confirm' then
      if locked_qty>item.on_hand or locked_qty<n then raise exception 'RECOUNT_REQUIRED'; end if;
      new_qty:=new_qty-n;
    end if;
    update xpress_stock.items set on_hand=new_qty,version=version+1,
      review=case when p_action='count' then n<locked_qty else review end,
      counted_at=case when p_action='count' then now_at else counted_at end
      where shop_id=p_shop and sku=item.sku;
    insert into xpress_stock.movements values
      (p_shop,item.sku,item.version+1,who,p_action,p_ref,n,item.on_hand,new_qty,now_at);
  end loop;
  if closing then
    update xpress_stock.tickets set state=outcome, closed_by=who, closed_at=now_at
      where shop_id=p_shop and kind=k and ref=p_ref;
  else
    insert into xpress_stock.tickets(shop_id,kind,ref,state,lines,opened_by,opened_at,expires_at)
      values (p_shop,k,p_ref,outcome,canonical,who,now_at,deadline);
  end if;
  return jsonb_build_object('state',outcome,'ref',p_ref,'repeat',false,'review',shortage,'expires',deadline);
end $$;

create function public.xp_stock_read()
returns jsonb language sql stable security invoker set search_path='' as $$
  select xpress_stock.snapshot()
$$;
create function public.xp_stock_move(p_shop uuid,p_action text,p_ref text,p_lines jsonb default '[]'::jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select xpress_stock.move(p_shop,p_action,p_ref,p_lines)
$$;
revoke execute on all functions in schema xpress_stock from public,anon,authenticated;
revoke execute on function public.xp_stock_read(), public.xp_stock_move(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function xpress_stock.snapshot(), xpress_stock.move(uuid,text,text,jsonb),
  public.xp_stock_read(), public.xp_stock_move(uuid,text,text,jsonb) to authenticated;
