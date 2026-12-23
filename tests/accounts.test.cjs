// Local PostgreSQL integration suite. Never target a hosted database.
// Run with pg available to Node and PG* pointing at a disposable loopback cluster.
const assert = require('node:assert/strict');
const {Pool,Client} = require('pg');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname,'../supabase/migrations');
const migration=fs.readFileSync(path.join(dir,fs.readdirSync(dir).find(f=>f.endsWith('_xpress_shared_inventory.sql'))),'utf8');
const [branch,branchB,owner,shop,till,other] = Array.from({length:6},()=>randomUUID());
const database = 'portaltest_'+randomUUID().replaceAll('-','');
const root = new Client({host:'127.0.0.1',database:'postgres'});
const pool = new Pool({host:'127.0.0.1',database,max:20});
let passed=0;
const ok = message=>console.log('ok',++passed,message);
async function as(user,query,params=[],role='authenticated') {
  const c=await pool.connect();
  try {
    await c.query('begin');
    await c.query('set local role '+role);
    await c.query("select set_config('request.jwt.claim.sub',$1,true)",[user]);
    const r=await c.query(query,params);
    await c.query('commit');
    return r.rows[0]?.result;
  } catch(e) {await c.query('rollback');throw e} finally {c.release()}
}

const portal=(id,action='home',data={})=>as(id,'select public.xp_account($1,$2::jsonb) result',[action,JSON.stringify(data)]);
const sql=fs.readFileSync(path.join(dir,fs.readdirSync(dir).find(f=>f.endsWith('_xpress_individual_accounts.sql'))),'utf8');
const alice=shop,bob=other,rider=till,buyer=randomUUID(),unverified=randomUUID();
async function suite(){
  await pool.query(`do $$ begin
    if not exists(select from pg_roles where rolname='anon') then create role anon nologin; end if;
    if not exists(select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  end $$;
  create schema auth;
  create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,confirmation_sent_at timestamptz,email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth to authenticated;
  create table public.profiles(id uuid primary key references auth.users,full_name text,phone text,role text default 'customer');
  create table public.rider_profiles(user_id uuid primary key references profiles,vehicle_type text,availability text,current_lat float8,current_lng float8);
  create table public.orders(id uuid primary key default gen_random_uuid(),order_number bigint,customer_id uuid,status text,assigned_rider_id uuid,created_at timestamptz default now(),delivery_fee numeric);
  create function public.is_admin() returns boolean language sql stable security definer set search_path='' as $$
   select exists(select from public.profiles where id=auth.uid() and role='admin')
  $$;
  revoke execute on function public.is_admin() from public,authenticated,anon;
  create function public.get_nearby_delivery_requests(numeric) returns int language sql as $$ select 0 $$;
  grant all on all tables in schema public to authenticated;
  alter table profiles enable row level security;
  alter table rider_profiles enable row level security;
  alter table orders enable row level security;
  create policy selfread on profiles for select to authenticated using(id=auth.uid());`);
  await pool.query(migration);
  await pool.query(sql);
  await pool.query(`create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
  insert into xp_portal.owner_reservation(email) values('owner@example.test');`);
  for(const [id,kind] of [[owner,'admin'],[alice,'merchant'],[bob,'merchant'],[buyer,'admin'],[rider,'rider'],[unverified,'customer']]){
    await pool.query("insert into auth.users values($1,$2,$3,now(),case when $4 then now() end)",[id,id===owner?'owner@example.test':id+'@example.test',JSON.stringify({full_name:'Sample',role:'admin',requested_role:kind,shop_name:'Shared name'}),id!==unverified]);
  }
  await assert.rejects(portal(unverified),/VERIFY_EMAIL/);
  await assert.rejects(as(buyer,"select public.xp_account() result",[],'anon'),/permission denied/);
  await assert.rejects(as(buyer,"update profiles set role='admin' where id=auth.uid()"),/permission denied/);
  assert.equal((await portal(buyer)).role,'customer');
  assert.equal((await portal(rider)).role,'customer');
  assert.equal((await portal(alice)).role,'customer');
  assert.equal((await portal(owner)).role,'admin');
  assert.equal(await as(owner,'select public.is_admin() result'),true);
  assert.equal(await as(buyer,'select public.is_admin() result'),false);
  ok('Only verified owner can claim. Signup roles are applications');
  await assert.rejects(portal(buyer,'staff'),/ADMIN_REQUIRED/);
  await assert.rejects(portal(buyer,'approve',{user:buyer}),/ADMIN_REQUIRED/);
  await assert.rejects(portal(alice,'branch',{name:'Unapproved',mode:'shared'}),/ADMIN_REQUIRED/);
  const a=(await portal(owner,'branch',{name:'A',mode:'shared'})).branch;
  const b=(await portal(owner,'branch',{name:'B',mode:'shared'})).branch;
  await portal(owner,'approve',{user:alice,kind:'merchant',branch:a});
  await portal(owner,'approve',{user:bob,kind:'merchant',branch:b});
  assert.deepEqual((await portal(alice)).shops.map(x=>x.id),[a]);
  assert.deepEqual((await portal(bob)).shops.map(x=>x.id),[b]);
  assert.equal((await portal(owner)).shops.length,2);
  assert.equal((await portal(buyer)).shops.length,0);
  ok('Merchants see their own branch only. Admin sees both');
  await portal(owner,'terms',{branch:a,bps:1000});
  await portal(owner,'item',{branch:a,sku:'A',product:'ginger',variant:'standard',label:'Ginger',price:800});
  await assert.rejects(portal(owner,'item',{branch:a,sku:'A',product:'different',variant:'standard',label:'Other',price:800}),/SKU_ALREADY_LINKED/);
  const move=(account,action,ref,lines=[])=>as(account,'select public.xp_stock_move($1,$2,$3,$4::jsonb) result',[a,action,ref,JSON.stringify(lines)]);
  await move(alice,'count','first',[{sku:'A',qty:4,version:0}]);
  await assert.rejects(move(bob,'sale','B1',[{sku:'A',qty:1}]),/NO_STOCK_ACCESS/);
  await move(owner,'hold','O1',[{sku:'A',qty:2}]);await move(owner,'confirm','O1');await move(owner,'confirm','O1');
  await move(alice,'sale','R1',[{sku:'A',qty:1}]);
  const sales=(await portal(alice)).shops[0].sales;
  assert.equal(sales.length,2);assert.equal(sales.find(i=>i.kind==='confirm').fee,160);
  assert.equal(sales.find(i=>i.kind==='sale').fee,0);assert.equal((await portal(bob)).shops[0].sales.length,0);
  ok('Sales recorded once and attributed only to the right shop');
  await portal(owner,'approve',{user:rider,kind:'rider'});
  await pool.query("insert into orders(order_number,customer_id,status,assigned_rider_id) values(999,$1,'accepted',$2)",[buyer,rider]);
  assert.equal((await portal(rider)).assigned[0].order_number,999);
  assert.equal((await portal(alice)).orders.length,0);assert.equal((await portal(buyer)).orders.length,1);
  await assert.rejects(portal(owner,'revoke',{user:rider,kind:'rider'}),/ACTIVE_DELIVERY/);
  await pool.query("update orders set status='delivered'");
  await portal(owner,'revoke',{user:rider,kind:'rider'});
  assert.equal((await portal(rider)).role,'customer');
  await portal(owner,'revoke',{user:alice,kind:'merchant'});
  await assert.rejects(move(alice,'sale','R2',[{sku:'A',qty:1}]),/NO_STOCK_ACCESS/);
  ok('Customer and rider order ownership. Revocation removes staff abilities');
  const content={headline:'Sample',products:{ginger:{name:'Ginger',price:800}}};
  const live=()=>as(buyer,"select content as result from public.xp_storefront",[],'anon');
  await assert.rejects(portal(buyer,'editor'),/ADMIN_REQUIRED/);
  await assert.rejects(portal(owner,'save',{version:0,content:{secret:'x'}}),/INVALID_CONTENT/);
  const draft=await portal(owner,'save',{version:0,content});
  assert.deepEqual(await live(),{});
  await assert.rejects(portal(owner,'publish',{version:0}),/STALE_VERSION/);
  const published=await portal(owner,'publish',{version:draft.version});
  assert.deepEqual(await live(),content);
  const restored=await portal(owner,'restore',{id:draft.version,version:published.version});
  assert.equal(restored.live,published.version);
  assert.equal(restored.history.length,3);
  ok('Drafts private. Publish and restore verify revisions and admin role');
  await portal(buyer,'apply',{kind:'merchant',name:'New partner'});
  await portal(owner,'decline',{user:buyer,kind:'merchant'});
  assert.equal((await portal(buyer)).request.state,'declined');
  ok('Applications can be declined without blocking customer accounts');
}
(async()=>{
  await root.connect();
  try {
    await root.query('create database '+database);
    try {await suite()} finally {await pool.end();await root.query('drop database '+database)}
  } finally {await root.end()}
})().catch(e=>{console.error(e);process.exitCode=1});
