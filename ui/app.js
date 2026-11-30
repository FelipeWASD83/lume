'use strict';

// Lume's page. The window (Lume.exe) sends three kinds of messages: "media" (what is playing), "art" (the cover)
// and "audio" (64 spectrum bands, about 60 a second). Everything on screen is drawn from those.
// Opened with ?demo=1 (or demo=wide, demo=app, demo=idle) it feeds itself fake data, for screenshots and previews.

const host = window.chrome && window.chrome.webview;
const params = new URLSearchParams(location.search);
const demo = params.get('demo') || (host ? null : '1');

const STRINGS = {
  pt: {
    tabNow: 'Tocando',
    idleTitle: 'Nada tocando',
    idleText: 'Toque algo em qualquer app e aparece aqui.',
    appText: 'Tocando agora, sem informações da faixa',
    unknownTitle: 'Sem título',
    menu: 'Menu', minimize: 'Minimizar', close: 'Fechar', position: 'Posição na faixa',
    previous: 'Anterior', next: 'Próxima', play: 'Tocar ou pausar',
    hint: 'Mostra o que qualquer app está tocando no PC. As abas Spotify e Apple Music abrem os players oficiais com o teu login. Espaço pausa, Ctrl + setas troca de faixa.',
    checkUpdate: 'Procurar atualização',
    checking: 'Procurando...',
    upToDate: 'Você já está na versão mais nova.',
    available: (v) => `A versão ${v} está disponível.`,
    install: (v) => `Instalar a ${v}`,
    downloading: 'Baixando e conferindo o pacote...',
    restarting: 'Pronto. O Lume vai fechar e abrir de novo.',
    updateFailed: 'A versão nova não abriu, então o Lume voltou para a anterior.',
    errors: {
      'no-repo': 'Esta cópia não sabe de onde atualizar.',
      'no-release': 'Ainda não tem nenhuma versão publicada no GitHub.',
      'http': 'O GitHub não respondeu direito. Tente de novo mais tarde.',
      'offline': 'Sem conexão com o GitHub.',
      'no-zip': 'A versão publicada não tem o pacote do app.',
      'no-sha': 'O GitHub não informou o SHA-256 do pacote, então não instalo.',
      'bad-sha': 'O pacote baixado não confere com o SHA-256. Tente de novo.',
      'bad-zip': 'O pacote baixado está incompleto.',
      'dev': 'Esta é a cópia de desenvolvimento: atualize pelo git e rode o tools\\install.ps1.',
      'up-to-date': 'Você já está na versão mais nova.',
    },
  },
  en: {
    tabNow: 'Now playing',
    idleTitle: 'Nothing playing',
    idleText: 'Play something in any app and it shows up here.',
    appText: 'Playing now, no track details',
    unknownTitle: 'Untitled',
    menu: 'Menu', minimize: 'Minimize', close: 'Close', position: 'Track position',
    previous: 'Previous', next: 'Next', play: 'Play or pause',
    hint: 'Shows what any app is playing on this PC. The Spotify and Apple Music tabs open the official players with your login. Space pauses, Ctrl + arrows skip tracks.',
    checkUpdate: 'Check for updates',
    checking: 'Checking...',
    upToDate: 'You are on the latest version.',
    available: (v) => `Version ${v} is available.`,
    install: (v) => `Install ${v}`,
    downloading: 'Downloading and verifying the package...',
    restarting: 'Done. Lume will close and open again.',
    updateFailed: 'The new version did not start, so Lume went back to the previous one.',
    errors: {
      'no-repo': 'This copy does not know where to update from.',
      'no-release': 'No version has been published on GitHub yet.',
      'http': 'GitHub did not answer properly. Try again later.',
      'offline': 'No connection to GitHub.',
      'no-zip': 'The published version has no app package.',
      'no-sha': 'GitHub did not give the package SHA-256, so it will not be installed.',
      'bad-sha': 'The downloaded package does not match its SHA-256. Try again.',
      'bad-zip': 'The downloaded package is incomplete.',
      'dev': 'This is the development copy: update with git and run tools\\install.ps1.',
      'up-to-date': 'You are on the latest version.',
    },
  },
};
const T = (navigator.language || 'en').toLowerCase().startsWith('pt') ? STRINGS.pt : STRINGS.en;
document.documentElement.lang = T === STRINGS.pt ? 'pt-BR' : 'en';

const $ = (id) => document.getElementById(id);
const body = document.body;
const el = {
  sourceIcon: $('source-icon'), sourceName: $('source-name'),
  artArea: $('art-area'), artBox: $('art-box'), art: $('art'), artAppIcon: $('art-app-icon'),
  glow: $('glow'), title: $('title'), artist: $('artist'), spectrum: $('spectrum'),
  progress: $('progress'), track: $('track'), fill: $('track-fill'), knob: $('track-knob'),
  timeNow: $('time-now'), timeTotal: $('time-total'),
  prev: $('btn-prev'), play: $('btn-play'), next: $('btn-next'),
  menu: $('menu'), version: $('menu-version'), update: $('btn-update'), updateStatus: $('update-status'),
};
const artImages = [...document.querySelectorAll('.art-image')];
const glowLayers = [...document.querySelectorAll('.glow-layer')];
const washLayers = [...document.querySelectorAll('.wash-layer')];

for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = T[node.dataset.i18n];
for (const node of document.querySelectorAll('[data-i18n-label]')) {
  node.setAttribute('aria-label', T[node.dataset.i18nLabel]);
  node.title = T[node.dataset.i18nLabel];
}

function post(message) {
  if (host) host.postMessage(message);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------- colors

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

/** Lifts a color so it reads on the dark room: never darker than `minL`. */
function lift([r, g, b], minL, maxL = 0.82) {
  const [h, s, l] = rgbToHsl(r, g, b);
  return hslToRgb(h, Math.min(s, 0.85), clamp(l, minL, maxL));
}

const css = ([r, g, b], a = 1) => `rgba(${r | 0}, ${g | 0}, ${b | 0}, ${a})`;
const NEUTRAL = { a: [214, 210, 204], b: [160, 168, 184] };

const sampler = document.createElement('canvas');
sampler.width = sampler.height = 40;
const samplerCtx = sampler.getContext('2d', { willReadFrequently: true });

/** Two colors that carry the picture: the strongest one, and a second one with a different hue. */
function extractPalette(source) {
  try {
    samplerCtx.clearRect(0, 0, 40, 40);
    samplerCtx.drawImage(source, 0, 0, 40, 40);
    const data = samplerCtx.getImageData(0, 0, 40, 40).data;
    const buckets = new Map();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const [, s, l] = rgbToHsl(r, g, b);
      const w = (0.12 + s) * (l < 0.08 || l > 0.94 ? 0.08 : 1);
      const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      const k = buckets.get(key) || { r: 0, g: 0, b: 0, w: 0 };
      k.r += r * w; k.g += g * w; k.b += b * w; k.w += w;
      buckets.set(key, k);
    }
    const list = [...buckets.values()].filter((k) => k.w > 0)
      .map((k) => ({ rgb: [k.r / k.w, k.g / k.w, k.b / k.w], w: k.w }))
      .sort((x, y) => y.w - x.w);
    if (!list.length) return NEUTRAL;
    const a = list[0].rgb;
    const [ha, sa] = rgbToHsl(...a);
    const second = list.find((k) => {
      const [h, s] = rgbToHsl(...k.rgb);
      const dh = Math.min(Math.abs(h - ha), 360 - Math.abs(h - ha));
      return k.w > list[0].w * 0.1 && (dh > 38 || Math.abs(s - sa) > 0.35);
    });
    const b = second ? second.rgb : hslToRgb(ha + 32, Math.max(sa, 0.3), rgbToHsl(...a)[2]);
    return { a, b };
  } catch {
    return NEUTRAL;
  }
}

let barA = lift(NEUTRAL.a, 0.6), barB = lift(NEUTRAL.b, 0.6);

function applyPalette(p) {
  const s = rgbToHsl(...p.a)[1];
  const accent = s < 0.12 ? [236, 234, 230] : lift(p.a, 0.66, 0.78);
  document.documentElement.style.setProperty('--accent', css(accent));
  barA = lift(p.a, 0.6);
  barB = lift(p.b, 0.6);
}

function barColor(t) {
  return [barA[0] + (barB[0] - barA[0]) * t, barA[1] + (barB[1] - barA[1]) * t, barA[2] + (barB[2] - barA[2]) * t];
}

// ---------------------------------------------------------------- generated covers

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** A cover for tracks that come without one: soft color fields picked from the title, so each song has its own light. */
function makeCover(seed, w = 512, h = 512) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const n = hash(seed);
  const hue = n % 360, hue2 = (hue + 40 + (n >> 9) % 80) % 360;
  const grad = g.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, `hsl(${hue} 62% 52%)`);
  grad.addColorStop(1, `hsl(${hue2} 58% 30%)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 3; i++) {
    const x = ((n >> (i * 5)) % 100) / 100 * w, y = ((n >> (i * 7 + 3)) % 100) / 100 * h;
    const r = (0.35 + i * 0.12) * Math.max(w, h);
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, `hsla(${(hue + i * 25) % 360} 80% 70% / 0.55)`);
    rg.addColorStop(1, `hsla(${(hue + i * 25) % 360} 80% 70% / 0)`);
    g.fillStyle = rg;
    g.fillRect(0, 0, w, h);
  }
  return c.toDataURL('image/png');
}

// ---------------------------------------------------------------- light and cover

let lightIndex = 0;
let artIndex = 0;
let aspect = 1;

function paintLayer(canvas, source) {
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height);
  if (source) g.drawImage(source, 0, 0, canvas.width, canvas.height);
}

/** Crossfades the ambient light to a new source (an image or canvas), or turns it off with null. */
function setLight(source) {
  lightIndex = 1 - lightIndex;
  paintLayer(glowLayers[lightIndex], source);
  paintLayer(washLayers[lightIndex], source);
  glowLayers[lightIndex].classList.toggle('is-on', !!source);
  washLayers[lightIndex].classList.toggle('is-on', !!source);
  glowLayers[1 - lightIndex].classList.remove('is-on');
  washLayers[1 - lightIndex].classList.remove('is-on');
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

let artToken = 0;
let artShownSrc = null;

/** Shows a cover (or the empty frame with src null) and moves the light and colors to it. */
async function showArt(src, fallbackLight) {
  const token = ++artToken;
  if (src && src === artShownSrc) return;
  if (!src) {
    artShownSrc = null;
    artImages.forEach((img) => img.classList.remove('is-on'));
    el.art.classList.add('is-empty');
    setAspect(1);
    if (fallbackLight) {
      setLight(fallbackLight);
      applyPalette(extractPalette(fallbackLight));
    } else {
      setLight(null);
      applyPalette(NEUTRAL);
    }
    return;
  }
  let img;
  try { img = await loadImage(src); } catch {
    // A cover that does not decode gets a generated one instead of leaving the last song's up.
    // (a generated cover always decodes, so this cannot loop)
    if (token === artToken) showArt(media.kind === 'session' && media.title ? makeCover(media.title + media.artist) : null, null);
    return;
  }
  if (token !== artToken) return;
  artShownSrc = src;
  artIndex = 1 - artIndex;
  artImages[artIndex].src = src;
  artImages[artIndex].classList.add('is-on');
  artImages[1 - artIndex].classList.remove('is-on');
  el.art.classList.remove('is-empty');
  setAspect(img.naturalWidth / Math.max(1, img.naturalHeight));
  setLight(img);
  applyPalette(extractPalette(img));
}

function setAspect(a) {
  aspect = clamp(a || 1, 0.75, 16 / 9);
  layout();
}

// ---------------------------------------------------------------- layout

let uiScale = 1;

function layout() {
  const w = innerWidth, h = innerHeight;
  const wide = w / h > 1.25 && w > 760;
  body.classList.toggle('is-wide', wide);
  const s = wide ? clamp(Math.min(w / 1180, h / 660), 1, 2.2) : clamp(Math.min(w / 440, h / 760), 1, 2.2);
  document.documentElement.style.setProperty('--s', s.toFixed(3));
  uiScale = s;
  const area = el.artArea.getBoundingClientRect();
  // Leave a margin around the cover so the light has room to spill.
  const aw = Math.max(80, area.width * (wide ? 0.92 : 0.84)), ah = Math.max(80, area.height * 0.94);
  let bw = Math.min(aw, ah * aspect);
  let bh = bw / aspect;
  if (bh > ah) { bh = ah; bw = bh * aspect; }
  el.artBox.style.width = `${Math.round(bw)}px`;
  el.artBox.style.height = `${Math.round(bh)}px`;
  sizeSpectrum();
}

const spectrumCtx = el.spectrum.getContext('2d');
let spectrumW = 0, spectrumH = 0;

function sizeSpectrum() {
  const r = el.spectrum.getBoundingClientRect();
  const dpr = devicePixelRatio || 1;
  spectrumW = r.width; spectrumH = r.height;
  el.spectrum.width = Math.max(1, Math.round(r.width * dpr));
  el.spectrum.height = Math.max(1, Math.round(r.height * dpr));
  spectrumCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

new ResizeObserver(() => layout()).observe(document.documentElement);
addEventListener('resize', layout);

// ---------------------------------------------------------------- media state

let media = { kind: 'idle', id: '' };
let mediaAt = performance.now();
let seekOverride = null;
let lastArtMessage = null;

function formatTime(seconds) {
  seconds = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function onMedia(m) {
  const previousId = media.id;
  media = m;
  mediaAt = performance.now();
  // A seek or a pause shown ahead of time holds until the player reports a position from after it.
  if (seekOverride && (m.id !== previousId || (m.updatedAt || 0) >= seekOverride.wall - 250
      || performance.now() - seekOverride.at > 2500)) seekOverride = null;
  const idle = m.kind === 'idle';
  const session = m.kind === 'session';
  body.classList.toggle('is-idle', idle);
  body.classList.toggle('is-app', m.kind === 'app');
  body.classList.toggle('is-playing', !!m.playing && !idle);

  if (idle) {
    el.title.textContent = T.idleTitle;
    el.artist.textContent = T.idleText;
  } else if (m.kind === 'app') {
    el.title.textContent = m.title || m.app?.name || '';
    el.artist.textContent = T.appText;
  } else {
    el.title.textContent = m.title || (m.loaded ? T.unknownTitle : '');
    el.artist.textContent = [m.artist, m.album].filter(Boolean).join(' · ');
  }
  document.title = idle ? 'Lume' : `${el.title.textContent} · Lume`;

  el.sourceName.textContent = m.app?.name || '';
  if (m.app?.icon) el.sourceIcon.src = m.app.icon; else el.sourceIcon.removeAttribute('src');

  el.play.disabled = !session || !m.canPlayPause;
  el.prev.disabled = !session || !m.canPrev;
  el.next.disabled = !session || !m.canNext;
  el.play.setAttribute('aria-pressed', String(!!m.playing));
  el.progress.classList.toggle('is-hidden', !session || !(m.duration > 0));
  el.track.classList.toggle('is-locked', !m.canSeek);
  el.track.setAttribute('aria-valuemax', String(Math.round(m.duration || 0)));
  el.timeTotal.textContent = formatTime(m.duration);

  if (m.id !== previousId) {
    if (m.kind === 'app') {
      el.art.classList.add('has-app-icon');
      if (m.app?.icon) {
        el.artAppIcon.src = m.app.icon;
        loadImage(m.app.icon).then((img) => { if (media.id === m.id) showArt(null, img); }).catch(() => showArt(null, null));
      } else {
        el.artAppIcon.removeAttribute('src');
        showArt(null, null);
      }
    } else {
      el.art.classList.remove('has-app-icon');
      el.artAppIcon.removeAttribute('src');
      if (idle) showArt(null, null);
      else if (lastArtMessage && lastArtMessage.id === m.id) onArt(lastArtMessage);
      else {
        // No cover came for this track yet: if none arrives soon, the previous song's must not stay up.
        setTimeout(() => {
          if (media.id === m.id && media.kind === 'session' && (!lastArtMessage || lastArtMessage.id !== m.id)) {
            showArt(m.title ? makeCover(m.title + m.artist) : null, null);
          }
        }, 1500);
      }
    }
  }
}

function onArt(a) {
  lastArtMessage = a;
  if (a.id !== media.id || media.kind !== 'session') return;
  if (a.src) showArt(a.src);
  else if (media.title) showArt(makeCover(media.title + media.artist));
  else showArt(null, null);
}

/** Where the track is right now: the last reported position plus the time since, while playing. */
function currentPosition() {
  if (media.kind !== 'session' || !(media.duration > 0)) return 0;
  if (seekOverride) {
    const p = seekOverride.value + (media.playing ? (performance.now() - seekOverride.at) / 1000 * (media.rate || 1) : 0);
    return clamp(p, 0, media.duration);
  }
  let p = media.position || 0;
  if (media.playing) p += Math.max(0, (Date.now() - (media.updatedAt || Date.now())) / 1000) * (media.rate || 1);
  return clamp(p, 0, media.duration);
}

// ---------------------------------------------------------------- spectrum

const BANDS = 64;
const USED_BANDS = 58; // the last few bands (above ~13 kHz) barely move
const target = new Float32Array(BANDS);
const shown = new Float32Array(BANDS);
let audioAt = 0;
let peakNorm = 0.6;
let bassSmooth = 0, energySmooth = 0;

function onAudio(a) {
  const b = a.b;
  for (let i = 0; i < BANDS && i < b.length; i++) target[i] = b[i];
  audioAt = performance.now();
}

function stepAudio(dt) {
  const fresh = performance.now() - audioAt < 250;
  let framePeak = 0;
  const rise = 1 - Math.exp(-dt * 34), fall = 1 - Math.exp(-dt * 10);
  for (let i = 0; i < BANDS; i++) {
    const t = fresh ? target[i] : 0;
    shown[i] += (t - shown[i]) * (t > shown[i] ? rise : fall);
    if (i < USED_BANDS && shown[i] > framePeak) framePeak = shown[i];
  }
  // Slow automatic gain: quiet songs still fill the bars, loud ones do not stick to the top.
  peakNorm = Math.max(framePeak, peakNorm * Math.exp(-dt / 6));
  const norm = Math.max(0.42, peakNorm);
  let bass = 0, all = 0;
  for (let i = 0; i < 7; i++) bass += shown[i];
  for (let i = 0; i < USED_BANDS; i++) all += shown[i];
  bass = clamp(bass / 7 / norm, 0, 1.2);
  all = clamp(all / USED_BANDS / norm, 0, 1.2);
  bassSmooth += (bass - bassSmooth) * (1 - Math.exp(-dt * (bass > bassSmooth ? 18 : 5)));
  energySmooth += (all - energySmooth) * (1 - Math.exp(-dt * 4));
  return norm;
}

function drawSpectrum(norm) {
  const g = spectrumCtx, W = spectrumW, H = spectrumH;
  g.clearRect(0, 0, W, H);
  if (W < 10) return;
  const count = clamp(Math.round(W / (10 * uiScale)), 24, 96);
  const gap = Math.max(2, (W / count) * 0.38);
  const bw = W / count - gap;
  const base = H * 0.76;
  const maxH = base - 2;
  for (let i = 0; i < count; i++) {
    // Map bars onto the (already logarithmic) bands, blending neighbours for a smooth curve.
    const f = (i / (count - 1)) * (USED_BANDS - 1);
    const k = Math.floor(f), t = f - k;
    const v = (shown[k] * (1 - t) + shown[Math.min(USED_BANDS - 1, k + 1)] * t) / norm;
    const h = Math.max(bw, Math.min(1, v) * maxH);
    const x = i * (W / count) + gap / 2;
    const color = barColor(i / (count - 1));
    g.fillStyle = css(color, 0.92);
    g.beginPath();
    g.roundRect(x, base - h, bw, h, bw / 2);
    g.fill();
    // a short reflection under the line, like light on a glossy floor
    const rh = Math.max(0, h * 0.32 - 1);
    if (rh > 1) {
      g.fillStyle = css(color, 0.14);
      g.beginPath();
      g.roundRect(x, base + 3, bw, Math.min(rh, H - base - 3), bw / 2);
      g.fill();
    }
  }
}

// ---------------------------------------------------------------- frame loop

const frameTimes = [];
let frameCount = 0, frameSecond = performance.now(), lastFrame = performance.now();
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

function frame(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  frameCount++;
  if (now - frameSecond >= 1000) {
    frameTimes.push(frameCount * 1000 / (now - frameSecond));
    if (frameTimes.length > 120) frameTimes.shift();
    frameCount = 0;
    frameSecond = now;
  }

  if (demo) stepDemo(now);
  const norm = stepAudio(dt);
  if (view === 'now') drawSpectrum(norm);

  // The light breathes with the bass and grows with the overall energy.
  const playing = media.kind !== 'idle' && media.playing;
  const pulse = reduceMotion ? 1 : 1 + 0.075 * bassSmooth;
  const level = playing ? 0.6 + 0.4 * Math.min(1, energySmooth * 1.3) : 0.55;
  el.glow.style.setProperty('--pulse', pulse.toFixed(4));
  el.glow.style.setProperty('--glow-level', level.toFixed(3));

  if (media.kind === 'session' && media.duration > 0) {
    const pos = dragValue != null ? dragValue : currentPosition();
    const pct = (pos / media.duration) * 100;
    el.fill.style.width = `${pct}%`;
    el.knob.style.left = `${pct}%`;
    const text = formatTime(pos);
    if (el.timeNow.textContent !== text) {
      el.timeNow.textContent = text;
      el.track.setAttribute('aria-valuenow', String(Math.round(pos)));
    }
  }
  requestAnimationFrame(frame);
}

/** For the automated screenshot mode: the frame rate per second, measured by the page itself. */
window.lumeStats = () => {
  const list = frameTimes.slice(1);
  const sorted = [...list].sort((a, b) => a - b);
  return {
    seconds: list.length,
    medianFps: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null,
    minFps: sorted.length ? sorted[0] : null,
    media: media.kind,
    title: el.title.textContent,
  };
};

// ---------------------------------------------------------------- controls

function command(name, value = 0) {
  if (demo) return demoCommand(name, value);
  post({ type: 'cmd', name, value });
}

el.play.addEventListener('click', () => {
  if (media.kind !== 'session') return;
  // Flip at once from where the track is now; the real state arrives a moment later and wins.
  const at = currentPosition();
  media.playing = !media.playing;
  seekOverride = { value: at, at: performance.now(), wall: Date.now() };
  body.classList.toggle('is-playing', media.playing);
  command('toggle');
});

el.prev.addEventListener('click', () => command('prev'));
el.next.addEventListener('click', () => command('next'));
$('btn-min').addEventListener('click', () => post({ type: 'window', action: 'minimize' }));
$('btn-close').addEventListener('click', () => post({ type: 'window', action: 'close' }));

let dragValue = null;

function trackValue(e) {
  const r = el.track.getBoundingClientRect();
  return clamp((e.clientX - r.left) / r.width, 0, 1) * (media.duration || 0);
}

el.track.addEventListener('pointerdown', (e) => {
  if (!media.canSeek) return;
  el.track.setPointerCapture(e.pointerId);
  el.track.classList.add('is-dragging');
  dragValue = trackValue(e);
});
el.track.addEventListener('pointermove', (e) => { if (dragValue != null) dragValue = trackValue(e); });
el.track.addEventListener('pointerup', (e) => {
  if (dragValue == null) return;
  const value = trackValue(e);
  dragValue = null;
  el.track.classList.remove('is-dragging');
  seekTo(value);
});
el.track.addEventListener('pointercancel', () => { dragValue = null; el.track.classList.remove('is-dragging'); });
el.track.addEventListener('keydown', (e) => {
  if (!media.canSeek || e.ctrlKey) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    e.stopPropagation();
    seekTo(clamp(currentPosition() + (e.key === 'ArrowLeft' ? -5 : 5), 0, media.duration));
  }
});

function seekTo(value) {
  seekOverride = { value, at: performance.now(), wall: Date.now() };
  command('seek', value);
}

addEventListener('keydown', (e) => {
  if (e.target.closest && e.target.closest('button, [role="slider"]') && e.key === ' ') return;
  if (e.key === ' ' && !el.play.disabled) { e.preventDefault(); el.play.click(); }
  if (e.ctrlKey && e.key === 'ArrowRight' && !el.next.disabled) { e.preventDefault(); command('next'); }
  if (e.ctrlKey && e.key === 'ArrowLeft' && !el.prev.disabled) { e.preventDefault(); command('prev'); }
});

// ---------------------------------------------------------------- views (now playing and the library tabs)

let view = 'now';

function setView(name, tell = true) {
  view = name;
  body.classList.toggle('is-library', name !== 'now');
  for (const tab of document.querySelectorAll('.tab')) tab.classList.toggle('is-active', tab.dataset.view === name);
  if (tell) post({ type: 'view', name });
  if (name === 'now') layout();
}

// The library tabs are native windows over the page: while the menu is open they step aside, or it would hide behind.
el.menu.addEventListener('toggle', (e) => post({ type: 'overlay', open: e.newState === 'open' }));

for (const tab of document.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => { if (tab.dataset.view !== view) setView(tab.dataset.view); });
}

// ---------------------------------------------------------------- menu and updates

let pendingVersion = null;

el.update.addEventListener('click', () => {
  if (pendingVersion) {
    el.update.disabled = true;
    el.updateStatus.textContent = T.downloading;
    post({ type: 'update-install' });
    return;
  }
  el.update.disabled = true;
  el.updateStatus.textContent = T.checking;
  post({ type: 'update-check' });
});

function onUpdate(u) {
  el.update.disabled = false;
  if (u.error) { el.updateStatus.textContent = T.errors[u.error] || T.errors.offline; return; }
  if (u.newer) {
    pendingVersion = u.latest;
    el.updateStatus.textContent = T.available(u.latest);
    el.update.textContent = T.install(u.latest);
    el.update.classList.add('is-primary');
  } else {
    el.updateStatus.textContent = T.upToDate;
  }
}

function onUpdateStatus(u) {
  if (u.step === 'downloading') el.updateStatus.textContent = T.downloading;
  else if (u.step === 'restarting') el.updateStatus.textContent = T.restarting;
  else if (u.step === 'failed') {
    el.update.disabled = false;
    el.updateStatus.textContent = T.errors[u.error] || T.errors.offline;
  }
}

function onAbout(a) {
  el.version.textContent = a.version;
  if (a.updateFailed) {
    el.updateStatus.textContent = T.updateFailed;
    el.menu.showPopover();
  }
}

// ---------------------------------------------------------------- messages

function onMessage(m) {
  switch (m && m.type) {
    case 'media': onMedia(m); break;
    case 'art': onArt(m); break;
    case 'audio': onAudio(m); break;
    case 'update': onUpdate(m); break;
    case 'update-status': onUpdateStatus(m); break;
    case 'about': onAbout(m); break;
    case 'view': setView(m.name, false); break;
  }
}

if (host) host.addEventListener('message', (e) => onMessage(e.data));

// ---------------------------------------------------------------- demo mode (no Lume.exe behind the page)

let demoStart = 0;

function demoCover(kind) {
  const w = kind === 'wide' ? 640 : 512, h = kind === 'wide' ? 360 : 512;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, kind === 'wide' ? '#14324f' : '#2b1840');
  sky.addColorStop(0.55, kind === 'wide' ? '#2f7d8c' : '#d8476a');
  sky.addColorStop(1, kind === 'wide' ? '#e9c27a' : '#f6a052');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  g.fillStyle = kind === 'wide' ? 'rgba(255, 238, 200, 0.95)' : 'rgba(255, 226, 170, 0.95)';
  g.beginPath();
  g.arc(w * 0.62, h * 0.56, Math.min(w, h) * 0.16, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(16, 10, 30, 0.85)';
  g.beginPath();
  g.moveTo(0, h);
  for (let x = 0; x <= w; x += 8) g.lineTo(x, h * 0.74 - Math.sin(x / w * 7) * h * 0.05 - Math.sin(x / w * 19) * h * 0.02);
  g.lineTo(w, h);
  g.fill();
  return c.toDataURL('image/png');
}

function startDemo() {
  demoStart = performance.now();
  onAbout({ version: 'demo' });
  if (demo === 'idle') { onMedia({ type: 'media', kind: 'idle', id: 'idle' }); return; }
  if (demo === 'app') {
    const icon = makeCover('icon', 32, 32);
    onMedia({ type: 'media', kind: 'app', id: 'app:demo', title: 'Discord', app: { name: 'Discord', icon }, playing: true });
    return;
  }
  const wide = demo === 'wide';
  const m = {
    type: 'media', kind: 'session', id: 'demo', loaded: true,
    title: wide ? 'Lo-fi para estudar, 3 horas sem anúncio' : 'Noite em Claro',
    artist: wide ? 'Canal Horizonte' : 'Duna Azul', album: wide ? '' : 'Maré Baixa',
    app: { name: wide ? 'Brave' : 'Spotify', icon: null },
    playing: true, position: 61, duration: wide ? 10800 : 214, updatedAt: Date.now(), rate: 1,
    canPlayPause: true, canNext: true, canPrev: true, canSeek: true,
  };
  onMedia(m);
  onArt({ type: 'art', id: 'demo', src: demoCover(wide ? 'wide' : 'square') });
}

function stepDemo(now) {
  if (media.kind === 'idle' || !media.playing) return;
  const t = (now - demoStart) / 1000;
  const beat = t * 2.05;
  const kick = Math.exp(-(beat % 1) * 7);
  const hat = Math.exp(-((beat * 2 + 0.5) % 1) * 14);
  const b = [];
  for (let i = 0; i < BANDS; i++) {
    const x = i / BANDS;
    let v = 0.42 * Math.exp(-x * 2.2) + 0.14;
    v += kick * 0.75 * Math.exp(-x * 16);
    v += hat * 0.3 * Math.exp(-((x - 0.78) ** 2) * 60);
    v += 0.22 * Math.max(0, Math.sin(t * 1.7 + i * 0.35)) * Math.exp(-((x - 0.35) ** 2) * 9);
    v *= 0.85 + 0.15 * Math.sin(t * 9 + i * 1.7);
    b.push(Math.max(0, v));
  }
  onAudio({ b, l: 0.2 });
}

function demoCommand() {
  // The demo keeps the optimistic state the buttons already set.
}

// ---------------------------------------------------------------- start

applyPalette(NEUTRAL);
onMedia(media);
layout();
requestAnimationFrame(frame);
if (demo) startDemo();
post({ type: 'ready' });
document.fonts?.ready.then(layout);
