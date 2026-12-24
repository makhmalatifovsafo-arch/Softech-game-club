import crypto from 'node:crypto';

const subscribers='booking_subscribers', campaigns='booking_broadcast';
const initialized=new WeakSet();
function schema(db){
 if(!db||initialized.has(db))return;
 db.exec(`CREATE TABLE IF NOT EXISTS booking_subscribers (
 visitor TEXT PRIMARY KEY, box TEXT, joined INTEGER NOT NULL, stamp INTEGER NOT NULL, msg INTEGER NOT NULL, rev TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS booking_broadcast (id TEXT PRIMARY KEY, rev TEXT NOT NULL, job TEXT NOT NULL);`);
 initialized.add(db);
}
async function query(q,insert=false){
 const result=await q.abortSignal(AbortSignal.timeout(3000));
 if(insert&&result.error?.code==='23505')return {data:[]};
 if(result.error)throw Error('Tarqatish bazasiga ulanib bo‘lmadi.');
 return result;
}
function key(){
 const secret=process.env.SOFTECH_BOOKING_STATS_KEY||process.env.SOFTECH_BOOKING_BOT_TOKEN;
 if(!secret)throw Error('Bot sozlanmagan.');
 return crypto.createHmac('sha256',secret).update('booking-subscriber-aes-v1').digest();
}
function seal(visitor,id){
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key(),iv);
 cipher.setAAD(Buffer.from(visitor));
 return Buffer.concat([iv,cipher.update(String(id),'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64url');
}
export function recipient({visitor,box}){
 const data=Buffer.from(box,'base64url');
 const cipher=crypto.createDecipheriv('aes-256-gcm',key(),data.subarray(0,12));
 cipher.setAAD(Buffer.from(visitor));
 cipher.setAuthTag(data.subarray(-16));
 const id=Buffer.concat([cipher.update(data.subarray(12,-16)),cipher.final()]).toString();
 if(!/^[1-9]\d{0,15}$/.test(id)||!Number.isSafeInteger(Number(id)))throw Error('Manzil xato.');
 return Number(id);
}

// Both the SQLite test server and the cloud use compare-and-swap. Never let a
// late /start override /stop or two webhook deliveries claim the same batch.
async function write({db,client},table,row,previous){
 const field=table===subscribers?'visitor':'id';
 row.rev=crypto.randomUUID();
 if(!db){
   const q=previous?client.from(table).update(row).eq(field,row[field]).eq('rev',previous)
     :client.from(table).insert(row);
   return (await query(q.select('rev'),!previous)).data.length===1;
 }
 const columns=Object.keys(row),values=Object.values(row).map(v=>typeof v==='object'&&v?JSON.stringify(v):v);
 const result=previous?db.prepare('UPDATE '+table+' SET '+columns.map(c=>c+'=?').join(',')+' WHERE '+field+'=? AND rev=?')
   .run(...values,row[field],previous):db.prepare('INSERT INTO '+table+' ('+columns.join(',')+') VALUES ('+columns.map(()=>'?').join(',')+') ON CONFLICT DO NOTHING').run(...values);
 return result.changes===1;
}
async function read({db,client},table,field,id){
 schema(db);
 return db?db.prepare('SELECT * FROM '+table+' WHERE '+field+'=?').get(id)
    :(await query(client.from(table).select('*').eq(field,id).maybeSingle())).data;
}
export async function subscribe(store,visitor,id,stamp,msg,now){
 for(let i=0;i<4;i++){
   const old=await read(store,subscribers,'visitor',visitor);
   if(old&&(old.stamp>stamp||(old.stamp===stamp&&old.msg>=msg)))return;
   const box=id?seal(visitor,id):null;
   if(await write(store,subscribers,{visitor,box,stamp,msg,joined:old?.box?old.joined:now},old?.rev))return;
 }
 throw Error('Obunani saqlab bo‘lmadi.');
}
// Only signed Mini App launches of known starters qualify. A tombstone
// keeps an opt-out in force even if the user reopens an old deep link.
export async function recoverStarter(store,visitor,chat){
 const {db,client}=store;
 if(await read(store,subscribers,'visitor',visitor))return;
 const row=db?db.prepare('SELECT started FROM booking_audience WHERE visitor=?').get(visitor)
   :(await query(client.from('booking_audience').select('started').eq('visitor',visitor).maybeSingle())).data;
 if(Number(row?.started)===1)await write(store,subscribers,{visitor,box:seal(visitor,chat),joined:Date.now(),stamp:0,msg:0});
}
export async function audience({db,client},cutoff,cursor='',limit=0){
 schema(db);
 if(db){
   const where=' FROM booking_subscribers WHERE box IS NOT NULL AND joined<=? AND visitor>?';
   return limit?db.prepare('SELECT visitor,box'+where+' ORDER BY visitor LIMIT ?').all(cutoff,cursor,limit)
     :db.prepare('SELECT count(*) AS n'+where).get(cutoff,cursor).n;
 }
 const q=client.from(subscribers).select('visitor,box',limit?{}:{count:'exact',head:true})
   .not('box','is',null).lte('joined',cutoff).gt('visitor',cursor);
 return limit?(await query(q.order('visitor').limit(limit))).data:(await query(q)).count;
}
export async function loadJob(store){
 const row=await read(store,campaigns,'id','current');
 return row?{rev:row.rev,...(store.db?JSON.parse(row.job):row.job)}:{};
}
export async function saveJob(store,{rev,...job}){
 const row={id:'current',job};
 return await write(store,campaigns,row,rev)?{...job,rev:row.rev}:null;
}
