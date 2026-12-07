'use strict';
// تخزين بسيط وآمن على القرص: كتابة ذرية (ملف مؤقت ثم إعادة تسمية)
const fs = require('fs');
const path = require('path');

class Store {
  constructor(dir) {
    this.dir = dir;
    this.msgDir = path.join(dir, 'messages');
    this.uploadDir = path.join(dir, 'uploads');
    fs.mkdirSync(this.msgDir, { recursive: true });
    fs.mkdirSync(this.uploadDir, { recursive: true });
    this.dbFile = path.join(dir, 'db.json');
    this.db = this.read(this.dbFile, { seq: 0, users: {}, sessions: {}, rooms: {}, files: {} });
    this.cache = new Map();
    this.dirty = new Map();
    this.timer = null;
  }
  read(file, fallback) {
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
    // لا نتجاهل ملفاً تالفاً حتى لا نكتب فوق البيانات
    try { return JSON.parse(raw); }
    catch { throw new Error('ملف بيانات تالف: ' + file); }
  }
  messages(roomId) {
    if (!this.cache.has(roomId)) this.cache.set(roomId, this.read(path.join(this.msgDir, roomId + '.json'), []));
    return this.cache.get(roomId);
  }
  nextSeq() { return ++this.db.seq; }
  save() { this.mark(this.dbFile, () => this.db); }
  saveMessage({ roomId }) { this.mark(path.join(this.msgDir, roomId + '.json'), () => this.messages(roomId)); this.save(); }
  removeFile(id) { fs.rmSync(path.join(this.uploadDir, id), { force: true }); }
  dropRoom(roomId) {
    const file = path.join(this.msgDir, roomId + '.json');
    this.dirty.delete(file);
    this.cache.delete(roomId);
    fs.rmSync(file, { force: true });
    for (const [id, f] of Object.entries(this.db.files)) {
      if (f.roomId !== roomId) continue;
      this.removeFile(id);
      delete this.db.files[id];
    }
    this.save();
  }
  mark(file, get) {
    this.dirty.set(file, get);
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 150);
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    for (const [file, get] of this.dirty) {
      try {
        fs.writeFileSync(file + '.tmp', JSON.stringify(get()));
        fs.renameSync(file + '.tmp', file);
        this.dirty.delete(file);
      } catch (e) {
        console.error('تعذّر الحفظ:', file, e.message);
        if (!this.timer) this.timer = setTimeout(() => this.flush(), 1000);
      }
    }
  }
}
module.exports = Store;
