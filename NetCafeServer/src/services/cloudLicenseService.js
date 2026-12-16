import { commandResults, applyCloudCommands } from './cloudCommands.js';
import { cloudFetch } from './cloudIpv4.js';
import { ServerUpdater } from './updater.js';
import { runRemoteMaintenance } from './remoteMaintenance.js';
import { applyManagerAccount, getManagerRevision, applyAdministratorAccount, getAdministratorRevision } from './localOwnerSetup.js';
import { createStaffAccountSync } from './staffAccountSync.js';
import { BarLedgerService } from './barLedgerService.js';
/**
 * Softech Game Club Management System — Supabase-Driven Cloud Licensing & Kill-Switch
 * Location: NetCafeServer/src/services/cloudLicenseService.js
 * 
 * Provides serverless, real-time central licensing and remote Kill-Switch engine
 * using Supabase Realtime (PostgreSQL replication over WebSocket).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { ClientManager } from './clientManager.js';
import { snapshot } from './databaseBackup.js';
import { inspectClub } from './clubRecovery.js';
import { LicenseManager } from './licenseManager.js';
import { db } from '../db.js';
import { readServerConfig } from './serverConfig.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CONFIG_FILE = path.resolve(__dirname, '../../config.json');

export class CloudLicenseService {
  static supabase = null;
  static clubId = null;
  static supabaseUrl = '';
  static supabaseAnonKey = '';
  
  static isBlockedState = false;
  static status = 'ACTIVE';
  static lockReason = '';
  static lockMessage = "Dastur litsenziyasi to'xtatilgan. Bog'lanish: +998 95 222 06 44, +998 99 563 45 16";
  static supportPhone = '+998 95 222 06 44, +998 99 563 45 16';

  static heartbeatTimer = null;
  static clubRealtimeChannel = null;
  static commandsRealtimeChannel = null;
  static isInitialized = false;

  /**
   * 1. Konfiguratsiyani o'qish (config.json yoki process.env)
   */
  static loadConfig() {
    let config = {};
    if (fs.existsSync(CONFIG_FILE)) {
      try {
        config = readServerConfig(CONFIG_FILE);
      } catch (err) {
        console.warn('⚠️ [CloudLicense] config.json o\'qishda xatolik:', err.message);
      }
    }

    this.supabaseUrl = process.env.SUPABASE_URL || config.supabaseUrl || 'https://xyzcompany.supabase.co';
    this.supabaseAnonKey = process.env.SUPABASE_ANON_KEY || config.supabaseAnonKey || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.mock_key_softech_2026';
    this.clubId = Number(LicenseManager.licenseData?.clubId || config.clubId || 0);

    return {
      supabaseUrl: this.supabaseUrl,
      supabaseAnonKey: this.supabaseAnonKey,
      clubId: this.clubId
    };
  }

  /**
   * 2. Supabase Realtime dvigatelini ishga tushirish
   */
  static async init() {
    if (this.isInitialized) return;
    this.loadConfig();
    if (!this.clubId || !LicenseManager.licenseData) return;

    console.log('================================================================');
    console.log('⚡ [Supabase-License] Bulut Litsenziya va Kill-Switch servisi yuklanmoqda...');
    console.log(`🏢 Klub ID: #${this.clubId}`);
    console.log(`🌐 Supabase URL: ${this.supabaseUrl}`);
    console.log('================================================================');

    // Agar URL mock bo'lsa yoki haqiqiy bo'lmasa, serverni to'xtatmasdan ogohlantirish beramiz
    const isMock = !this.supabaseUrl || this.supabaseUrl.includes('xyzcompany');

    try {
      this.supabase = createClient(this.supabaseUrl, this.supabaseAnonKey, {
        realtime: {
          params: {
            eventsPerSecond: 10
          }
        }
      });

      if (!isMock) {
        // 1. Initial State Fetch
        await this.fetchInitialClubState();

        // 2. Realtime Obunalar (PostgreSQL UPDATE & INSERT)
        this.subscribeToRealtimeEvents();
      } else {
        console.log('ℹ️ [Supabase-License] Mock Supabase URL aniqlandi. Realtime sinov rejimida ishlaydi.');
      }
    } catch (err) {
      console.warn('⚠️ [Supabase-License] Supabase ulanishida ogohlantirish:', err.message);
    }

    // 3. Davriy Heartbeat (Har 30 soniyada)
    this.startHeartbeatSync(30000);
    this.isInitialized = true;
  }

  /**
   * 3. Boshlang'ich holatni Supabase dan tekshirish
   */
  static async fetchInitialClubState() {
    if (!this.supabase) return;

    try {
      const { data, error } = await this.supabase
        .from('clubs')
        .select('*')
        .eq('id', this.clubId)
        .single();

      if (error) {
        console.warn(`⚠️ [Supabase-License] Klub holatini o'qishda xatolik (#${this.clubId}):`, error.message);
        return;
      }

      if (data) {
        console.log(`✅ [Supabase-License] Klub holati: [${data.status}] (Nomi: ${data.name || 'Game Club'})`);
        if (data.status === 'BLOCKED' || data.status === 'SUSPENDED') {
          this.executeLockdown('REMOTE_BLOCKED', data.block_reason || "Dastur litsenziyasi to'xtatilgan. Bog'lanish: +998 95 222 06 44, +998 99 563 45 16");
        } else if (data.status === 'ACTIVE') {
          this.liftLockdown();
        }
      }
    } catch (err) {
      console.warn('⚠️ [Supabase-License] Dastlabki tekshiruvda xatolik:', err.message);
    }
  }

  /**
   * 4. Realtime Obuna (Postgres UPDATE & INSERT tinglovchisi)
   */
  static subscribeToRealtimeEvents() {
    if (!this.supabase) return;

    // A) clubs jadvalidagi UPDATE hodisalari (id = eq.clubId)
    this.clubRealtimeChannel = this.supabase
      .channel(`club-license-channel-${this.clubId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'clubs',
          filter: `id=eq.${this.clubId}`
        },
        (payload) => {
          console.log(`⚡ [Supabase-Realtime] clubs jadvalidan o'zgarish keldi:`, payload.new?.status);
          this.handleClubRowUpdate(payload.new);
        }
      )
      .subscribe((status) => {
        console.log(`📡 [Supabase-Realtime] Club channel holati: ${status}`);
      });

    // Command rows are consumed only through the signed heartbeat protocol.
  }

  /**
   * 5. clubs qatori yangilanganda reaksiya
   */
  static handleClubRowUpdate(clubRow) {
    if (Number(clubRow?.id)!==this.clubId) return;

    const newStatus = (clubRow.status || '').toUpperCase();
    const reason = clubRow.block_reason || clubRow.lock_reason || "Dastur litsenziyasi to'xtatilgan. Bog'lanish: +998 95 222 06 44, +998 99 563 45 16";

    if (newStatus === 'BLOCKED' || newStatus === 'SUSPENDED') {
      this.executeLockdown('BLOCKED_BY_SUPERADMIN', reason);
    } else if (newStatus === 'ACTIVE') {
      this.liftLockdown();
    }
  }

  /**
   * 6. remote_commands jadvalidan buyruq kelganda
   */
  static confirmApproval(payload) {
    if(!LicenseManager.isOperational() || payload!==LicenseManager.licenseData)return;
    const blocked=this.isBlocked();
    this.isBlockedState=false; this.status='ACTIVE'; this.lockReason=''; this.lockMessage='';
    if(blocked)ClientManager.broadcast('LOCKDOWN_LIFTED',{status:'ACTIVE',timestamp:Date.now()});
  }

  static executeLockdown(reasonCode, customMessage) {
    if(this.isBlocked() && this.lockReason===reasonCode)return;
    this.isBlockedState = true;
    this.status = 'BLOCKED';
    this.lockReason = reasonCode || 'LICENSE_SUSPENDED';
    this.lockMessage = customMessage || "Dastur litsenziyasi to'xtatilgan. Bog'lanish: +998 95 222 06 44, +998 99 563 45 16";

    console.error('================================================================');
    console.error(`🚨 [CloudLicense] SHOSHILINCH KILL-SWITCH ISHGA TUSHDI!`);
    console.error(`⚠️ Sabab: ${this.lockReason}`);
    console.error(`📢 Xabar: ${this.lockMessage}`);
    console.error('================================================================');

    // 2. Barcha mijoz kompyuterlariga SUPER_ADMIN_LOCKDOWN yuborish
    try {
      const payload = {
        type: 'SUPER_ADMIN_LOCKDOWN',
        event: 'SUPER_ADMIN_LOCKDOWN',
        reason: this.lockReason,
        message: this.lockMessage,
        contactPhone: this.supportPhone,
        supportPhone: this.supportPhone,
        timestamp: Date.now()
      };

      ClientManager.broadcast('SUPER_ADMIN_LOCKDOWN', payload);
      ClientManager.broadcast('FORCE_CLIENT_LOCKDOWN', payload);
      ClientManager.broadcast('EMERGENCY_LOCKDOWN', payload);
      console.log('📡 [CloudLicense] Barcha mijoz kompyuterlariga SUPER_ADMIN_LOCKDOWN tarqatildi.');
    } catch (err) {
      console.warn('⚠️ Mijozlarga lockdown xabarini yuborishda xatolik:', err.message);
    }

    // 3. LicenseManager bilan sinxronizatsiya
    try {
      LicenseManager.enforceLockdown('LOCKED_BY_ADMIN', this.lockMessage);
    } catch (err) {}
  }

  /**
   * 8. Blokdan chiqarish (Qulfdan chiqarish)
   */
  static liftLockdown() {
    // Realtime ACTIVE alone is neither a signed renewal nor a clock check.
    void LicenseManager.checkApprovalStatus();
  }

  /**
   * 9. Heartbeat Sync (Har 30 soniyada Supabase ga telemetriya jo'natish)
   */
  static startHeartbeatSync(intervalMs = 30000) {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);

    // Dastlabki birinchi chaqiriq
    this.sendHeartbeat().catch(() => {});
    this.syncStaffAccounts();

    this.heartbeatTimer = setInterval(async () => {
      await Promise.allSettled([this.sendHeartbeat(), this.syncStaffAccounts()]);
    }, intervalMs);
  }

  static syncStaffAccounts() {
    this.staffSync ??= createStaffAccountSync({ db, getLicense: () => LicenseManager.licenseData,
      getSignedLicense: () => LicenseManager.getSignedLicense(), getCloudUrl: () => LicenseManager.cloudUrl });
    return this.staffSync();
  }

  static async recover(command,phase) {
    const fail=message=>({ready:false,message});
    const license=LicenseManager;
    if(command.action==='LOCK_CLUB_LICENSE'){
      const locked=!license.isOperational() && ['REMOTE_BLOCKED','LOCKED_BY_ADMIN'].includes(license.lockReason);
      return {ready:locked,message:locked?'Server blokni tasdiqladi.':'Blok tasdiqlanmadi. Joriy holatni tekshiring.'};
    }
    const config=readServerConfig(CONFIG_FILE);
    if(Number(config.clubId)!==command.clubId || (process.env.CLUB_ID && Number(process.env.CLUB_ID)!==command.clubId))
      return fail('Server sozlamasi va klub raqami mos emas.');
    const previous=inspectClub(db,license,{blocked:this.isBlocked(),deep:true});
    // Only a known, additive setup migration can justify automatic restart.
    // Integrity failures, unknown schema changes and a missing DB need review.
    if(previous.issues.some(issue=>/Migratsiya|SQLite/.test(issue))){
      if(command.action!=='RECOVER_CLUB' || previous.issues.some(issue=>!/^Migratsiya kerak \(club_setup_(drafts|receipts)\)$/.test(issue)))
        return fail(previous.issues.join('. '));
      if(ServerUpdater.getActiveSessionsCount()!==0)return fail('Faol seans mavjud. Seanslar tugagach tiklashni takrorlang.');
      if(!['ACTIVE','TRIAL'].includes(command.cloudStatus)||!(await license.checkApprovalStatus())||this.isBlocked())
        return fail('Qayta ishga tushirish uchun bulut tasdig‘i olinmadi.');
      snapshot(path.resolve(__dirname,'../../netcafe.db'),'setup');
      return {restartRequired:true};
    }
    if(command.action!=='DIAGNOSE_SERVER'){
      if(!['ACTIVE','TRIAL'].includes(command.cloudStatus))return fail('Klub faol emas. Superadmin litsenziyani tekshirsin.');
      await phase('RECOVERING','Imzolangan litsenziya va xodimlar sinxronlanmoqda.');
      // Recovery never sets a cloud status or extends a subscription. Re-read
      // the authoritative state after delivery, including any later ban.
      if(Date.now()>=command.validUntil || !await license.checkApprovalStatus())
        return fail(license.lockMessage||'Bulut litsenziyani tasdiqlamadi.');
      if(command.action==='RECOVER_CLUB' && !(await this.syncStaffAccounts()).success)
        return fail('Xodimlar holati bulutda tasdiqlanmadi.');
    }
    if(command.action==='DIAGNOSE_SERVER' && previous.issues.length)return fail(previous.issues.join('. '));
    if(!license.loadAndVerifyLocalLicense() || this.isBlocked())return fail(license.lockMessage||'Litsenziya bloklangan.');
    const report=inspectClub(db,license,{blocked:this.isBlocked(),deep:true});
    if(Date.parse(command.cloudExpiry)!==Date.parse(report.expiresAt))return fail('Bulutdagi obuna o‘zgardi. Qayta tekshiring.');
    if(!report.ready)return fail(report.issues.join('. '));
    if(command.action==='RECOVER_CLUB')
      db.prepare('UPDATE installation_binding SET requested_at=NULL WHERE local_id=1 AND cloud_id=? AND requested_at<=?').run(command.clubId,command.issuedAt);
    return {ready:true,message:'Server, litsenziya va kassa tekshirildi. '+(previous.issues.length?'Oldingi holat — '+previous.issues.join(', '):'Muammo topilmadi.')};
  }

  static async sendHeartbeat() {
    if(this.heartbeatInFlight || !LicenseManager.licenseData) return;
    this.heartbeatInFlight=true;
    try {
      const report=BarLedgerService.getDailyFinancialReport({clubId:1});
      // pc_number=0 is a legacy/layout placeholder, not a billable or manageable kiosk.
      // Keep the cloud inventory identical to GET /api/computers and local statistics.
      const pcs=db.prepare("SELECT c.*,s.ends_at FROM computers c LEFT JOIN sessions s ON s.id=c.current_session_id WHERE c.club_id=1 AND c.pc_number>0").all();
      const health=inspectClub(db,LicenseManager,{blocked:this.isBlocked()});
      health.latest=ServerUpdater.state.latestManifest?.version;
      health.requestedAt=db.prepare('SELECT requested_at FROM installation_binding WHERE local_id=1').get()?.requested_at;
      health.activeSessions=db.prepare("SELECT count(*) n FROM sessions WHERE club_id=1 AND status='ACTIVE'").get().n;
      if(LicenseManager.lastApprovalError)health.issues.push('Bulut litsenziyasini tekshirib bo‘lmadi');
      if(ServerUpdater.state.error)health.issues.push(/TIMEOUT|TIMEDOUT/i.test(ServerUpdater.state.error)?'Yangilanish manbasi javob bermadi (TIMEOUT)':'Yangilanish xatosi');
      const payload={health,commandResults:commandResults(db,{currentVersion:ServerUpdater.currentVersion,clubId:this.clubId,cashierReady:()=>health.ready}),administratorRevision:getAdministratorRevision(db,LicenseManager.licenseData.clubId),managerRevision:getManagerRevision(db,LicenseManager.licenseData.clubId),clubId:LicenseManager.licenseData.clubId,signedLicense:LicenseManager.getSignedLicense(),
        appVersion:JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../package.json'),'utf8')).version,
        reportDate:report.from,todayRevenue:report.summary.salesRevenue,barRevenue:report.summary.barRevenue,
        totalSessionsCount:db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE club_id=1 AND date(started_at,'localtime')=?").get(report.from).n,
        onlinePcsCount:pcs.filter(p=>ClientManager.isConnected(p.id)).length,
        occupiedPcsCount:pcs.filter(p=>p.current_session_id).length,
        workstations:pcs.map(p=>({pc:p.pc_number,status:p.current_session_id?'OCCUPIED':ClientManager.isConnected(p.id)?'AVAILABLE':'OFFLINE',
          zone:p.zone,minutesLeft:p.ends_at?Math.max(0,Math.ceil((Date.parse(p.ends_at)-Date.now())/60000)):0,
          clientVersion:p.agent_version||null,updateStatus:p.update_status||'IDLE',updateTargetVersion:p.update_target_version||null,
          updateCommandId:p.update_command_id||null,updateError:p.update_error||null,updateReceiptId:p.update_receipt_id||null,
          updateObservedAt:p.update_observed_at||null}))};
      const response=await cloudFetch(LicenseManager.cloudUrl+'/api/telemetry/heartbeat',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});
      if(!response.ok)throw new Error('HTTP '+response.status);
      const result=await response.json();
      if(Number(result.clubId)!==Number(this.clubId))return;
      if(['BLOCKED','SUSPENDED','SUSPENDED_PAYMENT','LOCKED_BY_ADMIN'].includes(result.clubStatus)) this.executeLockdown('REMOTE_BLOCKED',result.message);
      this.commandTask ??= applyCloudCommands(db,result.signedCommands,LicenseManager.licenseData,{
        recover:(command,phase)=>this.recover(command,phase),
        notify:async()=>{await new Promise(resolve=>setTimeout(resolve,50));await this.sendHeartbeat();},
        broadcast:message=>ClientManager.broadcast('CLOUD_ANNOUNCEMENT',message),
        updateClients:options=>{
          const target=String(options?.pcNumber||options?.computerId||'').trim();
          const clients=ClientManager.getAllClients().filter(client=>ClientManager.isConnected(client.pcId) && (!target ||
            String(client.pcId)===target || String(client.pcNumber)===target || String(client.name).toUpperCase()===target.toUpperCase()));
          const allowed=new Set(pcs.map(pc=>pc.id));
          return clients.filter(client=>allowed.has(client.pcId) && ClientManager.send(client.pcId,'FORCE_CLIENT_UPDATE',{
            reason:String(options?.reason||'Super Admin buyrug‘i').slice(0,200),commandId:Number(options?.commandId)||null,
            targetVersion:/^\d+\.\d+\.\d+$/.test(String(options?.targetVersion||''))?String(options.targetVersion):null
          })).map(client=>client.pcId);
        },
        hasActiveSessions:()=>Boolean(db.prepare("SELECT id FROM sessions WHERE status='ACTIVE' LIMIT 1").get()),
        maintain:(action,options,callbacks)=>{
          if(process.env.NODE_ENV==='test'||process.platform!=='win32')throw Error('Masofaviy o‘rnatish test/platformada o‘chirilgan.');
          return runRemoteMaintenance(action,options,{...callbacks,updater:ServerUpdater});
        }
      }).catch(error=>console.warn('[Cloud command]',error.message)).finally(()=>{
        this.commandTask=null;
        if(result.signedCommands?.some(c=>['RECOVER_CLUB','SYNC_LICENSE','DIAGNOSE_SERVER','LOCK_CLUB_LICENSE','UNLOCK_CLUB_LICENSE'].includes(c.payload?.action)))
          setTimeout(()=>this.sendHeartbeat(),500).unref();
      });

      // Each account is independent: a manager collision must not prevent cashier delivery.
      for(const [envelope,apply] of [[result.managerAccount,applyManagerAccount],[result.administratorAccount,applyAdministratorAccount]]){
        if(envelope)try{apply(db,envelope,LicenseManager.licenseData);}catch(error){console.warn('[Staff account]',error.message);}
      }
    } catch(error) { console.warn('[Telemetry] Bulutga yuborilmadi:',error.message); }
    finally { this.heartbeatInFlight=false; }
  }

  /**
   * 10. Operational holat tekshiruvi (API lar uchun guard)
   */
  static isOperational() {
    return !this.isBlockedState && this.status === 'ACTIVE';
  }

  static isBlocked() {
    return this.isBlockedState || this.status === 'BLOCKED' || this.status === 'SUSPENDED';
  }

  static getStatus() {
    return this.status;
  }

  static getLockReason() {
    return this.lockReason;
  }

  static getSupportPhone() {
    return this.supportPhone;
  }

  static stop() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.clubRealtimeChannel) {
      this.clubRealtimeChannel.unsubscribe();
      this.clubRealtimeChannel = null;
    }
    if (this.commandsRealtimeChannel) {
      this.commandsRealtimeChannel.unsubscribe();
      this.commandsRealtimeChannel = null;
    }
    this.isInitialized = false;
  }
}
