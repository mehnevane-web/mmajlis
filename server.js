'use strict';
// تشغيل مجلس على جهازك أو على خادم خاص (Node.js)
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const Store = require('./lib/store');
const ws = require('./lib/ws');
const certs = require('./lib/cert');
const createCore = require('./lib/core');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const PORT = Number(process.env.PORT || config.port || 3000);
const HTTPS_PORT = Number(process.env.HTTPS_PORT ?? config.httpsPort ?? 3443);
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC = path.join(__dirname, 'public');

const store = new Store(DATA);
const core = createCore(store, config);

function clientIp(req) {
  const ip = req.socket.remoteAddress || '';
  // خلف نفق محلي (cloudflared) يصل كل الزوار من 127.0.0.1
  if (/^(::1|127\.|::ffff:127\.)/.test(ip)) return req.headers['cf-connecting-ip'] || ip;
  return ip;
}
const context = req => ({ headers: req.headers, secure: !!req.socket.encrypted, ip: clientIp(req) });

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > 64 * 1024) req.destroy();
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function upload(req, res, u) {
  const target = path.join(store.uploadDir, u.id);
  const out = fs.createWriteStream(target);
  let size = 0, done = false;
  const abort = (status, msg) => {
    if (done) return;
    done = true;
    req.unpipe(out); out.destroy();
    fs.rm(target, { force: true }, () => {});
    if (!res.headersSent && !res.destroyed) json(res, status, { error: msg });
    req.resume();
  };
  req.on('data', c => { size += c.length; if (size > core.MAX_UPLOAD) abort(413, core.tooBig); });
  req.on('aborted', () => abort(400, 'انقطع الرفع'));
  out.on('error', () => abort(500, 'تعذّر حفظ الملف'));
  out.on('finish', () => {
    if (done) return;
    done = true;
    try { json(res, 200, core.finishUpload(u, size)); }
    catch (e) { json(res, e.status || 500, { error: e.message }); }
  });
  req.pipe(out);
}

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC + path.sep) || !TYPES[path.extname(file)]) return json(res, 404, { error: 'غير موجود' });
  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: 'غير موجود' });
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] + '; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

async function handle(req, res) {
  try {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self' ws: wss:; base-uri 'none'; form-action 'self'");
    const url = new URL(req.url, 'http://x');
    const p = url.pathname, ctx = context(req);
    if (req.method !== 'GET' && !core.sameOrigin(ctx)) core.fail(403, 'طلب مرفوض');
    const user = () => core.authUser(ctx) || core.fail(401, 'سجّل الدخول أولاً');
    let m;
    if (req.method === 'POST' && (m = /^\/api\/rooms\/([\w-]+)\/upload$/.exec(p)))
      return upload(req, res, core.prepareUpload(user(), m[1], url.searchParams, req.headers));
    if (req.method === 'GET' && (m = /^\/files\/([\w-]+)$/.exec(p))) {
      const f = core.fileInfo(user(), m[1], req.headers.range);
      const file = path.join(store.uploadDir, m[1]);
      if (!fs.existsSync(file)) core.fail(404, 'الملف غير موجود');
      res.writeHead(f.status, f.headers);
      if (f.status === 416) return res.end();
      return fs.createReadStream(file, { start: f.start, end: f.end }).on('error', () => res.destroy()).pipe(res);
    }
    if (p.startsWith('/api/')) return json(res, 200, await core.api(ctx, res, req.method, p, url.searchParams, () => readBody(req)));
    if (req.method !== 'GET') core.fail(405, 'غير مسموح');
    serveStatic(res, p);
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'خطأ في الخادم' });
    req.resume();
  }
}

function upgrade(req, raw) {
  const auth = req.url === '/ws' && core.socketAuth(context(req));
  if (!auth) return raw.destroy();
  const socket = ws.accept(req, raw);
  if (!socket) return;
  socket.on('message', text => core.receive(socket, text));
  socket.on('close', () => core.detach(socket));
  core.attach(socket, auth);
}

setInterval(() => {
  for (const s of core.sockets.values()) s.alive ? s.ping() : s.destroy();
  core.sweep();
}, 25000).unref();

function listen(server, port, label) {
  server.on('upgrade', upgrade);
  server.requestTimeout = 10 * 60 * 1000;
  server.on('error', e => {
    console.error(e.code === 'EADDRINUSE' ? `المنفذ ${port} مستخدم. أغلق البرنامج الآخر أو غيّر المنفذ في config.json` : e.message);
    if (label === 'http') process.exit(1);
  });
  server.listen(port, '0.0.0.0');
}

listen(http.createServer(handle), PORT, 'http');
let secure = false;
if (HTTPS_PORT) {
  try { listen(https.createServer(certs.load(path.join(DATA, 'certs')), handle), HTTPS_PORT, 'https'); secure = true; }
  catch (e) { console.error('تعذّر تشغيل HTTPS:', e.message); }
}
console.log('\n  مجلس يعمل الآن (Majlis is running)\n');
console.log(`  This computer : http://localhost:${PORT}`);
if (secure) for (const ip of certs.lanIPs()) console.log(`  Same Wi-Fi    : https://${ip}:${HTTPS_PORT}`);
console.log('\n  Press Ctrl+C to stop\n');

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { store.flush(); process.exit(0); });
process.on('exit', () => store.flush());
