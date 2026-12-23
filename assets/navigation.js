// Published public text and catalogue overrides only. Never fetch a staff session here.
window.xpStoreReady=(async()=>{
  const controller=new AbortController();
  const stop=setTimeout(()=>controller.abort(),3000);
  try{
    const r=await fetch('https://zheqnbaiqsyeubakrolm.supabase.co/rest/v1/xp_storefront?select=content,revision&limit=1',{
      headers:{apikey:'sb_publishable_ZPNXLqvhmav9OZ-Up4d-TQ_KCdzerBu'},signal:controller.signal,cache:'no-store',credentials:'omit'
    });
    if(!r.ok)return;
    const settings=(await r.json())[0]?.content;if(!settings)return;
    const page=location.pathname.split('/').pop()||'index.html';
    const change=(selector,value)=>{const el=document.querySelector(selector);if(el&&value)el.textContent=value};
    if(['index.html','app.html'].includes(page)){
      change('h1.ad-title',settings.headline);
      change('.ad-label',settings.announcement);
    }
    if(page==='about.html')change('h1 + p',settings.about);
    if(page==='delivery.html')change('h1 + p',settings.delivery);
    if(/^266[0-9]{8}$/.test(settings.phone)){
      window.xpContact=settings.phone;
      for(const a of document.querySelectorAll('a[href^="tel:+26663540048"], a[href^="https://wa.me/26663540048"]')){
        a.href=a.href.replace('26663540048',settings.phone);
        if(a.href.startsWith('tel:'))a.textContent='+'+settings.phone;
      }
    }
    for(const p of window.XpressDelivery?.products||[]){
      const patch=settings.products?.[p.id];
      if(patch&&Number.isSafeInteger(patch.price)&&patch.price>0&&typeof patch.name==='string'){
        p.priceMinor=patch.price;p.name=patch.name;
        if(window.XpressProductDetails?.[p.id])Object.assign(window.XpressProductDetails[p.id],{name:patch.name,priceMinor:patch.price});
      }
    }
  }catch{/* Original catalogue and quote workflow remain usable offline. */}
  finally{clearTimeout(stop)}
})();
(() => {
 'use strict';
 const menu=document.querySelector('.ec-menu'), nav=document.querySelector('.ec-nav');
 function close(){nav?.classList.remove('is-open');menu?.setAttribute('aria-expanded','false');}
 menu?.addEventListener('click',()=>{const open=nav.classList.toggle('is-open');menu.setAttribute('aria-expanded',String(open));});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){close();menu?.focus();}});
 document.addEventListener('click',e=>{if(!e.target.closest('.ec-header'))close();});
 const key='express-convenience-basket-v1';
 function count(){let cart={};try{cart=JSON.parse(localStorage.getItem(key)||'{}')}catch{};const allowed=[...(window.XpressDelivery?.products||[]).map(p=>p.id)];const n=Object.entries(cart||{}).reduce((n,[id,q])=>n+(allowed.includes(id)&&Number.isInteger(q)&&q>0&&q<=99?q:0),0);document.querySelectorAll('[data-cart-count]').forEach(el=>el.textContent=n);}
 count();window.addEventListener('storage',count);
 let installPrompt;const install=document.querySelector('.ec-install');
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;if(install)install.hidden=false});
 install?.addEventListener('click',async()=>{if(!installPrompt)return;await installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;install.hidden=true;});
 window.addEventListener('appinstalled',()=>{if(install)install.hidden=true;});
 if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
 const appScript=document.createElement('script');appScript.src='assets/app-mode.js?v=35';document.head.append(appScript);
})();
