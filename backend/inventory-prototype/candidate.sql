-- Candidate only. Do not run on production before review.
-- Restrict till accounts to sale, bind count retries to the original operator,
-- and keep reservation expiry consistent on close and subsequent retries.
CREATE OR REPLACE FUNCTION xpress_stock.move(p_shop uuid, p_action text, p_ref text, p_lines jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
     or (p_action='sale' and branch_mode='allocated')
     or (p_action='count' and duty_name='till') then raise exception 'ACTION_NOT_ALLOWED'; end if;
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
    if already and (ticket.lines<>canonical or (k in ('sale','count') and ticket.opened_by<>who)) then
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
  if closing then deadline := ticket.expires_at; end if;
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
end $function$
;

