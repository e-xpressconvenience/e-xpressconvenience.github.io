import {connectTill} from '../integrations/till.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
const calls=[];
const settings={projectUrl:'https://example.supabase.co',shopId:'A',publishableKey:'sb_publishable_fixture',
  getAccessToken:async()=>'sample-session'};
const till=connectTill({...settings,transport:async(url,options)=>{
  assert.equal(options.headers.Authorization,'Bearer sample-session');
  const data=JSON.parse(options.body);calls.push(data);
  if(url.pathname.endsWith('read'))return Response.json({shops:[{id:'A',mode:'shared',duty:'till'}]});
  if(data.p_ref==='timeout')throw Error('No reply');
  if(data.p_ref==='sold-out')return Response.json({message:'INSUFFICIENT_STOCK'},{status:400});
  return Response.json({state:'sold',ref:data.p_ref,repeat:calls.filter(c=>c.p_ref===data.p_ref).length>1});
}});
test('Till merges duplicate scans and reconciles receipt retries',async()=>{
  const scans=[{sku:'A',qty:1},{sku:'A',qty:2}];
  assert.equal((await till.inventory()).id,'A');
  assert.equal((await till.sale('R-1',scans)).approved,true);
  assert.deepEqual(calls.at(-1).p_lines,[{sku:'A',qty:3}]);
  assert.deepEqual(await till.sale('R-1',scans),{receipt:'R-1',approved:false,reconcile:true});
});
test('No approval without a positive response',async()=>{
  const scan=[{sku:'A',qty:1}];
  await assert.rejects(till.sale('timeout',scan),/No reply/);
  await assert.rejects(till.sale('sold-out',scan),/INSUFFICIENT_STOCK/);
  await assert.rejects(till.sale('bad',[{sku:'A',qty:-1}]),/Invalid/);
  await assert.rejects(till.count('stale','A',3,undefined),/Invalid/);
});
