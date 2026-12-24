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
 let visibleIds=new Set(),sound,popup;
 document.addEventListener('pointerdown',()=>{
   try{sound??=new AudioContext();if(sound.state==='suspended')sound.resume().catch(()=>{});}catch{}
 },{passive:true});
 function alertCashier(requests){
   const added=requests.filter(r=>!visibleIds.has(r.id));
   visibleIds=new Set(requests.map(r=>r.id));
   if(!requests.length)popup?.remove();
   if(!added.length)return;
   popup?.remove();
   const msg=popup=document.createElement('div');
   msg.className='web-booking-alert';msg.setAttribute('role','alert');
   msg.textContent='Telegram bronlari · '+requests.length+' ta to‘lovni tekshiring';
   document.body.append(msg);setTimeout(()=>msg.remove(),8000);
   if(sound?.state!=='running')return;
   try{
     const wave=sound.createOscillator(),gain=sound.createGain(),t=sound.currentTime;
     wave.frequency.value=740;gain.gain.setValueAtTime(0.07,t);gain.gain.exponentialRampToValueAtTime(0.001,t+0.32);
     wave.connect(gain).connect(sound.destination);wave.start(t);wave.stop(t+0.33);
   }catch{}
 }
 function readiness(data){
   const status=host.querySelector('[data-readiness]');
   if(!status)return;
   status.textContent=[
     data.recipients?'Telegram xabarlarini oladi · '+data.recipients+' xodim':
       data.accepting?'Avvalgi Telegram ulanishi saqlandi. Sinov xabarini yuborib tekshiring.':
       'Tasdiqlangan xodim yo‘q. Telegramni ulang va sinov xabarini tekshiring.',
     data.testing?'Sinov xabari yuborilmoqda.':data.verified?'Sizning Telegram hisobingiz tasdiqlangan.':'',
     data.enabled&&(!data.contact||!data.address)?'Klub telefoni va manzilini saqlang.':''
   ].filter(Boolean).join(' ');
   status.classList.toggle('web-warning',!data.recipients||data.enabled&&!data.accepting);
   const state=host.querySelector('[data-online-state]');
   state.textContent=data.accepting?'Onlayn bron ochiq':data.enabled?'Yangi bronlar to‘xtatilgan':'Onlayn bron yopiq';
   for(const el of host.querySelectorAll('[data-act=test],[data-act=unlink]'))el.hidden=!data.linked;
   host.querySelector('[data-act=pair]').textContent=data.linked?'Qayta ulash':'Ulash kodi olish';
 }
 function render(data){
   host.innerHTML=`<div class="web-bar"><b>Telegram bronlari · ${data.requests.length}${data.more?'+':''}</b><span data-online-state></span>
   ${data.deposit?`<span>${money(data.deposit)} · •••• ${esc(data.last4)}</span>`:''}<button data-act="refresh">Yangilash</button></div>
   <p data-readiness aria-live="polite"></p>
   <details><summary>Telegramni ulash va to‘lov sozlamalari</summary>
   <p>${data.cloudId?'Klub №'+esc(data.cloudId)+' · ':''}Telegram’da <b>@softechplay_bot</b> ni ochib Start bosing. Bron qilish → Profil → Klub xodimi sifatida ulanish bo‘limiga klub raqami va 10 daqiqalik kodni kiriting. Kodni boshqalarga bermang.</p>
   <button data-act="pair"></button>
   <button data-act="test">Sinov xabarini yuborish</button>
   <button data-act="unlink">Telegramni uzish</button>
   ${data.canConfigure?`<form id="paySettings" class="web-bar">
   <label>Klub telefoni<input name="contact" type="tel" maxlength="22" placeholder="+998901234567" value="${esc(data.contact)}"></label>
   <label>Klub manzili<input name="address" maxlength="160" placeholder="Shahar, ko‘cha, uy" value="${esc(data.address)}"></label>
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
   <div class="web-bar">${r.expired?'<p class="web-warning">Vaqt o‘tgan. Joy bo‘shatildi. To‘lovni tekshiring.</p>':'<button value="approve" class="ok">Pul tushdi, bron qilish</button>'}
   <button value="returned">Pulni qaytardim</button><button value="reject">Pul tushmagan</button></div></form>`).join('')}`;
   readiness(data);
   host.onsubmit=e=>{
     e.preventDefault();
     const form=e.target,f=form.elements;
     if(form.id==='paySettings'){
       const suffix=f.card.value.replace(/ /g,'').slice(-4)||data.last4;
       if(confirm(f.enabled.checked?`Qabul qiluvchi · ${f.recipient.value} · •••• ${suffix}\nHar bir PC uchun ${money(f.deposit.value)}\nKarta egasi bank ilovasidagi ismga mosligini tekshirdingizmi? Klub ro‘yxatga chiqadi.`:'Yangi bronlarni to‘xtatib, sozlamalarni saqlaysizmi?'))
         update({action:'publish',enabled:f.enabled.checked,deposit:Number(f.deposit.value),recipient:f.recipient.value,card:f.card.value,contact:f.contact.value,address:f.address.value});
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
     if(data.pending){notice('Sinov xabari navbatga qo‘shildi.');setTimeout(()=>load(),1500);return;}
     await load(true);
     if(data.bookingId){
       const date=document.getElementById('bookingDate');
       if(date){const d=new Date(row.start);date.value=new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);date.dispatchEvent(new Event('change'));}
       notice('Bron №'+data.bookingId+' tasdiqlandi. Karta depoziti hisobga olindi.');
     }else notice('Saqlandi.');
   }catch(e){notice(e.message);}finally{busy=false;}
 }
 async function load(force=false){
   if(token!==authToken){window.BookingReminders?.clear();token=authToken;last='';visibleIds.clear();popup?.remove();host.replaceChildren();badge.hidden=true;}
   if(loading||!token||document.hidden||(busy&&!force))return;
   loading=true;const session=token;
   try{
     const {reminders,...data}=await api();if(authToken!==session)return;
     if(reminders)window.BookingReminders?.sync(reminders);
     badge.textContent=data.requests.length+(data.more?'+':'');badge.hidden=!data.requests.length;
     alertCashier(data.requests);readiness(data);
     const content=JSON.stringify(data);
     if(!force&&(content===last||host.querySelector('details[open]')||host.contains(document.activeElement)||[...host.querySelectorAll('input[name=ref]')].some(el=>el.value)))return;
     render(data);last=content;
   }catch(e){if(session===authToken&&(force||!last)){last='';host.textContent=e.message;}}
   finally{loading=false;}
 }
 host.onclick=e=>{
   const action=e.target.closest('[data-act]')?.dataset.act;
   if(action==='refresh')load(true);
   if(action==='test'||action==='pair'||(action==='unlink'&&confirm('Telegram aloqasi uzilsinmi?')))update({action});
 };
 window.refreshOnlineBookings=()=>load();
 setInterval(()=>load(),15000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)load();});
 load();
})();
