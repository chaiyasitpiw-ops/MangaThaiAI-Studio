const crypto = require('node:crypto');
const assert = require('node:assert/strict');
function fixtureChannel() {
  const rsa = crypto.generateKeyPairSync('rsa',{modulusLength:2048});
  return {
    key: rsa.publicKey.export({format:'der',type:'spki'}).toString('base64'),
    open(box) {
      const b = JSON.parse(box);
      const key = crypto.privateDecrypt({key:rsa.privateKey,oaepHash:'sha256'},Buffer.from(b.key,'base64'));
      const decipher = crypto.createDecipheriv('aes-256-gcm',key,Buffer.from(b.iv,'base64'));
      const data=Buffer.from(b.data,'base64');
      decipher.setAuthTag(data.subarray(-16));
      return JSON.parse(Buffer.concat([decipher.update(data.subarray(0,-16)),decipher.final()]));
    }
  };
}
function sealResult(job, result) {
  const iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',Buffer.from(job.resultKey,'base64'),iv);
  cipher.setAAD(Buffer.from(job.job));
  const data=Buffer.concat([cipher.update(JSON.stringify(result)),cipher.final(),cipher.getAuthTag()]);
  const box={v:2,job:job.job,iv:iv.toString('base64'),data:data.toString('base64')};
  assert.ok(!JSON.stringify(box).includes('bubbles'));
  return box;
}
module.exports={fixtureChannel,sealResult};
