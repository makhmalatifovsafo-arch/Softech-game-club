/**
 * Softech Super Admin — SaaS Subscription & Billing Tracker
 * Location: SoftechCloudAdmin/public/views/billing.js
 * Optimized for One-Hand Mobile Use, Recurring Revenue Tracking & Payment Processing
 */

// Global Billing State
export const billingState = {
  summary: {
    totalClubs: 0,
    mrr: 0,
    currentMonthCollected: 0,
    currentMonthPaymentsCount: 0,
    statusCounts: { green: 0, yellow: 0, red: 0 },
    recentPayments: []
  },
  clubs: [],
  selectedClubForPayment: null,
  paymentRequestId: null,
  paymentSubmitting: false,
  selectedClubForTariff: null,
  activeFilter: 'ALL', // 'ALL' | 'GREEN' | 'YELLOW' | 'RED'
  isLoading: false
};

// ============================================================================
// 1. DATA FETCHING (BILLING API)
// ============================================================================

/**
 * Fetch billing summary and club subscriptions
 */
export async function fetchBillingData() {
  const token = localStorage.getItem('softech_access_token');
  if (!token) {
    if (window.showAuthModal) window.showAuthModal();
    return;
  }

  const app=window.cockpit,target=app?.view;
  const seq=billingState.request=(billingState.request||0)+1;
  const current=()=>seq===billingState.request&&(!app||app.active(target));
  const read=async key=>{
    const res=await fetch('/api/billing/'+key,{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(15000)});
    if(res.status===401&&current())window.showAuthModal?.();
    if(!res.ok)throw Error();
    const data=await res.json();if(!data.success)throw Error();
    return data;
  };
  try{
    const data=await read('summary');
    if(!current())return false;
    const list=Array.isArray(data.clubs)?data:await read('clubs');
    if(!current())return false;
    if(!data.summary?.statusCounts||!Array.isArray(list.clubs))throw Error();
    billingState.summary=data.summary;
    billingState.clubs=list.clubs;
    app?.stamp(true);
    return true;
  }catch{
    if(current())app?.failure('Obuna va to‘lovlar olinmadi.');
    return false;
  }
}

const html=value=>String(value??'—').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

// ============================================================================
// 2. UI RENDER SUB-COMPONENTS
// ============================================================================

/**
 * 1. Top Financial KPI Cards (MRR & Status Counts)
 */
function renderBillingKpiCards() {
  const sum = billingState.summary;
  const mrrFormatted = (sum.mrr || 0).toLocaleString();
  const collectedFormatted = (sum.currentMonthCollected || 0).toLocaleString();

  return `
    <div class="space-y-3">
      <!-- MRR & Total Revenue Highlight Card -->
      <div class="glass-card rounded-3xl p-[18px] border border-sky-500/25 glow-cyan relative overflow-hidden">
        <div class="absolute -right-8 -bottom-8 w-28 h-28 bg-sky-500/10 rounded-full blur-2xl pointer-events-none"></div>

        <div class="flex items-center justify-between">
          <span class="text-[10px] uppercase font-mono font-bold text-sky-400 tracking-wider">
            Faol obunalar · oylik prognoz
          </span>
          <span class="px-2 py-0.5 rounded-full text-[9px] font-mono font-bold bg-sky-500/20 text-sky-300">
            ${sum.totalClubs} ta filial
          </span>
        </div>

        <div class="mt-2 flex items-baseline justify-between">
          <div>
            <div class="text-xl sm:text-2xl font-black font-mono text-white tracking-tight">
              ${mrrFormatted} <span class="text-xs font-sans text-zinc-400 font-normal">UZS / oy</span>
            </div>
            <p class="text-[11px] text-zinc-400 mt-0.5">
              Bu oy tushgan to'lovlar: <strong class="text-emerald-400 font-mono">${collectedFormatted} UZS</strong> (${sum.currentMonthPaymentsCount} ta)
            </p>
          </div>
          <span class="text-2xl">💳</span>
        </div>
      </div>

      <!-- License Status Tickers (Yashil, Sariq, Qizil) -->
      <div class="grid grid-cols-3 gap-2">
        <!-- 🟢 Yashil: To'lov qilingan -->
        <button 
          type="button" 
          onclick="setBillingFilter('GREEN')" 
          class="p-2.5 rounded-2xl glass-card border transition active:scale-95 text-left flex flex-col justify-between ${billingState.activeFilter === 'GREEN' ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-zinc-800'}"
        >
          <div class="flex items-center justify-between">
            <span class="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]"></span>
            <span class="text-[9px] font-mono text-zinc-400">FAOL</span>
          </div>
          <div class="mt-2">
            <div class="text-base font-black font-mono text-emerald-400">${sum.statusCounts.green} ta</div>
            <div class="text-[9px] text-zinc-400 font-medium">Muddati bor</div>
          </div>
        </button>

        <!-- 🟡 Sariq: Muddati yaqinlashmoqda (3 kun) -->
        <button 
          type="button" 
          onclick="setBillingFilter('YELLOW')" 
          class="p-2.5 rounded-2xl glass-card border transition active:scale-95 text-left flex flex-col justify-between ${billingState.activeFilter === 'YELLOW' ? 'border-amber-500/50 bg-amber-500/10' : 'border-zinc-800'}"
        >
          <div class="flex items-center justify-between">
            <span class="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_8px_#fbbf24] animate-pulse"></span>
            <span class="text-[9px] font-mono text-amber-400">3 KUN</span>
          </div>
          <div class="mt-2">
            <div class="text-base font-black font-mono text-amber-400">${sum.statusCounts.yellow} ta</div>
            <div class="text-[9px] text-zinc-400 font-medium">To'lov yaqin</div>
          </div>
        </button>

        <!-- 🔴 Qizil: Muddati o'tgan (Qarzdor) -->
        <button 
          type="button" 
          onclick="setBillingFilter('RED')" 
          class="p-2.5 rounded-2xl glass-card border transition active:scale-95 text-left flex flex-col justify-between ${billingState.activeFilter === 'RED' ? 'border-rose-500/50 bg-rose-500/10' : 'border-zinc-800'}"
        >
          <div class="flex items-center justify-between">
            <span class="w-2 h-2 rounded-full bg-rose-500 shadow-[0_0_8px_#f43f5e]"></span>
            <span class="text-[9px] font-mono text-rose-400">QARZDOR</span>
          </div>
          <div class="mt-2">
            <div class="text-base font-black font-mono text-rose-400">${sum.statusCounts.red} ta</div>
            <div class="text-[9px] text-zinc-400 font-medium">To'xtatilgan</div>
          </div>
        </button>
      </div>
    </div>
  `;
}

/**
 * 2. Alohida Klub Obunasi Kartochkasi
 */
const money=n=>Number(n).toLocaleString('ru-RU')+' so‘m';
const planName=p=>({STANDARD:'Standard',BUSINESS:'Business',TRIAL:'14 kun sinov'}[p]||'Avvalgi shartlar');
function dateText(iso){
  return Number.isFinite(Date.parse(iso))?new Date(iso).toLocaleDateString('ru-RU',{timeZone:'Asia/Tashkent'}):'—';
}
function paymentHistory(club){
  if(!club.history?.length)return '<p class="text-xs text-zinc-400">To‘lovlar hali qayd etilmagan</p>';
  return `<details class="text-xs text-zinc-300">
    <summary class="cursor-pointer py-2 text-sky-400">To‘lovlar · ${club.history.length} ta · Jami ${money(club.totalPaid)}</summary>
    <div class="space-y-2 overflow-y-auto" style="max-height:220px">${club.history.map(p=>`
      <div class="border-t border-zinc-800 pt-2">
        <b class="text-white">${money(p.amount)}</b> · ${dateText(p.date)} · ${html(p.method)}
        <p>${planName(p.plan)} · ${Number(p.months)} oy ${p.seats?' · '+Number(p.seats)+' PC':''} ${p.discount?' · −'+Number(p.discount)+'%':''}</p>
        <p class="text-zinc-400">${dateText(Date.parse(p.from)>Date.parse(p.date)?p.from:p.date)} → ${dateText(p.to)}</p>
      </div>`).join('')}</div></details>`;
}

function renderClubBillingCard(club) {
  const phone=String(club.ownerPhone||'').replace(/\D/g,'');
  const lic = club.licenseStatus;
  const perpetual = Date.parse(club.licenseExpiresAt)>=Date.parse('9999-12-31T00:00:00Z');
  const tariff = club.tariff;
  const isPerPc = tariff.type === 'PER_PC';

  // Litsenziya holati badgesi
  let statusBadge = '';
  if (perpetual&&lic.code!=='RED') {
    statusBadge = '<span class="text-emerald-400">Muddatsiz</span>';
  } else if (lic.code === 'GREEN') {
    statusBadge = `
      <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
        <span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
        <span>Faol · ${Number(lic.daysLeft)} kun</span>
      </span>
    `;
  } else if (lic.code === 'YELLOW') {
    statusBadge = `
      <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30 animate-pulse">
        <span class="w-1.5 h-1.5 rounded-full bg-amber-400"></span>
        <span>${lic.daysLeft} kun qoldi!</span>
      </span>
    `;
  } else {
    statusBadge = `
      <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-rose-500/15 text-rose-400 border border-rose-500/30">
        <span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
        <span>Muddati o'tgan</span>
      </span>
    `;
  }

  return `
    <div class="glass-card rounded-2xl p-4 border border-zinc-800/80 hover:border-sky-500/30 transition shadow-lg space-y-3">
      <!-- Card Header -->
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <h3 class="font-bold text-sm text-white tracking-tight truncate">${html(club.name)}</h3>
            <span class="px-1.5 py-0.5 rounded text-[9px] font-medium bg-zinc-800 text-sky-300">
              📍 ${html(club.city)}
            </span>
          </div>
          <p class="text-[11px] text-zinc-400 mt-0.5 truncate">
            Rahbar: <strong class="text-zinc-300 font-medium">${html(club.ownerName)}</strong> • ${html(club.ownerPhone)}
          </p>
        </div>
        <div class="flex-shrink-0">
          ${statusBadge}
        </div>
      </div>

      <!-- Sariq Ogohlantirish xabari (agar 3 kun qolgan bo'lsa) -->
      ${lic.code === 'YELLOW' ? `
        <div class="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-300 flex items-center justify-between">
          <span class="flex items-center gap-1.5">
            <span>⚠️</span>
            <span>Obuna muddati tugayapti</span>
          </span>
          ${phone?`<a href="https://t.me/+${phone}" target="_blank" class="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 text-[10px] font-bold">
            Eslatish ➔
          </a>`:''}
        </div>
      ` : ''}

      <section class="p-3 rounded-xl bg-zinc-900/70 border border-zinc-800 text-xs space-y-2">
        <div class="flex justify-between gap-2">
          <strong class="text-sky-400">${perpetual?'Muddatsiz':planName(club.plan)}</strong>
          <strong class="text-emerald-400">${perpetual||club.plan==='TRIAL'?'Bepul':money(tariff.monthlyFee)+' / oy'}</strong>
        </div>
        <p class="text-zinc-300">Litsenziya · ${Number(club.totalWorkstations)} PC ${!perpetual&&club.plan!=='TRIAL'?(isPerPc?' × '+money(tariff.pricePerPc):' · Qat’iy narx'):''}</p>
        ${club.actualPcs!=null?`<p class="text-zinc-400">Ro‘yxatda ${Number(club.actualPcs)} PC · Onlayn ${club.onlinePcs??'—'}</p>`:''}
        ${!club.plan&&!perpetual?`<button type="button" onclick="openTariffEditModal(${club.id})" class="text-sky-400 underline">Tarifni o‘zgartirish</button>`:''}
        ${club.plan==='TRIAL'&&club.offers?.length?`<details><summary class="cursor-pointer text-sky-400">PC sonini tuzatish</summary>
          <form onsubmit="saveTrialSeats(event,${Number(club.id)})" class="mt-2 space-y-2">
            <p>Faqat birinchi to‘lovgacha. Limitni kamaytirsangiz, ortiqcha PC ulana olmasligi mumkin.</p>
            <label>Klient PC <input required type="number" name="seats" min="1" max="10000" value="${Number(club.totalWorkstations)}" class="p-2 w-24 rounded-xl bg-zinc-800 text-white"></label>
            <button type="submit" class="rounded-xl bg-sky-400 text-black p-2">Saqlash</button>
          </form>
        </details>`:''}
        ${paymentHistory(club)}
      </section>

      <!-- Expiration Date & Actions -->
      <div class="pt-2 border-t border-zinc-800/80 flex items-center justify-between">
        <div class="text-[10px] text-zinc-400 font-mono">
          Amal qilish muddati: <strong class="text-zinc-200">${perpetual ? 'Muddatsiz' : dateText(club.licenseExpiresAt)}</strong>
        </div>

        ${perpetual||['BLOCKED','SUSPENDED','PENDING'].includes(club.status)||(club.plan&&!club.offers?.length)?'':`<!-- [To'lov Kiritish] Tugmasi -->
        <button 
          type="button" 
          onclick="openPaymentModal(${club.id})" 
          class="py-1.5 px-3.5 rounded-xl bg-gradient-to-r from-emerald-600 to-sky-600 hover:from-emerald-500 hover:to-sky-500 active:scale-95 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-emerald-600/20 transition"
        >
          <span>💳</span>
          <span>To'lov kiritish</span>
        </button>`}
      </div>
    </div>
  `;
}

/**
 * 3. To'lov Qabul Qilish Modali (Payment Acceptance Sheet)
 */
function planPicker(club) {
  const first=club.offers[0].terms[0];
  return `<div class="space-y-3 text-xs text-zinc-300">
    <label class="block">Tarif · ${first.seats} ta klient PC
      <select id="inputPlan" onchange="updatePlanQuote()" class="block w-full p-3 bg-zinc-800 text-white rounded-xl mt-1">
        ${club.offers.map(o=>`<option value="${html(o.plan)}">${html(o.name)} · ${money(o.price)} / PC</option>`).join('')}
      </select>
    </label>
    <p id="planFeatures"></p>
    <label class="block">Obuna muddati
      <select id="inputPaymentMonths" onchange="updatePlanQuote()" class="block w-full p-3 bg-zinc-800 text-white rounded-xl mt-1">
        ${club.offers[0].terms.map(o=>`<option value="${o.months}">${o.months} oy · ${o.days} kun ${o.discount?' · −'+o.discount+'%':''}</option>`).join('')}
      </select>
    </label>
    <input type="hidden" id="inputPaymentAmount" value="${first.amount}">
    <div class="rounded-xl bg-zinc-900 p-3 space-y-1">
      <div id="planFormula"></div><strong id="planTotal" class="block text-lg text-emerald-400"></strong>
      <div id="planEnd"></div>
    </div>
    <p>${club.plan==='TRIAL'?'Tanlangan tarif darhol ishlaydi. Qolgan sinov kunlari saqlanadi.':'Faol obuna davomida faqat shu tarifni uzaytirish mumkin.'}</p>
    <p class="text-zinc-400">Premium · 45 000 so‘m / PC · Hali sotuvda yo‘q</p>
  </div>`;
}
window.updatePlanQuote=function(){
  const club=billingState.selectedClubForPayment;
  const plan=document.getElementById('inputPlan')?.value;
  const t=club?.offers?.find(o=>o.plan===plan)?.terms.find(o=>o.months===Number(document.getElementById('inputPaymentMonths').value));
  if(!t)return;
  document.getElementById('paymentVerified').checked=false;
  document.getElementById('paymentMessage').textContent='';
  document.getElementById('inputPaymentAmount').value=t.amount;
  document.getElementById('planFeatures').textContent=plan==='BUSINESS'?'Standard, mobil boshqaruv, Telegram va QR orqali bron, egasiga xabarlar.':'Kassa, VIP, tariflar, o‘yinlar, bar va asosiy hisobotlar. Mobil boshqaruv va Telegram bronlari o‘chadi.';
  document.getElementById('planFormula').textContent=`${t.seats} PC × ${money(t.price)} × ${t.months} oy`+(t.discount?' − '+money(t.gross-t.amount):'');
  document.getElementById('planTotal').textContent=money(t.amount);
  document.getElementById('planEnd').textContent='Yangi muddat · '+dateText(new Date(Math.max(Date.now(),Date.parse(club.licenseExpiresAt))+t.days*86400000).toISOString());
};
function renderPaymentModal() {
  const club = billingState.selectedClubForPayment;
  if (!club) return '';

  const monthlyFee = Number(club.tariff?.monthlyFee??0);

  return `
    <div id="paymentModalContainer" class="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in">
      <div class="glass-card w-full max-w-sm rounded-t-3xl sm:rounded-3xl p-5 space-y-4 border border-emerald-500/30 glow-cyan max-h-[90vh] overflow-y-auto ios-scroll shadow-2xl">
        <!-- Pull Handle -->
        <div class="w-10 h-1 bg-zinc-700 rounded-full mx-auto -mt-1 mb-2 sm:hidden"></div>

        <!-- Header -->
        <div class="flex items-center justify-between border-b border-zinc-800 pb-3">
          <div>
            <h3 class="text-sm font-extrabold text-white tracking-tight flex items-center gap-2">
              <span>💳 To'lov Qabul Qilish</span>
            </h3>
            <p class="text-xs text-sky-400 font-mono mt-0.5 truncate">${html(club.name)}</p>
          </div>
          <button type="button" onclick="closePaymentModal()" class="w-7 h-7 rounded-full bg-zinc-800 text-zinc-400 hover:text-white flex items-center justify-center transition">
            ✕
          </button>
        </div>

        <form onsubmit="handleRecordPaymentSubmit(event)" class="space-y-3.5">
          ${club.plan?planPicker(club):`          <!-- 1. Summa Inputi -->
          <div>
            <label class="block text-[11px] font-semibold text-zinc-300 mb-1">
              To'lov Summasi (UZS):
            </label>
            <div class="relative">
              <input 
                id="inputPaymentAmount" 
                type="number" 
                required 
                min="1000" 
                value="${monthlyFee}" 
                class="w-full pl-3.5 pr-12 py-2.5 rounded-xl glass-card text-sm font-mono font-bold text-emerald-400 focus:outline-none focus:border-emerald-500 transition"
              />
              <span class="absolute inset-y-0 right-0 pr-3.5 flex items-center text-xs font-mono text-zinc-400 pointer-events-none">
                UZS
              </span>
            </div>
            <p class="text-[10px] text-zinc-400 mt-1 font-mono">
              Oylik tarif bo'yicha hisoblangan summa: ${monthlyFee.toLocaleString()} UZS
            </p>
          </div>

`}
          <!-- 2. To'lov Turi (Payment Method) -->
          <div>
            <label class="block text-[11px] font-semibold text-zinc-300 mb-1">
              To'lov Turi:
            </label>
            <div class="grid grid-cols-4 gap-1.5">
              <button type="button" onclick="selectPaymentMethod('CLICK')" class="btn-pay-method py-2 rounded-xl text-xs font-bold border border-sky-500/40 bg-sky-500/20 text-sky-300">
                Click
              </button>
              <button type="button" onclick="selectPaymentMethod('PAYME')" class="btn-pay-method py-2 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300">
                Payme
              </button>
              <button type="button" onclick="selectPaymentMethod('CASH')" class="btn-pay-method py-2 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300">
                Naqd
              </button>
              <button type="button" onclick="selectPaymentMethod('BANK_TRANSFER')" class="btn-pay-method py-2 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300">
                Bank
              </button>
            </div>
            <input type="hidden" id="inputPaymentMethod" value="CLICK" />
          </div>

          ${club.plan?'':`          <!-- 3. Uzaytirish Muddati (Months Added) -->
          <div>
            <label class="block text-[11px] font-semibold text-zinc-300 mb-1">
              Litsenziyani Uzaytirish:
            </label>
            <div class="grid grid-cols-3 gap-1.5">
              <button type="button" onclick="selectPaymentMonths(1, ${monthlyFee})" class="btn-pay-months py-2 rounded-xl text-xs font-bold border border-emerald-500/40 bg-emerald-500/20 text-emerald-300">
                +1 oy
              </button>
              <button type="button" onclick="selectPaymentMonths(2, ${monthlyFee})" class="btn-pay-months py-2 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300">
                +2 oy
              </button>
              <button type="button" onclick="selectPaymentMonths(12, ${monthlyFee})" class="btn-pay-months py-2 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300">
                +1 yil
              </button>
            </div>
            <input type="hidden" id="inputPaymentMonths" value="1" />
          </div>

`}
          <!-- 4. Izoh / Eslatma -->
          <div>
            <label class="block text-[11px] font-semibold text-zinc-300 mb-1">
              Izoh (ixtiyoriy):
            </label>
            <input 
              id="inputPaymentNotes" 
              type="text" 
              placeholder="Masalan: Click orqali oylik to'lov" 
              class="w-full px-3.5 py-2 rounded-xl glass-card text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-sky-500"
            />
          </div>

          ${club.plan?`<label class="flex gap-2 text-xs text-zinc-300"><input id="paymentVerified" type="checkbox" required> To‘lov tushganini tekshirdim. Bu amal pul yechmaydi.</label>`:''}
          <div id="paymentMessage" role="status" class="text-xs text-amber-300"></div>
          <!-- Submit Action -->
          <div class="pt-2">
            <button 
              type="submit" 
              class="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-500 via-teal-500 to-sky-600 hover:from-emerald-600 hover:to-sky-700 active:scale-98 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/25 transition"
            >
              <span>✓</span>
              <span>To‘lovni qayd etish</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  `;
}

/**
 * 4. Tarifni O'zgartirish Modali (Tariff Edit Sheet)
 */
function renderTariffModal() {
  const club = billingState.selectedClubForTariff;
  if (!club) return '';

  const isPerPc = (club.tariff?.type || 'PER_PC') === 'PER_PC';
  const pricePerPc = club.tariff?.pricePerPc ?? 20000;
  const fixedPrice = club.tariff?.fixedPrice ?? 500000;

  return `
    <div id="tariffModalContainer" class="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md animate-fade-in">
      <div class="glass-card w-full max-w-sm rounded-t-3xl sm:rounded-3xl p-5 space-y-4 border border-sky-500/30 max-h-[85vh] overflow-y-auto ios-scroll shadow-2xl">
        <div class="flex items-center justify-between border-b border-zinc-800 pb-3">
          <div>
            <h3 class="text-sm font-bold text-white tracking-tight">Tarif Rejasini O'zgartirish</h3>
            <p class="text-xs text-sky-400 font-mono mt-0.5">${html(club.name)}</p>
          </div>
          <button type="button" onclick="closeTariffEditModal()" class="text-zinc-400 hover:text-white text-sm">✕</button>
        </div>

        <form onsubmit="handleUpdateTariffSubmit(event)" class="space-y-3.5">
          <!-- Reja Turi: PER_PC yoki FIXED -->
          <div>
            <label class="block text-[11px] font-semibold text-zinc-300 mb-1">Tarif Formati:</label>
            <div class="grid grid-cols-2 gap-2">
              <button type="button" id="btnTariffPerPc" onclick="selectTariffType('PER_PC')" class="py-2 rounded-xl text-xs font-bold border transition ${isPerPc ? 'border-sky-500/40 bg-sky-500/20 text-sky-300' : 'border-zinc-700 bg-zinc-800 text-zinc-400'}">
                🖥️ Har bir PC
              </button>
              <button type="button" id="btnTariffFixed" onclick="selectTariffType('FIXED')" class="py-2 rounded-xl text-xs font-bold border transition ${!isPerPc ? 'border-sky-500/40 bg-sky-500/20 text-sky-300' : 'border-zinc-700 bg-zinc-800 text-zinc-400'}">
                🏢 Qat'iy Obuna
              </button>
            </div>
            <input type="hidden" id="inputTariffType" value="${isPerPc ? 'PER_PC' : 'FIXED'}" />
          </div>

          <!-- Per PC Price Input -->
          <div id="sectionPerPcPrice" class="${isPerPc ? '' : 'hidden'}">
            <label class="block text-[11px] font-semibold text-zinc-300 mb-1">1 ta PC uchun oylik narx (UZS):</label>
            <input id="inputPricePerPc" type="number" step="1000" value="${pricePerPc}" class="w-full px-3.5 py-2 rounded-xl glass-card text-xs font-mono text-white focus:outline-none focus:border-sky-500" />
            <p class="text-[10px] text-zinc-400 mt-1 font-mono">
              Jami: ${club.totalWorkstations} PC × narx = oylik kutilayotgan summa
            </p>
          </div>

          <!-- Fixed Price Input -->
          <div id="sectionFixedPrice" class="${isPerPc ? 'hidden' : ''}">
            <label class="block text-[11px] font-semibold text-zinc-300 mb-1">Oylik qat'iy to'lov (UZS):</label>
            <input id="inputFixedPrice" type="number" step="10000" value="${fixedPrice}" class="w-full px-3.5 py-2 rounded-xl glass-card text-xs font-mono text-white focus:outline-none focus:border-sky-500" />
          </div>

          <div class="pt-2">
            <button type="submit" class="w-full py-2.5 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 text-black font-bold text-xs shadow-lg shadow-sky-500/20 active:scale-95 transition">
              Saqlash
            </button>
          </div>
        </form>
      </div>
    </div>
  `;
}

// ============================================================================
// 3. MAIN BILLING VIEW RENDERER
// ============================================================================

export function renderBillingView() {
  if(window.cockpit&&window.cockpit.view?.name!=='finance')return;
  const container = document.getElementById('dashboardContent');
  if (!container) return;

  const filter = billingState.activeFilter;
  let clubsToDisplay = [...billingState.clubs];

  const query=billingState.search||'';
  if (filter !== 'ALL') {
    clubsToDisplay = clubsToDisplay.filter(c => c.licenseStatus?.code === filter);
  }

  container.innerHTML = `
    <div class="space-y-4 pb-24 animate-fade-in">
      <!-- Header -->
      <div class="flex items-center justify-between pt-1">
        <div>
          <h2 class="text-base font-extrabold text-white tracking-tight flex items-center gap-2">
            <span>SaaS Obuna & Billing</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
              RECURRING
            </span>
          </h2>
          <p class="text-[11px] text-zinc-400 mt-0.5">
            Filiallar litsenziyasi, tarif rejalari va oylik obuna to'lovlari
          </p>
        </div>

        <button 
          type="button" 
          onclick="refreshBillingData()" 
          class="w-9 h-9 rounded-xl glass-card flex items-center justify-center text-zinc-400 hover:text-white active:scale-90 transition"
          title="Yangilash"
        >
          <svg class="w-4 h-4 ${billingState.isLoading ? 'animate-spin text-sky-400' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path>
          </svg>
        </button>
      </div>

      <!-- Financial Metrics Summary Cards -->
      ${renderBillingKpiCards()}

      <!-- Filter Chips -->
      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
        <button 
          type="button" 
          onclick="setBillingFilter('ALL')" 
          class="px-3 py-1.5 rounded-xl text-xs font-semibold transition flex-shrink-0 ${filter === 'ALL' ? 'bg-sky-500 text-black font-bold' : 'glass-card text-zinc-300'}"
        >
          Barchasi (${billingState.clubs.length})
        </button>
        <button 
          type="button" 
          onclick="setBillingFilter('GREEN')" 
          class="px-3 py-1.5 rounded-xl text-xs font-semibold transition flex-shrink-0 ${filter === 'GREEN' ? 'bg-emerald-500 text-black font-bold' : 'glass-card text-zinc-300'}"
        >
          🟢 Faollar (${billingState.summary.statusCounts.green})
        </button>
        <button 
          type="button" 
          onclick="setBillingFilter('YELLOW')" 
          class="px-3 py-1.5 rounded-xl text-xs font-semibold transition flex-shrink-0 ${filter === 'YELLOW' ? 'bg-amber-500 text-black font-bold' : 'glass-card text-zinc-300'}"
        >
          🟡 3 kun qolganlar (${billingState.summary.statusCounts.yellow})
        </button>
        <button 
          type="button" 
          onclick="setBillingFilter('RED')" 
          class="px-3 py-1.5 rounded-xl text-xs font-semibold transition flex-shrink-0 ${filter === 'RED' ? 'bg-rose-500 text-white font-bold' : 'glass-card text-zinc-300'}"
        >
          🔴 Tekshirish kerak (${billingState.summary.statusCounts.red})
        </button>
      </div>

      <input id="billingSearch" type="search" placeholder="Klub, №, rahbar yoki telefon" aria-label="Obuna qidirish" maxlength="80" class="w-full rounded-xl bg-zinc-900 border border-zinc-700 px-3" value="${html(query)}">
      <div id="billingRows" class="space-y-3 pt-1"></div>
    </div>
    <!-- Modals -->
    ${renderPaymentModal()}
    ${renderTariffModal()}
  `;
  const input=document.getElementById('billingSearch'),rows=document.getElementById('billingRows');
  input.oninput=()=>{
    billingState.search=input.value;
    const q=input.value.trim().toLowerCase();
    const result=clubsToDisplay.filter(c=>!q||Number(q.replace(/^[№#]/,''))===Number(c.id)||
      [c.name,c.ownerName,c.ownerPhone,c.city].some(x=>String(x||'').toLowerCase().includes(q)));
    rows.innerHTML=result.map(renderClubBillingCard).join('')||'<p class="sa-load">Mos obuna topilmadi.</p>';
  };
  input.oninput();
}

// ============================================================================
// 4. INTERACTION HANDLERS & MODAL TRIGGERS
// ============================================================================

window.setBillingFilter = function(filter) {
  triggerHaptic(10);
  billingState.activeFilter = filter;
  renderBillingView();
};

window.saveTrialSeats=async function(event,id){
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('button');
  const club=billingState.clubs.find(c=>Number(c.id)===id);
  const seats=Number(form.elements.seats.value);
  if(button.disabled||club?.plan!=='TRIAL'||seats===club.totalWorkstations)return;
  if(!confirm(`${club.name} · Litsenziya limitini ${club.totalWorkstations} tadan ${seats} ta PC ga o‘zgartirasizmi?`))return;
  button.disabled=true;
  try{
    const response=await fetch('/api/billing/tariff/'+id,{method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+localStorage.getItem('softech_access_token')},
      body:JSON.stringify({action:'TRIAL_SEATS',previousSeats:club.totalWorkstations,seats})});
    const data=await response.json();
    if(!response.ok||!data.success)throw Error(data.error||'PC soni saqlanmadi.');
    if(await fetchBillingData())renderBillingView();
    showBillingToast('Litsenziya limiti yangilandi.');
  }catch(error){showBillingToast(error.message);}
  finally{button.disabled=false;}
};

window.openPaymentModal = function(clubId) {
  triggerHaptic(15);
  if(billingState.paymentSubmitting)return;
  const club = billingState.clubs.find(c => Number(c.id) === Number(clubId));
  if (club && (!club.plan||club.offers?.length)) {
    document.getElementById('toastNotification')?.classList.remove('opacity-100');
    document.getElementById('toastNotification')?.classList.add('opacity-0','pointer-events-none');
    billingState.selectedClubForPayment = club;
    billingState.paymentRequestId = crypto.randomUUID();
    renderBillingView();
    if(club.plan)window.updatePlanQuote();
  }
};

window.closePaymentModal = function() {
  triggerHaptic(10);
  if(billingState.paymentSubmitting)return;
  billingState.selectedClubForPayment = null;
  renderBillingView();
};

window.selectPaymentMethod = function(method) {
  triggerHaptic(10);
  const hidden = document.getElementById('inputPaymentMethod');
  if (hidden) hidden.value = method;

  document.querySelectorAll('.btn-pay-method').forEach(btn => {
    if (btn.textContent.trim().toUpperCase() === method || (method === 'CASH' && btn.textContent.includes('Naqd')) || (method === 'BANK_TRANSFER' && btn.textContent.includes('Bank'))) {
      btn.className = 'btn-pay-method py-2 rounded-xl text-xs font-bold border border-sky-500/40 bg-sky-500/20 text-sky-300';
    } else {
      btn.className = 'btn-pay-method py-2 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300';
    }
  });
};

window.selectPaymentMonths = function(months, monthlyFee) {
  triggerHaptic(10);
  const hidden = document.getElementById('inputPaymentMonths');
  const amountInput = document.getElementById('inputPaymentAmount');
  if (hidden) hidden.value = months;
  if (amountInput) amountInput.value = monthlyFee * months;

  document.querySelectorAll('.btn-pay-months').forEach(btn => {
    if ((months === 1 && btn.textContent.includes('+1 oy')) || (months === 2 && btn.textContent.includes('+2 oy')) || (months === 12 && btn.textContent.includes('+1 yil'))) {
      btn.className = 'btn-pay-months py-2 rounded-xl text-xs font-bold border border-emerald-500/40 bg-emerald-500/20 text-emerald-300';
    } else {
      btn.className = 'btn-pay-months py-2 rounded-xl text-xs font-bold border border-zinc-700 bg-zinc-800 text-zinc-300';
    }
  });
};

window.handleRecordPaymentSubmit = async function(e) {
  e.preventDefault();
  triggerHaptic([20, 40]);

  const club = billingState.selectedClubForPayment;
  if (!club) return;

  const amount = parseFloat(document.getElementById('inputPaymentAmount').value);
  const paymentMethod = document.getElementById('inputPaymentMethod').value;
  const monthsAdded = parseInt(document.getElementById('inputPaymentMonths').value, 10);
  const notes = document.getElementById('inputPaymentNotes').value.trim();

  if(billingState.paymentSubmitting)return;
  if(!billingState.paymentRequestId)return;
  if(!Number.isFinite(amount)||amount<=0||!(club.plan?[1,3,6,12]:[1,2,12]).includes(monthsAdded))return showBillingToast('To‘lov summasi yoki muddati xato.');
  if(club.plan&&!document.getElementById('paymentVerified')?.checked)return;
  const submit=e.currentTarget.querySelector('[type=submit]');
  if(submit)submit.disabled=true;
  billingState.paymentSubmitting=true;
  showBillingToast("To'lov tranzaksiyasi qayd etilmoqda...");

  try {
    const token = localStorage.getItem('softech_access_token');
    const res = await fetch('/api/billing/payments', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        clubId: club.id,
        requestId: billingState.paymentRequestId,
        ...(club.plan?{plan:document.getElementById('inputPlan').value,seats:club.totalWorkstations,expectedExpiry:club.licenseExpiresAt}:{}),
        amount,
        paymentMethod,
        monthsAdded,
        notes
      })
    });

    const data = await res.json();
    if (data.success) {
      alert(`✅ To'lov muvaffaqiyatli qabul qilindi!\n\nFilial: ${data.clubName}\nSumma: ${data.amount.toLocaleString()} UZS\nTo'lov turi: ${data.paymentMethod}\nYangi amal qilish muddati: ${String(data.newExpiryDate||'—').slice(0,10)}\n\nFilial internetga ulanganda yangi litsenziya holatini oladi.`);
      billingState.paymentSubmitting=false;
      closePaymentModal();
      if(await fetchBillingData())renderBillingView();
    } else {
      showBillingToast(`Xatolik: ${data.error}`);
    }
  } catch (err) {
    showBillingToast('Natija tasdiqlanmadi. Qayta urinishda shu so‘rov raqami ishlatiladi.');
  }finally{
    billingState.paymentSubmitting=false;
    if(submit)submit.disabled=false;
  }
};

window.openTariffEditModal = function(clubId) {
  triggerHaptic(12);
  const club = billingState.clubs.find(c => Number(c.id) === Number(clubId));
  if (club) {
    billingState.selectedClubForTariff = club;
    renderBillingView();
  }
};

window.closeTariffEditModal = function() {
  billingState.selectedClubForTariff = null;
  renderBillingView();
};

window.selectTariffType = function(type) {
  triggerHaptic(10);
  const inputType = document.getElementById('inputTariffType');
  const btnPerPc = document.getElementById('btnTariffPerPc');
  const btnFixed = document.getElementById('btnTariffFixed');
  const secPerPc = document.getElementById('sectionPerPcPrice');
  const secFixed = document.getElementById('sectionFixedPrice');

  if (inputType) inputType.value = type;

  if (type === 'PER_PC') {
    if (btnPerPc) btnPerPc.className = 'py-2 rounded-xl text-xs font-bold border transition border-sky-500/40 bg-sky-500/20 text-sky-300';
    if (btnFixed) btnFixed.className = 'py-2 rounded-xl text-xs font-bold border transition border-zinc-700 bg-zinc-800 text-zinc-400';
    if (secPerPc) secPerPc.classList.remove('hidden');
    if (secFixed) secFixed.classList.add('hidden');
  } else {
    if (btnPerPc) btnPerPc.className = 'py-2 rounded-xl text-xs font-bold border transition border-zinc-700 bg-zinc-800 text-zinc-400';
    if (btnFixed) btnFixed.className = 'py-2 rounded-xl text-xs font-bold border transition border-sky-500/40 bg-sky-500/20 text-sky-300';
    if (secPerPc) secPerPc.classList.add('hidden');
    if (secFixed) secFixed.classList.remove('hidden');
  }
};

window.handleUpdateTariffSubmit = async function(e) {
  e.preventDefault();
  triggerHaptic(20);

  const club = billingState.selectedClubForTariff;
  if (!club) return;

  const tariffType = document.getElementById('inputTariffType').value;
  const pricePerPc = parseFloat(document.getElementById('inputPricePerPc').value);
  const fixedPrice = parseFloat(document.getElementById('inputFixedPrice').value);

  showBillingToast("Tarif yangilanmoqda...");

  try {
    const token = localStorage.getItem('softech_access_token');
    const res = await fetch(`/api/billing/tariff/${club.id}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ tariffType, pricePerPc, fixedPrice })
    });

    const data = await res.json();
    if (data.success) {
      showBillingToast("✓ Tarif muvaffaqiyatli saqlandi");
      closeTariffEditModal();
      if(await fetchBillingData())renderBillingView();
    }else showBillingToast(data.error||'Tarif saqlanmadi.');
  } catch (err) {
    showBillingToast("Tarifni yangilab bo'lmadi");
  }
};

window.refreshBillingData = async function() {
  triggerHaptic(15);
  showBillingToast("Billing ma'lumotlari yangilanmoqda...");
  if(await fetchBillingData())renderBillingView();

};

function triggerHaptic(pattern = 15) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(pattern);
  }
}

function showBillingToast(message) {
  const messageBox=document.getElementById('paymentMessage');
  if(messageBox){messageBox.textContent=message;return;}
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

export async function initBillingView() {
  billingState.selectedClubForPayment=null;
  billingState.selectedClubForTariff=null;
  if(await fetchBillingData())renderBillingView();
}
