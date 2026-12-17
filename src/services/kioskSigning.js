import { createECDH, createPrivateKey, createPublicKey, hkdfSync, sign } from 'node:crypto';

// The signing key never leaves the cloud. Separate purpose and version from
// authentication and at-rest encryption. Clients pin only the SPKI public key.
export function kioskKey(purpose) {
  const secret = process.env.SOFTECH_KIOSK_SECRET || process.env.SUPERADMIN_JWT_SECRET || process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) throw Object.assign(new Error('Klient kaliti sozlanmagan.'), {statusCode:503});
  return Buffer.from(hkdfSync('sha256', secret, 'softech:kiosk:v1', purpose, 32));
}

function signingKey() {
  const d = kioskKey('signing:P-256');
  const curve = createECDH('prime256v1');
  curve.setPrivateKey(d);
  const point = curve.getPublicKey();
  return createPrivateKey({format:'jwk',key:{
    kty:'EC',crv:'P-256',d:d.toString('base64url'),
    x:point.subarray(1,33).toString('base64url'),y:point.subarray(33).toString('base64url')
  }});
}

export function kioskPublicKey() {
  return createPublicKey(signingKey()).export({format:'der',type:'spki'}).toString('base64');
}

export function signKioskPolicy(policy) {
  const body=Buffer.from(JSON.stringify(policy));
  const signature=sign('sha256',body,{key:signingKey(),dsaEncoding:'ieee-p1363'});
  return {body:body.toString('base64'),signature:signature.toString('base64')};
}
