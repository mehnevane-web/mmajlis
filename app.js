'use strict';
const App = {
  me: null, rooms: new Map(), current: null, messages: [], more: false, iceServers: [], emojis: [], maxUploadMB: 25,
  ws: null, typing: new Map(), drafts: new Map(), replyTo: null, editing: null, recorder: null, ui: {}, retry: 1000, loadToken: 0,

  user(id) { for (const r of this.rooms.values()) { const u = r.members.find(m => m.id === id); if (u) return u; } return id === this.me?.id ? this.me : null; },
  userName(id) { return this.user(id)?.name || 'عضو سابق'; },
  roomName(id) { return this.rooms.get(id)?.name || 'غرفة'; },
  connected() { return this.ws?.readyState === 1; },
  sendWs(data) { if (this.connected()) this.ws.send(JSON.stringify(data)); },
  notify(title, body) {
    if (document.hidden && window.Notification && Notification.permission === 'granted') {
      try { const n = new Notification(title, { body, icon: '/icon.svg' }); n.onclick = () => { window.focus(); n.close(); }; } catch {}
    }
  }
};

async function api(url, body) {
  let res;
  try {
    res = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error('لا يوجد اتصال بالخادم'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && App.me && url !== '/api/login') location.reload();
    throw new Error(data.error || 'حدث خطأ');
  }
  return data;
}
const attempt = async fn => { try { return await fn(); } catch (e) { toast(e.message, true); } };

// ---------- المظهر ----------
const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } };
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  pref('theme', t);
}
applyTheme(pref('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

const brand = () => h('div', { class: 'brand' }, h('img', { src: '/icon.svg', alt: '' }), h('span', null, 'مجلس'));

// ---------- الدخول ----------
function showAuth(mode = 'login') {
  const reg = mode === 'register';
  const error = h('p', { class: 'form-error', role: 'alert' });
  const field = (label, props) => h('label', { class: 'field' }, h('span', null, label), h('input', props));
  const submit = h('button', { class: 'btn primary wide', type: 'submit' }, reg ? 'إنشاء الحساب' : 'دخول');
  const form = h('form', {
    class: 'auth-form',
    onsubmit: async e => {
      e.preventDefault();
      submit.disabled = true;
      error.textContent = '';
      try {
        await api('/api/' + mode, Object.fromEntries(new FormData(form)));
        await boot();
      } catch (err) { error.textContent = err.message; submit.disabled = false; }
    }
  },
    h('h2', null, reg ? 'حساب جديد' : 'أهلاً بعودتك'),
    reg ? field('اسمك الذي يراه أصدقاؤك', { name: 'name', maxLength: 30, autocomplete: 'name', required: true }) : null,
    field('اسم المستخدم', { name: 'username', maxLength: 20, autocomplete: 'username', required: true, dir: 'auto', autocapitalize: 'off' }),
    field('كلمة المرور', { name: 'password', type: 'password', minLength: 6, autocomplete: reg ? 'new-password' : 'current-password', required: true }),
    error, submit,
    h('p', { class: 'switch' }, reg ? 'عندك حساب؟ ' : 'أول مرة هنا؟ ',
      h('button', { type: 'button', class: 'link', onclick: () => showAuth(reg ? 'login' : 'register') }, reg ? 'سجّل الدخول' : 'أنشئ حساباً')));
  const invite = new URLSearchParams(location.search).get('join');
  document.getElementById('app').replaceChildren(
    h('main', { class: 'auth' },
      h('section', { class: 'auth-hero' },
        brand(),
        h('div', null,
          h('h1', null, 'مجلسك مفتوح لأصحابك'),
          h('p', null, invite ? 'وصلتك دعوة. سجّل الدخول أو أنشئ حساباً وستدخل الغرفة مباشرة.' : 'أنشئ غرفة، أرسل رمزها لمن تحب، وتحدثوا كتابةً وصوتاً وصورة.')),
        codeTiles(invite ? invite.toUpperCase().slice(0, 6) : 'MAJLIS', 'hero-code')),
      h('section', { class: 'auth-side' }, form)));
  form.querySelector('input').focus();
}
const codeTiles = (code, cls = '') => h('div', { class: 'code ' + cls, dir: 'ltr', 'aria-label': 'رمز ' + code }, [...code].map(c => h('b', null, c)));

// ---------- الهيكل الرئيسي ----------
function buildShell() {
  const ui = App.ui = {};
  ui.list = h('nav', { class: 'room-list', 'aria-label': 'الغرف' });
  ui.filter = h('input', { type: 'search', placeholder: 'ابحث عن غرفة', 'aria-label': 'ابحث عن غرفة', oninput: renderList });
  ui.me = h('div', { class: 'me' });
  ui.net = h('div', { class: 'net', hidden: true }, 'انقطع الاتصال، نحاول من جديد…');
  ui.main = h('main', { class: 'chat' });
  ui.panel = h('aside', { class: 'panel', 'aria-label': 'تفاصيل الغرفة' });
  ui.shell = h('div', { class: 'shell' },
    h('aside', { class: 'side' },
      h('header', null, brand(), h('div', { class: 'sadu' })),
      h('div', { class: 'side-actions' },
        h('button', { class: 'btn gold', onclick: createRoom }, icon('plus'), 'غرفة جديدة'),
        h('button', { class: 'btn outline', onclick: () => joinRoom() }, icon('door'), 'دخول برمز')),
      h('div', { class: 'side-search' }, icon('search'), ui.filter),
      ui.list, ui.me),
    ui.main, ui.panel, ui.net);
  document.getElementById('app').replaceChildren(ui.shell);
  renderMe();
}
function renderMe() {
  App.ui.me.replaceChildren(
    avatar(App.me),
    h('div', { class: 'grow' }, h('strong', { dir: 'auto' }, App.me.name), h('small', { dir: 'auto' }, '@' + App.me.username)),
    iconBtn(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', 'تغيير المظهر', () => { applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); renderMe(); }),
    iconBtn('gear', 'الإعدادات', settings));
}

function preview(m) {
  if (!m) return 'لا توجد رسائل بعد';
  if (m.type === 'system') return m.text;
  const who = m.userId === App.me.id ? 'أنت' : App.userName(m.userId);
  const what = m.deleted ? 'رسالة محذوفة' : m.file ? ({ image: 'صورة', video: 'مقطع فيديو', voice: 'رسالة صوتية', audio: 'ملف صوتي' }[m.file.kind] || m.file.name) : m.text;
  return `${who}: ${what}`;
}
function renderList() {
  const q = App.ui.filter.value.trim().toLowerCase();
  const rooms = [...App.rooms.values()]
    .filter(r => r.name.toLowerCase().includes(q))
    .sort((a, b) => (b.last?.createdAt || b.createdAt) - (a.last?.createdAt || a.createdAt));
  App.ui.list.replaceChildren(...rooms.map(r => h('button', {
    class: 'room' + (r.id === App.current ? ' active' : ''), 'aria-current': r.id === App.current ? 'true' : null,
    onclick: () => openRoom(r.id)
  },
    roomBadge(r),
    h('span', { class: 'grow' },
      h('span', { class: 'line' }, h('strong', { dir: 'auto' }, r.name), h('time', null, r.last ? listTime(r.last.createdAt) : '')),
      h('span', { class: 'line' },
        h('small', { dir: 'auto', class: r.call ? 'live' : '' }, r.call ? 'مكالمة جارية الآن' : preview(r.last)),
        r.unread ? h('em', { class: 'badge' }, r.unread > 99 ? '99+' : r.unread) : null)))));
  if (!rooms.length) App.ui.list.append(h('p', { class: 'list-empty' }, q ? 'لا توجد غرفة بهذا الاسم' : 'غرفك ستظهر هنا'));
  const total = [...App.rooms.values()].reduce((n, r) => n + r.unread, 0);
  document.title = total ? `(${total}) مجلس` : 'مجلس';
}
function roomBadge(r, size = '') {
  const hue = [...r.id].reduce((n, c) => n + c.charCodeAt(0), 0) % 8;
  return h('span', { class: `room-badge c${hue} ${size}` }, Array.from(r.name)[0]);
}

// ---------- المحادثة ----------
function showEmpty() {
  App.current = null;
  App.messages = [];
  App.ui.shell.classList.remove('in-room', 'with-panel');
  App.ui.panel.replaceChildren();
  App.ui.main.replaceChildren(h('div', { class: 'welcome' },
    h('div', { class: 'welcome-mark' }, h('img', { src: '/icon.svg', alt: '' })),
    h('h1', null, App.rooms.size ? 'اختر غرفة لتبدأ الحديث' : `أهلاً ${App.me.name}`),
    h('p', null, App.rooms.size ? 'أو أنشئ غرفة جديدة وادعُ أصدقاءك إليها.' : 'أنشئ غرفتك الأولى وأرسل رمزها لصديقك، أو ادخل برمز وصلك منه.'),
    h('div', { class: 'row center' },
      h('button', { class: 'btn primary', onclick: createRoom }, icon('plus'), 'أنشئ غرفة'),
      h('button', { class: 'btn ghost', onclick: () => joinRoom() }, icon('door'), 'ادخل برمز'))));
  renderList();
}

async function openRoom(id) {
  const room = App.rooms.get(id);
  if (!room) return showEmpty();
  stopRecording(false);
  if (App.current && App.ui.input && !App.editing) App.drafts.set(App.current, App.ui.input.value);
  Object.assign(App, { current: id, messages: [], more: false, replyTo: null, editing: null });
  const token = ++App.loadToken;
  const ui = App.ui;
  ui.shell.classList.add('in-room');
  ui.head = h('header', { class: 'chat-head' });
  ui.callBar = h('div', { class: 'call-bar', hidden: true });
  ui.scroller = h('div', { class: 'scroller', onscroll: onScroll }, h('div', { class: 'loading' }, 'جارٍ تحميل المحادثة…'));
  ui.jump = iconBtn('down', 'إلى آخر رسالة', () => toBottom(), 'jump');
  ui.jump.hidden = true;
  ui.typing = h('div', { class: 'typing', 'aria-live': 'polite' });
  ui.composer = buildComposer();
  ui.main.replaceChildren(ui.head, ui.callBar, h('div', { class: 'stream' }, ui.scroller, ui.jump), ui.typing, ui.composer);
  ui.main.ondragover = e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); };
  ui.main.ondrop = e => { e.preventDefault(); [...e.dataTransfer.files].forEach(f => uploadFile(f)); };
  ui.input.value = App.drafts.get(id) || '';
  autosize();
  renderHead(); renderPanel(); renderList(); renderTyping();
  if (matchMedia('(pointer: fine)').matches) ui.input.focus();
  await attempt(async () => {
    const data = await api(`/api/rooms/${id}/messages`);
    if (token !== App.loadToken) return;
    // ندمج ما وصل مباشرة أثناء التحميل
    const have = new Set(data.messages.map(m => m.id));
    App.messages = [...data.messages, ...App.messages.filter(m => !have.has(m.id))];
    App.more = data.more;
    renderMessages();
    toBottom();
    markRead();
  });
}

function renderHead() {
  const r = App.rooms.get(App.current);
  if (!r) return;
  const on = r.members.filter(m => m.online && m.id !== App.me.id).length;
  const other = r.members.find(m => m.id !== App.me.id);
  let sub = `الأعضاء: ${r.members.length}، ${on ? on + ' متصل الآن' : 'لا أحد غيرك متصل'}`;
  if (r.members.length === 1) sub = 'أنت وحدك، أرسل الرمز لصديقك';
  if (r.members.length === 2) sub = other.online ? `${other.name} متصل الآن` : `${other.name} غير متصل، آخر ظهور ${listTime(other.lastSeen)}`;
  App.ui.head.replaceChildren(
    iconBtn('back', 'رجوع', () => { App.loadToken++; showEmpty(); }, 'back'),
    h('button', { class: 'head-title', onclick: togglePanel, title: 'تفاصيل الغرفة' },
      roomBadge(r), h('span', null, h('strong', { dir: 'auto' }, r.name), h('small', null, sub))),
    callButton('phone', 'صوت', 'اتصال صوت فقط', () => Call.start(r.id, false)),
    callButton('video', 'فيديو', 'اتصال صوت وصورة', () => Call.start(r.id, true)),
    iconBtn('search', 'بحث في المحادثة', searchRoom),
    iconBtn('users', 'الأعضاء ورمز الدعوة', togglePanel));
  App.ui.callBar.hidden = !r.call || Call.roomId === r.id;
  if (r.call) App.ui.callBar.replaceChildren(
    h('span', null, `مكالمة جارية: ${r.call.userIds.map(i => App.userName(i)).join('، ')}`),
    h('button', { class: 'btn go small', onclick: () => Call.start(r.id, r.call.video) }, 'انضم'));
}

const callButton = (ic, text, label, onclick) =>
  h('button', { type: 'button', class: 'call-btn', title: label, 'aria-label': label, onclick }, icon(ic), h('span', null, text));

function togglePanel() { App.ui.shell.classList.toggle('with-panel'); renderPanel(); }
function renderPanel() {
  const r = App.rooms.get(App.current);
  if (!r) return;
  const owner = r.ownerId === App.me.id;
  const link = `${location.origin}/?join=${r.code}`;
  const act = (url, body) => attempt(() => api(`/api/rooms/${r.id}/${url}`, body || {}));
  App.ui.panel.replaceChildren(
    h('header', null, h('h2', null, 'تفاصيل الغرفة'), iconBtn('x', 'إغلاق', togglePanel)),
    h('div', { class: 'ticket' },
      h('div', { class: 'sadu' }),
      h('p', null, 'رمز الدخول'),
      codeTiles(r.code),
      h('div', { class: 'row center' },
        h('button', { class: 'btn small ghost', onclick: () => copyText(r.code, 'تم نسخ الرمز') }, icon('copy'), 'نسخ الرمز'),
        h('button', { class: 'btn small primary', onclick: () => shareInvite(r, link) }, icon('share'), 'دعوة صديق'))),
    h('h3', null, `الأعضاء (${r.members.length})`),
    h('ul', { class: 'members' }, r.members.map(m => h('li', null,
      avatar(m, '', true),
      h('span', { class: 'grow' },
        h('strong', { dir: 'auto' }, m.name + (m.id === App.me.id ? ' (أنت)' : '')),
        h('small', null, m.id === r.ownerId ? 'صاحب الغرفة' : m.online ? 'متصل الآن' : 'آخر ظهور ' + listTime(m.lastSeen))),
      owner && m.id !== App.me.id ? iconBtn('x', 'إخراج ' + m.name, () => confirmBox('إخراج عضو', `سيخرج ${m.name} من الغرفة ويتغيّر رمز الدخول.`, 'إخراج العضو', () => act('kick', { userId: m.id }))) : null))),
    h('div', { class: 'panel-actions' },
      owner ? h('button', { class: 'btn ghost wide', onclick: () => askText('اسم الغرفة', r.name, 'حفظ الاسم', name => act('rename', { name })) }, icon('edit'), 'تغيير اسم الغرفة') : null,
      owner ? h('button', { class: 'btn ghost wide', onclick: () => confirmBox('رمز جديد', 'لن يعمل الرمز القديم بعد الآن. الأعضاء الحاليون يبقون في الغرفة.', 'إنشاء رمز جديد', () => act('code')) }, icon('flip'), 'إنشاء رمز جديد') : null,
      h('button', { class: 'btn ghost wide warn', onclick: () => confirmBox('مغادرة الغرفة', 'ستحتاج الرمز لتعود إليها.', 'مغادرة', () => act('leave')) }, icon('door'), 'مغادرة الغرفة'),
      owner ? h('button', { class: 'btn ghost wide warn', onclick: () => confirmBox('حذف الغرفة', 'ستُحذف المحادثة والملفات نهائياً لجميع الأعضاء.', 'حذف نهائي', () => act('delete')) }, icon('trash'), 'حذف الغرفة') : null));
}
async function shareInvite(r, link) {
  const text = `انضم إلى «${r.name}» في مجلس، رمز الغرفة: ${r.code}`;
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { return await navigator.share({ title: 'مجلس', text, url: link }); }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  copyText(`${text}\n${link}`, 'تم نسخ الدعوة، أرسلها لصديقك');
}

// ---------- الرسائل ----------
const nearBottom = () => { const s = App.ui.scroller; return s.scrollHeight - s.scrollTop - s.clientHeight < 140; };
const toBottom = () => { const s = App.ui.scroller; s.scrollTop = s.scrollHeight; };
let loadingMore = false;
async function onScroll() {
  App.ui.jump.hidden = nearBottom();
  if (nearBottom()) markRead();
  const s = App.ui.scroller;
  if (s.scrollTop > 80 || !App.more || loadingMore || !App.messages.length) return;
  loadingMore = true;
  const id = App.current;
  await attempt(async () => {
    const data = await api(`/api/rooms/${id}/messages?before=${App.messages[0].id}`);
    if (id !== App.current) return;
    const before = s.scrollHeight - s.scrollTop;
    App.messages = [...data.messages, ...App.messages];
    App.more = data.more;
    renderMessages();
    s.scrollTop = s.scrollHeight - before;
  });
  loadingMore = false;
}
let readTimer;
function markRead() {
  clearTimeout(readTimer);
  readTimer = setTimeout(() => {
    const r = App.rooms.get(App.current), last = App.messages.at(-1);
    if (!r || !last || document.hidden) return;
    if (r.unread) { r.unread = 0; renderList(); }
    api(`/api/rooms/${r.id}/read`, { id: last.id }).catch(() => {});
  }, 250);
}

function linkify(text) {
  return text.split(/(https?:\/\/[^\s<>"]+)/g).map((part, i) =>
    i % 2 ? h('a', { href: part, target: '_blank', rel: 'noopener noreferrer', dir: 'ltr' }, part) : part);
}
function renderMessages() {
  const r = App.rooms.get(App.current);
  if (!r) return;
  const nodes = [];
  let prev = null;
  for (const m of App.messages) {
    if (!prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString())
      nodes.push(h('div', { class: 'day' }, h('span', null, dayName(m.createdAt))));
    const grouped = prev && prev.type !== 'system' && prev.userId === m.userId && m.createdAt - prev.createdAt < 300000 && new Date(prev.createdAt).toDateString() === new Date(m.createdAt).toDateString();
    nodes.push(m.type === 'system' ? h('div', { class: 'system' }, h('span', null, m.text)) : messageNode(m, r, grouped));
    prev = m;
  }
  if (!App.messages.some(m => m.type !== 'system'))
    nodes.push(h('div', { class: 'first' }, h('p', null, r.members.length > 1 ? 'ابدأ الحديث بكلمة' : 'أرسل هذا الرمز لصديقك ليدخل الغرفة'),
      r.members.length > 1 ? null : codeTiles(r.code),
      r.members.length > 1 ? null : h('button', { class: 'btn primary', onclick: () => shareInvite(r, `${location.origin}/?join=${r.code}`) }, icon('share'), 'دعوة صديق')));
  App.ui.scroller.replaceChildren(h('div', { class: 'messages' }, nodes));
}
function messageNode(m, r, grouped) {
  const mine = m.userId === App.me.id;
  const user = App.user(m.userId);
  const reply = m.replyTo && App.messages.find(x => x.id === m.replyTo);
  const seen = mine && r.members.some(x => x.id !== App.me.id && x.lastRead >= m.id);
  const content = [];
  if (m.deleted) content.push(h('p', { class: 'deleted' }, 'حُذفت هذه الرسالة'));
  else {
    if (m.replyTo) content.push(h('button', { class: 'quote', onclick: () => jumpTo(m.replyTo) },
      h('strong', null, reply ? App.userName(reply.userId) : 'رد'),
      h('span', { dir: 'auto' }, reply ? preview(reply).replace(/^.*?: /, '') : 'رسالة أقدم')));
    if (m.file) content.push(fileNode(m.file));
    if (m.text) content.push(h('p', { class: /^(\p{Extended_Pictographic}|️|‍){1,6}$/u.test(m.text) ? 'big' : '', dir: 'auto' }, linkify(m.text)));
  }
  const bubble = h('div', { class: 'bubble', onclick: e => openFromBubble(e, m), oncontextmenu: e => openFromBubble(e, m) },
    !mine && !grouped && r.members.length > 2 ? h('strong', { class: `author t${user?.color ?? 0}` }, user?.name || 'عضو سابق') : null,
    content,
    h('span', { class: 'meta' }, m.editedAt && !m.deleted ? 'معدّلة ' : '', timeFmt.format(m.createdAt),
      mine && !m.deleted ? h('span', { class: seen ? 'seen' : '', title: seen ? 'شوهدت' : 'أُرسلت' }, icon(seen ? 'checks' : 'check')) : null));
  const reactions = Object.entries(m.reactions || {});
  return h('div', { class: `msg ${mine ? 'mine' : 'theirs'} ${grouped ? 'grouped' : ''}`, 'data-id': m.id },
    mine ? null : grouped ? h('span', { class: 'avatar-space' }) : avatar(user),
    h('div', { class: 'msg-col' },
      bubble,
      reactions.length ? h('div', { class: 'reactions' }, reactions.map(([emoji, ids]) =>
        h('button', { class: ids.includes(App.me.id) ? 'on' : '', title: ids.map(i => App.userName(i)).join('، '), onclick: () => react(m, emoji) }, emoji, h('b', null, ids.length)))) : null),
    m.deleted ? null : iconBtn('more', 'تفاعل وخيارات', e => messageMenu(m, e.currentTarget.parentElement.querySelector('.bubble')), 'msg-more'));
}
function jumpTo(id) {
  const el = App.ui.scroller.querySelector(`[data-id="${id}"]`);
  if (!el) return toast('الرسالة أقدم، مرّر للأعلى لتحميلها');
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1400);
}
const react = (m, emoji) => attempt(() => api(`/api/rooms/${m.roomId}/messages/${m.id}/react`, { emoji }));
const QUICK = 6;
// قائمة عائمة بجانب الرسالة: التفاعلات أولاً ثم الخيارات (مثل تيليجرام)
function messageMenu(m, anchor) {
  const r = App.rooms.get(m.roomId);
  if (!r || m.deleted) return;
  document.querySelector('.pop-layer')?.remove();
  const mine = m.userId === App.me.id;
  const close = () => { layer.remove(); document.removeEventListener('keydown', key); window.removeEventListener('resize', close); };
  const key = e => { if (e.key === 'Escape') close(); };
  const item = (ic, label, fn, cls = '') => h('button', { class: 'menu-item ' + cls, onclick: () => { close(); fn(); } }, icon(ic), label);
  const emojiButton = e => h('button', { class: m.reactions?.[e]?.includes(App.me.id) ? 'on' : '', onclick: () => { close(); react(m, e); } }, e);
  const more = h('button', { class: 'more-emoji', 'aria-label': 'كل التفاعلات', title: 'كل التفاعلات' }, icon('down'));
  const bar = h('div', { class: 'react-bar' }, App.emojis.slice(0, QUICK).map(emojiButton), more);
  const actions = h('div', { class: 'pop-actions' },
    item('reply', 'رد', () => { App.editing = null; App.replyTo = m; renderContext(); App.ui.input.focus(); }),
    m.text ? item('copy', 'نسخ النص', () => copyText(m.text)) : null,
    mine && m.type === 'text' ? item('edit', 'تعديل', () => { App.replyTo = null; App.editing = m; App.ui.input.value = m.text; renderContext(); autosize(); App.ui.input.focus(); }) : null,
    mine || r.ownerId === App.me.id ? item('trash', 'حذف للجميع', () => attempt(() => api(`/api/rooms/${m.roomId}/messages/${m.id}/delete`, {})), 'warn') : null);
  const pop = h('div', { class: 'pop', role: 'dialog', 'aria-label': 'خيارات الرسالة' }, bar, actions);
  const layer = h('div', { class: 'pop-layer', onclick: e => { if (e.target === layer) close(); }, oncontextmenu: e => { e.preventDefault(); close(); } }, pop);
  const rect = anchor.getBoundingClientRect();
  const place = () => {
    const w = pop.offsetWidth, tall = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(mine ? rect.right - w : rect.left, innerWidth - w - 8)) + 'px';
    pop.style.top = Math.max(8, Math.min(rect.top - 56, innerHeight - tall - 8)) + 'px';
  };
  more.onclick = () => { bar.classList.add('all'); bar.replaceChildren(...App.emojis.map(emojiButton)); actions.hidden = true; place(); };
  document.getElementById('layers').append(layer);
  place();
  document.addEventListener('keydown', key);
  window.addEventListener('resize', close);
  pop.querySelector('button').focus({ preventScroll: true });
}
// لمسة أو نقرة أو ضغطة مطوّلة على الفقاعة تفتح التفاعلات
function openFromBubble(e, m) {
  if (e.type === 'click' && (e.target.closest('a,button,video,audio,.voice') || String(getSelection()))) return;
  e.preventDefault();
  messageMenu(m, e.currentTarget);
}

function fileNode(f) {
  const url = '/files/' + f.id;
  const stick = () => { if (nearBottom()) toBottom(); };
  if (f.kind === 'image') return h('button', { class: 'media', onclick: () => viewImage(url, f.name), 'aria-label': 'عرض الصورة' }, h('img', { src: url, alt: f.name, loading: 'lazy', onload: () => { const s = App.ui.scroller; if (s.scrollHeight - s.scrollTop - s.clientHeight < 500) toBottom(); } }));
  if (f.kind === 'video') return h('video', { class: 'media', src: url, controls: true, preload: 'metadata', playsInline: true, onloadedmetadata: stick });
  if (f.kind === 'voice') return voiceNode(url, f.duration);
  if (f.kind === 'audio') return h('audio', { src: url, controls: true, preload: 'none' });
  return h('a', { class: 'file', href: url, download: f.name }, icon('file'), h('span', null, h('strong', { dir: 'auto' }, f.name), h('small', { dir: 'ltr' }, fileSize(f.size))));
}
// مشغّلات الصوت تبقى محفوظة حتى لا ينقطع التشغيل عند إعادة رسم المحادثة
const players = new Map();
function voiceNode(url, duration) {
  if (players.has(url)) return players.get(url);
  const audio = new Audio();
  audio.preload = 'none';
  audio.src = url;
  const bars = h('span', { class: 'wave', dir: 'ltr' });
  let seed = [...url].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  for (let i = 0; i < 28; i++) { seed = (seed * 48271) % 2147483647; bars.append(h('i', { style: `height:${25 + seed % 75}%` })); }
  const label = h('small', null, clock(duration || 0));
  const btn = iconBtn('play', 'تشغيل الرسالة الصوتية', () => audio.paused ? audio.play().catch(() => toast('متصفحك لا يستطيع تشغيل هذا التسجيل', true)) : audio.pause(), 'play');
  const paint = () => {
    const total = duration || (isFinite(audio.duration) ? audio.duration : 0);
    const p = total ? audio.currentTime / total : 0;
    [...bars.children].forEach((b, i) => b.classList.toggle('on', i / 28 < p));
    label.textContent = clock(audio.paused && !audio.currentTime ? total : audio.currentTime);
  };
  audio.onplay = () => { for (const el of players.values()) if (el.audio !== audio) el.audio.pause(); btn.replaceChildren(icon('pause')); };
  audio.onpause = () => btn.replaceChildren(icon('play'));
  audio.ontimeupdate = paint;
  audio.onended = () => { audio.currentTime = 0; paint(); };
  const el = h('div', { class: 'voice' }, btn, bars, label);
  el.audio = audio;
  players.set(url, el);
  return el;
}
function viewImage(url, name) {
  const close = () => { el.remove(); document.removeEventListener('keydown', key); };
  const key = e => { if (e.key === 'Escape') close(); };
  const el = h('div', { class: 'overlay viewer', onclick: close }, h('img', { src: url, alt: name }), iconBtn('x', 'إغلاق', close));
  document.addEventListener('keydown', key);
  document.getElementById('layers').append(el);
}

// ---------- الكتابة والإرسال ----------
function buildComposer() {
  const ui = App.ui;
  ui.context = h('div', { class: 'context', hidden: true });
  let lastTyping = 0;
  ui.input = h('textarea', {
    rows: 1, maxLength: 4000, dir: 'auto', placeholder: 'اكتب رسالتك', 'aria-label': 'اكتب رسالتك', enterkeyhint: 'enter',
    oninput: () => {
      autosize();
      if (Date.now() - lastTyping > 2000) { lastTyping = Date.now(); App.sendWs({ type: 'typing', roomId: App.current }); }
    },
    onkeydown: e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); sendText(); }
      if (e.key === 'Escape') clearContext();
    },
    onpaste: e => { const files = [...e.clipboardData.files]; if (files.length) { e.preventDefault(); files.forEach(f => uploadFile(f)); } }
  });
  const picker = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { [...picker.files].forEach(f => uploadFile(f)); picker.value = ''; } });
  ui.sendBtn = iconBtn('mic', 'تسجيل رسالة صوتية', () => ui.input.value.trim() ? sendText() : startRecording(), 'send');
  ui.sendBtn.onpointerdown = e => { if (ui.input.value.trim()) e.preventDefault(); };
  const emojiPop = h('div', { class: 'emoji-pop', hidden: true },
    '😀 😂 🤣 😊 😍 😘 😎 🤔 😅 😭 😢 😡 🥳 😴 🤝 👍 👎 👏 🙏 💪 ❤️ 💔 🔥 ✨ 🎉 🌹 ☕ ⚽ 🎮 ✅'.split(' ').map(e => h('button', { type: 'button', onclick: () => { ui.input.setRangeText(e, ui.input.selectionStart, ui.input.selectionEnd, 'end'); autosize(); } }, e)));
  const emojiBtn = h('button', { type: 'button', class: 'icon-btn emoji-btn', 'aria-label': 'الرموز التعبيرية', title: 'الرموز التعبيرية', onclick: () => emojiPop.hidden = !emojiPop.hidden }, '☺');
  ui.inputRow = h('div', { class: 'input-row' },
    h('div', { class: 'field-wrap' }, emojiBtn, ui.input, iconBtn('clip', 'إرفاق ملف أو صورة', () => picker.click()), picker),
    ui.sendBtn);
  ui.recordRow = h('div', { class: 'record-row', hidden: true });
  ui.progress = h('div', { class: 'uploads' });
  return h('footer', { class: 'composer' }, ui.progress, ui.context, emojiPop, ui.inputRow, ui.recordRow);
}
function autosize() {
  const t = App.ui.input;
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 140) + 'px';
  const has = !!t.value.trim();
  if (App.ui.sendBtn.dataset.mode !== String(has)) {
    App.ui.sendBtn.dataset.mode = has;
    App.ui.sendBtn.replaceChildren(icon(has ? 'send' : 'mic'));
    App.ui.sendBtn.setAttribute('aria-label', has ? 'إرسال' : 'تسجيل رسالة صوتية');
  }
}
function renderContext() {
  const m = App.editing || App.replyTo;
  const c = App.ui.context;
  c.hidden = !m;
  if (m) c.replaceChildren(icon(App.editing ? 'edit' : 'reply'),
    h('span', { class: 'grow' }, h('strong', null, App.editing ? 'تعديل الرسالة' : 'رد على ' + App.userName(m.userId)), h('small', { dir: 'auto' }, preview(m).replace(/^.*?: /, ''))),
    iconBtn('x', 'إلغاء', clearContext));
}
function clearContext() {
  if (App.editing) { App.ui.input.value = ''; autosize(); }
  App.editing = App.replyTo = null;
  renderContext();
}
async function sendText() {
  const text = App.ui.input.value.trim();
  if (!text) return;
  const room = App.current, editing = App.editing, reply = App.replyTo, input = App.ui.input;
  input.value = '';
  App.drafts.delete(room);
  App.editing = App.replyTo = null;
  renderContext(); autosize();
  try {
    const url = editing ? `/api/rooms/${room}/messages/${editing.id}/edit` : `/api/rooms/${room}/messages`;
    const { message } = await api(url, { text, replyTo: reply?.id });
    editing ? onMessageUpdate(message) : onMessage(message);
  } catch (e) {
    toast(e.message, true);
    if (App.current === room && !App.ui.input.value) { App.ui.input.value = text; App.editing = editing; App.replyTo = reply; renderContext(); autosize(); }
    else App.drafts.set(room, text);
  }
}
function uploadFile(file, extra = {}) {
  if (!file.size) return toast('الملف فارغ', true);
  if (file.size > App.maxUploadMB * 1048576) return toast(`الملف أكبر من ${App.maxUploadMB} ميغابايت`, true);
  const room = App.current;
  const q = new URLSearchParams({ name: file.name || 'ملف', ...extra });
  if (App.replyTo) { q.set('replyTo', App.replyTo.id); App.replyTo = null; renderContext(); }
  const bar = h('progress', { max: 1, value: 0 });
  const row = h('div', { class: 'upload' }, h('span', { dir: 'auto' }, extra.voice ? 'رسالة صوتية' : file.name), bar);
  App.ui.progress.append(row);
  const x = new XMLHttpRequest();
  x.open('POST', `/api/rooms/${room}/upload?${q}`);
  x.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
  x.upload.onprogress = e => { if (e.lengthComputable) bar.value = e.loaded / e.total; };
  x.onloadend = () => {
    row.remove();
    let data = {};
    try { data = JSON.parse(x.responseText); } catch {}
    if (x.status === 200) onMessage(data.message);
    else toast(data.error || 'تعذّر رفع الملف', true);
  };
  x.send(file);
}

let asking = false;
async function startRecording() {
  if (App.recorder || asking) return;
  if (!window.isSecureContext || !navigator.mediaDevices || !window.MediaRecorder) return toast('التسجيل يحتاج رابطاً آمناً https (أو localhost)', true);
  asking = true;
  const room = App.current;
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { return toast('اسمح للموقع باستخدام المايك أولاً', true); }
  finally { asking = false; }
  if (room !== App.current) return stream.getTracks().forEach(t => t.stop());
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : {});
  const chunks = [], started = Date.now();
  const time = h('strong', null, '0:00');
  const timer = setInterval(() => { const s = (Date.now() - started) / 1000; time.textContent = clock(s); if (s >= 600) stopRecording(true); }, 500);
  rec.ondataavailable = e => chunks.push(e.data);
  rec.onstop = () => {
    clearInterval(timer);
    stream.getTracks().forEach(t => t.stop());
    if (!rec.keep) return;
    const mime = (rec.mimeType || 'audio/webm').split(';')[0];
    uploadFile(new File(chunks, 'voice.' + mime.split('/')[1], { type: mime }), { voice: '1', duration: Math.max(1, Math.round((Date.now() - started) / 1000)) });
  };
  rec.start();
  App.recorder = rec;
  App.ui.inputRow.hidden = true;
  App.ui.recordRow.hidden = false;
  App.ui.recordRow.replaceChildren(
    iconBtn('trash', 'إلغاء التسجيل', () => stopRecording(false)),
    h('span', { class: 'rec-dot' }), time, h('span', { class: 'grow muted' }, 'جارٍ التسجيل…'),
    iconBtn('send', 'إرسال التسجيل', () => stopRecording(true), 'send'));
}
function stopRecording(keep) {
  const rec = App.recorder;
  if (!rec) return;
  App.recorder = null;
  rec.keep = keep;
  rec.stop();
  App.ui.inputRow.hidden = false;
  App.ui.recordRow.hidden = true;
}

function renderTyping() {
  if (!App.ui.typing) return;
  const names = [...App.typing.values()].filter(t => t.roomId === App.current).map(t => App.userName(t.userId));
  App.ui.typing.replaceChildren(...(names.length ? [h('span', { class: 'dots' }, h('i'), h('i'), h('i')), `${names.join('، ')} ${names.length > 1 ? 'يكتبون' : 'يكتب'}…`] : []));
}

// ---------- النوافذ ----------
function askText(title, value, action, onOk) {
  modal(title, (body, close) => {
    const input = h('input', { value, maxLength: 40, required: true, dir: 'auto', 'aria-label': title });
    body.append(h('form', { onsubmit: e => { e.preventDefault(); if (input.value.trim()) { close(); onOk(input.value.trim()); } } },
      h('label', { class: 'field' }, input), h('button', { class: 'btn primary wide' }, action)));
  });
}
function createRoom() {
  askText('اسم الغرفة الجديدة', '', 'إنشاء الغرفة', name => attempt(async () => {
    const { room } = await api('/api/rooms', { name });
    App.rooms.set(room.id, room);
    await openRoom(room.id);
    App.ui.shell.classList.add('with-panel');
    renderPanel();
  }));
}
function joinRoom(prefill = '') {
  modal('ادخل برمز الغرفة', (body, close) => {
    const error = h('p', { class: 'form-error', role: 'alert' });
    const tiles = h('div', { class: 'code input-tiles', dir: 'ltr', 'aria-hidden': 'true' });
    const input = h('input', { class: 'code-input', maxLength: 12, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', dir: 'ltr', 'aria-label': 'رمز الغرفة من 6 خانات' });
    const paint = () => {
      input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      tiles.replaceChildren(...Array.from({ length: 6 }, (_, i) => h('b', { class: i === input.value.length ? 'next' : '' }, input.value[i] || '')));
    };
    input.oninput = paint;
    input.value = prefill;
    paint();
    body.append(h('p', { class: 'muted' }, 'اطلب من صديقك الرمز المكوّن من 6 خانات.'),
      h('form', {
        onsubmit: async e => {
          e.preventDefault();
          if (input.value.length < 6) return error.textContent = 'الرمز مكوّن من 6 خانات';
          try {
            const { room } = await api('/api/join', { code: input.value });
            App.rooms.set(room.id, room);
            close();
            openRoom(room.id);
          } catch (err) { error.textContent = err.message; }
        }
      }, h('div', { class: 'code-field' }, tiles, input), error, h('button', { class: 'btn primary wide' }, 'دخول الغرفة')));
  });
}
function searchRoom() {
  const id = App.current;
  modal('بحث في المحادثة', body => {
    const results = h('div', { class: 'results' });
    let timer, n = 0;
    const input = h('input', {
      type: 'search', dir: 'auto', placeholder: 'اكتب كلمة', 'aria-label': 'كلمة البحث',
      oninput: () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          const q = input.value.trim(), mine = ++n;
          if (!q) return results.replaceChildren();
          await attempt(async () => {
            const { messages } = await api(`/api/rooms/${id}/messages?q=${encodeURIComponent(q)}`);
            if (mine !== n) return;
            results.replaceChildren(...(messages.length ? messages.reverse().map(m => h('div', { class: 'result' },
              h('strong', null, App.userName(m.userId)), h('time', null, `${dayName(m.createdAt)} ${timeFmt.format(m.createdAt)}`),
              h('p', { dir: 'auto' }, m.text || m.file?.name))) : [h('p', { class: 'muted' }, 'لا توجد نتائج')]));
          });
        }, 250);
      }
    });
    body.append(h('label', { class: 'field' }, input), results);
  });
}
function settings() {
  modal('الإعدادات', (body, close) => {
    let color = App.me.color;
    const name = h('input', { value: App.me.name, maxLength: 30, dir: 'auto', required: true });
    const oldPw = h('input', { type: 'password', autocomplete: 'current-password' });
    const newPw = h('input', { type: 'password', autocomplete: 'new-password' });
    const swatches = h('div', { class: 'swatches' }, Array.from({ length: 8 }, (_, i) => h('button', {
      type: 'button', class: `c${i}` + (i === color ? ' on' : ''), 'aria-label': 'لون ' + (i + 1),
      onclick: e => { color = i; [...swatches.children].forEach(c => c.classList.toggle('on', c === e.currentTarget)); }
    })));
    const sound = h('input', { type: 'checkbox', checked: Sound.on, onchange: () => pref('sound', sound.checked ? 'on' : 'off') });
    const notif = window.Notification && Notification.permission !== 'granted'
      ? h('button', { type: 'button', class: 'btn ghost wide', onclick: async () => { const p = await Notification.requestPermission(); if (p === 'granted') { toast('تم تفعيل الإشعارات'); notif.remove(); } else toast('الإشعارات محجوبة من إعدادات المتصفح', true); } }, 'تفعيل إشعارات المتصفح') : null;
    body.append(h('form', {
      onsubmit: async e => {
        e.preventDefault();
        await attempt(async () => {
          const { user } = await api('/api/profile', { name: name.value, color, password: oldPw.value, newPassword: newPw.value });
          App.me = user;
          close(); renderMe(); toast('تم حفظ التغييرات');
        });
      }
    },
      h('label', { class: 'field' }, h('span', null, 'الاسم'), name),
      h('div', { class: 'field' }, h('span', null, 'لونك'), swatches),
      h('details', null, h('summary', null, 'تغيير كلمة المرور'),
        h('label', { class: 'field' }, h('span', null, 'الحالية'), oldPw),
        h('label', { class: 'field' }, h('span', null, 'الجديدة'), newPw)),
      h('label', { class: 'check' }, sound, 'صوت عند وصول رسالة'),
      notif,
      h('button', { class: 'btn primary wide' }, 'حفظ التغييرات'),
      h('button', { type: 'button', class: 'btn ghost wide warn', onclick: async () => { Call.end(); await attempt(() => api('/api/logout', {})); location.href = '/'; } }, 'تسجيل الخروج')));
  });
}

// ---------- الأحداث المباشرة ----------
function onMessage(m) {
  const r = App.rooms.get(m.roomId);
  if (!r) return;
  const seen = App.current === m.roomId ? App.messages.some(x => x.id === m.id) : r.last?.id >= m.id;
  if (seen) return;
  r.last = m;
  const key = m.userId + m.roomId;
  if (App.typing.has(key)) { clearTimeout(App.typing.get(key).timer); App.typing.delete(key); renderTyping(); }
  const mine = m.userId === App.me.id;
  const watching = App.current === m.roomId && !document.hidden;
  if (App.current === m.roomId) {
    const stick = mine || nearBottom();
    App.messages.push(m);
    App.messages.sort((a, b) => a.id - b.id);
    renderMessages();
    if (stick) { toBottom(); markRead(); }
  }
  if (!mine && m.type !== 'system') {
    if (!watching) { r.unread++; Sound.pop(); App.notify(r.name, preview(m)); }
  }
  renderList();
}
function onMessageUpdate(m) {
  const r = App.rooms.get(m.roomId);
  if (!r) return;
  if (r.last?.id === m.id) r.last = m;
  if (App.current === m.roomId) {
    const i = App.messages.findIndex(x => x.id === m.id);
    if (i >= 0) { App.messages[i] = m; const stick = nearBottom(); renderMessages(); if (stick) toBottom(); }
  }
  renderList();
}
function refreshRoomViews(roomId) {
  renderList();
  if (App.current === roomId) { renderHead(); renderPanel(); }
  Call.render();
}
function onEvent(m) {
  if (m.type === 'message') return onMessage(m.message);
  if (m.type === 'message:update') return onMessageUpdate(m.message);
  if (m.type === 'room') {
    App.rooms.set(m.room.id, m.room);
    if (App.current === m.room.id) renderMessages();
    return refreshRoomViews(m.room.id);
  }
  if (m.type === 'room:removed') {
    App.rooms.delete(m.roomId);
    if (Call.roomId === m.roomId) Call.end(false);
    if (Call.ringing?.roomId === m.roomId) Call.stopRing();
    if (App.current === m.roomId) { App.loadToken++; showEmpty(); } else renderList();
    return;
  }
  if (m.type === 'presence') {
    for (const r of App.rooms.values()) { const u = r.members.find(x => x.id === m.user.id); if (u) Object.assign(u, m.user); }
    return refreshRoomViews(App.current);
  }
  if (m.type === 'read') {
    const member = App.rooms.get(m.roomId)?.members.find(x => x.id === m.userId);
    if (member) member.lastRead = m.id;
    if (App.current === m.roomId && m.userId !== App.me.id) { const stick = nearBottom(); renderMessages(); if (stick) toBottom(); }
    return;
  }
  if (m.type === 'typing') {
    const key = m.userId + m.roomId;
    clearTimeout(App.typing.get(key)?.timer);
    App.typing.set(key, { ...m, timer: setTimeout(() => { App.typing.delete(key); renderTyping(); }, 3500) });
    return renderTyping();
  }
  if (m.type === 'call:state') {
    const r = App.rooms.get(m.roomId);
    if (r) { r.call = m.call; refreshRoomViews(m.roomId); }
  }
  if (m.type.startsWith('call:')) Call.signal(m);
}

let pingTimer, wasConnected = false;
function connect() {
  const socket = App.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  socket.onopen = async () => {
    App.retry = 1000;
    App.ui.net.hidden = true;
    clearInterval(pingTimer);
    pingTimer = setInterval(() => App.sendWs({ type: 'ping' }), 30000);
    if (wasConnected) await attempt(resync);
    wasConnected = true;
  };
  socket.onmessage = e => onEvent(JSON.parse(e.data));
  socket.onclose = () => {
    clearInterval(pingTimer);
    App.ui.net.hidden = false;
    if (Call.roomId) { Call.end(false); toast('انقطعت المكالمة بسبب الاتصال', true); }
    Call.stopRing();
    setTimeout(connect, App.retry);
    App.retry = Math.min(App.retry * 2, 15000);
  };
}
async function resync() {
  const state = await api('/api/state');
  App.me = state.user;
  App.rooms = new Map(state.rooms.map(r => [r.id, r]));
  if (App.current && App.rooms.has(App.current)) {
    const id = App.current;
    const data = await api(`/api/rooms/${id}/messages`);
    if (id !== App.current) return;
    App.messages = data.messages; App.more = data.more;
    renderMessages(); renderHead(); renderPanel(); renderList(); toBottom(); markRead();
  } else showEmpty();
}

async function boot() {
  let state;
  try { state = await api('/api/state'); }
  catch (e) {
    showAuth();
    if (e.message === 'لا يوجد اتصال بالخادم') toast(e.message, true);
    return;
  }
  App.me = state.user;
  App.iceServers = state.iceServers;
  App.emojis = state.emojis;
  App.maxUploadMB = state.maxUploadMB;
  App.rooms = new Map(state.rooms.map(r => [r.id, r]));
  buildShell();
  showEmpty();
  connect();
  const code = new URLSearchParams(location.search).get('join');
  if (code) {
    history.replaceState(null, '', '/');
    await attempt(async () => {
      const { room } = await api('/api/join', { code });
      App.rooms.set(room.id, room);
      await openRoom(room.id);
    });
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && App.current) markRead(); });
window.addEventListener('pagehide', () => Call.end());
boot();
