import {recoveryCard,safeText,perpetualSubscription} from './remoteControlModal.js';
/**
 * Softech Super Admin — Interactive Clubs Live Directory View
 * Location: SoftechCloudAdmin/public/views/clubsList.js
 * Optimized for One-Hand Mobile Use, Real-Time Telemetry & PWA Standalone Mode
 */

import './addClubModal.js';

// Global Directory State
export const clubsListState = {
  allClubs: [],
  searchQuery: '',
  sortBy: 'REVENUE', // 'REVENUE' | 'PCS' | 'OFFLINE'
  selectedClub: null,
  isLoading: false,
  lastUpdated: null
};

// ============================================================================
// 1. DATA FETCHING (TELEMETRY API)
// ============================================================================

/**
 * Fetch all enrolled clubs with real-time health and revenue
 */
export async function fetchClubsDirectory() {
  const token = localStorage.getItem('softech_access_token');
  if (!token) {
    if (window.showAuthModal) window.showAuthModal();
    return [];
  }

  const target=window.cockpit?.view;
  const res=await fetch('/api/telemetry/clubs',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(14000)});
  if(!window.cockpit.active(target))return [];
  if(res.status===401){window.showAuthModal();return [];}
  const data=await res.json();
  if(!res.ok||!data.success||!Array.isArray(data.clubs))throw Error('Klublar olinmadi.');
  if(!window.cockpit.active(target))return [];
  clubsListState.allClubs=data.clubs;
  return clubsListState.allClubs;
}

// ============================================================================
// 2. FILTERING & SORTING LOGIC
// ============================================================================

export function getFilteredAndSortedClubs() {
  let list = [...clubsListState.allClubs];

  // 1. Matnli qidiruv (Klub nomi yoki egasining ismi bo'yicha)
  const q = clubsListState.searchQuery.trim().toLowerCase();
  if(q)list=list.filter(c=>matchesClub(c,q));

  // 2. Saralash (Sort By)
  list.sort((a, b) => {
    if (clubsListState.sortBy === 'REVENUE') {
      // Bugungi tushum bo'yicha kamayish tartibida
      return (Number(b.today_revenue) || 0) - (Number(a.today_revenue) || 0);
    }

    if (clubsListState.sortBy === 'PCS') {
      // Kompyuterlar soni bo'yicha kamayish tartibida
      return (Number(b.actual_workstations) || 0) - (Number(a.actual_workstations) || 0);
    }

    if (clubsListState.sortBy === 'OFFLINE') {
      // Aloqa uzilganlar (offline) birinchi bo'lib chiqadi
      const aOnline = a.is_online_now ? 1 : 0;
      const bOnline = b.is_online_now ? 1 : 0;
      if (aOnline !== bOnline) {
        return aOnline - bOnline; // 0 (offline) avval keladi
      }
      return (b.offline_minutes || 0) - (a.offline_minutes || 0);
    }

    return 0;
  });

  return list;
}

// ============================================================================
// 3. UI RENDER ENGINE
// ============================================================================

/**
 * Vaqt davomiyligini qulay formatlash (masalan: 15 daq, 2 soat)
 */
export function heartbeatAgeMinutes(club) {
  const supplied = club.offline_minutes == null || club.offline_minutes === '' ? NaN : Number(club.offline_minutes);
  if (Number.isFinite(supplied) && supplied >= 0) return Math.floor(supplied);
  const value = club.last_heartbeat_at || club.last_heartbeat;
  if (!value) return null;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? value.replace(' ', 'T') + 'Z' : value;
  const time = Date.parse(normalized);
  return Number.isFinite(time) ? Math.max(0, Math.floor((Date.now() - time) / 60000)) : null;
}

export function formatOfflineTime(minutes) {
  const parsed = Number(minutes);
  if (!Number.isFinite(parsed)) return 'vaqt noma’lum';
  const m = Math.max(1, Math.floor(parsed));
  if (m < 60) {
    return `${m} daq`;
  }
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h} soat ${remM} daq` : `${h} soat`;
}

export function matchesClub(club,query){
  const q=query.trim().toLowerCase();
  if(!q)return true;
  const id=q.match(/^(?:№|#)?\s*(\d+)$/);
  const phone=q.replace(/\D/g,'');
  return (id&&Number(id[1])===Number(club.id))||
    (phone.length>=4&&String(club.owner_phone||'').replace(/\D/g,'').includes(phone))||
    [club.name,club.city,club.owner_name,club.server_lan_ip,club.hardware_fingerprint].some(v=>String(v||'').toLowerCase().includes(q));
}
const blocked=c=>['SUSPENDED','BLOCKED','SUSPENDED_PAYMENT','PENDING'].includes(c.status)||['BLOCKED','LOCKED'].includes(c.license_status);
const days=c=>Math.ceil((Date.parse(c.license_expires_at)-Date.now())/86400000);
export const needsReview=c=>blocked(c)||(!perpetualSubscription(c)&&(!Number.isFinite(days(c))||days(c)<=7));
function license(c){
  if(blocked(c))return ({PENDING:'Tasdiq kutilmoqda',SUSPENDED_PAYMENT:'To‘lov kutilmoqda',SUSPENDED:'To‘xtatilgan'})[c.status]||'Bloklangan';
  if(perpetualSubscription(c))return 'Muddatsiz';
  const d=days(c);
  if(!Number.isFinite(d))return 'Muddat noma’lum';
  const plan=({TRIAL:'Sinov',STANDARD:'Standard',BUSINESS:'Business'})[c.subscription_plan];
  return (plan?plan+' · ':'')+(d<=0?'Muddati tugagan':d+' kun qoldi');
}
function parts(version){
  const m=/^v?(\d+)\.(\d+)\.(\d+)$/i.exec(String(version||'').trim());
  return m?m.slice(1).map(Number):null;
}
export function versionState(c){
  const a=parts(c.server_version),b=parts(c.recovery_health?.latest);
  if(!a||!b)return 'UNKNOWN';
  for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]<b[i]?'LATE':'AHEAD';
  return 'CURRENT';
}
function status(c){
  const age=heartbeatAgeMinutes(c);
  return c.is_online_now?'<span class="sa-dot sa-green">Onlayn</span>':`<span class="sa-dot sa-yellow">Oflayn${age==null?'':' · '+formatOfflineTime(age)}</span>`;
}
const remote=c=>`<button class="sa-btn" onclick="openRemoteCommandModal(${Number(c.id)}, ${safeText(JSON.stringify(String(c.name)))})">Buyruqlar</button>`;
export function clubRow(c,updates){
  const id=Number(c.id),version=versionState(c);
  const info=updates?`<span>Kassa · ${safeText(c.server_version||'—')}</span><span>So‘nggi · ${safeText(c.recovery_health?.latest||'—')}</span>`:
    `<span>${safeText(c.city||'Shahar kiritilmagan')}</span><span>${c.is_online_now?Number(c.occupied_pcs_now??0)+' / ':''}${Number(c.actual_workstations??c.computers_count??0)} PC</span>`;
  const value=updates?({LATE:'Yangilash mavjud',CURRENT:'Versiya mos',AHEAD:'Versiya oldinda',UNKNOWN:'Versiya noma’lum'})[version]:
    c.today_revenue==null?'Tushum olinmadi':Number(c.today_revenue).toLocaleString('ru-RU')+' so‘m';
  return `<article class="sa-row">
    <button class="sa-title" onclick="openClubDetailInspector(${id})"><strong><em>№${id}</em> ${safeText(c.name)}</strong><small>${info}</small></button>
    <div class="sa-status">${status(c)}<small class="${needsReview(c)?'sa-yellow':''}">${license(c)}</small></div>
    <div class="sa-value ${updates&&version==='LATE'?'sa-yellow':''}">${value}</div>
    <div class="sa-actions">${remote(c)}<button class="sa-btn" onclick="openClubDetailInspector(${id})">${updates?'Klientlar':'Ochish'} ›</button></div>
  </article>`;
}
function renderClubCard(c){
  const id=Number(c.id);
  return `<article class="sa-card">
    <div class="sa-heading"><button class="sa-title" onclick="openClubDetailInspector(${id})"><strong><em>№${id}</em> ${safeText(c.name)}</strong></button>${status(c)}</div>
    <p>${safeText(c.owner_name||'Rahbar kiritilmagan')} · ${safeText(c.city||'—')}</p>
    <div class="sa-heading"><span class="${needsReview(c)?'sa-yellow':''}">${license(c)}</span><b>${c.today_revenue==null?'—':Number(c.today_revenue).toLocaleString('ru-RU')+' so‘m'}</b></div>
    <div class="sa-actions"><button class="sa-btn primary" onclick="openClubDetailInspector(${id})">Klubni ochish</button>${remote(c)}</div>
    <details><summary>Akkauntlar va klub sozlamalari</summary>
      <div class="sa-actions"><button class="sa-btn" onclick="openManagerAccount(${id})">Menejer</button><button class="sa-btn" onclick="openAdministratorAccount(${id})">Administrator</button></div>
      <button class="sa-btn sa-danger" onclick="deleteClubPrompt(${id}, ${safeText(JSON.stringify(String(c.name)))})">Klubni o‘chirish</button>
    </details>
    ${recoveryCard(c)}
  </article>`;
}
function results(){
  const list=getFilteredAndSortedClubs();
  document.getElementById('saCount').textContent=list.length+' / '+clubsListState.allClubs.length+' ta klub';
  document.getElementById('clubsCardsContainer').innerHTML=list.map(renderClubCard).join('')||
    '<p class="sa-load">Klub topilmadi.<button class="sa-btn" onclick="clearClubSearch()">Qidiruvni tozalash</button></p>';
}
export function renderClubsDirectoryView(){
  if(window.cockpit?.view?.name!=='clubs')return;
  const root=document.getElementById('dashboardContent');
  root.innerHTML=`<div class="sa-page" data-live-clubs="directory">
    <div class="sa-heading"><h1>Klublar</h1><button class="sa-btn primary" onclick="openAddClubModal()">+ Klub qo‘shish</button></div>
    <div class="sa-tools">
      <input id="clubSearchInput" type="search" maxlength="90" placeholder="Nom, №, IP yoki telefon" aria-label="Klub qidirish" value="${safeText(clubsListState.searchQuery)}">
      <select id="saOrder" aria-label="Saralash"><option value="REVENUE">Tushum</option><option value="PCS">PC soni</option><option value="OFFLINE">Oflayn avval</option></select>
    </div>
    <p id="saCount" aria-live="polite"></p>
    <div id="clubsCardsContainer"></div>
  </div>`;
  const input=document.getElementById('clubSearchInput'),order=document.getElementById('saOrder');
  input.oninput=()=>{clubsListState.searchQuery=input.value;results();};
  order.value=clubsListState.sortBy;
  order.onchange=()=>{clubsListState.sortBy=order.value;results();};
  results();
}
window.clearClubSearch=()=>{const input=document.getElementById('clubSearchInput');input.value='';input.oninput();input.focus();};
window.refreshClubsDirectory=async function(){
  const app=window.cockpit,target=app?.view;
  if(target?.name==='dashboard')return window.refreshData();
  if(!target||target.name!=='clubs'||target.busy)return;
  target.busy=true;
  try{
    await fetchClubsDirectory();
    if(!app.active(target))return;
    app.stamp(true);
    const input=document.getElementById('clubSearchInput');
    if(!input)renderClubsDirectoryView();
    else if(!document.querySelector('#clubsCardsContainer details[open]'))results();
  }catch{if(app.active(target))app.failure('Klublar ro‘yxati olinmadi.');}
  finally{target.busy=false;}
};

window.deleteClubPrompt = async function(clubId, clubName) {
  triggerHaptic(20);
  if (!confirm(`Rostdan ham "${clubName}" (ID: #${clubId}) klubini tizimdan butunlay o'chirmoqchimisiz?`)) {
    return;
  }

  const token = localStorage.getItem('softech_access_token');
  try {
    showDirectoryToast("Klub o‘chirilmoqda…");
    const res = await fetch(`/api/telemetry/clubs/${clubId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    if (data.success) {
      showDirectoryToast(`✓ ${clubName} o'chirildi`);
      await window.refreshClubsDirectory();
    } else {
      showDirectoryToast(`Xatolik: ${data.error || "O'chirilmadi"}`);
    }
  } catch (err) {
    showDirectoryToast("Tarmoq xatosi: O'chirib bo'lmadi");
  }
};

window.clearDemoClubsPrompt = async function() {
  triggerHaptic(25);
  if (!confirm("Diqqat! Barcha namunaviy / soxta klublar o'chiriladi va ma'lumotlar bazasi toza holatga keltiriladi. Davom etasizmi?")) {
    return;
  }

  const token = localStorage.getItem('softech_access_token');
  try {
    showDirectoryToast("Soxta klublar tozalanmoqda...");
    const res = await fetch('/api/admin/clear-demo-data', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    if (data.success) {
      showDirectoryToast("✓ Barcha soxta klublar muvaffaqiyatli o'chirildi!");
      await window.refreshClubsDirectory();
    } else {
      showDirectoryToast(`Xatolik: ${data.error || 'Tozalanmadi'}`);
    }
  } catch (err) {
    showDirectoryToast("Tarmoq xatosi: Tozalanmadi");
  }
};

function triggerHaptic(pattern = 15) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(pattern);
  }
}

function showDirectoryToast(message) {
  const toast = document.getElementById('toastNotification');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.remove('opacity-0', 'pointer-events-none', 'translate-y-[-10px]');
  toast.classList.add('opacity-100', 'translate-y-0');

  setTimeout(() => {
    toast.classList.remove('opacity-100', 'translate-y-0');
    toast.classList.add('opacity-0', 'pointer-events-none', 'translate-y-[-10px]');
  }, 2500);
}

// ============================================================================
// 5. INITIALIZER
// ============================================================================

export const initClubsDirectory=window.refreshClubsDirectory;
