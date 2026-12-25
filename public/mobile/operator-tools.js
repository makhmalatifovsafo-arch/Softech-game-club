import {checkoutView} from './checkout-view.js';
import {bookingQuoteView} from './booking-money-view.js';
import {createBookingTools} from './booking-tools.js';
import {clubFields,clubInstant} from './booking-time.js';
export function createOperatorTools({state,remote,modal,esc,money,notice,can,refresh}) {
 const $=s=>document.querySelector(s),content=()=>$('#content');
 const payment=(name='paymentMethod',extra='')=>`<label>To‘lov<select name="${name}"><option value="CASH">Naqd</option><option value="CARD">Karta</option>${extra}</select></label>`;
 const run=fn=>async()=>{try{await fn();}catch(e){notice(e.message);}};
 const online=()=>{if(!state.meta?.serverOnline)throw Error('Bu amal uchun klub serveri va internet ishlashi kerak.');};
 const clients=async()=>{const rows=await remote('/api/admin/users');return rows.filter(u=>u.role==='client');};
 const pcOptions=(pcs=state.pcs)=>pcs.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
 const clientOptions=users=>'<option value="">Tanlang</option>'+users.map(u=>`<option value="${u.id}">${esc(u.username)} · ${esc(money(u.balance))}</option>`).join('');
 async function startSession(pc,booking=null){
  try{
   online();let quote=null,quotedInput='',revision=0,quoteTimer=null,calculating=false;
   if(!booking&&pc.upcomingBooking?.isCurrent){const data=await remote('/api/bookings?bookingId='+pc.upcomingBooking.id),row=data.bookings.find(b=>b.id===pc.upcomingBooking.id);if(!row)throw Error('Bron holati o‘zgargan. Kompyuterlar ro‘yxatini yangilang.');return startSession(pc,{...row,timeZone:data.timeZone});}
   const bookingPath=action=>booking?.groupRows?'/api/booking-groups/'+booking.groupId+'/'+action:'/api/bookings/'+booking.id+'/'+action;let requestId=crypto.randomUUID();
   modal(pc.name+' - yangi seans',`<label>Seans turi<select name="mode"><option value="hours">Vaqt bo'yicha</option><option value="price">Summa bo'yicha</option>${pc.isVipPostpaidAllowed===false||pc.isVipPostpaidAllowed===0?'':'<option value="postpaid">VIP Postpaid</option>'}</select></label><label id="sessionMinutes">Daqiqa<input name="minutes" type="number" min="1" max="1440" value="60" required></label><label id="sessionAmount" hidden>Summa (so'm)<input name="amount" type="number" inputmode="numeric" min="1" step="1"></label><div id="sessionPayment">${payment('paymentType','<option value="BALANCE">Mijoz balansi</option>')}</div><label id="sessionMember" hidden>Balans egasi<select name="customerId"><option value="">Tanlang</option></select></label><button type="button" id="sessionCalculate" class="quiet">Narxni qayta tekshirish</button><div id="sessionQuote" class="card" aria-live="polite">Hisoblanmoqda...</div><p class="hint">Narx va vaqt avtomatik hisoblanadi. Seans ochilgan paytda server amaldagi tarifni qayta tekshiradi.</p>${!pc.isOnline?'<p class="hint">Kompyuter ulanmagan. Seans boshlanganda avtomatik yoqish sinaladi; buning uchun MAC va Wake-on-LAN sozlangan bo&#39;lishi kerak. Kompyuter hali yoqilmagan bo&#39;lsa ham seans vaqti boshlanadi.</p>':''}`,async v=>{
    if(!quote||quotedInput!==key())throw Error('Narx hisoblanmoqda. Bir oz kuting.');
    // A booking's wallet owner is locked; disabled inputs are absent from FormData.
    if(v.mode!=='postpaid'&&v.paymentType==='BALANCE'&&!request().customerId)throw Error('Balans egasini tanlang.');
    try{return await remote(booking?bookingPath('check-in'):'/api/sessions/start','POST',{...request(),...(booking?{requestId,quoteRevision:quote.quoteRevision}:{})});}
    catch(error){if(booking&&error.data?.operationNotApplied){requestId=crypto.randomUUID();invalidate();}throw error;}
   });
   const form=$('#actionForm'),fields=form.elements,panel=$('#sessionQuote');
   if(booking){
    if(booking.groupRows)panel.insertAdjacentHTML('beforebegin','<p class="hint">Guruh: '+booking.groupRows.length+' ta PC. Vaqt yoki summa har bir PC uchun kiritiladi.</p>');if(pc.bookingScreenSupported!==true)panel.insertAdjacentHTML('beforebegin','<p class="hint">Clientning bron ekrani tasdiqlanmagan. Clientni yangilang va aloqasini tekshiring.</p>');
    const end=clubFields(booking.endTime||booking.startTime,booking.timeZone);fields.mode.insertAdjacentHTML('beforeend','<option value="endtime">Tugash vaqti bo‘yicha</option>');
    panel.insertAdjacentHTML('beforebegin',`<label id="sessionEnd">Tugash (klub vaqti)<input name="endDate" type="date" value="${end.date}"><input name="endTime" type="text" value="${end.time}" pattern="([01][0-9]|2[0-3]):[0-5][0-9]" placeholder="HH:mm"></label>`);
    fields.mode.value=booking.vip?'postpaid':'endtime';
    if(booking.vip)fields.mode.disabled=true;
    else if(booking.endTime&&booking.startTime){
      const minutes=Math.round((Date.parse(booking.endTime)-Date.parse(booking.startTime))/60000);
      fields.minutes.value=minutes;
      fields.mode.querySelector('[value=hours]').textContent='Davomiylik · '+minutes+' daqiqa';
    }
    fields.endDate.oninput=fields.endTime.oninput=invalidate;
   }
   function request(){const mode=fields.mode.value;return {computerId:pc.id,mode,...(booking?.groupRows?{expectedRevisions:Object.fromEntries(booking.groupRows.map(b=>[b.id,b.revision]))}:booking?{expectedRevision:booking.revision}:{}),...(mode==='hours'?{durationMinutes:Number(fields.minutes.value)}:mode==='price'?{amount:Number(fields.amount.value)}:mode==='endtime'?{targetEndTime:clubInstant(fields.endDate.value,fields.endTime.value,booking.timeZone)}:{}),customerId:booking?.paymentKind==='BALANCE'?booking.userId:mode!=='postpaid'&&fields.paymentType.value==='BALANCE'?Number(fields.customerId.value):null,paymentType:mode==='postpaid'?'POSTPAID':fields.paymentType.value};}
   function key(){return JSON.stringify(request());}
   function invalidate(){revision++;quote=null;$('#actionSubmit').disabled=true;panel.textContent='Narx avtomatik hisoblanmoqda…';clearTimeout(quoteTimer);quoteTimer=setTimeout(calculate,450);}
   function modeChanged(){
    const mode=fields.mode.value;
    if(booking)$('#sessionEnd').hidden=mode!=='endtime';
    $('#sessionMinutes').hidden=mode!=='hours';fields.minutes.disabled=mode!=='hours';fields.minutes.required=mode==='hours';
    $('#sessionAmount').hidden=mode!=='price';fields.amount.disabled=mode!=='price';fields.amount.required=mode==='price';
    $('#sessionPayment').hidden=mode==='postpaid';fields.paymentType.disabled=mode==='postpaid';
    $('#sessionMember').hidden=mode==='postpaid'||fields.paymentType.value!=='BALANCE';
    invalidate();
   }
   let usersLoaded=false;
   fields.paymentType.onchange=async()=>{
    modeChanged();if(fields.paymentType.value!=='BALANCE'||usersLoaded)return;
    fields.customerId.disabled=true;
    try{const users=await clients();if(!panel.isConnected)return;fields.customerId.innerHTML=clientOptions(users);usersLoaded=true;}
    catch(error){if(panel.isConnected)panel.textContent=error.message;}
    finally{fields.customerId.disabled=false;}
   };
   fields.mode.onchange=modeChanged;
   for(const name of ['minutes','amount','customerId'])fields[name].oninput=invalidate;
   async function calculate(){
    clearTimeout(quoteTimer);
    if(!panel.isConnected||!$('#dialog').open||calculating)return;
    const rev=revision;let input,body;try{body=request();input=JSON.stringify(body);}catch(error){panel.textContent=error.message;return;}
    if(body.mode==='hours'&&(!Number.isInteger(body.durationMinutes)||body.durationMinutes<1||body.durationMinutes>1440)){panel.textContent='1-1440 daqiqa kiriting.';return;}
    if(body.mode==='price'&&!(body.amount>0)){panel.textContent='Seans summasini kiriting.';return;}
    calculating=true;quote=null;$('#actionSubmit').disabled=true;panel.textContent='Klub serverida hisoblanmoqda...';$('#sessionCalculate').disabled=true;
    try{
     const data=await remote(booking?bookingPath('check-in-preview'):'/api/sessions/start-preview','POST',body);
     if(rev!==revision||!panel.isConnected)return;
     quote=data;quotedInput=input;
     const seconds=Math.round(Number(data.durationMinutes||0)*60);
     panel.innerHTML=`<p>Hozirgi tarif: <b>${esc(money(data.currentRate))}/soat</b></p>`+(data.isPostpaid?`<h3>VIP Postpaid</h3><p>Oldindan pul olinmaydi. O'yin va bar hisobi seans yakunida to'lanadi.</p>`:`<h3>${esc(money(data.price))}</h3><p>${Math.floor(seconds/3600)} soat ${Math.floor(seconds%3600/60)} daqiqa ${seconds%60} soniya</p>`);
     $('#actionSubmit').disabled=false;
     if(booking)panel.insertAdjacentHTML('beforeend',`<p>Depozitdan: <b>${esc(money(data.depositApplied))}</b></p><p>Hozir olinadi: <b>${esc(money(data.additionalPayment))}</b></p>${data.cashRefundPending?`<p>Naqd qaytim kutilmoqda: ${esc(money(data.cashRefundPending))}</p>`:''}${data.balanceRelease?`<p>Balansga qaytadi: ${esc(money(data.balanceRelease))}</p>`:''}`);
    if(booking)panel.innerHTML=bookingQuoteView(data,{esc,money});
    }catch(error){
     if(rev!==revision||!panel.isConnected)return;
     // Older installed servers can still start sessions with their own pricing engine.
     // Only the relay's explicit unsupported-route response enables this fallback.
     if(!booking&&error.status===403&&error.message.includes('Bu amal mobil dasturda ruxsat etilmagan')){
      quote={legacy:true};quotedInput=input;
      panel.textContent="Bu server versiyasi oldindan hisob ko'rsatishni qo'llamaydi. Tasdiqlasangiz, narx va vaqt serverda hisoblanib seans ochiladi. Aniq hisobni oldindan ko'rish uchun serverni yangilash kerak.";
      $('#actionSubmit').disabled=false;
     }else panel.textContent=error.message;
    }
    finally{calculating=false;if(panel.isConnected&&$('#dialog').open){$('#sessionCalculate').disabled=false;if(rev!==revision)quoteTimer=setTimeout(calculate,0);}}
   }
   if(booking?.paymentKind==='BALANCE'){
    fields.customerId.innerHTML=`<option value="${booking.userId}">${esc(booking.customerName)}</option>`;
    fields.customerId.value=String(booking.userId);fields.customerId.disabled=true;usersLoaded=true;
   }
   $('#sessionCalculate').onclick=calculate;modeChanged();await calculate();
  }catch(e){notice(e.message);}
 }
 async function checkout(pc){
  try{online();const s=pc.activeSession;const bill=await remote('/api/sessions/'+s.sessionId+'/checkout-preview');
   modal(pc.name+' — yakunlash',checkoutView(bill,{esc,money})+`<p class="hint">Bu klub serverining hisobi. Tasdiqlashgacha o‘tgan vaqt ham yakuniy hisobga kiradi. Bar qarzi ishlatilmagan vaqt pulidan ayriladi; mijoz balansi alohida hisoblanadi.</p>${payment('paymentType')}`,async v=>{
    const result=await remote('/api/sessions/'+s.sessionId+'/checkout','POST',{sessionId:s.sessionId,computerId:pc.id,paymentMethod:v.paymentType,expectedBarBill:bill.barBill,expectedSessionStatus:bill.sessionStatus,expectedPaidBefore:bill.isMember?undefined:bill.paidBefore});
    const due=Number(result.amountCollected||0),refund=Number(result.cashRefund??(result.memberSummary?0:result.refundAmount??0));
    return {...result,message:result.memberSummary?'Seans yopildi. Kassaga olinadi: '+money(due)+'. Balans hisob-kitobi serverda saqlandi.':refund>0?'Seans yopildi.':'Seans yopildi. '+(due>0?'Mijozdan olinadi: '+money(due):'Qo‘shimcha to‘lov yo‘q — '+money(0))};
   });
  }catch(e){notice(e.message);}
 }
 function transfer(pc){
  const destinations=state.pcs.filter(p=>p.id!==pc.id&&!p.activeSession);
  if(!destinations.length){notice("Bo'sh kompyuter yo'q.");return;}
  let quote=null,revision=0;
  const duration=seconds=>{const n=Math.max(0,Math.round(seconds));return `${Math.floor(n/60)} daqiqa ${n%60} soniya`;};
  modal("Seansni ko'chirish",`<label>Yangi kompyuter<select id="transferTarget" name="target" required>${pcOptions(destinations)}</select></label><div id="transferPreview" class="card" aria-live="polite"></div>`,async v=>{
   if(!quote||quote.toComputerId!==v.target)throw Error('Avval hisob yuklanishini kuting.');
   try{return await remote('/api/sessions/transfer','POST',{fromComputerId:pc.id,toComputerId:v.target,quoteRevision:quote.quoteRevision});}
   catch(error){await load();throw error;}
  });
  async function load(){
   const rev=++revision,target=$('#transferTarget').value;quote=null;$('#actionSubmit').disabled=true;
   const panel=$('#transferPreview');panel.textContent='Yangi vaqt hisoblanmoqda...';
   try{
    const data=await remote('/api/sessions/transfer-preview?'+new URLSearchParams({fromComputerId:pc.id,toComputerId:target}));
    if(rev!==revision||!panel.isConnected)return;
    quote=data;
    panel.innerHTML=`<p class="hint">${esc(money(data.oldRate))}/soat → ${esc(money(data.newRate))}/soat</p>`+(data.isPostpaid?
     `<p>Yig'ilgan summa saqlanadi</p><strong style="font-size:1.8rem">${esc(money(data.carriedAmount))}</strong><p class="hint">Keyingi vaqt yangi tarifda.</p>`:
     data.isLiveBalance?`<p>Mijoz balansi saqlanadi; keyingi sarf yangi tarifda.</p>`:
     `<div style="color:#f87171;text-decoration:line-through;text-decoration-color:#ef4444;text-decoration-thickness:2px">${duration(data.oldRemainingSeconds)}</div><strong style="display:block;font-size:1.8rem;color:#34d399;margin:12px 0">${duration(data.newRemainingSeconds)}</strong><p>Qolgan pul: <b>${esc(money(data.remainingAmount))}</b></p><p class="hint">Pul qayta olinmaydi. Vaqt yangi tarifga moslanadi.</p>`);
    const dest=destinations.find(p=>p.id===target);
    if(dest&&!dest.isOnline)panel.innerHTML+='<p class="hint">Kompyuter offline. Ulanguncha ham vaqt hisoblanadi.</p>';
    $('#actionSubmit').disabled=false;
   }catch(error){if(rev===revision)panel.textContent=error.message;}
  }
  $('#transferTarget').onchange=load;load();
 }

 function message(pc){modal(pc.name+' — xabar','<label>Sarlavha<input name="title" maxlength="100" value="Administrator"></label><label>Xabar<input name="message" maxlength="1000" required></label>',v=>remote('/api/messages/send','POST',{computerId:pc.id,...v}));}
 async function addBarToComputer(pc){
  try {
   online();
   if(!pc.activeSession?.sessionId)throw Error('Avval kompyuterga seans oching.');
   const sessionId=pc.activeSession.sessionId;
   const data=await remote('/api/bar/items');
   const items=(Array.isArray(data)?data:data.items||[]).filter(i=>Number(i.stockQuantity)>0);
   if(!items.length)throw Error('Omborda sotiladigan mahsulot yo‘q.');
   modal(pc.name+' — bardan mahsulot qo‘shish',`<p>Mahsulotlar shu kompyuterning joriy seansiga qo‘shiladi. To‘lov seans yakunida olinadi.</p>${items.map(i=>`<label>${esc(i.name)} · ${esc(money(i.sellPrice))}<input name="item_${i.id}" type="number" min="0" max="${Number(i.stockQuantity)}" step="1" value="0"></label>`).join('')}<strong id="pcBarTotal">${esc(money(0))}</strong>`,async values=>{
    const lines=items.map(i=>({barItemId:i.id,quantity:Number(values['item_'+i.id]||0)})).filter(i=>i.quantity!==0);
    if(!lines.length||lines.some(i=>!Number.isInteger(i.quantity)||i.quantity<1))throw Error('Mahsulot miqdorini to‘g‘ri tanlang.');
    return remote('/api/bar/orders','POST',{items:lines,paymentMethod:'ON_PC_SESSION',computerId:pc.id,sessionId});
   });
   for(const input of document.querySelectorAll('#actionForm input[name^="item_"]'))input.oninput=()=>{const values=new FormData($('#actionForm'));$('#pcBarTotal').textContent=money(items.reduce((sum,i)=>sum+Number(values.get('item_'+i.id)||0)*Number(i.sellPrice),0));};
  }catch(error){notice(error.message);}
 }
 function renderBar(items){
  state.barDraft ||= {};
  content().innerHTML=`<section class="card"><div class="heading"><h2>Bar savdosi</h2><button id="barOrders" class="quiet">Buyurtmalar</button></div><p class="hint">Miqdorlarni tanlang. Narx, qoldiq va to‘lov klub serverida tekshiriladi.</p><div id="saleItems">${items.map(i=>`<label class="sale-item"><span>${esc(i.name)}<small>${esc(money(i.sellPrice))} · Qoldiq: ${i.stockQuantity}</small></span><input aria-label="${esc(i.name)} miqdori" data-quantity="${i.id}" type="number" min="0" max="${i.stockQuantity}" step="1" value="${esc(state.barDraft[i.id]??0)}" ${i.stockQuantity<1?'disabled':''}></label>`).join('')||'<p>Mahsulot yo‘q.</p>'}</div><div class="heading"><strong id="saleTotal">${money(0)}</strong><button id="saleCheckout" class="primary" ${state.meta?.serverOnline?'':'disabled'}>Sotishni tasdiqlash</button></div></section>`;
  const selected=()=>Array.from(document.querySelectorAll('[data-quantity]')).filter(el=>Number(el.value)>0).map(el=>({barItemId:Number(el.dataset.quantity),quantity:Number(el.value)}));
  const updateTotal=()=>$('#saleTotal').textContent=money(selected().reduce((sum,line)=>sum+line.quantity*Number(items.find(i=>i.id===line.barItemId)?.sellPrice||0),0));
  $('#saleItems').oninput=event=>{const input=event.target.closest('[data-quantity]');if(input)state.barDraft[input.dataset.quantity]=input.value;updateTotal();};
  updateTotal();
  $('#barOrders').onclick=run(orders);
  $('#saleCheckout').onclick=run(async()=>{
   online();const lines=selected();if(!lines.length)throw Error('Kamida bitta mahsulot tanlang.');if(lines.some(l=>!Number.isInteger(l.quantity)))throw Error('Miqdor butun son bo‘lishi kerak.');
   let selectionLoading=false,pcLoaded=false,usersLoaded=false;
   modal('Bar savdosini tasdiqlash',`<p>${lines.map(l=>esc(items.find(i=>i.id===l.barItemId)?.name)+' × '+l.quantity).join('<br>')}</p>${payment('paymentMethod','<option value="ON_PC_SESSION">Kompyuter seansiga qarz</option><option value="CLIENT_BALANCE">Mijoz balansi</option>')}<label id="barSessionSelect" hidden>Seans (qarzga yozilganda)<select name="computerId"><option value="">Tanlang</option></select></label><label id="barMemberSelect" hidden>Balans egasi<select name="userId"><option value="">Tanlang</option></select></label>`,async v=>{
    if(selectionLoading)throw Error('Tanlov yuklanishini kuting.');
    const pc=state.pcs.find(p=>String(p.id)===v.computerId);
    if(v.paymentMethod==='ON_PC_SESSION'&&!pc?.activeSession)throw Error('Faol seansni tanlang.');
    if(v.paymentMethod==='CLIENT_BALANCE'&&!v.userId)throw Error('Balans egasini tanlang.');
    const result=await remote('/api/bar/orders','POST',{items:lines,paymentMethod:v.paymentMethod,...(v.paymentMethod==='ON_PC_SESSION'?{computerId:pc.id,sessionId:pc.activeSession.sessionId}:{}),...(v.paymentMethod==='CLIENT_BALANCE'?{userId:Number(v.userId)}:{})});
    state.barDraft={};return result;
   });
   const form=$('#actionForm'),fields=form.elements,memberSelect=$('#barMemberSelect'),paymentField=fields.paymentMethod;
   fields.paymentMethod.onchange=async()=>{
    const mode=fields.paymentMethod.value;
    $('#barSessionSelect').hidden=mode!=='ON_PC_SESSION';
    $('#barMemberSelect').hidden=mode!=='CLIENT_BALANCE';
    if(mode!=='ON_PC_SESSION'&&mode!=='CLIENT_BALANCE')return;
    selectionLoading=true;fields.paymentMethod.disabled=true;$('#actionSubmit').disabled=true;
    try{
     if(mode==='ON_PC_SESSION'&&!pcLoaded){const data=await remote('/api/computers');if(!memberSelect.isConnected||!$('#dialog').open)return;state.pcs=Array.isArray(data)?data:data.computers||[];fields.computerId.innerHTML='<option value="">Tanlang</option>'+pcOptions(state.pcs.filter(p=>p.activeSession));pcLoaded=true;}
     if(mode==='CLIENT_BALANCE'&&!usersLoaded){const users=await clients();if(!memberSelect.isConnected||!$('#dialog').open)return;fields.userId.innerHTML=clientOptions(users);usersLoaded=true;}
     $('#dialogError').textContent='';
    }catch(error){if(memberSelect.isConnected)$('#dialogError').textContent=error.message;}
    finally{selectionLoading=false;paymentField.disabled=false;if(memberSelect.isConnected)$('#actionSubmit').disabled=false;}
   };

  });
 }
 async function orders(){
  online();const data=await remote('/api/bar/orders?limit=100');
  content().innerHTML=`<h2>Bar buyurtmalari</h2><p class="hint">Oxirgi 100 ta buyurtma. Bu operatsion ro‘yxat; umumiy tushum hisoboti menejerda.</p>${data.orders.map(o=>`<section class="card"><div class="heading"><strong>${esc(o.orderNumber)}</strong><span>${esc(money(o.totalAmount))}</span></div><p>${o.items.map(i=>esc(i.item_name)+' × '+i.quantity).join(', ')}</p><p class="hint">${esc(o.createdAt)} · ${esc(o.approvalStatus)} · ${esc(o.paymentStatus)}</p>${o.approvalStatus==='PENDING'?`<button data-order="${o.id}" data-decision="confirm">Tasdiqlash</button> <button data-order="${o.id}" data-decision="reject">Rad etish</button>`:o.paymentStatus==='PENDING_AT_CHECKOUT'?`<button data-order="${o.id}" data-decision="pay">Qarzni qabul qilish</button>`:''}</section>`).join('')||'<p>Buyurtma yo‘q.</p>'}`;
  for(const b of document.querySelectorAll('[data-order]'))b.onclick=()=>modal('Buyurtma #'+b.dataset.order,b.dataset.decision==='pay'?payment():'<p>Tanlangan amalni tasdiqlaysizmi?</p>',v=>b.dataset.decision==='pay'?remote('/api/bar/orders/'+b.dataset.order+'/pay','POST',{paymentMethod:v.paymentMethod}):remote('/api/bar/orders/'+b.dataset.decision,'POST',{orderId:Number(b.dataset.order)}));
 }
 const bookings=createBookingTools({state,remote,modal,esc,money,notice,startSession,can});
 async function customerList(){
  online();const users=await clients();
  content().innerHTML=`<h2>Mijozlar balansi</h2>${users.map(u=>`<section class="card"><strong>${esc(u.username)}</strong><p>${esc(u.phoneNumber||'')} · ${esc(money(u.balance))}</p>${can('customers:view')?`<button data-topup="${u.id}">Balans to‘ldirish</button>`:''}</section>`).join('')||'<p>Mijozlar hali qo‘shilmagan.</p>'}`;
  for(const b of document.querySelectorAll('[data-topup]'))b.onclick=()=>modal('Balans to‘ldirish','<label>Summa<input name="amount" type="number" min="1" required></label>'+payment(),v=>remote('/api/clients/topup','POST',{userId:Number(b.dataset.topup),amount:Number(v.amount),paymentMethod:v.paymentMethod}));
 }
 async function history(){
  online();
  const tab=state.tab,first=await remote('/api/audit-logs?limit=100');
  if(state.tab!==tab)return;
  content().innerHTML='<h2>Amallar tarixi</h2><p class="hint">Ochiq smena va smenasiz amallar. Smena yopiq bo‘lsa, oldingi smenalar ham ko‘rinadi.</p><div id="auditRows"></div><button id="auditMore">Avvalgi amallar</button>';
  const host=document.querySelector('#auditRows'),more=document.querySelector('#auditMore');
  const names={SHIFT_OPEN:'Smena ochildi',SHIFT_CLOSE:'Smena yopildi',NO_SHIFT_ALERT:'Smenasiz pul amali',SHIFT_POLICY:'Majburiy smena',EXPENSE:'Xarajat',COLLECTION:'Inkassatsiya'};
  const labels={cashier:'Kassir',amount:'Summa',channel:'To‘lov usuli',endCash:'Sanaldi',cashDifference:'Farq',expectedCash:'Kutilgan naqd',note:'Izoh',withdrawalId:'Chiqim №',required:'Majburiy smena',expenses:'Xarajat',collected:'Inkassatsiya'};
  function show(data){
    host.insertAdjacentHTML('beforeend',data.logs.map(l=>`<section class="card"><strong>${esc(names[l.eventType]||l.eventType)}</strong>
      <p>${l.shiftId?'Smena #'+Number(l.shiftId):'Smenasiz'} · ${esc(l.actorUsername||'Tizim')}</p>
      <p class="hint">${esc(l.createdAt)}</p><dl>${Object.entries(l.details||{}).map(([k,v])=>`<dt>${esc(labels[k]||k)}</dt><dd>${esc(typeof v==='object'?JSON.stringify(v):typeof v==='boolean'?(v?'Ha':'Yo‘q'):v)}</dd>`).join('')}</dl></section>`).join(''));
    if(!host.childElementCount)host.textContent='Amallar topilmadi.';
    more.hidden=!data.nextCursor;
    more.onclick=run(async()=>{
      online();more.disabled=true;
      try{
        const next=await remote('/api/audit-logs?limit=100&beforeId='+Number(data.nextCursor));
        if(host.isConnected)show(next);
      }finally{more.disabled=false;}
    });
  }
  show(first);
 }
 function addItem(){
  modal('Bar mahsuloti qo‘shish','<label>Nomi<input name="name" required maxlength="120"></label><label>Xarid narxi<input name="buyPrice" type="number" min="0" value="0" required></label><label>Sotish narxi<input name="sellPrice" type="number" min="1" required></label><label>Qoldiq<input name="stockQuantity" type="number" min="0" step="1" required></label><label>Tur<select name="category"><option value="DRINKS">Ichimlik</option><option value="SNACKS">Yegulik</option><option value="OTHER">Boshqa</option></select></label>',v=>remote('/api/bar/items','POST',{...v,buyPrice:Number(v.buyPrice),sellPrice:Number(v.sellPrice),stockQuantity:Number(v.stockQuantity)}));
 }
 async function inventory(){
  online();const data=await remote('/api/bar/items');const items=Array.isArray(data)?data:data.items||[];
  content().innerHTML=`<div class="heading"><h2>Bar ombori</h2><button id="addItem" class="primary">+ Mahsulot</button></div>${items.map(i=>`<section class="card"><strong>${esc(i.name)}</strong><p>Qoldiq: ${i.stockQuantity} · ${esc(money(i.sellPrice))}</p><button data-edit-item="${i.id}">Tahrirlash</button></section>`).join('')}`;
  $('#addItem').onclick=addItem;
  for(const b of document.querySelectorAll('[data-edit-item]'))b.onclick=()=>{const item=items.find(i=>String(i.id)===b.dataset.editItem);modal('Mahsulotni tahrirlash',`<label>Nomi<input name="name" value="${esc(item.name)}" required></label><label>Xarid narxi<input name="buyPrice" type="number" min="0" value="${item.buyPrice}" required></label><label>Sotish narxi<input name="sellPrice" type="number" min="1" value="${item.sellPrice}" required></label><label>Haqiqiy ombor qoldig‘i<input name="stockQuantity" type="number" min="0" step="1" value="${item.stockQuantity}" required></label>`,v=>remote('/api/bar/items/'+item.id,'PUT',{...v,buyPrice:Number(v.buyPrice),sellPrice:Number(v.sellPrice),stockQuantity:Number(v.stockQuantity),category:item.category,isActive:item.isActive}));};
 }
 function batch(){
  const pcs=state.pcs.filter(p=>!p.activeSession);
  modal('Guruh seansi',`<p>Bo‘sh kompyuterlarni belgilang.</p>${pcs.map(p=>`<label class="batch-pc"><input type="checkbox" data-batch-pc value="${esc(p.id)}">${esc(p.name)}</label>`).join('')}<label>Daqiqa<input name="minutes" type="number" min="1" max="1440" value="60" required></label>${payment('paymentType')}`,v=>{const computerIds=Array.from(document.querySelectorAll('[data-batch-pc]:checked')).map(el=>el.value);if(!computerIds.length)throw Error('Kompyuterlarni tanlang.');return remote('/api/sessions/batch-start','POST',{computerIds,mode:'HOURS',value:Number(v.minutes)/60,paymentType:v.paymentType});});
 }
 function renderMenu(){
  content().innerHTML=`<h2>Administrator amallari</h2><p class="hint">Serverdagi akkaunt ruxsatlari har bir amalda tekshiriladi.</p><div class="grid">${[['bookings','Bronlar'],['customers','Mijozlar va balans'],['orders','Bar buyurtmalari'],['inventory','Bar ombori'],['batch','Guruh seansi'],['history','Amallar tarixi']].filter(([id])=>id!=='batch'||can('session:manage')).map(([id,label])=>`<button data-operation="${id}" ${state.meta?.serverOnline?'':'disabled'}>${label}</button>`).join('')}</div>`;
  const handlers={bookings,customers:customerList,orders,inventory,history,batch};for(const b of document.querySelectorAll('[data-operation]'))b.onclick=run(handlers[b.dataset.operation]);
 }
 return {renderMenu,renderBar,startSession,checkout,transfer,message,addBarToComputer};
}
