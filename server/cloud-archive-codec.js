'use strict';
// Existing archive AES-GCM bytes and HKDF context unchanged. Private brand
// ensures a caller cannot substitute a plaintext duck-typed codec.
const crypto=require('node:crypto');
const archiveCodecs=new WeakSet();
const isArchiveCodec=value=>archiveCodecs.has(value);
function codec(secret){
  const key=crypto.hkdfSync('sha256',secret,'ytmr-cloud-v1','storage',32);
  function seal(data,context){
    const iv=crypto.randomBytes(12);
    const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(context));
    const body=Buffer.concat([cipher.update(data),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');
  }
  function open(value,context){
    const bytes=Buffer.from(value,'base64');
    const decipher=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(bytes.subarray(12,28));
    return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]);
  }
  const api=Object.freeze({seal,open});archiveCodecs.add(api);return api;
}
module.exports={codec,isArchiveCodec};
