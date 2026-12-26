import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readMenu,saveMenu,normalizeMenu,playerInventory,playerMenu,shellStartIssue} from '../NetCafeServer/src/services/gameMenu.js';

test('manager menu defaults off and does not alter tariffs, another tenant or a later edit',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE club_settings(club_id INTEGER PRIMARY KEY, game_menu TEXT, vip_custom_price INTEGER, updated_at TEXT);INSERT INTO club_settings VALUES(22,NULL,27000,NULL)");
  const off={enabled:false,folders:[],revision:0};
  assert.deepEqual(readMenu(db,22),off);
  const input={enabled:true,folders:['D:\\ClubGames','d:\\clubgames\\'],revision:0};
  assert.equal(saveMenu(db,22,input).status,200);
  const current=readMenu(db,22);
  assert.deepEqual(current,{enabled:true,folders:['D:\\ClubGames'],revision:1});
  assert.deepEqual(readMenu(db,23),off);
  assert.equal(saveMenu(db,22,input).status,409);
  assert.equal(saveMenu(db,22,current).menu.revision,2);
  assert.equal(saveMenu(db,22,{...off,revision:2}).menu.enabled,false);
  assert.equal(db.prepare('SELECT vip_custom_price FROM club_settings WHERE club_id=22').get().vip_custom_price,27000);
  db.exec("UPDATE club_settings SET game_menu='{'");
  assert.deepEqual(readMenu(db,22),off);
 }finally{db.close();}
});
test('manager accepts game folders only',()=>{
 for(const folder of ['C:\\','C:\\Windows\\System32','C:\\ProgramData','Z:\\abc\\..\\Windows','foo','C:\\test.exe','C:\\play.cmd','\\\\host\\games','D:\\a|b','C:\\Users\\guest','D:\\A\\..','E:\\temp:ads','C:\\a\nb',null]){
   assert.equal(normalizeMenu({enabled:true,folders:[folder]}),null,String(folder));
 }
 assert.equal(normalizeMenu({enabled:1,folders:[]}),null);
 assert.equal(normalizeMenu({enabled:true,folders:Array(9).fill('C:\\Games')}),null);
});

test('Shell status is club scoped, offline and unsupported PCs never get the old game overlay',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE computers(id,pc_number,club_id); INSERT INTO computers VALUES (1,0,22),(2,1,22),(3,2,22),(4,5,23),(5,6,22)');
  const players=playerInventory(db,22,[{pcId:2,playerShell:'ready'},{pcId:3,playerShell:'other'},{pcId:4,playerShell:'ready'}]);
  assert.deepEqual(players,[{pc:1,state:'ready'},{pc:2,state:'legacy'},{pc:6,state:'offline'}]);
  const menu={enabled:true,revision:3,folders:['D:\\Games']};
  for(const state of [undefined,'setup','legacy','account'])assert.deepEqual(playerMenu(menu,state),{enabled:false,revision:3,folders:[]});
  assert.equal(playerMenu(menu,'ready'),menu);
  assert.equal(shellStartIssue('ready',true),null);
  assert.equal(shellStartIssue('desktop',false),null);
  assert.ok(shellStartIssue('desktop',true));
  assert.ok(shellStartIssue('service',false));
  assert.ok(shellStartIssue('service',true));
 }finally{db.close();}
});
