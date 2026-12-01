// Demo mode: when the page runs without Lume.exe behind it (browser preview) or with ?demo=..., it feeds itself
// made-up tracks, covers, queue, history and sound. Variants: 1 (default), wide, app, idle, change (switches track
// after 1.6 s, to catch the track-change animation in a screenshot).

import { makeCover } from './color.js';
import { BANDS } from './spectrum.js';

function cover(kind) {
  const wide = kind === 'wide';
  const w = wide ? 640 : 512, h = wide ? 360 : 512;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const skies = {
    square: ['#2b1840', '#d8476a', '#f6a052'],
    wide: ['#14324f', '#2f7d8c', '#e9c27a'],
    second: ['#0f2a2a', '#1f8f7a', '#c6f0a0'],
  }[kind];
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, skies[0]);
  sky.addColorStop(0.55, skies[1]);
  sky.addColorStop(1, skies[2]);
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(255, 232, 186, 0.95)';
  g.beginPath();
  g.arc(w * (kind === 'second' ? 0.35 : 0.62), h * 0.56, Math.min(w, h) * 0.16, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(16, 10, 30, 0.85)';
  g.beginPath();
  g.moveTo(0, h);
  for (let x = 0; x <= w; x += 8) g.lineTo(x, h * 0.74 - Math.sin(x / w * 7) * h * 0.05 - Math.sin(x / w * 19) * h * 0.02);
  g.lineTo(w, h);
  g.fill();
  return c.toDataURL('image/png');
}

const TRACKS = [
  { title: 'Noite em Claro', artist: 'Duna Azul', album: 'Maré Baixa', duration: 214, kind: 'square' },
  { title: 'Água Parada', artist: 'Duna Azul', album: 'Maré Baixa', duration: 187, kind: 'second' },
  { title: 'Vento Norte', artist: 'Duna Azul', album: 'Maré Baixa', duration: 241, kind: 'square' },
];

export function createDemo(variant, { onMessage }) {
  const start = performance.now();
  let index = 0;
  let playing = true;
  const covers = {};
  const coverFor = (kind) => (covers[kind] ??= cover(kind));

  function sendTrack(position = 61) {
    const wide = variant === 'wide';
    const t = TRACKS[index];
    const id = 'demo:' + index;
    onMessage({
      type: 'media', kind: 'session', id, loaded: true,
      title: wide ? 'Lo-fi para estudar, 3 horas sem anúncio' : t.title,
      artist: wide ? 'Canal Horizonte' : t.artist, album: wide ? '' : t.album,
      app: { name: wide ? 'Brave' : 'Apple Music', icon: null, process: wide ? 'brave' : 'AppleMusic' },
      playing, position, duration: wide ? 10800 : t.duration, updatedAt: Date.now(), rate: 1,
      canPlayPause: true, canNext: true, canPrev: true, canSeek: true,
      embedded: wide ? null : 'apple',
      queue: wide ? null : TRACKS.map((q, i) => ({ index: i, title: q.title, artist: q.artist, art: coverFor(q.kind), current: i === index })),
    });
    onMessage({ type: 'art', id, src: coverFor(wide ? 'wide' : t.kind) });
  }

  function begin() {
    onMessage({ type: 'about', version: 'demo' });
    onMessage({
      type: 'history', items: TRACKS.map((t, i) => ({
        title: t.title, artist: t.artist, album: t.album, app: 'Apple Music', service: 'apple',
        at: Date.now() - (i + 1) * 3600_000 * (i === 2 ? 20 : 1), cover: null,
      })),
    });
    if (variant === 'idle') { onMessage({ type: 'media', kind: 'idle', id: 'idle' }); return; }
    if (variant === 'app') {
      onMessage({ type: 'media', kind: 'app', id: 'app:demo', title: 'Discord', app: { name: 'Discord', icon: makeCover('icon', 32, 32), process: 'Discord' }, playing: true });
      return;
    }
    sendTrack();
    if (variant === 'change') setTimeout(() => { index = 1; sendTrack(0); }, 1600);
  }

  function bands(now) {
    const t = (now - start) / 1000;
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
    return b;
  }

  return {
    begin,
    step(now, isPlaying) { if (isPlaying) onMessage({ type: 'audio', b: bands(now), l: 0.2 }); },
    command(name, value) {
      if (variant === 'idle' || variant === 'app') return;
      if (name === 'toggle') playing = !playing;
      if (name === 'next') { index = (index + 1) % TRACKS.length; sendTrack(0); }
      if (name === 'prev') { index = (index + TRACKS.length - 1) % TRACKS.length; sendTrack(0); }
      if (name === 'queue') { index = value; sendTrack(0); }
    },
  };
}
