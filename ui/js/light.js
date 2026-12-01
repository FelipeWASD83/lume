// The ambient light. Two canvases, both drawn small and stretched by the browser (soft by nature, cheap to draw):
//  - the wash fills the window: a faint copy of the cover plus colored light that moves ("drift": colors wander
//    around, "orbit": they circle the cover, "cover": only the cover, like YouTube's ambient mode);
//  - the glow sits right behind the cover: the cover itself, blurred, breathing with the bass.
// On every track change the new colors spin around the cover for a moment, whatever the style.

import { clamp, mix, css, NEUTRAL } from './color.js';

const BURST_SECONDS = 2.8;
const FADE_SECONDS = 1.4;

export function createLight({ wash, glow, artBox }) {
  const washCtx = wash.getContext('2d');
  const glowCtx = glow.getContext('2d');
  let style = 'drift';
  let intensity = 1;
  let reduced = false;

  let cover = null, previousCover = null;
  let palette = NEUTRAL, previousPalette = NEUTRAL;
  let changeAt = -1e9;     // when the cover or colors last changed (seconds)
  let burstAt = -1e9;      // when the last track change happened
  let presence = 0;        // fades the whole light in and out (nothing playing = dark room)
  let wantPresence = 0;
  let clock = 0;           // the light's own time: runs a little faster with louder music
  let coverRect = { x: 0.5, y: 0.4, size: 0.4 };

  function sizeWash() {
    const w = 192;
    const h = Math.max(48, Math.round(w * innerHeight / Math.max(1, innerWidth)));
    if (wash.width !== w || wash.height !== h) { wash.width = w; wash.height = h; }
  }

  /** Where the cover sits, as fractions of the window (for the orbit and the burst). */
  function measureCover() {
    const r = artBox.getBoundingClientRect();
    if (r.width < 2) return;
    const vw = Math.max(1, innerWidth), vh = Math.max(1, innerHeight);
    coverRect = {
      x: (r.left + r.width / 2) / vw,
      y: (r.top + r.height / 2) / vh,
      size: Math.max(r.width, r.height) / Math.max(vw, vh),
    };
    const aspect = r.width / Math.max(1, r.height);
    const gw = 48, gh = Math.max(16, Math.round(gw / aspect));
    if (glow.width !== gw || glow.height !== gh) { glow.width = gw; glow.height = gh; }
  }

  function setSource(image, colors, isTrackChange) {
    const now = performance.now() / 1000;
    previousCover = cover;
    previousPalette = blendedPalette(now);
    cover = image;
    palette = colors || NEUTRAL;
    changeAt = now;
    wantPresence = image || colors ? 1 : 0;
    if (isTrackChange && !reduced) burstAt = now;
  }

  function blendedPalette(now) {
    const k = clamp((now - changeAt) / FADE_SECONDS, 0, 1);
    if (k >= 1) return palette;
    return {
      a: mix(previousPalette.a, palette.a, k),
      b: mix(previousPalette.b, palette.b, k),
      colors: palette.colors.map((c, i) => mix(previousPalette.colors[i] || c, c, k)),
    };
  }

  function drawCover(ctx, w, h, alpha, now) {
    const k = clamp((now - changeAt) / FADE_SECONDS, 0, 1);
    if (previousCover && k < 1) {
      ctx.globalAlpha = alpha * (1 - k);
      ctx.drawImage(previousCover, 0, 0, w, h);
    }
    if (cover) {
      ctx.globalAlpha = alpha * (previousCover ? k : 1);
      ctx.drawImage(cover, 0, 0, w, h);
    }
    ctx.globalAlpha = 1;
  }

  function blob(ctx, x, y, r, color, alpha) {
    if (alpha <= 0.002 || r <= 0) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, css(color, alpha));
    g.addColorStop(0.55, css(color, alpha * 0.45));
    g.addColorStop(1, css(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  /** Called every frame with the smoothed bass and overall energy (0..1). */
  function frame(dt, bass, energy) {
    const now = performance.now() / 1000;
    presence += (wantPresence - presence) * (1 - Math.exp(-dt * 2.5));
    if (style === 'off' || presence < 0.004) {
      washCtx.clearRect(0, 0, wash.width, wash.height);
      glowCtx.clearRect(0, 0, glow.width, glow.height);
      return;
    }
    const motion = reduced ? 0.25 : 1;
    clock += dt * motion * (0.55 + 0.9 * energy);
    const pal = blendedPalette(now);
    const W = wash.width, H = wash.height, M = Math.max(W, H);
    const cx = coverRect.x * W, cy = coverRect.y * H, cs = coverRect.size * M;

    // the wash
    washCtx.globalCompositeOperation = 'source-over';
    washCtx.clearRect(0, 0, W, H);
    drawCover(washCtx, W, H, style === 'cover' ? 0.95 : 0.28, now);
    washCtx.globalCompositeOperation = 'screen';
    if (style === 'drift') {
      for (let i = 0; i < 4; i++) {
        const t = clock * (0.11 + i * 0.023);
        const x = W * (0.5 + 0.46 * Math.sin(t * 1.3 + i * 1.7));
        const y = H * (0.5 + 0.42 * Math.sin(t * 0.9 + i * 2.9 + 1));
        const r = M * (0.38 + 0.07 * Math.sin(t * 2.1 + i)) * (1 + 0.12 * bass);
        blob(washCtx, x, y, r, pal.colors[i], 0.8);
      }
    } else if (style === 'orbit') {
      for (let i = 0; i < 4; i++) {
        const angle = clock * 0.42 + i * Math.PI / 2;
        const radius = cs * (0.72 + 0.12 * Math.sin(clock * 0.8 + i * 1.3));
        const x = cx + Math.cos(angle) * radius, y = cy + Math.sin(angle) * radius * 0.85;
        blob(washCtx, x, y, cs * (0.66 + 0.12 * bass), pal.colors[i], 0.8);
      }
    }
    // the track change: the new colors whirl out from behind the cover and settle
    const b = (now - burstAt) / BURST_SECONDS;
    if (b >= 0 && b < 1) {
      const ease = 1 - Math.pow(1 - b, 3);
      const fade = Math.pow(1 - b, 1.6) * Math.min(1, b * 8);
      for (let i = 0; i < 4; i++) {
        const angle = i * Math.PI / 2 + ease * Math.PI * 2.6;
        const radius = cs * (0.3 + 0.75 * ease);
        const x = cx + Math.cos(angle) * radius, y = cy + Math.sin(angle) * radius;
        blob(washCtx, x, y, cs * (0.5 + 0.3 * ease), palette.colors[i], fade);
      }
    }

    // the glow behind the cover
    glowCtx.globalCompositeOperation = 'source-over';
    glowCtx.clearRect(0, 0, glow.width, glow.height);
    drawCover(glowCtx, glow.width, glow.height, 1, now);
    if (b >= 0 && b < 1) {
      const gw = glow.width, gh = glow.height, gm = Math.max(gw, gh);
      const ease = 1 - Math.pow(1 - b, 3);
      const fade = Math.pow(1 - b, 1.3) * Math.min(1, b * 10);
      glowCtx.globalCompositeOperation = 'screen';
      for (let i = 0; i < 4; i++) {
        const angle = i * Math.PI / 2 + ease * Math.PI * 3;
        const x = gw / 2 + Math.cos(angle) * gw * 0.42, y = gh / 2 + Math.sin(angle) * gh * 0.42;
        blob(glowCtx, x, y, gm * 0.45, palette.colors[i], fade);
      }
      glowCtx.globalCompositeOperation = 'source-over';
    }
    if (!cover) {
      // no picture (an app without a cover): the colors stand in for it
      glowCtx.globalCompositeOperation = 'screen';
      const gw = glow.width, gh = glow.height;
      for (let i = 0; i < 3; i++) blob(glowCtx, gw * (0.3 + 0.2 * i), gh * 0.5, Math.max(gw, gh) * 0.6, pal.colors[i], 0.8);
    }

    wash.style.opacity = (presence * intensity).toFixed(3);
    glow.style.opacity = (presence * Math.min(1.4, intensity)).toFixed(3);
  }

  addEventListener('resize', () => { sizeWash(); measureCover(); });
  sizeWash();

  return {
    setSource,
    frame,
    measureCover,
    setStyle(s) { style = s; },
    setIntensity(v) { intensity = clamp(v, 0, 1.6); },
    setReduced(v) { reduced = v; },
    burst() { if (!reduced) burstAt = performance.now() / 1000; },
  };
}
