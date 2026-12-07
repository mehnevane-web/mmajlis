'use strict';
// منطق التطبيق كاملاً، يعمل نفسه على جهازك (server.js) وعلى Cloudflare (cloudflare/worker.mjs)
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

const SESSION_MS = 60 * 864e5;
const MAX_CALL = 6;
// تفاعلات مهذبة فقط، بدون أي رموز بذيئة
const EMOJIS = '👍 ❤️ 😂 😮 😢 🔥 👏 🙏 😍 🥰 🎉 🤔 😁 😎 🤩 😭 😡 👎 💯 🤝 👌 ✌️ 💪 🤲 🌹 💔 ✨ ⚡ 🏆 ☕ 😴 🤯 😱 🥳 🤗 🫡 👀 ✅ ❌ 🌙 ⚽ 🎂'.split(' ');

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };
const uid = (n = 9) => crypto.randomBytes(n).toString('base64url');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/g, '').trim().slice(0, max);
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;

module.exports = function createCore(store, config) {
const db = store.db;
const MAX_UPLOAD = (config.maxUploadMB || 25) * 1024 * 1024;
const tooBig = `الحد الأقصى للملف ${config.maxUploadMB || 25} ميغابايت`;
const sockets = new Map(); // socketId -> socket
const calls = new Map();   // roomId -> { peers, video, startedAt, joined }

// ---------- تحديد المحاولات ----------
const buckets = new Map();
function limit(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) buckets.set(key, b = { n: 0, reset: now + windowMs });
  if (++b.n > max) fail(429, 'محاولات كثيرة، انتظر قليلاً ثم أعد المحاولة');
}
const clientIp = req => req.ip;

// ---------- الجلسات ----------
const isSecure = req => !!req.secure || req.headers['x-forwarded-proto'] === 'https';
const cookieName = req => isSecure(req) ? 'sid_s' : 'sid';
function readToken(req) {
  const m = ('; ' + (req.headers.cookie || '')).match(new RegExp('; ' + cookieName(req) + '=([\\w-]+)'));
  return m && m[1];
}
function authUser(req) {
  const token = readToken(req);
  if (!token) return null;
  const s = own(db.sessions, sha(token));
  if (!s || s.expires < Date.now()) return null;
  return own(db.users, s.userId) || null;
}
function setCookie(req, res, value, maxAge) {
  res.setHeader('Set-Cookie', `${cookieName(req)}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${isSecure(req) ? '; Secure' : ''}`);
}
function startSession(req, res, user) {
  const token = uid(32);
  for (const [k, s] of Object.entries(db.sessions)) if (s.expires < Date.now()) delete db.sessions[k];
  db.sessions[sha(token)] = { userId: user.id, expires: Date.now() + SESSION_MS };
  store.save();
  setCookie(req, res, token, SESSION_MS / 1000);
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const host = new URL(origin).host;
    return host === req.headers.host || host === req.headers['x-forwarded-host'];
  } catch { return false; }
}

// ---------- أشكال البيانات المرسلة للمتصفح ----------
const online = userId => [...sockets.values()].some(s => s.userId === userId);
const publicUser = u => ({ id: u.id, username: u.username, name: u.name, color: u.color, online: online(u.id), lastSeen: u.lastSeen });
function callInfo(roomId) {
  const c = calls.get(roomId);
  if (!c) return null;
  return { video: c.video, startedAt: c.startedAt, userIds: [...new Set([...c.peers.values()].map(p => p.userId))] };
}
function roomFor(room, userId) {
  const msgs = store.messages(room.id);
  const read = room.members[userId].lastRead || 0;
  let unread = 0;
  for (let i = msgs.length - 1; i >= 0 && msgs[i].id > read; i--)
    if (msgs[i].userId !== userId && msgs[i].type !== 'system') unread++;
  return {
    id: room.id, name: room.name, code: room.code, ownerId: room.ownerId, createdAt: room.createdAt,
    members: Object.entries(room.members).map(([id, m]) => ({ ...publicUser(db.users[id]), lastRead: m.lastRead || 0 })),
    last: msgs[msgs.length - 1] || null, unread, call: callInfo(room.id)
  };
}

// ---------- البث ----------
function toUser(userId, payload) { for (const s of sockets.values()) if (s.userId === userId) s.send(payload); }
function toRoom(room, payload, except) { for (const s of sockets.values()) if (s !== except && own(room.members, s.userId)) s.send(payload); }
function roomChanged(room) { for (const id of Object.keys(room.members)) toUser(id, { type: 'room', room: roomFor(room, id) }); }
function presence(userId) {
  const user = db.users[userId];
  const seen = new Set();
  for (const room of Object.values(db.rooms))
    if (own(room.members, userId)) Object.keys(room.members).forEach(id => seen.add(id));
  for (const id of seen) toUser(id, { type: 'presence', user: publicUser(user) });
}

function addMessage(room, data) {
  const msg = { id: store.nextSeq(), roomId: room.id, createdAt: Date.now(), reactions: {}, ...data };
  store.messages(room.id).push(msg);
  if (msg.userId && own(room.members, msg.userId)) room.members[msg.userId].lastRead = msg.id;
  store.saveMessage(msg);
  toRoom(room, { type: 'message', message: msg });
  return msg;
}
const system = (room, text) => addMessage(room, { type: 'system', text });

// ---------- المكالمات ----------
function broadcastCall(room) { toRoom(room, { type: 'call:state', roomId: room.id, call: callInfo(room.id) }); }
function leaveCall(socket) {
  const roomId = socket.callRoom;
  if (!roomId) return;
  socket.callRoom = null;
  const call = calls.get(roomId), room = own(db.rooms, roomId);
  if (!call) return;
  call.peers.delete(socket.id);
  for (const id of call.peers.keys()) sockets.get(id)?.send({ type: 'call:left', roomId, peerId: socket.id });
  if (!call.peers.size) {
    calls.delete(roomId);
    if (!room) return;
    const kind = call.video ? 'فيديو' : 'صوتية';
    if (call.joined.size > 1) {
      const s = Math.round((Date.now() - call.startedAt) / 1000);
      system(room, `انتهت مكالمة ${kind}، المدة ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
    } else system(room, `مكالمة ${kind} لم يرد عليها أحد`);
  }
  if (room) broadcastCall(room);
}

function onSocketMessage(socket, text) {
  let m;
  try { m = JSON.parse(text); } catch { return; }
  if (!m || typeof m !== 'object') return;
  if (m.type === 'ping') return socket.send({ type: 'pong' });
  if (m.type === 'call:leave') return leaveCall(socket);
  if (m.type === 'call:signal') {
    const call = calls.get(socket.callRoom);
    if (call && call.peers.has(m.to)) sockets.get(m.to)?.send({ type: 'call:signal', from: socket.id, data: m.data });
    return;
  }
  if (m.type === 'call:media') {
    const call = calls.get(socket.callRoom), me = call?.peers.get(socket.id);
    if (!me) return;
    Object.assign(me, { mic: !!m.mic, cam: !!m.cam, screen: !!m.screen });
    for (const id of call.peers.keys()) if (id !== socket.id)
      sockets.get(id)?.send({ type: 'call:media', peerId: socket.id, mic: me.mic, cam: me.cam, screen: me.screen });
    return;
  }
  const room = own(db.rooms, String(m.roomId));
  if (!room || !own(room.members, socket.userId)) return;
  if (m.type === 'typing') return toRoom(room, { type: 'typing', roomId: room.id, userId: socket.userId }, socket);
  if (m.type === 'call:decline') {
    const call = calls.get(room.id);
    if (call) for (const id of call.peers.keys()) sockets.get(id)?.send({ type: 'call:declined', roomId: room.id, userId: socket.userId });
    return;
  }
  if (m.type === 'call:join') {
    leaveCall(socket);
    let call = calls.get(room.id);
    const starting = !call;
    if (starting) calls.set(room.id, call = { peers: new Map(), video: !!m.video, startedAt: Date.now(), joined: new Set() });
    if (call.peers.size >= MAX_CALL) return socket.send({ type: 'call:full', roomId: room.id });
    const peers = [...call.peers].map(([peerId, p]) => ({ peerId, ...p }));
    call.peers.set(socket.id, { userId: socket.userId, mic: true, cam: !!m.video, screen: false });
    call.joined.add(socket.userId);
    socket.callRoom = room.id;
    socket.send({ type: 'call:peers', roomId: room.id, selfId: socket.id, peers });
    for (const p of peers) sockets.get(p.peerId)?.send({ type: 'call:joined', roomId: room.id, peerId: socket.id, userId: socket.userId, mic: true, cam: !!m.video, screen: false });
    broadcastCall(room);
    if (starting) {
      for (const s of sockets.values())
        if (s.userId !== socket.userId && own(room.members, s.userId))
          s.send({ type: 'call:ring', roomId: room.id, from: socket.userId, video: call.video });
    }
  }
}

function newCode() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code;
  do code = Array.from({ length: 6 }, () => A[crypto.randomInt(A.length)]).join('');
  while (Object.values(db.rooms).some(r => r.code === code));
  return code;
}
function memberRoom(user, id) {
  const room = own(db.rooms, id);
  if (!room || !own(room.members, user.id)) fail(404, 'الغرفة غير موجودة');
  return room;
}
function findMessage(room, id) {
  const msg = store.messages(room.id).find(m => m.id === Number(id));
  if (!msg || msg.type === 'system' || msg.deleted) fail(404, 'الرسالة غير موجودة');
  return msg;
}
function removeFromRoom(room, userId) {
  for (const s of sockets.values()) if (s.userId === userId && s.callRoom === room.id) leaveCall(s);
  delete room.members[userId];
  toUser(userId, { type: 'room:removed', roomId: room.id });
  const rest = Object.keys(room.members);
  if (!rest.length) { delete db.rooms[room.id]; store.dropRoom(room.id); return false; }
  if (room.ownerId === userId) room.ownerId = rest[0];
  store.save();
  return true;
}

// ---------- الواجهة البرمجية ----------
const routes = [];
const route = (method, pattern, handler, open = false) =>
  routes.push({ method, re: new RegExp('^' + pattern.replace(/:\w+/g, '([\\w-]+)') + '$'), handler, open });

route('POST', '/api/register', async ({ req, res, body }) => {
  limit('reg:' + clientIp(req), 10, 36e5);
  const username = clean(body.username, 20).toLowerCase();
  const name = clean(body.name, 30);
  const password = String(body.password || '');
  if (!/^[a-z0-9_.ء-ي]{3,20}$/.test(username)) fail(400, 'اسم المستخدم: من 3 إلى 20 حرفاً أو رقماً بدون مسافات');
  if (password.length < 6 || password.length > 200) fail(400, 'كلمة المرور: 6 أحرف على الأقل');
  const salt = uid(16);
  const hash = (await scrypt(password, salt, 64)).toString('hex');
  if (Object.values(db.users).some(u => u.username === username)) fail(409, 'اسم المستخدم محجوز، جرّب اسماً آخر');
  const user = { id: uid(), username, name: name || username, color: crypto.randomInt(8), salt, hash, createdAt: Date.now(), lastSeen: Date.now() };
  db.users[user.id] = user;
  startSession(req, res, user);
  return { user: publicUser(user) };
}, true);

route('POST', '/api/login', async ({ req, res, body }) => {
  const username = clean(body.username, 20).toLowerCase();
  limit('login:' + clientIp(req), 30, 6e5);
  limit('login-u:' + username, 15, 6e5);
  const user = Object.values(db.users).find(u => u.username === username);
  const hash = await scrypt(String(body.password || '').slice(0, 200), user ? user.salt : 'none', 64);
  if (!user || !crypto.timingSafeEqual(hash, Buffer.from(user.hash, 'hex'))) fail(401, 'اسم المستخدم أو كلمة المرور غير صحيحة');
  startSession(req, res, user);
  return { user: publicUser(user) };
}, true);

route('POST', '/api/logout', ({ req, res }) => {
  const token = readToken(req);
  if (token) {
    const key = sha(token);
    delete db.sessions[key];
    store.save();
    for (const s of sockets.values()) if (s.session === key) s.destroy();
  }
  setCookie(req, res, '', 0);
  return {};
});

route('GET', '/api/state', ({ user }) => ({
  user: publicUser(user),
  rooms: Object.values(db.rooms).filter(r => own(r.members, user.id)).map(r => roomFor(r, user.id)),
  iceServers: config.iceServers || [], maxUploadMB: config.maxUploadMB || 25, emojis: EMOJIS
}));

route('POST', '/api/profile', async ({ req, res, user, body }) => {
  const name = clean(body.name, 30);
  if (body.newPassword) {
    limit('pw:' + user.id, 8, 6e5);
    if (String(body.newPassword).length < 6) fail(400, 'كلمة المرور الجديدة: 6 أحرف على الأقل');
    const old = await scrypt(String(body.password || '').slice(0, 200), user.salt, 64);
    if (!crypto.timingSafeEqual(old, Buffer.from(user.hash, 'hex'))) fail(403, 'كلمة المرور الحالية غير صحيحة');
    user.salt = uid(16);
    user.hash = (await scrypt(String(body.newPassword).slice(0, 200), user.salt, 64)).toString('hex');
    for (const [k, s] of Object.entries(db.sessions)) if (s.userId === user.id) delete db.sessions[k];
    startSession(req, res, user);
  }
  if (name) user.name = name;
  if (Number.isInteger(body.color) && body.color >= 0 && body.color < 8) user.color = body.color;
  store.save();
  presence(user.id);
  return { user: publicUser(user) };
});

route('POST', '/api/rooms', ({ user, body }) => {
  limit('mk:' + user.id, 20, 36e5);
  const name = clean(body.name, 40);
  if (!name) fail(400, 'اكتب اسماً للغرفة');
  const room = { id: uid(), name, code: newCode(), ownerId: user.id, createdAt: Date.now(), members: { [user.id]: { joinedAt: Date.now() } } };
  db.rooms[room.id] = room;
  system(room, `أنشأ ${user.name} الغرفة`);
  return { room: roomFor(room, user.id) };
});

route('POST', '/api/join', ({ user, body }) => {
  limit('join:' + user.id, 20, 6e5);
  const code = clean(body.code, 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const room = Object.values(db.rooms).find(r => r.code === code);
  if (!room) fail(404, 'لا توجد غرفة بهذا الرمز، تأكد منه مع صديقك');
  if (!own(room.members, user.id)) {
    room.members[user.id] = { joinedAt: Date.now() };
    system(room, `انضم ${user.name} إلى الغرفة`);
    roomChanged(room);
  }
  return { room: roomFor(room, user.id) };
});

route('POST', '/api/rooms/:id/rename', ({ user, params, body }) => {
  const room = memberRoom(user, params[0]);
  if (room.ownerId !== user.id) fail(403, 'صاحب الغرفة فقط يستطيع تغيير اسمها');
  const name = clean(body.name, 40);
  if (!name) fail(400, 'اكتب اسماً للغرفة');
  room.name = name;
  system(room, `تغيّر اسم الغرفة إلى «${name}»`);
  roomChanged(room);
  return {};
});
route('POST', '/api/rooms/:id/code', ({ user, params }) => {
  const room = memberRoom(user, params[0]);
  if (room.ownerId !== user.id) fail(403, 'صاحب الغرفة فقط يستطيع تغيير الرمز');
  room.code = newCode();
  store.save();
  roomChanged(room);
  return { code: room.code };
});
route('POST', '/api/rooms/:id/leave', ({ user, params }) => {
  const room = memberRoom(user, params[0]);
  if (removeFromRoom(room, user.id)) { system(room, `غادر ${user.name} الغرفة`); roomChanged(room); }
  return {};
});
route('POST', '/api/rooms/:id/kick', ({ user, params, body }) => {
  const room = memberRoom(user, params[0]);
  const target = String(body.userId);
  if (room.ownerId !== user.id || target === user.id) fail(403, 'غير مسموح');
  if (!own(room.members, target)) fail(404, 'العضو غير موجود');
  removeFromRoom(room, target);
  // رمز جديد حتى لا يعود العضو المطرود بالرمز القديم
  room.code = newCode();
  system(room, `أخرج ${user.name} العضو ${db.users[target].name} وتغيّر رمز الغرفة`);
  roomChanged(room);
  return {};
});
route('POST', '/api/rooms/:id/delete', ({ user, params }) => {
  const room = memberRoom(user, params[0]);
  if (room.ownerId !== user.id) fail(403, 'صاحب الغرفة فقط يستطيع حذفها');
  for (const s of sockets.values()) if (s.callRoom === room.id) s.callRoom = null;
  calls.delete(room.id);
  toRoom(room, { type: 'room:removed', roomId: room.id });
  delete db.rooms[room.id];
  store.dropRoom(room.id);
  return {};
});

route('GET', '/api/rooms/:id/messages', ({ user, params, query }) => {
  const room = memberRoom(user, params[0]);
  let msgs = store.messages(room.id);
  const q = clean(query.get('q'), 100).toLowerCase();
  if (q) return { messages: msgs.filter(m => m.type !== 'system' && !m.deleted && (m.text || m.file?.name || '').toLowerCase().includes(q)).slice(-50) };
  const before = Number(query.get('before')) || Infinity;
  msgs = msgs.filter(m => m.id < before);
  return { messages: msgs.slice(-50), more: msgs.length > 50 };
});
route('POST', '/api/rooms/:id/messages', ({ user, params, body }) => {
  const room = memberRoom(user, params[0]);
  limit('msg:' + user.id, 40, 1e4);
  const text = clean(body.text, 4000);
  if (!text) fail(400, 'الرسالة فارغة');
  const replyTo = Number(body.replyTo) || null;
  return { message: addMessage(room, { type: 'text', userId: user.id, text, replyTo, clientId: clean(body.clientId, 20) }) };
});
route('POST', '/api/rooms/:id/read', ({ user, params, body }) => {
  const room = memberRoom(user, params[0]);
  const last = store.messages(room.id).at(-1)?.id || 0;
  const id = Math.min(Number(body.id) || 0, last);
  if (id > (room.members[user.id].lastRead || 0)) {
    room.members[user.id].lastRead = id;
    store.save();
    toRoom(room, { type: 'read', roomId: room.id, userId: user.id, id });
  }
  return {};
});

function updated(room, msg) {
  store.saveMessage(msg);
  toRoom(room, { type: 'message:update', message: msg });
  return { message: msg };
}
route('POST', '/api/rooms/:id/messages/:mid/edit', ({ user, params, body }) => {
  const room = memberRoom(user, params[0]), msg = findMessage(room, params[1]);
  if (msg.userId !== user.id || msg.type !== 'text') fail(403, 'لا يمكنك تعديل هذه الرسالة');
  const text = clean(body.text, 4000);
  if (!text) fail(400, 'الرسالة فارغة');
  Object.assign(msg, { text, editedAt: Date.now() });
  return updated(room, msg);
});
route('POST', '/api/rooms/:id/messages/:mid/delete', ({ user, params }) => {
  const room = memberRoom(user, params[0]), msg = findMessage(room, params[1]);
  if (msg.userId !== user.id && room.ownerId !== user.id) fail(403, 'لا يمكنك حذف هذه الرسالة');
  if (msg.file) {
    store.removeFile(msg.file.id);
    delete db.files[msg.file.id];
    delete msg.file;
  }
  Object.assign(msg, { deleted: true, text: '', reactions: {} });
  return updated(room, msg);
});
route('POST', '/api/rooms/:id/messages/:mid/react', ({ user, params, body }) => {
  const room = memberRoom(user, params[0]), msg = findMessage(room, params[1]);
  const emoji = String(body.emoji);
  if (!EMOJIS.includes(emoji)) fail(400, 'تفاعل غير مدعوم');
  const list = msg.reactions[emoji] || [];
  msg.reactions[emoji] = list.includes(user.id) ? list.filter(i => i !== user.id) : [...list, user.id];
  if (!msg.reactions[emoji].length) delete msg.reactions[emoji];
  return updated(room, msg);
});


// ---------- الملفات (المنصّة تتولى القراءة والكتابة) ----------
function prepareUpload(user, roomId, query, headers) {
  const room = memberRoom(user, roomId);
  limit('up:' + user.id, 30, 6e4);
  if (Number(headers['content-length']) > MAX_UPLOAD) fail(413, tooBig);
  const name = clean(query.get('name'), 120).replace(/[\\/]/g, '_') || 'ملف';
  const mime = String(headers['content-type'] || '').split(';')[0].toLowerCase();
  let kind = 'file';
  if (/^image\/(png|jpeg|gif|webp)$/.test(mime)) kind = 'image';
  else if (/^video\/(mp4|webm|quicktime)$/.test(mime)) kind = 'video';
  else if (/^audio\/[\w.+-]+$/.test(mime)) kind = 'audio';
  if (query.get('voice') && /^(audio|video)\/(webm|mp4|ogg)$/.test(mime)) kind = 'voice';
  const duration = Math.min(Math.max(Number(query.get('duration')) || 0, 0), 3600);
  const replyTo = Number(query.get('replyTo')) || null;
  return { id: uid(18), room, userId: user.id, name, mime, kind, duration, replyTo };
}
function finishUpload(u, size) {
  if (!size || !own(db.rooms, u.room.id) || !own(u.room.members, u.userId)) { store.removeFile(u.id); fail(400, 'تعذّر رفع الملف'); }
  db.files[u.id] = { roomId: u.room.id, name: u.name, mime: u.mime, size, kind: u.kind };
  return { message: addMessage(u.room, { type: 'file', userId: u.userId, text: '', replyTo: u.replyTo, file: { id: u.id, name: u.name, size, kind: u.kind, duration: u.duration } }) };
}
function fileInfo(user, id, rangeHeader) {
  const meta = own(db.files, id);
  if (!meta) fail(404, 'الملف غير موجود');
  memberRoom(user, meta.roomId);
  const size = meta.size;
  const inline = meta.kind !== 'file';
  const headers = {
    'Content-Type': inline ? meta.mime : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(meta.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`,
    'Cache-Control': 'private, max-age=86400', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox"
  };
  let start = 0, end = size - 1, status = 200;
  const range = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader || '');
  if (range && (range[1] || range[2])) {
    if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(Number(range[2]), size - 1); }
    else start = Math.max(size - Number(range[2]), 0);
    if (start > end) return { status: 416, headers: { 'Content-Range': `bytes */${size}` } };
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(end - start + 1);
  return { status, headers, start, end };
}

// ---------- نقطة دخول الواجهة البرمجية ----------
async function api(req, res, method, pathname, query, readBody) {
  let m;
  for (const r of routes) {
    if (r.method !== method || !(m = r.re.exec(pathname))) continue;
    const user = authUser(req);
    if (!r.open && !user) fail(401, 'سجّل الدخول أولاً');
    const body = method === 'POST' ? parseBody(await readBody()) : {};
    return r.handler({ req, res, user, body, params: m.slice(1), query });
  }
  fail(404, 'غير موجود');
}
function parseBody(text) {
  if (text.length > 65536) fail(413, 'الطلب كبير جداً');
  try { const v = JSON.parse(text || '{}'); return v && typeof v === 'object' ? v : {}; }
  catch { fail(400, 'طلب غير صالح'); }
}

// ---------- الاتصالات المباشرة ----------
function socketAuth(req) {
  const user = authUser(req);
  return user && sameOrigin(req) ? { user, session: sha(readToken(req)) } : null;
}
function attach(socket, auth) {
  const user = auth.user;
  socket.id = uid();
  socket.userId = user.id;
  socket.session = auth.session;
  socket.seenAt = Date.now();
  const first = !online(user.id);
  sockets.set(socket.id, socket);
  if (first) presence(user.id);
  for (const [roomId] of calls) if (own(db.rooms[roomId].members, user.id)) socket.send({ type: 'call:state', roomId, call: callInfo(roomId) });
}
function receive(socket, text) {
  if (!sockets.has(socket.id) || typeof text !== 'string' || text.length > 262144) return;
  socket.seenAt = Date.now();
  try { onSocketMessage(socket, text); } catch (e) { console.error(e); }
}
function detach(socket) {
  if (!sockets.has(socket.id)) return;
  leaveCall(socket);
  sockets.delete(socket.id);
  const user = db.users[socket.userId];
  if (!online(user.id)) { user.lastSeen = Date.now(); store.save(); presence(user.id); }
}
function sweep() { for (const [k, b] of buckets) if (b.reset < Date.now()) buckets.delete(k); }

return { api, authUser, sameOrigin, prepareUpload, finishUpload, fileInfo, socketAuth, attach, receive, detach, sweep, sockets, fail, tooBig, MAX_UPLOAD };
};
