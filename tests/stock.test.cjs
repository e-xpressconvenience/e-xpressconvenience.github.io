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
const database = 'stocktest_'+randomUUID().replaceAll('-','');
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
const read=(user=owner)=>as(user,'select public.xp_stock_read() result');
const first=async()=> (await read()).shops.find(s=>s.id===branch);
const item=async(sku='A')=>(await first()).items.find(i=>i.sku===sku);
const move=(user,act,ref,lines=[],id=branch)=>as(user,
 'select public.xp_stock_move($1,$2,$3,$4::jsonb) result',[id,act,ref,JSON.stringify(lines)]);
const one=(qty=1,sku='A')=>[{sku,qty}];
async function count(qty,sku='A',user=shop) {
  return move(user,'count',randomUUID(),[{sku,qty,version:(await item(sku)).version}]);
}
async function suite(){
  // Roles are cluster-wide and supplied by Supabase in deployment.
  await pool.query(`do $$ begin
   if not exists(select from pg_roles where rolname='anon') then create role anon nologin; end if;
   if not exists(select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
   end $$;
   create schema auth;
   create table auth.users(id uuid primary key);
   create function auth.uid() returns uuid language sql stable as $$
     select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
   $$;`);
  await pool.query(migration);
  await pool.query(`insert into auth.users values ('${owner}'),('${shop}'),('${till}'),('${other}');
    insert into xpress_stock.shops values ('${branch}','Naleli','shared',true),('${branchB}','B','allocated',true);
    insert into xpress_stock.members values ('${branch}','${owner}','xpress'),('${branchB}','${owner}','xpress'),
      ('${branch}','${shop}','merchant'),('${branch}','${till}','till'),('${branchB}','${other}','merchant');
    insert into xpress_stock.items(shop_id,sku,product_id,variant,label,enabled) values
    ('${branch}','A','shoe','UK 7','Sneaker',true),('${branch}','B','shoe','UK 8','Sneaker',true),
    ('${branchB}','A','shoe','UK 7','Sneaker',true);`);
  assert.equal((await read(shop)).shops.length,1);
  assert.equal((await read(randomUUID())).shops.length,0);
  await assert.rejects(as(shop,'select * from xpress_stock.items'),/permission denied/);
  await assert.rejects(as(shop,'select public.xp_stock_read()',[],'anon'),/permission denied/);
  await assert.rejects(move(other,'sale','R1',one()),/NO_STOCK_ACCESS/);
  await assert.rejects(move(shop,'hold','R2',one()),/ACTION_NOT_ALLOWED/);
  await assert.rejects(move(other,'sale','R3',one(),branchB),/ACTION_NOT_ALLOWED/);
  ok('No self-assigned rights, cross-shop access, anonymous reads or counter sales of allocated stock');
  await assert.rejects(move(owner,'hold','H0',one()),/COUNT_REQUIRED/);
  await count(1);await count(3,'B');
  assert.equal((await item()).qty,1);
  assert.equal((await item('B')).qty,3);
  assert.equal((await read(other)).shops[0].items[0].qty,0);
  ok('Same product, separate sizes and locations. Uncounted stock blocked');
  for(const bad of [[],one(-1),one(1.1),one(0),one('4'),null,[{}],[{sku:'A',qty:1,price:100}]]){
    await assert.rejects(move(till,'sale',randomUUID(),bad),/INVALID_LINES/);
  }
  await assert.rejects(move(shop,'sale','x',[...one(),...one()]),/DUPLICATE_SKU/);
  await assert.rejects(move(shop,'sale','x',one(1,'unknown')),/UNKNOWN_SKU/);
  ok('Invalid items, negative, fractional and duplicate quantities rejected');
  await assert.rejects(move(owner,'hold','all',[...one(),...one(4,'B')]),/INSUFFICIENT_STOCK/);
  assert.equal((await item()).held,0);assert.equal((await item()).version,1);
  ok('Short second line rolls back the entire basket and movement history');
  const h=await move(owner,'hold','order1',one());
  assert.equal(h.state,'held');assert.equal((await item()).held,1);
  await assert.rejects(move(till,'sale','T1',one()),/INSUFFICIENT_STOCK/);
  assert.equal((await count(0)).review,true);
  await assert.rejects(move(owner,'confirm','order1'),/RECOUNT_REQUIRED/);
  await assert.rejects(move(shop,'sale','T1',one()),/RECOUNT_REQUIRED/);
  assert.equal((await count(1)).review,false);
  ok('A physical shortage freezes sales and confirmations until reconciled');
  await assert.rejects(move(shop,'confirm','order1'),/ACTION_NOT_ALLOWED/);
  await assert.rejects(move(owner,'hold','order1',one(2)),/REFERENCE_CONFLICT/);
  assert.equal((await move(owner,'hold','order1',one())).repeat,true);
  assert.equal((await move(owner,'cancel','order1')).state,'cancelled');
  assert.equal((await move(owner,'cancel','order1')).repeat,true);
  await assert.rejects(move(owner,'confirm','order1'),/HOLD_CLOSED/);
  assert.equal((await item()).held,0);
  ok('Counter cannot take held units. Cancel restores availability exactly once');
  const v=(await item()).version;
  await move(owner,'hold','order2',one());
  const both=await Promise.all([move(owner,'confirm','order2'),move(owner,'confirm','order2')]);
  assert.equal(both.filter(r=>r.repeat).length,1);
  assert.equal((await item()).qty,0);
  await assert.rejects(move(shop,'count','recount',[{sku:'A',qty:1,version:v}]),/STALE_COUNT/);
  ok('Simultaneous confirmations charge stock once. Old counts cannot undo sales');
  await count(1);
  const calls=await Promise.all(Array.from({length:8},()=>move(till,'sale','T2',one())));
  assert.equal(calls.filter(r=>!r.repeat).length,1);
  assert.equal((await item()).qty,0);
  ok('Eight retries for one till receipt deduct just once');
  await count(1);await move(owner,'hold','expire',one());
  await pool.query("update xpress_stock.tickets set expires_at=clock_timestamp()-interval '1 second' where ref='expire'");
  assert.equal((await item()).held,0);
  assert.equal((await move(owner,'hold','expire',one())).state,'expired');
  await assert.rejects(move(owner,'confirm','expire'),/HOLD_EXPIRED/);
  await move(till,'sale','T3',one());
  ok('Expiry releases without a scheduled job and late confirmation fails');
  await count(5);
  await pool.query("update xpress_stock.items set counted_at=now()-interval '25 hours' where sku='A'");
  await assert.rejects(move(owner,'hold','old',one()),/COUNT_REQUIRED/);
  assert.equal((await item()).fresh,false);
  ok('Old stock counts block new online reservations');
  await count(1);
  const race=await Promise.allSettled(Array.from({length:20},(_,i)=>i%2?
    move(owner,'hold','WEB'+i,one()):move(till,'sale','POS'+i,one())));
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(race.filter(r=>r.reason?.message==='INSUFFICIENT_STOCK').length,19);
  const end=await item();assert.equal(end.qty-end.held,0);
  ok('Twenty competing independent holds and till sales, one unit, one winner');
  await count(3,'B');
  const line=one(1,'B');
  await move(owner,'hold','race-close',line);
  const close=await Promise.allSettled(['confirm','cancel'].map(action=>move(owner,action,'race-close')));
  assert.equal(close.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(close.find(r=>r.reason).reason.message,'HOLD_CLOSED');
  assert.equal((await item('B')).held,0);
  ok('Concurrent completion and cancellation cannot both win');
  const lock=await pool.connect();
  await move(owner,'hold','late',line);
  await lock.query('begin');
  await lock.query("select * from xpress_stock.shops where id=$1 for update",[branch]);
  await lock.query("update xpress_stock.tickets set expires_at=clock_timestamp()+interval '150 milliseconds' where ref='late'");
  const pending=assert.rejects(move(owner,'confirm','late'),/HOLD_EXPIRED/);
  await lock.query('select pg_sleep(0.25)');await lock.query('commit');lock.release();
  await pending;
  ok('The clock is checked after waiting for a lock');
  const audit=await pool.query('select count(*)::int n from xpress_stock.movements where ref=$1',['T2']);
  assert.equal(audit.rows[0].n,1);ok('Only one audit record per accepted receipt line');
}
(async()=>{
  await root.connect();
  try {
    await root.query('create database '+database);
    try {await suite()} finally {await pool.end();await root.query('drop database '+database)}
  } finally {await root.end()}
})().catch(e=>{console.error(e);process.exitCode=1});
