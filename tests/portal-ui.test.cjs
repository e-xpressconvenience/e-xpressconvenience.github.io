// Node DOM contract tests. No external service, user, password, or email.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require('jsdom');
function file(p){return fs.readFileSync(path.join(__dirname,'..',p),'utf8')}
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(role,page='account.html',suffix=''){
  const dom=new JSDOM(file(page),{url:'https://example.test/'+page+suffix,runScripts:'outside-only'});
  const w=dom.window,doc=w.document;let session=role?{user:{id:'u',email:'person@example.test'}}:null;
  w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};w.confirm=()=>true;
  let callback;const calls=[];
  const who={name:'Test <sample>',id:'u',email:'person@example.test',role,shops:[],assigned:[],orders:[]};
  if(['merchant','admin'].includes(role))who.shops=[{name:'Sample branch',id:'s',sales:[],mode:'shared',duty:role==='admin'?'xpress':'merchant'}];
  const auth={getSession:async()=>({data:{session}}),onAuthStateChange:fn=>callback=fn,
    signUp:async data=>{calls.push(data);return {data:{session:null}}},
    signInWithPassword:async()=>{session={user:{id:'u'}};who.role='customer';return {data:{session}}},
    signOut:async()=>{callback('SIGNED_OUT',null);return {}}};
  const account=async (action='home',data={})=>{
    calls.push({action,data});
    if(action==='staff')return {people:[{name:'A',email:'a@example.test',kind:'merchant',id:'m',state:'pending'}]};
    if(action==='editor')return {content:{},version:0,live:0,history:[]};
    return who;
  };
  const query={select(){return this},eq(){return this},in(){return this},limit(){return this},order(){return this},maybeSingle:async()=>({data:null}),then(resolve){return resolve({data:[]})}};
  const client={auth,from:()=>query,channel:()=>({on(){return this},subscribe(){return this}}),
    rpc:async name=>({data:name==='xp_stock_read'?{shops:who.shops.map(s=>({...s,items:[],holds:[],recent:[]})),at:new Date().toISOString()}:[]})};
  w.XPSession={client,account,logout:auth.signOut,loginUrl:'https://example.test/account.html'};
  if(page==='account.html') w.eval(file('assets/account.js'));
  if(page==='operations.html') w.eval([...doc.querySelectorAll('script:not([src])')].at(-1).textContent);
  if(page==='stock.html'){w.eval(file('assets/stock-api.js'));w.eval(file('assets/stock.js'))}
  return {w,doc,calls,close:()=>w.close(),by:id=>doc.getElementById(id)};
}
test('Homepage registration links preselect the application, never grant access',async t=>{
 for(const [hash,role] of [['#name','customer'],['#merchant','merchant'],['#rider','rider']]){
   const f=fixture(null,'account.html',hash);t.after(f.close);await tick();
   assert.equal(f.by('kind').value,role);assert.equal(f.by('registration').hidden,false);
   assert.equal(f.by('dashboard').hidden,true);assert.equal(f.by('business').required,role==='merchant');
 }
 const customer=fixture('customer','account.html','#rider');t.after(customer.close);await tick();
 assert.equal(customer.doc.querySelector('select[name=kind]').value,'rider');
 assert.ok(!customer.doc.querySelector('a[href="operations.html#rider"]'));
});
for(const role of ['admin','merchant','rider','customer'])test(role+' sees only applicable account tools',async t=>{
 const f=fixture(role);t.after(f.close);await tick();
 const {by,doc}=f;assert.equal(by('dashboard').hidden,false);assert.equal(by('welcome').hidden,true);
 assert.equal(by('identity').querySelector('sample'),null);
 assert.equal(!!doc.querySelector('[data-do=People]'),role==='admin');
 assert.equal(!!doc.querySelector('a[href="stock.html"]'),['admin','merchant'].includes(role));
 assert.equal(!!doc.querySelector('a[href="operations.html#rider"]'),role==='rider');
 if(role==='admin'){
  doc.querySelector('[data-do=People]').click();await tick();
  assert.ok(doc.querySelector('[data-person=m]'));assert.equal(doc.querySelector('select[name=branch]').options.length,2);
  doc.querySelector('[data-do=Website]').click();await tick();
  assert.ok(by('preview'));by('copy-headline').value='Our draft';
  doc.querySelector('[data-do=save]').click();await tick();
  assert.equal(f.calls.find(x=>x.action==='save').data.content.headline,'Our draft');
 }
 by('signout').click();await tick();assert.equal(by('dashboard').hidden,true);assert.equal(by('panel').children.length,0);
});
test('Customer registration, merchant application, sign in',async t=>{
 const f=fixture(null);t.after(f.close);await tick();const {doc,by}=f;
 assert.equal(by('welcome').hidden,false);assert.equal(by('kind').querySelector('option[value=admin]'),null);
 doc.querySelector('[data-mode=signup]').click();by('kind').value='merchant';by('kind').onchange();
 by('email').value='example@example.test';by('password').value='fixture-only';by('fullName').value='Example';
 by('business').value='Shop';by('continue').click();await tick();
 assert.equal(f.calls[0].options.data.requested_role,'merchant');assert.equal(by('password').value,'');
 by('password').value='fixture-only';by('continue').click();await tick();assert.equal(by('dashboard').hidden,false);
});
for(const role of ['admin','rider','customer','merchant'])test('Delivery centre routes '+role,async t=>{
 const f=fixture(role,'operations.html');t.after(f.close);await tick();const {by,doc}=f;
 assert.equal(doc.querySelector('section.panel.active').id,['admin','rider'].includes(role)?role:'customer');
 assert.equal(by('adminTab').style.display!=='none',role==='admin');
 assert.equal(by('openStock').style.display!=='none',['admin','merchant'].includes(role));
 assert.ok(!doc.querySelector('input[type=password]'));
});
for(const role of ['admin','merchant','customer'])test('Shared stock sign-in '+role,async t=>{
 const f=fixture(role,'stock.html');t.after(f.close);await tick();
 assert.equal(f.by('desk').hidden,role==='customer');assert.ok(!f.doc.querySelector('input[type=password]'));
});
test('Website settings update text and exact SKU only',async t=>{
 const dom=new JSDOM('<h1 class="ad-title">Before</h1>',{url:'https://test.example/index.html',runScripts:'outside-only'});
 const w=dom.window;t.after(()=>w.close());
 w.XpressDelivery={products:[{id:'A'},{id:'B'}]};
 w.fetch=async()=>({ok:true,json:async()=>[{content:{headline:'New <b>title</b>',products:{A:{name:'Item',price:899}}}}]});
 w.eval(file('assets/navigation.js'));await w.xpStoreReady;
 assert.equal(w.document.querySelector('h1').textContent,'New <b>title</b>');assert.equal(w.document.querySelector('b'),null);
 assert.equal(w.XpressDelivery.products[0].priceMinor,899);assert.equal(w.XpressDelivery.products[1].priceMinor,undefined);
});

test('The homepage separates shopping, registration and sign in',async t=>{
  const home=new JSDOM(file('index.html'),{url:'https://example.test/'});
  t.after(()=>home.window.close());
  const doc=home.window.document,menu=doc.getElementById('xp-left-drawer');
  assert.equal(doc.querySelector('#xp-left-toggle + .ec-brand').getAttribute('href'),'index.html');
  const has=path=>menu.querySelector('a[href="'+path+'"]');
  assert.ok(has('products.html'));assert.ok(has('account.html'));
  for(const hash of ['name','merchant','rider'])assert.ok(has('account.html#'+hash));
  assert.equal(has('account.html#admin'),null);
  for(const role of ['customer','merchant','rider','admin']){
    const url=has('account.html#signin-'+role);
    const f=fixture(null,'account.html',url.hash);t.after(f.close);await tick();
    assert.equal(f.by('heading').textContent.toLowerCase(),role+' sign in');
    assert.ok(f.by('registration').hidden&&f.by('dashboard').hidden);
    if(role!=='admin'){
      f.doc.querySelector('[data-mode=signup]').click();
      assert.equal(f.by('kind').value,role);
      assert.equal(f.by('business').required,role==='merchant');
    }else{
      assert.ok(f.doc.querySelector('[data-mode=signup]').hidden);
      f.by('reset').click();assert.ok(!f.by('modes').hidden);
      f.doc.querySelector('[data-mode=login]').click();
      assert.equal(f.by('heading').textContent,'Admin sign in');
    }
  }
});
test('A sign-in link never changes permissions',async t=>{
  for(const role of ['customer','merchant','rider','admin']){
    const f=fixture(role,'account.html',role==='admin'?'#signin-customer':'#signin-admin');
    t.after(f.close);await tick();
    assert.equal(!!f.doc.querySelector('[data-do="Website"]'),role==='admin');
    assert.equal(!!f.doc.querySelector('a[href="operations.html#rider"]'),role==='rider');
    assert.equal(!!f.doc.querySelector('a[href="stock.html"]'),['admin','merchant'].includes(role));
  }
});
