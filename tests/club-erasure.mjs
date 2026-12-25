import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {PGlite} from '../.tools/postgres-test/node_modules/@electric-sql/pglite/dist/index.js';
import {ManagerAccountService} from '../src/services/managerAccountService.js';
import {eraseClub} from '../src/services/clubErasure.js';

const pg=new PGlite();
const db=new DatabaseSync(':memory:');
const tables=['booking_membership','mobile_dashboard_sessions','mobile_dashboard_data','mobile_requests',
 'mobile_agents','club_server_diagnostics','club_workstations_cache','club_metrics','subscription_payments'];
const calls=[];
process.env.SOFTECH_CLOUD_KEY=crypto.randomUUID();
const bot={adminChatId:'123456',botToken:'test',async sendMessage(message){calls.push(message);return {success:calls.length>1};}};
const migration=fs.readFileSync('migrations/20261227_club_erasure.sql','utf8');
const sql=async (q,args=[]) => (await pg.query(q,args)).rows;
let allow=true;
const client={
 from(table){
   assert.equal(table,'clubs');
   return {select(){return this;},eq(key,id){this.id=id;return this;},
     async maybeSingle(){return {data:(await sql('SELECT * FROM clubs WHERE id=$1',[this.id]))[0]};}};
 },
 async rpc(name,args){
   if(name==='softech_mobile_login_limit')return {data:allow};
   assert.equal(name,'softech_erase_club');
   return {data:(await sql('SELECT public.softech_erase_club($1,$2,$3,$4,$5,$6) AS result',
     ['p_action','p_hash','p_target','p_device','p_revision','p_lease'].map(k=>args[k])))[0].result};
 }
};
try {
 await pg.exec("create role anon;create role authenticated;create role service_role bypassrls;"+
   "create table clubs(id bigint primary key,status text,hardware_fingerprint text,license_expires_at timestamptz,occupied_pcs int);"+
   "create table remote_commands(id bigint primary key,club_id bigint,status text,command_type text,payload jsonb);"+
   "insert into clubs values(51,'ACTIVE','deviceA',now()+interval '1 day',0),(52,'ACTIVE','deviceB',now()+interval '1 day',0);alter table clubs add column name text default 'Arena <51>';"+
   "insert into remote_commands values(1,51,'EXECUTED','RESET_ADMIN_PASSWORD','{\"action\":\"PROVISION_MANAGER\"}'),(2,52,'EXECUTED','RESET_ADMIN_PASSWORD','{}');");
 for(const t of tables)await pg.exec('create table '+t+'(club_id bigint);insert into '+t+' values (51),(52);');
 await pg.exec(migration);await pg.exec(migration);
 for(const role of ['anon','authenticated']){
   await pg.exec('set role '+role);
   await assert.rejects(()=>sql('select * from softech_erasure_receipts'),/permission denied/);
   await assert.rejects(()=>sql("select softech_erase_club('commit',repeat('a',64),null,null,null,null)"),/permission denied/);
   await pg.exec('reset role');
 }
 console.log('PASS idempotent migration and service-only privileges');
 db.exec('CREATE TABLE clubs(id INTEGER PRIMARY KEY);INSERT INTO clubs VALUES (51);CREATE TABLE remote_commands(id INTEGER PRIMARY KEY,club_id INTEGER,command_type TEXT,payload TEXT,status TEXT,executed_at TEXT)');
 const manager=new ManagerAccountService({db,role:'manager'});
 const credentials={username:'owner51',password:crypto.randomUUID()};
 await manager.save(51,credentials);
 const cashier={username:'desk51',password:crypto.randomUUID()};
 await new ManagerAccountService({db,role:'administrator'}).save(51,cashier);
 const payload={clubId:51,hardwareFingerprint:'deviceA',status:'ACTIVE',expiresAt:new Date(Date.now()+600000).toISOString()};
 const signature=crypto.createHmac('sha256',process.env.SOFTECH_CLOUD_KEY).update(JSON.stringify(payload)).digest('hex');
 const auth={action:'authorize',confirmation:'OCHIRISH 51',signedLicense:{payload,signature},...credentials};
 const req=body=>eraseClub(body,{ip:'127.0.0.1',client,manager,bot});
 for(const change of [{confirmation:'OCHIRISH 52'},cashier,{password:'nope'},{signedLicense:{payload,signature:'0'.repeat(64)}}])
   await assert.rejects(()=>req({...auth,...change}),{statusCode:403});
 allow=false;await assert.rejects(()=>req(auth),{statusCode:429});allow=true;
 await pg.exec("update clubs set hardware_fingerprint='changed' where id=51");
 await assert.rejects(()=>req(auth),{statusCode:403});
 await pg.exec("update clubs set hardware_fingerprint='deviceA' where id=51");
 const test=async (action,token)=> (await req({action,token})).phase;
 const cancelled=await req(auth);
 assert.equal(await test('finish',cancelled.token),'authorized');
 assert.equal(await test('cancel',cancelled.token),'cancelled');
 assert.equal(await test('commit',cancelled.token),'missing');
 const expired=await req(auth);
 await pg.exec("update softech_erasure_receipts set created_at=now()-interval '6 minutes'");
 assert.equal(await test('commit',expired.token),'expired');
 const {token}=await req(auth);
 await pg.exec("update remote_commands set status='PENDING' where id=1");
 assert.equal(await test('commit',token),'blocked');
 await pg.exec("update remote_commands set status='EXECUTED' where id=1;update clubs set occupied_pcs=1 where id=51");
 assert.equal(await test('commit',token),'blocked');
 await pg.exec("update clubs set occupied_pcs=0 where id=51");
 console.log('PASS owner authentication, cashier rejection, signed binding, rate limit, sessions, expiry and cancellation');
 await pg.exec('create table rollback_guard(club_id bigint references clubs(id));insert into rollback_guard values(51);');
 await assert.rejects(()=>test('commit',token),/foreign key/);
 for(const t of tables)assert.equal((await sql('select * from '+t)).length,2);
 assert.equal(calls.length,0);
 await pg.exec('drop table rollback_guard');
 assert.equal(await test('commit',token),'erased');
 assert.equal(await test('commit',token),'erased');
 assert.equal(calls.length,0);
 for(const t of [...tables,'remote_commands'])assert.deepEqual((await sql('select club_id from '+t)).map(r=>Number(r.club_id)),[52]);
 assert.deepEqual((await sql('select id from clubs')).map(r=>Number(r.id)),[52]);
 console.log('PASS atomic rollback, isolated deletion, replay and other club preserved');
 assert.equal(await test('finish',token),'erased');
 assert.equal(await test('finish',token),'sent');
 assert.equal(await test('finish',token),'sent');
 assert.equal(calls.length,2);
 assert.match(calls[1],/№51/);assert.ok(!calls[1].includes('deviceA'));
 assert.match(calls[1],/Arena &lt;51&gt;/);
 const row=(await sql("select * from softech_erasure_receipts where phase='sent'"))[0];
 assert.equal(row.target,null);assert.equal(row.device,null);assert.equal(row.owner_revision,null);
 assert.equal(row.club_label,null);
 console.log('PASS final Telegram only, retry on rejection, deduplication and receipt scrubbing');
}finally{db.close();await pg.close();}
