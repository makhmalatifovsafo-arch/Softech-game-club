import { checkCustomerCredentials } from './customer-credentials-flow.mjs';
import { checkBookingSessionFlow } from './booking-session-flow.mjs';
import { checkClubSetup } from './club-setup-flow.mjs';
import { setupFirstRun } from './club-setup-first-run.mjs';
import { checkMoneyOperations } from './money-operations-flow.mjs';
import { checkMobileFlow } from './mobile-flow.mjs';
import { checkPostpaidFlow } from './postpaid-flow.mjs';
import { checkPrepaidFlow } from './prepaid-flow.mjs';
import { DatabaseSync } from 'node:sqlite';
import { checkClubOperations, readClubCatalog } from './club-operations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { WebSocket } from 'ws';

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function waitFor(url, child, logs) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (child.exitCode !== null) throw new Error('Server exited: ' + logs());
    try { const response = await fetch(url, { signal: AbortSignal.timeout(1000) }); if (response.ok) return response; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Startup timeout: ' + logs());
}
for (const cloudSource of ['.', 'SoftechCloudAdmin']) {
test(cloudSource + ': isolated cloud and club server start and accept a client handshake', { timeout: 180000 }, async () => {
  mkdirSync('.test-output', { recursive: true });
  const fixture = mkdtempSync(path.resolve('.test-output/startup-'));
  const cloud = path.join(fixture, 'cloud');
  const club = path.join(fixture, 'club');
  for (const [source, target] of [[cloudSource, cloud], ['NetCafeServer', club]]) {
    mkdirSync(target);
    for (const file of ['src', 'public', 'package.json']) cpSync(path.join(source, file), path.join(target, file), { recursive: true });
  }
  cpSync('NetCafeServer/schema.sql', path.join(club, 'schema.sql'));
  writeFileSync(path.join(cloud, 'config.json'), JSON.stringify({ telegram: { botToken: 'MOCK_TEST', adminChatId: '' } }));
  writeFileSync(path.join(club, 'config.json'), JSON.stringify({ supabaseUrl: 'https://xyzcompany.supabase.co', supabaseAnonKey: 'mock_key', clubId: 1 }));
  const cloudPort = await freePort();
  const clubPort = await freePort();
  const env = { ...process.env, NODE_ENV: 'test', VERCEL: '', AWS_LAMBDA_FUNCTION_NAME: '',
    SOFTECH_CLOUD_DATA_DIR: path.join(cloud, 'data'),
    SUPERADMIN_INITIAL_PASSWORD: 'isolated-startup-password', SUPERADMIN_INITIAL_PIN: '2468',
    SUPERADMIN_JWT_SECRET: 'isolated-test-secret-at-least-32-bytes', REFRESH_SECRET: 'isolated-test-refresh-secret-at-least-32-bytes',
    TELEGRAM_BOT_TOKEN: 'MOCK_TEST', TELEGRAM_ADMIN_CHAT_ID: '', SUPABASE_URL: '', SUPABASE_ANON_KEY: '', SUPABASE_SERVICE_ROLE_KEY: '',
    SOFTECH_CLOUD_URL: 'http://127.0.0.1:' + cloudPort,
    UPDATE_MANIFEST_URL: 'http://127.0.0.1:' + cloudPort + '/test-no-update' };
  const children = [];
  let socket;
  // Like the real client, keep the fixture connected throughout the longer
  // money/booking flows. A silent fixture is correctly dropped after 15 seconds.
  const clientHeartbeat=setInterval(()=>{
    if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'HEARTBEAT_PING',payload:{}}));
  },2000);
  function start(dir, port) {
    const entry = dir === cloud ? 'src/local-server.js' : 'src/server.js';
    const child = spawn(process.execPath, [entry], { cwd: dir, env: { ...env, PORT: String(port) }, windowsHide: true, stdio: ['ignore','pipe','pipe'] });
    let logs = '';
    child.stdout.on('data', chunk => { logs += chunk; });
    child.stderr.on('data', chunk => { logs += chunk; });
    children.push(child);
    return { child, logs: () => logs };
  }
  try {
    let c = start(cloud, cloudPort);
    const loginPage = await waitFor(env.SOFTECH_CLOUD_URL + '/login', c.child, c.logs);
    const expectedVersion = JSON.parse(await (await import('node:fs/promises')).readFile('package.json', 'utf8')).version;
    assert.equal((await (await fetch(env.SOFTECH_CLOUD_URL + '/api/version')).json()).version, expectedVersion);
    assert.match(await loginPage.text(), /html/i);
    const login = await fetch(env.SOFTECH_CLOUD_URL + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: env.SUPERADMIN_INITIAL_PASSWORD }) });
    assert.equal(login.status, 200);
    const accessToken = (await login.json()).accessToken;
    assert.ok(accessToken);
    let s = start(club, clubPort);
    const health = await waitFor('http://127.0.0.1:' + clubPort + '/api/health', s.child, s.logs);
    const healthData = await health.json();
    assert.equal(healthData.status, 'ok');
    assert.equal(healthData.version, expectedVersion);
    const localUrl = 'http://127.0.0.1:' + clubPort;
    const jsonHeaders = { 'Content-Type': 'application/json' };
    const adminHeaders = { ...jsonHeaders, Authorization: 'Bearer ' + accessToken };
    assert.equal((await fetch(localUrl+'/api/setup/draft')).status,403,'unlicensed installation cannot access setup drafts');
    let requested;
    for (let attempt=0; attempt<50; attempt++) {
      const request = await fetch(localUrl + '/api/license/request-activation', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ clubName: "O'yin Club" }) });
      requested = await request.json();
      // Automatic activation registration can still be in flight after HTTP health is ready.
      if (!String(requested.error || '').includes('yuborilmoqda')) break;
      await new Promise(resolve => setTimeout(resolve,100));
    }
    assert.equal(requested.success, true, JSON.stringify(requested) + c.logs());
    assert.equal(requested.notification.success, false);
    const approval = await fetch(env.SOFTECH_CLOUD_URL + '/api/telemetry/activation-requests/' + requested.requestId + '/approve', {
      method: 'POST', headers: adminHeaders, body: JSON.stringify({ days: 90, maxPcs: 24 })
    });
    const approved = await approval.json();
    assert.equal(approval.status, 200, JSON.stringify(approved));
    let report;
    for (let attempt = 0; attempt < 80; attempt++) {
      report = await (await fetch(localUrl + '/api/license/status')).json();
      if (report.isOperational) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(report.isOperational, true, JSON.stringify(report) + s.logs());
    const registered = await fetch(env.SOFTECH_CLOUD_URL + '/api/telemetry/clubs', {
      method: 'POST', headers: adminHeaders, body: JSON.stringify({ name: 'Key Club', ownerName: 'Test Owner', ownerPhone: '+998901234567', licenseDays: 365, totalWorkstations: 30 })
    });
    const registeredBody = await registered.json();
    assert.equal(registered.status, 201, JSON.stringify(registeredBody));
    // A key already assigned to another club cannot steal this server's HWID.
    const denied = await fetch(localUrl + '/api/license/activate-with-key', {
      method: 'POST', headers: jsonHeaders, body: JSON.stringify({ licenseKey: registeredBody.club.api_secret_token })
    });
    assert.equal(denied.status, 400);
    assert.equal((await (await fetch(localUrl + '/api/license/status')).json()).isOperational, true);
    const byKey = await fetch(localUrl + '/api/license/activate-with-key', {
      method: 'POST', headers: jsonHeaders, body: JSON.stringify({ licenseKey: approved.club.api_secret_token })
    });
    assert.equal(byKey.status, 200, await byKey.text());
    const stopped = once(s.child, 'exit');
    s.child.kill(); await stopped;
    s = start(club, clubPort);
    await waitFor(localUrl + '/api/health', s.child, s.logs);
    assert.equal((await (await fetch(localUrl + '/api/license/status')).json()).isOperational, true, s.logs());


    socket = new WebSocket('ws://127.0.0.1:' + clubPort + '/ws');
    await once(socket, 'open');
    const message = once(socket, 'message');
    socket.send(JSON.stringify({ type: 'CLIENT_HELLO', payload: { pcNumber: 'PC-01', macAddress: '02:00:00:00:00:01', ipAddress: '192.168.1.101' } }));
    const [raw] = await Promise.race([message, new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('No handshake response: ' + s.logs())), 5000); timer.unref(); })]);
    assert.ok(JSON.parse(raw.toString()).type);
    // Malformed packets and repeated handshakes must not crash or disconnect a kiosk.
    socket.send('null');socket.send('[]');socket.send('{');
    socket.send(JSON.stringify({type:'CLIENT_HELLO',payload:{pcNumber:'PC-01',macAddress:'02:00:00:00:00:01',ipAddress:'192.168.1.101'}}));
    await new Promise(r=>setTimeout(r,100));assert.equal(socket.readyState,WebSocket.OPEN);
    assert.equal((await fetch(localUrl+'/api/health')).status,200);

    await setupFirstRun({url:localUrl});
    let operations;
    try { operations = await checkClubOperations({ databasePath: path.join(club, "netcafe.db"), localUrl, cloudUrl: env.SOFTECH_CLOUD_URL, cloudToken: accessToken, cloudClubId: approved.club.id, socket }); }
    catch (error) { throw new Error(error.message + '\nSERVER LOG:\n' + s.logs() + '\nCLOUD LOG:\n' + c.logs(), { cause:error }); }
    const inspection = new DatabaseSync(path.join(club, 'netcafe.db'));
    assert.equal(inspection.prepare("SELECT count(*) AS n FROM sessions WHERE status='ACTIVE'").get().n, 0, 'Ban must end every active session');
    inspection.close();
    socket.terminate();
    let exit = once(c.child, 'exit'); c.child.kill(); await exit;
    exit = once(s.child, 'exit'); s.child.kill(); await exit;
    s = start(club, clubPort);
    await waitFor(localUrl + '/api/health', s.child, s.logs);
    assert.equal((await (await fetch(localUrl + '/api/license/status')).json()).isOperational, false, 'Restart offline must preserve ban');
    c = start(cloud, cloudPort);
    await waitFor(env.SOFTECH_CLOUD_URL + '/login', c.child, c.logs);
    const unban = await fetch(env.SOFTECH_CLOUD_URL + '/api/telemetry/kill-switch/' + approved.club.id, {
      method: 'POST', headers: adminHeaders, body: JSON.stringify({ action: 'UNLOCK', days: 90 })
    });
    assert.equal(unban.status, 200, await unban.text());
    let restored = false;
    for (let i = 0; i < 100; i++) {
      restored = (await (await fetch(localUrl + '/api/license/status')).json()).isOperational;
      if (restored) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(restored, true, 'Unban must restore verified license');
    assert.deepEqual(readClubCatalog(path.join(club,'netcafe.db')),operations.catalogBeforeBan,'Block, offline restart and unlock must preserve the complete catalog');
    const restoredLogin=await fetch(localUrl+'/api/auth/login',{method:'POST',headers:jsonHeaders,body:JSON.stringify({username:'manager',password:'Softech006'})});
    assert.equal(restoredLogin.status,200);
    const restoredHeaders={Authorization:'Bearer '+(await restoredLogin.json()).token};
    const restoredPcs=await (await fetch(localUrl+'/api/computers',{headers:restoredHeaders})).json();
    const restoredBar=await (await fetch(localUrl+'/api/bar/items?all=1',{headers:restoredHeaders})).json();
    for(const pc of operations.catalogBeforeBan.computers.filter(row=>row.club_id===1 && row.pc_number>0))assert.ok(restoredPcs.some(row=>row.id===pc.id && row.name===pc.name),pc.id);
    for(const item of operations.catalogBeforeBan.bar_items.filter(row=>row.club_id===1))assert.ok(restoredBar.items.some(row=>row.id===item.id && row.stockQuantity===item.stock_quantity),item.name);
    console.log('PASS license block/restart/unlock preserves PCs, bar stock, map and tariffs, accessible after recovery');
    const managerUrl=env.SOFTECH_CLOUD_URL+'/api/clubs/'+approved.club.id+'/manager';
    const deniedManager=await fetch(managerUrl,{method:'PUT',headers:jsonHeaders,body:JSON.stringify({username:'manager',password:'central-owner-password'})});
    assert.equal(deniedManager.status,401);
    const configured=await fetch(managerUrl,{method:'PUT',headers:adminHeaders,body:JSON.stringify({username:'manager',password:'central-owner-password'})});
    assert.equal(configured.status,200,await configured.text());
    let stop=once(s.child,'exit');s.child.kill();await stop;s=start(club,clubPort);
    await waitFor(localUrl+'/api/health',s.child,s.logs);
    let managerReady=false;
    for(let i=0;i<100;i++){
      const login=await fetch(localUrl+'/api/auth/login',{method:'POST',headers:jsonHeaders,body:JSON.stringify({username:'manager',password:'central-owner-password'})});
      managerReady=login.status===200;if(managerReady)break;await new Promise(r=>setTimeout(r,100));
    }
    assert.equal(managerReady,true,s.logs()+c.logs());
    const oldLogin=await fetch(localUrl+'/api/auth/login',{method:'POST',headers:jsonHeaders,body:JSON.stringify({username:'manager',password:'Softech006'})});assert.equal(oldLogin.status,401);
    stop=once(s.child,'exit');s.child.kill();await stop;s=start(club,clubPort);await waitFor(localUrl+'/api/health',s.child,s.logs);
    let applied=false;for(let i=0;i<40;i++){applied=(await(await fetch(managerUrl,{headers:adminHeaders})).json()).manager.applied;if(applied)break;await new Promise(r=>setTimeout(r,100));}
    assert.equal(applied,true,'Super admin sees applied only after club acknowledgement');
    const administratorUrl=env.SOFTECH_CLOUD_URL+'/api/clubs/'+approved.club.id+'/administrator';
    const assigned=await fetch(administratorUrl,{method:'PUT',headers:adminHeaders,body:JSON.stringify({username:'shift_admin',password:'cashier-operating-password'})});
    const assignment=await assigned.json();assert.equal(assigned.status,200,JSON.stringify(assignment));assert.equal(assignment.administrator.username,'shift_admin');assert.equal(assignment.administrator.applied,false);
    // Login immediately after cloud assignment: no server restart or heartbeat wait.
    const immediateLogin=await fetch(localUrl+'/api/auth/login',{method:'POST',headers:jsonHeaders,body:JSON.stringify({username:' shift_admin ',password:'cashier-operating-password'})});
    assert.equal(immediateLogin.status,200,s.logs());
    const cashier=await immediateLogin.json();
    assert.ok(cashier,s.logs());assert.equal(cashier.user.role,'administrator');
    const cashierHeaders={...jsonHeaders,Authorization:'Bearer '+cashier.token};
    const cashierApi=async(route,method='GET',body)=>{const r=await fetch(localUrl+route,{method,headers:cashierHeaders,...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()};};
    await checkMoneyOperations(cashierApi,club,async()=>{
      const exited=once(s.child,'exit');s.child.kill();await exited;
      s=start(club,clubPort);await waitFor(localUrl+'/api/health',s.child,s.logs);
    });
    const users=await cashierApi('/api/admin/users');assert.equal(users.status,200);assert.ok(!JSON.stringify(users.body).includes('password'));
    const owner=users.body.find(u=>u.role==='club_owner');assert.ok(owner);
    assert.equal((await cashierApi('/api/admin/users','POST',{username:'intruder',password:'bad-password',role:'club_owner'})).status,403);
    assert.equal((await cashierApi('/api/admin/users/'+owner.id+'/permissions','PUT',{permissions:['*']})).status,403);
    assert.equal((await cashierApi('/api/admin/users/'+owner.id,'DELETE')).status,403);
    assert.equal((await cashierApi('/api/admin/tariffs','PUT',{})).status,403);
    const shift=await cashierApi('/api/shifts/current');assert.equal(shift.status,200);
    if(!shift.body.shift)assert.equal((await cashierApi('/api/shifts/current','POST',{action:'OPEN',startCash:0})).status,201);
    const pcs=await cashierApi('/api/computers');assert.equal(pcs.status,200);
    const pc=(Array.isArray(pcs.body)?pcs.body:pcs.body.computers)[0];
    const session=await cashierApi('/api/sessions/start','POST',{computerId:pc.id,mode:'hours',durationMinutes:30,paymentType:'CASH'});assert.equal(session.status,201,JSON.stringify(session.body));
    assert.equal((await cashierApi('/api/sessions/stop','POST',{sessionId:session.body.sessionId})).status,200);
    const item=await cashierApi('/api/bar/items','POST',{name:'Cashier test drink',buyPrice:2000,sellPrice:4000,stockQuantity:3});assert.equal(item.status,201,JSON.stringify(item.body));
    const sale=await cashierApi('/api/bar/orders','POST',{items:[{barItemId:item.body.item.id,quantity:1}],paymentMethod:'CASH'});assert.equal(sale.status,201,JSON.stringify(sale.body));
    const stock=await cashierApi('/api/bar/items');const items=Array.isArray(stock.body)?stock.body:stock.body.items;
    const sold=items.find(i=>i.id===item.body.item.id);assert.equal(sold.stockQuantity??sold.stock_quantity,2);
    const ownerStillWorks=await fetch(localUrl+'/api/auth/login',{method:'POST',headers:jsonHeaders,body:JSON.stringify({username:'manager',password:'central-owner-password'})});assert.equal(ownerStillWorks.status,200);
    const cloudDenied=await fetch(administratorUrl,{method:'PUT',headers:cashierHeaders,body:JSON.stringify({username:'stolen',password:'stolen-manager-password'})});assert.equal(cloudDenied.status,401);
    for(const raw of ['null','[]','{']){const bad=await fetch(localUrl+'/api/auth/login',{method:'POST',headers:jsonHeaders,body:raw});assert.equal(bad.status,400);}
    const large=await fetch(localUrl+'/api/auth/login',{method:'POST',headers:jsonHeaders,body:JSON.stringify({username:'x'.repeat(1024*1024),password:'x'})});assert.equal(large.status,413);
    assert.equal((await fetch(localUrl+'/api/missing-route')).status,404);
    assert.equal((await fetch(localUrl+'/vendor/')).status,404);
    assert.equal((await fetch(localUrl+'/api/bookings/online')).status,401);
    assert.equal((await cashierApi('/api/bookings/online','POST',{action:'publish',requestId:'online-denied',enabled:true})).status,403);
    assert.match(await (await fetch(env.SOFTECH_CLOUD_URL+'/play/')).text(),/play\/app\.js/);
    assert.equal((await fetch(env.SOFTECH_CLOUD_URL+'/api/mobile/clubs')).status,200);
    assert.equal((await fetch(localUrl+'/api/booking-settings')).status,401);
    const bookingSettings=await cashierApi('/api/booking-settings');
    assert.equal(bookingSettings.status,200);
    const graceRequest={requestId:'startup-booking-grace-01',expectedRevision:bookingSettings.body.settings.revision,graceMinutes:15};
    const graceSaved=await cashierApi('/api/booking-settings','PUT',graceRequest);
    assert.equal(graceSaved.status,200,JSON.stringify(graceSaved.body));
    assert.equal(graceSaved.body.settings.graceMinutes,15);
    assert.deepEqual((await cashierApi('/api/booking-settings','PUT',graceRequest)).body,graceSaved.body);
    assert.equal((await cashierApi('/api/booking-settings','PUT',{...graceRequest,requestId:'startup-booking-grace-02'})).status,409);
    assert.equal((await cashierApi('/api/booking-settings','PUT',{...graceRequest,requestId:undefined})).status,400);
    const badBooking=await cashierApi('/api/bookings','POST',{computerId:pc.id,customerName:'Audit',startTime:'bad',endTime:'bad'});assert.equal(badBooking.status,400);
    const bookingStart=new Date(Date.now()+86400000).toISOString(),end=new Date(Date.now()+90000000).toISOString();
    const booking=await cashierApi('/api/bookings','POST',{requestId:'startup-booking-create',computerId:pc.id,customerName:'Audit',startTime:bookingStart,endTime:end});assert.equal(booking.status,201,JSON.stringify(booking.body));
    assert.equal((await cashierApi('/api/bookings','POST',{requestId:'startup-booking-duplicate',computerId:pc.id,customerName:'Duplicate',startTime:bookingStart,endTime:end})).status,409);
    assert.equal((await cashierApi('/api/bookings/'+booking.body.booking.id+'/status','PUT',{requestId:'startup-booking-cancel',expectedRevision:booking.body.booking.revision,reason:'Test complete',status:'CANCELLED'})).status,200);
    const ownerLogin=await ownerStillWorks.json();const ownerHeaders={...jsonHeaders,Authorization:'Bearer '+ownerLogin.token};
    await checkClubSetup({localUrl,ownerHeaders,cashierHeaders,databasePath:path.join(club,'netcafe.db')});
    socket=new WebSocket('ws://127.0.0.1:'+clubPort+'/ws');await once(socket,'open');socket.send(JSON.stringify({type:'CLIENT_HELLO',payload:{pcNumber:'PC-01',macAddress:'02:00:00:00:00:01',ipAddress:'127.0.0.1'}}));
    await checkMobileFlow({cloudUrl:env.SOFTECH_CLOUD_URL,localUrl,clubId:approved.club.id,ownerToken:ownerLogin.token,activateBooking:async id=>{
      const fixture=new DatabaseSync(path.join(club,'netcafe.db'));fixture.exec('PRAGMA busy_timeout=5000');
      try{fixture.prepare('UPDATE bookings SET start_time=?,end_time=?,no_show_at=? WHERE id=?').run(new Date(Date.now()-60000).toISOString(),new Date(Date.now()+3600000).toISOString(),new Date(Date.now()+600000).toISOString(),id);}finally{fixture.close();}
    },ageSession:async(id,minutes)=>{
      const billingFixture=new DatabaseSync(path.join(club,'netcafe.db'));
      billingFixture.exec('PRAGMA busy_timeout=5000');
      try{billingFixture.prepare('UPDATE sessions SET started_at=?,ends_at=? WHERE id=?').run(new Date(Date.now()-minutes*60000).toISOString(),new Date(Date.now()+(60-minutes)*60000).toISOString(),id);}finally{billingFixture.close();}
    },reconnect:async()=>{
      socket.terminate();socket=new WebSocket('ws://127.0.0.1:'+clubPort+'/ws');let restored;socket.on('message',raw=>{const m=JSON.parse(raw);if(m.type==='START_SESSION')restored=m.payload||m;});await once(socket,'open');socket.send(JSON.stringify({type:'CLIENT_HELLO',payload:{pcNumber:'PC-01',macAddress:'02:00:00:00:00:01'}}));for(let i=0;i<60&&!restored;i++)await new Promise(r=>setTimeout(r,50));assert.ok(restored);return restored;
    }});
    await checkCustomerCredentials({localUrl,token:ownerLogin.token,databasePath:path.join(club,'netcafe.db')});
    await checkPostpaidFlow({localUrl,token:ownerLogin.token,databasePath:path.join(club,'netcafe.db')});
    await checkPrepaidFlow({localUrl,token:ownerLogin.token,databasePath:path.join(club,'netcafe.db')});
    const fixture=new DatabaseSync(path.join(club,'netcafe.db'));
    fixture.exec('PRAGMA busy_timeout=5000');
    fixture.prepare("INSERT INTO clubs(id,name,owner_name,phone,expires_at,is_active) VALUES(99,'Other club','Owner','123','2099-01-01',1)").run();
    const other=fixture.prepare("INSERT INTO users(club_id,username,password_hash,role,permissions) VALUES(99,'other-manager','invalid','club_owner','[]')").run();
    const foreign=await fetch(localUrl+'/api/admin/users/'+other.lastInsertRowid+'/permissions',{method:'PUT',headers:ownerHeaders,body:JSON.stringify({permissions:['*']})});assert.equal(foreign.status,404);
    assert.equal(fixture.prepare('SELECT permissions FROM users WHERE id=?').get(other.lastInsertRowid).permissions,'[]');fixture.close();
    const cloudInspection=new DatabaseSync(path.join(cloud,'data/softech_cloud.db'));
    assert.equal(cloudInspection.prepare('SELECT total_workstations FROM clubs WHERE id=?').get(approved.club.id).total_workstations,24,'Heartbeat must not shrink the licensed PC count');
    assert.equal(cloudInspection.prepare("SELECT COUNT(*) AS n FROM club_workstations_cache WHERE club_id=? AND pc_number='0'").get(approved.club.id).n,0,'Cloud inventory must exclude legacy layout placeholders');cloudInspection.close();
    assert.equal((await fetch(localUrl+'/api/health')).status,200);
    // A real HTTP request must hit the limiter before cloud synchronization.
    // Spoofed proxy headers and whitespace/case changes must not bypass it.
    for (let i=0;i<20;i++) {
      const denied=await fetch(localUrl+'/api/auth/login',{method:'POST',headers:{...jsonHeaders,'X-Forwarded-For':'192.0.2.'+i},body:JSON.stringify({username:i%2?' Throttle-Test ':'throttle-test',password:'incorrect'})});
      assert.ok([401,503].includes(denied.status), String(denied.status));
      await denied.arrayBuffer();
    }
    const throttled=await fetch(localUrl+'/api/auth/login',{method:'POST',headers:{...jsonHeaders,'X-Forwarded-For':'192.0.2.250'},body:JSON.stringify({username:'THROTTLE-TEST',password:'incorrect'})});
    assert.equal(throttled.status,429);
    assert.ok(Number(throttled.headers.get('Retry-After'))>0);
    const throttleBody=await throttled.json();assert.ok(throttleBody.retryAfter>0);
    // Switching from HTTP to the native client's protocol cannot reset a bucket.
    const memberDenied=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{socket.off('message',receive);reject(Error('Member login throttle response timed out'));},3000);
      function receive(raw){const message=JSON.parse(raw);if(message.type==='MEMBER_LOGIN_FAILED'){clearTimeout(timer);socket.off('message',receive);resolve(message);}}
      socket.on('message',receive);
    });
    socket.send(JSON.stringify({type:'CLIENT_MEMBER_LOGIN',payload:{username:'throttle-test',password:'incorrect'}}));
    assert.ok((await memberDenied).payload.retryAfter>0,'Member and cashier logins must share the same account throttle');
    assert.equal((await fetch(localUrl+'/api/health')).status,200);
    await checkBookingSessionFlow({api:async(route,method='GET',body)=>{
      const r=await fetch(localUrl+route,{method,headers:ownerHeaders,...(body?{body:JSON.stringify(body)}:{})});
      return {status:r.status,body:await r.json()};
    },databasePath:path.join(club,'netcafe.db')});
    const reportResponse=await fetch(localUrl+'/api/reports/financial',{headers:ownerHeaders});
    assert.equal(reportResponse.status,200,'Login limits must not block already-authenticated cashier operations');
    const reportBeforeStop=await reportResponse.json();
    const dashboardLogin=async()=>{
      const r=await fetch(env.SOFTECH_CLOUD_URL+'/api/mobile/dashboard/login',{method:'POST',headers:jsonHeaders,body:JSON.stringify({clubId:approved.club.id,username:'manager',password:'central-owner-password'})});
      const data=await r.json();assert.equal(r.status,200,JSON.stringify(data));return data;
    };
    let mobile=await dashboardLogin(),snapshot;
    for(let i=0;i<60;i++){
      const r=await fetch(env.SOFTECH_CLOUD_URL+'/api/mobile/dashboard/data?resource=reports',{headers:{Authorization:'Bearer '+mobile.token}});
      snapshot=await r.json();
      if(r.ok&&JSON.stringify(snapshot.data.breakdown)===JSON.stringify(reportBeforeStop.breakdown))break;
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    assert.deepEqual(snapshot.data?.breakdown,reportBeforeStop.breakdown,s.logs());
    const inspectorResponse=await fetch(env.SOFTECH_CLOUD_URL+'/api/telemetry/clubs/'+approved.club.id,{headers:adminHeaders});
    assert.equal(inspectorResponse.status,200,await inspectorResponse.clone().text());
    const inspector=await inspectorResponse.json();
    assert.equal(inspector.kassa.totalDailyRevenue,reportBeforeStop.summary.salesRevenue);
    assert.equal(inspector.kassa.sessionsRevenue,reportBeforeStop.summary.gameRevenue);
    assert.equal(inspector.kassa.barRevenue,reportBeforeStop.summary.barRevenue);
    assert.equal(inspector.kassa.cashReceipts,reportBeforeStop.summary.cashReceipts);
    assert.equal(inspector.kassa.topupRevenue,reportBeforeStop.summary.topupRevenue);
    console.log('PASS Super Admin, desktop and Manager share recorded sales, balance spending and receipts');
    socket.terminate();const offlineExit=once(s.child,'exit');s.child.kill();await offlineExit;
    // A fresh login and report fetch must succeed while the real club process is stopped.
    mobile=await dashboardLogin();
    const offlineReport=await fetch(env.SOFTECH_CLOUD_URL+'/api/mobile/dashboard/data?resource=reports',{headers:{Authorization:'Bearer '+mobile.token}});
    assert.equal(offlineReport.status,200);assert.deepEqual((await offlineReport.json()).data.breakdown,reportBeforeStop.breakdown);
    console.log('PASS cloud dashboard: exact server ledger snapshot and fresh manager login after club shutdown');

    // Exercise the actual offline queue, process restart and signed recovery.
    const testDb=new DatabaseSync(path.join(club,'netcafe.db'));
    const ledger=()=>testDb.prepare('SELECT id,total_amount,paid_amount FROM sessions ORDER BY id').all();
    const before=ledger();
    try{
      testDb.exec("UPDATE clubs SET is_active=0,expires_at='2020-01-01' WHERE id=1");
      // Simulate an upgrade from before installation_binding existed. The
      // older manager receipt must not mask the manager already provisioned
      // by this cloud for this same installation.
      testDb.prepare('DELETE FROM installation_binding WHERE local_id=1').run();
      const managerState=testDb.prepare('SELECT * FROM cloud_manager_state WHERE club_id=?').get(approved.club.id);
      assert.ok(managerState?.revision>0);
      testDb.prepare('INSERT INTO cloud_manager_state(club_id,revision,user_id) VALUES(?,?,?)')
        .run(Number(approved.club.id)+500,managerState.revision-1,managerState.user_id);
      const route=env.SOFTECH_CLOUD_URL+'/api/telemetry/commands/';
      const queue=headers=>fetch(route+approved.club.id,{method:'POST',headers,body:JSON.stringify({action:'RECOVER_CLUB'})});
      assert.equal((await queue(jsonHeaders)).status,401);
      const queued=await queue(adminHeaders);
      assert.equal(queued.status,200);
      const id=(await queued.json()).commandId;
      const history=async()=> (await (await fetch(route+'history/'+approved.club.id,{headers:adminHeaders})).json()).history.find(row=>row.id===id);
      assert.equal((await history()).status,'PENDING');
      s=start(club,clubPort);
      await waitFor(localUrl+'/api/health',s.child,s.logs);
      let receipt;
      for(let n=0;n<100;n++){
        receipt=await history();
        if(receipt.status!=='PENDING')break;
        await new Promise(r=>setTimeout(r,200));
      }
      assert.equal(receipt.status,'EXECUTED',JSON.stringify(receipt.payload.result));
      const live=await (await fetch(localUrl+'/api/license/status')).json();
      const corrected=testDb.prepare('SELECT expires_at,is_active FROM clubs WHERE id=1').get();
      assert.equal(corrected.is_active,1);assert.equal(Date.parse(corrected.expires_at),Date.parse(live.expiresAt));
      assert.equal(testDb.prepare('SELECT cloud_id FROM installation_binding WHERE local_id=1').get().cloud_id,Number(approved.club.id));
      assert.deepEqual(testDb.prepare('SELECT * FROM cloud_manager_state WHERE club_id=?').get(approved.club.id),managerState);
      assert.ok(testDb.prepare('SELECT 1 FROM cloud_manager_state WHERE club_id=?').get(Number(approved.club.id)+500));
      assert.deepEqual(ledger(),before);
      const login=await fetch(localUrl+'/api/auth/login',{method:'POST',headers:jsonHeaders,body:JSON.stringify({username:'manager',password:'central-owner-password'})});
      assert.equal(login.status,200);
      const headers={Authorization:'Bearer '+(await login.json()).token};
      const ready=await fetch(localUrl+'/api/setup/status',{headers});
      assert.equal(ready.status,200);assert.equal((await ready.json()).required,false);
      assert.equal((await fetch(localUrl+'/api/shifts/current',{headers})).status,200);
      console.log('PASS offline recovery through signed command, restarted server, manager login, open cashier, unchanged session ledger');
      const url=localUrl+'/api/shifts/current';
      const {shift:active}=await (await fetch(url,{headers})).json();
      const close=()=>fetch(url,{method:'POST',headers:{...jsonHeaders,...headers},body:JSON.stringify({
        action:'close',shiftId:active.id,revision:active.revision,endCash:0,note:'Test close'
      })});
      const closed=await close();assert.equal(closed.status,200);
      const {closedShift}=await closed.json();
      assert.equal(closedShift.endCash,0);assert.equal(closedShift.cashDifference,0-active.expectedCash);
      assert.equal((await close()).status,409);
      assert.equal((await (await fetch(url,{headers})).json()).controls.history[0].note,'Test close');
      const report=await fetch(localUrl+'/api/reports/financial',{headers});
      assert.equal(report.status,200);
      const shiftReceipt=(await report.json()).shifts.find(s=>s.id===active.id);
      assert.equal(shiftReceipt.expectedCash,active.expectedCash);assert.equal(shiftReceipt.endCash,0);
      assert.equal(shiftReceipt.difference,closedShift.cashDifference);assert.equal(shiftReceipt.note,'Test close');
      console.log('PASS real shift close with counted zero, history, and repeat protection');
    }finally{testDb.close();}
  } finally {
    clearInterval(clientHeartbeat);
    socket?.terminate();
    for (const child of children.reverse()) {
      if (child.exitCode === null && child.signalCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; }
    }
  }
});
}
