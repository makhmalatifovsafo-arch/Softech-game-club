import {requireBusiness} from './subscriptionPlans.js';
import crypto from 'node:crypto';
import {visit,reportStaff,bookingStart} from './bookingAudience.js';
import {sendBookingNotice} from './bookingNotice.js';
import {openClubs,telegramPlayer} from './playerDirectory.js';
import {liveTicket,notifyLive} from './liveSignals.js';
import {verifyTelemetryLicense} from './telemetryAuth.js';
const fail=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
// Store a cloud-authenticated stamp so jobs queued by older relay versions
// cannot supply their own Telegram identity. Bind it to this encrypted request.
function stamp(club,id,box){
  const token=process.env.SOFTECH_BOOKING_BOT_TOKEN;
  if(!token||!box.player)return null;
  return crypto.createHmac('sha256',token).update(JSON.stringify(['player-job',club,id,
    box.wrapped,box.iv,box.data,box.player.player,box.player.chat])).digest('hex');
}
function unpack(club,row){
  const box=parse(row.box);
  const tag=stamp(club,row.id,box);
  const player=tag&&tag===box.tag?box.player:null;
  return {id:row.id,expires_at:row.expires_at,box:{wrapped:box.wrapped,iv:box.iv,data:box.data},...(player?{player}:{})};
}
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
const parse=v=>typeof v==='string'?JSON.parse(v):v;
export class MobileRelay {
 constructor({db,client}){this.db=db;this.client=client;if(db)db.exec(`CREATE TABLE IF NOT EXISTS mobile_agents(club_id INTEGER PRIMARY KEY,public_key TEXT NOT NULL,last_seen TEXT NOT NULL);CREATE TABLE IF NOT EXISTS mobile_requests(id TEXT PRIMARY KEY,club_id INTEGER NOT NULL,receipt_hash TEXT NOT NULL,ip_hash TEXT NOT NULL,request_hash TEXT NOT NULL,box TEXT NOT NULL,result TEXT,created_at TEXT NOT NULL,expires_at TEXT NOT NULL);CREATE INDEX IF NOT EXISTS mobile_requests_club ON mobile_requests(club_id,created_at);`);}
 async query(q){const r=await q;if(r.error)throw fail(r.error.code==='PGRST202'||r.error.code==='42P01'?'Mobil ilova uchun 20261031_mobile_relay.sql migratsiyasini bajaring.':'Mobil aloqa bazasi javob bermadi.',503);return r.data;}
 async club(id){const row=this.db?this.db.prepare('SELECT * FROM clubs WHERE id=?').get(id):await this.query(this.client.from('clubs').select('*').eq('id',id).maybeSingle());if(!row||!['ACTIVE','TRIAL'].includes(row.status)||Date.parse(row.license_expires_at)<=Date.now()||!Number.isFinite(Date.parse(row.license_expires_at)))throw fail('Klub topilmadi yoki litsenziyasi faol emas.',403);return row;}
 async connection(id){
  const [club,agent]=await Promise.all([this.club(id),this.db?
    this.db.prepare('SELECT * FROM mobile_agents WHERE club_id=?').get(id):
    this.query(this.client.from('mobile_agents').select('last_seen,public_key').eq('club_id',id).maybeSingle())]);
  requireBusiness(club);
  if(!agent||!(Date.parse(agent.last_seen)>=Date.now()-35000))throw fail('Klub serveri bilan aloqa yo‘q. Server va internetni tekshiring.',503);
  return {clubId:id,name:club.name,publicKey:parse(agent.public_key),lastSeen:agent.last_seen};
 }
 async enqueue(input,ip,player=null){
  const {id,clubId,receipt}=input;
  // Only the Telegram-authenticated route may stamp a player identity.
  const box={wrapped:input.box?.wrapped,iv:input.box?.iv,data:input.box?.data,...(player?{player}:{})};
  if(player)box.tag=stamp(clubId,id,box);
  if(!uuid(id)||!Number.isSafeInteger(clubId)||clubId<1||typeof receipt!=='string'||receipt.length<40||receipt.length>64||typeof box?.wrapped!=='string'||typeof box.iv!=='string'||typeof box.data!=='string'||JSON.stringify(box).length>65536)throw fail('Mobil so‘rov yaroqsiz.');
  const current=await this.connection(clubId);
  // A rotated key is rejected before insertion. No retries on uncertain writes.
  if(player&&input.agentN!==undefined&&input.agentN!==current.publicKey.n)
    return {success:false,keyChanged:true};
  const row={id,club_id:clubId,receipt_hash:digest(receipt),ip_hash:digest(ip),request_hash:digest(JSON.stringify(box)),box,created_at:new Date().toISOString(),expires_at:new Date(Date.now()+30000).toISOString()};
  if(this.db){this.db.exec('BEGIN IMMEDIATE');try{this.db.prepare('DELETE FROM mobile_requests WHERE created_at<?').run(new Date(Date.now()-600000).toISOString());const old=this.db.prepare('SELECT * FROM mobile_requests WHERE id=?').get(id);if(old){if(old.receipt_hash!==row.receipt_hash||old.request_hash!==row.request_hash||old.club_id!==clubId)throw fail('So‘rov ID band.',409);}else{const since=new Date(Date.now()-60000).toISOString();const count=this.db.prepare('SELECT count(*) AS n FROM mobile_requests WHERE created_at>? AND (ip_hash=? OR club_id=?)').get(since,row.ip_hash,clubId).n;if(count>=120)throw fail('So‘rovlar ko‘p. Bir daqiqadan keyin urinib ko‘ring.',429);this.db.prepare('INSERT INTO mobile_requests(id,club_id,receipt_hash,ip_hash,request_hash,box,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)').run(id,clubId,row.receipt_hash,row.ip_hash,row.request_hash,JSON.stringify(box),row.created_at,row.expires_at);}this.db.exec('COMMIT');}catch(e){this.db.exec('ROLLBACK');throw e;}}
  else {const {error}=await this.client.rpc('softech_mobile_enqueue',{p_id:id,p_club_id:clubId,p_receipt_hash:row.receipt_hash,p_ip_hash:row.ip_hash,p_request_hash:row.request_hash,p_box:box});if(error)throw fail(error.code==='P0001'?'So‘rovlar ko‘p yoki so‘rov ID band.':'Mobil so‘rov saqlanmadi; migratsiyani tekshiring.',error.code==='P0001'?429:503);}
  await notifyLive(clubId,'jobs');return {success:true,id};
 }
 async result({id,receipt}){if(!uuid(id)||typeof receipt!=='string'||receipt.length>64)throw fail('So‘rov yaroqsiz.');const row=this.db?this.db.prepare('SELECT * FROM mobile_requests WHERE id=? AND receipt_hash=?').get(id,digest(receipt)):await this.query(this.client.from('mobile_requests').select('*').eq('id',id).eq('receipt_hash',digest(receipt)).maybeSingle());if(!row)throw fail('So‘rov topilmadi.',404);await this.club(Number(row.club_id));if(row.result)return {state:'DONE',result:parse(row.result)};return {state:Date.parse(row.expires_at)+20000<=Date.now()?'EXPIRED':'PENDING'};}
 async poll(input){const license=verifyTelemetryLicense(input.signedLicense);if(!license)throw fail('Server litsenziyasi yaroqsiz.',401);const id=Number(license.clubId),club=await this.club(id);if(license.hardwareFingerprint!==club.hardware_fingerprint)throw fail('Server boshqa klubga tegishli.',403);
  const jwk=input.publicKey;if(!jwk||jwk.kty!=='RSA'||typeof jwk.n!=='string'||jwk.n.length<342||jwk.n.length>1024||jwk.e!=='AQAB'||jwk.d)throw fail('Server kaliti yaroqsiz.');const publicKey={kty:'RSA',n:jwk.n,e:jwk.e,alg:'RSA-OAEP-256',ext:true};
  if(jwk.onlineBooking===true)publicKey.onlineBooking=true;
  const now=new Date().toISOString();
  // Agent identity has been verified. Refresh presence independently of the
  // request queue, but always save receipts before listing pending jobs.
  const heartbeat=()=>this.db?
    this.db.prepare('INSERT INTO mobile_agents VALUES(?,?,?) ON CONFLICT(club_id) DO UPDATE SET public_key=excluded.public_key,last_seen=excluded.last_seen').run(id,JSON.stringify(publicKey),now):
    this.query(this.client.from('mobile_agents').upsert({club_id:id,public_key:publicKey,last_seen:now},{onConflict:'club_id'}));
  const acknowledged=[];
  const exchange=async()=>{
    for(const r of Array.isArray(input.results)?input.results.slice(0,10):[]){
      if(!uuid(r.id)||!r.result||JSON.stringify(r.result).length>3000000)continue;
      if(this.db)this.db.prepare('UPDATE mobile_requests SET result=? WHERE id=? AND club_id=? AND result IS NULL').run(JSON.stringify(r.result),r.id,id);
      else await this.query(this.client.from('mobile_requests').update({result:r.result}).eq('id',r.id).eq('club_id',id).is('result',null));
      acknowledged.push(r.id);
    }
    if(input.receiptsOnly===true&&acknowledged.length)return [];
    return this.db?this.db.prepare('SELECT id,box,expires_at FROM mobile_requests WHERE club_id=? AND result IS NULL AND expires_at>? ORDER BY created_at LIMIT 10').all(id,now):
      this.query(this.client.from('mobile_requests').select('id,box,expires_at').eq('club_id',id).is('result',null).gt('expires_at',now).order('created_at').limit(10));
  };
  const [,rows]=await Promise.all([heartbeat(),exchange()]);
  const [noticeAck,staffAck]=await Promise.all([
    input.bookingNotice?sendBookingNotice(club,input.bookingNotice):undefined,
    input.bookingStaff?reportStaff(this,id,input.bookingStaff).catch(()=>false):undefined,
    acknowledged.length?notifyLive(id,'result'):undefined
  ]);
  return {jobs:rows.map(r=>unpack(id,r)),acknowledged,...(staffAck!==undefined?{staffAck}:{}),...(noticeAck?{noticeAck}:{})};
 }
}
export async function handleMobileRoute(req,res,storage){const url=new URL(req.url,'http://localhost');if(!url.pathname.startsWith('/api/mobile/'))return false;res.setHeader('Cache-Control','no-store');try{const relay=new MobileRelay(storage);let body={};if(req.method==='POST'){if(req.body!==undefined)body=typeof req.body==='string'?JSON.parse(req.body):req.body;else{let raw='';for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>32000000)throw fail('So‘rov juda katta.',413);}body=JSON.parse(raw||'{}');}if(!body||Array.isArray(body)||typeof body!=='object')throw fail('JSON obyekti talab qilinadi.');}let result;
 if(url.pathname==='/api/mobile/clubs'&&req.method==='GET')result=await openClubs(relay,Date.now(),url.searchParams.get('keys')==='1');
 else if(url.pathname==='/api/mobile/booking-start'&&req.method==='POST')
   result=await bookingStart(storage,req.headers['x-telegram-bot-api-secret-token'],body);
 else if(url.pathname==='/api/mobile/booking-visit'&&req.method==='POST')
   result=await visit(storage,body.initData,null,null,body.history===true);
 else if(url.pathname==='/api/mobile/player'&&req.method==='POST'){
   const player=telegramPlayer(body.initData,body.clubId);
   result=await relay.enqueue(body,String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0],player);
   // An analytics outage must never cancel a queued or paid booking.
   if(result.success)try{await visit(storage,body.initData,body.clubId,player);}catch{}
 }
 else if(url.pathname==='/api/mobile/connection'&&req.method==='GET'){const id=Number(url.searchParams.get('club'));if(!Number.isSafeInteger(id)||id<1)throw fail('Klub raqamini kiriting.');result=await relay.connection(id);}
 else if(url.pathname==='/api/mobile/live'&&req.method==='POST'){await relay.poll(body);result=liveTicket(Number(body.signedLicense.payload.clubId),'server');}
 else if(url.pathname==='/api/mobile/agent'&&req.method==='POST')result=await relay.poll(body);
 else if(url.pathname==='/api/mobile/request'&&req.method==='POST')result=await relay.enqueue(body,String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0]);
 else if(url.pathname==='/api/mobile/result'&&req.method==='POST')result=await relay.result(body);
 else throw fail('Yo‘l topilmadi.',404);
 res.statusCode=200;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result));
 }catch(e){res.statusCode=e.statusCode||(e instanceof SyntaxError?400:503);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({error:e.statusCode||e instanceof SyntaxError?e.message:'Mobil aloqa sozlanmagan yoki vaqtincha ishlamayapti.'}));}return true;}
