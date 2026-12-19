// Loaded before authentication runs. A failed status request does not expose
// the cashier underneath an unverified first-run state.
(() => {
  window.softechSetupReady=false;
  let root,timer,epoch=0,attempts=0;
  const reasons={
    LICENSE_EXPIRED:'Litsenziya muddati tugagan. Superadmin obunani uzaytirishi kerak.',
    REMOTE_BLOCKED:'Klub superadmin tomonidan bloklangan.',LOCKED_BY_ADMIN:'Klub superadmin tomonidan bloklangan.',
    PENDING_ACTIVATION:'Litsenziya hali tasdiqlanmagan.',CONFIG_ERROR:'Server sozlamalarida xatolik.',
    SUBSCRIPTION_EXPIRED:'Lokal obuna faol emas yoki eskirgan. Bulut bilan sinxronlang.',
    OFFLINE_LEASE_EXPIRED:'Bulut bilan aloqa muddati tugagan. Internetni tekshiring.',
    HWID_MISMATCH:'Avvalgi qurilma tasdiqlanmadi. Tarmoq adapterini tekshiring.',DEVICE_CHECK:'Windows qurilma ma’lumotlari kutilmoqda.',LICENSE_RECOVERY:'Avvalgi klub litsenziyasi tiklanmoqda.',INVALID_SIGNATURE:'Litsenziya imzosi yaroqsiz.'
  };
  async function action(button,path,method,retry){
    const token=localStorage.getItem('softech_token'),id=epoch;
    button.disabled=true;
    const status=root.querySelector('[role=status]');
    status.textContent='Tekshirilmoqda…';
    try{
      const res=await fetch(path,{method,cache:'no-store',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(35000)});
      const data=await res.json();
      if(id!==epoch)return;
      if(!res.ok)throw Error(data.error||'Server javob bermadi.');
      if(path.includes('refresh')){
        if(data.activationError)throw Error(navigator.onLine===false?'Internet aloqasi yo‘q.':'Bulutdan tasdiq olinmadi. Internet va server sozlamalarini tekshiring.');
        return retry();
      }
      status.textContent=data.message || data.issues?.join('. ') || 'Kassa tayyor. Qayta tekshiring.';
    }catch(error){status.textContent=error.name==='TimeoutError'?'Server javob bermayapti.':error.message;}
    finally{button.disabled=false;}
  }
  function hide(){root?.remove();root=null;clearTimeout(timer);}
  function show(message,retry){
    if(!root){root=document.createElement('div');root.id='setupGate';root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');
      root.style.cssText='position:fixed;inset:0;z-index:99990;background:#090d0a;color:#eaf2e0;display:grid;place-items:center;padding:24px;font-family:Segoe UI,sans-serif';
      root.innerHTML='<section style="max-width:560px;text-align:center"><img src="/brand-icon.svg" alt="Softech" width="64" height="64"><h1 style="font-size:30px">Klubni tayyorlash</h1><p role="status" style="line-height:1.7;color:#b7c6ad"></p><button type="button" style="padding:14px;background:#c8ff31;color:#111;border:0;border-radius:8px;margin:12px">Qayta tekshirish</button><button type="button" style="padding:14px;background:#233020;color:#fff;border:0;border-radius:8px">Hisobdan chiqish</button><p><a href="https://t.me/softech_support" target="_blank" rel="noopener noreferrer" style="color:#c8ff31">Texnik yordam · @softech_support</a></p></section>';
      const section=root.querySelector('section');
      section.style.cssText+=';max-height:90vh;overflow:auto';
      for(const [label,path,method] of [['Sinxronlash','/api/license/status?refresh=1','GET'],
        ['Diagnostika','/api/setup/diagnostics','GET'],['Tiklash so‘rovini yuborish','/api/setup/diagnostics','POST']]){
        const button=document.createElement('button');button.type='button';button.textContent=label;
        button.style.cssText='padding:13px;margin:5px;border:1px solid #43543b;border-radius:9px;color:#eaf2e0;background:#1c2919';
        button.onclick=()=>action(button,path,method,root.querySelector('button').onclick);
        section.append(button);
      }
      document.body.append(root);
      root.onkeydown=event=>{
        if(event.key!=='Tab')return;
        const items=[...root.querySelectorAll('button,a[href]')],first=items[0],last=items.at(-1);
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
      };
      root.querySelector('button').focus();
      root.querySelectorAll('button')[1].onclick=()=>{epoch++;hide();localStorage.removeItem('softech_token');location.reload();};}
    root.querySelector('[role=status]').textContent=message;root.querySelector('button').onclick=retry;
  }
  async function check(token,user){
    const id=++epoch;clearTimeout(timer);window.softechSetupReady=false;
    if(!['club_owner','administrator'].includes(user?.role)){hide();window.softechSetupReady=true;return true;}
    const retry=()=>check(token,user).then(ready=>{if(ready)location.reload();});
    show('Klubning tayyorligi tekshirilmoqda…',retry);
    try{
      const response=await fetch('/api/setup/status',{headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(8000)});
      const state=await response.json().catch(()=>({}));
      if(!response.ok)throw Object.assign(Error(reasons[state.code] || (response.status===401?'Kirish muddati tugagan. Qayta kiring.':
        response.status>=500?'Server yoki lokal bazani tekshirib bo‘lmadi. Diagnostikani oching.':
        state.error||'Foydalanuvchi vakolati yetarli emas.')),{temporary:response.status>=500&&!reasons[state.code]});
      if(id!==epoch||localStorage.getItem('softech_token')!==token)return false;
      if(state.required===false){attempts=0;hide();window.softechSetupStatus=state;window.softechSetupReady=true;return true;}
      if(state.required!==true)throw Error('Klub tayyorligini aniqlab bo‘lmadi.');
      if(user.role==='club_owner'){location.replace('/club-setup.html');return false;}
      show('Menejer klubni sozlamoqda. Xonalar, tariflar va clientlar tayyor bo‘lgach kassa avtomatik ochiladi.',retry);
    }catch(error){
      if(id!==epoch||localStorage.getItem('softech_token')!==token)return false;
      const transport=error.name==='TimeoutError'||error.name==='TypeError'||error.name==='AbortError';
      const message=transport?'Lokal server javob bermayapti.':error.message;
      const again=(transport||error.temporary)&&attempts<6;
      show(message+(again?' 5 soniyadan keyin avtomatik qayta tekshiriladi.':''),retry);
      if(!again)return false;
    }
    if(++attempts<=6)timer=setTimeout(retry,5000);return false;
  }
  window.SoftechSetupGate={check};
  window.addEventListener('storage',event=>{if(event.key==='softech_token'){epoch++;hide();window.softechSetupReady=false;location.reload();}});
})();
