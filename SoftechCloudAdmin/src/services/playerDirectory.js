import crypto from 'node:crypto';

const unauthorized=()=>Object.assign(Error('Telegram ichidan ilovani qayta oching.'),{statusCode:401});

// Only the cloud validates initData. The cashier receives a club-scoped key
// and a verified private chat ID for staff pairing, never the signed login data.
export function telegramPlayer(raw,clubId,token=process.env.SOFTECH_BOOKING_BOT_TOKEN,now=Date.now()){
  if(!token)throw Object.assign(Error('Bron boti hali ulanmagan.'),{statusCode:503});
  if(typeof raw!=='string'||raw.length>8192||!Number.isSafeInteger(clubId)||clubId<1)throw unauthorized();
  const data=new URLSearchParams(raw);
  if(new Set(data.keys()).size!==[...data].length)throw unauthorized();
  const hash=data.get('hash')??'';
  if(!/^[0-9a-f]{64}$/.test(hash))throw unauthorized();
  data.delete('hash');data.sort();
  const check=[...data].map(([k,v])=>k+'='+v).join('\n');
  const secret=crypto.createHmac('sha256','WebAppData').update(token).digest();
  const expected=crypto.createHmac('sha256',secret).update(check).digest();
  if(!crypto.timingSafeEqual(expected,Buffer.from(hash,'hex')))throw unauthorized();
  const timestamp=Number(data.get('auth_date'));
  if(!Number.isSafeInteger(timestamp)||timestamp*1000>now+30000||timestamp*1000<now-3600000)throw unauthorized();
  let id;
  try{id=JSON.parse(data.get('user')).id;}catch{throw unauthorized();}
  if(!Number.isSafeInteger(id)||id<1)throw unauthorized();
  return {player:playerKey(clubId,id,token),chat:String(id)};
}
export function playerKey(clubId,id,token){
  return crypto.createHmac('sha256',token).update('online-booking:'+clubId+':'+id).digest('hex');
}

export async function openClubs(relay,now=Date.now()){
  const since=new Date(now-35000).toISOString();
  const agents=relay.db
    ?relay.db.prepare('SELECT club_id,public_key,last_seen FROM mobile_agents WHERE last_seen>?').all(since)
    :await relay.query(relay.client.from('mobile_agents').select('club_id,public_key,last_seen').gt('last_seen',since));
  const ids=agents.filter(a=>{
    try{return (typeof a.public_key==='string'?JSON.parse(a.public_key):a.public_key)?.onlineBooking===true && Date.parse(a.last_seen)>now-35000;}
    catch{return false;}
  }).map(a=>Number(a.club_id)).filter(id=>Number.isSafeInteger(id)&&id>0);
  const clubs=[];
  for(let i=0;i<ids.length;i+=100){
    const batch=ids.slice(i,i+100);
    const rows=relay.db
      ?relay.db.prepare('SELECT id,name,city,status,license_expires_at FROM clubs WHERE id IN ('+batch.map(()=>'?').join(',')+')').all(...batch)
      :await relay.query(relay.client.from('clubs').select('id,name,city,status,license_expires_at').in('id',batch));
    for(const c of rows){
      if(['ACTIVE','TRIAL'].includes(c.status)&&Date.parse(c.license_expires_at)>now)
        clubs.push({id:Number(c.id),name:c.name,city:c.city});
    }
  }
  return {clubs:clubs.sort((a,b)=>a.name.localeCompare(b.name,'uz')),now};
}
