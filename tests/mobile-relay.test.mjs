import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import crypto from 'node:crypto';
import {MobileRelay} from '../src/services/mobileRelay.js';import {MobileAgent,allowedMobileRequest} from '../NetCafeServer/src/services/mobileAgent.js';import {makeRequest,open} from '../public/mobile/crypto.js';
function fixture(){const db=new DatabaseSync(':memory:'),local=new DatabaseSync(':memory:');db.exec("CREATE TABLE clubs(id INTEGER PRIMARY KEY,name TEXT,status TEXT,license_expires_at TEXT,hardware_fingerprint TEXT);INSERT INTO clubs VALUES(1,'One','ACTIVE','2099-01-01','test-hwid'),(2,'Two','ACTIVE','2099-01-01','other-hwid');");const payload={clubId:1,status:'ACTIVE',expiresAt:'2099-01-01',hardwareFingerprint:'test-hwid'};const signedLicense={payload,signature:crypto.createHmac('sha256',process.env.SOFTECH_CLOUD_KEY||'SOFTECH_CLOUD_RSA_HMAC_MASTER_SIGNING_KEY_2026').update(JSON.stringify(payload)).digest('hex')};let executions=0;const relay=new MobileRelay({db});const agent=new MobileAgent({db:local,getLicense:()=>signedLicense,getCloudUrl:()=>'',isOperational:()=>true,localPort:5000,staffSession:token=>token==='owner-token'?{role:'administrator',clubId:1}:null,logout(){},fetcher:async()=>{executions++;return new Response(JSON.stringify({success:true,total:34000}));}});return {db,local,relay,agent,signedLicense,count:()=>executions};}
test('mobile relay encrypts data, binds club and receipt, deduplicates writes and rejects blocked clubs',async()=>{const f=fixture();try{await f.relay.poll({signedLicense:f.signedLicense,publicKey:f.agent.publicKey});const c=await f.relay.connection(1);const p=await makeRequest(c.publicKey,1,{path:'/api/bar/orders',method:'POST',token:'owner-token',body:{private:'sensitive'}});await f.relay.enqueue(p.job,'test-ip');assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM mobile_requests').get()).includes('sensitive'));assert.ok(!JSON.stringify(f.db.prepare('SELECT * FROM mobile_requests').get()).includes('owner-token'));await f.relay.enqueue(p.job,'test-ip');assert.equal(f.db.prepare('SELECT count(*) n FROM mobile_requests').get().n,1);await assert.rejects(()=>f.relay.result({id:p.job.id,receipt:'wrong'}),/topilmadi/);const {jobs}=await f.relay.poll({signedLicense:f.signedLicense,publicKey:f.agent.publicKey});await f.agent.execute(jobs[0],1);await f.agent.execute(jobs[0],1);assert.equal(f.count(),1);const row=f.local.prepare('SELECT * FROM mobile_local_receipts').get();await f.relay.poll({signedLicense:f.signedLicense,publicKey:f.agent.publicKey,results:[{id:row.id,result:JSON.parse(row.result)}]});const r=await f.relay.result(p.job);assert.equal((await open(p.key,r.result,p.aad+':reply')).body.total,34000);await assert.rejects(()=>open(p.key,r.result,'mobile:2:'+p.job.id+':reply'));f.db.exec("UPDATE clubs SET status='BLOCKED' WHERE id=1");await assert.rejects(()=>f.relay.connection(1));await assert.rejects(()=>f.relay.result(p.job));await assert.rejects(()=>f.relay.poll({signedLicense:f.signedLicense,publicKey:f.agent.publicKey}));}finally{f.db.close();f.local.close();}});
test('mobile agent rejects expired jobs, nonstaff tokens, arbitrary routes and uncertain replay',async()=>{const f=fixture();try{for(const path of ['https://evil.test/','/api/admin/users/1/permissions','/api/computers?clubId=2','/api/computers/../admin/users','/api/%2e%2e/files','/api/computers\\power'])assert.equal(allowedMobileRequest({path,method:'GET'}),false,path);assert.ok(allowedMobileRequest({path:'/api/reports/financial?from=2026-01-01&to=2026-01-31',method:'GET'}));for(const spec of [{token:'wrong',expiry:Date.now()+30000,expected:401},{token:'owner-token',expiry:Date.now()-1,expected:403}]){const p=await makeRequest(f.agent.publicKey,1,{path:'/api/computers',method:'GET',token:spec.token});await f.agent.execute({...p.job,expires_at:new Date(spec.expiry).toISOString()},1);const r=f.local.prepare('SELECT result FROM mobile_local_receipts WHERE id=?').get(p.job.id);assert.equal((await open(p.key,JSON.parse(r.result),p.aad+':reply')).status,spec.expected);}const p=await makeRequest(f.agent.publicKey,1,{path:'/api/bar/orders',method:'POST',token:'owner-token'});f.local.prepare('INSERT INTO mobile_local_receipts(id,club_id,created_at) VALUES(?,?,?)').run(p.job.id,1,Date.now());await f.agent.execute({...p.job,expires_at:new Date(Date.now()+30000).toISOString()},1);const r=f.local.prepare('SELECT result FROM mobile_local_receipts WHERE id=?').get(p.job.id);assert.equal((await open(p.key,JSON.parse(r.result),p.aad+':reply')).status,409);assert.equal(f.count(),0);}finally{f.db.close();f.local.close();}});
test('mobile queue rejects stale server, wrong hardware and excessive requests',async()=>{const f=fixture();try{await f.relay.poll({signedLicense:f.signedLicense,publicKey:f.agent.publicKey});const p=await makeRequest(f.agent.publicKey,1,{path:'/api/auth/login',method:'POST',body:{username:'a',password:'b'}});for(let i=0;i<120;i++)await f.relay.enqueue({...p.job,id:crypto.randomUUID()},'one-ip');await assert.rejects(()=>f.relay.enqueue({...p.job,id:crypto.randomUUID()},'one-ip'),e=>e.statusCode===429);f.db.exec("UPDATE mobile_agents SET last_seen='2000-01-01'");await assert.rejects(()=>f.relay.connection(1),/aloqa yo‘q/);f.signedLicense.payload.hardwareFingerprint='wrong';await assert.rejects(()=>f.relay.poll({signedLicense:f.signedLicense,publicKey:f.agent.publicKey}),e=>e.statusCode===401);}finally{f.db.close();f.local.close();}});
test('only public keys from bookable clubs are advertised and a stale key never queues a job',async()=>{
 const {openClubs}=await import('../src/services/playerDirectory.js');
 const f=fixture();
 try{
   f.db.exec('ALTER TABLE clubs ADD COLUMN city TEXT');
   const key={...f.agent.publicKey,onlineBooking:true};
   await f.relay.poll({signedLicense:f.signedLicense,publicKey:key});
   const plain=await openClubs(f.relay);
   assert.equal(plain.publicKeys,undefined);
   const fast=await openClubs(f.relay,Date.now(),true);
   assert.equal(fast.publicKeys[1].n,key.n);
   assert.deepEqual(Object.keys(fast.publicKeys[1]).sort(),['alg','e','ext','kty','n']);
   const {job}=await makeRequest(key,1,{method:'POST',path:'/api/player',body:{action:'slots'}});
   const player={player:'f'.repeat(64),chat:'111111'};
   const stale=await f.relay.enqueue({...job,agentN:'old'},'ip',player);
   assert.equal(stale.keyChanged,true);
   assert.equal(f.db.prepare('SELECT count(*) n FROM mobile_requests').get().n,0);
   f.db.exec("UPDATE clubs SET status='BLOCKED' WHERE id=1");
   assert.deepEqual((await openClubs(f.relay,Date.now(),true)).publicKeys,{});
   await assert.rejects(()=>f.relay.enqueue({...job,agentN:key.n},'ip',player),{statusCode:403});
 }finally{f.db.close();f.local.close();}
});
test('receipt-only agent exchanges keep unrelated pending jobs available',async()=>{
 const f=fixture();
 try{
   const input={signedLicense:f.signedLicense,publicKey:f.agent.publicKey};
   await f.relay.poll(input);
   const jobs=await Promise.all([1,2].map(()=>makeRequest(input.publicKey,1,{method:'GET',path:'/api/computers'})));
   for(const {job} of jobs)await f.relay.enqueue(job,'ip');
   const id=jobs[0].job.id;
   const ack=await f.relay.poll({...input,receiptsOnly:true,results:[{id,result:{data:'opaque'}}]});
   assert.deepEqual(ack.acknowledged,[id]);assert.equal(ack.jobs.length,0);
   assert.deepEqual((await f.relay.poll(input)).jobs.map(j=>j.id),[jobs[1].job.id]);
 }finally{f.db.close();f.local.close();}
});
