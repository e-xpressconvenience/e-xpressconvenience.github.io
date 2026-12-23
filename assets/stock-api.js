(() => {
  'use strict';
  const {client,logout,loginUrl}=window.XPSession;
  let staffId;
  const end=()=>{document.getElementById('desk').hidden=true;location.replace(loginUrl)};
  client?.auth.onAuthStateChange((event,session)=>{
    if(event==='SIGNED_OUT'||(staffId&&session?.user.id!==staffId))end();
  });
  async function invoke(name,args={}){
    if(!client)throw Error('SIGN_IN_REQUIRED');
    const {data:{session}}=await client.auth.getSession();
    if(!session||staffId&&session.user.id!==staffId){end();throw Error('SIGN_IN_REQUIRED')}
    staffId=session.user.id;
    const {data,error}=await client.rpc(name,args);
    if(error)throw error;
    return data;
  }
  window.stockAPI={logout,read:()=>invoke('xp_stock_read'),move:body=>invoke('xp_stock_move',body)};
})();
