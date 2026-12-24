import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { initializeBookings } from '../NetCafeServer/src/services/bookingSchema.js';
import { initializeMoneyOperations } from '../NetCafeServer/src/services/moneyOperations.js';
import { reviewOnlineBooking } from '../NetCafeServer/src/services/bookingFoundation.js';
export {fixture,owner,publish,migrate,initData};

function migrate(db){
  db.exec('PRAGMA foreign_keys=OFF;BEGIN IMMEDIATE');
  try{initializeBookings(db);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
  finally{db.exec('PRAGMA foreign_keys=ON');}
}
const owner={id:7,username:'owner',role:'club_owner',permissions:['*'],clubId:1};
function fixture(old=false){
  const db=new DatabaseSync(':memory:');
  const schema=fs.readFileSync('NetCafeServer/schema.sql','utf8');
  db.exec(old?schema.replaceAll("'CASH','BALANCE','CARD'","'CASH','BALANCE'"):schema);
  db.exec(`INSERT INTO clubs(id,name,owner_name,phone,expires_at) VALUES(1,'Test','Test','0','2099-01-01');
    INSERT INTO users(id,club_id,username,password_hash,role,permissions) VALUES(7,1,'owner','test','club_owner','["*"]');
    INSERT INTO computers(id,club_id,pc_number,name) VALUES('pc-a',1,1,'PC-01'),('pc-b',1,2,'PC-02');`);
  // Match the map migration in the full server startup.
  if(!db.prepare('PRAGMA table_info(grid_layout)').all().some(c=>c.name==='zone_id'))
    db.exec('ALTER TABLE grid_layout ADD COLUMN zone_id INTEGER');
  initializeMoneyOperations(db);
  if(!old)migrate(db);
  return db;
}
export function seedReceiver(db,actorId=7){
  db.prepare("INSERT OR IGNORE INTO online_booking_staff(club_id,actor_id,chat,verified_at) VALUES(1,?,'987654',?)").run(actorId,Date.now());
}
function publish(db,now=Date.now(),settings={}){
  seedReceiver(db);
  return reviewOnlineBooking(db,owner,{action:'publish',enabled:true,card:'0000000000000000',recipient:'Test',contact:'+998900000001',address:'Test manzil',deposit:10000,requestId:crypto.randomUUID(),...settings},now);
}
function initData(id,token,now=Date.now(),startParam){
  const fields=new URLSearchParams({auth_date:String(Math.floor(now/1000)),user:JSON.stringify({id,first_name:'Aziz'})});
  const secret=crypto.createHmac('sha256','WebAppData').update(token).digest();
  if(startParam!==undefined){fields.set('start_param',startParam);fields.sort();}
  fields.set('hash',crypto.createHmac('sha256',secret).update([...fields].map(pair=>pair.join('=')).join('\n')).digest('hex'));
  return fields.toString();
}
