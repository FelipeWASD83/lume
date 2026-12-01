// Lume's page. Lume.exe sends "media" (what is playing), "art" (the cover), "audio" (64 spectrum bands, ~60 a
// second), "history", "about" (version and settings) and the update answers. Everything on screen comes from them.
// Without Lume.exe (browser preview) or with ?demo=..., demo.js feeds made-up data instead.

import { T, setLanguage, applyStaticText } from './i18n.js';
import { clamp, css, lift, extractPalette, makeCover, NEUTRAL, thumbnail } from './color.js';
import { createLight } from './light.js';
import { createSpectrum } from './spectrum.js';
import { createPanels, DEFAULT_SETTINGS } from './panels.js';
import { createDemo } from './demo.js';

const host = window.chrome && window.chrome.webview;
const params = new URLSearchParams(location.search);
const demoVariant = params.get('demo') || (host ? null : '1');

const $ = (id) => document.getElementById(id);
const body = document.body;
const el = {
  sourceIcon: $('source-icon'), sourceName: $('source-name'),
  artArea: $('art-area'), artBox: $('art-box'), art: $('art'), artAppIcon: $('art-app-icon'),
  glow: $('glow'), meta: $('meta'), title: $('title'), artist: $('artist'),
  progress: $('progress'), track: $('track'), fill: $('track-fill'), knob: $('track-knob'),
  timeNow: $('time-now'), timeTotal: $('time-total'),
  prev: $('btn-prev'), play: $('btn-play'), next: $('btn-next'),
};
const artImages = [...document.querySelectorAll('.art-image')];

function post(message) {
  if (demo) { if (message.type === 'cmd') demo.command(message.name, message.value); return; }
  if (host) host.postMessage(message);
}

applyStaticText();

// ---------------------------------------------------------------- settings

let settings = { ...DEFAULT_SETTINGS };
const systemReduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let reduced = systemReduced;

function applySettings() {
  const languageChanged = setLanguage(settings.language);
  reduced = systemReduced || settings.motion === 'reduced';
  body.classList.toggle('is-reduced', reduced);
  light.setStyle(settings.lightStyle);
  light.setIntensity(settings.lightIntensity);
  light.setReduced(reduced);
  spectrum.setStyle(settings.spectrum);
  body.classList.toggle('no-spectrum', settings.spectrum === 'off');
  if (languageChanged) renderMediaText(false);
  layout();
}

/** Changes some settings, applies them and (unless `quiet`, used while a slider moves) saves them in Lume.exe. */
function setSettings(partial, { quiet = false } = {}) {
  settings = { ...settings, ...partial };
  applySettings();
  if (!quiet) {
    post({ type: 'settings', settings });
    panels.render();
  }
}

// ---------------------------------------------------------------- light, spectrum, panels

const light = createLight({ wash: $('wash'), glow: $('glow-canvas'), artBox: el.artBox });
const spectrum = createSpectrum($('spectrum'));
const panels = createPanels({
  post,
  getMedia: () => media,
  getSettings: () => settings,
  setSettings,
  openIn,
  onOpenChange: (open) => post({ type: 'overlay', open }),
});
for (const b of document.querySelectorAll('[data-panel]')) b.addEventListener('click', () => panels.open(b.dataset.panel));

let palette = NEUTRAL;

function applyPalette(p) {
  palette = p;
  const s = p === NEUTRAL ? 0 : extractSaturation(p.a);
  const accent = s < 0.12 ? [236, 234, 230] : lift(p.a, 0.66, 0.78);
  document.documentElement.style.setProperty('--accent', css(accent));
  spectrum.setColors(p);
}

function extractSaturation([r, g, b]) {
  const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255, l = (max + min) / 2;
  return max === min ? 0 : (max - min) / (l > 0.5 ? 2 - max - min : max + min);
}

// ---------------------------------------------------------------- layout

let uiScale = 1;
let aspect = 1;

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
  spectrum.resize(uiScale);
  requestAnimationFrame(() => light.measureCover());
}

new ResizeObserver(() => layout()).observe(document.documentElement);

// ---------------------------------------------------------------- cover and its change animation

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

let artIndex = 0;
let artToken = 0;
let artShownSrc = null;
let currentArtImage = null;
let swipe = 0;          // -1 after "previous", 1 after "next": the direction the new cover comes from
let swipeAt = 0;
let trackChangePending = false;

function animateArt(incoming, outgoing) {
  const dir = performance.now() - swipeAt < 4000 ? swipe : 0;
  const shift = dir * 9;
  const ease = 'cubic-bezier(0.23, 1, 0.32, 1)';
  if (reduced) {
    incoming.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease', fill: 'forwards' });
    outgoing?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: 'ease', fill: 'forwards' });
    return;
  }
  incoming.animate([
    { opacity: 0, transform: `translateX(${shift}%) scale(1.06)`, filter: 'blur(10px)' },
    { opacity: 1, transform: 'none', filter: 'blur(0)' },
  ], { duration: 620, easing: ease, fill: 'forwards' });
  outgoing?.animate([
    { opacity: 1, transform: 'none', filter: 'blur(0)' },
    { opacity: 0, transform: `translateX(${-shift}%) scale(0.94)`, filter: 'blur(6px)' },
  ], { duration: 520, easing: ease, fill: 'forwards' });
  // the frame itself gives a small bump, like a record being swapped
  el.artBox.animate([{ transform: 'scale(1)' }, { transform: 'scale(0.975)' }, { transform: 'scale(1)' }],
    { duration: 520, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' });
}

/** Shows a cover (or the empty frame with src null) and moves the light and colors to it. */
async function showArt(src, fallbackLight) {
  const token = ++artToken;
  if (src && src === artShownSrc) return;
  const isChange = trackChangePending;
  trackChangePending = false;
  if (!src) {
    artShownSrc = null;
    currentArtImage = null;
    for (const img of artImages) img.animate([{ opacity: getComputedStyle(img).opacity }, { opacity: 0 }], { duration: 300, fill: 'forwards' });
    el.art.classList.add('is-empty');
    setAspect(1);
    const p = fallbackLight ? extractPalette(fallbackLight) : NEUTRAL;
    light.setSource(null, fallbackLight ? p : null, false);
    applyPalette(p);
    return;
  }
  let img;
  try { img = await loadImage(src); } catch {
    // A cover that does not decode gets a generated one (which always decodes, so this cannot loop).
    if (token === artToken) showArt(media.kind === 'session' && media.title ? makeCover(media.title + media.artist) : null, null);
    return;
  }
  if (token !== artToken) return;
  artShownSrc = src;
  currentArtImage = img;
  const outgoing = el.art.classList.contains('is-empty') ? null : artImages[artIndex];
  artIndex = 1 - artIndex;
  const incoming = artImages[artIndex];
  incoming.src = src;
  el.art.classList.remove('is-empty');
  setAspect(img.naturalWidth / Math.max(1, img.naturalHeight));
  animateArt(incoming, outgoing);
  const p = extractPalette(img);
  light.setSource(img, p, isChange);
  applyPalette(p);
}

function setAspect(a) {
  const next = clamp(a || 1, 0.75, 16 / 9);
  if (Math.abs(next - aspect) < 0.001) return;
  aspect = next;
  layout();
}

// ---------------------------------------------------------------- media state

let media = { kind: 'idle', id: '' };
let seekOverride = null;
let lastArtMessage = null;
let textToken = 0;
let playedFor = 0;      // seconds the current track has been playing, for the history
let recordedId = null;

function formatTime(seconds) {
  seconds = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function mediaText(m) {
  if (m.kind === 'idle') return [T.idleTitle, T.idleText];
  if (m.kind === 'app') return [m.title || m.app?.name || '', T.appText];
  return [m.title || (m.loaded ? T.unknownTitle : ''), [m.artist, m.album].filter(Boolean).join(' · ')];
}

/** Puts the title and artist on screen; on a track change they slide out and the new ones slide in. */
function renderMediaText(animate) {
  const [title, artist] = mediaText(media);
  if (el.title.textContent === title && el.artist.textContent === artist) return;
  document.title = media.kind === 'idle' ? 'Lume' : `${title} · Lume`;
  const token = ++textToken;
  if (!animate || reduced || !el.title.textContent) {
    for (const a of el.meta.getAnimations()) a.cancel();
    el.title.textContent = title;
    el.artist.textContent = artist;
    return;
  }
  const out = el.meta.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-6px)' }],
    { duration: 140, easing: 'ease-in-out', fill: 'forwards' });
  out.onfinish = () => {
    if (token !== textToken) return;
    el.title.textContent = title;
    el.artist.textContent = artist;
    el.meta.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
      { duration: 340, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'forwards' });
  };
}

function onMedia(m) {
  const previousId = media.id;
  const changed = m.id !== previousId;
  media = m;
  // A seek or a pause shown ahead of time holds until the player reports a position from after it.
  if (seekOverride && (changed || (m.updatedAt || 0) >= seekOverride.wall - 250
      || performance.now() - seekOverride.at > 2500)) seekOverride = null;
  const idle = m.kind === 'idle';
  const session = m.kind === 'session';
  body.classList.toggle('is-idle', idle);
  body.classList.toggle('is-app', m.kind === 'app');
  body.classList.toggle('is-playing', !!m.playing && !idle);

  renderMediaText(changed && previousId !== '' && !idle && media.kind !== 'idle');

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

  if (changed) {
    playedFor = 0;
    trackChangePending = previousId !== '' && session;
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
  panels.mediaChanged();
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

let historyClock = Date.now();

/** A track that played for 20 s goes to the history (once), with a small copy of its cover. */
function trackHistory() {
  // wall-clock time, so a hidden or slow window still counts the seconds
  const now = Date.now(), step = Math.min(2, (now - historyClock) / 1000);
  historyClock = now;
  if (media.kind !== 'session' || !media.playing || !media.title || recordedId === media.id) return;
  playedFor += step;
  if (playedFor < 20) return;
  recordedId = media.id;
  if (!settings.history) return;
  post({
    type: 'history-add',
    item: {
      title: media.title, artist: media.artist || '', album: media.album || '', app: media.app?.name || '',
      service: media.embedded || null, at: Date.now(), cover: currentArtImage ? thumbnail(currentArtImage) : null,
    },
  });
  if (panels.current === 'history') post({ type: 'history-get' });
}

// ---------------------------------------------------------------- frame loop

const frameTimes = [];
let frameCount = 0, frameSecond = performance.now(), lastFrame = performance.now();
let view = 'now';

function frame(now) {
  // whatever goes wrong in one frame, the next one still comes
  try { drawFrame(now); } catch (e) { console.error(e); }
  requestAnimationFrame(frame);
}

function drawFrame(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  frameCount++;
  if (now - frameSecond >= 1000) {
    frameTimes.push(frameCount * 1000 / (now - frameSecond));
    if (frameTimes.length > 120) frameTimes.shift();
    frameCount = 0;
    frameSecond = now;
  }

  if (demo) demo.step(now, media.kind !== 'idle' && media.playing);
  spectrum.step(dt);
  trackHistory();
  if (view === 'now') {
    spectrum.draw();
    light.frame(dt, spectrum.state.bass, media.playing ? spectrum.state.energy : 0);
    // The cover's own glow breathes with the bass and grows with the overall energy.
    const playing = media.kind !== 'idle' && media.playing;
    const pulse = reduced ? 1 : 1 + 0.075 * spectrum.state.bass;
    const level = playing ? 0.6 + 0.4 * Math.min(1, spectrum.state.energy * 1.3) : 0.55;
    el.glow.style.setProperty('--pulse', pulse.toFixed(4));
    el.glow.style.setProperty('--glow-level', level.toFixed(3));
  }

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
  if (name === 'next' || name === 'prev') { swipe = name === 'next' ? 1 : -1; swipeAt = performance.now(); }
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
  if (e.target.closest && e.target.closest('button, input, [role="slider"]') && e.key === ' ') return;
  if (e.target.closest && e.target.closest('input')) return;
  if (e.key === ' ' && !el.play.disabled) { e.preventDefault(); el.play.click(); }
  if (e.ctrlKey && e.key === 'ArrowRight' && !el.next.disabled) { e.preventDefault(); command('next'); }
  if (e.ctrlKey && e.key === 'ArrowLeft' && !el.prev.disabled) { e.preventDefault(); command('prev'); }
});

// ---------------------------------------------------------------- views (now playing and the library tabs)

function setView(name, tell = true) {
  view = name;
  body.classList.toggle('is-library', name !== 'now');
  for (const tab of document.querySelectorAll('.tab')) tab.classList.toggle('is-active', tab.dataset.view === name);
  if (name !== 'now' && panels.current && panels.current !== 'settings') panels.close();
  if (tell) post({ type: 'view', name });
  if (name === 'now') layout();
}

/** Opens a library tab on a search (from the history) or on a given page of the service. */
function openIn(service, query, url) {
  const target = url || (service === 'spotify'
    ? `https://open.spotify.com/search/${encodeURIComponent(query || '')}`
    : `https://music.apple.com/search?term=${encodeURIComponent(query || '')}`);
  panels.close();
  setView(service, false);
  post({ type: 'open-in', service, url: target });
}

for (const tab of document.querySelectorAll('.tab')) {
  tab.addEventListener('click', () => { if (tab.dataset.view !== view) setView(tab.dataset.view); });
}

// ---------------------------------------------------------------- messages

function onMessage(m) {
  switch (m && m.type) {
    case 'media': onMedia(m); break;
    case 'art': onArt(m); break;
    case 'audio': spectrum.setBands(m.b); break;
    case 'update': panels.onUpdate(m); break;
    case 'update-status': panels.onUpdateStatus(m); break;
    case 'history': panels.setHistory(m.items); break;
    case 'view': setView(m.name, false); break;
    case 'about':
      panels.setVersion(m.version);
      if (m.settings) { settings = { ...DEFAULT_SETTINGS, ...m.settings }; applySettings(); panels.render(); }
      if (m.updateFailed) panels.showUpdateFailed();
      break;
  }
}

if (host) host.addEventListener('message', (e) => onMessage(e.data));

// ---------------------------------------------------------------- start

const demo = demoVariant ? createDemo(demoVariant, { onMessage }) : null;
applyPalette(NEUTRAL);
applySettings();
onMedia(media);
layout();
requestAnimationFrame(frame);
if (demo) demo.begin();
if (host) host.postMessage({ type: 'ready' });
document.fonts?.ready.then(layout);
const panelParam = params.get('panel') || (demoVariant && demoVariant.startsWith('panel-') ? demoVariant.slice(6) : null);
if (panelParam) setTimeout(() => panels.open(panelParam), 600);
