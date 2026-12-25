import crypto from 'node:crypto';
import WebSocket from 'ws';
import {connectLive} from './liveConnection.js';
import { cloudFetch } from './cloudIpv4.js';
import {mobileRoleAllows,mobileStaffView,mobileManagerSetting} from './mobileRolePolicy.js';
import {readRequest,seal} from './mobileCrypto.js';
async function synchronizeWrite(callback){
 if(!callback)return true;
 let timer;
 // The operation is already committed locally. Give cloud snapshots a short
 // head start, but let their existing retry loop finish without delaying the receipt.
 try{return await Promise.race([callback(),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),1500);timer.unref();})]);}
 finally{clearTimeout(timer);}
}
export function allowedMobileRequest(request){
 if(!request||typeof request.path!=='string'||request.path.length>1000||!['GET','POST','PUT','PATCH','DELETE'].includes(request.method))return false;
 const u=new URL(request.path,'http://localhost');if(u.origin!=='http://localhost'||!request.path.startsWith('/api/')||request.path.includes('%')||request.path.includes('\\')||u.hash||u.pathname!==request.path.split('?')[0])return false;
 if(u.pathname==='/api/sessions/transfer-preview'&&request.method==='GET')return [...u.searchParams.keys()].every(k=>['fromComputerId','toComputerId'].includes(k))&&!!u.searchParams.get('fromComputerId')&&!!u.searchParams.get('toComputerId');
 if(u.pathname==='/api/bookings'&&request.method==='GET')return [...u.searchParams.keys()].every(k=>['date','offset','computer','refunds','bookingId','groupId'].includes(k));
 if(request.method==='POST'&&(['/api/bookings/allocation-preview','/api/bookings/move','/api/bookings/move-preview'].includes(u.pathname)||/^\/api\/booking-groups\/[a-f0-9-]{36}\/(check-in-preview|check-in|checkout-preview|checkout)$/.test(u.pathname)))return true;
 if(u.pathname==='/api/audit-logs'&&request.method==='GET'&&u.searchParams.has('beforeId'))
   return [...u.searchParams.keys()].every(k=>['limit','beforeId'].includes(k))&&u.searchParams.getAll('beforeId').length===1&&
     /^[1-9]\d*$/.test(u.searchParams.get('beforeId'))&&Number.isSafeInteger(Number(u.searchParams.get('beforeId')));
 if([...u.searchParams.keys()].some(k=>!['from','to','date','category','search','limit'].includes(k)))return false;
 if(mobileManagerSetting(request.path,request.method))return true;
 if(u.pathname==='/api/booking-settings')return ['GET','PUT'].includes(request.method);
 if(request.method==='POST'&&/^\/api\/bookings\/\d+\/(check-in-preview|check-in|cancel|refund)$/.test(u.pathname))return true;
 if(request.method==='GET')return /^\/api\/(auth\/me|computers|tariffs|shifts\/current|reports\/financial|bar\/items|bar\/orders|bookings|admin\/users|audit-logs)$/.test(u.pathname)||/^\/api\/sessions\/[^/]+\/checkout-preview$/.test(u.pathname);
 if(['PUT','PATCH'].includes(request.method))return /^\/api\/bookings\/\d+\/status$/.test(u.pathname)||request.method==='PUT'&&/^\/api\/bar\/items\/\d+$/.test(u.pathname);
 if(request.method==='DELETE')return /^\/api\/bookings\/\d+$/.test(u.pathname);
 return /^\/api\/(auth\/(login|logout)|sessions\/(start|start-preview|transfer|batch-start)|shifts\/current|bar\/(orders|orders\/confirm|orders\/reject|items)|bookings|clients\/topup|messages\/send)$/.test(u.pathname)||/^\/api\/bar\/orders\/\d+\/pay$/.test(u.pathname)||/^\/api\/sessions\/[^/]+\/(extend|stop-early|checkout)$/.test(u.pathname)||/^\/api\/computers\/[^/]+\/power$/.test(u.pathname);
}
export class MobileAgent{
 constructor({db,getLicense,getCloudUrl,isOperational,localPort,staffSession,logout,resolveCloudSession,onMutation,onlineBooking,playerBooking,bookingStaff,nextBookingAlert,acknowledgeBookingAlert,fetcher=cloudFetch}){Object.assign(this,{db,getLicense,getCloudUrl,isOperational,localPort,staffSession,logout,resolveCloudSession,onMutation,onlineBooking,playerBooking,bookingStaff,nextBookingAlert,acknowledgeBookingAlert,fetcher});db.exec('CREATE TABLE IF NOT EXISTS mobile_agent_identity(id INTEGER PRIMARY KEY,private_key TEXT NOT NULL);CREATE TABLE IF NOT EXISTS mobile_local_receipts(id TEXT PRIMARY KEY,club_id INTEGER NOT NULL,result TEXT,acked INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS mobile_login_attempts(username TEXT PRIMARY KEY,attempts INTEGER NOT NULL,reset_at INTEGER NOT NULL)');let row=db.prepare('SELECT private_key FROM mobile_agent_identity WHERE id=1').get();if(!row){const {privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});row={private_key:JSON.stringify(privateKey.export({format:'jwk'}))};db.prepare('INSERT INTO mobile_agent_identity VALUES(1,?)').run(row.private_key);}this.privateKey=JSON.parse(row.private_key);this.publicKey={kty:'RSA',n:this.privateKey.n,e:this.privateKey.e,alg:'RSA-OAEP-256',ext:true};}
 advertisedKey(){
   this.acceptingBookings=!!this.onlineBooking?.();
   return this.acceptingBookings ? {...this.publicKey,onlineBooking:true} : this.publicKey;
 }
 async execute(job,clubId){const old=this.db.prepare('SELECT * FROM mobile_local_receipts WHERE id=?').get(job.id);if(old?.result)return;let decoded;try{decoded=await readRequest(this.privateKey,clubId,job);}catch{return;}
 const {key,aad,request:r}=decoded;const save=async(status,body)=>{const result=await seal(key,{status,body,serverTime:new Date().toISOString()},aad+':reply');this.db.prepare('UPDATE mobile_local_receipts SET result=? WHERE id=?').run(JSON.stringify(result),job.id);};
 if(!old)this.db.prepare('INSERT INTO mobile_local_receipts(id,club_id,created_at) VALUES(?,?,?)').run(job.id,clubId,Date.now());else return save(409,{error:'Oldingi amal natijasi noma’lum. Holatni yangilang; amal avtomatik takrorlanmaydi.'});
 if(r.id!==job.id||r.clubId!==clubId||Date.parse(job.expires_at)<=Date.now()||!this.isOperational())return save(403,{error:'So‘rov muddati tugagan yoki klub bloklangan.'});
 // Never forward customer requests to staff HTTP routes, including login.
 if(job.player || r.path==='/api/player'){
   if(!this.playerBooking||r.path!=='/api/player'||r.method!=='POST'||typeof job.player?.player!=='string')
     return save(403,{error:'Telegram orqali kiring.'});
   try{
     const response=this.playerBooking(job.player,r.body);
     if(['pair','queue'].includes(r.body?.action))this.nextStaffCheck=0;
     return await save(200,response);
   }
   catch(error){return save(error.statusCode||500,{error:error.statusCode?error.message:'Kassa so‘rovni qayta ishlay olmadi.'});}
 }
 if(!allowedMobileRequest(r))return save(403,{error:'Bu amal mobil dasturda ruxsat etilmagan.'});
 const login=r.path==='/api/auth/login'&&r.method==='POST';
 let temporaryToken=null,actor=null;
 if(!login&&r.cloudGrant){try{temporaryToken=await this.resolveCloudSession?.(r.cloudGrant);if(!temporaryToken)return save(401,{error:'Akkaunt server bilan sinxronlanmagan yoki sessiya eskirgan. Qayta kiring.'});r.token=temporaryToken;}catch{return save(503,{error:'Server akkauntni tekshira olmadi.'});}}
 if(!login){const user=this.staffSession(r.token);if(!user||!['club_owner','manager','administrator'].includes(user.role)||Number(user.clubId)!==1){if(temporaryToken)this.logout(temporaryToken);return save(401,{error:'Qayta login qiling.'});}actor=user;if(!mobileRoleAllows(user.role,r.path,r.method)){if(temporaryToken)this.logout(temporaryToken);return save(403,{error:'Bu amal ushbu mobil rol uchun yopiq.'});}}
 if(login){const username=String(r.body?.username||'').trim().slice(0,100).toLowerCase();const prior=this.db.prepare('SELECT * FROM mobile_login_attempts WHERE username=?').get(username);if(prior&&prior.reset_at>Date.now()&&prior.attempts>=8)return save(429,{error:'Urinishlar ko‘p. 10 daqiqadan keyin urinib ko‘ring.'});this.db.prepare('INSERT INTO mobile_login_attempts VALUES(?,1,?) ON CONFLICT(username) DO UPDATE SET attempts=CASE WHEN reset_at<? THEN 1 ELSE attempts+1 END,reset_at=CASE WHEN reset_at<? THEN excluded.reset_at ELSE reset_at END').run(username,Date.now()+600000,Date.now(),Date.now());}
 // Use the same receipt key for a mobile job and its local financial write.
 if(r.method==='POST' && /^\/api\/(sessions\/(start|batch-start|stop-early|[a-zA-Z0-9_-]+\/(extend|checkout|stop-early))|clients\/topup|bar\/orders)$/.test(r.path) && r.body && r.body.requestId==null)
   r.body.requestId='mobile_'+crypto.createHash('sha256').update(String(job.id)).digest('hex');
 try{if(r.path==='/api/auth/logout'){this.logout(r.token);return save(200,{success:true});}const response=await this.fetcher('http://127.0.0.1:'+this.localPort+r.path,{method:r.method,headers:{'Content-Type':'application/json',...(r.token?{Authorization:'Bearer '+r.token}:{})},...(!['GET','DELETE'].includes(r.method)?{body:JSON.stringify(r.body||{})}:{}),signal:AbortSignal.timeout(15000),redirect:'error'});const text=await response.text();if(Buffer.byteLength(text)>2000000)return save(413,{error:'Hisobot katta. Qisqaroq sana oralig‘ini tanlang.'});let data=JSON.parse(text);if(login&&response.ok){if(!['club_owner','manager','administrator'].includes(data.user?.role)||Number(data.user?.clubId)!==1){this.logout(data.token);return save(403,{error:'Faqat klub menejeri va administratori kirishi mumkin.'});}this.db.prepare('DELETE FROM mobile_login_attempts WHERE username=?').run(String(r.body.username).trim().slice(0,100).toLowerCase());}if(response.ok&&r.method!=='GET'&&!login&&r.path!=='/api/sessions/start-preview'&&r.path!=='/api/bookings/allocation-preview'&&r.path!=='/api/bookings/move-preview'&&!/^\/api\/booking-groups\/[a-f0-9-]{36}\/(check-in|checkout)-preview$/.test(r.path)&&!/^\/api\/bookings\/\d+\/check-in-preview$/.test(r.path)){try{const synced=await synchronizeWrite(this.onMutation);if(synced===false)data={...data,syncPending:true};}catch{data={...data,syncPending:true};}}await save(response.status,mobileStaffView(actor?.role,r.path,data));}catch{await save(502,{error:'Amal natijasi olinmadi. Holatni yangilang; to‘lov yoki buyruqni ko‘r-ko‘rona takrorlamang.'});}finally{if(temporaryToken)this.logout(temporaryToken);}
 }
 staffSnapshot(id){
   if(!this.bookingStaff||Date.now()<(this.nextStaffCheck||0))return;
   this.nextStaffCheck=Date.now()+15000;
   try{
     const roster=this.bookingStaff();
     const fingerprint=JSON.stringify([id,roster]);
     if(fingerprint!==this.lastStaff||Date.now()>=this.staffExpiry)return {roster,fingerprint};
   }catch{} // Analytics never blocks the mobile relay.
 }
 async tick(){if(this.running)return;this.running=true;this.flushReply=false;try{const signedLicense=this.getLicense();if(!signedLicense?.payload||!this.isOperational())return;const id=Number(signedLicense.payload.clubId);const results=this.db.prepare('SELECT id,result FROM mobile_local_receipts WHERE club_id=? AND result IS NOT NULL AND acked=0 LIMIT 10').all(id).map(r=>({id:r.id,result:JSON.parse(r.result)}));const bookingNotice=this.nextBookingAlert?.(),snapshot=this.staffSnapshot(id);const response=await this.fetcher(this.getCloudUrl()+'/api/mobile/agent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({signedLicense,publicKey:this.advertisedKey(),results,bookingNotice,bookingStaff:snapshot?.roster}),signal:AbortSignal.timeout(10000)});if(!response.ok)return;const data=await response.json();
 if(snapshot&&data.staffAck){this.lastStaff=snapshot.fingerprint;this.staffExpiry=Date.now()+600000;}
 if(bookingNotice && data.noticeAck===bookingNotice.id)this.acknowledgeBookingAlert?.(bookingNotice.id);
 if((data.jobs||[]).length||results.length)this.lastActivity=Date.now();for(const ack of data.acknowledged||[])this.db.prepare('UPDATE mobile_local_receipts SET acked=1 WHERE id=? AND club_id=?').run(ack,id);for(const job of data.jobs||[])await this.execute(job,id);this.flushReply=(data.jobs||[]).length>0;
 // Deliver every completed receipt immediately instead of waiting for another poll.
 if(this.flushReply){
  const replies=this.db.prepare('SELECT id,result FROM mobile_local_receipts WHERE club_id=? AND result IS NOT NULL AND acked=0 LIMIT 10').all(id).map(r=>({id:r.id,result:JSON.parse(r.result)}));
  if(replies.length){
   const delivered=await this.fetcher(this.getCloudUrl()+'/api/mobile/agent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({signedLicense,publicKey:this.advertisedKey(),results:replies,receiptsOnly:true}),signal:AbortSignal.timeout(10000)});
   if(delivered.ok){const receipt=await delivered.json();for(const ack of receipt.acknowledged||[])this.db.prepare('UPDATE mobile_local_receipts SET acked=1 WHERE id=? AND club_id=?').run(ack,id);}
  }
 }this.db.prepare('DELETE FROM mobile_local_receipts WHERE created_at<? AND acked=1').run(Date.now()-86400000);this.db.prepare('DELETE FROM mobile_login_attempts WHERE reset_at<?').run(Date.now());}catch{/* Retain replies for the next successful poll. */}finally{this.running=false;if(this.urgent){this.urgent=false;this.requestSoon();}}}
 requestSoon(){
   if(this.stopped)return;
   if(this.running){this.urgent=true;return;}
   void this.tick();
 }
 pollDelay(){
   if(this.flushReply)return 0;
   if(process.env.NODE_ENV==='test')return 100;
   const idle=Date.now()-(this.lastActivity||0);
   if(this.acceptingBookings&&!this.liveReady){
     if(idle<15000)return 650;
     return idle<60000?1250:2500;
   }
   return idle<60000?2000:5000;
 }
 start(){
   this.stopLive?.();clearTimeout(this.timer);this.stopped=false;
   this.stopLive=connectLive({WebSocketImpl:WebSocket,getTicket:async()=>{
     this.liveReady=false;
     if(!this.isOperational())return {enabled:false};
     const r=await this.fetcher(this.getCloudUrl()+'/api/mobile/live',{method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({signedLicense:this.getLicense(),publicKey:this.advertisedKey()}),signal:AbortSignal.timeout(10000)});
     if(!r.ok)throw Error('Live authentication failed');
     return r.json();
   },onSignal:event=>{
     this.liveReady=true;
     if(event==='jobs'||event==='connected')this.requestSoon();
   }});
   const run=async()=>{
     await this.tick();
     if(!this.stopped){this.timer=setTimeout(run,this.pollDelay());this.timer.unref();}
   };
   run();
 }
 stop(){this.stopLive?.();this.stopped=true;clearTimeout(this.timer);}
}
