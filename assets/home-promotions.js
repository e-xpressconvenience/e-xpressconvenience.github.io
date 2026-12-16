(() => {
'use strict';
document.querySelectorAll('[data-xpress-ads]').forEach(root=>{
 const slides=[...root.querySelectorAll('.ad-slide')],dots=[...root.querySelectorAll('.ad-dot')],controls=root.querySelector('.ad-controls'),prev=root.querySelector('[data-ad-prev]'),next=root.querySelector('[data-ad-next]'),pause=root.querySelector('[data-ad-pause]'),stage=root.querySelector('.ad-stage');
 if(slides.length<2)return;
 const reduce=matchMedia('(prefers-reduced-motion: reduce)');
 let current=0,timer=0,paused=reduce.matches,hover=false,focus=false,animations=[],start=null;
 function reset(){animations.forEach(a=>a.cancel());animations=[];slides.forEach((s,i)=>{s.hidden=i!==current;s.inert=i!==current;s.style.zIndex='';});}
 function playState(){pause.textContent=paused?'▶':'Ⅱ';pause.setAttribute('aria-label',paused?'Play promotions':'Pause promotions');}
 function schedule(){clearTimeout(timer);if(!paused&&!hover&&!focus&&!document.hidden)timer=setTimeout(()=>show(current+1,1),6500);}
 function show(index,direction=1){index=(index+slides.length)%slides.length;if(index===current){schedule();return;}reset();const old=slides[current],incoming=slides[index];current=index;old.inert=true;incoming.hidden=false;incoming.inert=false;incoming.style.zIndex='1';dots.forEach((d,i)=>d.setAttribute('aria-current',String(i===current)));if(reduce.matches||!incoming.animate){reset();}else{const opts={duration:450,easing:'cubic-bezier(.22,.61,.36,1)',fill:'forwards'};const a=old.animate([{transform:'translateX(0)'},{transform:'translateX('+direction*100+'%)'}],opts),b=incoming.animate([{transform:'translateX('+(-direction*100)+'%)'},{transform:'translateX(0)'}],opts);animations=[a,b];b.finished.then(()=>{if(animations.includes(b))reset();}).catch(()=>{});}schedule();}
 controls.hidden=false;reset();playState();prev.addEventListener('click',()=>show(current-1,-1));next.addEventListener('click',()=>show(current+1,1));pause.addEventListener('click',()=>{paused=!paused;playState();schedule();});dots.forEach((d,i)=>d.addEventListener('click',()=>show(i,i>=current?1:-1)));
 root.addEventListener('mouseenter',()=>{hover=true;schedule();});root.addEventListener('mouseleave',()=>{hover=false;schedule();});
 root.addEventListener('focusin',()=>{focus=true;schedule();});root.addEventListener('focusout',e=>{if(!root.contains(e.relatedTarget)){focus=false;schedule();}});
 root.addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();show(current+(e.key==='ArrowRight'?1:-1),e.key==='ArrowRight'?1:-1);}});
 stage.addEventListener('touchstart',e=>{start=e.touches.length===1?[e.touches[0].clientX,e.touches[0].clientY]:null;},{passive:true});
 stage.addEventListener('touchend',e=>{if(!start)return;const x=e.changedTouches[0].clientX-start[0],y=e.changedTouches[0].clientY-start[1];start=null;if(Math.abs(x)>46&&Math.abs(x)>Math.abs(y)*1.4)show(current+(x>0?1:-1),x>0?1:-1);},{passive:true});
 stage.addEventListener('touchcancel',()=>start=null,{passive:true});document.addEventListener('visibilitychange',schedule);reduce.addEventListener?.('change',()=>{if(reduce.matches){paused=true;playState();reset();}schedule();});schedule();
});
})();