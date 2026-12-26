import test from 'node:test';
import assert from 'node:assert/strict';
process.env.VERCEL='1';
process.env.SUPERADMIN_JWT_SECRET='dashboard-performance-test-secret-32-bytes';
process.env.SUPABASE_URL='';process.env.SUPABASE_SERVICE_ROLE_KEY='';

for(const prefix of ['','SoftechCloudAdmin/']) {
 test(prefix+'mobile data reuses request metadata without caching permissions across requests',async()=>{
  const {MobileDashboard}=await import('../'+prefix+'src/services/mobileDashboard.js');
  const service=new MobileDashboard({});let reads=0;
  service.row=async(id,key)=>{assert.equal(id,7);if(key==='metadata'){reads++;return {captured_at:new Date().toISOString(),payload:{serverDate:'2026-11-13',staff:[{role:'administrator',username:'cashier',revision:2,permissions:reads===1?['customers:view']:[]}]}};}return {payload:[],captured_at:new Date().toISOString()};};
  const session={role:'administrator',username:'cashier',revision:2},club={id:7,name:'Test',hardware_fingerprint:'fixture'};
  const url=new URL('https://test/api/mobile/dashboard/data?resource=computers');
  const first=await service.read(session,club,url);assert.equal(reads,1);assert.deepEqual(first.user.permissions,['customers:view']);
  const second=await service.read(session,club,url);assert.equal(reads,2);assert.deepEqual(second.user.permissions,[]);
  assert.equal(second.grant.payload.clubId,7);
 });
 test(prefix+'super admin overview reads metrics once and returns matching club cards',async()=>{
  const {default:handler}=await import('../'+prefix+'api/index.js');
  const {SupabaseCloudService:cloud}=await import('../'+prefix+'src/services/supabaseClient.js');
  const {CloudDashboardService}=await import('../'+prefix+'src/services/cloudDashboardService.js');
  const {signAccessToken}=await import('../'+prefix+'src/utils/jwt.js');
  const originalClient=cloud.client,originalMetrics=CloudDashboardService.prototype.dailyMetrics;
  let metricsReads=0,clubReads=0,pcReads=0;
  cloud.client={from(table){const q={select(){return q;},order(){clubReads++;return Promise.resolve({data:[{id:7,status:'ACTIVE',occupied_pcs:1,online_pcs:2,last_heartbeat_at:new Date().toISOString()}]});},eq(){pcReads++;return Promise.resolve({count:2});}};assert.ok(['clubs','club_workstations_cache'].includes(table));return q;}};
  CloudDashboardService.prototype.dailyMetrics=async()=>{metricsReads++;return [{club_id:7,total_daily_revenue:4000,total_sessions_count:1,bar_revenue:1000}];};
  try {
   let result;
   await handler({method:'GET',url:'/api/telemetry/summary',headers:{host:'test',authorization:'Bearer '+signAccessToken({id:1,sub:1,role:'superadmin'})}},{setHeader(){},end(raw){result={status:this.statusCode,...JSON.parse(raw)};}});
   assert.equal(result.status,200);assert.equal(metricsReads,1);assert.equal(clubReads,1);assert.equal(pcReads,1);
   assert.equal(result.summary.revenue.todayTotal,4000);assert.equal(result.clubs[0].today_revenue,4000);assert.equal(result.summary.workstations.totalNetwork,2);
  } finally {cloud.client=originalClient;CloudDashboardService.prototype.dailyMetrics=originalMetrics;}
 });
}
for(const prefix of ['', 'SoftechCloudAdmin/']){
 test(prefix+'Tashkent calendar day and month boundaries agree with billing',async()=>{
  const {platformPeriod}=await import('../'+prefix+'src/services/financialTelemetry.js');
  const {CloudDashboardService}=await import('../'+prefix+'src/services/cloudDashboardService.js');
  const now=new Date('2026-11-30T19:00:00Z');
  assert.deepEqual(platformPeriod(7,now),{start:'2026-11-25',end:'2026-12-01',days:7});
  assert.deepEqual(platformPeriod(1,new Date(+now-1)),{start:'2026-11-30',end:'2026-11-30',days:1});
  const service=new CloudDashboardService({});
  service.rows=async table=>table==='clubs'?[{id:1,status:'ACTIVE',total_workstations:3,license_expires_at:'2099-01-01'}]:
   [new Date(+now-1),now].map((d,i)=>({id:i+1,club_id:1,created_at:d.toISOString(),amount:(i+1)*1000}));
  const {summary,clubs}=await service.billing(now);
  assert.equal(summary.currentMonthCollected,2000);
  assert.equal(summary.currentMonthPaymentsCount,1);
  assert.equal(clubs[0].lastPayment.amount,2000);
 });
 test(prefix+'overview batches PC counts, excludes disconnected sessions and separates sales from receipts',async()=>{
  const {default:handler}=await import('../'+prefix+'api/index.js');
  const {SupabaseCloudService:cloud}=await import('../'+prefix+'src/services/supabaseClient.js');
  const {CloudDashboardService}=await import('../'+prefix+'src/services/cloudDashboardService.js');
  const {signAccessToken}=await import('../'+prefix+'src/utils/jwt.js');
  const old=cloud.client,read=CloudDashboardService.prototype.dailyMetrics;
  const clubs=[1,2,3,4].map(id=>({id,recovery_health:{},status:'ACTIVE',occupied_pcs:'2',online_pcs:3,
   last_heartbeat_at:id===2?'2000-01-01':new Date().toISOString()}));
  let calls=0;
  cloud.client={from(table){
    if(table==='clubs')return {select(){return this;},order(){return Promise.resolve({data:clubs});}};
    assert.equal(table,'club_workstations_cache');
    return {select(){return this;},neq(k,v){assert.equal(k,'pc_number');assert.equal(v,'0');return this;},order(){return this;},
     range(offset){calls++;return {count:12,data:clubs.slice(offset/3,offset/3+2).flatMap(c=>Array(3).fill({club_id:c.id}))};}};
  }};
  CloudDashboardService.prototype.dailyMetrics=async()=>[
    {club_id:1,total_daily_revenue:12000,cash_receipts:32000,total_sessions_count:3},
    {club_id:2,total_daily_revenue:0,cash_receipts:0},
    {club_id:111,total_daily_revenue:999}
  ];
  try{
   let result;
   await handler({method:'GET',url:'/api/telemetry/summary',headers:{host:'test',authorization:'Bearer '+signAccessToken({id:1,sub:1,role:'superadmin'})}},
    {setHeader(){},end(raw){result=JSON.parse(raw);}});
   assert.equal(calls,2);
   assert.equal(result.summary.workstations.totalNetwork,12);
   assert.equal(result.summary.workstations.occupiedNow,6);
   assert.equal(result.summary.revenue.todayTotal,12000);
   assert.equal(result.summary.revenue.netReceipts,32000);
   assert.equal(result.summary.revenue.reportingClubs,2);
   assert.equal(result.clubs[1].today_revenue,0);
   assert.equal(result.clubs[2].today_revenue,null);
  }finally{cloud.client=old;CloudDashboardService.prototype.dailyMetrics=read;}
 });
}
