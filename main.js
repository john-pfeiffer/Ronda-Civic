(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Things you are likely to change
  // ---------------------------------------------------------------------------
  const CONFIG = {
    artist: 'Ronda Civic',
    links: {
      spotify: 'https://open.spotify.com/artist/3YkNqaBzDPaBd7e2CiHYG7',
      appleMusic: 'https://music.apple.com/us/artist/ronda-civic/1875468214',
    },
  };

  const ZOOM_MIN = 0.4; // smallest irises
  const ZOOM_COVER = 2.3; // iris fills the eye opening; past this the whole eye grows
  const GROW_MAX = 2.0; // how much bigger the whole eye can get
  const ZOOM_MAX = ZOOM_COVER * GROW_MAX;
  const FLAT = 1.1; // flat middle of each eye's lens, as a multiple of the grown eye's half-width
  const SHIFT = 0.7; // how far eyes slide apart as they grow, per half-width of growth
  const SPIN_CATCH = 4.5; // radians of steady circling before the photo starts to turn
  const CROSS_HOLD_MS = 3000; // how long the eyes stay crossed after a shake
  const ROLL_AFTER_MS = 1100; // how long the eyes keep rolling once a spin stops
  const FOCUS_X = 902; // image x that stays centred on narrow screens (between the faces)
  const FOCUS_W = 930; // image width that must stay visible (the three faces)

  const $ = (id) => document.getElementById(id);
  const canvas = $('stage');
  const clip = $('clip');
  const flash = $('flash');
  const white = $('white');
  const end = $('end');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const wrapAngle = (a) => {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  };

  // ---------------------------------------------------------------------------
  // Shaders
  // ---------------------------------------------------------------------------
  const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

  const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform vec2 uCenter;
uniform vec2 uFocus;
uniform float uInvScale;
uniform vec2 uRot;
uniform vec2 uImg;
uniform vec4 uBand;
uniform sampler2D uPhoto;
uniform sampler2D uEyes;
uniform sampler2D uMask;
uniform sampler2D uGlint;
uniform sampler2D uIris;
uniform vec2 uSrc[6];   // eye centre in the photo
uniform vec2 uDst[6];   // where that eye is drawn once it has grown
uniform vec2 uDir[6];   // unit vector toward the other eye of the same face
uniform vec4 uLens[6];  // 1/growth, flat radius, radius toward the other eye, radius elsewhere
uniform vec4 uIrisP[6]; // x, y, radius, atlas tile
uniform vec4 uHole[6];  // x, y, reach, radius of the black-out
uniform vec4 uLid[6];   // direction along the eye (x, y), half-width, how far shut (0..1)
uniform vec2 uLidB[6];  // how far the opening reaches above and below its centre line
uniform float uTiles;
uniform float uTileR;
uniform float uFade;
uniform float uBandOn;

void main() {
  vec2 s = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) - uCenter;
  vec2 p = vec2(uRot.x * s.x + uRot.y * s.y, -uRot.y * s.x + uRot.x * s.y) * uInvScale + uFocus;

  // Each eye is a magnifying lens: flat in the middle so the eye keeps its shape,
  // easing back to the untouched photo at the rim.
  vec2 pull = vec2(0.0);
  float wsum = 0.0;
  float aa = uInvScale;
  for (int i = 0; i < 6; i++) {
    vec2 q = p - uDst[i];
    float r = length(q);
    float c = max(dot(q, uDir[i]) / max(r, 1e-4), 0.0);
    float rim = mix(uLens[i].w, uLens[i].z, c * c);
    float w = 1.0 - smoothstep(uLens[i].y, rim, r);
    pull += w * (uSrc[i] + q * uLens[i].x - p);
    wsum += w;
    aa = mix(aa, uInvScale * uLens[i].x, w);
  }
  vec2 src = p + pull / max(1.0, wsum);

  // Which eye, if any, this pixel belongs to.
  vec4 iris = vec4(0.0, 0.0, 1.0, 0.0);
  vec4 lid = vec4(1.0, 0.0, 1.0, 0.0);
  vec2 lidB = vec2(1.0);
  vec2 hc = vec2(0.0);
  float mine = 0.0;
  float blackR = 0.0;
  for (int i = 0; i < 6; i++) {
    if (distance(src, uHole[i].xy) < uHole[i].z) {
      iris = uIrisP[i];
      blackR = uHole[i].w;
      lid = uLid[i];
      lidB = uLidB[i];
      hc = uHole[i].xy;
      mine = 1.0;
    }
  }

  // Blink: the skin above the eye is stretched down over it, lash line first.
  vec2 skin = src;
  float shut = 0.0;
  float lash = 0.0;
  if (mine > 0.0 && lid.w > 0.0) {
    vec2 down = vec2(-lid.y, lid.x);
    float lx = dot(src - hc, lid.xy);
    float ly = dot(src - hc, down);
    float arch = clamp(1.0 - (lx / lid.z) * (lx / lid.z), 0.0, 1.0);
    float top = -lidB.x * arch;
    float edge = mix(top, lidB.y * arch, lid.w);
    float reach = (lidB.x + lidB.y) * 1.4;
    if (ly < edge && ly > top - reach) {
      float t = (ly - (top - reach)) / (edge - (top - reach));
      skin = hc + lid.xy * lx + down * (top - reach + t * reach);
      shut = 1.0;
      lash = smoothstep(edge - 1.1, edge, ly) * arch * lid.w;
    }
  }

  vec3 col = texture2D(uPhoto, skin / uImg).rgb;
  vec2 bv = (skin - uBand.xy) / uBand.zw;
  vec2 be = min(bv, 1.0 - bv) * uBand.zw;
  float inBand = clamp(min(be.x, be.y) / 14.0, 0.0, 1.0);
  vec2 bc = clamp(bv, 0.0, 1.0);
  col = mix(col, texture2D(uEyes, bc).rgb, inBand * uBandOn);
  col *= 1.0 - 0.45 * lash;
  vec3 glint = texture2D(uGlint, bc).rgb * inBand;
  float open = texture2D(uMask, bc).r * inBand * mine * (1.0 - shut);

  vec2 q = (src - iris.xy) / iris.z;
  float d = length(q);
  vec2 tuv = vec2((iris.w + 0.5 + clamp(q.x, -1.0, 1.0) * uTileR) / uTiles,
                  0.5 + clamp(q.y, -1.0, 1.0) * uTileR);
  vec4 tex = texture2D(uIris, tuv);
  vec3 irisCol = tex.rgb / max(tex.a, 0.001);
  float edge = aa / iris.z;
  float irisA = tex.a * (1.0 - smoothstep(0.93 - edge, 0.99 + edge, d));
  col = mix(col, irisCol, irisA * open);

  float black = (1.0 - smoothstep(blackR - aa, blackR + aa, d * iris.z)) * open * step(0.001, blackR);
  col *= 1.0 - black;
  col += glint * mine * (1.0 - shut) * (1.0 - 0.92 * black);

  vec2 ed = min(p, uImg - p) / uInvScale;
  col *= clamp(min(ed.x, ed.y) + 0.5, 0.0, 1.0);
  col *= 1.0 - uFade;
  gl_FragColor = vec4(col, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  let gl = null;
  let uni = {};
  let info = null;
  let eyes = [];
  const view = { w: 1, h: 1, dpr: 1, scale: 1, fx: 960, fy: 640 };
  const state = {
    mode: 'loading', // loading | play | fading | show | end
    live: false, // the eyes are in
    hd: false, // the sharp close-up of the eyes is in
    zoom: 1,
    zoomTarget: 1,
    rot: 0,
    rotTarget: 0,
    cross: 0,
    crossUntil: 0,
    shakes: 0, // how many shakes in a row: 1 crosses the eyes, each one after flips an eye
    shaking: false,
    lastReversal: 0,
    roll: 0, // how much the eyes are rolling (0..1)
    rollPhase: 0,
    rollSpeed: 0,
    rollUntil: 0,
    fade: 0,
    fadeStart: 0,
    jx: 0,
    jy: 0,
    jr: 0,
    jitterAt: 0,
    lastActive: 0,
    primed: false,
  };
  const pointer = { x: 0, y: 0, has: false, lastMove: 0 };

  // ---------------------------------------------------------------------------
  // Loading
  // ---------------------------------------------------------------------------
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => {
        // finish decoding before it is handed to the GPU, so the swap does not stutter
        if (im.decode) im.decode().then(() => resolve(im), () => resolve(im));
        else resolve(im);
      };
      im.onerror = () => reject(new Error('could not load ' + src));
      im.src = src;
    });
  }

  const textures = [];

  // Puts an image (or, with no image, one black pixel) on a texture unit, replacing what was there.
  function setTexture(unit, image, premultiply) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !!premultiply);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    if (image) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      const pow2 = (n) => (n & (n - 1)) === 0;
      if (gl.isWebGL2 || (pow2(image.width) && pow2(image.height))) {
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      }
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    }
    if (textures[unit]) gl.deleteTexture(textures[unit]);
    textures[unit] = tex;
  }

  function compile(type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) || 'shader failed to compile');
    }
    return sh;
  }

  function initGL() {
    const opts = { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' };
    gl = canvas.getContext('webgl2', opts);
    if (gl) gl.isWebGL2 = true;
    else gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
    if (!gl) throw new Error('WebGL is not available');
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'shader failed to link');
    }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    for (const name of ['uRes', 'uCenter', 'uFocus', 'uInvScale', 'uRot', 'uImg', 'uBand', 'uPhoto', 'uEyes',
      'uMask', 'uGlint', 'uIris', 'uSrc', 'uDst', 'uDir', 'uLens', 'uIrisP', 'uHole', 'uLid', 'uLidB', 'uTiles', 'uTileR', 'uFade', 'uBandOn']) {
      uni[name] = gl.getUniformLocation(prog, name);
    }
  }

  async function start() {
    $('end-logo').alt = CONFIG.artist;
    $('link-spotify').href = CONFIG.links.spotify;
    $('link-apple').href = CONFIG.links.appleMusic;

    // 1. A tiny copy of the photo, on screen almost at once.
    const [json, small] = await Promise.all([
      fetch('assets/eyes.json').then((r) => {
        if (!r.ok) throw new Error('could not load eyes.json');
        return r.json();
      }),
      loadImage('assets/photo-lq.webp'),
    ]);
    info = json;
    initGL();
    setTexture(0, small, false);
    for (let unit = 1; unit <= 4; unit++) setTexture(unit, null, false);
    gl.uniform1i(uni.uPhoto, 0);
    gl.uniform1i(uni.uEyes, 1);
    gl.uniform1i(uni.uMask, 2);
    gl.uniform1i(uni.uGlint, 3);
    gl.uniform1i(uni.uIris, 4);
    gl.uniform1f(uni.uBandOn, 0);
    gl.uniform2f(uni.uImg, info.image[0], info.image[1]);
    gl.uniform4f(uni.uBand, info.band[0], info.band[1], info.band[2], info.band[3]);
    gl.uniform1f(uni.uTiles, info.tile.count);
    gl.uniform1f(uni.uTileR, info.tile.radius);

    setupEyes();
    resize();
    bindInput();
    state.mode = 'play';
    state.lastActive = performance.now();
    requestAnimationFrame(frame);
    canvas.classList.add('ready');

    // 2. The full photo and the eyes. They go in together: the full photo has blank eyes.
    const [photo, maskImg, glintImg, irisImg] = await Promise.all([
      loadImage('assets/photo.webp'),
      loadImage('assets/eyes-mask.png'),
      loadImage('assets/eyes-glint.webp'),
      loadImage('assets/iris.webp'),
    ]);
    setTexture(0, photo, false);
    setTexture(2, maskImg, false);
    setTexture(3, glintImg, false);
    setTexture(4, irisImg, true);
    state.live = true;
    touch();

    // 3. The sharp close-up of the eyes, for when they get big.
    const eyesImg = await loadImage('assets/eyes.webp');
    setTexture(1, eyesImg, false);
    gl.uniform1f(uni.uBandOn, 1);
    state.hd = true;
    touch();

    // 4. What the ending needs, last so it never competes with the picture.
    clip.preload = 'auto';
    clip.src = 'assets/video.mp4';
    clip.load();
    for (const src of ['assets/flash.webp', 'assets/xerox.png', 'assets/logo.png', 'assets/toner.png',
      'assets/tape-1.webp', 'assets/tape-4.webp']) new Image().src = src;
    flash.src = 'assets/flash.webp';
  }

  function setupEyes() {
    eyes = info.eyes.map((e, i) => ({
      i,
      person: e.person,
      partner: e.partner,
      cx: e.c[0], cy: e.c[1],
      a: e.a, b: e.b,
      ax: Math.cos(e.ang), ay: Math.sin(e.ang), // along the eye, pointing image-right
      restX: e.iris[0], restY: e.iris[1],
      r0: e.r,
      ox: 0, oy: 0, // where the iris is, relative to its place in the photo
      crossDir: 1, // 1 = pulled toward the nose when crossed, -1 = away from it
      top: e.top * 1.15 + 0.25, bot: e.bot * 1.2 + 0.3, // lid travel, with a little overshoot
      blinkAt: -1, // when the current blink started
      lid: 0, // how far shut (0..1)
      going: false, // tapped: goes black the moment the lid is down
      black: false,
      blackAmt: 0,
      lag: 0.038 + 0.008 * e.person + 0.003 * (i % 2),
      // filled in each frame
      dx: e.c[0], dy: e.c[1], grow: 1, r: e.r,
    }));
    for (const e of eyes) {
      const p = eyes[e.partner];
      const dist = Math.hypot(p.cx - e.cx, p.cy - e.cy);
      e.dirX = (p.cx - e.cx) / dist;
      e.dirY = (p.cy - e.cy) / dist;
      e.dist = dist;
      // +1 if "toward the nose" is image-right along the eye
      e.inward = e.dirX * e.ax + e.dirY * e.ay > 0 ? 1 : -1;
    }
    // How far each face can grow before its two eyes would run into each other.
    for (const e of eyes) {
      const p = eyes[e.partner];
      const a = Math.max(e.a, p.a);
      e.growMax = clamp((e.dist / 2 - SHIFT * a - 5) / ((FLAT - SHIFT) * a), 1, GROW_MAX);
    }
    for (const e of eyes) e.growMax = Math.min(e.growMax, eyes[e.partner].growMax);
  }

  // ---------------------------------------------------------------------------
  // Layout
  // ---------------------------------------------------------------------------
  function resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    let dpr = Math.min(window.devicePixelRatio || 1, 3);
    const budget = 5.5e6;
    if (w * h * dpr * dpr > budget) dpr = Math.sqrt(budget / (w * h));
    view.w = w;
    view.h = h;
    view.dpr = dpr;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const [iw, ih] = info.image;
    const cover = Math.max(w / iw, h / ih);
    view.scale = Math.min(cover, w / FOCUS_W);
    const half = w / 2 / view.scale;
    view.fx = half >= iw / 2 ? iw / 2 : clamp(FOCUS_X, half, iw - half);
    view.fy = ih / 2;
    gl.viewport(0, 0, canvas.width, canvas.height);
    touch();
  }

  function touch() {
    state.lastActive = performance.now();
  }

  // screen (CSS px) -> image coordinates, as drawn
  function toImage(x, y) {
    const sx = x - view.w / 2;
    const sy = y - view.h / 2;
    const c = Math.cos(state.rot);
    const s = Math.sin(state.rot);
    return [
      (c * sx + s * sy) / view.scale + view.fx,
      (-s * sx + c * sy) / view.scale + view.fy,
    ];
  }

  function toScreen(ix, iy) {
    const px = (ix - view.fx) * view.scale;
    const py = (iy - view.fy) * view.scale;
    const c = Math.cos(state.rot);
    const s = Math.sin(state.rot);
    return [c * px - s * py + view.w / 2, s * px + c * py + view.h / 2];
  }

  // ---------------------------------------------------------------------------
  // Input
  // ---------------------------------------------------------------------------
  const touches = new Map();
  let press = null; // the press that might turn out to be a tap
  let pinch = null;
  const gesture = {
    ax: 0, ay: 0, at: 0, heading: null,
    turns: [], spinning: false, spinSign: 0, against: 0,
    reversals: [],
  };

  function resetGesture(x, y, t) {
    gesture.ax = x;
    gesture.ay = y;
    gesture.at = t;
    gesture.heading = null;
    gesture.turns.length = 0;
    gesture.spinning = false;
    gesture.against = 0;
  }

  function stopSpin() {
    gesture.spinning = false;
    gesture.turns.length = 0;
    gesture.against = 0;
  }

  // Looks at how the pointer is travelling: steady curving one way is a spin,
  // quick doubling back is a shake.
  function trackGesture(x, y, t) {
    const dx = x - gesture.ax;
    const dy = y - gesture.ay;
    const dist = Math.hypot(dx, dy);
    if (dist < 6) return;
    const dt = t - gesture.at;
    const heading = Math.atan2(dy, dx);
    if (gesture.heading !== null && dt < 220) {
      const turn = wrapAngle(heading - gesture.heading);
      if (Math.abs(turn) > 2.0) {
        stopSpin();
        if (dist / Math.max(dt, 1) > 0.35) {
          gesture.reversals.push(t);
          while (gesture.reversals.length && t - gesture.reversals[0] > 750) gesture.reversals.shift();
          if (gesture.reversals.length >= 3) {
            const now = performance.now();
            if (!state.shaking) {
              state.shaking = true;
              state.shakes = now < state.crossUntil ? state.shakes + 1 : 1;
            }
            state.lastReversal = now;
            state.crossUntil = now + CROSS_HOLD_MS;
          }
        }
      } else if (gesture.spinning) {
        if (turn * gesture.spinSign > -0.12) {
          state.rotTarget += turn;
          gesture.against = Math.max(0, gesture.against - Math.abs(turn));
        } else {
          gesture.against += Math.abs(turn);
          if (gesture.against > 0.9) stopSpin();
        }
      } else {
        gesture.turns.push({ t, turn });
        while (gesture.turns.length && t - gesture.turns[0].t > 1800) gesture.turns.shift();
        let sum = 0;
        let abs = 0;
        for (const k of gesture.turns) {
          sum += k.turn;
          abs += Math.abs(k.turn);
        }
        if (Math.abs(sum) > SPIN_CATCH && Math.abs(sum) > abs * 0.85) {
          gesture.spinning = true;
          gesture.spinSign = Math.sign(sum);
          gesture.against = 0;
        }
      }
    } else {
      stopSpin();
    }
    gesture.heading = heading;
    gesture.ax = x;
    gesture.ay = y;
    gesture.at = t;
  }

  function eyeAt(x, y, isTouch) {
    const [ix, iy] = toImage(x, y);
    const minR = (isTouch ? 24 : 11) / view.scale;
    let best = null;
    let bestD = Infinity;
    for (const e of eyes) {
      const d = Math.hypot(ix - e.dx, iy - e.dy);
      const reach = Math.max(e.a * e.grow * 1.1, minR);
      if (d < reach && d < bestD) {
        best = e;
        bestD = d;
      }
    }
    return best;
  }

  function setZoom(z) {
    state.zoomTarget = clamp(z, ZOOM_MIN, ZOOM_MAX);
    touch();
  }

  function primeClip() {
    // Browsers only let a video start on its own if it was first started by a tap.
    if (state.primed) return;
    state.primed = true;
    const p = clip.play();
    if (p && p.then) {
      p.then(() => {
        if (state.mode !== 'show') {
          clip.pause();
          clip.currentTime = 0;
        }
      }).catch(() => {});
    }
  }

  function poke(e) {
    if (state.mode !== 'play' || !state.live || e.black || e.going) return;
    e.going = true; // it blinks, and comes back black
    blink(e, 0);
    primeClip();
    touch();
  }

  const BLINK_SHUT = 70; // ms to close
  const BLINK_HOLD = 50;
  const BLINK_OPEN = 130;

  function blink(e, delay) {
    if (e.blinkAt >= 0) return;
    e.blinkAt = performance.now() + delay;
    touch();
  }

  function blinkAll() {
    if (state.mode !== 'play' || !state.live) return;
    for (const e of eyes) blink(e, e.person * 35 + Math.random() * 25);
  }

  function bindInput() {
    canvas.addEventListener('pointerdown', (ev) => {
      if (state.mode !== 'play') return;
      const t = ev.timeStamp;
      touches.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (touches.size === 1) {
        press = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, t, moved: 0, touch: ev.pointerType !== 'mouse' };
        pointer.x = ev.clientX;
        pointer.y = ev.clientY;
        pointer.has = true;
        pointer.lastMove = performance.now();
        if (ev.pointerType !== 'mouse') resetGesture(ev.clientX, ev.clientY, t);
      } else {
        press = null;
        stopSpin();
        if (touches.size === 2) {
          const [a, b] = [...touches.values()];
          pinch = { dist: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), zoom: state.zoomTarget };
        }
      }
      touch();
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (state.mode !== 'play') return;
      const t = ev.timeStamp;
      const known = touches.get(ev.pointerId);
      if (known) {
        known.x = ev.clientX;
        known.y = ev.clientY;
      } else if (ev.pointerType !== 'mouse') {
        return;
      }
      if (touches.size >= 2) {
        if (pinch) {
          const [a, b] = [...touches.values()];
          setZoom(pinch.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist));
        }
        return;
      }
      if (press && press.id === ev.pointerId) {
        press.moved = Math.max(press.moved, Math.hypot(ev.clientX - press.x, ev.clientY - press.y));
      }
      pointer.x = ev.clientX;
      pointer.y = ev.clientY;
      pointer.has = true;
      pointer.lastMove = performance.now();
      trackGesture(ev.clientX, ev.clientY, t);
      if (ev.pointerType === 'mouse') {
        canvas.classList.toggle('over-eye', !!eyeAt(ev.clientX, ev.clientY, false));
      }
      touch();
    });

    const release = (ev) => {
      const t = ev.timeStamp;
      touches.delete(ev.pointerId);
      if (touches.size < 2) pinch = null;
      if (press && press.id === ev.pointerId && ev.type === 'pointerup' && state.mode === 'play') {
        const slop = press.touch ? 14 : 6;
        if (press.moved <= slop && t - press.t < 700) {
          const hit = eyeAt(ev.clientX, ev.clientY, press.touch);
          if (hit) poke(hit);
          else blinkAll(); // a click anywhere else makes them all flinch
        }
      }
      if (press && press.id === ev.pointerId) press = null;
      if (touches.size === 0) stopSpin();
      touch();
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

    document.addEventListener('mouseleave', () => {
      pointer.lastMove = 0; // let the eyes drift back
      touch();
    });

    window.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      if (state.mode !== 'play') return;
      let dy = ev.deltaY;
      if (ev.deltaMode === 1) dy *= 16;
      else if (ev.deltaMode === 2) dy *= view.h;
      setZoom(state.zoomTarget * Math.exp(-dy * (ev.ctrlKey ? 0.012 : 0.0016)));
    }, { passive: false });

    // Safari's own trackpad pinch
    let gestureZoom = 1;
    window.addEventListener('gesturestart', (ev) => {
      ev.preventDefault();
      gestureZoom = state.zoomTarget;
    }, { passive: false });
    window.addEventListener('gesturechange', (ev) => {
      ev.preventDefault();
      if (state.mode === 'play' && touches.size < 2) setZoom(gestureZoom * ev.scale);
    }, { passive: false });
    window.addEventListener('gestureend', (ev) => ev.preventDefault(), { passive: false });

    window.addEventListener('keydown', (ev) => {
      if (state.mode !== 'play' || ev.metaKey || ev.altKey) return;
      if (ev.key === '+' || ev.key === '=') {
        ev.preventDefault();
        setZoom(state.zoomTarget * 1.2);
      } else if (ev.key === '-' || ev.key === '_') {
        ev.preventDefault();
        setZoom(state.zoomTarget / 1.2);
      } else if (ev.key === '0' && !ev.ctrlKey) {
        setZoom(1);
        state.rotTarget = Math.round(state.rotTarget / (2 * Math.PI)) * 2 * Math.PI;
      }
    });

    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', () => setTimeout(resize, 200));
    document.addEventListener('visibilitychange', touch);
    canvas.addEventListener('webglcontextlost', (ev) => ev.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => location.reload());
  }

  // ---------------------------------------------------------------------------
  // Per-frame
  // ---------------------------------------------------------------------------
  const fSrc = new Float32Array(12);
  const fDst = new Float32Array(12);
  const fDir = new Float32Array(12);
  const fLens = new Float32Array(24);
  const fIris = new Float32Array(24);
  const fHole = new Float32Array(24);
  const fLid = new Float32Array(24);
  const fLidB = new Float32Array(12);
  let lastT = 0;
  let lastRotTarget = 0;

  function frame(t) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, lastT ? (t - lastT) / 1000 : 0.016);
    lastT = t;
    if (state.mode === 'show' || state.mode === 'end' || document.hidden) return;
    if (state.mode === 'play' && t - state.lastActive > 6500) return; // nothing is moving

    // the spin stops the moment you do
    if (gesture.spinning && t - pointer.lastMove > 140) stopSpin();

    const ease = (tau) => 1 - Math.exp(-dt / tau);
    state.zoom += (state.zoomTarget - state.zoom) * ease(0.07);
    state.rot += (state.rotTarget - state.rot) * ease(0.045);
    const now = performance.now();
    if (state.shaking && now - state.lastReversal > 320) {
      state.shaking = false; // that shake is over; the next one counts as a new one
      gesture.reversals.length = 0;
    }
    const crossing = now < state.crossUntil ? 1 : 0;
    state.cross += (crossing - state.cross) * ease(crossing ? 0.07 : 0.16);

    // Spinning the photo makes them dizzy: the eyes roll with it, keep going a moment, then snap back.
    const turnRate = (state.rotTarget - lastRotTarget) / Math.max(dt, 0.001);
    lastRotTarget = state.rotTarget;
    if (gesture.spinning) {
      const want = gesture.spinSign * clamp(Math.abs(turnRate) * 1.5, 7, 24);
      state.rollSpeed += (want - state.rollSpeed) * ease(0.12);
      state.rollUntil = now + ROLL_AFTER_MS;
    } else if (Math.abs(state.rollSpeed) > 4.5) {
      state.rollSpeed *= Math.exp(-dt / 0.7);
    }
    const rolling = now < state.rollUntil ? 1 : 0;
    state.roll += (rolling - state.roll) * ease(rolling ? 0.09 : 0.03);
    state.rollPhase += state.rollSpeed * dt;
    if (state.roll > 0.002) touch();
    if (Math.abs(state.zoom - state.zoomTarget) > 1e-3 || Math.abs(state.rot - state.rotTarget) > 1e-4
      || state.cross > 0.002) touch();

    // Where the eyes are drawn, and how big.
    const wantGrow = clamp(state.zoom / ZOOM_COVER, 1, GROW_MAX);
    for (const e of eyes) {
      e.grow = Math.min(wantGrow, e.growMax);
      const slide = SHIFT * e.a * (e.grow - 1);
      e.dx = e.cx - e.dirX * slide;
      e.dy = e.cy - e.dirY * slide;
      e.r = e.r0 * Math.min(state.zoom, ZOOM_COVER) * Math.pow(e.grow, -0.62);
    }

    // Where the eyes are looking.
    const looking = pointer.has && t - pointer.lastMove < 5000;
    const [px, py] = looking ? toImage(pointer.x, pointer.y) : [0, 0];
    for (const e of eyes) {
      const roamX = Math.max(0.2 * e.a, e.a - 0.82 * e.r);
      const roamY = 0.5 * e.b;
      let lx = 0; // along the eye
      let ly = 0; // across it
      if (looking) {
        const vx = px - e.dx;
        const vy = py - e.dy;
        const len = Math.hypot(vx, vy);
        if (len > 0.01) {
          const pullIn = 1 - Math.exp(-len / (150 * e.grow));
          const ux = (vx * e.ax + vy * e.ay) / len;
          const uy = (-vx * e.ay + vy * e.ax) / len;
          lx = ux * pullIn * roamX * 1.15;
          ly = uy * pullIn * roamY * 1.15;
        }
      }
      // rest position, relative to the middle of the opening
      const rx = (e.restX - e.cx) * e.ax + (e.restY - e.cy) * e.ay;
      const ry = -(e.restX - e.cx) * e.ay + (e.restY - e.cy) * e.ax;
      let tx = rx + lx;
      let ty = ry + ly;
      const over = Math.hypot(tx / roamX, ty / roamY);
      if (over > 1) {
        tx /= over;
        ty /= over;
      }
      if (state.cross > 0.001) {
        // Crossed: pulled hard toward the nose but still tracking. From the second shake on,
        // one eye per face points the other way, and which one alternates with every shake.
        const flipped = state.shakes >= 2 && (state.shakes + (e.i % 2) + e.person) % 2 === 0;
        e.crossDir += ((flipped ? -1 : 1) - e.crossDir) * ease(0.07);
        tx = mix(tx, e.crossDir * e.inward * roamX * 0.97, 0.74 * state.cross);
        ty = mix(ty, roamY * 0.25, 0.5 * state.cross);
      } else {
        e.crossDir = 1;
      }
      if (state.roll > 0.001) {
        const a = state.rollPhase + e.person * 0.5 + (e.i % 2) * 0.25;
        tx = mix(tx, Math.cos(a) * roamX * 0.95, state.roll);
        ty = mix(ty, Math.sin(a) * roamY * 0.95, state.roll);
      }
      const gx = e.cx + tx * e.ax - ty * e.ay - e.restX;
      const gy = e.cy + tx * e.ay + ty * e.ax - e.restY;
      const k = ease(e.lag);
      e.ox += (gx - e.ox) * k;
      e.oy += (gy - e.oy) * k;
      if (Math.abs(gx - e.ox) + Math.abs(gy - e.oy) > 0.01) touch();

      if (e.blinkAt >= 0) {
        const bt = now - e.blinkAt;
        if (bt < 0) {
          e.lid = 0;
        } else if (bt < BLINK_SHUT) {
          e.lid = bt / BLINK_SHUT;
        } else if (bt < BLINK_SHUT + BLINK_HOLD) {
          e.lid = 1;
        } else if (bt < BLINK_SHUT + BLINK_HOLD + BLINK_OPEN) {
          const k = (bt - BLINK_SHUT - BLINK_HOLD) / BLINK_OPEN;
          e.lid = 1 - k * k * (3 - 2 * k);
        } else {
          e.lid = 0;
          e.blinkAt = -1;
        }
        if (e.going && bt >= BLINK_SHUT) {
          e.going = false;
          e.black = true;
          e.blackAmt = 1; // swapped behind the closed lid
        }
        touch();
      }
      if (state.debugLid !== undefined) e.lid = state.debugLid; // rondaCivic.state.debugLid = 0.5 freezes a blink
    }

    if (state.mode === 'play' && eyes.every((e) => e.black && e.blackAmt >= 1)) beginEnding();

    if (state.mode === 'fading') {
      const k = clamp((now - state.fadeStart) / FADE_MS, 0, 1);
      state.fade = k * k * (3 - 2 * k);
      if (!reducedMotion && t - state.jitterAt > 34) {
        state.jitterAt = t;
        const amp = 0.5 + 2.2 * k;
        state.jx = (Math.random() * 2 - 1) * amp;
        state.jy = (Math.random() * 2 - 1) * amp;
        state.jr = (Math.random() * 2 - 1) * 0.0022 * (0.3 + k);
      }
    }

    draw();
    if (state.mode === 'fading' && state.fade >= 1) state.mode = 'show'; // nothing left to draw
  }

  function draw() {
    const d = view.dpr;
    const rot = state.rot + state.jr;
    gl.uniform2f(uni.uRes, canvas.width, canvas.height);
    gl.uniform2f(uni.uCenter, (view.w / 2 + state.jx) * d, (view.h / 2 + state.jy) * d);
    gl.uniform2f(uni.uFocus, view.fx, view.fy);
    gl.uniform1f(uni.uInvScale, 1 / (view.scale * d));
    gl.uniform2f(uni.uRot, Math.cos(rot), Math.sin(rot));
    gl.uniform1f(uni.uFade, state.fade);
    for (const e of eyes) {
      const i = e.i;
      const p = eyes[e.partner];
      const near = Math.hypot(p.dx - e.dx, p.dy - e.dy) / 2;
      const flat = Math.min(FLAT * e.a * e.grow, near - 4);
      fSrc[i * 2] = e.cx;
      fSrc[i * 2 + 1] = e.cy;
      fDst[i * 2] = e.dx;
      fDst[i * 2 + 1] = e.dy;
      fDir[i * 2] = e.dirX;
      fDir[i * 2 + 1] = e.dirY;
      fLens[i * 4] = 1 / e.grow;
      fLens[i * 4 + 1] = flat;
      fLens[i * 4 + 2] = near;
      fLens[i * 4 + 3] = near * 1.8;
      fIris[i * 4] = e.restX + e.ox;
      fIris[i * 4 + 1] = e.restY + e.oy;
      fIris[i * 4 + 2] = e.r;
      fIris[i * 4 + 3] = e.person;
      fHole[i * 4] = e.cx;
      fHole[i * 4 + 1] = e.cy;
      fHole[i * 4 + 2] = e.a * 1.6;
      fHole[i * 4 + 3] = e.blackAmt >= 1 ? 1e4 : 0;
      fLid[i * 4] = e.ax;
      fLid[i * 4 + 1] = e.ay;
      fLid[i * 4 + 2] = e.a * 1.04;
      fLid[i * 4 + 3] = e.lid;
      fLidB[i * 2] = e.top;
      fLidB[i * 2 + 1] = e.bot;
    }
    gl.uniform2fv(uni.uSrc, fSrc);
    gl.uniform2fv(uni.uDst, fDst);
    gl.uniform2fv(uni.uDir, fDir);
    gl.uniform4fv(uni.uLens, fLens);
    gl.uniform4fv(uni.uIrisP, fIris);
    gl.uniform4fv(uni.uHole, fHole);
    gl.uniform4fv(uni.uLid, fLid);
    gl.uniform2fv(uni.uLidB, fLidB);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---------------------------------------------------------------------------
  // The ending
  // ---------------------------------------------------------------------------
  const FADE_MS = 800; // the video is short, so it has to arrive quickly
  const BEAT_MS = 350; // a beat with all six eyes dark before anything moves

  function beginEnding() {
    state.mode = 'fading';
    state.fadeStart = performance.now() + BEAT_MS;
    canvas.classList.remove('over-eye');
    setTimeout(runShow, BEAT_MS);
  }

  function playClip() {
    return new Promise((resolve) => {
      let done = false;
      let timer = 0;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clip.removeEventListener('ended', finish);
        clip.removeEventListener('error', finish);
        resolve();
      };
      clip.addEventListener('ended', finish);
      clip.addEventListener('error', finish);
      clip.loop = false;
      clip.muted = true;
      try {
        clip.currentTime = 0;
      } catch (err) { /* not seekable yet */ }
      const length = isFinite(clip.duration) && clip.duration > 0 ? clip.duration * 1000 : 2000;
      timer = setTimeout(finish, length + 4000);
      const p = clip.play();
      if (p && p.catch) p.catch(finish);
    });
  }

  // The video starts steady and shakes harder and harder until the flash cuts it off.
  function shudderClip() {
    if (reducedMotion) return;
    let last = 0;
    const step = (t) => {
      if (!clip.classList.contains('on')) return;
      requestAnimationFrame(step);
      if (t - last < 30) return;
      last = t;
      const length = clip.duration;
      const k = isFinite(length) && length > 0 ? clamp(clip.currentTime / length, 0, 1) : 0;
      const amp = k * k;
      const reach = Math.min(view.w, view.h) * 0.045 * amp;
      const x = (Math.random() * 2 - 1) * reach;
      const y = (Math.random() * 2 - 1) * reach;
      const turn = (Math.random() * 2 - 1) * 2.2 * amp;
      // grows a little as it shakes so its edges never show
      clip.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${turn.toFixed(2)}deg) scale(${(1 + 0.16 * amp).toFixed(3)})`;
    };
    requestAnimationFrame(step);
  }

  async function runShow() {
    // The photo shudders out while the video comes up through it.
    state.fadeStart = performance.now();
    clip.style.transition = reducedMotion ? 'none' : `opacity ${FADE_MS}ms ease-in-out`;
    clip.classList.add('on');
    shudderClip();
    await playClip();
    state.mode = 'show';

    // the flash
    if (!flash.complete || !flash.naturalWidth) {
      await Promise.race([new Promise((r) => { flash.onload = r; flash.onerror = r; }), sleep(1500)]);
    }
    white.style.transition = 'none';
    white.style.opacity = reducedMotion ? '0' : '1';
    flash.classList.add('on');
    clip.style.transition = 'none';
    clip.classList.remove('on');
    clip.style.transform = '';
    clip.pause();
    await sleep(45);
    white.style.transition = 'opacity 0.18s ease-out';
    white.style.opacity = '0';
    await sleep(reducedMotion ? 900 : 400);
    // hard cut: the photo turns into its own photocopy
    end.hidden = false;
    void end.offsetWidth;
    end.classList.add('on');
    flash.classList.remove('on');
    state.mode = 'end';
  }

  // For poking at it from the console.
  window.rondaCivic = {
    eyes: () => eyes.map((e) => {
      const [x, y] = toScreen(e.dx, e.dy);
      return { id: info.eyes[e.i].id, x, y, black: e.black, look: [e.ox, e.oy], r: e.r, grow: e.grow };
    }),
    state,
    gesture,
  };

  start().catch((err) => {
    console.error(err);
    if (state.mode !== 'loading') return; // something is already on screen; leave it
    // No WebGL or a failed download: show the photo as it is.
    const img = new Image();
    img.className = 'fallback';
    img.alt = canvas.getAttribute('aria-label') || '';
    img.src = 'assets/poster.jpg';
    document.body.appendChild(img);
    canvas.remove();
  });
})();
