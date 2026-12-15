/* KIPZONE — alerte live cu sunet (follow, cadouri 1–99 monede, share, like-uri)
 * Sursa de evenimente: TikStage WebSocket, widget „events-feed” (evenimente discrete: gift/follow/share/like).
 * Starea live/offline: TikStage WebSocket, widget „live-banner” (banner:state.liveSec != null => live).
 * Sunete: follow si cadou folosesc assets/sounds/*.mp3 (vol, sound=0).
 * Daca fisierul nu porneste, sau cu followsound=0 / giftsound=0, raman tonurile Web Audio.
 * Share si like raman sintetizate.
 */
(function () {
  'use strict';

  var q = new URLSearchParams(location.search);
  function flag(name, def) {
    var v = q.get(name);
    if (v === null) return def;
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
  }
  function num(name, def, min, max) {
    var v = Number(q.get(name));
    if (q.get(name) === null || !isFinite(v)) return def;
    return Math.min(max, Math.max(min, v));
  }
  var CID = String(q.get('cid') || '146403').replace(/[^0-9]/g, '') || '146403';
  var OPT = {
    follow: flag('follow', true),
    gift: flag('gift', true),
    like: flag('like', true),
    share: flag('share', true),
    vol: num('vol', 0.7, 0, 1),
    demo: q.get('demo') === '1',
    giftMin: num('giftmin', 1, 0, 1000000),
    giftMax: num('giftmax', 99, 0, 1000000),   // 100+ ramane la alerta TikStage „a venit regele”
    likeStep: Math.round(num('likestep', 500, 1, 1000000)), // alerta la fiecare multiplu de like-uri, per persoana
    hold: num('hold', 4, 1.5, 20),               // secunde cat sta alerta pe ecran
    comboWait: num('combowait', 2.5, 0.3, 10),    // secunde de asteptare ca un combo sa se termine
    sound: flag('sound', true),
    followSound: flag('followsound', true),
    giftSound: flag('giftsound', true),
    forceLive: q.get('live') === '1'             // pentru teste: ignora starea offline
  };
  if (q.get('bg') === '1') document.body.classList.add('kz-bg');

  var $ = function (id) { return document.getElementById(id); };
  var card = $('card'), avatarEl = $('avatar'), avatarImg = $('avatar-img'), initialEl = $('initial');
  var badgeEl = $('badge'), labelEl = $('label'), nameEl = $('name'), actionEl = $('action');
  var giftEl = $('gift'), giftImg = $('gift-img');

  /* ---------------- stare ---------------- */
  var isLive = false;
  var queue = [];
  var busy = false;
  var current = null;
  var MAXQ = 25;
  var log = [];
  function note(s) { log.push(new Date().toISOString().slice(11, 19) + ' ' + s); if (log.length > 200) log.shift(); }

  /* ---------------- text ---------------- */
  function cleanName(n) {
    n = String(n == null ? '' : n).trim().replace(/^@+/, '');
    return n || 'Cineva';
  }
  function fmt(n) { try { return Number(n).toLocaleString('ro-RO'); } catch (e) { return String(n); } }
  function deLikes(n) {
    if (n === 1) return 'un like';
    var r = n % 100;
    return fmt(n) + ((n >= 20 && (r === 0 || r >= 20)) ? ' de like-uri' : ' like-uri');
  }
  var GIFT_RO = { rose: 'Trandafir', 'tiktok': 'TikTok', 'gg': 'GG', 'heart': 'Inimă', 'heart me': 'Heart Me',
    'finger heart': 'Inimă cu degetele', 'ice cream cone': 'Înghețată', 'doughnut': 'Gogoașă', 'cap': 'Șapcă',
    'love you': 'Love You', 'rosa': 'Trandafir' };
  function giftName(g) {
    g = String(g || '').trim() || 'cadou';
    return GIFT_RO[g.toLowerCase()] || g;
  }

  var ICONS = {
    follow: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M15 12a5 5 0 1 0-5-5 5 5 0 0 0 5 5Zm-9 9a9 9 0 0 1 13.3-7.9 6 6 0 0 0-1.1 2.1A6.9 6.9 0 0 0 15 14a7 7 0 0 0-7 7Zm14-8v-2h-2v2h-2v2h2v2h2v-2h2v-2Z"/></svg>',
    gift: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20 7h-2.2A3 3 0 0 0 12 4.5 3 3 0 0 0 6.2 7H4a1 1 0 0 0-1 1v3h8V8h2v3h8V8a1 1 0 0 0-1-1ZM9 5.5A1.5 1.5 0 0 1 11 7H9a1.5 1.5 0 0 1 0-1.5ZM15 5.5A1.5 1.5 0 1 1 15 7h-2a1.5 1.5 0 0 1 2-1.5ZM3 12v8a1 1 0 0 0 1 1h7v-9Zm10 9h7a1 1 0 0 0 1-1v-8h-8Z"/></svg>',
    share: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14 4v4C7 9 4 13.5 3 20c2.5-3.5 6-5.1 11-5.1V19l8-7.5Z"/></svg>',
    like: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.3 3 4.5 6.6 4.5c2 0 3.4 1 4.4 2.4l1 1.3 1-1.3c1-1.4 2.4-2.4 4.4-2.4 3.6 0 5.7 3.8 4.2 7.3C19.5 16.4 12 21 12 21Z"/></svg>'
  };
  var LABELS = { follow: 'Urmăritor nou', gift: 'Cadou nou', share: 'Share', like: 'Like-uri' };

  function proxyUrl(u) {
    if (!u || typeof u !== 'string') return '';
    if (/^data:image\//i.test(u)) return u;
    if (!/^https?:\/\//i.test(u)) return '';
    if (u.indexOf('tiktokcdn') >= 0 || u.indexOf('tiktok.com') >= 0) return 'https://images.weserv.nl/?url=' + encodeURIComponent(u) + '&default=1&maxage=1d';
    return u;
  }

  /* ---------------- sunete (Web Audio, originale) ---------------- */
  var AC = null, master = null, noiseBuf = null;
  function audio() {
    if (!OPT.sound || OPT.vol <= 0) return null;
    try {
      if (!AC) {
        var C = window.AudioContext || window.webkitAudioContext;
        if (!C) return null;
        AC = new C();
        master = AC.createGain();
        master.gain.value = OPT.vol;
        var comp = AC.createDynamicsCompressor();
        master.connect(comp); comp.connect(AC.destination);
      }
      if (AC.state === 'suspended') AC.resume().catch(function () {});
      return AC;
    } catch (e) { return null; }
  }
  // in browsere normale sunetul porneste dupa primul click; in OBS merge direct
  ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
    window.addEventListener(ev, function () { audio(); }, { passive: true });
  });

  function tone(ac, o) {
    var t0 = ac.currentTime + (o.at || 0);
    var osc = ac.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f, t0);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t0 + (o.dur || 0.3));
    var g = ac.createGain();
    var peak = o.gain == null ? 0.5 : o.gain;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + (o.attack || 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + (o.dur || 0.3));
    osc.connect(g); g.connect(o.out || master);
    osc.start(t0); osc.stop(t0 + (o.dur || 0.3) + 0.05);
  }
  function noise(ac) {
    if (!noiseBuf) {
      noiseBuf = ac.createBuffer(1, ac.sampleRate * 1.5, ac.sampleRate);
      var d = noiseBuf.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    var s = ac.createBufferSource(); s.buffer = noiseBuf; return s;
  }

  var SOUNDS = {
    // „ding” de moneda: doua note metalice scurte, a doua mai sus, cu armonice
    gift: function (ac) {
      [[1318.5, 0, 0.09], [1760, 0.075, 0.55]].forEach(function (n) {
        tone(ac, { f: n[0], at: n[1], dur: n[2], gain: 0.42, type: 'triangle' });
        tone(ac, { f: n[0] * 2.76, at: n[1], dur: n[2] * 0.6, gain: 0.10, type: 'sine' });
        tone(ac, { f: n[0] * 5.4, at: n[1], dur: n[2] * 0.3, gain: 0.04, type: 'sine' });
      });
    },
    // acord urcator placut: C5 – E5 – G5 – C6, clopotei
    follow: function (ac) {
      [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
        var last = i === 3;
        tone(ac, { f: f, at: i * 0.085, dur: last ? 0.9 : 0.32, gain: 0.34 });
        tone(ac, { f: f * 2, at: i * 0.085, dur: last ? 0.5 : 0.18, gain: 0.08 });
      });
    },
    // swoosh: zgomot trecut printr-un filtru care urca, apoi un clinchet scurt
    share: function (ac) {
      var t0 = ac.currentTime;
      var s = noise(ac);
      var bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4;
      bp.frequency.setValueAtTime(400, t0);
      bp.frequency.exponentialRampToValueAtTime(4200, t0 + 0.38);
      var g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.9, t0 + 0.22);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5);
      s.connect(bp); bp.connect(g); g.connect(master);
      s.start(t0); s.stop(t0 + 0.55);
      tone(ac, { f: 1568, at: 0.34, dur: 0.35, gain: 0.22 });
    },
    // pop moale: sinus care coboara rapid
    like: function (ac) {
      tone(ac, { f: 620, f2: 240, dur: 0.16, gain: 0.55, attack: 0.004 });
      tone(ac, { f: 1240, f2: 520, at: 0.0, dur: 0.08, gain: 0.12 });
    }
  };
  var CLIP_URL = {
    follow: 'assets/sounds/follow.mp3?v=1',
    gift: 'assets/sounds/gift.mp3?v=1'
  };
  var clips = {};
  function preloadClip(type) {
    var use = (type === 'follow' && OPT.followSound) || (type === 'gift' && OPT.giftSound);
    if (!use) return;
    try {
      var a = new Audio(CLIP_URL[type]);
      a.preload = 'auto';
      var clip = { audio: a, failed: false, token: 0 };
      a.addEventListener('error', function () {
        clip.failed = true;
        note('sound load fail ' + type);
      });
      clips[type] = clip;
      a.load();
    } catch (e) {
      clips[type] = { audio: null, failed: true, token: 0 };
      note('sound load fail ' + type);
    }
  }
  function playClip(type, synth) {
    var clip = clips[type];
    if (!clip || clip.failed || !clip.audio) { synth(); return; }
    var a = clip.audio;
    var token = (clip.token = (clip.token || 0) + 1);
    try {
      a.volume = OPT.vol;
      try { a.currentTime = 0; } catch (e2) {}
      var p = a.play();
      if (p && typeof p.then === 'function') {
        p.then(function () {
          if (clip.token === token) note('sound file ' + type);
        }, function (err) {
          if (clip.token !== token) return;
          if (!err || err.name !== 'NotAllowedError') clip.failed = true;
          note('sound fallback ' + type);
          synth();
        });
      } else note('sound file ' + type);
    } catch (e) {
      clip.failed = true;
      note('sound fallback ' + type);
      synth();
    }
  }
  preloadClip('follow');
  preloadClip('gift');
  function playSound(type) {
    if (!OPT.sound || OPT.vol <= 0 || !SOUNDS[type]) return;
    function synth() {
      var ac = audio();
      if (!ac) return;
      try { SOUNDS[type](ac); note('sound ' + type); } catch (e) {}
    }
    var custom = (type === 'follow' && OPT.followSound) || (type === 'gift' && OPT.giftSound);
    if (custom) playClip(type, synth);
    else synth();
  }

  /* ---------------- afisare ---------------- */
  function setAvatar(name, url) {
    var ch = Array.from(cleanName(name))[0] || '?';
    initialEl.textContent = ch.toUpperCase();
    avatarEl.classList.remove('has-img');
    avatarImg.onload = function () { avatarEl.classList.add('has-img'); };
    avatarImg.onerror = function () { avatarEl.classList.remove('has-img'); };
    var src = proxyUrl(url);
    if (src) avatarImg.src = src; else avatarImg.removeAttribute('src');
  }

  function render(a) {
    card.className = 'kz-card t-' + a.type;
    badgeEl.innerHTML = ICONS[a.type] || '';
    labelEl.textContent = LABELS[a.type] || '';
    nameEl.textContent = a.name + (a.others > 0 ? ' +' + a.others : '');
    actionEl.innerHTML = '';
    var parts = a.action;
    parts.forEach(function (p) {
      if (p.b) { var b = document.createElement('b'); b.textContent = p.t; actionEl.appendChild(b); }
      else actionEl.appendChild(document.createTextNode(p.t));
    });
    setAvatar(a.name, a.avatar);
    var gi = proxyUrl(a.giftImage);
    if (a.type === 'gift' && gi) {
      giftEl.hidden = false;
      giftImg.onerror = function () { giftEl.hidden = true; };
      giftImg.src = gi;
    } else { giftEl.hidden = true; giftImg.removeAttribute('src'); }
    fitText();
  }
  function fitText() {
    [nameEl, actionEl].forEach(function (el) {
      el.style.fontSize = '';
      var base = parseFloat(getComputedStyle(el).fontSize), size = base, n = 0;
      while (el.scrollWidth > el.clientWidth + 1 && size > base * 0.55 && n++ < 30) {
        size *= 0.95; el.style.fontSize = size + 'px';
      }
    });
  }

  function enqueue(a) {
    if (!OPT[a.type]) return;
    if (queue.length >= MAXQ) {
      // coada plina: scoatem cea mai veche alerta de like, altfel cea mai veche
      var i = queue.findIndex(function (x) { return x.type === 'like'; });
      queue.splice(i >= 0 ? i : 0, 1);
    }
    queue.push(a);
    note('queue ' + a.type + ' ' + a.name);
    next();
  }

  function next() {
    if (busy || !queue.length) return;
    busy = true;
    var a = queue.shift();
    current = a;
    render(a);
    card.hidden = false;
    card.classList.remove('show', 'out');
    card.classList.add('in');
    playSound(a.type);
    note('show ' + a.type + ' ' + a.name + ' :: ' + actionEl.textContent);
    setTimeout(function () { card.classList.remove('in'); card.classList.add('show'); }, 560);
    setTimeout(function () {
      card.classList.remove('show'); card.classList.add('out');
      setTimeout(function () {
        card.hidden = true; card.className = 'kz-card';
        current = null; busy = false;
        setTimeout(next, 250);
      }, 460);
    }, Math.round(OPT.hold * 1000));
  }

  /* ---------------- interpretarea evenimentelor TikStage ---------------- */
  var recent = {};
  function dup(key, ms) {
    var now = Date.now();
    if (recent[key] && now - recent[key] < ms) return true;
    recent[key] = now;
    return false;
  }
  function pick(d, keys) {
    for (var i = 0; i < keys.length; i++) if (d[keys[i]] != null && d[keys[i]] !== '') return d[keys[i]];
    return '';
  }

  function onFollow(d, src) {
    var name = cleanName(pick(d, ['nickname', 'name', 'username']));
    var others = Math.max(0, Math.round(Number(d.others) || 0));
    if (src !== 'test' && dup('f|' + name, 15000)) return;
    enqueue({ type: 'follow', name: name, others: others, avatar: pick(d, ['avatar', 'profilePictureUrl', 'avatarUrl']),
      action: [others > 0 ? { t: 'te urmăresc acum!' } : { t: 'te urmărește acum!' }] });
  }
  function onShare(d, src) {
    var name = cleanName(pick(d, ['nickname', 'name', 'username']));
    if (src !== 'test' && dup('s|' + name, 20000)) return;
    enqueue({ type: 'share', name: name, avatar: pick(d, ['avatar', 'profilePictureUrl', 'avatarUrl']),
      action: [{ t: 'a dat share!' }] });
  }

  /* Total de like-uri pe live-ul curent, per persoana.
     Cheie: user id daca evenimentul are unul, altfel nickname.
     likeevery / likemin sunt ignorate. */
  var likeTotals = {};
  function likeUserId(d) {
    var keys = ['userId', 'user_id', 'uid', 'uniqueId', 'unique_id'];
    var id = pick(d, keys);
    if ((id == null || id === '') && d.user && typeof d.user === 'object') id = pick(d.user, keys.concat(['id']));
    id = String(id == null ? '' : id).trim();
    if (!id || id === '0') return '';
    return id;
  }
  function likeKey(d, name) {
    var id = likeUserId(d);
    return id ? ('id:' + id) : ('nick:' + name);
  }
  function likeAction(milestone) {
    return [{ t: 'a dat ' }, { t: deLikes(milestone), b: true }, { t: ' în total!' }];
  }
  function resetLikeTotals() {
    likeTotals = {};
    for (var i = queue.length - 1; i >= 0; i--) {
      if (queue[i].type === 'like') queue.splice(i, 1);
    }
  }
  function onLike(d, src) {
    var name = cleanName(pick(d, ['nickname', 'name', 'username']));
    var n = Math.max(0, Math.round(Number(pick(d, ['likeCount', 'count'])) || 0));
    if (n <= 0) return;
    var avatar = pick(d, ['avatar', 'profilePictureUrl', 'avatarUrl']);
    // Testul din panou arată direct „X a dat N de like-uri în total”, fără acumulare.
    if (src === 'test') {
      enqueue({ type: 'like', name: name, likeKey: 'test:' + Date.now() + ':' + Math.random(), avatar: avatar, milestone: n, action: likeAction(n) });
      return;
    }
    var key = likeKey(d, name);
    var prev = likeTotals[key] || 0;
    var total = prev + n;
    likeTotals[key] = total;
    var step = OPT.likeStep;
    var milestone = Math.floor(total / step) * step;
    if (milestone <= prev) return;
    var action = likeAction(milestone);
    for (var i = 0; i < queue.length; i++) {
      if (queue[i].type === 'like' && queue[i].likeKey === key) {
        queue[i].name = name;
        queue[i].action = action;
        queue[i].milestone = milestone;
        if (avatar) queue[i].avatar = avatar;
        note('like update ' + name + ' ' + milestone);
        return;
      }
    }
    enqueue({ type: 'like', name: name, likeKey: key, avatar: avatar, milestone: milestone, action: action });
  }

  /* Cadouri: TikTok trimite combo-urile (streak) in mai multe mesaje cu repeatCount tot mai mare.
     Asteptam combowait secunde de la ultimul mesaj al aceluiasi combo, apoi decidem o singura data. */
  var combos = {};
  function giftValue(d, count) {
    var total = Number(d.totalDiamonds);
    if (isFinite(total) && total > 0) return total;
    var dia = Number(d.diamonds);
    if (isFinite(dia) && dia > 0) return dia;           // events-feed: „diamonds” = totalul combo-ului (ex. Rose ×30 = 30)
    var unit = Number(d.diamondCount);
    if (isFinite(unit) && unit > 0) return unit * count;  // alerts: diamondCount = valoarea unei bucati
    return null;
  }
  function onGift(d, src) {
    var name = cleanName(pick(d, ['nickname', 'name', 'username']));
    var gift = String(pick(d, ['giftName', 'gift']) || 'cadou');
    var count = Math.max(1, Math.round(Number(pick(d, ['count', 'repeatCount'])) || 1));
    var key = src + '|' + name + '|' + gift;
    var c = combos[key];
    if (!c) c = combos[key] = { name: name, gift: gift, count: 0, value: null, avatar: '', giftImage: '', timer: null };
    c.count = Math.max(c.count, count);
    var v = giftValue(d, count);
    if (v != null) c.value = Math.max(c.value || 0, v);
    c.avatar = pick(d, ['avatar', 'profilePictureUrl', 'avatarUrl']) || c.avatar;
    c.giftImage = pick(d, ['giftImageUrl', 'giftImage', 'giftPictureUrl']) || c.giftImage;
    c.test = src === 'test';
    clearTimeout(c.timer);
    var wait = c.test ? 0 : Math.round(OPT.comboWait * 1000);
    c.timer = setTimeout(function () { delete combos[key]; finishGift(c); }, wait);
  }
  function finishGift(c) {
    var v = c.value;
    if (v == null) { note('gift fara valoare, sarit: ' + c.name + ' ' + c.gift); return; }
    if (v < OPT.giftMin || v > OPT.giftMax) { note('gift in afara intervalului (' + v + '): ' + c.name); return; }
    if (!c.test && dup('g|' + c.name + '|' + c.gift + '|' + c.count, 8000)) return;
    var g = giftName(c.gift);
    enqueue({ type: 'gift', name: c.name, avatar: c.avatar, giftImage: c.giftImage, coins: v,
      action: [{ t: 'a trimis ' }, { t: (c.count > 1 ? fmt(c.count) + '× ' : '') + g, b: true }] });
  }

  function handleEvent(d, src) {
    if (!d || typeof d !== 'object') return;
    if (src === 'test' && d.for === 'bar') return;
    // Testele din panou trec și când live-ul e oprit. Restul păstrează verificarea de offline.
    if (src !== 'test' && !OPT.demo && !isLive && !OPT.forceLive) { note('offline, ignorat ' + d.type); return; }
    var t = String(d.type || '');
    if (t === 'follow') onFollow(d, src);
    else if (t === 'share') onShare(d, src);
    else if (t === 'like') onLike(d, src);
    else if (t === 'gift' || t === 'combo') onGift(d, src);
  }

  /* ---------------- conexiuni ---------------- */
  function wsUrl(widget) { return 'wss://www.tikstage.com/ws/widget?cid=' + encodeURIComponent(CID) + '&widget=' + widget; }
  function connect(widget, onMsg) {
    var ws, retry = null;
    function open() {
      try { ws = new WebSocket(wsUrl(widget)); } catch (e) { retry = setTimeout(open, 3000); return; }
      ws.onmessage = function (e) {
        var m; try { m = JSON.parse(e.data); } catch (err) { return; }
        if (!m || m.event === 'system') return;
        if (m.event === 'widget:reset') { resetLikeTotals(); note('widget reset'); return; }
        try { onMsg(m); } catch (err) { note('err ' + err.message); }
      };
      ws.onclose = function () { if (!retry) retry = setTimeout(function () { retry = null; open(); }, 3000); };
      ws.onerror = function () { try { ws.close(); } catch (e) {} };
    }
    open();
  }

  if (!OPT.demo) {
    connect('live-banner', function (m) {
      if (m.event !== 'banner:state' || !m.data) return;
      var live = m.data.liveSec !== null && m.data.liveSec !== undefined;
      if (live !== isLive) note(live ? 'LIVE pornit' : 'LIVE oprit');
      isLive = live;
      if (!live) { resetLikeTotals(); queue.length = 0; }
    });
    connect('events-feed', function (m) {
      if (m.event !== 'event') return;
      handleEvent(m.data && typeof m.data === 'object' ? m.data : m, 'feed');
    });
    // rezerva: daca TikStage trimite pe „alerts” si cadourile mici, le folosim doar cand events-feed tace
    if (q.get('alertsfeed') === '1') {
      connect('alerts', function (m) {
        if (m.event !== 'alert') return;
        handleEvent(m.data && typeof m.data === 'object' ? m.data : m, 'alerts');
      });
    }
  }

  /* ---------------- demo ---------------- */
  var DEMO_AV = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#00d9f5"/><stop offset="1" stop-color="#7a5cff"/></linearGradient></defs><rect width="200" height="200" fill="url(#g)"/><circle cx="100" cy="78" r="36" fill="#f6f3e9"/><path d="M35 190c8-44 36-64 65-64s57 20 65 64z" fill="#f6f3e9"/></svg>');
  function demoLoop() {
    var seq = [
      { type: 'follow', nickname: 'Cristian', avatar: DEMO_AV },
      { type: 'gift', nickname: 'Andreea', avatar: '', giftName: 'Rose', count: 5, diamonds: 5 },
      { type: 'gift', nickname: 'Ioana', avatar: DEMO_AV, giftName: 'Rose', count: 1, diamonds: 1 },
      { type: 'share', nickname: 'Mihai', avatar: DEMO_AV },
      { type: 'like', nickname: 'Alexandru', avatar: DEMO_AV, userId: 'demo-alex', likeCounts: [200, 250, 100] },
      { type: 'gift', nickname: 'Vlad', avatar: '', giftName: 'Perfume', count: 2, diamonds: 40 },
      { type: 'gift', nickname: 'Regele', avatar: '', giftName: 'Lion', count: 1, diamonds: 299 } // >=100: nu trebuie sa apara
    ];
    var i = 0;
    (function step() {
      var d = seq[i % seq.length]; i++;
      if (d.type === 'like' && d.likeCounts) {
        d.likeCounts.forEach(function (n) {
          handleEvent({ type: 'like', nickname: d.nickname, avatar: d.avatar, userId: d.userId, likeCount: n }, 'demo');
        });
      } else handleEvent(d, 'demo');
      setTimeout(step, Math.round((OPT.hold + 1.6) * 1000));
    })();
  }
  if (OPT.demo) setTimeout(demoLoop, 400);

  function normalizeTest(detail) {
    if (typeof detail === 'string') {
      try { detail = JSON.parse(detail); } catch (e) { return null; }
    }
    if (!detail || typeof detail !== 'object') return null;
    if (!detail.type && detail.event_data && typeof detail.event_data === 'object') detail = detail.event_data;
    return detail;
  }
  function applyPreviewSound(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (typeof msg.sound === 'boolean') OPT.sound = msg.sound;
    if (typeof msg.vol === 'number' && isFinite(msg.vol)) OPT.vol = Math.min(1, Math.max(0, msg.vol));
    try { if (master) master.gain.value = OPT.sound ? OPT.vol : 0; } catch (e) {}
    if (OPT.sound && OPT.vol > 0) audio();
  }
  // Panou: eveniment OBS (CustomEvent) sau postMessage din previzualizare, aceeași origine.
  window.addEventListener('kipzone-test', function (e) {
    var d = normalizeTest(e.detail);
    if (d) handleEvent(d, 'test');
  });
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin) return;
    var msg = e.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'kipzone-test') {
      var d = normalizeTest(msg.detail);
      if (d) handleEvent(d, 'test');
    } else if (msg.type === 'kipzone-sound') applyPreviewSound(msg);
  });

  window.KipAlerts = {
    options: OPT,
    queue: function () { return queue.map(function (a) { return a.type + ':' + a.name; }); },
    current: function () { return current ? current.type + ':' + current.name : null; },
    live: function () { return isLive; },
    log: function () { return log.slice(); },
    inject: function (d, src) { handleEvent(d, src || 'inject'); },
    setLive: function (v) { isLive = !!v; },
    sound: playSound
  };
})();
