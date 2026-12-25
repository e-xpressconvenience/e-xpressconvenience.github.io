(() => {
'use strict';
const $=id=>document.getElementById(id), api=window.stockAPI;
const fmt=iso=>new Date(iso).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Africa/Maseru'});
const actions={hold:'Reserve for Xpress',sale:'Counter sale',count:'Update stock count',confirm:'Complete sale',cancel:'Release hold'};
const events={hold:'Reserved',count:'Counted',sale:'Counter sale',confirm:'Xpress sale',cancel:'Released'};
const pending=new Map();
let shops=[],shop,sku,revision,active=false,busy=false,reading=false,serverAt,offset=0;
const get=code=>shop.items.find(i=>i.sku===code);
const free=i=>i.review||!i.fresh?0:Math.max(0,i.qty-i.held);
const role=()=>shop.duty;
const code=()=>crypto.randomUUID().slice(0,12).toUpperCase();
function node(tag,value,cls){
  const el=document.createElement(tag);el.textContent=value;if(cls)el.className=cls;return el;
}
function say(id,message='',error=false){
  const el=$(id);el.hidden=!message;el.textContent=message;el.classList.toggle('error',error);
}
function result(message,error=false){say('feedback',message,error);$('feedback').scrollIntoView({block:'nearest'})}
function showError(e){
  const messages={
    INSUFFICIENT_STOCK:'Blocked. There aren’t enough units available for this transaction. Check active holds or reduce the quantity.',
    RECOUNT_REQUIRED:'Sales are paused. Resolve the shortage and count again.',
    COUNT_REQUIRED:'A fresh physical count is required before you can reserve this item.',
    STALE_COUNT:'The stock changed during your count. Check the shelf again and enter a fresh count.',
    REFERENCE_CONFLICT:'This reference already belongs to another transaction. Verify the receipt before continuing.',
    NO_STOCK_ACCESS:'This account has no access to this shop.', ACTION_NOT_ALLOWED:'This action is unavailable for this shop or account.',
    HOLD_EXPIRED:'The hold expired. Check stock and reserve again before taking payment.',
    HOLD_CLOSED:'This hold is already closed. Check the activity list.',
    UNKNOWN_SKU:'One of the products is unavailable. Check the branch and item code.',
    SIGN_IN_REQUIRED:'Your session has expired. Sign in again to check the reference before retrying.'
  };
  return messages[e.message]||'Could not verify this action. Do not hand over goods. Refresh and check the same reference before retrying.';
}
function setForm(){
  const kind=$('type').value,count=kind==='count';
  pending.clear();renderBasket();revision=get(sku)?.version;
  $('refLabel').hidden=count;$('ref').required=!count;
  $('ref').value=count?'COUNT-'+code():'';
  $('ref').placeholder=kind==='hold'?'Use the Xpress quote reference':'Use a unique till receipt number';
  $('qty').min=count?'0':'1';$('qty').value=count?'':'1';$('qtyTitle').textContent=count?'Physical count':'Quantity';
  $('extras').hidden=count||shop.items.length<2;
  $('submit').textContent=kind==='sale'?'Record counter sale':count?'Save count':'Reserve for 15 minutes';
  $('hint').textContent=kind==='hold'?'Reserve only after the customer accepts the quote.':count?
   'Include reserved units. A count below held stock pauses sales.':'Wait for approval before taking payment or handing over goods.';
  say('feedback');
}
function populate(){
  pending.clear();
  $('location').textContent=shop.name;
  $('allocated').hidden=shop.mode!=='allocated';
  $('badge').textContent=role()==='xpress'?'Xpress team':'Shop counter';
  $('comparison').replaceChildren();
  $('importer').hidden=role()!=='xpress';$('quote').value='';
  const allowed=[...(role()==='xpress'?['hold']:[]),...(shop.mode==='shared'?['sale']:[]),'count'];
  $('type').replaceChildren(...allowed.map(a=>new Option(actions[a],a)));
  $('search').value='';sku=get(sku)?.sku||shop.items[0]?.sku;
  setForm();paint();
}
function select(code){
  sku=code;revision=get(sku).version;
  $('qty').value=$('type').value==='count'?'':String(pending.get(sku)?.qty||1);
  say('feedback');paint();
  if(matchMedia('(max-width:780px)').matches)$('edit').scrollIntoView({block:'start'});
}
function list(){
  const root=$('listing'),term=$('search').value.toLowerCase().trim();root.replaceChildren();
  const filtered=shop.items.filter(i=>[i.label,i.product,i.variant,i.sku].join(' ').toLowerCase().includes(term));
  for(const i of filtered){
    const btn=node('button','','product'),title=node('span','');
    title.append(node('strong',i.label),node('span',i.variant+' · '+i.sku,'muted'));
    title.append(node('span',i.product,'code'));
    const availability=i.review?'Check count':!i.fresh?'Count due':!free(i)?(i.held?'Held':'Sold out'):free(i)+' free';
    btn.append(title,node('em',availability,i.review||!free(i)||!i.fresh?'out':''));
    btn.setAttribute('aria-pressed',String(i.sku===sku));btn.onclick=()=>select(i.sku);root.append(btn);
  }
  if(!filtered.length)root.append(node('p',shop.items.length?'No matching products.':'No approved products in this branch yet.'));
}
function renderBasket(){
  $('basket').replaceChildren();$('clear').hidden=!pending.size;
  for(const l of pending.values())$('basket').append(node('div',l.qty+' × '+l.sku+' · '+(get(l.sku)?.label||'Check item')+' · '+(get(l.sku)?.variant||''),'muted'));
}
function paint(){
  if(!shop)return;
  for(const [key,calc] of [['total',i=>i.qty],['held',i=>i.held],['free',free]])
    $(key).textContent=shop.items.reduce((a,i)=>a+calc(i),0).toLocaleString('en-ZA');
  const issues=$('issues');
  issues.replaceChildren();
  const flagged=shop.items.filter(i=>!free(i));
  $('readiness').textContent=(shop.items.length-flagged.length)+' of '+shop.items.length+' items available · '+flagged.length+' to check';
  for(const i of flagged){
    const b=node('button',i.label+' · '+i.variant+' — '+(i.review?'Resolve shortage':!i.fresh?'Count required':i.held?'Check holds':'Restock'),'quiet');
    b.type='button';b.onclick=()=>{select(i.sku);$('edit').scrollIntoView({block:'start'})};issues.append(b);
  }
  const item=get(sku);$('edit').hidden=!item;
  if(item){
    $('name').textContent=item.label;$('description').textContent=item.variant+' · '+item.sku;
    $('activeLabel').textContent=role()==='xpress'?'Xpress team':'Shop counter';
    $('physical').textContent=item.qty;$('reserved').textContent=item.held;$('available').textContent=free(item);
    $('state').className=item.review||!item.fresh||free(item)<2?'warn':'';
    $('state').textContent=item.review?'Sales paused':!item.fresh?'Count due':free(item)===1?'Last unit':free(item)>0?'In stock':item.held?'Reserved':'Sold out';
  }
  list();
  $('updated').textContent='Last checked at '+fmt(serverAt)+' · Maseru time';
  $('holdCount').textContent=shop.holds.length;$('holds').replaceChildren();
  for(const h of shop.holds){
    const row=node('div','');row.append(node('strong',h.ref));
    for(const l of h.lines){const i=get(l.sku);row.append(node('p',l.qty+' × '+(i?i.label+' · '+i.variant:l.sku),'muted'))}
    row.append(node('p','Held until '+fmt(h.expires)+' · Maseru time','muted'));
    if(role()==='xpress'&&/^Q-[0-9a-f-]{36}$/.test(h.ref)){
      const link=node('a','Manage in Quote inbox');link.href='quotes.html';row.append(link);
    }else if(role()==='xpress'){
      const group=node('div','','actions');
      for(const a of ['confirm','cancel']){
        const button=node('button',actions[a]);button.onclick=()=>{
          if(window.confirm((a==='confirm'?'Verify payment and all supplier holds first. Do not rely on a screenshot or PIN. ':'')+actions[a]+' for '+h.ref+'?'))submit(a,h.ref,[]);
        };group.append(button);
      }
      row.append(group);
    }
    $('holds').append(row);
  }
  if(!shop.holds.length)$('holds').append(node('p','No stock is reserved.','muted'));
  $('history').replaceChildren();
  for(const v of shop.recent.slice(0,20)){
    const row=node('div',''),title=node('span',events[v.action]+' · '+v.qty+' × '+v.sku);
    title.append(node('p',v.ref+' · '+v.remaining+' on hand','muted'));
    row.append(title,node('time',fmt(v.at)));$('history').append(row);
  }
  if(!shop.recent.length)$('history').append(node('p','Sales, counts and holds will appear here.','muted'));
}
async function refresh(initial=false){
  if(reading)return;
  reading=true;
  try{
    const snapshot=await api.read();shops=snapshot.shops;serverAt=snapshot.at;offset=Date.parse(serverAt)-Date.now();
    if(!shops.length){$('auth').hidden=false;$('desk').hidden=true;shop=null;active=false;say('notice','This account has no assigned branch. Contact the Xpress owner to arrange access.');return}
    $('comparison').replaceChildren();
    const old=shop;shop=shops.find(s=>s.id===shop?.id)||shops[0];
    $('branches').hidden=shops.length<2;
    $('branch').replaceChildren(...shops.map(s=>new Option(s.name,s.id)));$('branch').value=shop.id;
    $('desk').hidden=false;active=true;say('notice');
    if(initial||shop.id!==old?.id||shop.duty!==old?.duty||shop.mode!==old?.mode||!get(sku))populate();else paint();
  }catch(e){
    $('comparison').replaceChildren();
    if(e.message==='SIGN_IN_REQUIRED'){active=false;$('desk').hidden=true;$('auth').hidden=false}
    say('notice',e.message==='SIGN_IN_REQUIRED'?showError(e):'Stock could not be refreshed. Do not sell until you reconnect.',true);
    $('submit').disabled=true;
    if(!active)$('auth').hidden=false;
  }finally{reading=false;if($('notice').hidden&&!busy)$('submit').disabled=false}
}
async function submit(action,ref,lines){
  if(busy||!active||!shop)return;
  if(reading){result('Refreshing stock. Try again in a moment.',true);return}
  busy=true;$('desk').inert=true;$('submit').disabled=true;
  try{
    const out=await api.move({p_shop:shop.id,p_action:action,p_ref:ref,p_lines:lines});
    await refresh();
    if(!shop)return;
    if(!['confirm','cancel'].includes(action))setForm();
    if(out.repeat){
      result(ref+' already recorded as '+out.state+'. No new stock change. Do not issue goods twice.',true);return;
    }
    const message=out.review?'Count saved. Stock is short. Pause sales and resolve the active holds.':
       out.state==='held'?'Reserved until '+fmt(out.expires)+'. '+'Set the units aside.':
       out.state==='cancelled'?'Hold released.':out.state==='counted'?'Physical count saved.':'Sale recorded once.';
    result(message+' · '+ref,!!out.review);
  }catch(e){
    await refresh();
    if(!shop)return;
    if(e.message==='STALE_COUNT')setForm();
    result(showError(e),true);
  }finally{busy=false;$('desk').inert=false;$('submit').disabled=!$('notice').hidden}
}
$('quote').oninput=()=>$('comparison').replaceChildren();
$('compare').onclick=()=>{
  if(!active||role()!=='xpress'||!$('notice').hidden)return;
  const box=$('comparison');box.replaceChildren();
  try{
    const plan=window.XpQuote.compare($('quote').value,shops);
    box.append(node('p',plan.complete.length?'Full basket at '+plan.complete.join(', '):'No complete match. Check missing options and confirm each supplier before quoting.'));
    for(const l of plan.lines)box.append(node('p',l.label+' — '+(l.options.join(', ')||'Check stock or variant'),'muted'));
    box.append(node('p','Availability only. Nothing held. Confirm costs and delivery with the customer before splitting a basket.','fine'));
  }catch{box.textContent='Check the pasted stock list.'}
};
$('match').onclick=()=>{
  if(role()!=='xpress')return;
  $('type').value='hold';setForm();
  try {
    const match=window.XpQuote.match($('quote').value,shop.items);
    $('ref').value=match.ref;
    for(const line of match.lines)pending.set(line.sku,line);
    select(match.lines[0].sku);renderBasket();
    $('quote').value='';$('importer').open=false;
    result('Matched '+match.lines.length+' item(s). Verify quantities and variants before reserving.');
  } catch(e){result(e.message,true)}
};
$('type').onchange=setForm;
$('branch').onchange=()=>{shop=shops.find(s=>s.id===$('branch').value);populate()};
$('sync').onclick=()=>refresh();
$('pick').onclick=()=>{$('search').value='';list();$('search').focus();$('search').scrollIntoView({block:'center'})};
$('search').oninput=list;
$('search').onkeydown=e=>{if(e.key==='Enter'&&$('listing').querySelectorAll('button').length===1)$('listing').querySelector('button').click()};
$('minus').onclick=()=>$('qty').stepDown();$('plus').onclick=()=>$('qty').stepUp();
$('clear').onclick=()=>{pending.clear();renderBasket()};
$('add').onclick=()=>{
  if(!$('qty').reportValidity())return;
  pending.set(sku,{sku,qty:Number($('qty').value)});renderBasket();
  $('search').value='';list();$('search').focus();$('search').scrollIntoView({block:'center'});
};
$('action').onsubmit=e=>{
  e.preventDefault();const a=$('type').value;const ref=$('ref').value.trim();
  const lines=new Map(pending);
  lines.set(sku,{sku,qty:Number($('qty').value),...(a==='count'?{version:revision}:{})});
  if(!window.confirm(actions[a]+' · '+shop.name+'\n'+[...lines.values()].map(l=>l.qty+' × '+l.sku).join('\n')+'\nReference '+ref+'?'))return;
  submit(a,ref,Array.from(lines.values()));
};
$('logout').onclick=async()=>{
  active=false;$('desk').hidden=true;
  try{await api.logout()}catch{say('notice','Could not sign out. Reconnect and try again.',true)}
};
$('logout').hidden=false;
refresh(true);
setInterval(()=>{
  if(!active||busy||reading||document.hidden)return;
  if(Date.now()+offset-Date.parse(serverAt)>=15000||shop.holds.some(h=>Date.parse(h.expires)<=Date.now()+offset))refresh();
},1000);
document.addEventListener('visibilitychange',()=>{if(active&&!document.hidden&&!busy)refresh()});
})();
