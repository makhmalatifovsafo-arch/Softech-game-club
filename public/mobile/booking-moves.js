(()=>{
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const money=n=>Number(n).toLocaleString('ru-RU')+' so‘m';
 window.openBookingMove=function({data,pcs,preview,commit,complete}){
   const rows=data.bookings.filter(b=>['PENDING','CONFIRMED'].includes(b.status)&&!b.needsReview&&data.serverNow<Date.parse(b.noShowAt));
   if(!rows.length)throw Error('Ko‘chirish uchun ochilmagan bron qolmagan.');
   if(document.getElementById('seatChange'))return;
   const when=s=>new Date(s).toLocaleString('en-GB',{timeZone:data.timeZone,day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
   const first=rows[0],minutes=Math.round((Date.parse(first.endTime)-Date.parse(first.startTime))/60000);
   const options=pcs.filter(p=>p.pcNumber>0&&p.isVisible!==false&&p.isVisible!==0&&p.status!=='MAINTENANCE').sort((a,b)=>a.pcNumber-b.pcNumber);
   const dialog=document.createElement('dialog');
   dialog.id='seatChange';
   dialog.innerHTML=`<style>
    #seatChange{box-sizing:border-box;width:min(540px,95vw);max-height:90vh;background:#171d29;color:#f3f7ff;border-radius:18px;border:1px solid #3a465d;padding:19px;margin:auto;overflow:auto;font:14px/1.5 'Segoe UI',sans-serif}
    #seatChange::backdrop{background:#020615ad}
    #seatChange h2{font-size:19px;margin:0 0 6px;color:#fff}
    #seatChange label,#seatChange p{color:#cad4e6;font-size:14px;display:block;margin:6px 0}
    #seatChange .assign,#seatChange footer{display:flex;align-items:center;gap:10px;margin-top:9px}
    #seatChange .assign label{min-width:90px;display:flex;align-items:center;gap:6px}
    #seatChange input{width:17px;height:17px;accent-color:#90dc78}
    #seatChange select,#seatChange button{min-width:0;box-sizing:border-box;width:100%;padding:10px;border:1px solid #42516b;border-radius:10px;background:#232e41;color:white;font-size:14px}
    #seatChange [hidden]{display:none}
    #seatChange button{cursor:pointer;font-weight:600}
    #seatChange button:disabled,#seatChange select:disabled{opacity:.55}
    #seatChange button[data-next]{color:#10200d;background:#abeb83;width:160%}
    #seatChange .bill{background:#101624;padding:12px;border-radius:12px;margin-top:12px}
    #seatChange .bill strong{color:#b2f5ae}
    #seatChange [role=alert]{color:#ffbb94}
    #seatChange .split{padding:7px 0;border-bottom:1px solid #343e50}
   </style>
   <h2>Bronni boshqarish</h2>
   <p>${esc(first.customerName)} · ${when(first.startTime)}${first.vip?' dan · VIP Postpaid':' – '+when(first.endTime)}</p>
   <p>Belgilangan PC’largina o‘zgaradi. Band PC’dagi faol seans davom etadi.</p>
   ${rows.map((b,i)=>`<div class="assign"><label><input type="checkbox" checked data-pick="${i}">${esc(b.computerName)}</label>→
    <select aria-label="${esc(b.computerName)} uchun stol" data-target="${i}">
      ${options.some(p=>p.id===b.computerRef)?'':'<option value="">Tanlang</option>'}
      ${options.map(p=>`<option value="${esc(p.id)}" ${p.id===b.computerRef?'selected':''}>${esc(p.name||'PC-'+p.pcNumber)}${p.roomName?' · '+esc(p.roomName):''}${p.activeSession?' · Hozir band':''}</option>`).join('')}
    </select></div>`).join('')}
   <label>Amal<select name="action"><option value="move">Faqat bronni ko‘chirish</option><option value="start">Tanlanganlarni hozir ochish</option></select></label>
   <label data-time hidden>Seans<select name="timing">${first.vip?'<option value="vip">VIP Postpaid</option>':`<option value="until">${when(first.endTime)} gacha</option><option value="duration">${minutes} daqiqa</option>`}</select></label>
   <label data-pay hidden>Qo‘shimcha to‘lov<select name="payment"><option value="CASH">Naqd</option><option value="CARD">Karta</option></select></label>
   <div data-quote aria-live="polite"></div><p role="alert"></p>
   <footer><button data-close>Yopish</button><button data-next>Hisobni tekshirish</button></footer>`;
   document.body.append(dialog);
   const $=q=>dialog.querySelector(q),next=$('[data-next]'),action=$('[name=action]'),alert=$('[role=alert]');
   const controls=[...dialog.querySelectorAll('select,input,button')];
   let pending=false,approved=null;
   function update(){
     approved=null;alert.textContent='';$('[data-quote]').replaceChildren();
     next.textContent='Hisobni tekshirish';
     $('[data-time]').hidden=action.value!=='start';
     $('[data-pay]').hidden=action.value!=='start'||first.vip;
     rows.forEach((b,i)=>{$(`[data-target="${i}"]`).disabled=!$(`[data-pick="${i}"]`).checked;});
   }
   function show(q){
     const immediately=action.value==='start';
     const detail=q.items.map(r=>`<div class="split"><b>PC-${r.from} → PC-${r.to} · ${esc(r.room)}</b>
       <p>${r.vip?'VIP · soatiga':'O‘yin'} ${r.oldPrice!=null&&r.oldPrice!==r.price?money(r.oldPrice)+' → ':''}${money(r.price)}${r.end?' · '+when(r.end)+' gacha':''}</p>
       <p>Depozit ${money(r.deposit)} · ${r.vip?'Hisob yakunda':'Qolgan to‘lov '+money(r.additionalPayment)}</p></div>`).join('');
     $('[data-quote]').innerHTML=`<div class="bill">${detail}
       <p>Jami depozit · ${money(q.deposit)}</p>
       <strong>${immediately?'Hozir olinadi':'Hozir olinmaydi'} · ${money(immediately?q.additionalPayment:0)}</strong>
       ${q.cashRefundPending?`<p>Naqd qaytim · ${money(q.cashRefundPending)}</p>`:''}
       ${q.cardRefundPending?`<p>Kartaga qaytim · ${money(q.cardRefundPending)}</p>`:''}
       ${q.balanceRelease?`<p>Balansga qaytadi · ${money(q.balanceRelease)}</p>`:''}
       <p>${immediately?'Pul va PC’larni tekshiring. Qaytimlar alohida tasdiqlanadi.':'Vaqt va depozit saqlanadi. Ko‘rsatilgan hisob taxminiy, to‘lov seans ochilganda aniqlanadi.'}</p></div>`;
     next.textContent=immediately?'Tasdiqlash va ochish':'Ko‘chirishni tasdiqlash';
   }
   dialog.onchange=update;
   dialog.oncancel=e=>{if(pending)e.preventDefault();};
   dialog.onclose=()=>dialog.remove();
   $('[data-close]').onclick=()=>dialog.close();
   next.onclick=async()=>{
     if(pending)return;
     const entries=rows.flatMap((b,i)=>$(`[data-pick="${i}"]`).checked?[{id:b.id,revision:b.revision,to:$(`[data-target="${i}"]`).value}]:[]);
     if(!entries.length||entries.some(e=>!e.to)||new Set(entries.map(e=>e.to)).size!==entries.length){
       alert.textContent='Har bir tanlangan bron uchun alohida PC tanlang.';return;
     }
     const body={entries,action:action.value,timing:$('[name=timing]').value,paymentType:$('[name=payment]').value};
     const disabled=controls.map(c=>c.disabled);
     pending=true;controls.forEach(c=>c.disabled=true);alert.textContent='Tekshirilmoqda…';
     try{
       if(!approved){
         const q=await preview(body);alert.textContent='';
         approved={...body,quoteRevision:q.quoteRevision};
         show(q);
       }else{
         const result=await commit(approved);
         dialog.close();await complete(approved,result);
       }
     }catch(error){
       if(!approved||error.data?.operationNotApplied||error.status===409)update();
       alert.textContent=error.message;
     }finally{pending=false;controls.forEach((c,i)=>c.disabled=disabled[i]);}
   };
   dialog.showModal();
 };
})();
