/**
 * Pure browser-local image preprocessing pipeline for marksheet OCR:
 * 1. Luminance extraction & percentile contrast stretch (preserves thin "+" and "." strokes)
 * 2. Projection-profile skew detection (-6° to +6°) & rotation correction
 * 3. O(W*H) integral-image Sauvola local adaptive thresholding (clears shadows & tinted headers)
 * Zero bytes leave the browser.
 */

export interface PreprocessedMarksheet {
  grayCanvas: HTMLCanvasElement;
  sauvolaCanvas: HTMLCanvasElement;
  skewAngleDeg: number;
}

export function extractLuminance(data: Uint8ClampedArray, pixelCount: number): Float32Array {
  const lum = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    lum[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  }
  return lum;
}

export function applyContrastStretchInPlace(lum: Float32Array): void {
  const hist = new Uint32Array(256);
  for (let i = 0; i < lum.length; i++) {
    const v = Math.max(0, Math.min(255, Math.round(lum[i])));
    hist[v]++;
  }

  const total = lum.length;
  const lowTarget = total * 0.01;
  let low = 0;
  let count = 0;
  while (low < 255 && count < lowTarget) {
    count += hist[low];
    low++;
  }

  const highTarget = total * 0.01;
  let high = 255;
  count = 0;
  while (high > low + 10 && count < highTarget) {
    count += hist[high];
    high--;
  }

  const range = Math.max(38, high - low);
  for (let i = 0; i < lum.length; i++) {
    const stretched = ((lum[i] - low) / range) * 255;
    lum[i] = Math.max(0, Math.min(255, stretched));
  }
}

/**
 * Fast horizontal projection-profile variance maximization to detect slight document tilt.
 * Operates on a downscaled binarized grid (~420px wide max) for sub-40ms performance.
 */
export function detectSkewAngleDeg(
  lum: Float32Array,
  width: number,
  height: number
): number {
  const maxWorkW = 420;
  const step = Math.max(1, Math.ceil(width / maxWorkW));
  const sw = Math.floor(width / step);
  const sh = Math.floor(height / step);
  if (sw < 40 || sh < 40) return 0;

  // Estimate global threshold (mean - slight offset) to isolate dark ink pixels
  let sum = 0;
  const grid = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    const sy = y * step * width;
    for (let x = 0; x < sw; x++) {
      sum += lum[sy + x * step];
    }
  }
  const thresh = (sum / (sw * sh)) * 0.84;

  // Only inspect central 80% to ignore dark phone-camera borders
  const x0 = Math.floor(sw * 0.1);
  const x1 = Math.floor(sw * 0.9);
  const y0 = Math.floor(sh * 0.1);
  const y1 = Math.floor(sh * 0.9);
  for (let y = y0; y < y1; y++) {
    const sy = y * step * width;
    const gy = y * sw;
    for (let x = x0; x < x1; x++) {
      grid[gy + x] = lum[sy + x * step] < thresh ? 1 : 0;
    }
  }

  const rowScores = new Float64Array(sh + 8);
  const scoreAngle = (deg: number): number => {
    rowScores.fill(0);
    const rad = (deg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    const cx = sw * 0.5;
    const cy = sh * 0.5;

    for (let y = y0; y < y1; y++) {
      const gy = y * sw;
      const dy = y - cy;
      for (let x = x0; x < x1; x++) {
        if (!grid[gy + x]) continue;
        const ry = Math.round((x - cx) * sinA + dy * cosA + cy);
        if (ry >= 0 && ry < sh) {
          rowScores[ry]++;
        }
      }
    }

    // Sum of squared row densities peaks sharply when text lines are horizontal
    let energy = 0;
    for (let i = 0; i < sh; i++) {
      energy += rowScores[i] * rowScores[i];
    }
    return energy;
  };

  let bestAngle = 0;
  let bestScore = -1;

  // Coarse search: -6° to +6° in 1° steps
  for (let a = -6; a <= 6; a += 1) {
    const sc = scoreAngle(a);
    if (sc > bestScore) {
      bestScore = sc;
      bestAngle = a;
    }
  }

  // Fine search: ±0.75° in 0.25° steps around coarse peak
  const center = bestAngle;
  for (let a = center - 0.75; a <= center + 0.75; a += 0.25) {
    if (a < -6 || a > 6) continue;
    const sc = scoreAngle(a);
    if (sc > bestScore) {
      bestScore = sc;
      bestAngle = a;
    }
  }

  // Ignore micro-jitter smaller than 0.35°
  return Math.abs(bestAngle) < 0.35 ? 0 : Number(bestAngle.toFixed(2));
}

/**
 * O(W*H) integral-image Sauvola adaptive local thresholding.
 * Handles shadows, folds, and tinted table headers cleanly.
 */
export function applySauvolaThreshold(
  lum: Float32Array,
  width: number,
  height: number,
  windowRadius = 15,
  k = 0.22
): Uint8ClampedArray {
  const stride = width + 1;
  const intSum = new Float64Array(stride * (height + 1));
  const intSq = new Float64Array(stride * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    let rowSq = 0;
    const rBase = (y + 1) * stride;
    const pBase = y * stride;
    const lBase = y * width;
    for (let x = 0; x < width; x++) {
      const v = lum[lBase + x];
      rowSum += v;
      rowSq += v * v;
      intSum[rBase + x + 1] = intSum[pBase + x + 1] + rowSum;
      intSq[rBase + x + 1] = intSq[pBase + x + 1] + rowSq;
    }
  }

  const out = new Uint8ClampedArray(width * height);
  const R = 128;

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - windowRadius);
    const y1 = Math.min(height - 1, y + windowRadius);
    const r0 = y0 * stride;
    const r1 = (y1 + 1) * stride;
    const lBase = y * width;

    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - windowRadius);
      const x1 = Math.min(width - 1, x + windowRadius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);

      const sum = intSum[r1 + x1 + 1] - intSum[r0 + x1 + 1] - intSum[r1 + x0] + intSum[r0 + x0];
      const sq = intSq[r1 + x1 + 1] - intSq[r0 + x1 + 1] - intSq[r1 + x0] + intSq[r0 + x0];

      const mean = sum / area;
      const variance = Math.max(0, sq / area - mean * mean);
      const stdDev = Math.sqrt(variance);
      const threshold = mean * (1 + k * (stdDev / R - 1));

      out[lBase + x] = lum[lBase + x] < threshold ? 0 : 255;
    }
  }

  return out;
}

function renderRotatedToCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  srcW: number,
  srcH: number,
  scale: number,
  rotationDeg: number
): HTMLCanvasElement {
  const rad = (rotationDeg * Math.PI) / 180;
  const absCos = Math.abs(Math.cos(rad));
  const absSin = Math.abs(Math.sin(rad));

  const scaledW = Math.max(1, Math.round(srcW * scale));
  const scaledH = Math.max(1, Math.round(srcH * scale));
  const outW = Math.max(1, Math.round(scaledW * absCos + scaledH * absSin));
  const outH = Math.max(1, Math.round(scaledW * absSin + scaledH * absCos));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate(rad);
  ctx.drawImage(source, -scaledW / 2, -scaledH / 2, scaledW, scaledH);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

/**
 * Produces both a contrast-stretched deskewed grayscale canvas (Pass 1)
 * and a Sauvola-binarized deskewed canvas (Pass 2 + visual preview).
 */
export function buildPreprocessedCanvases(
  source: HTMLImageElement | HTMLCanvasElement,
  manualRotationDeg = 0,
  maxSide = 2600
): PreprocessedMarksheet {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;
  if (!srcW || !srcH) {
    throw new Error('Image has invalid dimensions.');
  }

  let scale = 1;
  if (Math.min(srcW, srcH) < 1200) {
    scale = Math.min(2.6, 1800 / Math.max(1, Math.min(srcW, srcH)));
  }
  const projectedMax = Math.max(srcW * scale, srcH * scale);
  if (projectedMax > maxSide) {
    scale *= maxSide / projectedMax;
  }

  // Step 1: Render with manual rotation (0/90/180/270)
  const baseCanvas = renderRotatedToCanvas(source, srcW, srcH, scale, manualRotationDeg);
  const baseCtx = baseCanvas.getContext('2d', { willReadFrequently: true });
  if (!baseCtx) {
    return { grayCanvas: baseCanvas, sauvolaCanvas: baseCanvas, skewAngleDeg: 0 };
  }

  // Step 2: Detect residual skew angle
  const baseImg = baseCtx.getImageData(0, 0, baseCanvas.width, baseCanvas.height);
  const baseLum = extractLuminance(baseImg.data, baseCanvas.width * baseCanvas.height);
  const skewAngleDeg = detectSkewAngleDeg(baseLum, baseCanvas.width, baseCanvas.height);

  // Step 3: Rotate to correct skew if meaningful
  let grayCanvas = baseCanvas;
  if (skewAngleDeg !== 0) {
    grayCanvas = renderRotatedToCanvas(baseCanvas, baseCanvas.width, baseCanvas.height, 1, -skewAngleDeg);
    baseCanvas.width = 0;
    baseCanvas.height = 0;
  }

  const gCtx = grayCanvas.getContext('2d', { willReadFrequently: true });
  const sauvolaCanvas = document.createElement('canvas');
  sauvolaCanvas.width = grayCanvas.width;
  sauvolaCanvas.height = grayCanvas.height;

  if (gCtx) {
    const imgData = gCtx.getImageData(0, 0, grayCanvas.width, grayCanvas.height);
    const totalPixels = grayCanvas.width * grayCanvas.height;
    const lum = extractLuminance(imgData.data, totalPixels);
    applyContrastStretchInPlace(lum);

    // Write contrast-stretched grayscale back to grayCanvas (Pass 1)
    for (let i = 0; i < totalPixels; i++) {
      const idx = i * 4;
      const v = lum[i];
      imgData.data[idx] = v;
      imgData.data[idx + 1] = v;
      imgData.data[idx + 2] = v;
      imgData.data[idx + 3] = 255;
    }
    gCtx.putImageData(imgData, 0, 0);

    // Compute fast adaptive Sauvola threshold for Pass 2 + Enhanced preview
    const winRadius = Math.max(11, Math.min(23, Math.round(Math.min(grayCanvas.width, grayCanvas.height) / 72)));
    const binary = applySauvolaThreshold(lum, grayCanvas.width, grayCanvas.height, winRadius, 0.22);
    const sCtx = sauvolaCanvas.getContext('2d', { willReadFrequently: true });
    if (sCtx) {
      const sData = sCtx.createImageData(grayCanvas.width, grayCanvas.height);
      for (let i = 0; i < totalPixels; i++) {
        const idx = i * 4;
        const v = binary[i];
        sData.data[idx] = v;
        sData.data[idx + 1] = v;
        sData.data[idx + 2] = v;
        sData.data[idx + 3] = 255;
      }
      sCtx.putImageData(sData, 0, 0);
    }
  }

  return { grayCanvas, sauvolaCanvas, skewAngleDeg };
}
