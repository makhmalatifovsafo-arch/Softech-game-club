(() => {
  const dialog=document.createElement('dialog');
  dialog.id='cashControlPanel';
  dialog.setAttribute('aria-labelledby','ccTitle');
  dialog.innerHTML=`<header><h2 id="ccTitle">Smena va kassa</h2><button type="button" aria-label="Yopish">×</button></header><section></section>`;
  document.body.append(dialog);
  const body=dialog.querySelector('section');
  const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const money=n=>Number(n).toLocaleString('uz-UZ')+' so‘m';
  const time=t=>new Date(/^[\d-]+ [\d:]+$/.test(t)?t.replace(' ','T')+'Z':t).toLocaleString('uz-UZ',{dateStyle:'short',timeStyle:'short'});
  const row=(label,n)=>'<div class="ccRow"><span>'+label+'</span><b>'+money(n)+'</b></div>';
  const diff=n=>n<0?'<strong class="ccLoss">Kamomad · '+money(-n)+'</strong>':n>0?'<strong class="ccExtra">Ortiqcha · '+money(n)+'</strong>':'<strong class="ccMatch">Hisob mos · 0 so‘m</strong>';
  let saving=false,generation=0;
  dialog.querySelector('header button').onclick=()=>{if(!saving)dialog.close();};
  dialog.oncancel=e=>{if(saving)e.preventDefault();};
  dialog.onclose=()=>{generation++;body.replaceChildren();};
  async function request(payload,params=''){
    const res=await fetch('/api/shifts/current'+params,{cache:'no-store',method:payload?'POST':'GET',
      headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const result=await res.json();
    if(!res.ok||!result.success)throw Error(result.error||'Smena ma’lumotlarini tekshiring.');
    return result;
  }
  function message(a){
    const d=a.details;
    const pc=d.pcNumber?'PC-'+String(d.pcNumber).padStart(2,'0')+' · ':'';
    if(a.type==='MAINTENANCE_ON')return pc+'Texnik xizmat yoqildi';
    if(a.type==='NO_SHIFT_ALERT')return 'Smenasiz pul amali · '+d.channel+' · '+money(d.amount);
    if(a.type==='STOP_ALERT')return d.window+' daqiqada '+d.count+' ta seans bekor qilindi yoki qaytim bilan erta yopildi';
    return pc+(d.bookingId?'Bron qaytimi':d.fast?'Tez qaytim':'Yirik qaytim')+' · '+money(d.amount);
  }
  function overview(c){
    if(c.basic)return '<aside><h3>Standard</h3><p>Kassir ogohlantirishlari, smenasiz amallar nazorati va egasiga Telegram xabarlari Business tarifida mavjud.</p></aside>';
    const l=c.limits;
    return `<aside><h3>Klub egasiga xabar</h3>
      <p class="${c.ownerLinked?'ccMatch':'ccExtra'}">${c.ownerLinked?'Telegram ulangan':'Telegram ulanmagan'}</p>
      ${!c.ownerLinked?'<p>Klub egasi o‘z hisobi bilan Bronlar → Telegramni ulash va to‘lov sozlamalaridan @softechplay_bot ni ulashi kerak.</p>':''}
      ${c.waiting?'<p>Yuborish navbatida · '+c.waiting+'</p>':''}
      <h3>Nazorat</h3>
      ${c.alerts.map(a=>'<article><strong class="ccExtra">'+esc(message(a))+'</strong><p>'+esc(time(a.at.replace(' ','T')))+(a.type==='MAINTENANCE_ON'?'':' · '+esc(a.details.cashier))+'</p></article>').join('')||'<p>Hozircha ogohlantirish yo‘q.</p>'}
      <details><summary>Ogohlantirish mezonlari</summary>
      <p>${money(l.large)} va undan katta qaytim yoki ilk ${l.minutes} daqiqada to‘lovning kamida ${l.percent}% i va kamida ${money(l.fast)} qaytarilsa.</p>
      <p>${l.window} daqiqada ${l.count} ta seans bekor qilinsa yoki qaytim bilan erta yopilsa. Har bir holatni alohida tekshiring.</p></details>
      </aside>`;
  }
  function history(rows){
    if(!rows.length)return '';
    const options=rows.map((r,i)=>`<option value="${i}">#${r.id} · ${esc(r.cashier)} · ${esc(time(r.closedAt))}</option>`).join('');
    return `<details class="ccHistory"><summary>Oxirgi yopilgan smenalar · ${rows.length}</summary>
      ${rows.length>1?`<div class="ccPick">${['Birinchi smena','Ikkinchi smena'].map(title=>`<label>${title}<select>${options}</select></label>`).join('')}</div><div id="ccCompare"></div>`:''}
      ${rows.map(r=>`<article><b>#${r.id} · ${esc(time(r.closedAt))} · ${esc(r.cashier)}</b>
        ${row('Kutilgan',r.expected)+row('Sanaldi',r.actual)+diff(r.difference)}${r.note?'<p>'+esc(r.note)+'</p>':''}</article>`).join('')}</details>`;
  }
  function compare(rows){
    const target=body.querySelector('#ccCompare');
    if(!target)return;
    const [first,second]=body.querySelectorAll('.ccPick select');
    second.selectedIndex=1;
    const show=()=>{
      const a=rows[first.value],b=rows[second.value];
      if(a===b){target.textContent='Solishtirish uchun ikki xil smenani tanlang.';return;}
      const cells=(title,f)=>'<div><span>'+title+'</span><b>'+f(a)+'</b><b>'+f(b)+'</b></div>';
      target.innerHTML=cells('Smena',r=>'#'+r.id)+cells('Ochdi',r=>esc(r.openedBy))+cells('Ochildi',r=>esc(time(r.openedAt)))+
        cells('Yopdi',r=>esc(r.cashier))+cells('Yopildi',r=>esc(time(r.closedAt)))+
        Object.entries({startCash:'Boshlang‘ich',systemCash:'Sof naqd',systemCard:'Karta va elektron',expenses:'Xarajat',collected:'Inkassatsiya',expected:'Kutilgan',actual:'Sanaldi',difference:'Farq'})
          .map(([k,label])=>cells(label,r=>k==='difference'?diff(r[k]):money(r[k]))).join('');
    };
    first.onchange=second.onchange=show;show();
  }
  function outside(o){
    const ops={CAPTURE:'Depozit',TOPUP:'Balans to‘ldirish',PREPAID:'Oldindan to‘lov',POSTPAID_SETTLEMENT:'Yakuniy to‘lov',REFUND:'Qaytim',RELEASE:'Depozit qaytimi',BAR_SALE:'Bar savdosi'};
    return `<h3>Kun bo‘yicha · ${o.n} ta amal</h3>${row('Sof naqd',o.cash)}${row('Karta va elektron',o.card)}
      <p>Kunlik hisobotga kiradi. Keyingi smenaga avtomatik qo‘shilmaydi.</p>
      ${o.rows.map(r=>`<article>${row(esc(ops[r.operation]||r.operation)+' · '+esc(r.channel),r.amount)}
        <span>№${r.id} · ${esc(r.cashier)} · ${new Date(r.recorded).toLocaleTimeString('uz-UZ',{timeZone:'Asia/Tashkent'})}</span></article>`).join('')}
      ${o.next?`<button type="button" data-before="${o.next}">Keyingi 50 ta</button>`:''}`;
  }
  function management(s,c){
    if(!c.policy)return '';
    return `<div class="ccHistory"><b>Majburiy smena · ${c.policy.required?'Yoqilgan':'O‘chiq'}</b>
      <p>Majburiy rejimda yangi savdo va seans uchun smena ochiladi. Seansni yakunlash va qaytim berish ochiq qoladi.</p>
      ${c.canManage?`<button id="ccPolicy" type="button">Majburiy smenani ${c.policy.required?'o‘chirish':'yoqish'}</button>`:''}</div>
      ${s&&c.canManage?`<details class="ccHistory"><summary>Inkassatsiya yoki xarajat</summary>
        <form id="ccOut"><p>Naqd pulni olib chiqish qaydi. Pul o‘tkazmasi bajarilmaydi.</p>
        <label>Amal<select name="kind"><option value="COLLECTION">Inkassatsiya</option><option value="EXPENSE">Xarajat</option></select></label>
        <label>Summa (so‘m)<input inputmode="numeric" required name="amount" autocomplete="off"></label>
        <label>Kimga yoki nima uchun<input name="note" required minlength="3" maxlength="200"></label>
        <output aria-live="polite"></output><button type="submit">Chiqimni qayd etish</button></form></details>`:''}
      ${c.withdrawals?.length?`<details class="ccHistory"><summary>Chiqimlar · oxirgi ${c.withdrawals.length} ta</summary>
        ${c.withdrawals.map(r=>`<article>${row((r.kind==='EXPENSE'?'Xarajat':'Inkassatsiya')+' №'+r.id,r.amount)}
          Smena #${r.shiftId} · ${esc(r.cashier)} · ${esc(time(r.recorded))}<p>${esc(r.note)}</p></article>`).join('')}</details>`:''}
      ${c.canManage&&c.outside?`<details class="ccHistory"><summary>Smenasiz amallar · bugun ${c.outside.n} ta</summary>
        <label>Sana (Toshkent)<input id="ccDay" type="date" value="${c.outside.date}"></label>
        <button id="ccFilter" type="button">Kunni ko‘rsatish</button>
        <div id="ccReport" aria-live="polite">${outside(c.outside)}</div></details>`:''}`;
  }
  function wire(s,c){
    compare(c.history);
    const policy=body.querySelector('#ccPolicy'),out=body.querySelector('#ccOut'),report=body.querySelector('#ccReport');
    async function write(payload,question){
      if(saving)return;
      if(body.querySelector('#ccCash').value||body.querySelector('textarea')?.value)question+='\nSmena uchun kiritilgan summa va izoh tozalanadi.';
      if(!window.confirm(question))return;
      saving=true;
      body.querySelectorAll('button,input,textarea,select').forEach(el=>el.disabled=true);
      try{
        const result=await request(payload);
        saving=false;
        const current=generation;
        await load();
        if(generation===current+1&&dialog.open){
          const ok=document.createElement('p');ok.className='ccMatch';ok.setAttribute('role','status');
          ok.textContent=result.withdrawalId?'Chiqim №'+result.withdrawalId+' saqlandi.':'Smena tartibi saqlandi.';
          body.prepend(ok);dialog.scrollTop=0;
        }
        window.refreshShiftIndicator();
      }catch(err){
        const warn=document.createElement('p');warn.className='ccExtra';warn.setAttribute('role','alert');
        warn.textContent=err.message+' Takrorlashdan oldin holat va chiqimlar tarixini tekshiring.';
        body.append(warn);reloadButton();warn.scrollIntoView({block:'center'});
      }finally{saving=false;}
    }
    if(policy)policy.onclick=()=>write({action:'policy',required:!c.policy.required,revision:c.policy.revision},policy.textContent+' tasdiqlansinmi?');
    if(out)out.onsubmit=e=>{
      e.preventDefault();
      const data=new FormData(out),raw=data.get('amount').replace(/\s/g,''),amount=Number(raw),note=data.get('note').trim();
      const msg=out.querySelector('output');
      if(!/^\d+$/.test(raw)||amount<1||amount>Math.min(s.expectedCash,1e12)){msg.textContent='Kutilgan naqd qoldiq doirasida musbat butun summa kiriting.';return;}
      if(note.length<3){msg.textContent='Kamida 3 belgili izoh kiriting.';return;}
      write({action:'withdraw',requestId:crypto.randomUUID(),shiftId:s.id,revision:s.revision,kind:data.get('kind'),amount,note},
        out.querySelector('option:checked').textContent+' · '+money(amount)+'\n'+note+'\nQoladi · '+money(s.expectedCash-amount)+'\nTasdiqlaysizmi?');
    };
    if(report){
      const date=body.querySelector('#ccDay');
      let seq=0;
      async function refresh(before){
        const id=++seq;
        if(!date.value){report.textContent='Sanani tanlang.';return;}
        report.textContent='Tekshirilmoqda…';
        try{
          const r=await request(undefined,'?'+new URLSearchParams({outside:1,day:date.value,before}));
          if(seq===id){report.innerHTML=outside(r.outside);report.scrollIntoView({block:'nearest'});}
        }catch(err){if(seq===id)report.textContent=err.message;}
      }
      date.onchange=body.querySelector('#ccFilter').onclick=()=>refresh(0);
      report.onclick=e=>{if(e.target.dataset.before)refresh(e.target.dataset.before);};
    }
  }
  function reloadButton(){
    const b=document.createElement('button');b.type='button';b.textContent='Qayta tekshirish';b.onclick=load;body.append(b);
  }
  async function load(){
    if(saving)return;
    const current=++generation;
    body.textContent='Kassa tekshirilmoqda…';
    try{
      const {shift:s,controls:c}=await request();
      if(current!==generation||!dialog.open)return;
      body.innerHTML=`<div class="ccCols"><form>
        <h3>${s?'Smena #'+s.id+' · '+esc(time(s.openedAt)):'Yangi smena'}</h3>
        ${s?row('Boshlang‘ich naqd',s.startCash)+row('Naqd tushum − qaytim',s.systemCash)+row('Karta va elektron to‘lovlar',s.systemCard)+
        row('Xarajat',-(s.expenses||0)||0)+row('Inkassatsiya',-(s.collected||0)||0)+
        '<div class="ccTotal">'+row('Kutilgan naqd',s.expectedCash)+'</div>':'<p>Ochiq smena yo‘q. Savdoni boshlashdan avval kassadagi naqd pulni sanang.</p>'}
        <label>${s?'Haqiqiy naqd pul':'Boshlang‘ich naqd pul'} (so‘m)
        <input id="ccCash" type="text" autocomplete="off" inputmode="numeric" required placeholder="Summani kiriting"></label>
        <output aria-live="polite"></output>
        ${s?'<label>Izoh (ixtiyoriy)<textarea maxlength="300" rows="2" placeholder="Farq sababini yozishingiz mumkin"></textarea></label>':''}
        <button class="ccPrimary" disabled>${s?'Smenani yopish':'Smenani ochish'}</button>
        </form>${overview(c)}</div>${management(s,c)}${history(c.history)}`;
      wire(s,c);
      const form=body.querySelector('form'),input=form.querySelector('input'),submit=form.querySelector('button');
      const count=()=>{const v=input.value.replace(/\s/g,'');return /^\d+$/.test(v)&&Number(v)<=1e12?Number(v):null;};
      input.oninput=()=>{
        const n=count();submit.disabled=n===null||saving;
        form.querySelector('output').innerHTML=n===null?(input.value?'Butun so‘mda kiriting.':''):s?diff(Math.round((n-s.expectedCash)*100)/100):money(n);
      };
      form.onsubmit=async e=>{
        e.preventDefault();
        const n=count();if(n===null||saving||submit.disabled)return;
        if(s&&!window.confirm('Smena #'+s.id+' yopilsinmi?\nSanaldi '+money(n)+'\n'+form.querySelector('output').textContent))return;
        saving=true;submit.disabled=true;input.disabled=true;
        const note=form.querySelector('textarea');if(note)note.disabled=true;
        try{
          const r=await request(s?{action:'close',shiftId:s.id,revision:s.revision,endCash:n,note:note.value}:{action:'open',startCash:n});
          const x=r.closedShift;
          body.innerHTML=x?'<h3>Smena #'+x.id+' yopildi</h3>'+row('Kutilgan naqd',x.expectedCash)+row('Sanaldi',x.endCash)+diff(x.cashDifference):
            '<h3>Smena #'+r.shift.id+' ochildi</h3>'+row('Boshlang‘ich naqd',r.shift.startCash);
          reloadButton();
          window.refreshShiftIndicator();
          if(typeof loadAuditHistory==='function'&&document.getElementById('view-history')?.offsetParent)void loadAuditHistory();
        }catch(err){
          const warn=document.createElement('p');warn.className='ccExtra';warn.setAttribute('role','alert');
          warn.textContent=err.message+' Smena holatini qayta tekshiring.';form.append(warn);reloadButton();
        }finally{saving=false;}
      };
      input.focus({preventScroll:true});
    }catch(err){body.textContent=err.message+' ';reloadButton();}
  }
  window.openShiftControl=()=>{if(!dialog.open){dialog.showModal();load();}};
  for(const id of ['shiftControl','historyShift'])document.getElementById(id)?.addEventListener('click',window.openShiftControl);
  // Do not recalculate financial reports or replace the cashier's input on a socket update.
  const label=document.querySelector('#shiftControl .nav-label');
  let timer,latestId,previousToken;
  window.refreshShiftIndicator=()=>{
    if(!label||timer||typeof authToken!=='string'||!authToken)return;
    timer=setTimeout(async()=>{
      const token=authToken;
      try{
        if(!token)return;
        const res=await fetch('/api/shifts/current?indicator=1',{cache:'no-store',headers:{Authorization:'Bearer '+token}});
        if(!res.ok)return;
        const {openId,latest}=await res.json();
        if(token!==authToken||openId===undefined)return;
        if(previousToken!==token){latestId=undefined;previousToken=token;}
        label.textContent=(openId?'Smena #'+openId:'Smena ochilmagan')+(latest?' ⚠':'');
        label.style.color=latest||!openId?'#ffd382':'';
        if(latest&&latest.id>latestId){
          const message={NO_SHIFT_ALERT:'Smenasiz pul amali',REFUND_ALERT:'Qaytimni tekshiring',STOP_ALERT:'Ko‘p seans erta yopildi yoki bekor qilindi',MAINTENANCE_ON:'Texnik xizmat yoqildi'}[latest.kind];
          if(message&&typeof showToast==='function')showToast(message+' · Smena va kassa','warning');
          if(typeof currentAppView!=='undefined'&&currentAppView==='history')void loadAuditHistory();
        }
        latestId=latest?.id||0;
      }catch{/* The next desk update retries the indicator. */}
      finally{timer=null;}
    },550);
  };
  window.refreshShiftIndicator();
})();
