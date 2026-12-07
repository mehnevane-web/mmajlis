// التخزين على Cloudflare: قاعدة SQLite داخل Durable Object
const CHUNK = 1024 * 1024; // حد الصف في Cloudflare هو 2MB
const TABLES = ['users', 'sessions', 'rooms', 'files'];

export class SqlStore {
  constructor(storage) {
    this.sql = storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv (tab TEXT, id TEXT, json TEXT, PRIMARY KEY (tab, id))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS messages (room TEXT, id INTEGER, json TEXT, PRIMARY KEY (room, id))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS chunks (file TEXT, n INTEGER, data BLOB, PRIMARY KEY (file, n))');
    this.db = { seq: 0, users: {}, sessions: {}, rooms: {}, files: {} };
    this.saved = new Map(); // آخر نسخة مكتوبة، حتى لا نكتب إلا ما تغيّر
    for (const row of this.sql.exec('SELECT tab, id, json FROM kv').toArray()) {
      if (row.tab === 'seq') this.db.seq = Number(row.json);
      else this.db[row.tab][row.id] = JSON.parse(row.json);
      this.saved.set(row.tab + '/' + row.id, row.json);
    }
    this.cache = new Map();
  }
  put(tab, id, json) {
    const key = tab + '/' + id;
    if (this.saved.get(key) === json) return;
    this.sql.exec('INSERT OR REPLACE INTO kv (tab, id, json) VALUES (?, ?, ?)', tab, id, json);
    this.saved.set(key, json);
  }
  save() {
    this.put('seq', 'seq', String(this.db.seq));
    for (const tab of TABLES) for (const [id, value] of Object.entries(this.db[tab])) this.put(tab, id, JSON.stringify(value));
    for (const key of this.saved.keys()) {
      const [tab, id] = key.split('/');
      if (tab === 'seq' || Object.hasOwn(this.db[tab], id)) continue;
      this.sql.exec('DELETE FROM kv WHERE tab = ? AND id = ?', tab, id);
      this.saved.delete(key);
    }
  }
  nextSeq() { return ++this.db.seq; }
  messages(roomId) {
    if (!this.cache.has(roomId))
      this.cache.set(roomId, this.sql.exec('SELECT json FROM messages WHERE room = ? ORDER BY id', roomId).toArray().map(r => JSON.parse(r.json)));
    return this.cache.get(roomId);
  }
  saveMessage(msg) {
    this.sql.exec('INSERT OR REPLACE INTO messages (room, id, json) VALUES (?, ?, ?)', msg.roomId, msg.id, JSON.stringify(msg));
    this.save();
  }
  writeFile(id, bytes) {
    for (let n = 0; n * CHUNK < bytes.byteLength; n++)
      this.sql.exec('INSERT INTO chunks (file, n, data) VALUES (?, ?, ?)', id, n, bytes.slice(n * CHUNK, (n + 1) * CHUNK).buffer);
  }
  readFile(id, start, end) {
    const out = new Uint8Array(end - start + 1);
    for (let n = Math.floor(start / CHUNK); n <= Math.floor(end / CHUNK); n++) {
      const row = this.sql.exec('SELECT data FROM chunks WHERE file = ? AND n = ?', id, n).toArray()[0];
      if (!row) return null;
      const data = new Uint8Array(row.data);
      const from = Math.max(start - n * CHUNK, 0), to = Math.min(end - n * CHUNK + 1, data.length);
      out.set(data.subarray(from, to), n * CHUNK + from - start);
    }
    return out;
  }
  removeFile(id) { this.sql.exec('DELETE FROM chunks WHERE file = ?', id); }
  dropRoom(roomId) {
    this.sql.exec('DELETE FROM messages WHERE room = ?', roomId);
    this.cache.delete(roomId);
    for (const [id, f] of Object.entries(this.db.files)) {
      if (f.roomId !== roomId) continue;
      this.removeFile(id);
      delete this.db.files[id];
    }
    this.save();
  }
}
