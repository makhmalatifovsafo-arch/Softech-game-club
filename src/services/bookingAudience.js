import crypto from 'node:crypto';
import {cleanHandle,statCommand} from './bookingStatCommand.js';
import {bookingWebhookKey as webhookKey,appUrl} from './bookingSetup.js';
import {telegramPlayer} from './playerDirectory.js';
import {subscribe,recoverStarter} from './bookingSubscribers.js';
import {broadcastCommand,resumeBroadcast} from './bookingBroadcast.js';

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
 const columns=new Set(db.prepare('PRAGMA table_info(booking_audience)').all().map(c=>c.name));
 if(!columns.has('username'))db.exec('ALTER TABLE booking_audience ADD COLUMN username TEXT');
 if(!columns.has('username_seen'))db.exec('ALTER TABLE booking_audience ADD COLUMN username_seen INTEGER');
 db.exec('CREATE INDEX IF NOT EXISTS booking_audience_first ON booking_audience(first_seen,visitor)');
 if(!db.prepare('PRAGMA table_info(booking_membership)').all().some(c=>c.name==='last_visit'))
   db.exec('ALTER TABLE booking_membership ADD COLUMN last_visit INTEGER');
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
async function record({db,client},visitor,at,opened,username,club=null,player=null){
 if(!db){
   const params={p_visitor:visitor,p_at:at,p_opened:opened,p_club:club,p_player:player};
   const {error}=await client.rpc('softech_booking_named_visit',{...params,p_username:username})
     .abortSignal(AbortSignal.timeout(1700));
   if(!error)return;
   // During a rolling migration the previous anonymous counter is still usable.
   if(['PGRST202','42883'].includes(error.code))return remote(client.rpc('softech_booking_visit',params));
   throw Error('Telegram statistikasi bazasi bilan aloqa yo‘q.');
 }
 schema(db);
 db.prepare(`INSERT INTO booking_audience(visitor,first_seen,last_seen,opened,started)
VALUES(:visitor,:at,:at,:opened,1-:opened)
ON CONFLICT(visitor) DO UPDATE SET
 first_seen=min(booking_audience.first_seen,excluded.first_seen),
 last_seen=max(booking_audience.last_seen,excluded.last_seen),
 opened=max(booking_audience.opened,excluded.opened),
 started=max(booking_audience.started,excluded.started)`).run({visitor,at,opened});
 db.prepare(`UPDATE booking_audience SET username=?,username_seen=? WHERE visitor=? AND last_seen<=?
   AND (username_seen IS NULL OR username_seen<?)`).run(username,at,visitor,at,at);
 if(club)db.prepare(`INSERT INTO booking_membership(club_id,player,visitor,last_visit) VALUES(:club,:player,:visitor,:at)
 ON CONFLICT(club_id,player) DO UPDATE SET visitor=excluded.visitor,last_visit=max(coalesce(booking_membership.last_visit,0),excluded.last_visit)`).run({visitor,club,player,at});
}
// Polling an existing ticket reuses the same signed Telegram launch.
// Suppress duplicate database writes while a warm function handles that launch.
const recorded=new WeakMap();
export async function visit(storage,initData,club=null,identity=null,history=false){
 const user=identity||telegramPlayer(initData,club??1);
 const visitor=fingerprint(user.chat);
 // Signed opening time, not server polling frequency or a client-provided clock.
 const params=new URLSearchParams(initData);
 const at=Number(params.get('auth_date'))*1000;
 // Telegram's signed user field has already been verified by telegramPlayer.
 // Keep the optional handle out of the player object sent to the cashier.
 const profile=JSON.parse(params.get('user'));
 if(String(profile.id)!==user.chat)throw Object.assign(Error('Telegram hisobi mos emas.'),{statusCode:401});
 const username=cleanHandle(profile.username);
 if(club){
   const store=storage.db||storage.client;
   let recent=recorded.get(store);
   if(!recent){recent=new Map();recorded.set(store,recent);}
   const key=club+':'+user.player;
   if(recent.get(key)===at)return;
   await record(storage,visitor,at,1,username,club,user.player);
   if(recent.size>=4096)recent.delete(recent.keys().next().value);
   recent.set(key,at);return;
 }
 await record(storage,visitor,at,1,username);
 // A subscriber registry outage must not block a booking.
 await recoverStarter(storage,visitor,user.chat).catch(()=>console.warn('Booking subscriber recovery unavailable.'));
 const links=storage.db?storage.db.prepare('SELECT club_id,staff_role FROM booking_membership WHERE visitor=? AND staff_role IS NOT NULL ORDER BY club_id').all(visitor)
   :await remote(storage.client.from('booking_membership').select('club_id,staff_role').eq('visitor',visitor).not('staff_role','is',null).order('club_id'));
 const profileData={staff:links.map(r=>({club:Number(r.club_id),role:r.staff_role}))};
 if(history){
   // Never accept a visitor identifier from the client. Old memberships also
   // work even if the club has stopped listing new seats.
   const rows=storage.db?storage.db.prepare('SELECT club_id FROM booking_membership WHERE visitor=? ORDER BY last_visit DESC,club_id LIMIT 100').all(visitor)
     :await remote(storage.client.from('booking_membership').select('club_id').eq('visitor',visitor)
       .order('last_visit',{ascending:false,nullsFirst:false}).order('club_id').limit(100));
   profileData.clubs=[...new Set(rows.map(r=>Number(r.club_id)).filter(n=>Number.isSafeInteger(n)&&n>0))];
   profileData.scope=crypto.createHmac('sha256',env()).update('booking-display:'+user.chat).digest('hex');
 }
 return profileData;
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
 if(typeof body?.broadcastResume==='string')return resumeBroadcast(storage,body.broadcastResume);
 const message=body?.message,uid=message?.from?.id,at=message?.date*1000;
 if(message?.chat?.type==='private'&&Number.isSafeInteger(uid)&&uid>0&&!message.from.is_bot&&
   message.chat.id===uid&&!message.sender_chat&&!message.via_bot&&!message.business_connection_id&&!message.forward_origin&&
   Number.isSafeInteger(at)&&at<=now+30000&&at>=now-86400000)
 {
   if(/^\/stat(?:@softechplay_bot)?(?:\s|$)/i.test(message.text))return statCommand(storage,message,bookingStats,now);
   const visitor=fingerprint(String(uid));
   if(!/^\/start(?:@softechplay_bot)?(?:\s|$)/i.test(message.text))return broadcastCommand(storage,message,visitor,now);
   await record(storage,visitor,at,0,cleanHandle(message.from.username));
   await subscribe(storage,visitor,uid,at,message.message_id||0,now);
   // A printed QR carries a public club number, never an authorization token.
   const match=/^\/start(?:@softechplay_bot)?\s+club_([1-9]\d{0,15})$/i.exec(message.text.trim());
   const clubId=Number(match?.[1]);
   const target=new URL(appUrl());
   const direct=Number.isSafeInteger(clubId);
   if(direct)target.searchParams.set('club',String(clubId));
   return {method:'sendMessage',chat_id:uid,
     text:(direct?'Klub №'+clubId+' · Bron qilish\nVaqt va kompyuterni tanlash uchun shu xabar ostidagi tugmani bosing.':
       'Softech Play’ga xush kelibsiz! Klub, vaqt va PC tanlang. Depozitni klub tasdiqlagach bron kuchga kiradi.')+
       '\n\nUmumiy xabarlarni o‘chirish uchun /stop yuboring.',
     reply_markup:{inline_keyboard:[[{text:direct?'№'+clubId+' · Bron qilish':'Bron qilish',web_app:{url:target.href}}]]}};
 }
 return {ok:true};
}
export async function bookingStats({db,client},period,now=Date.now(),rolling=false){
 const days=[7,30,90].includes(Number(period))?Number(period):30;
 const day=86400000,offset=5*3600000;
 const today=rolling?now-day:Math.floor((now+offset)/day)*day-offset,since=today-(days-1)*day;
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
