'use strict';
// اختبار سريع: يشغّل الخادم ببيانات مؤقتة ويجرّب التسجيل والغرف والرسائل والملفات
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'majlis-'));
const PORT = 3987, base = `http://localhost:${PORT}`;
const start = () => spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, HTTPS_PORT: '0', DATA_DIR: dir }, stdio: 'inherit' });
const wait = ms => new Promise(r => setTimeout(r, ms));
async function call(cookie, url, body, headers) {
  const res = await fetch(base + url, body === undefined ? { headers: { cookie } } : { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...headers }, body: headers ? body : JSON.stringify(body) });
  return { status: res.status, cookie: (res.headers.get('set-cookie') || '').split(';')[0], res, data: res.headers.get('content-type')?.includes('json') ? await res.json() : null };
}
(async () => {
  let server = start();
  try {
    await wait(700);
    const a = await call('', '/api/register', { username: 'ali', name: 'علي', password: 'secret1' });
    const b = await call('', '/api/register', { username: 'sara', name: 'سارة', password: 'secret2' });
    const c = await call('', '/api/register', { username: 'omar', name: 'عمر', password: 'secret3' });
    assert(a.cookie && b.cookie);
    const { room } = (await call(a.cookie, '/api/rooms', { name: 'الأصدقاء' })).data;
    assert.strictEqual(room.code.length, 6);
    assert.strictEqual((await call(b.cookie, '/api/join', { code: room.code.toLowerCase() })).status, 200);
    const sent = (await call(a.cookie, `/api/rooms/${room.id}/messages`, { text: 'هلا' })).data.message;
    assert.strictEqual((await call(c.cookie, `/api/rooms/${room.id}/messages`)).status, 404, 'غير العضو لا يقرأ');
    assert.strictEqual((await call(b.cookie, `/api/rooms/${room.id}/messages/${sent.id}/edit`, { text: 'x' })).status, 403);
    const up = await call(a.cookie, `/api/rooms/${room.id}/upload?name=a.txt`, 'hello', { 'content-type': 'text/plain' });
    const file = '/files/' + up.data.message.file.id;
    assert.strictEqual(await (await call(b.cookie, file)).res.text(), 'hello');
    assert.strictEqual((await call(c.cookie, file)).status, 404);
    assert.strictEqual((await fetch(base + '/..%2fserver.js')).status, 404);
    // إعادة التشغيل: كل شيء يبقى محفوظاً
    server.kill('SIGINT'); await wait(500); server = start(); await wait(700);
    const state = (await call(b.cookie, '/api/state')).data;
    assert.strictEqual(state.rooms[0].members.length, 2);
    const msgs = (await call(b.cookie, `/api/rooms/${room.id}/messages`)).data.messages;
    assert(msgs.some(m => m.text === 'هلا'));
    console.log('\n✅ كل الاختبارات نجحت');
  } catch (e) { console.error('❌', e); process.exitCode = 1; }
  finally { server.kill('SIGINT'); await wait(300); fs.rmSync(dir, { recursive: true, force: true }); }
})();
