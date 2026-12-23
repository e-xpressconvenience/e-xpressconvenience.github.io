CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN; CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$; GRANT USAGE ON SCHEMA auth TO authenticated,anon,service_role; CREATE SCHEMA xpress_stock; REVOKE ALL ON SCHEMA xpress_stock FROM PUBLIC; GRANT USAGE ON SCHEMA xpress_stock TO authenticated;
CREATE TABLE xpress_stock.shops (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "mode" text NOT NULL,
  "active" boolean DEFAULT false NOT NULL
); ALTER TABLE xpress_stock.shops ENABLE ROW LEVEL SECURITY; REVOKE ALL ON xpress_stock.shops FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE xpress_stock.members (
  "shop_id" uuid NOT NULL,
  "staff_id" uuid NOT NULL,
  "duty" text NOT NULL
); ALTER TABLE xpress_stock.members ENABLE ROW LEVEL SECURITY; REVOKE ALL ON xpress_stock.members FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE xpress_stock.items (
  "shop_id" uuid NOT NULL,
  "sku" text NOT NULL,
  "product_id" text NOT NULL,
  "variant" text NOT NULL,
  "label" text NOT NULL,
  "on_hand" integer DEFAULT 0 NOT NULL,
  "version" bigint DEFAULT 0 NOT NULL,
  "counted_at" timestamp with time zone,
  "enabled" boolean DEFAULT false NOT NULL,
  "review" boolean DEFAULT false NOT NULL
); ALTER TABLE xpress_stock.items ENABLE ROW LEVEL SECURITY; REVOKE ALL ON xpress_stock.items FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE xpress_stock.tickets (
  "shop_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "ref" text NOT NULL,
  "state" text NOT NULL,
  "lines" jsonb NOT NULL,
  "opened_by" uuid NOT NULL,
  "opened_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone,
  "closed_by" uuid,
  "closed_at" timestamp with time zone
); ALTER TABLE xpress_stock.tickets ENABLE ROW LEVEL SECURITY; REVOKE ALL ON xpress_stock.tickets FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE xpress_stock.movements (
  "shop_id" uuid NOT NULL,
  "sku" text NOT NULL,
  "version" bigint NOT NULL,
  "actor" uuid NOT NULL,
  "action" text NOT NULL,
  "ref" text NOT NULL,
  "quantity" integer NOT NULL,
  "before_qty" integer NOT NULL,
  "after_qty" integer NOT NULL,
  "occurred_at" timestamp with time zone NOT NULL
); ALTER TABLE xpress_stock.movements ENABLE ROW LEVEL SECURITY; REVOKE ALL ON xpress_stock.movements FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE xpress_stock.items ADD CONSTRAINT items_label_check CHECK (((length(btrim(label)) >= 1) AND (length(btrim(label)) <= 150)));
ALTER TABLE xpress_stock.items ADD CONSTRAINT items_on_hand_check CHECK (((on_hand >= 0) AND (on_hand <= 1000000)));
ALTER TABLE xpress_stock.items ADD CONSTRAINT items_pkey PRIMARY KEY (shop_id, sku);
ALTER TABLE xpress_stock.items ADD CONSTRAINT items_product_id_check CHECK (((product_id = btrim(product_id)) AND ((length(product_id) >= 1) AND (length(product_id) <= 200))));
ALTER TABLE xpress_stock.items ADD CONSTRAINT items_shop_id_product_id_variant_key UNIQUE (shop_id, product_id, variant);
ALTER TABLE xpress_stock.items ADD CONSTRAINT items_sku_check CHECK (((sku = btrim(sku)) AND ((length(sku) >= 1) AND (length(sku) <= 100))));
ALTER TABLE xpress_stock.items ADD CONSTRAINT items_variant_check CHECK (((variant = btrim(variant)) AND ((length(variant) >= 1) AND (length(variant) <= 120))));
ALTER TABLE xpress_stock.members ADD CONSTRAINT members_duty_check CHECK ((duty = ANY (ARRAY['xpress'::text, 'merchant'::text, 'till'::text])));
ALTER TABLE xpress_stock.members ADD CONSTRAINT members_pkey PRIMARY KEY (staff_id, shop_id);
ALTER TABLE xpress_stock.movements ADD CONSTRAINT movements_action_check CHECK ((action = ANY (ARRAY['hold'::text, 'sale'::text, 'count'::text, 'confirm'::text, 'cancel'::text])));
ALTER TABLE xpress_stock.movements ADD CONSTRAINT movements_pkey PRIMARY KEY (shop_id, sku, version);
ALTER TABLE xpress_stock.shops ADD CONSTRAINT shops_mode_check CHECK ((mode = ANY (ARRAY['shared'::text, 'allocated'::text])));
ALTER TABLE xpress_stock.shops ADD CONSTRAINT shops_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 100)));
ALTER TABLE xpress_stock.shops ADD CONSTRAINT shops_pkey PRIMARY KEY (id);
ALTER TABLE xpress_stock.tickets ADD CONSTRAINT tickets_check CHECK (((kind = 'hold'::text) = (expires_at IS NOT NULL)));
ALTER TABLE xpress_stock.tickets ADD CONSTRAINT tickets_kind_check CHECK ((kind = ANY (ARRAY['hold'::text, 'sale'::text, 'count'::text])));
ALTER TABLE xpress_stock.tickets ADD CONSTRAINT tickets_pkey PRIMARY KEY (shop_id, kind, ref);
ALTER TABLE xpress_stock.tickets ADD CONSTRAINT tickets_ref_check CHECK ((ref ~ '^[A-Za-z0-9][A-Za-z0-9_./:-]{0,79}$'::text));
ALTER TABLE xpress_stock.tickets ADD CONSTRAINT tickets_state_check CHECK ((state = ANY (ARRAY['held'::text, 'sold'::text, 'cancelled'::text, 'counted'::text])));
ALTER TABLE xpress_stock.items ADD CONSTRAINT items_shop_id_fkey FOREIGN KEY (shop_id) REFERENCES xpress_stock.shops(id);
ALTER TABLE xpress_stock.members ADD CONSTRAINT members_shop_id_fkey FOREIGN KEY (shop_id) REFERENCES xpress_stock.shops(id);
ALTER TABLE xpress_stock.members ADD CONSTRAINT members_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES auth.users(id) ON DELETE CASCADE DEFERRABLE;
ALTER TABLE xpress_stock.movements ADD CONSTRAINT movements_shop_id_sku_fkey FOREIGN KEY (shop_id, sku) REFERENCES xpress_stock.items(shop_id, sku);
ALTER TABLE xpress_stock.tickets ADD CONSTRAINT tickets_shop_id_fkey FOREIGN KEY (shop_id) REFERENCES xpress_stock.shops(id);
CREATE INDEX members_by_shop ON xpress_stock.members USING btree (shop_id);
CREATE INDEX active_holds ON xpress_stock.tickets USING btree (shop_id, expires_at) WHERE (state = 'held'::text);
CREATE INDEX recent_tickets ON xpress_stock.tickets USING btree (shop_id, opened_at DESC);
CREATE INDEX movements_recent ON xpress_stock.movements USING btree (shop_id, occurred_at DESC);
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
end $function$
;
CREATE OR REPLACE FUNCTION xpress_stock.reserved(p_shop uuid, p_sku text, p_at timestamp with time zone)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(sum((l->>'qty')::integer),0)::integer
    from xpress_stock.tickets t cross join lateral jsonb_array_elements(t.lines) l
   where t.shop_id=p_shop and t.state='held' and t.expires_at>p_at and l->>'sku'=p_sku
$function$
;
CREATE OR REPLACE FUNCTION xpress_stock.snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;
CREATE OR REPLACE FUNCTION public.xp_stock_move(p_shop uuid, p_action text, p_ref text, p_lines jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  select xpress_stock.move(p_shop,p_action,p_ref,p_lines)
$function$
;
CREATE OR REPLACE FUNCTION public.xp_stock_read()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select xpress_stock.snapshot()
$function$
;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA xpress_stock FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION xpress_stock.move(uuid,text,text,jsonb), xpress_stock.snapshot() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.xp_stock_move(uuid,text,text,jsonb), public.xp_stock_read() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.xp_stock_move(uuid,text,text,jsonb), public.xp_stock_read() TO authenticated,service_role;

