'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {Client} = require('pg');
const bin = process.env.PG_BIN || '';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xpress-stock-'));
const data = path.join(root, 'data');
const crypto = require('node:crypto');
const port = crypto.randomInt(20000, 55000);
const password = crypto.randomBytes(24).toString('hex');
const pwfile = path.join(root, 'pw');
fs.writeFileSync(pwfile, password+'\n', {mode:0o600});
const run = (cmd,args) => execFileSync(path.join(bin,cmd),args,{stdio:'pipe'});
const ids = {staff:'00000000-0000-4000-8000-000000000001', till:'00000000-0000-4000-8000-000000000002', outsider:'00000000-0000-4000-8000-000000000003', merchant:'00000000-0000-4000-8000-000000000004', shop:'00000000-0000-4000-8000-000000000011', allocated:'00000000-0000-4000-8000-000000000012'};
const connect = async () => { const c = new Client({host:'127.0.0.1',port,user:'postgres',database:'postgres',password});await c.connect();return c; };
const lines = (qty=1,sku='G') => [{sku,qty}];
const move = async(c,action,ref,items=[],shop=ids.shop) => (await c.query('select public.xp_stock_move($1,$2,$3,$4::jsonb) as result',[shop,action,ref,JSON.stringify(items)])).rows[0].result;
const session = async(id) => {const c=await connect();await c.query('set role authenticated');await c.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);return c;};
const fail = async(p,code) => {await assert.rejects(p,e=>e.message.includes(code));};
const clients=[];
let started=false;
(async()=>{
 try{
  run('initdb',['-D',data,'-U','postgres','-A','scram-sha-256','--pwfile='+pwfile,'--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o', '-h 127.0.0.1 -c unix_socket_directories= -p '+port, '-w','start']);
  started=true;
  fs.unlinkSync(pwfile);
  const admin=await connect();clients.push(admin);
  await admin.query(fs.readFileSync(path.join(__dirname,'local-baseline.sql'),'utf8'));
  if(!process.argv.includes('--baseline')) await admin.query(fs.readFileSync(path.join(__dirname,'candidate.sql'),'utf8'));
  const baseline=process.argv.includes('--baseline');
  console.log(baseline?'LIVE BASELINE (local copy)':'CANDIDATE (local copy)');
  for(const id of [ids.staff,ids.till,ids.outsider,ids.merchant]) await admin.query('insert into auth.users values($1)',[id]);
  for(const [shop,mode] of [[ids.shop,'shared'],[ids.allocated,'allocated']]){
    await admin.query('insert into xpress_stock.shops values($1,$2,$3,true)',[shop,'Synthetic test shop',mode]);
    for(const [id,duty] of [[ids.staff,'xpress'],[ids.till,'till'],[ids.merchant,'merchant']]) await admin.query('insert into xpress_stock.members values($1,$2,$3)',[shop,id,duty]);
    for(const sku of ['G','B']) await admin.query("insert into xpress_stock.items(shop_id,sku,product_id,variant,label,on_hand,counted_at,enabled) values($1,$2,$2,'default',$2,1,clock_timestamp(),true)",[shop,sku]);
  }
  const online=await session(ids.staff),till=await session(ids.till),outsider=await session(ids.outsider),merchant=await session(ids.merchant);
  clients.push(online,till,outsider,merchant);
  const state=async(sku='G')=>(await admin.query('select on_hand,version,review,xpress_stock.reserved(shop_id,sku,clock_timestamp()) as reserved from xpress_stock.items where shop_id=$1 and sku=$2',[ids.shop,sku])).rows[0];
  const reset=async()=>{await admin.query('delete from xpress_stock.movements; delete from xpress_stock.tickets; update xpress_stock.items set on_hand=1,version=0,review=false,counted_at=clock_timestamp();');};
  const test=async(name,fn)=>{await reset();await fn();console.log('PASS '+name);};
  const waitForLock=async(c)=>{for(let i=0;i<100;i++){const row=(await admin.query("select wait_event_type from pg_stat_activity where pid=$1",[c.processID])).rows[0];if(row?.wait_event_type==='Lock') return;await new Promise(r=>setTimeout(r,20));}throw Error('Expected competing transaction to wait on PostgreSQL lock');};
  async function race(first,action1,second,action2){
    await first.query('begin');
    try{
      await move(first,action1,'first',lines());
      const pending=move(second,action2,'second',lines()).then(r=>({r}),e=>({e}));
      await waitForLock(second);
      await first.query('commit');
      const result=await pending;
      assert.match(result.e?.message||'',/INSUFFICIENT_STOCK/);
    }catch(e){await first.query('rollback');throw e;}
  }
  await test('online hold wins concurrent physical sale',async()=>{await race(online,'hold',till,'sale');const s=await state();assert.equal(s.on_hand,1);assert.equal(s.reserved,1);});
  await test('physical sale wins concurrent online hold',async()=>{await race(till,'sale',online,'hold');const s=await state();assert.equal(s.on_hand,0);assert.equal(s.reserved,0);});
  await test('two online holds for last unit',async()=>{const other=await session(ids.staff);clients.push(other);await race(online,'hold',other,'hold');assert.equal((await state()).reserved,1);});
  await test('cancel twice then sell; no double release',async()=>{await move(online,'hold','h',lines());assert.equal((await move(online,'cancel','h')).state,'cancelled');assert.equal((await move(online,'cancel','h')).repeat,true);assert.equal((await move(till,'sale','s',lines())).state,'sold');assert.equal((await state()).on_hand,0);});
  await test('duplicate sale and conflicting payload',async()=>{await move(till,'sale','s',lines());assert.equal((await move(till,'sale','s',lines())).repeat,true);await fail(move(till,'sale','s',lines(2)),'REFERENCE_CONFLICT');assert.equal((await state()).on_hand,0);assert.equal((await state()).version,'1');});
  await test('concurrent duplicate sale requests deduct once',async()=>{const other=await session(ids.till);clients.push(other);await till.query('begin');try{await move(till,'sale','same',lines());const pending=move(other,'sale','same',lines());await waitForLock(other);await till.query('commit');assert.equal((await pending).repeat,true);assert.equal((await state()).version,'1');}catch(e){await till.query('rollback');throw e;}});
  await test('duplicate hold, confirmation and late cancellation',async()=>{const h=await move(online,'hold','h',lines());assert.equal((await move(online,'hold','h',lines())).repeat,true);let confirmed=await move(online,'confirm','h'),retry=await move(online,'confirm','h');assert.equal(retry.repeat,true);if(baseline){assert.equal(confirmed.expires,null);assert.equal(retry.expires,h.expires);}else{assert.equal(confirmed.expires,h.expires);assert.equal(retry.expires,h.expires);}await fail(move(online,'cancel','h'),'HOLD_CLOSED');assert.equal((await state()).on_hand,0);assert.equal((await state()).reserved,0);});
  await test('multi-line reservation rolls back on shortage',async()=>{await fail(move(online,'hold','multi',[{sku:'B',qty:1},{sku:'G',qty:2}]),'INSUFFICIENT_STOCK');assert.equal((await state('B')).version,'0');assert.equal((await state('B')).reserved,0);assert.equal((await admin.query('select count(*)::int as n from xpress_stock.tickets')).rows[0].n,0);});
  await test('expired hold frees stock and cannot confirm',async()=>{await move(online,'hold','h',lines());await admin.query("update xpress_stock.tickets set expires_at=clock_timestamp()-interval '1 second' where ref='h'");assert.equal((await move(online,'hold','h',lines())).state,'expired');await fail(move(online,'confirm','h'),'HOLD_EXPIRED');await move(till,'sale','s',lines());assert.equal((await state()).on_hand,0);});
  await test('allocated stock blocks physical sale',async()=>{await fail(move(till,'sale','s',lines(),ids.allocated),'ACTION_NOT_ALLOWED');assert.equal((await move(online,'hold','h',lines(),ids.allocated)).state,'held');});
  await test('outsider blocked and table access denied',async()=>{await fail(move(outsider,'hold','h',lines()),'NO_STOCK_ACCESS');await fail(outsider.query('select * from xpress_stock.items'),'permission denied');assert.deepEqual((await outsider.query('select public.xp_stock_read() as s')).rows[0].s.shops,[]);await fail(move(till,'hold','h',lines()),'ACTION_NOT_ALLOWED');});
  await test('count conflict and physical shortage quarantine',async()=>{await move(online,'hold','h',lines());await fail(move(merchant,'count','stale',[{sku:'G',qty:1,version:0}]),'STALE_COUNT');assert.equal((await move(merchant,'count','count',[{sku:'G',qty:0,version:1}])).review,true);assert.equal((await state()).review,true);await fail(move(online,'confirm','h'),'RECOUNT_REQUIRED');await move(online,'cancel','h');});
  await test(baseline?'baseline permits till count (known gap)':'till cannot alter physical stock counts',async()=>{if(baseline){assert.equal((await move(till,'count','count',[{sku:'G',qty:9,version:0}])).state,'counted');}else{await fail(move(till,'count','count',[{sku:'G',qty:9,version:0}]),'ACTION_NOT_ALLOWED');assert.equal((await state()).on_hand,1);}});
  await test(baseline?'baseline permits cross-operator count replay (known gap)':'count reference cannot be silently reused by another operator',async()=>{const payload=[{sku:'G',qty:2,version:0}];await move(merchant,'count','count',payload);if(baseline){assert.equal((await move(online,'count','count',payload)).repeat,true);}else{await fail(move(online,'count','count',payload),'REFERENCE_CONFLICT');assert.equal((await state()).on_hand,2);}});
  console.log('14/14 tests completed');
 }finally{
  await Promise.allSettled(clients.map(c=>c.end()));
  if(!started&&fs.existsSync(path.join(root,'postgres.log'))) console.error(fs.readFileSync(path.join(root,'postgres.log'),'utf8'));
  if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
  fs.rmSync(root,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
