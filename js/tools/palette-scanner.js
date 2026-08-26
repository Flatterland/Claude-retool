/**
 * EasyColor - Reference Image Color Palette Scanner & 1-Click Auto Look Matcher
 * K-Means clustering, dominant color extraction, harmonic color schemes, and automatic look transfer.
 */

export class PaletteScanner {
  constructor(options = {}) {
    this.onPaletteExtracted = options.onPaletteExtracted || (() => {});
    this.onAutoMatch = options.onAutoMatch || (() => {});
    this.currentPalette = [];
    this.referenceStats = null;
  }

  // Analyze reference image
  async scanImage(imageElement, k = 6) {
    const canvas = document.createElement('canvas');
    const maxDim = 400;
    let w = imageElement.naturalWidth || imageElement.width || 400;
    let h = imageElement.naturalHeight || imageElement.height || 300;

    if (w > maxDim || h > maxDim) {
      if (w > h) {
        h = Math.round((h * maxDim) / w);
        w = maxDim;
      } else {
        w = Math.round((w * maxDim) / h);
        h = maxDim;
      }
    }

    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(imageElement, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const pixels = imgData.data;

    // Collect color samples
    const samplePoints = [];
    let rSum = 0, gSum = 0, bSum = 0, lumSum = 0;
    let shadowR = 0, shadowG = 0, shadowB = 0, shadowCount = 0;
    let highR = 0, highG = 0, highB = 0, highCount = 0;

    const step = 4; // Sample every 4th pixel for speed & accuracy
    for (let i = 0; i < pixels.length; i += step * 4) {
      const r = pixels[i] / 255;
      const g = pixels[i + 1] / 255;
      const b = pixels[i + 2] / 255;
      const a = pixels[i + 3] / 255;
      if (a < 0.5) continue;

      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      samplePoints.push([r, g, b, lum]);

      rSum += r; gSum += g; bSum += b; lumSum += lum;

      if (lum < 0.3) {
        shadowR += r; shadowG += g; shadowB += b; shadowCount++;
      } else if (lum > 0.7) {
        highR += r; highG += g; highB += b; highCount++;
      }
    }

    const totalSamples = samplePoints.length;
    const meanR = rSum / totalSamples;
    const meanG = gSum / totalSamples;
    const meanB = bSum / totalSamples;
    const meanLum = lumSum / totalSamples;

    this.referenceStats = {
      mean: { r: meanR, g: meanG, b: meanB, lum: meanLum },
      shadows: shadowCount > 0 ? { r: shadowR / shadowCount, g: shadowG / shadowCount, b: shadowB / shadowCount } : { r: 0.1, g: 0.1, b: 0.1 },
      highlights: highCount > 0 ? { r: highR / highCount, g: highG / highCount, b: highB / highCount } : { r: 0.9, g: 0.9, b: 0.9 }
    };

    // Run K-Means Clustering
    const centroids = this.runKMeans(samplePoints, k, 12);
    
    // Sort clusters by luminance and population
    centroids.sort((a, b) => a.lum - b.lum);

    this.currentPalette = centroids.map(c => {
      const r255 = Math.round(c.r * 255);
      const g255 = Math.round(c.g * 255);
      const b255 = Math.round(c.b * 255);
      const hex = this.rgbToHex(r255, g255, b255);
      return {
        r: c.r,
        g: c.g,
        b: c.b,
        r255,
        g255,
        b255,
        hex,
        lum: c.lum,
        percentage: Math.round(c.weight * 100)
      };
    });

    this.onPaletteExtracted(this.currentPalette, this.referenceStats);
    return { palette: this.currentPalette, stats: this.referenceStats };
  }

  runKMeans(points, k, maxIter = 10) {
    // Initialize k random centroids
    const centroids = [];
    const step = Math.floor(points.length / k);
    for (let i = 0; i < k; i++) {
      const p = points[i * step];
      centroids.push({ r: p[0], g: p[1], b: p[2], lum: p[3], weight: 1 / k });
    }

    for (let iter = 0; iter < maxIter; iter++) {
      const clusters = Array.from({ length: k }, () => []);

      // Assign points to nearest centroid
      for (const p of points) {
        let minDist = Infinity;
        let bestK = 0;
        for (let i = 0; i < k; i++) {
          const c = centroids[i];
          const dr = p[0] - c.r;
          const dg = p[1] - c.g;
          const db = p[2] - c.b;
          const dist = dr * dr + dg * dg + db * db;
          if (dist < minDist) {
            minDist = dist;
            bestK = i;
          }
        }
        clusters[bestK].push(p);
      }

      // Recompute centroids
      for (let i = 0; i < k; i++) {
        const cluster = clusters[i];
        if (cluster.length === 0) continue;

        let r = 0, g = 0, b = 0, lum = 0;
        for (const p of cluster) {
          r += p[0];
          g += p[1];
          b += p[2];
          lum += p[3];
        }
        centroids[i] = {
          r: r / cluster.length,
          g: g / cluster.length,
          b: b / cluster.length,
          lum: lum / cluster.length,
          weight: cluster.length / points.length
        };
      }
    }

    return centroids;
  }

  // 1-Click Auto Look Match Algorithm
  computeAutoMatchGrade(currentSourcePixelStats = null) {
    if (!this.referenceStats) {
      throw new Error('Please scan a reference image first.');
    }

    const ref = this.referenceStats;
    const cur = currentSourcePixelStats || {
      mean: { r: 0.5, g: 0.5, b: 0.5, lum: 0.5 },
      shadows: { r: 0.1, g: 0.1, b: 0.1 },
      highlights: { r: 0.9, g: 0.9, b: 0.9 }
    };

    // 1. White Balance & Temperature shift
    const tempDelta = (ref.mean.r - ref.mean.b) - (cur.mean.r - cur.mean.b);
    const tintDelta = (ref.mean.g - (ref.mean.r + ref.mean.b) * 0.5) - (cur.mean.g - (cur.mean.r + cur.mean.b) * 0.5);

    // 2. Exposure & Contrast
    const exposureDelta = Math.log2(Math.max(0.01, ref.mean.lum) / Math.max(0.01, cur.mean.lum)) * 0.7;
    const refContrastRange = (ref.highlights.r + ref.highlights.g + ref.highlights.b) / 3 - (ref.shadows.r + ref.shadows.g + ref.shadows.b) / 3;
    const curContrastRange = (cur.highlights.r + cur.highlights.g + cur.highlights.b) / 3 - (cur.shadows.r + cur.shadows.g + cur.shadows.b) / 3;
    const contrastRatio = Math.max(0.6, Math.min(1.8, refContrastRange / Math.max(0.1, curContrastRange)));

    // 3. Shadow / Highlight Split Toning
    const shadowTintR = (ref.shadows.r - ref.shadows.b) * 0.4;
    const shadowTintB = (ref.shadows.b - ref.shadows.r) * 0.4;

    const highTintR = (ref.highlights.r - ref.highlights.b) * 0.4;
    const highTintB = (ref.highlights.b - ref.highlights.r) * 0.4;

    const matchParams = {
      name: 'Auto Look Match',
      temperature: Math.max(-1, Math.min(1, tempDelta * 1.5)),
      tint: Math.max(-1, Math.min(1, tintDelta * 1.5)),
      exposure: Math.max(-3, Math.min(3, exposureDelta)),
      contrast: contrastRatio,
      pivot: ref.mean.lum,
      saturation: 1.1,
      vibrance: 0.15,
      lift: {
        r: shadowTintR,
        g: 0.0,
        b: shadowTintB,
        master: (ref.shadows.r + ref.shadows.g + ref.shadows.b) / 3 - 0.1
      },
      gamma: {
        r: 1.0 + tempDelta * 0.2,
        g: 1.0,
        b: 1.0 - tempDelta * 0.2,
        master: 0.0
      },
      gain: {
        r: 1.0 + highTintR,
        g: 1.0,
        b: 1.0 + highTintB,
        master: (ref.highlights.r + ref.highlights.g + ref.highlights.b) / 3 - 0.9
      },
      shadowsColor: {
        r: Math.max(0, 1.0 + shadowTintR),
        g: 1.0,
        b: Math.max(0, 1.0 + shadowTintB)
      },
      highlightsColor: {
        r: Math.max(0, 1.0 + highTintR),
        g: 1.0,
        b: Math.max(0, 1.0 + highTintB)
      }
    };

    this.onAutoMatch(matchParams);
    return matchParams;
  }

  rgbToHex(r, g, b) {
    const toHex = (c) => c.toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }
}
