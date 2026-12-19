(()=>{
 const host=document.getElementById('onlineBooking'),badge=document.getElementById('onlineCount');
 if(!host||!badge)return;
 const esc=s=>String(s??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
 const money=n=>Number(n).toLocaleString('ru-RU')+' so‘m';
 const time=s=>new Date(s).toLocaleString('ru-RU',{day:'numeric',month:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Tashkent'});
 const notice=text=>{const p=host.querySelector('[role=status]');if(p)p.textContent=text;};
 let loading=false,busy=false,last='',token=null;
 const uuid=()=>crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
 async function api(body){
   const r=await fetch('/api/bookings/online',{method:body?'POST':'GET',headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},
     ...(body?{body:JSON.stringify({requestId:uuid(),...body})}:{}),cache:'no-store'});
   const data=await r.json();if(!r.ok)throw Error(data.error||'So‘rov bajarilmadi.');return data;
 }
 function render(data){
   host.innerHTML=`<div class="web-bar"><b>Telegram bronlari · ${data.requests.length}${data.more?'+':''}</b><span>${data.accepting?'Onlayn bron ochiq':data.enabled?'Yangi bronlar to‘xtatilgan':'Onlayn bron yopiq'}</span>
   ${data.deposit?`<span>${money(data.deposit)} · •••• ${esc(data.last4)}</span>`:''}<button data-act="refresh">Yangilash</button></div>
   <details><summary>Telegramni ulash va to‘lov sozlamalari</summary>
   <p>${data.cloudId?'Klub №'+esc(data.cloudId)+' · ':''}Telegram’da <b>@softechplay_bot</b> ni ochib Start bosing. Bron qilish → Profil → Klub xodimi sifatida ulanish bo‘limiga klub raqami va 10 daqiqalik kodni kiriting. Kodni boshqalarga bermang.</p>
   <button data-act="pair">${data.linked?'Qayta ulash':'Ulash kodi olish'}</button>${data.linked?' <button data-act="unlink">Telegramni uzish</button>':''}
   ${data.canConfigure?`<form id="paySettings" class="web-bar">
   <label>Har bir PC uchun depozit, so‘m<input name="deposit" type="number" required min="1" max="100000000" step="1" value="${data.deposit||''}"></label>
   <label>Karta egasi<input required maxlength="70" name="recipient" value="${esc(data.recipient)}"></label>
   <label>Qabul qiluvchi karta<input name="card" inputmode="numeric" maxlength="19" autocomplete="off" ${data.last4?'':'required'} placeholder="${data.last4?'Saqlangan •••• '+esc(data.last4):'16 raqam'}"></label>
   <label><input name="enabled" type="checkbox" ${data.enabled?'checked':''}> Klubni ro‘yxatga chiqarish</label>
   <button>Saqlash</button></form><p>Faqat pul qabul qiluvchi karta raqamini kiriting. CVV, amal qilish muddati yoki SMS kodini kiritmang.</p>`:'<p>Karta va depozitni klub egasi sozlaydi.</p>'}
   </details><p role="status"></p>
   ${data.requests.map(r=>`<form class="web-request" data-id="${r.id}"><div><b>№${r.id} · ${(r.seats||[r]).map(p=>'PC-'+p.pc+' · '+esc(p.room)).join(', ')}</b><p>${time(r.start)}${r.vip?' dan · VIP Postpaid':' — '+time(r.end)} · Toshkent</p>
   <p>${esc(r.name)} · ${esc(r.phone)}</p><p>${r.notified?'Botga yuborildi':'Bot yetkazishi tasdiqlanmagan'}</p></div>
   <div><b>${money(r.deposit)} · •••• ${esc(r.sender)} → •••• ${esc(r.last4)}</b>
   <p>Mijoz xabar berdi. Bank tarixini tekshiring.</p>
   <input name="ref" placeholder="Bank operatsiyasi ID" autocomplete="off" maxlength="64"></div>
   <div class="web-bar">${r.expired?'<p>Vaqt o‘tgan</p>':'<button value="approve" class="ok">Pul tushdi, bron qilish</button>'}
   <button value="returned">Pulni qaytardim</button><button value="reject">Pul tushmagan</button></div></form>`).join('')}`;
   host.onsubmit=e=>{
     e.preventDefault();
     const form=e.target,f=form.elements;
     if(form.id==='paySettings'){
       if(confirm('To‘lov rekvizitlari va klub ko‘rinishini saqlaysizmi?'))
         update({action:'publish',enabled:f.enabled.checked,deposit:Number(f.deposit.value),recipient:f.recipient.value,card:f.card.value});
       return;
     }
     const row=data.requests.find(x=>x.id===Number(form.dataset.id)),action=e.submitter?.value;
     if(!action||!row)return;
     if(action!=='reject'&&!f.ref.value)return notice('Bank operatsiyasi ID raqamini kiriting.');
     if(confirm(`${(row.seats||[row]).map(p=>'PC-'+p.pc).join(', ')} · ${money(row.deposit)} · ${esc(row.name)}\n${e.submitter.textContent}?`))
       update({action,id:row.id,amount:row.deposit,checked:true,reference:f.ref.value},row);
   };
 }
 async function update(body,row){
   if(busy)return;busy=true;
   const session=authToken;
   try{
     const data=await api(body);
     if(session!==authToken)return;
     if(data.code){
       notice('Bir martalik kod · '+data.code+' · 10 daqiqa amal qiladi.');
       setTimeout(()=>{if(host.querySelector('[role=status]')?.textContent.includes(data.code))notice('Kod muddati tugadi.');},600000);
       return;
     }
     await load(true);
     if(data.bookingId){
       const date=document.getElementById('bookingDate');
       if(date){const d=new Date(row.start);date.value=new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);date.dispatchEvent(new Event('change'));}
       notice('Bron №'+data.bookingId+' tasdiqlandi. Karta depoziti hisobga olindi.');
     }else notice('Saqlandi.');
   }catch(e){notice(e.message);}finally{busy=false;}
 }
 async function load(force=false){
   if(token!==authToken){window.BookingReminders?.clear();token=authToken;last='';host.replaceChildren();badge.hidden=true;}
   if(loading||!token||document.hidden||(busy&&!force))return;
   loading=true;const session=token;
   try{
     const {reminders,...data}=await api();if(authToken!==session)return;
     if(reminders)window.BookingReminders?.sync(reminders);
     badge.textContent=data.requests.length+(data.more?'+':'');badge.hidden=!data.requests.length;
     const content=JSON.stringify(data);
     if(!force&&(content===last||host.querySelector('details[open]')||host.contains(document.activeElement)||[...host.querySelectorAll('input[name=ref]')].some(el=>el.value)))return;
     render(data);last=content;
   }catch(e){if(session===authToken&&(force||!last)){last='';host.textContent=e.message;}}
   finally{loading=false;}
 }
 host.onclick=e=>{
   const action=e.target.closest('[data-act]')?.dataset.act;
   if(action==='refresh')load(true);
   if(action==='pair'||(action==='unlink'&&confirm('Telegram aloqasi uzilsinmi?')))update({action});
 };
 window.refreshOnlineBookings=()=>load();
 setInterval(()=>load(),15000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)load();});
 load();
})();
