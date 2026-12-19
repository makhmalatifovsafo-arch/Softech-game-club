// Real packaged server: failing Windows default DNS, redirected
// manifest/ZIP download, integrity verification and staging. Never installs on
// the developer's real server; the isolated fixture is held below the idle gate.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { waitForUpdatedServer } from './helpers/wait-for-updated-server.mjs';
const version=process.argv[2];
const applyBusy=process.argv.includes('--apply-busy');
const licensed=process.argv.includes('--licensed');
const switchAdapter=process.argv.includes('--switch-adapter');
if(licensed&&!applyBusy)throw Error('--licensed requires --apply-busy');
const testKey=crypto.randomBytes(32).toString('hex');
let approvalsEnabled=true,requests=0,approvedHwid=null;
const fromIndex=process.argv.indexOf('--from');
const fromVersion=fromIndex<0?null:process.argv[fromIndex+1];
if(fromIndex>=0)assert.match(fromVersion||'',/^\d+\.\d+\.\d+$/);
if(switchAdapter&&(!licensed||fromVersion!=='1.3.22'))throw Error('--switch-adapter requires --licensed --from 1.3.22');
const release=path.resolve('Releases/v'+version);
const manifest=JSON.parse(fs.readFileSync(path.join(release,'version.json')));
const zip=path.join(release,'SoftechServer.zip');
const root=fs.mkdtempSync(path.resolve('.test-output/ota-network-'));
const dir=path.join(root,'server');fs.mkdirSync(dir);
const sourceZip=fromVersion?path.resolve('Releases/v'+fromVersion+'/SoftechServer.zip'):zip;
const unpack=spawnSync('tar.exe',['-xf',sourceZip,'-C',dir],{windowsHide:true,encoding:'utf8'});
assert.equal(unpack.status,0,unpack.stderr);
const pkg=JSON.parse(fs.readFileSync(path.join(dir,'package.json')));
if(fromVersion)assert.equal(pkg.version,fromVersion);
else {pkg.version='0.0.1';fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify(pkg));}
fs.writeFileSync(path.join(dir,'config.json'),JSON.stringify({updateIdleSeconds:3600}));
const stub=http.createServer((req,res)=>{
  if(licensed && req.url.startsWith('/api/telemetry/activation-request'))requests++;
  if(licensed && req.url.startsWith('/api/telemetry/activation-status?')){
    const hwid=new URL(req.url,'http://localhost').searchParams.get('hwid');
    if(!approvalsEnabled || !hwid || (approvedHwid && approvedHwid!==hwid)){
      res.writeHead(503);res.end('{"error":"test cloud offline"}');return;
    }
    approvedHwid=hwid;
    const payload={clubId:35,clubName:'Upgrade fixture',hardwareFingerprint:hwid,status:'ACTIVE',maxPcs:100,
      expiresAt:new Date(Date.now()+86400000).toISOString(),verifiedAt:new Date().toISOString()};
    const signature=crypto.createHmac('sha256',testKey).update(JSON.stringify(payload)).digest('hex');
    res.end(JSON.stringify({status:'APPROVED',signedLicense:{payload,signature}}));return;
  }
  if(req.url==='/latest'){res.writeHead(302,{Location:'/manifest'});res.end();}
  else if(req.url==='/manifest'){res.end(JSON.stringify({...manifest,server:{...manifest.server,downloadUrl:`http://localhost:${stub.address().port}/asset`}}));}
  else if(req.url==='/asset'){res.writeHead(302,{Location:'/file'});res.end();}
  else if(req.url==='/file'){res.writeHead(200,{'Content-Length':fs.statSync(zip).size});fs.createReadStream(zip).pipe(res);}
  else{res.end('{"success":true,"status":"PENDING"}');}
});
stub.listen(0,'127.0.0.1');await once(stub,'listening');
const reserve=http.createServer();reserve.listen(0,'127.0.0.1');await once(reserve,'listening');
const port=reserve.address().port;await new Promise(r=>reserve.close(r));
const preload=path.join(root,'dns-fixture.mjs');
const pidFile=path.join(root,'server.pid');
fs.writeFileSync(preload,`
import dns from 'node:dns';import {syncBuiltinESMExports} from 'node:module';
const original=dns.lookup;
dns.lookup=function(host,options,callback){
 if(host!=='localhost')return original.apply(this,arguments);
 if(options.family===4&&options.hints===0){console.log('SAFE_UPDATE_DNS');return process.nextTick(()=>callback(null,'127.0.0.1',4));}
 process.nextTick(()=>callback(Object.assign(new Error('getaddrinfo ENOENT'),{code:'ENOENT',syscall:'getaddrinfo'})));
};syncBuiltinESMExports();
if(process.argv[1] && (await import('node:path')).default.resolve(process.argv[1])===${JSON.stringify(path.join(dir,'src/server.js'))}) {
 // Change only the child process's active adapter list. Native Windows
 // inventory still sees the real, installed NIC used for the original grant.
 if(${switchAdapter}){
   const os=(await import('node:os')).default;
   const fs=(await import('node:fs')).default;
   const release=JSON.parse(fs.readFileSync(${JSON.stringify(path.join(dir,'package.json'))})).version;
   const marker=${JSON.stringify(path.join(root,'adapter-simulation.txt'))};
   if(release==='1.3.22'){
     const {HwidService}=await import(${JSON.stringify(pathToFileURL(path.join(dir,'src/services/hwidService.js')).href)});
     const previous=HwidService.getPrimaryMacAddress();
     if(!previous || previous==='00:00:00:00:00:00'|| previous==='02:AF:01:02:03:09')throw Error('A real baseline NIC is required');
     fs.writeFileSync(marker,'original-active');
   }else{
     os.networkInterfaces=()=>({'Wi-Fi':[{family:'IPv4',internal:false,mac:'02:af:01:02:03:09',address:'192.0.2.4'}]});
     syncBuiltinESMExports();
     fs.appendFileSync(marker,' -> alternate-only');
   }
 }
 const {ServerUpdater}=await import(${JSON.stringify(pathToFileURL(path.join(dir,'src/services/updater.js')).href)});
 ServerUpdater.probeIdle=async()=>0;
 (await import('node:fs')).writeFileSync(${JSON.stringify(pidFile)},String(process.pid));
}
`);
const cloud=`http://127.0.0.1:${stub.address().port}`;
const child=spawn(path.join(dir,'runtime/node.exe'),['--import',pathToFileURL(preload).href,'src/server.js'],{
  cwd:dir,windowsHide:true,stdio:['ignore','pipe','pipe'],
  env:{...process.env,...(licensed?{SOFTECH_CLOUD_KEY:testKey}:{}),NODE_OPTIONS:applyBusy?'--import='+pathToFileURL(preload).href:'',PORT:String(port),SOFTECH_CLOUD_URL:cloud,UPDATE_MANIFEST_URL:`http://localhost:${stub.address().port}/latest`,SUPABASE_URL:'',SUPABASE_ANON_KEY:'',NODE_ENV:'production'}
});
let logs='';child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
try{
  let status;const deadline=Date.now()+120000;
  while(Date.now()<deadline){
    assert.equal(child.exitCode,null,logs);
    try{status=await(await fetch(`http://127.0.0.1:${port}/api/updates/status`)).json();}catch{}
    if(status?.error)throw Error(status.error+'\n'+logs);
    if(status?.isStaged)break;
    await new Promise(r=>setTimeout(r,250));
  }
  assert.equal(status?.isStaged,true,logs);
  assert.equal(status.currentVersion,fromVersion||'0.0.1');assert.equal(status.latestVersion,version);
  assert.equal(status.stagedVersion,version);assert.equal(status.downloadedBytes,fs.statSync(zip).size);
  assert.equal(status.isApplying,false);assert.equal(status.error,null);
  const licenseUrl=`http://127.0.0.1:${port}/api/license/status`;
  const license=await(await fetch(licenseUrl+(licensed?'?refresh=1':''))).json();
  const grantFile=path.join(dir,'data','softech_license.sig');
  let savedGrant,previousRequests;
  if(licensed){
    assert.equal(license.state,'ACTIVE');assert.equal(license.clubId,35);
    assert.ok(approvedHwid && license.hwid===approvedHwid);
    approvalsEnabled=false;previousRequests=requests;
    savedGrant=fs.readFileSync(grantFile);
  }else assert.equal(license.state,'PENDING_ACTIVATION');
  assert.match(logs,/SAFE_UPDATE_DNS/);
  console.log('PASS: packaged server downloads redirected release with Windows-safe DNS, verifies SHA256 and stages '+version+' automatically');
  if(applyBusy){
    const dbFile=path.join(dir,'netcafe.db');
    let db=new DatabaseSync(dbFile);db.exec('PRAGMA busy_timeout=5000');
    const tariff=db.prepare('SELECT id FROM tariffs LIMIT 1').get().id;
    const end=new Date(Date.now()+3600000).toISOString();
    db.prepare("INSERT INTO computers(id,club_id,pc_number,name,status,current_session_id) VALUES('busy-pc',1,77,'PC-77','OCCUPIED','busy-session')").run();
    db.prepare("INSERT INTO sessions(id,club_id,computer_id,tariff_id,ends_at,total_amount,paid_amount,status) VALUES('busy-session',1,'busy-pc',?,?,25000,25000,'ACTIVE')").run(tariff,end);
    db.prepare("INSERT INTO bar_items(club_id,name,sell_price,stock_quantity) VALUES(1,'Update preservation drink',9000,17)").run();
    db.prepare("INSERT INTO bar_orders(club_id,order_number,computer_id,session_id,total_amount,payment_status,payment_method) VALUES(1,'UPDATE-TEST',77,'busy-session',9000,'PENDING_AT_CHECKOUT','ON_PC_SESSION')").run();
    db.prepare("UPDATE clubs SET is_active=1,expires_at=? WHERE id=1").run(end);
    // Use the packaged login route so the session contains the real tenant,
    // role and account identity, including after the native helper restarts.
    const username='update-test-admin',password=crypto.randomUUID();
    const salt=crypto.randomBytes(16).toString('hex');
    const hash=salt+':'+crypto.pbkdf2Sync(password,salt,100000,64,'sha512').toString('hex');
    const userId=Number(db.prepare("INSERT INTO users(club_id,username,password_hash,role,permissions) VALUES(1,?,?,'administrator','[]')").run(username,hash).lastInsertRowid);
    db.close();
    const url='http://127.0.0.1:'+port;
    const login=await fetch(url+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
    assert.equal(login.status,200);
    const {token,user}=await login.json();
    assert.ok(token);assert.equal(user.id,userId);assert.equal(user.clubId,1);assert.equal(user.role,'administrator');
    const headers={'Content-Type':'application/json',Authorization:'Bearer '+token};
    assert.equal((await fetch(url+'/api/updates/apply',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"force":true}'})).status,401);
    assert.equal((await fetch(url+'/api/updates/apply',{method:'POST',headers,body:'{"force":false}'})).status,400);
    status=await(await fetch(url+'/api/updates/status')).json();
    assert.equal(status.activeSessions,1);assert.equal(status.canApply,false);
    const response=await fetch(url+'/api/updates/apply',{method:'POST',headers,body:'{"force":true}',signal:AbortSignal.timeout(90000)});
    assert.equal(response.status,200,await response.text());
    try {
      status=await waitForUpdatedServer(url,version,()=>{
        const receipt=path.join(dir,'updates-last-success.json');
        return fs.existsSync(receipt)?JSON.parse(fs.readFileSync(receipt,'utf8')):null;
      });
    } catch(error) {
      const updaterLog=path.join(dir,'logs/updater.log');
      throw new Error(error.message+'\n'+(fs.existsSync(updaterLog)?fs.readFileSync(updaterLog,'utf8'):logs),{cause:error});
    }
    db=new DatabaseSync(dbFile,{readOnly:true});
    const session=db.prepare("SELECT * FROM sessions WHERE id='busy-session'").get();
    assert.equal(session.status,'ACTIVE');assert.equal(session.ends_at,end);
    assert.equal(session.total_amount,25000);assert.equal(session.paid_amount,25000);
    assert.equal(db.prepare("SELECT stock_quantity FROM bar_items WHERE name='Update preservation drink'").get().stock_quantity,17);
    assert.equal(db.prepare("SELECT payment_status FROM bar_orders WHERE order_number='UPDATE-TEST'").get().payment_status,'PENDING_AT_CHECKOUT');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM auth_sessions').get().n>0,true);
    db.close();
    assert.equal(status.currentVersion,version);assert.equal(status.activeSessions,1);
    if(licensed){
      const migrated=await(await fetch(licenseUrl+'?refresh=1')).json();
      assert.equal(migrated.state,'ACTIVE');assert.equal(migrated.isOperational,true);
      assert.equal(migrated.clubId,35);assert.equal(migrated.hwid,approvedHwid);
      assert.deepEqual(fs.readFileSync(grantFile),savedGrant);
      for(const suffix of ['','.last-good']){
        const binding=JSON.parse(fs.readFileSync(path.join(dir,'data','machine-binding.json'+suffix)));
        assert.equal(binding.hwid,approvedHwid);assert.equal(binding.clubId,35);
      }
      assert.equal(requests,previousRequests,'upgraded cashier must not submit a second activation');
      if(switchAdapter){
        assert.equal(fs.readFileSync(path.join(root,'adapter-simulation.txt'),'utf8'),'original-active -> alternate-only');
        console.log('PASS actual v1.3.22 MAC replaced by Wi-Fi-only active adapter in restarted test process');
      }
      console.log('PASS: offline signed license and cloud HWID preserved, no duplicate activation');
    }
    const profile=await fetch(url+'/api/auth/me',{headers});
    assert.equal(profile.status,200);
    const restored=(await profile.json()).user;
    assert.equal(restored.id,userId);assert.equal(restored.clubId,1);assert.equal(restored.role,'administrator');
    console.log('PASS: authenticated administrator installs while busy; native helper restarts healthy; active session, money, bar stock/order and login survive');
  }
}finally{
  if(child.exitCode===null){const done=once(child,'exit');child.kill();await done;}
  if(applyBusy&&fs.existsSync(pidFile)){
    const restartedPid=Number(fs.readFileSync(pidFile,'utf8'));
    if(restartedPid!==child.pid&&Number.isInteger(restartedPid)&&restartedPid>0){try{process.kill(restartedPid);}catch{}}
  }
  stub.closeAllConnections();await new Promise(r=>stub.close(r));
}
