// Colors: conversions, the palette taken from a cover, and generated covers for tracks without one.

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function rgbToHsl(r, g, b) {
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

export function hslToRgb(h, s, l) {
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
export function lift([r, g, b], minL, maxL = 0.82) {
  const [h, s, l] = rgbToHsl(r, g, b);
  return hslToRgb(h, Math.min(s, 0.85), clamp(l, minL, maxL));
}

export const css = ([r, g, b], a = 1) => `rgba(${r | 0}, ${g | 0}, ${b | 0}, ${a})`;
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export const NEUTRAL = { a: [214, 210, 204], b: [160, 168, 184], colors: [[214, 210, 204], [160, 168, 184], [120, 126, 140], [190, 180, 170]] };

const sampler = document.createElement('canvas');
sampler.width = sampler.height = 40;
const samplerCtx = sampler.getContext('2d', { willReadFrequently: true });

/**
 * The colors that carry the picture: `a` the strongest, `b` a second with a different hue, and `colors`, up to
 * four distinct ones for the moving light.
 */
export function extractPalette(source) {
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
    const distinct = [];
    for (const k of list) {
      const [h, s, l] = rgbToHsl(...k.rgb);
      const far = distinct.every((d) => {
        const [dh, ds, dl] = rgbToHsl(...d);
        const hue = Math.min(Math.abs(h - dh), 360 - Math.abs(h - dh));
        return hue > 30 || Math.abs(s - ds) > 0.3 || Math.abs(l - dl) > 0.3;
      });
      if (far && k.w > list[0].w * 0.06) distinct.push(k.rgb);
      if (distinct.length === 4) break;
    }
    const a = distinct[0];
    const [ha, sa, la] = rgbToHsl(...a);
    const b = distinct[1] || hslToRgb(ha + 32, Math.max(sa, 0.3), la);
    const colors = distinct.slice();
    while (colors.length < 4) colors.push(hslToRgb(ha + 40 * colors.length, Math.max(sa, 0.35), clamp(la, 0.35, 0.6)));
    return { a, b, colors };
  } catch {
    return NEUTRAL;
  }
}

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** A cover for tracks that come without one: soft color fields picked from the title, so each song has its own light. */
export function makeCover(seed, w = 512, h = 512) {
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

/** A small JPEG of an image, for the history list. */
export function thumbnail(img, size = 96) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const s = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const sx = ((img.naturalWidth || img.width) - s) / 2, sy = ((img.naturalHeight || img.height) - s) / 2;
    g.drawImage(img, sx, sy, s, s, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.82);
  } catch {
    return null;
  }
}
