// The three entry points use the same Supabase session and the server's role checks.
(() => {
  'use strict';
  const url='https://zheqnbaiqsyeubakrolm.supabase.co';
  const key='sb_publishable_ZPNXLqvhmav9OZ-Up4d-TQ_KCdzerBu';
  // Read the recovery marker before the SDK consumes the redirect fragment.
  const recovery=new URLSearchParams(location.hash.slice(1)).get('type')==='recovery';
  const client=window.supabase?.createClient(url,key);
  const loginUrl=new URL('account.html',location.href);
  if(new URLSearchParams(location.search).get('app')==='1')loginUrl.searchParams.set('app','1');
  const account=async(action='home',data={})=>{
    const {data:reply,error}=await client.rpc('xp_account',{p_action:action,p_data:data});
    if(error)throw error;
    return reply;
  };
  async function logout(){
    const {error}=await client.auth.signOut({scope:'local'});
    if(error)throw error;
    location.replace(loginUrl.href);
  }
  addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
  window.XPSession={client,account,logout,loginUrl:loginUrl.href,recovery};
})();
