/* KIPZONE — Top rotativ (stil KipZone), aceeași formă și dimensiuni ca TikStage „Rotating Top”.
 * Date: chiar fluxul TikStage al widgetului, wss://www.tikstage.com/ws/widget?cid=146403&widget=top-rotator
 *   mesaj „toprotator:update” { board: gifters|likers|supporters|leaderboard, users: [{tiktokUserId, username, nickname, profilePictureUrl, totalAmount}] }
 *   => aceleași clasamente ca widgetul TikStage, inclusiv la reîncărcarea sursei.
 * Rotație: Top donatori <-> Top like-uri (ca setările lui), la fiecare 8 s, tranziție „flip”.
 * Parametri URL:
 *   demo=1            date fictive (nu se conectează la TikStage)
 *   boards=gifters,likers   ce clasamente se rotesc (implicit gifters,likers; posibile: supporters, leaderboard)
 *   rotate=8          secunde pe clasament (min 3)
 *   rows=5            rânduri afișate (3–10)
 *   scale=1.5         multiplicator peste scalarea automată
 *   fit=contain|width|none  cum se scalează în sursă (implicit contain)
 *   align=left|center poziția în sursă (implicit left = stânga-sus)
 *   lang=en           titluri în engleză (implicit ro)
 *   bg=1              fundal gri doar pentru previzualizare
 *   test=1            arată eticheta DEMO
 * Teste din panou: evenimentul „kipzone-test” (OBS emit_event sau postMessage aceeași origine).
 */
(function () {
  'use strict';

  var q;
  try { q = new URLSearchParams(location.search); } catch (e) { q = { get: function () { return null; } }; }
  function num(name, def, min, max) {
    var v = Number(q.get(name));
    if (q.get(name) === null || q.get(name) === '' || !isFinite(v)) return def;
    return Math.min(max, Math.max(min, v));
  }
  var CID = String(q.get('cid') || '146403').replace(/[^0-9]/g, '') || '146403';
  var OPT = {
    demo: q.get('demo') === '1',
    boards: String(q.get('boards') || 'gifters,likers').split(',').map(function (s) { return s.trim(); }).filter(Boolean),
    rotate: num('rotate', 8, 3, 120),
    rows: Math.round(num('rows', 5, 3, 10)),
    scale: num('scale', 1, 0.1, 10),
    fit: q.get('fit') || 'contain',
    align: q.get('align') || 'left',
    lang: q.get('lang') === 'en' ? 'en' : 'ro'
  };
  if (q.get('bg') === '1') document.body.classList.add('kz-bg');

  var BASE_W = 320, BASE_TOP = 40, TITLE_H = 30, ROW_H = 44, GAP = 6;
  var BASE_H = BASE_TOP + TITLE_H + OPT.rows * ROW_H + (OPT.rows - 1) * GAP; // 314 pentru 5 rânduri

  var TITLES = {
    ro: { gifters: 'Top donatori', likers: 'Top like-uri', supporters: 'Top susținători', leaderboard: 'Clasament', empty: 'Aștept date din live…' },
    en: { gifters: 'Top Gifters', likers: 'Top Likers', supporters: 'Top Supporters', leaderboard: 'Leaderboard', empty: 'Waiting for live data…' }
  }[OPT.lang];

  var GEM = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path fill="#00d9f5" d="M6 2h12l4 6-10 14L2 8l4-6z"/><path fill="#9beefb" d="M6 2h12l-2 6H8L6 2z"/><path fill="#00a8c2" d="M2 8h20l-10 14L2 8z" opacity=".55"/></svg>';
  var HEART = '<svg viewBox="0 0 122.88 107.39" xmlns="http://www.w3.org/2000/svg"><path fill="#ff5f8f" fill-rule="evenodd" d="M60.83,17.18c8-8.35,13.62-15.57,26-17C110-2.46,131.27,21.26,119.57,44.61c-3.33,6.65-10.11,14.56-17.61,22.32-8.23,8.52-17.34,16.87-23.72,23.65l-17.41,16.81L43.1,90.4C35.4,82.46,27.7,74.51,20,66.57,2.37,48.32-.66,31.42,3.21,20.6,7.13,9.66,18.5,3.13,30.39,3.55c8.62.3,17.58,4.21,25.79,13.63h4.65z"/></svg>';
  var CROWN = '<svg viewBox="0 0 64 54" xmlns="http://www.w3.org/2000/svg"><path fill="#ffd34f" stroke="#a8780f" stroke-width="2" stroke-linejoin="round" d="M6 46 2 14l16 12L32 6l14 20 16-12-4 32z"/><rect x="6" y="42" width="52" height="8" rx="2" fill="#e0b12e"/><circle cx="32" cy="30" r="4" fill="#fff6d0"/></svg>';

  var fitEl = document.getElementById('fit');
  var stage = document.getElementById('stage');
  var panel = document.getElementById('panel');
  var titleEl = document.getElementById('title');
  var listEl = document.getElementById('list');

  /* ---------- scalare: scena de bază umple sursa, păstrând proporțiile ---------- */
  stage.style.height = BASE_H + 'px';
  function layout() {
    var vw = fitEl.clientWidth || window.innerWidth, vh = fitEl.clientHeight || window.innerHeight;
    var s;
    if (OPT.fit === 'none') s = 1;
    else if (OPT.fit === 'width') s = vw / BASE_W;
    else s = Math.min(vw / BASE_W, vh / BASE_H);
    s *= OPT.scale;
    var x = 0, y = 0;
    if (OPT.align === 'center') { x = (vw - BASE_W * s) / 2; y = (vh - BASE_H * s) / 2; }
    stage.style.transform = 'translate(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px) scale(' + s.toFixed(4) + ')';
  }
  window.addEventListener('resize', layout);
  layout();

  /* ---------- date ---------- */
  var data = {};          // board -> listă
  var current = null, idx = 0, rotTimer = null, fadeTimer = null;
  var prevIds = [];       // id-urile afișate anterior pe clasamentul curent
  var bumpedAt = {};

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmt(n) { try { return Number(n || 0).toLocaleString(OPT.lang === 'ro' ? 'ro-RO' : 'en-US'); } catch (e) { return String(n); } }
  function avatarUrl(u) {
    if (typeof u !== 'string' || !u) return '';
    if (u.indexOf('assets/') === 0) return u;
    if (!/^https:\/\//.test(u)) return '';
    if (u.indexOf('tiktokcdn') >= 0 || u.indexOf('tiktok.com') >= 0) return 'https://images.weserv.nl/?url=' + encodeURIComponent(u.replace(/^https?:\/\//, '')) + '&default=1&maxage=1d&w=200&h=200&fit=cover';
    return u;
  }
  function normUser(u, i) {
    u = u || {};
    var name = String(u.nickname || u.name || u.username || '').trim() || 'unknown';
    return {
      id: String(u.tiktokUserId || u.userId || u.id || name),
      name: name.length > 40 ? name.slice(0, 40) : name,
      avatar: avatarUrl(u.profilePictureUrl || u.avatar || u.avatarUrl || ''),
      n: Math.max(0, Math.round(Number(u.totalAmount != null ? u.totalAmount : (u.n != null ? u.n : u.diamonds)) || 0))
    };
  }
  function enabledBoards() {
    return OPT.boards.filter(function (b) { return TITLES[b] && data[b] && data[b].length; });
  }

  function rowHtml(u, rank, isNew) {
    var icon = current === 'likers' ? HEART : GEM;
    var pulse = Date.now() - (bumpedAt[u.id] || 0) < 10000 ? ' pulse' : '';
    var initial = esc(Array.from(u.name.replace(/^@+/, ''))[0] || '?').toUpperCase();
    return '<div class="kz-row' + (isNew ? ' slide-in' : '') + '" data-rank="' + rank + '" data-uid="' + esc(u.id) + '">'
      + '<div class="kz-rank">' + rank + '</div>'
      + '<div class="kz-avatar"><span class="ph">' + initial + '</span>'
      + (u.avatar ? '<img class="pic" src="' + esc(u.avatar) + '" alt="" onerror="this.remove()">' : '')
      + '<span class="kz-crown">' + CROWN + '</span></div>'
      + '<div class="kz-text"><div class="kz-name">' + esc(u.name) + '</div>'
      + '<div class="kz-points"><span class="ico' + pulse + '">' + icon + '</span><span class="cnt">' + esc(fmt(u.n)) + '</span></div></div>'
      + '</div>';
  }

  function render(quiet) {
    if (!current) {
      titleEl.textContent = '';
      titleEl.className = 'kz-title';
      listEl.innerHTML = '<div class="kz-empty">' + esc(TITLES.empty) + '</div>';
      prevIds = [];
      return;
    }
    var list = (data[current] || []).slice(0, OPT.rows);
    titleEl.textContent = TITLES[current];
    titleEl.className = 'kz-title ' + current;
    var html = '';
    for (var i = 0; i < list.length; i++) {
      var isNew = !quiet && prevIds.length > 0 && prevIds.indexOf(list[i].id) < 0;
      html += rowHtml(list[i], i + 1, isNew);
    }
    listEl.innerHTML = html;
    prevIds = list.map(function (u) { return u.id; });
  }

  function paint(b, quiet) {
    if (b !== current) { current = b; prevIds = []; bumpedAt = {}; }
    render(quiet);
  }
  function paintEmpty() { current = null; render(true); }

  function transitionTo(b) {
    if (fadeTimer) clearTimeout(fadeTimer);
    panel.classList.add('fade');
    fadeTimer = setTimeout(function () {
      fadeTimer = null;
      if (enabledBoards().indexOf(b) < 0) startRotation();
      else paint(b, true);
      panel.classList.remove('fade');
    }, 230);
  }
  function showNext() {
    var list = enabledBoards();
    if (!list.length) { paintEmpty(); return; }
    if (list.length === 1) { if (list[0] !== current) transitionTo(list[0]); return; }
    if (idx >= list.length) idx = 0;
    var b = list[idx++];
    if (b === current) { if (idx >= list.length) idx = 0; b = list[idx++]; }
    transitionTo(b);
  }
  function startRotation() {
    if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = null; panel.classList.remove('fade'); }
    if (rotTimer) clearInterval(rotTimer);
    var list = enabledBoards();
    idx = 0;
    if (list.length) { paint(list[0], false); idx = 1; } else paintEmpty();
    rotTimer = setInterval(showNext, OPT.rotate * 1000);
  }

  function setBoard(board, users) {
    if (!TITLES[board] || !Array.isArray(users)) return;
    var had = enabledBoards().length;
    var list = users.map(normUser).sort(function (a, b) { return b.n - a.n; });
    if (board === current) {
      var old = {};
      (data[board] || []).forEach(function (u) { old[u.id] = u.n; });
      list.forEach(function (u) { if (old[u.id] != null && u.n > old[u.id]) bumpedAt[u.id] = Date.now(); });
    }
    data[board] = list;
    if (board === current) render(false);
    if (!had && enabledBoards().length) startRotation();
    else if (current && enabledBoards().indexOf(current) < 0) startRotation();
  }

  /* ---------- conexiune TikStage ---------- */
  var ws = null, retry = null;
  function connect() {
    try { ws = new WebSocket('wss://www.tikstage.com/ws/widget?cid=' + encodeURIComponent(CID) + '&widget=top-rotator'); }
    catch (e) { retry = setTimeout(connect, 3000); return; }
    ws.onmessage = function (e) {
      try {
        var m = JSON.parse(e.data);
        if (!m || m.event === 'system') return;
        if (m.event === 'toprotator:update') { var d = m.data || {}; setBoard(d.board, d.users); }
        else if (m.event === 'widget:reset') { data = {}; startRotation(); }
      } catch (err) {}
    };
    ws.onclose = function () { retry = setTimeout(connect, 3000); };
    ws.onerror = function () { try { ws.close(); } catch (e) {} };
  }

  /* ---------- demo ---------- */
  function demoData() {
    var mk = function (b, names, base) {
      return names.map(function (n, i) { return { tiktokUserId: b + i, nickname: n, profilePictureUrl: i % 2 ? 'assets/demo-avatar.svg' : '', totalAmount: Math.round(base / (i + 1.2)) }; });
    };
    setBoard('gifters', mk('g', ['🎀R🌸o🌷x🌸y🎀', 'marco', 'zoe', 'kai', 'ivy', 'theo'], 160000));
    setBoard('likers', mk('l', ['nova', 'rin', 'sora', 'max', 'bee', 'eli'], 150000));
  }
  function demoTick() {
    ['gifters', 'likers'].forEach(function (b) {
      var list = (data[b] || []).slice();
      if (!list.length) return;
      var i = Math.floor(Math.random() * list.length);
      list[i] = Object.assign({}, list[i], { totalAmount: list[i].n + Math.floor(Math.random() * 6000) + 200 });
      setBoard(b, list.map(function (u) { return { tiktokUserId: u.id, nickname: u.name, profilePictureUrl: u.avatar, totalAmount: u.totalAmount != null ? u.totalAmount : u.n }; }));
    });
  }

  /* ---------- teste din panou (kipzone-test) ---------- */
  function normalizeTest(detail) {
    if (typeof detail === 'string') { try { detail = JSON.parse(detail); } catch (e) { return null; } }
    if (!detail || typeof detail !== 'object') return null;
    if (!detail.type && detail.event_data && typeof detail.event_data === 'object') detail = detail.event_data;
    return detail;
  }
  function onTest(detail) {
    var d = normalizeTest(detail);
    if (!d) return;
    var t = String(d.type || '');
    // Buton dedicat „Top rotativ”: pornește datele demo.
    if (t === 'top' || t === 'toprotator' || d.for === 'top') {
      if (d.action === 'reset') { data = {}; startRotation(); return; }
      demoData();
      document.getElementById('demo-tag').hidden = false;
      return;
    }
    // Cadou / like de test: se adună în clasamentul demo.
    if (t === 'gift' || t === 'combo' || t === 'like') {
      var board = t === 'like' ? 'likers' : 'gifters';
      var name = String(d.nickname || d.name || d.username || 'Test').trim();
      var add = t === 'like' ? Math.max(1, Math.round(Number(d.likeCount || d.count) || 1))
        : Math.max(1, Math.round(Number(d.diamonds || d.totalDiamonds) || 1));
      var list = (data[board] || []).map(function (u) { return { tiktokUserId: u.id, nickname: u.name, profilePictureUrl: u.avatar, totalAmount: u.n }; });
      var hit = list.filter(function (u) { return u.nickname === name; })[0];
      if (hit) hit.totalAmount += add; else list.push({ tiktokUserId: 'test-' + name, nickname: name, profilePictureUrl: d.avatar || '', totalAmount: add });
      setBoard(board, list);
    }
  }
  window.addEventListener('kipzone-test', function (e) { try { onTest(e.detail); } catch (err) {} });
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin) return;
    if (e.data && typeof e.data === 'object' && e.data.type === 'kipzone-test') { try { onTest(e.data.detail); } catch (err) {} }
  });

  /* ---------- start ---------- */
  paintEmpty();
  if (OPT.demo) {
    document.getElementById('demo-tag').hidden = q.get('tag') === '0';
    demoData();
    setInterval(demoTick, 1500);
  } else {
    connect();
  }

  window.KipTop = { data: function () { return data; }, current: function () { return current; }, test: onTest, layout: layout, base: [BASE_W, BASE_H] };
})();

