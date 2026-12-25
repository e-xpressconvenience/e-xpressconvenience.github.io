-- Account quotes are separate from paid orders and legacy courier bookings.
create table xp_portal.quotes (
 ref uuid primary key, buyer uuid not null references auth.users(id),
 created timestamptz not null default clock_timestamp(), changed timestamptz not null default clock_timestamp(),
 items jsonb not null, area text not null, preference text not null,
 state text not null default 'requested', fee integer check(fee between 0 and 10000000),
 arrival text, total bigint, deadline timestamptz
);
create index quotes_buyer on xp_portal.quotes(buyer,created desc);
create table xp_portal.parcels (
 ref uuid references xp_portal.quotes, branch uuid references xpress_stock.shops,
 lines jsonb not null, state text not null default 'pending',
 primary key(ref,branch)
);
create index parcels_branch on xp_portal.parcels(branch);
create table xp_portal.quote_history (
 ref uuid references xp_portal.quotes, actor uuid not null, at_time timestamptz not null default clock_timestamp(),
 action text not null, before_state text, after_state text, branch uuid, reason text
);
alter table xp_portal.quotes enable row level security;
alter table xp_portal.parcels enable row level security;
alter table xp_portal.quote_history enable row level security;
revoke all on xp_portal.quotes,xp_portal.parcels,xp_portal.quote_history from public,anon,authenticated;

create table xp_portal.pilot_limits (
 revision bigint generated always as identity primary key,
 actor uuid not null, recorded timestamptz not null default clock_timestamp(),
 customer_minor int not null check(customer_minor between 1 and 30000),
 exposure_minor bigint not null check(exposure_minor between customer_minor and 999999999),
 daily int not null check(daily between 1 and 10000), reason text not null
);
alter table xp_portal.pilot_limits enable row level security;
revoke all on xp_portal.pilot_limits from public,anon,authenticated;
create function public.xp_quotes(op text, d jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 who uuid:=auth.uid(); boss boolean; k uuid; q xp_portal.quotes; part xp_portal.parcels;
 oldstate text; line jsonb; chosen record; b uuid; snapshot jsonb; amount bigint:=0;
 outcome jsonb; until_at timestamptz; reason text:=left(btrim(d->>'reason'),180);
begin
 select p.role='admin' into boss from public.profiles p join auth.users u on p.id=u.id
 where p.id=who and u.email_confirmed_at is not null;
 if not found or boss is null then raise exception 'VERIFY_EMAIL'; end if;
 if op='limits' and boss and coalesce(length(reason),0)>0 then
  insert into xp_portal.pilot_limits(actor,customer_minor,exposure_minor,daily,reason)
    values(who,(d->>'customer_minor')::int,(d->>'exposure_minor')::bigint,(d->>'daily')::int,reason);
  return '{"saved":true}';
 end if;
 if op='list' then
  return jsonb_build_object('admin',boss,
    'limits',case when boss then (select to_jsonb(z)-'actor' from xp_portal.pilot_limits z order by revision desc limit 1) end,
    'branches',case when boss then (select count(*) from xpress_stock.shops where active) end,
    'offers',case when boss then (select count(*) from xpress_stock.items i join xpress_stock.shops s on s.id=i.shop_id and s.active join xp_portal.prices p on p.shop=s.id and p.sku=i.sku join xp_portal.terms t on t.shop=s.id where i.enabled and not i.review and i.counted_at>now()-interval '24 hours' and i.on_hand>xpress_stock.reserved(s.id,i.sku,now())) end,
    'open',exists(select from public.profiles p join auth.users u on u.id=p.id where p.role='admin' and u.email_confirmed_at is not null),'quotes',(
   select coalesce(jsonb_agg(v.entry order by v.created desc),'[]') from (
    select a.created,jsonb_build_object('ref',a.ref,'created',a.created,'changed',a.changed,'mine',a.buyer=who,
    'state',case when a.state in ('held','accepted') and a.deadline<=now() then 'expired' else a.state end,
    'items',a.items,'area',a.area,'preference',a.preference,'fee',a.fee,'total',a.total,'arrival',a.arrival,'deadline',a.deadline,
    'breakdown',(select jsonb_agg(l-array['sku','bps']) from xp_portal.parcels p cross join lateral jsonb_array_elements(p.lines) l where p.ref=a.ref),
    'parcels',case when boss then (select jsonb_agg(jsonb_build_object('shop',s.name,'state',p.state,'lines',p.lines))
       from xp_portal.parcels p join xpress_stock.shops s on s.id=p.branch where p.ref=a.ref) end,
    'events',(select jsonb_agg(jsonb_build_object('at',h.at_time,'action',h.action,'reason',h.reason) order by h.at_time) from xp_portal.quote_history h where h.ref=a.ref and (boss or h.action='cancel'))
    ) entry from xp_portal.quotes a where boss or a.buyer=who order by a.created desc limit 100
   ) v),'inbox',(
    select coalesce(jsonb_agg(v.entry),'[]') from (
      select jsonb_build_object('ref',p.ref,'branch',s.id,'shop',s.name,'state',p.state,'lines',
       (select jsonb_agg(l-array['bps','price']) from jsonb_array_elements(p.lines) l)) entry
      from xp_portal.parcels p join xp_portal.quotes a on a.ref=p.ref
      join xpress_stock.members m on m.shop_id=p.branch join xpress_stock.shops s on s.id=p.branch
      where m.staff_id=who and m.duty='merchant' and s.active and a.state='checking' and a.buyer<>who
      order by a.created limit 100
    ) v));
 end if;
 if d is null or octet_length(d::text)>48000 then raise exception 'INVALID_REQUEST'; end if;
 k:=(d->>'ref')::uuid;
 if k is null then raise exception 'INVALID_REQUEST'; end if;
 if op='request' then
   if not exists(select from public.profiles p join auth.users u on u.id=p.id where p.role='admin' and u.email_confirmed_at is not null) then raise exception 'OFFLINE'; end if;
   perform pg_advisory_xact_lock(hashtext('xpress-quotes'),hashtext(who::text));
   select * into q from xp_portal.quotes where ref=k;
   if found then
    if q.buyer=who and q.items=d->'items' and q.area=d->>'area' and q.preference=d->>'preference' then return jsonb_build_object('ref',k); end if;
    raise exception 'REFERENCE_CONFLICT';
   end if;
   if (select count(*) from xp_portal.quotes where buyer=who and created>now()-interval '1 hour')>=5 then raise exception 'TRY_LATER'; end if;
   if jsonb_typeof(d->'items') is distinct from 'array' or jsonb_array_length(d->'items') not between 1 and 50
     or coalesce(length(btrim(d->>'area')),0) not between 2 and 80 or coalesce(length(d->>'preference'),0) not between 1 and 180 then raise exception 'CHECK_BASKET'; end if;
   for line in select value from jsonb_array_elements(d->'items') loop
    if jsonb_typeof(line)<>'object' or line-array['id','name','variant','qty']<>'{}' or coalesce(line->>'qty','') !~ '^[1-9][0-9]?$'
      or coalesce(length(line->>'id'),0) not between 1 and 200 or coalesce(length(line->>'name'),0) not between 1 and 250
      or coalesce(length(line->>'variant'),0) not between 1 and 120 then raise exception 'CHECK_BASKET'; end if;
   end loop;
   if (select count(distinct (l->>'id',l->>'variant')) from jsonb_array_elements(d->'items') l)<>jsonb_array_length(d->'items') then raise exception 'CHECK_BASKET'; end if;
   insert into xp_portal.quotes(ref,buyer,items,area,preference) values(k,who,d->'items',d->>'area',d->>'preference');
 else
   select * into q from xp_portal.quotes where ref=k for update;
   if not found then raise exception 'UNAVAILABLE'; end if;
   oldstate:=q.state;
   if op='route' and boss and q.buyer<>who and q.state='requested' then
    if coalesce(d->>'fee','') !~ '^[0-9]{1,8}$' or coalesce(length(btrim(d->>'arrival')),0) not between 5 and 120 then raise exception 'CHECK_DELIVERY'; end if;
    for line in select value from jsonb_array_elements(q.items) loop
      select i.shop_id,i.sku,i.label,p.price,t.commission_bps into chosen
      from xpress_stock.items i join xpress_stock.shops s on s.id=i.shop_id and s.active
      join xpress_stock.members m on m.shop_id=s.id and m.staff_id=who and m.duty='xpress'
      join xp_portal.prices p on p.shop=s.id and p.sku=i.sku join xp_portal.terms t on t.shop=s.id
      where i.product_id=line->>'id' and i.variant=line->>'variant' and i.enabled and not i.review and i.counted_at>now()-interval '24 hours'
      and i.on_hand-xpress_stock.reserved(s.id,i.sku,clock_timestamp()) >= (line->>'qty')::int
      and exists(select from xpress_stock.members mm where mm.shop_id=s.id and mm.duty='merchant' and mm.staff_id<>q.buyer)
      order by p.price,s.id limit 1;
      if not found then raise exception 'NO_APPROVED_MATCH'; end if;
      snapshot:=jsonb_build_object('sku',chosen.sku,'name',chosen.label,'variant',line->>'variant','qty',(line->>'qty')::int,'price',chosen.price,'bps',chosen.commission_bps);
      amount:=amount+chosen.price::bigint*(line->>'qty')::int;
      insert into xp_portal.parcels values(k,chosen.shop_id,jsonb_build_array(snapshot),'pending')
       on conflict(ref,branch) do update set lines=xp_portal.parcels.lines||excluded.lines;
    end loop;
    update xp_portal.quotes set state='checking',fee=(d->>'fee')::int,total=amount+(d->>'fee')::int,arrival=d->>'arrival' where ref=k;
   elsif op in ('confirm','decline') and q.buyer<>who and q.state='checking' then
    b:=(d->>'branch')::uuid;
    perform 1 from xpress_stock.members m join xpress_stock.shops s on s.id=m.shop_id where s.active and m.staff_id=who and m.shop_id=b and m.duty='merchant' for share;
    if not found then raise exception 'UNAVAILABLE'; end if;
    update xp_portal.parcels set state=case when op='confirm' then 'confirmed' else 'declined' end where ref=k and branch=b and state='pending';
    if not found then raise exception 'UNAVAILABLE'; end if;
    if op='decline' then update xp_portal.quotes set state='unavailable' where ref=k;
    elsif not exists(select from xp_portal.parcels where ref=k and state<>'confirmed') then update xp_portal.quotes set state='confirmed' where ref=k; end if;
   elsif op='hold' and boss and q.buyer<>who and q.state='confirmed' then
    for part in select * from xp_portal.parcels where ref=k order by branch loop
      if exists(select from jsonb_array_elements(part.lines) l where not exists(select from xp_portal.prices p join xp_portal.terms t on t.shop=p.shop where p.shop=part.branch and p.sku=l->>'sku' and p.price=(l->>'price')::int and t.commission_bps=(l->>'bps')::int)) then raise exception 'PRICE_CHANGED'; end if;
      outcome:=xpress_stock.move(part.branch,'hold','Q-'||k,(select jsonb_agg(jsonb_build_object('sku',l->>'sku','qty',l->'qty')) from jsonb_array_elements(part.lines) l));
      if outcome->>'state'<>'held' or (outcome->>'repeat')::boolean then raise exception 'REFERENCE_CONFLICT'; end if;
      until_at:=least(until_at,(outcome->>'expires')::timestamptz);
    end loop;
    if until_at is null then raise exception 'UNAVAILABLE'; end if;
    update xp_portal.quotes set state='held',deadline=until_at where ref=k;
   elsif op='accept' and q.buyer=who and q.state='held' and q.deadline>clock_timestamp() and q.total=(d->>'total')::bigint then
    for part in select * from xp_portal.parcels where ref=k order by branch loop
     perform 1 from xpress_stock.tickets where shop_id=part.branch and ref='Q-'||k and kind='hold' and state='held' and expires_at>clock_timestamp() for update;
     if not found then raise exception 'HOLD_EXPIRED'; end if;
    end loop;
    update xp_portal.quotes set state='accepted' where ref=k;
   elsif op='cancel' and (boss or q.buyer=who) and q.state in ('requested','checking','confirmed','held','accepted') and coalesce(length(reason),0)>0 then
    update xp_portal.quotes set state='cancelled' where ref=k;
    if q.deadline is not null then
     for part in select * from xp_portal.parcels where ref=k order by branch loop
       perform 1 from xpress_stock.shops where id=part.branch for update;
       if exists(select from xpress_stock.tickets where shop_id=part.branch and ref='Q-'||k and kind='hold' and state='sold') then raise exception 'CONTACT_SUPPORT'; end if;
       update xpress_stock.tickets set state='cancelled',closed_by=who,closed_at=clock_timestamp() where shop_id=part.branch and ref='Q-'||k and kind='hold' and state='held';
     end loop;
    end if;
   else raise exception 'UNAVAILABLE'; end if;
   update xp_portal.quotes set changed=clock_timestamp() where ref=k;
 end if;
 insert into xp_portal.quote_history select k,who,clock_timestamp(),op,oldstate,state,b,reason from xp_portal.quotes where ref=k;
 return jsonb_build_object('ref',k);
end $$;
revoke all on function public.xp_quotes(text,jsonb) from public,anon,authenticated;
grant execute on function public.xp_quotes(text,jsonb) to authenticated;
-- Only the account quote workflow can release a pilot hold. No payment integration yet.
create function xp_portal.guard_quote() returns trigger language plpgsql set search_path='' as $$
begin
 if old.kind='hold' and old.ref ~ '^Q-[0-9a-f-]{36}$' and exists(select from xp_portal.quotes where 'Q-'||ref=old.ref)
 and (new.state<>'cancelled' or not exists(select from xp_portal.quotes where 'Q-'||ref=old.ref and state='cancelled')) then
  raise exception 'USE_QUOTE_INBOX';
 end if;
 return new;
end $$;
revoke all on function xp_portal.guard_quote() from public,anon,authenticated;
create trigger quote_close before update of state on xpress_stock.tickets for each row execute function xp_portal.guard_quote();
