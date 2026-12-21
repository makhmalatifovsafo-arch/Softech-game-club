import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { writeDurableJson } from './durableJson.js';

const SALT=process.env.SOFTECH_HWID_SALT || 'SOFTECH_CRYPTO_SYSTEM_SALT_2026_SECURE_HWID_BINDING';
const ROOT=fileURLToPath(new URL('../../',import.meta.url));
const windows=process.platform==='win32';
const system32=path.join(process.env.SystemRoot || 'C:\\Windows','System32');
const ZERO='00:00:00:00:00:00';
const file=root=>path.join(root,'data','machine-binding.json');
const backup=root=>file(root)+'.last-good';
const digest=value=>crypto.createHmac('sha256',SALT).update(value).digest('hex');
const fingerprint=value=>'HWID-'+digest(value).slice(0,16).toUpperCase().match(/.{4}/g).join('-');
const validId=value=>typeof value==='string' && /^HWID(?:-[0-9A-F]{4}){4}$/.test(value);
const run=(program,args,timeout=3000)=>execFileSync(path.join(system32,program),args,
  {encoding:'utf8',windowsHide:true,timeout,stdio:['ignore','pipe','ignore']}).trim();

function cpuModel(){
  return (os.cpus()[0]?.model || '').replace(/[^A-Z0-9]/gi,'').toUpperCase();
}

// The Windows installation and processor model stay the same when an adapter
// is disabled, replaced, randomized or not yet initialized at service startup.
export function machineKey(){
  try {
    const id=windows
      ? run('reg.exe',['query','HKLM\\SOFTWARE\\Microsoft\\Cryptography','/v','MachineGuid','/reg:64'])
          .match(/MachineGuid\s+REG_SZ\s+([a-f0-9-]+)/i)?.[1]
      : fs.readFileSync('/etc/machine-id','utf8').trim();
    const guid=id?.replaceAll('-','').toUpperCase(),model=cpuModel();
    if(/^[0-9A-F]{32}$/.test(guid) && !/^(0{32}|F{32})$/.test(guid) && model)
      return digest('installation-v2|'+guid+'|'+model);
  } catch {}
  return null;
}

function mac(value){
  const hex=String(value||'').trim().toUpperCase().replace(/[:-]/g,'');
  if(!/^[0-9A-F]{12}$/.test(hex) || /^(0{12}|F{12})$/.test(hex))return null;
  return hex.match(/../g).join(':');
}

// LocalService can see fewer WMI classes than the installer. Native interfaces
// include unplugged adapters. Keep that result even when the CIM query times out.
const powershell='WindowsPowerShell\\v1.0\\powershell.exe';
const argumentsFor=command=>['-NoProfile','-NonInteractive','-Command',command];
// v1.3.22 filtered the Windows alias only. For example, "vEthernet (Default
// Switch)" was eligible even though its driver is called "Hyper-V Virtual
// Ethernet Adapter". Apply the same rule to active and disconnected adapters.
const eligibleAlias=name=>typeof name==='string' && name.length>0 &&
  !/virtual|vmware|vbox|tap|hyper-v|wsl|pseudo|loopback/i.test(name);
const adapters=argumentsFor([
  '$cards=@([Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()',
  '| Where-Object { $_.NetworkInterfaceType -in @("Ethernet","Wireless80211","GigabitEthernet","FastEthernetT") -and $_.Description -notmatch "filter|packet scheduler" }',
  '| ForEach-Object { @{name=$_.Name;address=$_.GetPhysicalAddress().ToString()} })',
  '; @{cards=$cards} | ConvertTo-Json -Compress'
].join(' '));
// Isolate the old WMI provider from slow NetAdapter/CIM enumeration. A timeout
// in either process must not discard the other provider's result.
const wmi=argumentsFor([
  '$ErrorActionPreference="SilentlyContinue"',
  '$board=(Get-WmiObject Win32_ComputerSystemProduct | Select-Object -First 1).UUID',
  '$cpu=(Get-WmiObject Win32_Processor | Select-Object -First 1).ProcessorId',
  '@{board=$board;cpu=$cpu} | ConvertTo-Json -Compress'
].join(';'));
const inventory=argumentsFor([
  '$ErrorActionPreference="SilentlyContinue"',
  '$board=(Get-CimInstance Win32_ComputerSystemProduct | Select-Object -First 1).UUID',
  '$cpu=(Get-CimInstance Win32_Processor | Select-Object -First 1).ProcessorId',
  '$cards=@(Get-CimInstance Win32_NetworkAdapter -Filter "PhysicalAdapter=True" | ForEach-Object { $_.MACAddress })',
  'if(Get-Command Get-NetAdapter -ErrorAction SilentlyContinue){$cards+=@(Get-NetAdapter -Physical -IncludeHidden | ForEach-Object { $_.PermanentAddress; $_.MacAddress })}',
  '@{board=$board;cpu=$cpu;cards=$cards} | ConvertTo-Json -Compress'
].join(';'));
function parseInventory(raw){
  try{return JSON.parse(raw.trim())||{};}catch{return {};}
}
function queryWindows(args,timeout){
  if(!windows)return {};
  try{return parseInventory(run(powershell,args,timeout));}catch{return {};}
}
async function queryWindowsAsync(args,timeout){
  if(!windows)return {};
  try{
    const {stdout}=await promisify(execFile)(path.join(system32,powershell),args,
      {encoding:'utf8',windowsHide:true,timeout});
    return parseInventory(stdout);
  }catch{return {};}
}

// Only needed once for an existing, signed v1 license. Read the actual local
// hardware, including disconnected physical NICs. No network requests.
export function legacyHardware(native=queryWindows(adapters,3000),firmware=queryWindows(inventory,6000)){
  const addresses=new Set();
  try {
    for(const [name,rows] of Object.entries(os.networkInterfaces())){
      if(!eligibleAlias(name))continue;
      for(const row of rows||[])if(!row.internal && mac(row.mac))addresses.add(mac(row.mac));
    }
  }catch{}
  const noActiveAdapter=!addresses.size;
  for(const row of [].concat(native.cards||[])){
    if(eligibleAlias(row?.name) && mac(row.address))addresses.add(mac(row.address));
  }
  for(const value of [].concat(firmware.cards||[]))if(mac(value))addresses.add(mac(value));
  return {board:firmware.board?.trim().toUpperCase(),cpu:firmware.cpu?.trim().toUpperCase(),
    host:os.hostname().toUpperCase(),model:cpuModel().slice(0,16),addresses:[...addresses],noActiveAdapter};
}

export function matchesLegacy(expected,{board,cpu,host,model,addresses,noActiveAdapter}){
  if(!validId(expected))return false;
  // Older releases independently fell back to hostname and CPU model when
  // either WMI call failed. Compare only locally reproducible combinations.
  const boards=['FALLBACK-MB-'+host];
  const cpus=['CPU-'+(model || 'UNKNOWNCPU')];
  const hasBoard=board && /^[0-9A-F-]{32,36}$/.test(board) && !/^(0+|F+)$/.test(board.replaceAll('-',''));
  if(hasBoard)boards.push(board);
  if(cpu && /^[0-9A-F]{4,}$/.test(cpu))cpus.push(cpu);
  const cards=addresses.map(mac).filter(Boolean);
  if(noActiveAdapter || hasBoard)cards.push(ZERO);
  for(const mb of boards)for(const processor of cpus)for(const card of cards){
    if(card===ZERO && !noActiveAdapter && mb!==board)continue;
    if(fingerprint('MB='+mb+'|CPU='+processor+'|MAC='+card)===expected)return true;
  }
  return false;
}

const proof=(key,clubId,hwid)=>digest(JSON.stringify(['binding-v2',key,clubId,hwid]));

// A binding only preserves the cloud identifier. It never authorizes a
// session. Normal and emergency startup still verify the actual signed grant.
export class HwidService {
  static readMachineKey=machineKey;
  static readLegacyHardware=legacyHardware;
  static async readLegacyHardwareAsync(){
    const [native,firmware]=await Promise.all([
      queryWindowsAsync(adapters,5000),queryWindowsAsync(inventory,8500)
    ]);
    if(windows&&(!firmware.board||!firmware.cpu)){
      const alternate=await queryWindowsAsync(wmi,5500);
      firmware.board ||= alternate.board;
      firmware.cpu ||= alternate.cpu;
    }
    return legacyHardware(native,firmware);
  }
  static _key=null;
  static _identity=null;
  static getKey(){return this._key??=this.readMachineKey();}

  static hasBinding(root=ROOT){
    return fs.existsSync(file(root)) || fs.existsSync(backup(root));
  }

  static savedIdentity(root=ROOT){
    const key=this.getKey();
    if(!key)return null;
    for(const filename of [file(root),backup(root)]){
      if(!fs.existsSync(filename))continue;
      let entry;
      try{entry=JSON.parse(fs.readFileSync(filename,'utf8'));}catch{continue;}
      if(entry?.version!==2 || !Number.isSafeInteger(entry.clubId) || entry.clubId<1 ||
         !validId(entry.hwid) || typeof entry.proof!=='string')continue;
      // A complete record belonging to a different machine must not fall
      // through to legacy MAC matching or another local identity.
      return entry.proof===proof(key,entry.clubId,entry.hwid) ? entry : null;
    }
    return null;
  }

  static getHardwareFingerprint(){
    if(this._identity)return this._identity;
    const key=this.getKey();
    if(!key)return 'HWID-UNAVAILABLE';
    if(this.hasBinding()){
      const known=this.savedIdentity();
      if(!known)return 'HWID-UNAVAILABLE';
      return this._identity=known.hwid;
    }
    return this._identity=fingerprint('HWID-v2|'+key);
  }

  static matchesLicense(payload,root=ROOT,hardware){
    const expected=payload?.hardwareFingerprint;
    if(!expected || expected==='HWID-UNAVAILABLE')return false;
    const current=this.getHardwareFingerprint();
    if(this.hasBinding(root)){
      const known=this.savedIdentity(root);
      return known?.clubId===Number(payload.clubId) && known.hwid===expected &&
        (path.resolve(root)!==path.resolve(ROOT) || current===expected);
    }
    if(current===expected)return true;
    if(!validId(expected) || !this.getKey())return false;
    const inventory=hardware??this.readLegacyHardware();
    this.observation={board:!!inventory.board,cpu:!!inventory.cpu,adapters:inventory.addresses.length};
    return matchesLegacy(expected,inventory);
  }

  static deviceReport(){
    if(!this.getKey())return {reason:'WINDOWS_ID'};
    if(this.hasBinding())return {reason:this.savedIdentity()?'CLUB_CONFLICT':'BINDING_INVALID'};
    const info=this.observation;
    if(!info)return {reason:'CHECKING'};
    return {...info,reason:!info.adapters?'NO_ADAPTER':!info.board||!info.cpu?'INCOMPLETE_WMI':'LEGACY_MISMATCH'};
  }

  static async retryHardware(){
    if(!this.getKey())return;
    if(this.hasBinding()){
      // Discard the provisional ID. Only a valid binding for this Windows
      // installation can now supply an ID. A conflicting one stays blocked.
      this._identity=null;
      return;
    }
    return this.readLegacyHardwareAsync();
  }

  // A locally matched installation row may select the ID for a cloud
  // lookup, but cannot supply license terms or grant offline access.
  static selectExisting(payload,hardware){
    if(!this.matchesLicense(payload,ROOT,hardware))return false;
    this._identity=payload.hardwareFingerprint;
    return true;
  }

  // Called after signature, expiry, clock, lock and tenant checks. Save the
  // original cloud ID, not raw Windows identifiers, MACs or a new license.
  static rememberVerified(payload,root=ROOT){
    const hwid=payload.hardwareFingerprint,clubId=Number(payload.clubId);
    if(!validId(hwid) || !Number.isSafeInteger(clubId) || clubId<1)return;
    const key=this.getKey();
    if(!key)return;
    this._identity=hwid;
    if(this._persisted===hwid+':'+clubId && fs.existsSync(file(root)) && fs.existsSync(backup(root)))return;
    fs.mkdirSync(path.join(root,'data'),{recursive:true});
    const entry={version:2,clubId,hwid,proof:proof(key,clubId,hwid)};
    writeDurableJson(file(root),entry);
    writeDurableJson(backup(root),entry);
    this._persisted=hwid+':'+clubId;
  }

  static verifyHardwareFingerprint(expected){
    return typeof expected==='string' && expected.trim().toUpperCase()!=='HWID-UNAVAILABLE' &&
      this.getHardwareFingerprint()===expected.trim().toUpperCase();
  }
}
