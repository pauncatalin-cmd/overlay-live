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
    password: 'kipzone.panel.password',
    cid: 'kipzone.panel.cid',
    history: 'kipzone.panel.history',
    autoclear: 'kipzone.panel.autoclear',
    vertical: 'kipzone.panel.verticalUuids'
  };
  var DEFAULT_VERTICAL_UUID = 'bbe4f224-396b-4a70-8a2e-9f7bfab6b0a3';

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
  var frameSnow = $('frame-snow');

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
  var snowReady = false;
  var previewQueue = [];
  var snowQueue = [];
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
    if (!previewQueue.length) return;
    if (!alertsReady || !overlayReady) return;
    var origin = postOrigin();
    while (previewQueue.length) {
      var data = previewQueue.shift();
      try { frameAlerts.contentWindow.postMessage({ type: 'kipzone-test', detail: data }, origin); } catch (e) {}
      try { frameOverlay.contentWindow.postMessage({ type: 'kipzone-test', detail: data }, origin); } catch (e) {}
      if (frameSnow) {
        if (snowReady) {
          try { frameSnow.contentWindow.postMessage({ type: 'kipzone-test', detail: data }, origin); } catch (e) {}
        } else snowQueue.push(data);
      }
    }
  }
  function flushSnow() {
    if (!snowReady || !frameSnow) return;
    var origin = postOrigin();
    while (snowQueue.length) {
      var data = snowQueue.shift();
      try { frameSnow.contentWindow.postMessage({ type: 'kipzone-test', detail: data }, origin); } catch (e) {}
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
    } else if (kind === 'top') {
      emit({ type: 'top', for: 'top' }, 'Top rotativ');
    } else if (kind === 'snow') {
      emit(payload({ type: 'like', for: 'snow', userId: 'panel-snow', likeCount: 36 }), 'Ninsoare like-uri');
    }
  }

  function layoutAlerts() {
    var box = $('pv-alerts');
    var s = box.clientWidth / 800;
    if (!isFinite(s) || s <= 0) return;
    frameAlerts.style.transform = 'scale(' + s + ')';
  }
  function layoutSnow() {
    var box = $('pv-snow');
    if (!box || !frameSnow) return;
    var s = box.clientWidth / 1080;
    if (!isFinite(s) || s <= 0) return;
    frameSnow.style.transform = 'scale(' + s + ')';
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

  /* ---------- Gata de live: URL fără demo / tsdemo / live=1 ---------- */
  function stripTestParams(raw) {
    var parts = splitUrl(raw);
    var sp = new URLSearchParams(parts.query);
    ['demo', 'tsdemo', 'live'].forEach(function (key) {
      var v = sp.get(key);
      if (v === '1' || v === 'true') sp.delete(key);
    });
    return writeUrl(parts, sp);
  }
  function urlHasTest(raw) {
    var sp = new URLSearchParams(splitUrl(raw).query);
    return ['demo', 'tsdemo', 'live'].some(function (key) {
      var v = sp.get(key);
      return v === '1' || v === 'true';
    });
  }
  function prepareSource(name) {
    return loadOne(name).then(function (url) {
      var next = stripTestParams(url);
      var had = urlHasTest(url);
      return obsRequest('SetInputSettings', {
        inputName: name,
        inputSettings: { url: next },
        overlay: true
      }).then(function () {
        return obsRequest('PressInputPropertiesButton', {
          inputName: name,
          propertyName: 'refreshnocache'
        }).then(function () {
          return { name: name, url: next, demoOk: !urlHasTest(next), hint: '' };
        }, function (err) {
          var demoOk = !urlHasTest(next) && !had;
          return {
            name: name, url: next, demoOk: demoOk,
            hint: demoOk ? '' : ('„' + name + '”: URL salvat, dar reîncărcarea a eșuat.')
          };
        });
      });
    }).catch(function (err) {
      return { name: name, demoOk: false, hint: '„' + name + '”: ' + errText(err) };
    });
  }
  function prepareBoth() {
    return Promise.all([prepareSource(ALERTS_INPUT), prepareSource(OVERLAY_INPUT)]).then(function (results) {
      results.forEach(function (r) {
        if (!r.url) return;
        if (r.name === ALERTS_INPUT) {
          alertsRaw = r.url;
          fillAlerts(alertsFromUrl(r.url));
        } else {
          overlayRaw = r.url;
          $('opt-tsdemo').checked = overlayFromUrl(r.url).tsdemo;
        }
      });
      syncButtons();
      var hints = [];
      var ok = true;
      results.forEach(function (r) {
        if (!r.demoOk) { ok = false; if (r.hint) hints.push(r.hint); }
      });
      return { ok: ok, hint: hints.join(' ') || (ok ? '' : 'Nu am putut opri demo.') };
    });
  }

  /* ---------- scene: orizontale din GetSceneList, verticale doar după UUID ----------
     get_scenes de la Aitum întoarce doar nume. „Scena Principala” există și orizontal,
     iar GetSceneItemList după nume întoarce scena orizontală. Verticala se cere cu sceneUuid. */
  function parseUuidList(raw) {
    var out = [];
    String(raw == null ? '' : raw).split(/[\s,;]+/).forEach(function (part) {
      var id = part.trim().toLowerCase();
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id) && out.indexOf(id) < 0) out.push(id);
    });
    return out;
  }
  function verticalSceneEntries() {
    return parseUuidList($('vert-uuids').value).map(function (id) {
      return { sceneUuid: id, sceneName: '', vertical: true };
    });
  }
  function sceneQuery(scene, extra) {
    var req = {};
    if (extra) Object.keys(extra).forEach(function (key) { req[key] = extra[key]; });
    if (!scene) return req;
    if (scene.vertical) {
      if (scene.sceneUuid) req.sceneUuid = scene.sceneUuid;
      return req;
    }
    if (scene.sceneUuid) req.sceneUuid = scene.sceneUuid;
    if (scene.sceneName) req.sceneName = scene.sceneName;
    return req;
  }
  function sceneLabel(scene) {
    if (scene.sceneName) return scene.sceneName;
    if (scene.sceneUuid) return scene.sceneUuid;
    return 'verticală';
  }
  function gatherScenes() {
    return obsRequest('GetSceneList').then(function (data) {
      var scenes = [];
      (data.scenes || []).forEach(function (s) {
        if (!s) return;
        scenes.push({ sceneName: s.sceneName || '', sceneUuid: s.sceneUuid || '', vertical: false });
      });
      verticalSceneEntries().forEach(function (scene) {
        if (!scenes.some(function (existing) { return existing.sceneUuid && existing.sceneUuid === scene.sceneUuid; })) scenes.push(scene);
      });
      return scenes;
    });
  }
  function listItems(scene) {
    var req = sceneQuery(scene);
    if (!req.sceneUuid && !req.sceneName) return Promise.resolve([]);
    return obsRequest('GetSceneItemList', req).then(function (data) {
      return data.sceneItems || [];
    });
  }
  function listGroup(scene, item) {
    var groupName = item.sourceName || '';
    if (!groupName) return Promise.resolve([]);
    var req = sceneQuery(scene, { groupName: groupName });
    return obsRequest('GetGroupSceneItemList', req).then(function (data) {
      return data.sceneItems || [];
    }).catch(function () { return []; });
  }
  function collectHits(scene, items, hits, depth) {
    var jobs = [];
    (items || []).forEach(function (item) {
      var name = item.sourceName || item.inputName || '';
      if (name === ALERTS_INPUT || name === OVERLAY_INPUT) {
        if (!hits[name]) hits[name] = [];
        hits[name].push({ enabled: item.sceneItemEnabled !== false, scene: sceneLabel(scene) });
      }
      if (item.isGroup && depth < 2) {
        jobs.push(listGroup(scene, item).then(function (children) {
          return collectHits(scene, children, hits, depth + 1);
        }));
      }
    });
    return Promise.all(jobs);
  }
  function judgeVisibility(hits) {
    var problems = [];
    [ALERTS_INPUT, OVERLAY_INPUT].forEach(function (name) {
      var list = (hits && hits[name]) || [];
      if (!list.length) problems.push('„' + name + '” nu e în nicio scenă.');
      else if (!list.some(function (hit) { return hit.enabled; })) {
        var where = [];
        list.forEach(function (hit) {
          if (hit.scene && where.indexOf(hit.scene) < 0) where.push(hit.scene);
        });
        problems.push('„' + name + '” e ascunsă în scena ' + (where.join(', ') || 'verticală') + '.');
      }
    });
    return { ok: problems.length === 0, hint: problems.join(' ') };
  }
  function checkSources() {
    var hits = {};
    hits[ALERTS_INPUT] = [];
    hits[OVERLAY_INPUT] = [];
    return gatherScenes().then(function (scenes) {
      return Promise.all(scenes.map(function (scene) {
        return listItems(scene).then(function (items) {
          return collectHits(scene, items, hits, 0);
        }).catch(function () {});
      }));
    }).then(function () {
      return judgeVisibility(hits);
    }).catch(function (err) {
      return { ok: false, hint: errText(err) };
    });
  }

  function setReadyItem(key, ok, hint) {
    var li = document.querySelector('#ready-list [data-k="' + key + '"]');
    if (!li) return;
    li.classList.toggle('ok', !!ok);
    li.classList.toggle('bad', !ok);
    var mark = li.querySelector('.mark');
    mark.textContent = ok ? '✓' : '✗';
    mark.className = 'mark ' + (ok ? 'ok' : 'bad');
    li.querySelector('.why').textContent = ok ? '' : (hint || '');
  }
  function markReadyPending() {
    $('ready-list').hidden = false;
    ['obs', 'demo', 'sources', 'ts', 'live'].forEach(function (key) {
      var li = document.querySelector('#ready-list [data-k="' + key + '"]');
      li.classList.remove('ok', 'bad');
      var mark = li.querySelector('.mark');
      mark.textContent = '…';
      mark.className = 'mark';
      li.querySelector('.why').textContent = '';
    });
  }
  function waitTikStage(ms) {
    return new Promise(function (resolve) {
      function snap() {
        return { connected: !!(feedOpen && bannerOpen && gotBanner), live: !!(tiktokLive && gotBanner) };
      }
      if (snap().connected) { resolve(snap()); return; }
      var timer = setInterval(function () {
        if (snap().connected) { clearInterval(timer); clearTimeout(stop); resolve(snap()); }
      }, 200);
      var stop = setTimeout(function () {
        clearInterval(timer);
        resolve(snap());
      }, ms);
    });
  }
  function goLive() {
    var btn = $('ready');
    btn.disabled = true;
    markReadyPending();
    var obsOk = !!authed;
    setReadyItem('obs', obsOk, 'Apasă Conectează și verifică parola și portul.');
    var demoJob = obsOk ? prepareBoth() : Promise.resolve({ ok: false, hint: 'OBS nu e conectat, nu pot opri demo.' });
    var srcJob = obsOk ? checkSources() : Promise.resolve({ ok: false, hint: 'OBS nu e conectat, nu pot verifica scenele.' });
    Promise.all([demoJob, srcJob, waitTikStage(8000)]).then(function (res) {
      setReadyItem('demo', res[0].ok, res[0].hint);
      setReadyItem('sources', res[1].ok, res[1].hint);
      setReadyItem('ts', res[2].connected, 'TikStage nu a răspuns în 8 secunde. Verifică CID-ul și internetul.');
      setReadyItem('live', res[2].live, 'TikTok nu e detectat ca live. Pornește live-ul și apasă din nou.');
    }).catch(function () {
      setReadyItem('demo', false, 'Verificarea a eșuat.');
      setReadyItem('sources', false, 'Verificarea scenelor a eșuat.');
    }).then(function () { btn.disabled = false; });
  }

  /* ---------- TikStage: evenimente + stare live ---------- */
  var DEFAULT_CID = '146403';
  var tsCid = DEFAULT_CID;
  var feedOpen = false;
  var bannerOpen = false;
  var gotBanner = false;
  var tiktokLive = false;
  var liveBaseline = false;
  var wasLive = false;
  var lastLiveSec = null;
  var feedCtl = null;
  var bannerCtl = null;

  function currentCid() {
    var cid = String($('ts-cid').value || '').replace(/[^0-9]/g, '');
    return cid || DEFAULT_CID;
  }
  function tsUrl(widget) {
    return 'wss://www.tikstage.com/ws/widget?cid=' + encodeURIComponent(tsCid) + '&widget=' + widget;
  }
  function updateTsStatus() {
    var el = $('ts-status');
    if (!el) return;
    var span = el.querySelector('span');
    var label = tiktokLive && gotBanner ? 'TikStage · live' : 'TikStage';
    if (feedOpen && bannerOpen && gotBanner) {
      el.dataset.state = 'on';
      span.textContent = label;
    } else if (feedCtl || bannerCtl) {
      el.dataset.state = 'wait';
      span.textContent = label;
    } else {
      el.dataset.state = 'off';
      span.textContent = 'TikStage';
    }
  }
  function openTik(widget, onMsg, setOpen) {
    var sock = null;
    var retry = null;
    var dead = false;
    var attempt = 0;
    function schedule() {
      if (dead || retry) return;
      var wait = Math.min(30000, 1000 * Math.pow(2, Math.min(attempt, 5)));
      retry = setTimeout(function () { retry = null; open(); }, wait);
    }
    function open() {
      if (dead) return;
      attempt++;
      var next;
      try { next = new WebSocket(tsUrl(widget)); }
      catch (e) { schedule(); return; }
      sock = next;
      sock.onopen = function () { attempt = 0; setOpen(true); updateTsStatus(); };
      sock.onmessage = function (ev) {
        var msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (!msg || msg.event === 'system') return;
        try { onMsg(msg); } catch (e) {}
      };
      sock.onerror = function () { try { sock.close(); } catch (e) {} };
      sock.onclose = function () {
        if (dead) return;
        setOpen(false);
        updateTsStatus();
        schedule();
      };
    }
    function stop() {
      dead = true;
      clearTimeout(retry);
      if (sock) {
        sock.onopen = null;
        sock.onmessage = null;
        sock.onerror = null;
        sock.onclose = null;
        try { sock.close(); } catch (e) {}
      }
      setOpen(false);
    }
    open();
    return { stop: stop };
  }
  function stopTikStage() {
    if (feedCtl) feedCtl.stop();
    if (bannerCtl) bannerCtl.stop();
    feedCtl = null;
    bannerCtl = null;
    feedOpen = false;
    bannerOpen = false;
    gotBanner = false;
    tiktokLive = false;
    updateTsStatus();
  }
  function startTikStage() {
    stopTikStage();
    tsCid = currentCid();
    $('ts-cid').value = tsCid;
    feedCtl = openTik('events-feed', onFeedMessage, function (v) { feedOpen = v; });
    bannerCtl = openTik('live-banner', onBannerMessage, function (v) {
      bannerOpen = v;
      if (!v) gotBanner = false;
    });
    updateTsStatus();
  }
  function isLiveSec(v) {
    return v !== null && v !== undefined && isFinite(Number(v));
  }
  function noteLiveSec(liveSec) {
    var live = isLiveSec(liveSec);
    var sec = live ? Math.floor(Number(liveSec)) : null;
    if (liveBaseline) {
      var fresh = (!wasLive && live) || (wasLive && live && lastLiveSec != null && sec + 15 < lastLiveSec);
      if (fresh && $('hist-autoclear').checked) clearHistory('Istoric golit: a început un live nou.');
    }
    liveBaseline = true;
    wasLive = live;
    lastLiveSec = sec;
    tiktokLive = live;
    updateTsStatus();
  }
  function onBannerMessage(msg) {
    if (!msg || msg.event !== 'banner:state' || !msg.data || typeof msg.data !== 'object') return;
    gotBanner = true;
    noteLiveSec(msg.data.liveSec);
  }

  /* ---------- istoric ---------- */
  var GIFT_RO = {
    rose: 'Trandafir', tiktok: 'TikTok', gg: 'GG', heart: 'Inimă', 'heart me': 'Heart Me',
    'finger heart': 'Inimă cu degetele', 'ice cream cone': 'Înghețată', doughnut: 'Gogoașă',
    cap: 'Șapcă', 'love you': 'Love You', rosa: 'Trandafir'
  };
  var HIST_MAX = 200;
  var rows = [];
  var likeMap = {};
  var likeEpoch = 1;
  var combos = {};
  var followCount = 0;
  var diamondCount = 0;
  var shareCount = 0;
  var histFilter = 'all';
  var saveTimer = null;

  function pick(d, keys) {
    for (var i = 0; i < keys.length; i++) if (d[keys[i]] != null && d[keys[i]] !== '') return d[keys[i]];
    return '';
  }
  function cleanName(n) {
    n = String(n == null ? '' : n).trim().replace(/^@+/, '');
    return (n || 'Cineva').slice(0, 60);
  }
  function fmt(n) {
    try { return Number(n).toLocaleString('ro-RO'); } catch (e) { return String(n); }
  }
  function hhmm(ts) {
    var d = new Date(ts);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function giftLabel(g) {
    g = String(g || '').trim() || 'cadou';
    return GIFT_RO[g.toLowerCase()] || g;
  }
  function giftValue(d, count) {
    var total = Number(d.totalDiamonds);
    if (isFinite(total) && total > 0) return total;
    var dia = Number(d.diamonds);
    if (isFinite(dia) && dia > 0) return dia;
    var unit = Number(d.diamondCount);
    if (isFinite(unit) && unit > 0) return unit * count;
    return null;
  }
  function likeKeyOf(d, name) {
    var id = pick(d, ['userId', 'user_id', 'uid', 'uniqueId', 'unique_id']);
    if ((id == null || id === '') && d.user && typeof d.user === 'object') id = pick(d.user, ['userId', 'user_id', 'uid', 'uniqueId', 'id']);
    id = String(id == null ? '' : id).trim();
    if (!id || id === '0') return 'nick:' + name;
    return 'id:' + id;
  }
  function comboWaitMs() {
    var n = Number($('opt-combowait') && $('opt-combowait').value);
    if (!isFinite(n)) n = 2.5;
    n = Math.min(10, Math.max(0.3, n));
    return Math.round(n * 1000);
  }
  function storeAvatar(u) {
    u = String(u || '').trim();
    if (!u || u.length > 2000) return '';
    return u;
  }
  function avatarSrc(u) {
    if (!u) return '';
    if (/^data:image\//i.test(u)) return u;
    if (!/^https?:\/\//i.test(u)) return '';
    return 'https://images.weserv.nl/?url=' + encodeURIComponent(u) + '&default=1&maxage=1d';
  }
  function detailText(row) {
    if (row.type === 'gift') {
      var bit = (row.count > 1 ? fmt(row.count) + '× ' : '') + giftLabel(row.giftName);
      if (row.diamonds) bit += ' · ' + fmt(row.diamonds) + ' ◆';
      return bit;
    }
    if (row.type === 'like') return fmt(row.likeTotal || 0) + ' like-uri total';
    if (row.type === 'share') return 'a dat share';
    return 'urmăritor nou';
  }
  function typeLabel(type) {
    return { follow: 'Follow', gift: 'Cadou', like: 'Like', share: 'Share' }[type] || type;
  }
  function replayData(row) {
    var data = {
      type: row.type,
      nickname: row.name || 'Cineva',
      userId: row.userId || 'panel-history'
    };
    if (row.avatar) data.avatar = row.avatar;
    if (row.type === 'gift') {
      data.giftName = row.giftName || 'cadou';
      data.count = row.count || 1;
      data.diamonds = row.diamonds || 0;
      if (row.giftImage) data.giftImageUrl = row.giftImage;
    }
    if (row.type === 'like') data.likeCount = row.likeTotal || 0;
    return data;
  }
  function trimRows() {
    while (rows.length > HIST_MAX) {
      var old = rows.pop();
      if (old && old.likeKey && likeMap[old.likeKey] === old) delete likeMap[old.likeKey];
    }
  }
  function saveHistoryNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      lsSet(LS.history, JSON.stringify({
        rows: rows.slice(0, HIST_MAX),
        follows: followCount,
        diamonds: diamondCount,
        shares: shareCount,
        likeEpoch: likeEpoch
      }));
    } catch (e) {}
  }
  function saveHistory() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveHistoryNow, 200);
  }
  function renderCounters() {
    $('cnt-follow').textContent = fmt(followCount);
    $('cnt-gift').textContent = fmt(diamondCount);
    $('cnt-share').textContent = fmt(shareCount);
  }
  function renderHistory() {
    var box = $('hist-list');
    if (!box) return;
    box.textContent = '';
    var list = rows.filter(function (row) { return histFilter === 'all' || row.type === histFilter; });
    if (!list.length) {
      var empty = document.createElement('p');
      empty.className = 'hist-empty';
      empty.textContent = rows.length ? 'Nimic la acest filtru.' : 'Niciun eveniment încă.';
      box.appendChild(empty);
      return;
    }
    list.forEach(function (row) { box.appendChild(renderHistRow(row)); });
  }
  function renderHistRow(row) {
    var wrap = document.createElement('article');
    wrap.className = 'hist-row';
    var ava = document.createElement('div');
    ava.className = 'ava';
    ava.textContent = (Array.from(row.name || '?')[0] || '?').toLocaleUpperCase('ro-RO');
    var src = avatarSrc(row.avatar);
    if (src) {
      var img = document.createElement('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.src = src;
      img.onerror = function () { img.remove(); };
      ava.appendChild(img);
    }
    var body = document.createElement('div');
    var top = document.createElement('div');
    top.className = 'hist-top';
    var name = document.createElement('div');
    name.className = 'hist-name';
    name.textContent = row.name || 'Cineva';
    var time = document.createElement('div');
    time.className = 'hist-time';
    time.textContent = hhmm(row.t);
    top.appendChild(name);
    top.appendChild(time);
    var detail = document.createElement('div');
    detail.className = 'hist-detail';
    var tag = document.createElement('span');
    tag.className = 'tag t-' + row.type;
    tag.textContent = typeLabel(row.type);
    detail.appendChild(tag);
    detail.appendChild(document.createTextNode(detailText(row)));
    var actions = document.createElement('div');
    actions.className = 'hist-actions';
    var again = document.createElement('button');
    again.type = 'button';
    again.textContent = '▶ Arată din nou';
    again.addEventListener('click', function () {
      emit(replayData(row), 'Arată din nou: ' + (row.name || ''));
    });
    var copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copiază';
    copy.addEventListener('click', function () { copyText(row.name || '', copy); });
    actions.appendChild(again);
    actions.appendChild(copy);
    body.appendChild(top);
    body.appendChild(detail);
    body.appendChild(actions);
    wrap.appendChild(ava);
    wrap.appendChild(body);
    return wrap;
  }
  function copyText(text, btn) {
    function ok() {
      var prev = btn.textContent;
      btn.textContent = 'Copiat';
      setTimeout(function () { btn.textContent = prev; }, 1200);
    }
    function fallback() {
      var area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); ok(); } catch (e) {}
      area.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, fallback);
    else fallback();
  }
  function addRow(row) {
    row.id = row.id || ('h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    row.t = row.t || Date.now();
    rows.unshift(row);
    trimRows();
    if (row.type === 'follow') followCount++;
    if (row.type === 'share') shareCount++;
    if (row.type === 'gift') diamondCount += row.diamonds || 0;
    saveHistory();
    renderCounters();
    renderHistory();
    return row;
  }
  function touchRow() {
    saveHistory();
    renderCounters();
    renderHistory();
  }
  function personBits(d) {
    return {
      name: cleanName(pick(d, ['nickname', 'name', 'username'])),
      avatar: storeAvatar(pick(d, ['avatar', 'profilePictureUrl', 'avatarUrl'])),
      userId: String(pick(d, ['userId', 'user_id', 'uid', 'uniqueId']) || '')
    };
  }
  function onFollowHist(d) {
    var p = personBits(d);
    addRow({ type: 'follow', name: p.name, avatar: p.avatar, userId: p.userId });
  }
  function onShareHist(d) {
    var p = personBits(d);
    addRow({ type: 'share', name: p.name, avatar: p.avatar, userId: p.userId });
  }
  function onLikeHist(d) {
    var p = personBits(d);
    var n = Math.max(0, Math.round(Number(pick(d, ['likeCount', 'count'])) || 0));
    if (n <= 0) return;
    var key = likeEpoch + '|' + likeKeyOf(d, p.name);
    var row = likeMap[key];
    if (!row || rows.indexOf(row) < 0) {
      row = addRow({ type: 'like', name: p.name, avatar: p.avatar, userId: p.userId, likeTotal: n, likeKey: key });
      likeMap[key] = row;
      return;
    }
    row.likeTotal += n;
    row.t = Date.now();
    row.name = p.name;
    if (p.avatar) row.avatar = p.avatar;
    touchRow();
  }
  function onGiftHist(d) {
    var p = personBits(d);
    var gift = String(pick(d, ['giftName', 'gift']) || 'cadou').slice(0, 60);
    var count = Math.max(1, Math.round(Number(pick(d, ['count', 'repeatCount'])) || 1));
    var value = giftValue(d, count);
    var image = storeAvatar(pick(d, ['giftImageUrl', 'giftImage', 'giftPictureUrl']));
    var key = p.name + '|' + gift;
    var pending = combos[key];
    var row = pending && rows.filter(function (item) { return item.id === pending.rowId; })[0];
    if (!row) {
      var recent = null;
      for (var i = 0; i < rows.length; i++) {
        var candidate = rows[i];
        if (candidate.type === 'gift' && candidate.name === p.name && candidate.giftName === gift && Date.now() - candidate.t < comboWaitMs() + 400) {
          recent = candidate;
          break;
        }
      }
      row = recent;
    }
    if (!row) {
      row = addRow({
        type: 'gift', name: p.name, avatar: p.avatar, userId: p.userId,
        giftName: gift, count: count, diamonds: value || 0, giftImage: image
      });
    } else {
      var prev = row.diamonds || 0;
      row.count = Math.max(row.count || 1, count);
      if (value != null) row.diamonds = Math.max(prev, value);
      diamondCount += (row.diamonds || 0) - prev;
      if (p.avatar) row.avatar = p.avatar;
      if (image) row.giftImage = image;
      row.t = Date.now();
      touchRow();
    }
    if (!pending) pending = combos[key] = { rowId: row.id, timer: null };
    pending.rowId = row.id;
    clearTimeout(pending.timer);
    pending.timer = setTimeout(function () { delete combos[key]; }, comboWaitMs());
  }
  function onFeedMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.event === 'widget:reset') {
      likeEpoch++;
      likeMap = {};
      saveHistory();
      return;
    }
    if (msg.event !== 'event') return;
    var d = msg.data && typeof msg.data === 'object' ? msg.data : msg;
    var type = String(d.type || '');
    if (type === 'follow') onFollowHist(d);
    else if (type === 'share') onShareHist(d);
    else if (type === 'like') onLikeHist(d);
    else if (type === 'gift' || type === 'combo') onGiftHist(d);
  }
  function clearHistory(reason) {
    Object.keys(combos).forEach(function (key) { clearTimeout(combos[key].timer); });
    combos = {};
    rows = [];
    likeMap = {};
    likeEpoch++;
    followCount = 0;
    diamondCount = 0;
    shareCount = 0;
    saveHistoryNow();
    renderCounters();
    renderHistory();
    if (reason) setMsg($('hist-msg'), reason, '');
  }
  function validRow(row) {
    return row && typeof row === 'object' && (row.type === 'follow' || row.type === 'share' || row.type === 'like' || row.type === 'gift') && typeof row.name === 'string';
  }
  function restoreHistory() {
    var raw = lsGet(LS.history);
    if (!raw) { renderCounters(); renderHistory(); return; }
    try {
      var data = JSON.parse(raw);
      if (!data || !Array.isArray(data.rows)) throw new Error('bad');
      rows = data.rows.filter(validRow).slice(0, HIST_MAX);
      followCount = Math.max(0, Math.round(Number(data.follows) || 0));
      diamondCount = Math.max(0, Math.round(Number(data.diamonds) || 0));
      shareCount = Math.max(0, Math.round(Number(data.shares) || 0));
      likeEpoch = Math.max(1, Math.round(Number(data.likeEpoch) || 1));
      rows.forEach(function (row) {
        if (row.type === 'like' && row.likeKey && String(row.likeKey).indexOf(likeEpoch + '|') === 0) likeMap[row.likeKey] = row;
      });
    } catch (e) { rows = []; }
    renderCounters();
    renderHistory();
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

  $('ready').addEventListener('click', goLive);
  $('vert-uuids').addEventListener('change', function () {
    var text = parseUuidList($('vert-uuids').value).join(', ');
    $('vert-uuids').value = text;
    lsSet(LS.vertical, text);
  });
  $('ts-cid').addEventListener('change', function () {
    var cid = currentCid();
    $('ts-cid').value = cid;
    lsSet(LS.cid, cid);
    if (cid !== tsCid) {
      liveBaseline = false;
      wasLive = false;
      lastLiveSec = null;
      startTikStage();
    }
  });
  $('hist-clear').addEventListener('click', function () { clearHistory('Istoric golit.'); });
  $('hist-autoclear').addEventListener('change', function () {
    lsSet(LS.autoclear, $('hist-autoclear').checked ? '1' : '0');
  });
  document.querySelectorAll('[data-filter]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      histFilter = btn.getAttribute('data-filter') || 'all';
      document.querySelectorAll('[data-filter]').forEach(function (other) {
        other.classList.toggle('is-on', other === btn);
      });
      renderHistory();
    });
  });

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
  if (frameSnow) {
    whenFrameReady(frameSnow, function () {
      snowReady = true;
      layoutSnow();
      flushPreview();
      flushSnow();
    });
  }
  window.addEventListener('resize', function () { layoutAlerts(); layoutOverlay(); layoutSnow(); });
  if (window.ResizeObserver) {
    var lastW = 0;
    var ro = new ResizeObserver(function () {
      var w = $('pv-alerts').clientWidth;
      if (w === lastW) return;
      lastW = w;
      layoutAlerts();
      layoutOverlay();
      layoutSnow();
    });
    ro.observe($('pv-alerts'));
  }

  restoreSession();
  var savedCid = lsGet(LS.cid);
  if (savedCid) $('ts-cid').value = String(savedCid).replace(/[^0-9]/g, '') || DEFAULT_CID;
  if (lsGet(LS.autoclear) === '0') $('hist-autoclear').checked = false;
  var savedVertical = lsGet(LS.vertical);
  if (savedVertical != null) $('vert-uuids').value = savedVertical;
  restoreHistory();
  updateVolLabel();
  syncButtons();
  layoutAlerts();
  layoutSnow();
  startTikStage();

  window.KipPanel = {
    alertsFromUrl: alertsFromUrl,
    alertsToUrl: alertsToUrl,
    overlayFromUrl: overlayFromUrl,
    overlayToUrl: overlayToUrl,
    makeAuth: makeAuth,
    stripTestParams: stripTestParams,
    parseUuidList: parseUuidList,
    sceneQuery: sceneQuery,
    judgeVisibility: judgeVisibility,
    replayData: replayData,
    feed: onFeedMessage,
    banner: onBannerMessage,
    rows: function () { return rows.map(function (row) { return JSON.parse(JSON.stringify(row)); }); },
    counters: function () { return { follows: followCount, diamonds: diamondCount, shares: shareCount }; },
    clearHistory: clearHistory,
    detail: detailText
  };
})();
