import {cpSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,mkdirSync,existsSync} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import {once} from 'node:events';
import {initializeBinding,reconcileClub,inspectClub} from '../NetCafeServer/src/services/clubRecovery.js';
import {initializeClubSetup} from '../NetCafeServer/src/services/clubSetup.js';
import {clubSetupStatus} from '../NetCafeServer/src/services/clubSetupFinalize.js';
import {applyCloudCommands,commandResults} from '../NetCafeServer/src/services/cloudCommands.js';
import {deliverCommands} from '../src/services/commandDelivery.js';
import {downloadUpdateFile,fetchUpdateManifest} from '../NetCafeServer/src/services/updateTransport.js';

const license={clubId:17,status:'ACTIVE',hardwareFingerprint:'TEST-HWID-17',expiresAt:'2099-02-01T12:00:00.000Z'};
test('old installation: cloud 17 maps only to local 1, no extra days or business data changes',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(readFileSync('NetCafeServer/schema.sql','utf8'));
    db.exec(`INSERT INTO clubs(id,name,owner_name,phone,is_active,expires_at) VALUES(1,'A','A','1',0,'2020-01-01'),(17,'B','B','2',0,'2020-01-02');
      INSERT INTO users(id,club_id,username,password_hash,role,permissions,balance) VALUES(1,1,'staff','fixture','administrator','["session:manage"]',5320);
      INSERT INTO computers(id,club_id,pc_number,name) VALUES('pc',1,1,'PC-01');
      INSERT INTO tariffs(id,club_id,name,type,price_per_hour) VALUES('hour',1,'Main','HOURLY',7000);
      INSERT INTO sessions(id,club_id,computer_id,tariff_id,ends_at,status,total_amount) VALUES('live',1,'pc','hour','2099-01-01','ACTIVE',7000)`);
    const snapshot=()=>['computers','tariffs','users','sessions','transactions'].map(name=>db.prepare('SELECT * FROM '+name).all());
    const before=snapshot();
    initializeBinding(db);initializeClubSetup(db,{existingInstallation:true});
    assert.equal(clubSetupStatus(db,1).required,false);assert.equal(clubSetupStatus(db,17).required,true);
    reconcileClub(db,license,false);
    assert.equal(db.prepare('SELECT is_active FROM clubs WHERE id=1').get().is_active,0);
    reconcileClub(db,license,true);reconcileClub(db,license,true);
    const [mine,other]=db.prepare('SELECT is_active,expires_at FROM clubs ORDER BY id').all();
    assert.equal(mine.is_active,1);assert.equal(mine.expires_at,license.expiresAt);
    assert.equal(other.is_active,0);assert.equal(other.expires_at,'2020-01-02');
    assert.throws(()=>reconcileClub(db,{...license,clubId:1},true));
    assert.throws(()=>reconcileClub(db,{...license,hardwareFingerprint:'OTHER'},true));
    assert.throws(()=>reconcileClub(db,{...license,expiresAt:'2020-01-01'},true));
    const report=()=>inspectClub(db,{licenseData:license,isOperational:()=>true},{deep:true});
    assert.equal(report().ready,true,JSON.stringify(report()));
    assert.deepEqual(snapshot(),before);
    db.exec('DROP TABLE club_setup_receipts');
    assert.match(report().issues.join(),/Migratsiya/);
  }finally{db.close();}
});

test('legacy activation requires the current manager, newer receipt and fresh signed approval',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(readFileSync('NetCafeServer/schema.sql','utf8'));
    db.exec(`INSERT INTO clubs(id,name,owner_name,phone,expires_at) VALUES(1,'A','A','1','2020-01-01'),(9,'B','B','2','2035-01-01');
      INSERT INTO users(id,club_id,username,password_hash,role,permissions,balance) VALUES
        (1,1,'mgr','fixture','club_owner','["*"]',7000),(2,1,'admin','fixture','administrator','[]',50);
      CREATE TABLE cloud_manager_state(club_id INTEGER PRIMARY KEY,revision INTEGER NOT NULL,user_id INTEGER NOT NULL);
      CREATE TABLE cloud_administrator_state(club_id INTEGER PRIMARY KEY,revision INTEGER NOT NULL,user_id INTEGER NOT NULL);
      INSERT INTO cloud_manager_state VALUES(9,42,1);
      INSERT INTO cloud_administrator_state VALUES(9,49,2);`);
    initializeBinding(db);
    const verify=()=>reconcileClub(db,license,true);
    assert.throws(verify,/Xodim/);
    db.exec('INSERT INTO cloud_manager_state VALUES(17,48,1)');
    assert.throws(verify,/Xodim/);
    db.exec('UPDATE cloud_manager_state SET revision=50,user_id=2 WHERE club_id=17');
    assert.throws(verify,/Xodim/);
    db.exec('UPDATE cloud_manager_state SET user_id=1 WHERE club_id=17; UPDATE users SET club_id=9 WHERE id=1');
    assert.throws(verify,/Xodim/);
    db.exec('UPDATE users SET club_id=1 WHERE id=1');
    assert.throws(()=>reconcileClub(db,license,false),/internet/);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM installation_binding').get().n,0);
    const history=()=>['users','cloud_manager_state','cloud_administrator_state'].map(t=>db.prepare('SELECT * FROM '+t+' ORDER BY rowid').all());
    const saved=history();verify();
    assert.equal(db.prepare('SELECT cloud_id FROM installation_binding').get().cloud_id,17);
    assert.equal(db.prepare('SELECT expires_at FROM clubs WHERE id=9').get().expires_at,'2035-01-01');
    reconcileClub(db,license,false);
    assert.throws(()=>reconcileClub(db,{...license,clubId:9},true));
    assert.throws(()=>reconcileClub(db,{...license,hardwareFingerprint:'WRONG'},true));
    assert.deepEqual(history(),saved);
  }finally{db.close();}
});

test('signed recovery persists across restart, rejects tampering, timeout and wrong confirmation',async()=>{
  mkdirSync('.test-output',{recursive:true});
  const file=path.join(mkdtempSync(path.resolve('.test-output/receipt-')),'local.db');
  let db=new DatabaseSync(file);
  const cloud=new DatabaseSync(':memory:'),club={id:17,hardware_fingerprint:license.hardwareFingerprint,status:'ACTIVE',license_expires_at:license.expiresAt};
  try{
    cloud.exec(`CREATE TABLE remote_commands(id INTEGER PRIMARY KEY,club_id INTEGER,command_type TEXT,payload TEXT,status TEXT,executed_at TEXT,created_at TEXT);
      INSERT INTO remote_commands VALUES(1,17,'RECOVER_CLUB','{}','PENDING',NULL,CURRENT_TIMESTAMP),(2,17,'RECOVER_CLUB','{}','PENDING',NULL,'2020-01-01')`);
    const send=results=>deliverCommands({db:cloud},club,results);
    const [job]=await send();
    assert.equal(cloud.prepare('SELECT status FROM remote_commands WHERE id=2').get().status,'FAILED');
    let count=0;
    const run=jobs=>applyCloudCommands(db,jobs,license,{recover:async()=>{count++;return {ready:true,message:'checked'};}});
    await run([{...job,payload:{...job.payload,action:'SYNC_LICENSE'}}]);assert.equal(count,0);
    await run([job,job]);db.close();db=new DatabaseSync(file);await run([job]);assert.equal(count,1);
    assert.equal((await send([{id:1,status:'EXECUTED',nonce:'wrong'}])).length,1);
    assert.equal((await send(commandResults(db))).length,0);
    assert.equal(cloud.prepare('SELECT status FROM remote_commands WHERE id=1').get().status,'EXECUTED');
  }finally{db.close();cloud.close();}
});

test('GitHub-style timeout, interrupted stream and verified byte-range resume',async()=>{
  mkdirSync('.test-output',{recursive:true});
  const file=path.join(mkdtempSync(path.resolve('.test-output/resume-')),'package.zip');
  const bytes=crypto.randomBytes(180000),sha256=crypto.createHash('sha256').update(bytes).digest('hex');
  let calls=0,resumed=false;
  const server=http.createServer((req,res)=>{
    if(req.url==='/version'){if(++calls===1)return;return res.end('{"version":"1.3.13"}');}
    if(req.url==='/bad')return res.end('damaged');
    if(!req.headers.range){
      res.writeHead(200,{'Content-Length':bytes.length});res.write(bytes.subarray(0,60000));
      return setTimeout(()=>res.destroy(),80);
    }
    const start=Number(req.headers.range.slice(6,-1));resumed=start===60000;
    res.writeHead(206,{'Content-Range':'bytes '+start+'-'+(bytes.length-1)+'/'+bytes.length,'Content-Length':bytes.length-start});
    res.end(bytes.subarray(start));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  try{
    assert.equal((await fetchUpdateManifest(url+'/version',{timeoutMs:200,delayMs:5})).version,'1.3.13');
    assert.equal(calls,2);
    await downloadUpdateFile(url+'/asset',file,{sha256,delayMs:5});
    assert.ok(resumed);assert.deepEqual(readFileSync(file),bytes);
    await assert.rejects(downloadUpdateFile(url+'/bad',file,{sha256,attempts:1}),/SHA256/);
    assert.ok(!existsSync(file+'.part'));assert.deepEqual(readFileSync(file),bytes);
  }finally{server.closeAllConnections();server.close();}
});

test('client dispatch is pending until all selected PCs report the installed target',async()=>{
  const db=new DatabaseSync(':memory:'),cloud=new DatabaseSync(':memory:');
  try{
    cloud.exec(`CREATE TABLE remote_commands(id INTEGER PRIMARY KEY,club_id INTEGER,command_type TEXT,payload TEXT,status TEXT,executed_at TEXT,created_at TEXT);
      INSERT INTO remote_commands VALUES(5,17,'FORCE_CLIENT_UPDATE','{}','PENDING',NULL,CURRENT_TIMESTAMP)`);
    db.exec(`CREATE TABLE computers(id TEXT,club_id INTEGER,update_status TEXT,update_command_id INTEGER,agent_version TEXT,update_target_version TEXT);
      INSERT INTO computers VALUES('a',1,'INSTALLED',5,'1.3.12','1.3.12'),('b',1,'CHECKING',5,'1.3.11','1.3.12')`);
    const jobs=await deliverCommands({db:cloud},{id:17,hardware_fingerprint:license.hardwareFingerprint});
    await applyCloudCommands(db,jobs,license,{updateClients:()=>['a','b']});
    assert.equal(commandResults(db)[0].status,'PENDING');
    db.exec("UPDATE computers SET update_status='INSTALLED',agent_version='1.3.12' WHERE id='b'");
    assert.equal(commandResults(db)[0].status,'EXECUTED');
  }finally{db.close();cloud.close();}
});

test('recovery restart waits for both idle sessions and post-boot cashier checks',async()=>{
  for(const busy of [true,false]){
    const db=new DatabaseSync(':memory:'),cloud=new DatabaseSync(':memory:');
    try{
      cloud.exec(`CREATE TABLE remote_commands(id INTEGER PRIMARY KEY,club_id INTEGER,command_type TEXT,payload TEXT,status TEXT,executed_at TEXT,created_at TEXT);
        INSERT INTO remote_commands VALUES(9,17,'RECOVER_CLUB','{}','PENDING',NULL,CURRENT_TIMESTAMP)`);
      const jobs=await deliverCommands({db:cloud},{id:17,hardware_fingerprint:license.hardwareFingerprint});
      let starts=0;
      await applyCloudCommands(db,jobs,license,{bootId:'initial',hasActiveSessions:()=>busy,
        recover:async()=>({restartRequired:true}),maintain:async(action,options,{markRestart})=>{
          starts++;assert.equal(action,'RESTART_SERVER');assert.ok(options.waitForIdle && options.restartOnly);
          markRestart('1.3.12');return {awaitingRestart:true};
        }});
      assert.equal(starts,busy?0:1);
      if(!busy)assert.equal(commandResults(db,{currentVersion:'1.3.12',bootId:'initial'})[0].status,'PENDING');
      assert.equal(commandResults(db,{currentVersion:'1.3.12',bootId:'next',uptime:60,cashierReady:()=>false})[0].status,'FAILED');
    }finally{cloud.close();db.close();}
  }
});

test('startup leaves legacy rooms without explicit rates on their original schedule',async()=>{
  mkdirSync('.test-output',{recursive:true});
  const dir=mkdtempSync(path.resolve('.test-output/legacy-prices-'));
  for(const name of ['src','schema.sql','package.json'])cpSync('NetCafeServer/'+name,path.join(dir,name),{recursive:true});
  const seed=new DatabaseSync(path.join(dir,'netcafe.db'));
  seed.exec(readFileSync('NetCafeServer/schema.sql','utf8'));
  seed.exec(`INSERT INTO clubs(id,name,owner_name,phone,expires_at) VALUES(1,'A','A','1','2099-01-01');
    INSERT INTO zones(id,club_id,name) VALUES(1,1,'Custom hall');
    INSERT INTO tariffs(id,club_id,name,type,price_per_hour) VALUES('trf_standard_1h',1,'Custom','HOURLY',5320)`);
  seed.close();
  const old=process.env.NODE_ENV;process.env.NODE_ENV='test';
  const {initDatabase,db}=await import(pathToFileURL(path.join(dir,'src/db.js')));
  try{
    initDatabase();
    assert.equal(db.prepare('SELECT COUNT(*) n FROM tariffs').get().n,1);
    assert.equal(db.prepare('SELECT price_per_hour FROM tariffs').get().price_per_hour,5320);
    assert.equal(clubSetupStatus(db,1).required,false);
  }finally{db.close();if(old===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=old;}
});
