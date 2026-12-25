import crypto from 'node:crypto';
import {ManagerAccountService} from './managerAccountService.js';
import {verifyTelemetryLicense} from './telemetryAuth.js';
import {TelegramBotService} from './telegramBot.js';

const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
const fail=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
const unavailable=()=>fail('O‘chirish xizmati bilan aloqa yo‘q. Internet va bulut migratsiyasini tekshiring.',503);
const denied=()=>fail('Klub, qurilma yoki egasining hisobi tasdiqlanmadi.',403);

export async function eraseClub(body,{client,ip,bot=TelegramBotService,manager}){
 if(!client)throw unavailable();
 const {action}=body;
 async function rpc(name,args){
   const result=await client.rpc(name,args);
   if(result.error||result.data==null)throw unavailable();
   return result.data;
 }
 function command(operation,token,params={}){
   return rpc('softech_erase_club',{p_action:operation,p_hash:digest(token),p_target:null,p_device:null,p_revision:null,p_lease:null,...params});
 }
 if(action==='authorize'){
   if(!process.env.SOFTECH_CLOUD_KEY)throw fail('Bulutda klub imzosi sozlanmagan.',503);
   if(!/^[1-9]\d{0,15}$/.test(bot.adminChatId||'')||!bot.botToken||bot.botToken.startsWith('MOCK_'))
     throw fail('Super Admin Telegram xabarlari sozlanmagan.',503);
   const license=verifyTelemetryLicense(body.signedLicense);
   const id=Number(license?.clubId);
   if(!Number.isSafeInteger(id)||id<1||body.confirmation!=='OCHIRISH '+id||
      typeof license.hardwareFingerprint!=='string'||!license.hardwareFingerprint||
      typeof body.username!=='string'||!/^[a-zA-Z0-9_.-]{3,40}$/.test(body.username)||
      typeof body.password!=='string'||body.password.length<4||body.password.length>128)throw denied();
   for(const [key,limit] of [['ip:'+ip,15],['club:'+id,5]]){
     if(!await rpc('softech_mobile_login_limit',{p_bucket:digest('erasure:'+key),p_limit:limit}))
       throw fail('Urinishlar ko‘p. 10 daqiqadan keyin qayta urining.',429);
   }
   const {data:club,error}=await client.from('clubs').select('id,status,hardware_fingerprint,license_expires_at,occupied_pcs')
     .eq('id',id).maybeSingle();
   if(error)throw unavailable();
   if(!club||!['ACTIVE','TRIAL'].includes(club.status)||club.hardware_fingerprint!==license.hardwareFingerprint||
      !(Date.parse(club.license_expires_at)>Date.now()))throw denied();
   // PROVISION_MANAGER maps to club_owner in localOwnerSetup. Never accept
   // an administrator, a mobile session token or the client exit password.
   const owner=manager??new ManagerAccountService({client,role:'manager'});
   const account=await owner.authenticate(id,body.username,body.password);
   if(!account||account.role!=='manager'||!Number.isSafeInteger(account.revision))throw denied();
   if(Number(club.occupied_pcs)>0)throw fail('Bulutda faol seans bor. Kassani sinxronlang.',409);
   const token=crypto.randomBytes(32).toString('hex');
   const record=await command('authorize',token,{p_target:id,p_device:license.hardwareFingerprint,p_revision:account.revision});
   if(record.phase!=='authorized')throw unavailable();
   return {phase:'authorized',token};
 }
 if(typeof body.token!=='string'||!/^[0-9a-f]{64}$/.test(body.token))throw denied();
 const {token}=body;
 if(['commit','cancel','status'].includes(action))return command(action,token);
 if(action!=='finish')throw denied();
 // The uninstaller calls finish only after its local file checks passed.
 const lease={p_lease:crypto.randomUUID()};
 const result=await command('claim',token,lease);
 if(result.phase!=='claimed')return result;
 const id=Number(result.target);
 if(!Number.isSafeInteger(id)||id<=0)throw unavailable();
 const label=String(result.name||'').replace(/[\r\n]/g,' ').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const sent=await bot.sendMessage('🗑 <b>Klub butunlay o‘chirildi</b>\n\nKlub №'+id+' · '+label+
    '\nKlub egasi o‘chirishni tasdiqladi.\nKassadagi baza, zaxiralar va klubning bulutdagi ma’lumotlari o‘chirildi.'+
    '\n\nVaqt · '+new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tashkent',dateStyle:'short',timeStyle:'medium'}).format(new Date())+' (Toshkent)');
 return command(sent?.success?'ack':'retry',token,lease);
}

export async function erasureEndpoint(req,res,client,readBody){
 res.setHeader('Cache-Control','no-store');
 res.setHeader('Content-Type','application/json; charset=utf-8');
 try {
   if(req.method!=='POST'||!/^application\/json\b/i.test(req.headers['content-type']||''))throw fail('JSON POST talab qilinadi.',405);
   const body=await readBody(req);
   if(JSON.stringify(body).length>12000)throw fail('So‘rov juda katta.',413);
   const ip=String(req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0];
   const result=await eraseClub(body,{client,ip});
   res.statusCode=200;res.end(JSON.stringify(result));
 }catch(e){
   res.statusCode=e.statusCode||503;
   res.end(JSON.stringify({error:e.statusCode?e.message:unavailable().message}));
 }
}
