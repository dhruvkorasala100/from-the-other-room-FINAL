// Lighting correction used before recognition: stretch the frame's brightness range and
// bring its average to a mid tone, so dark, washed-out, foggy or tinted pages look normal.
export function enhance(srcCanvas, dstCanvas) {
  const w = srcCanvas.width, h = srcCanvas.height;
  const sctx = srcCanvas.getContext("2d", { willReadFrequently: true });
  const dctx = dstCanvas.getContext("2d", { willReadFrequently: true });
  const img = sctx.getImageData(0, 0, w, h), d = img.data, n = w * h;
  const Y = new Uint8ClampedArray(n), hist = new Uint32Array(256);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const y = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
    Y[i] = y; hist[y]++;
  }
  const pct = (p) => { let c = 0, t = n * p; for (let v = 0; v < 256; v++) { c += hist[v]; if (c >= t) return v; } return 255; };
  const lo = pct(0.01), hi = Math.max(pct(0.99), lo + 24);
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += hist[v] * Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  const mean = Math.min(0.95, Math.max(0.05, sum / n));
  const gamma = Math.min(2.2, Math.max(0.45, Math.log(0.5) / Math.log(mean)));
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = 255 * Math.pow(Math.min(1, Math.max(0, (v - lo) / (hi - lo))), gamma);
  for (let i = 0, j = 0; i < n; i++, j += 4) { const y = lut[Y[i]]; d[j] = d[j + 1] = d[j + 2] = y; }
  dctx.putImageData(img, 0, 0);
  return dstCanvas;
}

// Local correction: even out brightness patch by patch (local mean and contrast), so the parts
// of a page around a glare spot or a shadow keep their detail.
export function localNormalize(srcCanvas, dstCanvas) {
  const w = srcCanvas.width, h = srcCanvas.height, n = w * h;
  const img = srcCanvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h), d = img.data;
  const Y = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) Y[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) / 256;
  // integral images of Y and Y^2
  const W1 = w + 1, S = new Float64Array(W1 * (h + 1)), S2 = new Float64Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let r = 0, r2 = 0;
    for (let x = 0; x < w; x++) {
      const v = Y[y * w + x]; r += v; r2 += v * v;
      S[(y + 1) * W1 + x + 1] = S[y * W1 + x + 1] + r;
      S2[(y + 1) * W1 + x + 1] = S2[y * W1 + x + 1] + r2;
    }
  }
  const R = Math.max(8, Math.round(Math.max(w, h) / 20));
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1);
      const a = (y1 - y0) * (x1 - x0);
      const s = S[y1 * W1 + x1] - S[y0 * W1 + x1] - S[y1 * W1 + x0] + S[y0 * W1 + x0];
      const s2 = S2[y1 * W1 + x1] - S2[y0 * W1 + x1] - S2[y1 * W1 + x0] + S2[y0 * W1 + x0];
      const m = s / a, sd = Math.sqrt(Math.max(0, s2 / a - m * m));
      const v = 128 + 55 * (Y[y * w + x] - m) / (sd + 6);
      const j = (y * w + x) * 4;
      d[j] = d[j + 1] = d[j + 2] = v;
    }
  }
  dstCanvas.getContext("2d", { willReadFrequently: true }).putImageData(img, 0, 0);
  return dstCanvas;
}
