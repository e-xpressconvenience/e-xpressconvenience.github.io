-- Main website account integration. No seed identities or passwords.
-- Neither the browser nor signup metadata can assign privileges.
create schema xp_portal;
revoke all on schema xp_portal from public, anon, authenticated;
grant usage on schema xp_portal to authenticated;

create table xp_portal.owner_reservation (
  singleton boolean primary key default true check(singleton),
  email text unique not null check(email=lower(btrim(email)) and email like '%@%'),
  claimed_by uuid unique, claimed_at timestamptz
);
create table xp_portal.requests (
  user_id uuid primary key references auth.users on delete cascade,
  kind text not null check(kind in ('merchant','rider')),
  shop_name text,
  state text not null default 'pending' check(state in ('pending','approved','declined','revoked')),
  updated_at timestamptz not null default now(), decided_by uuid
);
create table xp_portal.activity (
  id bigint generated always as identity primary key, actor uuid not null, action text not null,
  person uuid, shop uuid, created_at timestamptz not null default now()
);
create table xp_portal.versions (
  id bigint generated always as identity primary key, actor uuid not null,
  content jsonb not null, published boolean not null default false,
  saved_at timestamptz not null default now()
);
create table public.xp_storefront (
  singleton boolean primary key default true check(singleton), content jsonb not null default '{}',
  revision bigint not null default 0
);
insert into public.xp_storefront(singleton) values(true);
alter table public.xp_storefront enable row level security;
revoke all on public.xp_storefront from public, anon, authenticated;
grant select on public.xp_storefront to anon,authenticated;
create policy storefront_published on public.xp_storefront for select to anon,authenticated using(true);

-- Agreed terms for reporting only. A missing price is never treated as a free sale.
create table xp_portal.terms (
  shop uuid primary key references xpress_stock.shops, commission_bps integer not null check(commission_bps between 0 and 10000)
);
create table xp_portal.prices (
  shop uuid not null, sku text not null, price integer not null check(price between 1 and 999999999),
  primary key(shop,sku), foreign key(shop,sku) references xpress_stock.items
);
create table xp_portal.sales (
  shop uuid not null, sku text not null, version bigint not null, kind text not null,
  reference text not null, qty integer not null, gross bigint, fee bigint, sold_at timestamptz not null,
  primary key(shop,sku,version), foreign key(shop,sku,version) references xpress_stock.movements
);
create index sales_by_shop_time on xp_portal.sales(shop,sold_at desc);
alter table xp_portal.owner_reservation enable row level security;
alter table xp_portal.requests enable row level security;
alter table xp_portal.activity enable row level security;
alter table xp_portal.versions enable row level security;
alter table xp_portal.terms enable row level security;
alter table xp_portal.prices enable row level security;
alter table xp_portal.sales enable row level security;
revoke all on all tables in schema xp_portal from public,anon,authenticated;

create function xp_portal.record_sale() returns trigger language plpgsql security invoker set search_path='' as $$
declare amount bigint; rate integer;
begin
  select price::bigint*new.quantity into amount from xp_portal.prices where shop=new.shop_id and sku=new.sku;
  select commission_bps into rate from xp_portal.terms where shop=new.shop_id;
  insert into xp_portal.sales values(new.shop_id,new.sku,new.version,new.action,new.ref,new.quantity,amount,
    case when new.action='sale' then 0 else round(amount::numeric*rate/10000)::bigint end,new.occurred_at);
  return new;
end $$;
create trigger xp_capture_sale after insert on xpress_stock.movements for each row
  when (new.action in ('confirm','sale')) execute function xp_portal.record_sale();

-- Retain customer registration. A metadata field is an application, never a grant.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path='' as $$
declare kind text:=new.raw_user_meta_data->>'requested_role';
begin
 insert into public.profiles(id,full_name,phone,role)
 values(new.id,nullif(left(btrim(new.raw_user_meta_data->>'full_name'),120),''),
        nullif(left(btrim(new.raw_user_meta_data->>'phone'),40),''),'customer') on conflict(id) do nothing;
 if kind in ('merchant','rider') then
    insert into xp_portal.requests(user_id,kind,shop_name)
    values(new.id,kind,left(btrim(new.raw_user_meta_data->>'shop_name'),100)) on conflict do nothing;
 end if;
 return new;
end $$;
revoke execute on function public.handle_new_user() from public,anon,authenticated;
revoke insert,update,delete,truncate,trigger,references on public.profiles from public,anon,authenticated;
grant update(full_name,phone) on public.profiles to authenticated;
drop policy if exists "profiles own update" on public.profiles;
create policy "profiles own update" on public.profiles for update to authenticated
 using(id=(select auth.uid())) with check(id=(select auth.uid()));
revoke insert,delete,truncate,trigger,references on public.rider_profiles from public,anon,authenticated;
drop policy if exists "riders own or admin" on public.rider_profiles;
create policy "approved riders view own record" on public.rider_profiles for select to authenticated
 using(user_id=(select auth.uid()) and exists(select from public.profiles p where p.id=(select auth.uid()) and p.role='rider'));
create policy "approved riders update own record" on public.rider_profiles for update to authenticated
 using(user_id=(select auth.uid()) and exists(select from public.profiles p where p.id=(select auth.uid()) and p.role='rider'))
 with check(user_id=(select auth.uid()));
revoke execute on function public.get_nearby_delivery_requests(numeric) from public,anon;
grant execute on function public.get_nearby_delivery_requests(numeric) to authenticated;
-- Existing RLS policies depend on this zero-argument check for the current session.
revoke execute on function public.is_admin() from public,anon;
grant execute on function public.is_admin() to authenticated;
-- Delivery updates already have an RPC and an admin policy. Keep ownership server-controlled.
drop policy if exists "customer/admin/assigned rider update orders" on public.orders;
drop policy if exists "customers create own orders" on public.orders;
create policy "new unassigned customer order" on public.orders for insert to authenticated
 with check(customer_id=(select auth.uid()) and assigned_rider_id is null and status='searching_rider');

create function xp_portal.site(p_action text, d jsonb, actor uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare rev bigint; doc jsonb; latest jsonb; line jsonb;
begin
  if p_action<>'editor' then
    perform 1 from public.xp_storefront for update;
  end if;
  select id,content into rev,latest from xp_portal.versions order by id desc limit 1;
  rev:=coalesce(rev,0);
  if p_action<>'editor' then
    if (d->>'version')::bigint is distinct from rev then raise exception 'STALE_VERSION'; end if;
    if p_action='restore' then
      select content into doc from xp_portal.versions where id=(d->>'id')::bigint;
      if not found then raise exception 'NO_VERSION'; end if;
    elsif p_action='publish' then
      doc:=latest;
    else
      doc:=d->'content';
    end if;
    if jsonb_typeof(doc) is distinct from 'object' or octet_length(doc::text)>200000
       or doc-array['headline','announcement','about','delivery','phone','products']<>'{}'::jsonb
       or jsonb_typeof(doc->'products') is distinct from 'object'
       or exists(select from jsonb_each(doc-'products') t where jsonb_typeof(t.value)<>'string' or length(t.value::text)>802)
       or (coalesce(doc->>'phone','')<>'' and doc->>'phone' !~ '^266[0-9]{8}$')
       then raise exception 'INVALID_CONTENT'; end if;
    for line in select value from jsonb_each(doc->'products') loop
      if jsonb_typeof(line)<>'object' or line-array['name','price']<>'{}'::jsonb
        or jsonb_typeof(line->'name') is distinct from 'string' or length(line->>'name') not between 1 and 140
        or line->>'name' ~ '[<>&"]' or jsonb_typeof(line->'price') is distinct from 'number'
        or line->>'price' !~ '^[1-9][0-9]{0,8}$' then raise exception 'INVALID_PRODUCT'; end if;
    end loop;
    insert into xp_portal.versions(actor,content,published) values(actor,doc,p_action='publish') returning id into rev;
    if p_action='publish' then update public.xp_storefront set content=doc,revision=rev; end if;
    latest:=doc;
  end if;
  return jsonb_build_object('version',rev,'content',coalesce(latest,'{}'::jsonb),
    'live',(select revision from public.xp_storefront),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by id desc) from
       (select id,published,saved_at from xp_portal.versions order by id desc limit 20) h),'[]'::jsonb));
end $$;

create function xp_portal.account(p_action text,d jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid(); mail text; name text; duty text; kind text;
  person uuid; branch uuid; code text; label text; decision text; shops jsonb; merchant boolean;
  application xp_portal.requests%rowtype; rec xpress_stock.items%rowtype;
begin
  if who is null then raise exception 'SIGN_IN_REQUIRED'; end if;
  select lower(u.email),p.role,p.full_name into mail,duty,name
    from auth.users u join public.profiles p on p.id=u.id
    where u.id=who and u.email_confirmed_at is not null and u.email is not null;
  if not found then raise exception 'VERIFY_EMAIL'; end if;
  if p_action='home' and duty='customer' then
    -- The owner address is provisioned privately once by the project owner.
    -- Automatic confirmations and client-provided email claims cannot claim the seat.
    update xp_portal.owner_reservation set claimed_by=who,claimed_at=clock_timestamp()
     where claimed_by is null and email=mail and exists(
       select from auth.users u where u.id=who and u.confirmation_sent_at is not null
        and u.email_confirmed_at>=u.confirmation_sent_at);
    if found then
      update public.profiles set role='admin' where id=who;
      delete from xp_portal.requests where user_id=who;
      insert into xpress_stock.members(shop_id,staff_id,duty)
        select id,who,'xpress' from xpress_stock.shops on conflict do nothing;
      insert into xp_portal.activity(actor,action) values(who,'owner_verified');
      duty:='admin';
    end if;
  end if;
  select exists(select from xpress_stock.members mem where staff_id=who and mem.duty in ('merchant','till')) into merchant;
  if p_action='apply' then
    kind:=d->>'kind'; label:=nullif(btrim(d->>'name'),'');
    if duty<>'customer' or merchant or kind is null or kind not in ('merchant','rider') or
       (kind='merchant' and (label is null or length(label)>100)) then raise exception 'INVALID_APPLICATION'; end if;
    insert into xp_portal.requests(user_id,kind,shop_name) values(who,kind,left(label,100))
    on conflict(user_id) do update set kind=excluded.kind,shop_name=excluded.shop_name,state='pending',
      updated_at=now(),decided_by=null where xp_portal.requests.state in ('declined','revoked');
    if not found then raise exception 'ALREADY_APPLIED'; end if;
    return jsonb_build_object('ok',true);
  elsif p_action='home' then
    select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'duty',m.duty,'mode',s.mode,
      'sales',coalesce((select jsonb_agg(to_jsonb(v) order by v.sold_at desc) from
       (select sku,reference,sale.kind,qty,gross,fee,sold_at from xp_portal.sales sale where shop=m.shop_id order by sold_at desc limit 30) v),'[]'::jsonb),
      'commission',t.commission_bps) order by s.name),'[]'::jsonb) into shops
    from xpress_stock.members m join xpress_stock.shops s on s.id=m.shop_id left join xp_portal.terms t on t.shop=s.id
    where m.staff_id=who and s.active;
    return jsonb_build_object('id',who,'email',mail,'name',name,'role',case when duty='admin' then 'admin'
     when duty='rider' then 'rider' when merchant then 'merchant' else 'customer' end,'shops',shops,
     'request',(select jsonb_build_object('kind',r.kind,'state',r.state,'name',r.shop_name) from xp_portal.requests r where user_id=who),
     'orders',coalesce((select jsonb_agg(to_jsonb(o) order by o.created_at desc) from
        (select order_number,status,created_at,delivery_fee from public.orders where customer_id=who order by created_at desc limit 15) o),'[]'::jsonb),
     'assigned',coalesce((select jsonb_agg(to_jsonb(o) order by o.created_at desc) from
        (select order_number,status,created_at from public.orders where duty='rider' and assigned_rider_id=who
          and status in ('accepted','picked_up','on_the_way') order by created_at desc limit 15) o),'[]'::jsonb));
  end if;
  if duty<>'admin' then raise exception 'ADMIN_REQUIRED'; end if;
  if p_action in ('editor','save','restore','publish') then return xp_portal.site(p_action,d,who); end if;
  if p_action='staff' then
    return jsonb_build_object('people',coalesce((select jsonb_agg(jsonb_build_object(
       'id',r.user_id,'name',p.full_name,'email',u.email,'state',r.state,'kind',r.kind,'shop',r.shop_name,
       'branch',(select s.name from xpress_stock.members m join xpress_stock.shops s on s.id=m.shop_id
           where m.staff_id=r.user_id order by s.name limit 1)) order by r.updated_at desc)
       from xp_portal.requests r join public.profiles p on p.id=r.user_id join auth.users u on u.id=r.user_id
       where u.email_confirmed_at is not null and p.role<>'admin'),'[]'::jsonb));
  end if;
  branch:=nullif(d->>'branch','')::uuid;
  if p_action='branch' then
    label:=btrim(d->>'name');
    if label is null or length(label) not between 1 and 100 or exists(select from xpress_stock.shops sh where lower(sh.name)=lower(label))
      then raise exception 'CHECK_BRANCH_NAME'; end if;
    insert into xpress_stock.shops(name,mode,active) values(label,d->>'mode',true) returning id into branch;
    insert into xpress_stock.members(shop_id,staff_id,duty) select branch,p.id,'xpress' from public.profiles p where p.role='admin';
  elsif p_action in ('approve','decline','revoke') then
    person:=(d->>'user')::uuid;
    select * into application from xp_portal.requests where user_id=person for update;
    if not found or who=person or not exists(select from public.profiles p join auth.users u on p.id=u.id
        where p.id=person and p.role<>'admin' and u.email_confirmed_at is not null)
      then raise exception 'INVALID_ACCOUNT'; end if;
    if application.state<>(case when p_action='revoke' then 'approved' else 'pending' end)
      or application.kind is distinct from d->>'kind' then raise exception 'REQUEST_CHANGED'; end if;
    if p_action='approve' then
      if application.kind='merchant' then
        if not exists(select from xpress_stock.shops s where s.id=branch and s.active) then raise exception 'CHOOSE_BRANCH'; end if;
        insert into xpress_stock.members(shop_id,staff_id,duty) values(branch,person,'merchant');
      else
        update public.profiles set role='rider' where id=person;
        insert into public.rider_profiles(user_id,vehicle_type,availability) values(person,'bicycle','offline')
        on conflict(user_id) do update set availability='offline',current_lat=null,current_lng=null;
      end if;
      decision:='approved';
    elsif p_action='revoke' then
      if application.kind='rider' then
        if exists(select from public.orders where assigned_rider_id=person and status in ('accepted','picked_up','on_the_way'))
           then raise exception 'ACTIVE_DELIVERY'; end if;
        update public.profiles set role='customer' where id=person and role='rider';
        update public.rider_profiles set availability='offline',current_lat=null,current_lng=null where user_id=person;
      else
        delete from xpress_stock.members mem where staff_id=person and mem.duty='merchant';
      end if;
      decision:='revoked';
    else decision:='declined'; end if;
    update xp_portal.requests set state=decision,updated_at=now(),decided_by=who where user_id=person;
  elsif p_action in ('item','terms') then
    perform 1 from xpress_stock.shops where id=branch and active for update;
    if not found then raise exception 'CHOOSE_BRANCH'; end if;
    if p_action='terms' then
      insert into xp_portal.terms values(branch,(d->>'bps')::int)
        on conflict(shop) do update set commission_bps=excluded.commission_bps;
    else
      code:=btrim(d->>'sku');
      select * into rec from xpress_stock.items where shop_id=branch and sku=code;
      if found and (rec.product_id is distinct from d->>'product' or rec.variant is distinct from d->>'variant')
         then raise exception 'SKU_ALREADY_LINKED'; end if;
      insert into xpress_stock.items(shop_id,sku,product_id,variant,label,enabled)
        values(branch,code,d->>'product',d->>'variant',d->>'label',true)
        on conflict(shop_id,sku) do update set label=excluded.label,enabled=true;
      insert into xp_portal.prices values(branch,code,(d->>'price')::int)
        on conflict(shop,sku) do update set price=excluded.price;
    end if;
  else raise exception 'UNKNOWN_ACTION'; end if;
  insert into xp_portal.activity(actor,action,person,shop) values(who,p_action,person,branch);
  return jsonb_build_object('ok',true,'branch',branch);
end $$;
create function public.xp_account(p_action text default 'home',p_data jsonb default '{}')
returns jsonb language sql volatile security invoker set search_path='' as $$
 select xp_portal.account(p_action,p_data)
$$;
revoke execute on all functions in schema xp_portal from public,anon,authenticated;
revoke execute on function public.xp_account(text,jsonb) from public,anon,authenticated;
grant execute on function xp_portal.account(text,jsonb),public.xp_account(text,jsonb) to authenticated;
