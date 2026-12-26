/**
 * Softech Game Club Management System — SaaS Anti-Piracy, HWID Locking & Remote Kill-Switch
 * Location: NetCafeServer/src/services/licenseManager.js
 * 
 * Features:
 * - Hardware Binding (Strict HWID Enforcement)
 * - Remote Instant Kill-Switch (Persistent Cloud WebSocket & Lockdown Dispatch)
 * - 72-Hour Offline Grace Period with Anti-Tamper Monotonic Clock Guard
 * - Session Invalidation & Database Write Barrier
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { hasPerpetualLicense, localLicenseTerms, lockApplies } from './offlinePolicy.js';
import { CashierRecovery } from './cashierRecovery.js';
import { HwidService } from './hwidService.js';
import { resolveCloudUrl } from './cloudUrl.js';
import { requestCloudJson } from './cloudConnection.js';
import { readServerConfig, recoverServerConfig, configError } from './serverConfig.js';
import { writeDurableJson, writeDurableFile } from './durableJson.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../../data');
const LICENSE_FILE = path.resolve(DATA_DIR, 'softech_license.sig');
const LOCK_FILE = path.resolve(DATA_DIR, 'license_lock.json');
const CLOCK_GUARD_FILE = path.resolve(DATA_DIR, 'clock_guard.sec');

// Shared Cloud Crypto Salt
const CLOUD_MASTER_KEY = process.env.SOFTECH_CLOUD_KEY || 'SOFTECH_CLOUD_RSA_HMAC_MASTER_SIGNING_KEY_2026';
const MAX_OFFLINE_LEASE_MS = 72 * 60 * 60 * 1000; // 72 soat
const ACTIVATION_RETRY_MS = 60000;
function installedVersion() {
  try { return JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')).version; }
  catch { return 'unknown'; }
}

const adminRecovery=Symbol('verified cashier recovery');
export class LicenseManager {
  static recovery=new CashierRecovery();
  static canRecoverCashier(){
    if(this.state!=='HWID_MISMATCH'||!this.installation||!HwidService.getKey()||HwidService.hasBinding()||fs.existsSync(LOCK_FILE))return false;
    const signed=this.getSignedLicense(),p=signed?.payload;
    return !!p&&p.status==='ACTIVE'&&Number(p.clubId)===this.installation.clubId&&p.hardwareFingerprint===this.installation.hwid&&
      signed.signature===crypto.createHmac('sha256',CLOUD_MASTER_KEY).update(JSON.stringify(p)).digest('hex');
  }

  static async recoverCashier(body){
    if(!this.canRecoverCashier()||this.recoveryRunning)throw Error('Tiklash uchun klub va asl litsenziyani tekshiring.');
    if(body.action==='begin')return this.recovery.begin(this.installation,HwidService.getKey());
    if(body.action!=='confirm')throw Error('So‘rov noto‘g‘ri.');
    this.recoveryRunning=true;
    const generation=this.lockGeneration;
    try{
      const signed=await this.recovery.redeem(this.cloudUrl,body,this.installation,HwidService.getKey());
      if(generation!==this.lockGeneration||!this.canRecoverCashier())throw Error('Klub holati o‘zgardi. Qayta tekshiring.');
      this.saveSignedLicense(signed,adminRecovery);
      if(!this.isOperational()||!HwidService.savedIdentity())throw Error('Kassa bog‘lanishi saqlanmadi.');
      if(!this.cloudWs)this.connectCloudWebSocket();
      return {success:true};
    }finally{this.recoveryRunning=false;}
  }
  static state = 'PENDING_ACTIVATION'; // 'ACTIVE' | 'PENDING_ACTIVATION' | 'LOCKED_BY_ADMIN' | 'EXPIRED' | 'HWID_MISMATCH' | 'CLOCK_TAMPERED'
  static licenseData = null;
  static lockReason = '';
  static lockMessage = '';
  static cloudWs = null;
  static cloudUrl = process.env.SOFTECH_CLOUD_URL || 'https://softech-game-club.vercel.app';
  static cloudWsUrl = process.env.SOFTECH_CLOUD_WS || 'wss://softech-game-club.vercel.app/cloud-ws';
  static clientBroadcaster = null; // WebSocket broadcast handler to NetCafeClients
  static sessionDropper = null; // SessionScheduler hook
  static lastVerifiedCloudTimestamp = 0;
  static checkIntervalTimer = null;
  static activationRequestInFlight = false;
  static lastActivationAttempt = null;
  static pendingClubName = 'Yangi Game Club';

  /**
   * 1. Litsenziya tizimini initsializatsiya qilish (Server ishga tushganda chaqiriladi)
   */
  static init({ clientCount = null, clientBroadcaster = null, sessionDropper = null, onLicenseActivated = null, validateBinding = null, onVerified = null, installation = null } = {}) {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    this.clientCount = clientCount;
    this.clientBroadcaster = clientBroadcaster;
    this.sessionDropper = sessionDropper;
    this.onLicenseActivated = onLicenseActivated;
    this.validateBinding = validateBinding;
    this.onVerified = onVerified;

    const configFile = path.resolve(__dirname, '../../config.json');
    let config;
    try { config = readServerConfig(configFile); }
    catch(error) {
      if(error.code!=='INVALID_SERVER_CONFIG')throw error;
      recoverServerConfig(configFile);
      config = readServerConfig(configFile);
    }
    try { this.cloudUrl = resolveCloudUrl(config); }
    catch { throw configError(configFile); }
    this.cloudWsUrl = process.env.SOFTECH_CLOUD_WS || (new URL(this.cloudUrl).hostname.endsWith('.vercel.app') ? null : this.cloudUrl.replace(/^http/, 'ws') + '/cloud-ws');
    if (this.state === 'CONFIG_ERROR') { this.lockReason = ''; this.lockMessage = ''; }

    console.log(`🌐 [Anti-Piracy] Markaziy Cloud URL: ${this.cloudUrl}`);
    console.log('🔒 [Anti-Piracy] Softech HWID & Kill-Switch xavfsizlik dvigateli yuklanmoqda...');
    this.installation=installation;
    this.knownInstallation=HwidService.hasBinding() || Number(config.clubId)>1;
    this.restoreIdentity();
    console.log('[License] HWID:',HwidService.getHardwareFingerprint());

    // Agar server yangi bo'lsa (PENDING_ACTIVATION), darhol Super Adminga Telegram so'rov yuborish
    if (this.state === 'PENDING_ACTIVATION') {
      this.requestActivation('Yangi Game Club');
      if (!this.approvalPollTimer) {
        this.approvalPollTimer = setInterval(() => {
          this.checkApprovalStatus();
        }, 5000);
      }
    }

    // Bulut bilan doimiy WebSocket va Kill-Switch aloqasini o'rnatish
    if(!this.requiresDeviceCheck())this.connectCloudWebSocket();
    this.cloudSyncTimer ??= setInterval(() => this.checkApprovalStatus(), 5000);

    // Har 60 soniyada litsenziya va vaqt holatini tekshiruvchi davriy monitoring
    if (!this.checkIntervalTimer) {
      this.checkIntervalTimer = setInterval(() => {
        this.periodicLicenseCheck();
      }, 60000);
    }
  }

  static waitForMachine(reason) {
    // This is a local identification problem, not a cloud revocation. In
    // particular, never overwrite a persisted admin suspension on a bad boot.
    this.state=reason==='HWID_MISMATCH'?'HWID_MISMATCH':'DEVICE_CHECK';
    this.lockReason=reason;
    this.lockMessage=reason==='HWID_MISMATCH'
      ? 'Avvalgi litsenziya ushbu qurilmada tasdiqlanmadi. Avval ishlatilgan tarmoq adapterini tekshiring.'
      : 'Windows qurilma ma’lumotlari kutilmoqda. Tekshiruv avtomatik takrorlanadi.';
    this.deviceRetryMs=Math.min(60000,(this.deviceRetryMs||2500)*2);
    this.nextDeviceCheck=Date.now()+this.deviceRetryMs;
    return false;
  }

  static restoreIdentity(hardware){
    if(HwidService.getHardwareFingerprint()==='HWID-UNAVAILABLE')
      return this.waitForMachine(HwidService.hasBinding() && HwidService.getKey() ? 'HWID_MISMATCH' : 'DEVICE_CHECK');
    const known=this.installation || HwidService.savedIdentity();
    if(fs.existsSync(LICENSE_FILE)){
      // A second activation on Wi-Fi may have left another club's file on
      // disk. Never select that ID for polling. The local row is a lookup
      // hint only, and recovery still needs matching hardware and a signed grant.
      const cached=known && this.getSignedLicense()?.payload;
      if(!known || (cached && cached.hardwareFingerprint===known.hwid && Number(cached.clubId)===Number(known.clubId)))
        return this.loadAndVerifyLocalLicense(false,hardware);
    }
    if(known || this.knownInstallation || fs.existsSync(LOCK_FILE)){
      if(known && !HwidService.selectExisting({clubId:known.clubId,hardwareFingerprint:known.hwid},hardware))
        return this.waitForMachine('HWID_MISMATCH');
      this.state='LICENSE_RECOVERY';
      this.lockReason='LICENSE_RECOVERY';
      this.lockMessage='Mavjud klub litsenziyasi bulutdan qayta tekshirilmoqda. Internet aloqasini tekshiring.';
      return false;
    }
    return this.loadAndVerifyLocalLicense();
  }

  static requiresDeviceCheck(){
    return this.state==='HWID_MISMATCH'||this.state==='DEVICE_CHECK';
  }

  static async requestActivation(clubName = 'Softech Game Club') {
    if(this.requiresDeviceCheck() || this.state==='LICENSE_RECOVERY' || this.lockReason==='OFFLINE_LEASE_EXPIRED' ||
       (!this.licenseData && (this.installation || this.knownInstallation || fs.existsSync(LICENSE_FILE))) ||
       this.state==='CONFIG_ERROR' || HwidService.getHardwareFingerprint()==='HWID-UNAVAILABLE')
      return {success:false,error:this.lockMessage};
    if (this.activationRequestInFlight) return { success: false, error: 'Aktivatsiya so‘rovi yuborilmoqda. Biroz kuting.' };
    this.pendingClubName = clubName;
    this.lastActivationAttempt = Date.now();
    this.activationRequestInFlight = true;
    const hwid = HwidService.getHardwareFingerprint();
    const url = `${this.cloudUrl}/api/telemetry/activation-request`;
    try {
      console.log(`📡 [Activation] Bulutga faollashtirish so'rovi yuborilmoqda: ${url}`);
      const { response: res, data } = await requestCloudJson(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clubName,
          requestRenewal: ['LOCKED_BY_ADMIN','EXPIRED'].includes(this.state),
          hardwareFingerprint: hwid,
          totalPcs: this.licenseData?.maxPcs || this.clientCount?.() || undefined,
          serverVersion: installedVersion()
        })
      });
      if (!res.ok || !data.success) throw new Error(data.error || 'Bulut litsenziya so\'rovini qabul qilmadi.');
      this.lastApprovalError = null;
      this.lastApprovalStatus = data.status || 'PENDING';
      console.log('✅ [Activation] So\'rov muvaffaqiyatli yuborildi:', data.message || data);

      if (!this.approvalPollTimer) {
        this.approvalPollTimer = setInterval(() => {
          this.checkApprovalStatus();
        }, 4000);
      }

      return data;
    } catch (err) {
      console.warn('⚠️ [Activation] Bulutga so\'rov yuborishda xatolik:', err.message);
      this.lastApprovalError = err.message;
      return { success: false, error: err.message };
    } finally { this.activationRequestInFlight = false; }
  }

  static async activateWithKey(licenseKey) {
    if(this.requiresDeviceCheck() || this.state==='LICENSE_RECOVERY' || this.state==='CONFIG_ERROR' ||
       HwidService.getHardwareFingerprint()==='HWID-UNAVAILABLE')return {success:false,error:this.lockMessage};
    if (!licenseKey || !licenseKey.trim()) {
      return { success: false, error: "Litsenziya kaliti kiritilishi shart." };
    }
    const hwid = HwidService.getHardwareFingerprint();
    const url = `${this.cloudUrl}/api/telemetry/activate-by-key`;

    try {
      console.log(`📡 [Activation] Bulutdan kalit bilan faollashtirish: ${url}`);
      const { response: res, data } = await requestCloudJson(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          licenseKey: licenseKey.trim(),
          hardwareFingerprint: hwid,
          totalPcs: this.licenseData?.maxPcs || this.clientCount?.() || undefined,
          serverVersion: installedVersion()
        })
      });

      if (!res.ok || !data.success) {
        return { success: false, error: data.error || "Faollashtirib bo'lmadi" };
      }

      this.saveSignedLicense(data.signedLicense);
      const verified = this.state === 'ACTIVE';
      if (verified && this.approvalPollTimer) {
        clearInterval(this.approvalPollTimer);
        this.approvalPollTimer = null;
      }

      return {
        success: verified,
        message: verified ? "Litsenziya muvaffaqiyatli faollashtirildi!" : "Litsenziyani tasdiqlashda xatolik yuz berdi.",
        club: data.club
      };
    } catch (err) {
      console.warn('⚠️ [Activation] Kalit orqali faollashtirishda xatolik:', err.message);
      return { success: false, error: "Bulut serveriga ulanishda xatolik: " + err.message };
    }
  }

  static checkApprovalStatus(force=false) {
    if (this.approvalCheckPromise) return this.approvalCheckPromise;
    if(this.requiresDeviceCheck() && !force && Date.now()<this.nextDeviceCheck)return Promise.resolve(false);
    this.approvalCheckPromise = this.recheckIdentityAndApproval().finally(() => { this.approvalCheckPromise = null; });
    return this.approvalCheckPromise;
  }

  static async recheckIdentityAndApproval(){
    if(this.requiresDeviceCheck()){
      // Re-enumerate outside the event loop. A cloud block received while
      // the inventory was loading must still win over a local recovery.
      const generation=this.lockGeneration;
      const hardware=(this.installation || fs.existsSync(LICENSE_FILE)) ? await HwidService.retryHardware() : undefined;
      if(generation!==this.lockGeneration || !this.requiresDeviceCheck())return false;
      const restored=this.restoreIdentity(hardware);
      if(this.requiresDeviceCheck())return false;
      this.deviceRetryMs=0;
      // init() skipped cloud sync when Windows had not supplied the identity.
      // A later online save sees ACTIVE and would otherwise skip this hook.
      if(restored && this.isOperational())this.onLicenseActivated?.(this.licenseData);
      if(!this.cloudWs)this.connectCloudWebSocket();
    }
    return this.fetchApprovalStatus();
  }

  static async fetchApprovalStatus() {
    this.approvalCheckInFlight = true;
    const generation=this.lockGeneration;
    try {
      const hwid = HwidService.getHardwareFingerprint();
      const { response: res, data } = await requestCloudJson(this.cloudUrl + '/api/telemetry/activation-status?hwid=' + encodeURIComponent(hwid));
      if (!res.ok) throw new Error(data.error || 'Bulut javobida xatolik.');
      if (!['APPROVED', 'PENDING', 'NONE', 'REJECTED'].includes(data.status)) throw new Error('Bulut aktivatsiya holatini qaytarmadi.');
      this.lastApprovalStatus = data.status;
      this.lastApprovalError = null;
      if (generation!==this.lockGeneration) return false;
      if (data.status === 'APPROVED') {
        this.saveSignedLicense(data.signedLicense);
        if (this.approvalPollTimer) { clearInterval(this.approvalPollTimer); this.approvalPollTimer = null; }
        return this.isOperational();
      } else if (data.status === 'NONE' && this.licenseData) {
        this.enforceLockdown('CLUB_REMOVED', 'Klub markaziy tizimdan o‘chirilgan.');
      } else if (data.status === 'NONE' && this.state === 'PENDING_ACTIVATION' &&
                 !this.activationRequestInFlight &&
                 (this.lastActivationAttempt === null || Date.now() - this.lastActivationAttempt >= ACTIVATION_RETRY_MS)) {
        // Only retry unregistered installations. PENDING requests and known bans stay untouched.
        await this.requestActivation(this.pendingClubName);
      } else if (data.status === 'REJECTED') {
        // Older clouds use the same rejection for expiry and a ban. Keep
        // access locked but only settle sessions on an explicit admin ban.
        const reason=['REMOTE_BLOCKED','LICENSE_EXPIRED'].includes(data.code) ? data.code : 'LICENSE_REJECTED';
        if (this.state !== 'LOCKED_BY_ADMIN' || this.lockReason!==reason)
          this.enforceLockdown(reason, data.reason);
        else this.lockMessage = data.reason || 'So\'rov rad etildi.';
      }
    } catch (error) {
      this.lastApprovalError = error.message;
      console.warn('[License] Bulut tekshiruvi:', error.message);
    } finally { this.approvalCheckInFlight = false; }
  }

  /**
   * 2. Mahalliy imzolangan litsenziyani yuklash va HWID ga mosligini tekshirish
   */
  static loadAndVerifyLocalLicense(online=false,hardware) {
    if (!fs.existsSync(LICENSE_FILE)) {
      console.warn('⚠️ [Anti-Piracy] Litsenziya fayli topilmadi. Holat: PENDING_ACTIVATION');
      this.state = 'PENDING_ACTIVATION';
      this.lockReason = '';
      this.lockMessage = "Ushbu server faollashtirilmagan. Super Admindan litsenziya so'rovi tasdiqlanishi kutilmoqda.";
      return false;
    }

    try {
      const raw = fs.readFileSync(LICENSE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      const { signature } = parsed;
      let payload = parsed.payload;

      // 1. Imzoni tekshirish (HMAC-SHA256)
      const expectedSignature = crypto.createHmac('sha256', CLOUD_MASTER_KEY)
        .update(JSON.stringify(payload))
        .digest('hex');

      if (signature !== expectedSignature) {
        console.error('❌ [Anti-Piracy] Qalbaki yoki o\'zgartirilgan litsenziya imzosi aniqlandi!');
        this.enforceLockdown('INVALID_SIGNATURE', 'Litsenziya imzosi haqiqiy emas! Dastur nusxalangan bo\'lishi mumkin.');
        return false;
      }

      // 2. Hardware Binding tekshiruvi (HWID solishtirish)
      if(!payload.hardwareFingerprint || payload.hardwareFingerprint.includes('UNKNOWN') ||
          !HwidService.selectExisting(payload,hardware))return this.waitForMachine('HWID_MISMATCH');

      if(!Number.isSafeInteger(Number(payload.clubId)) || Number(payload.clubId)<=0)throw Error('Invalid club');
      this.validateBinding?.(payload,online);
      if(payload.status!=='ACTIVE') {
        this.enforceLockdown('LOCKED_BY_ADMIN',payload.lockMessage||'Klub faol emas.'); return false;
      }
      if (!online) payload = localLicenseTerms(payload);
      this.licenseData=payload;
      // 3. Muddatni tekshirish
      const expiresAt = new Date(payload.expiresAt).getTime();
      if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) {
        console.warn('⚠️ [Anti-Piracy] Litsenziya muddati tugagan!');
        this.enforceLockdown('LICENSE_EXPIRED', 'Softech obuna muddati tugadi. Xizmatni davom ettirish uchun ta\'minotchi bilan bog\'laning: +998 95 222 06 44, +998 99 563 45 16');
        this.state = 'EXPIRED';
        return false;
      }

      if (fs.existsSync(LOCK_FILE)) {
        const lock = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
        if (lockApplies(payload, lock)) {
          // v1.3.22 persisted adapter mismatches. Once this device matches,
          // only fresh cloud approval may remove the old lock.
          if(lock.reason==='HWID_MISMATCH'){
            this.state='LICENSE_RECOVERY';
            this.lockReason='LICENSE_RECOVERY';
            this.lockMessage='Qurilma tanildi. Avvalgi klubni tasdiqlash uchun kassada internetni tekshiring.';
            return false;
          }
          this.state = 'LOCKED_BY_ADMIN';
          this.lockReason = lock.reason;
          this.lockMessage = lock.message;
          return false;
        }
      }
      // Muvaffaqiyatli
      this.licenseData = payload;
      this.state = 'ACTIVE';
      this.lockReason = '';
      this.lockMessage = '';
      this.lastVerifiedCloudTimestamp = Date.parse(payload.verifiedAt);
      if (!Number.isFinite(this.lastVerifiedCloudTimestamp)||this.lastVerifiedCloudTimestamp<=0||this.lastVerifiedCloudTimestamp>Date.now()+300000) {
        this.enforceLockdown('VERIFICATION_REQUIRED', 'Litsenziyani internet orqali qayta tasdiqlang.'); return false;
      }
      if (!this.verifyClockIntegrity()) return false;
      this.onVerified?.(payload,online);
      try {HwidService.rememberVerified(payload);}
      catch(error){console.warn('[License] Machine binding was not saved:',error.code||'WRITE_FAILED');}

      console.log(`✅ [Anti-Piracy] Litsenziya tasdiqlandi: "${payload.clubName || 'Klub'}" (Amal qilish muddati: ${new Date(payload.expiresAt).toLocaleDateString()})`);
      return true;
    } catch (err) {
      this.state='LOCKED_BY_ADMIN';
      this.lockReason='LICENSE_SYNC_ERROR';
      this.lockMessage='Litsenziya, klub bog‘lanishi yoki lokal baza tekshiruvdan o‘tmadi.';
      console.error('[License]',err.code||this.lockReason);
      return false;
    }
  }

  /**
   * 3. Soat tamg'asini tekshirish (Anti-Tamper Monotonic Clock Guard)
   * Club egasi 72 soatlik oflayn muddatni aldash uchun Windows soatini orqaga sursa darhol aniqlaydi!
   */
  static verifyClockIntegrity() {
    const now = Date.now();

    if (fs.existsSync(CLOCK_GUARD_FILE)) {
      try {
        const raw = fs.readFileSync(CLOCK_GUARD_FILE, 'utf8');
        const [lastTsStr, hmacStr] = raw.split(':');
        const lastTs = parseInt(lastTsStr, 10);

        // HMAC tekshirish
        const expectedHmac = crypto.createHmac('sha256', CLOUD_MASTER_KEY).update(lastTsStr).digest('hex').slice(0, 16);
        if (hmacStr === expectedHmac) {
          // Agar hozirgi vaqt oxirgi saqlangan vaqtdan 5 daqiqadan ko'proq orqada bo'lsa -> Rollback aniqlandi!
          if (now < lastTs - 300000) {
            console.error(`🚨 [Anti-Piracy] TIZIM SOATI ORQAGA SURILGAN! Joriy: ${new Date(now).toISOString()}, Oxirgi: ${new Date(lastTs).toISOString()}`);
            this.enforceLockdown('CLOCK_ROLLBACK', 'Tizim vaqti manipulyatsiyasi aniqlandi (Clock Rollback). Litsenziya xavfsizlik yuzasidan to\'xtatildi.');
            this.state = 'CLOCK_TAMPERED';
            return false;
          }
        }
      } catch (err) {}
    }

    // 72 soatlik oflayn muddatni tekshirish
    if (this.lastVerifiedCloudTimestamp > 0 && !hasPerpetualLicense(this.licenseData)) {
      const offlineElapsed = now - this.lastVerifiedCloudTimestamp;
      if (offlineElapsed > MAX_OFFLINE_LEASE_MS) {
        console.error(`🚨 [Anti-Piracy] 72 soatlik oflayn muddat tugadi! Oxirgi cloud tasdiq: ${new Date(this.lastVerifiedCloudTimestamp).toISOString()}`);
        this.enforceLockdown('OFFLINE_LEASE_EXPIRED', '72 soatdan ortiq vaqt bulut bilan aloqa bo\'lmadi. Litsenziyani yangilash uchun internetni yoqing.');
        this.state = 'EXPIRED';
        return false;
      }
    }

    this.recordClockState();
    return true;
  }

  static recordClockState() {
    try {
      const now = Date.now().toString();
      const hmac = crypto.createHmac('sha256', CLOUD_MASTER_KEY).update(now).digest('hex').slice(0, 16);
      writeDurableFile(CLOCK_GUARD_FILE, `${now}:${hmac}`);
    } catch (err) {}
  }

  /**
   * 4. Bulut bilan doimiy WebSocket ulanish (Real-Time Kill-Switch Kanali)
   */
  static connectCloudWebSocket() {
    if (!this.cloudWsUrl) return;
    try {
      const currentHwid = HwidService.getHardwareFingerprint();
      const clubId = this.licenseData?.clubId || 1;
      const wsUrl = `${this.cloudWsUrl}?hwid=${encodeURIComponent(currentHwid)}&clubId=${clubId}`;

      console.log(`📡 [Anti-Piracy] Bulut bilan WebSocket ochilmoqda: ${wsUrl}`);
      this.cloudWs = new WebSocket(wsUrl);

      this.cloudWs.on('open', () => {
        console.log('⚡ [Anti-Piracy] Softech Cloud WebSocket kanali faol (Kill-Switch Tayyor).');
        // Identifikatsiya yuborish
        this.cloudWs.send(JSON.stringify({
          type: 'SERVER_HELLO',
          clubId,
          hwid: currentHwid,
          version: '1.0.1',
          uptime: os.uptime()
        }));
      });

      this.cloudWs.on('message', (data) => {
        try {
          const msg = JSON.parse(data.toString());
          this.handleCloudMessage(msg);
        } catch (err) {
          console.warn('⚠️ [Anti-Piracy] Noto\'g\'ri cloud xabari:', err.message);
        }
      });

      this.cloudWs.on('close', () => {
        // 10 soniyadan so'ng qayta ulanish
        setTimeout(() => this.connectCloudWebSocket(), 10000);
      });

      this.cloudWs.on('error', () => {
        // Jim qayta ulanish
      });
    } catch (err) {
      setTimeout(() => this.connectCloudWebSocket(), 15000);
    }
  }

  /**
   * 5. Bulutdan kelgan buyruqlarni qayta ishlash
   */
  static handleCloudMessage(msg) {
    if (!msg || !msg.type) return;

    console.log(`📩 [Anti-Piracy] Bulutdan buyruq keldi: [${msg.type}]`);

    // A) DARHOL BLOKLASH (REMOTE EMERGENCY KILL-SWITCH)
    if (msg.type === 'EMERGENCY_LOCKDOWN' || msg.type === 'LOCK_CLUB_LICENSE') {
      const reason = msg.reason || 'PAYMENT_OVERDUE';
      const text = msg.message || "DIQQAT: Dastur litsenziyasi to'xtatildi. Qayta faollashtirish uchun ta'minotchi bilan bog'laning: +998 95 222 06 44, +998 99 563 45 16";
      this.enforceLockdown(reason, text);
      return;
    }

    // B) LITSENZIYANI FOLLASHTIRISH / YANGILASH (Super Admin Tasdiqlaganda)
    if (msg.type === 'LICENSE_ISSUED' || msg.type === 'ACTIVATION_APPROVED') {
      if (msg.signedLicense) {
        // A delayed websocket notification cannot override a later block.
        void this.checkApprovalStatus();
        console.log('🎉 [Anti-Piracy] Server muvaffaqiyatli faollashtirildi!');
      }
      return;
    }

    // C) TIZIMLI HEARTBEAT TASDIQI
    if (msg.type === 'HEARTBEAT_ACK') {
      // A transport acknowledgement is not a signed license renewal.
      this.checkApprovalStatus();
    }
  }

  /**
   * 6. REMOTE KILL-SWITCH IJROSI (Majburiy to'xtatish va barcha mijozlarni qulflash)
   */
  static lockGeneration=0;
  static enforceLockdown(reason, message) {
    this.lockGeneration++;
    this.state = 'LOCKED_BY_ADMIN';
    this.lockReason = reason || 'PAYMENT_OVERDUE';
    this.lockMessage = message || "DIQQAT: Dastur litsenziyasi to'xtatildi. Qayta faollashtirish uchun ta'minotchi bilan bog'laning: +998 95 222 06 44, +998 99 563 45 16";
    // Storage failure must not abort the timer callback or prevent the in-memory
    // block from being enforced. Keep any existing persisted lock intact.
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      writeDurableJson(LOCK_FILE, {reason:this.lockReason,message:this.lockMessage});
    } catch(error) { console.error('[License] Lock persistence failed:', error.code || 'WRITE_FAILED'); }

    console.error('================================================================');
    console.error(`🚫 [Anti-Piracy] EMERGENCY KILL-SWITCH FAOL! Sabab: ${this.lockReason}`);
    console.error(`📢 Xabar: ${this.lockMessage}`);
    console.error('================================================================');

    // 1. Faol seanslarni to'xtatish
    if (this.sessionDropper && typeof this.sessionDropper === 'function') {
      try {
        this.sessionDropper();
      } catch (err) {
        console.warn('⚠️ Seanslarni to\'xtatishda ogohlantirish:', err.message);
      }
    }

    // 2. Barcha NetCafeClient larni to'liq qulflash (Broadcasting to workstations)
    this.broadcastLockdownToWorkstations();
  }

  /**
   * Barcha ulangan NetCafeClient ishchi stansiyalariga bloklash buyrug'ini yuborish
   */
  static broadcastLockdownToWorkstations() {
    if (!this.clientBroadcaster || typeof this.clientBroadcaster !== 'function') return;

    const lockdownPayload = {
      type: 'EMERGENCY_LOCKDOWN',
      event: 'EMERGENCY_LOCKDOWN',
      reason: this.lockReason,
      message: this.lockMessage || "DIQQAT: Dastur litsenziyasi to'xtatildi. Qayta faollashtirish uchun ta'minotchi bilan bog'laning: +998 95 222 06 44, +998 99 563 45 16",
      supportPhone: '+998 95 222 06 44, +998 99 563 45 16',
      timestamp: Date.now()
    };

    try {
      this.clientBroadcaster(lockdownPayload);
      console.log('📡 [Anti-Piracy] Barcha mijoz kompyuterlariga EMERGENCY_LOCKDOWN yuborildi.');
    } catch (err) {
      console.warn('Mijozlarga xabar yuborishda xatolik:', err.message);
    }
  }

  /**
   * 7. Imzolangan litsenziyani saqlash
   */
  static saveSignedLicense(signedLicenseObj,approval) {
    const payload = signedLicenseObj?.payload;
    if (!payload || typeof signedLicenseObj.signature !== 'string') throw new Error('Bulut imzolangan litsenziyani qaytarmadi.');
    const signature = crypto.createHmac('sha256', CLOUD_MASTER_KEY).update(JSON.stringify(payload)).digest('hex');
    if (signature !== signedLicenseObj.signature) throw new Error('Litsenziya imzosi mos emas. SOFTECH_CLOUD_KEY sozlamalarini tekshiring.');
    if (!payload.hardwareFingerprint || payload.hardwareFingerprint==='HWID-UNAVAILABLE' ||
        payload.hardwareFingerprint !== (approval===adminRecovery?this.installation.hwid:HwidService.getHardwareFingerprint())) throw new Error('Litsenziya boshqa kompyuter uchun.');
    if (payload.status !== 'ACTIVE' || !Number.isFinite(Date.parse(payload.expiresAt)) || Date.parse(payload.expiresAt) <= Date.now()) throw new Error('Litsenziya faol emas yoki muddati tugagan.');
    if (!Number.isInteger(Number(payload.clubId)) || Number(payload.clubId) <= 0) throw new Error('Klub ID noto\'g\'ri.');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const configFile = path.resolve(__dirname, '../../config.json');
    const config = readServerConfig(configFile);
    const verified=Date.parse(payload.verifiedAt);
    if (!Number.isFinite(verified) || verified<Date.now()-MAX_OFFLINE_LEASE_MS ||
        verified>Date.now()+300000 || verified<this.lastVerifiedCloudTimestamp)
      throw Error('Litsenziya tasdig‘i eskirgan yoki soat noto‘g‘ri.');
    // The distributed config uses 1 even before the first activation. A
    // verified local identity and any persistent staff/binding rows take priority.
    if ((config.clubId && Number(config.clubId)!==1 && Number(config.clubId)!==Number(payload.clubId)) ||
        (this.installation && (Number(this.installation.clubId)!==Number(payload.clubId) || this.installation.hwid!==payload.hardwareFingerprint)) ||
        (this.licenseData && Number(this.licenseData.clubId)!==Number(payload.clubId)))
      throw Error('Klub ID mos kelmadi. Mavjud bog‘lanish saqlandi.');
    if(HwidService.hasBinding() && !HwidService.matchesLicense(payload))
      throw Error('Saqlangan qurilma yoki klub raqami mos kelmadi.');
    this.validateBinding?.(payload,true);
    if(approval===adminRecovery){
      if(!this.canRecoverCashier())throw Error('Kassa holati o‘zgardi.');
      HwidService.rememberVerified(payload);
    }
    const changedClub = config.clubId !== payload.clubId;
    // A late device recovery may have already started sync before config.json
    // catches up with the signed local club. Updating that file isn't a second activation.
    const wasActive = this.state === 'ACTIVE' && Number(this.licenseData?.clubId)===Number(payload.clubId);
    config.clubId = payload.clubId;
    config.cloudUrl = this.cloudUrl;
    // Keep a separately persisted copy for recovery; do not copy corrupt input.
    if(changedClub || !wasActive || !fs.existsSync(configFile+'.last-good') ||
       readServerConfig(configFile).cloudUrl!==this.cloudUrl) {
      writeDurableJson(configFile + '.last-good', config);
      writeDurableJson(configFile, config);
    }
    writeDurableJson(LICENSE_FILE, signedLicenseObj);
    fs.rmSync(LOCK_FILE, { force: true });
    if(!this.loadAndVerifyLocalLicense(true)) throw Error(this.lockMessage||'Litsenziya tekshiruvdan o‘tmadi.');
    if (!wasActive) this.onLicenseActivated?.(payload);
  }

  /**
   * 8. Davriy litsenziya tekshiruvi (Har 1 daqiqada)
   */
  static periodicLicenseCheck() {
    this.checkApprovalStatus();
    if (this.state === 'LOCKED_BY_ADMIN' || this.requiresDeviceCheck() || this.state==='LICENSE_RECOVERY') {
      // Qulflangan holatda mijozlarga qulfni eslatib turish
      this.broadcastLockdownToWorkstations();
      return;
    }

    this.verifyClockIntegrity();

    if (this.licenseData && this.licenseData.expiresAt) {
      if (Date.now() > new Date(this.licenseData.expiresAt).getTime()) {
        this.enforceLockdown('LICENSE_EXPIRED', 'Litsenziya muddati tugadi.');
      }
    }
  }

  /**
   * 9. Litsenziya holatini tekshirish guard (API & DB operatsiyalari uchun)
   */
  static isOperational() {
    return this.state === 'ACTIVE' && Date.parse(this.licenseData?.expiresAt)>Date.now() &&
      Number.isFinite(this.lastVerifiedCloudTimestamp) && this.lastVerifiedCloudTimestamp>0 &&
      this.lastVerifiedCloudTimestamp<=Date.now()+300000 &&
      (hasPerpetualLicense(this.licenseData) || Date.now()-this.lastVerifiedCloudTimestamp<=MAX_OFFLINE_LEASE_MS);
  }

  static hasBusinessAccess() {
    const plan=this.licenseData?.subscriptionPlan;
    return plan==null || plan==='TRIAL' || plan==='BUSINESS';
  }

  static getSignedLicense() {
    try { return JSON.parse(fs.readFileSync(LICENSE_FILE,'utf8')); } catch { return null; }
  }

  static getStatusReport() {
    return {
      activationStatus: this.lastApprovalStatus || null,
      activationError: this.lastApprovalError || null,
      serverVersion: installedVersion(),
      deviceCheck: this.requiresDeviceCheck()?HwidService.deviceReport():null,
      cloudUrl: this.cloudUrl,
      state: this.state,
      isOperational: this.isOperational(),
      subscriptionPlan: this.licenseData?.subscriptionPlan || null,
      unlimitedOffline: this.isOperational() && hasPerpetualLicense(this.licenseData),
      hwid: this.requiresDeviceCheck() ? (this.installation?.hwid || null) : HwidService.getHardwareFingerprint(),
      clubName: this.licenseData?.clubName || 'Noma\'lum',
      clubId: this.licenseData?.clubId || null,
      expiresAt: this.licenseData?.expiresAt || null,
      lockReason: this.lockReason,
      lockMessage: this.lockMessage,
      supportPhone: '+998 95 222 06 44, +998 99 563 45 16',
      lastVerifiedCloud: this.lastVerifiedCloudTimestamp ? new Date(this.lastVerifiedCloudTimestamp).toISOString() : null
    };
  }
}
