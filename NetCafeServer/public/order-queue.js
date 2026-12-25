// The queue is persisted on the server. Closing a notification is not a decision.
(()=>{
  const open=document.getElementById('openOrderQueue');
  if(!open)return;
  const badge=document.getElementById('orderQueueCount');
  function el(tag,text,cls){
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  }
  function button(text,handler,cls){
    const b=el('button',text,cls);b.type='button';b.onclick=handler;return b;
  }
  const popup=el('aside',null,'orderAlerts'),panel=el('dialog',null,'orderPanel');
  popup.setAttribute('aria-live','polite');
  panel.setAttribute('aria-label','Bar buyurtmalari');
  const header=el('header'),list=el('div',null,'orderList'),notice=el('p',null,'orderProblem');
  header.append(el('h2','Buyurtmalar'),button('Yangilash',()=>refresh()),button('Yopish',()=>panel.close()));
  panel.append(header,notice,list);document.body.append(popup,panel);
  const hidden=new Set(),busy=new Set();
  let orders=[],last='',identity,version=0;
  const token=()=>typeof authToken==='string'?authToken:'';
  const sum=n=>Number(n).toLocaleString('uz-UZ')+' so‘m';
  const desk=o=>'PC-'+String(o.currentPc||o.pcNumber).padStart(2,'0');
  const stages={NEW:'Yangi buyurtma',ACCEPTED:'Qabul qilindi',ON_WAY:'Yetkazilmoqda',DELIVERED:'Yetkazildi'};
  const payment={CLIENT_BALANCE:'Shaxsiy balans',CASH:'Naqd',ON_PC_SESSION:'Seans hisobiga',CARD:'Karta'};
  open.onclick=async()=>{
    if(!token())return;
    if(identity!==token())await refresh();
    if(!identity||identity!==token())return;
    panel.showModal();draw();refresh();
  };
  panel.onclose=()=>draw();
  function card(o,alert){
    const box=el('article',null,'orderCard');
    box.dataset.orderId=o.id;
    const head=el('header');
    head.append(el('b',desk(o)),el('strong',stages[o.fulfillment]),el('small','#'+o.id+' · '+new Date(o.createdAt.replace(' ','T')+'Z').toLocaleTimeString('uz-UZ',{hour:'2-digit',minute:'2-digit'})));
    if(alert)head.append(button('✕',()=>{hidden.add(o.id);draw();},'dismiss'));
    box.append(head);
    if(o.currentPc&&o.currentPc!==o.pcNumber)box.append(el('small','Avvalgi joy · PC-'+o.pcNumber));
    for(const item of o.lines){
      const row=el('div',null,'orderLine');
      row.append(el('span',item.quantity+' × '+item.name),el('span',sum(item.total)));box.append(row);
    }
    if(o.note)box.append(el('p',o.note,'orderNote'));
    const paid=o.payment==='PAID',waiting=o.fulfillment==='NEW';
    const total=el('div',null,'orderLine orderTotal');
    total.append(el('span',payment[o.method]+(paid?' · To‘langan':waiting?'':' · To‘lanmagan')),el('b',sum(o.total)));box.append(total);
    const actions=el('footer');
    const act=(title,action,cls='primary')=>{
      const btn=button(title,()=>submit(o,action),cls);btn.disabled=busy.has(o.id);actions.append(btn);
    };
    if(waiting){
      if(o.sessionStatus==='ACTIVE') {
        box.append(el('p',o.method==='CLIENT_BALANCE'?'Tasdiqlansa, pul balansdan yechiladi.':'Buyurtmani qabul qilasizmi?'));
        act('Qabul qilish','confirm');
      } else box.append(el('p','Seans tugagan. Buyurtmani rad eting.'));
      act('Rad etish','reject','reject');
    }else{
      if(o.fulfillment==='ACCEPTED')act('Yetkazishga berish','dispatch');
      if(o.fulfillment==='ON_WAY')act('Yetkazildi','deliver');
      if(o.method==='CASH'&&!paid)act('Pul olindi','pay','cash');
    }
    box.append(actions);
    return box;
  }
  function draw(){
    badge.textContent=String(orders.length);
    const waiting=orders.filter(o=>o.fulfillment==='NEW');
    open.classList.toggle('hasOrders',waiting.length>0);
    list.replaceChildren();popup.replaceChildren();
    if(panel.open){
      for(const o of [...waiting,...orders.filter(o=>o.fulfillment!=='NEW')])list.append(card(o,false));
      if(!orders.length)list.append(el('p','Hozir navbatda buyurtma yo‘q.'));
    }else{
      const alerts=waiting.filter(o=>!hidden.has(o.id));
      for(const o of alerts.slice(0,2))popup.append(card(o,true));
      if(alerts.length>2)popup.append(button('Barcha buyurtmalar ('+orders.length+')',()=>open.click()));
    }
  }
  async function submit(o,action){
    if(busy.has(o.id)||!identity||identity!==token())return;
    const body={orderId:o.id};
    if(action==='reject'){
      const reason=prompt('Rad etish sababi (mijozga ko‘rinadi)','Mahsulot tugagan');
      if(!reason?.trim())return;
      body.reason=reason.trim();
    }
    if(action==='pay'){
      if(!confirm(desk(o)+' · #'+o.id+' uchun '+sum(o.total)+' naqd pulni oldingizmi?'))return;
      body.paymentMethod='CASH';
    }
    const key=identity;
    busy.add(o.id);draw();
    try{
      const response=await fetch('/api/bar/orders/'+(action==='pay'?o.id+'/pay':action),{
        method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
      const data=await response.json();
      if(!response.ok||!data.success)throw Error(data.error||'Amal bajarilmadi.');
    }catch(error){
      if(token()===key)alert(error.message+' Navbatni tekshiring.');
    }finally{
      busy.delete(o.id);await refresh();draw();
    }
  }
  async function refresh(){
    const key=token(),id=++version;
    if(key!==identity){
      identity=key;orders=[];last='';hidden.clear();notice.textContent='';
      if(panel.open)panel.close();draw();
    }
    if(!key)return;
    try{
      const response=await fetch('/api/bar/queue',{cache:'no-store',headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(8000)});
      if((response.status===401||response.status===403)&&version===id){
        orders=[];last='';hidden.clear();if(panel.open)panel.close();draw();return;
      }
      if(!response.ok)throw Error();
      const data=await response.json();
      if(version!==id||token()!==key)return;
      notice.textContent='';
      const snapshot=JSON.stringify(data.orders);
      if(snapshot===last)return;
      const chime=data.orders.some(o=>o.fulfillment==='NEW'&&!orders.some(p=>p.id===o.id));
      last=snapshot;orders=data.orders;
      for(const n of hidden)if(!orders.some(o=>o.id===n))hidden.delete(n);
      draw();
      if(chime)playBarOrderChime();
    }catch{
      if(version===id)notice.textContent='Kassa bilan aloqa yo‘q. Oxirgi ma’lumot ko‘rsatilmoqda.';
    }
  }
  window.refreshOrderQueue=refresh;
  window.addEventListener('focus',refresh);
  setInterval(refresh,15000);
  refresh();
})();
