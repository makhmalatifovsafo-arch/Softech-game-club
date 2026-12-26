import {readMenu,playerState,playerMenu,shellStartIssue} from '../services/gameMenu.js';
import {requestHelp} from '../services/deskAssistance.js';
import {reconcileDeskPower} from '../services/outageRecovery.js';
import { deskReceipt } from '../services/deskRecovery.js';
import { syncKiosk,confirmKiosk } from '../services/kioskAccess.js';
import { acknowledgeScreenMessage } from '../services/screenMessages.js';
import { sendReservationState } from '../services/bookingPresentation.js';
import { localLoginThrottle } from '../services/loginThrottle.js';
import { updateCustomerCredentials } from '../services/customerCredentials.js';
import { clientSessionState } from '../services/clientSessionState.js';
import { canClientCloseSession, isPostpaidSession } from '../services/sessionMode.js';
import { startMemberSession, isMemberSession } from '../services/memberBilling.js';
import { SessionScheduler } from '../services/sessionScheduler.js';
import {trackMaintenance} from '../services/cashControl.js';
import { createClientBarOrder } from '../services/clientBarOrders.js';
import { db } from '../db.js';
import { ClientManager } from '../services/clientManager.js';
import { verifyPassword } from '../auth.js';
import { calculateTimeFromAmount, resolveZoneIdForComputer, getActiveRateForMoment } from '../services/pricingEngine.js';
import { LicenseManager } from '../services/licenseManager.js';
import { normalizeMacAddress } from '../services/macAddress.js';
import { clubSetupStatus } from '../services/clubSetupFinalize.js';

export class ProtocolDispatcher {
  static getClientRateConfig(pcId, clubId = 1, pcName = '') {
    const zoneId = resolveZoneIdForComputer(pcId, clubId);
    let zoneName = 'STANDARD';
    if (zoneId) {
      const zone = db.prepare('SELECT name FROM zones WHERE id = ? AND club_id = ?').get(zoneId, clubId);
      if (zone?.name) zoneName = zone.name;
    }

    const currentRate = getActiveRateForMoment(new Date(), false, clubId, zoneId);
    const pricePerHour = Number(currentRate?.pricePerHour || 0);
    return {
      pricePerHour,
      rateFormatted: currentRate?.configured
        ? `${pricePerHour.toLocaleString('uz-UZ').replace(/,/g, ' ')} UZS / soat`
        : 'Tarif belgilanmagan',
      zoneName,
      pcNumber: pcName,
      gameMenu: readMenu(db,clubId)
    };
  }

  static syncClientRate(pcId, clubId = 1, pcName = '', { force = false } = {}) {
    const client = ClientManager.getClientByPcId(pcId);
    if (!client) return null;
    const config = this.getClientRateConfig(pcId, clubId, pcName || client.name);
    config.gameMenu=playerMenu(config.gameMenu,client.playerShell);
    const signature = `${config.pricePerHour}|${config.zoneName}|${config.rateFormatted}|${config.gameMenu.revision}|${config.gameMenu.enabled}`;
    if (!force && client.rateSignature === signature) return config;
    if (ClientManager.send(pcId, 'CONFIG_UPDATE', config)) client.rateSignature = signature;
    return config;
  }

  static handleMessage(socket, rawMessage, allowSessions = true) {
    let message;
    try {
      message = JSON.parse(rawMessage);
    } catch {
      console.error('❌ [ProtocolDispatcher] JSON tahlil xatosi:', rawMessage);
      return;
    }

    if(!message||typeof message!=='object'||Array.isArray(message))return;
    const type = String(message.type || message.event || '').trim().toUpperCase();
    if (!type) return;

    switch (type) {
      case 'MAINTENANCE_STARTED': {
        const id=ClientManager.socketToPcId.get(socket);
        const device=ClientManager.clients.get(id);
        if(device?.socket!==socket)break;
        const eventId=message.payload?.eventId;
        try{
          if(message.payload?.playerShell==='service')device.playerShell='service';
          if(trackMaintenance(db,id,eventId)){
            this.onMaintenance?.();
            socket.send(JSON.stringify({type:'MAINTENANCE_RECORDED',payload:{eventId}}));
          }
        }catch(err){console.warn('[Maintenance notice]',err.message);}
        break;
      }
      case 'KIOSK_SAVED': {
        const pc=ClientManager.clients.get(ClientManager.socketToPcId.get(socket));
        if(pc?.socket===socket)confirmKiosk(db,LicenseManager.licenseData,pc,message.payload);
        break;
      }
      case 'MESSAGE_DISPLAYED':
        acknowledgeScreenMessage(socket, message.payload || message);
        break;
      case 'CLIENT_HELLO':
      case 'CLIENT_HANDSHAKE':
        this.handleClientHello(socket, message, allowSessions);
        break;

      case 'HEARTBEAT_PING':
      case 'PING':
        this.handleHeartbeatPing(socket, message.payload || message, allowSessions);
        break;

      case 'SESSION_ALERT':
        this.handleSessionAlert(socket, message.payload || message);
        break;

      case 'CLIENT_MEMBER_LOGIN':
      case 'CLIENT_LOGIN_REQUEST':
        this.handleClientLoginRequest(socket, message.payload || message);
        break;

      case 'CLIENT_ACCOUNT_UPDATE': {
        const payload=message.payload||message;
        const requestId=typeof payload.requestId==='string'?payload.requestId.slice(0,64):'';
        try {
          if (!LicenseManager.isOperational()) throw new Error('Litsenziya faol emas.');
          const computerId=ClientManager.socketToPcId.get(socket);
          if (!computerId) throw new Error('Kompyuter ulanmagan.');
          const result=updateCustomerCredentials({computerId,sessionId:payload.sessionId,username:payload.username,password:payload.password,currentPassword:payload.currentPassword,selfService:true});
          socket.send(JSON.stringify({type:'CLIENT_ACCOUNT_RESULT',payload:{...result,requestId}}));
          ClientManager.broadcast('ADMIN_DATA_UPDATED',{timestamp:Date.now(),customerId:result.userId});
        } catch(error) {socket.send(JSON.stringify({type:'CLIENT_ACCOUNT_RESULT',payload:{requestId,success:false,error:error.status?error.message:'Hisobni yangilab bo‘lmaydi.'}}));}
        break;
      }

      case 'CLIENT_MEMBER_LOGOUT':
      case 'CLIENT_STOP_SESSION':
        this.handleClientLogout(socket, message.payload || message);
        break;

      case 'CLIENT_HELP': {
        const state=allowSessions&&LicenseManager.isOperational()?requestHelp(db,ClientManager,socket):null;
        socket.send(JSON.stringify({type:'HELP_STATUS',payload:{state:state||'unavailable'}}));
        break;
      }
      case 'CLIENT_BAR_ORDER':
      case 'BAR_ORDER':
        this.handleClientBarOrder(socket, message.payload || message);
        break;

      case 'DASHBOARD_SUBSCRIBE':
        console.log('⚡ [AdminWS] Dashboard real-time oqimga ulandi.');
        break;

      default:
        console.warn(`⚠️ [ProtocolDispatcher] Noma'lum hodisa: ${type}`);
    }
  }

  static handleClientHello(socket, message, allowSessions = true) {
    const payload = message.payload || message;
    const pcNumberRaw = message.pcNumber || payload.pcNumber || '';
    const ipAddress = message.ip || payload.ipAddress || payload.ip || socket._remoteAddress || socket._socket?.remoteAddress?.replace('::ffff:', '') || '127.0.0.1';
    let macAddress = '';
    try { macAddress = normalizeMacAddress(payload.macAddress) || ''; } catch { /* Keep the last valid MAC when a client reports an invalid adapter. */ }
    const agentVersion = /^\d+\.\d+\.\d+$/.test(String(payload.agentVersion || payload.clientVersion || message.clientVersion || ''))
      ? String(payload.agentVersion || payload.clientVersion || message.clientVersion) : '';
    const osInfo = payload.osInfo || '';
    const clubId = 1; // Each installed server owns its local club; clients cannot select another tenant.

    // Parse PC Number and Name (e.g. "PC-01" -> 1, "PC-01")
    let numericPcNum = null;
    let pcName = String(pcNumberRaw || '').trim();
    const digitsMatch = pcName.match(/\d+/);
    if (digitsMatch) {
      numericPcNum = parseInt(digitsMatch[0], 10);
    }
    if (!pcName && numericPcNum) {
      pcName = `PC-${String(numericPcNum).padStart(2, '0')}`;
    }
    if (!pcName) {
      pcName = 'PC-01';
      numericPcNum = 1;
    }

    // Match computer in database: Prioritize name & pc_number, then mac, then ip
    let computer = null;
    if (pcName || numericPcNum) {
      computer = db.prepare(`
        SELECT * FROM computers 
        WHERE (club_id = ? OR club_id IS NULL) AND (name = ? OR pc_number = ?)
      `).get(clubId || 1, pcName, numericPcNum);
    }

    // Never replace another desk's routing or send its session when both
    // recorded LAN identifiers agree on a different desk. Require a corrected HELLO.
    if (!payload.deskChallenge && computer && macAddress && ipAddress && ipAddress !== '127.0.0.1' &&
        db.prepare("SELECT 1 FROM computers WHERE (club_id=? OR club_id IS NULL) AND id<>? AND mac_address=? AND ip_address=? LIMIT 1")
          .get(clubId, computer.id, macAddress, ipAddress)) {
      try { socket.close(1008, 'Desk identity conflict'); } catch { socket.terminate?.(); }
      return;
    }

    if (!computer && macAddress) {
      computer = db.prepare(`
        SELECT * FROM computers 
        WHERE (club_id = ? OR club_id IS NULL) AND mac_address = ?
      `).get(clubId || 1, macAddress);
    }

    if (!computer && ipAddress && ipAddress !== '127.0.0.1') {
      computer = db.prepare(`
        SELECT * FROM computers 
        WHERE (club_id = ? OR club_id IS NULL) AND ip_address = ?
      `).get(clubId || 1, ipAddress);
    }

    // A client using the new protocol must never claim a different registered
    // desk, including after DHCP has reassigned the address.
    if (payload.deskChallenge) {
      // Multiple local test/maintenance clients share the host NIC. Never trust
      // the advertised IP for this distinction.
      const peer=socket._socket?.remoteAddress?.replace('::ffff:', '');
      const owner=peer!=='127.0.0.1' && peer!=='::1' && macAddress && db.prepare("SELECT id FROM computers WHERE (club_id=? OR club_id IS NULL) AND mac_address=? AND id<>? LIMIT 1")
        .get(clubId,macAddress,computer?.id||'');
      const known=computer?.mac_address?.replace(/[:-]/g,'').toUpperCase();
      const active=ClientManager.clients.get(computer?.id);
      if (!numericPcNum || owner || (computer && Number(computer.pc_number)!==numericPcNum) ||
          (known && known!=='000000000000' && known!==macAddress.replace(/:/g,'')) ||
          (active?.deviceId && active.deviceId!==payload.deviceId)) {
        ClientManager.reportDesk(owner?.id||computer?.id,'CONFLICT');
        try { socket.close(1008,'Desk identity conflict'); } catch { socket.terminate?.(); }
        return;
      }
    }

    let pcId;

    const maxPcs=Number(LicenseManager.licenseData?.maxPcs);
    if(maxPcs>0 && ClientManager.clients.size>=maxPcs && (!computer || !ClientManager.clients.has(computer.id))){
      socket.send(JSON.stringify({type:'EMERGENCY_LOCKDOWN',payload:{reason:'PC_LIMIT',message:'Litsenziyadagi kompyuterlar limiti tugadi.'}}));return;
    }
    if (!computer) {
      pcId = `pc_${clubId || 1}_${numericPcNum || Date.now().toString(36)}`;
      db.prepare(`
        INSERT INTO computers (id, club_id, pc_number, name, ip_address, mac_address, status, agent_version, os_info, last_heartbeat)
        VALUES (?, ?, ?, ?, ?, ?, 'ONLINE', ?, ?, CURRENT_TIMESTAMP)
      `).run(pcId, clubId || 1, numericPcNum || 1, pcName, ipAddress, macAddress, agentVersion, osInfo);

      console.log(`✨ [Database] Yangi kompyuter ro'yxatdan o'tkazildi: Club #${clubId || 1} -> ${pcName} (${ipAddress})`);
    } else {
      pcId = computer.id;
      pcName = computer.name || pcName;
      numericPcNum = computer.pc_number || numericPcNum;

      // Check if computer currently has an active session
      const activeSession = db.prepare("SELECT id FROM sessions WHERE computer_id = ? AND status = 'ACTIVE'").get(pcId);
      const newStatus = activeSession ? 'OCCUPIED' : 'ONLINE';

      db.prepare(`
        UPDATE computers 
        SET status = ?, ip_address = ?, mac_address = COALESCE(NULLIF(?, ''), mac_address),
            agent_version = ?, os_info = ?, last_heartbeat = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(newStatus, ipAddress, macAddress, agentVersion, osInfo, pcId);
    }

    const connectedClient=ClientManager.registerClient(socket, pcId, numericPcNum || 1, macAddress, ipAddress, pcName);
    connectedClient.playerShell=playerState(payload.playerShell);
    if (payload.deskChallenge) {
      ClientManager.reportDesk(pcId,payload.deskIssue);
      if (/^[A-F0-9]{64}$/.test(payload.deviceId)) connectedClient.deviceId=payload.deviceId;
      if (allowSessions && LicenseManager.isOperational()) {
        try {
          const receipt=deskReceipt(LicenseManager.licenseData,payload,numericPcNum,macAddress);
          if(receipt) ClientManager.send(pcId,'DESK_READY',receipt);
        } catch { console.warn('[Desk] Recovery receipt unavailable'); }
      }
    }
    connectedClient.kioskKey=typeof payload.kioskKey==='string'&&payload.kioskKey.length===124?payload.kioskKey:null;
    syncKiosk(db,LicenseManager.licenseData,connectedClient,ClientManager.send.bind(ClientManager));
    connectedClient.bookingScreenSupported=payload.bookingScreenVersion===1;
    sendReservationState(db,ClientManager,pcId);
    this.saveClientUpdateState(pcId, { ...payload, agentVersion });

    // Litsenziya holatini tekshirish — Agar server faollashtirilmagan yoki bloklangan bo'lsa darhol qulflash
    if (!allowSessions || !LicenseManager.isOperational()) {
      try {
        socket.send(JSON.stringify({
          type: 'EMERGENCY_LOCKDOWN',
          event: 'EMERGENCY_LOCKDOWN',
          reason: LicenseManager.lockReason || 'LICENSE_INACTIVE',
          message: LicenseManager.lockMessage || "DIQQAT: Dastur litsenziyasi to'xtatildi. Qayta faollashtirish uchun ta'minotchi bilan bog'laning: +998 95 222 06 44, +998 99 563 45 16",
          supportPhone: '+998 95 222 06 44, +998 99 563 45 16',
          timestamp: Date.now()
        }));
      } catch {}
      return;
    }

    // Send the current dynamic rate on connect. Heartbeats below keep it live
    // when a time boundary is crossed or a cashier edits the tariff.
    const rateConfig = this.syncClientRate(pcId, clubId || 1, pcName, { force: true })
      || this.getClientRateConfig(pcId, clubId || 1, pcName);
    this.syncSession(pcId, rateConfig, payload);
  }

  static syncSession(pcId, { pricePerHour, zoneName }, payload, heartbeat = false) {
    const client = ClientManager.clients.get(pcId);
    const reportsState = payload.sessionSyncVersion === 1 &&
      (payload.activeSessionId === null || (typeof payload.activeSessionId === 'string' && payload.activeSessionId.length <= 128));
    if (!client || (heartbeat && !reportsState)) return;
    if(!client.powerChecked){
      try {
        const outcome=reconcileDeskPower(pcId,payload,client.macAddress);
        if(outcome==='WAITING')return;
        client.powerChecked=true;
        if(outcome){
          heartbeat=false;
          ClientManager.broadcast('ADMIN_DATA_UPDATED',{pcId});
        }
      }catch(error){console.warn('[Power] Cannot reconcile desk:',error.message);return;}
    }
    // Only the registered socket determines the PC. Never use a reported ID to
    // look up, open, close or charge a session in the database.
    let activeSession = db.prepare(`
      SELECT s.*, t.name as tariff_name
      FROM sessions s
      LEFT JOIN tariffs t ON s.tariff_id = t.id
      WHERE s.computer_id = ? AND s.status = 'ACTIVE'
    `).get(pcId);

    const reported = reportsState ? payload.activeSessionId : null;
    // Both callers require an operational license and an unblocked cashier.
    // A kiosk can still report the old session ID after its timer was hidden.
    const recovering = reportsState && payload.deviceLicensePending === true;
    if (recovering) {
      if (client.manualLock || !LicenseManager.isOperational()) return;
      if (!activeSession && !reported) {
        client.mismatch = null;
        ClientManager.send(pcId, 'DEVICE_LICENSE_READY', { pcNumber: Number(client.pcNumber), idle: true });
        return;
      }
    }
    if (heartbeat) {
      const expected = activeSession?.id ?? null;
      if ((!recovering && expected === reported) || (expected && client.manualLock)) {
        client.mismatch = null;
        return;
      }
      // The first ping can cross a START/STOP in flight. Require confirmation
      // on the next ping before replaying the current state.
      const previous = client.mismatch;
      if (!previous || previous.expected !== expected || previous.reported !== reported) {
        client.mismatch = { expected, reported };
        return;
      }
      client.mismatch = null;
    }
    if (!activeSession && reported) {
      ClientManager.send(pcId, 'STOP_SESSION', { sessionId: reported, reason: 'SESSION_ENDED' });
      return;
    }

    if (activeSession) {
      const now = Date.now();
      const endsAt = new Date(activeSession.ends_at).getTime();
      const postpaid = isPostpaidSession(activeSession);
      if (!postpaid && Number.isFinite(endsAt) && endsAt <= now) {
        if (heartbeat) return; // Only the scheduler/HELLO may settle an expiry.
        // The deadline may have passed while the server was offline. Settle it
        // before HELLO can briefly unlock the kiosk with an expired row.
        SessionScheduler.finishSession(activeSession, { reason: 'TIME_EXPIRED', now: new Date(now) });
        activeSession = null;
      } else if (!postpaid && !Number.isFinite(endsAt)) {
        // Preserve the row for recovery, but fail closed on the workstation.
        ClientManager.send(pcId, 'LOCK_SCREEN', {
          reason: 'SESSION_DATA_INVALID',
          message: 'Seans vaqti buzilgan. Kassir yoki texnik yordamga murojaat qiling.'
        });
        activeSession = null;
      }
      if (!activeSession) return;
      const remainingSeconds = postpaid ? -1 : Math.max(0, Math.ceil((endsAt - now) / 1000));
      ClientManager.send(pcId, 'START_SESSION', {
        sessionId: activeSession.id,
        durationMinutes: postpaid ? -1 : Math.ceil(remainingSeconds / 60),
        tariffName: activeSession.tariff_name || 'Standart',
        startedAt: new Date(activeSession.started_at).getTime(),
        endsAt,
        endTime: activeSession.ends_at,
        remainingSeconds,
        authoritativeAt: now,
        customerName: activeSession.customer_name || 'Mijoz',
        clientBalance: isMemberSession(activeSession) ? db.prepare('SELECT balance FROM users WHERE id=?').get(activeSession.user_id)?.balance : null,
        zoneName,
        pricePerHour,
        ...clientSessionState(activeSession.id)
      });
    }
  }

  static handleHeartbeatPing(socket, payload, allowSessions = true) {
    const pcId = ClientManager.socketToPcId.get(socket);
    if (pcId) {
      // Merge heartbeat and agent metadata into a single durable SQLite write.
      ClientManager.recordHeartbeat(pcId);
      const current=ClientManager.clients.get(pcId);
      if(current?.socket===socket)current.playerShell=playerState(payload.playerShell);
      if(payload.deskIssue==='BACKUP_FAILED') ClientManager.reportDesk(pcId,'BACKUP_FAILED');
      syncKiosk(db,LicenseManager.licenseData,ClientManager.clients.get(pcId),ClientManager.send.bind(ClientManager));
      if (!this.saveClientUpdateState(pcId, payload))
        db.prepare('UPDATE computers SET last_heartbeat=CURRENT_TIMESTAMP WHERE id=?').run(pcId);
      sendReservationState(db,ClientManager,pcId);
      const computer = db.prepare('SELECT club_id, name FROM computers WHERE id = ?').get(pcId);
      const config = this.syncClientRate(pcId, Number(computer?.club_id || 1), computer?.name || '');
      if (config && allowSessions && LicenseManager.isOperational() && payload.sessionSyncVersion === 1)
        this.syncSession(pcId, config, payload, true);
    }
  }

  static saveClientUpdateState(pcId, payload = {}) {
    const allowed = new Set(['IDLE','REQUESTED','CHECKING','DOWNLOADING','READY','WAITING_FOR_SESSION','INSTALLING','VERIFYING','INSTALLED','ERROR']);
    const status = String(payload.updateStatus || '').toUpperCase();
    const version = String(payload.agentVersion || '').trim();
    if (!allowed.has(status) && !/^\d+\.\d+\.\d+$/.test(version)) return;
    const target = /^\d+\.\d+\.\d+$/.test(String(payload.updateTargetVersion || '')) ? String(payload.updateTargetVersion) : null;
    const commandId = Number.isSafeInteger(Number(payload.updateCommandId)) && Number(payload.updateCommandId) > 0 ? Number(payload.updateCommandId) : null;
    const error = String(payload.updateError || '').trim().slice(0, 300) || null;
    const receipt = /^[a-f0-9]{16,64}$/i.test(String(payload.updateReceiptId || '')) ? String(payload.updateReceiptId) : null;
    const observed = Number.isFinite(Date.parse(payload.updateUpdatedAt)) ? new Date(payload.updateUpdatedAt).toISOString() : new Date().toISOString();
    db.prepare(`UPDATE computers SET
      last_heartbeat=CURRENT_TIMESTAMP, agent_version=CASE WHEN ?<>'' THEN ? ELSE agent_version END,
      update_status=?,update_target_version=?,update_command_id=?,update_error=?,update_receipt_id=?,update_observed_at=?
      WHERE id=?`).run(version, version, allowed.has(status) ? status : 'IDLE', target, commandId, error, receipt, observed, pcId);
    const client = ClientManager.getClientByPcId(pcId);
    if (client) Object.assign(client, { agentVersion: version || client.agentVersion, updateStatus: status, updateTargetVersion: target,
      updateCommandId: commandId, updateError: error, updateReceiptId: receipt, updateObservedAt: observed });
    return true;
  }

  static handleSessionAlert(socket, payload) {
    const pcId=ClientManager.socketToPcId.get(socket);if(!pcId)return;
    const { alertType, details, severity } = payload;
    console.error(`🚨 [SECURITY ALERT] PC (${pcId}) | ${alertType} | ${severity}: ${details}`);

    if (alertType === 'SYSTEM_TIME_TAMPERING' || alertType === 'FORCE_KILL_ATTEMPT') {
      ClientManager.send(pcId, 'LOCK_SCREEN', {
        reason: 'SECURITY_VIOLATION',
        message: 'Xavfsizlik qoidasi buzildi! Administratorga xabar berildi.',
      });
    }
  }

  static handleClientLoginRequest(socket, payload) {
    const pcId=ClientManager.socketToPcId.get(socket);
    try {
      if (!LicenseManager.isOperational()) throw new Error('Litsenziya faol emas.');
      if (!pcId || !payload?.username || !payload?.password) throw new Error('Kompyuter, login va parol talab qilinadi.');
      if (typeof payload.username !== 'string' || payload.username.length > 1024 || typeof payload.password !== 'string' || payload.password.length > 1024) throw new Error('Login yoki parol formati noto‘g‘ri.');
      const attempt = localLoginThrottle.take(socket._remoteAddress || socket._socket?.remoteAddress, payload.username);
      if (!attempt.allowed) {
        const error = 'Kirishga juda ko‘p urinish bo‘ldi. Biroz kutib, qayta urinib ko‘ring.';
        socket.send(JSON.stringify({ type: 'MEMBER_LOGIN_FAILED', payload: { error, retryAfter: attempt.retryAfter }, error }));
        return;
      }
      if(clubSetupStatus(db,1).required)throw Error('Menejer klubni sozlamoqda. Iltimos, administratorga murojaat qiling.');
      const device=ClientManager.clients.get(pcId);
      if(device?.playerShell){
        const club=db.prepare('SELECT club_id FROM computers WHERE id=?').get(pcId);
        const issue=shellStartIssue(device.playerShell,readMenu(db,club.club_id).enabled);
        if(issue)throw new Error(issue);
      }
      const result=startMemberSession(pcId,payload.username,payload.password,payload.durationMinutes);
      ClientManager.send(pcId,'MEMBER_LOGIN_SUCCESS',result);
      ClientManager.send(pcId,'START_SESSION',result);
      ClientManager.broadcast('ADMIN_DATA_UPDATED',{timestamp:Date.now()});
    } catch(error) {
      socket.send(JSON.stringify({type:'MEMBER_LOGIN_FAILED',payload:{error:error.message},error:error.message}));
    }
  }

  static handleClientLogout(socket, payload) {
    const pcId = ClientManager.socketToPcId.get(socket);
    if (!pcId) return;

    const activeSession = db.prepare("SELECT * FROM sessions WHERE computer_id = ? AND status = 'ACTIVE'").get(pcId);
    if (activeSession) {
      if (payload?.sessionId && payload.sessionId !== activeSession.id) return;
      if (!canClientCloseSession(activeSession)) {
        ClientManager.send(pcId,'CLIENT_LOGOUT_REJECTED',{sessionId:activeSession.id,message:'Bu seansni faqat kassir yopishi mumkin.'});
        return;
      }
      SessionScheduler.finishSession(activeSession, { reason: 'LOGOUT' });
    }
  }

  static handleClientBarOrder(socket, payload) {
    const pcId = ClientManager.socketToPcId.get(socket);
    try {
      const order = createClientBarOrder(pcId, payload || {});
      socket.send(JSON.stringify({type:'BAR_ORDER_RECEIVED',payload:order}));
      if(!order.replayed)ClientManager.broadcast('NEW_BAR_ORDER',{orderId:order.id});
      ClientManager.broadcast('ADMIN_DATA_UPDATED', { timestamp:Date.now() });
    } catch (error) {
      socket.send(JSON.stringify({type:'BAR_ORDER_REJECTED',payload:{reason:error.message,requestId:payload?.requestId}}));
    }
  }
}
