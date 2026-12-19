import fs from 'node:fs';
import assert from 'node:assert/strict';
import {PGlite} from '../.tools/postgres-test/node_modules/@electric-sql/pglite/dist/index.js';
const db=new PGlite();
const sql=fs.readFileSync('migrations/20261224_booking_audience.sql','utf8');
try{
 await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
 await db.exec(sql);await db.exec(sql);
 await db.exec('set role service_role;');
 await db.exec("select softech_booking_visit('a',10,0,null,null);select softech_booking_visit('a',20,1,1,'aa');select softech_booking_visit('a',15,1,2,'ab');select softech_booking_visit('b',16,1,1,'bb');select softech_booking_roles(1,'{\"aa\":\"administrator\"}');select softech_booking_roles(2,'{\"ab\":\"club_owner\"}');");
 const stats=async()=> (await db.query('select softech_booking_stats(19,12) as val')).rows[0].val;
 assert.deepEqual(await stats(),{total:2,starts:1,mini:2,admins:0,owners:1,today:1,active:2,fresh:1,customers:1,start_only:0});
 await db.exec("select softech_booking_roles(2,'{}');");
 assert.equal((await stats()).admins,1);
 await db.exec("select softech_booking_roles(1,'{}');");
 assert.equal((await stats()).customers,2);
 for(const role of ['anon','authenticated']){
   await db.exec('set role '+role);
   await assert.rejects(stats,/permission denied/);
   await assert.rejects(()=>db.exec('select * from booking_audience'),/permission denied/);
   await assert.rejects(()=>db.exec("select softech_booking_roles(1,'{}')"),/permission denied/);
 }
 console.log('OK PostgreSQL migration twice, roles, totals, time windows, revocation, restricted execution');
} catch(e){console.error(e.message);process.exitCode=1;}finally{await db.close();}
