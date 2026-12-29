(() => {
'use strict';
const $=s=>document.querySelector(s);
const calc=$('#budget');
if(calc){
 const update=()=>{
  const valid=calc.checkValidity();
  const total=Math.floor(Number($('#budget-total').value)*Number($('#unit').value)+1e-7);
  const reserved=Number($('#reserved').value), count=Number($('#count').value);
  const cap=Math.min(10000,Math.floor((total-reserved)/count));
  const ok=valid && cap>=1 && total>reserved;
  $('#allowance').textContent=ok?cap+' KB':'–';
  $('#calculation').textContent=ok?'('+total+' − '+reserved+') ÷ '+count+' → '+cap+' KB':calc.dataset.error;
  $('#budget-next').hidden=!ok;
  $('#budget-next').href=$('#budget-next').dataset.href+'#kb='+cap;
 };
 calc.addEventListener('input',update);
 calc.addEventListener('submit',e=>e.preventDefault());
 $('#lang').onchange=e=>location.assign(e.target.value);
 update();
} else if($('.batch') && /^#kb=(?:[1-9]\d{0,3}|10000)$/.test(location.hash)){
 const kb=$('#kb');kb.value=location.hash.slice(4);kb.dispatchEvent(new Event('input',{bubbles:true}));
}
})();
(() => {
const menu=document.querySelector('.toolMenu');
if(!menu)return;
document.addEventListener('click',e=>{if(menu.open && !menu.contains(e.target))menu.open=false;});
document.addEventListener('keydown',e=>{if(e.key==='Escape' && menu.open){menu.open=false;menu.querySelector('summary').focus();}});
})();
