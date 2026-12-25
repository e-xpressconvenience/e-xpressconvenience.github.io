const {JSDOM}=require('jsdom'),fs=require('fs'),assert=require('node:assert/strict');
const read=p=>fs.readFileSync(p,'utf8');
(async()=>{
 for(const role of ['guest','customer','merchant','admin']){
 const dom=new JSDOM(read('quotes.html'),{url:'https://example.com/quotes.html',runScripts:'outside-only'});
 const w=dom.window,doc=w.document;
 let requests=[];
 const line={name:'<img src=x>',qty:1,variant:'standard',price:2500,bps:1000};
 const data={open:true,admin:role==='admin',branches:1,offers:1,quotes:role==='merchant'?[]:[{ref:'abc',mine:role==='customer',created:new Date().toISOString(),items:[line],area:'Naleli',state:role==='customer'?'held':'requested',total:2500,fee:0,parcels:role==='admin'?[{shop:'shop',state:'pending',lines:[line]}]:null}],inbox:role==='merchant'?[{ref:'abc',shop:'shop',branch:'x',state:'pending',lines:[line]}]:[]};
 w.XPSession={client:{auth:{onAuthStateChange(){},getSession:async()=>({data:{session:role==='guest'?null:{user:{id:role}}}})},rpc:async(n,{op})=>{requests.push(op);return {data}}}};
 w.confirm=()=>true;
 w.eval(read('assets/quotes.js'));await new Promise(setImmediate);
 const txt=doc.body.textContent;
 assert.equal(doc.querySelectorAll('img').length,0);
 if(role==='admin')assert(txt.includes('Xpress Manager')&&txt.includes('Request supplier confirmation'));
 if(role==='merchant')assert(txt.includes('Confirm stock')&&!txt.includes('Naleli'));
 if(role==='guest')assert(txt.includes('Sign in or register'));
 if(role==='customer'){
 const btn=[...doc.querySelectorAll('button')].find(b=>b.textContent==='Accept M25.00');btn.click();await new Promise(setImmediate);assert.deepEqual(requests,['list','accept','list']);
 }
 dom.window.close();console.log(role,'OK');
 }
})();
