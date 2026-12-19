import crypto from 'node:crypto';
import {bookingWebhookKey as webhookKey,appUrl} from './bookingSetup.js';
import {telegramPlayer} from './playerDirectory.js';

const initialized=new WeakSet();
function schema(db){
 if(!db||initialized.has(db))return;
 db.exec(`CREATE TABLE IF NOT EXISTS booking_audience (
  visitor TEXT PRIMARY KEY, first_seen BIGINT NOT NULL, last_seen BIGINT NOT NULL,
  opened INTEGER NOT NULL CHECK(opened IN (0,1)), started INTEGER NOT NULL CHECK(started IN (0,1))
);
CREATE TABLE IF NOT EXISTS booking_membership (
  club_id BIGINT NOT NULL, player TEXT NOT NULL,
  visitor TEXT NOT NULL REFERENCES booking_audience(visitor) ON DELETE CASCADE,
  staff_role TEXT CHECK(staff_role IN ('club_owner','administrator')),
  PRIMARY KEY(club_id,player)
);
CREATE INDEX IF NOT EXISTS booking_audience_link ON booking_membership(visitor);`);
 initialized.add(db);
}
const env=()=>process.env.SOFTECH_BOOKING_BOT_TOKEN;

const enabled=()=>/^[A-Za-z0-9_-]{32,256}$/.test(webhookKey()||'');
function fingerprint(chat){
 if(!env())throw Object.assign(Error('Bron boti sozlanmagan.'),{statusCode:503});
 return crypto.createHmac('sha256',process.env.SOFTECH_BOOKING_STATS_KEY||env())
   .update('booking-audience:'+chat).digest('hex');
}
async function remote(query){
 const {data,error}=await query.abortSignal(AbortSignal.timeout(1700));
 if(error)throw Error('Telegram statistikasi bazasi bilan aloqa yo‘q.');
 return data;
}
// Store neither raw Telegram IDs nor initData in analytics. A member key is
// scoped to one club. Only the authenticated cashier may report its roles.
async function record({db,client},visitor,at,opened,club=null,player=null){
 if(!db)return remote(client.rpc('softech_booking_visit',{
   p_visitor:visitor,p_at:at,p_opened:opened,p_club:club,p_player:player}));
 schema(db);
 db.prepare(`INSERT INTO booking_audience(visitor,first_seen,last_seen,opened,started)
VALUES(:visitor,:at,:at,:opened,1-:opened)
ON CONFLICT(visitor) DO UPDATE SET
 first_seen=min(booking_audience.first_seen,excluded.first_seen),
 last_seen=max(booking_audience.last_seen,excluded.last_seen),
 opened=max(booking_audience.opened,excluded.opened),
 started=max(booking_audience.started,excluded.started)`).run({visitor,at,opened});
 if(club)db.prepare(`INSERT INTO booking_membership(club_id,player,visitor) VALUES(:club,:player,:visitor)
 ON CONFLICT(club_id,player) DO UPDATE SET visitor=excluded.visitor WHERE booking_membership.visitor<>excluded.visitor`).run({visitor,club,player});
}
// Polling an existing ticket reuses the same signed Telegram launch.
// Suppress duplicate database writes while a warm function handles that launch.
const recorded=new WeakMap();
export async function visit(storage,initData,club=null,identity=null){
 const user=identity||telegramPlayer(initData,club??1);
 const visitor=fingerprint(user.chat);
 // Signed opening time, not server polling frequency or a client-provided clock.
 const at=Number(new URLSearchParams(initData).get('auth_date'))*1000;
 if(club){
   const store=storage.db||storage.client;
   let recent=recorded.get(store);
   if(!recent){recent=new Map();recorded.set(store,recent);}
   const key=club+':'+user.player;
   if(recent.get(key)===at)return;
   await record(storage,visitor,at,1,club,user.player);
   if(recent.size>=4096)recent.delete(recent.keys().next().value);
   recent.set(key,at);return;
 }
 await record(storage,visitor,at,1);
 const links=storage.db?storage.db.prepare('SELECT club_id,staff_role FROM booking_membership WHERE visitor=? AND staff_role IS NOT NULL ORDER BY club_id').all(visitor)
   :await remote(storage.client.from('booking_membership').select('club_id,staff_role').eq('visitor',visitor).not('staff_role','is',null).order('club_id'));
 return {staff:links.map(r=>({club:Number(r.club_id),role:r.staff_role}))};
}
export async function reportStaff({db,client},club,staff){
 if(!staff||Array.isArray(staff)||typeof staff!=='object'||Object.keys(staff).length>1000||
   Object.entries(staff).some(([key,role])=>!/^[a-f0-9]{64}$/.test(key)||!['club_owner','administrator'].includes(role)))return false;
 if(!db)await remote(client.rpc('softech_booking_roles',{p_club:club,p_staff:staff}));
 else{
   schema(db);
   db.prepare(`UPDATE booking_membership SET staff_role=json_extract(?, '$."' || player || '"')
     WHERE club_id=? AND (staff_role IS NOT NULL OR json_extract(?, '$."' || player || '"') IS NOT NULL)`)
     .run(JSON.stringify(staff),club,JSON.stringify(staff));
 }
 return true;
}
export async function bookingStart(storage,header,body,now=Date.now()){
 const key=webhookKey();
 if(!enabled()||typeof header!=='string'||Buffer.byteLength(header)!==Buffer.byteLength(key)||
   !crypto.timingSafeEqual(Buffer.from(header),Buffer.from(key)))
   throw Object.assign(Error('Ruxsat berilmagan.'),{statusCode:403});
 const message=body?.message,uid=message?.from?.id,at=message?.date*1000;
 if(message?.chat?.type==='private'&&Number.isSafeInteger(uid)&&uid>0&&!message.from.is_bot&&
   message.chat.id===uid&&/^\/start(?:@\w+)?(?:\s|$)/i.test(message.text||'')&&
   Number.isSafeInteger(at)&&at<=now+30000&&at>=now-86400000)
 {
   await record(storage,fingerprint(String(uid)),at,0);
   return {method:'sendMessage',chat_id:uid,
     text:'Softech Play’ga xush kelibsiz! Klub, vaqt va PC tanlang. Depozitni klub tasdiqlagach bron kuchga kiradi.',
     reply_markup:{inline_keyboard:[[{text:'Bron qilish',web_app:{url:appUrl()}}]]}};
 }
 return {ok:true};
}
export async function bookingStats({db,client},period,now=Date.now()){
 const days=[7,30,90].includes(Number(period))?Number(period):30;
 const day=86400000,offset=5*3600000;
 const today=Math.floor((now+offset)/day)*day-offset,since=today-(days-1)*day;
 schema(db);
 const data=db?db.prepare(`WITH roles AS (
  SELECT visitor, MAX(CASE WHEN staff_role='club_owner' THEN 2 ELSE 1 END) AS rank_no
  FROM booking_membership WHERE staff_role IS NOT NULL GROUP BY visitor
)
SELECT count(*) AS total, count(*) FILTER(WHERE started=1) AS starts,
  count(*) FILTER(WHERE opened=1) AS mini,
  count(*) FILTER(WHERE opened=0) AS start_only,
  count(*) FILTER(WHERE opened=1 AND rank_no IS NULL) AS customers,
  count(*) FILTER(WHERE rank_no=1) AS admins,
  count(*) FILTER(WHERE rank_no=2) AS owners,
  count(*) FILTER(WHERE last_seen>=:today) AS today,
  count(*) FILTER(WHERE last_seen>=:since) AS active,
  count(*) FILTER(WHERE first_seen>=:since) AS fresh
FROM booking_audience LEFT JOIN roles USING(visitor)`).get({today,since})
   :await remote(client.rpc('softech_booking_stats',{p_today:today,p_since:since}));
 return {success:true,days,...data,configured:!!env(),webhookSecret:enabled()};
}
export async function handleBookingStats(req,res,storage,authorize){
 const url=new URL(req.url,'http://localhost');
 if(req.method!=='GET'||url.pathname!=='/api/analytics/booking-bot')return false;
 res.setHeader('Cache-Control','no-store');
 if(!authorize(req,res))return true;
 res.setHeader('Content-Type','application/json; charset=utf-8');
 try{res.end(JSON.stringify(await bookingStats(storage,url.searchParams.get('days'))));}
 catch{res.statusCode=503;res.end(JSON.stringify({success:false,error:'Bot statistikasi yuklanmadi. Baza va migratsiyani tekshiring.'}));}
 return true;
}
