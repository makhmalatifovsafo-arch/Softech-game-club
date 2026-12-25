// grid_layout stores the top-left corner, in the same units as .floor-desk.
export function cardSize(room,pc){
  const ps=['PS5','PLAYSTATION'].includes(room?.type)||/ps/i.test(pc?.name||'');
  return ps?{w:120,h:86}:{w:104,h:82};
}

export function inside(point,room){
  const {x,y}=point;
  if(!room.polygonPoints)return x>=room.x&&y>=room.y&&x<room.x+room.width&&y<room.y+room.height;
  let hit=false;const p=room.polygonPoints;
  for(let i=0,j=p.length-1;i<p.length;j=i++)if((p[i].y>y)!==(p[j].y>y)&&x<(p[j].x-p[i].x)*(y-p[i].y)/(p[j].y-p[i].y)+p[i].x)hit=!hit;
  return hit;
}

// Clip a wall to the open card rectangle. Checking corners alone misses
// a concave notch entering and leaving the same side of a card.
function cuts(a,b,x,y,w,h){
  let lo=0,hi=1;
  for(const [start,d,min,max] of [[a.x,b.x-a.x,x,x+w],[a.y,b.y-a.y,y,y+h]]){
    if(d===0){if(start<=min||start>=max)return false;continue;}
    const first=(min-start)/d,last=(max-start)/d;
    lo=Math.max(lo,Math.min(first,last));hi=Math.min(hi,Math.max(first,last));
    if(hi<=lo)return false;
  }
  return true;
}
export function fits(room,{x,y},size=cardSize(room)){
  const {w,h}=size;
  if(x<room.x||y<room.y||x+w>room.x+room.width||y+h>room.y+room.height)return false;
  const p=room.polygonPoints;
  if(!p)return true;
  return inside({x:x+w/2,y:y+h/2},room)&&!p.some((a,i)=>cuts(a,p[(i+1)%p.length],x,y,w,h));
}
export function overlaps(a,b){
  return a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y;
}
export function cardBox(pc,rooms){
  return {x:pc.x,y:pc.y,...cardSize(rooms.find(r=>r.id===pc.roomId),pc)};
}
export function roomForDesk(rooms,pc){
  const candidates=rooms.filter(r=>fits(r,pc,cardSize(r,pc)));
  return candidates.length===1?candidates[0]:null;
}
export function placementProblem(draft,pc){
  const room=draft.rooms.find(r=>r.id===pc.roomId);
  const box=cardBox(pc,draft.rooms);
  if(!room||!fits(room,pc,box))return 'PC kartasi to‘liq xona ichida bo‘lishi kerak.';
  const other=draft.computers.find(p=>p.id!==pc.id&&overlaps(box,cardBox(p,draft.rooms)));
  if(other)return (other.name||'Boshqa PC')+' bilan ustma-ust tushmoqda.';
  if(draft.rooms.some(r=>r.id!==room.id&&inside({x:box.x+box.w/2,y:box.y+box.h/2},r)))
    return 'PC markazi ikki xonaga tushmoqda. Xona chegaralarini tekshiring.';
  return '';
}

// Prefer aligned rows. Include wall starts for narrow wings of L/U-shaped rooms.
export function freePlaces(draft,room,{exclude=[],limit=500,pc}={}){
  if(!room||limit<1)return [];
  const size=cardSize(room,pc),{w,h}=size,places=[];
  const occupied=draft.computers.filter(p=>!exclude.includes(p.id)).map(p=>cardBox(p,draft.rooms));
  const others=draft.rooms.filter(r=>r.id!==room.id);
  const xs=[],ys=[];
  const maxX=room.x+room.width-w,maxY=room.y+room.height-h;
  if(maxX<room.x||maxY<room.y||room.width>10000||room.height>10000)return [];
  for(let x=room.x+Math.min(8,(room.width-w)/2);x<=maxX;x+=w+12)xs.push(x);
  for(let y=room.y+Math.min(36,room.height-h-4);y<=maxY;y+=h+12)ys.push(y);
  function scan(cols,rows){
    for(const y of rows)for(const x of cols){
      const box={x,y,w,h};
      if(!fits(room,box,size)||occupied.some(b=>overlaps(b,box)))continue;
      if(others.some(r=>inside({x:x+w/2,y:y+h/2},r)))continue;
      occupied.push(box);places.push({x,y});
      if(places.length>=limit)return;
    }
  }
  scan(xs,ys);
  if(places.length<limit && room.polygonPoints){
    const anchors=(key,length,base,max)=>[...new Set(room.polygonPoints.flatMap(p=>[p[key]+6,p[key],p[key]-length]).filter(v=>v>=base&&v<=max))];
    const x=anchors('x',w,room.x,maxX),y=anchors('y',h,room.y,maxY);
    scan(x,ys);if(places.length<limit)scan(xs,y);
    if(places.length<limit)scan(x,y);
  }
  return places;
}

export function labelPosition(room){
  if(!room.polygonPoints)return {x:room.x+12,y:room.y+24,width:room.width-24};
  const p=room.polygonPoints;
  // Find an interior horizontal run, not a centroid that can lie in a corridor.
  let best=null;
  for(let k=0;k<32;k++){
    const y=room.y+Math.min(room.height/2,18)+k*(room.height-24)/32;
    const xs=[];
    for(let i=0;i<p.length;i++){
      const a=p[i],b=p[(i+1)%p.length];
      if((a.y>y)!==(b.y>y))xs.push(a.x+(b.x-a.x)*(y-a.y)/(b.y-a.y));
    }
    xs.sort((a,b)=>a-b);
    for(let i=0;i+1<xs.length;i+=2){
      const width=xs[i+1]-xs[i]-20;
      if(!best||best.width<width)best={x:xs[i]+10,y:y+6,width};
    }
    if(best?.width>=100)break;
  }
  return best||{x:room.x,y:room.y,width:0};
}
