// Public project coordinates, also used by the delivery centre. No service key.
(() => {
  const url = 'https://zheqnbaiqsyeubakrolm.supabase.co';
  const apikey = 'sb_publishable_ZPNXLqvhmav9OZ-Up4d-TQ_KCdzerBu';
  let token = '';
  async function request(path, body) {
    const response = await fetch(url + path, {
      method:'POST', cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(15000),
      headers:{'Content-Type':'application/json',apikey,...(token?{Authorization:'Bearer '+token}:{})},
      body:JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(response.status===401?'SIGN_IN_REQUIRED':data.message||'REQUEST_FAILED');
    return data;
  }
  // Sessions live only in this page's memory. Reopen or sign in again after expiry.
  window.stockAPI = {
    async login(email,password) {
      const data=await request('/auth/v1/token?grant_type=password',{email,password});
      if(!data.access_token)throw new Error('SIGN_IN_REQUIRED');
      token=data.access_token;
    },
    async logout() {
      if(token) await request('/auth/v1/logout?scope=local',{}).catch(()=>{});
      token='';
    },
    read:()=>request('/rest/v1/rpc/xp_stock_read',{}),
    move:body=>request('/rest/v1/rpc/xp_stock_move',body)
  };
})();
