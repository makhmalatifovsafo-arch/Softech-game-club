import test from 'node:test';
import assert from 'node:assert/strict';
import {addComputers,arrangeRoom,placeInRoom} from '../NetCafeServer/public/club-setup-model.js';
import {fits,inside,placementProblem,freePlaces} from '../NetCafeServer/public/desk-layout.js';
import {translate,label} from '../NetCafeServer/public/floor-geometry.js';
import {emptySetupDraft,evaluateSetupDraft} from '../NetCafeServer/src/services/clubSetup.js';

const room={id:'a',type:'STANDARD',name:'Oddiy zal',x:10,y:10,width:800,height:600,
  polygonPoints:[[10,10],[810,10],[810,220],[180,220],[180,610],[10,610]].map(([x,y])=>({x,y}))};
const sample=()=>({...emptySetupDraft(),rooms:[structuredClone(room)]});
const codes=d=>evaluateSetupDraft(d,{maxComputers:100}).issues.map(i=>i.code);
test('full cashier rectangles fit the elbow, never the missing corner; overflow is atomic',()=>{
  const d=sample(),n=freePlaces(d,room).length;
  assert.ok(n>=15);
  assert.throws(()=>addComputers(d,'a',n+1),/bo‘sh joy/);
  assert.equal(d.computers.length,0);
  addComputers(d,'a',n);
  assert.ok(d.computers.some(c=>c.y>220));
  for(const c of d.computers)assert.equal(placementProblem(d,c),'');
  assert.ok(!codes(d).includes('PC_POSITION'));
  const before=structuredClone(d);
  assert.throws(()=>addComputers(d,'a',1));assert.deepEqual(d,before);
  assert.equal(fits(room,{x:100,y:180}),false);
  assert.equal(fits(room,{x:400,y:300}),false);
});
test('wall notch passing between four interior corners still blocks a card',()=>{
  const r={...room,polygonPoints:[[10,10],[810,10],[810,610],[140,610],[140,120],[130,120],[130,610],[10,610]].map(([x,y])=>({x,y}))};
  for(const x of [80,184])for(const y of [80,162])assert.ok(inside({x,y},r));
  assert.equal(fits(r,{x:80,y:80}),false);
});
test('server blocks invalid boundaries, stale bounds, overlapping desks and ambiguous tariffs',()=>{
  const d=sample();const [a,b]=addComputers(d,'a',2);
  Object.assign(b,{x:a.x,y:a.y});
  assert.ok(codes(d).includes('PC_POSITION'));
  arrangeRoom(d,'a');assert.ok(!codes(d).includes('PC_POSITION'));
  d.rooms.push({...room,id:'b',type:'VIP'});assert.ok(codes(d).includes('PC_POSITION'));
  d.rooms.pop();d.rooms[0].width+=10;assert.ok(codes(d).includes('ROOM_BOUNDS'));
  d.rooms[0].polygonPoints=[{x:0,y:0},{x:300,y:300},{x:0,y:300},{x:300,y:0}];
  assert.ok(codes(d).includes('ROOM_SHAPE'));
});
test('rearranging one room preserves IP, MAC, IDs and prices; moving into a full room leaves PC intact',()=>{
  const d=sample();d.rooms.push({id:'b',type:'VIP',x:850,y:10,width:120,height:120,name:'VIP'});
  const [a,b]=addComputers(d,'a',2);const [vip]=addComputers(d,'b',1);
  Object.assign(a,{x:b.x,y:b.y,ip:'192.168.1.2',mac:'02:00:00:00:00:02'});
  d.tariffs=[{id:'t',roomId:'a',price_per_hour:12000}];
  const before=structuredClone(d);
  assert.throws(()=>placeInRoom(d,a,'b'));assert.deepEqual(d,before);
  arrangeRoom(d,'a');assert.equal(placementProblem(d,a),'');
  assert.deepEqual({...a,x:b.x,y:b.y},before.computers[0]);
  assert.deepEqual(vip,before.computers[2]);assert.deepEqual(d.tariffs,before.tariffs);
});
test('cashier label is inside a concave room and drag moves the shape as a whole at map boundaries',()=>{
  const pos=label(room.polygonPoints);assert.ok(inside(pos,room));
  const moved=translate(room.polygonPoints,3000,-40);
  assert.equal(moved.bounds.width,800);assert.equal(moved.bounds.height,600);
  assert.equal(moved.bounds.x,1000);assert.equal(moved.bounds.y,0);
  assert.deepEqual(moved.points,room.polygonPoints.map(p=>({x:p.x+moved.dx,y:p.y+moved.dy})));
});
