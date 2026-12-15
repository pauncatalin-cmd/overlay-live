/* Panou de control KIP ZONE.
   Parola obs-websocket nu se scrie în repo, în URL sau în consolă.
   Dacă „ține minte” e bifat, rămâne doar în localStorage. */
(function () {
  'use strict';

  var ALERTS_INPUT = 'Web - Alerte KipZone';
  var OVERLAY_INPUT = 'Web - Overlay';
  var LS = {
    host: 'kipzone.panel.host',
    port: 'kipzone.panel.port',
    remember: 'kipzone.panel.remember',
    password: 'kipzone.panel.password'
  };

  var ALERT_FLAGS = ['follow', 'gift', 'like', 'share', 'sound', 'followsound', 'giftsound'];
  var ALERT_NUMS = [
    { key: 'vol', def: 0.7, min: 0, max: 1, digits: 2 },
    { key: 'giftmin', def: 1, min: 0, max: 1000000, digits: 0 },
    { key: 'giftmax', def: 99, min: 0, max: 1000000, digits: 0 },
    { key: 'likestep', def: 500, min: 1, max: 1000000, digits: 0 },
    { key: 'hold', def: 4, min: 1.5, max: 20, digits: 2 },
    { key: 'combowait', def: 2.5, min: 0.3, max: 10, digits: 2 }
  ];

  function $(id) { return document.getElementById(id); }
  function lsGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function lsSet(key, value) { try { localStorage.setItem(key, value); } catch (e) {} }
  function lsDel(key) { try { localStorage.removeItem(key); } catch (e) {} }

  function splitUrl(raw) {
    var s = String(raw || '');
    var hash = '';
    var hi = s.indexOf('#');
    if (hi >= 0) { hash = s.slice(hi); s = s.slice(0, hi); }
    var qi = s.indexOf('?');
    return {
      path: qi >= 0 ? s.slice(0, qi) : s,
      query: qi >= 0 ? s.slice(qi + 1) : '',
      hash: hash
    };
  }
  function writeUrl(parts, sp) {
    var q = sp.toString();
    return parts.path + (q ? '?' + q : '') + (parts.hash || '');
  }
  function clampNum(v, spec) {
    var n = Number(v);
    if (!isFinite(n)) n = spec.def;
    n = Math.min(spec.max, Math.max(spec.min, n));
    if (spec.digits === 0) n = Math.round(n);
    else n = Math.round(n * Math.pow(10, spec.digits)) / Math.pow(10, spec.digits);
    return n;
  }
  function flagFrom(sp, key) {
    if (!sp.has(key)) return true;
    var v = sp.get(key);
    return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
  }
  function alertsFromUrl(raw) {
    var sp = new URLSearchParams(splitUrl(raw).query);
    var out = {};
    ALERT_FLAGS.forEach(function (key) { out[key] = flagFrom(sp, key); });
    ALERT_NUMS.forEach(function (spec) {
      if (!sp.has(spec.key)) out[spec.key] = spec.def;
      else {
        var n = Number(sp.get(spec.key));
        out[spec.key] = isFinite(n) ? clampNum(n, spec) : spec.def;
      }
    });
    out.demo = sp.get('demo') === '1';
    return out;
  }
  function alertsToUrl(raw, values) {
    var parts = splitUrl(raw);
    var sp = new URLSearchParams(parts.query);
    ALERT_FLAGS.forEach(function (key) {
      if (values[key]) sp.delete(key);
      else sp.set(key, '0');
    });
    ALERT_NUMS.forEach(function (spec) {
      var n = clampNum(values[spec.key], spec);
      if (n === spec.def) sp.delete(spec.key);
      else sp.set(spec.key, String(n));
    });
    if (values.demo) sp.set('demo', '1');
    else sp.delete('demo');
    return writeUrl(parts, sp);
  }
  function overlayFromUrl(raw) {
    var sp = new URLSearchParams(splitUrl(raw).query);
    return { tsdemo: sp.get('tsdemo') === '1' };
  }
  function overlayToUrl(raw, values) {
    var parts = splitUrl(raw);
    var sp = new URLSearchParams(parts.query);
    if (values.tsdemo) sp.set('tsdemo', '1');
    else sp.delete('tsdemo');
    return writeUrl(parts, sp);
  }

  function bytesToB64(buf) {
    var arr = new Uint8Array(buf);
    var bin = '';
    for (var i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }
  function sha256b64(text) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(bytesToB64);
  }
  /* OBS v5: base64(sha256(base64(sha256(password + salt)) + challenge)) */
  function makeAuth(password, salt, challenge) {
    return sha256b64(String(password) + String(salt)).then(function (secret) {
      return sha256b64(secret + String(challenge));
    });
  }

  var hostEl = $('host');
  var portEl = $('port');
  var passwordEl = $('password');
  var rememberEl = $('remember');
  var connectBtn = $('connect');
  var connMsg = $('conn-msg');
  var statusEl = $('status');
  var testMsg = $('test-msg');
  var alertsMsg = $('alerts-msg');
  var overlayMsg = $('overlay-msg');
  var volEl = $('opt-vol');
  var volOut = $('vol-out');
  var previewSound = $('preview-sound');
  var frameAlerts = $('frame-alerts');
  var frameOverlay = $('frame-overlay');

  var ws = null;
  var authed = false;
  var connecting = false;
  var identified = false;
  var activeGen = 0;
  var reqSeq = 0;
  var pending = {};
  var helloTimer = null;
  var authPassword = '';
  var alertsRaw = '';
  var overlayRaw = '';
  var alertsReady = false;
  var overlayReady = false;
  var previewQueue = [];
  var overlayMetrics = null;

  function setMsg(el, text, kind) {
    el.textContent = text || '';
    el.className = 'msg' + (kind ? ' ' + kind : '');
  }
  function setStatus(state) {
    var text = { on: 'conectat', off: 'deconectat', auth: 'eroare autentificare', wait: 'conectare…' };
    statusEl.dataset.state = text[state] ? state : 'off';
    statusEl.querySelector('span').textContent = text[state] || text.off;
  }
  function errText(err) {
    if (!err) return 'eroare';
    if (typeof err === 'string') return err;
    if (err.comment) return String(err.comment);
    if (err.message) return String(err.message);
    if (err.code === 600) return 'sursa nu a fost găsită';
    return 'cererea a eșuat';
  }
  function syncButtons() {
    var on = authed;
    $('apply-alerts').disabled = !on || !alertsRaw;
    $('refresh-alerts').disabled = !on;
    $('apply-overlay').disabled = !on || !overlayRaw;
    $('refresh-overlay').disabled = !on;
    var busy = authed || connecting;
    connectBtn.textContent = busy ? 'Deconectează' : 'Conectează';
    connectBtn.classList.toggle('primary', !busy);
  }

  function endpoint() {
    var host = hostEl.value.trim() || 'localhost';
    var port = parseInt(String(portEl.value).trim(), 10);
    if (!/^([A-Za-z0-9.-]+|\[[0-9a-fA-F:.]+\])$/.test(host)) return null;
    if (!isFinite(port) || port < 1 || port > 65535) return null;
    return { host: host, port: port, url: 'ws://' + host + ':' + port };
  }

  function rejectPending(message) {
    Object.keys(pending).forEach(function (id) {
      var item = pending[id];
      delete pending[id];
      item.reject(new Error(message));
    });
  }
  function send(op, data) {
    if (!ws || ws.readyState !== 1) return;
    ws.send(JSON.stringify({ op: op, d: data }));
  }
  function obsRequest(type, data) {
    return new Promise(function (resolve, reject) {
      if (!ws || ws.readyState !== 1 || !authed) {
        reject(new Error('OBS nu e conectat.'));
        return;
      }
      var id = 'kz' + (++reqSeq);
      var timer = setTimeout(function () {
        if (!pending[id]) return;
        delete pending[id];
        reject(new Error('OBS nu a răspuns.'));
      }, 8000);
      pending[id] = {
        resolve: function (value) { clearTimeout(timer); resolve(value); },
        reject: function (err) { clearTimeout(timer); reject(err); }
      };
      send(6, { requestType: type, requestId: id, requestData: data || {} });
    });
  }
  function onResponse(data) {
    var item = pending[data.requestId];
    if (!item) return;
    delete pending[data.requestId];
    if (data.requestStatus && data.requestStatus.result) item.resolve(data.responseData || {});
    else item.reject(data.requestStatus || new Error('cererea a eșuat'));
  }

  function disconnect(nextStatus) {
    activeGen++;
    connecting = false;
    authed = false;
    identified = false;
    authPassword = '';
    clearTimeout(helloTimer);
    var sock = ws;
    ws = null;
    if (sock) {
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try { sock.close(); } catch (e) {}
    }
    rejectPending('conexiune închisă');
    setStatus(nextStatus || 'off');
    syncButtons();
  }

  function onIdentified() {
    identified = true;
    authed = true;
    connecting = false;
    clearTimeout(helloTimer);
    lsSet(LS.host, hostEl.value.trim() || 'localhost');
    lsSet(LS.port, String(parseInt(portEl.value, 10) || 4455));
    lsSet(LS.remember, rememberEl.checked ? '1' : '0');
    if (rememberEl.checked) lsSet(LS.password, authPassword);
    else lsDel(LS.password);
    authPassword = '';
    setStatus('on');
    setMsg(connMsg, 'Conectat la OBS.', 'ok');
    syncButtons();
    loadSources();
  }

  function onHello(data, gen) {
    var ident = { rpcVersion: 1, eventSubscriptions: 0 };
    var auth = data && data.authentication;
    authPassword = passwordEl.value;
    function identify() {
      if (gen !== activeGen || !ws || ws.readyState !== 1) return;
      send(1, ident);
    }
    if (auth && auth.challenge && auth.salt) {
      if (!window.crypto || !crypto.subtle) {
        authPassword = '';
        setStatus('auth');
        setMsg(connMsg, 'Browserul nu poate semna autentificarea. Deschide panoul prin https sau localhost.', 'bad');
        disconnect('auth');
        return;
      }
      var secret = authPassword;
      makeAuth(secret, auth.salt, auth.challenge).then(function (token) {
        if (gen !== activeGen) return;
        ident.authentication = token;
        identify();
      }).catch(function () {
        if (gen !== activeGen) return;
        authPassword = '';
        setStatus('auth');
        setMsg(connMsg, 'Autentificarea nu a putut fi calculată.', 'bad');
        disconnect('auth');
      });
    } else identify();
  }

  function connect() {
    var dest = endpoint();
    if (!dest) {
      setStatus('off');
      setMsg(connMsg, 'Gazdă sau port invalid.', 'bad');
      return;
    }
    disconnect('wait');
    var gen = activeGen;
    connecting = true;
    identified = false;
    setStatus('wait');
    setMsg(connMsg, '');
    syncButtons();
    try { ws = new WebSocket(dest.url); }
    catch (e) {
      setStatus('off');
      setMsg(connMsg, 'Nu mă pot conecta.', 'bad');
      connecting = false;
      syncButtons();
      return;
    }
    helloTimer = setTimeout(function () {
      if (!identified) {
        setMsg(connMsg, 'OBS nu a răspuns.', 'bad');
        disconnect('off');
      }
    }, 6000);
    ws.onmessage = function (ev) {
      var msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (!msg || typeof msg.op !== 'number') return;
      if (gen !== activeGen) return;
      if (msg.op === 0) onHello(msg.d || {}, gen);
      else if (msg.op === 2) onIdentified();
      else if (msg.op === 7) onResponse(msg.d || {});
    };
    ws.onerror = function () {};
    ws.onclose = function (ev) {
      if (ws !== this) return;
      var failedAuth = ev && ev.code === 4009;
      ws = null;
      connecting = false;
      authed = false;
      identified = false;
      authPassword = '';
      clearTimeout(helloTimer);
      rejectPending('conexiune închisă');
      setStatus(failedAuth ? 'auth' : 'off');
      if (failedAuth) setMsg(connMsg, 'Parola nu a fost acceptată.', 'bad');
      else if (!connMsg.textContent) setMsg(connMsg, 'Conexiune închisă.', '');
      syncButtons();
    };
  }

  function settingsOf(data) {
    var settings = data && data.inputSettings;
    if (typeof settings === 'string') {
      try { settings = JSON.parse(settings); } catch (e) { settings = null; }
    }
    return settings && typeof settings === 'object' ? settings : null;
  }
  function loadOne(name) {
    return obsRequest('GetInputSettings', { inputName: name }).then(function (data) {
      var settings = settingsOf(data);
      if (!settings || !settings.url) throw new Error('Sursa nu are un URL de browser.');
      return String(settings.url);
    });
  }
  function loadSources() {
    loadOne(ALERTS_INPUT).then(function (url) {
      alertsRaw = url;
      fillAlerts(alertsFromUrl(url));
      setMsg(alertsMsg, 'Setări citite din OBS.', 'ok');
      syncButtons();
    }).catch(function (err) {
      alertsRaw = '';
      setMsg(alertsMsg, errText(err), 'bad');
      syncButtons();
    });
    loadOne(OVERLAY_INPUT).then(function (url) {
      overlayRaw = url;
      $('opt-tsdemo').checked = overlayFromUrl(url).tsdemo;
      setMsg(overlayMsg, 'Setări citite din OBS.', 'ok');
      syncButtons();
    }).catch(function (err) {
      overlayRaw = '';
      setMsg(overlayMsg, errText(err), 'bad');
      syncButtons();
    });
  }

  function fillAlerts(values) {
    ALERT_FLAGS.forEach(function (key) {
      var el = $('opt-' + key);
      if (el) el.checked = !!values[key];
    });
    $('opt-demo').checked = !!values.demo;
    ALERT_NUMS.forEach(function (spec) {
      var el = $('opt-' + spec.key);
      if (el) el.value = String(values[spec.key]);
    });
    updateVolLabel();
  }
  function readAlerts() {
    var values = { demo: $('opt-demo').checked };
    ALERT_FLAGS.forEach(function (key) { values[key] = $('opt-' + key).checked; });
    ALERT_NUMS.forEach(function (spec) { values[spec.key] = $('opt-' + spec.key).value; });
    values.giftmin = clampNum(values.giftmin, ALERT_NUMS[1]);
    values.giftmax = clampNum(values.giftmax, ALERT_NUMS[2]);
    return values;
  }
  function updateVolLabel() {
    var v = Number(volEl.value);
    if (!isFinite(v)) v = 0.7;
    volOut.textContent = Math.round(v * 100) + '%';
  }

  function applyInput(name, raw, next, msgEl, done) {
    setMsg(msgEl, 'Se aplică…', '');
    obsRequest('SetInputSettings', {
      inputName: name,
      inputSettings: { url: next },
      overlay: true
    }).then(function () {
      done(next);
      return obsRequest('PressInputPropertiesButton', {
        inputName: name,
        propertyName: 'refreshnocache'
      }).then(function () {
        setMsg(msgEl, 'Aplicat. Sursa a fost reîncărcată.', 'ok');
      }, function (err) {
        setMsg(msgEl, 'URL salvat, dar reîncărcarea a eșuat: ' + errText(err), 'bad');
      });
    }).catch(function (err) {
      setMsg(msgEl, errText(err), 'bad');
    });
  }
  function refreshInput(name, msgEl) {
    setMsg(msgEl, 'Se reîncarcă…', '');
    obsRequest('PressInputPropertiesButton', {
      inputName: name,
      propertyName: 'refreshnocache'
    }).then(function () {
      setMsg(msgEl, 'Sursă reîncărcată.', 'ok');
    }).catch(function (err) {
      setMsg(msgEl, errText(err), 'bad');
    });
  }

  function cleanAvatar(value) {
    var v = String(value || '').trim();
    if (!v) return '';
    if (/^https?:\/\//i.test(v) || /^data:image\//i.test(v)) return v;
    if (/^assets\/[A-Za-z0-9._\-]+\.(svg|png|jpe?g|webp|gif)$/.test(v)) return v;
    return '';
  }
  function person() {
    var nick = $('nick').value.trim().replace(/^@+/, '').slice(0, 60) || 'Cineva';
    var gift = $('gift').value.trim().slice(0, 60) || 'Rose';
    var coins = Math.round(Number($('coins').value));
    if (!isFinite(coins) || coins < 0) coins = 0;
    if (coins > 1000000) coins = 1000000;
    return { nick: nick, avatar: cleanAvatar($('avatar').value), gift: gift, coins: coins };
  }
  function payload(fields) {
    var p = person();
    var data = { type: fields.type, nickname: p.nick, userId: fields.userId || 'panel-test', for: fields.for };
    if (p.avatar) data.avatar = p.avatar;
    if (fields.gift) {
      data.giftName = p.gift;
      data.count = 1;
      data.diamonds = fields.diamonds;
    }
    if (fields.likeCount) data.likeCount = fields.likeCount;
    return data;
  }

  function postOrigin() {
    return location.origin && location.origin !== 'null' ? location.origin : '*';
  }
  function flushPreview() {
    if (!alertsReady || !overlayReady) return;
    var origin = postOrigin();
    while (previewQueue.length) {
      var data = previewQueue.shift();
      try { frameAlerts.contentWindow.postMessage({ type: 'kipzone-test', detail: data }, origin); } catch (e) {}
      try { frameOverlay.contentWindow.postMessage({ type: 'kipzone-test', detail: data }, origin); } catch (e) {}
    }
  }
  function sendPreviewSound() {
    if (!alertsReady) return;
    var on = previewSound.checked;
    var vol = Number(volEl.value);
    if (!isFinite(vol)) vol = 0.7;
    var msg = { type: 'kipzone-sound', sound: on };
    if (on) msg.vol = vol;
    try { frameAlerts.contentWindow.postMessage(msg, postOrigin()); } catch (e) {}
  }
  function emit(data, label) {
    previewQueue.push(data);
    flushPreview();
    if (!authed) {
      setMsg(testMsg, label + ' — trimis în previzualizare. OBS e deconectat.', '');
      return;
    }
    obsRequest('CallVendorRequest', {
      vendorName: 'obs-browser',
      requestType: 'emit_event',
      requestData: { event_name: 'kipzone-test', event_data: data }
    }).then(function () {
      setMsg(testMsg, label + ' — trimis în OBS și în previzualizare.', 'ok');
    }).catch(function (err) {
      setMsg(testMsg, label + ' — previzualizarea l-a primit. OBS: ' + errText(err), 'bad');
    });
  }

  function runTest(kind) {
    var p = person();
    if (kind === 'follow') {
      emit(payload({ type: 'follow', for: 'alerts', userId: 'panel-alert' }), 'Follow');
    } else if (kind === 'share') {
      emit(payload({ type: 'share', for: 'alerts', userId: 'panel-alert' }), 'Share');
    } else if (kind === 'like') {
      emit(payload({ type: 'like', for: 'alerts', userId: 'panel-like', likeCount: 500 }), 'Like-uri (500 total)');
    } else if (kind === 'gift') {
      var diamonds = p.coins;
      if (diamonds < 1) diamonds = 1;
      if (diamonds > 99) diamonds = 99;
      var note = diamonds === p.coins ? '' : ' (trimis cu ' + diamonds + ' monede)';
      emit(payload({ type: 'gift', for: 'alerts', userId: 'panel-alert', gift: true, diamonds: diamonds }), 'Cadou mic' + note);
    } else if (kind === 'welcome') {
      emit(payload({ type: 'follow', for: 'bar', userId: 'panel-bar' }), 'Bun venit, ' + p.nick + '!');
    } else if (kind === 'thanks') {
      emit(payload({ type: 'gift', for: 'bar', userId: 'panel-bar', gift: true, diamonds: p.coins }), 'Mulțumire cadou');
    }
  }

  function layoutAlerts() {
    var box = $('pv-alerts');
    var s = box.clientWidth / 800;
    if (!isFinite(s) || s <= 0) return;
    frameAlerts.style.transform = 'scale(' + s + ')';
  }
  function layoutOverlay() {
    var box = $('pv-overlay');
    if (!overlayMetrics) return;
    var s = box.clientWidth / overlayMetrics.w;
    if (!isFinite(s) || s <= 0) return;
    frameOverlay.style.transform = 'scale(' + s + ')';
    frameOverlay.style.left = (-overlayMetrics.x * s) + 'px';
    frameOverlay.style.top = (-overlayMetrics.y * s) + 'px';
    box.style.height = Math.max(36, Math.ceil(overlayMetrics.h * s)) + 'px';
    box.classList.add('ready');
  }
  function measureOverlay(attempt) {
    var doc = frameOverlay.contentDocument;
    var band = doc && doc.querySelector('.band');
    var promo = doc && doc.querySelector('.promo');
    if (band) {
      var b = band.getBoundingClientRect();
      var p = promo ? promo.getBoundingClientRect() : b;
      var w = p.width >= 80 ? p.width : b.width;
      var x = p.width >= 80 ? p.left : b.left;
      if (w >= 20 && b.height >= 8) {
        overlayMetrics = { x: x, y: b.top, w: w, h: b.height };
        layoutOverlay();
        return;
      }
    }
    if ((attempt || 0) < 12) requestAnimationFrame(function () { measureOverlay((attempt || 0) + 1); });
  }

  function restoreSession() {
    var host = lsGet(LS.host);
    var port = lsGet(LS.port);
    if (host) hostEl.value = host;
    if (port) portEl.value = port;
    if (lsGet(LS.remember) === '1') {
      rememberEl.checked = true;
      var saved = lsGet(LS.password);
      if (saved != null) passwordEl.value = saved;
    }
  }

  connectBtn.addEventListener('click', function () {
    persistSecret();
    if (authed || connecting) {
      disconnect('off');
      setMsg(connMsg, '', '');
    } else connect();
  });
  passwordEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!authed && !connecting) connect();
    }
  });
  function persistSecret() {
    lsSet(LS.remember, rememberEl.checked ? '1' : '0');
    if (rememberEl.checked) lsSet(LS.password, passwordEl.value);
    else lsDel(LS.password);
  }
  rememberEl.addEventListener('change', persistSecret);
  passwordEl.addEventListener('change', function () { if (rememberEl.checked) persistSecret(); });

  document.querySelectorAll('[data-test]').forEach(function (btn) {
    btn.addEventListener('click', function () { runTest(btn.getAttribute('data-test')); });
  });

  volEl.addEventListener('input', function () {
    updateVolLabel();
    if (previewSound.checked) sendPreviewSound();
  });
  previewSound.addEventListener('change', sendPreviewSound);

  $('apply-alerts').addEventListener('click', function () {
    if (!alertsRaw) { setMsg(alertsMsg, 'URL-ul sursei nu e încărcat.', 'bad'); return; }
    var values = readAlerts();
    if (values.giftmin > values.giftmax) {
      setMsg(alertsMsg, 'Minimul cadoului e mai mare decât maximul.', 'bad');
      return;
    }
    var next = alertsToUrl(alertsRaw, values);
    applyInput(ALERTS_INPUT, alertsRaw, next, alertsMsg, function (url) {
      alertsRaw = url;
      syncButtons();
    });
  });
  $('refresh-alerts').addEventListener('click', function () { refreshInput(ALERTS_INPUT, alertsMsg); });
  $('apply-overlay').addEventListener('click', function () {
    if (!overlayRaw) { setMsg(overlayMsg, 'URL-ul sursei nu e încărcat.', 'bad'); return; }
    var next = overlayToUrl(overlayRaw, { tsdemo: $('opt-tsdemo').checked });
    applyInput(OVERLAY_INPUT, overlayRaw, next, overlayMsg, function (url) {
      overlayRaw = url;
      syncButtons();
    });
  });
  $('refresh-overlay').addEventListener('click', function () { refreshInput(OVERLAY_INPUT, overlayMsg); });

  function whenFrameReady(frame, fn) {
    function run() { try { fn(); } catch (e) {} }
    try {
      if (frame.contentDocument && frame.contentDocument.readyState === 'complete') run();
    } catch (e) {}
    frame.addEventListener('load', run);
  }
  whenFrameReady(frameAlerts, function () {
    alertsReady = true;
    layoutAlerts();
    sendPreviewSound();
    flushPreview();
  });
  whenFrameReady(frameOverlay, function () {
    overlayReady = true;
    measureOverlay();
    flushPreview();
  });
  window.addEventListener('resize', function () { layoutAlerts(); layoutOverlay(); });
  if (window.ResizeObserver) {
    var lastW = 0;
    var ro = new ResizeObserver(function () {
      var w = $('pv-alerts').clientWidth;
      if (w === lastW) return;
      lastW = w;
      layoutAlerts();
      layoutOverlay();
    });
    ro.observe($('pv-alerts'));
  }

  restoreSession();
  updateVolLabel();
  syncButtons();
  layoutAlerts();

  window.KipPanel = {
    alertsFromUrl: alertsFromUrl,
    alertsToUrl: alertsToUrl,
    overlayFromUrl: overlayFromUrl,
    overlayToUrl: overlayToUrl,
    makeAuth: makeAuth
  };
})();
