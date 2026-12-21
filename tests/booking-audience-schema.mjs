import fs from 'node:fs';
import assert from 'node:assert/strict';
import {PGlite} from '../.tools/postgres-test/node_modules/@electric-sql/pglite/dist/index.js';
const db=new PGlite();
const names=fs.readFileSync('migrations/20261225_booking_usernames.sql','utf8');
const sql=fs.readFileSync('migrations/20261224_booking_audience.sql','utf8');
try{
 await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
 await db.exec(`CREATE TABLE clubs(id bigint primary key,name text,status text,license_expires_at timestamptz);
 CREATE TABLE mobile_agents(club_id bigint,public_key jsonb,last_seen timestamptz);
 INSERT INTO clubs VALUES (1,'Arena','ACTIVE','2099-01-01'),(2,'Second','BLOCKED','2099-01-01');
 INSERT INTO mobile_agents VALUES(1,'{"onlineBooking":true}',to_timestamp(0.020));
 GRANT SELECT ON clubs,mobile_agents TO service_role;`);
 await db.exec(sql);await db.exec(sql);
 await db.exec('set role service_role;');
 await db.exec("select softech_booking_visit('a',10,0,null,null);select softech_booking_visit('a',20,1,1,'aa');select softech_booking_visit('a',15,1,2,'ab');select softech_booking_visit('b',16,1,1,'bb');select softech_booking_roles(1,'{\"aa\":\"administrator\"}');select softech_booking_roles(2,'{\"ab\":\"club_owner\"}');");
 await db.exec('reset role');await db.exec(names);await db.exec(names);await db.exec('set role service_role');
 const people=async(offset=0)=>(await db.query('select * from softech_booking_people($1)',[offset])).rows;
 assert.equal((await people())[0].observed,false);
 await db.exec("select softech_booking_named_visit('a',20,1,1,'aa','Alice');select softech_booking_named_visit('a',18,0,null,null,'OldName');");
 assert.deepEqual((await people())[0],{username:'Alice',observed:true,opened:1,role_rank:2});
 assert.equal((await people(1)).length,1);
 const dashboard=async()=> (await db.query('SELECT softech_booking_dashboard(24,0) AS val')).rows[0].val;
 const snapshot=await dashboard();
 assert.deepEqual([snapshot.licensed,snapshot.accepting,snapshot.linked,snapshot.day_clubs,snapshot.all_clubs],[1,1,2,1,2]);
 assert.equal(snapshot.clubs[0].staff[0].username,'Alice');
 assert.equal(snapshot.counts.total,2);
 await db.exec("select softech_booking_named_visit('a',21,1,1,'aa',null);");
 assert.equal((await people())[0].username,null);
 assert.equal((await people())[0].observed,true);
 const stats=async()=> (await db.query('select softech_booking_stats(19,12) as val')).rows[0].val;
 assert.deepEqual(await stats(),{total:2,starts:1,mini:2,admins:0,owners:1,today:1,active:2,fresh:1,customers:1,start_only:0});
 await db.exec("select softech_booking_roles(2,'{}');");
 assert.equal((await stats()).admins,1);
 await db.exec("select softech_booking_roles(1,'{}');");
 assert.equal((await stats()).customers,2);
 for(const role of ['anon','authenticated']){
   await db.exec('set role '+role);
   await assert.rejects(stats,/permission denied/);
   await assert.rejects(()=>people(),/permission denied/);
   await assert.rejects(dashboard,/permission denied/);
   await assert.rejects(()=>db.exec("select softech_booking_named_visit('c',20,0,null,null,'Alias')"),/permission denied/);
   await assert.rejects(()=>db.exec('select * from booking_audience'),/permission denied/);
   await assert.rejects(()=>db.exec("select softech_booking_roles(1,'{}')"),/permission denied/);
 }
 console.log('OK PostgreSQL migration twice, roles, totals, time windows, revocation, restricted execution');
} catch(e){console.error(e.message);process.exitCode=1;}finally{await db.close();}
