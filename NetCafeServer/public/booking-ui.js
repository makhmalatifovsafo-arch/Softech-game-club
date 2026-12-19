(function(){
  const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=n=>Number(n||0).toLocaleString('uz-UZ')+' so‘m';
  const day=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const clock=d=>String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
  const date=s=>new Date(s).toLocaleString('uz-UZ',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  const labels={CONFIRMED:'Kutilmoqda',PENDING:'Kutilmoqda',ACTIVE:'Seansda',COMPLETED:'Tugallangan',CANCELLED:'Bekor qilingan',NO_SHOW:'Mijoz kelmagan'};
  let rows=[],serverNow=0,received=0,context=null,quote=null,quoteKey='',timer,revision=0,busy=false,selectedDay=day(new Date());
  let page={offset:0,limit:100,total:0},pcFilter='',refunds=false,listRevision=0;
  async function api(path,method='GET',body){const r=await fetch(path,{method,headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});const d=await r.json();if(!r.ok)throw Error(d.error||'Server javob bermadi.');return d;}
  const write=(path,body)=>postMoneyOperation(path,body,'Bron amali');
  function quoteView(d){return `<div class="booking-money"><p>${d.items?d.count+' ta PC · jami seans':'Seans'}: <b>${d.isPostpaid?'VIP — yakunda hisoblanadi':money(d.price)}</b></p><p>Oldindan olingan depozit: <b>− ${money(d.depositApplied)}</b></p><p>${d.isPostpaid?'Har bir PCning yakuniy hisobidan ayriladi.':'Depozit ayrildi. Hozir olinadi:'}</p><strong class="booking-total">${money(d.additionalPayment)}</strong>${d.items?`<div class="booking-breakdown">${d.items.map(p=>`<div><b>${esc(p.computerName)}</b><span>Depozit ${money(p.depositApplied)}</span><span>${p.isPostpaid?'VIP':money(p.price)} → <b>${money(p.additionalPayment)}</b></span></div>`).join('')}</div>`:''}${d.cardRefundPending?`<p>Kartaga qaytim kutilmoqda: ${money(d.cardRefundPending)}</p>`:''}${d.cashRefundPending?`<p>Naqd qaytim kutilmoqda: ${money(d.cashRefundPending)}</p>`:''}${d.balanceRelease?`<p>Balansga qaytadi: ${money(d.balanceRelease)}</p>`:''}</div>`;}
  function checkoutView(d){return `<div class="booking-money"><p>O‘yin: ${money(d.gameBill)} · Bar: ${money(d.barBill)}</p><p>Oldindan to‘langan: <b>− ${money(d.paidBefore)}</b></p><p>Shundan bron depoziti: ${money(d.depositApplied)}</p><p>${d.separatePayments?'Mijozdan olinadi':d.refundAmount>0?'Mijozga qaytim':d.amountToCollect>0?'Mijozdan olinadi':'Hisob-kitob teng'}</p><strong class="booking-total">${money(d.separatePayments?d.amountToCollect:d.refundAmount||d.amountToCollect)}</strong>${d.separatePayments?`<p>Alohida qaytariladi (asl to‘lov usulida)</p><strong class="booking-total">${money(d.refundAmount)}</strong><p>Karta va naqd to‘lovlar aralashtirilmaydi.</p>`:''}${d.balanceRefund?`<p>Balansga qaytadi: ${money(d.balanceRefund)}</p>`:''}<div class="booking-breakdown">${d.items.map(p=>`<div><b>${esc(p.computerName||computersData.find(c=>c.id===p.computerId)?.name||p.computerId)}</b><span>Depozit: ${money(p.depositApplied)}</span><span>${p.refundAmount?'Qaytim':'Olinadi'}: ${money(p.refundAmount||p.amountToCollect||p.amountCollected)}</span></div>`).join('')}</div></div>`;}
  async function groupCheckout(id){
    const data=await api('/api/booking-groups/'+id+'/checkout-preview','POST',{});
    const dialog=form('Guruhning umumiy hisobi','<div id="groupBillPreview">'+checkoutView(data)+'</div><p>Bu hisob guruhdagi hali yopilmagan seanslar uchun. Tasdiqlashgacha o‘tgan vaqt ham hisoblanadi.</p><label>To‘lov<select name="paymentMethod"><option value="CASH">Naqd</option><option value="CARD">Karta</option></select></label>',async v=>{
      const result=await write('/api/booking-groups/'+id+'/checkout',{sessionIds:data.sessionIds,paymentMethod:v.paymentMethod});
      setTimeout(()=>{const receipt=form('Yakuniy hisob',checkoutView(result),async()=>{});receipt.querySelector('[type=submit]').textContent='Tushunarli';},0);
    });
    dialog.querySelector('[name=paymentMethod]').onchange=e=>{$('groupBillPreview').innerHTML=checkoutView({...data,...data.paymentOptions?.[e.target.value]});};
  }
  const canManage=()=>['club_owner','superadmin'].includes(currentUser?.role)||(currentUser?.permissions||[]).some(p=>['*','session:manage','sessions:manage'].includes(p));
  const safe=fn=>async(...args)=>{try{await fn(...args);}catch(e){showToast(e.message,'error');}};
  function form(title,html,action){
    $('bookingDialog')?.remove();const dialog=document.createElement('dialog');dialog.id='bookingDialog';dialog.className='booking-dialog';
    dialog.innerHTML=`<form><h2>${esc(title)}</h2>${html}<p class="booking-error" role="alert"></p><footer><button type="button" data-close>Yopish</button><button class="primary" type="submit">Tasdiqlash</button></footer></form>`;
    document.body.append(dialog);dialog.showModal();let pending=false;
    dialog.querySelector('[data-close]').onclick=()=>{if(!pending)dialog.close();};dialog.oncancel=e=>{if(pending)e.preventDefault();};
    dialog.querySelector('form').onsubmit=async e=>{e.preventDefault();if(pending)return;pending=true;const b=dialog.querySelector('[type=submit]');b.disabled=true;
      try{await action(Object.fromEntries(new FormData(e.target)));dialog.close();await load();fetchData();}
      catch(error){dialog.querySelector('[role=alert]').textContent=error.message;}finally{pending=false;b.disabled=false;}};return dialog;
  }
  async function load(){
    window.refreshOnlineBookings?.();
    const host=$('bookingWorkspace');if(!host)return;
    const rev=++listRevision;
    try{const data=await api('/api/bookings?'+new URLSearchParams({date:selectedDay,offset:page.offset,computer:pcFilter,refunds:refunds?'1':'0'}));if(rev!==listRevision)return;rows=data.bookings;page=data.page;serverNow=data.serverNow;received=Date.now();render();}
    catch(e){host.textContent=e.message;}
  }
  function cancel(row){
    form('Bronni bekor qilish','<p>'+esc(row.computerName)+' · '+esc(row.customerName)+'</p><label>Sabab<input name="reason" required maxlength="500"></label>',async v=>{
      const result=await write('/api/bookings/'+row.id+'/cancel',{reason:v.reason,expectedRevision:row.revision});
      window.BookingReminders?.done(row.id);
      if(result?.funds?.cardRefundPending||result?.funds?.cashRefundPending)showToast('Bron bekor qilindi. Qaytimni tasdiqlashni unutmang.','info');
    });
  }
  function render(){
    const list=rows;
    const now=serverNow+Date.now()-received;
    $('bookingWorkspace').innerHTML=`<div class="booking-toolbar"><div><h2>Band qilingan kompyuterlar</h2><p>Bron vaqtni band qiladi. O‘yin mijoz kelganda boshlanadi.</p></div><button id="bookingCreate" class="primary">+ Bron qo‘shish</button></div>
      <div class="booking-toolbar"><label>Sana <input id="bookingDate" type="date" value="${selectedDay}"></label><label>Kompyuter<select id="bookingPcFilter"><option value="">Barchasi</option>${computersData.filter(p=>p.pcNumber>0).map(p=>`<option value="${esc(p.id)}" ${p.id===pcFilter?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label><label><input id="bookingRefundFilter" type="checkbox" ${refunds?'checked':''}> Qaytim kutilmoqda (barcha sanalar)</label><button id="bookingRefresh">Yangilash</button><button id="bookingSettings">Kutish vaqtini sozlash</button><span>${page.total} ta bron</span><button id="bookingPrev" ${page.offset?'':'disabled'}>Oldingi</button><button id="bookingNext" ${page.hasMore?'':'disabled'}>Keyingi</button></div>
      ${!refunds?timeline(list):''}
      <div class="booking-cards">${list.map(b=>{const pending=['CONFIRMED','PENDING'].includes(b.status),ready=pending&&!b.needsReview&&now<Date.parse(b.noShowAt);return `<article><header><b>${esc(b.computerName)} · ${esc(b.customerName)}</b><span>${esc(labels[b.status]||b.status)}</span></header><p>${esc(date(b.startTime))}${b.vip?' dan · VIP Postpaid':' — '+esc(date(b.endTime))}</p><p>${esc(b.customerPhone)}</p><p>${b.funds?.source?'Depozit: '+money(b.funds.source.amount)+' · '+(b.paymentKind==='BALANCE'?'Balans':b.paymentKind==='CARD'?'Karta':'Naqd'):'To‘lovsiz bron'}</p>${b.needsReview?'<p class="booking-error">Eski bron ma’lumotlarini tekshirish kerak.</p>':''}${(b.funds?.cashRefundPending||b.funds?.cardRefundPending)?`<p class="booking-error">${b.funds.cardRefundPending?'Karta':'Naqd'} qaytimi: ${money(b.funds.cashRefundPending||b.funds.cardRefundPending)}</p><button data-refund="${b.id}">Pulni qaytardim</button>`:''}<footer>${pending?`<button data-start="${b.id}" ${ready?'':'disabled'}>${now<Date.parse(b.startTime)?'Mijoz keldi · Erta ochish':'Mijoz keldi · Seans ochish'}</button><button data-reassign="${b.id}">PC almashtirish</button><button data-cancel="${b.id}">Bekor qilish</button>`:''}</footer></article>`;}).join('')||'<p>Bu sanada bron yo‘q.</p>'}</div>`;
    $('bookingDate').onchange=e=>{selectedDay=e.target.value||day(new Date());page.offset=0;load();};$('bookingPcFilter').onchange=e=>{pcFilter=e.target.value;page.offset=0;load();};$('bookingRefundFilter').onchange=e=>{refunds=e.target.checked;page.offset=0;load();};$('bookingPrev').onclick=()=>{page.offset=Math.max(0,page.offset-page.limit);load();};$('bookingNext').onclick=()=>{page.offset+=page.limit;load();};$('bookingRefresh').onclick=load;$('bookingCreate').onclick=safe(()=>create());$('bookingSettings').onclick=safe(settings);
    $('bookingSettings').textContent='Bron sozlamalari';
    const groups=[...new Set(list.filter(b=>b.groupId).map(b=>b.groupId))];
    for(const id of groups){const group=list.filter(b=>b.groupId===id),box=document.createElement('section');box.className='booking-group';box.innerHTML=`<b>${esc(group[0].customerName)} · Guruh broni</b><p>Har bir PC depoziti o‘z hisobidan ayriladi.</p><button data-move-group>Tanlash va ko‘chirish</button><button data-group-start="${id}">Guruhni ochish</button><button data-group-checkout="${id}">Umumiy hisob · Yopish</button>`;$('bookingWorkspace').querySelector('.booking-cards').before(box);box.querySelector('[data-move-group]').onclick=safe(()=>move({groupId:id}));box.querySelector('[data-group-start]').onclick=safe(()=>start(null,id));box.querySelector('[data-group-checkout]').onclick=safe(()=>groupCheckout(id));}
    for(const b of document.querySelectorAll('[data-reassign]'))b.onclick=safe(()=>move({bookingId:b.dataset.reassign}));
    for(const b of document.querySelectorAll('[data-start]'))b.onclick=safe(()=>start(Number(b.dataset.start)));
    for(const b of document.querySelectorAll('[data-cancel]'))b.onclick=()=>{const row=rows.find(r=>r.id===Number(b.dataset.cancel));cancel(row);};
    for(const b of document.querySelectorAll('[data-refund]'))b.onclick=()=>{const row=rows.find(r=>r.id===Number(b.dataset.refund));form(row.funds.cardRefundPending?'Kartaga qaytimni tasdiqlash':'Naqd qaytimni tasdiqlash',`<p>Mijozga <b>${money(row.funds.cashRefundPending||row.funds.cardRefundPending)}</b> qaytarganingizdan keyin tasdiqlang.</p>`,()=>write('/api/bookings/'+row.id+'/refund',{expectedRevision:row.revision,amount:row.funds.cashRefundPending||row.funds.cardRefundPending,...(row.funds.cardRefundPending?{channel:'CARD'}:{}),confirmed:true}));};
    if(!canManage())for(const b of document.querySelectorAll('#bookingCreate,[data-start],[data-reassign],[data-move-group],[data-cancel],[data-refund],[data-group-start],[data-group-checkout]')){b.disabled=true;b.title='Seans boshqarish ruxsati kerak.';}
  }
  function timeline(list){const from=+new Date(selectedDay+'T00:00:00'),end=new Date(from);end.setDate(end.getDate()+1);const span=+end-from;
    return `<details class="booking-timeline"><summary>Kunlik jadval · ushbu sahifadagi bronlar</summary><p>00:00 ───────── 06:00 ───────── 12:00 ───────── 18:00 ───────── 24:00</p>${list.filter(b=>['PENDING','CONFIRMED','ACTIVE'].includes(b.status)).map(b=>{const a=Math.max(0,(Date.parse(b.startTime)-from)/span*100),z=b.vip?100:Math.min(100,(Date.parse(b.endTime)-from)/span*100);return `<div><b>${esc(b.computerName)}</b><div class="booking-track"><span style="left:${a}%;width:${Math.max(0,z-a)}%" title="${esc(date(b.startTime)+(b.vip?' · VIP Postpaid':' — '+date(b.endTime)))}">${esc(b.customerName)}</span></div></div>`;}).join('')||'<p>Kutilayotgan bron yo‘q.</p>'}</details>`;
  }
  async function create(preselected=[]){
    const users=(await api('/api/admin/users')).filter(u=>u.role==='client');const now=new Date((serverNow?serverNow+Date.now()-received:Date.now())+5*60000),end=new Date(now.getTime()+3600000);
    const dialog=form('Yangi bron',`<fieldset class="booking-pcs"><legend>Kompyuterlarni belgilang</legend>${computersData.filter(p=>p.pcNumber>0).map(p=>`<label><input type="checkbox" name="computerIds" value="${esc(p.id)}" ${preselected.includes(p.id)?'checked':''}>${esc(p.name)}</label>`).join('')}</fieldset><div id="bookingAllocation" class="booking-money" aria-live="polite">Kompyuterlarni tanlang.</div>
      <label>Mijoz ismi<input name="customerName" required maxlength="160"></label><label>Telefon<input name="customerPhone" type="tel" maxlength="60"></label>
      <div class="booking-pair"><label>Boshlanish sanasi<input name="startDate" type="date" value="${day(now)}" required></label><label>Vaqt (24 soat)<input name="startTime" value="${clock(now)}" pattern="([01][0-9]|2[0-3]):[0-5][0-9]" placeholder="18:00" required></label></div>
      <div class="booking-pair"><label>Tugash sanasi<input name="endDate" type="date" value="${day(end)}" required></label><label>Vaqt (24 soat)<input name="endTime" value="${clock(end)}" pattern="([01][0-9]|2[0-3]):[0-5][0-9]" placeholder="20:00" required></label></div>
      <label>To‘lov<select name="kind"><option value="NONE">To‘lovsiz</option><option value="CASH">Naqd depozit</option><option value="BALANCE">Mijoz balansidan</option></select></label>
      <label data-amount hidden>Jami depozit (barcha tanlangan PC uchun, so‘m)<input name="amount" type="number" inputmode="numeric" min="1" max="100000000"></label>
      <label data-member hidden>Balans egasi<select name="userId"><option value="">Tanlang</option>${users.map(u=>`<option value="${u.id}">${esc(u.username)} · ${money(u.balance)}</option>`).join('')}</select></label><p>Seans hali boshlanmaydi. Depozit mijoz kelganda seans to‘loviga o‘tkaziladi.</p>`,v=>write('/api/bookings',{computerIds:Array.from(dialog.querySelectorAll('[name=computerIds]:checked'),e=>e.value),customerName:v.customerName,customerPhone:v.customerPhone,startTime:new Date(v.startDate+'T'+v.startTime).toISOString(),endTime:new Date(v.endDate+'T'+v.endTime).toISOString(),payment:{kind:v.kind,amount:v.kind==='NONE'?0:Number(v.amount),...(v.kind==='BALANCE'?{userId:Number(v.userId)}:{})}}));
    dialog.querySelector('[name=kind]').onchange=e=>{const paid=e.target.value!=='NONE',member=e.target.value==='BALANCE';dialog.querySelector('[data-amount]').hidden=!paid;dialog.querySelector('[name=amount]').required=paid;dialog.querySelector('[data-member]').hidden=!member;dialog.querySelector('[name=userId]').required=member;};
    dialog.querySelector('[data-member]').after($('bookingAllocation'));let allocationRevision=0,allocationTimer;const updateAllocation=async()=>{const rev=++allocationRevision,fields=dialog.querySelector('form').elements;try{const d=await api('/api/bookings/allocation-preview','POST',{computerIds:Array.from(dialog.querySelectorAll('[name=computerIds]:checked'),e=>e.value),payment:{kind:fields.kind.value,amount:fields.kind.value==='NONE'?0:Number(fields.amount.value),...(fields.kind.value==='BALANCE'?{userId:Number(fields.userId.value)}:{})}});if(rev!==allocationRevision||!dialog.open)return;$('bookingAllocation').innerHTML=`<p>${d.count} ta PC · Jami depozit</p><strong class="booking-total">${money(d.totalDeposit)}</strong><div class="booking-breakdown">${d.allocations.map(p=>`<div><b>${esc(p.computerName)}</b><span>${money(p.deposit)}</span></div>`).join('')}</div><p>So‘m qoldig‘i PC raqami tartibida taqsimlanadi. Pul yo‘qolmaydi.</p>`;}catch(e){if(rev===allocationRevision&&dialog.open)$('bookingAllocation').textContent=e.message;}};dialog.addEventListener('input',()=>{allocationRevision++;clearTimeout(allocationTimer);allocationTimer=setTimeout(updateAllocation,250);});updateAllocation();
  }
  async function settings(){const data=await api('/api/booking-settings'),requestId=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");form('Bron sozlamalari',`<label>Yangi bron qabul qilish<select name="enabled"><option value="1">Yoqilgan</option><option value="0" ${data.settings.creationEnabled===false?'selected':''}>Vaqtincha to‘xtatilgan</option></select></label><p>Mavjud bronlar, seans ochish va qaytim ishlashda davom etadi.</p><label>Mijoz necha daqiqa kechikishi mumkin?<input name="grace" type="number" min="1" max="180" value="${data.settings.graceMinutes}" required></label><p>Kutish vaqti yangi bronlarga amal qiladi. Naqd depozit kassir tasdig‘i bilan qaytariladi.</p>`,v=>api('/api/booking-settings','PUT',{graceMinutes:Number(v.grace),creationEnabled:v.enabled==='1',expectedRevision:data.settings.revision,requestId}));}
  async function move(query){
    const data=await api('/api/bookings?'+new URLSearchParams(query));
    window.openBookingMove({data,pcs:computersData,preview:body=>api('/api/bookings/move-preview','POST',body),
      commit:body=>write('/api/bookings/move',body),
      complete:async body=>{
        for(const p of body.entries)window.BookingReminders?.done(p.id);
        showToast(body.action==='start'?'Tanlangan seanslar ochildi.':'Bron ko‘chirildi.','success');
        await load();fetchData();
      }});
  }
  function groupPath(action){return context.groupRows?'/api/booking-groups/'+context.groupId+'/'+action:'/api/bookings/'+context.id+'/'+action;}
  function clear(){for(const el of document.querySelectorAll('[data-booking-disabled]')){el.disabled=false;delete el.dataset.bookingDisabled;}context=null;quote=null;revision++;clearTimeout(timer);$('bookingCheckinInfo')?.remove();if($('clientSearchInput'))$('clientSearchInput').disabled=false;}
  async function start(id,groupId=null){const data=await api('/api/bookings?'+(groupId?'groupId='+encodeURIComponent(groupId):'bookingId='+encodeURIComponent(id))),pending=data.bookings.filter(r=>['PENDING','CONFIRMED'].includes(r.status)),b=groupId?pending[0]:data.bookings.find(r=>r.id===id);if(b&&groupId)b.groupRows=pending;if(!b)throw Error('Bron topilmadi.');const pc=computersData.find(p=>p.id===b.computerRef);if(!pc)throw Error('Kompyuter topilmadi.');
    if(!pending.includes(b)||b.needsReview||data.serverNow>=Date.parse(b.noShowAt))throw Error('Bron holati o‘zgardi. Ro‘yxatni yangilang.');
    if(pc.activeSession)return move(b.groupId?{groupId:b.groupId}:{bookingId:b.id});
    openStartModal(pc.id,pc.name,null,true);context=b;const info=document.createElement('div');info.id='bookingCheckinInfo';info.className='booking-checkin';
    info.innerHTML=`<b>${b.groupRows?b.groupRows.length+' ta PC · Guruh broni':'Bron: '+esc(b.customerName)}</b>${b.groupRows?'<p>Vaqt yoki summa har bir PC uchun kiritiladi. Tariflar va depozitlar alohida hisoblanadi.</p>':''}<label ${b.vip?'hidden':''}>Tugash sanasi<input type="date" id="bookingEndDate" value="${day(new Date(b.endTime||b.startTime))}"></label><div id="bookingQuote" aria-live="polite"></div>`;
    $('btnSubmitStart').parentElement.before(info);$('startCustomerName').value=b.customerName;$('inputTargetEndTime').value=clock(new Date(b.endTime||b.startTime));$('bookingEndDate').onchange=schedule;
    if(pc.bookingScreenSupported!==true)info.insertAdjacentHTML('beforeend','<p class="booking-error">Clientning bron ekrani tasdiqlanmagan. Clientni yangilang va aloqasini tekshiring; server bron to‘qnashuvini baribir tekshiradi.</p>');
    const cash=document.querySelector('input[name=paymentType][value=CASH]');if(cash)cash.checked=true;
    if(b.paymentKind==='BALANCE'){selectedCustomer={id:b.userId,name:b.customerName};$('clientSearchInput').disabled=true;info.insertAdjacentHTML('beforeend',`<p>Depozit mijoz hisobi #${Number(b.userId)} dan olingan. Shu mijozning seansi ochiladi.</p>`);}
    if(b.vip){
      for(const el of document.querySelectorAll('.start-tab-btn:not(#startTab-postpaid):not(:disabled)')){
        el.disabled=true;el.dataset.bookingDisabled='1';
      }
      info.querySelector('label').style.display='none';
      info.querySelector('b').after(document.createTextNode(' · VIP Postpaid · Hisob ochilgan paytdan boshlanadi.'));
      setStartMode('postpaid');
    }else{
      setStartMode('endtime');
      if(data.serverNow<Date.parse(b.startTime)){
        const minutes=Math.round((Date.parse(b.endTime)-Date.parse(b.startTime))/60000);
        const choices=document.createElement('div');choices.className='booking-early';
        choices.innerHTML=`<p>Mijoz erta keldi. Hisob hozirdan boshlanadi.</p><button type="button" data-until>${clock(new Date(b.endTime))} gacha</button><button type="button" data-length>${minutes} daqiqa</button>`;
        info.querySelector('b').after(choices);
        choices.querySelector('[data-until]').onclick=()=>{
          $('bookingEndDate').value=day(new Date(b.endTime));$('inputTargetEndTime').value=clock(new Date(b.endTime));
          setStartMode('endtime');schedule();
        };
        choices.querySelector('[data-length]').onclick=()=>{
          setStartMode('hours');setDurationInputUnit('minutes',false);
          $('inputMinutes').value=minutes;$('inputHours').value=minutes/60;schedule();
        };
      }
    }
    schedule();
  }
  function payload(){const mode=context.vip?'postpaid':currentStartMode,payment=document.querySelector('input[name=paymentType]:checked')?.value||'CASH';return {...(context.groupRows?{expectedRevisions:Object.fromEntries(context.groupRows.map(b=>[b.id,b.revision]))}:{expectedRevision:context.revision}),mode,computerId:context.computerRef,customerName:context.customerName,
    durationMinutes:mode==='client'?Math.round(Number($('clientHoursInput').value)*60):currentDurationInputUnit==='minutes'?Number($('inputMinutes').value):Math.round(Number($('inputHours').value)*60),amount:Number($('inputPrice').value),
    ...(mode==='endtime'?{targetEndTime:new Date($('bookingEndDate').value+'T'+$('inputTargetEndTime').value).toISOString()}:{}),
    customerId:context.paymentKind==='BALANCE'?context.userId:selectedCustomer?.id||null,paymentType:mode==='postpaid'?'POSTPAID':mode==='client'?'BALANCE':payment};}
  function schedule(){if(!context)return;quote=null;revision++;clearTimeout(timer);$('btnSubmitStart').disabled=true;timer=setTimeout(calculate,180);}
  async function calculate(){if(!context)return;const rev=revision;try{const body=payload(),key=JSON.stringify(body),id=context.id;const data=await api(groupPath('check-in-preview'),'POST',body);if(!context||rev!==revision)return;quote=data;quoteKey=key;
      $('bookingQuote').textContent=`Seans: ${data.isPostpaid?'VIP — yakunda hisoblanadi':money(data.price)} · Depozitdan: ${money(data.depositApplied)} · Hozir olinadi: ${money(data.additionalPayment)}${data.cardRefundPending?' · Kartaga qaytim kutilmoqda: '+money(data.cardRefundPending):''}${data.cashRefundPending?' · Naqd qaytim kutilmoqda: '+money(data.cashRefundPending):''}${data.balanceRelease?' · Balansga qaytadi: '+money(data.balanceRelease):''}`;
      $('bookingQuote').innerHTML=quoteView(data);
      if(!data.items&&data.endTime)$('bookingQuote').insertAdjacentHTML('afterbegin','<p>Tugashi · '+esc(date(data.endTime))+'</p>');$('startModalPrice').textContent=money(data.additionalPayment);$('startModalTotalLabel').textContent=data.items?'JAMI HOZIRGI TO‘LOV ('+data.count+' PC):':'HOZIRGI TO‘LOV:';$('startModalPerPcPrice').textContent=data.items?'Har biri tafsilotda':data.isPostpaid?'VIP Postpaid':money(data.price);$('startModalDurationSummary').textContent=data.isPostpaid?'Kassir yopguncha':data.items?'Har bir PC hisobi tafsilotda':Math.round(data.durationMinutes)+' daqiqa';$('btnSubmitStart').textContent=data.additionalPayment>0?money(data.additionalPayment)+(body.paymentType==='BALANCE'?' balansdan yechish va ochish':' qabul qilish va ochish'):'Seansni ochish';$('btnSubmitStart').disabled=false;
    }catch(e){if(context&&rev===revision)$('bookingQuote').textContent=e.message;}}
  async function submit(){if(busy||!context)return;busy=true;$('btnSubmitStart').disabled=true;try{const body=payload();if(!quote||quoteKey!==JSON.stringify(body))throw Error('Hisob yangilanishini kuting.');await write(groupPath('check-in'),{...body,quoteRevision:quote.quoteRevision});for(const b of context.groupRows||[context])window.BookingReminders?.done(b.id);closeModal('startSessionModal');clearMultiSelect();await load();fetchData();showToast('Bron seansi ochildi.','success');}catch(e){showToast(e.message,'error');schedule();}finally{busy=false;}}
  document.addEventListener('change',e=>{if(context&&e.target.name==='paymentType')schedule();});
  window.BookingUI={load,clear,schedule,submit,cancel,canManage,get vipOnly(){return !!context?.vip;},createSelected:safe(create),get active(){return !!context;}};
  window.loadBookings=load;window.startSessionFromBooking=start;window.startSessionFromBookingDirect=safe(async pcId=>{const b=computersData.find(p=>p.id===pcId)?.upcomingBooking;if(b?.id)await start(b.id);else showToast('Bron holati o‘zgargan. Kompyuterlar ro‘yxatini yangilang.','error');});
})();
