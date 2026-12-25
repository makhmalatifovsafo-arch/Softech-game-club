import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,publish} from './online-fixture.mjs';
import {playerBooking} from '../NetCafeServer/src/services/onlineBooking.js';
import {keyOf,roomNames,planFor,mapMarkup} from '../public/play/seat-plan.js';

test('cashier origin, nullable legacy grid and duplicate names survive real booking slots',t=>{
 const db=fixture(),now=Date.parse('2030-01-01T05:00:00Z');
 t.after(()=>db.close());publish(db,now);
 db.exec(`ALTER TABLE grid_layout ADD COLUMN x INTEGER;
 ALTER TABLE grid_layout ADD COLUMN y INTEGER;
 ALTER TABLE zones ADD COLUMN polygon_points TEXT;
 INSERT INTO zones(id,name,x,y,width,height) VALUES(11,'VIP',0,0,240,240),(12,'VIP',480,360,240,240),(13,'Staff',720,0,240,240);
 INSERT INTO grid_layout(computer_id,zone_id,x,y,grid_x,grid_y) VALUES(1,11,0,0,4,3),(2,12,NULL,NULL,4,3);`);
 const poly=[{x:0,y:0},{x:240,y:0},{x:240,y:120},{x:120,y:120},{x:120,y:240},{x:0,y:240}];
 db.prepare('UPDATE zones SET polygon_points=? WHERE id=11').run(JSON.stringify(poly));
 const slots=()=>playerBooking(db,'a'.repeat(64),{action:'slots',start:'2030-01-01T10:00:00Z',end:'2030-01-01T11:00:00Z'},{now,price:()=>15000});
 const {pcs,rooms}=slots();
 assert.deepEqual(pcs.map(p=>[p.roomId,p.x,p.y]),[[11,0,0],[12,480,360]]);
 assert.deepEqual(rooms.map(r=>r.id),[11,12]);
 assert.equal(planFor([pcs[0]],rooms).points.length,6);
 assert.equal(planFor([pcs[1]],rooms).seats.length,1);
 assert.equal(planFor(pcs,rooms),null);
 assert.deepEqual([...roomNames(pcs).values()],['VIP · №11','VIP · №12']);
 db.exec("UPDATE zones SET polygon_points='oops' WHERE id=11");
 assert.equal(planFor([pcs[0]],slots().rooms),null);
});
test('map highlights manually selected seats and disables occupied seats',()=>{
 const room={id:1,x:0,y:0,w:480,h:240};
 const pcs=[3,7,2].map((number,i)=>({id:'pc-'+number,number,roomId:1,free:i!==1,x:120*i,y:0}));
 const plan=()=>planFor(pcs,[room]);
 const html=mapMarkup(plan(),[pcs[0],pcs[2]],1,String);
 assert.equal(html.match(/aria-pressed="true"/g).length,2);
 assert.match(html,/data-id="pc-7"[^>]*disabled/);
 pcs[1].x=0;assert.equal(plan(),null);
 assert.equal(keyOf({room:'VIP'}),'old:VIP');
});
