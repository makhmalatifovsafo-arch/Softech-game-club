import {TRIAL_DAYS} from './subscriptionPlans.js';
/**
 * Softech Cloud Hub — Activation & Remote Kill-Switch Service
 * Location: SoftechCloudAdmin/src/services/activationService.js
 * 
 * Handles:
 * - Hardware-Bound License Signing (HMAC-SHA256 Cryptographic Token)
 * - Super Admin Approval / Rejection Workflow for new clubs
 * - Real-Time Remote Kill-Switch Dispatcher via Persistent WebSocket Channel
 * - Telegram Bot Real-Time Security Alerts
 */

import crypto from 'node:crypto';
import { escapeHtml, signClubLicense, validateHwid, positiveInteger } from './cloudActivationService.js';
import { db, initDatabase } from '../db/connection.js';
import { TelegramBotService } from './telegramBot.js';

const CLOUD_MASTER_KEY = process.env.SOFTECH_CLOUD_KEY || 'SOFTECH_CLOUD_RSA_HMAC_MASTER_SIGNING_KEY_2026';

// Cloud WebSocket Channel Active Connections: Key -> ws connection
// Keys: `hwid:${hwid}` and `club:${clubId}`
const activeSockets = new Map();

export class ActivationService {
  /**
   * 1. Sxemani initsializatsiya qilish
   */
  static initSchema() {
    try {
      if (typeof initDatabase === 'function') initDatabase();
    } catch (e) {}

    db.exec(`
      CREATE TABLE IF NOT EXISTS activation_requests (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          club_id INTEGER REFERENCES clubs(id) ON DELETE SET NULL,
          club_name TEXT NOT NULL,
          hardware_fingerprint TEXT NOT NULL,
          total_pcs INTEGER NOT NULL DEFAULT 16,
          server_lan_ip TEXT,
          server_version TEXT DEFAULT '1.0.1',
          status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'APPROVED', 'REJECTED')),
          rejection_reason TEXT,
          requested_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          processed_at DATETIME
      );
      CREATE INDEX IF NOT EXISTS idx_activation_requests_status ON activation_requests(status);
    `);

    // clubs jadvaliga hardware_fingerprint ustunini qo'shish
    try {
      const cols = db.prepare('PRAGMA table_info(clubs)').all().map(c => c.name);
      if (!cols.includes('hardware_fingerprint')) {
        db.exec('ALTER TABLE clubs ADD COLUMN hardware_fingerprint TEXT;');
        console.log('🔒 [Database] clubs jadvaliga hardware_fingerprint ustuni qo\'shildi.');
      }
    } catch (err) {}
  }

  /**
   * 2. WebSocket ulanishlarini boshqarish
   */
  static registerSocket(identifier, ws) {
    activeSockets.set(identifier, ws);
    console.log(`🔌 [Cloud-WS] Server ulandi: ${identifier} (Jami faol: ${activeSockets.size})`);
  }

  static unregisterSocket(identifier) {
    activeSockets.delete(identifier);
    console.log(`🔌 [Cloud-WS] Server uzildi: ${identifier} (Jami faol: ${activeSockets.size})`);
  }

  static getSocket(identifier) {
    return activeSockets.get(identifier);
  }

  /**
   * 3. NetCafeServer dan birinchi yuklanishda kelgan Activation Request ni qabul qilish
   */
  static async createActivationRequest({
    clubName,
    hardwareFingerprint,
    totalPcs = 16,
    serverLanIp = '192.168.1.100',
    serverVersion = '1.0.1',
    clubId = null
  }) {
    this.initSchema();

    if (!hardwareFingerprint) {
      throw new Error("hardwareFingerprint (HWID) ko'rsatilishi shart.");
    }

    validateHwid(hardwareFingerprint);
    totalPcs = positiveInteger(totalPcs, 16);
    const boundClub = db.prepare('SELECT * FROM clubs WHERE hardware_fingerprint = ?').get(hardwareFingerprint);
    clubId = boundClub?.id || null; // Only the hardware binding may select an existing club.
    const finalClubName = boundClub?.name || clubName || `Game Club (${hardwareFingerprint.slice(-4)})`;
    if(boundClub?.subscription_plan){
      if(['ACTIVE','TRIAL'].includes(boundClub.status)&&Date.parse(boundClub.license_expires_at)>Date.now())
        return {success:true,status:'APPROVED',message:'Litsenziya faol.'};
      throw Error('Obuna mavjud. Muddatni Billing bo‘limidan tekshiring.');
    }
    if (boundClub) totalPcs = boundClub.total_workstations;

    // Mavjud PENDING so'rov bormi tekshirish
    const existing = db.prepare(`
      SELECT * FROM activation_requests 
      WHERE hardware_fingerprint = ? AND status = 'PENDING'
    `).get(hardwareFingerprint);

    let requestId = existing ? existing.id : null;

    if (!existing) {
      const result = db.prepare(`
        INSERT INTO activation_requests (
          club_id, club_name, hardware_fingerprint, total_pcs, server_lan_ip, server_version, status, requested_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', CURRENT_TIMESTAMP)
      `).run(clubId, finalClubName, hardwareFingerprint, parseInt(totalPcs, 10) || 16, serverLanIp, serverVersion);

      requestId = Number(result.lastInsertRowid);
    }

    let notification = { success: false, error: 'Telegram xabari yuborilmadi.' };
    try {
      const alertMsg = [
        `🚨 <b>YANGI SERVER LITSENZIYA SO'ROVI!</b>`,
        `🏢 Klub: <b>${escapeHtml(finalClubName)}</b>`,
        `🖥️ Mashina HWID: <code>${escapeHtml(hardwareFingerprint)}</code>`,
        `💻 Kompyuterlar: <b>${totalPcs} ta PC</b>`,
        `🌐 LAN IP: <code>${escapeHtml(serverLanIp)}</code> • v${escapeHtml(serverVersion)}`,
        ``,
        `Tasdiqlash: /approve_${requestId}`,
        `Rad etish: /reject_${requestId}`,
        ``,
        `<i>Super Admin PWA yoki Telegram orqali [✅ TASDIQLASH] mumkin.</i>`
      ].join('\n');

      const inlineKeyboard = {
        inline_keyboard: [
          [
            { text: '✅ FAOLLASHTIRISH', callback_data: `approve_${requestId}` },
            { text: '❌ RAD ETISH', callback_data: `reject_${requestId}` }
          ]
        ]
      };

      notification = await TelegramBotService.sendMessage(alertMsg, { replyMarkup: inlineKeyboard });
    } catch (err) {
      console.warn('⚠️ Telegram ogohlantirish yuborishda xatolik:', err.message);
    }

    return {
      success: true,
      requestId,
      notification,
      status: 'PENDING',
      message: notification.success ? "So'rov saqlandi va Telegramga yuborildi." : "So'rov saqlandi. Telegram yuborilmadi; super admin panelidan tasdiqlash mumkin."
    };
  }

  /**
   * 3.5 Litsenziya Kaliti (Super Admin kaliti) orqali darhol faollashtirish
   */
  static async activateByKey({ licenseKey, hardwareFingerprint, totalPcs = 16, serverLanIp = '192.168.1.100', serverVersion = '1.0.1' }) {
    this.initSchema();
    if (!licenseKey || !licenseKey.trim()) {
      throw new Error("Litsenziya kaliti kiritilishi shart.");
    }
    if (!hardwareFingerprint || !hardwareFingerprint.trim()) {
      throw new Error("Qurilma HWID aniqlanmadi.");
    }

    const cleanKey = licenseKey.trim();

    // 1. clubs jadvalidan api_secret_token yoki slug orqali qidirish
    let club = db.prepare('SELECT * FROM clubs WHERE api_secret_token = ?').get(cleanKey);



    if (!club) {
      throw new Error("Kiritilgan litsenziya kaliti topilmadi yoki noto'g'ri. Super Admin bergan kalitni tekshiring.");
    }

    // 2. Klubni faollashtirish va ushbu HWID ga biriktirish
    validateHwid(hardwareFingerprint);
    if (club.hardware_fingerprint && club.hardware_fingerprint !== hardwareFingerprint) throw new Error('Kalit boshqa kompyuterga biriktirilgan.');
    const other = db.prepare('SELECT id FROM clubs WHERE hardware_fingerprint = ? AND id != ?').get(hardwareFingerprint, club.id);
    if (other) throw new Error('Bu qurilma boshqa klubga biriktirilgan.');
    signClubLicense(club, hardwareFingerprint);
    const finalPcs = club.total_workstations;

    db.prepare(`
      UPDATE clubs 
      SET status = 'ACTIVE', 
          hardware_fingerprint = ?, 
          server_lan_ip = ?, 
          server_version = ?, 
          total_workstations = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(hardwareFingerprint, serverLanIp, serverVersion, finalPcs, club.id);

    try {
      db.prepare(`
        UPDATE activation_requests 
        SET status = 'APPROVED', club_id = ?, processed_at = CURRENT_TIMESTAMP 
        WHERE hardware_fingerprint = ? AND status = 'PENDING'
      `).run(club.id, hardwareFingerprint);
    } catch (e) {}

    // 3. Imzolangan litsenziyani tayyorlash
    const signedLicense = signClubLicense(club,hardwareFingerprint);

    // 4. Telegram orqali Super Adminga xabarnoma
    try {
      await TelegramBotService.sendMessage(
        `✅ <b>LITSENZIYA FAOLLASHTIRILDI (KALIT BILAN)!</b>\n` +
        `🏢 Klub: <b>${escapeHtml(club.name)}</b>\n` +
        `🖥️ HWID: <code>${escapeHtml(hardwareFingerprint)}</code>\n` +
        `💻 Kompyuterlar: <b>${finalPcs} ta PC</b>\n` +
        `🌐 LAN IP: <code>${escapeHtml(serverLanIp)}</code> • v${escapeHtml(serverVersion)}\n\n` +
        `<i>Filial serveri muvaffaqiyatli ishga tushirildi!</i>`
      );
    } catch (err) {}

    return {
      success: true,
      message: "Litsenziya muvaffaqiyatli faollashtirildi!",
      club: { id: club.id, name: club.name },
      signedLicense
    };
  }

  /**
   * 3.6 NetCafeServer dan so'rov holatini tekshirish (Polling Status)
   */
  static getActivationStatus(hardwareFingerprint) {
    this.initSchema();
    validateHwid(hardwareFingerprint);
    const club = db.prepare('SELECT * FROM clubs WHERE hardware_fingerprint = ?').get(hardwareFingerprint);
    if (club) {
      try { return { success: true, status: 'APPROVED', club: { id: club.id, name: club.name }, signedLicense: signClubLicense(club, hardwareFingerprint) }; }
      catch (error) { return { success:true,status:'REJECTED',code:['ACTIVE','TRIAL'].includes(club.status)?'LICENSE_EXPIRED':'REMOTE_BLOCKED',reason:error.message }; }
    }
    const request = db.prepare('SELECT * FROM activation_requests WHERE hardware_fingerprint = ? ORDER BY id DESC LIMIT 1').get(hardwareFingerprint);
    return { success: true, status: request?.status === 'REJECTED' ? 'REJECTED' : request ? 'PENDING' : 'NONE', reason: request?.rejection_reason };
  }

  /**
   * 4. Barcha kutilayotgan so'rovlarni olish (Super Admin PWA uchun)
   */
  static getPendingRequests() {
    this.initSchema();
    return db.prepare(`
      SELECT *,club_id IS NULL AS trial FROM activation_requests
      WHERE status = 'PENDING' 
      ORDER BY id DESC
    `).all();
  }

  /**
   * 5. Kriptografik Litsenziya Yaratish va Imzolash (HMAC-SHA256 Token)
   */
  static generateSignedLicense({ clubId, clubName, hardwareFingerprint, days = 30, maxPcs = 16, expiresAt: existingExpiry }) {
    const issuedAt = new Date().toISOString();
    const expiresAt = existingExpiry || new Date(Date.now() + positiveInteger(days, 30, 3650) * 86400000).toISOString();

    const payload = {
      clubId,
      clubName,
      hardwareFingerprint,
      status: 'ACTIVE',
      issuedAt,
      expiresAt,
      maxPcs: parseInt(maxPcs, 10) || 16,
      verifiedAt: issuedAt
    };

    const signature = crypto.createHmac('sha256', CLOUD_MASTER_KEY)
      .update(JSON.stringify(payload))
      .digest('hex');

    return { payload, signature };
  }

  /**
   * 6. Super Admin tomonidan litsenziyani tasdiqlash ([✅ TASDIQLASH])
   */
  static async approveActivation(requestId, { days = 30, maxPcs } = {}) {
    this.initSchema();

    const req = db.prepare('SELECT * FROM activation_requests WHERE id = ?').get(requestId);
    if (!req) {
      throw new Error(`So'rov topilmadi (ID: ${requestId})`);
    }

    if (req.status !== 'PENDING') {
      throw new Error(`Ushbu so'rov allaqachon ko'rib chiqilgan (Holat: ${req.status})`);
    }

    // Klubni aniqlash yoki yangi yaratish
    let club = null;
    if (req.club_id) {
      club = db.prepare('SELECT * FROM clubs WHERE id = ?').get(req.club_id);
    }

    if (!club) {
      club = db.prepare('SELECT * FROM clubs WHERE hardware_fingerprint = ?').get(req.hardware_fingerprint);
    }

    if(club?.subscription_plan)throw Error('Sinov qayta berilmaydi. Billing bo‘limini oching.');
    days = club ? positiveInteger(days, 30, 3650) : TRIAL_DAYS;
    maxPcs = positiveInteger(maxPcs, req.total_pcs);
    const expiresAtIso = new Date(Date.now() + days * 86400000).toISOString();

    if (club) {
      db.prepare(`
        UPDATE clubs 
        SET status = 'ACTIVE', 
            hardware_fingerprint = ?, 
            license_expires_at = ?,
            total_workstations = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(req.hardware_fingerprint, expiresAtIso, parseInt(maxPcs, 10) || req.total_pcs, club.id);
      club = db.prepare('SELECT * FROM clubs WHERE id = ?').get(club.id);
    } else {
      const slug = req.club_name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Math.floor(100 + Math.random() * 900);
      const res = db.prepare(`
        INSERT INTO clubs (
          name, slug, owner_name, owner_phone, city, status, 
          license_expires_at, total_workstations, server_lan_ip, server_version,
          hardware_fingerprint, last_heartbeat_at,subscription_plan,tariff_price_per_pc
        ) VALUES (?, ?, 'Menejer', '+998901234567', 'Toshkent', 'ACTIVE', ?, ?, ?, ?, ?, CURRENT_TIMESTAMP,'TRIAL',0)
      `).run(req.club_name, slug, expiresAtIso, parseInt(maxPcs, 10) || req.total_pcs, req.server_lan_ip, req.server_version, req.hardware_fingerprint);

      club = db.prepare('SELECT * FROM clubs WHERE id = ?').get(Number(res.lastInsertRowid));
    }

    if (!club.api_secret_token) {
      const key = 'softech_sec_' + crypto.randomBytes(24).toString('hex');
      db.prepare('UPDATE clubs SET api_secret_token = ? WHERE id = ?').run(key, club.id);
      club.api_secret_token = key;
    }

    // So'rovni APPROVED qilish
    db.prepare(`
      UPDATE activation_requests 
      SET status = 'APPROVED', club_id = ?, processed_at = CURRENT_TIMESTAMP 
      WHERE id = ?
    `).run(club.id, requestId);

    // Kriptografik imzolangan litsenziyani tayyorlash
    const signedLicense = signClubLicense(club,req.hardware_fingerprint);

    // Jonli WebSocket orqali NetCafeServer ga yuborish
    const ws = this.getSocket(`hwid:${req.hardware_fingerprint}`) || this.getSocket(`club:${club.id}`);
    let pushedViaWs = false;

    if (ws && ws.readyState === 1) { // WebSocket.OPEN
      try {
        ws.send(JSON.stringify({
          type: 'ACTIVATION_APPROVED',
          signedLicense,
          club: { id: club.id, name: club.name }
        }));
        pushedViaWs = true;
        console.log(`⚡ [Cloud-WS] Faollashtirilgan litsenziya jonli WebSocket orqali ${req.hardware_fingerprint} ga yuborildi!`);
      } catch (err) {}
    }

    // Telegram Bot xabarnomasi
    try {
      await TelegramBotService.sendMessage(
        `✅ <b>LITSENZIYA FAOLLASHTIRILDI!</b>\n🏢 Klub: <b>${escapeHtml(club.name)}</b>\n🖥️ HWID: <code>${req.hardware_fingerprint}</code>\n📅 Muddati: ${days} kun (${expiresAtIso.slice(0, 10)})`
      );
    } catch (err) {}

    return {
      success: true,
      message: "Klub litsenziyasi muvaffaqiyatli tasdiqlandi!",
      pushedViaWs,
      signedLicense,
      club
    };
  }

  /**
   * 7. Super Admin tomonidan litsenziya so'rovini rad etish ([❌ RAD ETISH])
   */
  static async rejectActivation(requestId, reason = 'Super Admin tomonidan rad etildi') {
    this.initSchema();
    const req = db.prepare('SELECT * FROM activation_requests WHERE id = ?').get(requestId);
    if (!req) throw new Error("So'rov topilmadi");

    db.prepare(`
      UPDATE activation_requests 
      SET status = 'REJECTED', rejection_reason = ?, processed_at = CURRENT_TIMESTAMP 
      WHERE id = ?
    `).run(reason, requestId);

    // WebSocket orqali rad xabarini yuborish
    const ws = this.getSocket(`hwid:${req.hardware_fingerprint}`);
    if (ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify({
          type: 'ACTIVATION_REJECTED',
          reason
        }));
      } catch (err) {}
    }

    return { success: true, message: "So'rov rad etildi." };
  }

  /**
   * 8. REMOTE KILL-SWITCH (Instant Emergency Lockdown)
   * SaaS egasi PWA dan [🚫 KLIENTNI BLOKLASH] ni bosganda chaqiriladi
   */
  static async dispatchKillSwitch(clubId, {
    reason = 'PAYMENT_OVERDUE',
    message = "DIQQAT: Dastur litsenziyasi to'xtatildi. Qayta faollashtirish uchun ta'minotchi bilan bog'laning: +998 95 222 06 44, +998 99 563 45 16"
  } = {}) {
    this.initSchema();

    const club = db.prepare('SELECT * FROM clubs WHERE id = ?').get(clubId);
    if (!club) throw new Error(`Klub topilmadi (ID: ${clubId})`);

    // 1. Bazadagi klub holatini SUSPENDED_PAYMENT ga o'tkazish
    db.prepare(`
      UPDATE clubs 
      SET status = 'SUSPENDED_PAYMENT', updated_at = CURRENT_TIMESTAMP 
      WHERE id = ?
    `).run(clubId);

    // 2. remote_commands navbatiga buyruq yozish (Oflayn bo'lsa navbatda turadi)
    db.prepare(`
      INSERT INTO remote_commands (club_id, command_type, payload, status)
      VALUES (?, 'LOCK_CLUB_LICENSE', ?, 'PENDING')
    `).run(clubId, JSON.stringify({ reason, message, timestamp: Date.now() }));

    // 3. Jonli WebSocket orqali Real-Time Kill-Switch zarbasi yuborish
    const hwidKey = club.hardware_fingerprint ? `hwid:${club.hardware_fingerprint}` : null;
    const clubKey = `club:${club.id}`;
    const ws = (hwidKey ? this.getSocket(hwidKey) : null) || this.getSocket(clubKey);

    let deliveredInstant = false;
    if (ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify({
          type: 'EMERGENCY_LOCKDOWN',
          reason,
          message,
          supportPhone: '+998 95 222 06 44, +998 99 563 45 16',
          timestamp: Date.now()
        }));
        deliveredInstant = true;
        console.log(`🚨 [Kill-Switch] Jonli WebSocket orqali ${escapeHtml(club.name)} darhol bloklandi!`);
      } catch (err) {
        console.warn('Kill-Switch yuborishda xatolik:', err.message);
      }
    }

    // 4. Telegram orqali Favqulodda Bildirishnoma
    try {
      await TelegramBotService.sendMessage(
        `🚨 <b>FAVQULODDA BLOKLASH (KILL-SWITCH IJROSI)!</b>\n🏢 Klub: <b>${escapeHtml(club.name)}</b>\n⚠️ Sabab: <b>${reason}</b>\n📡 Jonli yetkazildi: ${deliveredInstant ? '✅ HA (Darhol bloklandi)' : '⏳ NAVBATDA (Offline)'}`
      );
    } catch (err) {}

    return {
      success: true,
      deliveredInstant,
      clubId,
      clubName: club.name,
      message: `Kill-Switch buyrug'i ${deliveredInstant ? 'darhol yetkazildi va klub bloklandi' : 'navbatga qo\'yildi'}.`
    };
  }

  /**
   * 9. QULFDAN CHIQARISH (Litsenziyani qayta tiklash va muddat uzaytirish)
   */
  static async liftLockdown(clubId) {
    this.initSchema();
    const club = db.prepare('SELECT * FROM clubs WHERE id = ?').get(clubId);
    if (!club) throw new Error(`Klub topilmadi (ID: ${clubId})`);

    const newExpIso=club.license_expires_at;
    if(!(Date.parse(newExpIso)>Date.now()))throw Error('Avval obunani uzaytiring.');

    db.prepare(`
      UPDATE clubs 
      SET status = 'ACTIVE', license_expires_at = ?, updated_at = CURRENT_TIMESTAMP 
      WHERE id = ?
    `).run(newExpIso, clubId);

    db.prepare(`
      INSERT INTO remote_commands (club_id, command_type, payload, status)
      VALUES (?, 'UNLOCK_CLUB_LICENSE', ?, 'PENDING')
    `).run(clubId, JSON.stringify({ expiresAt: newExpIso, timestamp: Date.now() }));

    const hwidKey = club.hardware_fingerprint ? `hwid:${club.hardware_fingerprint}` : null;
    const ws = (hwidKey ? this.getSocket(hwidKey) : null) || this.getSocket(`club:${club.id}`);
    let deliveredInstant = false;

    if (ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify({
          type: 'LOCKDOWN_LIFTED',
          status: 'ACTIVE',
          expiresAt: newExpIso,
          message: "Litsenziya muvaffaqiyatli faollashtirildi.",
          timestamp: Date.now()
        }));
        deliveredInstant = true;
      } catch (err) {}
    }

    try {
      await TelegramBotService.sendMessage(
        `✅ <b>QULFDAN CHIQARILDI (LITSENZIYA FAOLLASHTIRILDI)!</b>\n🏢 Klub: <b>${escapeHtml(club.name)}</b>\n📅 Amal qilish muddati (${newExpIso.slice(0, 10)})`
      );
    } catch (err) {}

    return {
      success: true,
      deliveredInstant,
      clubId,
      status: 'ACTIVE',
      newExpiresAt: newExpIso,
      message: `Klub blokdan chiqarildi. Muddat o‘zgarmadi.`
    };
  }
}

