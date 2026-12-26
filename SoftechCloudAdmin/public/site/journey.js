// No business APIs, personal-data storage, external analytics or automatic messages.
const motionPreference=matchMedia('(prefers-reduced-motion: reduce)');
const revealElements=[...document.querySelectorAll('.feature,.cinema-heading,.order-copy,.help-strip')];
if('IntersectionObserver' in window&&!motionPreference.matches){
 const revealObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add('is-visible');revealObserver.unobserve(entry.target);}}),{threshold:.08});
 revealElements.forEach(element=>{element.classList.add('reveal-ready');revealObserver.observe(element);});
 motionPreference.addEventListener('change',event=>{if(event.matches){revealObserver.disconnect();revealElements.forEach(element=>element.classList.add('is-visible'));}});
}
const orderForm=document.getElementById('order-form');
const result=document.getElementById('order-result'),draft=document.getElementById('order-draft'),status=document.getElementById('order-status');
const byId=id=>document.getElementById(id);
const seats=byId('seats'), pcs=orderForm.elements.pcs;
const money=value=>String(value).replace(/\B(?=(\d{3})+(?!\d))/g,' ')+' so‘m';
const pricing=byId('pricing');
let includeQuote=false;
const source=new Map([['instagram','Instagram'],['telegram','Telegram']]).get(new URLSearchParams(location.search).get('utm_source'));
function resetDraft(){
  result.hidden=true;
  draft.value='';
  status.textContent='';
}
function quote(){
  if(!seats.validity.valid)return null;
  const plan=pricing.querySelector('[name=plan]:checked');
  const term=pricing.querySelector('[name=months]:checked');
  const months=Number(term.value),discount=Number(term.dataset.discount);
  const price=Number(plan.dataset.price),count=seats.valueAsNumber;
  const gross=price*count*months,amount=gross*(100-discount)/100;
  const name=plan.closest('label').querySelector('.plan-name').textContent;
  return {name,price,count,months,discount,gross,amount};
}
function refresh(){
  const q=quote();
  byId('plan-name').textContent=q?.name||'';
  byId('breakdown').textContent=q?money(q.price)+' × '+q.count+' PC × '+q.months+' oy':'';
  byId('total').classList.toggle('error',!q);
  byId('total').textContent=q?money(q.amount):'1 dan 10 000 gacha butun PC sonini kiriting.';
  byId('average').textContent=q?(q.months===1?'1 oylik jami to‘lov':q.months+' oy uchun jami · Oyiga '+money(q.amount/q.months)):'';
  byId('saving').textContent=q?.discount?q.discount+'% chegirma bilan '+money(q.gross-q.amount)+' tejaysiz.':'';
  byId('chosen').textContent=q&&includeQuote?'Sinovdan keyin: '+q.name+' · '+q.months+' oy · '+money(q.amount):'';
  orderForm.querySelector('.selection').hidden=!q||!includeQuote;
  for(const button of pricing.querySelectorAll('[data-step]')){
    button.disabled=!!q && (button.dataset.step==='1'?q.count===10000:q.count===1);
  }
}
function syncCount(){
  includeQuote=true;
  pcs.value=seats.value;
  resetDraft();
  refresh();
}
pricing.addEventListener('input',syncCount);
for(const button of pricing.querySelectorAll('[data-step]')){
  button.addEventListener('click',()=>{
    seats.value=seats.validity.valid?seats.valueAsNumber+Number(button.dataset.step):1;
    syncCount();
  });
}
byId('use-quote').addEventListener('click',event=>{
  if(!seats.reportValidity())return event.preventDefault();
  syncCount();
});
orderForm.addEventListener('input',event=>{
  resetDraft();
  if(event.target===pcs){seats.value=pcs.value;refresh();}
});
orderForm.addEventListener('submit',event=>{
  event.preventDefault();
  seats.value=pcs.value;
  refresh();
  const q=quote();
  if(!q)return pcs.reportValidity();
  const data=new FormData(orderForm);
  const field=name=>String(data.get(name)||'').trim();
  const phone=field('phone');
  for(const key of ['club','city']){
    if(!field(key)){status.textContent='Klub nomi va shaharni kiriting.';orderForm.elements[key].focus();return;}
  }
  if(phone&&!/^\+?\d{9,15}$/.test(phone.replace(/[\s()-]/g,''))){
    status.textContent='Telefon raqamini tekshiring yoki maydonni bo‘sh qoldiring.';
    orderForm.elements.phone.focus();
    return;
  }
  draft.value=[
    'Assalomu alaykum! Klubim uchun Softech Business’ning 14 kunlik bepul sinovini olmoqchiman.',
    'Klub: '+field('club'),'Shahar: '+field('city'),'Kompyuterlar: '+q.count+' ta',
    includeQuote?'Sinovdan keyin qiziqtirgan tarif: '+q.name+', '+q.months+' oy'+(q.discount?' ('+q.discount+'% chegirma)':''):'',
    includeQuote?'Obuna hisob-kitobi: '+money(q.amount):'',
    phone?'Telefon: '+phone:'',field('note')?'Izoh: '+field('note'):'',
    source?'Softech haqida '+source+' orqali bildim.':''
  ].filter(Boolean).join('\n');
  result.hidden=false;
  status.textContent='So‘rov matni tayyor. Hali yuborilmadi.';
  byId('order-result-title').focus();
});
byId('copy-order').addEventListener('click',async()=>{
  const text=draft.value;
  try{
    await navigator.clipboard.writeText(text);
    if(draft.value===text)status.textContent='Nusxalandi. Telegramni ochib, matnni @softech_support chatiga joylang va yuboring.';
  }catch{
    if(draft.value!==text)return;
    draft.focus();draft.select();
    status.textContent='Avtomatik nusxalash imkoni bo‘lmadi. Belgilangan matnni qo‘lda nusxalab, Telegramda yuboring.';
  }
});
refresh();
byId('prepare-order').disabled=false;
