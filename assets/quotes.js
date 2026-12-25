(()=>{
'use strict';
const $=id=>document.getElementById(id),root=$('content'),notice=$('notice');
const money=v=>'M'+(v/100).toFixed(2);
const time=v=>new Date(v).toLocaleString('en-GB',{timeZone:'Africa/Maseru',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const {client}=window.XPSession;
let busy=false,owner;
const states={requested:'Awaiting review',checking:'Checking supplier stock',confirmed:'Suppliers confirmed',held:'Stock held',accepted:'Quote accepted · unpaid',unavailable:'Supplier declined',expired:'Hold expired',cancelled:'Cancelled'};
function add(parent,tag,text,cls){
 const el=document.createElement(tag);el.textContent=text||'';if(cls)el.className=cls;parent.append(el);return el;
}
function link(parent,label,href){add(parent,'a',label,'btn').href=href;}
function input(box,label,attrs={}){
 const el=add(add(box,'label',label),'input');Object.assign(el,{required:true,maxLength:80,...attrs});return el;
}
function button(parent,label,fn,primary=true){
 const el=add(parent,'button',label,primary?'primary':'');el.type='button';el.onclick=fn;
}
function lines(box,items){
 for(const l of items)add(box,'div',l.qty+' × '+l.name+' · '+l.variant+(l.price?' · '+money(l.price*l.qty):''),'line');
}
function card(label,title){
 const box=add(root,'article');add(box,'small',label);add(box,'h2',title);return box;
}
function form(box,label,fields,submit){
 const f=add(box,'form'),controls=fields.map(args=>input(f,...args));
 add(f,'button',label,'primary').type='submit';
 f.onsubmit=e=>{e.preventDefault();submit(...controls.map(x=>x.value.trim()));};
}
function dashboard(data){
 $('title').textContent='Xpress Manager';
 const open=data.quotes.filter(q=>!['expired','cancelled','unavailable'].includes(q.state));
 const box=card('NALELI  /  OPERATIONS',open.length+' open requests in this view');
 add(box,'p',data.branches+' active branches · '+data.offers+' available stock lines with terms');
 add(box,'p',open.filter(q=>q.state==='checking').length+' awaiting suppliers · '+open.filter(q=>q.state==='confirmed').length+' ready for holds · '+open.filter(q=>q.state==='accepted').length+' accepted and unpaid');
 const nav=add(box,'div','','tools');link(nav,'Shops & staff','account.html');link(nav,'Stock desk','stock.html');link(nav,'Delivery centre','operations.html#admin');
 const settings=add(root,'details');add(settings,'summary','Pilot limits · payments disabled');
 const l=data.limits;
 add(settings,'p',l?'Saved '+time(l.recorded)+' · '+money(l.customer_minor)+' per customer · '+money(l.exposure_minor)+' overall · '+l.daily+' orders per day. '+l.reason:'Proposed maximum M300 per eligible customer, one outstanding order. Overall and daily limits are unset.');
 add(settings,'p','Planning only. Saving these limits cannot activate payment on delivery.');
 const opts={type:'number',min:0.01,max:300,step:0.01,value:l?l.customer_minor/100:300};
 form(settings,'Save planning limits',[['Per customer (M)',opts],['Total unpaid balance (M)',{...opts,max:9999999,value:l?l.exposure_minor/100:''}],['Daily orders',{type:'number',min:1,max:10000,value:l?.daily||''}],['Reason']],(customer,cap,daily,reason)=>{
  if(+cap<+customer)return alert('Overall limit must cover one customer.');
  if(confirm('Save M'+customer+' per customer, M'+cap+' overall and '+daily+' orders per day?'))run('limits',{customer_minor:Math.round(customer*100),exposure_minor:Math.round(cap*100),daily:+daily,reason});
 });
}
function draft(data){
 let d;try{d=JSON.parse(sessionStorage.getItem('xp-account-draft'));}catch{}
 if(!d||!Array.isArray(d.items))return;
 if(Date.now()-d.at>1800000){sessionStorage.removeItem('xp-account-draft');return;}
 const box=card('ON THIS DEVICE · UNSENT','Request a quote');
 lines(box,d.items);add(box,'p',d.preference);
 if(!data.open||!d.items.length||d.items.length>50||d.items.some(l=>!l.variant)){
   add(box,'p',!data.open?'Account quotes are being set up. Please use WhatsApp from your basket.':'Add exact sizes or options and limit your basket to 50 lines.');link(box,'Back to basket','checkout.html');return;
 }
 add(box,'p','Only these items, your preferences and general area go to Xpress with your account. Confirm your precise address and any substitutions separately. Do not send the same request on WhatsApp.');
 form(box,'Submit to Xpress',[['Delivery area only, e.g. Naleli',{minLength:2}]],area=>run('request',{ref:d.ref,items:d.items,preference:d.preference,area}));
}
function display(data){
 root.replaceChildren();$('title').textContent='Quote inbox';
 if(data.admin)dashboard(data);
 draft(data);
 for(const p of data.inbox){
  const box=card('SUPPLIER · '+p.shop,'Q-'+p.ref);
  lines(box,p.lines);add(box,'p','Confirm the listed quantities and variants. Wait for Xpress before releasing goods.');
  if(p.state==='pending'){
   const row=add(box,'div','','tools');
   for(const op of ['confirm','decline'])button(row,op==='confirm'?'Confirm stock':'Decline',()=>{
    if(confirm(op==='confirm'?'All lines are available?':'Decline the full request?'))run(op,{branch:p.branch,ref:p.ref});
   },op==='confirm');
  }else add(box,'p','Stock confirmed');
 }
 if(!data.quotes.length&&!data.inbox.length){
  const box=card('QUOTES','No submitted requests');
  add(box,'p','WhatsApp drafts stay separate. To start a new request, review your basket.');link(box,'Browse products','products.html');
 }
 for(const q of data.quotes){
  const box=card(time(q.created)+' · '+q.area,states[q.state]||q.state);
  add(box,'small','Q-'+q.ref);
  add(box,'p',q.preference);
  lines(box,q.breakdown||q.items);
  if(q.total!=null){
   add(box,'p','Items '+money(q.total-q.fee)+' + delivery '+money(q.fee)+' · '+q.arrival);
   add(box,'h2','Quoted total '+money(q.total));
  }
  if(q.deadline)add(box,'p','Hold deadline '+time(q.deadline)+' · Maseru time. Refresh before relying on availability.');
  if(q.state==='accepted')add(box,'p','Contact Xpress with this reference before the hold expires. No payment has been verified.');
  for(const p of q.parcels||[]){
   const detail=add(box,'details');add(detail,'summary',p.shop+' · '+p.state);
   lines(detail,p.lines);add(detail,'p','Estimated commission '+money(p.lines.reduce((s,l)=>s+Math.round(l.qty*l.price*l.bps/10000),0))+' before adjustments. No payout recorded.');
  }
  if(data.admin&&!q.mine&&q.state==='requested'){
   add(box,'p','Uses the lowest eligible price per exact line. Check delivery costs for multiple stops before reserving.');
   form(box,'Request supplier confirmation',[['Delivery fee (M)',{type:'number',min:0,max:100000,step:0.01}],['Proposed arrival window',{minLength:5}]],(fee,arrival)=>run('route',{ref:q.ref,fee:Math.round(fee*100),arrival}));
  }
  const row=add(box,'div','','tools');
  if(data.admin&&!q.mine&&q.state==='confirmed')button(row,'Reserve all for 15 minutes',()=>run('hold',{ref:q.ref}));
  if(q.mine&&q.state==='held')button(row,'Accept '+money(q.total),()=>{
   if(confirm('Approve this quote for '+money(q.total)+'? No payment will be taken.'))run('accept',{ref:q.ref,total:q.total});
  });
  if(['requested','confirmed','checking','held','accepted'].includes(q.state))button(row,'Cancel request',()=>{
   const reason=prompt('Why are you cancelling? This releases all linked holds. The customer can see the reason.');if(reason?.trim())run('cancel',{ref:q.ref,reason});
  },false);
  if(q.events?.length){
   const h=add(box,'details');add(h,'summary','Activity');
   for(const e of q.events)add(h,'p',time(e.at)+' · '+e.action+(e.reason?' · '+e.reason:''));
  }
 }
}
async function rpc(op,d={}){
 const {data,error}=await client.rpc('xp_quotes',{op,d});if(error)throw error;return data;
}
async function run(op='list',d={}){
 if(busy)return;busy=true;root.inert=true;notice.textContent='Checking…';
 try{
  const session=(await client.auth.getSession()).data.session;
  if(!session){
   root.replaceChildren();notice.textContent='Sign in with a verified account to continue.';
   link(root,'Sign in or register','account.html');link(root,'Back to basket','checkout.html');return;
  }
  if(owner&&owner!==session.user.id)return location.reload();
  owner=session.user.id;
  if(op!=='list')await rpc(op,d);
  if(op==='request')sessionStorage.removeItem('xp-account-draft');
  display(await rpc('list'));notice.textContent='Updated '+time(Date.now())+' · Maseru time · up to 100 recent requests';
 }catch(e){
  notice.textContent=({NO_APPROVED_MATCH:'Check item codes, available counts, prices, commissions and merchant assignments. No supplier request was created.',INSUFFICIENT_STOCK:'Stock changed. No new holds were placed.',PRICE_CHANGED:'Terms changed. Cancel and request a fresh quote.',TRY_LATER:'Please wait before sending more requests.',CHECK_BASKET:'Check product options and quantities.',UNAVAILABLE:'Action unavailable. Refresh to check the latest status.',VERIFY_EMAIL:'Verify your account email first.'})[e.message]||'Unable to confirm. Refresh before retrying or contact Xpress.';
 }finally{busy=false;root.inert=false;}
}
$('refresh').onclick=()=>run();
client?.auth.onAuthStateChange((event,session)=>{if(owner&&owner!==session?.user.id){root.replaceChildren();location.reload();}});
run();
})();
