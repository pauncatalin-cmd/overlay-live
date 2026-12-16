/* KipZone live bar – statistici TikStage (live-banner) integrate în zona .promo.
   Activ doar când live-ul e pornit (liveSec != null) sau cu ?tsdemo=1. Altfel bara rămâne exact ca înainte. */
(function () {
  'use strict';
  var WS_URL = 'wss://www.tikstage.com/ws/widget?cid=146403&widget=live-banner';
  var FEED_URL = 'wss://www.tikstage.com/ws/widget?cid=146403&widget=events-feed';
  /* last-gifter / last-follower trimit imediat la conectare ultimul cadou / ultimul urmăritor, cu poză (și imaginea cadoului). */
  var LAST_URLS = ['wss://www.tikstage.com/ws/widget?cid=146403&widget=last-gifter', 'wss://www.tikstage.com/ws/widget?cid=146403&widget=last-follower'];
  var TRANS_MS = 300, STAT_EVERY = 2;
  var THANKS_HOLD_MS = 5000; // mulțumirea rămâne pe bară ~5 s (ca momentS din widgetul TikStage), apoi revine rotația // un slide de statistici la fiecare 2 schimbări
  var DEFAULT_LIKE_GOAL = 50000; // obiectivul de like-uri setat în TikStage (actualizat din widget:settings dacă vine)
  var qs;
  try { qs = new URLSearchParams(location.search); } catch (e) { qs = { get: function () { return null; } }; }
  var DEMO = qs.get('tsdemo') === '1';
  var DEMO_AVATAR = 'assets/demo-avatar.svg'; // siluetă neutră, doar pentru ?tsdemo=1

  var promo = document.querySelector('.promo');
  var labelEl = document.getElementById('promo-label');
  var handleEl = document.getElementById('promo-handle');
  var base = window.KipPromo;
  if (!promo || !labelEl || !handleEl || !base || typeof base.current !== 'function') return;

  /* ---------- helpers ---------- */
  function num(v) { return typeof v === 'number' && isFinite(v) && v >= 0 ? Math.floor(v) : null; }
  function fmt(n) { try { return Number(n).toLocaleString('ro-RO'); } catch (e) { return String(n); } }
  function str(v, max) { if (typeof v !== 'string') return ''; v = v.trim(); return v.length > (max || 60) ? v.slice(0, max || 60) : v; }
  function person(x) {
    if (!x || typeof x !== 'object') return null;
    var name = str(x.name);
    if (!name) return null;
    var av = avatarUrl(x.avatar);
    var n = num(x.n); if (n === null) n = num(x.diamonds); // top[] folosește 'diamonds', supp[] folosește 'n'
    return { name: name, avatar: av, n: n || 0, gift: str(x.gift) };
  }
  /* Avatar: doar https (sau imaginea locală de demo). URL-urile de pe TikTok CDN trec prin proxy-ul weserv, ca în widgetul TikStage. */
  function avatarUrl(u) {
    if (typeof u !== 'string' || !u) return '';
    if (DEMO && u === DEMO_AVATAR) return u;
    if (!/^https:\/\//.test(u)) return '';
    if (u.indexOf('tiktokcdn') >= 0 || u.indexOf('tiktok.com') >= 0) return 'https://images.weserv.nl/?url=' + encodeURIComponent(u) + '&default=1&maxage=1d';
    return u;
  }
  /* Poze de profil și imagini de cadou aflate din alte fluxuri TikStage (events-feed) sau din listele cu avatar din banner:state. */
  var avatarByName = {}, giftImgByName = {}, feedRev = 0;
  function nameKey(n) {
    n = String(n || '').replace(/^@+/, '').replace(/\s+/g, ' ').trim();
    try { n = n.toLocaleLowerCase('ro-RO'); } catch (e) { n = n.toLowerCase(); }
    return n;
  }
  function rememberAvatar(name, url) {
    var k = nameKey(name), a = avatarUrl(url);
    if (!k || !a || avatarByName[k] === a) return;
    avatarByName[k] = a; feedRev++;
  }
  function rememberGiftImage(gift, url) {
    var k = nameKey(gift), a = avatarUrl(url);
    if (DEMO && typeof url === 'string' && /^[A-Za-z0-9._\-]+\.(png|svg|webp|jpe?g)$/.test(url)) a = url;
    if (!k || !a || giftImgByName[k] === a) return;
    giftImgByName[k] = a; feedRev++;
  }
  function knownAvatar(name, own) { return own || avatarByName[nameKey(name)] || ''; }
  function indexPeople(list) {
    if (!Array.isArray(list)) return;
    for (var i = 0; i < list.length; i++) if (list[i] && typeof list[i] === 'object') rememberAvatar(list[i].name, list[i].avatar);
  }
  function onFeedEvent(d) {
    if (!d || typeof d !== 'object') return;
    if (d.event_data && typeof d.event_data === 'object' && !d.type) d = d.event_data;
    var name = d.nickname || d.name || d.username || '';
    rememberAvatar(name, d.avatar || d.profilePictureUrl || d.avatarUrl || '');
    var gift = d.giftName || (typeof d.gift === 'string' ? d.gift : '');
    if (gift) rememberGiftImage(gift, d.giftImageUrl || d.giftImage || d.giftPictureUrl || '');
  }
  function initial(name) {
    var ch = Array.from(String(name || '?').trim())[0] || '?';
    try { return ch.toLocaleUpperCase('ro-RO'); } catch (e) { return ch.toUpperCase(); }
  }
  function people(a) {
    var out = [];
    if (!Array.isArray(a)) return out;
    for (var i = 0; i < a.length && out.length < 3; i++) { var p = person(a[i]); if (p) out.push(p); }
    return out;
  }

  /* ---------- state ---------- */
  var st = null;           // cleaned banner:state
  var liveAnchor = null;   // local ms when live started
  var goalTarget = DEFAULT_LIKE_GOAL, goalMetric = 'likes';
  var lastGiftKey = '', lastFollowKey = '';
  var highlight = null;    // 'gift' | 'follow' | 'thanks' to jump to
  var thanks = null;       // last banner:moment thanks {name, avatar, gift, diamonds}
  var thanksQueue = false;
  var thanksHoldUntil = 0;
  var demoStart = Date.now();

  function clean(d) {
    if (!d || typeof d !== 'object') return null;
    indexPeople(d.top); indexPeople(d.supp); indexPeople(d.likers); indexPeople(d.combos);
    var follow = d.follow && typeof d.follow === 'object' && str(d.follow.name) ? { name: str(d.follow.name) } : null;
    var g = d.gift;
    var gift = g && typeof g === 'object' && str(g.name) && str(g.gift)
      ? { name: str(g.name), gift: str(g.gift), count: Math.max(1, num(g.count) || 1) } : null;
    var goalN = [null, null];
    if (Array.isArray(d.goalN)) for (var i = 0; i < 2; i++) goalN[i] = num(d.goalN[i]);
    return {
      viewers: num(d.viewers) || 0, likes: num(d.likes) || 0, diamonds: num(d.diamonds) || 0,
      follows: num(d.follows) || 0, gifts: num(d.gifts) || 0,
      liveSec: num(d.liveSec),
      top: people(d.top), likers: people(d.likers), combos: people(d.combos), supp: people(d.supp),
      follow: follow, gift: gift, goalN: goalN
    };
  }

  function applyState(d, initial) {
    var s = clean(d);
    if (!s) return;
    if (s.liveSec !== null) {
      var a = Date.now() - s.liveSec * 1000;
      if (liveAnchor === null || Math.abs(a - liveAnchor) > 2000) liveAnchor = a;
    } else if (!DEMO) {
      liveAnchor = null;
      thanks = null; thanksQueue = false; // offline: fără mulțumiri vechi la următorul live
    }
    if (s.gift) {
      var gk = s.gift.name + '|' + s.gift.gift + '|' + s.gift.count;
      if (!initial && lastGiftKey && gk !== lastGiftKey && highlight !== 'thanks') highlight = 'gift';
      lastGiftKey = gk;
    }
    if (s.follow) {
      if (!initial && lastFollowKey && s.follow.name !== lastFollowKey) highlight = highlight || 'follow';
      lastFollowKey = s.follow.name;
    }
    st = s;
  }

  /* banner:moment {kind:'thanks', name, avatar, gift, diamonds} – mulțumire pentru un cadou */
  function applyMoment(m) {
    if (!m || typeof m !== 'object' || m.kind !== 'thanks') return;
    var name = str(m.name);
    if (!name) return;
    thanks = { name: name, avatar: avatarUrl(m.avatar), gift: str(m.gift), diamonds: num(m.diamonds) || 0 };
    if (liveNow()) highlight = 'thanks';
    else thanksQueue = true; // primit înainte de primul state: apare după ce știm că e live
  }

  function applySettings(p) {
    try {
      var goals = p && p.settings && Array.isArray(p.settings.goals) ? p.settings.goals : null;
      if (!goals) return;
      for (var i = 0; i < goals.length; i++) {
        var g = goals[i];
        if (g && g.metric === 'likes' && num(g.target) > 0) { goalTarget = num(g.target); goalMetric = 'likes'; return; }
      }
    } catch (e) {}
  }

  /* ---------- demo data (FAKE, only with ?tsdemo=1) ---------- */
  var demoGift = { name: 'Andrei', gift: 'Trandafir', count: 5 };
  var demoFollow = { name: 'Maria' };
  function demoState() {
    var t = Math.floor((Date.now() - demoStart) / 1000);
    var likes = 32400 + t * 37;
    return {
      viewers: 1284 + (t % 40), likes: likes, diamonds: 8750 + t * 3,
      liveSec: 5025 + t,
      top: [{ name: 'Dani', avatar: DEMO_AVATAR, n: 3174 }],
      supp: [{ name: 'Dani', avatar: DEMO_AVATAR, n: 3174 }, { name: 'Faruk Altunsoy', avatar: DEMO_AVATAR, n: 3074 }, { name: 'Infinity', n: 2000 }],
      gift: demoGift, follow: demoFollow, goalN: [null, null]
    };
  }
  if (DEMO) {
    // ca și cum ar fi venit din events-feed: poza celui care a trimis cadoul și imaginea cadoului
    rememberAvatar('Andrei', DEMO_AVATAR);
    rememberAvatar('Maria', DEMO_AVATAR);
    rememberAvatar('Cristian', DEMO_AVATAR);
    rememberGiftImage('Trandafir', 'hand_heart.png');
    rememberAvatar('Alexandra', DEMO_AVATAR);
    rememberGiftImage('Leu', 'Perfume.png');
    applyState(demoState(), true);
    liveAnchor = Date.now() - (5025) * 1000;
    setInterval(function () { try { applyState(demoState(), true); } catch (e) {} }, 1000);
    // simulate new events so the highlight jump can be previewed
    setTimeout(function () { demoGift = { name: 'Alexandra', gift: 'Leu', count: 1 }; applyState(demoState(), false); try { applyMoment({ kind: 'thanks', name: 'Alexandra', avatar: DEMO_AVATAR, gift: 'Leu', diamonds: 1200 }); } catch (e) {} }, 40000);
    // a doua mulțumire, fără poză: se văd inițialele
    setTimeout(function () { try { applyMoment({ kind: 'thanks', name: 'Bogdan', avatar: '', gift: 'Galaxie', diamonds: 1000 }); } catch (e) {} }, 95000);
    setTimeout(function () { demoFollow = { name: 'Cristian' }; applyState(demoState(), false); }, 70000);
  }

  /* ---------- websocket ---------- */
  var ws = null, retryTimer = null, backoff = 3000, gotState = false;
  function scheduleReconnect() {
    if (retryTimer) return;
    retryTimer = setTimeout(function () { retryTimer = null; connect(); }, backoff);
    backoff = Math.min(backoff * 2, 60000);
  }
  function connect() {
    if (DEMO) return;
    try {
      ws = new WebSocket(WS_URL);
    } catch (e) { scheduleReconnect(); return; }
    ws.onopen = function () { backoff = 3000; gotState = false; };
    ws.onmessage = function (e) {
      try {
        var msg = JSON.parse(e.data);
        if (!msg || typeof msg !== 'object') return;
        if (msg.event === 'banner:state') { applyState(msg.data, !gotState); gotState = true; }
        else if (msg.event === 'widget:settings') applySettings(msg.data);
        else if (msg.event === 'banner:moment') applyMoment(msg.data);
        else if (msg.event === 'widget:reset') { st = null; liveAnchor = null; thanks = null; thanksQueue = false; }
      } catch (err) {}
    };
    ws.onclose = function (ev) { scheduleReconnectFor(ev); };
    ws.onerror = function () { try { ws.close(); } catch (e) {} };
  }
  function scheduleReconnectFor(ev) {
    if (ev && ev.code === 4003) backoff = Math.max(backoff, 60000);
    scheduleReconnect();
  }
  connect();

  /* events-feed: evenimentele (follow, cadou, like, share) vin cu poza de profil (avatar) și,
     la cadouri, cu imaginea cadoului (giftImageUrl). banner:state nu le trimite pentru follow / ultimul cadou.
     last-gifter / last-follower: ultimul cadou (cu poza și imaginea cadoului) și ultimul urmăritor (cu poza), trimise la conectare. */
  function handleFeedMsg(msg) {
    if (!msg || typeof msg !== 'object') return;
    var d = msg.data && typeof msg.data === 'object' ? msg.data : null;
    if (msg.event === 'event') onFeedEvent(d || msg);
    else if (msg.event === 'last:update' && d) onFeedEvent(d.last && typeof d.last === 'object' ? d.last : d);
  }
  function openFeed(url) {
    if (DEMO) return;
    var sock = null, timer = null, backoff = 3000;
    function schedule(ev) {
      if (timer) return;
      if (ev && ev.code === 4003) backoff = Math.max(backoff, 60000);
      timer = setTimeout(function () { timer = null; open(); }, backoff);
      backoff = Math.min(backoff * 2, 60000);
    }
    function open() {
      try { sock = new WebSocket(url); } catch (e) { schedule(); return; }
      sock.onopen = function () { backoff = 3000; };
      sock.onmessage = function (e) { try { handleFeedMsg(JSON.parse(e.data)); } catch (err) {} };
      sock.onclose = function (ev) { schedule(ev); };
      sock.onerror = function () { try { sock.close(); } catch (e) {} };
    }
    open();
  }
  openFeed(FEED_URL);
  for (var li = 0; li < LAST_URLS.length; li++) openFeed(LAST_URLS[li]);

  /* ---------- slides ---------- */
  function liveNow() { return DEMO || (st && st.liveSec !== null); }
  function liveSeconds() {
    if (liveAnchor === null) return null;
    return Math.max(0, Math.floor((Date.now() - liveAnchor) / 1000));
  }
  function hms(s) {
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return p(h) + ':' + p(m) + ':' + p(x);
  }
  function goalCurrent() {
    if (!st) return null;
    if (goalMetric === 'likes') return st.likes;
    return null;
  }

  function availableStats() {
    var out = [];
    if (!st || !liveNow()) return out;
    out.push('stats');
    if (liveSeconds() !== null) out.push('duration');
    if (st.top.length || st.supp.length) out.push('top');
    if (st.supp.length >= 2 || st.top.length >= 2) out.push('top3');
    if (st.gift) out.push('gift');
    if (st.follow) out.push('follow');
    if (thanks) out.push('thanks');
    if (goalTarget > 0 && goalCurrent() !== null) out.push('goal');
    return out;
  }

  // DOM for stat slides, created once
  var box = document.createElement('div');
  box.className = 'ts-slide';
  box.setAttribute('aria-live', 'off');
  promo.appendChild(box);
  var demoTag = null;
  if (DEMO) {
    demoTag = document.createElement('div');
    demoTag.className = 'ts-demo-tag';
    demoTag.textContent = 'DEMO · DATE FICTIVE';
    var scene = document.getElementById('scene');
    if (scene) scene.appendChild(demoTag);
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  var GEM_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#7fe9ff" d="M6.2 3h11.6l4.2 6.1L12 21.5 1.9 9.1 6.2 3Z"/><path fill="#00c8ea" d="M1.9 9.1H22l-10 12.4L1.9 9.1Z"/><path fill="#d8fbff" d="M6.2 3h11.6l-2.6 6.1H8.8L6.2 3Z"/><path fill="#4fdcf5" d="M8.8 9.1h6.4L12 21.5 8.8 9.1Z"/></svg>';
  var GIFT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="#ffd34f"><path d="M20 7h-2.2A3 3 0 0 0 12 4.5 3 3 0 0 0 6.2 7H4a1 1 0 0 0-1 1v3h8V8h2v3h8V8a1 1 0 0 0-1-1ZM9 5.5A1.5 1.5 0 0 1 11 7H9a1.5 1.5 0 0 1 0-1.5ZM15 5.5A1.5 1.5 0 1 1 15 7h-2a1.5 1.5 0 0 1 2-1.5ZM3 12v8a1 1 0 0 0 1 1h7v-9Zm10 9h7a1 1 0 0 0 1-1v-8h-8Z"/></svg>';
  function gem() { var g = el('span', 'ts-gemsvg'); g.innerHTML = GEM_SVG; return g; }
  function amount(n, cls) {
    var a = el('span', 'ts-amt' + (cls ? ' ' + cls : ''));
    a.appendChild(gem());
    a.appendChild(document.createTextNode(fmt(n)));
    return a;
  }
  /* Imaginea cadoului; dacă lipsește sau nu se încarcă, rămâne iconița generică de cadou. */
  function giftIcon(giftName) {
    var w = el('span', 'ts-gico');
    w.innerHTML = GIFT_SVG;
    var src = giftImgByName[nameKey(giftName)] || '';
    if (src) {
      var im = document.createElement('img');
      im.className = 'ts-gimg'; im.alt = ''; im.referrerPolicy = 'no-referrer';
      im.style.visibility = 'hidden';
      im.onload = function () { im.style.visibility = ''; w.classList.add('has-img'); };
      im.onerror = function () { im.style.display = 'none'; w.classList.remove('has-img'); };
      im.src = src;
      w.appendChild(im);
    }
    return w;
  }
  /* Avatar rotund cu inel auriu; dacă lipsește sau nu se încarcă, rămâne inițiala în cercul auriu. */
  function avatar(p, always, cls) {
    var a = el('span', 'ts-ava' + (cls ? ' ' + cls : ''));
    a.appendChild(el('b', 'ts-ini', initial(p && p.name)));
    if (p && p.avatar) {
      var im = document.createElement('img');
      im.className = 'ts-av'; im.alt = ''; im.referrerPolicy = 'no-referrer';
      im.style.visibility = 'hidden';
      im.onload = function () { im.style.visibility = ''; };
      im.onerror = function () { im.style.display = 'none'; };
      im.src = p.avatar;
      a.appendChild(im);
    }
    return a;
  }

  var durationEl = null;
  function renderStat(id) {
    box.textContent = '';
    durationEl = null;
    promo.classList.remove('is-account', 'is-thanks', 'is-sponsor');
    promo.classList.add('is-ts');
    if (id === 'stats') {
      var row = el('div', 'ts-row');
      [['Vizitatori', st.viewers], ['Like-uri', st.likes], ['Diamante', st.diamonds]].forEach(function (c) {
        var cell = el('div', 'ts-cell');
        cell.appendChild(el('small', 'ts-k', c[0]));
        cell.appendChild(el('b', 'ts-v', fmt(c[1])));
        row.appendChild(cell);
      });
      box.appendChild(row);
    } else if (id === 'duration') {
      var d = el('div', 'ts-line');
      d.appendChild(el('small', 'ts-k', 'Durata live-ului'));
      durationEl = el('b', 'ts-v ts-time', hms(liveSeconds() || 0));
      d.appendChild(durationEl);
      box.appendChild(d);
    } else if (id === 'top') {
      var t = st.top[0] || st.supp[0];
      var l = el('div', 'ts-person');
      l.appendChild(avatar({ name: t.name, avatar: knownAvatar(t.name, t.avatar) }, true));
      var txt = el('div', 'ts-txt');
      txt.appendChild(el('small', 'ts-k', st.top.length ? 'Top donator' : 'Top susținător'));
      var nm = el('b', 'ts-v ts-name');
      nm.appendChild(el('span', 'ts-nm', t.name));
      if (t.n) { var an = amount(t.n, 'ts-n'); nm.appendChild(an); }
      txt.appendChild(nm);
      l.appendChild(txt);
      box.appendChild(l);
    } else if (id === 'top3') {
      var list = st.supp.length >= 2 ? st.supp : st.top;
      var w = el('div', 'ts-line');
      w.appendChild(el('small', 'ts-k', st.supp.length >= 2 ? 'Top 3 susținători' : 'Top 3 donatori'));
      var line = el('b', 'ts-v ts-top3');
      list.slice(0, 3).forEach(function (p, i) {
        var s = el('span', 'ts-p');
        s.appendChild(el('i', 'ts-rk', (i + 1) + '.'));
        s.appendChild(avatar({ name: p.name, avatar: knownAvatar(p.name, p.avatar) }, true, 'ts-ava-sm'));
        s.appendChild(el('span', 'ts-nm', p.name));
        line.appendChild(s);
      });
      w.appendChild(line);
      box.appendChild(w);
    } else if (id === 'gift') {
      var g = el('div', 'ts-person ts-giftrow');
      g.appendChild(avatar({ name: st.gift.name, avatar: knownAvatar(st.gift.name, '') }, true));
      var gtx = el('div', 'ts-txt');
      gtx.appendChild(el('small', 'ts-k', 'Ultimul cadou'));
      var gt = el('b', 'ts-v ts-sentence');
      gt.appendChild(el('span', 'ts-nm', st.gift.name));
      gt.appendChild(document.createTextNode(' a trimis '));
      gt.appendChild(el('span', 'ts-gold ts-cnt', st.gift.count + '×'));
      gt.appendChild(giftIcon(st.gift.gift));
      gt.appendChild(el('span', 'ts-gold ts-giftname', st.gift.gift));
      gtx.appendChild(gt);
      g.appendChild(gtx);
      box.appendChild(g);
    } else if (id === 'follow') {
      var f = el('div', 'ts-person ts-followrow');
      f.appendChild(avatar({ name: st.follow.name, avatar: knownAvatar(st.follow.name, '') }, true));
      var ftx = el('div', 'ts-txt');
      ftx.appendChild(el('small', 'ts-k', 'Urmăritor nou'));
      f.appendChild(ftx);
      var f = ftx;
      var ft = el('b', 'ts-v ts-sentence');
      ft.appendChild(document.createTextNode('Bun venit, '));
      ft.appendChild(el('span', 'ts-nm ts-gold', st.follow.name));
      ft.appendChild(document.createTextNode('!'));
      f.appendChild(ft);
      box.appendChild(f.parentNode);
    } else if (id === 'thanks' && thanks) {
      var th = el('div', 'ts-person ts-thanks');
      th.appendChild(avatar(thanks, true));
      var tt = el('div', 'ts-txt');
      tt.appendChild(el('small', 'ts-k', 'Mulțumim pentru cadou'));
      var ts2 = el('b', 'ts-v ts-sentence');
      ts2.appendChild(document.createTextNode('Mulțumesc, '));
      ts2.appendChild(el('span', 'ts-nm', thanks.name));
      ts2.appendChild(document.createTextNode('!'));
      if (thanks.gift || thanks.diamonds) {
        var gd = el('span', 'ts-gift');
        if (thanks.gift) { gd.appendChild(giftIcon(thanks.gift)); gd.appendChild(el('span', 'ts-gold ts-giftname', thanks.gift)); }
        if (thanks.diamonds) {
          var dm = el('span', 'ts-dia');
          dm.appendChild(gem());
          dm.appendChild(document.createTextNode(fmt(thanks.diamonds)));
          gd.appendChild(dm);
        }
        ts2.appendChild(gd);
      }
      tt.appendChild(ts2);
      th.appendChild(tt);
      box.appendChild(th);
    } else if (id === 'goal') {
      var cur = goalCurrent() || 0;
      var pct = Math.max(0, Math.min(100, cur / goalTarget * 100));
      var gw = el('div', 'ts-goal');
      var head = el('div', 'ts-goal-head');
      head.appendChild(el('small', 'ts-k', 'Obiectiv like-uri'));
      var nums = el('b', 'ts-goal-n');
      nums.appendChild(el('span', 'ts-gold', fmt(cur)));
      nums.appendChild(el('span', 'ts-sep', ' / ' + fmt(goalTarget)));
      head.appendChild(nums);
      gw.appendChild(head);
      var bar = el('div', 'ts-bar');
      var fill = el('div', 'ts-fill');
      fill.style.width = pct.toFixed(1) + '%';
      bar.appendChild(fill);
      gw.appendChild(bar);
      box.appendChild(gw);
    }
  }

  function renderBase(i) {
    promo.classList.remove('is-ts');
    base.render(i);
  }

  /* ---------- rotation ---------- */
  var active = false;       // stats rotation running
  var seqIndex = 0, statCursor = 0, lastKey = '';
  var shownStat = null;
  var thanksHoldKey = '';

  function pickNext(slot) {
    var stats = availableStats();
    if (highlight && stats.indexOf(highlight) >= 0) {
      var h = highlight; highlight = null;
      if (h === 'thanks') thanksHoldKey = 's:thanks';
      return 's:' + h;
    }
    highlight = null;
    if (base.isSponsor(base.current())) return 'b:' + base.current();
    if (stats.length && slot % STAT_EVERY === 1) {
      var id = stats[statCursor % stats.length];
      statCursor++;
      return 's:' + id;
    }
    return 'b:' + base.current();
  }

  function show(key, animate) {
    lastKey = key;
    function paint() {
      if (key.charAt(0) === 's') { shownStat = key.slice(2); lastSig = statSig(shownStat); renderStat(shownStat); }
      else { shownStat = null; renderBase(base.current()); }
      thanksHoldUntil = shownStat === 'thanks' && key === thanksHoldKey ? Date.now() + THANKS_HOLD_MS : 0;
      thanksHoldKey = '';
      promo.classList.remove('leaving');
      if (animate) promo.classList.add('entering');
    }
    if (!animate) { paint(); return; }
    promo.classList.remove('entering');
    promo.classList.add('leaving');
    setTimeout(paint, TRANS_MS);
  }

  function startActive() {
    active = true;
    base.paused = true;
    seqIndex = 0; statCursor = 0;
    show(pickNext(seqIndex), true);
  }
  function stopActive() {
    active = false;
    base.paused = false;
    shownStat = null;
    promo.classList.remove('is-ts');
    // the base rotation re-renders itself on its next change; force a clean repaint now
    promo.classList.remove('leaving');
    renderBase(base.current());
  }

  var lastBase = base.current();
  setInterval(function () {
    try {
      var live = !!liveNow() && availableStats().length > 0;
      if (thanksQueue && live) { thanksQueue = false; highlight = 'thanks'; }
      if (live && !active) { startActive(); lastBase = base.current(); return; }
      if (!live && active) { stopActive(); lastBase = base.current(); return; }
      if (!active) return;

      // refresh the currently shown stat in place (numbers change), without animation
      if (shownStat && shownStat !== 'duration' && !promo.classList.contains('leaving')) {
        var stats = availableStats();
        if (stats.indexOf(shownStat) < 0) { shownStat = null; }
        else refreshInPlace();
      }

      var b = base.current();
      var changed = b !== lastBase;
      lastBase = b;
      if (highlight) { seqIndex++; show(pickNext(seqIndex), true); return; }
      if (changed) {
        if (shownStat === 'thanks' && Date.now() < thanksHoldUntil) return; // ține mulțumirea pe ecran
        seqIndex++; show(pickNext(seqIndex), true);
      }
    } catch (e) {}
  }, 100);

  var lastSig = '';
  function statSig(id) {
    if (!st) return id;
    try {
      if (id === 'goal') return id + '|' + goalCurrent() + '|' + goalTarget;
      if (id === 'thanks') return id + '|' + feedRev + '|' + JSON.stringify(thanks);
      return id + '|' + feedRev + '|' + JSON.stringify([st.viewers, st.likes, st.diamonds, st.top, st.supp, st.gift, st.follow]);
    } catch (e) { return id; }
  }
  function refreshInPlace() {
    if (!shownStat || shownStat === 'duration' || promo.classList.contains('leaving')) return;
    if (availableStats().indexOf(shownStat) < 0) return;
    var sig = statSig(shownStat);
    if (sig === lastSig) return;
    lastSig = sig;
    renderStat(shownStat);
  }

  setInterval(function () {
    try {
      if (durationEl && liveSeconds() !== null) durationEl.textContent = hms(liveSeconds());
    } catch (e) {}
  }, 500);

  /* Teste din panou: „Bun venit” sau mulțumirea cu avatar, chiar dacă live-ul e oprit.
     Evenimentele marcate for:'alerts' rămân doar la pagina de alerte. */
  var testSlideTimer = null;
  function testDetail(detail) {
    if (typeof detail === 'string') {
      try { detail = JSON.parse(detail); } catch (e) { return null; }
    }
    if (!detail || typeof detail !== 'object') return null;
    if (!detail.type && detail.event_data && typeof detail.event_data === 'object') detail = detail.event_data;
    return detail;
  }
  function testName(d) {
    var name = str(String(d.nickname || d.name || d.username || '')).replace(/^@+/, '');
    return name || 'Cineva';
  }
  function testAvatar(u) {
    if (typeof u !== 'string' || !u) return '';
    var safe = avatarUrl(u);
    if (safe) return safe;
    if (/^assets\/[A-Za-z0-9._\-]+\.(svg|png|jpe?g|webp|gif)$/.test(u)) return u;
    return '';
  }
  function ensureOfflineState() {
    if (st) return;
    st = {
      viewers: 0, likes: 0, diamonds: 0, follows: 0, gifts: 0, liveSec: null,
      top: [], likers: [], combos: [], supp: [], follow: null, gift: null, goalN: [null, null]
    };
  }
  function showTestSlide(kind) {
    clearTimeout(testSlideTimer);
    if (liveNow()) { highlight = kind; return; }
    highlight = null;
    base.paused = true;
    show('s:' + kind, false);
    promo.classList.add('entering');
    testSlideTimer = setTimeout(function () {
      if (liveNow()) return;
      highlight = null;
      base.paused = false;
      shownStat = null;
      promo.classList.remove('leaving');
      renderBase(base.current());
    }, THANKS_HOLD_MS);
  }
  function onBarTest(detail) {
    var d = testDetail(detail);
    if (!d || d.for === 'alerts') return;
    var type = String(d.type || '');
    if (type === 'follow') {
      ensureOfflineState();
      st.follow = { name: testName(d) };
      showTestSlide('follow');
    } else if (type === 'gift' || type === 'combo' || type === 'thanks') {
      var rawDia = typeof d.diamonds === 'number' ? d.diamonds : Number(d.diamonds);
      var diamonds = num(rawDia);
      thanks = {
        name: testName(d),
        avatar: testAvatar(d.avatar),
        gift: str(String(d.giftName || d.gift || '')),
        diamonds: diamonds == null ? 0 : diamonds
      };
      showTestSlide('thanks');
    }
  }
  window.addEventListener('kipzone-test', function (e) { try { onBarTest(e.detail); } catch (err) {} });
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin) return;
    var msg = e.data;
    if (!msg || typeof msg !== 'object' || msg.type !== 'kipzone-test') return;
    try { onBarTest(msg.detail); } catch (err) {}
  });

  window.KipTikStage = { state: function () { return st; }, live: liveNow, active: function () { return active; } };
})();
