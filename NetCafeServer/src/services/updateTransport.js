import {createHash} from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { lookup } from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { describeCloudError } from './cloudConnection.js';
import { requireStorageSpace, MAX_UPDATE_BYTES } from './storageBudget.js';

function validateUrl(address) {
  const url = new URL(address);
  if (url.username || url.password || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
    throw new Error('Yangilanish manzili xavfsiz HTTPS bo‘lishi shart.');
  }
  return url;
}

// GitHub assets redirect to another HTTPS host. Use streaming responses, not
// the size-limited cloud JSON transport. Scoped IPv4 lookup avoids Windows
// ADDRCONFIG/getaddrinfo ENOENT without changing system DNS or TLS validation.
export async function openUpdateResponse(address, { signal, lookupImpl = lookup, maxRedirects = 5, offset = 0, idleMs = 90000 } = {}) {
  let url = validateUrl(address);
  for (let redirects = 0; ; redirects++) {
    let response;
    try {
      response = await new Promise((resolve, reject) => {
        const request = (url.protocol === 'https:' ? https : http).get(url, {
          signal, agent: false, family: 4, autoSelectFamily: false, rejectUnauthorized: true,
          headers: { ...(offset?{Range:'bytes='+offset+'-'}:{}), 'User-Agent': 'Softech-Updater/3.0', 'Cache-Control': 'no-cache', 'Accept-Encoding': 'identity' },
          lookup(hostname, options, callback) {
            lookupImpl(hostname, { family: 4, hints: 0, all: Boolean(options.all) }, callback);
          }
        }, incoming => { incoming.on('error', () => {}); resolve(incoming); });
        request.setTimeout(idleMs,()=>request.destroy(Object.assign(Error('Download timeout'),{code:'ETIMEDOUT'})));
        request.on('error', reject);
      });
    } catch (error) { throw describeCloudError(signal?.aborted ? signal.reason : error, url); }
    if (![301, 302, 303, 307, 308].includes(response.statusCode)) return response;
    const location = response.headers.location;
    response.destroy();
    if (!location || redirects >= maxRedirects) throw new Error('Yangilanish manzili juda ko‘p yoki yaroqsiz yo‘naltirish qaytardi.');
    const next = validateUrl(new URL(location, url));
    if (url.protocol === 'https:' && next.protocol !== 'https:') throw new Error('HTTPS yangilanish HTTP manziliga yo‘naltirilmaydi.');
    url = next;
  }
}

// A new timeout per attempt, bounded backoff, and a separate optional HTTPS
// origin explicitly configured by the operator. Never ignore a TLS failure.
async function retryRead(address,options,read){
  const sources=[address];
  if(options.fallback && options.fallback!==address){
    const fallback=validateUrl(options.fallback);
    if(fallback.protocol!=='https:')throw Error('HTTPS zaxira manbasi talab qilinadi.');
    sources.push(fallback.href);
  }
  let last;
  for(const source of sources){
    for(let attempt=0;attempt<(options.attempts??3);attempt++){
      options.signal?.throwIfAborted();
      try{return await read(source);}
      catch(error){
        last=error;
        if(options.signal?.aborted || /CERT|TLS|SSL|ENOSPC|UPDATE_SIZE_LIMIT|EACCES/.test(error.code||''))throw error;
        if(!error.code&&!/HTTP (408|429|5\d\d)|to‘liq yuklanmadi/.test(error.message))break;
        if(attempt+1<(options.attempts??3))
          await new Promise(resolve=>setTimeout(resolve,(options.delayMs??1000)*2**attempt));
      }
    }
  }
  throw last;
}

export function fetchUpdateManifest(address,options={}){
  return retryRead(address,options,source=>manifestOnce(source,options));
}
async function manifestOnce(address, options) {
  const signal = options.signal || AbortSignal.timeout(options.timeoutMs??60000);
  const response = await openUpdateResponse(address, { ...options, signal });
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error(`Yangilanish manifesti: HTTP ${response.statusCode}. Release ichidagi version.json faylini tekshiring.`);
  }
  try {
    const chunks = []; let bytes = 0;
    for await (const chunk of response) {
      bytes += chunk.length;
      if (bytes > 1024 * 1024) throw new Error('Yangilanish manifesti juda katta.');
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new Error('Yangilanish manifesti JSON formatida emas.'); }
  } catch (error) {
    if (signal.aborted || error.code || error.cause) throw describeCloudError(signal.aborted ? signal.reason : error, address);
    throw error;
  } finally { response.destroy(); }
}

export async function downloadUpdateFile(address, destination, options = {}) {
  const part=destination+'.part';
  // Only resume bytes from this attempt and only with a pinned package digest.
  let partial=false;
  try{
    await retryRead(address,options,async source=>{
      const offset=partial && options.sha256 && fs.existsSync(part)?fs.statSync(part).size:0;
      partial=true;
      await downloadOnce(source,destination,part,offset,options);
    });
  }finally{if(partial)fs.rmSync(part,{force:true});}
}

async function downloadOnce(address,destination,part,offset,options){
  const signal=options.signal||AbortSignal.timeout(options.timeoutMs??3600000);
  const response=await openUpdateResponse(address,{...options,signal,offset});
  const resume=offset>0 && response.statusCode===206;
  const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers['content-range']||'');
  if(resume && (!range || Number(range[1])!==offset || Number(range[2])+1!==Number(range[3]))){
    response.destroy();throw Error('Yuklash oralig‘i mos emas.');
  }
  if(!resume && response.statusCode!==200){
    response.destroy();
    if(response.statusCode===416 && offset){fs.rmSync(part,{force:true});throw Object.assign(Error('Range unavailable'),{code:'RANGE'});}
    throw Error(`Yangilanish paketi: HTTP ${response.statusCode}.`);
  }
  let bytes=resume?offset:0,lastSpaceCheck=0;
  const total=resume?Number(range[3]):Number(response.headers['content-length'])||null;
  const progress = new Transform({ transform(chunk, _encoding, callback) {
    try {
      bytes += chunk.length;
      if (bytes > MAX_UPDATE_BYTES || (total !== null && bytes > total)) throw Object.assign(new Error('Update download exceeds its size limit'), {code:'UPDATE_SIZE_LIMIT'});
      if (lastSpaceCheck === 0 || bytes - lastSpaceCheck >= 4 * 1024 * 1024) {
        requireStorageSpace(path.dirname(destination), total === null ? chunk.length : Math.max(chunk.length, total - bytes + chunk.length));
        lastSpaceCheck = bytes;
      }
      options.onProgress?.(bytes, total);
      callback(null, chunk);
    } catch (error) { callback(error); }
  } });
  try {
    if (total !== null && (!Number.isSafeInteger(total) || total < 0 || total > MAX_UPDATE_BYTES)) throw Object.assign(new Error('Update download is too large'), {code:'UPDATE_SIZE_LIMIT'});
    requireStorageSpace(path.dirname(destination), total ? total-bytes : 0);
    await pipeline(response, progress, fs.createWriteStream(part,{flags:resume?'a':'w'}), { signal });
    if (total !== null && bytes !== total) throw new Error('Yangilanish paketi to‘liq yuklanmadi.');
    if(options.sha256){
      const hash=createHash('sha256');
      for await(const chunk of fs.createReadStream(part))hash.update(chunk);
      if(hash.digest('hex')!==options.sha256.toLowerCase()){
        fs.rmSync(part,{force:true});
        throw Object.assign(Error('Release SHA256 mismatch'),{code:'HASH_MISMATCH'});
      }
    }
    fs.renameSync(part,destination);
  } catch (error) {

    if (['ENOSPC','UPDATE_SIZE_LIMIT','HASH_MISMATCH'].includes(error.code)) throw error;
    throw describeCloudError(signal.aborted ? signal.reason : error, address);
  } finally { response.destroy(); }
}
