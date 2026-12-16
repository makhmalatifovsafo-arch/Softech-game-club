import { clubSetupStatus } from './clubSetupFinalize.js';

// The installed server provisions staff, PCs and financial telemetry in tenant 1.
// A cloud identifier is never a SQLite tenant selector.
export const localClubId = 1;
export function initializeBinding(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS installation_binding (
    local_id INTEGER PRIMARY KEY CHECK(local_id=1) REFERENCES clubs(id),
    cloud_id INTEGER NOT NULL, hwid TEXT NOT NULL, requested_at INTEGER
  )`);
}

export function checkBinding(db, payload, online = false) {
  const id = Number(payload?.clubId);
  const hwid = payload?.hardwareFingerprint;
  const row = db.prepare('SELECT * FROM installation_binding WHERE local_id=?').get(localClubId);
  const conflict = !Number.isSafeInteger(id) || id < 1 || !hwid || hwid.includes('UNKNOWN') ||
    !db.prepare('SELECT 1 FROM clubs WHERE id=?').get(localClubId) ||
    (row && (row.cloud_id !== id || row.hwid !== hwid));
  if (conflict) throw Error('Klub yoki qurilma bog‘lanishi boshqa. Texnik yordamga murojaat qiling.');
  if (!row) {
    // Pre-binding versions kept one staff delivery receipt per cloud ID.
    // Re-provisioning an existing manager left the earlier receipts intact.
    // Revisions are signed remote_commands IDs from one increasing sequence.
    let latestOther = null;
    const hasTable = table => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
    for (const table of ['cloud_manager_state','cloud_administrator_state']) {
      if (!hasTable(table)) continue;
      const other = db.prepare(`SELECT max(revision) AS revision FROM ${table} WHERE club_id<>?`).get(id);
      if (other.revision != null) latestOther = Math.max(latestOther ?? 0, other.revision);
    }
    if (latestOther != null) {
      const manager = hasTable('cloud_manager_state') && db.prepare(`
        SELECT s.revision FROM cloud_manager_state s JOIN users u ON u.id=s.user_id
        WHERE s.club_id=? AND u.club_id=? AND u.role IN ('club_owner','manager')
          AND u.password_hash IS NOT NULL AND length(u.password_hash)>0
      `).get(id, localClubId);
      if (!manager || !Number.isSafeInteger(manager.revision) || manager.revision <= latestOther)
        throw Error('Xodimning joriy klubga bog‘lanishi tasdiqlanmadi. Superadmin HWID va menejer akkauntini tekshirsin.');
      if (online !== true)
        throw Error('Oldingi xodim yozuvlari topildi. Klub litsenziyasi internet orqali qayta tekshirilmoqda.');
    }
  }
  return row;
}

// Called only AFTER HMAC, hardware, clock, expiry and persistent lock checks.
// A cached license may establish identity but cannot clear a local suspension.
export function reconcileClub(db, payload, online) {
  if (payload?.status !== 'ACTIVE' || !(Date.parse(payload.expiresAt)>Date.now())) throw Error('Litsenziya faol emas.');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!checkBinding(db, payload, online)) db.prepare('INSERT INTO installation_binding(local_id,cloud_id,hwid) VALUES(?,?,?)')
      .run(localClubId,Number(payload.clubId),payload.hardwareFingerprint);
    const expires = new Date(payload.expiresAt).toISOString();
    db.prepare(`UPDATE clubs SET expires_at=?, is_active=CASE WHEN ? THEN 1 ELSE is_active END
      WHERE id=? AND (expires_at IS NOT ? OR (? AND is_active IS NOT 1))`)
      .run(expires,Number(online),localClubId,expires,Number(online));
    db.exec('COMMIT');
  } catch(error) { db.exec('ROLLBACK'); throw error; }
}

export function inspectClub(db, license, {blocked=false, deep=false}={}) {
  const issues=[];
  try {
    if (deep && db.prepare('PRAGMA quick_check(1)').get()?.quick_check!=='ok') issues.push('SQLite yaxlitligi buzilgan');
    for (const [table, fields] of Object.entries({
      clubs:['is_active','expires_at'], users:['permissions','password_hash','role','club_id'],
      sessions:['club_id','status'], computers:['current_session_id','pc_number'], transactions:['club_id'],
      club_setup_drafts:['completed_at','installation_kind','base_fingerprint'],club_setup_receipts:['request_id'],
      installation_binding:['cloud_id','hwid','requested_at']
    })) {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c=>c.name);
      if(fields.some(c=>!cols.includes(c))) issues.push('Migratsiya kerak ('+table+')');
    }
    if (issues.length) return {ready:false,issues};
    const club = db.prepare('SELECT is_active,expires_at FROM clubs WHERE id=?').get(localClubId);
    if (!club) return {ready:false,issues:['Lokal klub topilmadi']};
    if (blocked || !license.isOperational()) issues.push(license.lockReason || 'Litsenziya sinxronlanmagan');
    if (!checkBinding(db,license.licenseData)) issues.push('Klub bog‘lanmagan');
    if (club.is_active!==1 || !(Date.parse(club.expires_at)>Date.now()) ||
        Date.parse(club.expires_at)!==Date.parse(license.licenseData.expiresAt)) issues.push('Lokal obuna eskirgan');
    if (clubSetupStatus(db,localClubId).required) issues.push('Klub sozlamalari yakunlanmagan');
    const accounts=db.prepare("SELECT * FROM users WHERE club_id=? AND role IN ('administrator','club_owner')").all(localClubId);
    const active=accounts.filter(u=>u.is_active!==0 && u.password_hash);
    if(!active.length) issues.push('Faol xodim akkaunti topilmadi');
    else if(!active.some(u=>{
      if(u.role==='club_owner')return true;
      let rights;try{rights=JSON.parse(u.permissions);}catch{return false;}
      return Array.isArray(rights) && (rights.includes('*') || rights.includes('session:manage'));
    }))issues.push('Kassada seans boshqarish vakolati yo‘q');
    return {ready:!issues.length,issues,expiresAt:club.expires_at,accounts:active.length};
  } catch { return {ready:false,issues:['Baza yoki klub bog‘lanishini tekshiring']}; }
}
