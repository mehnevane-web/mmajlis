'use strict';
// أدوات الواجهة: إنشاء العناصر بأمان (بدون innerHTML لمحتوى المستخدمين)، الأيقونات، النوافذ
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat(9).filter(c => c != null && c !== false && c !== ''));
  return el;
}

const ICONS = {
  send: 'M21 12 3 4l3 8-3 8zM6 12h15',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  micOff: 'M9 9v2a3 3 0 0 0 5 2M15 10V6a3 3 0 0 0-6-1M5 11a7 7 0 0 0 11 6M19 11a7 7 0 0 1-.5 2.5M12 18v3M3 3l18 18',
  video: 'M3 7a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM15 10l6-3v10l-6-3',
  videoOff: 'M10 5h3a2 2 0 0 1 2 2v3l6-3v10M15 15v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M3 3l18 18',
  phone: 'M5 4h4l2 5-2.500 1.500a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
  hang: 'M3 14c5-5 13-5 18 0l-2 3-4-1.500v-3a10 10 0 0 0-6 0v3L5 17z',
  screen: 'M3 5h18v11H3zM8 20h8M12 16v4M9 11l3-3 3 3M12 8v5',
  flip: 'M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5',
  clip: 'M20 11l-8.500 8.500a5 5 0 0 1-7-7L13 4a3.500 3.500 0 0 1 5 5l-8.500 8.500a2 2 0 0 1-3-3L14 7',
  plus: 'M12 5v14M5 12h14',
  door: 'M14 4h5v16h-5M4 12h11M11 8l4 4-4 4',
  gear: 'M4 6h9M19 6h1M4 12h2M12 12h8M4 18h11M21 18h-1M16 4v4M9 10v4M18 16v4',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.500a4 4 0 0 1 0 7.500M18 14.500a7 7 0 0 1 4 6.500',
  back: 'M9 5l7 7-7 7',
  x: 'M6 6l12 12M18 6 6 18',
  reply: 'M10 8 5 12l5 4M5 12h9a5 5 0 0 1 5 5v2',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  play: 'M8 5l11 7-11 7z',
  pause: 'M8 5v14M16 5v14',
  check: 'M4 12.500l5 5L20 6.500',
  checks: 'M2 12.500l5 5L17 7M12 16.500l1 1L23 7',
  moon: 'M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500 19 19M5 19l1.500-1.500M17.500 6.500 19 5',
  share: 'M12 15V3M8 7l4-4 4 4M5 12v8h14v-8',
  down: 'M6 9l6 6 6-6',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  shrink: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5'
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon icon-' + name);
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
}
const iconBtn = (name, label, onclick, cls = '') =>
  h('button', { class: 'icon-btn ' + cls, type: 'button', title: label, 'aria-label': label, onclick }, icon(name));

function avatar(user, size = '', dot = false) {
  const letter = Array.from((user?.name || '؟').trim())[0] || '؟';
  return h('span', { class: `avatar c${user?.color ?? 0} ${size}` }, letter, dot && user?.online ? h('i', { class: 'dot', title: 'متصل' }) : null);
}

function toast(text, bad = false) {
  const t = h('div', { class: 'toast' + (bad ? ' bad' : '') }, text);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), bad ? 5000 : 2600);
}

function modal(title, build) {
  const returnTo = document.activeElement;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', key); returnTo?.focus?.(); };
  const key = e => { if (e.key === 'Escape') close(); };
  const body = h('div', { class: 'modal-body' });
  const wrap = h('div', { class: 'overlay', onmousedown: e => { if (e.target === wrap) close(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'sadu' }),
      h('header', null, h('h2', null, title), iconBtn('x', 'إغلاق', close)),
      body));
  build(body, close);
  document.getElementById('layers').append(wrap);
  document.addEventListener('keydown', key);
  (body.querySelector('input') || wrap.querySelector('button')).focus();
  return close;
}

function confirmBox(title, text, action, onYes) {
  modal(title, (body, close) => body.append(
    h('p', { class: 'muted' }, text),
    h('div', { class: 'row' },
      h('button', { class: 'btn danger', onclick: () => { close(); onYes(); } }, action),
      h('button', { class: 'btn ghost', onclick: close }, 'إلغاء'))));
}

async function copyText(text, done = 'تم النسخ') {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = h('textarea', { class: 'offscreen' }, text);
    document.body.append(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    if (!ok) return toast('تعذّر النسخ، انسخه يدوياً: ' + text, true);
  }
  toast(done);
}

const timeFmt = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { hour: 'numeric', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' });
const shortFmt = new Intl.DateTimeFormat('ar-IQ-u-nu-latn', { day: 'numeric', month: 'numeric' });
function dayName(ts) {
  const d = new Date(ts).toDateString();
  if (d === new Date().toDateString()) return 'اليوم';
  if (d === new Date(Date.now() - 864e5).toDateString()) return 'أمس';
  return dayFmt.format(ts);
}
const listTime = ts => new Date(ts).toDateString() === new Date().toDateString() ? timeFmt.format(ts) : shortFmt.format(ts);
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const fileSize = n => n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB';

// أصوات مولّدة داخل المتصفح (بدون ملفات صوتية)
const Sound = {
  ctx: null, ringTimer: null,
  get on() { try { return localStorage.getItem('sound') !== 'off'; } catch { return true; } },
  unlock() {
    const A = window.AudioContext || window.webkitAudioContext;
    if (!A) return;
    this.ctx ||= new A();
    if (this.ctx.state === 'suspended') this.ctx.resume();
  },
  tone(freq, at, len, vol = 0.08) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(), t = this.ctx.currentTime + at;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g).connect(this.ctx.destination);
    o.start(t); o.stop(t + len);
  },
  pop() { if (this.on) this.tone(740, 0, 0.18); },
  ring() {
    this.stop();
    const play = () => [523, 659, 784, 659].forEach((f, i) => this.tone(f, i * 0.18, 0.3, 0.12));
    play();
    this.ringTimer = setInterval(play, 2200);
  },
  stop() { clearInterval(this.ringTimer); }
};
document.addEventListener('pointerdown', () => Sound.unlock(), { once: true });
