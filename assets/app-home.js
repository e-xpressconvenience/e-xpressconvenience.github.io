(async () => {
'use strict';
  await window.xpStoreReady;
const D=window.XpressDepartments,E=window.XpressDelivery,M=window.XpressProductModel;
const key='express-convenience-basket-v1',historyKey='xpress-quote-history-v1';
const read=(k,f)=>{try{return JSON.parse(localStorage.getItem(k)||'null')??f;}catch{return f;}};
const all=E.products.map(p=>({...p,...window.XpressProductDetails?.[p.id],category:D.classify(p)})),byId=new Map(all.map(p=>[p.id,p]));
  const displayedImage=p=>p.images?.[0]||p.image||'';
  const hasPrice=p=>(Number.isSafeInteger(p.priceMinor)&&p.priceMinor>0)||(Number.isSafeInteger(p.referencePriceMinor)&&p.referencePriceMinor>0&&p.referenceCurrency==='ZAR');
  const retailReady=p=>/^https:\/\//i.test(displayedImage(p))&&p.photoStatus!=='reference';
  // One shopping card per actual model; colours, capacities and shop variants live inside it.
  // Grouping is conservative: explicit family IDs or an exact Apple iPhone model.
  
  const groups=new Map();
  for(const p of all){const key=M.groupKey(p);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(p);}
  const READY=[],SOURCING=[];
  for(const group of groups.values()){
    const photographed=group.filter(retailReady),priced=photographed.filter(hasPrice),pictured=photographed;
    const chosenPool=priced.length?priced:pictured.length?pictured:group;
    const chosen=[...chosenPool].sort((a,b)=>{
      // Never compare ZAR retailer references as if they were quoted Xpress prices.
      const tier=x=>x.priceMinor>0?0:x.referencePriceMinor>0?1:2;
      const ap=a.priceMinor>0?a.priceMinor:a.referencePriceMinor>0?a.referencePriceMinor:Infinity;
      const bp=b.priceMinor>0?b.priceMinor:b.referencePriceMinor>0?b.referencePriceMinor:Infinity;
      return tier(a)-tier(b)||ap-bp || Number(/\bblack\b/i.test(b.name))-Number(/\bblack\b/i.test(a.name));
    })[0];
    const listing={...chosen,displayName:M.displayTitle(chosen),variantCount:group.length,
      search:[...new Set(group.map(p=>p.name+' '+(p.search||'')+' '+(p.variantLabel||'')))].join(' ')};
    if(photographed.length)READY.push(listing);else SOURCING.push(listing);
  }

const img=displayedImage;
const ready=p=>/^https:\/\//i.test(img(p))&&p.photoStatus!=='reference'&&(p.priceMinor>0||(p.referenceCurrency==='ZAR'&&p.referencePriceMinor>0));
const unique=(list)=>{const seen=new Set();return list.filter(p=>{const k=M.groupKey(p);if(seen.has(k))return false;seen.add(k);return true;});};
const products=unique(all.filter(ready).sort((a,b)=>(a.priceMinor>0?0:1)-(b.priceMinor>0?0:1)));
const create=(tag,cls,txt)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(txt!=null)n.textContent=txt;return n;};
const categoryIcons=['<path d="M4 8h16l-2 12H6zM8 8l4-6 4 6"/>','<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 18h4"/>','<path d="m8 3-6 5 4 5 2-2v10h8V11l2 2 4-5-6-5a4 4 0 0 1-8 0z"/>','<path d="m12 2 2 6 6 2-6 2-2 6-2-6-6-2 6-2zM20 16v6m-3-3h6"/>','<path d="m3 11 9-8 9 8v10H3zM9 21v-7h6v7"/>','<path d="M3 15c3-1 5-5 6-9l5 4 5 2c2 1 3 3 2 6H3zM3 18h18"/>','<path d="M5 3v9m4-9v9M7 12v9m12-18v18M14 3v9h5"/>','<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'];
[['food','Groceries'],['gadgets','Electronics'],['clothing','Fashion'],['beauty','Beauty'],['home','Home'],['sneakers','Sneakers'],['snacks','Snacks'],['all','More']].forEach(([id,name],i)=>{const a=create('a','xp-department');a.href='products.html?category='+id+'&app=1';const span=create('span');span.innerHTML='<svg class="xp-icon" viewBox="0 0 24 24" aria-hidden="true">'+categoryIcons[i]+'</svg>';a.append(span,create('div','',name));document.getElementById('xp-departments').append(a);});
function renderCards(id,list){const rail=document.getElementById(id);rail.replaceChildren();for(const p of unique(list).slice(0,12)){const a=create('a','xp-card');a.href='product.html?id='+encodeURIComponent(p.id)+'&app=1';const photo=create('img');photo.src=img(p);photo.alt=M.displayTitle(p);photo.loading='lazy';photo.onerror=()=>a.remove();a.append(photo,create('strong','',M.displayTitle(p)),create('small','',p.unitLabel||D.label(p.category)),create('span','xp-price',p.priceMinor>0?'Indicative '+M.money(p.priceMinor):'Retailer R '+(p.referencePriceMinor/100).toFixed(2)),create('span','xp-view','View product →'));rail.append(a);}}
function select(patterns,extra){const selected=patterns.map(re=>products.find(p=>re.test(p.name))).filter(Boolean);return unique([...selected,...extra]);}
    const featuredPatterns=[
      /Blue Ribbon Classic Brown Bread 700/i,/Huletts Sunsweet Brown Sugar 2KG/i,
      /Colgate Triple Action Toothpaste/i,/Gentle Magic The Skincare Soap/i,
      /POND'S Perfect Colour Complex/i,/Yardley Lace Perfume Body Spray/i,
      /Baby Soft Fresh White 2-Ply Toilet Paper/i,/Sunfoil Sunflower Oil 2L/i,
      /Nivea Rich Nourishing Body Lotion 400ml/i,/Tastic Long Grain Parboiled Rice 2kg/i,
      /OMO Superlift Auto Washing Powder/i,/Clover.*Milk/i
    ];
    const featured=[],used=new Set();
    for(const re of featuredPatterns){const p=READY.find(p=>re.test(p.name));if(p&&!used.has(p.id)){featured.push(p);used.add(p.id);}}
    for(const category of ['dairy','fruit','bakery','household','groceries','skincare','oral-care','fragrances']){if(featured.length>=12)break;const p=READY.find(p=>D.matches(p,category)&&!used.has(p.id));if(p){featured.push(p);used.add(p.id);}}
    const feed=document.getElementById('xp-discover');
    if(feed){
      // The homepage is a curated preview. The category screen still owns the complete catalogue.
      const pick=(cat,limit=8)=>{
        if(cat==='featured')return featured.slice(0,limit);
        const pool=READY.filter(p=>D.matches(p,cat));
        const priced=pool.filter(hasPrice),rest=pool.filter(p=>!hasPrice(p));
        const ordered=[...priced,...rest],out=[],brands=new Set();
        const preferred=cat==='phones'?[/iPhone 16 Plus/i,/Samsung Galaxy S25/i,/iPhone 17/i]:cat==='appliances'?[/Blender/i,/Air Fryer/i,/Kettle/i]:[];
        for(const re of preferred){const p=ordered.find(x=>re.test(x.name)&&!out.some(y=>y.id===x.id));if(p){out.push(p);brands.add(p.name.split(/\s+/)[0].toLowerCase());if(out.length===limit)return out;}}
        for(const p of ordered){const brand=p.name.split(/\s+/)[0].toLowerCase();if(brands.has(brand))continue;brands.add(brand);out.push(p);if(out.length===limit)return out;}
        for(const p of ordered){if(!out.some(x=>x.id===p.id))out.push(p);if(out.length===limit)break;}
        return out;
      };
      const money=n=>(n/100).toLocaleString('en-ZA',{minimumFractionDigits:n%100?2:0,maximumFractionDigits:2});
      function preview(p){
        const a=document.createElement('a');a.className='xp-feed-card';a.href='product.html?id='+encodeURIComponent(p.id)+'&app=1';a.dataset.productId=p.id;
        const photo=document.createElement('div');photo.className='xp-feed-photo';
        const img=document.createElement('img');img.src=displayedImage(p);img.alt='';img.loading='lazy';img.width=300;img.height=300;img.onerror=()=>{img.onerror=null;img.src='assets/product-unavailable.svg';};photo.append(img);
        const info=document.createElement('div');info.className='xp-feed-info';
        const name=document.createElement('span');name.className='xp-feed-name';name.textContent=p.displayName||p.name;name.title=p.displayName||p.name;
        const price=document.createElement('span');price.className='xp-feed-price';
        const note=document.createElement('small');
        if(Number.isSafeInteger(p.priceMinor)&&p.priceMinor>0){price.textContent=(p.variantCount>1?'From M ':'M ')+money(p.priceMinor);note.textContent='Indicative price';}
        else if(p.referenceCurrency==='ZAR'&&p.referencePriceMinor>0){price.textContent='R '+money(p.referencePriceMinor);note.textContent='Retailer reference';}
        else {price.textContent='Request price';note.textContent='Sourced to order';}
        price.append(note);info.append(name,price);a.append(photo,info);return a;
      }
      for(const row of feed.querySelectorAll('[data-xp-collection]')){
        const rail=row.querySelector('.xp-feed-track'),prev=row.querySelector('[data-xp-prev]'),next=row.querySelector('[data-xp-next]'),buttons=row.querySelector('.xp-feed-controls');
        const items=pick(row.dataset.xpCollection);if(!items.length){row.hidden=true;continue;}
        rail.replaceChildren(...items.map(preview));
        const update=()=>{const end=rail.scrollWidth-rail.clientWidth;buttons.hidden=end<=2;prev.disabled=rail.scrollLeft<=2;next.disabled=rail.scrollLeft>=end-2;};
        const move=dir=>rail.scrollBy({left:Math.max(rail.clientWidth*.78,120)*dir,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
        prev.addEventListener('click',()=>move(-1));next.addEventListener('click',()=>move(1));rail.addEventListener('scroll',update,{passive:true});window.addEventListener('resize',update,{passive:true});document.addEventListener('visibilitychange',update);requestAnimationFrame(update);
      }
      for(const promo of feed.querySelectorAll('[data-xp-promo]')){
        const picks=pick(promo.dataset.xpPromo,2);if(!picks.length){promo.hidden=true;continue;}
        const target=promo.querySelector('.xp-promo-products');
        for(const p of picks){const img=document.createElement('img');img.src=displayedImage(p);img.alt='';img.loading='lazy';img.width=300;img.height=300;img.onerror=()=>img.remove();target.append(img);}
      }
      // Continue initialising the app's order history and navigation.
    }
else if(document.getElementById('xp-essentials')){
renderCards('xp-essentials',select([/Blue Ribbon.*Bread/i,/Huletts.*Brown Sugar/i,/Sunfoil.*2L/i,/eggs/i,/milk/i,/salt/i,/banana/i,/rice/i],products.filter(p=>D.matches(p,'food'))));
renderCards('xp-beauty',select([/Colgate Triple Action/i,/Nivea.*Lotion/i,/Gentle Magic/i,/Pond.s/i,/Yardley.*Perfume/i,/roll.on/i],products.filter(p=>D.matches(p,'personal-care')||D.matches(p,'beauty'))));
renderCards('xp-style',select([/iPhone 16\b/i,/Samsung Galaxy/i,/Nike/i,/Adidas/i,/headphones/i,/watch/i],products.filter(p=>D.matches(p,'gadgets')||D.matches(p,'sneakers')||D.matches(p,'clothing'))));
}
const details=read('xpress-delivery-details-v2',{});if(details.address)document.getElementById('xp-location-text').textContent=String(details.address).slice(0,70);
function history(){const rows=read(historyKey,[]);return Array.isArray(rows)?rows.filter(r=>r&&Array.isArray(r.items)&&typeof r.at==='string'):[];}
function showHistory(){const rows=history(),container=document.getElementById('xp-orders-list');container.replaceChildren();document.getElementById('xp-clear-history').hidden=!rows.length;if(!rows.length){const box=create('div','xp-order');box.append(create('h2','','No requests on this device'),create('p','','Build a basket and request a quote. You can return here to review the handoff.' ));const a=create('a','xp-view','Start shopping →');a.href='products.html?app=1';box.append(a);container.append(box);}
for(const r of rows){const box=create('article','xp-order');box.append(create('h2','','Quote request opened'),create('p','xp-note',new Date(r.at).toLocaleString('en-ZA')),create('p','xp-note','Awaiting confirmation from Xpress · WhatsApp handoff only'));if(r.quoteRef){const ref=create('p','xp-note',r.quoteRef);ref.style.overflowWrap='anywhere';box.append(ref);}for(const item of r.items){const p=byId.get(item.id);if(p)box.append(create('p','',p.name+' × '+item.quantity));}const b=create('button','','Add these items to basket');b.type='button';b.onclick=()=>{const cart=E.cleanCart(read(key,{}));for(const item of r.items){if(byId.has(item.id)&&Number.isInteger(item.quantity)&&item.quantity>0)cart[item.id]=Math.min(99,(cart[item.id]||0)+item.quantity);}try{localStorage.setItem(key,JSON.stringify(cart));location.href='checkout.html?app=1';}catch{b.textContent='Unable to save basket';}};box.append(b);container.append(box);}
const repeat=unique(rows.flatMap(r=>r.items.map(x=>byId.get(x.id)).filter(p=>p&&ready(p))));document.getElementById('xp-repeat').hidden=!repeat.length;renderCards('xp-repeat-list',repeat);}
document.getElementById('xp-clear-history').onclick=()=>{if(confirm('Clear quote request history saved on this device?')){try{localStorage.removeItem(historyKey);}catch{}showHistory();}};
function route(){const orders=location.hash==='#orders';document.getElementById('xp-home').hidden=orders;document.getElementById('xp-orders').hidden=!orders;showHistory();scrollTo(0,0);}
route();window.addEventListener('hashchange',route);window.addEventListener('pageshow',showHistory);
})();
