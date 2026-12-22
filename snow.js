/* Ninsoare OBS: fulgi din like-urile TikTok (TikStage events-feed),
   grămadă pe marginea de jos. Când e aproape plină, kipzone.ro apare săpat în zăpadă. */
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
    max: q.get('max'),
    density: num('density', 1, 0.15, 3),
    speed: num('speed', 1, 0.05, 40),
    wind: num('wind', 0.35, -3, 3),
    idle: num('idle', 1, 0, 8),
    test: q.get('test') === '1',
    live: q.get('live') === '1',
    text: q.get('text') === '0' ? '' : String(q.get('text') || 'kipzone.ro').slice(0, 24)
  };

  var canvas = document.getElementById('c');
  var ctx = canvas.getContext('2d', { alpha: true });
  var pileCv = document.createElement('canvas');
  var pileCtx = pileCv.getContext('2d', { alpha: true, willReadFrequently: true });
  var dpr = 1;

  var W = 0, H = 0;
  var COL = 4;
  var cols = 0;
  var height = null;
  var meltBias = null;
  var lump = null;
  var maxH = 70;
  var pileDirty = true;
  var pilePeak = 0;
  var pileImg = null;
  var pileDrawn = null;
  var lastPileDraw = 0;
  var PILE_MS = 200;
  var PILE_VISIBLE = 0.5;
  var FRAME_MS = 1000 / 30;

  var flakes = [];
  var puffs = [];
  var chunks = [];
  var sparkles = [];
  var pending = 0;
  var idleAcc = 0;
  var windNow = OPT.wind;
  var tSec = 0;
  var lastTs = 0;
  var resetting = 0;
  var resetDur = 1.5;
  var resetHeights = null;

  var MAX_FLAKES = 250;
  var sprites = { sharp: [], soft: [], bokeh: [], chunk: [], puff: null };

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function hash(n) {
    var x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  }

  function makeCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  /* Sprite-uri moi, pre-randate: miez, halo, forme ușor neregulate. */
  function paintFlake(kind, size, seed) {
    var pad = kind === 'bokeh' ? Math.ceil(size * 1.8) : Math.ceil(size * 1.35);
    var s = Math.max(8, pad * 2);
    var c = makeCanvas(s, s);
    var g = c.getContext('2d');
    var cx = s / 2, cy = s / 2;
    var rx = size * (kind === 'sharp' ? 0.42 : kind === 'bokeh' ? 0.92 : 0.62);
    var ry = rx * (0.78 + hash(seed) * 0.34);
    g.translate(cx, cy);
    g.rotate(hash(seed + 2) * Math.PI);
    g.scale(1, ry / rx);

    if (kind === 'bokeh') {
      var bg = g.createRadialGradient(0, 0, rx * 0.02, 0, 0, rx * 1.9);
      bg.addColorStop(0, 'rgba(255,255,255,0.28)');
      bg.addColorStop(0.28, 'rgba(240,246,255,0.14)');
      bg.addColorStop(0.62, 'rgba(220,232,245,0.05)');
      bg.addColorStop(1, 'rgba(220,232,245,0)');
      g.fillStyle = bg;
      g.beginPath(); g.arc(0, 0, rx * 1.9, 0, Math.PI * 2); g.fill();
    } else {
      var halo = g.createRadialGradient(0, 0, 0, 0, 0, rx * (kind === 'sharp' ? 1.35 : 1.85));
      if (kind === 'sharp') {
        halo.addColorStop(0, 'rgba(255,255,255,1)');
        halo.addColorStop(0.38, 'rgba(248,252,255,0.72)');
        halo.addColorStop(1, 'rgba(230,240,250,0)');
      } else {
        halo.addColorStop(0, 'rgba(255,255,255,0.96)');
        halo.addColorStop(0.26, 'rgba(246,250,255,0.62)');
        halo.addColorStop(0.58, 'rgba(226,236,248,0.2)');
        halo.addColorStop(1, 'rgba(220,232,245,0)');
      }
      g.fillStyle = halo;
      g.beginPath(); g.arc(0, 0, rx * (kind === 'sharp' ? 1.35 : 1.85), 0, Math.PI * 2); g.fill();

      /* brațe neregulate, discrete, ca un cristal mic văzut neclar */
      if (kind !== 'sharp') {
        g.globalAlpha = 0.22;
        g.strokeStyle = 'rgba(255,255,255,0.7)';
        g.lineWidth = Math.max(0.6, size * 0.06);
        var arms = 5 + Math.floor(hash(seed + 4) * 2);
        for (var i = 0; i < arms; i++) {
          var a = (i / arms) * Math.PI * 2 + hash(seed + i) * 0.4;
          var len = rx * (0.55 + hash(seed + 9 + i) * 0.4);
          g.beginPath();
          g.moveTo(0, 0);
          g.lineTo(Math.cos(a) * len, Math.sin(a) * len);
          g.stroke();
        }
        g.globalAlpha = 1;
      }
    }
    return c;
  }

  function paintChunk(seed) {
    var s = 28;
    var c = makeCanvas(s, s);
    var g = c.getContext('2d');
    g.translate(s / 2, s / 2);
    g.beginPath();
    var n = 6;
    for (var i = 0; i < n; i++) {
      var a = (i / n) * Math.PI * 2;
      var r = 7 + hash(seed + i) * 5;
      var x = Math.cos(a) * r, y = Math.sin(a) * r * 0.72;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
    var grd = g.createRadialGradient(-2, -3, 1, 0, 0, 12);
    grd.addColorStop(0, 'rgba(255,255,255,0.95)');
    grd.addColorStop(0.55, 'rgba(232,238,246,0.8)');
    grd.addColorStop(1, 'rgba(186,198,214,0.15)');
    g.fillStyle = grd;
    g.fill();
    return c;
  }

  function paintPuff() {
    var s = 32;
    var c = makeCanvas(s, s);
    var g = c.getContext('2d');
    var grd = g.createRadialGradient(16, 16, 1, 16, 16, 15);
    grd.addColorStop(0, 'rgba(255,255,255,0.55)');
    grd.addColorStop(0.45, 'rgba(236,242,250,0.18)');
    grd.addColorStop(1, 'rgba(220,230,240,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, s, s);
    return c;
  }

  function buildSprites() {
    sprites.sharp = [];
    sprites.soft = [];
    sprites.bokeh = [];
    sprites.chunk = [];
    var i;
    for (i = 0; i < 6; i++) sprites.sharp.push(paintFlake('sharp', 3.2 + i * 0.35, 10 + i));
    for (i = 0; i < 7; i++) sprites.soft.push(paintFlake('soft', 5.5 + i * 0.7, 40 + i));
    for (i = 0; i < 4; i++) sprites.bokeh.push(paintFlake('bokeh', 11 + i * 2.4, 80 + i));
    for (i = 0; i < 5; i++) sprites.chunk.push(paintChunk(120 + i));
    sprites.puff = paintPuff();
  }

  function maxFromOpt() {
    var raw = OPT.max;
    if (raw !== null && raw !== '' && isFinite(Number(raw))) return clamp(Number(raw), 12, Math.max(12, H * 0.6));
    return Math.max(24, Math.round(H * 0.25));
  }

  function resize() {
    W = Math.max(1, window.innerWidth | 0);
    H = Math.max(1, window.innerHeight | 0);
    canvas.width = W;
    canvas.height = H;
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var nextCols = Math.max(2, Math.ceil(W / COL));
    var nextH = new Float32Array(nextCols);
    var nextMelt = new Float32Array(nextCols);
    var nextLump = new Float32Array(nextCols);
    var i;
    if (height && cols) {
      for (i = 0; i < nextCols; i++) {
        var src = (i + 0.5) / nextCols * cols - 0.5;
        var i0 = clamp(Math.floor(src), 0, cols - 1);
        var i1 = clamp(i0 + 1, 0, cols - 1);
        var f = src - i0;
        nextH[i] = lerp(height[i0], height[i1], f);
      }
    }
    cols = nextCols;
    height = nextH;
    meltBias = nextMelt;
    lump = nextLump;
    for (i = 0; i < cols; i++) {
      meltBias[i] = 0.75 + hash(i * 1.7) * 0.5;
      /* movile neregulate: zgomot lent + granulație fină */
      var n1 = hash(Math.floor(i / 9) * 1.13) * 0.7 + hash(Math.floor(i / 4) * 2.7) * 0.3;
      lump[i] = n1 * 3.4 + hash(i * 1.91) * 0.7;
    }
    for (var pass = 0; pass < 3; pass++) {
      var prevL = lump[0];
      for (i = 1; i < cols - 1; i++) {
        var curL = lump[i];
        lump[i] = prevL * 0.25 + curL * 0.5 + lump[i + 1] * 0.25;
        prevL = curL;
      }
    }
    maxH = maxFromOpt();
    pileCv.width = W;
    pileCv.height = Math.min(H, Math.ceil(maxH + 24));
    pileImg = pileCv.height ? pileCtx.createImageData(W, pileCv.height) : null;
    pileDrawn = new Float32Array(cols);
    pileDirty = true;
    lastPileDraw = 0;
    MAX_FLAKES = Math.round(clamp(250 * OPT.density, 40, 250));
  }

  function pileChangedVisibly() {
    if (!height || !pileDrawn || pileDrawn.length !== cols) return true;
    var i, d;
    for (i = 0; i < cols; i++) {
      d = height[i] - pileDrawn[i];
      if (d < 0) d = -d;
      if (d >= PILE_VISIBLE) return true;
    }
    return false;
  }
  function markPileDirty() {
    if (pileChangedVisibly()) pileDirty = true;
  }

  function surfaceAt(x) {
    if (!height || cols < 2) return 0;
    var u = clamp(x / COL, 0, cols - 1);
    var i0 = Math.floor(u);
    var i1 = Math.min(cols - 1, i0 + 1);
    var f = u - i0;
    var h = lerp(height[i0], height[i1], f);
    var n = lerp(lump[i0], lump[i1], f);
    return Math.max(0, h + n * Math.min(1, h / 10));
  }

  function peakHeight() {
    var p = 0;
    for (var i = 0; i < cols; i++) if (height[i] > p) p = height[i];
    return p;
  }

  function addSnow(x, amount) {
    var i = clamp(Math.round(x / COL), 0, cols - 1);
    var spread = 4 + Math.floor(Math.random() * 4);
    for (var k = -spread; k <= spread; k++) {
      var j = i + k;
      if (j < 0 || j >= cols) continue;
      var w = 1 - Math.abs(k) / (spread + 0.35);
      height[j] = Math.min(maxH, height[j] + amount * w * w);
      if (height[j] > maxH) height[j] = maxH;
    }
    /* netezire locală, ca zăpada să se așeze, nu ca un stâlp */
    var a = Math.max(0, i - spread - 1), b = Math.min(cols - 1, i + spread + 1);
    var prev = height[a];
    for (var n = a + 1; n <= b; n++) {
      var cur = height[n];
      height[n] = Math.min(maxH, cur * 0.58 + (prev + height[Math.min(cols - 1, n + 1)]) * 0.21);
      prev = cur;
    }
    markPileDirty();
  }

  function spawnFlake(kindHint) {
    if (flakes.length >= MAX_FLAKES) return false;
    var z = Math.random();
    var kind, size, sprite, opacity, vy;
    if (kindHint === 'bokeh' || (kindHint == null && z > 0.92)) {
      kind = 'bokeh';
      size = rand(12, 22);
      sprite = sprites.bokeh[(Math.random() * sprites.bokeh.length) | 0];
      opacity = rand(0.12, 0.26);
      vy = rand(86, 140);
      z = rand(0.86, 1);
    } else if (kindHint === 'soft' || (kindHint == null && z > 0.38)) {
      kind = 'soft';
      size = rand(3.6, 6.4);
      sprite = sprites.soft[(Math.random() * sprites.soft.length) | 0];
      opacity = rand(0.55, 0.9);
      vy = rand(52, 92);
      z = rand(0.45, 0.86);
    } else {
      kind = 'sharp';
      size = rand(1.6, 3.1);
      sprite = sprites.sharp[(Math.random() * sprites.sharp.length) | 0];
      opacity = rand(0.4, 0.78);
      vy = rand(32, 58);
      z = rand(0.05, 0.48);
    }
    flakes.push({
      x: rand(-12, W + 12),
      y: rand(-40, -4),
      z: z,
      kind: kind,
      size: size,
      sprite: sprite,
      opacity: opacity,
      vy: vy,
      vx: 0,
      swayAmp: rand(6, 18) * (0.45 + z),
      swayFreq: rand(0.35, 1.15),
      swayPhase: rand(0, Math.PI * 2),
      flutFreq: rand(1.4, 3.4),
      flutPhase: rand(0, Math.PI * 2),
      rot: rand(0, Math.PI * 2),
      rotSpeed: rand(-1.4, 1.4) * (0.4 + z),
      settle: 0
    });
    return true;
  }

  function spawnPuff(x, y, n, power) {
    for (var i = 0; i < n; i++) {
      if (puffs.length > 80) break;
      puffs.push({
        x: x + rand(-6, 6),
        y: y + rand(-3, 2),
        vx: rand(-18, 18) * power,
        vy: rand(-28, -8) * power,
        life: rand(0.28, 0.55),
        age: 0,
        size: rand(6, 14) * power
      });
    }
  }

  function onLikes(count) {
    count = Math.max(0, Math.round(Number(count) || 0));
    if (!count) return;
    /* ~3 fulgi / like, plafonat ca rafala să rămână vizibilă fără să umple tot ecranul deodată */
    pending = Math.min(pending + count * 3, 220);
  }

  function landFlake(f) {
    var surf = surfaceAt(f.x);
    var ground = H - surf;
    addSnow(f.x, (2.4 + f.size * 0.5) * (0.8 + f.z * 0.4));
    if (Math.random() < 0.08) spawnPuff(f.x, ground - 2, 3, 0.7);
    f.settle = 0.22;
    f.y = ground - 1;
    f.vy = 0;
  }

  function startReset() {
    if (resetting > 0) return;
    resetting = resetDur;
    resetHeights = new Float32Array(height);
    var i;
    for (i = 0; i < 18; i++) {
      var x = rand(0, W);
      var h = surfaceAt(x);
      if (h < 4) continue;
      chunks.push({
        x: x,
        y: H - h + rand(0, h * 0.4),
        vx: rand(-30, 30),
        vy: rand(-10, 20),
        rot: rand(0, Math.PI * 2),
        vr: rand(-4, 4),
        life: rand(0.7, 1.35),
        age: 0,
        sprite: sprites.chunk[(Math.random() * sprites.chunk.length) | 0],
        scale: rand(0.7, 1.35)
      });
    }
    spawnPuff(W * 0.5, H - peakHeight(), 16, 1.3);
    markPileDirty();
  }

  function stepReset(dt) {
    resetting -= dt;
    var t = 1 - clamp(resetting / resetDur, 0, 1);
    /* se lasă, alunecă și se topește: întâi se tasează, apoi cade din cadru */
    var slump = t < 0.35 ? t / 0.35 * 0.28 : 0.28 + (t - 0.35) / 0.65 * 0.72;
    var slide = t < 0.25 ? 0 : (t - 0.25) / 0.75;
    for (var i = 0; i < cols; i++) {
      var h = resetHeights[i] * (1 - slump);
      h *= (1 - slide * slide);
      height[i] = Math.max(0, h);
    }
    if (Math.random() < 0.45) {
      var x = rand(0, W);
      spawnPuff(x, H - surfaceAt(x) - 2, 1, 0.8);
    }
    markPileDirty();
    if (resetting <= 0) {
      resetting = 0;
      for (i = 0; i < cols; i++) height[i] = 0;
      resetHeights = null;
      pileDirty = true;
    }
  }

  function stepSim(dt) {
    dt *= OPT.speed;
    if (dt > 0.08) dt = 0.08;
    tSec += dt;
    windNow = OPT.wind + Math.sin(tSec * 0.17) * 0.22 + Math.sin(tSec * 0.41) * 0.08;

    /* idle: ninsoare foarte rară când nu vin like-uri */
    if (OPT.idle > 0 && resetting <= 0) {
      idleAcc += dt * OPT.idle * 0.85;
      while (idleAcc >= 1) {
        idleAcc -= 1;
        spawnFlake();
      }
    }

    var burst = Math.min(pending, Math.max(1, Math.round(10 * OPT.density)));
    if (resetting > 0) burst = Math.min(burst, 3);
    while (burst-- > 0 && pending > 0) {
      if (!spawnFlake()) break;
      pending--;
    }

    var i, f;
    for (i = flakes.length - 1; i >= 0; i--) {
      f = flakes[i];
      if (f.settle > 0) {
        f.settle -= dt;
        f.opacity *= Math.pow(0.02, dt / 0.22);
        if (f.settle <= 0) flakes.splice(i, 1);
        continue;
      }
      var turb = Math.sin(tSec * f.flutFreq + f.flutPhase) * (8 + f.z * 14)
        + Math.sin(tSec * 0.9 + f.x * 0.01) * 6;
      var sway = Math.sin(tSec * f.swayFreq + f.swayPhase) * f.swayAmp;
      f.vx = windNow * (18 + f.z * 26) + turb * 0.35;
      f.x += (f.vx + sway * f.swayFreq) * dt;
      f.y += f.vy * dt;
      f.rot += f.rotSpeed * dt;
      if (f.x < -30) f.x = W + 20;
      if (f.x > W + 30) f.x = -20;
      var surf = surfaceAt(f.x);
      if (f.y >= H - surf - f.size * 0.15) {
        if (resetting > 0) { flakes.splice(i, 1); continue; }
        landFlake(f);
      } else if (f.y > H + 20) {
        flakes.splice(i, 1);
      }
    }

    for (i = puffs.length - 1; i >= 0; i--) {
      var p = puffs[i];
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 18 * dt;
      p.vx *= 0.98;
      if (p.age >= p.life) puffs.splice(i, 1);
    }
    for (i = chunks.length - 1; i >= 0; i--) {
      var c = chunks[i];
      c.age += dt;
      c.vy += 220 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.rot += c.vr * dt;
      if (c.age >= c.life || c.y > H + 30) chunks.splice(i, 1);
    }

    if (resetting > 0) {
      stepReset(dt);
    } else {
      /* topire foarte lentă, ca idle-ul să nu umple camera */
      var melt = 0.085 * dt;
      var changed = false;
      for (i = 0; i < cols; i++) {
        if (height[i] <= 0) continue;
        var peak = height[i] > (height[i - 1] || 0) && height[i] > (height[i + 1] || 0);
        height[i] = Math.max(0, height[i] - melt * meltBias[i] * (peak ? 1.35 : 1));
        changed = true;
      }
      if (changed) markPileDirty();
      /* tasare ușoară: vârfurile se rotunjesc, fără să turtim tot stratul */
      if (((tSec * 8) | 0) !== (((tSec - dt) * 8) | 0)) {
        var prevH = height[0];
        for (i = 1; i < cols - 1; i++) {
          var curH = height[i];
          var avg = (prevH + height[i + 1]) * 0.5;
          if (curH > avg + 1.2) height[i] = curH * 0.82 + avg * 0.18;
          prevH = curH;
        }
        markPileDirty();
      }
      pilePeak = peakHeight();
      if (pilePeak >= maxH - 0.4) startReset();
    }

    if (sparkles.length < 14 && pilePeak > 6 && Math.random() < 0.08) {
      var sx = rand(0, W);
      sparkles.push({ x: sx, y: H - surfaceAt(sx) + 1, life: rand(0.18, 0.45), age: 0 });
    }
    for (i = sparkles.length - 1; i >= 0; i--) {
      sparkles[i].age += dt;
      if (sparkles[i].age >= sparkles[i].life) sparkles.splice(i, 1);
    }
  }

  function redrawPile() {
    var band = pileCv.height;
    pileCtx.clearRect(0, 0, W, band);
    if (peakHeight() < 0.35 && resetting <= 0) {
      if (pileDrawn && height) pileDrawn.set(height);
      pileDirty = false;
      return;
    }

    /* corp opac, off-white, ca un strat așezat */
    pileCtx.beginPath();
    pileCtx.moveTo(0, band);
    var x;
    for (x = 0; x <= W; x += 2) pileCtx.lineTo(x, band - surfaceAt(x));
    pileCtx.lineTo(W, band);
    pileCtx.closePath();
    var body = pileCtx.createLinearGradient(0, Math.max(0, band - maxH), 0, band);
    body.addColorStop(0, 'rgba(250,252,255,0.94)');
    body.addColorStop(0.22, 'rgba(236,241,247,0.97)');
    body.addColorStop(1, 'rgba(206,216,228,0.98)');
    pileCtx.fillStyle = body;
    pileCtx.fill();

    if (!pileImg || pileImg.width !== W || pileImg.height !== band) {
      pileImg = pileCtx.createImageData(W, band);
    }
    var src = pileCtx.getImageData(0, 0, W, band);
    pileImg.data.set(src.data);
    var data = pileImg.data;
    var y;
    for (x = 0; x < W; x++) {
      var h = surfaceAt(x);
      if (h < 0.35) continue;
      var hL = surfaceAt(Math.max(0, x - 4));
      var hR = surfaceAt(Math.min(W - 1, x + 4));
      var dip = clamp(((hL + hR) * 0.5 - h) / 10, 0, 1);
      var slope = clamp((hR - hL) / 12, -1, 1);
      var top = band - h;
      var feather = 8;
      for (y = Math.max(0, Math.floor(top - feather)); y < band; y++) {
        var depth = y - top;
        var idx = (y * W + x) * 4;
        var n = hash(x * 0.17 + y * 0.31) * 18 + hash(x * 0.61 + y * 0.11) * 11 - 8;
        if (depth < 0) {
          var fa = clamp(1 + depth / feather, 0, 1) * 0.42;
          if (fa <= 0.01) continue;
          data[idx] = 248;
          data[idx + 1] = 251;
          data[idx + 2] = 255;
          data[idx + 3] = Math.max(data[idx + 3], fa * 255);
          continue;
        }
        var ao = dip * 34 + (hash(x * 0.09 + 2.2) > 0.82 ? 8 : 0);
        var rim = depth < 2.2 ? 16 : depth < 5 ? 7 : 0;
        var shade = clamp(depth / Math.max(12, h), 0, 1);
        var r = 244 - ao - shade * 16 + n + rim + slope * 5;
        var gch = 247 - ao * 0.92 - shade * 12 + n * 0.9 + rim;
        var b = 252 - ao * 0.45 - shade * 6 + n * 0.7 + rim * 0.35;
        var alpha = data[idx + 3] / 255;
        if (depth < 5) alpha *= 0.78 + depth * 0.044;
        else alpha = Math.max(alpha, 0.94);
        data[idx] = clamp(r, 0, 255);
        data[idx + 1] = clamp(gch, 0, 255);
        data[idx + 2] = clamp(b, 0, 255);
        data[idx + 3] = clamp(alpha * 255, 0, 255);
      }
    }
    pileCtx.putImageData(pileImg, 0, 0);
    if (pileDrawn && height) pileDrawn.set(height);
    pileDirty = false;
  }

  /* text apăsat în zăpadă când grămada e aproape plină */
  var textCv = document.createElement('canvas');
  var textCtx = textCv.getContext('2d');
  function drawSnowText() {
    if (!OPT.text || !pileCv.height || !cols) return;
    var a0 = Math.floor(cols * 0.2), a1 = Math.ceil(cols * 0.8), sum = 0, mn = 1e9, peak = 0;
    var i, sample = [];
    for (i = 0; i < cols; i++) if (height[i] > peak) peak = height[i];
    for (i = a0; i < a1; i++) {
      sum += height[i];
      if (height[i] < mn) mn = height[i];
      sample.push(height[i]);
    }
    sample.sort(function (a, b) { return a - b; });
    /* o groapă într-o coloană nu trebuie să ascundă textul */
    var low = sample[Math.floor(sample.length * 0.12)] || mn;
    var avg = sum / Math.max(1, a1 - a0);
    /* resetarea pornește de la coloana cea mai înaltă, care poate atinge max cât centrul e încă jos */
    var fill = peak / Math.max(1, maxH);
    var alpha = clamp((fill - 0.70) / 0.18, 0, 1);
    alpha *= clamp((avg / Math.max(1, maxH) - 0.16) / 0.12, 0, 1);
    alpha *= clamp((low - 12) / 16, 0, 1);
    if (alpha <= 0.01) return;
    var fs = Math.min(low * 0.58, avg * 0.46, maxH * 0.26, W / (OPT.text.length * 0.62));
    if (fs < 12) return;
    var band = pileCv.height;
    if (textCv.width !== W || textCv.height !== band) { textCv.width = W; textCv.height = band; }
    var c = textCtx;
    c.clearRect(0, 0, W, band);
    var cy = band - Math.min(avg, low + 8) * 0.48;
    c.font = '800 ' + fs.toFixed(1) + 'px "Segoe UI", "Arial Rounded MT Bold", Arial, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    try { c.letterSpacing = (fs * 0.04).toFixed(1) + 'px'; } catch (e) {}
    var x = W / 2, o = Math.max(1, fs * 0.035);
    /* margine luminoasă jos-dreapta, umbră sus-stânga: literă săpată */
    c.globalAlpha = 0.9;
    c.fillStyle = 'rgba(255,255,255,1)';
    c.fillText(OPT.text, x + o, cy + o);
    c.fillStyle = 'rgba(95,112,138,1)';
    c.fillText(OPT.text, x - o * 0.8, cy - o * 0.8);
    var g = c.createLinearGradient(0, cy - fs / 2, 0, cy + fs / 2);
    g.addColorStop(0, 'rgba(176,190,210,1)');
    g.addColorStop(0.55, 'rgba(206,214,226,1)');
    g.addColorStop(1, 'rgba(226,206,150,1)');
    c.fillStyle = g;
    c.fillText(OPT.text, x, cy);
    /* sclipire aurie care trece lent peste litere */
    var sx = ((tSec * 0.12) % 1.6 - 0.3) * W;
    var sg = c.createLinearGradient(sx - fs * 2, 0, sx + fs * 2, 0);
    sg.addColorStop(0, 'rgba(242,196,90,0)');
    sg.addColorStop(0.5, 'rgba(242,196,90,0.55)');
    sg.addColorStop(1, 'rgba(242,196,90,0)');
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = sg;
    c.fillRect(0, 0, W, band);
    /* doar în interiorul zăpezii */
    c.globalCompositeOperation = 'destination-in';
    c.globalAlpha = 1;
    c.drawImage(pileCv, 0, 0);
    c.globalCompositeOperation = 'source-over';
    ctx.save();
    ctx.globalAlpha = alpha * 0.85;
    ctx.drawImage(textCv, 0, H - band);
    ctx.restore();
  }

  function drawFlake(f) {
    var spr = f.sprite;
    var scale = f.size / (f.kind === 'bokeh' ? 14 : f.kind === 'soft' ? 6.4 : 3.2);
    var dw = spr.width * scale;
    var dh = spr.height * scale;
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.rot);
    ctx.globalAlpha = clamp(f.opacity, 0, 1);
    /* motion blur discret la fulgii mari, apropiați */
    if (f.kind === 'bokeh' || (f.kind === 'soft' && f.vy > 70)) {
      ctx.globalAlpha *= 0.35;
      ctx.drawImage(spr, -dw / 2, -dh / 2 - f.vy * 0.018, dw, dh);
      ctx.globalAlpha = clamp(f.opacity, 0, 1);
    }
    ctx.drawImage(spr, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    var i, f;
    /* fundal: fulgi mici, apoi medii */
    for (i = 0; i < flakes.length; i++) {
      f = flakes[i];
      if (f.kind === 'sharp') drawFlake(f);
    }
    for (i = 0; i < flakes.length; i++) {
      f = flakes[i];
      if (f.kind === 'soft') drawFlake(f);
    }

    var now = performance.now();
    if (pileDirty && (!lastPileDraw || now - lastPileDraw >= PILE_MS)) {
      redrawPile();
      lastPileDraw = now;
    }
    if (pileCv.height) ctx.drawImage(pileCv, 0, H - pileCv.height);
    drawSnowText();

    for (i = 0; i < sparkles.length; i++) {
      var s = sparkles[i];
      var a = 1 - s.age / s.life;
      ctx.globalAlpha = a * 0.9;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(s.x, s.y, 1.4, 1.4);
      ctx.globalAlpha = a * 0.35;
      ctx.fillRect(s.x - 1.2, s.y + 0.4, 3.6, 0.7);
    }
    ctx.globalAlpha = 1;

    for (i = 0; i < puffs.length; i++) {
      var p = puffs[i];
      var pa = 1 - p.age / p.life;
      ctx.globalAlpha = pa * 0.55;
      ctx.drawImage(sprites.puff, p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    for (i = 0; i < chunks.length; i++) {
      var c = chunks[i];
      var ca = 1 - c.age / c.life;
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.globalAlpha = ca * 0.9;
      var cs = 18 * c.scale;
      ctx.drawImage(c.sprite, -cs / 2, -cs / 2, cs, cs);
      ctx.restore();
    }
    ctx.globalAlpha = 1;

    /* prim-plan: bokeh */
    for (i = 0; i < flakes.length; i++) {
      f = flakes[i];
      if (f.kind === 'bokeh') drawFlake(f);
    }
  }

  function frame(ts) {
    requestAnimationFrame(frame);
    if (lastTs && ts - lastTs < FRAME_MS) return;
    var dt = lastTs ? (ts - lastTs) / 1000 : FRAME_MS / 1000;
    lastTs = ts;
    if (dt > 0.05) dt = 0.05;
    stepSim(dt);
    draw();
  }

  /* ---------- TikStage events-feed, același plic ca overlay-ul / alertele ---------- */
  function wsUrl(widget) {
    return 'wss://www.tikstage.com/ws/widget?cid=' + encodeURIComponent(CID) + '&widget=' + widget;
  }
  function connect(widget, onMsg) {
    var ws, retry = null;
    function open() {
      try { ws = new WebSocket(wsUrl(widget)); } catch (e) { retry = setTimeout(open, 3000); return; }
      ws.onmessage = function (e) {
        var m; try { m = JSON.parse(e.data); } catch (err) { return; }
        if (!m || m.event === 'system') return;
        try { onMsg(m); } catch (err) {}
      };
      ws.onclose = function () { if (!retry) retry = setTimeout(function () { retry = null; open(); }, 3000); };
      ws.onerror = function () { try { ws.close(); } catch (e) {} };
    }
    open();
  }
  function pick(d, keys) {
    for (var i = 0; i < keys.length; i++) if (d[keys[i]] != null && d[keys[i]] !== '') return d[keys[i]];
    return '';
  }
  /* Overlay: event === "event", data sau mesajul, event_data dacă lipsește type.
     Alerte / panou: type === "like", cantitatea din likeCount apoi count. */
  function feedPayload(msg) {
    if (!msg || typeof msg !== 'object') return null;
    var d = msg.data && typeof msg.data === 'object' ? msg.data : msg;
    if (d && typeof d === 'object' && !d.type && d.event_data && typeof d.event_data === 'object') d = d.event_data;
    return d;
  }
  function handleLike(d) {
    if (!d || typeof d !== 'object') return;
    if (String(d.type || '') !== 'like') return;
    var n = Math.max(0, Math.round(Number(pick(d, ['likeCount', 'count'])) || 0));
    if (n <= 0) n = 1;
    onLikes(n);
  }
  function normalizeTest(detail) {
    if (typeof detail === 'string') { try { detail = JSON.parse(detail); } catch (e) { return null; } }
    if (!detail || typeof detail !== 'object') return null;
    if (!detail.type && detail.event_data && typeof detail.event_data === 'object') detail = detail.event_data;
    return detail;
  }

  if (!OPT.test) {
    connect('events-feed', function (m) {
      if (m.event !== 'event') return;
      handleLike(feedPayload(m));
    });
  }

  window.addEventListener('kipzone-test', function (e) {
    var d = normalizeTest(e.detail);
    if (d) handleLike(d);
  });
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin) return;
    var msg = e.data;
    if (!msg || typeof msg !== 'object' || msg.type !== 'kipzone-test') return;
    handleLike(normalizeTest(msg.detail));
  });

  /* ?test=1: rafale neregulate de like-uri, pentru previzualizare */
  if (OPT.test) {
    var names = 0;
    (function burst() {
      var likes = 4 + Math.floor(Math.random() * 28);
      if (Math.random() < 0.18) likes += 40 + Math.floor(Math.random() * 80);
      onLikes(likes);
      names++;
      setTimeout(burst, 700 + Math.random() * 1600);
    })();
  }

  buildSprites();
  resize();
  window.addEventListener('resize', resize);
  requestAnimationFrame(frame);

  window.KipSnow = {
    like: onLikes,
    step: function (dt) { stepSim(dt == null ? 1 / 60 : dt); draw(); },
    peak: function () { return peakHeight(); },
    flakes: function () { return flakes.length; },
    pending: function () { return pending; },
    resetting: function () { return resetting > 0; },
    options: OPT
  };
})();
