// Adapter for a till that can wait for approval before releasing goods.
// Supply a short-lived access token for a branch-specific till account. No service key.
export function connectTill({shopId,projectUrl,publishableKey,getAccessToken,transport=fetch}) {
  const origin=new URL(projectUrl);
  if(origin.protocol!=='https:'||!origin.hostname.endsWith('.supabase.co')||!publishableKey?.startsWith('sb_publishable_')||!shopId)throw Error('Invalid project or branch');
  async function rpc(name,data) {
    const token=await getAccessToken();
    if(!token)throw Error('Sign in before using this till');
    const r=await transport(new URL('/rest/v1/rpc/xp_stock_'+name,origin),{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{'Content-Type':'application/json',apikey:publishableKey,Authorization:'Bearer '+token},
      body:JSON.stringify(data)
    });
    const result=await r.json();
    if(!r.ok)throw Error(result.message||'Stock check failed');
    return result;
  }
  const branch=async()=>{
    const s=(await rpc('read',{})).shops.find(b=>b.id===shopId);
    if(!s||s.mode!=='shared'||s.duty!=='till')throw Error('Not a connected till');
    return s;
  };
  return {
    inventory:branch,
    // Read the version BEFORE counting and supply the resulting physical total.
    async count(reference,sku,total,version){
      if(!Number.isSafeInteger(total)||total<0||!Number.isSafeInteger(version)||version<0)throw Error('Invalid count');
      return rpc('move',{p_shop:shopId,p_action:'count',p_ref:reference,p_lines:[{sku,qty:total,version}]});
    },
    async sale(receipt,lines){
      if(!Array.isArray(lines)||!lines.length||!receipt)throw Error('Receipt and lines required');
      const totals=new Map();
      for(const {sku,qty} of lines){
        if(typeof sku!=='string'||!sku||!Number.isSafeInteger(qty)||qty<1)throw Error('Invalid sale line');
        totals.set(sku,(totals.get(sku)||0)+qty);
      }
      const result=await rpc('move',{p_shop:shopId,p_action:'sale',p_ref:receipt,
        p_lines:[...totals].map(([sku,qty])=>({sku,qty}))});
      if(result?.state!=='sold'||result.ref!==receipt||typeof result.repeat!=='boolean')throw Error('Unconfirmed receipt');
      // A retry may be the recovery of an interrupted response. Consult your
      // durable receipt log. Never release a second package for the same receipt.
      return {receipt,approved:!result.repeat,reconcile:result.repeat};
    }
  };
}
