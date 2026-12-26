import {connectLive} from './live.js';
import './release-presentation.js';
import {makeRequest,open} from './crypto.js';
import './computer-state.js';
import {createOperatorTools} from './operator-tools.js';
import {createManagerTools,managerSettingRequest} from './manager-tools.js';
import {reportInsights} from './report-view.js';
const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),money=n=>Number(n||0).toLocaleString('uz-UZ')+' so‘m';
function readSavedSession(){
 let value=null;
 try{value=localStorage.getItem('softech-mobile');}catch{}
 if(!value)try{value=sessionStorage.getItem('softech-mobile');}catch{}
 try{return JSON.parse(value||'{}')||{};}catch{return {};}
}
let saved=readSavedSession();
if(!String(saved.token||'').startsWith('mbl_'))saved={};
const state={...saved,tab:['club_owner','manager'].includes(saved.user?.role)?'reports':'computers',pcs:[],report:null,items:[],loading:false,action:false,stamp:null};let modalAction,toastTimer;
function notice(text){$('#notice').textContent=text;$('#notice').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#notice').hidden=true,9000);}
function remember(){
 const value=JSON.stringify({clubId:state.clubId,token:state.token,user:state.user,name:state.name});
 try{localStorage.setItem('softech-mobile',value);sessionStorage.removeItem('softech-mobile');}
 catch{try{sessionStorage.setItem('softech-mobile',value);}catch{}}
}
async function cloud(route,body,controller){const timer=controller?setTimeout(()=>controller.abort(),12000):null;try{const r=await fetch('/api/mobile/'+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(state.token?{Authorization:'Bearer '+state.token}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',signal:controller?.signal||AbortSignal.timeout(12000)});const d=await r.json();if(!r.ok)throw Object.assign(Error(d.error||'Bulut bilan aloqa yo‘q.'),{status:r.status,sessionInvalid:r.status===401&&route.startsWith('dashboard/')&&route!=='dashboard/login'});return d;}finally{if(timer)clearTimeout(timer);}}
let relayHandshake;
function prepareRelay(){
 const token=state.token;
 if(relayHandshake?.token===token)return relayHandshake.pending;
 const pending=Promise.all([cloud('dashboard/session'),cloud('connection?club='+state.clubId)]).finally(()=>{
   if(relayHandshake?.pending===pending)relayHandshake=null;
 });
 relayHandshake={token,pending};return pending;
}
export async function remote(path,method='GET',body){
 if(path==='/api/auth/login'){
  const result=await cloud('dashboard/login',{clubId:state.clubId,...body});state.name=result.name;state.grant=result.grant;return result;
 }
 if(path==='/api/auth/logout')return cloud('dashboard/logout',{});
 if(path==='/api/auth/me'){
  const result=await cloud('dashboard/session');state.grant=result.grant;return result;
 }
 const resources={'/api/computers':'computers','/api/shifts/current':'cash','/api/bar/items':'bar','/api/reports/financial':'reports'};
 const parsed=new URL(path,location.origin);
 if(method==='GET'&&resources[parsed.pathname]){
  parsed.searchParams.set('resource',resources[parsed.pathname]);
  const result=await cloud('dashboard/data?'+parsed.searchParams);
  return result.data;
 }
 if(owner()&&method!=='GET'&&!managerSettingRequest(path,method))throw Error('Menejer mobil dasturida bu amal yopiq.');
 if(!navigator.onLine)throw Error('Internet bilan aloqa yo‘q.');
 const token=state.token;
 const [session,connection]=await prepareRelay();
 if(token!==state.token)throw Error('Hisob o‘zgardi.');
 state.grant=session.grant;state.user=session.user;
 if(!navigator.onLine)throw Error('Internet yo‘q. Oflaynda buyruq yuborilmaydi.');state.name=connection.name;const request={path,method,body,cloudGrant:state.grant};const fingerprint=JSON.stringify({clubId:state.clubId,path,method,body,token:state.token});let packet;
 const mutating=method!=='GET'&&path!=='/api/auth/login'&&path!=='/api/sessions/start-preview'&&path!=='/api/bookings/allocation-preview'&&path!=='/api/bookings/move-preview'&&!/^\/api\/booking-groups\/[a-f0-9-]{36}\/(check-in|checkout)-preview$/.test(path)&&!/^\/api\/bookings\/\d+\/check-in-preview$/.test(path);let pending=null;try{pending=JSON.parse(sessionStorage.getItem('softech-mobile-pending')||'null');}catch{}
 if(mutating&&pending){if(pending.fingerprint!==fingerprint){let old;try{old=await cloud('result',{id:pending.packet.job.id,receipt:pending.packet.job.receipt});}catch(e){if(e.status===404)old={state:'MISSING'};else throw e;}if(old.state==='PENDING')throw Error('Oldingi amal javobi kutilmoqda. Hozircha yangi amal yuborilmaydi.');sessionStorage.removeItem('softech-mobile-pending');throw Error('Oldingi so‘rov tugagan. Holatni yangilab tekshiring, keyin yangi amalni tanlang.');}packet={...pending.packet,key:await crypto.subtle.importKey('jwk',pending.key,{name:'AES-GCM'},true,['encrypt','decrypt'])};}
 else {packet=await makeRequest(connection.publicKey,state.clubId,request);if(mutating)sessionStorage.setItem('softech-mobile-pending',JSON.stringify({fingerprint,key:await crypto.subtle.exportKey('jwk',packet.key),packet:{job:packet.job,aad:packet.aad}}));}let queued=false;for(let attempt=0;attempt<2&&!queued;attempt++){try{await cloud('request',packet.job);queued=true;}catch(e){if(e.status||attempt===1){if(mutating&&e.status&&e.status<500)sessionStorage.removeItem('softech-mobile-pending');throw e;}}}const deadline=Date.now()+60000;let delay=240;while(Date.now()<deadline){await new Promise(r=>setTimeout(r,delay));delay=Math.min(1100,delay+220);let answer;try{answer=await cloud('result',{id:packet.job.id,receipt:packet.job.receipt});}catch(e){if(e.status)throw e;continue;}if(answer.state==='EXPIRED'){if(mutating)sessionStorage.removeItem('softech-mobile-pending');throw Error('So‘rov muddati tugadi. Amal natijasini yangilab tekshiring; avtomatik takrorlanmadi.');}if(answer.state==='DONE'){const result=await open(packet.key,answer.result,packet.aad+':reply');if(mutating)sessionStorage.removeItem('softech-mobile-pending');if(result.status>=400)throw Object.assign(Error(result.body?.error||'Amal bajarilmadi.'),{status:result.status,data:result.body});return result.body;}}throw Error('Javob kutilmoqda. Natijani serverdan tekshiring; amalni qayta yubormang.');}
const owner=()=>['club_owner','manager'].includes(state.user?.role);
const operator=()=>state.user?.role==='administrator';
const can=permission=>operator()&&(state.user?.permissions?.includes('*')||state.user?.permissions?.includes(permission));
const tools=createOperatorTools({state,remote,modal,esc,money,notice,can,refresh});
const managerTools=createManagerTools({state,remote,modal,esc,money,refresh});
function status(failed=false){const offline=state.meta?.serverOnline===false,stale=state.meta?.snapshotFresh===false;const stamp=Number.isFinite(Date.parse(state.stamp))?'Bulutdagi nusxa: '+new Date(state.stamp).toLocaleString('uz-UZ',{hourCycle:'h23'}):'Ma’lumot hali sinxronlanmagan.';$('#connection').classList.toggle('stale',failed||offline||stale);$('#connection').textContent=(failed?'Yangilab bo‘lmadi. ':offline?'Kassa oflayn. ':stale?'Nusxa eskirgan. ':'')+stamp;}
function activate(){const active=Boolean(state.token);$('#loginPanel').hidden=active;$('#workspace').hidden=!active;$('#nav').hidden=!active;if(active){$('#clubName').textContent=state.name||'Klub #'+state.clubId;$('#role').textContent=owner()?'MENEJER':'ADMINISTRATOR';for(const b of document.querySelectorAll('#nav [data-tab]'))b.hidden=owner()?['bar','operations'].includes(b.dataset.tab):['reports','settings'].includes(b.dataset.tab);}}
function clearSession(){currentView?.controller.abort();currentView=null;state.loading=false;$('#refresh').disabled=false;state.managerSection=null;state.token=null;state.user=null;state.report=null;state.pcs=[];state.pcSearch='';state.pcFilter='';$('#connection').textContent='';state.items=[];state.stamp=null;state.range=null;state.reportCategory='all';state.reportPage=0;state.barDraft={};state.meta=null;state.grant=null;state.tab='computers';document.querySelectorAll('#nav button').forEach(b=>b.classList.toggle('active',b.dataset.tab==='computers'));$('#content').replaceChildren();try{localStorage.removeItem('softech-mobile');sessionStorage.removeItem('softech-mobile');sessionStorage.removeItem('softech-mobile-pending');}catch{}activate();}
$('#loginForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget,b=f.querySelector('button');b.disabled=true;b.textContent='Server tekshiryapti…';try{state.clubId=Number(f.elements.club.value);state.token=null;const d=await remote('/api/auth/login','POST',{username:f.elements.username.value,password:f.elements.password.value});state.token=d.token;state.user=d.user;state.tab=owner()?'reports':'computers';document.querySelectorAll('#nav button').forEach(b=>b.classList.toggle('active',b.dataset.tab===state.tab));f.elements.password.value='';remember();activate();await refresh();window.SoftechReleasePresentation?.showIfNeeded(state.user?.role,state.clubId+':'+state.user?.username);}catch(e){notice(e.message);}finally{b.disabled=false;b.textContent='Klubga kirish →';}});
function paymentSelect(name='paymentType'){return `<label>To‘lov turi<select name="${name}"><option value="CASH">Naqd</option><option value="CARD">Karta</option></select></label>`;}
function cardStat(label,value){return `<div class="stat"><span>${esc(label)}</span><strong class="amount">${esc(value)}</strong></div>`;}
function applyPcFilter(){
 const search=$('#pcSearch'),filter=$('#pcFilter');
 state.pcSearch=search.value;
 state.pcFilter=filter.value;
 const needle=search.value.trim().toLowerCase();
 const cards=document.querySelectorAll('#pcResults article');
 let shown=0;
 cards.forEach((card,i)=>{
  const pc=state.pcs[i],key=computerState(pc).key;
  const match=!filter.value||(filter.value==='offline'?['NEVER_CONNECTED','DISCONNECTED'].includes(key):
    filter.value==='busy'?!!pc.activeSession:key===filter.value);
  card.hidden=!match||![pc.name,pc.roomName,pc.zone].some(v=>String(v??'').toLowerCase().includes(needle));
  if(!card.hidden)shown++;
 });
 $('#pcMatches').textContent=shown?shown+' / '+cards.length+' ta kompyuter':cards.length?'Mos kompyuter topilmadi.':'';
 $('#pcReset').hidden=!filter.value&&!search.value;
}
function renderComputers(){
 const busy=state.pcs.filter(p=>p.activeSession).length,free=state.pcs.filter(p=>computerState(p).key==='AVAILABLE').length;$('#content').innerHTML=`<div class="stats">${cardStat('Jami kompyuter',state.pcs.length)}${cardStat(state.meta?.serverOnline?'Bo‘sh / tayyor':'Oxirgi bo‘sh / tayyor',free)}${cardStat(state.meta?.serverOnline?'Faol seans':'Oxirgi faol seans',busy)}</div>
 <div class="pc-filters">
  <input type="search" id="pcSearch" placeholder="PC yoki xona" aria-label="PC yoki xona" maxlength="64">
  <select id="pcFilter" aria-label="Holati"><option value="">Barchasi</option><option value="AVAILABLE">Bo‘sh</option><option value="busy">Faol seans</option><option value="offline">Aloqa yo‘q</option><option value="RESERVED">Bron</option><option value="MAINTENANCE">Texnik xizmat</option></select>
 </div>
 <div class="pc-found"><span class="hint" id="pcMatches" role="status"></span><button id="pcReset" class="quiet" hidden>Tozalash</button></div>
 <div class="grid" id="pcResults">${state.pcs.map(p=>{const connection=computerState(p);return `<article class="card"><div class="heading"><span class="pc-number">${esc(p.name)}</span><span class="pill" style="color:${connection.color}" title="${esc(connection.detail)}">${esc(connection.label)}${state.meta?.serverOnline?'':' (oxirgi)'}</span></div><div class="pc-info">${esc(p.roomName||p.zone||'Xona belgilanmagan')} · ${p.currentRate==null||!Number.isFinite(Number(p.currentRate))?'Tarif belgilanmagan':esc(money(p.currentRate))+'/soat'}<strong>${p.activeSession?esc(p.activeSession.customerName||'Mijoz'):'Seans ochilmagan'}</strong>${p.activeSession?`${p.activeSession.isPostpaid?'Keyin to‘lash':Number.isFinite(p.activeSession.remainingSeconds)?Math.max(0,Math.ceil(p.activeSession.remainingSeconds/60))+' daqiqa qoldi':'Vaqt aniqlanmadi'} · ${esc(p.activeSession.billingError || (p.activeSession.totalWithBar == null ? 'Hisobni tekshiring' : money(p.activeSession.totalWithBar)))}`:''}</div><div class="actions">${state.meta?.serverOnline&&can('session:manage')?(p.activeSession?`${!p.activeSession.isPostpaid?`<button data-pc="${esc(p.id)}" data-action="extend">+ Vaqt</button>`:''}<button data-pc="${esc(p.id)}" data-action="end">Yakunlash</button><button data-pc="${esc(p.id)}" data-action="transfer">Ko‘chirish</button>`:`<button class="primary" data-pc="${esc(p.id)}" data-action="start">Seans ochish</button>`):''}${state.meta?.serverOnline&&operator()&&p.activeSession?`<button data-pc="${esc(p.id)}" data-action="bar">Bardan qo‘shish</button>`:''}${state.meta?.serverOnline&&can('message:send')?`<button data-pc="${esc(p.id)}" data-action="message">Xabar</button>`:''}${state.meta?.serverOnline&&can('computers:manage')?`<button data-pc="${esc(p.id)}" data-action="power">Quvvat</button>`:''}</div></article>`;}).join('')}</div><p class="hint">Seans ochiq bo‘lsa ham klient bilan aloqa uzilishi mumkin. Kassa oflayn bo‘lsa, faqat oxirgi holat ko‘rsatiladi.</p>${!state.pcs.length?'<p class="empty">Kompyuterlar hali qo‘shilmagan. Ularni klub serverida qo‘shing.</p>':''}`;
 $('#pcSearch').value=state.pcSearch||'';
 $('#pcFilter').value=state.pcFilter||'';
 $('#pcSearch').oninput=$('#pcFilter').onchange=applyPcFilter;
 $('#pcReset').onclick=()=>{$('#pcSearch').value='';$('#pcFilter').value='';applyPcFilter();};
 applyPcFilter();
}
function reportRows(){const value=$('#reportCategory')?.value||'all';return (state.report?.breakdown?.rows||[]).filter(r=>value==='all'||value==='bar-products'&&r.category==='BAR'&&['CASH','CARD'].includes(r.paymentMethod)||value===r.category+':'+r.paymentMethod||value===r.category);}
function drawReportRows(){const rows=reportRows();const pages=Math.max(1,Math.ceil(rows.length/100));state.reportPage=Math.min(state.reportPage||0,pages-1);$('#reportPageInfo').textContent=rows.length+' ta yozuv · '+(state.reportPage+1)+' / '+pages+' sahifa';$('#reportPrev').disabled=state.reportPage===0;$('#reportNext').disabled=state.reportPage===pages-1;$('#reportRows').innerHTML=rows.slice(state.reportPage*100,state.reportPage*100+100).map(r=>`<tr><td>${esc(r.createdAt)}</td><td>${esc(r.description)}</td><td>${esc(r.customerName||r.computerName||'—')}</td><td>${esc(({CASH:'Naqd',CARD:'Karta',BALANCE:'Mijoz balansi',PENDING:'To‘lanmagan'})[r.paymentMethod]||r.paymentMethod)}</td><td>${esc(r.quantity)}</td><td>${esc(money(r.unitPrice))}</td><td>${esc(money(r.amount))}</td></tr>`).join('')||'<tr><td colspan="7">Bu bo‘limda yozuv yo‘q.</td></tr>';}
function attachCashSummary(){
 const trigger=$('#cashLatest'),panel=$('#cashSummary');
 trigger.onclick=async()=>{
   if(!panel.hidden){panel.hidden=true;trigger.setAttribute('aria-expanded','false');return;}
   trigger.disabled=true;
   try{
     const {data,meta}=await cloud('dashboard/data?resource=cash');
     if(!panel.isConnected||!owner())return;
     const s=data.shift,c=data.controls,o=c?.outside,last=c?.history?.[0];
     const amount=n=>Number.isFinite(n)?esc(money(n)):'—';
     const line=(title,n)=>`<div class="heading"><span>${title}</span><strong>${amount(n)}</strong></div>`;
     panel.innerHTML=`<p class="hint">${meta.serverOnline?'Oxirgi nusxa':'Kassa oflayn · saqlangan nusxa'} · ${esc(new Date(meta.capturedAt).toLocaleString('uz-UZ'))}</p>
       <h3>${s?'Smena #'+Number(s.id):'Ochiq smena yo‘q'}</h3>
       ${s?line('Kutilgan naqd',s.expectedCash)+line('Sof naqd tushum',s.systemCash)+line('Karta va elektron',s.systemCard)+line('Xarajat',s.expenses)+line('Inkassatsiya',s.collected):''}
       ${c?.policy?'<p>Majburiy smena · '+(c.policy.required?'Yoqilgan':'O‘chiq')+'</p>':''}
       ${last?`<h3>Oxirgi yopilgan smena #${Number(last.id)}</h3><p>${esc(last.cashier)}</p>${line('Sanaldi',last.actual)}${line(last.difference<0?'Kamomad':last.difference>0?'Ortiqcha':'Farq',Math.abs(last.difference))}`:''}
       ${o?`<h3>Smenasiz amallar · ${Number(o.n)} ta</h3><p class="hint">${esc(o.date)} · Toshkent vaqti</p>${line('Sof naqd',o.cash)}${line('Karta va elektron',o.card)}`:''}
       <p class="hint">Kassa holati yuqoridagi hisobot davridan alohida ko‘rsatiladi.</p>`;
   }catch(e){if(!panel.isConnected)return;if(e.sessionInvalid)return clearSession();panel.textContent=e.message;}
   finally{trigger.disabled=false;}
   panel.hidden=false;trigger.setAttribute('aria-expanded','true');
 };
}
function presetRange(key,today){
 const from=key==='month'?today.slice(0,8)+'01':new Date(Date.parse(today)-6*86400000).toISOString().slice(0,10);
 return {from,to:today};
}
function changePeriod(range,preset='custom'){
 state.range=range;state.preset=preset;state.reportPage=0;state.report=null;
 loadingView('reports');return refresh();
}
const shortDate=day=>day.split('-').reverse().join('.');
function renderReports(){
 const r=state.report,b=r.breakdown,missing=state.meta?.missingDates||[],{from,to}=r.filter;
 const period=state.range?state.preset:'1',amount=n=>esc(money(n)),today=state.meta.serverDate||to;
 const dates=from===to?shortDate(to):shortDate(from)+' – '+shortDate(to);
 const split=b.total>0&&b.cash>=0&&b.card>=0?`<div class="receipt-track"><i style="width:${b.cash/b.total*100}%"></i></div>`:'';
 const sources=[['GAME','Seanslar'],['BAR','Bar'],['TOPUP','Balans to‘ldirish'],['OTHER','Boshqa amallar']];
 $('#content').innerHTML=`<div class="report-shell">
 <div class="report-presets">${[['1','Oxirgi kun'],['7','7 kun'],['month','Oy boshidan']].map(([id,label])=>`<button data-period="${id}" aria-pressed="${period===id}">${label}</button>`).join('')}</div>
 <form id="reportFilter"><details id="reportDates"><summary><span>${esc(dates)}</span><span>Sana tanlash</span></summary>
 <div class="filters"><label>Boshlanish<input name="from" type="date" required value="${esc(from)}"></label><label>Tugash<input name="to" type="date" required value="${esc(to)}"></label><button class="primary">Ko‘rsatish</button></div>
 <p class="hint">Sanalar kassa vaqti bo‘yicha. Eng ko‘pi 366 kun.</p></details></form>
 ${missing.length?`<aside class="sync-warning"><strong>Qisman hisobot · ${missing.length} kun yetishmaydi</strong><br>${esc(missing.slice(0,6).map(shortDate).join(', '))}${missing.length>6?'…':''}. Faqat kelgan kunlar hisoblandi.</aside>`:''}
 <section class="report-main">
 <div class="report-label">${missing.length?'Yuklangan kunlar tushumi':'Kassa tushumi'}</div>
 <strong class="report-sum">${amount(b.total)}</strong>${split}
 <div class="method-split"><div><span>Naqd</span><b>${amount(b.cash)}</b></div><div><span>Karta va elektron</span><b>${amount(b.card)}</b></div></div>
 </section>
 <section class="card report-sources"><h3>Tushum manbalari</h3>
 ${sources.map(([code,name])=>{const item=b.receipts[code];return `<div class="receipt-line"><span>${name}</span><strong>${amount(item.CASH+item.CARD)}</strong></div>`;}).join('')}
 <details><summary>Naqd va karta bo‘yicha</summary><table class="receipts-table"><thead><tr><th>Manba</th><th>Naqd</th><th>Karta</th></tr></thead><tbody>${sources.map(([k,n])=>`<tr><td>${n}</td><td>${amount(b.receipts[k].CASH)}</td><td>${amount(b.receipts[k].CARD)}</td></tr>`).join('')}</tbody></table></details>
 <p class="hint">Seans tushumidan qaytim ayrilgan. Mijoz balansidan sarflangan pul tushumga ikkinchi marta qo‘shilmaydi.</p></section>
 <section class="card shift-summary"><button id="cashLatest" aria-expanded="false" aria-controls="cashSummary">Smena va kassa · oxirgi holat</button><div id="cashSummary" hidden></div></section>
 ${reportInsights(r,{esc,money})}
 ${r.detailCount?`<section class="card"><button id="loadDetail">Amallarni ochish · ${r.detailCount} ta</button><p class="hint">To‘lovlar tafsiloti va CSV fayli</p></section>`:`<section class="card" id="reportDetails"><h3>To‘lovlar tafsiloti</h3><label>Bo‘lim<select id="reportCategory"><option value="all">Barcha amallar (tushum va balans alohida)</option><option value="GAME:CASH">Oddiy seans — naqd</option><option value="GAME:CARD">Oddiy seans — karta</option><option value="GAME:BALANCE">O‘yin — mijoz balansi</option><option value="TOPUP">Balans to‘ldirish</option><option value="BAR:CASH">Bar — naqd</option><option value="BAR:CARD">Bar — karta</option><option value="BAR:BALANCE">Bar — mijoz balansi</option><option value="bar-products">Bar mahsulotlari — naqd/karta</option><option value="BAR_PENDING">To‘lanmagan bar qarzlari</option><option value="OTHER">Boshqa amallar</option></select></label><div class="heading"><button id="exportCsv" class="quiet">CSV ↓</button></div><p class="hint">Balans va to‘lanmagan buyurtmalar ham shu ro‘yxatda.</p><div class="table-scroll"><table><thead><tr><th>Sana</th><th>Mahsulot / amal</th><th>Mijoz / PC</th><th>To‘lov</th><th>Soni</th><th>Narxi</th><th>Summa</th></tr></thead><tbody id="reportRows"></tbody></table></div><div class="heading report-pages"><button id="reportPrev" class="quiet">←</button><span id="reportPageInfo" class="hint"></span><button id="reportNext" class="quiet">→</button></div></section>`}
 </div>`;
 for(const btn of document.querySelectorAll('[data-period]'))btn.onclick=()=>{
   const key=btn.dataset.period;
   if(key==='1')return changePeriod(null,'1');
   return changePeriod(presetRange(key,today),key);
 };
 attachCashSummary();
 $('#reportFilter').onsubmit=e=>{
  e.preventDefault();
  const f=e.currentTarget,start=f.elements.from.value,end=f.elements.to.value;
  if(start>end||Date.parse(end)-Date.parse(start)>365*86400000)return notice('1 kundan 366 kungacha davr tanlang.');
  return changePeriod({from:start,to:end});
 };
 if(r.detailCount){
  $('#loadDetail').onclick=async()=>{
   const btn=$('#loadDetail');btn.disabled=true;btn.textContent='Amallar yuklanmoqda…';
   try{
    const controller=new AbortController(),parent=currentView.controller.signal;
    const cancel=()=>controller.abort();
    parent.addEventListener('abort',cancel,{once:true});
    const result=await cloud('dashboard/data?'+new URLSearchParams({resource:'reports',from,to}),null,controller)
      .finally(()=>parent.removeEventListener('abort',cancel));
    if(parent.aborted||!btn.isConnected||state.report!==r||!owner())return;
    if(result.user?.role!==state.user.role||result.data.filter.from!==from||result.data.filter.to!==to)throw Error('Hisobot davri mos kelmadi.');
    state.report=result.data;state.meta=result.meta;state.stamp=result.meta.capturedAt;renderReports();status();
    $('#reportDetails')?.scrollIntoView();
   }catch(e){if(!btn.isConnected)return;if(e.sessionInvalid)return clearSession();btn.disabled=false;btn.textContent='Qayta urinish';notice(e.message);}
  };
  return;
 }
 $('#reportCategory').value=state.reportCategory||'all';drawReportRows();
 $('#reportCategory').onchange=()=>{state.reportCategory=$('#reportCategory').value;state.reportPage=0;drawReportRows();};
 $('#reportPrev').onclick=()=>{state.reportPage--;drawReportRows();};
 $('#reportNext').onclick=()=>{state.reportPage++;drawReportRows();};
 $('#exportCsv').onclick=exportCsv;
}
function exportCsv(){const rows=[['Sana','Amal','Mijoz','PC','Tolov','Soni','Narxi','Summa'],...reportRows().map(r=>[r.createdAt,r.description,r.customerName,r.computerName,r.paymentMethod,r.quantity,r.unitPrice,r.amount])];const csv='\ufeff'+rows.map(row=>row.map(v=>'"'+String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='softech-hisobot-'+state.report.filter.from+'_'+state.report.filter.to+(state.meta?.missingDates?.length?'-qisman':'')+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function renderBar(){if(operator())tools.renderBar(state.items);}
function renderAccount(){$('#content').innerHTML=`<section class="card"><span class="eyebrow">AKKAUNT</span><h2 class="section-title">${esc(state.user.username)}</h2><p>Klub #${esc(state.clubId)} · ${owner()?'Menejer':'Administrator'}</p><p class="hint">Login va huquqlar serverdagi akkauntingiz bilan bir xil. Parol va huquqlar o‘zgarsa, yangi holat serverda tekshiriladi.</p><button id="releaseNews">Versiya yangiliklarini ko‘rish</button><button id="logout" class="danger">Akkauntdan chiqish</button></section><section class="card"><h3>Telefon ekraniga qo‘shish</h3><ul class="info-list"><li>Android: brauzer menyusi → Ilovani o‘rnatish.</li><li>iPhone: Safari → Ulashish → Asosiy ekranga qo‘shish.</li><li>Hisobotlar server o‘chiq bo‘lsa ham bulutdagi nusxadan ochiladi.</li><li>Jonli boshqaruv uchun klub serveri va internet ishlashi kerak.</li><li>Kompyuterni yoqish uchun Wake-on-LAN sozlangan bo‘lsin.</li></ul></section>`;$('#releaseNews').onclick=()=>window.SoftechReleasePresentation?.open(state.user?.role,state.clubId+':'+state.user?.username);$('#logout').onclick=async()=>{try{await remote('/api/auth/logout','POST',{});clearSession();}catch(e){notice('Ushbu qurilmadan chiqildi. Serverdagi seansni yopish tasdiqlanmadi: '+e.message);}finally{clearSession();}};}
let currentView;
function loadingView(tab){
 const name={reports:'Hisobot',computers:'Kompyuterlar',bar:'Bar',settings:'Sozlamalar'}[tab]||'Ma’lumot';
 $('#content').innerHTML='<div class="wait-panel" role="status">'+name+' yuklanmoqda…<i></i><i></i><i></i></div>';
}
function readingReport(){
 return document.querySelector('.report-shell details[open]')||$('#cashLatest')?.getAttribute('aria-expanded')==='true'||$('#cashLatest')?.disabled||
   $('#reportDates')?.open||$('#loadDetail')?.disabled||
   ($('#reportDetails')&&state.report?.breakdown.rows.length>100);
}
function passiveRefresh(){
 if(document.hidden||!['computers','bar','reports'].includes(state.tab)||state.loading||$('#dialog').open||state.action)return;
 if($('#content').contains(document.activeElement)&&document.activeElement.matches('select,input,textarea'))return;
 if(readingReport())return;
 if(state.tab==='bar'&&document.querySelector('[data-quantity]')&&[...document.querySelectorAll('[data-quantity]')].some(e=>Number(e.value)>0))return;
 return refresh({background:true});
}
async function refresh({background=false}={}){
 if(!state.token||state.action||$('#dialog').open)return;
 if(state.tab==='reports'&&!owner()){
   state.report=null;state.range=null;state.tab='computers';
   document.querySelectorAll('#nav button').forEach(b=>b.classList.toggle('active',b.dataset.tab==='computers'));
 }
 const tab=state.tab,token=state.token,view={controller:new AbortController()};
 currentView?.controller.abort();
 currentView=view;
 const current=()=>currentView===view&&state.token===token&&state.tab===tab;
 state.loading=true;$('#refresh').disabled=true;
 const root=$('#content');
 if(!root.children.length)loadingView(tab);
 root.setAttribute('aria-busy','true');
 try{
   activate();
   if(tab==='account'){renderAccount();return;}
   if(tab==='settings'){if(!owner())throw Error('Bu bo‘lim menejer uchun.');await managerTools.render();return;}
   if(tab==='operations'){if(!operator())throw Error('Bu bo‘lim administrator uchun.');tools.renderMenu();return;}
   if(tab==='bar'&&!operator())throw Error('Menejer uchun savdo bo‘limi yopiq.');
   const query=new URLSearchParams({resource:tab});
   if(tab==='reports')query.set('view','summary');
   const rolling=tab==='reports'&&state.range&&['month','7'].includes(state.preset);
   if(rolling)query.set('period',state.preset);
   if(tab==='reports'&&state.range)for(const [k,v] of Object.entries(state.range))query.set(k,v);
   const result=await cloud('dashboard/data?'+query,null,view.controller);
   if(!current()||$('#dialog').open||state.action)return;
   if(background&&(readingReport()||root.querySelector('input:focus,textarea:focus,select:focus')))return;
   const {data,meta}=result;
   if(!data||!meta||!result.user||result.user.role!==state.user.role)throw Error('Hisob ma’lumotlarini qayta tekshiring.');
   if(tab==='reports'){
    const expected=rolling&&meta.serverDate?presetRange(state.preset,meta.serverDate):state.range;
    if(!data.breakdown||!data.filter||expected&&(data.filter.from!==expected.from||data.filter.to!==expected.to))
      throw Error('Hisobot davri mos kelmadi. Qayta urinib ko‘ring.');
    if(rolling&&expected.to!==state.range.to)state.reportPage=0;
    if(rolling)state.range=expected;
   }
   const unchanged=background&&root.querySelector('#pcResults,.grid,.card')&&!root.querySelector('[data-retry]')&&JSON.stringify(state.user?.permissions)===JSON.stringify(result.user.permissions)&&state.stamp===meta.capturedAt&&state.meta?.serverOnline===meta.serverOnline&&state.meta?.snapshotFresh===meta.snapshotFresh&&JSON.stringify(state.meta?.missingDates)===JSON.stringify(meta.missingDates);
   state.meta=meta;state.stamp=meta.capturedAt;state.user=result.user;state.name=result.name;state.grant=result.grant;
   remember();activate();status();
   if(unchanged&&tab!=='reports')return;
   if(tab==='computers'){state.pcs=Array.isArray(data)?data:data.computers||[];renderComputers();}
   else if(tab==='reports'){state.report=data;renderReports();}
   else if(tab==='bar'){state.items=Array.isArray(data)?data:data.items||[];renderBar();}
 }catch(e){
   if(!current())return;
   if(e.sessionInvalid){clearSession();notice(e.message);return;}
   const message=e.name==='AbortError'||e.name==='TimeoutError'?'Javob kechikdi. Internet aloqasini tekshiring.':e.message;
   status(true);
   if(background&&!e.status&&root.children.length&&!root.querySelector('.wait-panel')){notice(message);return;}
   if(tab==='reports'){state.report=null;state.reportPage=0;}
   $('#connection').textContent='Bu bo‘lim uchun ma’lumot olinmadi.';
   root.innerHTML='<section class="card"><h3>Ma’lumot olinmadi</h3><p>'+esc(message)+'</p><p class="hint">Bu 0 ta kompyuter yoki 0 so‘m tushum degani emas.</p><button data-retry>Qayta urinish</button>'+(tab==='reports'?'<button data-reset-range>Oxirgi kun</button>':'')+'</section>';
   root.querySelector('[data-retry]').onclick=()=>{loadingView(tab);refresh();};
   if(tab==='reports')root.querySelector('[data-reset-range]').onclick=()=>changePeriod(null);
 }finally{
   if(currentView===view){state.loading=false;$('#refresh').disabled=false;root.removeAttribute('aria-busy');}
 }
}
function refundNotice(result){
 const cash=result?.cashRefund??(result?.memberSummary?0:result?.refundAmount);
 const wallet=result?.balanceRefund||result?.memberSummary?.refundAmount;
 return (cash>0?' Qaytim: '+money(cash):'')+(wallet>0?' Balansga qaytdi: '+money(wallet):'');
}
function modal(title,html,action){$('#dialogTitle').textContent=title;$('#dialogBody').innerHTML=html;$('#dialogError').textContent='';$('#actionSubmit').disabled=false;modalAction=action;$('#dialog').showModal();}
$('#closeDialog').onclick=()=>{if(!state.action)$('#dialog').close();};$('#dialog').addEventListener('cancel',e=>{if(state.action)e.preventDefault();});
$('#actionForm').onsubmit=async e=>{e.preventDefault();if(state.action)return;state.action=true;$('#actionSubmit').disabled=true;$('#closeDialog').disabled=true;$('#dialogError').textContent='Server tasdig‘i kutilmoqda…';try{const values=Object.fromEntries(new FormData(e.currentTarget));const result=await modalAction(values);$('#dialog').close();notice((result?.message||'Server amalni tasdiqladi.')+(result?.syncPending?' Hisobot bulutga keyingi sinxronlashda yetib boradi.':'')+refundNotice(result));}catch(e){$('#dialogError').textContent=e.message;}finally{state.action=false;$('#actionSubmit').disabled=false;$('#closeDialog').disabled=false;await refresh();}};
$('#content').addEventListener('click',async e=>{const target=e.target.closest('button');if(!target||!operator())return;const pc=state.pcs.find(p=>String(p.id)===target.dataset.pc);if(pc){const s=pc.activeSession;switch(target.dataset.action){case 'bar':return tools.addBarToComputer(pc);case 'start':return tools.startSession(pc);case 'extend':if(!s||s.isPostpaid)return;return modal(pc.name+' — vaqt qo‘shish','<label>Qo‘shimcha daqiqa<input name="minutes" type="number" min="1" max="1440" value="30" required></label>'+paymentSelect(),v=>remote('/api/sessions/'+s.sessionId+'/extend','POST',{sessionId:s.sessionId,computerId:pc.id,expectedEndsAt:s.endsAt,additionalMinutes:Number(v.minutes),paymentType:v.paymentType}));case 'end':return tools.checkout(pc);case 'transfer':return tools.transfer(pc);case 'message':return tools.message(pc);case 'power':return modal(pc.name+' — quvvat','<label>Amal<select name="action"><option value="wake">Yoqish (Wake-on-LAN)</option><option value="shutdown">O‘chirish</option><option value="reboot">Qayta yoqish</option><option value="lock">Ekranni qulflash</option></select></label><p class="hint">Faol seans bo‘lsa, uni yopish yoki saqlash tanlovi chiqadi.</p>',v=>mobilePower(pc.id,v.action));}}const item=state.items.find(i=>String(i.id)===target.dataset.item);if(item)return modal(item.name+' — sotish',`<p>${esc(money(item.sellPrice))} / dona</p><label>Miqdor<input name="quantity" type="number" min="1" max="${item.stockQuantity}" value="1" required></label>${paymentSelect('paymentMethod')}`,v=>remote('/api/bar/orders','POST',{items:[{barItemId:item.id,quantity:Number(v.quantity)}],paymentMethod:v.paymentMethod}));});
$('#nav').onclick=async e=>{const b=e.target.closest('[data-tab]');if(!b||b.hidden||state.action||$('#dialog').open)return;if(state.tab===b.dataset.tab&&state.loading)return;state.tab=b.dataset.tab;document.querySelectorAll('#nav button').forEach(x=>x.classList.toggle('active',x===b));$('#content').replaceChildren();window.scrollTo(0,0);await refresh();};$('#refresh').onclick=refresh;
window.addEventListener('offline',()=>{status(true);notice('Internet uzildi. Buyruqlar yuborilmaydi.');});window.addEventListener('online',passiveRefresh);document.addEventListener('visibilitychange',()=>{if(!document.hidden)passiveRefresh();});setInterval(passiveRefresh,30000);
if('serviceWorker' in navigator){let releaseReloading=false;navigator.serviceWorker.addEventListener('controllerchange',()=>{const reloadWhenSafe=()=>{if(releaseReloading)return;if(state.action||$('#dialog').open)return setTimeout(reloadWhenSafe,500);releaseReloading=true;location.reload();};reloadWhenSafe();});navigator.serviceWorker.register('/mobile/sw.js',{scope:'/mobile/'}).catch(()=>{});}
const clubParam=new URL(location.href).searchParams.get('club');if(clubParam)$('#loginForm').elements.club.value=clubParam;else if(state.clubId)$('#loginForm').elements.club.value=state.clubId;
if(state.token)remember();
activate();$('#nav [data-tab='+state.tab+']').classList.add('active');if(state.token)refresh().then(()=>window.SoftechReleasePresentation?.showIfNeeded(state.user?.role,state.clubId+':'+state.user?.username));
async function mobilePower(pcId,action){try{return await remote('/api/computers/'+pcId+'/power','POST',{action});}catch(error){if(error.data?.code!=='ACTIVE_SESSION_CONFIRMATION_REQUIRED')throw error;const choice=await window.confirmPowerSession(error.data.session,action);if(!choice)throw Error('Amal bekor qilindi.');return remote('/api/computers/'+pcId+'/power','POST',{action,...choice});}}

window.addEventListener('storage', event=>{
 if(event.key==='softech-mobile'&&event.newValue===null&&state.token)clearSession();
});
let liveRefreshTimer;
connectLive({getTicket:()=>state.token?cloud('dashboard/live'):Promise.resolve({enabled:false}),onSignal:event=>{if(event==='data'||event==='connected'&&!state.stamp){clearTimeout(liveRefreshTimer);liveRefreshTimer=setTimeout(passiveRefresh,450);}}});
