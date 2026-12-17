import { listBookingRows } from './services/bookingList.js';
import { deliverScreenMessage } from './services/screenMessages.js';
import { sendReservationState } from './services/bookingPresentation.js';
import { localLoginThrottle } from './services/loginThrottle.js';
import { ClubSetupDrafts, evaluateSetupDraft, setupLiveClients } from './services/clubSetup.js';
import { roomTariffState, saveRoomTariffs } from './services/roomTariffs.js';
import { clubSetupContext } from './services/clubSetupContext.js';
import { clubSetupStatus, finalizeClubSetup } from './services/clubSetupFinalize.js';
import { UpdateProbation } from './services/updateProbation.js';
import { stopService } from './services/serviceLifecycle.js';
import { readServerConfig, recoverServerConfig } from './services/serverConfig.js';
import { resolveCloudUrl } from './services/cloudUrl.js';
import { updateCustomerCredentials } from './services/customerCredentials.js';
import { transferSession, previewSessionTransfer } from './services/sessionTransfer.js';
import { extendFrozenPricePlan } from './services/prepaidTransferPlan.js';
import { prepaidQuote, quoteUntilTime, sessionStartTime } from './services/prepaidQuote.js';
import { clientSessionState, sessionGameAmount } from './services/clientSessionState.js';
import { isPostpaidSession } from './services/sessionMode.js';
import { validateSchedule } from './services/tariffValidation.js';
import { getFinancialBreakdown } from './services/financialBreakdown.js';
import { AnalyticsCache } from './services/analyticsCache.js';
import { runMoneyOperation } from './services/moneyOperations.js';
import { hasPerpetualLicense } from './services/offlinePolicy.js';
import { autoWakeComputer } from './services/autoWake.js';
import { normalizeMacAddress } from './services/macAddress.js';
import { MobileAgent } from './services/mobileAgent.js';
import { MobileSnapshotSync } from './services/mobileSnapshotSync.js';
import { OptionalService } from './services/optionalService.js';
import { mobileCloudUser } from './services/mobileCloudSession.js';
import { getSession as mobileStaffSession, destroySession as mobileLogout } from './auth.js';
import { readBookingSettings, saveBookingSettings, createFreeReservation, cancelFreeReservation, expireFreeReservations, confirmBookingCashRefund,reservationAllocation } from './services/bookingFoundation.js';
import {previewGroupStart,startBookingGroup,previewGroupCheckout,checkoutBookingGroup} from './services/bookingGroups.js';
import {bookingFunds,hasBookingFunding,recordSessionPayment} from './services/bookingFunds.js';
import { assertBookingAvailability } from './services/bookingAvailability.js';
import { prepareCashierSession, cashierSessionQuote, startCashierSession } from './services/cashierSessionStart.js';
import { startMemberSession, isMemberSession, isPrepaidMember, extendPrepaidMember, settleMemberUsage, freezePrepaidRates, prepaidRefund } from './services/memberBilling.js';
import { confirmClientBarOrder, payPendingBarOrder } from './services/clientBarOrders.js';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { initDatabase, db, getClubSettings, getZoneTariffs, deleteZoneSafely } from './db.js';
import { ClientManager } from './services/clientManager.js';
import { HeartbeatMonitor } from './services/heartbeatMonitor.js';
import { SessionScheduler } from './services/sessionScheduler.js';
import { ProtocolDispatcher } from './handlers/protocolDispatcher.js';
import {
  hashPassword,
  verifyPassword,
  createSessionToken,
  getSession,
  extractToken,
  hasPermission
} from './auth.js';
import {
  calculateIntervalPrice,
  calculateTimeFromAmount,
  calculateFromDurationHours,
  getActiveRateForMoment,
  requireRateForMoment,
  resolveZoneIdForComputer
} from './services/pricingEngine.js';
import { sendWakeOnLan } from './services/wolService.js';
import { authenticate, getTenantClubId } from './middleware/auth.js';
import { logAuditEvent, getOpenShift, getAuditTrail, formatAuditEntry } from './services/auditService.js';
import { BarLedgerService } from './services/barLedgerService.js';
import { ServerUpdater } from './services/updater.js';
import { checkBinding, reconcileClub, inspectClub } from './services/clubRecovery.js';
import { LicenseManager } from './services/licenseManager.js';
import { HwidService } from './services/hwidService.js';
import { CloudLicenseService } from './services/cloudLicenseService.js';
import {pendingAnnouncements,dismissAnnouncement} from './services/cloudAnnouncements.js';

export { logAuditEvent, getAuditTrail, formatAuditEntry, LicenseManager, HwidService, CloudLicenseService };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../');
const PUBLIC_DIR = path.resolve(__dirname, '../public');

const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 5000;
const updateProbation=new UpdateProbation(path.resolve(__dirname,'..'));
if(updateProbation.pending){
  const file=path.resolve(__dirname,'../config.json');
  let config;try{config=readServerConfig(file);}catch{recoverServerConfig(file);config=readServerConfig(file);}
  resolveCloudUrl(config);
}

// 1. Bazani initsializatsiya qilish
initDatabase();
const setupDrafts = new ClubSetupDrafts(db);
const analyticsCache=new AnalyticsCache(path.join(ROOT_DIR,'netcafe.db'));

// OTA Avtomatik yangilanish tizimi
if(updateProbation.pending)ServerUpdater.init();
else ServerUpdater.startPeriodicChecks();

// Cloud synchronization starts after the local license has been loaded.

// 2. HTTP Server va REST API
const server = http.createServer((req,res)=>{
  try { handleRequest(req,res); }
  catch(error){console.error('[HTTP]',error.message);if(!res.headersSent)sendJson(res,500,{error:'So‘rovni bajarib bo‘lmadi.'});else res.destroy();}
});
function handleRequest(req, res) {
  if(req.method==='POST'&&(req.url||'').split('?')[0]==='/api/internal/service-stop') {
    void stopService(req,res,ServerUpdater,process.env.SOFTECH_SERVICE_CONTROL_SECRET).catch(error=>{
      console.error('[Service stop]',error.message);if(!res.headersSent)sendJson(res,500,{error:'STOP_FAILED'});
    });return;
  }
  if(updateProbation.pending&&(req.method!=='GET'||(req.url||'').split('?')[0]!=='/api/health')) {
    res.writeHead(503,{'Content-Type':'application/json; charset=utf-8','Retry-After':'2'});
    res.end(JSON.stringify({error:'UPDATE_VERIFYING',message:'Yangilanish tekshirilmoqda. Bir oz kuting.'}));return;
  }
  req.res = res; // Body-parser callbacks need the response on Node IncomingMessage.
  const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if(mutating)res.once('finish',()=>{if(res.statusCode>=200 && res.statusCode<300)analyticsCache.invalidate();});
  if (ServerUpdater.applying && mutating) {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '2' });
    res.end(JSON.stringify({ error: 'Server is restarting. Please retry.' }));
    return;
  }
  if (mutating && !req.url.startsWith('/api/updates/')) {
    ServerUpdater.pendingWrites++;
    let done = false;
    const finish = () => { if (!done) { done = true; ServerUpdater.pendingWrites--; } };
    res.once('finish', finish); res.once('close', finish);
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host}`);
  if(mutating && url.pathname!=='/api/sessions/start-preview' && /^\/api\/(sessions\/|bar\/|clients\/topup|shifts\/|bookings)/.test(url.pathname)){
    res.once('finish',()=>{if(res.statusCode<400)mobileSnapshots.requestSoon();});
  }

  // ==========================================================================
  // SAAS ANTI-PIRACY, HWID & LICENSE MANAGEMENT ENDPOINTS
  // ==========================================================================

  // 0. GET /api/health (Cockpit Desktop App Health-Check)
  if (url.pathname === '/api/health' && req.method === 'GET') {
    if(updateProbation.pending){
      try{
        // No business writes or cloud sync during the rollback window.
        db.prepare('SELECT id,username,permissions,password_hash FROM users LIMIT 1').get();
        db.prepare('SELECT id,expires_at,is_active FROM clubs WHERE id=1').get();
        clubSetupStatus(db,1);
        for(const name of ['index.html','setup-gate.js','app.js','licenseGuard.js'])
          if(!fs.statSync(path.join(__dirname,'../public',name)).size)throw Error();
      }catch{return sendJson(res,503,{status:'CASHIER_FILES_OR_SCHEMA_INVALID'});}
    }
    sendJson(res, 200, { status: 'ok', app: 'NetCafeServer', processId:process.pid, version: ServerUpdater.currentVersion, uptime: process.uptime(),updateToken:updateProbation.token,updatePending:updateProbation.pending });
    return;
  }

  // 1. GET /api/license/status (Joriy litsenziya va HWID holati)
  if (url.pathname === '/api/license/status' && req.method === 'GET') {
    // Retrying a repaired settings file must not require reinstalling or resetting data.
    res.setHeader('Cache-Control','no-store');
    if (LicenseManager.state === 'CONFIG_ERROR') initializeLicense();
    const respond = () => {
    const report = LicenseManager.getStatusReport();
    if (CloudLicenseService.isBlocked()) {
      report.state = 'BLOCKED';
      report.isOperational = false;
      report.lockReason = CloudLicenseService.getLockReason();
      report.lockMessage = CloudLicenseService.lockMessage;
    }
    report.cloudStatus = CloudLicenseService.getStatus();
    report.isCloudBlocked = CloudLicenseService.isBlocked();
    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, 200, report);
    };
    if (url.searchParams.get('refresh') === '1' && LicenseManager.state !== 'CONFIG_ERROR') {
      LicenseManager.checkApprovalStatus().then(respond);
    } else respond();
    return;
  }

  if (url.pathname.startsWith('/api/license/') && LicenseManager.state === 'CONFIG_ERROR') {
    return sendJson(res, 503, {success:false,error:LicenseManager.lockMessage});
  }

  // 2. POST /api/license/request-activation (Bulutdan faollashtirish so'rash)
  if (url.pathname === '/api/license/request-activation' && req.method === 'POST') {
    readBody(req, async (body) => {
      const clubName = body.clubName || 'Softech Gaming Club';
      const result = await LicenseManager.requestActivation(clubName);
      sendJson(res, result.success ? 200 : 502, result);
    });
    return;
  }

  // 3. POST /api/license/activate-with-key (Super Admin kaliti bilan darhol faollashtirish)
  if (url.pathname === '/api/license/activate-with-key' && req.method === 'POST') {
    readBody(req, async (body) => {
      const { licenseKey } = body;
      const result = await LicenseManager.activateWithKey(licenseKey);
      sendJson(res, result.success ? 200 : 400, result);
    });
    return;
  }

  // Staff can read a Softech message even while the license is blocked.
  const dismissAnnouncementMatch=url.pathname.match(/^\/api\/cloud-announcements\/(\d+)\/dismiss$/);
  if ((url.pathname==='/api/cloud-announcements' && req.method==='GET') || (dismissAnnouncementMatch && req.method==='POST')) {
    if(!authenticate(req,res,{roles:['superadmin','club_owner','administrator'],allowExpiredClub:true}))return;
    if(req.user.clubId!==1 && req.user.role!=='superadmin'){sendJson(res,403,{error:'Boshqa klub xabari.'});return;}
    const cloudClubId=Number(LicenseManager.licenseData?.clubId);
    res.setHeader('Cache-Control','no-store');
    if(req.method==='GET'){sendJson(res,200,{notices:Number.isSafeInteger(cloudClubId)?pendingAnnouncements(db,cloudClubId):[]});return;}
    const id=Number(dismissAnnouncementMatch[1]);
    const found=Number.isSafeInteger(cloudClubId)&&Number.isSafeInteger(id)&&dismissAnnouncement(db,cloudClubId,id);
    sendJson(res,found?200:404,found?{success:true}:{error:'Xabar topilmadi.'});return;
  }

  // These read-only checks and the support notification grant no business access.
  if(url.pathname==='/api/setup/diagnostics' && ['GET','POST'].includes(req.method)){
    res.setHeader('Cache-Control','no-store');
    if(!authenticate(req,res,{roles:['club_owner','administrator'],allowExpiredClub:true}))return;
    if(req.user.clubId!==1)return sendJson(res,403,{error:'Klub bog‘lanishi mos emas.'});
    if(req.method==='POST'){
      const changes=db.prepare('UPDATE installation_binding SET requested_at=? WHERE local_id=1 AND cloud_id=?').run(Date.now(),Number(LicenseManager.licenseData?.clubId)||0).changes;
      return sendJson(res,changes?202:409,changes?{message:'So‘rov saqlandi. Server ulanganda superadmin panelida ko‘rinadi.'}:{error:'Klub bog‘lanmagan. Texnik yordamga murojaat qiling.'});
    }
    const report=inspectClub(db,LicenseManager,{blocked:CloudLicenseService.isBlocked()});
    if(LicenseManager.lastApprovalError) report.issues.push('Bulutdan tasdiq olinmadi');
    return sendJson(res,200,report);
  }

  // A banned/unactivated installation cannot operate through any business API.
  if (url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/auth/') &&
      !url.pathname.startsWith('/api/updates/') &&
      (CloudLicenseService.isBlocked() || !LicenseManager.isOperational())) {
    sendJson(res, 403, { success: false, error: CloudLicenseService.isBlocked()?CloudLicenseService.lockMessage:LicenseManager.lockMessage || 'Litsenziya faol emas.', code: CloudLicenseService.getLockReason()||LicenseManager.lockReason||LicenseManager.state, lockReason: LicenseManager.lockReason });
    return;
  }

  // First-run state is local and persistent; only unconfigured NEW clubs are gated.
  if(url.pathname==='/api/setup/status'&&req.method==='GET'){
    if(!authenticate(req,res,{roles:['club_owner','administrator']}))return;
    res.setHeader('Cache-Control','no-store');
    try{sendJson(res,200,clubSetupStatus(db,req.user.clubId));}catch(error){sendJson(res,error.statusCode||503,{error:error.message});}return;
  }
  if(url.pathname==='/api/setup/complete'&&req.method==='POST'){
    if(!authenticate(req,res,{roles:['club_owner']}))return;
    const clubId=req.user.clubId;
    readBody(req,body=>{
      if(!authenticate(req,res,{roles:['club_owner']}))return;
      if(!clubId||req.user.clubId!==clubId||!req.user.club||CloudLicenseService.isBlocked()||!LicenseManager.isOperational())return sendJson(res,403,{error:'Klub yoki litsenziya holati o‘zgardi.'});
      try{
        const receipt=finalizeClubSetup(db,clubId,req.user.id,body,{clients:ClientManager.getAllClients(),maxComputers:Number(LicenseManager.licenseData?.maxPcs),heartbeatTimeoutMs:HeartbeatMonitor.TIMEOUT_MS});
        // Delivery is best effort after COMMIT; a lost notification never makes
        // a committed transaction look like a failed configuration.
        try{broadcastAdminUpdate();mobileSnapshots.requestSoon();for(const c of ClientManager.getAllClients())ProtocolDispatcher.syncClientRate(c.pcId,clubId,c.name,{force:true});}catch(error){console.warn('[Setup notification]',error.message);}
        sendJson(res,200,{success:true,receipt});
      }catch(error){if(!error.statusCode)console.error('[Setup completion]',error.message);sendJson(res,error.statusCode||500,{error:error.statusCode?error.message:'Sozlamalar saqlanmadi. Qoralama saqlangan; qayta urinib ko‘ring.'});}
    });return;
  }
  if (['/api/setup/draft','/api/setup/context'].includes(url.pathname)) {
    if(!authenticate(req,res,{roles:['club_owner']}))return;
    const clubId=req.user.clubId;
    if(!Number.isSafeInteger(clubId)||clubId<1||!req.user.club){sendJson(res,403,{error:'Klub aniqlanmadi.'});return;}
    res.setHeader('Cache-Control','no-store');
    if(url.pathname==='/api/setup/context'){
      if(req.method!=='GET'){res.setHeader('Allow','GET');sendJson(res,405,{error:'Faqat o‘qish mumkin.'});return;}
      try{sendJson(res,200,clubSetupContext(db,clubId,{clients:ClientManager.getAllClients(),maxComputers:Number(LicenseManager.licenseData?.maxPcs),heartbeatTimeoutMs:HeartbeatMonitor.TIMEOUT_MS}));}
      catch(error){sendJson(res,error.statusCode||500,{error:error.statusCode?error.message:'Mavjud klub sozlamalarini o‘qib bo‘lmadi.'});}
      return;
    }
    const respond=(body)=>{
      try {
        const state=req.method==='PUT'?setupDrafts.save(clubId,req.user.id,body?.revision,body?.draft,body?.baseFingerprint):setupDrafts.read(clubId);
        const readiness=evaluateSetupDraft(state.draft,{maxComputers:Number(LicenseManager.licenseData?.maxPcs),
          heartbeatTimeoutMs:HeartbeatMonitor.TIMEOUT_MS,liveClients:setupLiveClients(db,clubId,ClientManager.getAllClients())});
        sendJson(res,200,{...state,readiness});
      } catch(error){sendJson(res,error.statusCode||500,{error:error.statusCode?error.message:'Sozlash qoralamasini saqlab bo‘lmadi.'});}
    };
    if(req.method==='GET')respond();
    else if(req.method==='PUT')readBody(req,body=>{
      // Recheck after body arrival: a logout, role change or license block can
      // happen while the request is still being uploaded.
      if(!authenticate(req,res,{roles:['club_owner']}))return;
      if(req.user.clubId!==clubId||CloudLicenseService.isBlocked()||!LicenseManager.isOperational()){
        sendJson(res,403,{error:'Klub yoki litsenziya holati o‘zgardi.'});return;
      }
      respond(body);
    });
    else {res.setHeader('Allow','GET, PUT');sendJson(res,405,{error:'Usul qo‘llab-quvvatlanmaydi.'});}
    return;
  }

  if(mutating&&url.pathname.startsWith('/api/')&&!/^\/api\/(auth|setup|updates|license|cloud-announcements|internal)\//.test(url.pathname)){
    if(!authenticate(req,res))return;
    if(req.user.clubId&&clubSetupStatus(db,req.user.clubId).required){sendJson(res,409,{code:'SETUP_REQUIRED',error:'Menejer avval klub sozlamalarini yakunlashi kerak.'});return;}
  }
  if (url.pathname === '/api/client/bar/catalog' && req.method === 'GET') {
    const items = db.prepare('SELECT id, name, category, sell_price, stock_quantity FROM bar_items WHERE club_id=1 AND is_active=1 AND stock_quantity>0 ORDER BY name').all();
    sendJson(res, 200, { success: true, items }); return;
  }

  // ==========================================================================
  // AUTH & RBAC REST API ENDPOINTS
  // ==========================================================================

  if (url.pathname === '/api/auth/setup') {
    if(req.method==='GET')return sendJson(res,200,{required:!db.prepare("SELECT id FROM users WHERE club_id=1 AND role IN ('club_owner','manager','administrator') LIMIT 1").get(),managedBy:'superadmin'});
    return sendJson(res,403,{error:'Boshlang‘ich xodim login-parolini faqat super admin belgilaydi.'});
  }

  // 1. POST /api/auth/login (Multi-Tenant & SaaS Login)
  if (url.pathname === '/api/auth/login' && req.method === 'POST') {
    readBody(req, async (body) => {
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = body.password;
      if (!username || username.length > 1024 || typeof password !== 'string' || !password || password.length > 1024) {
        sendJson(res, 400, { error: 'Username va parol kiritilishi shart.' });
        return;
      }

      const attempt = localLoginThrottle.take(req.socket.remoteAddress, username);
      if (!attempt.allowed) {
        res.setHeader('Retry-After', String(attempt.retryAfter));
        return sendJson(res, 429, { error: 'Kirishga juda ko‘p urinish bo‘ldi. Biroz kutib, qayta urinib ko‘ring.', retryAfter: attempt.retryAfter });
      }
      let user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
      let passwordMatches = user && verifyPassword(password, user.password_hash);
      let syncResult;
      // Do not wait for a second WAN timeout on a valid local login when
      // the last cloud poll already failed. Unknown credentials still sync.
      const offlineLogin = hasPerpetualLicense(LicenseManager.licenseData) && LicenseManager.lastApprovalError &&
        LicenseManager.isOperational() && !CloudLicenseService.isBlocked();
      if (!passwordMatches || (!offlineLogin && LicenseManager.isOperational() && user?.club_id===1 && ['club_owner','administrator'].includes(user.role))) {
        syncResult = await CloudLicenseService.syncStaffAccounts();
        user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
        passwordMatches = user && verifyPassword(password, user.password_hash);
      }
      if (!passwordMatches) {
        const unavailable = syncResult && !syncResult.success && LicenseManager.licenseData;
        sendJson(res, unavailable ? 503 : 401, { error: unavailable
          ? 'Login tasdiqlanmadi. Bulutdagi yangi akkauntni sinxronlab bo‘lmadi. Internet va klub ulanishini tekshirib, qayta urinib ko‘ring.'
          : 'Noto\'g\'ri login yoki parol.' });
        return;
      }

      if(user.is_active===0) return sendJson(res,403,{code:'ACCOUNT_INACTIVE',error:'Akkaunt faol emas.'});
      // Agar user klubga tegishli bo'lsa (SuperAdmin emas), klub ma'lumotlarini o'qiymiz
      let club = null;
      if (user.club_id) {
        club = db.prepare('SELECT id, name, owner_name, phone, subscription_tier, max_computers, price_per_pc_monthly, is_active, expires_at FROM clubs WHERE id = ?').get(user.club_id);
      }

      const { token, sessionData } = createSessionToken(user, club);

      sendJson(res, 200, {
        success: true,
        token,
        role: sessionData.role,
        club_id: sessionData.clubId,
        club_name: sessionData.clubName,
        permissions: sessionData.permissions,
        user: {
          id: sessionData.userId,
          clubId: sessionData.clubId,
          clubName: sessionData.clubName,
          username: sessionData.username,
          role: sessionData.role,
          phoneNumber: sessionData.phoneNumber,
          balance: sessionData.balance,
          permissions: sessionData.permissions,
        },
        club: club ? {
          id: club.id,
          name: club.name,
          ownerName: club.owner_name,
          subscriptionTier: club.subscription_tier,
          maxComputers: club.max_computers,
          isActive: Boolean(club.is_active),
          expiresAt: club.expires_at,
          isExpired: !club.is_active || new Date(club.expires_at).getTime() < Date.now()
        } : null
      });
    });
    return;
  }

  // 2. GET /api/auth/me — Joriy profil va klub holati
  if (url.pathname === '/api/auth/me' && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;

    sendJson(res, 200, {
      authenticated: true,
      user: {
        id: req.user.id,
        clubId: req.user.clubId,
        clubName: req.user.club?.name || null,
        username: req.user.username,
        role: req.user.role,
        phoneNumber: req.user.phoneNumber,
        balance: req.user.balance,
        permissions: req.user.permissions,
      },
      club: req.user.club ? {
        id: req.user.club.id,
        name: req.user.club.name,
        ownerName: req.user.club.owner_name,
        phone: req.user.club.phone,
        subscriptionTier: req.user.club.subscription_tier,
        maxComputers: req.user.club.max_computers,
        pricePerPcMonthly: req.user.club.price_per_pc_monthly,
        isActive: Boolean(req.user.club.is_active),
        expiresAt: req.user.club.expires_at,
        isExpired: !req.user.club.is_active || new Date(req.user.club.expires_at).getTime() < Date.now()
      } : null
    });
    return;
  }

  // 2b. GET /api/saas/stats (Faqat Super Admin uchun: barcha klublar soni, jami kompyuterlar, umumiy oylik tushum)
  if (url.pathname === '/api/saas/stats' && req.method === 'GET') {
    if (!authenticate(req, res, { roles: ['superadmin'] })) return;

    try {
      const clubsCountRow = db.prepare('SELECT COUNT(*) as count FROM clubs').get();
      const activeClubsRow = db.prepare("SELECT COUNT(*) as count FROM clubs WHERE is_active = 1 AND datetime(expires_at) > datetime('now')").get();
      
      const totalComputersRow = db.prepare('SELECT COUNT(*) as count FROM computers WHERE pc_number > 0').get();
      const activeSessionsRow = db.prepare("SELECT COUNT(*) as count FROM sessions WHERE status = 'ACTIVE'").get();

      // SaaS obuna hisob-kitobi: har bir klubning max_computers * price_per_pc_monthly
      const subscriptionRevRow = db.prepare(`
        SELECT COALESCE(SUM(max_computers * price_per_pc_monthly), 0) as monthly_revenue
        FROM clubs
        WHERE is_active = 1
      `).get();

      // Barcha klublar ro'yxati
      const allClubs = db.prepare(`
        SELECT 
          c.*,
          (SELECT COUNT(*) FROM computers WHERE club_id = c.id AND pc_number > 0) as actual_computers,
          (SELECT COUNT(*) FROM sessions WHERE club_id = c.id AND status = 'ACTIVE') as active_sessions,
          (SELECT COUNT(*) FROM users WHERE club_id = c.id) as total_users
        FROM clubs c
        ORDER BY c.id ASC
      `).all();

      const formattedClubs = allClubs.map(c => ({
        id: c.id,
        name: c.name,
        ownerName: c.owner_name,
        phone: c.phone,
        subscriptionTier: c.subscription_tier,
        maxComputers: c.max_computers,
        actualComputers: c.actual_computers,
        activeSessions: c.active_sessions,
        totalUsers: c.total_users,
        pricePerPcMonthly: c.price_per_pc_monthly,
        monthlyTotalRevenue: c.max_computers * c.price_per_pc_monthly,
        isActive: Boolean(c.is_active),
        expiresAt: c.expires_at,
        isExpired: !c.is_active || new Date(c.expires_at).getTime() < Date.now(),
        createdAt: c.created_at
      }));

      sendJson(res, 200, {
        success: true,
        stats: {
          totalClubs: Number(clubsCountRow.count || 0),
          activeClubs: Number(activeClubsRow.count || 0),
          totalComputers: Number(totalComputersRow.count || 0),
          activeSessions: Number(activeSessionsRow.count || 0),
          monthlyEstimatedRevenue: Number(subscriptionRevRow.monthly_revenue || 0),
        },
        clubs: formattedClubs
      });
    } catch (err) {
      sendJson(res, 500, { error: 'SaaS statistikani olishda xatolik: ' + err.message });
    }
    return;
  }

  // 3. GET /api/admin/users — Xodimlar va foydalanuvchilar ro'yxati (SuperAdmin yoki Club Owner/Admin)
  if (url.pathname === '/api/admin/users' && req.method === 'GET') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'] })) return;

    const clubId = getTenantClubId(req);
    let users;
    if (clubId === null) {
      users = db.prepare('SELECT id, club_id, username, role, phone_number, balance, permissions, created_at FROM users ORDER BY id ASC').all();
    } else {
      users = db.prepare('SELECT id, club_id, username, role, phone_number, balance, permissions, created_at FROM users WHERE club_id = ? ORDER BY id ASC').all(clubId);
    }

    const formatted = users.map((u) => {
      let perms = [];
      try {
        perms = typeof u.permissions === 'string' ? JSON.parse(u.permissions) : u.permissions;
      } catch {
        perms = [];
      }
      return {
        id: u.id,
        clubId: u.club_id,
        username: u.username,
        role: u.role,
        phoneNumber: u.phone_number || null,
        balance: Number(u.balance || 0),
        permissions: perms,
        createdAt: u.created_at,
      };
    });

    sendJson(res, 200, formatted);
    return;
  }

  // 4. POST /api/admin/users — Yangi xodim yoki mijoz qo'shish (SuperAdmin yoki Club Owner)
  if (url.pathname === '/api/admin/users' && req.method === 'POST') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'] })) return;

    readBody(req, (body) => {
      const { username, password, role = 'administrator', phoneNumber = null, balance = 0.0, permissions, targetClubId } = body;

      if (!username || !password) {
        sendJson(res, 400, { error: 'Username va parol kiritilishi shart.' });
        return;
      }

      const allowedRoles = ['superadmin', 'club_owner', 'administrator', 'client'];
      if (!allowedRoles.includes(role)) {
        sendJson(res, 400, { error: 'Noto\'g\'ri rol (club_owner, administrator yoki client bo\'lishi shart).' });
        return;
      }

      if (role === 'superadmin' && req.user.role !== 'superadmin') {
        sendJson(res, 403, { error: 'Super Admin hisobini faqat mavjud Super Admin yarata oladi.' });
        return;
      }

      const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
      if (existing) {
        sendJson(res, 400, { error: 'Bunday username bilan foydalanuvchi allaqachon mavjud.' });
        return;
      }

      // Club ID aniqlash
      let effectiveClubId = req.user.clubId;
      if (req.user.role === 'superadmin') {
        effectiveClubId = role === 'superadmin' ? null : (targetClubId || 1);
      }

      // Default ruxsatlar
      let permsArray = permissions;
      if (!Array.isArray(permsArray)) {
        permsArray = (role === 'superadmin' || role === 'club_owner') ? ['*'] : (
          role === 'client' ? ['bookings:create', 'profile:view'] : [
            'session:manage',  // Seans ochish/yopish/vaqt qo'shish
            'message:send',    // Ekranga xabar yuborish
            'customers:view',  // Mijozlarni ko'rish
          ]
        );
      }

      const pwdHash = hashPassword(password);
      const result = db.prepare(`
        INSERT INTO users (club_id, username, password_hash, role, phone_number, balance, permissions)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(effectiveClubId, username, pwdHash, role, phoneNumber, balance, JSON.stringify(permsArray));

      const newId = Number(result.lastInsertRowid);
      sendJson(res, 201, {
        success: true,
        user: {
          id: newId,
          clubId: effectiveClubId,
          username,
          role,
          phoneNumber,
          balance: Number(balance || 0),
          permissions: permsArray,
        },
      });
    });
    return;
  }

  // 5. PUT /api/admin/users/:id/permissions — Ruxsatlarni yangilash
  if (url.pathname.startsWith('/api/admin/users/') && url.pathname.endsWith('/permissions') && req.method === 'PUT') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'] })) return;

    const segments = url.pathname.split('/');
    const targetUserId = parseInt(segments[4], 10);

    if (!targetUserId) {
      sendJson(res, 400, { error: 'Noto\'g\'ri foydalanuvchi ID.' });
      return;
    }

    readBody(req, (body) => {
      const { permissions } = body;
      if (!Array.isArray(permissions)) {
        sendJson(res, 400, { error: 'Permissions massiv bo\'lishi kerak.' });
        return;
      }

      const target=req.user.role==='superadmin'?db.prepare('SELECT id,role FROM users WHERE id=?').get(targetUserId):db.prepare('SELECT id,role FROM users WHERE id=? AND club_id=?').get(targetUserId,req.user.clubId);
      if(!target)return sendJson(res,404,{error:'Xodim topilmadi.'});
      if(target.role==='superadmin' && req.user.role!=='superadmin')return sendJson(res,403,{error:'Ruxsat yo‘q.'});
      if(permissions.some(p=>typeof p!=='string'||p.length>80))return sendJson(res,400,{error:'Ruxsatlar yaroqsiz.'});
      db.prepare('UPDATE users SET permissions=? WHERE id=?').run(JSON.stringify(permissions),targetUserId);

      sendJson(res, 200, { success: true, userId: targetUserId, permissions });
    });
    return;
  }

  // 5b. DELETE /api/admin/users/:id — Xodimni o'chirish
  if (url.pathname.startsWith('/api/admin/users/') && !url.pathname.endsWith('/permissions') && req.method === 'DELETE') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'] })) return;

    const segments = url.pathname.split('/');
    const targetUserId = parseInt(segments[4], 10);

    if (targetUserId === req.user.id) {
      sendJson(res, 400, { error: 'O\'z hisobingizni o\'chirib bo\'lmaydi.' });
      return;
    }

    try {
      const user = req.user.role === 'superadmin'
        ? db.prepare('SELECT id, club_id, username, role FROM users WHERE id = ?').get(targetUserId)
        : db.prepare('SELECT id, club_id, username, role FROM users WHERE id = ? AND club_id = ?').get(targetUserId, req.user.clubId);

      if (!user) {
        sendJson(res, 404, { error: 'Foydalanuvchi topilmadi.' });
        return;
      }

      // Foreign key cheklovlarini buzmaslik uchun bog'liq yozuvlarni xavfsiz ajratish
      db.prepare('UPDATE transactions SET created_by = NULL WHERE created_by = ? OR created_by = ?').run(String(targetUserId), user.username);
      db.prepare('UPDATE sessions SET user_id = NULL WHERE user_id = ?').run(targetUserId);

      if (req.user.role === 'superadmin') {
        db.prepare('DELETE FROM users WHERE id = ?').run(targetUserId);
      } else {
        db.prepare('DELETE FROM users WHERE id = ? AND club_id = ?').run(targetUserId, req.user.clubId);
      }
      sendJson(res, 200, { success: true, deletedId: targetUserId });
    } catch (err) {
      console.error('Foydalanuvchini o\'chirishda xatolik:', err);
      sendJson(res, 400, { error: 'O\'chirishda xatolik: ' + err.message });
    }
    return;
  }

  // 6. POST /api/admin/computers & /api/computers — Yangi kompyuter qo'shish (Max PC obuna cheklovi tekshiruvi bilan)
  if ((url.pathname === '/api/admin/computers' || url.pathname === '/api/computers') && req.method === 'POST') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'], permission: 'layout:manage' })) return;

    readBody(req, (body) => {
      let { pcNumber, name, ipAddress, macAddress, zone, targetClubId, x, y, zoneId } = body;
      const effectiveClubId = req.user.role === 'superadmin' ? (targetClubId || 1) : req.user.clubId;

      // Obunadagi max_computers cheklovini tekshirish
      const club = db.prepare('SELECT max_computers FROM clubs WHERE id = ?').get(effectiveClubId);
      const currentPcCount = db.prepare('SELECT COUNT(*) as count FROM computers WHERE club_id = ? AND pc_number > 0').get(effectiveClubId);

      if (club && currentPcCount && currentPcCount.count >= club.max_computers) {
        sendJson(res, 400, {
          error: `Obuna limiti tugadi! Sizning tarifingizda maksimal ${club.max_computers} ta kompyuter ruxsat etilgan. Limitni oshirish uchun tarifni yangilang.`,
          code: 'MAX_COMPUTERS_EXCEEDED',
          maxComputers: club.max_computers,
          currentCount: currentPcCount.count
        });
        return;
      }

      if (!pcNumber && name) {
        const match = String(name).match(/(\d+)$/);
        if (match) pcNumber = parseInt(match[1], 10);
      }
      if (!pcNumber) {
        const maxPc = db.prepare('SELECT MAX(pc_number) as maxNum FROM computers WHERE club_id = ? AND pc_number > 0').get(effectiveClubId);
        pcNumber = (maxPc?.maxNum || 0) + 1;
      }
      pcNumber = parseInt(pcNumber, 10);
      name = name || `PC-${String(pcNumber).padStart(2, '0')}`;
      ipAddress = ipAddress || `192.168.1.${100 + pcNumber}`;
      const validZone = ['STANDARD', 'VIP', 'PLAYSTATION'].includes(zone) ? zone : 'STANDARD';
      let cleanMac;
      try { cleanMac = normalizeMacAddress(macAddress); }
      catch (error) { sendJson(res, 400, { error: error.message }); return; }
      const id = `pc_${effectiveClubId}_${pcNumber}`;
      const validZoneId = (zoneId && typeof zoneId === 'number') ? zoneId : null;

      try {
        db.prepare(`
          INSERT INTO computers (id, club_id, pc_number, name, ip_address, mac_address, zone, status)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'OFFLINE')
        `).run(id, effectiveClubId, pcNumber, name, ipAddress, cleanMac, validZone);

        const col = (pcNumber - 1) % 5;
        const row = Math.floor((pcNumber - 1) / 5);
        const posX = (x !== undefined && x !== null) ? Number(x) : (60 + col * 120);
        const posY = (y !== undefined && y !== null) ? Number(y) : (100 + row * 110);
        db.prepare(`
          INSERT OR REPLACE INTO grid_layout (club_id, computer_id, grid_x, grid_y, x, y, rotation, zone_id, is_visible)
          VALUES (?, ?, ?, ?, ?, ?, 0, ?, 1)
        `).run(effectiveClubId, pcNumber, col, row, posX, posY, validZoneId);

        broadcastAdminUpdate();
        sendJson(res, 201, {
          success: true,
          computer: {
            id,
            clubId: effectiveClubId,
            pcNumber,
            name,
            ipAddress,
            macAddress: cleanMac,
            zone: validZone,
            x: posX,
            y: posY,
            rotation: 0,
            zoneId: validZoneId,
            status: 'OFFLINE',
            is_online: 0,
            isOnline: false,
            lastHeartbeat: null
          }
        });
      } catch (err) {
        sendJson(res, 400, { error: 'Kompyuter qo\'shishda xatolik: ' + err.message });
      }
    });
    return;
  }

  // 6b. PUT /api/admin/computers/:id — Kompyuter ma'lumotlarini (nom, IP, MAC, Zona) yangilash
  if (url.pathname.startsWith('/api/admin/computers/') && req.method === 'PUT') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'], permission: 'layout:manage' })) return;

    const segments = url.pathname.split('/');
    const targetId = segments[4];
    const clubId = getTenantClubId(req);

    readBody(req, (body) => {
      const { name, ipAddress, macAddress, zone, zoneId, zone_id } = body;
      const validZone = ['STANDARD', 'VIP', 'PLAYSTATION'].includes(zone) ? zone : 'STANDARD';
      let cleanMac;
      try { cleanMac = normalizeMacAddress(macAddress); }
      catch (error) { sendJson(res, 400, { error: error.message }); return; }
      const cleanName = name !== undefined ? name : null;
      const cleanIp = ipAddress !== undefined ? ipAddress : null;
      const targetZoneId = (zoneId !== undefined ? zoneId : zone_id) ?? null;

      try {
        if (clubId === null) {
          db.prepare(`
            UPDATE computers 
            SET name = COALESCE(?, name),
                ip_address = COALESCE(?, ip_address),
                mac_address = COALESCE(?, mac_address),
                zone = ?,
                zone_id = COALESCE(?, zone_id)
            WHERE id = ?
          `).run(cleanName, cleanIp, cleanMac, validZone, targetZoneId, targetId);
        } else {
          db.prepare(`
            UPDATE computers 
            SET name = COALESCE(?, name),
                ip_address = COALESCE(?, ip_address),
                mac_address = COALESCE(?, mac_address),
                zone = ?,
                zone_id = COALESCE(?, zone_id)
            WHERE id = ? AND club_id = ?
          `).run(cleanName, cleanIp, cleanMac, validZone, targetZoneId, targetId, clubId);
        }
        broadcastAdminUpdate();
        sendJson(res, 200, {
          success: true,
          computer: { id: targetId, name: cleanName, ipAddress: cleanIp, macAddress: cleanMac, zone: validZone, zoneId: targetZoneId }
        });
      } catch (err) {
        sendJson(res, 400, { error: 'Kompyuterni yangilashda xatolik: ' + err.message });
      }
    });
    return;
  }

  // 7. DELETE /api/admin/computers/:id & /api/computers/:id — Kompyuterni o'chirish (Foreign Key xavfsiz va tranzaksiya bilan)
  if (((url.pathname.startsWith('/api/admin/computers/') || url.pathname.startsWith('/api/computers/')) && !url.pathname.includes('/power')) && req.method === 'DELETE') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'], permission: 'layout:manage' })) return;

    const segments = url.pathname.split('/');
    const targetParam = decodeURIComponent(segments.pop());
    const clubId = getTenantClubId(req);

    try {
      let pc = clubId === null 
        ? db.prepare('SELECT id, pc_number, club_id, name FROM computers WHERE id = ? OR pc_number = ?').get(targetParam, targetParam)
        : db.prepare('SELECT id, pc_number, club_id, name FROM computers WHERE (id = ? OR pc_number = ?) AND club_id = ?').get(targetParam, targetParam, clubId);

      if (!pc) {
        // Agar ID 'pc_new_...' yoki 'pc_1_2' bo'lsa, uning oxiridagi raqam orqali ham izlab ko'ramiz
        const match = targetParam.match(/(\d+)$/);
        if (match) {
          const trailingNum = parseInt(match[1], 10);
          pc = clubId === null
            ? db.prepare('SELECT id, pc_number, club_id, name FROM computers WHERE pc_number = ?').get(trailingNum)
            : db.prepare('SELECT id, pc_number, club_id, name FROM computers WHERE pc_number = ? AND club_id = ?').get(trailingNum, clubId);
        }
      }

      if (!pc) {
        if (targetParam.startsWith('pc_new_')) {
          sendJson(res, 200, { success: true, deletedId: targetParam, message: 'Qoralama stol o\'chirildi.' });
          return;
        }
        sendJson(res, 404, { error: 'Kompyuter topilmadi.' });
        return;
      }

      // 1. Faol seans tekshiruvi: Agar kompyuterda ayni paytda o'yin sessiyasi ketayotgan bo'lsa, o'chirish taqiqlanadi
      const activeSession = db.prepare(`
        SELECT id FROM sessions 
        WHERE computer_id = ? AND status = 'ACTIVE'
      `).get(pc.id);

      if (activeSession) {
        sendJson(res, 400, { 
          error: `"${pc.name}" kompyuterida ayni paytda faol seans ketmoqda! Avval kassadan seansni to'xtating yoki yakunlang.` 
        });
        return;
      }

      // 2. Tranzaksiya ichida xavfsiz tozalash va o'chirish (Foreign Key yaxlitligi va kassa hisobotlarini saqlash)
      db.exec('BEGIN TRANSACTION;');
      try {
        const archiveId = `archived_${pc.club_id}`;
        const existingArchive = db.prepare('SELECT id FROM computers WHERE id = ?').get(archiveId);
        if (!existingArchive) {
          db.prepare(`
            INSERT OR IGNORE INTO computers (id, club_id, pc_number, name, ip_address, status, zone)
            VALUES (?, ?, 0, '[Arxiv PC]', '127.0.0.1', 'OFFLINE', 'STANDARD')
          `).run(archiveId, pc.club_id);
        }

        // O'tmishdagi sessiyalarni [Arxiv PC] ga o'tkazish (moliyaviy hisobot va kassa jurnali 100% to'liq saqlanadi)
        db.prepare(`
          UPDATE sessions 
          SET computer_id = ? 
          WHERE computer_id = ?
        `).run(archiveId, pc.id);

        // 3. Bronlar (Bookings) jadvalidagi bog'liqlikni yangilash
        db.prepare(`
          UPDATE bookings 
          SET computer_id = 0 
          WHERE computer_id = ? AND club_id = ?
        `).run(pc.pc_number, pc.club_id);

        // 4. Xarita sxemasidan (grid_layout) o'chirish
        db.prepare('DELETE FROM grid_layout WHERE computer_id = ? AND club_id = ?').run(pc.pc_number, pc.club_id);

        // 5. Kompyuterni computers jadvalidan butunlay o'chirish
        db.prepare('DELETE FROM computers WHERE id = ?').run(pc.id);

        db.exec('COMMIT;');
      } catch (txErr) {
        try { db.exec('ROLLBACK;'); } catch (_) {}
        throw txErr;
      }

      broadcastAdminUpdate();
      sendJson(res, 200, { success: true, deletedId: pc.id, name: pc.name });
    } catch (err) {
      console.error('Kompyuterni o\'chirishda xatolik:', err);
      sendJson(res, 400, { error: 'O\'chirishda xatolik: ' + err.message });
    }
    return;
  }

  // 8. GET /api/layout — 2D Xarita (Floor Plan) va Kompyuterlar koordinatalari
  if ((url.pathname === '/api/layout' || url.pathname === '/api/admin/layout') && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req) || 1;

    const zones = db.prepare('SELECT id, club_id, name, zone_type, x, y, width, height, color, polygon_points FROM zones WHERE club_id = ? ORDER BY id ASC').all(clubId);
    const layoutRows = db.prepare(`
      SELECT g.computer_id, g.grid_x, g.grid_y, g.x, g.y, g.rotation, g.zone_id, g.is_visible,
             c.name as computer_name, c.status, c.zone
      FROM grid_layout g
      LEFT JOIN computers c ON c.pc_number = g.computer_id AND c.club_id = g.club_id
      WHERE g.club_id = ? AND g.computer_id > 0
      ORDER BY g.computer_id ASC
    `).all(clubId);

    const computers = layoutRows.map((r) => ({
      computerId: r.computer_id,
      name: r.computer_name || `PC-${String(r.computer_id).padStart(2, '0')}`,
      status: r.status || 'AVAILABLE',
      zone: r.zone || 'STANDARD',
      gridX: r.grid_x ?? 0,
      gridY: r.grid_y ?? 0,
      x: (r.x !== undefined && r.x !== null && r.x > 0) ? r.x : (r.grid_x !== undefined && r.grid_x !== null ? r.grid_x * 120 + 40 : 40),
      y: (r.y !== undefined && r.y !== null && r.y > 0) ? r.y : (r.grid_y !== undefined && r.grid_y !== null ? r.grid_y * 120 + 40 : 40),
      rotation: r.rotation ?? 0,
      zoneId: r.zone_id ?? null,
      isVisible: r.is_visible ?? 1,
    }));

    sendJson(res, 200, {
      success: true,
      zones,
      computers,
      canvasWidth: 1800,
      canvasHeight: 1100
    });
    return;
  }

  // 9. POST /api/layout/save, POST /api/layout, PUT /api/admin/layout — 2D Xarita va Zonalarni to'liq saqlash
  if ((url.pathname === '/api/layout/save' || url.pathname === '/api/layout' || url.pathname === '/api/admin/layout') && (req.method === 'POST' || req.method === 'PUT')) {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'], permission: 'layout:manage' })) return;
    const clubId = getTenantClubId(req) || 1;

    readBody(req, (body) => {
      try {
        // A) Xonalar/Zonalarni saqlash (agar yuborilgan bo'lsa)
        const zoneIdMap = new Map();

        if (Array.isArray(body.zones)) {
          for (const z of body.zones) {
            const zName = z.name || 'Yangi Xona';
            let normZone = String(z.zoneType || z.zone_type || '').toUpperCase();
            if (normZone === 'PLAYSTATION') normZone = 'PS5';
            if (normZone === 'BOOTCAMP') normZone = 'BOOTCAMP_5V5';
            const zType = ['STANDARD', 'VIP', 'BOOTCAMP_5V5', 'PS5'].includes(normZone) ? normZone : 'STANDARD';
            const zX = parseInt(z.x, 10) || 40;
            const zY = parseInt(z.y, 10) || 40;
            const zW = Math.max(120, parseInt(z.width, 10) || 360);
            const zH = Math.max(100, parseInt(z.height, 10) || 240);
            const zColor = z.color || '#38bdf8';
            const polyPoints = z.polygon_points || z.polygonPoints 
              ? (typeof (z.polygon_points || z.polygonPoints) === 'string' ? (z.polygon_points || z.polygonPoints) : JSON.stringify(z.polygon_points || z.polygonPoints))
              : null;

            let existing = null;
            if (z.id && typeof z.id === 'number' && z.id > 0) {
              existing = db.prepare('SELECT id FROM zones WHERE id = ? AND club_id = ?').get(z.id, clubId);
            }

            if (existing) {
              db.prepare(`
                UPDATE zones 
                SET name = ?, zone_type = ?, x = ?, y = ?, width = ?, height = ?, color = ?, polygon_points = ?
                WHERE id = ? AND club_id = ?
              `).run(zName, zType, zX, zY, zW, zH, zColor, polyPoints, z.id, clubId);
              zoneIdMap.set(z.id, z.id);
            } else {
              const ins = db.prepare(`
                INSERT INTO zones (club_id, name, zone_type, x, y, width, height, color, polygon_points)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
              `).run(clubId, zName, zType, zX, zY, zW, zH, zColor, polyPoints);
              const realId = Number(ins.lastInsertRowid);
              if (z.id) {
                zoneIdMap.set(z.id, realId);
              }
            }
          }
        }

        // O'chirilgan zonalarni tozalash (xavfsiz barcha bog'liqliklar bilan)
        if (Array.isArray(body.deletedZoneIds) && body.deletedZoneIds.length > 0) {
          for (const delId of body.deletedZoneIds) {
            deleteZoneSafely(delId, clubId);
          }
        }

        // B) Kompyuter stollari koordinatalarini saqlash
        const computersPayload = Array.isArray(body.computers) 
          ? body.computers 
          : (Array.isArray(body.layout) ? body.layout : (Array.isArray(body) ? body : []));

        for (const item of computersPayload) {
          // Robust pc_number extraction from number, 'pc_1_2', 'pc_new_123_2', or item.pcNumber
          let compNum = null;
          if (typeof item.pcNumber === 'number' && !isNaN(item.pcNumber) && item.pcNumber > 0) {
            compNum = item.pcNumber;
          } else if (typeof item.computerId === 'number' && !isNaN(item.computerId) && item.computerId > 0) {
            compNum = item.computerId;
          } else {
            const rawStr = String(item.pcNumber || item.computerId || item.id || '');
            const parsed = parseInt(rawStr, 10);
            if (!isNaN(parsed) && parsed > 0) {
              compNum = parsed;
            } else {
              const match = rawStr.match(/(\d+)$/);
              if (match) compNum = parseInt(match[1], 10);
            }
          }

          if (!compNum || compNum <= 0) {
            const maxRow = db.prepare('SELECT MAX(pc_number) as maxNum FROM computers WHERE club_id = ? AND pc_number > 0').get(clubId);
            compNum = (maxRow?.maxNum || 0) + 1;
          }

          const posX = item.x !== undefined ? parseInt(item.x, 10) : (item.gridX !== undefined ? item.gridX * 120 + 40 : 40);
          const posY = item.y !== undefined ? parseInt(item.y, 10) : (item.gridY !== undefined ? item.gridY * 120 + 40 : 40);
          const rot = [0, 90, 180, 270].includes(parseInt(item.rotation, 10)) ? parseInt(item.rotation, 10) : 0;
          let zoneId = (item.zoneId && typeof item.zoneId === 'number') ? item.zoneId : null;
          if (zoneId && zoneIdMap.has(zoneId)) {
            zoneId = zoneIdMap.get(zoneId);
          }
          const gridX = item.gridX !== undefined ? item.gridX : Math.floor(posX / 120);
          const gridY = item.gridY !== undefined ? item.gridY : Math.floor(posY / 120);
          const isVis = item.isVisible !== undefined ? (item.isVisible ? 1 : 0) : 1;
          const rawIp = (item.ipAddress || item.ip_address || item.ip || '').trim() || null;

          // Qidiruv: id yoki pc_number orqali
          let existingPc = db.prepare('SELECT id, ip_address, pc_number, name FROM computers WHERE (id = ? OR pc_number = ?) AND club_id = ?').get(item.id || '', compNum, clubId);

          if (!existingPc) {
            const pcIdStr = (item.id && !String(item.id).startsWith('pc_new_')) ? item.id : `pc_${clubId}_${compNum}`;
            const pcType = String(item.type || '').toUpperCase();
            const pcName = item.name || (pcType === 'PS5' || pcType === 'PLAYSTATION' ? `PS-${String(compNum).padStart(2, '0')}` : `PC-${String(compNum).padStart(2, '0')}`);
            const pcZone = (pcType === 'PS5' || pcType === 'PLAYSTATION') ? 'PLAYSTATION' : 'STANDARD';
            db.prepare(`
              INSERT OR IGNORE INTO computers (id, club_id, pc_number, name, ip_address, status, zone, zone_id)
              VALUES (?, ?, ?, ?, ?, 'AVAILABLE', ?, ?)
            `).run(pcIdStr, clubId, compNum, pcName, rawIp, pcZone, zoneId);
          } else {
            db.prepare(`
              UPDATE computers 
              SET name = COALESCE(?, name),
                  ip_address = COALESCE(?, ip_address),
                  zone_id = ?
              WHERE id = ? AND club_id = ?
            `).run(item.name || null, rawIp, zoneId, existingPc.id, clubId);
          }

          db.prepare(`
            INSERT OR REPLACE INTO grid_layout (club_id, computer_id, grid_x, grid_y, x, y, rotation, zone_id, is_visible)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(clubId, compNum, gridX, gridY, posX, posY, rot, zoneId, isVis);

          if (zoneId) {
            const matchedZone = db.prepare('SELECT zone_type FROM zones WHERE id = ? AND club_id = ?').get(zoneId, clubId);
            if (matchedZone) {
              let compZone = 'STANDARD';
              if (matchedZone.zone_type === 'VIP') compZone = 'VIP';
              else if (matchedZone.zone_type === 'PS5' || matchedZone.zone_type === 'PLAYSTATION') compZone = 'PLAYSTATION';
              else if (matchedZone.zone_type === 'BOOTCAMP_5V5' || matchedZone.zone_type === 'BOOTCAMP') compZone = 'BOOTCAMP_5V5';
              db.prepare('UPDATE computers SET zone = ? WHERE pc_number = ? AND club_id = ?').run(compZone, compNum, clubId);
            }
          }
        }

        broadcastAdminUpdate();
        sendJson(res, 200, { success: true, message: 'Xarita tartibi va zonalar muvaffaqiyatli saqlandi.' });
      } catch (err) {
        sendJson(res, 400, { error: 'Xaritani saqlashda xatolik: ' + err.message });
      }
    });
    return;
  }

  // 9b. GET /api/zones — Barcha xonalar va ularning dinamik tariflari
  if (url.pathname === '/api/zones' && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req) || 1;

    try {
      const zones = db.prepare(`
        SELECT id, club_id, name, zone_type, color, x, y, width, height, polygon_points, created_at
        FROM zones
        WHERE club_id = ?
        ORDER BY id ASC
      `).all(clubId);

      const now = new Date();
      const enrichedZones = zones.map(z => {
        const tariffs = db.prepare(`
          SELECT * FROM tariffs
          WHERE zone_id = ? AND (club_id = ? OR club_id IS NULL) AND is_active = 1
          ORDER BY id ASC
        `).all(z.id, clubId);

        const currentRate = getActiveRateForMoment(now, false, clubId, z.id);
        const compCountRow = db.prepare('SELECT COUNT(*) as count FROM computers WHERE zone_id = ? AND club_id = ?').get(z.id, clubId);

        return {
          ...z,
          polygonPoints: z.polygon_points ? JSON.parse(z.polygon_points) : null,
          tariffs: tariffs.map(t => ({
            ...t,
            days_of_week: typeof t.days_of_week === 'string' ? JSON.parse(t.days_of_week) : t.days_of_week
          })),
          currentRate: currentRate.pricePerHour,
          currentRateName: currentRate.name,
          computerCount: Number(compCountRow?.count || 0)
        };
      });

      sendJson(res, 200, { success: true, zones: enrichedZones });
    } catch (err) {
      sendJson(res, 500, { error: 'Xonalarni olishda xatolik: ' + err.message });
    }
    return;
  }

  // 9c. GET /api/zones/:id/tariffs — Xonaning barcha tariflari
  const zoneTariffsMatch = url.pathname.match(/^\/api\/zones\/(\d+)\/tariffs$/);
  if (zoneTariffsMatch && req.method === 'PUT') {
    if (!authenticate(req, res, { roles:['superadmin','club_owner'], permission:'tariffs:manage' })) return;
    const clubId=getTenantClubId(req)||1,zoneId=Number(zoneTariffsMatch[1]);
    readBody(req,body=>{
      try { const result=saveRoomTariffs(db,clubId,zoneId,body);broadcastAdminUpdate();sendJson(res,200,{success:true,...result}); }
      catch(error){sendJson(res,error.statusCode||400,{error:error.message});}
    });
    return;
  }
  if (zoneTariffsMatch && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req) || 1;
    const zoneId = parseInt(zoneTariffsMatch[1], 10);

    try {
      const zone = db.prepare('SELECT id, name, zone_type, color FROM zones WHERE id = ? AND club_id = ?').get(zoneId, clubId);
      if (!zone) {
        sendJson(res, 404, { error: 'Xona topilmadi.' });
        return;
      }

      const tariffs = db.prepare(`
        SELECT * FROM tariffs
        WHERE zone_id = ? AND (club_id = ? OR club_id IS NULL) AND is_active = 1
        ORDER BY id ASC
      `).all(zoneId, clubId);

      const formattedTariffs = tariffs.map(t => ({
        ...t,
        days_of_week: typeof t.days_of_week === 'string' ? JSON.parse(t.days_of_week) : t.days_of_week
      }));

      sendJson(res, 200, {
        ...roomTariffState(db,clubId,zoneId),
        success: true,
        zone,
        tariffs: formattedTariffs
      });
    } catch (err) {
      sendJson(res, 500, { error: 'Xona tariflarini olishda xatolik: ' + err.message });
    }
    return;
  }

  // 9d. POST /api/zones (va /api/layout/zones) — Yangi xona va uning barcha tariflarini bitta tranzaksiyada yaratish
  if ((url.pathname === '/api/zones' || url.pathname === '/api/layout/zones') && req.method === 'POST') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'], permission: 'layout:manage' })) return;
    const clubId = getTenantClubId(req) || 1;

    readBody(req, (body) => {
      try {
        const {
          name = 'Yangi Xona',
          zoneType = 'STANDARD',
          zone_type,
          color = '#38bdf8',
          x = 40,
          y = 40,
          width = 360,
          height = 240,
          polygonPoints,
          polygon_points,
          tariffs = []
        } = body || {};

        let normZone = String(zone_type || zoneType || '').toUpperCase();
        if (normZone === 'PLAYSTATION') normZone = 'PS5';
        if (normZone === 'BOOTCAMP') normZone = 'BOOTCAMP_5V5';
        const validZoneType = ['STANDARD', 'VIP', 'BOOTCAMP_5V5', 'PS5'].includes(normZone) ? normZone : 'STANDARD';
        const polyData = polygon_points || polygonPoints;
        const polyStr = polyData ? (typeof polyData === 'string' ? polyData : JSON.stringify(polyData)) : null;

        const insertZone = db.prepare(`
          INSERT INTO zones (club_id, name, zone_type, x, y, width, height, color, polygon_points)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const insertTariff = db.prepare(`
          INSERT INTO tariffs (id, club_id, zone_id, name, price_per_hour, start_time, end_time, days_of_week, is_vip_postpaid_allowed, type, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'HOURLY', 1)
        `);

        // Only save explicit room rules; rooms without rules use the club schedule.
        const intervalsToSave = Array.isArray(tariffs) ? tariffs : [];

        let createdZoneId;
        const createdTariffs = [];

        db.exec('BEGIN TRANSACTION;');
        try {
          const resZone = insertZone.run(clubId, name, validZoneType, parseInt(x, 10) || 40, parseInt(y, 10) || 40, parseInt(width, 10) || 360, parseInt(height, 10) || 240, color, polyStr);
          createdZoneId = Number(resZone.lastInsertRowid);
          if(body.tariffSource==='ROOM')db.prepare("UPDATE zones SET tariff_source='ROOM' WHERE id=? AND club_id=?").run(createdZoneId,clubId);

          intervalsToSave.forEach((t, i) => {
            const tariffId = `trf_z${createdZoneId}_${i + 1}_${Date.now().toString(36)}`;
            const validated = validateSchedule({ ...t, name:t.name || `Tarif ${i + 1}`, days_of_week:t.days_of_week ?? [1,2,3,4,5,6,7] });
            const { name:tName, price:tRate, start:tStart, end:tEnd, days:tDays } = validated;
            const tVipAllowed = t.is_vip_postpaid_allowed !== undefined ? (t.is_vip_postpaid_allowed ? 1 : 0) : 1;

            insertTariff.run(tariffId, clubId, createdZoneId, tName, tRate, tStart, tEnd, tDays, tVipAllowed);
            createdTariffs.push({
              id: tariffId,
              club_id: clubId,
              zone_id: createdZoneId,
              name: tName,
              price_per_hour: tRate,
              start_time: tStart,
              end_time: tEnd,
              days_of_week: JSON.parse(tDays),
              is_vip_postpaid_allowed: tVipAllowed
            });
          });

          db.exec('COMMIT;');
        } catch (txErr) {
          try { db.exec('ROLLBACK;'); } catch {}
          throw txErr;
        }

        broadcastAdminUpdate();
        sendJson(res, 201, {
          success: true,
          zone: {
            id: createdZoneId,
            club_id: clubId,
            name,
            zone_type: validZoneType,
            color,
            x: parseInt(x, 10) || 40,
            y: parseInt(y, 10) || 40,
            width: parseInt(width, 10) || 360,
            height: parseInt(height, 10) || 240,
            polygon_points: polyStr
          },
          tariffs: createdTariffs
        });
      } catch (err) {
        sendJson(res, 400, { error: 'Xona va tariflarni yaratishda xatolik: ' + err.message });
      }
    });
    return;
  }

  // 9e. PUT /api/zones/:id (va /api/layout/zones/:id) — Xona ma'lumotlari va dinamik narxlarini yangilash
  const zoneUpdateMatch = url.pathname.match(/^\/api\/(?:layout\/)?zones\/(\d+)$/);
  if (zoneUpdateMatch && req.method === 'PUT') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'], permission: 'layout:manage' })) return;
    const clubId = getTenantClubId(req) || 1;
    const zoneId = parseInt(zoneUpdateMatch[1], 10);

    readBody(req, (body) => {
      try {
        const existingZone = db.prepare('SELECT * FROM zones WHERE id = ? AND club_id = ?').get(zoneId, clubId);
        if (!existingZone) {
          sendJson(res, 404, { error: 'Tahrirlanuvchi xona topilmadi.' });
          return;
        }

        const {
          name = existingZone.name,
          zoneType = existingZone.zone_type,
          zone_type,
          color = existingZone.color,
          x = existingZone.x,
          y = existingZone.y,
          width = existingZone.width,
          height = existingZone.height,
          polygonPoints = existingZone.polygon_points,
          polygon_points,
          tariffs
        } = body || {};

        let normZone = String(zone_type || zoneType || '').toUpperCase();
        if (normZone === 'PLAYSTATION') normZone = 'PS5';
        if (normZone === 'BOOTCAMP') normZone = 'BOOTCAMP_5V5';
        const validZoneType = ['STANDARD', 'VIP', 'BOOTCAMP_5V5', 'PS5'].includes(normZone) ? normZone : existingZone.zone_type;
        const polyData = polygon_points !== undefined ? polygon_points : polygonPoints;
        const polyStr = polyData ? (typeof polyData === 'string' ? polyData : JSON.stringify(polyData)) : null;

        const updatedTariffs = [];

        db.exec('BEGIN TRANSACTION;');
        try {
          db.prepare(`
            UPDATE zones 
            SET name = ?, zone_type = ?, color = ?, x = ?, y = ?, width = ?, height = ?, polygon_points = ?
            WHERE id = ? AND club_id = ?
          `).run(name, validZoneType, color, parseInt(x, 10), parseInt(y, 10), parseInt(width, 10), parseInt(height, 10), polyStr, zoneId, clubId);

          if (Array.isArray(tariffs)) {
            // Ushbu xonaning eski tariflarini tozalash va yangilarini saqlash
            db.prepare('UPDATE tariffs SET is_active=0 WHERE zone_id = ? AND club_id = ?').run(zoneId, clubId);

            const insertTariff = db.prepare(`
              INSERT INTO tariffs (id, club_id, zone_id, name, price_per_hour, start_time, end_time, days_of_week, is_vip_postpaid_allowed, type, is_active)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'HOURLY', 1)
            `);

            tariffs.forEach((t, i) => {
              const tariffId = `trf_z${zoneId}_${i + 1}_${Date.now().toString(36)}`;
              const validated = validateSchedule({ ...t, name:t.name || `Tarif ${i + 1}`, days_of_week:t.days_of_week ?? [1,2,3,4,5,6,7] });
              const { name:tName, price:tRate, start:tStart, end:tEnd, days:tDays } = validated;
              const tVipAllowed = t.is_vip_postpaid_allowed !== undefined ? (t.is_vip_postpaid_allowed ? 1 : 0) : 1;

              insertTariff.run(tariffId, clubId, zoneId, tName, tRate, tStart, tEnd, tDays, tVipAllowed);
              updatedTariffs.push({
                id: tariffId,
                club_id: clubId,
                zone_id: zoneId,
                name: tName,
                price_per_hour: tRate,
                start_time: tStart,
                end_time: tEnd,
                days_of_week: JSON.parse(tDays),
                is_vip_postpaid_allowed: tVipAllowed
              });
            });
          }

          db.exec('COMMIT;');
        } catch (txErr) {
          try { db.exec('ROLLBACK;'); } catch {}
          throw txErr;
        }

        broadcastAdminUpdate();
        sendJson(res, 200, {
          success: true,
          zone: { id: zoneId, club_id: clubId, name, zone_type: validZoneType, color, x, y, width, height, polygon_points: polyStr },
          tariffs: updatedTariffs
        });
      } catch (err) {
        sendJson(res, 400, { error: 'Xona va tariflarni yangilashda xatolik: ' + err.message });
      }
    });
    return;
  }

  // 9f. DELETE /api/zones/:id (va /api/layout/zones/:id) — Zonani o'chirish
  const zoneDeleteMatch = url.pathname.match(/^\/api\/(?:layout\/)?zones\/(\d+)$/);
  if (zoneDeleteMatch && req.method === 'DELETE') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'], permission: 'layout:manage' })) return;
    const clubId = getTenantClubId(req) || 1;
    const zoneId = parseInt(zoneDeleteMatch[1], 10);

    if (!zoneId) {
      sendJson(res, 400, { error: 'Noto\'g\'ri zona ID.' });
      return;
    }

    try {
      deleteZoneSafely(zoneId, clubId);

      broadcastAdminUpdate();
      sendJson(res, 200, { success: true, deletedZoneId: zoneId });
    } catch (err) {
      sendJson(res, 400, { error: 'Zonani o\'chirishda xatolik: ' + err.message });
    }
    return;
  }

  // 9. PUT /api/admin/tariffs — Tariflarni yangilash
  if (url.pathname === '/api/admin/tariffs' && req.method === 'PUT') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'], permission: 'tariffs:manage' })) return;
    const clubId = getTenantClubId(req) || 1;

    readBody(req, (body) => {
      const { tariffs } = body;
      if (!Array.isArray(tariffs)) {
        sendJson(res, 400, { error: 'Tariffs massiv bo\'lishi kerak.' });
        return;
      }

      // Validate the entire batch before writing, preserving IDs used by sessions.
      try {
        const changes = tariffs.map(t => {
          const existing = db.prepare('SELECT * FROM tariffs WHERE id = ? AND (club_id = ? OR ? = 1)').get(t.id, clubId, req.user.role === 'superadmin' ? 1 : 0);
          if (!existing) throw new Error('Tarif topilmadi.');
          const next = { ...existing, ...t };
          const days = typeof next.days_of_week === 'string' ? JSON.parse(next.days_of_week) : next.days_of_week;
          if (typeof next.name !== 'string' || !next.name.trim() || next.name.length > 100 ||
              ![next.price_per_hour, next.fixed_price ?? 0].every(v => Number.isFinite(Number(v)) && Number(v) >= 0) ||
              !Number.isFinite(Number(next.fixed_duration_minutes ?? 60)) || Number(next.fixed_duration_minutes ?? 60) <= 0 ||
              (next.start_time != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(next.start_time)) ||
              (next.end_time != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(next.end_time)) ||
              (days != null && (!Array.isArray(days) || !days.length || days.some(d => !Number.isInteger(d) || d < 1 || d > 7)))) {
            throw new Error('Tarif nomi, narxi, vaqt oralig‘i yoki hafta kunlari noto‘g‘ri.');
          }
          return { ...next, days_of_week: days == null ? null : JSON.stringify(days) };
        });
        db.exec('BEGIN');
        try {
          const update = db.prepare(`UPDATE tariffs SET name=?, price_per_hour=?, fixed_price=?, fixed_duration_minutes=?, start_time=?, end_time=?, days_of_week=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`);
          for (const t of changes) update.run(t.name.trim(), Number(t.price_per_hour), Number(t.fixed_price ?? 0), Number(t.fixed_duration_minutes ?? 60), t.start_time, t.end_time, t.days_of_week, t.id);
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
      } catch (error) { return sendJson(res, 400, { error: error.message }); }

      broadcastAdminUpdate();
      sendJson(res, 200, { success: true });
    });
    return;
  }

  // Create/edit an explicit tariff; updates preserve IDs used in history.
  const scheduleEdit = url.pathname.match(/^\/api\/admin\/tariff-schedules\/(\d+)$/);
  if ((url.pathname === '/api/admin/tariff-schedules' && req.method === 'POST') || (scheduleEdit && req.method === 'PUT')) {
    if (!authenticate(req,res,{roles:['superadmin','club_owner'],permission:'tariffs:manage'})) return;
    const clubId = getTenantClubId(req) || 1;
    readBody(req, body => {
      try {
        const t = validateSchedule(body);
        let id;
        if (scheduleEdit) {
          id = Number(scheduleEdit[1]);
          const changed = db.prepare('UPDATE tariff_schedules SET name=?,days_of_week=?,start_time=?,end_time=?,price_per_hour=?,is_vip=?,priority=? WHERE id=? AND club_id=?')
            .run(t.name,t.days,t.start,t.end,t.price,t.vip,t.priority,id,clubId);
          if (!changed.changes) { sendJson(res,404,{error:'Tarif topilmadi.'}); return; }
        } else {
          id = Number(db.prepare('INSERT INTO tariff_schedules(club_id,name,days_of_week,start_time,end_time,price_per_hour,is_vip,priority) VALUES(?,?,?,?,?,?,?,?)')
            .run(clubId,t.name,t.days,t.start,t.end,t.price,t.vip,t.priority).lastInsertRowid);
        }
        broadcastAdminUpdate();
        sendJson(res,scheduleEdit ? 200 : 201,{success:true,id});
      } catch (err) { sendJson(res,400,{error:err.message}); }
    });
    return;
  }

  // 9c. DELETE /api/admin/tariff-schedules/:id — Dinamik tarif jadvalini o'chirish
  if (url.pathname.startsWith('/api/admin/tariff-schedules/') && req.method === 'DELETE') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'], permission: 'tariffs:manage' })) return;
    const schedId = parseInt(url.pathname.split('/')[4], 10);
    const clubId = getTenantClubId(req);

    if (!schedId) {
      sendJson(res, 400, { error: 'Noto\'g\'ri tarif ID.' });
      return;
    }

    try {
      if (clubId === null) {
        db.prepare('DELETE FROM tariff_schedules WHERE id = ?').run(schedId);
      } else {
        db.prepare('DELETE FROM tariff_schedules WHERE id = ? AND club_id = ?').run(schedId, clubId);
      }
      broadcastAdminUpdate();
      sendJson(res, 200, { success: true, deletedId: schedId });
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
    return;
  }

  // ==========================================================================
  // CLUB SETTINGS & VIP POSTPAID ENGINE REST API
  // ==========================================================================

  // GET /api/settings (yoki /api/admin/settings) - Klub sozlamalari (Tenant scoped)
  if ((url.pathname === '/api/settings' || url.pathname === '/api/admin/settings') && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req) || 1;
    const settings = getClubSettings(clubId);
    sendJson(res, 200, { success: true, settings });
    return;
  }

  // POST /api/admin/settings yoki PUT /api/admin/settings - VIP Postpaid sozlamalarini yangilash
  if ((url.pathname === '/api/admin/settings' || url.pathname === '/api/settings') && (req.method === 'POST' || req.method === 'PUT')) {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'], permission: 'tariffs:manage' })) return;
    const clubId = getTenantClubId(req) || 1;

    readBody(req, (body) => {
      try {
        const previous = getClubSettings(clubId);
        const vip_enabled = body.vip_enabled !== undefined ? (body.vip_enabled ? 1 : 0) : Number(previous.vip_enabled);
        const vip_pricing_mode = body.vip_pricing_mode ?? previous.vip_pricing_mode;
        const vip_custom_price = body.vip_custom_price === undefined ? previous.vip_custom_price : Number(body.vip_custom_price);
        if (!['CUSTOM','SCHEDULE'].includes(vip_pricing_mode) || !Number.isFinite(vip_custom_price) || vip_custom_price <= 0) {
          sendJson(res,400,{error:'VIP tarif rejimi va 0 dan katta soatlik narxni kiriting.'}); return;
        }

        db.prepare(`
          INSERT INTO club_settings (club_id, vip_enabled, vip_pricing_mode, vip_custom_price, updated_at)
          VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(club_id) DO UPDATE SET
            vip_enabled = excluded.vip_enabled,
            vip_pricing_mode = excluded.vip_pricing_mode,
            vip_custom_price = excluded.vip_custom_price,
            updated_at = CURRENT_TIMESTAMP
        `).run(clubId, vip_enabled, vip_pricing_mode, vip_custom_price);

        const updated = getClubSettings(clubId);
        broadcastAdminUpdate();
        sendJson(res, 200, { success: true, settings: updated });
      } catch (err) {
        sendJson(res, 500, { error: 'Sozlamalarni saqlashda xatolik: ' + err.message });
      }
    });
    return;
  }

  // ==========================================================================
  // OTA AUTO-UPDATE REST API ENDPOINTS
  // ==========================================================================

  // 1. GET /api/updates/status — Server yangilanish holati va tayyorligi
  if (url.pathname === '/api/updates/status' && req.method === 'GET') {
    sendJson(res, 200, ServerUpdater.getStatus());
    return;
  }

  // 2. POST /api/updates/check — Yangilanishlarni qo'lda darhol tekshirish
  if (url.pathname === '/api/updates/check' && req.method === 'POST') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'] })) return;
    ServerUpdater.checkForUpdates()
      .then(status => sendJson(res, 200, status))
      .catch(err => sendJson(res, 500, { error: err.message }));
    return;
  }

  // 3. POST /api/updates/apply — Tayyorlangan yangilanishni qo'llash (0 active sessions yoki force)
  if (url.pathname === '/api/updates/apply' && req.method === 'POST') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'] })) return;
    readBody(req, async (body) => {
      const force = body?.force === true;
      const result = await ServerUpdater.applyUpdate({ force });
      sendJson(res, result.success ? 200 : 400, result);
    });
    return;
  }

  // 4. GET /api/updates/version.json — Standart version.json manifestini tarqatish
  if (url.pathname === '/api/updates/version.json' && req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    Promise.resolve(ServerUpdater.state.latestManifest || ServerUpdater.fetchJson(ServerUpdater.manifestUrl))
      .then(manifest => sendJson(res, manifest ? 200 : 503, manifest || { error: 'Release manifest is not available yet.' }))
      .catch(() => sendJson(res, 503, { error: 'Release feed temporarily unavailable.' }));
    return;
  }

  if (url.pathname === '/api/session-end-notices' && req.method === 'GET') {
    if (!authenticate(req, res, { permission: 'session:manage', allowExpiredClub: true })) return;
    const rows = db.prepare('SELECT payload_json FROM session_end_notices WHERE club_id=? AND dismissed_at IS NULL ORDER BY created_at')
      .all(req.user.clubId || 1);
    sendJson(res, 200, { notices: rows.map(row => JSON.parse(row.payload_json)) });
    return;
  }
  const dismissNotice = url.pathname.match(/^\/api\/session-end-notices\/([^/]+)\/dismiss$/);
  if (dismissNotice && req.method === 'POST') {
    if (!authenticate(req, res, { permission: 'session:manage', allowExpiredClub: true })) return;
    db.prepare('UPDATE session_end_notices SET dismissed_at=CURRENT_TIMESTAMP WHERE session_id=? AND club_id=?')
      .run(decodeURIComponent(dismissNotice[1]), req.user.clubId || 1);
    sendJson(res, 200, { success: true });
    return;
  }

  // GET /api/sessions/:id/checkout-preview & /api/sessions/:id/postpaid-preview
  // Seans yakunlanishi oldidan O'yin vaqti + Bar buyurtmalarini formula ko'rinishida hisoblash
  const checkoutPreviewMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/(checkout-preview|postpaid-preview)$/);
  if ((checkoutPreviewMatch || url.pathname === '/api/sessions/checkout-preview' || url.pathname === '/api/sessions/postpaid-preview') && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req) || 1;
    const target = checkoutPreviewMatch ? checkoutPreviewMatch[1] : (url.searchParams.get('id') || url.searchParams.get('computerId') || url.searchParams.get('sessionId'));

    if (!target) {
      sendJson(res, 400, { error: 'Seans yoki Kompyuter ID talab qilinadi.' });
      return;
    }

    try {
      const preview = BarLedgerService.getSessionCheckoutPreview(target, clubId);
      sendJson(res, 200, preview);
    } catch (err) {
      sendJson(res, 400, { error: 'Checkout hisob-kitobida xatolik: ' + err.message });
    }
    return;
  }

  // POST /api/sessions/:id/checkout & /api/sessions/:id/stop-postpaid
  // Seansni to'liq yopish, O'yin va Bar to'lovlarini transactions jadvaliga alohida yozish
  const checkoutMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/(checkout|stop-postpaid)$/);
  if ((checkoutMatch || url.pathname === '/api/sessions/checkout' || url.pathname === '/api/sessions/stop-postpaid') && req.method === 'POST') {
    if (!authenticate(req, res, { permission: 'session:manage' })) return;
    const currentUserId = req.user.id;
    const clubId = getTenantClubId(req) || 1;

    readBody(req, (data) => {
      try {
        const target = checkoutMatch ? checkoutMatch[1] : (data.sessionId || data.computerId || data.id);
        const paymentMethod = ['CARD', 'CLICK', 'PAYME'].includes(data.paymentMethod || data.paymentType) ? 'CARD' : 'CASH';

        if (!target) {
          sendJson(res, 400, { error: 'Seans ID yoki Kompyuter ID talab qilinadi.' });
          return;
        }

        const result = BarLedgerService.executeSessionCheckout({
          target,
          paymentMethod,
          cashierUserId: currentUserId,
          clubId,
          broadcastUpdate: broadcastAdminUpdate
        });

        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 500, { error: 'Seans checkout qilishda xatolik: ' + err.message });
      }
    });
    return;
  }

  // ==========================================================================
  // OPERATIONAL REST API ENDPOINTS
  // ==========================================================================

  // GET /api/computers (Tenant scoped)
  if (url.pathname === '/api/computers' && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req);

    const computers = clubId === null ? db.prepare(`
      SELECT 
        c.id, c.club_id, c.pc_number, c.name, c.ip_address, c.mac_address, c.zone, c.status, c.last_heartbeat,
        COALESCE(c.zone_id, g.zone_id) as zone_id,
        s.id as session_id, s.user_id as member_id, s.customer_name, s.started_at, s.ends_at, s.total_amount, s.notes, s.postpaid_carried_amount, s.postpaid_billing_started_at,
        (SELECT balance FROM users WHERE id=s.user_id AND club_id=s.club_id) as member_balance,
        (SELECT tx.payment_type FROM transactions tx WHERE tx.session_id = s.id ORDER BY tx.created_at ASC LIMIT 1) as payment_type,
        t.name as tariff_name,
        (SELECT COALESCE(SUM(bo.total_amount), 0) FROM bar_orders bo WHERE bo.session_id = s.id AND bo.payment_status = 'PENDING_AT_CHECKOUT') as bar_pending_amount,
        g.grid_x, g.grid_y, g.x, g.y, g.rotation, g.is_visible,
        z.name as room_name, z.color as room_color, z.zone_type as room_type
      FROM computers c
      LEFT JOIN sessions s ON c.current_session_id = s.id AND s.status = 'ACTIVE'
      LEFT JOIN tariffs t ON s.tariff_id = t.id
      LEFT JOIN grid_layout g ON c.pc_number = g.computer_id AND c.club_id = g.club_id
      LEFT JOIN zones z ON COALESCE(c.zone_id, g.zone_id) = z.id AND (z.club_id = c.club_id OR z.club_id IS NULL)
      WHERE c.pc_number > 0
      ORDER BY c.club_id ASC, c.pc_number ASC
    `).all() : db.prepare(`
      SELECT 
        c.id, c.club_id, c.pc_number, c.name, c.ip_address, c.mac_address, c.zone, c.status, c.last_heartbeat,
        COALESCE(c.zone_id, g.zone_id) as zone_id,
        s.id as session_id, s.user_id as member_id, s.customer_name, s.started_at, s.ends_at, s.total_amount, s.notes, s.postpaid_carried_amount, s.postpaid_billing_started_at,
        (SELECT balance FROM users WHERE id=s.user_id AND club_id=s.club_id) as member_balance,
        (SELECT tx.payment_type FROM transactions tx WHERE tx.session_id = s.id ORDER BY tx.created_at ASC LIMIT 1) as payment_type,
        t.name as tariff_name,
        (SELECT COALESCE(SUM(bo.total_amount), 0) FROM bar_orders bo WHERE bo.session_id = s.id AND bo.payment_status = 'PENDING_AT_CHECKOUT') as bar_pending_amount,
        g.grid_x, g.grid_y, g.x, g.y, g.rotation, g.is_visible,
        z.name as room_name, z.color as room_color, z.zone_type as room_type
      FROM computers c
      LEFT JOIN sessions s ON c.current_session_id = s.id AND s.status = 'ACTIVE'
      LEFT JOIN tariffs t ON s.tariff_id = t.id
      LEFT JOIN grid_layout g ON c.pc_number = g.computer_id AND c.club_id = g.club_id
      LEFT JOIN zones z ON COALESCE(c.zone_id, g.zone_id) = z.id AND (z.club_id = c.club_id OR z.club_id IS NULL)
      WHERE c.club_id = ? AND c.pc_number > 0
      ORDER BY c.pc_number ASC
    `).all(clubId);

    const now = Date.now();
    const activeBookings = clubId === null
      ? db.prepare("SELECT * FROM bookings WHERE status IN ('CONFIRMED', 'PENDING')").all()
      : db.prepare("SELECT * FROM bookings WHERE club_id = ? AND status IN ('CONFIRMED', 'PENDING')").all(clubId);

    const formatted = computers.map((pc) => {
      let remainingSeconds = 0;
      if (pc.ends_at) {
        remainingSeconds = Math.max(0, Math.floor((new Date(pc.ends_at).getTime() - now) / 1000));
      }
      const isPostpaid = isPostpaidSession(pc);
      const isMember = isMemberSession(pc);
      const barPending = Number(pc.bar_pending_amount || 0);
      const {gameAmount,billingError} = sessionGameAmount({...pc,computer_id:pc.id},now);
      const pcZoneId = pc.zone_id ?? null;
      const currentRateInfo = getActiveRateForMoment(new Date(now), isPostpaid, pc.club_id || clubId || 1, pcZoneId);
      if (isPostpaid) {
        const settings = getClubSettings(pc.club_id || clubId || 1);
        if (settings.vip_pricing_mode === 'CUSTOM') {
          currentRateInfo.pricePerHour = settings.vip_custom_price;
          currentRateInfo.name = 'VIP — alohida soatlik narx';
        }
      }

      // Ushbu kompyuter uchun yaqinlashib kelayotgan bronni aniqlash (15-30 daqiqa oldin ogohlantirish)
      let upcomingBooking = null;
      const pcBookings = activeBookings.filter(b => b.club_id===pc.club_id && b.computer_ref===pc.id && !b.needs_review && !b.session_id && Date.parse(b.no_show_at)>now).sort((a,b)=>Date.parse(a.start_time)-Date.parse(b.start_time));
      const b=pcBookings[0];
      if(b){const diffMinutes=Math.floor((Date.parse(b.start_time)-now)/60000),isCurrent=now>=Date.parse(b.start_time);
        upcomingBooking={id:b.id,revision:b.revision,customerName:b.customer_name,startTime:b.start_time,endTime:b.end_time,status:b.status,diffMinutes,isCurrent,isImminent:isCurrent||diffMinutes<=15};}

      const isClientWsConnected = ClientManager.clients.get(pc.id)?.socket?.readyState === WebSocket.OPEN;
      const isOnlineVal = isClientWsConnected ? 1 : 0;

      return {
        id: pc.id,
        clubId: pc.club_id,
        pcNumber: pc.pc_number,
        name: pc.name,
        ipAddress: pc.ip_address,
        macAddress: pc.mac_address,
        zone: pc.zone || 'STANDARD',
        status: pc.status,
        is_online: isOnlineVal,
        isOnline: isOnlineVal === 1,
        lastHeartbeat: pc.last_heartbeat,
        gridX: pc.grid_x ?? 0,
        gridY: pc.grid_y ?? 0,
        x: (pc.x !== undefined && pc.x !== null && pc.x > 0) ? pc.x : (pc.grid_x !== undefined && pc.grid_x !== null ? pc.grid_x * 120 + 40 : 40),
        y: (pc.y !== undefined && pc.y !== null && pc.y > 0) ? pc.y : (pc.grid_y !== undefined && pc.grid_y !== null ? pc.grid_y * 120 + 40 : 40),
        rotation: pc.rotation ?? 0,
        zoneId: pcZoneId,
        roomName: pc.room_name ?? null,
        roomColor: pc.room_color ?? null,
        roomType: pc.room_type ?? null,
        bookingScreenSupported:ClientManager.clients.get(pc.id)?.bookingScreenSupported ?? null,
        currentRate: currentRateInfo.pricePerHour,
        currentRateName: currentRateInfo.name,
        isVipPostpaidAllowed: getClubSettings(pc.club_id || clubId || 1).vip_enabled && currentRateInfo.isVipPostpaidAllowed !== false,
        isVisible: pc.is_visible ?? 1,
        barPendingAmount: barPending,
        totalWithBar: billingError ? null : (pc.session_id ? gameAmount : 0) + barPending,
        upcomingBooking,
        activeSession: pc.session_id ? {
          sessionId: pc.session_id,
          customerName: pc.customer_name,
          tariffName: pc.tariff_name,
          startedAt: pc.started_at,
          endsAt: pc.ends_at,
          totalAmount: gameAmount,
          billingError,
          asOf: now,
          barPendingAmount: barPending,
          totalWithBar: billingError ? null : gameAmount + barPending,
          paymentType: isMember ? 'BALANCE' : (pc.payment_type || (isPostpaid ? 'POSTPAID' : 'CASH')),
          isMember,
          memberId: isMember ? pc.member_id : null,
          memberBalance: isMember ? Number(pc.member_balance || 0) : null,
          isPostpaid,
          remainingSeconds: isPostpaid ? -1 : remainingSeconds
        } : null
      };
    });

    sendJson(res, 200, formatted);
    return;
  }

  // GET /api/tariffs (Tenant scoped, joined with zones)
  if (url.pathname === '/api/tariffs' && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req);

    const query = `
      SELECT t.*, 
             COALESCE(z.name, 'Umumiy Zal') as zone_name,
             COALESCE(z.zone_type, 'STANDARD') as zone_type_name
      FROM tariffs t
      LEFT JOIN zones z ON t.zone_id = z.id
      WHERE (t.club_id = ? OR ? IS NULL) AND t.is_active = 1
      ORDER BY COALESCE(t.zone_id, 0) ASC, t.price_per_hour ASC
    `;
    const tariffs = db.prepare(query).all(clubId, clubId);

    sendJson(res, 200, tariffs);
    return;
  }

  // GET /api/tariff-schedules — Dinamik tarif qoidalari (Tenant scoped)
  if (url.pathname === '/api/tariff-schedules' && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req);

    const schedules = clubId === null
      ? db.prepare('SELECT * FROM tariff_schedules ORDER BY priority DESC, id ASC').all()
      : db.prepare('SELECT * FROM tariff_schedules WHERE club_id = ? ORDER BY priority DESC, id ASC').all(clubId);

    const formatted = schedules.map(s => ({
      ...s,
      days_of_week: typeof s.days_of_week === 'string' ? JSON.parse(s.days_of_week) : s.days_of_week
    }));
    sendJson(res, 200, formatted);
    return;
  }

  // POST /api/tariffs/calculate — Dinamik Narx va Vaqt hisoblagichi (Zone-aware)
  if (url.pathname === '/api/tariffs/calculate' && req.method === 'POST') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req) || 1;
    readBody(req, (body) => {
      let roomName = null, computerId;
      try {
        const {
          startTime = new Date(),
          durationHours,
          targetEndTime,
          amount,
          isVip = false,
          zoneId: explicitZoneId = body?.zone_id
        } = body || {};

        computerId = body?.computerId ?? body?.computer_id;
        const zoneId = computerId ? resolveZoneIdForComputer(computerId, clubId) : Number(explicitZoneId) || null;
        if (zoneId) {
          roomName = db.prepare('SELECT name FROM zones WHERE id = ? AND club_id = ?').get(zoneId, clubId)?.name;
        }

        const currentRateInfo = getActiveRateForMoment(startTime, isVip, clubId, zoneId);

        let result;

        if (targetEndTime !== undefined) {
          if (!targetEndTime) throw new Error('Tugash vaqtini kiriting.');
          result = quoteUntilTime(startTime, targetEndTime, isVip, clubId, zoneId);
        } else if (amount !== undefined) {
          result = calculateTimeFromAmount(startTime, Number(amount), isVip, clubId, zoneId, true);
        } else {
          const hours = durationHours !== undefined ? Number(durationHours) : 1;
          result = calculateFromDurationHours(startTime, hours, isVip, clubId, zoneId);
        }
        if (!(result.totalMinutes>0) || !(result.totalAmount>0)) throw new Error('Seans vaqti va to‘lovi 0 dan katta bo‘lishi kerak.');

        sendJson(res, 200, {
          success: true,
          price: result.totalAmount,
          durationMinutes: result.totalMinutes,
          ...result,
          zoneId,
          roomName,
          currentRate: currentRateInfo.pricePerHour,
          currentRateName: currentRateInfo.name,
          isVipPostpaidAllowed: currentRateInfo.isVipPostpaidAllowed !== false
        });
      } catch (err) {
        if (err.code === 'TARIFF_NOT_CONFIGURED' && computerId) {
          const stamp = err.tariffTime;
          const reason = roomName
            ? '“' + roomName + '” xonasida ' + stamp + ' uchun tarif belgilanmagan. Sozlamalarda xona tarifini tekshiring.'
            : 'PC xonaga biriktirilmagan va ' + stamp + ' uchun umumiy tarif yo‘q. “Tartibni Tahrirlash” orqali xonani tanlab, xaritani saqlang.';
          sendJson(res, 400, { code: err.code, error: reason });
          return;
        }
        sendJson(res, 400, { error: 'Hisoblashda xatolik: ' + err.message });
      }
    });
    return;
  }

  // GET /api/stats (Kassa hisoboti: Faqat Manager/Owner yoki ruxsati bor xodimlar, club_id scoped)
  if (url.pathname === '/api/stats' && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req);

    // Kassa summasini ko'rish huquqi: superadmin, club_owner yoki finance:view ruxsati
    const canViewFinance = req.user.role === 'superadmin' || req.user.role === 'club_owner' || hasPermission(req.user.permissions, 'finance:view');

    let totalCash, totalCard, pcCounts;

    if (clubId === null) {
      // SuperAdmin global stats
      totalCash = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) as total FROM transactions 
        WHERE payment_type = 'CASH' AND DATE(created_at) = DATE('now')
      `).get();

      totalCard = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) as total FROM transactions 
        WHERE payment_type IN ('CARD', 'CLICK', 'PAYME') AND DATE(created_at) = DATE('now')
      `).get();

      pcCounts = db.prepare(`
        SELECT 
          COUNT(*) as total,
          SUM(CASE WHEN status = 'OCCUPIED' THEN 1 ELSE 0 END) as occupied,
          SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END) as available,
          SUM(CASE WHEN status = 'OFFLINE' THEN 1 ELSE 0 END) as offline
        FROM computers
        WHERE pc_number > 0
      `).get();
    } else {
      // Club Owner / Cashier stats (Strictly scoped to club_id)
      totalCash = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) as total FROM transactions 
        WHERE club_id = ? AND payment_type = 'CASH' AND DATE(created_at) = DATE('now')
      `).get(clubId);

      totalCard = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) as total FROM transactions 
        WHERE club_id = ? AND payment_type IN ('CARD', 'CLICK', 'PAYME') AND DATE(created_at) = DATE('now')
      `).get(clubId);

      pcCounts = db.prepare(`
        SELECT 
          COUNT(*) as total,
          SUM(CASE WHEN status = 'OCCUPIED' THEN 1 ELSE 0 END) as occupied,
          SUM(CASE WHEN status = 'AVAILABLE' THEN 1 ELSE 0 END) as available,
          SUM(CASE WHEN status = 'OFFLINE' THEN 1 ELSE 0 END) as offline
        FROM computers
        WHERE club_id = ? AND pc_number > 0
      `).get(clubId);
    }

    if (canViewFinance) {
      const today = db.prepare("SELECT date('now','localtime') AS day").get().day;
      const retained = getFinancialBreakdown(db,today,today,clubId);
      totalCash = {total:retained.cash}; totalCard = {total:retained.card};
    }

    sendJson(res, 200, {
      totalRevenue: canViewFinance ? (Number(totalCash.total) + Number(totalCard.total)) : null,
      cashRevenue: canViewFinance ? Number(totalCash.total) : null,
      cardRevenue: canViewFinance ? Number(totalCard.total) : null,
      totalComputers: Number(pcCounts.total),
      occupiedComputers: Number(pcCounts.occupied || 0),
      availableComputers: Number(pcCounts.available || 0),
      offlineComputers: Number(pcCounts.offline || 0),
      canViewFinance,
      clubId,
      clubName: req.user.club?.name || null
    });
    return;
  }

  // GET /api/customers — Mijozlar bazasidan qidirish (Tenant scoped)
  if (url.pathname === '/api/customers' && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req);
    const query = '%' + (url.searchParams.get('q') || '').trim() + '%';
    const customers = db.prepare(`SELECT id, username AS name, phone_number AS phone, balance
      FROM users WHERE role='client' AND (? IS NULL OR club_id=?)
      AND (username LIKE ? OR COALESCE(phone_number,'') LIKE ?) ORDER BY id DESC LIMIT 10`).all(clubId,clubId,query,query);
    sendJson(res, 200, customers);
    return;
  }

  // POST /api/sessions/start (Qayta ishlangan: Hours, Price, VIP Postpaid, Client Base, Tenant Scoped)
  // Read-only quote using the same clock, room and pricing engine as session start.
  const bookingGroupAction=url.pathname.match(/^\/api\/booking-groups\/([a-f0-9-]{36})\/(check-in-preview|check-in|checkout-preview|checkout)$/);
  if(bookingGroupAction&&req.method==='POST'){
    if(!authenticate(req,res,{roles:['superadmin','club_owner','administrator'],permission:'session:manage'}))return;
    const actor={...req.user,clubId:req.user.clubId||1},[,groupId,action]=bookingGroupAction;
    if(action==='check-in'&&(CloudLicenseService.isBlocked()||!LicenseManager.isOperational())){sendJson(res,403,{error:'Litsenziya faol emas.'});return;}
    readBody(req,async input=>{
      let committed;
      try{
        if(action==='check-in-preview'){sendJson(res,200,previewGroupStart(db,actor,groupId,input).body);return;}
        if(action==='checkout-preview'){sendJson(res,200,previewGroupCheckout(db,actor,groupId));return;}
        committed=action==='check-in'?startBookingGroup(db,actor,groupId,input):checkoutBookingGroup(db,actor,groupId,input);
        if(!committed.replayed){
          for(const notify of committed.afterCommit||[])try{notify();}catch(error){console.warn('[Booking group notification]',error.message);}
          for(let i=0;i<(committed.plans||[]).length;i++){
            const p=committed.plans[i],sessionId=committed.body.items[i].sessionId;
            const wake=await autoWakeComputer(p.pc,{isConnected:id=>ClientManager.isConnected(id),sendWake:sendWakeOnLan});
            committed.body.items[i].wake=wake;
            if (!sessionStillOnPc(sessionId,p.pc.id)) continue;
            ClientManager.send(p.pc.id,'START_SESSION',{sessionId,customerName:p.customerName,tariffName:p.isPostpaid?'VIP Postpaid':p.tariff?.name,
              startedAt:p.startedAt.getTime(),endsAt:p.endsAt.getTime(),endTime:p.endsAt.toISOString(),durationMinutes:p.durationMinutes,
              pricePerHour:p.currentRate,...clientSessionState(sessionId)});
          }
          broadcastAdminUpdate();
        }
        sendJson(res,committed.status,committed.body);
      }catch(error){if(committed){sendJson(res,committed.status,{...committed.body,notificationPending:true});return;}
        sendJson(res,error.statusCode||400,{error:error.message,code:error.code,requestId:input.requestId,operationNotApplied:error.operationNotApplied===true});}
    });return;
  }
  const bookingStartMatch=url.pathname.match(/^\/api\/bookings\/(\d+)\/check-in(-preview)?$/);
  if ((url.pathname === '/api/sessions/start-preview' || bookingStartMatch?.[2]) && req.method === 'POST') {
    if (!authenticate(req,res,{permission:'session:manage'})) return;
    readBody(req,body=>{
      try {
        const plan=prepareCashierSession(db,{...req.user,clubId:req.user.clubId||1},body,{bookingId:bookingStartMatch?Number(bookingStartMatch[1]):null});
        sendJson(res,200,cashierSessionQuote(plan));
      }catch(error){sendJson(res,error.statusCode || 400,{error:error.message,code:error.code});}
    });
    return;
  }

  if ((url.pathname === '/api/sessions/start' || (bookingStartMatch && !bookingStartMatch[2])) && req.method === 'POST') {
    if (CloudLicenseService.isBlocked() || !LicenseManager.isOperational()) {
      sendJson(res, 403, {
        success: false,
        error: "License Suspended: " + (CloudLicenseService.lockMessage || LicenseManager.lockMessage || "Dastur litsenziyasi to'xtatilgan. Bog'lanish: +998 95 222 06 44, +998 99 563 45 16"),
        lockReason: CloudLicenseService.getLockReason() || LicenseManager.lockReason
      });
      return;
    }
    if (!authenticate(req, res, { permission: 'session:manage' })) return;
    const clubId = req.user.clubId || 1;

    readBody(req, async (data) => {
      let committedResult;
      try {
        const result=startCashierSession(db,{...req.user,clubId},data,{bookingId:bookingStartMatch?Number(bookingStartMatch[1]):null});
        committedResult=result;
        if(result.replayed){sendJson(res,result.status,{...result.body,replayed:true});return;}
        const p=result.plan, sessionId=result.body.sessionId;
        const {pc:targetPcRow,mode,customerId,customerName,paymentType,isPostpaid,startedAt,
          endsAt:finalEndsAt,amount:finalAmount,durationMinutes:finalDuration,rate:activeRate,tariff}=p;
        const resolvedCompId=targetPcRow.id;
        const wasOffline=!ClientManager.isConnected(resolvedCompId);

        const wake = await autoWakeComputer(targetPcRow,{isConnected:id=>ClientManager.isConnected(id),sendWake:sendWakeOnLan});

        if (!sessionStillOnPc(sessionId,resolvedCompId)) {
          broadcastAdminUpdate();
          sendJson(res,result.status,{...result.body,wake,message:'Seans holati o‘zgardi.'});
          return;
        }
        // 4. Client Agent ga START_SESSION yuborish
        const sessionPayload = {
          type: 'START_SESSION',
          sessionId,
          durationMinutes: Math.round(finalDuration),
          endTime: finalEndsAt.toISOString(),
          zoneName: (targetPcRow && targetPcRow.zone) ? targetPcRow.zone : 'VIP',
            pricePerHour: activeRate.pricePerHour,
          tariffName: isPostpaid ? 'VIP Postpaid (Ochiq)' : (tariff?.name || 'Standart'),
          startedAt: startedAt.getTime(),
          endsAt: finalEndsAt.getTime(),
          authoritativeAt: Date.now(),
          remainingSeconds: isPostpaid ? -1 : Math.round(finalDuration * 60),
          customerName: customerName || 'Mijoz',
          clientBalance: paymentType === 'BALANCE' ? db.prepare('SELECT balance FROM users WHERE id=? AND club_id=?').get(customerId,clubId)?.balance : null,
          ...clientSessionState(sessionId)
        };

        ClientManager.send(resolvedCompId, 'START_SESSION', sessionPayload);
        // Broadcast WORKSTATION_UPDATED with explicit is_online: 1, status: 'OCCUPIED'
        ClientManager.broadcast('WORKSTATION_UPDATED', {
          id: resolvedCompId,
          pcNumber: targetPcRow?.pc_number,
          name: targetPcRow?.name,
          status: 'OCCUPIED',
          is_online: wasOffline ? 0 : 1,
          isOnline: !wasOffline,
          active_session: sessionPayload,
          activeSession: sessionPayload
        });

        broadcastAdminUpdate();
        logAuditEvent(clubId, null, 'SESSION_START', {
          sessionId,
          computerId: resolvedCompId,
          customerName: customerName || 'Mijoz',
          mode,
          durationMinutes: finalDuration,
          amount: finalAmount,
          isPostpaid: !!isPostpaid,
          tariffName: isPostpaid ? 'VIP Postpaid' : (tariff?.name || 'Standart')
        });

        sendJson(res,result.status,{...result.body,wake,message:wake.message});
      } catch (e) {
        if(committedResult){sendJson(res,committedResult.status,{...committedResult.body,deliveryPending:true,message:'Seans saqlandi. Client bilan aloqa tiklanishi kutilmoqda.'});return;}
        sendJson(res,e.statusCode || (['TARIFF_NOT_CONFIGURED','INVALID_SESSION_QUOTE'].includes(e.code) ? 400 : 500),{error:e.message,code:e.code,operationNotApplied:e.operationNotApplied===true,requestId:data.requestId});
      }
    });
    return;
  }

  // POST /api/sessions/stop (Tenant scoped)
  if (url.pathname === '/api/sessions/stop' && req.method === 'POST') {
    if (!authenticate(req,res,{permission:'session:manage'})) return;
    readBody(req,data=>{
      try { sendJson(res,200,BarLedgerService.executeSessionCheckout({target:data.sessionId||data.computerId,
        paymentMethod:data.paymentType||'CASH',cashierUserId:req.user.id,clubId:getTenantClubId(req)||1,broadcastUpdate:broadcastAdminUpdate})); }
      catch(error){sendJson(res,400,{error:error.message});}
    });
    return;
  }

  // ==========================================================================
  // 1. POST /api/sessions/:id/stop-early (va /api/sessions/stop-early)
  // Muddatidan oldin to'xtatish va qaytim (Zdacha) hisoblash (Tenant scoped)
  // ==========================================================================
  const stopEarlyMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/stop-early$/);
  if ((stopEarlyMatch || url.pathname === '/api/sessions/stop-early') && req.method === 'POST') {
    if (!authenticate(req, res, { permission: 'session:manage' })) return;
    const currentUserId = req.user.id;
    const clubId = getTenantClubId(req);

    readBody(req, (data) => {
      try {
        const rawTarget = stopEarlyMatch ? stopEarlyMatch[1] : (data.sessionId || data.computerId || data.id);
        if (!rawTarget) {
          sendJson(res, 400, { error: 'Seans ID yoki Kompyuter ID talab qilinadi.' });
          return;
        }

        let sessionRow = db.prepare(`
          SELECT s.*, t.price_per_hour 
          FROM sessions s 
          LEFT JOIN tariffs t ON s.tariff_id = t.id 
          WHERE s.id = ?
        `).get(rawTarget);

        if (!sessionRow) {
          const resolvedPc = resolvePcId(rawTarget);
          const pc = db.prepare('SELECT current_session_id FROM computers WHERE id = ?').get(resolvedPc);
          if (pc?.current_session_id) {
            sessionRow = db.prepare(`
              SELECT s.*, t.price_per_hour 
              FROM sessions s 
              LEFT JOIN tariffs t ON s.tariff_id = t.id 
              WHERE s.id = ?
            `).get(pc.current_session_id);
          }
        }

        if (!sessionRow || sessionRow.status !== 'ACTIVE') {
          sendJson(res, 400, { error: 'Faol seans topilmadi.' });
          return;
        }

        if (clubId !== null && sessionRow.club_id && sessionRow.club_id !== clubId) {
          sendJson(res, 403, { error: 'Boshqa klubga tegishli seansni to\'xtatish taqiqlangan.' });
          return;
        }

        if (data.prepaidOnly) {
          const preview = BarLedgerService.getSessionCheckoutPreview(sessionRow.id, sessionRow.club_id);
          if (preview.sessionId !== data.sessionId || preview.computerId !== data.computerId ||
              preview.isMember || preview.isPostpaid || preview.barBill > 0 || preview.balanceRefund > 0 || preview.amountToCollect > 0) {
            sendJson(res, 409, { error: 'Seans yoki buyurtma o‘zgardi. Hisob-kitobni qayta oching.' });
            return;
          }
        }

        {
          const result=BarLedgerService.executeSessionCheckout({target:sessionRow.id,clubId:sessionRow.club_id,
            paymentMethod:data.paymentType||'CASH',cashierUserId:currentUserId,broadcastUpdate:broadcastAdminUpdate});
          sendJson(res,200,{...result,refundAmount:result.refundAmount || 0,usedAmount:result.gameBill}); return;
        }
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch {}
        sendJson(res, 500, { error: 'Seansni muddatidan oldin to\'xtatishda xatolik: ' + err.message });
      }
    });
    return;
  }

  // ==========================================================================
  // 2. POST /api/sessions/:id/extend (va /api/sessions/extend)
  // Seansni uzaytirish (Tenant scoped)
  // ==========================================================================
  const extendMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/extend$/);
  if ((extendMatch || url.pathname === '/api/sessions/extend') && req.method === 'POST') {
    if (!authenticate(req, res, { permission: 'session:manage' })) return;
    const currentUserId = req.user.id;
    const clubId = getTenantClubId(req);

    readBody(req, (data) => {
      try {
        const rawTarget = extendMatch ? extendMatch[1] : (data.sessionId || data.computerId || data.id);
        const { addHours, addAmount, additionalMinutes, additionalAmount, paymentType = 'CASH' } = data;

        let sessionRow = db.prepare(`
          SELECT s.*, t.price_per_hour 
          FROM sessions s 
          LEFT JOIN tariffs t ON s.tariff_id = t.id 
          WHERE s.id = ?
        `).get(rawTarget);

        if (!sessionRow) {
          const resolvedPc = resolvePcId(rawTarget);
          const pc = db.prepare('SELECT current_session_id FROM computers WHERE id = ?').get(resolvedPc);
          if (pc?.current_session_id) {
            sessionRow = db.prepare(`
              SELECT s.*, t.price_per_hour 
              FROM sessions s 
              LEFT JOIN tariffs t ON s.tariff_id = t.id 
              WHERE s.id = ?
            `).get(pc.current_session_id);
          }
        }

        if (!sessionRow || sessionRow.status !== 'ACTIVE') {
          sendJson(res, 400, { error: 'Uzaytirish uchun faol seans topilmadi.' });
          return;
        }

        if (clubId !== null && sessionRow.club_id && sessionRow.club_id !== clubId) {
          sendJson(res, 403, { error: 'Boshqa klubga tegishli seansni uzaytirish taqiqlangan.' });
          return;
        }

        if (isPostpaidSession(sessionRow)) {
          sendJson(res, 409, { code: 'POSTPAID_EXTENSION_NOT_ALLOWED', error: 'VIP Postpaid seansi vaqt bilan cheklanmagan. Unga vaqt qo‘shilmaydi.' });
          return;
        }

        const compId = sessionRow.computer_id;
        const currentEnd = new Date(sessionRow.ends_at).getTime();
        let addMins = 0;
        let addAmt = 0;

        if (addHours !== undefined && addHours !== null) {
          const hours = parseFloat(addHours);
          addMins = Math.round(hours * 60);
          const calc = calculateFromDurationHours(new Date(currentEnd), hours, false, sessionRow.club_id || clubId || 1, resolveZoneIdForComputer(sessionRow.computer_id, sessionRow.club_id || clubId || 1));
          addAmt = addAmount !== undefined ? parseFloat(addAmount) : calc.totalAmount;
        } else if (addAmount !== undefined && addAmount !== null) {
          addAmt = parseFloat(addAmount);
          const calc = calculateTimeFromAmount(new Date(currentEnd), addAmt, false, sessionRow.club_id || clubId || 1, resolveZoneIdForComputer(compId, sessionRow.club_id || clubId || 1));
          addMins = calc.totalMinutes;
        } else if (additionalMinutes !== undefined && additionalMinutes !== null) {
          addMins = parseInt(additionalMinutes, 10);
          addAmt = additionalAmount !== undefined 
            ? parseFloat(additionalAmount) 
            : calculateFromDurationHours(new Date(currentEnd), addMins / 60, false, sessionRow.club_id || clubId || 1, resolveZoneIdForComputer(sessionRow.computer_id, sessionRow.club_id || clubId || 1)).totalAmount;
        } else {
          addMins = 60;
          addAmt = sessionRow.price_per_hour || 10000;
        }

        const extensionQuote = calculateFromDurationHours(new Date(currentEnd), addMins / 60, false, sessionRow.club_id || clubId || 1, resolveZoneIdForComputer(compId, sessionRow.club_id || clubId || 1));
        addAmt = extensionQuote.totalAmount;
        const newEnd = new Date(currentEnd + addMins * 60 * 1000);

        if (!Number.isInteger(addMins) || addMins<=0 || addMins>1440 || !Number.isFinite(addAmt) || addAmt<0)
          throw new Error('Qo‘shimcha vaqt va summa noto‘g‘ri.');
        if (isPrepaidMember(sessionRow)) {
          const extension=extendPrepaidMember(sessionRow.id,addMins);
          addAmt=extension.amount;
        } else {
          db.exec('BEGIN IMMEDIATE');
          try {
        assertBookingAvailability(db,{clubId:sessionRow.club_id,computerId:compId,start:new Date(currentEnd).toISOString(),
          end:newEnd.toISOString(),excludeSessionId:sessionRow.id});
        // Bazada seans vaqtini yangilash
        db.prepare(`
          UPDATE sessions 
          SET ends_at = ?, total_amount = total_amount + ?, paid_amount = paid_amount + ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(newEnd.toISOString(), addAmt, addAmt, sessionRow.id);

        {
          const plan=extendFrozenPricePlan(sessionRow,newEnd.toISOString());
          db.prepare('UPDATE sessions SET prepaid_rate_plan=? WHERE id=?').run(JSON.stringify(plan),sessionRow.id);
        }

        // Kassa tranzaksiyasiga yozish
        if (addAmt > 0 && hasBookingFunding(db,sessionRow.id) && paymentType==='BALANCE') {
          if(!sessionRow.user_id || db.prepare("UPDATE users SET balance=balance-? WHERE id=? AND club_id=? AND role='client' AND balance>=?")
            .run(addAmt,sessionRow.user_id,sessionRow.club_id,addAmt).changes!==1)throw Object.assign(Error('Uzaytirish uchun mijoz balansi yetarli emas.'),{statusCode:409});
          recordSessionPayment(db,{clubId:sessionRow.club_id,sessionId:sessionRow.id,userId:sessionRow.user_id,amount:addAmt,channel:'BALANCE',actor:req.user,createdAt:new Date().toISOString()});
        } else if (addAmt > 0) {
          const validPayType = ['CASH', 'CARD', 'CLICK', 'PAYME'].includes(paymentType) ? paymentType : 'CASH';
          db.prepare(`
            INSERT INTO transactions (id, club_id, session_id, amount, payment_type, created_by, notes)
            VALUES (?, ?, ?, ?, ?, ?, 'SESSION_EXTEND')
          `).run(`tx_${Date.now().toString(36)}`, sessionRow.club_id || 1, sessionRow.id, addAmt, validPayType, String(currentUserId));
        }

          db.exec('COMMIT');
          } catch(error) {db.exec('ROLLBACK');throw error;}
        }

        // Klient agentiga yangilangan qolgan vaqtni yuborish
        const remSec = Math.max(0, Math.floor((newEnd.getTime() - Date.now()) / 1000));
        ClientManager.send(compId, 'UPDATE_REMAINING_TIME', {
          sessionId: sessionRow.id,
          remainingSeconds: remSec,
          endsAt: newEnd.getTime()
        });

        broadcastAdminUpdate();
        logAuditEvent(sessionRow.club_id || clubId || 1, null, 'SESSION_EXTEND', {
          sessionId: sessionRow.id,
          computerId: compId,
          customerName: sessionRow.customer_name || 'Mijoz',
          additionalMinutes: addMins,
          additionalAmount: addAmt,
          paymentType,
          newEndsAt: newEnd.toISOString()
        });

        console.log(`⏳ [SessionExtend] Seans ${sessionRow.id} (${compId}) uzaytirildi: +${addMins} daq, +${addAmt} UZS. Yangi tugash: ${newEnd.toISOString()}`);

        sendJson(res, 200, {
          success: true,
          sessionId: sessionRow.id,
          computerId: compId,
          addedMinutes: addMins,
          addedAmount: addAmt,
          newEndsAt: newEnd.toISOString(),
          remainingSeconds: remSec
        });
      } catch (err) {
        sendJson(res, err.statusCode || 500, { error: 'Seansni uzaytirishda xatolik: ' + err.message,code:err.code });
      }
    });
    return;
  }

  // ==========================================================================
  // 3. POST /api/sessions/transfer
  // Kompyuterni almashtirish (PC Swap / Session Transfer, Tenant scoped)
  // ==========================================================================
  if (url.pathname === '/api/sessions/transfer-preview' && req.method === 'GET') {
    if (!authenticate(req,res,{permission:'session:manage'})) return;
    try {
      sendJson(res,200,previewSessionTransfer({fromComputerId:url.searchParams.get('fromComputerId'),toComputerId:url.searchParams.get('toComputerId'),clubId:getTenantClubId(req)}));
    } catch(error) {sendJson(res,error.statusCode || error.status || 400,{error:error.message});}
    return;
  }
  if (url.pathname === '/api/sessions/transfer' && req.method === 'POST') {
    if (!authenticate(req, res, { permission: 'session:manage' })) return;
    const clubId = getTenantClubId(req);

    readBody(req, (data) => {
      try {
        const moved = transferSession({fromComputerId:data.fromComputerId,toComputerId:data.toComputerId,quoteRevision:data.quoteRevision,clubId});
        const {session,from:fromPc,to:toPc,isPostpaid,remainingSeconds,carriedAmount,transferredAt} = moved;
        const fromPcId=fromPc.id,toPcId=toPc.id,endsAtMs=Date.parse(session.ends_at);
        const destinationOnline=ClientManager.isConnected(toPcId);

        // 4. WebSocket: fromComputer qulflanadi
        ClientManager.send(fromPcId, 'STOP_SESSION', {
          sessionId: session.id,
          reason: 'SESSION_TRANSFERRED',
          message: `Seans ${toPc.name || toPcId} ga ko'chirildi.`
        });
        ClientManager.send(fromPcId, 'LOCK_SCREEN', {
          reason: 'TRANSFERRED',
          message: `Seans ${toPc.name || toPcId} ga ko'chirildi.`
        });

        // 5. WebSocket: toComputer da seans qolgan soniyalar bilan boshlanadi
        ClientManager.send(toPcId, 'START_SESSION', {
          sessionId: session.id,
          tariffName: session.tariff_name || 'Ko\'chirilgan Seans',
          startedAt: new Date(session.started_at).getTime(),
          endsAt: endsAtMs,
          remainingSeconds: isPostpaid ? -1 : remainingSeconds,
          customerName: session.customer_name || 'Mijoz',
          clientBalance: isMemberSession(session) ? db.prepare('SELECT balance FROM users WHERE id=? AND club_id=?').get(session.user_id,session.club_id)?.balance : null,
          ...clientSessionState(session.id)
        });

        broadcastAdminUpdate();
        logAuditEvent(fromPc.club_id || clubId || 1, req.user.id, 'PC_SWAP', {
          sessionId: session.id,
          fromComputerId: fromPcId,
          toComputerId: toPcId,
          fromName: fromPc.name || fromPcId,
          toName: toPc.name || toPcId,
          customerName: session.customer_name || 'Mijoz',
          remainingSeconds, carriedAmount, transferredAt
        });

        sendJson(res, 200, {
          success: true,
          sessionId: session.id,
          fromComputerId: fromPcId,
          toComputerId: toPcId,
          remainingSeconds, isPostpaid, carriedAmount, transferredAt, destinationOnline,
          endsAt: session.ends_at
        });
      } catch (err) {
        sendJson(res, err.statusCode || err.status || (err.code === 'TARIFF_NOT_CONFIGURED' ? 400 : 500), { error: 'Kompyuterni almashtirishda xatolik: ' + err.message,code:err.code });
      }
    });
    return;
  }

  // ==========================================================================
  // 4. POST /api/computers/:id/power (va /api/computers/power, Tenant scoped)
  // ==========================================================================
  const powerMatch = url.pathname.match(/^\/api\/computers\/([^/]+)\/power$/);
  if ((powerMatch || url.pathname === '/api/computers/power') && req.method === 'POST') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'], permission: 'computers:manage' })) return;
    const clubId = getTenantClubId(req);

    readBody(req, async (data) => {
      try {
        const rawTarget = powerMatch ? powerMatch[1] : (data.computerId || data.id);
        const action = String(data.action || '').trim().toLowerCase();

        if (!rawTarget || !action) {
          sendJson(res, 400, { error: 'computerId va action ("shutdown", "reboot", "lock", "unlock", "wake") ko\'rsatilishi shart.' });
          return;
        }

        const pcId = resolvePcId(rawTarget);
        const pc = db.prepare('SELECT * FROM computers WHERE id = ?').get(pcId);

        if (!pc) {
          sendJson(res, 404, { error: `Kompyuter (${pcId}) topilmadi.` });
          return;
        }

        if (clubId !== null && pc.club_id !== clubId) {
          sendJson(res, 403, { error: 'Boshqa klub kompyuterini boshqarish taqiqlangan.' });
          return;
        }

        const cmd = action.toUpperCase();

        if (['SHUTDOWN', 'REBOOT', 'LOCK', 'UNLOCK'].includes(cmd)) {
          if (!ClientManager.isConnected(pcId)) return sendJson(res,409,{error:'Client bilan aloqa yo‘q. Yoqish uchun Wake-on-LAN amalini tanlang.'});
          let settlement = null;
          const active = db.prepare("SELECT id,customer_name FROM sessions WHERE computer_id=? AND status='ACTIVE'").get(pcId);
          if (['SHUTDOWN','REBOOT'].includes(cmd) && active) {
            if (!['close','keep'].includes(data.sessionDecision) || data.sessionId !== active.id) {
              const preview = BarLedgerService.getSessionCheckoutPreview(active.id,pc.club_id);
              return sendJson(res,409,{code:'ACTIVE_SESSION_CONFIRMATION_REQUIRED',error:'Faol seans uchun tanlov kerak.',session:{sessionId:active.id,computerName:pc.name,customerName:active.customer_name,amountToCollect:preview.amountToCollect}});
            }
            if (data.sessionDecision === 'close') {
              if (!authenticate(req,res,{permission:'session:manage'})) return;
              settlement=BarLedgerService.executeSessionCheckout({target:active.id,paymentMethod:data.paymentMethod||'CASH',cashierUserId:req.user.id,clubId:pc.club_id,broadcastUpdate:broadcastAdminUpdate});
            }
          } else if (['SHUTDOWN','REBOOT'].includes(cmd) && data.sessionId) {
            return sendJson(res,409,{error:'Seans holati o‘zgargan. Kompyuter holatini yangilab, qayta tanlang.'});
          }
          if (!ClientManager.send(pcId, 'POWER_COMMAND', { command: cmd, action: cmd })) return sendJson(res,409,{error:'Clientga buyruq yuborilmadi.'});

          if (cmd === 'SHUTDOWN') {
            db.prepare("UPDATE computers SET status = 'OFFLINE', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(pcId);
          } else if (cmd === 'LOCK') {
            db.prepare("UPDATE computers SET status = 'LOCKED', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(pcId);
          } else if (cmd === 'UNLOCK') {
            db.prepare("UPDATE computers SET status = 'AVAILABLE', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(pcId);
          }

          broadcastAdminUpdate();
          logAuditEvent(pc.club_id || clubId || 1, null, 'POWER_ACTION', {
            computerId: pcId,
            pcNumber: pc.pc_number,
            name: pc.name,
            action: cmd
          });

          sendJson(res, 200, {
            success: true,
            computerId: pcId,
            action: cmd,
            sessionDecision: active ? data.sessionDecision : null,
            settlement,
            message: `${pc.name || pcId} ga ${cmd} masofaviy buyrug'i muvaffaqiyatli jo'natildi.`
          });
          return;
        } else if (action === 'wake') {
          const mac = pc.mac_address;
          if (!mac) {
            sendJson(res, 400, { error: `Kompyuter (${pc.name || pcId}) uchun MAC manzil bazada mavjud emas.` });
            return;
          }

          const result = await sendWakeOnLan(mac, data.broadcastIp || '255.255.255.255', data.port || 9);
          logAuditEvent(pc.club_id || clubId || 1, null, 'POWER_ACTION', {
            computerId: pcId,
            pcNumber: pc.pc_number,
            name: pc.name,
            action: 'WAKE'
          });
          sendJson(res, 200, {
            success: true,
            computerId: pcId,
            macAddress: mac,
            bytesSent: result.bytesSent,
            message: `${pc.name || pcId} uchun Wake-on-LAN Magic Packet muvaffaqiyatli tarmoqqa yuborildi.`
          });
          return;
        } else {
          sendJson(res, 400, { error: `Noma'lum amal: "${action}".` });
          return;
        }
      } catch (err) {
        sendJson(res, 500, { error: 'Quvvat buyrug\'ini bajarishda xatolik: ' + err.message });
      }
    });
    return;
  }

  // POST /api/messages/send
  if (url.pathname === '/api/messages/send' && req.method === 'POST') {
    if (!authenticate(req, res, { permission: 'message:send' })) return;
    readBody(req, async (data) => {
      try {
        const { computerId } = data;
        const message = typeof data.message === 'string' ? data.message.trim() : '';
        const title = typeof data.title === 'string' ? data.title.trim() : 'Softech';
        if (!message || message.length > 2000 || title.length > 120) return sendJson(res,400,{error:'Xabar 1-2000, sarlavha 120 tagacha belgi bo‘lishi kerak.'});
        if (!['string','number'].includes(typeof computerId)) return sendJson(res,400,{error:'Kompyuterni tanlang.'});
        const pc = db.prepare('SELECT * FROM computers WHERE id = ?').get(computerId);
        if (!pc) return sendJson(res,404,{error:'Kompyuter topilmadi.'});
        const clubId = getTenantClubId(req);
        if (clubId !== null && pc.club_id !== clubId) return sendJson(res,403,{error:'Boshqa klub kompyuteriga xabar yuborish taqiqlangan.'});
        const client = [...ClientManager.clients.values()].find(c => String(c.pcId) === String(pc.id));
        const status = await deliverScreenMessage(client?.socket,{title:title || 'Softech',message});
        if (status === 'offline') return sendJson(res,409,{error:'Client bilan aloqa yo‘q. Kompyuter va client dasturini tekshiring.'});
        if (status !== 'displayed') return sendJson(res,504,{error:'Xabar ko‘rsatilgani tasdiqlanmadi. Client versiyasi va ulanishini tekshiring; xabar yetib borgan bo‘lishi mumkin.'});
        sendJson(res,200,{success:true,status:'displayed'});
      } catch { sendJson(res,500,{error:'Xabar yuborishda xatolik.'}); }
    });
    return;
  }

  // ==========================================================================
  // MULTI-PC (BATCH) SESSION STARTER (Tenant scoped)
  // POST /api/sessions/batch-start
  // ==========================================================================
  if (url.pathname === '/api/sessions/batch-start' && req.method === 'POST') {
    if (!authenticate(req, res, { permission: 'session:manage' })) return;
    const currentUserId = req.user.id;
    const clubId = req.user.clubId || 1;

    readBody(req, async (data) => {
      try {
        const {
          computerIds = [],
          mode = 'HOURS',
          value,
          paymentType = 'CASH',
          customerName = 'Guruh Seansi',
          customerId = null
        } = data;

        if (!Array.isArray(computerIds) || computerIds.length === 0) {
          sendJson(res, 400, { error: 'Kamida bitta kompyuter tanlanishi kerak.' });
          return;
        }

        const normalizedMode = String(mode).toUpperCase();
        const startedAt = sessionStartTime(data);
        const isPostpaid = ['POSTPAID','VIP'].includes(normalizedMode);
        if (isPostpaid && !getClubSettings(clubId).vip_enabled) throw new Error('VIP Postpaid faol emas.');
        const plans = computerIds.map(rawId => {
          const number = /^\d+$/.test(String(rawId)) ? Number(rawId) : -1;
          const pc = db.prepare('SELECT * FROM computers WHERE club_id=? AND (id=? OR name=? OR pc_number=?) ORDER BY CASE WHEN id=? THEN 0 ELSE 1 END LIMIT 1')
            .get(clubId,String(rawId),String(rawId),number,String(rawId));
          if (!pc) throw new Error('Kompyuter topilmadi.');
          if (db.prepare("SELECT id FROM sessions WHERE computer_id=? AND status='ACTIVE'").get(pc.id)) throw new Error('Kompyuter band.');
          const zoneId = resolveZoneIdForComputer(pc.id,clubId);
          const rate = requireRateForMoment(startedAt,isPostpaid,clubId,zoneId);
          if (isPostpaid && rate.isVipPostpaidAllowed === false) throw new Error('Xonada Postpaid taqiqlangan.');
          let calc;
          if (isPostpaid) calc = {totalMinutes:1440,totalAmount:0,endTime:new Date(startedAt.getTime()+86400000).toISOString()};
          else calc = prepaidQuote(data,startedAt,clubId,zoneId);
          return {pcId:pc.id,rate,perPcAmount:calc.totalAmount,perPcDurationMins:calc.totalMinutes,endsAt:new Date(calc.endTime),prepaidRates:isPostpaid?null:freezePrepaidRates(pc.id,startedAt,calc.endTime)};
        });
        if (new Set(plans.map(p=>p.pcId)).size !== plans.length) throw new Error('Kompyuter takroran tanlangan.');
        if ((normalizedMode === 'CLIENT' || paymentType === 'BALANCE') && !db.prepare("SELECT id FROM users WHERE id=? AND club_id=? AND role='client'").get(customerId,clubId)) throw new Error('Mijoz hisobi topilmadi.');
        const totalAmountAllPcs = plans.reduce((sum,p)=>sum+p.perPcAmount,0);
        const results = [], notifications = [];
        db.exec('BEGIN IMMEDIATE');
        // Agar CLIENT bo'lsa va balansdan to'lansa
        if (paymentType === 'BALANCE') {
          if(isPostpaid) throw new Error('Postpaid guruhni balansdan oldindan to‘lab bo‘lmaydi.');
          const debit=db.prepare('UPDATE users SET balance=balance-? WHERE id=? AND club_id=? AND balance>=?').run(totalAmountAllPcs,customerId,clubId,totalAmountAllPcs);
          if(debit.changes!==1)throw new Error('Mijoz balansi yetarli emas.');

        }

        // Standart soatlik tarif
        const defaultTariff = db.prepare('SELECT id, name FROM tariffs WHERE club_id = ? ORDER BY price_per_hour ASC LIMIT 1').get(clubId)
          || db.prepare('SELECT id, name FROM tariffs ORDER BY price_per_hour ASC LIMIT 1').get();

        for (const {pcId, rate, perPcAmount, perPcDurationMins, endsAt, prepaidRates} of plans) {
          assertBookingAvailability(db,{clubId,computerId:pcId,start:startedAt.toISOString(),end:endsAt.toISOString(),openEnded:isPostpaid});
          const sessionId = `ses_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
          const notes = paymentType === 'BALANCE' ? 'CLIENT_BALANCE_PREPAID:'+customerId : isPostpaid ? 'POSTPAID' : `BATCH_${normalizedMode}`;

          // 1. Sessiya (club_id bilan)
          db.prepare(`
            INSERT INTO sessions (id, club_id, computer_id, tariff_id, user_id, customer_name, started_at, ends_at, total_amount, paid_amount, status, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
          `).run(
            sessionId,
            clubId,
            pcId,
            rate.tariffId || defaultTariff?.id || 'trf_standard_1h',
            customerId || null,
            customerName,
            startedAt.toISOString(),
            endsAt.toISOString(),
            perPcAmount,
            isPostpaid ? 0 : perPcAmount,
            notes
          );

          if(prepaidRates)db.prepare('UPDATE sessions SET prepaid_rate_plan=? WHERE id=?').run(JSON.stringify(prepaidRates),sessionId);
          if (paymentType === 'BALANCE') db.prepare("INSERT INTO client_transactions (club_id,user_id,amount,type,payment_method,category,session_id) VALUES (?,?,?,'SESSION_DEDUCT','BALANCE','GAME',?)").run(clubId,customerId,perPcAmount,sessionId);

          // 2. Tranzaksiya (club_id bilan)
          if (!isPostpaid && perPcAmount > 0 && paymentType !== 'BALANCE') {
            const validPayType = ['CASH', 'CARD', 'CLICK', 'PAYME'].includes(paymentType) ? paymentType : 'CASH';
            db.prepare(`
              INSERT INTO transactions (id, club_id, session_id, amount, payment_type, payment_method, transaction_type, created_by)
              VALUES (?, ?, ?, ?, ?, ?, 'PREPAID', ?)
            `).run(`tx_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`, clubId, sessionId, perPcAmount, validPayType, validPayType, String(currentUserId));
          }

          // 3. Kompyuter statusi
          const targetBatchPc = db.prepare('SELECT id, status, mac_address, name FROM computers WHERE id = ?').get(pcId);

          db.prepare(`
            UPDATE computers 
            SET status = 'OCCUPIED', current_session_id = ? 
            WHERE id = ?
          `).run(sessionId, pcId);

          notifications.push(async () => {
          const wake=await autoWakeComputer({...targetBatchPc,id:pcId},{isConnected:id=>ClientManager.isConnected(id),sendWake:sendWakeOnLan});
          const result=results.find(r=>r.computerId===pcId);if(result)result.wake=wake;
          if (!sessionStillOnPc(sessionId,pcId)) return;

          // 4. WebSocket signal Client Agent ga
          ClientManager.send(pcId, 'START_SESSION', {
            sessionId,
            tariffName: isPostpaid ? 'VIP Postpaid' : 'Guruh Seansi',
            startedAt: startedAt.getTime(),
            endsAt: endsAt.getTime(),
            remainingSeconds: isPostpaid ? -1 : Math.round(perPcDurationMins * 60),
            customerName,
            ...clientSessionState(sessionId)
          });

          });
          results.push({
            computerId: pcId,
            sessionId,
            amount: perPcAmount, durationMinutes: perPcDurationMins,
            status: 'STARTED'
          });
        }

        db.exec('COMMIT');
        await Promise.all(notifications.map(notify=>notify()));
        broadcastAdminUpdate();
        sendJson(res, 201, {
          success: true,
          mode: normalizedMode,
          count: results.length,
          startedComputersCount: results.length,
          perPcDurationMinutes: plans[0].perPcDurationMins,
          perPcAmount: plans.every(p=>p.perPcAmount===plans[0].perPcAmount) ? plans[0].perPcAmount : null,
          totalAmount: totalAmountAllPcs,
          isPostpaid,
          results
        });
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch {}
        sendJson(res, err.statusCode || (['TARIFF_NOT_CONFIGURED','INVALID_SESSION_QUOTE'].includes(err.code) ? 400 : 500), { error: 'Guruh seansini ochishda xatolik: ' + err.message,code:err.code });
      }
    });
    return;
  }

  // ==========================================================================
  // CLIENT PREPAID BALANCE & TOPUP ENDPOINTS
  // ==========================================================================

  if (/^\/api\/clients\/\d+\/credentials$/.test(url.pathname) && req.method === 'PUT') {
    if (!authenticate(req,res,{roles:['superadmin','club_owner','administrator'],permission:'customers:view'})) return;
    readBody(req,body=>{
      try {
        const result=updateCustomerCredentials({clubId:req.user.clubId||1,userId:Number(url.pathname.split('/')[3]),username:body.username,password:body.password});
        ClientManager.broadcast('ADMIN_DATA_UPDATED',{timestamp:Date.now(),customerId:result.userId});
        sendJson(res,200,result);
      } catch(error) {sendJson(res,error.status||500,{error:error.status?error.message:'Hisobni saqlashda xatolik.'});}
    });
    return;
  }

  // POST /api/clients/topup — Kassir mijoz balansiga naqd/click orqali pul kiritishi (Tenant scoped)
  if (url.pathname === '/api/clients/topup' && req.method === 'POST') {
    if (!authenticate(req, res, { permission: 'customers:view' })) return;
    const currentUserId = req.user.id;
    const clubId = req.user.clubId || 1;

    readBody(req, (data) => {
      try {
        const { userId, amount, paymentMethod = 'CASH', requestId } = data;
        const numAmount = Number(amount);

        if (!userId || !Number.isFinite(numAmount) || numAmount <= 0) {
          sendJson(res, 400, { error: 'Foydalanuvchi ID va to\'g\'ri summa kiritilishi shart.', operationNotApplied: true, requestId });
          return;
        }

        const validMethod = ['CASH', 'CLICK', 'CARD'].includes(paymentMethod) ? paymentMethod : 'CASH';

        // 1. users jadvalida tekshirish (o'z klubi mijozimi)
        const user = req.user.role === 'superadmin'
          ? db.prepare('SELECT id, club_id, username, balance FROM users WHERE id = ?').get(userId)
          : db.prepare('SELECT id, club_id, username, balance FROM users WHERE id = ? AND club_id = ?').get(userId, clubId);

        if (!user) {
          sendJson(res, 404, { error: 'Bunday mijoz topilmadi.', operationNotApplied: true, requestId });
          return;
        }

        const result = runMoneyOperation(db, {
          clubId: user.club_id || clubId, actorId: currentUserId, operation: 'TOPUP', requestId,
          payload: { userId, amount, paymentMethod }
        }, () => {
          const balance = db.prepare('SELECT balance FROM users WHERE id=?').get(userId);
          const newBalance = Number(balance.balance || 0) + numAmount;
          db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(newBalance, userId);

          // 2. client_transactions ga yozish (club_id bilan)
          db.prepare(`
            INSERT INTO client_transactions (club_id, user_id, amount, type, payment_method)
            VALUES (?, ?, ?, 'TOPUP', ?)
          `).run(user.club_id || clubId, userId, numAmount, validMethod);

          // 3. Umumiy kassa tranzaksiyasiga ham kiritish (club_id bilan)
          db.prepare(`
            INSERT INTO transactions (id, club_id, session_id, amount, payment_type, created_by, notes)
            VALUES (?, ?, null, ?, ?, ?, ?)
          `).run(`tx_topup_${crypto.randomUUID()}`, user.club_id || clubId, numAmount, validMethod, String(currentUserId), `CLIENT_TOPUP:${user.username}`);

          return { status: 200, body: {
            success: true,
            userId,
            username: user.username,
            addedAmount: numAmount,
            newBalance,
            paymentMethod: validMethod
          } };
        });
        // A disconnected screen must not turn a committed top-up into an error.
        try { broadcastAdminUpdate(); } catch (error) { console.warn('[Top-up notification]', error.message); }
        sendJson(res, result.status, { ...result.body, replayed: result.replayed });
      } catch (err) {
        sendJson(res, err.statusCode || 500, { error: 'Balans to\'ldirishda xatolik: ' + err.message,
          ...(err.operationNotApplied ? { operationNotApplied: true, requestId: data.requestId } : {}) });
      }
    });
    return;
  }

  // POST /api/clients/login-session — Klient kompyuteridan kelgan so'rov: login va parol bilan avtomatik o'z balansi hisobidan seans boshlash
  if (url.pathname === '/api/clients/login-session' && req.method === 'POST') {
    readBody(req,data=>{
      try {
        const pcId=resolvePcId(data.computerId);
        const result=startMemberSession(pcId,data.username,data.password,data.durationMinutes);
        ClientManager.send(pcId,'CLIENT_LOGIN_SUCCESS',result);
        ClientManager.send(pcId,'START_SESSION',result);
        broadcastAdminUpdate();sendJson(res,200,{success:true,...result});
      } catch(error){sendJson(res,400,{error:error.message});}
    });
    return;
  }

  // ==========================================================================
  // BAR & BUFET REST API ENDPOINTS
  // ==========================================================================

  // 1. GET /api/bar/items & POST /api/bar/items
  if (url.pathname === '/api/bar/items' && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req);
    const category = url.searchParams.get('category');
    const showAll = url.searchParams.get('all') === '1' || url.searchParams.get('all') === 'true';

    try {
      let query = 'SELECT * FROM bar_items WHERE 1=1';
      const params = [];

      if (clubId !== null) {
        query += ' AND club_id = ?';
        params.push(clubId);
      }
      if (!showAll) {
        query += ' AND is_active = 1';
      }
      if (category) {
        query += ' AND category = ?';
        params.push(category);
      }
      query += ' ORDER BY category ASC, name ASC';

      const items = db.prepare(query).all(...params);
      const formatted = items.map(item => ({
        id: item.id,
        clubId: item.club_id,
        name: item.name,
        category: item.category || 'DRINKS',
        buyPrice: Number(item.buy_price || 0),
        sellPrice: Number(item.sell_price || 0),
        stockQuantity: Number(item.stock_quantity || 0),
        isActive: Boolean(item.is_active),
        createdAt: item.created_at
      }));

      sendJson(res, 200, { success: true, items: formatted });
    } catch (err) {
      sendJson(res, 500, { error: 'Bar tovarlarini olishda xatolik: ' + err.message });
    }
    return;
  }

  if (url.pathname === '/api/bar/items' && req.method === 'POST') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'] })) return;
    const clubId = req.user.clubId || 1;

    readBody(req, (body) => {
      try {
        const finalName = String(body.name || '').trim();
        const finalCategory = String(body.category || 'DRINKS').toUpperCase();
        const finalBuy = parseFloat(body.buyPrice !== undefined ? body.buyPrice : (body.buy_price !== undefined ? body.buy_price : 0)) || 0;
        const finalSell = parseFloat(body.sellPrice !== undefined ? body.sellPrice : (body.sell_price !== undefined ? body.sell_price : 0)) || 0;
        const finalStock = parseInt(body.stockQuantity !== undefined ? body.stockQuantity : (body.stock_quantity !== undefined ? body.stock_quantity : 0), 10) || 0;
        const finalActive = (body.isActive !== undefined || body.is_active !== undefined) ? (Boolean(body.isActive ?? body.is_active) ? 1 : 0) : 1;

        if (!finalName || finalSell <= 0) {
          sendJson(res, 400, { error: 'Tovar nomi va sotish narxi kiritilishi shart.' });
          return;
        }

        const stmt = db.prepare(`
          INSERT INTO bar_items (club_id, name, category, buy_price, sell_price, stock_quantity, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        const result = stmt.run(clubId, finalName, finalCategory, finalBuy, finalSell, finalStock, finalActive);
        const newItemId = Number(result.lastInsertRowid);

        broadcastAdminUpdate();
        sendJson(res, 201, {
          success: true,
          item: {
            id: newItemId,
            clubId,
            name: finalName,
            category: finalCategory,
            buyPrice: finalBuy,
            sellPrice: finalSell,
            stockQuantity: finalStock,
            isActive: Boolean(finalActive)
          }
        });
      } catch (err) {
        sendJson(res, 500, { error: 'Tovar qo\'shishda xatolik: ' + err.message });
      }
    });
    return;
  }

  // 2. PUT /api/bar/items/:id & DELETE /api/bar/items/:id
  const barItemMatch = url.pathname.match(/^\/api\/bar\/items\/(\d+)$/);
  if (barItemMatch && req.method === 'PUT') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'] })) return;
    const targetId = parseInt(barItemMatch[1], 10);
    const clubId = getTenantClubId(req);

    readBody(req, (body) => {
      try {
        const { name, category, buyPrice, buy_price, sellPrice, sell_price, stockQuantity, stock_quantity, isActive, is_active } = body;
        const item = clubId === null
          ? db.prepare('SELECT * FROM bar_items WHERE id = ?').get(targetId)
          : db.prepare('SELECT * FROM bar_items WHERE id = ? AND club_id = ?').get(targetId, clubId);

        if (!item) {
          sendJson(res, 404, { error: 'Tovar topilmadi.' });
          return;
        }

        const newName = name !== undefined ? String(name).trim() : item.name;
        const newCategory = category !== undefined ? String(category).toUpperCase() : item.category;
        const newBuy = (buyPrice !== undefined || buy_price !== undefined) ? parseFloat(buyPrice ?? buy_price) : item.buy_price;
        const newSell = (sellPrice !== undefined || sell_price !== undefined) ? parseFloat(sellPrice ?? sell_price) : item.sell_price;
        const newStock = (stockQuantity !== undefined || stock_quantity !== undefined) ? parseInt(stockQuantity ?? stock_quantity, 10) : item.stock_quantity;
        const newActive = (isActive !== undefined || is_active !== undefined) ? (Boolean(isActive ?? is_active) ? 1 : 0) : item.is_active;

        db.prepare(`
          UPDATE bar_items 
          SET name = ?, category = ?, buy_price = ?, sell_price = ?, stock_quantity = ?, is_active = ?
          WHERE id = ?
        `).run(newName, newCategory, newBuy, newSell, newStock, newActive, targetId);

        broadcastAdminUpdate();
        sendJson(res, 200, {
          success: true,
          item: {
            id: targetId,
            clubId: item.club_id,
            name: newName,
            category: newCategory,
            buyPrice: Number(newBuy),
            sellPrice: Number(newSell),
            stockQuantity: Number(newStock),
            isActive: Boolean(newActive)
          }
        });
      } catch (err) {
        sendJson(res, 500, { error: 'Tovarni yangilashda xatolik: ' + err.message });
      }
    });
    return;
  }

  if (barItemMatch && req.method === 'DELETE') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'] })) return;
    const targetId = parseInt(barItemMatch[1], 10);
    const clubId = getTenantClubId(req);

    try {
      if (clubId === null) {
        db.prepare('DELETE FROM bar_items WHERE id = ?').run(targetId);
      } else {
        db.prepare('DELETE FROM bar_items WHERE id = ? AND club_id = ?').run(targetId, clubId);
      }

      broadcastAdminUpdate();
      sendJson(res, 200, { success: true, deletedId: targetId });
    } catch (err) {
      sendJson(res, 500, { error: 'Tovarni o\'chirishda xatolik: ' + err.message });
    }
    return;
  }

  // 3. POST /api/bar/orders (Yangi savdo) & GET /api/bar/orders (Oxirgi sotuvlar)
  if (url.pathname === '/api/bar/orders' && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req);
    const limit = parseInt(url.searchParams.get('limit') || '50', 10);

    try {
      const orders = clubId === null
        ? db.prepare(`
            SELECT o.*,
              (SELECT json_group_array(json_object(
                'id', oi.id,
                'bar_item_id', oi.bar_item_id,
                'item_name', oi.item_name,
                'quantity', oi.quantity,
                'unit_price', oi.unit_price,
                'total_price', oi.total_price
              )) FROM bar_order_items oi WHERE oi.order_id = o.id) as items_json
            FROM bar_orders o
            ORDER BY o.id DESC LIMIT ?
          `).all(limit)
        : db.prepare(`
            SELECT o.*,
              (SELECT json_group_array(json_object(
                'id', oi.id,
                'bar_item_id', oi.bar_item_id,
                'item_name', oi.item_name,
                'quantity', oi.quantity,
                'unit_price', oi.unit_price,
                'total_price', oi.total_price
              )) FROM bar_order_items oi WHERE oi.order_id = o.id) as items_json
            FROM bar_orders o
            WHERE o.club_id = ?
            ORDER BY o.id DESC LIMIT ?
          `).all(clubId, limit);

      const formatted = orders.map(ord => {
        let items = [];
        try {
          items = JSON.parse(ord.items_json || '[]');
        } catch {}
        return {
          id: ord.id,
          clubId: ord.club_id,
          orderNumber: ord.order_number,
          computerId: ord.computer_id,
          sessionId: ord.session_id,
          userId: ord.user_id,
          totalAmount: Number(ord.total_amount || 0),
          approvalStatus: ord.approval_status,
          paymentStatus: ord.payment_status,
          paymentMethod: ord.payment_method,
          createdAt: ord.created_at,
          items
        };
      });

      sendJson(res, 200, { success: true, orders: formatted });
    } catch (err) {
      sendJson(res, 500, { error: 'Buyurtmalarni olishda xatolik: ' + err.message });
    }
    return;
  }

  if (url.pathname === '/api/bar/orders' && req.method === 'POST') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'] })) return;
    const currentUserId = req.user.id;
    const clubId = req.user.clubId || 1;

    readBody(req, (body) => {
      try {
        const {
          items = [],
          paymentMethod = 'CASH',
          paymentStatus = 'PAID',
          computerId = null,
          sessionId = null,
          userId = null,
          requestId
        } = body;

        if (!Array.isArray(items) || items.length === 0) {
          sendJson(res, 400, { error: 'Kamida bitta tovar tanlanishi shart.', operationNotApplied: true, requestId });
          return;
        }

        const validPayMethod = ['CASH', 'CARD', 'CLIENT_BALANCE', 'ON_PC_SESSION'].includes(paymentMethod) ? paymentMethod : 'CASH';
        const validPayStatus = ['PAID', 'PENDING_AT_CHECKOUT', 'CANCELLED'].includes(paymentStatus) ? paymentStatus : 'PAID';

        const result = runMoneyOperation(db, {
          clubId, actorId: currentUserId, operation: 'BAR_SALE', requestId,
          payload: { items, paymentMethod, paymentStatus, computerId, sessionId, userId }
        }, () => {
          if(validPayMethod==='CLIENT_BALANCE'){
            const client=db.prepare("SELECT id FROM users WHERE id=? AND club_id=? AND role='client'").get(userId||null,clubId);
            if(!client)throw new Error('Balansdan to‘lash uchun shu klub mijozini tanlang.');
          }
          let targetPc = null;
          if(validPayMethod==='ON_PC_SESSION'){
            const reference = String(computerId || '');
            const number = /^(?:PC-)?\d+$/i.test(reference) ? Number(reference.replace(/^PC-/i, '')) : -1;
            targetPc=db.prepare("SELECT c.current_session_id, c.pc_number FROM computers c JOIN sessions s ON s.id=c.current_session_id AND s.status='ACTIVE' WHERE c.club_id=? AND (c.id=? OR c.pc_number=?) ORDER BY CASE WHEN c.id=? THEN 0 ELSE 1 END LIMIT 1").get(clubId,reference,number,reference);
            if(!targetPc||sessionId&&sessionId!==targetPc.current_session_id)throw new Error('Bar qarzi uchun faol va mos kompyuter seansini tanlang.');
          }
          let calculatedTotal = 0;
          const processedItems = [];

          // 1. Tovar mavjudligi va qoldig'ini tekshirish
          for (const itemRequest of items) {
            const bItemId = parseInt(itemRequest.barItemId || itemRequest.id, 10);
            const reqQty = Number(itemRequest.quantity ?? itemRequest.count ?? 1);

            if (!bItemId || !Number.isInteger(reqQty) || reqQty <= 0) {
              throw new Error('Noto\'g\'ri tovar yoki miqdor tanlangan.');
            }

            const barProduct = db.prepare('SELECT * FROM bar_items WHERE id = ? AND club_id = ?').get(bItemId, clubId);
            if (!barProduct) {
              throw new Error(`ID=${bItemId} tovar topilmadi.`);
            }

            if (barProduct.stock_quantity < reqQty) {
              throw new Error(`Omborda yetarli mahsulot yo'q: "${barProduct.name}" (Qoldiq: ${barProduct.stock_quantity} dona, so'raldi: ${reqQty} dona).`);
            }

            const unitPrice = Number(barProduct.sell_price);
            const lineTotal = unitPrice * reqQty;
            calculatedTotal += lineTotal;

            processedItems.push({
              barItemId: bItemId,
              itemName: barProduct.name,
              quantity: reqQty,
              unitPrice,
              buyPrice: Number(barProduct.buy_price || 0),
              totalPrice: lineTotal
            });
          }

          // 2. Agar CLIENT_BALANCE orqali to'lanayotgan bo'lsa, mijoz balansini tekshirish va yechish
          if (validPayMethod === 'CLIENT_BALANCE' && validPayStatus === 'PAID') {
            if (!userId) {
              throw new Error('Mijoz ID kiritilishi shart.');
            }
            const userRow = db.prepare('SELECT balance FROM users WHERE id = ? AND club_id = ?').get(userId, clubId);
            if (!userRow || Number(userRow.balance) < calculatedTotal) {
              throw new Error(`Mijoz balansi (${userRow?.balance || 0} UZS) to'lov uchun yetarli emas (${calculatedTotal} UZS).`);
            }
            db.prepare('UPDATE users SET balance = balance - ? WHERE id = ?').run(calculatedTotal, userId);
            db.prepare(`
              INSERT INTO client_transactions (club_id, user_id, amount, type, payment_method, category)
              VALUES (?, ?, ?, 'SESSION_DEDUCT', 'BALANCE', 'BAR')
            `).run(clubId, userId, calculatedTotal);
          }

          // 3. Ombor qoldiqlarini kamaytirish (stock_quantity = stock_quantity - quantity)
          const updateStockStmt = db.prepare('UPDATE bar_items SET stock_quantity = stock_quantity - ? WHERE id = ? AND stock_quantity >= ?');
          for (const pItem of processedItems) {
            if (updateStockStmt.run(pItem.quantity, pItem.barItemId, pItem.quantity).changes !== 1) throw new Error('Omborda yetarli mahsulot yoq.');
          }

          // 4. bar_orders jadvaliga yozish
          const orderNum = `ORD-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
          
          let targetSessionId = sessionId;
          let targetCompNum = computerId ? parseInt(String(computerId).replace(/\D/g, ''), 10) : null;
          let effectivePayStatus = validPayStatus;

          if (validPayMethod === 'ON_PC_SESSION') {
            effectivePayStatus = 'PENDING_AT_CHECKOUT';
            targetSessionId = targetPc.current_session_id;
            targetCompNum = targetPc.pc_number;
          }

          const insertOrderStmt = db.prepare(`
            INSERT INTO bar_orders (club_id, order_number, computer_id, session_id, user_id, total_amount, payment_status, payment_method)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `);
          const orderRes = insertOrderStmt.run(clubId, orderNum, targetCompNum, targetSessionId, userId || null, calculatedTotal, effectivePayStatus, validPayMethod);
          const orderId = Number(orderRes.lastInsertRowid);
          if (effectivePayStatus === 'PAID') db.prepare('UPDATE bar_orders SET paid_at=CURRENT_TIMESTAMP WHERE id=?').run(orderId);

          // 5. bar_order_items jadvaliga har bir tovar tarkibini yozish
          const insertItemStmt = db.prepare(`
            INSERT INTO bar_order_items (order_id, bar_item_id, item_name, quantity, unit_price, total_price, buy_price)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `);
          for (const pItem of processedItems) {
            insertItemStmt.run(orderId, pItem.barItemId, pItem.itemName, pItem.quantity, pItem.unitPrice, pItem.totalPrice, pItem.buyPrice);
          }

          // 6. Kassa tranzaksiyasiga kiritish (agar naqd yoki karta bilan PAID bo'lsa)
          if (effectivePayStatus === 'PAID' && (validPayMethod === 'CASH' || validPayMethod === 'CARD')) {
            db.prepare(`
              INSERT INTO transactions (id, club_id, session_id, amount, payment_type, payment_method, transaction_type, created_by, notes)
              VALUES (?, ?, ?, ?, ?, ?, 'BAR_SALE', ?, ?)
            `).run(`tx_bar_${crypto.randomUUID()}`, clubId, targetSessionId, calculatedTotal, validPayMethod, validPayMethod, String(currentUserId), `BAR_SALE:${orderNum}`);
          }

          // 7. Agar kompyuter seansiga (ON_PC_SESSION) yozilgan bo'lsa, sessiyaga qo'shish
          if (validPayMethod === 'ON_PC_SESSION' && targetSessionId) {
            db.prepare(`
              UPDATE sessions 
              SET notes = COALESCE(notes, '') || ' | BAR:' || ? 
              WHERE id = ?
            `).run(orderNum, targetSessionId);
          }

          return { status: 201, body: {
            success: true,
            order: {
              id: orderId,
              orderNumber: orderNum,
              totalAmount: calculatedTotal,
              paymentMethod: validPayMethod,
              paymentStatus: effectivePayStatus,
              computerId,
              sessionId,
              items: processedItems
            }
          } };
        });
        // The receipt is already durable. Audit/push failures cannot report a
        // failed sale or produce another audit entry when that sale is retried.
        if (!result.replayed) try {
          const order = result.body.order;
          logAuditEvent(clubId, null, 'BAR_SALE', {
            orderId: order.id, orderNumber: order.orderNumber, totalAmount: order.totalAmount,
            paymentMethod: order.paymentMethod, paymentStatus: order.paymentStatus,
            computerId, sessionId, itemsCount: order.items.length,
            items: order.items.map(i => `${i.itemName} x${i.quantity}`)
          });
        } catch (error) { console.warn('[Bar audit]', error.message); }
        try { broadcastAdminUpdate(); } catch (error) { console.warn('[Bar notification]', error.message); }
        sendJson(res, result.status, { ...result.body, replayed: result.replayed });
      } catch (err) {
        sendJson(res, err.statusCode || 400, { error: 'Bar buyurtmasini yaratishda xatolik: ' + err.message,
          ...(err.operationNotApplied ? { operationNotApplied: true, requestId: body.requestId } : {}) });
      }
    });
    return;
  }

  const barPayMatch=url.pathname.match(/^\/api\/bar\/orders\/(\d+)\/pay$/);
  if(barPayMatch && req.method==='POST'){
    if(!authenticate(req,res,{roles:['superadmin','club_owner','administrator']}))return;
    readBody(req,data=>{
      try{
        const result=payPendingBarOrder(Number(barPayMatch[1]),req.user.clubId||1,data.paymentMethod,req.user.id);
        broadcastAdminUpdate();sendJson(res,200,result);
      }catch(error){sendJson(res,400,{error:error.message});}
    });return;
  }

  // 3b. POST /api/bar/orders/confirm (Mijozning bar buyurtmasini tasdiqlash)
  if (url.pathname === '/api/bar/orders/confirm' && req.method === 'POST') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'] })) return;
    const currentUserId = req.user.id;
    const clubId = req.user.clubId || 1;

    readBody(req, (body) => {
      try {
        const { orderId, orderNumber, pcNumber } = body;
        const order = db.prepare('SELECT * FROM bar_orders WHERE (id = ? OR order_number = ?) AND (club_id = ? OR club_id IS NULL)').get(orderId ?? null, orderNumber ?? null, clubId);

        if (!order) {
          sendJson(res, 404, { error: 'Buyurtma topilmadi.' });
          return;
        }

        try {
          const pcNum = order.computer_id;
          const pcRow = db.prepare('SELECT id FROM computers WHERE pc_number = ? AND club_id = ?').get(pcNum, clubId);
          confirmClientBarOrder(order, clubId, currentUserId);

          // 3. PC-04 ga WebSocket orqali "Buyurtmangiz tasdiqlandi, eltib berilmoqda!" xabari yuboriladi
          const targetPcId = pcRow?.id || `pc_${pcNum}`;
          const targetPcDisplay = `PC-${String(pcNum).padStart(2, '0')}`;

          ClientManager.send(targetPcId, 'BAR_ORDER_CONFIRMED', {
            orderId: order.id,
            orderNumber: order.order_number,
            pcNumber: targetPcDisplay,
            message: 'Buyurtmangiz tasdiqlandi, eltib berilmoqda!'
          });

          ClientManager.broadcast('BAR_ORDER_STATUS_CHANGED', {
            orderId: order.id,
            orderNumber: order.order_number,
            status: 'CONFIRMED',
            pcNumber: targetPcDisplay,
            message: 'Buyurtmangiz tasdiqlandi, eltib berilmoqda!'
          });

          logAuditEvent(clubId, null, 'BAR_SALE', {
            orderId: order.id,
            orderNumber: order.order_number,
            pcNumber: targetPcDisplay,
            totalAmount: order.total_amount,
            status: 'CONFIRMED'
          });

          broadcastAdminUpdate();

          sendJson(res, 200, {
            success: true,
            message: 'Buyurtma muvaffaqiyatli tasdiqlandi va hisobga qo\'shildi.',
            orderNumber: order.order_number
          });
        } catch (txErr) {
          try { db.exec('ROLLBACK;'); } catch (_) {}
          throw txErr;
        }
      } catch (err) {
        sendJson(res, 400, { error: 'Buyurtmani tasdiqlashda xatolik: ' + err.message });
      }
    });
    return;
  }

  // 3c. POST /api/bar/orders/reject (Mijozning bar buyurtmasini rad etish)
  if (url.pathname === '/api/bar/orders/reject' && req.method === 'POST') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'] })) return;
    const clubId = req.user.clubId || 1;

    readBody(req, (body) => {
      try {
        const { orderId, orderNumber, pcNumber, reason = 'Mahsulot tugagan' } = body;
        const order = db.prepare('SELECT * FROM bar_orders WHERE (id = ? OR order_number = ?) AND (club_id = ? OR club_id IS NULL)').get(orderId ?? null, orderNumber ?? null, clubId);

        if (!order || order.approval_status !== 'PENDING') {
          sendJson(res, 409, { error: 'Faqat tasdiqlanmagan buyurtmani rad etish mumkin.' }); return;
        }
        db.prepare("UPDATE bar_orders SET payment_status='CANCELLED', approval_status='REJECTED' WHERE id=?").run(order.id);

        let pcNum = order?.computer_id;
        if (!pcNum && pcNumber) {
          const m = String(pcNumber).match(/\d+/);
          if (m) pcNum = parseInt(m[0], 10);
        }

        const targetPcId = `pc_${pcNum || 1}`;
        const targetPcDisplay = `PC-${String(pcNum || 1).padStart(2, '0')}`;

        // Mijoz ekranida buyurtma bekor bo'lgani haqida xabar chiqadi
        ClientManager.send(targetPcId, 'BAR_ORDER_REJECTED', {
          orderId: order?.id || orderId,
          orderNumber: order?.order_number || orderNumber,
          pcNumber: targetPcDisplay,
          reason
        });

        ClientManager.broadcast('BAR_ORDER_STATUS_CHANGED', {
          orderId: order?.id || orderId,
          orderNumber: order?.order_number || orderNumber,
          status: 'REJECTED',
          pcNumber: targetPcDisplay,
          reason
        });

        broadcastAdminUpdate();

        sendJson(res, 200, {
          success: true,
          message: 'Buyurtma rad etildi va mijozga xabar berildi.'
        });
      } catch (err) {
        sendJson(res, 400, { error: 'Buyurtmani rad etishda xatolik: ' + err.message });
      }
    });
    return;
  }

  // ==========================================================================
  // BOOKINGS (BAND QILISHLAR) REST API ENDPOINTS
  // ==========================================================================

  // 4. GET /api/bookings & POST /api/bookings
  if(url.pathname==='/api/bookings/allocation-preview'&&req.method==='POST'){
    if(!authenticate(req,res,{roles:['superadmin','club_owner','administrator'],permission:'session:manage'}))return;
    readBody(req,input=>{try{sendJson(res,200,{success:true,...reservationAllocation(db,{...req.user,clubId:req.user.clubId||1},input)});}
      catch(error){sendJson(res,error.statusCode||400,{error:error.message});}});return;
  }
  // Narrow setting: administrators may change grace without receiving access
  // to manager tariff/staff settings. New reservation primitives are not exposed
  // until phase B connects availability to every session-entry path.
  if (url.pathname === '/api/booking-settings' && ['GET','PUT'].includes(req.method)) {
    if (!authenticate(req, res, { roles: ['superadmin','club_owner','administrator'] })) return;
    const actor = { ...req.user, clubId: req.user.clubId ?? 1 };
    if (req.method === 'GET') {
      try { sendJson(res, 200, { success: true, settings: readBookingSettings(db, actor) }); }
      catch (error) { sendJson(res, error.statusCode || 500, { error: error.message }); }
    } else readBody(req, data => {
      try {
        const result = saveBookingSettings(db, actor, data);
        if (!result.replayed) broadcastAdminUpdate();
        sendJson(res, result.status, result.body);
      } catch (error) { sendJson(res, error.statusCode || 500, { error: error.message, code: error.code }); }
    });
    return;
  }

  if (url.pathname === '/api/bookings' && req.method === 'GET') {
    if (!authenticate(req, res, { roles: ['superadmin','club_owner','administrator'], allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req);

    try {
      const {rows:bookings,page}=listBookingRows(db,clubId,url.searchParams);

      const formatted = bookings.map(b => ({
        funds:bookingFunds(db,b),paymentKind:b.payment_kind,
        id: b.id,groupId:b.group_id,
        clubId: b.club_id,
        computerId: b.computer_id,
        computerRef: b.computer_ref, revision:b.revision, sessionId:b.session_id, noShowAt:b.no_show_at, needsReview:Boolean(b.needs_review),
        computerName: b.computer_name || `PC-${b.computer_id}`,
        pcNumber: b.pc_number || b.computer_id,
        userId: b.user_id,
        customerName: b.customer_name || 'Noma\'lum',
        customerPhone: b.customer_phone || '',
        startTime: b.start_time,
        endTime: b.end_time,
        note: b.note || '',
        status: b.status || 'CONFIRMED',
        createdBy: b.created_by,
        createdAt: b.created_at
      }));

      sendJson(res, 200, { success: true, bookings: formatted, page, serverNow:Date.now(),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone });
    } catch (err) {
      sendJson(res, 500, { error: 'Bronlarni olishda xatolik: ' + err.message });
    }
    return;
  }

  if (url.pathname === '/api/bookings' && req.method === 'POST') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'] })) return;
    const currentUserId = req.user.id;
    const clubId = req.user.clubId || 1;

    readBody(req, body => {
      try { const result=createFreeReservation(db,{...req.user,clubId},body);if(!result.replayed)broadcastAdminUpdate();sendJson(res,result.status,result.body); }
      catch(error){sendJson(res,error.statusCode || 500,{error:error.message,operationNotApplied:error.operationNotApplied===true,requestId:body.requestId});}
    });
    return;
  }

  const bookingRefundMatch=url.pathname.match(/^\/api\/bookings\/(\d+)\/refund$/);
  if(bookingRefundMatch && req.method==='POST'){
    if(!authenticate(req,res,{roles:['superadmin','club_owner','administrator'],permission:'session:manage'}))return;
    readBody(req,input=>{
      try{const result=confirmBookingCashRefund(db,{...req.user,clubId:req.user.clubId||1},{...input,bookingId:Number(bookingRefundMatch[1])});
        if(!result.replayed)broadcastAdminUpdate();sendJson(res,result.status,result.body);
      }catch(error){sendJson(res,error.statusCode||500,{error:error.message,operationNotApplied:error.operationNotApplied===true,requestId:input.requestId});}
    });return;
  }
  const bookingCancelMatch=url.pathname.match(/^\/api\/bookings\/(\d+)(?:\/(cancel|status))?$/);
  if(bookingCancelMatch && ['POST','PUT','PATCH','DELETE'].includes(req.method)){
    if(!authenticate(req,res,{roles:['superadmin','club_owner','administrator'],permission:'session:manage'}))return;
    readBody(req,data=>{
      try{
        if(bookingCancelMatch[2]==='status' && data.status!=='CANCELLED')return sendJson(res,409,{error:'Bron holati faqat tegishli seans yoki bekor qilish amali bilan o‘zgaradi.'});
        if(bookingCancelMatch[2]==='cancel' && req.method!=='POST')return sendJson(res,405,{error:'POST kerak.'});
        const result=cancelFreeReservation(db,{...req.user,clubId:req.user.clubId||1},{...data,bookingId:Number(bookingCancelMatch[1])});
        if(!result.replayed)broadcastAdminUpdate();sendJson(res,result.status,result.body);
      }catch(error){sendJson(res,error.statusCode||500,{error:error.message,code:error.code,operationNotApplied:error.operationNotApplied===true,requestId:data.requestId});}
    });return;
  }

  // ==========================================================================
  // AUDIT LOGS (VOQEALAR LENTASI) REST API
  // ==========================================================================

  // 6. GET /api/audit-logs
  if (url.pathname === '/api/audit-logs' && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req);
    const limit = Math.min(500, Math.max(1, parseInt(url.searchParams.get('limit') || '50', 10) || 50));
    const beforeId = Number(url.searchParams.get('beforeId'));
    const shiftIdParam = url.searchParams.get('shiftId');

    try {
      let query = 'SELECT * FROM audit_logs WHERE 1=1';
      const params = [];

      if (clubId !== null) {
        query += ' AND club_id = ?';
        params.push(clubId);
      }

      if (shiftIdParam) {
        query += ' AND shift_id = ?';
        params.push(parseInt(shiftIdParam, 10));
      } else if (clubId !== null) {
        // Agar shiftId berilmagan bo'lsa, ochiq smenadagi voqealarni olishga harakat qilamiz
        const openShift = getOpenShift(clubId);
        if (openShift) {
          query += ' AND (shift_id = ? OR shift_id IS NULL)';
          params.push(openShift.id);
        }
      }

      if (Number.isSafeInteger(beforeId) && beforeId > 0) { query += ' AND id < ?'; params.push(beforeId); }
      query += ' ORDER BY id DESC LIMIT ?';
      params.push(limit);

      const logs = db.prepare(query).all(...params);
      const formatted = logs.map(l => {
        let details = {};
        try {
          details = JSON.parse(l.details || '{}');
        } catch {
          details = { raw: l.details };
        }
        return {
          id: l.id,
          clubId: l.club_id,
          shiftId: l.shift_id,
          eventType: l.action_type || l.event_type,
          details,
          createdAt: l.created_at
        };
      });

      sendJson(res, 200, { success: true, logs: formatted, nextCursor: logs.length === limit ? logs[logs.length - 1].id : null });
    } catch (err) {
      sendJson(res, 500, { error: 'Audit tarixini olishda xatolik: ' + err.message });
    }
    return;
  }

  // ==========================================================================
  // SHIFTS (KASSA SMENALARI) REST API
  // ==========================================================================

  // 7. GET /api/shifts/current & POST /api/shifts/current
  if (url.pathname === '/api/shifts/current' && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = req.user.clubId || 1;

    try {
      const openShift = db.prepare('SELECT * FROM shifts WHERE club_id = ? AND is_closed = 0 ORDER BY opened_at DESC LIMIT 1').get(clubId);

      if (!openShift) {
        const lastClosed = db.prepare('SELECT * FROM shifts WHERE club_id = ? AND is_closed = 1 ORDER BY closed_at DESC LIMIT 1').get(clubId);
        sendJson(res, 200, {
          success: true,
          hasOpenShift: false,
          shift: null,
          lastClosedShift: lastClosed ? {
            id: lastClosed.id,
            openedAt: lastClosed.opened_at,
            closedAt: lastClosed.closed_at,
            startCash: Number(lastClosed.start_cash || 0),
            endCash: Number(lastClosed.end_cash || 0),
            systemCash: Number(lastClosed.system_cash || 0),
            systemCard: Number(lastClosed.system_card || 0)
          } : null
        });
        return;
      }

      // Jonli hisob-kitoblar (ochilgan vaqtdan buyon)
      const cashRow = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) as total FROM transactions
        WHERE club_id = ? AND COALESCE(NULLIF(payment_type, ''), payment_method) = 'CASH' AND created_at >= ?
      `).get(clubId, openShift.opened_at);

      const cardRow = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) as total FROM transactions
        WHERE club_id = ? AND COALESCE(NULLIF(payment_type, ''), payment_method) IN ('CARD', 'CLICK', 'PAYME') AND created_at >= ?
      `).get(clubId, openShift.opened_at);

      const barRow = db.prepare(`
        SELECT COALESCE(SUM(total_amount), 0) as total FROM bar_orders
        WHERE club_id = ? AND payment_status = 'PAID' AND created_at >= ?
      `).get(clubId, openShift.opened_at);

      // Bardan klientlar o'tirgan stollaridan (PC sessiyalaridan) tushgan pul
      const barInSessionRow = db.prepare(`
        SELECT COALESCE(SUM(total_amount), 0) as total FROM bar_orders
        WHERE club_id = ? AND payment_status = 'PAID' AND created_at >= ?
          AND (payment_method = 'ON_PC_SESSION' OR session_id IS NOT NULL OR computer_id IS NOT NULL)
      `).get(clubId, openShift.opened_at);

      // Bardan to'g'ridan-to'g'ri (kassadan stolsiz) tushgan pul
      const barDirectRow = db.prepare(`
        SELECT COALESCE(SUM(total_amount), 0) as total FROM bar_orders
        WHERE club_id = ? AND payment_status = 'PAID' AND created_at >= ?
          AND (computer_id IS NULL AND (session_id IS NULL OR session_id = ''))
      `).get(clubId, openShift.opened_at);

      // O'yin seanslaridan tushum (Prepaid & Postpaid)
      const gameRow = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) as total FROM transactions
        WHERE club_id = ? AND created_at >= ?
          AND (transaction_type IN ('PREPAID', 'POSTPAID_SETTLEMENT') AND (notes IS NULL OR (notes NOT LIKE 'BAR_SALE%' AND notes NOT LIKE 'CLIENT_TOPUP%' AND notes NOT LIKE '%REFUND%')))
      `).get(clubId, openShift.opened_at);

      const sessionsRow = db.prepare(`
        SELECT COUNT(*) as count FROM sessions
        WHERE club_id = ? AND started_at >= ?
      `).get(clubId, openShift.opened_at);

      const systemCash = Number(cashRow?.total || 0);
      const systemCard = Number(cardRow?.total || 0);
      const totalBarSales = Number(barRow?.total || 0);
      const barInSessionSales = Number(barInSessionRow?.total || 0);
      const barDirectSales = Number(barDirectRow?.total || 0);
      const gameRevenue = Number(gameRow?.total || 0);
      const sessionsCount = Number(sessionsRow?.count || 0);
      const startCash = Number(openShift.start_cash || 0);
      const expectedCash = startCash + systemCash;

      sendJson(res, 200, {
        success: true,
        hasOpenShift: true,
        shift: {
          id: openShift.id,
          clubId: openShift.club_id,
          openedByUserId: openShift.opened_by_user_id,
          openedAt: openShift.opened_at,
          startCash,
          systemCash,
          systemCard,
          gameRevenue,
          totalBarSales,
          barInSessionSales,
          barDirectSales,
          sessionsCount,
          expectedCash,
          totalRevenue: systemCash + systemCard
        }
      });
    } catch (err) {
      sendJson(res, 500, { error: 'Smena ma\'lumotlarini olishda xatolik: ' + err.message });
    }
    return;
  }

  if (url.pathname === '/api/shifts/current' && req.method === 'POST') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner', 'administrator'] })) return;
    const currentUserId = req.user.id;
    const clubId = req.user.clubId || 1;

    readBody(req, (body) => {
      try {
        const { action = 'open', startCash = 0, start_cash, endCash = 0, end_cash } = body;
        const normalizedAction = String(action).toLowerCase();

        if (normalizedAction === 'open') {
          // Ochiq smena bor-yo'qligini tekshirish
          const existingOpen = db.prepare('SELECT id FROM shifts WHERE club_id = ? AND is_closed = 0').get(clubId);
          if (existingOpen) {
            sendJson(res, 400, { error: 'Ochiq smena allaqachon mavjud. Avval uni yoping.' });
            return;
          }

          const finalStartCash = parseFloat(startCash ?? start_cash ?? 0) || 0;
          const stmt = db.prepare(`
            INSERT INTO shifts (club_id, opened_by_user_id, start_cash, is_closed)
            VALUES (?, ?, ?, 0)
          `);
          const result = stmt.run(clubId, currentUserId, finalStartCash);
          const newShiftId = Number(result.lastInsertRowid);

          broadcastAdminUpdate();
          sendJson(res, 201, {
            success: true,
            shift: {
              id: newShiftId,
              clubId,
              openedByUserId: currentUserId,
              openedAt: new Date().toISOString(),
              startCash: finalStartCash,
              isClosed: false
            }
          });
          return;
        } else if (normalizedAction === 'close') {
          const openShift = db.prepare('SELECT * FROM shifts WHERE club_id = ? AND is_closed = 0 ORDER BY opened_at DESC LIMIT 1').get(clubId);
          if (!openShift) {
            sendJson(res, 400, { error: 'Yopish uchun ochiq smena topilmadi.' });
            return;
          }

          // Kassa va kartalarni hisoblash
          const cashRow = db.prepare(`
            SELECT COALESCE(SUM(amount), 0) as total FROM transactions
            WHERE club_id = ? AND COALESCE(NULLIF(payment_type, ''), payment_method) = 'CASH' AND created_at >= ?
          `).get(clubId, openShift.opened_at);

          const cardRow = db.prepare(`
            SELECT COALESCE(SUM(amount), 0) as total FROM transactions
            WHERE club_id = ? AND COALESCE(NULLIF(payment_type, ''), payment_method) IN ('CARD', 'CLICK', 'PAYME') AND created_at >= ?
          `).get(clubId, openShift.opened_at);

          const finalSystemCash = Number(cashRow?.total || 0);
          const finalSystemCard = Number(cardRow?.total || 0);
          const finalEndCash = parseFloat(endCash ?? end_cash ?? 0) || 0;

          db.prepare(`
            UPDATE shifts 
            SET closed_at = CURRENT_TIMESTAMP, end_cash = ?, system_cash = ?, system_card = ?, is_closed = 1
            WHERE id = ?
          `).run(finalEndCash, finalSystemCash, finalSystemCard, openShift.id);

          broadcastAdminUpdate();
          sendJson(res, 200, {
            success: true,
            closedShift: {
              id: openShift.id,
              openedAt: openShift.opened_at,
              closedAt: new Date().toISOString(),
              startCash: Number(openShift.start_cash || 0),
              endCash: finalEndCash,
              systemCash: finalSystemCash,
              systemCard: finalSystemCard,
              cashDifference: finalEndCash - (Number(openShift.start_cash || 0) + finalSystemCash)
            }
          });
          return;
        } else {
          sendJson(res, 400, { error: `Noma'lum amal: "${action}". "open" yoki "close" bo'lishi kerak.` });
          return;
        }
      } catch (err) {
        sendJson(res, 500, { error: 'Smenani boshqarishda xatolik: ' + err.message });
      }
    });
    return;
  }

  // ==========================================================================
  // FINANCIAL REPORTS & ANALYTICS REST API ENDPOINTS
  // ==========================================================================

  // 1. GET /api/reports & /api/reports/financial (Sana va Oraliq bo'yicha batafsil moliyaviy hisobot va Audit Jurnali)
  if ((url.pathname === '/api/reports' || url.pathname === '/api/reports/financial') && req.method === 'GET') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'] })) return;
    const clubId = getTenantClubId(req);

    try {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

      const dateParam = url.searchParams.get('date');
      const fromParam = dateParam || url.searchParams.get('from') || todayStr;
      const toParam = dateParam || url.searchParams.get('to') || todayStr;
      const categoryParam = url.searchParams.get('category') || null;
      const searchParam = url.searchParams.get('search') || null;

      // BarLedgerService orqali to'liq moliyaviy integratsiya va kassa hisoboti
      const ledgerReport = BarLedgerService.getDailyFinancialReport({
        fromDate: fromParam,
        toDate: toParam,
        clubId
      });

      const { summary, topSellingItems } = ledgerReport;

      // 1.4 O'ZGARMAS AUDIT JURNALI (Immutable Audit Trail)
      const auditTrail = getAuditTrail({
        clubId,
        fromDate: fromParam,
        toDate: toParam,
        category: categoryParam,
        search: searchParam,
        limit: 1000
      });

      // 1.5 Detallashtirilgan Jadval 1: Barcha yopilgan va faol o'yin seanslari
      const sessionsQuery = clubId === null
        ? db.prepare(`
            SELECT s.*, c.name as computer_name, c.pc_number, c.zone,
                   (SELECT tx.payment_type FROM transactions tx WHERE tx.session_id = s.id ORDER BY tx.created_at ASC LIMIT 1) as tx_payment_type
            FROM sessions s
            LEFT JOIN computers c ON (s.computer_id = c.id OR s.computer_id = c.pc_number)
            WHERE date(s.started_at, 'localtime') >= ? AND date(s.started_at, 'localtime') <= ?
            ORDER BY s.started_at DESC
          `).all(fromParam, toParam)
        : db.prepare(`
            SELECT s.*, c.name as computer_name, c.pc_number, c.zone,
                   (SELECT tx.payment_type FROM transactions tx WHERE tx.session_id = s.id ORDER BY tx.created_at ASC LIMIT 1) as tx_payment_type
            FROM sessions s
            LEFT JOIN computers c ON (s.computer_id = c.id OR s.computer_id = c.pc_number)
            WHERE s.club_id = ?
              AND date(s.started_at, 'localtime') >= ? AND date(s.started_at, 'localtime') <= ?
            ORDER BY s.started_at DESC
          `).all(clubId, fromParam, toParam);

      const formattedSessions = sessionsQuery.map(s => {
        let durationMins = 0;
        if (s.started_at && s.ends_at) {
          const st = new Date(s.started_at).getTime();
          const et = new Date(s.ends_at).getTime();
          durationMins = Math.max(1, Math.round((et - st) / 60000));
        }
        const isMember = Boolean(s.user_id || (s.notes && s.notes.includes('CLIENT_BALANCE_LIVE')));
        const payType = s.tx_payment_type || (s.notes && s.notes.includes('CLIENT_BALANCE') ? 'BALANS' : (s.notes && s.notes.includes('POSTPAID') ? 'POSTPAID' : 'NAQD'));
        return {
          id: s.id,
          computerName: s.computer_name || (s.computer_id ? `PC-${s.computer_id}` : 'PC-??'),
          zone: s.zone || 'STANDARD',
          customerName: s.customer_name || 'Mehmon',
          customerType: isMember ? 'Akkaunt / A\'zo' : 'Oddiy mijoz',
          isMember,
          startedAt: s.started_at,
          endsAt: s.ends_at,
          durationMinutes: durationMins,
          paymentType: payType,
          totalAmount: Number(s.total_amount || 0),
          status: s.status,
          notes: s.notes || ''
        };
      });

      // 1.6 Detallashtirilgan Jadval 2: Barda sotilgan mahsulotlar
      const barSalesQuery = clubId === null
        ? db.prepare(`
            SELECT boi.id, boi.order_id, boi.bar_item_id, boi.item_name, boi.quantity, boi.unit_price, boi.total_price,
                   bo.order_number, bo.computer_id, bo.payment_method, bo.payment_status, bo.created_at,
                   bi.category
            FROM bar_order_items boi
            JOIN bar_orders bo ON bo.id = boi.order_id
            LEFT JOIN bar_items bi ON bi.id = boi.bar_item_id
            WHERE date(bo.created_at, 'localtime') >= ? AND date(bo.created_at, 'localtime') <= ?
            ORDER BY bo.created_at DESC
          `).all(fromParam, toParam)
        : db.prepare(`
            SELECT boi.id, boi.order_id, boi.bar_item_id, boi.item_name, boi.quantity, boi.unit_price, boi.total_price,
                   bo.order_number, bo.computer_id, bo.payment_method, bo.payment_status, bo.created_at,
                   bi.category
            FROM bar_order_items boi
            JOIN bar_orders bo ON bo.id = boi.order_id
            LEFT JOIN bar_items bi ON bi.id = boi.bar_item_id
            WHERE bo.club_id = ?
              AND date(bo.created_at, 'localtime') >= ? AND date(bo.created_at, 'localtime') <= ?
            ORDER BY bo.created_at DESC
          `).all(clubId, fromParam, toParam);

      const formattedBarSales = barSalesQuery.map(b => ({
        id: b.id,
        orderId: b.order_id,
        orderNumber: b.order_number,
        itemName: b.item_name,
        category: b.category || 'DRINKS',
        quantity: Number(b.quantity || 1),
        unitPrice: Number(b.unit_price || 0),
        totalPrice: Number(b.total_price || 0),
        target: b.computer_id ? `PC-${b.computer_id}` : 'Alohida (Stolsiz)',
        paymentMethod: b.payment_method || 'CASH',
        paymentStatus: b.payment_status || 'PAID',
        createdAt: b.created_at
      }));

      // 1.7 Detallashtirilgan Jadval 3: Smenalar ro'yxati
      const shiftsQuery = clubId === null
        ? db.prepare(`
            SELECT sh.*, u.username as cashier_name
            FROM shifts sh
            LEFT JOIN users u ON sh.opened_by_user_id = u.id
            WHERE date(sh.opened_at, 'localtime') >= ? AND date(sh.opened_at, 'localtime') <= ?
            ORDER BY sh.opened_at DESC
          `).all(fromParam, toParam)
        : db.prepare(`
            SELECT sh.*, u.username as cashier_name
            FROM shifts sh
            LEFT JOIN users u ON sh.opened_by_user_id = u.id
            WHERE sh.club_id = ?
              AND date(sh.opened_at, 'localtime') >= ? AND date(sh.opened_at, 'localtime') <= ?
            ORDER BY sh.opened_at DESC
          `).all(clubId, fromParam, toParam);

      const formattedShifts = shiftsQuery.map(sh => {
        const startCash = Number(sh.start_cash || 0);
        const endCash = Number(sh.end_cash || 0);
        const sysCash = Number(sh.system_cash || 0);
        const sysCard = Number(sh.system_card || 0);
        const expectedCash = startCash + sysCash;
        const diff = sh.is_closed ? (endCash - expectedCash) : 0;
        return {
          id: sh.id,
          cashierName: sh.cashier_name || 'Admin',
          openedAt: sh.opened_at,
          closedAt: sh.closed_at,
          startCash,
          systemCash: sysCash,
          systemCard: sysCard,
          endCash,
          expectedCash,
          difference: diff,
          isClosed: Boolean(sh.is_closed)
        };
      });

      sendJson(res, 200, {
        success: true,
        filter: {
          from: fromParam,
          to: toParam,
          category: categoryParam,
          search: searchParam
        },
        summary,
        topSellingItems,
        breakdown: ledgerReport.breakdown,
        sessions: formattedSessions,
        barSales: formattedBarSales,
        shifts: formattedShifts,
        audit_trail: auditTrail,
        auditTrail
      });
    } catch (err) {
      sendJson(res, 500, { error: 'Moliyaviy hisobotni shakllantirishda xatolik: ' + err.message });
    }
    return;
  }

  // 1b. GET /api/reports/audit (Faqat audit jurnali bo'yicha alohida endpoint)
  if (url.pathname === '/api/reports/audit' && req.method === 'GET') {
    if (!authenticate(req, res, { allowExpiredClub: true })) return;
    const clubId = getTenantClubId(req);

    try {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

      const dateParam = url.searchParams.get('date');
      const fromParam = dateParam || url.searchParams.get('from') || todayStr;
      const toParam = dateParam || url.searchParams.get('to') || todayStr;
      const categoryParam = url.searchParams.get('category') || null;
      const searchParam = url.searchParams.get('search') || null;

      const auditTrail = getAuditTrail({
        clubId,
        fromDate: fromParam,
        toDate: toParam,
        category: categoryParam,
        search: searchParam,
        limit: 1000
      });

      sendJson(res, 200, {
        success: true,
        filter: {
          from: fromParam,
          to: toParam,
          category: categoryParam,
          search: searchParam
        },
        audit_trail: auditTrail,
        auditTrail
      });
    } catch (err) {
      sendJson(res, 500, { error: 'Audit jurnalini olishda xatolik: ' + err.message });
    }
    return;
  }

  // Reporting runs off the request thread, with bounded caching and work queue.
  if (url.pathname === '/api/reports/analytics' && req.method === 'GET') {
    if (!authenticate(req, res, { roles: ['superadmin', 'club_owner'] })) return;
    const clubId=getTenantClubId(req);
    void analyticsCache.get({clubId,days:url.searchParams.get('days')||30,fresh:url.searchParams.get('fresh')==='1'}).then(report=>{
      if(!res.destroyed){res.setHeader('Cache-Control','no-store');sendJson(res,200,report);}
    }).catch(()=>{
      if(!res.destroyed)sendJson(res,503,{error:'Statistika hozir tayyor emas. Birozdan so‘ng qayta urining.'});
    });
    return;
  }

  if(url.pathname.startsWith('/api/'))return sendJson(res,404,{error:'API manzili topilmadi.'});
  // Static files
  let filePath = path.join(PUBLIC_DIR, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!fs.existsSync(filePath)) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }

  if (!path.resolve(filePath).startsWith(path.resolve(PUBLIC_DIR)+path.sep) || !fs.statSync(filePath,{throwIfNoEntry:false})?.isFile())return sendJson(res,404,{error:'Fayl topilmadi.'});
  if (fs.existsSync(filePath)) {
    const ext = path.extname(filePath).toLowerCase();
    const mimeTypes = {
      '.html': 'text/html',
      '.js': 'text/javascript',
      '.css': 'text/css',
      '.json': 'application/json',
      '.svg': 'image/svg+xml'
    };
    // Unversioned UI files must not keep an old activation flow after an update.
    res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'text/plain', 'Cache-Control': 'no-store' });
    fs.createReadStream(filePath).on('error',()=>res.destroy()).pipe(res);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
}

function sendJson(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readBody(req, callback) {
  let body='',bytes=0,rejected=false;
  req.on('data',chunk=>{bytes+=chunk.length;if(bytes>1024*1024){if(!rejected){rejected=true;sendJson(req.res,413,{error:'So‘rov juda katta.'});}return;}if(!rejected)body+=chunk;});
  req.on('error',()=>{rejected=true;});
  req.on('end',()=>{
    if(rejected)return;let parsed;
    try{parsed=body?JSON.parse(body):{};if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error();}
    catch{if(!req.res.writableEnded)sendJson(req.res,400,{error:'JSON obyekti talab qilinadi.'});return;}
    Promise.resolve().then(()=>callback(parsed)).catch(error=>{console.error('[Request]',error.message);if(!req.res.headersSent)sendJson(req.res,500,{error:'Amalni bajarishda xatolik.'});});
  });
}

// Wake-on-LAN yields to other requests. Do not unlock an old PC after checkout or transfer.
function sessionStillOnPc(sessionId, pcId) {
  return !!db.prepare("SELECT 1 FROM sessions WHERE id=? AND computer_id=? AND status='ACTIVE'").get(sessionId, pcId);
}

function broadcastAdminUpdate() {
  ClientManager.broadcast('ADMIN_DATA_UPDATED', { timestamp: Date.now() });
}

function resolvePcId(rawId) {
  if (rawId === undefined || rawId === null) return '';
  if (typeof rawId === 'number') return `pc_${rawId}`;
  const str = String(rawId).trim();
  if (str.startsWith('pc_')) return str;
  const digits = str.replace(/\D/g, '');
  if (digits) return `pc_${parseInt(digits, 10)}`;
  return str;
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 65536 });
ClientManager.wss = wss;

let bookingExpiryTimer, bookingExpiryLastError = 0;
function startBookingExpiry() {
  if (bookingExpiryTimer) return;
  const sweep = () => {
    if (ServerUpdater.applying || updateProbation.pending) return;
    try {
      const now = Date.now();
      const clubs = db.prepare(`SELECT club_id FROM bookings WHERE booking_version=2
        AND needs_review=0 AND session_id IS NULL AND status IN ('PENDING','CONFIRMED') AND no_show_at<=?
        GROUP BY club_id ORDER BY min(no_show_at) LIMIT 10`).all(new Date(now).toISOString());
      let changed = 0;
      for (const row of clubs) changed += expireFreeReservations(db,row.club_id,now,5);
      if (changed) { broadcastAdminUpdate(); mobileSnapshots.requestSoon(); }
      for(const pcId of ClientManager.clients.keys())sendReservationState(db,ClientManager,pcId,now);
    } catch (error) {
      if (Date.now()-bookingExpiryLastError>60000) {
        bookingExpiryLastError=Date.now(); console.warn('[Booking expiry]',error.message);
      }
    }
  };
  sweep();
  bookingExpiryTimer=setInterval(sweep,5000);
  bookingExpiryTimer.unref();
}

// Anti-Piracy, HWID Locking & Remote Kill-Switch Initsializatsiyasi
function initializeLicense() {
try {
LicenseManager.init({
  validateBinding: (payload,online) => checkBinding(db,payload,online),
  onVerified: (payload,online) => {
    reconcileClub(db,payload,online);
    if(online) CloudLicenseService.confirmApproval(payload);
  },
  onLicenseActivated: () => {
    if(!CloudLicenseService.isInitialized) CloudLicenseService.init().catch(error=>console.warn('[CloudLicense]',error.message));
  },
  clientBroadcaster: (payload) => {
    ClientManager.broadcast(payload.type || payload.event, payload);
  },
  // Lock clients and business APIs, but do not turn a temporary license
  // failure into irreversible settlement of active sessions.
  sessionDropper: () => {
    if(['REMOTE_BLOCKED','LOCKED_BY_ADMIN','BLOCKED_BY_SUPERADMIN'].includes(LicenseManager.lockReason)){
      const payload=LicenseManager.licenseData;
      if(payload && checkBinding(db,payload)){
        db.prepare('UPDATE clubs SET is_active=0 WHERE id=1').run();
        SessionScheduler.dropAllActiveSessions('LOCKED_BY_ADMIN',1);
      }
    }
  }
});

CloudLicenseService.init().catch(error => console.warn('[CloudLicense]', error.message));
} catch (error) {
  if (error.code !== 'INVALID_SERVER_CONFIG') throw error;
  // Keep the UI/diagnostics available. Do not turn unreadable settings into a
  // different club, new license, default endpoint, or a permanent license ban.
  LicenseManager.state = 'CONFIG_ERROR';
  LicenseManager.lockReason = 'CONFIG_ERROR';
  LicenseManager.lockMessage = "Dastur sozlamalarini o'qib bo'lmadi. Sozlamalar faylini tiklash kerak. Hisoblar o'chirilmagan.";
  console.warn('[Server settings]', error.message);
}
}
if(!updateProbation.pending)initializeLicense();

wss.on('connection', (socket, req) => {
  if(updateProbation.pending){
    socket.on('error',()=>{});
    socket.close(1013,'Update verification; reconnect');
    return;
  }
  const remoteIp = req.socket?.remoteAddress?.replace('::ffff:', '') || '127.0.0.1';
  socket._remoteAddress = remoteIp;
  console.log(`📡 [WS Connection] Yangi aloqa: ${remoteIp} (Port ${req.socket?.remotePort})`);

  socket.on('message', (data) => {
    if (ServerUpdater.applying || updateProbation.pending) return;
    let message;
    try { message = JSON.parse(data.toString()); } catch { return; }
    if(!message||typeof message!=='object'||Array.isArray(message))return;
    const blocked = CloudLicenseService.isBlocked() || !LicenseManager.isOperational();
    if (blocked &&
        !['CLIENT_HELLO', 'CLIENT_HANDSHAKE', 'HEARTBEAT_PING', 'PING', 'HEARTBEAT', 'CLIENT_HEARTBEAT'].includes(message.type || message.event)) {
      socket.send(JSON.stringify({ type: 'EMERGENCY_LOCKDOWN', payload: { message: LicenseManager.lockMessage, reason: LicenseManager.lockReason } }));
      return;
    }
    try{ProtocolDispatcher.handleMessage(socket, data.toString(), !blocked);}catch(error){console.warn('[Protocol]',error.message);socket.send(JSON.stringify({type:'REQUEST_ERROR',payload:{message:'So‘rov noto‘g‘ri.'}}));}
    if (blocked) {
      socket.send(JSON.stringify({ type: 'EMERGENCY_LOCKDOWN', payload: { message: LicenseManager.lockMessage, reason: LicenseManager.lockReason } }));
    }
  });

  socket.on('close', (code, reason) => {
    console.log(`🔌 [WS Disconnect] Aloqa uzildi: ${remoteIp} (Code: ${code})`);
    ClientManager.unregisterClient(socket);
  });

  socket.on('error', (err) => {
    console.warn(`⚠️ [WS Error] Xato: ${remoteIp} - ${err.message}`);
    ClientManager.unregisterClient(socket);
  });
});

// A delayed timer distinguishes server stalls from transport timeouts without logging customer data.
let lastLoopCheck = performance.now();
setInterval(() => {
  const now = performance.now();
  const delay = Math.round(now - lastLoopCheck - 2000);
  lastLoopCheck = now;
  if (delay >= 1000) console.warn('[ServerLag] delayMs=' + delay + ' connectedPCs=' + ClientManager.clients.size);
}, 2000).unref();

function getLocalLanIps() {
  const nets = os.networkInterfaces();
  const results = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        results.push({ name, address: net.address });
      }
    }
  }
  return results;
}

const mobileOptions={db,getLicense:()=>LicenseManager.getSignedLicense(),getCloudUrl:()=>LicenseManager.cloudUrl,isOperational:()=>LicenseManager.isOperational()&&!CloudLicenseService.isBlocked(),localPort:PORT};
const mobileAgent = new OptionalService('Mobile relay', () => new MobileAgent({...mobileOptions,staffSession:mobileStaffSession,logout:mobileLogout,onMutation:()=>mobileSnapshots.flush(),resolveCloudSession:async grant=>{
  let user=mobileCloudUser(db,grant,LicenseManager.licenseData);
  if(!user){await CloudLicenseService.syncStaffAccounts();user=mobileCloudUser(db,grant,LicenseManager.licenseData);}
  return user?createSessionToken(user).token:null;
}}));
const mobileSnapshots=new OptionalService('Mobile reports', () => new MobileSnapshotSync({...mobileOptions,createSession:createSessionToken,destroySession:mobileLogout}));
server.listen(PORT, '0.0.0.0', () => {
  const verifying=updateProbation.pending;
  updateProbation.start(()=>{
  if(verifying){initializeLicense();ServerUpdater.startPeriodicChecks();}
  mobileAgent.start();
  mobileSnapshots.start();
  const lanIps = getLocalLanIps();
  console.log('================================================================');
  console.log(`🚀 NetCafe Pro Core Engine Server: http://0.0.0.0:${PORT}`);
  console.log(`🖥️  Admin Dashboard (Local):       http://localhost:${PORT}/`);
  if (lanIps.length > 0) {
    lanIps.forEach(net => {
      console.log(`🌐 Admin Dashboard (${net.name}):   http://${net.address}:${PORT}/`);
      console.log(`🔌 Client WebSocket URL:          ws://${net.address}:${PORT}/ws`);
    });
  } else {
    console.log(`🔌 Client WebSocket URL:          ws://localhost:${PORT}/ws`);
  }
  console.log('================================================================');
  console.log('🟢 SERVER TO\'LIQ FAOL VA ISHLAMOQDA!');
  console.log('⚠️  ESLATMA: Ushbu qora (konsol) oynani YOPMANG! (Yopilsa server o\'chadi)');
  console.log('================================================================');

  HeartbeatMonitor.start();
  SessionScheduler.start();
  startBookingExpiry();
  });
});

ServerUpdater.onShutdown = () => {
  clearInterval(bookingExpiryTimer);
  mobileAgent.stop();
  mobileSnapshots.stop();
  HeartbeatMonitor.stop();
  SessionScheduler.stop();
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
  process.exit(0);
};

process.on('SIGINT', () => {
  clearInterval(bookingExpiryTimer);
  void analyticsCache.close();
  HeartbeatMonitor.stop();
  SessionScheduler.stop();
  server.close(() => {
    process.exit(0);
  });
});
