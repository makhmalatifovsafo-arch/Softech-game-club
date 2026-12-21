// Kept separate from general analytics. No handles cross the public Mini App API.
const size=25;
export function cleanHandle(value){
 return typeof value==='string'&&/^[A-Za-z0-9_]{1,32}$/.test(value)?value:null;
}

function reply(chat_id,text){
 return {method:'sendMessage',chat_id,text,protect_content:true,disable_notification:true};
}

async function people({db,client},offset){
 if(db)return db.prepare(`SELECT a.username, a.username_seen IS NOT NULL AS observed,a.opened,
   coalesce((SELECT max(CASE WHEN m.staff_role='club_owner' THEN 2 ELSE 1 END)
     FROM booking_membership m WHERE m.visitor=a.visitor AND m.staff_role IS NOT NULL),0) AS role_rank
   FROM booking_audience a ORDER BY a.first_seen,a.visitor LIMIT ? OFFSET ?`).all(size,offset);
 const {data,error}=await client.rpc('softech_booking_people',{p_offset:offset}).abortSignal(AbortSignal.timeout(2500));
 if(error||!Array.isArray(data))throw Error('Hisoblar ro‘yxati olinmadi.');
 return data;
}

async function dashboard(storage,offset,stats,now){
 const {db,client}=storage;
 if(!db){
   const {data,error}=await client.rpc('softech_booking_dashboard',{p_now:now,p_offset:offset}).abortSignal(AbortSignal.timeout(3000));
   if(error||!data?.counts)throw Error('Hisobot olinmadi.');
   return data;
 }
 const counts=await stats(storage,30,now,true);
 const result=db.prepare(`SELECT
 (SELECT count(*) FROM booking_audience WHERE first_seen>=?) AS new_day,
 count(DISTINCT CASE WHEN staff_role IS NOT NULL THEN club_id END) AS linked,
 count(DISTINCT CASE WHEN last_visit>=? THEN club_id END) AS day_clubs,
 count(DISTINCT CASE WHEN last_visit>=? THEN club_id END) AS month_clubs,
 count(DISTINCT club_id) AS all_clubs FROM booking_membership`).get(now-86400000,now-86400000,now-2592000000);
 const exists=table=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
 const online=new Set();
 if(exists('mobile_agents')){
   for(const r of db.prepare('SELECT club_id,public_key,last_seen FROM mobile_agents').all()){
     try{if(Date.parse(r.last_seen)>now-35000&&JSON.parse(r.public_key).onlineBooking===true)online.add(r.club_id);}catch{}
   }
 }
 const active=exists('clubs')?db.prepare("SELECT id,name,license_expires_at FROM clubs WHERE status IN ('ACTIVE','TRIAL') ORDER BY id").all().filter(c=>Date.parse(c.license_expires_at)>now):[];
 const clubs=active.slice(offset,offset+5).map(c=>{
   const staff=db.prepare(`SELECT a.username,m.staff_role FROM booking_membership m JOIN booking_audience a ON m.visitor=a.visitor
     WHERE m.club_id=? AND m.staff_role IS NOT NULL ORDER BY m.staff_role DESC,m.player`).all(c.id);
   return {...c,accepting:online.has(c.id),staff_count:staff.length,staff:staff.slice(0,2)};
 });
 return {...result,counts,licensed:active.length,accepting:active.filter(c=>online.has(c.id)).length,clubs};
}

function clubRows(clubs){
 const lines=[];
 for(const c of clubs){
   const name=String(c.name||'').replace(/[\p{C}\s]+/gu,' ').replace(/[@/:.]/g,' ').trim().slice(0,36);
   lines.push((c.accepting?'🟢':'⚪')+' №'+Number(c.id)+' · '+name);
   const staff=(c.staff||[]).map(s=>(s.staff_role==='club_owner'?'Egasi ':'Admin ')+(cleanHandle(s.username)?'@'+s.username:'—'));
   if(c.staff_count>staff.length)staff.push('+'+(c.staff_count-staff.length));
   lines.push('   '+(staff.join(' · ')||'Telegram xodimi ulanmagan'));
 }
 return lines;
}

// Called only for an authenticated private Telegram webhook message.
// Reading reports must not add the manager to the audience.
export async function statCommand(storage,message,stats,now){
 const uid=message.from.id;
 const configured=process.env.SOFTECH_BOOKING_STATS_ADMIN_ID?.trim();
 if(!/^[1-9]\d{0,15}$/.test(configured||'')||String(uid)!==configured||
    message.forward_origin||message.sender_chat||message.via_bot||message.business_connection_id)return {ok:true};
 const match=/^\/stat(?:@softechplay_bot)?(?:[ \t]+(clubs))?(?:[ \t]+([1-9]\d{0,7}))?$/i.exec(message.text.trim());
 if(!match)return reply(uid,'Hisobot uchun /stat, foydalanuvchilar uchun /stat 2, klublar uchun /stat clubs yuboring.');
 const page=Number(match[2]||1),offset=(page-1)*size;
 const clubsOnly=!!match[1],command=clubsOnly?'/stat clubs':'/stat';
 try{
  const report=await dashboard(storage,clubsOnly?(page-1)*5:0,stats,now);
  const m=report.counts;
  const pages=Math.max(1,Math.ceil(clubsOnly?report.licensed/5:m.total/size));
  if(page>pages)return reply(uid,'Jami '+pages+' sahifa. Birinchi sahifa uchun '+command+' yuboring.');
  const lines=['📊 Softech Play · Telegram'];
  if(!clubsOnly){
    lines.push('Jami noyob hisoblar · '+m.total,
      '/start bosganlar · '+m.starts+'   |   Mini App · '+m.mini,
      '',
      '👥 Faol foydalanuvchilar',
      '24 soat · '+m.today+' faol, '+report.new_day+' yangi',
      '30 kun · '+m.active+' faol, '+m.fresh+' yangi',
      '',
      'Klub egalari · '+m.owners+'   |   Adminlar · '+m.admins,
      'Mijozlar · '+m.customers+'   |   Faqat /start · '+m.start_only);
  }
  lines.push('','🎮 Klublar · '+report.licensed+' ta faol litsenziya',
    'Bron ochiq · '+report.accepting+'   |   Xodim ulangan · '+report.linked,
    'Mini App orqali murojaat qilingan klublar',
    '24 soat · '+report.day_clubs+'   |   30 kun · '+report.month_clubs+'   |   Jami · '+report.all_clubs);
  if(report.licensed){
    lines.push('',clubsOnly?'Klublar · '+page+'/'+pages:'🟢 Bron ochiq   ⚪ Bron yopiq',...clubRows(report.clubs));
    if(!clubsOnly&&report.licensed>5)lines.push('Klublar ro‘yxati → /stat clubs');
  }
  if(!clubsOnly){
    const rows=await people(storage,offset);
    lines.push('','Foydalanuvchilar · '+page+'/'+pages);
    if(!m.total)lines.push('Hali foydalanuvchi yo‘q.');
    for(const [i,r] of rows.entries()){
      const name=cleanHandle(r.username);
      const label=name?'@'+name:r.observed?'Username yo‘q':'Username hali olinmagan';
      const role=r.role_rank===2?'Klub egasi':r.role_rank===1?'Admin':r.opened?'Mijoz':'Faqat /start';
      lines.push((offset+i+1)+'. '+label+' · '+role);
    }
    if(rows.some(r=>!r.observed))lines.push('Eski hisoblarning username’i /start bosilganda yoki Mini App qayta ochilganda yangilanadi.');
  }
  if(page>1)lines.push('Oldingi sahifa → '+command+' '+(page-1));
  if(page<pages)lines.push('Keyingi sahifa → '+command+' '+(page+1));
  return reply(uid,lines.join('\n'));
 }catch{
  return reply(uid,'Hisobotni olib bo‘lmadi. Statistika bazasi va migratsiyasini tekshiring.');
 }
}
