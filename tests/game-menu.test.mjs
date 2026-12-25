import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readMenu,saveMenu,normalizeMenu} from '../NetCafeServer/src/services/gameMenu.js';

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
