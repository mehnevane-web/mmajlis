'use strict';
// خادم WebSocket خفيف (RFC 6455) بدون مكتبات خارجية
const crypto = require('crypto');
const { EventEmitter } = require('events');
const MAX = 256 * 1024;

class Socket extends EventEmitter {
  constructor(raw) {
    super();
    this.raw = raw;
    this.buf = Buffer.alloc(0);
    this.parts = [];
    this.size = 0;
    this.open = true;
    this.alive = true;
    raw.setNoDelay(true);
    raw.setTimeout(0);
    raw.on('data', d => this.read(d));
    raw.on('error', () => this.destroy());
    raw.on('close', () => this.destroy());
    raw.on('end', () => this.destroy());
  }
  read(data) {
    this.buf = Buffer.concat([this.buf, data]);
    while (this.open && this.buf.length >= 2) {
      const fin = this.buf[0] & 0x80, op = this.buf[0] & 0x0f;
      const masked = this.buf[1] & 0x80;
      let len = this.buf[1] & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (!masked || len > MAX) return this.destroy();
      if (this.buf.length < off + 4 + len) return;
      const mask = this.buf.subarray(off, off + 4);
      const payload = Buffer.from(this.buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buf = this.buf.subarray(off + 4 + len);
      if (op === 8) return this.destroy();
      if (op === 9) { this.frame(10, payload); continue; }
      if (op === 10) { this.alive = true; continue; }
      this.parts.push(payload);
      this.size += payload.length;
      if (this.size > MAX) return this.destroy();
      if (fin) {
        const text = Buffer.concat(this.parts).toString('utf8');
        this.parts = []; this.size = 0;
        this.emit('message', text);
      }
    }
  }
  frame(op, payload) {
    if (!this.open) return;
    const len = payload.length;
    let head;
    if (len < 126) head = Buffer.from([0x80 | op, len]);
    else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | op; head[1] = 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
    this.raw.write(Buffer.concat([head, payload]));
  }
  send(obj) { this.frame(1, Buffer.from(JSON.stringify(obj))); }
  ping() { this.alive = false; this.frame(9, Buffer.alloc(0)); }
  destroy() {
    if (!this.open) return;
    this.open = false;
    this.raw.destroy();
    this.emit('close');
  }
}

function accept(req, raw) {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket') { raw.destroy(); return null; }
  const hash = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  raw.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + hash + '\r\n\r\n');
  return new Socket(raw);
}
module.exports = { accept };
