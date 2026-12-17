import test from 'node:test';
import assert from 'node:assert/strict';
import {createPublicKey,randomBytes,verify} from 'node:crypto';
import {kioskPublicKey,signKioskPolicy} from '../src/services/kioskSigning.js';

test('cloud kiosk signatures are stable, scoped to the key and bind the full policy',()=>{
  process.env.SOFTECH_KIOSK_SECRET=randomBytes(32).toString('hex');
  const pub=kioskPublicKey();
  const key=createPublicKey({format:'der',type:'spki',key:Buffer.from(pub,'base64')});
  const policy={kind:'kiosk-v1',clubId:22,revision:42};
  const envelope=signKioskPolicy(policy);
  const check=p=>verify('sha256',Buffer.from(JSON.stringify(p)),{key,dsaEncoding:'ieee-p1363'},Buffer.from(envelope.signature,'base64'));
  assert.equal(kioskPublicKey(),pub);
  assert.equal(check(policy),true);
  assert.equal(check({...policy,clubId:23}),false);
  process.env.SOFTECH_KIOSK_SECRET=randomBytes(32).toString('hex');
  assert.notEqual(kioskPublicKey(),pub);
});
