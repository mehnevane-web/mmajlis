'use strict';
// المكالمات: WebRTC مباشر بين الأعضاء (حتى 6)، والخادم ينقل إشارات الربط فقط
const Call = {
  roomId: null, video: false, local: null, camTrack: null, screenTrack: null, facing: 'user',
  peers: new Map(), mic: true, cam: false, el: null, timer: null, startedAt: 0, ringing: null, busy: false,

  async start(roomId, video) {
    if (this.roomId === roomId) return this.el?.classList.remove('mini');
    if (this.roomId) return toast('أنت في مكالمة أخرى، أنهها أولاً', true);
    if (this.busy) return;
    if (!window.isSecureContext || !navigator.mediaDevices || !window.RTCPeerConnection)
      return toast('المكالمات تحتاج رابطاً آمناً https (أو localhost). راجع ملف README', true);
    this.busy = true;
    this.stopRing();
    // الانضمام إلى مكالمة قائمة يأخذ نوعها (صوت فقط أو صوت وصورة)
    const running = App.rooms.get(roomId)?.call;
    const kind = running ? running.video : video;
    if (!kind) video = false;
    try {
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? this.camOptions() : false }); }
      catch (e) {
        if (!video) throw e;
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        toast('تعذّر فتح الكاميرا، ستدخل بالصوت فقط', true);
      }
      if (!App.connected()) { stream.getTracks().forEach(t => t.stop()); return toast('لا يوجد اتصال بالخادم، حاول بعد لحظات', true); }
      this.local = stream;
      this.camTrack = stream.getVideoTracks()[0] || null;
      Object.assign(this, { roomId, video: kind, mic: true, cam: !!this.camTrack, startedAt: 0 });
      this.build();
      App.sendWs({ type: 'call:join', roomId, video: kind });
    } catch {
      toast('تعذّر الوصول إلى المايك. اسمح للموقع باستخدامه من إعدادات المتصفح', true);
    } finally { this.busy = false; }
  },
  camOptions() { return { facingMode: this.facing, width: { ideal: 960 }, height: { ideal: 540 } }; },

  async signal(m) {
    if (m.type === 'call:ring') return this.ring(m);
    if (m.type === 'call:state') {
      if (this.ringing?.roomId === m.roomId && (!m.call || m.call.userIds.includes(App.me.id))) this.stopRing();
      return;
    }
    if (!this.roomId) return;
    if (m.type === 'call:full') { toast('المكالمة ممتلئة (6 أشخاص كحد أقصى)', true); return this.end(); }
    if (m.type === 'call:peers' && m.roomId === this.roomId) {
      for (const p of m.peers) this.addPeer(p.peerId, p, true);
      this.media();
      this.render();
    } else if (m.type === 'call:joined' && m.roomId === this.roomId) {
      this.addPeer(m.peerId, m, false);
      this.media();
      this.render();
    } else if (m.type === 'call:left') {
      this.removePeer(m.peerId);
      // إذا غادر الجميع بعد أن بدأت المكالمة، ننهيها
      if (!this.peers.size && this.startedAt) { toast('انتهت المكالمة'); this.end(); }
    } else if (m.type === 'call:media') {
      const p = this.peers.get(m.peerId);
      if (p) { Object.assign(p, { mic: m.mic, cam: m.cam, screen: m.screen }); this.render(); }
    } else if (m.type === 'call:declined' && m.roomId === this.roomId) {
      toast(`${App.userName(m.userId)} لم يستطع الرد الآن`);
    } else if (m.type === 'call:signal') {
      const p = this.peers.get(m.from);
      if (p) p.queue = p.queue.then(() => this.apply(m.from, p, m.data)).catch(e => console.warn(e));
    }
  },

  addPeer(id, info, offerer) {
    const pc = new RTCPeerConnection({ iceServers: App.iceServers });
    const p = { pc, userId: info.userId, mic: info.mic, cam: info.cam, screen: info.screen, offerer, stream: new MediaStream(), pending: [], queue: Promise.resolve(), tile: null };
    this.peers.set(id, p);
    pc.onicecandidate = e => e.candidate && App.sendWs({ type: 'call:signal', to: id, data: { candidate: e.candidate } });
    pc.ontrack = e => { p.stream.addTrack(e.track); if (p.tile) { p.tile.media.srcObject = null; } this.render(); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected' && !this.startedAt) this.startClock();
      if (pc.connectionState === 'failed' && p.offerer) p.queue = p.queue.then(() => this.offer(id, p, true)).catch(() => {});
      this.render();
    };
    if (offerer) {
      // نحجز مسار صوت ومسار فيديو من البداية، فلا نحتاج إعادة تفاوض عند فتح الكاميرا
      pc.addTransceiver(this.local.getAudioTracks()[0], { direction: 'sendrecv', streams: [this.local] });
      pc.addTransceiver(this.videoTrack() || 'video', { direction: 'sendrecv', streams: [this.local] });
      p.queue = p.queue.then(() => this.offer(id, p)).catch(e => console.warn(e));
    }
  },
  async offer(id, p, iceRestart = false) {
    await p.pc.setLocalDescription(await p.pc.createOffer({ iceRestart }));
    App.sendWs({ type: 'call:signal', to: id, data: { sdp: p.pc.localDescription } });
  },
  async apply(id, p, data) {
    const pc = p.pc;
    if (data.sdp) {
      await pc.setRemoteDescription(data.sdp);
      if (data.sdp.type === 'offer') {
        for (const t of pc.getTransceivers()) {
          const track = t.receiver.track.kind === 'audio' ? this.local.getAudioTracks()[0] : this.videoTrack();
          t.direction = 'sendrecv';
          await t.sender.replaceTrack(track || null);
        }
        await pc.setLocalDescription(await pc.createAnswer());
        App.sendWs({ type: 'call:signal', to: id, data: { sdp: pc.localDescription } });
      }
      for (const c of p.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    } else if (data.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
      else p.pending.push(data.candidate);
    }
  },
  removePeer(id) {
    const p = this.peers.get(id);
    if (!p) return;
    p.pc.close();
    p.tile?.root.remove();
    this.peers.delete(id);
    this.render();
  },

  videoTrack() { return this.screenTrack || (this.cam ? this.camTrack : null); },
  async swapVideo() {
    for (const p of this.peers.values()) {
      const t = p.pc.getTransceivers().find(t => t.receiver.track.kind === 'video');
      if (t) await t.sender.replaceTrack(this.videoTrack()).catch(() => {});
    }
    if (this.me) this.me.media.srcObject = null;
    this.media();
    this.render();
  },
  media() { App.sendWs({ type: 'call:media', mic: this.mic, cam: !!this.videoTrack(), screen: !!this.screenTrack }); },

  toggleMic() {
    this.mic = !this.mic;
    this.local.getAudioTracks().forEach(t => t.enabled = this.mic);
    this.media(); this.render();
  },
  async toggleCam() {
    if (this.cam) { this.camTrack?.stop(); this.camTrack = null; this.cam = false; return this.swapVideo(); }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: this.camOptions() });
      if (!this.roomId) return s.getTracks().forEach(t => t.stop());
      this.camTrack = s.getVideoTracks()[0];
      this.cam = true;
      await this.swapVideo();
    } catch { toast('تعذّر فتح الكاميرا', true); }
  },
  async flip() {
    if (!this.cam) return;
    this.facing = this.facing === 'user' ? 'environment' : 'user';
    this.camTrack.stop(); this.cam = false; this.camTrack = null;
    await this.toggleCam();
  },
  async toggleScreen() {
    if (this.screenTrack) { this.screenTrack.stop(); this.screenTrack = null; return this.swapVideo(); }
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: true });
      if (!this.roomId) return s.getTracks().forEach(t => t.stop());
      this.screenTrack = s.getVideoTracks()[0];
      this.screenTrack.onended = () => { this.screenTrack = null; this.swapVideo(); };
      await this.swapVideo();
    } catch {}
  },

  build() {
    this.grid = h('div', { class: 'call-grid' });
    this.status = h('span', { class: 'call-status' });
    this.controls = h('div', { class: 'call-controls' });
    this.me = this.tile();
    this.me.root.classList.add('self');
    this.me.media.muted = true;
    this.grid.append(this.me.root);
    this.el = h('section', { class: 'call' + (this.video ? '' : ' audio'), 'aria-label': 'المكالمة' },
      h('header', null,
        h('div', null, h('strong', null, App.roomName(this.roomId)), h('span', { class: 'call-kind' }, this.video ? 'صوت وصورة' : 'صوت فقط'), this.status),
        iconBtn('shrink', 'تصغير أو تكبير المكالمة', () => this.el.classList.toggle('mini'))),
      this.grid, this.controls);
    document.getElementById('layers').append(this.el);
    this.render();
  },
  tile() {
    const media = h('video', { autoplay: true, playsInline: true });
    const face = h('div', { class: 'face' });
    const name = h('span', { class: 'tile-name' });
    return { root: h('div', { class: 'tile' }, media, face, name), media, face, name };
  },
  fill(tile, user, name, stream, showVideo, micOn) {
    if (tile.media.srcObject !== stream) { tile.media.srcObject = stream; tile.media.play().catch(() => {}); }
    tile.root.classList.toggle('has-video', showVideo);
    const key = `${user?.color}|${user?.name}`;
    if (tile.faceKey !== key) { tile.faceKey = key; tile.face.replaceChildren(avatar(user, 'xl')); }
    tile.name.replaceChildren(name, micOn ? '' : icon('micOff'));
  },
  render() {
    if (!this.el) return;
    const mine = this.videoTrack();
    if (this.localViewTrack !== mine || !this.localView) {
      this.localViewTrack = mine;
      this.localView = new MediaStream(mine ? [mine] : []);
    }
    this.fill(this.me, App.me, 'أنت', this.localView, !!mine, this.mic);
    this.me.root.classList.toggle('mirror', !!mine && !this.screenTrack && this.facing === 'user');
    for (const p of this.peers.values()) {
      if (!p.tile) { p.tile = this.tile(); this.grid.append(p.tile.root); }
      const user = App.user(p.userId);
      this.fill(p.tile, user, user?.name || 'عضو', p.stream, !!p.cam, p.mic);
      p.tile.root.classList.toggle('screen', !!p.screen);
    }
    this.grid.dataset.count = this.peers.size + 1;
    if (!this.startedAt) this.status.textContent = this.peers.size ? 'جارٍ الربط…' : 'بانتظار رد الأعضاء…';
    const btn = (name, label, fn, off) => iconBtn(name, label, fn, off ? 'off' : '');
    this.controls.replaceChildren(...[
      btn(this.mic ? 'mic' : 'micOff', this.mic ? 'كتم المايك' : 'تشغيل المايك', () => this.toggleMic(), !this.mic),
      this.video ? btn(this.cam ? 'video' : 'videoOff', this.cam ? 'إطفاء الكاميرا' : 'تشغيل الكاميرا', () => this.toggleCam(), !this.cam) : null,
      this.cam && matchMedia('(pointer: coarse)').matches ? btn('flip', 'قلب الكاميرا', () => this.flip()) : null,
      this.video && navigator.mediaDevices.getDisplayMedia ? btn('screen', this.screenTrack ? 'إيقاف مشاركة الشاشة' : 'مشاركة الشاشة', () => this.toggleScreen(), false) : null,
      iconBtn('hang', 'إنهاء المكالمة', () => this.end(), 'hang')
    ].filter(Boolean));
  },
  startClock() {
    this.startedAt = Date.now();
    const tick = () => this.status.textContent = clock((Date.now() - this.startedAt) / 1000);
    tick();
    this.timer = setInterval(tick, 1000);
  },
  end(notify = true) {
    if (!this.roomId) return;
    if (notify) App.sendWs({ type: 'call:leave' });
    clearInterval(this.timer);
    for (const p of this.peers.values()) p.pc.close();
    this.peers.clear();
    this.local?.getTracks().forEach(t => t.stop());
    this.camTrack?.stop();
    this.screenTrack?.stop();
    this.el?.remove();
    Object.assign(this, { roomId: null, local: null, camTrack: null, screenTrack: null, el: null, startedAt: 0, localView: null, localViewTrack: null, cam: false });
  },

  ring(m) {
    if (this.roomId || this.ringing) return;
    const user = App.user(m.from);
    const answer = video => { this.stopRing(); this.start(m.roomId, video); };
    const el = h('div', { class: 'overlay ring-overlay' },
      h('div', { class: 'ring', role: 'alertdialog', 'aria-label': 'مكالمة واردة' },
        h('div', { class: 'sadu' }),
        h('div', { class: 'ring-face' }, avatar(user, 'xl')),
        h('h2', null, user?.name || 'عضو'),
        h('p', { class: 'muted' }, `${m.video ? 'مكالمة فيديو' : 'مكالمة صوتية'} في «${App.roomName(m.roomId)}»`),
        h('div', { class: 'ring-actions' },
          h('button', { class: 'btn danger', onclick: () => { App.sendWs({ type: 'call:decline', roomId: m.roomId }); this.stopRing(); } }, icon('hang'), 'رفض'),
          h('button', { class: 'btn go', onclick: () => answer(m.video) }, icon(m.video ? 'video' : 'phone'), 'رد'),
          m.video ? h('button', { class: 'btn ghost', onclick: () => answer(false) }, 'رد بالصوت فقط') : null)));
    document.getElementById('layers').append(el);
    this.ringing = { roomId: m.roomId, el, timeout: setTimeout(() => this.stopRing(), 45000) };
    Sound.ring();
    App.notify(`${user?.name || 'عضو'} يتصل بك`, App.roomName(m.roomId));
  },
  stopRing() {
    Sound.stop();
    if (!this.ringing) return;
    clearTimeout(this.ringing.timeout);
    this.ringing.el.remove();
    this.ringing = null;
  }
};
