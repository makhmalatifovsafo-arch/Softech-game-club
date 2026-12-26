import {safeText} from './remoteControlModal.js';
const activationHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
/**
 * Softech Super Admin — Main Executive Cockpit Screen
 * Optimized for One-Hand Mobile Use, Touch Gestures & PWA Standalone Mode
 */

import {initClubsDirectory,clubRow,matchesClub,needsReview,versionState} from './clubsList.js';
import './clubDetail.js';
import { initBillingView } from './billing.js';
import { initAnalyticsView } from './analytics.js';
import './remoteControlModal.js';
import './addClubModal.js';
import './managerAccount.js';

const state={summary:null,clubs:[],pendingActivations:[],currentFilter:'ALL',search:'',last:null};
const main=()=>document.getElementById('dashboardContent');
const token=()=>localStorage.getItem('softech_access_token');
const titles={dashboard:'Umumiy holat',clubs:'Klublar',analytics:'Analitika',finance:'Moliya',updates:'Yangilanishlar',inspector:'Klub'};
let view,sequence=0,activationPending=false;
function enter(name){
  view?.controller.abort();
  const next={name,controller:new AbortController(),session:token(),id:++sequence};
  view=next;
  document.getElementById('cloudSyncStatus').textContent='Yuklanmoqda…';
  main().dataset.page=name;
  main().innerHTML=`<div class="sa-load" role="status">${titles[name]} yuklanmoqda…</div>`;
  document.querySelectorAll('body > nav button').forEach(b=>{
    const active=b.id.toLowerCase()==='navtab'+(name==='inspector'?'clubs':name);
    if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  });
  window.scrollTo(0,0);
  return next;
}
function active(item){return view===item&&item?.session===token()&&!!token();}
function stamp(ok){
  const node=document.getElementById('cloudSyncStatus');
  node.dataset.ok=String(ok);
  node.textContent=ok?'Yangilandi · '+new Date().toLocaleTimeString('uz-UZ',{hourCycle:'h23'}):'Yangilab bo‘lmadi';
}
function failure(message,retry=window.refreshData){
  stamp(false);
  main().innerHTML=`<div class="sa-load" role="alert">${safeText(message)}<button class="sa-btn" data-retry>Qayta urinish</button></div>`;
  main().querySelector('[data-retry]').onclick=retry;
}
window.cockpit={enter,active,stamp,failure,get view(){return view;}};
async function read(key,target){
  const controller=new AbortController(),cancel=()=>controller.abort();
  target.controller.signal.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(cancel,14000);
  try{
    const res=await fetch('/api/telemetry/'+key,{headers:{Authorization:'Bearer '+target.session},cache:'no-store',signal:controller.signal});
    if(res.status===401&&active(target)){window.showAuthModal();throw Error();}
    const data=await res.json();
    if(!res.ok||!data.success)throw Error();
    return data;
  }finally{clearTimeout(timer);target.controller.signal.removeEventListener('abort',cancel);}
}
function money(n){return n==null||!Number.isFinite(Number(n))?'—':Number(n).toLocaleString('ru-RU')+' so‘m';}
async function refreshDashboardData(){
  const target=view;
  if(!active(target)||target.name!=='dashboard')return;
  if(target.busy){target.retry=true;return;}
  target.busy=true;
  const activations=read('activation-requests',target).then(d=>Array.isArray(d.requests)?d.requests:null).catch(()=>null);
  try{
    const data=await read('summary',target);
    if(!active(target))return;
    const clubs=Array.isArray(data.clubs)?data.clubs:(await read('clubs',target)).clubs;
    if(!active(target))return;
    if(!Array.isArray(clubs)||!data.summary?.clubs||!data.summary.workstations||!data.summary.revenue)throw Error();
    state.summary=data.summary;state.clubs=clubs;state.last=Date.now();
    state.pendingActivations=[];
    stamp(true);
    if(main().querySelector('#saSearch')){
      document.getElementById('saStats').innerHTML=metrics();
      renderList();
    }else renderDashboard();
    const requests=await activations;
    if(!active(target))return;
    state.pendingActivations=requests||[];
    document.getElementById('saRequests').innerHTML=requests?renderActivationRequestsBanner():'<p class="sa-warn">Aktivatsiya so‘rovlari olinmadi. Qayta yangilang.</p>';
  }catch{
    if(!active(target))return;
    if(main().querySelector('#saStats')){
      stamp(false);
      document.getElementById('saRequests').innerHTML='<p class="sa-warn">Aloqa uzildi. Oxirgi olingan ma’lumot ko‘rsatilmoqda.</p>';
    }else failure('Klublar hisoboti olinmadi. Ulanishni tekshiring.');
  }finally{
    target.busy=false;
    if(target.retry&&active(target)){target.retry=false;void refreshDashboardData();}
  }
}
function metrics(){
  const {revenue:r,workstations:p}=state.summary;
  const online=state.clubs.filter(c=>c.is_online_now).length;
  const total=state.clubs.length;
  const network=Number(p.totalNetwork)||0,busy=Number(p.occupiedNow)||0;
  const pct=network?Math.min(100,Math.round(busy*100/network)):0;
  const due=state.clubs.filter(needsReview).length;
  const partial=Number.isInteger(r.reportingClubs)&&r.reportingClubs<total;
  const unavailable=r.reportingClubs===0&&total>0;
  return `<div class="sa-income"><span>Bugungi savdo${partial?' · '+r.reportingClubs+' / '+total+' ta klubdan':''}</span>
    <strong>${unavailable?'Hisobot kutilmoqda':money(r.todayTotal)}</strong>
    <div><span>O‘yin va bar</span><span>${unavailable?'—':Number(r.sessionsCount)||0} ta seans</span></div>
    <div class="sa-net"><span>Kassa tushumi${r.receiptClubs<total?' ('+r.receiptClubs+'/'+total+')':''}</span><b>${money(r.netReceipts)}</b></div>
    </div>
    <button data-filter="OFFLINE"><span>Ulangan klublar</span><strong>${online} <small>/ ${total}</small></strong><span class="${online<total?'sa-yellow':'sa-green'}">${total-online} ta oflayn</span></button>
    <div><span>Band PC</span><strong>${busy} <small>/ ${network}</small></strong><progress max="100" value="${pct}" aria-label="Bandlik"></progress></div>
    <button data-filter="REVIEW"><span>Litsenziya nazorati</span><strong>${due}</strong><span>Tekshirish kerak</span></button>`;
}
function searchBox(){
  return `<input id="saSearch" type="search" placeholder="Klub nomi, №, telefon yoki IP" aria-label="Klub qidirish" maxlength="90" value="${safeText(state.search)}">`;
}
function renderList(){
  const rows=document.getElementById('saRows');if(!rows)return;
  const updates=view.name==='updates';
  const filters=updates?[['ALL','Barchasi'],['LATE','Versiya ortda'],['UNKNOWN','Noma’lum']]:
    [['ALL','Barchasi'],['OFFLINE','Oflayn'],['REVIEW','Litsenziya'],['ONLINE','Onlayn']];
  const match=(c,k)=>k==='ALL'||(k==='ONLINE'&&c.is_online_now)||(k==='OFFLINE'&&!c.is_online_now)||
    (k==='REVIEW'&&needsReview(c))||(updates&&versionState(c)===k);
  const clubs=state.clubs.filter(c=>matchesClub(c,state.search));
  document.getElementById('saFilters').innerHTML=filters.map(([id,label])=>`<button data-filter="${id}" aria-pressed="${state.currentFilter===id}">${label} · ${clubs.filter(c=>match(c,id)).length}</button>`).join('');
  rows.innerHTML=clubs.filter(c=>match(c,state.currentFilter)).map(c=>clubRow(c,updates)).join('')||'<p class="sa-load">Mos klub topilmadi.<button class="sa-btn" data-filter="RESET">Filtrlarni tozalash</button></p>';
}
function listTemplate(){
  return `<section class="sa-section"><div class="sa-heading"><h2>Klublar</h2>${searchBox()}</div>
    <div class="sa-chips" id="saFilters"></div><div id="saRows"></div></section>`;
}
function attachList(){
  document.getElementById('saSearch').oninput=e=>{state.search=e.currentTarget.value;renderList();};
  renderList();
}
main().addEventListener('click',e=>{
  const btn=e.target.closest('[data-filter]');if(!btn)return;
  const key=btn.dataset.filter;
  state.currentFilter=key==='RESET'?'ALL':key;
  if(key==='RESET'||btn.closest('#saStats'))state.search=document.getElementById('saSearch').value='';
  renderList();
  if(btn.closest('#saStats'))document.getElementById('saFilters').scrollIntoView({block:'center'});
});
export function renderDashboard(){
  main().innerHTML=`<div data-live-clubs="dashboard" class="sa-page">
    <div class="sa-heading"><div><div class="sa-kicker">SUPER ADMIN</div><h1>Umumiy holat</h1></div><button class="sa-btn primary" onclick="openAddClubModal()">+ Klub qo‘shish</button></div>
    <div id="saRequests"></div><section id="saStats">${metrics()}</section>${listTemplate()}</div>`;
  attachList();
}
async function updatesPage(target){
  const {clubs}=await read('clubs',target);
  if(!active(target))return;
  if(!Array.isArray(clubs))throw Error();
  state.clubs=clubs;
  main().innerHTML=`<div class="sa-page"><h1>Yangilanishlar</h1>
    <p class="sa-info">Kassaning o‘rnatilgan versiyasi va o‘zi xabar qilgan so‘nggi versiya. Klientlar holatini ko‘rish uchun klubni oching.</p>
    ${listTemplate()}</div>`;
  attachList(); stamp(true);
}
function renderActivationRequestsBanner() {
  if (!state.pendingActivations || state.pendingActivations.length === 0) return '';

  return `
    <section class="space-y-2.5">
      <div class="flex items-center justify-between px-1">
        <h3 class="text-xs font-black tracking-wide text-amber-400 uppercase flex items-center gap-1.5">
          <span class="w-2 h-2 rounded-full bg-amber-400 animate-ping"></span>
          <span>Aktivatsiya Kutilmoqda (${state.pendingActivations.length})</span>
        </h3>
        <span class="text-[10px] text-zinc-500 font-mono">HWID tasdiqlash</span>
      </div>

      ${state.pendingActivations.map(req => `
        <div class="p-4 rounded-2xl bg-gradient-to-br from-amber-500/10 via-rose-500/10 to-zinc-900 border border-amber-500/40 shadow-xl space-y-3">
          <div class="flex items-start justify-between">
            <div class="flex items-center gap-2.5">
              <div class="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center text-lg font-bold">
                ⚡
              </div>
              <div>
                <div class="flex items-center gap-2">
                  <h4 class="text-xs sm:text-sm font-extrabold text-white tracking-tight">${activationHtml(req.club_name)}</h4>
                  <span class="px-1.5 py-0.5 rounded text-[8px] font-mono font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30">YANGI O'RNATISH</span>
                </div>
                <p class="text-[10px] text-zinc-300 font-mono mt-0.5">
                  HWID: <strong class="text-sky-400 font-bold">${activationHtml(req.hardware_fingerprint)}</strong> • ${req.total_pcs} ta PC
                </p>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2 pt-2 border-t border-zinc-800">
            <button 
              type="button" 
              onclick="approveServerActivation(${req.id}, this.dataset.clubName, ${!!req.trial}, ${Number(req.total_pcs)})" data-club-name="${activationHtml(req.club_name)}"
              class="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 active:scale-95 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 transition shadow-md shadow-emerald-600/30"
            >
              <span>✅</span>
              <span>Litsenziyani Tasdiqlash</span>
            </button>
            <button 
              type="button" 
              onclick="rejectServerActivation(${req.id})" 
              class="py-2 px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 active:scale-95 text-zinc-300 text-xs font-semibold flex items-center justify-center gap-1 transition"
            >
              <span>❌</span>
              <span>Rad etish</span>
            </button>
          </div>
        </div>
      `).join('')}
    </section>
  `;
}

// ============================================================================
// 4. INTERACTION HANDLERS & MODALS
// ============================================================================
window.handleLogout=()=>{
  if(!confirm('Super Admin hisobidan chiqmoqchimisiz?'))return;
  for(const name of ['softech_access_token','softech_refresh_token','softech_user'])localStorage.removeItem(name);
  location.reload();
};
window.switchTab=async name=>{
  if(!token())return window.showAuthModal();
  if(!Object.hasOwn(titles,name)||name==='inspector')return;
  if(document.querySelector('#dashboardContent form [type=submit]:disabled'))return;
  const target=enter(name);
  state.search='';state.currentFilter='ALL';
  try{
    if(name==='dashboard')await refreshDashboardData();
    if(name==='clubs')await initClubsDirectory();
    if(name==='finance')await initBillingView();
    if(name==='analytics')await initAnalyticsView();
    if(name==='updates')await updatesPage(target);
  }catch{if(active(target))failure('Bo‘limni yuklab bo‘lmadi.');}
};
window.refreshData=async()=>{
  if(!active(view))return window.showAuthModal();
  if(document.querySelector('#dashboardContent form'))return showToast('Avval oynani yoping.');
  if(view.busy&&view.name!=='dashboard')return showToast('Ma’lumotlar yuklanmoqda…');
  if(view.name==='inspector')return window.refreshClubDetailInspector();
  if(view.name==='dashboard')return refreshDashboardData();
  if(view.name==='clubs')return window.refreshClubsDirectory();
  return window.switchTab(view.name);
};
window.approveServerActivation = async function(requestId, clubName, trial, pcs) {
  if(activationPending)return;
  triggerHaptic([20, 40]);
  const seats=trial?prompt(`${clubName} · 14 kun bepul. Kassa hisobga kirmaydi. Nechta klient PC uchun litsenziya berasiz?`,String(pcs)):null;
  if(trial&&seats===null)return;
  if(trial&&(!Number.isSafeInteger(Number(seats))||Number(seats)<1||Number(seats)>10000))return showToast('PC soni noto‘g‘ri.');
  const daysStr = trial?'14':prompt(`${clubName} uchun litsenziya muddatini kiriting (kunlar soni):`, "30");
  if (daysStr === null) return;
  const days=Number(daysStr);
  if(!Number.isSafeInteger(days)||days<1)return showToast('Kunlar sonini musbat butun son bilan kiriting.');

  activationPending=true;
  const token = localStorage.getItem('softech_access_token');
  try {
    const res = await fetch(`/api/telemetry/activation-requests/${requestId}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(trial?{maxPcs:Number(seats)}:{days})
    });
    const data = await res.json();
    if (data.success) {
      showToast(`✅ ${clubName} litsenziyasi muvaffaqiyatli tasdiqlandi!`);
      await refreshDashboardData();
    } else {
      showToast(`Xatolik: ${data.error || 'Tasdiqlab bo\'lmadi'}`);
    }
  } catch (err) {
    showToast(`Tarmoq xatosi: ${err.message}`);
  } finally{activationPending=false;}
};

window.rejectServerActivation = async function(requestId) {
  if(activationPending)return;
  triggerHaptic(20);
  const reason = prompt("Rad etish sababini kiriting:", "Ruxsatsiz HWID apparat o'rnatilishi");
  if (reason === null) return;

  activationPending=true;
  const token = localStorage.getItem('softech_access_token');
  try {
    const res = await fetch(`/api/telemetry/activation-requests/${requestId}/reject`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ reason })
    });
    const data = await res.json();
    if (data.success) {
      showToast("❌ So'rov rad etildi.");
      await refreshDashboardData();
    } else {
      showToast(`Xatolik: ${data.error || 'Rad etib bo\'lmadi'}`);
    }
  } catch (err) {
    showToast(`Tarmoq xatosi: ${err.message}`);
  } finally{activationPending=false;}
};


function triggerHaptic(pattern = 15) {
  if ('vibrate' in navigator) {
    navigator.vibrate(pattern);
  }
}

function showToast(message) {
  const toast = document.getElementById('toastNotification');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.remove('opacity-0', 'pointer-events-none', 'translate-y-[-10px]');
  toast.classList.add('opacity-100', 'translate-y-0');

  setTimeout(() => {
    toast.classList.remove('opacity-100', 'translate-y-0');
    toast.classList.add('opacity-0', 'pointer-events-none', 'translate-y-[-10px]');
  }, 2800);
}

// ============================================================================
// 5. INITIATION
// ============================================================================
export async function initExecutiveDashboard(){
  if(!token())return window.showAuthModal();
  return window.switchTab('dashboard');
}
window.initExecutiveDashboard=initExecutiveDashboard;
document.addEventListener('DOMContentLoaded',initExecutiveDashboard);
function autoRefresh(){
  if(document.hidden||!active(view)||view.busy||activationPending||document.activeElement?.matches('input,select,textarea')||
    document.querySelector('details[open],#remoteCommandModal,#dashboardContent form,#authOverlay:not(.hidden)'))return;
  if(view.name==='dashboard'||view.name==='clubs')window.refreshData();
}
setInterval(autoRefresh,30000);
window.addEventListener('online',autoRefresh);
let start=null;
window.addEventListener('touchstart',e=>{
  start=window.scrollY===0&&e.touches.length===1&&e.target.closest('#dashboardContent')&&!e.target.closest('form,input,button')?e.touches[0].clientY:null;
},{passive:true});
window.addEventListener('touchend',e=>{
  if(start!==null&&e.changedTouches[0]?.clientY-start>90&&window.scrollY===0)autoRefresh();
  start=null;
},{passive:true});
