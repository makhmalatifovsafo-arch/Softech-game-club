(()=>{
 const box=document.createElement('aside');
 box.setAttribute('aria-live','polite');
 box.style.cssText='position:fixed;bottom:20px;right:22px;z-index:9800;max-height:45vh;overflow:auto';
 document.body.append(box);
 let version=0,session;
 const api='/api/desk-assistance';
 async function refresh(id){
   const token=typeof authToken==='string'?authToken:'',current=++version;
   if(session!==token){box.replaceChildren();session=token;}
   if(!token)return;
   try{
     const response=await fetch(api,{cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
       ...(id?{method:'POST',body:JSON.stringify({id})}:{})});
     const result=await response.json();
     if(current!==version||authToken!==token)return;
     box.replaceChildren();
     if(!response.ok){if(id)showToast('Chaqiruv tugagan yoki qabul qilingan.');return;}
     for(const item of result.calls){
       const row=document.createElement('div'),action=document.createElement('button');
       row.style.cssText='border:1px solid #87aa32;border-radius:14px;padding:14px 16px;color:#fff;background:#141B23;margin:6px 0';
       row.textContent='PC-'+String(item.pc).padStart(2,'0')+' · Admin chaqirildi';
       action.textContent='Qabul qildim';
       action.style.cssText='background:#C8FF31;color:#101410;cursor:pointer;border-radius:8px;margin-left:16px;padding:8px;font-weight:700';
       action.onclick=()=>{action.disabled=true;refresh(item.id).finally(()=>action.disabled=false);};
       row.append(action);box.append(row);
     }
   }catch{if(id)showToast('Kassa bilan aloqani tekshiring.');}
 }
 window.refreshDeskAssistance=()=>refresh();
 setInterval(()=>{if(!document.hidden||box.childElementCount)refresh();},30000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
 refresh();
})();
