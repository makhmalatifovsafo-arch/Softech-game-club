import {announcementPayload} from './announcementPayload.js';
import { requireRemoteMaintenance } from './maintenanceVersion.js';
/**
 * Softech Super Admin — Remote Action Dispatcher Service
 * Location: SoftechCloudAdmin/src/services/remoteControl.js
 * 
 * Manages administrative command dispatching from SaaS Cloud to local game club servers:
 * 1. Reset Admin Password
 * 2. Lock / Activate Club License
 * 3. Force Restart Club Server
 * 4. Broadcast Cashier Announcement
 */

import { db } from '../db/connection.js';
import { TelemetryService } from '../db/telemetryService.js';
import crypto from 'node:crypto';

export class RemoteControlService {
  /**
   * 1. ADMIN PAROLINI YANGILASH (Reset Club Admin Password)
   * Super Admin yangi parol kiritadi yoki avtomatik xavfsiz vaqtinchalik parol hosil qilinadi.
   * Buyruq navbatga qo'yiladi va filial serveri keyingi heartbeat'da o'z bazasida yangilaydi.
   */
  static resetAdminPassword() {throw new Error('Menejer akkaunti oynasidan login va parolni belgilang.');}

  /**
   * 2. KLUB LITSENZIYASINI BLOKLASH / FAOLLASHTIRISH (Lock / Activate Club License)
   * Agar klub oylik to'lovni qilmasa: [Litsenziyani To'xtatish]
   * Bloklanganda kassir va mijoz ekranida qizil oyna chiqadi.
   */
  static setLicenseStatus(clubId, action, options = {}) {
    const club = db.prepare('SELECT * FROM clubs WHERE id = ?').get(clubId);
    if (!club) {
      throw new Error(`Filial topilmadi (ID: ${clubId})`);
    }

    const normalizedAction = String(action).toUpperCase();

    if (normalizedAction === 'LOCK' || normalizedAction === 'SUSPEND') {
      // Bulut bazasida statusni SUSPENDED_PAYMENT ga o'tkazish
      db.prepare(`
        UPDATE clubs 
        SET status = 'SUSPENDED_PAYMENT', updated_at = CURRENT_TIMESTAMP 
        WHERE id = ?
      `).run(clubId);

      const defaultReason = "Softech obuna muddati tugadi. Xizmatni davom ettirish uchun ta'minotchi bilan bog'laning";
      const payload = {
        action: 'LOCK_CLUB_LICENSE',
        lockScreen: true,
        lockTitle: "Softech Litsenziyasi To'xtatildi",
        lockReason: options.reason || defaultReason,
        contactPhone: options.contactPhone || '+998 95 222 06 44, +998 99 563 45 16',
        supportTelegram: '@softech_superadmin006_bot',
        lockedAt: new Date().toISOString(),
        timestamp: Date.now()
      };

      const cmd = TelemetryService.queueRemoteCommand(clubId, 'LOCK_CLUB_LICENSE', payload);

      return {
        success: true,
        commandId: cmd.id,
        clubId,
        clubName: club.name,
        newStatus: 'SUSPENDED_PAYMENT',
        action: 'LOCK',
        message: `${club.name} litsenziyasi to'xtatildi va bloklash buyrug'i navbatga qo'yildi.`
      };
    }

    if (['ACTIVATE','UNLOCK','EXTEND'].includes(normalizedAction)) {
      if(normalizedAction==='EXTEND'&&(club.subscription_plan||Date.parse(club.license_expires_at)>=Date.parse('9999-12-31T00:00:00Z')))throw Error('Obunani Billing bo‘limidan tekshiring.');
      const extend=normalizedAction==='EXTEND', days=Number(options.days);
      if(extend && (!Number.isSafeInteger(days)||days<1||days>3650))throw Error('Kunlar soni noto‘g‘ri.');
      if(!extend && !(Date.parse(club.license_expires_at)>Date.now()))throw Error('Avval obunani uzaytiring.');
      if(normalizedAction==='ACTIVATE' && club.status==='SUSPENDED_PAYMENT')throw Error('Avval blokdan chiqaring.');
      const expiry=extend?new Date(Math.max(Date.now(),Date.parse(club.license_expires_at)||0)+days*86400000).toISOString():club.license_expires_at;
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE clubs SET status=?,license_expires_at=?,updated_at=CURRENT_TIMESTAMP WHERE id=?')
          .run(extend?club.status:'ACTIVE',expiry,clubId);
        const cmd=TelemetryService.queueRemoteCommand(clubId,extend?'SYNC_LICENSE':'UNLOCK_CLUB_LICENSE',{operation:normalizedAction,expiresAt:expiry});
        db.exec('COMMIT');
        return {success:true,commandId:cmd.id,clubId,expiresAt:expiry};
      } catch(error){db.exec('ROLLBACK');throw error;}
    }

    throw new Error(`Noma'lum litsenziya amali: ${action}. Faqat 'LOCK' yoki 'ACTIVATE' qabul qilinadi.`);
  }

  /**
   * 3. KASSA SERVERINI MASOFADAN QAYTA ISHGA TUSHIRISH (Restart Club Server)
   * Server qotib qolganda yoki yangilanganda majburiy qayta yuklash buyrug'ini yuborish.
   */
  static restartServer(clubId, options = {}) {
    const club = db.prepare('SELECT id, name, server_version FROM clubs WHERE id = ?').get(clubId);
    if (!club) {
      throw new Error(`Filial topilmadi (ID: ${clubId})`);
    }

    requireRemoteMaintenance(club);
    const payload = {
      action: 'RESTART_SERVER',
      force:false, waitForIdle:true, restartOnly:true,
      delaySeconds: Math.max(0,Math.min(300,Number(options.delaySeconds) || 0)),
      reason: options.reason || "Super Admin tomonidan markaziy buyruq orqali qayta yuklash",
      issuedAt: new Date().toISOString(),
      timestamp: Date.now()
    };

    const cmd = TelemetryService.queueRemoteCommand(clubId, 'RESTART_SERVER', payload);

    return {
      success: true,
      commandId: cmd.id,
      clubId,
      clubName: club.name,
      action: 'RESTART_SERVER',
      delaySeconds: payload.delaySeconds,
      message: `${club.name} serverini qayta ishga tushirish buyrug'i yuborildi.`
    };
  }

  /**
   * 4. XABARNOMA YUBORISH (Broadcast Announcement)
   * Kassir ekraniga to'g'ridan-to'g'ri xabar chiqarish.
   * Agar clubId === 'ALL' bo'lsa, barcha faol klublarga ommaviy tarqatadi.
   */
  static forceUpdate(clubId) {
    const club=db.prepare('SELECT id,name,server_version FROM clubs WHERE id=?').get(clubId);
    if(!club)throw Error('Filial topilmadi.');
    requireRemoteMaintenance(club);
    const command=TelemetryService.queueRemoteCommand(clubId,'FORCE_UPDATE',{force:false,waitForIdle:true});
    return {success:true,commandId:command.id,clubId,action:'FORCE_UPDATE',message:'Yangilash buyrug‘i navbatga qo‘yildi.'};
  }

  static broadcastAnnouncement(clubId, options = {}) {
    const clean=announcementPayload(options);
    const cleanTitle=clean.title,cleanMessage=clean.message;
    const payload={...clean,action:'BROADCAST_ANNOUNCEMENT',broadcastAt:new Date().toISOString()};

    // Ommaviy xabarnoma (Barcha klublarga)
    if (clubId === 'ALL' || clubId === 0 || clubId === 'all') {
      const clubs = db.prepare("SELECT id, name FROM clubs WHERE status != 'OFFLINE'").all();
      const results = [];

      for (const c of clubs) {
        const cmd = TelemetryService.queueRemoteCommand(c.id, 'BROADCAST_ANNOUNCEMENT', payload);
        results.push({ clubId: c.id, clubName: c.name, commandId: cmd.id });
      }

      return {
        success: true,
        broadcastTarget: 'ALL_CLUBS',
        dispatchedCount: results.length,
        title: cleanTitle,
        message: cleanMessage,
        details: results,
        messageSummary: `Xabarnoma jami ${results.length} ta faol filial kassa ekranlariga yuborildi.`
      };
    }

    // Bitta alohida filialga
    const club = db.prepare('SELECT id, name FROM clubs WHERE id = ?').get(clubId);
    if (!club) {
      throw new Error(`Filial topilmadi (ID: ${clubId})`);
    }

    const cmd = TelemetryService.queueRemoteCommand(clubId, 'BROADCAST_ANNOUNCEMENT', payload);

    return {
      success: true,
      broadcastTarget: 'SINGLE_CLUB',
      clubId,
      clubName: club.name,
      commandId: cmd.id,
      title: cleanTitle,
      message: cleanMessage,
      requireDismiss: true,
      messageSummary: `Xabarnoma ${club.name} serveri uchun navbatga qo‘yildi.`
    };
  }

  /**
   * 5. Buyruqlar tarixi va holatini ko'rish
   */
  static getCommandHistory(clubId = null, limit = 20) {
    let sql = `
      SELECT r.*, c.name as club_name, c.city as club_city
      FROM remote_commands r
      JOIN clubs c ON c.id = r.club_id
    `;
    const params = [];

    if (clubId && clubId !== 'ALL') {
      sql += ' WHERE r.club_id = ?';
      params.push(clubId);
    }

    sql += ' ORDER BY r.id DESC LIMIT ?';
    params.push(Math.max(1, parseInt(limit || 20, 10)));

    const rows = db.prepare(sql).all(...params);

    return rows.filter(r=>r.command_type!=='RESET_ADMIN_PASSWORD').map(r => ({
      ...r,
      payload: (() => {
        try { return JSON.parse(r.payload); }
        catch { return {}; }
      })()
    }));
  }
}
