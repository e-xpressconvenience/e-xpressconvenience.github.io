(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const {client,account,loginUrl,logout}=window.XPSession;
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=n=>n==null?'Pending':('M'+(n/100).toFixed(2));
  const date=v=>new Date(v).toLocaleString('en-GB',{timeZone:'Africa/Maseru',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});
  const link=(href,title)=>'<a class="btn" href="'+href+'">'+esc(title)+'</a>';
  const button=(action,title,cls='')=>'<button type="button" class="'+cls+'" data-do="'+action+'">'+title+'</button>';
  const card=(title,body,style='card')=>'<section class="'+style+'"><h2>'+esc(title)+'</h2>'+body+'</section>';
  const grid=(...children)=>'<div class="grid">'+children.join('')+'</div>';
  const entry=(title,body,right='')=>'<div class="entry"><div class="row"><strong>'+esc(title)+'</strong>'+right+'</div>'+body+'</div>';
  const textField=(name,title,value='',attrs='')=>'<label>'+esc(title)+'<input name="'+name+'" value="'+esc(value)+'" '+attrs+'></label>';
  const panel=$('panel');
  let me,mode,tab='Overview',busy=false,epoch=0,edition,products={},currentId;
  const recovery=window.XPSession.recovery;
  const joinAs=({'#name':'customer','#merchant':'merchant','#rider':'rider'})[location.hash];
  // The URL only labels the form. Dashboard permissions come from account().
  const signInAs=/^#signin-(customer|merchant|rider|admin)$/.exec(location.hash)?.[1];
  const roleNames={customer:'Customer',merchant:'Merchant',rider:'Rider',admin:'Admin'};
  const registrationTitles={customer:'Create a customer account',merchant:'Register as a merchant',rider:'Register as a rider'};
  const accountIntro={
    customer:'Check your order history and follow your deliveries in one place. You can also shop as a guest.',
    merchant:'Manage stock and review sales at your approved shop.',
    rider:'Set your availability and manage your deliveries.',
    admin:'Only approved Xpress administrators can access admin tools.'
  };
  const intro=$('welcome').querySelector('.intro');
  const description=intro.querySelector('p'),defaultIntro=description.textContent;
  if(signInAs && signInAs!=='admin') $('kind').value=signInAs;
  const tabs={admin:['Overview','People','Shops','Website','Orders'],merchant:['Overview','Sales','Orders'],rider:['Overview','Orders'],customer:['Overview','Orders','Partner access']};
  function flash(msg='',bad=false){
    $('alert').textContent=msg;$('alert').hidden=!msg;$('alert').className=bad?'problem':'';
    if(msg)$('alert').scrollIntoView({block:'nearest'});
  }
  function errorMessage(e){
    return ({ADMIN_REQUIRED:'Your account does not have administrator access.',VERIFY_EMAIL:'Confirm your email first, then sign in.',
      STALE_VERSION:'Another change was saved first. Reload the editor to review it.',CHECK_BRANCH_NAME:'Use a unique shop name including its location.',
      SKU_ALREADY_LINKED:'This item code already belongs to another item. Check the item and variant.',
      CHOOSE_BRANCH:'Choose the correct shop for this merchant.',ACTIVE_DELIVERY:'Complete or reassign the active delivery before removing rider access.',
      INVALID_CONTENT:'Check the website text and use 266 followed by eight digits for WhatsApp.',
      INVALID_PRODUCT:'Check the product name and price.',REQUEST_CHANGED:'The application has changed. Reopen People.',
      'Invalid login credentials':'Check your email address and password.', 'Email not confirmed':'Confirm your email before signing in.',
      'User already registered':'This email is already registered. Sign in instead.'})[e.message]||
      (e.code==='23505'?'This code or variant is already linked.':e.status===429?'Too many attempts. Please wait before trying again.':
      e.name==='AuthApiError'?e.message:'Could not complete this action. Check your connection and refresh before trying again.');
  }
  function auth(view,notice=''){
    mode=view;me=null;currentId=null;epoch++;panel.replaceChildren();$('tabs').replaceChildren();
    edition=null;products={};$('dashboard').hidden=true;$('welcome').hidden=false;
    const signup=view==='signup',forgot=view==='forgot',update=view==='update';
    $('modes').hidden=update||(signInAs==='admin'&&!forgot);$('registration').hidden=!signup;$('fullName').required=signup;
    $('passbox').hidden=forgot;$('password').required=!forgot;$('emailbox').hidden=update;$('email').required=!update;
    $('password').value='';$('password').minLength=signup||update?8:1;$('password').autocomplete=signup||update?'new-password':'current-password';
    $('password').placeholder=signup||update?'8 or more characters':'';
    $('reset').hidden=view!=='login';$('heading').textContent=({login:signInAs?roleNames[signInAs]+' sign in':'Welcome back',forgot:'Reset your password',update:'Choose a new password'})[view]||'';
    $('modes').querySelector('[data-mode="signup"]').hidden=signInAs==='admin';
    $('continue').textContent=({signup:'Create account',login:'Sign in',forgot:'Send reset email',update:'Save password'})[view];
    for(const el of $('modes').children)el.setAttribute('aria-pressed',String(el.dataset.mode===view));
    $('kind').onchange();flash(notice);
  }
  $('kind').onchange=()=>{
    const kind=$('kind').value;
    $('business').required=mode==='signup'&&kind==='merchant';
    $('branch-name').hidden=!$('business').required;
    if(mode==='signup')$('heading').textContent=registrationTitles[kind];
    const role=mode==='signup'?kind:signInAs;
    description.textContent=accountIntro[role]||defaultIntro;
    intro.querySelector('.aside').hidden=role==='admin'||role==='customer'||mode==='forgot'||mode==='update';
  };
  for(const el of $('modes').children)el.onclick=()=>auth(el.dataset.mode);
  $('reset').onclick=()=>auth('forgot');
  async function run(fn){
    if(busy)return;
    busy=true;flash();$('continue').disabled=true;panel.inert=true;$('tabs').inert=true;$('modes').inert=true;
    try{await fn()}catch(e){flash(errorMessage(e),true)}
    finally{busy=false;$('continue').disabled=false;panel.inert=false;$('tabs').inert=false;$('modes').inert=false}
  }
  $('authform').onsubmit=e=>{
    e.preventDefault();run(async()=>{
      const email=$('email').value.trim(),password=$('password').value;
      $('password').value='';
      if(mode==='forgot'){
        const {error}=await client.auth.resetPasswordForEmail(email,{redirectTo:loginUrl});
        if(error)throw error;auth('login','If this email is registered, check your inbox for the reset link.');return;
      }
      if(mode==='update'){
        const {error}=await client.auth.updateUser({password});if(error)throw error;
        history.replaceState(null,'',loginUrl);await load();flash('Your password has been updated.');return;
      }
      const reply=mode==='signup'?await client.auth.signUp({email,password,options:{emailRedirectTo:loginUrl,data:{
        full_name:$('fullName').value.trim(),phone:$('phone').value.trim(),requested_role:$('kind').value,
        shop_name:$('kind').value==='merchant'?$('business').value.trim():null
      }}}):await client.auth.signInWithPassword({email,password});
      if(reply.error)throw reply.error;
      if(!reply.data.session){auth('login','Check your email for a confirmation link. After confirming, return here and sign in.');return}
      await load();
    });
  };
  $('signout').onclick=()=>run(logout);
  const branches=()=>'<label>Shop<select name="branch" required><option value="">Choose a shop</option>'+me.shops.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.name)+'</option>').join('')+'</select></label>';
  const submit=label=>'<button class="primary">'+label+'</button>';
  const status=v=>'<span class="pill">'+esc(v.replaceAll('_',' '))+'</span>';
  function orders(){
    return card('My orders',me.orders.length?me.orders.map(o=>entry('EC-'+o.order_number,'<p>'+date(o.created_at)+'</p>',status(o.status))).join(''):'<p>No delivery orders yet. WhatsApp enquiries appear separately in your request history.</p>')+
      '<div class="actions">'+link('operations.html#customer','Delivery centre')+link('app.html#orders','Quote requests on this device')+'</div>';
  }
  function shops(){
    return me.shops.map(s=>entry(s.name,'<p>'+(s.mode==='shared'?'Shared counter stock':'Stock set aside for Xpress')+' · Commission '+(s.commission==null?'not set':(s.commission/100).toFixed(2)+'%')+'</p>')).join('')||'<p>No shop assigned yet.</p>';
  }
  function sales(){
    return me.shops.map(s=>card(s.name,'<p class="fine">Recent sales by item. Net amounts use the agreed price and commission at the time of sale. These estimates do not confirm a payment or payout.</p>'+
      (s.sales.length?s.sales.map(v=>entry(v.reference+' · '+v.qty+' × '+v.sku,
        '<p>'+date(v.sold_at)+' · '+(v.kind==='sale'?'Counter':'Online')+' · Gross '+money(v.gross)+' · Fee '+money(v.fee)+'</p>',
        status('Net '+money(v.gross==null||v.fee==null?null:v.gross-v.fee)))).join(''):'<p>No sales recorded.</p>'))).join('')||'<p>No assigned shops.</p>';
  }
  function application(){
    const r=me.request;
    return card('Partner access',(r?'<p>'+esc(r.kind)+' application · '+esc(r.state)+'</p>':'')+
      (r?.state==='pending'?'<p>Xpress will review your application. You can continue shopping while you wait.</p>':
        '<form data-form="apply"><label>Apply to join as<select name="kind"><option value="merchant">Merchant</option><option value="rider">Rider</option></select></label>'+
        textField('name','Shop name and location for merchants','','maxlength="100"')+submit('Send application')+'</form>'));
  }
  function overview(){
    const stock=card(me.role==='admin'?'Merchant inventory':'My shop',shops()+'<div class="actions">'+(me.shops.length?link('stock.html','Open Stock Desk'):'')+(me.role==='admin'?button('Shops','Set up shops'):button('Sales','View sales'))+'</div>','highlight');
    if(me.role==='admin')return grid(stock,card('People and access','<p>Verify applicants, assign merchants to shops and approve riders.</p><div class="actions">'+button('People','Review applications')+'</div>'),
      card('Website editor','<p>Update store information and catalogue prices. Preview a draft before publishing.</p><div class="actions">'+button('Website','Edit website')+'</div>'),
      card('Deliveries','<p>Manage live orders and rider availability.</p><div class="actions">'+link('operations.html#admin','Open dispatch')+'</div>'));
    if(me.role==='merchant')return grid(stock,card('Counter sales','<p>Wait for approval before handing over goods. If the connection fails, check the original receipt before retrying.</p>'));
    if(me.role==='rider')return grid(card('My deliveries',(me.assigned.map(o=>entry('EC-'+o.order_number,'<p>'+esc(o.status.replaceAll('_',' '))+'</p>')).join('')||'<p>No active assignments.</p>')+'<div class="actions">'+link('operations.html#rider','Open rider dashboard')+'</div>','highlight'),card('My orders','<p>Orders you place as a customer appear here separately.</p><div class="actions">'+button('Orders','View orders')+'</div>'));
    return grid(card('My shopping','<p>Browse products or return to your basket for a quote.</p><div class="actions">'+link('products.html','Shop now')+link('checkout.html','Open basket')+'</div>','highlight'),card('My deliveries','<p>'+me.orders.length+' recent delivery orders</p><div class="actions">'+button('Orders','Order history')+link('operations.html#customer','Delivery centre')+'</div>'))+
      (me.request?'<br>'+application():'');
  }
  async function people(){
    const {people}=await account('staff');
    return card('Staff applications','<p>Confirm the applicant’s identity before approving. A merchant will have access to stock and sales at the selected shop.</p>'+
      (people.map(p=>entry(p.name||p.email,'<p>'+esc(p.email)+' · '+esc(p.kind)+' · '+esc(p.branch||p.shop||'')+'</p>'+
        '<form data-form="decision" data-person="'+esc(p.id)+'" data-kind="'+esc(p.kind)+'">'+
        (p.state==='pending'?(p.kind==='merchant'?branches():'')+'<div class="actions"><button class="primary" value="approve">Approve '+esc(p.kind)+'</button><button value="decline" formnovalidate>Decline</button></div>':
          p.state==='approved'?'<button class="danger" value="revoke">Remove staff access</button>':'')+'</form>',status(p.state))).join('')||'<p>No verified applications yet.</p>'));
  }
  function setup(){
    return grid('<div class="stack">'+card('Shops',shops()+'<div class="actions">'+(me.shops.length?link('stock.html','Count stock'):'')+'</div>')+
      card('Add a shop','<form data-form="branch">'+textField('name','Name and location','','required maxlength="100"')+
      '<label>Stock policy<select name="mode"><option value="allocated">Set aside for Xpress</option><option value="shared">Shared with the counter</option></select></label><p class="fine">Use shared stock only if every till can check before selling.</p>'+submit('Create shop')+'</form>')+'</div>',
      '<div class="stack">'+card('Connect a product','<form data-form="item">'+branches()+textField('sku','Local item code or barcode','','required maxlength="100"')+
        textField('product','Xpress product ID','','required maxlength="200"')+textField('variant','Exact variant','standard','required maxlength="120"')+textField('label','Product and pack name','','required maxlength="150"')+
        textField('price','Agreed price per unit (M)','','required type="number" min="0.01" step="0.01" max="9999999.99"')+
        '<p class="fine">Use the catalogue ID from the website editor. Enter a physical count in Stock Desk before reserving.</p>'+submit('Save shop product')+'</form>')+
      card('Online commission','<form data-form="terms">'+branches()+textField('rate','Agreed rate (%)','','required type="number" min="0" max="100" step="0.01"')+
      '<p class="fine">For future online sales reports only. This does not collect fees.</p>'+submit('Save rate')+'</form>')+'</div>')+'<br>'+sales();
  }
  async function load(initial=false){
    const ticket=++epoch;
    const {data:{session}}=await client.auth.getSession();
    if(ticket!==epoch)return;
    if(!session){
      if(initial&&joinAs){$('kind').value=joinAs;auth('signup')}
      else auth('login');
      return;
    }
    currentId=session.user.id;
    let result;
    try{result=await account()}catch(e){if(ticket===epoch){auth('login');flash(errorMessage(e),true)}return}
    if(ticket!==epoch||currentId!==result.id)return;
    me=result;$('authform').reset();$('welcome').hidden=true;$('dashboard').hidden=false;
    if($('inboxLink'))$('inboxLink').textContent=me.role==='admin'?'Open Xpress Manager →':'Quote inbox →';
    $('title').textContent=({admin:'Admin dashboard',rider:'Rider dashboard',merchant:'Merchant dashboard',customer:'My account'})[me.role];
    $('role').textContent='XPRESS CONVENIENCE';$('identity').textContent=[me.name,me.email].filter(Boolean).join(' · ');
    $('tabs').innerHTML=tabs[me.role].map(t=>button(t,t)).join('')+button('refresh','Refresh');
    if(initial&&joinAs&&joinAs!=='customer'&&me.role==='customer'){
      await show('Partner access');
      const choose=panel.querySelector('select[name="kind"]');
      if(choose)choose.value=joinAs;
    }else await show(tabs[me.role].includes(tab)?tab:'Overview');
  }
  async function show(next){
    if(!me||!tabs[me.role].includes(next))return;
    tab=next;const turn=epoch;
    for(const b of $('tabs').children)b.setAttribute('aria-pressed',String(b.dataset.do===next));
    panel.innerHTML='<p>Loading…</p>';
    const html=await ({Overview:overview,Orders:orders,People:people,Shops:setup,Sales:sales,'Partner access':application,Website:editor})[next]();
    if(turn!==epoch||!me)return;
    panel.innerHTML=html;if(next==='Website')bindEditor();
  }
  $('dashboard').addEventListener('submit',e=>{
    const form=e.target,kind=form.dataset.form;if(!kind)return;
    e.preventDefault();
    run(async()=>{
      const data=Object.fromEntries(new FormData(form));let action=kind;
      if(kind==='decision'){
        action=e.submitter.value;data.user=form.dataset.person;data.kind=form.dataset.kind;
        if(!confirm(e.submitter.textContent+' for '+form.parentElement.querySelector('p').textContent+
          (action==='approve'&&data.branch?' at '+form.elements.branch.selectedOptions[0].textContent:'')+'?'))return;
      }
      if(kind==='item')data.price=Math.round(Number(data.price)*100);
      if(kind==='terms')data.bps=Math.round(Number(data.rate)*100);
      if(kind==='apply'&&data.kind==='merchant'&&!data.name.trim()){flash('Enter your shop name and location.',true);return}
      await account(action,data);await load();flash(kind==='apply'?'Application sent for review.':'Changes saved.');
    });
  });
  $('dashboard').addEventListener('click',e=>{
    const target=e.target.closest('[data-do]');if(!target)return;
    const op=target.dataset.do;
    if(op==='refresh')return run(load);
    if(me&&tabs[me.role].includes(op))return run(()=>show(op));
    if(tab==='Website')run(()=>edit(op,target));
  });
  if(!client){flash('Unable to load sign-in. Reconnect and refresh this page.',true);return}
  client.auth.onAuthStateChange((event,session)=>{
    if(event==='PASSWORD_RECOVERY'){auth('update');return}
    if(event==='SIGNED_OUT'||(currentId&&session?.user.id!==currentId)){
      auth('login');if(session)location.reload();
    }
  });
  if(recovery)auth('update');else run(()=>load(true));
  let catalogue;
  async function editor(){
    edition=await account('editor');
    products=Object.assign(Object.create(null),edition.content.products);
    const fields=[['headline','Homepage headline','One Xpress basket.'],['announcement','Announcement','Opening times or a special offer'],['delivery','Delivery information','Delivery details'],['about','About Xpress','About the business'],['phone','WhatsApp number with country code','26663540048']];
    return grid(card('Website editor','<p>Editing version '+edition.version+' · Published version '+edition.live+'</p><div id="copy">'+
      fields.map(([key,title,hint])=>'<label>'+title+'<textarea id="copy-'+key+'" data-key="'+key+'" maxlength="'+(key==='phone'?11:key==='headline'?90:650)+'" placeholder="'+esc(hint)+'">'+esc(edition.content[key])+'</textarea></label>').join('')+'</div>'+
      '<h3>Product name and price</h3><p class="fine">Choose an existing catalogue item. Prices appear in maloti. Update the agreed merchant rate separately under Shops.</p>'+
      '<label>Search by ID or name<input id="find-product" type="search"></label><label>Catalogue item<select id="product-id"></select></label>'+
      '<p id="sku-note" class="fine"></p><label>Public name<input maxlength="140" id="pname"></label><label>Price (M)<input type="number" min="0.01" max="9999999.99" step="0.01" id="pprice"></label>'+
      '<div class="actions">'+button('override','Add to draft')+button('remove','Use original')+'</div>') ,
      '<div class="stack">'+card('Preview','<div id="preview"></div><div class="actions">'+button('save','Save draft')+button('publish','Publish saved draft','primary')+
        '</div><p class="fine">Save your changes before publishing. A blank field restores the original website text.</p>')+
      card('Version history',edition.history.map(h=>entry('Version '+h.id+' · '+(h.published?'Published':'Draft'),'<p>'+date(h.saved_at)+'</p>','<button data-do="restore" data-id="'+h.id+'">Restore draft</button>')).join('')||'<p>No saved changes yet.</p>')+'</div>');
  }
  function draft(){
    const d={products};for(const input of panel.querySelectorAll('[data-key]'))d[input.dataset.key]=input.value.trim();return d;
  }
  function preview(){
    const d=draft();
    $('preview').innerHTML='<div class="preview"><span class="tag">'+esc(d.announcement||'XPRESS CONVENIENCE')+'</span><h2>'+esc(d.headline||'One Xpress basket.')+'</h2><p>'+esc(d.about)+'</p><p>'+esc(d.delivery)+'</p><p>'+esc(d.phone)+'</p>'+
      Object.entries(products).map(([id,p])=>entry(p.name,'<p>'+esc(id)+'</p>',status(money(p.price)))).join('')+'</div>';
  }
  function loadCatalogue(){
    if(!catalogue)catalogue=(async()=>{
      const files=['imported-catalogue','market-catalogue','expanded-catalogue','maseru-essentials','delivery-engine'];
      await Promise.all(files.map(name=>new Promise((resolve,reject)=>{
        const el=document.createElement('script');el.src='assets/'+name+'.js';el.async=false;el.onload=resolve;el.onerror=reject;document.head.append(el);
      })));
      return window.XpressDelivery.products;
    })();
    return catalogue;
  }
  function bindEditor(){
    $('copy').oninput=preview;preview();
    $('sku-note').textContent='Loading products…';
    const select=$('product-id');
    loadCatalogue().then(all=>{
      if(select!==$('product-id'))return;
      function picked(){
        const item=all.find(i=>i.id===select.value),p=products[select.value];
        $('pname').value=p?.name||item?.name||'';
        const price=p?.price||item?.priceMinor;
        $('pprice').value=price?(price/100).toFixed(2):'';
        $('sku-note').textContent=item?'Product ID · '+item.id:'No matching item';
      }
      function search(){
        const term=$('find-product').value.trim().toLowerCase();
        const matches=all.filter(p=>(p.name+' '+p.id).toLowerCase().includes(term)).slice(0,80);
        select.replaceChildren(...matches.map(p=>new Option(p.name+' · '+p.id,p.id)));picked();
      }
      $('find-product').oninput=search;select.onchange=picked;search();
    }).catch(()=>{catalogue=null;if($('sku-note'))$('sku-note').textContent='Catalogue unavailable. Refresh to retry.'});
  }
  async function edit(op,target){
    if(op==='override'||op==='remove'){
      const id=$('product-id').value,name=$('pname').value.trim(),price=Math.round(Number($('pprice').value)*100);
      if(!id)return flash('Select a catalogue item.',true);
      if(op==='override'){
        if(!name||/[<>&"]/.test(name)||!Number.isInteger(price)||price<1||!$('pprice').checkValidity())return flash('Use a plain-text name and a positive price with up to two decimal places.',true);
        products[id]={name,price};
      }else{delete products[id];$('product-id').onchange()}
      preview();flash('Preview updated. Save the draft to keep this change.');return;
    }
    const d={version:edition.version};
    if(op==='save')d.content=draft();
    if(op==='restore'){if(!confirm('Restore this version as a new draft? Unsaved changes will be discarded.'))return;d.id=Number(target.dataset.id)}
    if(op==='publish'){
      const doc=draft();
      if(!edition.version||Object.keys(doc).some(k=>k==='products'?
        JSON.stringify(Object.entries(products).sort())!==JSON.stringify(Object.entries(edition.content.products||{}).sort()):doc[k]!==edition.content[k]))
          return flash('Save the draft before publishing.',true);
      if(!confirm('Publish the saved draft to the customer website now?'))return;
    }
    await account(op,d);await show('Website');flash(op==='publish'?'Published to the website.':'Draft saved. Customers still see the published version.');
  }
})();

