'use strict';
// يولّد شهادة HTTPS ذاتية التوقيع (حتى يعمل المايك والكاميرا على أجهزة الشبكة المحلية)
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const len = n => n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]);
const tlv = (tag, ...c) => { const b = Buffer.concat(c); return Buffer.concat([Buffer.from([tag]), len(b.length), b]); };
const seq = (...c) => tlv(0x30, ...c);
const oid = hex => tlv(0x06, Buffer.from(hex, 'hex'));
const time = d => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));

function lanIPs() {
  return Object.values(os.networkInterfaces()).flat()
    .filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
}

function generate() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const alg = seq(oid('2a864886f70d01010b'), tlv(0x05));
  const name = seq(tlv(0x31, seq(oid('550403'), tlv(0x0c, Buffer.from('Majlis Local')))));
  const serial = crypto.randomBytes(8); serial[0] = (serial[0] & 0x7f) | 1;
  const now = Date.now();
  const alt = [tlv(0x82, Buffer.from('localhost'))]
    .concat(['127.0.0.1', ...lanIPs()].map(ip => tlv(0x87, Buffer.from(ip.split('.').map(Number)))));
  const ext = tlv(0xa3, seq(
    seq(oid('551d11'), tlv(0x04, seq(...alt))),
    seq(oid('551d25'), tlv(0x04, seq(oid('2b06010505070301'))))
  ));
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))), tlv(0x02, serial), alg, name,
    seq(time(new Date(now - 864e5)), time(new Date(now + 397 * 864e5))), name,
    publicKey.export({ type: 'spki', format: 'der' }), ext
  );
  const sig = crypto.sign('sha256', tbs, privateKey);
  const der = seq(tbs, alg, tlv(0x03, Buffer.from([0]), sig));
  return {
    cert: '-----BEGIN CERTIFICATE-----\n' + der.toString('base64').match(/.{1,64}/g).join('\n') + '\n-----END CERTIFICATE-----\n',
    key: privateKey.export({ type: 'pkcs8', format: 'pem' })
  };
}

function load(dir) {
  const c = path.join(dir, 'cert.pem'), k = path.join(dir, 'key.pem'), ips = path.join(dir, 'ips.txt');
  const current = lanIPs().sort().join(',');
  try {
    const stale = fs.existsSync(ips) && (fs.readFileSync(ips, 'utf8') !== current || Date.now() - fs.statSync(ips).mtimeMs > 360 * 864e5);
    if (!stale) return { cert: fs.readFileSync(c), key: fs.readFileSync(k) };
  } catch {}
  fs.mkdirSync(dir, { recursive: true });
  const p = generate();
  fs.writeFileSync(c, p.cert);
  fs.writeFileSync(k, p.key, { mode: 0o600 });
  fs.writeFileSync(ips, current);
  return p;
}
module.exports = { load, lanIPs };
