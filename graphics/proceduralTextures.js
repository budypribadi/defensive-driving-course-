/**
 * Phase 1 Graphics Module 1: Procedural Noise & Linear DataTexture Generators
 * ---------------------------------------------------------------------------
 * Strict Color Space Discipline:
 *   - All generated noise, normal, height/displacement, and roughness textures
 *     are strictly LINEAR (NoColorSpace). Never apply sRGB gamma to them.
 *   - Tangent-space normal maps use OpenGL Y+ (Green = +Y up, Blue = +Z out),
 *     consistent with WebGL right-handed coordinates and light vectors.
 */
(function (global) {
  'use strict';

  // -------------------------------------------------------------------------
  // Periodic 2D Hash, Perlin-style Gradient Noise, fBM, and Voronoi/Worley
  // (Used both for seamless tileable GPU DataTextures and CPU displacement)
  // -------------------------------------------------------------------------
  function mod(n, m) {
    return ((n % m) + m) % m;
  }

  function hash2i(ix, iy, seed) {
    let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function grad2Periodic(ix, iy, period, seed) {
    const px = mod(ix, period);
    const py = mod(iy, period);
    const angle = hash2i(px, py, seed) * Math.PI * 2.0;
    return [Math.cos(angle), Math.sin(angle)];
  }

  function fade(t) {
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  /** Periodic 2D Perlin gradient noise in [0, 1] */
  function perlin2DPeriodic(x, y, period, seed) {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const u = fade(fx), v = fade(fy);

    const g00 = grad2Periodic(x0,     y0,     period, seed);
    const g10 = grad2Periodic(x0 + 1, y0,     period, seed);
    const g01 = grad2Periodic(x0,     y0 + 1, period, seed);
    const g11 = grad2Periodic(x0 + 1, y0 + 1, period, seed);

    const n00 = g00[0] * fx       + g00[1] * fy;
    const n10 = g10[0] * (fx - 1) + g10[1] * fy;
    const n01 = g01[0] * fx       + g01[1] * (fy - 1);
    const n11 = g11[0] * (fx - 1) + g11[1] * (fy - 1);

    const nx0 = lerp(n00, n10, u);
    const nx1 = lerp(n01, n11, u);
    return Math.max(0.0, Math.min(1.0, lerp(nx0, nx1, v) * 0.7071 + 0.5));
  }

  /** Non-periodic world-space Perlin gradient noise in [-1, 1] (for terrain/rock displacement) */
  function perlin2D(x, y, seed) {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const u = fade(fx), v = fade(fy);

    const dotG = (ix, iy, dx, dy) => {
      const a = hash2i(ix, iy, seed) * Math.PI * 2.0;
      return Math.cos(a) * dx + Math.sin(a) * dy;
    };

    const n00 = dotG(x0,     y0,     fx,     fy);
    const n10 = dotG(x0 + 1, y0,     fx - 1, fy);
    const n01 = dotG(x0,     y0 + 1, fx,     fy - 1);
    const n11 = dotG(x0 + 1, y0 + 1, fx - 1, fy - 1);
    return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v);
  }

  /** World-space fBM Perlin in [-1, 1] */
  function fbm2D(x, y, octaves, seed) {
    let sum = 0.0, amp = 0.5, freq = 1.0, norm = 0.0;
    for (let i = 0; i < octaves; i++) {
      sum += perlin2D(x * freq, y * freq, seed + i * 31) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2.03;
    }
    return sum / norm;
  }

  /** Periodic fBM Perlin in [0, 1] */
  function fbm2DPeriodic(u, v, basePeriod, octaves, seed) {
    let sum = 0.0, amp = 0.5, period = basePeriod, norm = 0.0;
    for (let i = 0; i < octaves; i++) {
      sum += perlin2DPeriodic(u * period, v * period, period, seed + i * 19) * amp;
      norm += amp;
      amp *= 0.5;
      period *= 2;
    }
    return sum / norm;
  }

  /** Periodic 2D Voronoi / Worley returning { f1, edge (f2 - f1) } */
  function worley2DPeriodic(u, v, cells, seed) {
    const x = u * cells, y = v * cells;
    const ix = Math.floor(x), iy = Math.floor(y);
    let d1 = 99.0, d2 = 99.0;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const cx = ix + ox, cy = iy + oy;
        const px = mod(cx, cells), py = mod(cy, cells);
        const rx = cx + 0.12 + 0.76 * hash2i(px, py, seed);
        const ry = cy + 0.12 + 0.76 * hash2i(px, py, seed + 7919);
        const dx = rx - x, dy = ry - y;
        const d = Math.hypot(dx, dy);
        if (d < d1) { d2 = d1; d1 = d; }
        else if (d < d2) { d2 = d; }
      }
    }
    return {
      f1: Math.min(1.0, d1),
      edge: Math.min(1.0, d2 - d1),
    };
  }

  /** Non-periodic 3D-projected Worley for displaced boulder rock facets */
  function worley2D(x, y, seed) {
    const ix = Math.floor(x), iy = Math.floor(y);
    let d1 = 99.0, d2 = 99.0;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const cx = ix + ox, cy = iy + oy;
        const rx = cx + 0.15 + 0.70 * hash2i(cx, cy, seed);
        const ry = cy + 0.15 + 0.70 * hash2i(cx, cy, seed + 4999);
        const d = Math.hypot(rx - x, ry - y);
        if (d < d1) { d2 = d1; d1 = d; }
        else if (d < d2) { d2 = d; }
      }
    }
    return { f1: Math.min(1.0, d1), edge: Math.min(1.0, d2 - d1) };
  }

  // -------------------------------------------------------------------------
  // Tangent-Space Normal Map Synthesis from a Periodic Height Field (Linear Y+)
  // -------------------------------------------------------------------------
  function buildNormalHeightRGBA(heightField, size, strength) {
    const out = new Uint8Array(size * size * 4);
    const at = (x, y) => heightField[mod(y, size) * size + mod(x, size)];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // 3x3 Sobel gradient for clean, artifact-free tangent normals
        const tl = at(x - 1, y - 1), tc = at(x, y - 1), tr = at(x + 1, y - 1);
        const ml = at(x - 1, y),                       mr = at(x + 1, y);
        const bl = at(x - 1, y + 1), bc = at(x, y + 1), br = at(x + 1, y + 1);

        const dX = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
        const dY = (bl + 2.0 * bc + br) - (tl + 2.0 * tc + tr);

        // OpenGL Y+ tangent space: slope rising toward +X tilts normal -X;
        // rising toward +V (+Y texture) tilts normal -Y.
        let nx = -dX * strength;
        let ny = -dY * strength;
        let nz = 1.0;
        const inv = 1.0 / Math.hypot(nx, ny, nz);
        nx *= inv; ny *= inv; nz *= inv;

        const idx = (y * size + x) * 4;
        out[idx]     = Math.round((nx * 0.5 + 0.5) * 255);
        out[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        out[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        out[idx + 3] = Math.round(Math.max(0.0, Math.min(1.0, at(x, y))) * 255);
      }
    }
    return out;
  }

  /**
   * Upload a strictly LINEAR (NoColorSpace) RGBA Uint8Array to a WebGLTexture.
   * Enables REPEAT wrapping + mipmap trilinear filtering.
   */
  function uploadLinearTexture(gl, size, rgbaData) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgbaData);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    return tex;
  }

  /**
   * Generates all 3 synchronized Phase 1 Linear procedural DataTextures:
   *  1. noisePack (128x128): R=fBM, G=Worley F1, B=Worley Crevice Edge, A=Micro-grain
   *  2. organicNormalHeight (128x128): Tangent Normal (RGB, Y+) + Height (A) synced to fBM/soil/turf
   *  3. mineralNormalHeight (128x128): Tangent Normal (RGB, Y+) + Height (A) synced to Worley rock/asphalt/concrete cracks
   */
  function createProceduralTextureSet(gl, size = 128) {
    const noiseRGBA = new Uint8Array(size * size * 4);
    const organicHeight = new Float32Array(size * size);
    const mineralHeight = new Float32Array(size * size);
    const woodHeight = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = y * size + x;

        const fbm = fbm2DPeriodic(u, v, 4, 4, 101);
        const fbmFine = fbm2DPeriodic(u, v, 16, 3, 307);
        const worley = worley2DPeriodic(u, v, 8, 509);
        const worleyFine = worley2DPeriodic(u, v, 16, 823);

        // Micro-grain / high-freq mineral speckle
        const grain = 0.55 * fbmFine + 0.45 * (1.0 - worleyFine.f1);

        // 1. Noise Pack (Linear)
        const o4 = idx * 4;
        noiseRGBA[o4]     = Math.round(fbm * 255);
        noiseRGBA[o4 + 1] = Math.round(worley.f1 * 255);
        noiseRGBA[o4 + 2] = Math.round(Math.min(1.0, worley.edge * 1.45) * 255);
        noiseRGBA[o4 + 3] = Math.round(Math.max(0.0, Math.min(1.0, grain)) * 255);

        // 2. Organic turf / soil / plaster height field (synced to fBM + fine pebbles)
        organicHeight[idx] = Math.max(0.0, Math.min(1.0,
          0.55 * fbm + 0.30 * fbmFine + 0.15 * (1.0 - worleyFine.f1)
        ));

        // 3. Mineral rock / asphalt / concrete cracks height field (synced to Worley crevices + fBM)
        const crack = Math.min(1.0, worley.edge * 3.8); // sharp crevices near cell borders
        mineralHeight[idx] = Math.max(0.0, Math.min(1.0,
          (0.62 * crack + 0.38 * (1.0 - worley.f1 * 0.6)) * (0.72 + 0.28 * fbmFine)
        ));

        // 4. Anisotropic wood fiber / corrugated rib height field
        const fiber = fbm2DPeriodic(u * 4.0, v * 0.5, 4, 3, 941);
        const rings = 0.5 + 0.5 * Math.sin((u * 12.0 + fbm * 1.4) * Math.PI * 2.0);
        woodHeight[idx] = 0.65 * fiber + 0.35 * rings;
      }
    }

    const organicNH = buildNormalHeightRGBA(organicHeight, size, 2.2);
    const mineralNH = buildNormalHeightRGBA(mineralHeight, size, 3.0);
    const woodNH    = buildNormalHeightRGBA(woodHeight, size, 2.5);

    return {
      size,
      noisePack: uploadLinearTexture(gl, size, noiseRGBA),
      organicNormalHeight: uploadLinearTexture(gl, size, organicNH),
      mineralNormalHeight: uploadLinearTexture(gl, size, mineralNH),
      woodNormalHeight: uploadLinearTexture(gl, size, woodNH),
    };
  }

  global.BIBProceduralTextures = {
    perlin2D,
    fbm2D,
    worley2D,
    createProceduralTextureSet,
  };
})(typeof window !== 'undefined' ? window : globalThis);
