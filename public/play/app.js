import {makeRequest,open} from '/mobile/crypto.js';
import {keyOf,roomNames,planFor,mapMarkup} from './seat-plan.js';
let seatMode='map',planZoom=0.62;

const tg=window.Telegram?.WebApp, $=s=>document.querySelector(s), app=$('#app'), nav=$('nav');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>n==null?'Kassada aniqlanadi':Number(n).toLocaleString('ru-RU')+' so‘m';
const icons={reload:'M20 11a8 8 0 1 0-2 6M20 4v7h-7',pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',search:'M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',pc:'M3 4h18v13H3zM12 17v4M8 21h8',list:'M3 5h18v16H3zM7 3v5M17 3v5M3 10h18M8 15l3 3 5-5',back:'m14 6-6 6 6 6',arrow:'m9 6 6 6-6 6',user:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-2a8 6 0 0 1 16 0v2',copy:'M9 9h12v12H9zM5 15H3V3h12v2'};
const icon=(k,n=21)=>`<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[k]}"/></svg>`;
const qs=new URLSearchParams(location.search);
// QR data selects a public listing only. The relay still validates Telegram initData.
function launchClub(){
 const init=new URLSearchParams(tg?.initData||'');
 const param=init.get('start_param')||tg?.initDataUnsafe?.start_param||qs.get('tgWebAppStartParam');
 if(init.getAll('start_param').length>1||qs.getAll('tgWebAppStartParam').length>1||qs.getAll('club').length>1)return null;
 const raw=param?String(param).match(/^club_([1-9]\d{0,15})$/)?.[1]:qs.get('club');
 if(!param&&!qs.has('club'))return '';
 return /^[1-9]\d{0,15}$/.test(raw)&&Number.isSafeInteger(Number(raw))?raw:null;
}
const qrClub=launchClub();
const time=t=>new Date(+new Date(t)+18000000).toISOString().slice(11,16);
const date=t=>new Date(+new Date(t)+18000000).toISOString().slice(0,10);
const short=t=>date(t).slice(5).split('-').reverse().join('.');
const span=r=>r.vip?`${short(r.start)} · ${time(r.start)} dan · VIP Postpaid`:`${short(r.start)} · ${time(r.start)} – ${date(r.start)===date(r.end)?'':short(r.end)+' '}${time(r.end)}`;
const pc=n=>'PC-'+String(n).padStart(2,'0');
const statuses={PARTIAL:'Turli holatlar',PAYMENT:'To‘lov kutilmoqda',WAITING:'Tekshiruvda',CONFIRMED:'Tasdiqlandi',APPROVED:'Tasdiqlandi',REJECTED:'Pul topilmadi',CANCELLED:'Bekor qilindi',EXPIRED:'Vaqt tugadi',WITHDRAWN:'Qaytarib olindi',RETURNED:'Pul qaytarildi',ACTIVE:'Seans boshlandi',COMPLETED:'Yakunlandi',NO_SHOW:'Mijoz kelmadi'};
let screen='clubs',clubs=[],club,nowOffset=0,query='',city='',start,duration=60,room='',picked=[],slots,requestId,toastTimer,selected,working=false;
const now=()=>Date.now()+nowOffset;
// Use only the signed account's history. The legacy global play-clubs list
// cannot prove ownership and is intentionally never read.
let historyClubs=[],scope='',profileLoaded=false,profileRequest;
const fallbackName=id=>'Klub №'+id;
const recent=()=>historyClubs.map(c=>clubs.find(row=>row.id===c.id)||c);
function remember(c){
 historyClubs=[{id:c.id,name:c.name||fallbackName(c.id)},...historyClubs.filter(x=>x.id!==c.id)].slice(0,100);
}
function contact(r){
 return [r.address?'<span>'+esc(r.address)+'</span>':'',/^\+998\d{9}$/.test(r.contact)?'<a href="tel:'+r.contact+'">'+r.contact+'</a>':''].filter(Boolean).join(' · ');
}
// Only compact, read-only confirmation details. No payer, card, staff or
// payment form fields. Recover the cache only after a signed profile lookup.
function lastProof(id){
 if(!scope)return [];
 try{
  const data=JSON.parse(localStorage.getItem('play-proof-'+scope)||'{}');
  return (data[id]||[]).filter(r=>Number.isFinite(r.saved)&&now()-r.saved<7*86400000);
 }catch{return [];}
}
function saveProof(id,rows,replace=false){
 if(!scope)return;
 try{
  const key='play-proof-'+scope;
  const saved=JSON.parse(localStorage.getItem(key)||'{}');
  const current=replace?[]:lastProof(id).filter(r=>!rows.some(row=>row.id===r.id));
  for(const r of rows){
    if(!['CONFIRMED','WAITING','PARTIAL','ACTIVE'].includes(r.state))continue;
    current.push({id:r.id,bookingId:r.bookingId,start:r.start,end:r.end,vip:r.vip,deposit:r.deposit,state:r.state,
      pcs:seatNames(r),contact:r.contact,address:r.address,saved:now()});
  }
  saved[id]=current.slice(-30);
  const active=Object.entries(saved).map(([k,list])=>[k,list.filter(r=>now()-r.saved<7*86400000)])
    .filter(([,list])=>list.length).sort((a,b)=>b[1].at(-1).saved-a[1].at(-1).saved).slice(0,30);
  localStorage.setItem(key,JSON.stringify(Object.fromEntries(active)));
 }catch{} // Storage quota must not affect live bookings.
}
function proofView(id){
 const proof=lastProof(id);
 return '<p class="hint warn">Klub bilan aloqa uzildi. Qayta pul yubormang. Telegramdagi tasdiqni tekshiring.</p>'+
 proof.map(r=>`<section class="box flow"><small>Oxirgi ma’lumot · ${esc(short(r.saved))} ${esc(time(r.saved))}</small>
 <b>${r.bookingId?'Bron №'+Number(r.bookingId):'So‘rov №'+Number(r.id)} · ${esc(statuses[r.state]||'')}</b><span>${esc(r.pcs)}</span>
 <span>${esc(span(r))}</span><span>Depozit · ${money(r.deposit)}</span>${contact(r)}</section>`).join('');
}
function toast(text){$('#notice').textContent=text;$('#notice').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#notice').hidden=true,5000);}
const button=(action,title,cls='primary',value='')=>`<button type="button" class="${cls}" data-do="${action}" data-id="${esc(value)}">${title}</button>`;
const empty=(title,body)=>`<div class="box empty">${icon('pc',34)}<h3>${title}</h3><p>${body}</p></div>`;
let active,displayedSlot,clubsUntil=0;
const keys=new Map();
function keepKey(id,publicKey){
 if(publicKey?.kty==='RSA'&&publicKey.n)keys.set(id,{publicKey,until:Date.now()+30000});
}
function pending(title,detail){
 show('opening','<section class="box flow waiting"><h2>'+esc(title)+'</h2><p>'+esc(detail)+'</p><div></div><div></div></section>');
}
async function run(fn,replace=false,background=false){
 if(active){
   if(active.writing||(!replace&&!active.background))return;
   active.feedback?.remove();
   active.controller.abort();
 }
 const task={controller:new AbortController(),background,writing:false};
 const feedback=setTimeout(()=>{
   if(active===task&&!background&&screen!=='opening'){
     const note=document.createElement('div');
     note.className='pending-note';note.setAttribute('role','status');
     note.textContent=task.writing?'Tasdiq kutilmoqda…':'Ma’lumot yangilanmoqda…';
     document.body.append(note);task.feedback=note;
   }
 },500);
 active=task;
 working=!background;
 document.body.classList.toggle('busy',working);
 if(working){app.setAttribute('aria-busy','true');$('#notice').hidden=true;}
 try{await fn();}
 catch(e){
   if(active!==task||background)return;
   if(screen==='opening'||!app.innerHTML)show('error',empty('Ulanib bo‘lmadi',esc(e.message||'Internetni tekshiring.'))+button('clubs','Klublarga qaytish'));
   else toast(e.message||'Aloqani tekshiring.');
 }finally{
   clearTimeout(feedback);task.feedback?.remove();
   if(active===task){
     active=null;working=false;document.body.classList.remove('busy','saving');app.removeAttribute('aria-busy');
   }
 }
}
async function api(path,data,signal){
 const timer=AbortSignal.timeout(11000);
 const limit=signal&&AbortSignal.any?AbortSignal.any([timer,signal]):timer;
 signal?.throwIfAborted();
 const r=await fetch('/api/mobile/'+path,{cache:'no-store',signal:limit,...(data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
 const v=await r.json();signal?.throwIfAborted();
 if(!r.ok)throw Error(v.error||'Ulanish amalga oshmadi.');
 return v;
}
async function relay(body,id=club.id,signal=active.controller.signal){
 if(!tg?.initData)throw Error('Davom etish uchun ilovani Telegram botidan oching.');
 const task=active;
 if(!['slots','mine','queue'].includes(body.action)){
   task.writing=true;document.body.classList.add('saving');
 }
 const cached=keys.get(id);
 let publicKey=cached?.until>Date.now()?cached.publicKey:null;
 for(let attempt=0;attempt<2;attempt++){
   if(!publicKey){
     publicKey=(await api('connection?club='+id,null,signal)).publicKey;
     keepKey(id,publicKey);
   }
   const {job,key,aad}=await makeRequest(publicKey,id,{method:'POST',path:'/api/player',body});
   const queued=await api('player',{...job,initData:tg.initData,agentN:publicKey.n},signal);
   // Only a definite refusal before insertion permits a fresh envelope.
   if(queued.success===false&&queued.keyChanged===true){keys.delete(id);publicKey=null;continue;}
   const limit=Date.now()+31000;
   let delay=140;
   while(Date.now()<limit){
     await new Promise(r=>setTimeout(r,delay));
     signal.throwIfAborted();
     const reply=await api('result',{id:job.id,receipt:job.receipt},signal);
     if(reply.state==='EXPIRED')break;
     if(reply.state!=='DONE'){
       delay=Math.min(1600,Math.ceil(delay*1.65));
       continue;
     }
     const data=await open(key,reply.result,aad+':reply');
     signal.throwIfAborted();
     if(data.status!==200)throw Error(data.body.error||'Kassa amalni qabul qilmadi.');
     const serverNow=Date.parse(data.serverTime);
     if(Number.isFinite(serverNow))nowOffset=serverNow-Date.now();
     return data.body;
   }
   keys.delete(id);
   throw Error('Kassa javobi kechikdi. Qayta pul yubormang. Bronlarimni tekshiring.');
 }
 throw Error('Kassa qayta ulanmoqda. Qayta tekshiring.');
}
function show(page,html){
 const changed=screen!==page;screen=page;app.innerHTML=html;
 if(changed)window.scrollTo(0,0);
 nav.innerHTML=[['clubs','pc','Klublar'],['mine','list','Bronlarim'],['profile','user','Profil']].map(([key,i,t])=>button(key,icon(i)+t,(page==='details'?'clubs':page==='ticket'?'mine':page==='review'?'profile':page)===key?'active':'')).join('');
 if(['opening','details','ticket','review'].includes(page))tg?.BackButton?.show();else tg?.BackButton?.hide();
}
async function fetchClubs(){
 const data=await api('clubs?keys=1',null,active.controller.signal);
 for(const c of data.clubs)keepKey(Number(c.id),data.publicKeys?.[c.id]);
 clubsUntil=Date.now()+12000;
 clubs=data.clubs.map(c=>Number(c.id)===22&&c.name?.trim()==='Yangi Game Club'?{...c,name:'Iskaloto'}:c);
 nowOffset=data.now-Date.now();
}
async function openQrClub(){
 const signal=active.controller.signal;
 if(!qrClub){
   show('qr',empty('Klub havolasi yaroqsiz','QR kodni qayta skanerlang yoki klubni ro‘yxatdan tanlang.')+button('clubs','Barcha klublar'));
   return;
 }
 if(!tg?.initData){
   show('qr',`<section class="box flow"><h1>Klub №${qrClub}</h1><p>Bo‘sh kompyuter va vaqt tanlash uchun Telegram’da davom eting.</p>
     <a class="primary open-bot" href="https://t.me/softechplay_bot?startapp=club_${qrClub}" rel="noopener">Telegram’da ochish ${icon('arrow',18)}</a></section>`);
   nav.hidden=true;return;
 }
 show('qr',empty('Klub №'+qrClub,'Bo‘sh kompyuterlar tekshirilmoqda…'));
 try{
   await fetchClubs();
   const target=clubs.find(c=>String(c.id)===qrClub);
   if(target)return await choose(target);
   show('qr',empty('№'+qrClub+' klub hozir onlayn bron qabul qilmayapti','Keyinroq aynan shu klubni qayta tekshiring.')+qrActions());
 }catch(e){
   if(signal.aborted)throw e;
   show('qr',empty('Klub №'+qrClub+' bilan aloqa o‘rnatilmadi','Internetni tekshirib, qayta urinib ko‘ring.')+qrActions());
 }
}
function qrActions(){
 return '<div class="flow">'+button('qr-retry','Qayta tekshirish')+button('clubs','Barcha klublar','secondary')+'</div>';
}
async function directory(force=false){
 if(!tg?.initData){
   show('clubs',`<section class="hero"><img src="/play/pad.svg" alt=""><small>SOFTECH PLAY</small><h1>O‘yin uchun<br>joy tanlang</h1><p>Telegram orqali klub va kompyuterni band qiling.</p></section>
     <section class="box flow"><h3>Telegram orqali kirish</h3><p>@softechplay_bot ichida Start, so‘ng «Bron qilish» tugmasini bosing.</p>
     <a href="https://t.me/softechplay_bot" class="primary open-bot" rel="noopener">Telegram’da ochish ${icon('arrow',18)}</a></section>`);
   nav.hidden=true;return;
 }
 if(force||Date.now()>=clubsUntil){
   if(!app.innerHTML)pending('Klublar','Ochiq klublar yuklanmoqda…');
   await fetchClubs();
 }
 if(!clubs.some(c=>c.city===city))city='';
 show('clubs',`<section class="hero"><img src="/play/pad.svg" alt=""><small>GAME CLUB</small><h1>O‘yin uchun<br>joy tanlang</h1><p>Klub, vaqt va kompyuterni o‘zingiz tanlang.</p></section>
 <label class="search">${icon('search')}<input id="q" type="search" placeholder="Klub yoki shaharni qidirish" aria-label="Qidirish" value="${esc(query)}"></label>
 <div class="rail">${['',...new Set(clubs.map(c=>c.city).filter(Boolean))].map(c=>button('city',esc(c||'Barchasi'),city===c?'on':'',c)).join('')}</div><div id="list"></div>`);
 $('#q').oninput=e=>{query=e.target.value;list();};list();
}
function list(){
 const items=clubs.filter(c=>(!city||c.city===city)&&(c.name+' '+c.city+' №'+c.id).toLowerCase().includes(query.toLowerCase().trim()));
 $('#list').innerHTML=`<div class="line"><h2>Ochiq klublar</h2><small>${items.length} ta klub</small></div>`+(items.map((c,i)=>button('club',`<span class="avatar t${c.id%4}">${esc(c.name.trim().slice(0,2).toUpperCase())}</span><span class="text"><b>${esc(c.name)}</b><small>№${Number(c.id)} · ${icon('pin',14)}${esc(c.city)}</small></span><span class="dot">Ochiq</span><span class="arrow">${icon('arrow',17)}</span>`,'item',c.id)).join('')||empty(clubs.length?'Klub topilmadi':'Ochiq klub yo‘q',clubs.length?'Qidiruv yoki shaharni o‘zgartiring.':'Klublar onlayn bronni yoqqanda bu yerda ko‘rinadi.'));
}
const end=()=>start+duration*60000;
const interval=()=>({start:new Date(start).toISOString(),...(duration===0?{vip:true}:{end:new Date(end()).toISOString()})});
async function choose(c){
 pending(c.name,'Bo‘sh kompyuterlar va tariflar tekshirilmoqda…');
 club=c;remember(c);room='';duration=60;start=Math.ceil((now()+900000)/900000)*900000;
 await loadSlots();
}
async function loadSlots(){
 const selectedTime=start;
 const data=await relay({action:'slots',...interval()});
 if(duration===0&&!data.vip)throw Error('Klub serveri VIP bronni qo‘llamaydi.');
 slots=data;picked=[];requestId=crypto.randomUUID();
 displayedSlot={start:selectedTime,duration};
 if(!data.pcs.some(p=>keyOf(p)===room))room=data.pcs.length?keyOf(data.pcs[0]):'';
 start=selectedTime;details();
}
function details(){
 const old=$('#order'),oldFields=old?Object.fromEntries(new FormData(old)):null;
 const choices=slots.pcs.filter(p=>keyOf(p)===room),rooms=roomNames(slots.pcs);
 const plan=planFor(choices,slots.rooms),mapOn=plan&&seatMode==='map';
 const oldMap=$('.seat-map'),scroll=oldMap&&oldMap.dataset.room===room?[oldMap.scrollLeft,oldMap.scrollTop]:[0,0];
 const deposit=slots.deposit*picked.length;
 const total=picked.some(p=>p.estimate==null)?null:picked.reduce((n,p)=>n+p.estimate,0);
 const times=Array.from({length:96},(_,i)=>Date.parse(date(start)+'T00:00:00+05:00')+i*900000).filter(v=>v>now()+300000&&v<=now()+604800000);
 show('details',`<div class="flow"><div>${button('clubs',icon('back',16)+'Klublar','link back')}<h1>${esc(club.name)}</h1><p>№${Number(club.id)} · ${esc(club.city)} · Toshkent vaqti</p></div>
 <div class="rail days">${Array.from({length:8},(_,i)=>{
 const t=now()+i*86400000;
 return button('day',`<span>${i===0?'Bugun':i===1?'Ertaga':['Yak','Du','Se','Cho','Pa','Ju','Sha'][new Date(t+18000000).getUTCDay()]}</span><b class="n">${short(t).slice(0,2)}</b>`,date(t)===date(start)?'on':'',date(t));}).join('')}</div>
 <div class="row"><label>Boshlanishi<select id="start">${times.map(t=>`<option value="${t}" ${t===start?'selected':''}>${time(t)}</option>`).join('')}</select></label><label>Seans turi va vaqt<select id="duration"><option value="0" ${duration===0?'selected':''}>VIP Postpaid</option>${[30,60,90,120,180,240].map(m=>`<option value="${m}" ${m===duration?'selected':''}>${m%60?m+' daqiqa':m/60+' soat'}</option>`).join('')}</select></label></div>
 ${duration===0?'<p class="hint">VIP Postpaid · Tugash vaqti ochiq. Hisob seans ochilgandan yopilguncha amaldagi tarif bo‘yicha yuradi. Keyingi broni bor PC’ni tanlab bo‘lmaydi.</p>':''}
 <div class="line"><h2>Kompyuter tanlang</h2><small>${choices.filter(p=>p.free).length} ta bo‘sh</small></div>
 ${rooms.size>1?`<div class="rail seat-rooms">${[...rooms].map(([id,label])=>button('room',esc(label),id===room?'on':'',id)).join('')}</div>`:`<b>${esc(rooms.get(room))}</b>`}
 ${plan?`<div class="plan-tools">${button('map','Xarita',mapOn?'on':'')}${button('list','Ro‘yxat',!mapOn?'on':'')}
 ${mapOn?'<button type="button" data-do="smaller" aria-label="Kichraytirish">−</button><button type="button" data-do="larger" aria-label="Kattalashtirish">+</button>':''}</div>`:''}
 ${mapOn?mapMarkup(plan,picked,planZoom,esc):`<div class="grid">${choices.map(p=>`<button aria-pressed="${picked.includes(p)}" class="${picked.includes(p)?'on':''}" data-do="seat" data-id="${esc(p.id)}" ${p.free?'':'disabled'}>${icon('pc',24)}${pc(p.number)}</button>`).join('')}</div>`}
 ${!choices.some(p=>p.free)?'<p class="hint warn">Boshqa xona yoki vaqtni tanlang.</p>':mapOn?'':'<small class="slot">Kulrang kompyuterlar bron uchun yopiq</small>'}
 ${picked.length?`<form id="order" class="flow box"><div class="line"><h3>${picked.length} ta PC</h3><b>${span({start,end:end(),vip:duration===0})}</b></div><div class="chosen">${picked.map(p=>button('unpick',esc(rooms.get(keyOf(p)))+' · '+pc(p.number)+' ×','secondary',p.id)).join('')}</div><p>${duration===0?'Guruhning boshlang‘ich soatlik tarifi':'Taxminiy o‘yin narxi'} · ${money(total)}<br>Depozit seans hisobidan ayriladi. Kutish muddati ${slots.graceMinutes} daqiqa.</p>
 <div class="hint">${contact(slots)}</div>
 <label>Ismingiz<input required name="name" aria-label="Ismingiz" autocomplete="given-name" minlength="2" maxlength="60" placeholder="Ism"></label>
 <label>Telefon raqamingiz<input required name="phone" aria-label="Telefon raqamingiz" type="tel" autocomplete="tel" inputmode="tel" placeholder="+998 90 123 45 67"></label>
 <div class="bill line">Depozit<b>${money(deposit)}</b></div>
 ${picked.length>1?`<small>${picked.length} × ${money(slots.deposit)} · Bitta o‘tkazma qiling.</small>`:''}
 <small>Davom etsangiz, ismingiz va raqamingiz tanlangan klubga bron uchun beriladi.</small>
 <button class="primary">To‘lovga o‘tish ${icon('arrow',18)}</button></form>`:''}</div>`);
 $('#start').onchange=e=>run(()=>changeTime(+e.target.value,duration),true);
 $('#duration').onchange=e=>run(()=>changeTime(start,+e.target.value),true);
 $('.days .on')?.scrollIntoView({inline:'center',block:'nearest'});
 $('.seat-rooms .on')?.scrollIntoView({inline:'nearest',block:'nearest'});
 const map=$('.seat-map');
 if(map){map.dataset.room=room;map.scrollTo(...scroll);}
 if(oldFields&&$('#order'))for(const key of ['name','phone'])$('#order').elements[key].value=oldFields[key]||'';
 if(picked.length)$('#order').onsubmit=e=>{e.preventDefault();const form=Object.fromEntries(new FormData(e.target));
 const digits=form.phone.replace(/[ ()-]/g,'');
 if(!/^(?:\+?998)?\d{9}$/.test(digits)){
   e.target.elements.phone.focus();return toast('Telefon raqamini +998 90 123 45 67 ko‘rinishida kiriting.');
 }
 form.phone=digits.length===9?'+998'+digits:digits.startsWith('+')?digits:'+'+digits;
 run(async()=>{
 const roomIds=picked.every(p=>Number.isSafeInteger(p.roomId))?picked.map(p=>p.roomId):undefined;
 const r=await relay({...form,action:'submit',requestId,roomIds,...(picked.length===1?{pc:picked[0].id}:{pcs:picked.map(p=>p.id)}),deposit,...interval()});ticket(r);
 });};
}
async function changeTime(t,d){
 const signal=active.controller.signal;
 start=t;duration=d;
 if(t===displayedSlot.start&&d===displayedSlot.duration){details();return;}
 try{await loadSlots();}
 catch(e){
   if(!signal.aborted){start=displayedSlot.start;duration=displayedSlot.duration;details();}
   throw e;
 }
}
const seatNames=r=>(r.seats||[r]).map(p=>pc(p.pc)).join(', ');
function item(r){
 const group=r.seats?.length>1;
 const members=(r.seats||[]).map(p=>`<p>${group?pc(p.pc)+' · '+esc(p.room)+' · '+money(p.deposit):''}${group&&p.status?' · '+esc(statuses[p.status]||p.status):''}${p.actualStart?' · '+short(p.actualStart)+' '+time(p.actualStart)+(p.plannedEnd?' – '+time(p.plannedEnd):''):''}${group&&p.refund?' · Qaytim '+money(p.refund):''}</p>`).join('');
 return `<div class="line"><h3>${group?r.seats.length+' ta PC':pc(r.pc)+' · '+esc(r.room)}</h3><span class="tag ${['CONFIRMED','ACTIVE'].includes(r.state)?'good':['PAYMENT','WAITING'].includes(r.state)?'':'dim'}">${esc(statuses[r.state]||r.state)}</span></div><b>${span(r)}</b>${members}<p>So‘rov №${r.id} · Depozit ${money(r.deposit)}${r.vip?'<br>VIP · Yakuniy summa o‘ynalgan vaqtga bog‘liq.':''}</p>`;
}
function ticket(r){
 selected=r;
 saveProof(club.id,[r]);
 const payment=r.state==='PAYMENT',expired=r.state==='EXPIRED';
 const allowClaim=payment||(expired&&now()<r.deadline+86400000);
 show('ticket',`<div class="flow">${button('mine',icon('back',16)+'Bronlarim','link')}<h1>${esc(club.name)}</h1><div class="box flow">${item(r)}${contact(r)}</div>
 ${payment&&r.paymentPaused?'<p class="hint warn">Klub to‘lov qabul qilishni to‘xtatdi. Pul yubormang. Avval o‘tkazgan bo‘lsangiz, quyida xabar bering.</p>':''}
 ${payment&&!r.paymentPaused?`<section class="card flow"><div class="line"><small>Karta egasi</small><small id="remaining" role="timer">${time(r.deadline)} gacha</small></div><h2>${esc(r.recipient)}</h2><div class="line"><strong>${esc(r.card?.match(/.{1,4}/g)?.join(' '))}</strong>${button('copy',icon('copy'),'copy')}</div><h2>${money(r.deposit)}</h2></section>
 <p>Bank ilovasida depozitni aynan shu kartaga o‘tkazing. Keyin bu yerga qayting. Klub pul tushganini tekshirgach, bron tasdiqlanadi.</p>`:''}
 ${expired?'<p class="hint warn">To‘lov oynasi yopildi. Yangi pul yubormang. Avval o‘tkazgan bo‘lsangiz, quyida xabar bering.</p>':''}
 ${expired&&!allowClaim?'<p>To‘lov bo‘yicha klub bilan bog‘laning.</p>':''}
 ${allowClaim?`<form id="claim" class="flow"><label>Pul yuborgan kartangizning oxirgi 4 raqami<input name="sender" required maxlength="4" pattern="[0-9]{4}" inputmode="numeric" autocomplete="off" placeholder="1234"></label><button class="primary">${money(r.deposit)} o‘tkazdim</button></form>${button('withdraw','Pul yubormadim, bekor qilish','secondary')}`:''}
 ${r.state==='WAITING'&&Date.parse(r.start)<=now()?'<p class="hint warn">Bron vaqti o‘tdi. Joy saqlanmaydi. To‘lovni aniqlashtirish uchun klubga murojaat qiling.</p>':''}
 ${r.state==='WAITING'?'<p class="hint">Xabaringiz kassaga yetdi. Pulni qayta yubormang. Xodim bankdan tekshirgach, holat shu yerda yangilanadi.</p>':''}
 ${r.state==='CONFIRMED'?`<p class="hint">${r.seats?.length>1?'Guruh broni':'Bron №'+r.bookingId} tasdiqlandi. ${time(r.noShowAt)} gacha kassaga murojaat qiling.</p>`:''}
 ${r.state==='REJECTED'?'<p class="hint warn">Klub pul tushganini tasdiqlamadi. Pul yuborgan bo‘lsangiz chek bilan klubga murojaat qiling.</p>':''}
 ${r.refund?`<p>Karta qaytimi tasdiqlandi · ${money(r.refund)}</p>`:['CANCELLED','NO_SHOW'].includes(r.state)?'<p>Qaytimni klub bilan tekshiring.</p>':''}
 ${button('refresh','Holatni tekshirish','secondary')}</div>`);
 if($('#claim'))$('#claim').onsubmit=e=>{
   e.preventDefault();
   const sender=e.target.elements.sender.value;
   run(async()=>{
     try{ticket(await relay({action:'paid',id:r.id,sender,deposit:r.deposit}));}
     catch(error){disconnected(recent(),error);}
   });
 };
}
function disconnected(known,error){
 show('mine',`<div class="flow"><h1>Bronlarim</h1><div class="rail">${known.map(c=>button('history',esc(c.name),club.id===c.id?'on':'',c.id)).join('')}</div>
   ${empty('Bronlar yuklanmadi',esc(error.message))}${proofView(club.id)}${button('refresh','Qayta tekshirish')}</div>`);
}
async function mine(id=club?.id){
 const signal=active.controller.signal;
 pending('Bronlarim','Bronlar holati tekshirilmoqda…');
 if(!profileLoaded)await loadProfile();
 signal.throwIfAborted();
 const known=recent();
 if(!known.length&&!profileLoaded)return show('mine',empty('Bronlarni tekshirib bo‘lmadi','Telegram orqali qayta kiring yoki qayta tekshiring.')+button('refresh','Qayta tekshirish'));
 const preferred=known.find(c=>c.id===id);
 if(!known.length)return show('mine',empty('Hozircha bron yo‘q','Klubni tanlang va qulay vaqtni belgilang.')+button('clubs','Klublarga o‘tish'));
 // The last visited club may only have been browsed. Search a small number
 // of recent clubs on first open, without polling every club in the profile.
 const candidates=preferred?[preferred]:known.slice(0,3);
 // A single offline cashier must not hold up bookings from other clubs.
 // Stagger the reads so the usual first match needs just one request.
 const group=new AbortController();
 const cancel=()=>group.abort();
 signal.addEventListener('abort',cancel,{once:true});
 const failures=[],emptyResults=[];
 let match;
 try{
   match=await Promise.any(candidates.map(async(candidate,index)=>{
     if(index)await new Promise(done=>setTimeout(done,index*400));
     group.signal.throwIfAborted();
     let result;
     try{result=await relay({action:'mine'},candidate.id,group.signal);}
     catch(error){failures[index]={candidate,error};throw error;}
     if(result.requests.length)return {candidate,data:result};
     emptyResults[index]={candidate,data:result};
     throw Error('No reservations');
   }));
 }catch{
   signal.throwIfAborted();
   const failed=failures.find(f=>f&&lastProof(f.candidate.id).length)||failures.find(Boolean);
   if(failed){club=failed.candidate;return disconnected(known,failed.error);}
   match=emptyResults.find(Boolean);
 }finally{signal.removeEventListener('abort',cancel);cancel();}
 signal.throwIfAborted();
 club=match.candidate;
 const data=match.data;
 saveProof(club.id,data.requests,true);
 show('mine',`<div class="flow"><h1>Bronlarim</h1><div class="rail">${known.map(c=>button('history',esc(c.name),club.id===c.id?'on':'',c.id)).join('')}</div>
 ${data.requests.map(r=>`<section class="box flow">${item(r)}${button('ticket',r.state==='PAYMENT'?'To‘lovga qaytish':'Batafsil','secondary',r.id)}</section>`).join('')||empty('Bu klubda bron topilmadi',known.length>1?'Yuqoridan boshqa klubni tanlab tekshiring.':'Shu klubda yangi bron qilishingiz mumkin.')}${button('clubs','Klublarga o‘tish','secondary')}</div>`);
}
let staffLinks=[];
const roleTitle=role=>role==='club_owner'?'Klub egasi':'Administrator';
async function loadProfile(){
 if(!tg?.initData)return;
 if(profileRequest)return profileRequest;
 profileRequest=api('booking-visit',{initData:tg.initData,history:true}).then(data=>{
   staffLinks=data.staff||[];
   if(!Array.isArray(data.clubs)||!(/^[a-f0-9]{64}$/).test(data.scope))return;
   scope=data.scope;
   for(const id of data.clubs)if(Number.isSafeInteger(id)&&id>0&&!historyClubs.some(c=>c.id===id))
     historyClubs.push({id,name:fallbackName(id)});
   const cached=new Set(historyClubs.filter(c=>lastProof(c.id).length).map(c=>c.id));
   historyClubs.sort((a,b)=>Number(cached.has(b.id))-Number(cached.has(a.id)));
   if(selected&&club&&screen==='ticket')saveProof(club.id,[selected]);
   profileLoaded=true;
 }).catch(()=>{}).finally(()=>{profileRequest=null;});
 return profileRequest;
}
function profile(){
 show('profile',`<div class="flow"><h1>Profil</h1>
 ${staffLinks.length?'<section class="box flow"><h3>Klub boshqaruvi</h3>'+staffLinks.map(s=>button('manage','№'+Number(s.club)+' · '+roleTitle(s.role)+' · To‘lovlar','primary',s.club)).join('')+'</section>':''}
 <section class="box flow"><h3>Mijoz</h3>${button('mine','Bronlarim','secondary')}<p>Bron holati Telegram hisobingizga bog‘langan. To‘lovni klub tekshiradi. PIN, CVV yoki SMS kodini hech kimga bermang.</p></section>
 <details class="box"><summary>Klub xodimi sifatida ulanish</summary><form id="openQueue" class="flow"><label>Ulangan klub raqami<input name="club" type="number" required min="1"></label><button class="secondary">To‘lovlarni tekshirish</button></form><form id="linkStaff" class="flow"><p>Kassada “Band qilingan” bo‘limidan bir martalik kod oling.</p><label>Klub raqami<input type="number" name="club" min="1" required></label><label>Ulash kodi<input name="code" maxlength="16" required></label><button class="primary">Telegramni ulash</button></form></details></div>`);
 $('#openQueue').onsubmit=e=>{
   e.preventDefault();const id=Number(e.target.elements.club.value);
   run(async()=>{club={id};await review();});
 };
 $('#linkStaff').onsubmit=e=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.target));run(async()=>{club={id:+data.club};await relay({action:'pair',code:data.code});toast('Telegram ulandi. Botdan sinov xabarini kuting.');await review();});};
}
async function review(updated){
 const data=updated??await relay({action:'queue'});
 if(['administrator','club_owner'].includes(data.staffRole)){
   staffLinks=staffLinks.filter(s=>s.club!==club.id);
   staffLinks.push({club:club.id,role:data.staffRole});
 }
 const preferred=Number(qs.get('request'));
 show('review',`<div class="flow"><h1>To‘lovlar · №${club.id}</h1>${data.staffRole?'<strong>'+roleTitle(data.staffRole)+'</strong>':''}${data.testing?'<p class="hint">Bot sinov xabarini yubormoqda. Natijani ko‘rish uchun oynani yangilang.</p>':data.verified===false?'<p class="hint warn">Kassada «Sinov xabarini yuborish»ni bosing.</p>':''}<p>Pulni bank tarixidan tekshiring. Mijoz xabari to‘lov isboti bo‘la olmaydi.</p>
 ${data.requests.sort((a,b)=>Number(b.id===preferred)-Number(a.id===preferred)).map(r=>`<form class="box flow" data-review="${r.id}">${item(r)}<p>${esc(r.name)} · ${esc(r.phone)}<br>•••• ${esc(r.sender)} → •••• ${esc(r.last4)} · ${time(r.claimedAt)}</p>
 <label>Bank operatsiyasi ID<input name="ref" placeholder="Bank tarixidagi raqam" autocomplete="off" maxlength="64"></label>
 ${r.expired?'<p>Vaqt o‘tgan. Pul tushgan bo‘lsa, qaytaring.</p>':'<button class="primary" value="approve">Pul tushdi, bronni tasdiqlash</button>'}<button class="secondary" value="returned">Pulni qaytardim</button><button class="danger" value="reject">Pul tushmagan</button></form>`).join('')||empty('Navbat bo‘sh','Tekshiriladigan o‘tkazma yo‘q.')}</div>`);
 for(const f of document.querySelectorAll('[data-review]'))f.onsubmit=e=>{
   e.preventDefault();const r=data.requests.find(x=>x.id===+f.dataset.review),decision=e.submitter.value;
   if(!confirm(`${seatNames(r)} · ${money(r.deposit)}\n${e.submitter.textContent}?`))return;
   run(async()=>{
     const result=await relay({action:'review',includeQueue:true,decision,id:r.id,requestId:crypto.randomUUID(),amount:r.deposit,checked:true,reference:f.elements.ref.value});
     f.remove();
     try{await review(result.queue);}
     catch{toast('Qaror saqlandi. Qolgan so‘rovlarni ko‘rish uchun navbatni yangilang.');}
   });
 };
}
async function refresh(){
 const signal=active.controller.signal;
 if(screen==='qr')return openQrClub();
 if(['clubs','error','opening'].includes(screen))return directory(true);
 if(screen==='profile'){await loadProfile();if(!signal.aborted)profile();return;}
 if(screen==='mine')return mine();
 if(screen==='review')return review();
 if(screen==='details')return loadSlots();
 if(screen==='ticket')return openTicket(selected.id);
}
async function openTicket(id){
 const task=active;
 let data;
 try{data=await relay({action:'mine'});}
 catch(error){
   if(task.controller.signal.aborted||task.background)return;
   return disconnected(recent(),error);
 }
 if(task.background&&$('#claim input:focus'))return;
 const row=data.requests.find(r=>r.id===id);
 if(!row){if(task.background)return;return mine();}
 const sender=$('#claim input')?.value;
 ticket(row);
 if(sender&&$('#claim input'))$('#claim input').value=sender;
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button[data-do]');if(!b)return;
 const id=b.dataset.id;
 run(async()=>{
 switch(b.dataset.do){
 case 'qr-retry':return openQrClub();
 case 'clubs':return directory();
 case 'mine':return mine();
 case 'profile':return profile();
 case 'manage':club={id:+id};return review();
 case 'refresh':return refresh();
 case 'ticket':return openTicket(+id);
 case 'history':return mine(+id);
 case 'city':city=id;document.querySelectorAll('[data-do=city]').forEach(x=>x.classList.toggle('on',x.dataset.id===id));return list();
 case 'club':return choose(clubs.find(c=>c.id===+id));
 case 'day':{
   const t=Date.parse(id+'T'+time(start)+':00+05:00');
   return changeTime(Math.min(Math.floor((now()+604800000)/900000)*900000,Math.max(t,Math.ceil((now()+900000)/900000)*900000)),duration);
 }
 case 'room':room=id;return details();
 case 'map':case 'list':seatMode=b.dataset.do;return details();
 case 'larger':case 'smaller':planZoom=Math.max(.60,Math.min(1.4,planZoom+(b.dataset.do==='larger' ? .20 : -.20)));return details();
 case 'unpick':
 case 'seat':{
   const p=slots.pcs.find(x=>x.id===id);
   if(!p?.free)return;
   if(picked.includes(p))picked=picked.filter(x=>x!==p);
   else if(picked.length>=100)return toast('Bitta so‘rovda ko‘pi bilan 100 ta PC tanlang.');
   else picked=slots.multi?[...picked,p]:[p];
   requestId=crypto.randomUUID();details();return;
 }
 case 'copy':if(!selected.card||selected.paymentPaused||selected.deadline<=now())return refresh();await navigator.clipboard.writeText(selected.card);return toast('Karta raqami nusxalandi.');
 case 'withdraw':if(confirm('Pul o‘tkazmagan bo‘lsangiz, so‘rovni bekor qilasizmi?'))ticket(await relay({action:'withdraw',id:selected.id}));break;
 }
 },!!b.closest('nav')||['clubs','profile','mine','history','day'].includes(b.dataset.do));
});
$('#home').onclick=()=>run(directory,true);$('#refresh').innerHTML=icon('reload');$('#refresh').onclick=()=>run(refresh);
tg?.ready();tg?.expand();tg?.BackButton?.onClick(()=>run(()=>screen==='ticket'?mine():directory(),true));
function expireCard(){
 const timer=$('#remaining');
 if(timer&&screen==='ticket'&&selected?.state==='PAYMENT'){
   const left=Math.max(0,Math.ceil((selected.deadline-now())/1000));
   timer.textContent='Qoldi '+String(Math.floor(left/60)).padStart(2,'0')+':'+String(left%60).padStart(2,'0');
 }
 if(screen==='ticket'&&selected?.state==='PAYMENT'&&selected.deadline<=now()&&!working){
   const sender=$('#claim input')?.value||'';
   ticket({...selected,state:'EXPIRED',card:undefined,recipient:undefined});
   if($('#claim input'))$('#claim input').value=sender;
 }
}
document.addEventListener('visibilitychange',expireCard);
setInterval(expireCard,1000);
setInterval(()=>{if(!document.hidden&&!active&&screen==='ticket'&&['PAYMENT','WAITING','CONFIRMED','PARTIAL','ACTIVE'].includes(selected.state)&&!$('#claim input:focus'))run(refresh,false,true);},15000);
loadProfile().then(()=>{if(screen==='profile'&&!working&&!$('#linkStaff input:focus')&&!$('details[open]'))profile();});
run(async()=>{
 if(tg?.initData&&qs.has('review')){club={id:Number(qs.get('review'))};return review();}
 if(tg?.initData&&qs.has('history')){
   const signal=active.controller.signal;
   await loadProfile();
   signal.throwIfAborted();
   const id=Number(qs.get('history'));
   if(historyClubs.some(c=>c.id===id))return mine(id);
   return mine();
 }
 if(qrClub!=='')return openQrClub();
 return directory();
});
