/**
 * Softech Super Admin — New Club Registration Wizard (Onboarding Modal)
 * Location: SoftechCloudAdmin/public/views/addClubModal.js
 * 
 * Multi-Step Mobile Registration Flow:
 * 1. Klub Ma'lumotlari (Nomi, Shahar/Tuman, Egasi, Telefon)
 * 2. Texnik Sozlamalar & Litsenziya (PC Soni, Trial/Monthly/Annual, Tarif)
 * 3. Litsenziya Kaliti Yaratish (SOFTECH-LICENSE-XXXX-XXXX, QR Kod, Nusxalash)
 */

// Wizard Global State
const escapeValue=v=>String(v??'').replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const wizardState = {
  currentStep: 1, // 1 | 2 | 3
  isSubmitting: false,
  form: {
    name: '',
    city: 'Toshkent',
    district: '',
    ownerName: '',
    ownerPhone: '+998',
    totalWorkstations: 16,
    licenseType: 'TRIAL',
    licenseDays: 14
  },
  createdClub: null
};

/**
 * Haptic tebranish yordamchisi
 */
function triggerHaptic(pattern = 15) {
  if ('vibrate' in navigator) {
    navigator.vibrate(pattern);
  }
}

/**
 * Toast xabarnoma ko'rsatish
 */
function showModalToast(message) {
  const toast = document.getElementById('toastNotification');
  if (toast) {
    toast.textContent = message;
    toast.classList.remove('opacity-0', 'pointer-events-none', 'translate-y-[-10px]');
    toast.classList.add('opacity-100', 'translate-y-0');
    setTimeout(() => {
      toast.classList.remove('opacity-100', 'translate-y-0');
      toast.classList.add('opacity-0', 'pointer-events-none', 'translate-y-[-10px]');
    }, 2800);
  }
}

/**
 * Raqamlarni so'm formatida chiqarish
 */
function formatMoney(amount) {
  return (Number(amount) || 0).toLocaleString('uz-UZ') + ' UZS';
}

/**
 * Shisha modal konteynerini yaratish yoki mavjudini olish
 */
function ensureModalContainer() {
  let modal = document.getElementById('addClubModalContainer');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'addClubModalContainer';
    modal.className = 'hidden fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/85 backdrop-blur-md transition-all duration-300';
    document.body.appendChild(modal);
  }
  return modal;
}

/**
 * Wizard qadamlar boshqaruv paneli (Stepper Header)
 */
function renderStepperHeader() {
  const step = wizardState.currentStep;
  return `
    <div class="px-5 pt-4 pb-2 border-b border-zinc-800/80">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <div class="w-8 h-8 rounded-xl bg-gradient-to-tr from-sky-500 to-indigo-600 p-0.5 flex-shrink-0">
            <div class="w-full h-full bg-[#09090b] rounded-[10px] flex items-center justify-center text-sky-400 font-bold text-xs">
              +
            </div>
          </div>
          <div>
            <h3 class="text-sm font-bold text-white tracking-tight">Yangi Klub Qo'shish</h3>
            <p class="text-[10px] text-zinc-400 font-mono">Qadam ${step} / 3: ${
              step === 1 ? "Klub Ma'lumotlari" : (step === 2 ? "Texnik Sozlamalar" : "Litsenziya Kaliti")
            }</p>
          </div>
        </div>
        <button type="button" onclick="window.closeAddClubModal()" class="w-8 h-8 rounded-xl bg-zinc-800 text-zinc-400 hover:text-white flex items-center justify-center transition active:scale-95">
          ✕
        </button>
      </div>

      <!-- Step Indicator Dots -->
      <div class="grid grid-cols-3 gap-2 mt-3 mb-1">
        <div class="h-1 rounded-full transition-all duration-300 ${step >= 1 ? 'bg-sky-400 shadow-sm shadow-sky-400/50' : 'bg-zinc-800'}"></div>
        <div class="h-1 rounded-full transition-all duration-300 ${step >= 2 ? 'bg-sky-400 shadow-sm shadow-sky-400/50' : 'bg-zinc-800'}"></div>
        <div class="h-1 rounded-full transition-all duration-300 ${step >= 3 ? 'bg-emerald-400 shadow-sm shadow-emerald-400/50' : 'bg-zinc-800'}"></div>
      </div>
    </div>
  `;
}

/**
 * QADAM 1: Klub Ma'lumotlari (Nomi, Shahar, Tuman, Egasi, Telefon)
 */
function renderStep1() {
  const f = wizardState.form;
  const cities = [
    'Toshkent', 'Samarqand', 'Buxoro', 'Farg\'ona', 'Andijon', 'Namangan',
    'Qashqadaryo', 'Surxondaryo', 'Xorazm', 'Navoiy', 'Jizzax', 'Sirdaryo', 'Qoraqalpog\'iston'
  ];

  return `
    <div class="p-5 space-y-4 animate-fade-in">
      <!-- 1. Klub Nomi -->
      <div class="space-y-1.5">
        <label class="block text-xs font-semibold text-zinc-300">
          Klub Nomi <span class="text-rose-400">*</span>
        </label>
        <div class="relative">
          <input 
            type="text" 
            id="wizardClubName" 
            value="${escapeValue(f.name)}"

            placeholder="masalan: Titan Gaming Chilonzor" 
            class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900/90 border border-zinc-700/80 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 transition font-sans"
          />
        </div>
      </div>

      <!-- 2. Shahar va Tuman -->
      <div class="grid grid-cols-2 gap-2.5">
        <div class="space-y-1.5">
          <label class="block text-xs font-semibold text-zinc-300">Shahar/Viloyat</label>
          <select 
            id="wizardCity"

            class="w-full px-3 py-2.5 rounded-xl bg-zinc-900/90 border border-zinc-700/80 text-xs text-white focus:outline-none focus:border-sky-500 transition font-sans"
          >
            ${cities.map(c => `
              <option value="${c}" ${f.city === c ? 'selected' : ''}>${c}</option>
            `).join('')}
          </select>
        </div>

        <div class="space-y-1.5">
          <label class="block text-xs font-semibold text-zinc-300">Tuman / Hudud</label>
          <input 
            type="text" 
            id="wizardDistrict" 
            value="${escapeValue(f.district)}"

            placeholder="masalan: Chilonzor 9" 
            class="w-full px-3 py-2.5 rounded-xl bg-zinc-900/90 border border-zinc-700/80 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-sky-500 transition font-sans"
          />
        </div>
      </div>

      <!-- 3. Egasi / Rahbari -->
      <div class="space-y-1.5">
        <label class="block text-xs font-semibold text-zinc-300">
          Klub Egasi / Menejer F.I.Sh <span class="text-rose-400">*</span>
        </label>
        <input 
          type="text" 
          id="wizardOwnerName" 
          value="${escapeValue(f.ownerName)}"

          placeholder="masalan: Jasur Rahimov" 
          class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900/90 border border-zinc-700/80 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-sky-500 transition font-sans"
        />
      </div>

      <!-- 4. Telefon Raqami -->
      <div class="space-y-1.5">
        <label class="block text-xs font-semibold text-zinc-300">
          Telefon Raqami <span class="text-rose-400">*</span>
        </label>
        <div class="relative">
          <input 
            type="tel" 
            id="wizardOwnerPhone" 
            value="${escapeValue(f.ownerPhone)}"

            placeholder="+998 90 123 45 67" 
            class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900/90 border border-zinc-700/80 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-sky-500 font-mono transition"
          />
        </div>
        <p class="text-[10px] text-zinc-500">Kassir yoki rahbar bilan SMS/Telegram orqali bog'lanish uchun ishlatiladi.</p>
      </div>

      <!-- Inline Error Alert -->
      <div id="wizardStep1Error" class="hidden p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold text-center"></div>

      <!-- Step 1 Footer -->
      <div class="pt-2">
        <button 
          type="button" 
          onclick="window.goToWizardStep(2)"
          class="w-full py-3 px-4 rounded-xl text-xs font-bold text-black bg-sky-400 hover:bg-sky-300 active:scale-98 transition flex items-center justify-center gap-2 shadow-lg shadow-sky-400/20 cursor-pointer"
        >
          <span>Keyingisi: Texnik Sozlamalar</span>
          <span class="font-mono text-sm">➔</span>
        </button>
      </div>
    </div>
  `;
}

/**
 * QADAM 2: Texnik Sozlamalar & Tarif (PC Soni, Litsenziya Turi)
 */
function renderStep2() {
  const f = wizardState.form;
  const pcs = f.totalWorkstations || 16;
  const monthlyTotal = pcs * 20000;

  return `
    <div class="p-5 space-y-4 animate-fade-in">
      <!-- 1. Kompyuterlar Soni (Interactive Stepper) -->
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <label class="text-xs font-semibold text-zinc-300">
            Kompyuterlar Soni (Workstations)
          </label>
          <span class="text-[11px] font-mono text-sky-400 font-bold" id="seatPreview">${pcs} ta PC</span>
        </div>

        <div class="flex items-center gap-2">
          <button 
            type="button" 
            onclick="window.adjustWorkstations(-5)"
            class="w-10 h-10 rounded-xl bg-zinc-800 text-zinc-300 hover:text-white font-mono font-bold text-sm active:scale-95 transition"
          >
            -5
          </button>
          <button 
            type="button" 
            onclick="window.adjustWorkstations(-1)"
            class="w-10 h-10 rounded-xl bg-zinc-800 text-zinc-300 hover:text-white font-mono font-bold text-lg active:scale-95 transition"
          >
            -
          </button>
          <input 
            type="number" 
            id="wizardPcsInput" 
            value="${pcs}"
            min="1" 
            max="10000" required
            oninput="window.setWorkstations(this.value)"
            style="min-width:0" class="flex-1 text-center py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-base font-extrabold font-mono text-white focus:outline-none focus:border-sky-500"
          />
          <button 
            type="button" 
            onclick="window.adjustWorkstations(1)"
            class="w-10 h-10 rounded-xl bg-zinc-800 text-zinc-300 hover:text-white font-mono font-bold text-lg active:scale-95 transition"
          >
            +
          </button>
          <button 
            type="button" 
            onclick="window.adjustWorkstations(5)"
            class="w-10 h-10 rounded-xl bg-zinc-800 text-zinc-300 hover:text-white font-mono font-bold text-sm active:scale-95 transition"
          >
            +5
          </button>
        </div>
      </div>

      <section class="rounded-2xl border border-zinc-700 p-4 space-y-3 text-xs text-zinc-300">
        <h4 class="font-bold text-emerald-400">14 kun bepul · Business</h4>
        <p>Sinov klub yaratilishi bilan boshlanadi. Avtomatik to‘lov yo‘q. Kassa kompyuteri hisobga kirmaydi.</p>
        <div class="flex justify-between"><b>Standard</b><span id="standardPreview">${formatMoney(monthlyTotal)} / oy</span></div>
        <p>Kassa, seanslar, VIP, tariflar, bar, o‘yinlar va asosiy hisobotlar.</p>
        <div class="flex justify-between"><b>Business</b><span id="businessPreview">${formatMoney(pcs*30000)} / oy</span></div>
        <p>Qo‘shimcha mobil boshqaruv, Telegram bronlari va egasiga xabarlar.</p>
        <p class="text-sky-400">To‘lov tushganda «Billing» bo‘limida tarif va muddatni tanlang.</p>
      </section>

      <!-- Step 2 Buttons -->
      <div class="flex items-center gap-2 pt-2">
        <button 
          type="button" 
          onclick="window.goToWizardStep(1)"
          class="py-3 px-4 rounded-xl text-xs font-semibold text-zinc-300 bg-zinc-800 hover:text-white active:scale-95 transition"
        >
          Ortga
        </button>
        <button 
          type="button" 
          id="btnSubmitClubWizard"
          onclick="window.submitClubRegistration()"
          class="flex-1 py-3 px-4 rounded-xl text-xs font-bold text-black bg-emerald-400 hover:bg-emerald-300 active:scale-98 transition flex items-center justify-center gap-2 shadow-lg shadow-emerald-400/20 ${wizardState.isSubmitting ? 'opacity-50 cursor-not-allowed' : ''}"
        >
          <span>${wizardState.isSubmitting ? 'Saqlanmoqda...' : 'Klubni Saqlash va Token Yaratish'}</span>
          <span>🚀</span>
        </button>
      </div>
    </div>
  `;
}

/**
 * QADAM 3: Litsenziya Kaliti Yaratish & QR-Kod (Success & Server Pairing)
 */
function renderStep3() {
  const club = wizardState.createdClub;
  if (!club) return '';

  const licenseToken = club.api_secret_token || club.licenseKey;
  if (!licenseToken) return '<p>Litsenziya kaliti olinmadi. Klubni qayta oching.</p>';

  return `
    <div class="p-5 space-y-4 animate-fade-in text-center">
      <!-- Success Icon -->
      <div class="w-12 h-12 rounded-2xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center text-2xl mx-auto shadow-lg shadow-emerald-500/10">
        ✓
      </div>

      <div>
        <h4 class="text-sm font-extrabold text-white tracking-tight">${escapeValue(club.name)} Muvaffaqiyatli Qo'shildi!</h4>
        <p class="text-xs text-zinc-400 mt-1">Litsenziya kaliti yaratildi va tarmoq kutish rejimiga o'tdi.</p>
      </div>

      <!-- Litsenziya Kaliti Kartochkasi (Monospace + Nusxalash) -->
      <div class="p-3.5 rounded-2xl glass-card border border-sky-500/40 glow-cyan text-left space-y-2">
        <div class="flex items-center justify-between text-[10px] text-zinc-400">
          <span class="font-bold uppercase tracking-wider text-sky-400">UNIKAL LITSENZIYA KALITI</span>
          <span class="font-mono text-zinc-500">AES / HMAC</span>
        </div>

        <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-black/60 border border-zinc-800">
          <span id="createdLicenseKeyDisplay" class="font-mono font-black text-sm sm:text-base text-white tracking-wider truncate">
            ${licenseToken}
          </span>
          <button 
            type="button" 
            onclick="window.copyLicenseKey('${licenseToken}')"
            class="px-3 py-1.5 rounded-lg text-xs font-bold text-black bg-sky-400 hover:bg-sky-300 active:scale-95 transition flex items-center gap-1.5 flex-shrink-0 shadow-md shadow-sky-400/20"
          >
            <span>📋</span>
            <span>Nusxalash</span>
          </button>
        </div>
      </div>

      <p class="text-xs text-zinc-400">Kalitni nusxalang. Server dasturidagi “Serverni Faollashtirish” oynasiga kiriting va “Faollashtirish” tugmasini bosing.</p>

      <button type="button" onclick="openManagerAccount(${club.id})" class="w-full py-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-300 font-semibold">Menejer login-parolini belgilash</button>
      <button type="button" onclick="openAdministratorAccount(${club.id})" class="w-full py-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-300 font-semibold">Administrator login-parolini belgilash</button>
      <p class="text-xs text-zinc-400">Yangi serverda ishlash uchun administrator yoki menejer akkauntini belgilang. Ularning login-parollari alohida bo‘lsin.</p>
      <!-- Finish Button -->
      <div class="pt-2">
        <button 
          type="button" 
          onclick="window.finishAddClubWizard()"
          class="w-full py-3 px-4 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 active:scale-98 transition flex items-center justify-center gap-2 shadow-lg shadow-sky-500/20"
        >
          <span>Klublar Ro'yxatiga O'tish</span>
          <span class="font-mono">➔</span>
        </button>
      </div>
    </div>
  `;
}

/**
 * Modalni to'liq chizish (Render Modal Wrapper)
 */
export function renderAddClubModal() {
  const container = ensureModalContainer();
  const step = wizardState.currentStep;

  let bodyHtml = '';
  if (step === 1) bodyHtml = renderStep1();
  else if (step === 2) bodyHtml = renderStep2();
  else if (step === 3) bodyHtml = renderStep3();

  container.innerHTML = `
    <div class="glass-card w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-zinc-700/60 max-h-[92vh] overflow-y-auto ios-scroll shadow-2xl animate-fade-in relative">
      <!-- Drawer Handle for mobile -->
      <div class="w-10 h-1 bg-zinc-700 rounded-full mx-auto mt-2 mb-1 sm:hidden"></div>

      <!-- Stepper Header -->
      ${renderStepperHeader()}

      <!-- Step Content -->
      ${bodyHtml}
    </div>
  `;
}

/**
 * ============================================================================
 * INTERACTIVE ACTIONS & HANDLERS
 * ============================================================================
 */

window.openAddClubModal = function() {
  triggerHaptic(20);
  wizardState.currentStep = 1;
  wizardState.isSubmitting = false;
  wizardState.createdClub = null;
  wizardState.form = {
    name: '',
    city: 'Toshkent',
    district: '',
    ownerName: '',
    ownerPhone: '+998',
    totalWorkstations: 16,
    licenseType: 'TRIAL',
    licenseDays: 14
  };

  const container = ensureModalContainer();
  container.classList.remove('hidden');
  renderAddClubModal();
};

window.closeAddClubModal = function() {
  triggerHaptic(15);
  const container = document.getElementById('addClubModalContainer');
  if (container) {
    container.classList.add('hidden');
  }
};

window.goToWizardStep = function(step) {
  triggerHaptic(15);

  // Qadam 1 validatsiyasi va DOM dan to'g'ridan-to'g'ri o'qish
  if (step === 2) {
    const nameInput = document.getElementById('wizardClubName');
    const cityInput = document.getElementById('wizardCity');
    const districtInput = document.getElementById('wizardDistrict');
    const ownerInput = document.getElementById('wizardOwnerName');
    const phoneInput = document.getElementById('wizardOwnerPhone');
    const errEl = document.getElementById('wizardStep1Error');

    if (nameInput) wizardState.form.name = nameInput.value.trim();
    if (cityInput) wizardState.form.city = cityInput.value.trim();
    if (districtInput) wizardState.form.district = districtInput.value.trim();
    if (ownerInput) wizardState.form.ownerName = ownerInput.value.trim();
    if (phoneInput) wizardState.form.ownerPhone = phoneInput.value.trim();

    const f = wizardState.form;
    if (!f.name || !f.name.trim()) {
      if (errEl) {
        errEl.textContent = "⚠️ Iltimos, klub nomini kiriting.";
        errEl.classList.remove('hidden');
      }
      if (nameInput) {
        nameInput.focus();
        nameInput.classList.add('border-rose-500', 'ring-1', 'ring-rose-500');
      }
      showModalToast("⚠️ Iltimos, klub nomini kiriting.");
      return;
    }

    if(!f.ownerName||f.ownerPhone.replace(/\D/g,'').length<7){
      if(errEl){errEl.textContent='Klub egasi va telefon raqamini kiriting.';errEl.classList.remove('hidden');}
      (!f.ownerName?ownerInput:phoneInput)?.focus();
      return;
    }
  }

  wizardState.currentStep = step;
  renderAddClubModal();
};

window.adjustWorkstations = function(delta) {
  triggerHaptic(10);
  let val = (wizardState.form.totalWorkstations || 16) + delta;
  if (val < 1) val = 1;
  if (val > 10000) val = 10000;
  wizardState.form.totalWorkstations = val;
  renderAddClubModal();
};

window.setWorkstations = function(val) {
  const n=Number(val),ok=Number.isInteger(n)&&n>=1&&n<=10000;
  wizardState.form.totalWorkstations=ok?n:null;
  document.getElementById('seatPreview').textContent=ok?n+' ta PC':'1 – 10 000';
  document.getElementById('standardPreview').textContent=ok?formatMoney(n*20000)+' / oy':'—';
  document.getElementById('businessPreview').textContent=ok?formatMoney(n*30000)+' / oy':'—';
  document.getElementById('btnSubmitClubWizard').disabled=!ok;
};

window.submitClubRegistration = async function() {
  if (wizardState.isSubmitting) return;

  const f = wizardState.form;
  if (!f.name || !f.ownerName || !f.ownerPhone || !f.totalWorkstations) {
    showModalToast("⚠️ Barcha majburiy maydonlarni to'ldiring.");
    return;
  }

  triggerHaptic([30, 50]);
  wizardState.isSubmitting = true;
  renderAddClubModal();

  try {
    const token = localStorage.getItem('softech_access_token');
    const res = await fetch('/api/telemetry/clubs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        name: f.name.trim(),
        city: f.city,
        district: f.district.trim(),
        ownerName: f.ownerName.trim(),
        ownerPhone: f.ownerPhone.trim(),
        totalWorkstations: f.totalWorkstations,
        licenseType: f.licenseType,
        licenseDays: f.licenseDays
      })
    });

    const data = await res.json();
    if (res.ok && data.success && (data.club?.api_secret_token || data.club?.licenseKey)) {
      wizardState.createdClub = data.club;
      wizardState.currentStep = 3;
      showModalToast("✓ Klub saqlandi va litsenziya kaliti yaratildi!");
    } else {
      showModalToast(`Xatolik: ${data.error || "Ro'yxatdan o'tkazib bo'lmadi"}`);
    }
  } catch (err) {
    console.error('❌ [Wizard] Server xatosi:', err);
    showModalToast("Server bilan bog'lanishda xatolik yuz berdi.");
  } finally {
    wizardState.isSubmitting = false;
    renderAddClubModal();
  }
};

window.copyLicenseKey = function(key) {
  triggerHaptic([20, 20]);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(key).then(() => {
      showModalToast("✓ Litsenziya kaliti buferga nusxalandi!");
    }).catch(() => {
      fallbackCopy(key);
    });
  } else {
    fallbackCopy(key);
  }
};

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    showModalToast("✓ Litsenziya kaliti buferga nusxalandi!");
  } catch {
    showModalToast("Kalit: " + text);
  }
  document.body.removeChild(ta);
}

window.finishAddClubWizard = function() {
  triggerHaptic(20);
  window.closeAddClubModal();

  // Agar hozir Klublar ro'yxatida bo'lsa yangilaymiz
  if (typeof window.refreshClubsDirectory === 'function') {
    window.refreshClubsDirectory();
  } else if (typeof window.switchTab === 'function') {
    window.switchTab('clubs');
  }
};
