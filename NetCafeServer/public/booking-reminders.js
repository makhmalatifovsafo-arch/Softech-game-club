(()=>{
  // A reminder never creates a session. All actions use the normal cashier forms.
  const panel=document.createElement('aside');
  panel.id='bookingReminders';panel.hidden=true;
  panel.setAttribute('aria-label','Bron eslatmalari');
  document.body.append(panel);
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const time=s=>new Date(s).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const minute=60000, state=new Map();
  let records=[],nowAtSync=0,received=0,shown='',index=0,ctx,busy=false;
  const now=()=>nowAtSync+performance.now()-received;
  function enableSound(){
    try{
      ctx??=new AudioContext();
      if(ctx.state==='suspended')ctx.resume().catch(()=>{});
    }catch{} // Visual alerts still work if WebView audio is unavailable.
  }
  document.addEventListener('pointerdown',enableSound,{once:true});
  document.addEventListener('keydown',enableSound,{once:true});
  function chime(due){
    if(ctx?.state!=='running')return;
    try{
      for(const [i,f] of (due?[659,880]:[659]).entries()){
        const osc=ctx.createOscillator(),gain=ctx.createGain(),t=ctx.currentTime+i*.16;
        osc.frequency.value=f;gain.gain.setValueAtTime(.001,t);
        gain.gain.exponentialRampToValueAtTime(.08,t+.02);
        gain.gain.exponentialRampToValueAtTime(.001,t+.28);
        osc.connect(gain).connect(ctx.destination);osc.start(t);osc.stop(t+.3);
      }
    }catch{}
  }
  function hide(){panel.hidden=true;panel.replaceChildren();shown='';}
  function clear(){records=[];state.clear();index=0;hide();}
  function done(id){records=records.filter(r=>r.id!==id);state.delete(id);paint();}
  function sync({now:serverNow,rows}){
    if(!Number.isFinite(serverNow)||!Array.isArray(rows))return;
    nowAtSync=serverNow;received=performance.now();records=rows;
    const ids=new Set(rows.map(r=>r.id));
    for(const id of state.keys())if(!ids.has(id))state.delete(id);
    paint();
  }
  function paint(){
    if(!records.length||!authToken||!window.BookingUI?.canManage()||performance.now()-received>45000)return hide();
    const at=now(),visible=[];
    let ring=0;
    for(const r of records){
      const left=Date.parse(r.start)-at,remaining=Date.parse(r.deadline)-at;
      if(!(remaining>0)||left>15*minute)continue;
      const phase=left<=0?0:left<=5*minute?5:15;
      let item=state.get(r.id);
      if(!item||item.phase!==phase||item.rev!==r.revision||item.wake<=at){
        item={phase,rev:r.revision,wake:Infinity,muted:false};
        state.set(r.id,item);ring=Math.max(ring,phase===0?2:1);
      }
      if(!item.muted)visible.push({r,item,remaining,left});
    }
    if(ring)chime(ring===2);
    if(!visible.length||window.BookingUI.active||document.querySelector('dialog[open],#startSessionModal:not(.hidden)'))return hide();
    if(ring||index>=visible.length)index=0;
    const {r,item,remaining,left}=visible[index];
    const due=item.phase===0;
    const label=due?'Bron vaqti keldi':'Brongacha '+Math.ceil(left/minute)+' daqiqa';
    const key=[r.id,r.revision,index,visible.length,label,Math.ceil(remaining/minute)].join('/');
    if(key===shown)return;
    shown=key;
    panel.dataset.due=String(due);
    panel.innerHTML=`<header><strong role="status">${label}</strong><button data-action="dismiss" aria-label="Eslatmani yopish">×</button></header>
      <h3>${esc(r.computerName)} · ${time(r.start)}${r.vip?' dan · VIP Postpaid':' – '+time(r.end)}</h3>
      <p>${esc(r.name)} ${r.phone?' · '+esc(r.phone):''}</p>
      <p>${r.deposit?'Depozit · '+Number(r.deposit).toLocaleString('ru-RU')+' so‘m':'Depozitsiz'} · ${time(r.deadline)} gacha kutish</p>
      ${due?'<p>Mijoz keldimi? Seansni ochishdan oldin hisobni tekshiring.</p>':''}
      <footer>${`<button data-action="start">${due?'Mijoz keldi · Seans ochish':'Mijoz keldi · Erta ochish'}</button>`}
      ${remaining>5*minute?'<button data-action="later">5 daqiqadan keyin eslatish</button>':''}
      <button data-action="cancel">Bronni bekor qilish</button></footer>
      ${visible.length>1?`<button data-action="next">${index+1} / ${visible.length} · Keyingisi →</button>`:''}`;
    panel.hidden=false;
    panel.onclick=async event=>{
      const action=event.target.closest('button')?.dataset.action;
      if(!action||busy)return;
      if(action==='next'){index=(index+1)%visible.length;paint();return;}
      if(action==='later'||action==='dismiss'){
        item.muted=true;item.wake=action==='later'?now()+5*minute:Infinity;
        paint();return;
      }
      busy=true;
      try{
        if(action==='cancel')window.BookingUI.cancel({...r,customerName:r.name});
        if(action==='start')await window.startSessionFromBooking(r.id);
        hide();
      }catch(e){showToast(e.message,'error');window.refreshOnlineBookings?.();}
      finally{busy=false;}
    };
  }
  window.BookingReminders={sync,clear,done};
  setInterval(paint,1000);
})();
