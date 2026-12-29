(async () => {
  "use strict";
  await window.xpStoreReady;
  const KEY = "express-convenience-basket-v1";
  const LOCATION_KEY = "express-convenience-delivery-location-v1";
  const D = window.XpressDepartments;
  const PRODUCTS = window.XpressDelivery.products.map(p=>({...p,...window.XpressProductDetails?.[p.id],category:D.classify(p)}));
  const displayedImage=p=>p.images?.[0]||p.image||'';
  const hasPrice=p=>(Number.isSafeInteger(p.priceMinor)&&p.priceMinor>0)||(Number.isSafeInteger(p.referencePriceMinor)&&p.referencePriceMinor>0&&p.referenceCurrency==='ZAR');
  const retailReady=p=>/^https:\/\//i.test(displayedImage(p))&&p.photoStatus!=='reference';
  // One shopping card per actual model; colours, capacities and shop variants live inside it.
  // Grouping is conservative: explicit family IDs or an exact Apple iPhone model.
  const M=window.XpressProductModel;
  const groups=new Map();
  for(const p of PRODUCTS){const key=M.groupKey(p);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(p);}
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
  function productSignals(p){
    const row=document.createElement('div');row.className='xp-product-signals';
    const colors=M.listedColors(p,PRODUCTS);
    const r=M.verifiedRating(p);
    const rating=document.createElement('span');rating.className='xp-rating';
    const star=document.createElement('span');star.className='xp-rating-star';star.setAttribute('aria-hidden','true');star.textContent=r?'★':'☆';
    const text=document.createElement('span');text.textContent=r?r.average.toFixed(1)+' ('+r.count+')':'Not yet rated';rating.setAttribute('aria-label',r?r.average.toFixed(1)+' out of 5 from '+r.count+' verified purchases':'Not yet rated');rating.append(star,text);row.append(rating);
    if(colors.length>1){const badge=document.createElement('span');badge.className='xp-color-tag';badge.textContent=colors.length+' colours listed';badge.title=colors.join(', ')+' · availability to confirm';row.append(badge);}
    return row;
  }
  const everyday=window.XpressEveryday;
  const aisleNav=document.getElementById('everyday-aisles');if(aisleNav&&everyday){for(const a of everyday.aisles){const link=document.createElement('a');link.href='products.html?aisle='+a.id;link.textContent=a.name;aisleNav.append(link);}}
  const byId = new Map(PRODUCTS.map(p => [p.id,p]));
  let fallbackCart = {};

  function readCart() {
    let raw;
    try { raw = JSON.parse(localStorage.getItem(KEY) || "{}"); }
    catch { raw = fallbackCart; }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const clean = {};
    for (const [id,qty] of Object.entries(raw)) {
      if (byId.has(id) && Number.isInteger(qty) && qty > 0 && qty <= 99) clean[id] = qty;
    }
    return clean;
  }
  function writeCart(cart) {
    fallbackCart = {...cart};
    try { localStorage.setItem(KEY,JSON.stringify(cart)); } catch {}
    updateCounts(cart);
  }
  function updateCounts(cart=readCart()) {
    const count = Object.values(cart).reduce((sum,qty) => sum + qty,0);
    document.querySelectorAll("[data-cart-count]").forEach(el => { el.textContent=String(count); });
    document.querySelectorAll(".mobile-cart").forEach(el=>el.hidden=count===0);
  }
  function initProducts() {
    const grid=document.querySelector('.catalogue');
    const isShop=document.body.dataset.page==='products';
    const counts=Object.fromEntries(D.departments.map(d=>[d.id,READY.filter(p=>D.matches(p,d.id)).length]));
    const home=document.getElementById('department-grid');const sidebar=document.getElementById('department-sidebar');const groupTargets={};if(sidebar){for(const [key,name] of [['daily','Everyday essentials'],['style','Beauty & style'],['other','Tech, home & more']]){const group=document.createElement('details');group.className='department-group';group.open=key==='daily';const summary=document.createElement('summary');summary.textContent=name;const target=document.createElement('div');group.append(summary,target);sidebar.append(group);groupTargets[key]=target;}}
    for(const department of [{id:'all',name:'All products'},...D.departments]){
      const count=department.id==='all'?READY.length:counts[department.id];
      const target=document.getElementById('department-sidebar');
      if(target){const b=document.createElement('button');b.type='button';b.className='department-filter';b.dataset.filter=department.id;b.textContent=department.name+' · '+(count||'Request');if(department.id==='all')target.prepend(b);else{const key=['superstore','grocery-top-up','food',...D.food,'household','personal-care','oral-care','baby','bulk'].includes(department.id)?'daily':['apparel','health-beauty','beauty','skincare','fragrances','wigs','haircare','nails','beauty-tools','eyewear','sneakers','clothing','fashion-accessories','jewellery','watches'].includes(department.id)?'style':'other';groupTargets[key].append(b);}}
      if(home&&['superstore','apparel','phones','appliances'].includes(department.id)){
        const a=document.createElement('a');a.href='products.html?category='+department.id;a.className='department-tile';
        const collage=document.createElement('div');collage.className='department-preview';
        const candidates=READY.filter(p=>D.matches(p,department.id));
        const selected=[],usedBrands=new Set();
        for(const p of candidates){const brand=(p.displayName||p.name).split(/\s+/)[0].toLowerCase();if(usedBrands.has(brand))continue;selected.push(p);usedBrands.add(brand);if(selected.length===4)break;}
        for(const p of candidates){if(selected.length===4)break;if(!selected.some(s=>s.id===p.id))selected.push(p);}
        for(const p of selected){const img=document.createElement('img');img.src=displayedImage(p);img.alt='';img.loading='lazy';img.onerror=()=>{img.onerror=null;img.src='assets/product-unavailable.svg';};collage.append(img);}
        const label=document.createElement('strong');label.textContent=department.name;
        const sub=document.createElement('span');sub.textContent=count?count+' products to explore →':'Ask us to source →';
        a.append(collage,label,sub);home.append(a);
      }
    }
    const compact=document.getElementById('department-filters');
    if(compact){const label=document.createElement('label');label.textContent='Department ';const select=document.createElement('select');select.id='department-select';for(const d of [{id:'all',name:'All products'},...D.departments]){const o=document.createElement('option');o.value=d.id;o.textContent=d.name;select.append(o);}label.append(select);compact.append(label);}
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
    const display=isShop?READY:featured.slice(0,12);
    const edits=document.getElementById('style-edits');
    if(edits){
      const collections=[['Your hair edit','Make it your look.','wigs',p=>p.category==='wigs'],['Nails & beauty','The finishing touch.','nails',p=>p.category==='nails'],['Shades on','Find your frames.','eyewear',p=>p.category==='eyewear'],['The sneaker edit','Step out your way.','sneakers',p=>/Air Jordan 1/.test(p.name)]];
      for(const [eyebrow,title,cat,test] of collections){const product=READY.find(test);if(!product)continue;const link=document.createElement('a');link.className='style-edit';link.href='products.html?category='+cat;const img=document.createElement('img');img.src=product.image;img.alt=product.name;img.loading='lazy';const small=document.createElement('span');small.textContent=eyebrow;const h=document.createElement('h3');h.textContent=title;const cta=document.createElement('strong');cta.textContent='Shop the edit ↗';link.append(small,h,img,cta);edits.append(link);}
    }

        const shopFloor=document.getElementById('shop-floor-shelves');
    if(shopFloor){
      const collections=[
        {title:'Groceries & Pantry',category:'food',wanted:[/Blue Ribbon Classic Brown Bread/i,/Huletts Sunsweet Brown Sugar 2KG/i,/Tastic Long Grain Parboiled Rice 2kg/i]},
        {title:'Health & Beauty',category:'health-beauty',wanted:[/Colgate Triple Action Toothpaste/i,/Gentle Magic The Skincare Soap/i,/Yardley Lace Perfume/i]},
        {title:'Household & Cleaning',category:'household',wanted:[/OMO Superlift Auto Washing Powder/i,/Sunlight Original Dishwashing Liquid/i,/Baby Soft Fresh White/i]},
        {title:'Grocery Top-Up',category:'grocery-top-up',wanted:[/KOO Baked Beans/i,/Clover.*Milk/i,/Bokomo Weet-Bix/i]}
      ];
      shopFloor.replaceChildren();
      for(const collection of collections){
        const tile=document.createElement('a');tile.href='products.html?category='+collection.category;tile.className='xp-superstore-tile';
        const photo=document.createElement('div');photo.className='xp-superstore-preview';photo.setAttribute('aria-hidden','true');
        const picked=[],seen=new Set();
        const add=p=>{if(!p||seen.has(p.id)||!retailReady(p)||!D.matches(p,collection.category))return;seen.add(p.id);picked.push(p);};
        for(const regex of collection.wanted)add(READY.find(p=>regex.test(p.name)&&D.matches(p,collection.category)));
        for(const p of READY){if(picked.length>=3)break;add(p);}
        for(const p of picked.slice(0,3)){const img=document.createElement('img');img.src=displayedImage(p);img.alt='';img.loading='lazy';img.onerror=()=>img.remove();photo.append(img);}
        const name=document.createElement('strong');name.textContent=collection.title;
        const arrow=document.createElement('span');arrow.textContent='→';arrow.setAttribute('aria-hidden','true');
        const caption=document.createElement('div');caption.className='xp-superstore-caption';caption.append(name,arrow);
        tile.append(photo,caption);shopFloor.append(tile);
      }
    }

    const hero=document.getElementById('hero-product');
    if(hero){for(const test of [p=>/Sunfoil.*2L/i.test(p.name),p=>p.category==='fruit'&&/banana/i.test(p.name),p=>p.category==='dairy'&&/eggs/i.test(p.name),p=>p.category==='bakery'&&/brown/i.test(p.name)]){const product=READY.find(test);if(!product)continue;const box=document.createElement('div');const img=document.createElement('img');img.src=product.image;img.alt=product.name;const label=document.createElement('span');label.textContent=product.name;box.append(img,label);hero.append(box);}}

    const feed=document.getElementById('xp-discover');
    if(!isShop&&feed){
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
        const a=document.createElement('a');a.className='xp-feed-card';a.href='product.html?id='+encodeURIComponent(p.id);a.dataset.productId=p.id;
        const photo=document.createElement('div');photo.className='xp-feed-photo';
        const img=document.createElement('img');img.src=displayedImage(p);img.alt='';img.loading='lazy';img.width=300;img.height=300;img.onerror=()=>{img.onerror=null;img.src='assets/product-unavailable.svg';};photo.append(img);
        const info=document.createElement('div');info.className='xp-feed-info';
        const name=document.createElement('span');name.className='xp-feed-name';name.textContent=p.displayName||p.name;name.title=p.displayName||p.name;
        const price=document.createElement('span');price.className='xp-feed-price';
        const note=document.createElement('small');
        if(Number.isSafeInteger(p.priceMinor)&&p.priceMinor>0){price.textContent=(p.variantCount>1?'From M ':'M ')+money(p.priceMinor);note.textContent='Indicative · stock to confirm';}
        else if(p.referenceCurrency==='ZAR'&&p.referencePriceMinor>0){price.textContent='Request price';note.textContent='SA reference R '+money(p.referencePriceMinor)+' · not an Xpress quote';}
        else {price.textContent='Request price';note.textContent='Sourced to order · stock to confirm';}
        price.append(note);const cta=document.createElement('span');cta.className='xp-feed-cta';cta.textContent='View details →';info.append(name,productSignals(p),price,cta);a.append(photo,info);return a;
      }
      for(const row of feed.querySelectorAll('[data-xp-collection]')){
        const rail=row.querySelector('.xp-feed-track'),prev=row.querySelector('[data-xp-prev]'),next=row.querySelector('[data-xp-next]'),buttons=row.querySelector('.xp-feed-controls');
        const items=pick(row.dataset.xpCollection);if(!items.length){row.hidden=true;continue;}
        rail.replaceChildren(...items.map(preview));
        const update=()=>{const end=rail.scrollWidth-rail.clientWidth;buttons.hidden=end<=2;prev.disabled=rail.scrollLeft<=2;next.disabled=rail.scrollLeft>=end-2;};
        const move=dir=>rail.scrollBy({left:Math.max(rail.clientWidth*.78,120)*dir,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
        prev.addEventListener('click',()=>move(-1));next.addEventListener('click',()=>move(1));rail.addEventListener('scroll',update,{passive:true});window.addEventListener('resize',update,{passive:true});requestAnimationFrame(update);
      }
      for(const promo of feed.querySelectorAll('[data-xp-promo]')){
        const picks=pick(promo.dataset.xpPromo,2);if(!picks.length){promo.hidden=true;continue;}
        const target=promo.querySelector('.xp-promo-products');
        for(const p of picks){const img=document.createElement('img');img.src=displayedImage(p);img.alt='';img.loading='lazy';img.width=300;img.height=300;img.onerror=()=>img.remove();target.append(img);}
      }
      updateCounts();return;
    }
    function createCard(p){
      const card=document.createElement('article');card.className='item';card.dataset.category=p.category;card.dataset.productId=p.id;card.dataset.price=p.priceMinor;card.dataset.search=((p.displayName||p.name)+' '+p.search).toLowerCase();
      const pic=document.createElement('a');pic.href='product.html?id='+encodeURIComponent(p.id);pic.className='item-image';pic.setAttribute('aria-label','View '+p.name);const image=document.createElement('img');image.src=p.images?.[0]||p.image;image.alt=p.photoStatus==='reference'?'Category illustration; exact product photo pending':p.displayName||p.name;image.loading='lazy';image.width=image.height=300;image.onerror=()=>{image.onerror=null;image.src='assets/product-unavailable.svg';};pic.append(image);
      const copy=document.createElement('div');copy.className='item-copy';const tag=document.createElement('span');tag.className='item-tag';tag.textContent=D.label(p.category);const title=document.createElement('h3');const titleLink=document.createElement('a');titleLink.href=pic.href;titleLink.textContent=p.displayName||p.name;title.append(titleLink);
      const note=document.createElement('p');const fresh=Number.isSafeInteger(p.priceMinor)&&p.priceMinor>0;note.textContent=p.priceStatus==='quote_required'?'Sourced on request · stock and delivery to confirm':p.coldChain?'Fresh · handling to confirm':p.bulky?'Large item · delivery quoted':'Sourced to order';
      const bottom=document.createElement('div');bottom.className='item-bottom';const price=document.createElement('span');price.className='price-label';price.textContent=fresh?(p.variantCount>1?'From M ':'Indicative M ')+(p.priceMinor/100).toLocaleString('en-ZA',{minimumFractionDigits:0,maximumFractionDigits:2}):'Request price';const add=document.createElement('a');add.className='button';add.href=pic.href;add.textContent='View product';
      bottom.append(price,add);copy.append(tag,title,productSignals(p));if(p.unitLabel){const unit=document.createElement('small');unit.className='product-unit';unit.textContent=p.unitLabel;copy.append(unit);}const family=window.XpressProductModel.variants(p,PRODUCTS);if(family.length>1){const options=document.createElement('a');options.href=pic.href;options.className='product-options';options.textContent=family.length+' listed variants · confirm exact option and price';copy.append(options);}else if(p.optionLabel){const options=document.createElement('a');options.href=pic.href;options.className='product-options';options.textContent='Choose size / shade preferences';copy.append(options);}copy.append(note,bottom);card.append(pic,copy);card.addEventListener('click',e=>{if(!e.target.closest('a,button,input,select'))location.href=pic.href;});return card;
    }
    
    const filters=[...document.querySelectorAll('[data-filter]')];
    const search=document.getElementById('global-query');
    const empty=document.getElementById('empty-search');
    const params=new URLSearchParams(location.search);let aisle=everyday?.aisles.some(a=>a.id===params.get('aisle'))?params.get('aisle'):null;const aisleChip=document.createElement('button');if(aisle){aisleChip.type='button';aisleChip.className='budget-filter';aisleChip.textContent=everyday.aisles.find(a=>a.id===aisle).name+' · Clear ×';grid.before(aisleChip);aisleChip.onclick=()=>{aisle=null;aisleChip.remove();filterCards();};}let maxPrice=Number(params.get('max'))>0?Number(params.get('max')):null;const budget=document.createElement('button');budget.type='button';budget.className='budget-filter';if(maxPrice){budget.textContent='Under M'+maxPrice+' · Clear ×';grid.before(budget);budget.onclick=()=>{maxPrice=null;budget.remove();filterCards();};}
    let category=params.get('category')||'all';let visibleLimit=isShop?24:12;const more=document.createElement('button');more.type='button';more.className='button outline';more.textContent='Show more products';more.style.marginTop='24px';if(document.body.dataset.page==='products')grid.after(more);more.onclick=()=>{visibleLimit+=24;filterCards();};
    if(category!=='gadgets'&&category!=='all'&&!D.departments.some(d=>d.id===category))category='all';
    if(document.body.dataset.page==='products')search.value=params.get('q')||'';
    let sourcingLimit=18;
    function sourcingLink(p){
      const url=new URL('source.html',location.href);
      url.searchParams.set('q',p.displayName||p.name);
      url.searchParams.set('category',p.category);
      if(p.sourceUrl&&/^https:\/\//i.test(p.sourceUrl))url.searchParams.set('ref',p.sourceUrl);
      if(p.sourceName)url.searchParams.set('seller',p.sourceName);
      return url.href;
    }
    function renderSourcingResults(query){
      const section=document.getElementById('sourcing-shortlist');
      if(!section)return 0;
      const candidates=SOURCING.filter(p=>
        D.matches(p,category)&&
        (!aisle||everyday.matches(p,aisle))&&
        (!maxPrice)&&
        window.XpressSearch.score(p,query)>0
      ).sort((a,b)=>{
        const ab=/^https?:\/\//i.test(a.image||''),bb=/^https?:\/\//i.test(b.image||'');
        return Number(bb)-Number(ab)||Number(!!b.sourceUrl)-Number(!!a.sourceUrl)||a.name.localeCompare(b.name);
      });
      const n=candidates.length,rail=document.getElementById('sourcing-requests');
      if(!rail)return n;
      rail.replaceChildren();
      for(const p of candidates.slice(0,sourcingLimit)){
        const hasPhoto=/^https?:\/\//i.test(p.images?.[0]||p.image||'');
        const a=document.createElement('a');
        a.href=hasPhoto?'product.html?id='+encodeURIComponent(p.id):sourcingLink(p);
        a.className='sourcing-request'+(hasPhoto?' sourcing-request-photo':'');
        if(hasPhoto){const frame=document.createElement('div');frame.className='sourcing-request-image';
          const img=document.createElement('img');img.src=p.images?.[0]||p.image;img.alt=p.name;img.loading='lazy';
          img.onerror=()=>{frame.remove();a.classList.remove('sourcing-request-photo');};
          frame.append(img);a.append(frame);}
        const name=document.createElement('strong');name.textContent=p.displayName||p.name;
        const info=document.createElement('span');
        info.textContent=hasPhoto?'Product photo found · request final sourcing quote ↗':'Reference listing · request exact product photo and quote ↗';
        a.append(name,info);rail.append(a);
      }
      section.hidden=!n;
      const c=document.getElementById('sourcing-count');
      if(c)c.textContent=n+' additional sourcing option'+(n===1?'':'s')+'. Verified photo links are shown where available; final prices, supplier stock and delivery are confirmed before payment.';
      const more=document.getElementById('sourcing-more');
      if(more)more.hidden=n<=sourcingLimit;
      return n;
    }
    document.getElementById('sourcing-more')?.addEventListener('click',()=>{sourcingLimit+=16;renderSourcingResults(search.value.trim());});
    function filterCards(){
      const query=search.value.trim().toLowerCase(),sortMode=document.getElementById('product-sort')?.value||'featured';
      const ranked=display.map(p=>({p,score:window.XpressSearch.score(p,query)})).filter(({p,score})=>
        (!aisle||everyday.matches(p,aisle))&&(!maxPrice||(p.priceMinor>0&&p.priceMinor<maxPrice*100))&&D.matches(p,category)&&score>0);
      if(sortMode==='price-up'||sortMode==='price-down')ranked.sort((a,b)=>{const av=a.p.priceMinor>0?a.p.priceMinor:Infinity,bv=b.p.priceMinor>0?b.p.priceMinor:Infinity;return av===Infinity&&bv===Infinity?0:av===Infinity?1:bv===Infinity?-1:(av-bv)*(sortMode==='price-down'?-1:1);});
      else if(sortMode==='za'||sortMode==='az')ranked.sort((a,b)=>a.p.name.localeCompare(b.p.name)*(sortMode==='za'?-1:1));
      else if(query)ranked.sort((a,b)=>b.score-a.score);
      else if(sortMode==='featured'&&isShop){
        // Make the first screen a balanced retailer's shelf, not 24 similar electronics.
        const preference=['bakery','groceries','oral-care','skincare','fragrances','household','personal-care','breakfast','dairy','tinned','snacks','fruit','vegetables','drinks','beauty','baby','sneakers','clothing','home','appliances','phones','computers','audio'];
        const keyOf=({p})=>category==='all'?(preference.includes(p.category)?p.category:'other-'+p.category):p.name.trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g,'');
        const groups=new Map();
        for(const entry of ranked){const key=keyOf(entry);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(entry);}
        const topScore=p=>/Blue Ribbon Classic Brown Bread|Huletts Sunsweet Brown Sugar 2KG|Colgate Triple Action|Gentle Magic The Skincare Soap|POND'S Perfect Colour Complex|Yardley Lace Perfume|Baby Soft Fresh White|Sunfoil Sunflower Oil 2L/i.test(p.name)?4:/^https?:\/\//.test(p.image||'')?2:0;
        for(const group of groups.values())group.sort((a,b)=>topScore(b.p)-topScore(a.p));
        const order=[...groups.keys()].sort((a,b)=>{const ia=preference.indexOf(a),ib=preference.indexOf(b);return(ia<0?999:ia)-(ib<0?999:ib);});
        const arranged=[];let left=ranked.length;
        while(left>0){for(const key of order){const next=groups.get(key).shift();if(next){arranged.push(next);left--;}}}
        ranked.splice(0,ranked.length,...arranged);
      }
      const sourcingCount=renderSourcingResults(query);
      const visible=ranked.length,frag=document.createDocumentFragment();
      for(const {p}of ranked.slice(0,visibleLimit))frag.append(createCard(p));
      grid.replaceChildren(frag);
      more.hidden=visible<=visibleLimit;
      if(empty){
        empty.hidden=visible!==0||sourcingCount>0;
        const department=category==='all'?null:D.label(category);
        empty.querySelector('h2').textContent=department?department+' — source on request':'Not listed? Let’s look for it.';
        empty.querySelector('p').textContent=query?'Tell us the exact product, size or model. We’ll check sourcing options and send a quote.':'Describe what you need. We confirm stock, price and delivery before you commit.';
        const request=document.getElementById('request-product');
        if(request){const url=new URL('source.html',location.href);if(query)url.searchParams.set('q',search.value.trim());if(category!=='all')url.searchParams.set('category',category);request.href=url.href;request.textContent=department?'Request '+department.toLowerCase()+' →':'Request this product →';}
        document.getElementById('clear-filters').textContent='Browse all listings';
      }
      const result=document.getElementById('result-count');if(result)result.textContent=visible+' photographed product'+(visible===1?'':'s')+(sourcingCount?' · '+sourcingCount+' other sourcing requests':'')+' · final prices and delivery confirmed before payment';
      const selector=document.getElementById('department-select');if(selector)selector.value=category;
      filters.forEach(button=>{const active=button.dataset.filter===category;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));});
      if(isShop){const url=new URL(location.href);category==='all'?url.searchParams.delete('category'):url.searchParams.set('category',category);query?url.searchParams.set('q',search.value.trim()):url.searchParams.delete('q');maxPrice?url.searchParams.set('max',maxPrice):url.searchParams.delete('max');aisle?url.searchParams.set('aisle',aisle):url.searchParams.delete('aisle');history.replaceState(null,'',url);}
    }
    filters.forEach(button=>button.addEventListener('click',()=>{category=button.dataset.filter;visibleLimit=24;filterCards();}));
    if(document.body.dataset.page==='products'){
      search.addEventListener('input',()=>{visibleLimit=24;filterCards();});
      search.form.addEventListener('submit',e=>{e.preventDefault();filterCards();});
      document.getElementById('clear-filters')?.addEventListener('click',()=>{search.value='';category='all';maxPrice=null;aisle=null;aisleChip.remove();budget.remove();filterCards();search.focus();});
      document.getElementById('department-select')?.addEventListener('change',e=>{category=e.target.value;visibleLimit=24;filterCards();});
      document.getElementById('product-sort')?.addEventListener('change',filterCards);
      filterCards();
    }
    if(!isShop)filterCards();
    updateCounts();
  }
  if (["products","home"].includes(document.body.dataset.page)) initProducts();

})();
