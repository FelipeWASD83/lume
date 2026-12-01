// The spectrum: smooths the 64 bands Lume.exe sends (~60 a second) and draws them as bars or as a wave, in the
// cover's colors. It also hands the light a smoothed bass and overall energy.

import { clamp, css, lift, NEUTRAL } from './color.js';

export const BANDS = 64;
const USED = 58; // the last few bands (above ~13 kHz) barely move

export function createSpectrum(canvas) {
  const ctx = canvas.getContext('2d');
  const target = new Float32Array(BANDS);
  const shown = new Float32Array(BANDS);
  let audioAt = 0, peakNorm = 0.6, norm = 0.6;
  let W = 0, H = 0, scale = 1;
  let style = 'bars';
  let colorA = lift(NEUTRAL.a, 0.6), colorB = lift(NEUTRAL.b, 0.6);
  const state = { bass: 0, energy: 0 };

  function resize(uiScale) {
    scale = uiScale;
    const r = canvas.getBoundingClientRect();
    const dpr = devicePixelRatio || 1;
    W = r.width; H = r.height;
    canvas.width = Math.max(1, Math.round(W * dpr));
    canvas.height = Math.max(1, Math.round(H * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function setBands(b) {
    for (let i = 0; i < BANDS && i < b.length; i++) target[i] = b[i];
    audioAt = performance.now();
  }

  function step(dt) {
    const fresh = performance.now() - audioAt < 250;
    let framePeak = 0;
    const rise = 1 - Math.exp(-dt * 34), fall = 1 - Math.exp(-dt * 10);
    for (let i = 0; i < BANDS; i++) {
      const t = fresh ? target[i] : 0;
      shown[i] += (t - shown[i]) * (t > shown[i] ? rise : fall);
      if (i < USED && shown[i] > framePeak) framePeak = shown[i];
    }
    // Slow automatic gain: quiet songs still fill the bars, loud ones do not stick to the top.
    peakNorm = Math.max(framePeak, peakNorm * Math.exp(-dt / 6));
    norm = Math.max(0.42, peakNorm);
    let bass = 0, all = 0;
    for (let i = 0; i < 7; i++) bass += shown[i];
    for (let i = 0; i < USED; i++) all += shown[i];
    bass = clamp(bass / 7 / norm, 0, 1.2);
    all = clamp(all / USED / norm, 0, 1.2);
    state.bass += (bass - state.bass) * (1 - Math.exp(-dt * (bass > state.bass ? 18 : 5)));
    state.energy += (all - state.energy) * (1 - Math.exp(-dt * 4));
  }

  const value = (f) => {
    const x = f * (USED - 1), k = Math.floor(x), t = x - k;
    return Math.min(1, (shown[k] * (1 - t) + shown[Math.min(USED - 1, k + 1)] * t) / norm);
  };
  const colorAt = (t) => [colorA[0] + (colorB[0] - colorA[0]) * t, colorA[1] + (colorB[1] - colorA[1]) * t, colorA[2] + (colorB[2] - colorA[2]) * t];

  function drawBars() {
    const count = clamp(Math.round(W / (10 * scale)), 24, 96);
    const gap = Math.max(2, (W / count) * 0.38);
    const bw = W / count - gap;
    if (bw <= 0.5) return;
    const base = H * 0.76;
    for (let i = 0; i < count; i++) {
      const f = i / (count - 1);
      const h = Math.max(bw, value(f) * (base - 2));
      const x = i * (W / count) + gap / 2;
      const color = colorAt(f);
      ctx.fillStyle = css(color, 0.92);
      ctx.beginPath();
      ctx.roundRect(x, base - h, bw, h, bw / 2);
      ctx.fill();
      // a short reflection under the line, like light on a glossy floor
      const rh = Math.max(0, h * 0.32 - 1);
      if (rh > 1) {
        ctx.fillStyle = css(color, 0.14);
        ctx.beginPath();
        ctx.roundRect(x, base + 3, bw, Math.min(rh, H - base - 3), bw / 2);
        ctx.fill();
      }
    }
  }

  function drawWave() {
    // a mirrored ribbon: the spectrum above the middle line and its reflection below
    const mid = H * 0.5, amp = H * 0.48, n = 64;
    const lifted = (f) => Math.min(1, Math.pow(value(f), 0.75) * 1.25);
    const grad = ctx.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, css(colorA, 0.9));
    grad.addColorStop(1, css(colorB, 0.9));
    ctx.beginPath();
    ctx.moveTo(0, mid);
    for (let i = 0; i <= n; i++) {
      const f = i / n;
      ctx.lineTo(f * W, mid - Math.max(0.02, lifted(f)) * amp);
    }
    for (let i = n; i >= 0; i--) {
      const f = i / n;
      ctx.lineTo(f * W, mid + Math.max(0.02, lifted(f)) * amp * 0.55);
    }
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.globalAlpha = 0.35;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    for (let i = 0; i <= n; i++) {
      const f = i / n, y = mid - Math.max(0.02, lifted(f)) * amp;
      if (i === 0) ctx.moveTo(0, y); else ctx.lineTo(f * W, y);
    }
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2 * scale;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    if (W < 10 || style === 'off') return;
    if (style === 'wave') drawWave(); else drawBars();
  }

  return {
    resize, setBands, step, draw, state,
    setStyle(s) { style = s; canvas.hidden = s === 'off'; },
    setColors(p) { colorA = lift(p.a, 0.6); colorB = lift(p.b, 0.6); },
  };
}
