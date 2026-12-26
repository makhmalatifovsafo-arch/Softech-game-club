/**
 * Softech Super Admin — Remote Action Dispatcher Dialogs
 * Location: SoftechCloudAdmin/public/views/remoteControlModal.js
 * 
 * Provides interactive mobile UI dialogs for:
 * 1. Reset Admin Password
 * 2. Lock / Activate Club License
 * 3. Force Restart Club Server
 * 4. Broadcast Cashier Announcement
 */

export const remoteControlState = {
  activeClubId: null,
  activeClubName: '',
  activeTab: 'PASSWORD', // 'PASSWORD' | 'LICENSE' | 'RESTART' | 'BROADCAST'
  isSubmitting: false,
  lastResult: null
};

// ============================================================================
// 1. UI RENDER ENGINE
// ============================================================================

/**
 * 1. Admin Parolini Yangilash Dialogi
 */
function renderPasswordDialog() {
  return `<div class="space-y-3"><p class="text-sm text-zinc-300">Klub menejerining login va parolini super admin belgilaydi.</p><button type="button" onclick="openManagerAccount(${remoteControlState.activeClubId})" class="w-full py-3 rounded-xl bg-sky-400 text-black font-bold">Menejer akkauntini sozlash</button>
    <form id="kioskPasswordForm" class="space-y-3 border-t border-zinc-700 pt-4">
      <h4 class="text-sm font-bold text-white">Klient • Favqulodda chiqish paroli</h4>
      <p class="text-xs leading-5 text-zinc-300">Faqat №${Number(remoteControlState.activeClubId)} klubning barcha klientlari uchun. Eski parol kerak emas. Server va klientlarda v1.3.20 yoki yangiroq versiya bo‘lsin.</p>
      <label class="block text-xs text-zinc-300">Yangi parol (8–256 belgi)
        <input required type="password" name="password" autocomplete="new-password" minlength="8" maxlength="256" class="mt-1 w-full rounded-xl bg-zinc-900 p-3 text-base text-white">
      </label>
      <label class="block text-xs text-zinc-300">Parolni takrorlang
        <input required type="password" name="confirmation" autocomplete="new-password" minlength="8" maxlength="256" class="mt-1 w-full rounded-xl bg-zinc-900 p-3 text-base text-white">
      </label>
      <button type="submit" class="w-full rounded-xl bg-emerald-400 py-3 text-sm font-bold text-black">Klient parolini yangilash</button>
      <p role="status" class="whitespace-pre-line text-xs leading-5 text-zinc-300"></p>
      <button type="button" class="text-xs text-sky-300 py-2">Yetkazilishini tekshirish</button>
    </form>
    <form id="rebindForm" class="space-y-3 border-t border-zinc-700 pt-4">
      <h4 class="font-bold text-white">Stolni kassaga qayta ulash</h4>
      <p class="text-xs leading-5 text-zinc-300">Aloqasi uzilgan bitta klient uchun. PC v1.3.21 yoki yangiroq bo‘lsin. Kassa IP manzilini serverdan tekshiring.</p>
      <div class="flex gap-2">
        <label class="w-24 text-xs">Stol raqami<input name="pc" required type="number" min="1" max="9999" class="w-full rounded-xl bg-zinc-900 p-3 text-white"></label>
        <label class="flex-1 text-xs">Kassa IP manzili<input name="server" required autocomplete="off" autocapitalize="off" spellcheck="false" dir="ltr" maxlength="80" class="w-full rounded-xl bg-zinc-900 p-3 text-white"></label>
      </div>
      <button type="submit" class="w-full rounded-xl bg-sky-400 py-3 text-sm font-bold text-black">Bir martalik kod olish</button>
      <p role="status" class="whitespace-pre-line text-sm leading-6 text-sky-200"></p>
    </form>
  </div>`;
}

function cashierAddress(value){
  if(typeof value!=='string'||value.length>80)return '';
  // Ignore clipboard formatting, never join digits separated by whitespace or accept an arbitrary URL.
  const text=value.replace(/[\u061c\u200b-\u200f\u2060\ufeff]/gu,'').trim()
    .replace(/[．。]/gu,'.').replace(/\s*\.\s*/gu,'.');
  return /^(?:http:\/\/)?([0-9]{1,3}(?:\.[0-9]{1,3}){3})(?::5000)?\/?$/i.exec(text)?.[1]||'';
}

function bindRebindForm(form,id){
  const status=form.querySelector('[role=status]'), button=form.querySelector('button');
  let timer;
  form.onsubmit=async e=>{
    e.preventDefault();
    if(button.disabled||id!==Number(remoteControlState.activeClubId))return;
    const pc=Number(form.elements.pc.value),server=cashierAddress(form.elements.server.value);
    if(!server||server.split('.').some(part=>Number(part)>255||String(Number(part))!==part)){
      status.textContent='Kassa IP formati noto‘g‘ri. Kassaning lokal IPv4 manzilini tekshiring.';
      form.elements.server.focus();return;
    }
    form.elements.server.value=server;
    if(!confirm('№'+id+' klub, PC-'+pc+' uchun '+server+' kassasiga ulanish kodi berilsinmi? Avvalgi kod bekor bo‘ladi.'))return;
    clearTimeout(timer);
    button.disabled=true;status.textContent='Stol tekshirilmoqda…';
    try{
      const r=await fetch('/api/clubs/'+id+'/kiosk-rebind',{method:'POST',cache:'no-store',signal:AbortSignal.timeout(15000),
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+localStorage.getItem('softech_access_token')},
        body:JSON.stringify({clubId:id,pc,server})});
      const result=await r.json();
      if(!r.ok||!result.code)throw Error(result.error||'Kod olinmadi.');
      if(!form.isConnected||id!==Number(remoteControlState.activeClubId))return;
      status.textContent='PC-'+pc+' ('+result.ip+') → '+server+'\n'+result.code.match(/.{4}/g).join(' ')+'\n10 daqiqa amal qiladi. Faqat shu stolda logotipni 5 marta bosing. Kodni «Kassaga qayta ulash» maydoniga kiriting. Ulanishni kassada tekshiring.';
      timer=setTimeout(()=>{status.textContent='Kod muddati tugadi.';},600000);
    }catch(err){status.textContent=err.message;}
    finally{button.disabled=false;}
  };
}

function bindKioskForm(form,id){
  const status=form.querySelector('[role=status]'),submit=form.querySelector('[type=submit]');
  let timer,sequence=0;
  async function refresh(input){
    clearTimeout(timer);
    const seq=++sequence;
    if(!form.isConnected||remoteControlState.activeClubId==null)return;
    try{
      const response=await fetch('/api/clubs/'+id+'/kiosk-access',{
        method:input?'PUT':'GET',cache:'no-store',signal:AbortSignal.timeout(15000),
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+localStorage.getItem('softech_access_token')},
        body:input?JSON.stringify(input):undefined
      });
      const data=await response.json();
      if(seq!==sequence||!form.isConnected)return;
      if(!response.ok||!data.kiosk)throw Error(data.error||'Parol holati olinmadi.');
      if(input)form.reset();
      const {revision,pcs}=data.kiosk;
      const lines=[];
      if(!revision)lines.push('Bu klub uchun bulut orqali parol hali belgilanmagan.');
      else if(!pcs.length)lines.push('Bulutda saqlandi. Klub serveridan tasdiq kutilmoqda.');
      else {
        const count=pcs.filter(([,s])=>s==='ok').length;
        lines.push(count+' / '+pcs.length+' ta PC saqlaganini tasdiqladi.');
        for(const [key,title] of [['ok','Tasdiqlandi'],['waiting','Ulanishi kutilmoqda'],['upgrade','Klientni yangilang'],['error','Saqlash xatosi']]){
          const group=pcs.filter(([,s])=>s===key).map(([n])=>'PC-'+String(n).padStart(2,'0'));
          if(group.length)lines.push(title+' — '+group.join(', '));
        }
      }
      status.textContent=lines.join('\n');
      if(revision&&(!pcs.length||pcs.some(([,s])=>s!=='ok')))timer=setTimeout(()=>refresh(),15000);
    }catch(e){
      if(seq===sequence)status.textContent=e.name==='TimeoutError'?'Javob kelmadi. Qayta yuborishdan oldin yetkazilishini tekshiring.':e.message;
    }
  }
  form.onsubmit=async e=>{
    e.preventDefault();
    if(submit.disabled||Number(remoteControlState.activeClubId)!==id)return;
    const password=form.elements.password.value,confirmation=form.elements.confirmation.value;
    if(password!==confirmation||password.trim().length<8){status.textContent='8–256 belgili ikkita bir xil parol kiriting.';return;}
    if(!confirm('№'+id+' klubning barcha klientlarida favqulodda chiqish paroli o‘zgartirilsinmi?'))return;
    submit.disabled=true;
    form.querySelector('[type=button]').disabled=true;
    status.textContent='Saqlanmoqda…';
    try{await refresh({clubId:id,password,confirmation});}
    finally{submit.disabled=false;form.querySelector('[type=button]').disabled=false;}
  };
  form.querySelector('[type=button]').onclick=()=>refresh();
  refresh();
}

function bindCashierRecovery(form,id){
  const status=form.querySelector('[role=status]'),button=form.querySelector('button');
  let timer;
  form.onsubmit=async e=>{
    e.preventDefault();
    if(button.disabled||Number(remoteControlState.activeClubId)!==id)return;
    const ticket=form.elements.ticket.value.toUpperCase().replace(/[\s-]/g,'');
    if(!/^[A-F0-9]{16}$/.test(ticket)){status.textContent='Kassadagi 16 belgili so‘rov raqamini kiriting.';return;}
    if(!confirm('№'+id+' klub · '+ticket.match(/.{4}/g).join(' ')+'\nAynan shu kassani tekshirdingizmi? Avvalgi tiklash kodi bekor bo‘ladi.'))return;
    button.disabled=true;clearTimeout(timer);status.textContent='Klub holati tekshirilmoqda…';
    try{
      const response=await fetch('/api/clubs/'+id+'/cashier-recovery',{method:'POST',cache:'no-store',signal:AbortSignal.timeout(15000),
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+localStorage.getItem('softech_access_token')},
        body:JSON.stringify({clubId:id,ticket})});
      const result=await response.json();
      if(!response.ok||!/^\d{16}$/.test(result.code))throw Error(result.error||'Kod olinmadi.');
      if(!form.isConnected||Number(remoteControlState.activeClubId)!==id)return;
      status.textContent=result.code.match(/.{4}/g).join(' ')+'\nFaqat shu kassada kiriting. Kod va kassa so‘rovi 10 daqiqadan amal qiladi.';
      timer=setTimeout(()=>{status.textContent='Kod muddati tugadi.';},600000);
    }catch(e){status.textContent=e.message;}
    finally{button.disabled=false;}
  };
}

function renderLicenseDialog() {
  const id=Number(remoteControlState.activeClubId);
  return `<div class="space-y-3 text-xs text-zinc-300">
    <p>Yangi klublar uchun obunani «Billing» orqali uzaytiring. Quyidagi kun kiritish maydoni faqat avvalgi shartlar uchun.</p>
    ${recoveryButtons(id)}
    <details class="rounded-xl border border-sky-500/30 p-3">
      <summary class="cursor-pointer font-semibold text-sky-300">Kassa qurilmasini tasdiqlash</summary>
      <form id="cashierRecoveryForm" class="space-y-3 pt-3">
        <p class="leading-5">Faqat yangilanishdan keyin eski litsenziyani tanimagan asl kassa uchun. Klub egasi bilan qurilmani tekshiring. Boshqa kompyuterga ko‘chirish uchun kod bermang.</p>
        <label class="block">Kassadagi so‘rov raqami<input name="ticket" autocomplete="off" spellcheck="false" dir="ltr" maxlength="24" required class="mt-1 w-full rounded-xl bg-zinc-900 p-3 font-mono text-base text-white"></label>
        <button type="submit" class="w-full rounded-xl bg-sky-400 py-3 text-sm font-bold text-black">Kassa uchun bir martalik kod olish</button>
        <p role="status" class="whitespace-pre-line text-sm leading-6 text-sky-200"></p>
      </form>
    </details>
    <div class="grid grid-cols-2 gap-2">
      <button type="button" class="rounded-xl bg-emerald-500/10 text-emerald-300 py-3" onclick="clubAction(this,${id},'ACTIVATE')">Faollashtirish</button>
      <button type="button" class="rounded-xl bg-sky-500/10 text-sky-300 py-3" onclick="clubAction(this,${id},'UNLOCK')">Blokdan chiqarish</button>
    </div>
    <div class="flex gap-2">
      <label>Kunlar <input id="inputExtensionDays" type="number" min="1" max="3650" value="30" class="w-20 p-3 bg-zinc-900 rounded-xl"></label>
      <button type="button" class="flex-1 py-3 rounded-xl bg-emerald-600 text-white" onclick="clubAction(this,${id},'EXTEND')">Muddatni uzaytirish</button>
    </div>
    <input id="lockReason" class="w-full rounded-xl p-3 bg-zinc-900" placeholder="Bloklash sababi" maxlength="500">
    <button type="button" class="w-full py-3 rounded-xl bg-rose-500/20 text-rose-300" onclick="clubAction(this,${id},'LOCK')">Klubni bloklash</button>
  </div>`;
}

export const safeText=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
export function recoveryButtons(id){
  return `<div class="grid grid-cols-2 gap-2 my-3 text-xs font-semibold" style="min-width:0">
    <button type="button" class="col-span-2 py-3 rounded-xl bg-sky-500 text-white" onclick="clubAction(this,${Number(id)},'RECOVER_CLUB')">Klubni tiklash</button>
    <button type="button" class="py-3 rounded-xl bg-zinc-800 text-zinc-200" onclick="clubAction(this,${Number(id)},'DIAGNOSE_SERVER')">Diagnostika</button>
    <button type="button" class="py-3 rounded-xl bg-zinc-800 text-zinc-200" onclick="clubAction(this,${Number(id)},'SYNC_LICENSE')">Litsenziyani sinxronlash</button>
  </div>`;
}
export function perpetualSubscription(club){
  return Number(club.id)===22 && Date.parse(club.license_expires_at ?? club.licenseExpiresAt)===Date.parse('9999-12-31T00:00:00Z');
}
export function recoveryCard(club){
  const h=club.recovery_health||{},c=club.lastCommand,online=club.is_online_now;
  const date=value=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('uz-UZ',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):'—';
  const days=Math.ceil((Date.parse(club.license_expires_at)-Date.now())/86400000);
  const ok=online && h.ready && days>0 && ['ACTIVE','TRIAL'].includes(club.status) && !h.issues?.length && !h.requestedAt && c?.status!=='FAILED';
  const state=({ACTIVE:'Faol',BLOCKED:'Bloklangan',TRIAL:'Sinov',PENDING:'Tasdiq kutilmoqda',SUSPENDED:'To‘xtatilgan',SUSPENDED_PAYMENT:'To‘lov kutilmoqda'})[club.status]||'Aniqlanmadi';
  const last=c?.status==='PENDING'?(Date.parse(c.validUntil)<=Date.now()?'Muddat tugadi':online?'Tasdiq kutilmoqda':'Aloqa kutilmoqda'):
    ({FAILED:'Xatolik',EXECUTED:'Bajarildi',CANCELLED:'Bekor qilindi'})[c?.status];
  return `<section class="my-3 p-3 rounded-xl border text-xs space-y-2 ${ok?'border-zinc-800':'border-amber-500/40 bg-amber-500/5'}" style="line-height:1.6;overflow-wrap:anywhere">
    <div class="flex justify-between gap-2"><strong class="${online?'text-emerald-400':'text-amber-400'}">${online?'Online':'Offline'}</strong><span>Oxirgi aloqa · ${date(club.last_heartbeat_at||club.last_heartbeat)}</span></div>
    <div>Server v${safeText(club.server_version||'—')} · Eng yangi ${safeText(h.latest||'—')} · ${!online?'Aloqa kutilmoqda':h.ready===true?'Kassa tayyor':h.ready===false?'Tekshiruv kerak':'Holat noma’lum'}</div>
    <div>${state} · ${perpetualSubscription(club)?'Muddatsiz':`${date(club.license_expires_at)} · ${Number.isFinite(days)?days>0?days+' kun qoldi':'Muddati tugagan':'—'}`}</div>
    <div>PC online / jami · ${online?Number(club.online_pcs||0):'—'} / ${Number(club.actual_workstations||0)} · Faol seanslar ${online?safeText(h.activeSessions??club.occupied_pcs_now??'—'):'—'}</div>
    ${Number.isFinite(new Date(h.requestedAt||NaN).getTime())?`<strong class="text-amber-300">Kassadan tiklash so‘rovi · ${date(new Date(h.requestedAt).toISOString())}</strong>`:''}
    <div class="text-amber-300">Oxirgi xatolik · ${safeText(h.issues?.join(' · ') || (c?.status==='FAILED'&&c.result?.message)||'—')}</div>
    <div>Oxirgi buyruq · ${c?'#'+Number(c.id)+' '+safeText(last)+' '+safeText(c.result?.message):'—'}</div>
    ${c?.status==='PENDING'?`<button type="button" class="text-sky-300 py-2" onclick="trackRemoteCommand(${Number(club.id)},${Number(c.id)})">Jarayonni ko‘rish</button>`:''}
    ${recoveryButtons(club.id)}
  </section>`;
}

window.clubAction=async function(button,clubId,action){
  if(button.disabled)return;
  const days=Number(document.getElementById('inputExtensionDays')?.value);
  if(action==='EXTEND' && (!Number.isInteger(days)||days<1||days>3650))return showRemoteToast('1–3650 kun kiriting.');
  const payload=action==='EXTEND'?{days}:action==='LOCK'?{reason:document.getElementById('lockReason')?.value}:{};
  if(!['DIAGNOSE_SERVER','SYNC_LICENSE'].includes(action) && !confirm('Klub #'+clubId+' · '+button.textContent.trim()+(action==='EXTEND'?' (+'+days+' kun)':'')+'?'))return;
  button.disabled=true;
  const key=JSON.stringify([clubId,action,payload]);
  if(button.dataset.request!==key){button.dataset.request=key;button.dataset.id=Array.from(crypto.getRandomValues(new Uint8Array(18)),b=>b.toString(16).padStart(2,'0')).join('');}
  try{
    const res=await fetch('/api/telemetry/commands/'+clubId,{method:'POST',headers:{'Content-Type':'application/json',
      Authorization:'Bearer '+localStorage.getItem('softech_access_token')},signal:AbortSignal.timeout(15000),
      body:JSON.stringify({action,payload,requestId:button.dataset.id})});
    const data=await res.json();
    if(!res.ok||!data.commandId)throw Error(data.error||'Buyruq tasdiqlanmadi.');
    delete button.dataset.request;
    window.trackRemoteCommand?.(clubId,data.commandId);
    if(button.closest('#remoteCommandModal'))window.closeRemoteCommandModal();
    window.refreshClubsDirectory?.();
  }catch(error){showRemoteToast(error.name==='TimeoutError'?'Aloqa uzildi. Buyruq tarixini tekshiring.':error.message);}
  finally{button.disabled=false;}
};

/**
 * 3. Kassa Serverini Qayta Ishga Tushirish Dialogi
 */
function renderRestartDialog() {
  return `
    <form onsubmit="handleRestartSubmit(event)" class="space-y-3.5 animate-fade-in">
      <div class="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300 flex items-start gap-2">
        <span class="text-base leading-none">🔄</span>
        <p class="leading-relaxed">
          Qayta ishga tushirish joriy versiyani ochadi. Yangilash uchun alohida tugmani tanlang.
        </p>
      </div>

      <!-- Kechikish Vaqti (Delay) -->
      <div>
        <label class="block text-[11px] font-semibold text-zinc-300 mb-1">
          Qayta ishga tushirish kechikishi:
        </label>
        <div class="grid grid-cols-3 gap-2">
          <button type="button" onclick="selectRestartDelay(0)" class="btn-restart-delay py-2 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300">
            Darhol
          </button>
          <button type="button" onclick="selectRestartDelay(5)" class="btn-restart-delay py-2 rounded-xl text-xs font-bold border border-amber-500/30 bg-amber-500/20 text-amber-300">
            5 soniya
          </button>
          <button type="button" onclick="selectRestartDelay(15)" class="btn-restart-delay py-2 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300">
            15 soniya
          </button>
        </div>
        <input type="hidden" id="inputRestartDelay" value="5" />
      </div>

      <p class="text-xs text-amber-300">O‘rnatish va qayta ishga tushirish faol seanslar tugashini kutadi.</p>
      <!-- Sabab -->
      <div>
        <label class="block text-[11px] font-semibold text-zinc-300 mb-1">
          Qayta yuklash sababi:
        </label>
        <input 
          id="inputRestartReason" 
          type="text" 
          value="SaaS Super Admin orqali rejali qayta ishga tushirish" 
          class="w-full px-3.5 py-2 rounded-xl glass-card text-xs text-zinc-200"
        />
      </div>

      <div class="pt-2">
        <button 
          type="submit" 
          class="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 active:scale-98 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-amber-500/25 transition"
        >
          <span>🔄</span>
          <span>Serverni Qayta Ishga Tushirish</span>
        </button>
        <button type="button" onclick="handleRestartSubmit(event, 'FORCE_UPDATE')" class="mt-2 w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs">
          Serverni eng yangi versiyaga majburiy yangilash
        </button>
        <button type="button" onclick="handleRestartSubmit(event, 'FORCE_CLIENT_UPDATE')" class="mt-2 w-full py-2.5 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs">
          Barcha client kompyuterlarni yangilash
        </button>
      </div>
    </form>
  `;
}

/**
 * 4. Xabarnoma Yuborish Dialogi (Broadcast Announcement)
 */
function renderBroadcastDialog() {
  const currentClubName = String(remoteControlState.activeClubName || 'Ushbu Filial').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

  return `
    <form onsubmit="handleBroadcastSubmit(event)" class="space-y-3.5 animate-fade-in">
      <div class="p-3 rounded-2xl bg-sky-500/10 border border-sky-500/20 text-xs text-sky-300 flex items-start gap-2">
        <span class="text-base leading-none">📢</span>
        <p class="leading-relaxed">
          Server dasturida katta xabar ochiladi. × bosilmaguncha yopilmaydi. Klub oflayn bo‘lsa, internetga ulanganda yetkaziladi.
        </p>
      </div>

      <!-- Manzil (Ushbu klub yoki Barchasi) -->
      <div>
        <label class="block text-[11px] font-semibold text-zinc-300 mb-1">
          Xabarnoma Kimga Yuborilsin:
        </label>
        <div class="grid grid-cols-2 gap-2">
          <button type="button" id="btnTargetSingle" onclick="selectBroadcastTarget('SINGLE')" class="py-2 px-2.5 rounded-xl text-xs font-bold border border-sky-500/40 bg-sky-500/20 text-sky-300 truncate">
            📍 Faqat ${currentClubName}
          </button>
          <button type="button" id="btnTargetAll" onclick="selectBroadcastTarget('ALL')" class="py-2 px-2.5 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300 truncate">
            🌐 Barcha Filiallarga
          </button>
        </div>
        <input type="hidden" id="inputBroadcastTarget" value="SINGLE" />
      </div>

      <!-- Sarlavha -->
      <div>
        <label class="block text-[11px] font-semibold text-zinc-300 mb-1">
          Xabar Sarlavhasi:
        </label>
        <input 
          id="inputBroadcastTitle" 
          type="text" 
          value="Sizga Softech'dan yangi xabar!" maxlength="160"
          required
          class="w-full px-3.5 py-2 rounded-xl glass-card text-xs text-white"
        />
      </div>

      <!-- Xabar Matni -->
      <div>
        <label class="block text-[11px] font-semibold text-zinc-300 mb-1">
          Xabarnoma Matni:
        </label>
        <textarea 
          id="inputBroadcastMessage" 
          rows="5" maxlength="4000"
          required
          placeholder="Masalan: Ertaga soat 04:00 da serverda texnik profilaktika o'tkaziladi..." 
          class="w-full px-3.5 py-2 rounded-xl glass-card text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-sky-500 transition"
        ></textarea>
      </div>

      <!-- Muhimlik Darajasi va Davomiylik -->
      <div class="grid grid-cols-2 gap-2.5">
        <div>
          <label class="block text-[11px] font-semibold text-zinc-300 mb-1">
            Muhimlik Darajasi:
          </label>
          <select id="selectBroadcastPriority" class="w-full px-3 py-2 rounded-xl glass-card text-xs text-zinc-200">
            <option value="HIGH">⚠️ Yuqori (High)</option>
            <option value="CRITICAL">🚨 Favqulodda (Critical)</option>
            <option value="INFO">ℹ️ Oddiy (Info)</option>
          </select>
        </div>

        <div class="text-xs text-sky-300 flex items-center">Sizga Softech'dan yangi xabar!<br>Faqat × bosilganda yopiladi.</div>

      </div>

      <div class="pt-2">
        <button 
          type="submit" 
          class="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-600 hover:to-indigo-700 active:scale-98 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-sky-500/25 transition"
        >
          <span>📡</span>
          <span>Xabarni Yuborish</span>
        </button>
      </div>
    </form>
  `;
}

/**
 * Asosiy Remote Command Modal Shell
 */
export function renderRemoteControlModalContent() {
  const modal = document.getElementById('remoteCommandModal');
  if (!modal) return;

  const currentTab = remoteControlState.activeTab;
  const clubName = String(remoteControlState.activeClubName || 'Filial').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

  modal.innerHTML = `
    <div class="glass-card w-full max-w-md rounded-3xl p-5 space-y-4 border border-sky-500/30 glow-cyan max-h-[90vh] overflow-y-auto ios-scroll shadow-2xl">
      <!-- Modal Top Header -->
      <div class="flex items-start justify-between border-b border-zinc-800 pb-3">
        <div>
          <div class="flex items-center gap-2">
            <h3 class="text-sm font-extrabold text-white tracking-tight">Masofaviy Boshqaruv Markazi</h3>
            <span class="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-sky-500/15 text-sky-400 border border-sky-500/30">
              DISPATCHER
            </span>
          </div>
          <p class="text-xs text-sky-400 font-mono mt-0.5 font-medium truncate">
            📍 ${clubName}
          </p>
        </div>
        <button type="button" onclick="closeRemoteCommandModal()" class="w-7 h-7 rounded-full bg-zinc-800 text-zinc-400 hover:text-white flex items-center justify-center transition">
          ✕
        </button>
      </div>

      <!-- Action Navigation Tabs -->
      <div class="grid grid-cols-4 gap-1 p-1 rounded-2xl bg-zinc-900 border border-zinc-800 text-[11px] font-semibold">
        <button 
          type="button" 
          onclick="switchRemoteTab('PASSWORD')" 
          class="py-2 rounded-xl transition flex flex-col items-center gap-1 ${currentTab === 'PASSWORD' ? 'bg-rose-500 text-white font-bold shadow-md shadow-rose-500/25' : 'text-zinc-400 hover:text-white'}"
        >
          <span>🔑</span>
          <span>Parol</span>
        </button>

        <button 
          type="button" 
          onclick="switchRemoteTab('LICENSE')" 
          class="py-2 rounded-xl transition flex flex-col items-center gap-1 ${currentTab === 'LICENSE' ? 'bg-amber-500 text-black font-bold shadow-md shadow-amber-500/25' : 'text-zinc-400 hover:text-white'}"
        >
          <span>🔒</span>
          <span>Litsenziya</span>
        </button>

        <button 
          type="button" 
          onclick="switchRemoteTab('RESTART')" 
          class="py-2 rounded-xl transition flex flex-col items-center gap-1 ${currentTab === 'RESTART' ? 'bg-orange-500 text-white font-bold shadow-md shadow-orange-500/25' : 'text-zinc-400 hover:text-white'}"
        >
          <span>🔄</span>
          <span>Server</span>
        </button>

        <button 
          type="button" 
          onclick="switchRemoteTab('BROADCAST')" 
          class="py-2 rounded-xl transition flex flex-col items-center gap-1 ${currentTab === 'BROADCAST' ? 'bg-sky-500 text-black font-bold shadow-md shadow-sky-500/25' : 'text-zinc-400 hover:text-white'}"
        >
          <span>📢</span>
          <span>Xabar</span>
        </button>
      </div>

      <!-- Active Tab Form Body -->
      <div id="remoteModalBody" class="pt-1">
        ${currentTab === 'PASSWORD' ? renderPasswordDialog() : ''}
        ${currentTab === 'LICENSE' ? renderLicenseDialog() : ''}
        ${currentTab === 'RESTART' ? renderRestartDialog() : ''}
        ${currentTab === 'BROADCAST' ? renderBroadcastDialog() : ''}
      </div>
    </div>
  `;
  const form=modal.querySelector('#kioskPasswordForm');
  if(form)bindKioskForm(form,Number(remoteControlState.activeClubId));
  const recovery=modal.querySelector('#cashierRecoveryForm');
  if(recovery)bindCashierRecovery(recovery,Number(remoteControlState.activeClubId));
  const rebind=modal.querySelector('#rebindForm');
  if(rebind)bindRebindForm(rebind,Number(remoteControlState.activeClubId));
}

// ============================================================================
// 2. FORM ACTIONS & API DISPATCHERS
// ============================================================================

window.switchRemoteTab = function(tabName) {
  triggerHaptic(12);
  remoteControlState.activeTab = tabName;
  renderRemoteControlModalContent();
};

window.generateRandomPassword = function() {
  triggerHaptic(10);
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$';
  let pwd = '';
  for (let i = 0; i < 8; i++) {
    pwd += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  const input = document.getElementById('inputNewPassword');
  if (input) {
    input.value = pwd;
    showRemoteToast(`🎲 Yangi parol hosil qilindi: ${pwd}`);
  }
};

window.selectRestartDelay = function(seconds) {
  triggerHaptic(10);
  const input = document.getElementById('inputRestartDelay');
  if (input) input.value = seconds;

  document.querySelectorAll('.btn-restart-delay').forEach(btn => {
    if ((seconds === 0 && btn.textContent.includes('Darhol')) || btn.textContent.includes(seconds + ' soniya')) {
      btn.className = 'btn-restart-delay py-2 rounded-xl text-xs font-bold border border-amber-500/30 bg-amber-500/20 text-amber-300';
    } else {
      btn.className = 'btn-restart-delay py-2 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300';
    }
  });
};

window.selectBroadcastTarget = function(target) {
  triggerHaptic(10);
  const input = document.getElementById('inputBroadcastTarget');
  const btnSingle = document.getElementById('btnTargetSingle');
  const btnAll = document.getElementById('btnTargetAll');

  if (input) input.value = target;

  if (target === 'SINGLE') {
    if (btnSingle) btnSingle.className = 'py-2 px-2.5 rounded-xl text-xs font-bold border border-sky-500/40 bg-sky-500/20 text-sky-300 truncate';
    if (btnAll) btnAll.className = 'py-2 px-2.5 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300 truncate';
  } else {
    if (btnSingle) btnSingle.className = 'py-2 px-2.5 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300 truncate';
    if (btnAll) btnAll.className = 'py-2 px-2.5 rounded-xl text-xs font-bold border border-purple-500/40 bg-purple-500/20 text-purple-300 truncate';
  }
};

// ============================================================================
// 3. API SUBMIT HANDLERS
// ============================================================================

window.handleRestartSubmit = async function(e, commandType = 'RESTART_SERVER') {
  e.preventDefault();
  if (!['RESTART_SERVER', 'FORCE_UPDATE', 'FORCE_CLIENT_UPDATE'].includes(commandType)) return;
  triggerHaptic([30, 50]);

  const clubId = remoteControlState.activeClubId;
  if(remoteControlState.isSubmitting)return;
  remoteControlState.isSubmitting=true;
  const delaySeconds = parseInt(document.getElementById('inputRestartDelay').value || 5, 10);
  const force = false;
  const reason = document.getElementById('inputRestartReason').value;

  showRemoteToast("🔄 Qayta ishga tushirish signali yuborilmoqda...");

  try {
    const token = localStorage.getItem('softech_access_token');
    const res = await fetch(`/api/telemetry/commands/${clubId}`, {
      signal:AbortSignal.timeout(15000),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        requestId:Array.from(crypto.getRandomValues(new Uint8Array(18)),b=>b.toString(16).padStart(2,'0')).join(''),
        action: commandType,
        payload: { delaySeconds, force, reason }
      })
    });

    const data = await res.json();
    if (data.success) {
      showRemoteToast(`✓ ${data.message}`);
      window.trackRemoteCommand?.(clubId,data.commandId || data.queuedCommand?.id);
      closeRemoteCommandModal();
    } else {
      showRemoteToast(`Xatolik: ${data.error}`);
    }
  } catch (err) {
    showRemoteToast("Tarmoq xatosi");
  }finally{remoteControlState.isSubmitting=false;}
};

window.handleBroadcastSubmit = async function(e) {
  e.preventDefault();
  triggerHaptic([20, 40]);

  const targetType = document.getElementById('inputBroadcastTarget').value; // 'SINGLE' | 'ALL'
  const targetClubId = targetType === 'ALL' ? 'ALL' : remoteControlState.activeClubId;
  const title = document.getElementById('inputBroadcastTitle').value.trim();
  const message = document.getElementById('inputBroadcastMessage').value.trim();
  const priority = document.getElementById('selectBroadcastPriority').value;
  if(remoteControlState.isSubmitting)return;
  remoteControlState.isSubmitting=true;
  const submit=e.target.querySelector('[type=submit]');if(submit)submit.disabled=true;

  showRemoteToast("📢 Xabarnoma tarqatilmoqda...");

  try {
    const token = localStorage.getItem('softech_access_token');
    const res = await fetch(`/api/telemetry/commands/${targetClubId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        action: 'BROADCAST_ANNOUNCEMENT',
        payload: { title, message, priority, requireDismiss: true }
      })
    });

    const data = await res.json();
    if (data.success) {
      showRemoteToast(`✓ ${data.messageSummary || 'Xabar server uchun navbatga qo‘yildi.'}`);
      closeRemoteCommandModal();
    } else {
      showRemoteToast(`Xatolik: ${data.error}`);
    }
  } catch (err) {
    showRemoteToast("Tarmoq xatosi");
  } finally { remoteControlState.isSubmitting=false;if(submit)submit.disabled=false; }
};

// ============================================================================
// 4. OVERRIDE GLOBAL MODAL OPENER
// ============================================================================

window.openRemoteCommandModal = function(clubId, clubName) {
  triggerHaptic(15);
  remoteControlState.activeClubId = clubId;
  remoteControlState.activeClubName = clubName;
  remoteControlState.activeTab = 'PASSWORD';

  const modal = document.getElementById('remoteCommandModal');
  if (modal) {
    modal.classList.remove('hidden');
    renderRemoteControlModalContent();
  }
};

window.closeRemoteCommandModal = function() {
  const modal = document.getElementById('remoteCommandModal');
  if (modal) {modal.classList.add('hidden');modal.replaceChildren();}
  remoteControlState.activeClubId = null;
  remoteControlState.activeClubName = '';
};

function triggerHaptic(pattern = 15) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(pattern);
  }
}

function showRemoteToast(message) {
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
