const CACHE='softech-club-mobile-v25';
const ASSETS=['/mobile/','/mobile/index.html','/mobile/style.css','/mobile/app.js','/mobile/live.js','/mobile/release-presentation.js','/mobile/release-notes.js','/mobile/release-presentation-data.js','/mobile/operator-tools.js','/mobile/manager-tools.js','/mobile/report-view.js','/mobile/power-confirm.js','/mobile/crypto.js','/mobile/computer-state.js','/mobile/manifest.webmanifest','/mobile/icon.svg','/mobile/icon-180.png','/mobile/icon-192.png','/mobile/icon-512.png'];
ASSETS.push('/mobile/booking-moves.js','/mobile/checkout-view.js','/mobile/booking-tools.js','/mobile/booking-time.js','/mobile/booking-money-view.js');
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)));self.skipWaiting();});
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('softech-club-mobile-')&&k!==CACHE)await caches.delete(k);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(url.origin!==self.location.origin)return;
 if(url.pathname.startsWith('/api/')){
  event.respondWith(fetch(request).catch(()=>new Response(JSON.stringify({error:'Internet yo‘q. Buyruqlar oflaynda yuborilmaydi.'}),{status:503,headers:{'Content-Type':'application/json'}})));
  return;
 }
 if(request.method!=='GET'||!url.pathname.startsWith('/mobile/'))return;
 event.respondWith((async()=>{
  const cache=await caches.open(CACHE).catch(()=>null);
  const asset=ASSETS.includes(url.pathname)&&!url.search&&request.mode!=='navigate';
  if(asset&&cache){
   const cached=await cache.match(request);
   if(cached)return cached;
  }
  try{
   const response=await fetch(request);
   if(asset&&response.ok&&cache)await cache.put(request,response.clone()).catch(()=>{});
   return response;
  }catch{
   return (request.mode==='navigate'&&cache&&await cache.match('/mobile/index.html'))||new Response('Oflayn',{status:503});
  }
 })());
});
