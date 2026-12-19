import {createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign} from 'node:crypto';
import {createSocket} from 'node:dgram';
import {networkInterfaces} from 'node:os';
import {isIPv4} from 'node:net';

import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

// Normal and emergency cashiers must have the same identity even if SQLite
// is unavailable. A missing/corrupt key cannot replace an existing client pin.
const data=fileURLToPath(new URL('../../data/',import.meta.url));
const file=fileURLToPath(new URL('../../data/desk-recovery.pem',import.meta.url));
let cached;
function cashier() {
  if(cached)return cached;
  fs.mkdirSync(data,{recursive:true});
  if (!fs.existsSync(file)) {
    const {privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
    try {
      fs.writeFileSync(file,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600,flag:'wx',flush:true});
    }catch(error){if(error.code!=='EEXIST')throw error;}
  }
  const privateKey=createPrivateKey(fs.readFileSync(file));
  const key=createPublicKey(privateKey).export({type:'spki',format:'der'}).toString('base64');
  const id=createHash('sha256').update(key).digest('hex');
  const result={key,id,proof:message=>sign('sha256',Buffer.from(message),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64')};
  cached=result;
  return result;
}

const valid=value=>typeof value==='string' && /^[A-F0-9]{64}$/.test(value);
const local=ip=>isIPv4(ip)&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
export function deskReceipt(license,hello,pc,mac) {
  if(!valid(hello.deviceId)||!valid(hello.deskChallenge)||!mac||!Number.isSafeInteger(pc)||pc<1||
     !Number(license?.clubId)||!license.hardwareFingerprint) return null;
  const {key,proof}=cashier();
  const club=Number(license.clubId),hwid=license.hardwareFingerprint;
  const signature=proof(['desk-v1',hello.deskChallenge,hello.deviceId,pc,mac,club,hwid].join('|'));
  return {key,pc,club,hwid,signature};
}

// A single local broadcast finds a previously paired cashier. No subnet probing,
// list of desks, new registration or club credentials on the discovery channel.
export function discoveryReply(message,remote,interfaces) {
  if(!local(remote) || message.length!==139) return null;
  const match=/^SOFTECH1\|([a-f0-9]{64})\|([A-F0-9]{64})\|$/.exec(message);
  if(!match) return null;
  const nic=interfaces.find(n=>!n.internal && local(n.address) && n.address!==remote &&
    n.netmask && isIPv4(n.netmask) && n.netmask!=='0.0.0.0' && n.address.split('.').every((x,i)=>{
      const mask=Number(n.netmask.split('.')[i]);
      return (Number(x)&mask)===(Number(remote.split('.')[i])&mask);
    }));
  if(!nic) return null;
  const signer=cashier();
  if(match[1]!==signer.id) return null;
  return signer.proof(['find-v1',match[2],nic.address].join('|'));
}

export function startDeskDiscovery(server,allowed) {
  const socket=createSocket('udp4');
  const recent=new Map();
  socket.on('error',()=>{console.warn('[Desk] LAN discovery unavailable');try{socket.close();}catch{}});
  socket.on('message',(bytes,remote)=>{
    if(bytes.length!==139 || !local(remote.address)) return;
    const now=Date.now();
    if(now-(recent.get(remote.address)||0)<2000) return;
    if(recent.size>=512) for(const [addr,at] of recent)if(now-at>5000)recent.delete(addr);
    if(recent.size>=512) return;
    recent.set(remote.address,now);
    try {
      if(!allowed()) return;
      const reply=discoveryReply(bytes.toString('utf8'),remote.address,Object.values(networkInterfaces()).flat());
      if(reply)socket.send(reply,remote.port,remote.address,()=>{});
    } catch { /* discovery must not interrupt the cashier */ }
  });
  server.once('close',()=>{try{socket.close();}catch{}});
  socket.bind(50517,'0.0.0.0');
  socket.unref();
}
