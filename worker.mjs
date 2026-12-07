// مجلس على Cloudflare Workers: الملفات الثابتة من public/ والباقي داخل Durable Object واحد
import createCore from '../lib/core.js';
import config from '../config.json';
import { SqlStore } from './store.mjs';

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }
});

export class Majlis {
  constructor(state, env) {
    this.store = new SqlStore(state.storage);
    let iceServers = config.iceServers;
    // يمكن إضافة خادم TURN من لوحة Cloudflare بمتغيّر سرّي اسمه ICE_SERVERS
    if (env.ICE_SERVERS) { try { iceServers = JSON.parse(env.ICE_SERVERS); } catch { console.error('ICE_SERVERS ليس JSON صالحاً'); } }
    this.core = createCore(this.store, { ...config, iceServers, maxUploadMB: Math.min(config.maxUploadMB || 20, 20) });
    this.timer = null;
  }

  async fetch(request) {
    const core = this.core;
    const url = new URL(request.url);
    const p = url.pathname;
    const headers = Object.fromEntries(request.headers);
    headers.host = url.host;
    const ctx = { headers, secure: url.protocol === 'https:', ip: headers['cf-connecting-ip'] || 'local' };
    try {
      if (p === '/ws') return this.socket(request, ctx);
      if (request.method !== 'GET' && !core.sameOrigin(ctx)) core.fail(403, 'طلب مرفوض');
      const user = () => core.authUser(ctx) || core.fail(401, 'سجّل الدخول أولاً');
      let m;
      if (request.method === 'POST' && (m = /^\/api\/rooms\/([\w-]+)\/upload$/.exec(p))) {
        const u = core.prepareUpload(user(), m[1], url.searchParams, headers);
        const bytes = await this.readLimited(request, core.MAX_UPLOAD);
        this.store.writeFile(u.id, bytes);
        return json(200, core.finishUpload(u, bytes.byteLength));
      }
      if (request.method === 'GET' && (m = /^\/files\/([\w-]+)$/.exec(p))) {
        const f = core.fileInfo(user(), m[1], headers.range);
        if (f.status === 416) return new Response(null, f);
        const body = this.store.readFile(m[1], f.start, f.end);
        if (!body) core.fail(404, 'الملف غير موجود');
        return new Response(body, { status: f.status, headers: f.headers });
      }
      if (p.startsWith('/api/')) {
        const extra = {};
        const res = { setHeader: (k, v) => { extra[k] = v; } };
        const out = await core.api(ctx, res, request.method, p, url.searchParams, () => request.text());
        return json(200, out, extra);
      }
      return json(404, { error: 'غير موجود' });
    } catch (e) {
      if (!e.status) console.error(e);
      return json(e.status || 500, { error: e.status ? e.message : 'خطأ في الخادم' });
    }
  }

  async readLimited(request, max) {
    const chunks = [];
    let size = 0;
    if (request.body) for await (const c of request.body) {
      size += c.byteLength;
      if (size > max) this.core.fail(413, this.core.tooBig);
      chunks.push(c);
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.byteLength; }
    return out;
  }

  socket(request, ctx) {
    const core = this.core;
    const auth = core.socketAuth(ctx);
    if (!auth || request.headers.get('Upgrade') !== 'websocket') return json(401, { error: 'غير مسموح' });
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const socket = {
      send: data => { try { server.send(JSON.stringify(data)); } catch {} },
      destroy: () => { try { server.close(1000); } catch {} core.detach(socket); }
    };
    server.addEventListener('message', e => { if (e.data === '{"type":"ping"}') socket.seenAt = Date.now(); core.receive(socket, e.data); });
    server.addEventListener('close', () => socket.destroy());
    server.addEventListener('error', () => socket.destroy());
    core.attach(socket, auth);
    // المتصفح يرسل نبضة كل 30 ثانية، ونغلق الاتصال الميت
    this.timer ||= setInterval(() => {
      for (const s of core.sockets.values()) if (Date.now() - s.seenAt > 150000) s.destroy();
      core.sweep();
      if (!core.sockets.size) { clearInterval(this.timer); this.timer = null; }
    }, 30000);
    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === '/ws' || path.startsWith('/api/') || path.startsWith('/files/'))
      return env.MAJLIS.get(env.MAJLIS.idFromName('main'), { locationHint: 'me' }).fetch(request);
    return env.ASSETS.fetch(request);
  }
};
