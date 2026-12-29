(() => {
  'use strict';
  const select=document.getElementById('xp-area'), message=document.getElementById('xp-area-message');
  if(!select||!message)return;
  const key='xpress-shopping-area-v1';
  const allowed=['','Naleli','Ha Foso','Maseru','Other'];
  function render(){
    const area=select.value;
    const label=area==='Other'?'your requested area':area;
    message.textContent=area?'For '+label+': delivery availability, fee and arrival will be confirmed with your quote.':'Choose your area. Availability, fees and arrival are confirmed before payment.';
  }
  try{const saved=sessionStorage.getItem(key);if(allowed.includes(saved))select.value=saved;}catch{}
  select.addEventListener('change',()=>{try{if(select.value)sessionStorage.setItem(key,select.value);else sessionStorage.removeItem(key);}catch{}render();});
  render();
})();
