/**
 * Phase 1 + Phase 2 Scene Builder & Multi-Pass WebGL Renderer Application
 * ---------------------------------------------------------------------------
 * Integrates:
 *   - Phase 1: BIBProceduralTextures, BIBTerrainDisplacement, BIBSurfaceShaders
 *   - Phase 2: BIBWaterGlassPipeline (0.5x Planar Reflection FBO, 0.75x Refraction
 *     FBO for IOR 1.333 water & IOR 1.50 glass, Beer-Lambert depth absorption,
 *     dual-layer Voronoi water caustics, Schlick Fresnel, graceful fallback)
 * Preserves 100% of Komplek Mess PT Borneo Indobara layout, coordinates, POIs & controls.
 */
(function (global) {
  'use strict';

  const IMG_W = 387.0, IMG_H = 594.0, SCALE = 0.72;
  const WORLD_W = IMG_W * SCALE; // 278.64m
  const WORLD_H = IMG_H * SCALE; // 427.68m
  const WATER_Y = -0.22;

  function pxToWorld(px, py) {
    return [(px - IMG_W * 0.5) * SCALE, (py - IMG_H * 0.5) * SCALE];
  }
  function wp3(px, py, y) {
    const [x, z] = pxToWorld(px, py);
    return [x, y, z];
  }

  let seed = 42;
  function rand() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function randRange(a, b) { return a + (b - a) * rand(); }

  const MATS = {
    grass_base:      [0.24, 0.42, 0.19, 0],
    grass_golf:      [0.28, 0.56, 0.22, 0],
    grass_fairway:   [0.35, 0.64, 0.26, 0],
    soil_laterite:   [0.58, 0.46, 0.30, 3],
    asphalt:         [0.11, 0.12, 0.14, 1],
    road_marking:    [0.93, 0.92, 0.86, 12],
    road_yellow:     [0.94, 0.76, 0.16, 12],
    concrete_yard:   [0.69, 0.66, 0.59, 2],
    concrete_light:  [0.76, 0.73, 0.67, 2],
    water_pond:      [0.18, 0.44, 0.40, 9],
    sand_bank:       [0.84, 0.80, 0.69, 3],
    wall_cream:      [0.88, 0.86, 0.80, 5],
    wall_light_grey: [0.78, 0.80, 0.82, 5],
    wall_industrial: [0.68, 0.70, 0.72, 5],
    wall_brick:      [0.60, 0.33, 0.24, 5],
    window_glass:    [0.15, 0.25, 0.36, 10],
    roof_silver:     [0.67, 0.71, 0.76, 6],
    roof_bright:     [0.80, 0.83, 0.87, 6],
    roof_slate:      [0.38, 0.44, 0.54, 6],
    roof_charcoal:   [0.27, 0.30, 0.35, 6],
    roof_red:        [0.58, 0.23, 0.19, 6],
    roof_brown:      [0.44, 0.29, 0.22, 6],
    solar_panel:     [0.10, 0.21, 0.42, 8],
    solar_frame:     [0.78, 0.80, 0.84, 6],
    court_green:     [0.22, 0.55, 0.38, 12],
    court_border:    [0.50, 0.54, 0.52, 2],
    metal_post:      [0.36, 0.39, 0.42, 6],
    lamp_bulb:       [0.98, 0.95, 0.82, 13],
    trunk_wood:      [0.36, 0.26, 0.17, 7],
    foliage_dark:    [0.13, 0.31, 0.12, 7],
    foliage_mid:     [0.19, 0.41, 0.15, 7],
    foliage_palm:    [0.16, 0.37, 0.13, 7],
    vehicle_white:   [0.94, 0.95, 0.96, 11],
    vehicle_orange:  [0.95, 0.45, 0.08, 11],
    vehicle_bus:     [0.18, 0.44, 0.74, 11],
    vehicle_dark:    [0.14, 0.15, 0.17, 1],
    accent_flag:     [0.92, 0.18, 0.18, 11],
    // BIB CAMP Signature Landmarks (Starbucks, Richeese Factory, Wash Pad)
    sbux_green:      [0.02, 0.44, 0.29, 11],
    sbux_green_glow: [0.05, 0.72, 0.46, 13],
    sbux_wood:       [0.34, 0.22, 0.14, 7],
    sbux_dark:       [0.14, 0.15, 0.16, 5],
    logo_white:      [0.98, 0.99, 1.00, 13],
    richeese_red:    [0.84, 0.11, 0.10, 11],
    richeese_red_glow:[0.96, 0.18, 0.14, 13],
    richeese_gold:   [0.98, 0.76, 0.08, 11],
    richeese_glow:   [1.00, 0.82, 0.16, 13],
    wash_wet_slab:   [0.36, 0.39, 0.42, 1],
    wash_tank:       [0.24, 0.50, 0.72, 6],
  };

  // Foliage tessellation: 1 = 32 tris per puff (low-end GPUs), 2 = 128 tris per puff (default, smoother crowns)
  const FOLIAGE_SUBDIV = 2;

  class GeometryBuilder {
    constructor() {
      this.pos = [];
      this.norm = [];
      this.col = [];
      this.matId = [];
    }

    pushRawTri(p0, p1, p2, n0, n1, n2, c0, c1, c2, m0, m1, m2) {
      this.pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
      this.norm.push(n0[0], n0[1], n0[2], n1[0], n1[1], n1[2], n2[0], n2[1], n2[2]);
      this.col.push(c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], c2[0], c2[1], c2[2]);
      this.matId.push(m0, m1, m2);
    }

    addTri(p0, p1, p2, matKey, forcedNorm = null) {
      let nx, ny, nz;
      if (forcedNorm) {
        [nx, ny, nz] = forcedNorm;
      } else {
        const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
        const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
        nx = uy * vz - uz * vy;
        ny = uz * vx - ux * vz;
        nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-7) return;
        nx /= len; ny /= len; nz /= len;
      }
      const m = MATS[matKey];
      this.pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
      this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      this.col.push(m[0], m[1], m[2], m[0], m[1], m[2], m[0], m[1], m[2]);
      this.matId.push(m[3], m[3], m[3]);
    }

    addQuad(p0, p1, p2, p3, matKey, forcedNorm = null) {
      this.addTri(p0, p1, p2, matKey, forcedNorm);
      this.addTri(p0, p2, p3, matKey, forcedNorm);
    }

    addBox(cx, cy, cz, sx, sy, sz, angleDeg, matKey) {
      const rad = angleDeg * Math.PI / 180;
      const c = Math.cos(rad), s = Math.sin(rad);
      const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
      const tx = (lx, ly, lz) => [cx + lx * c - lz * s, cy + ly, cz + lx * s + lz * c];

      const v000 = tx(-hx, -hy, -hz), v100 = tx(hx, -hy, -hz);
      const v110 = tx(hx, hy, -hz),   v010 = tx(-hx, hy, -hz);
      const v001 = tx(-hx, -hy, hz),  v101 = tx(hx, -hy, hz);
      const v111 = tx(hx, hy, hz),    v011 = tx(-hx, hy, hz);

      this.addQuad(v011, v111, v110, v010, matKey);
      this.addQuad(v000, v100, v101, v001, matKey);
      this.addQuad(v001, v101, v111, v011, matKey);
      this.addQuad(v100, v000, v010, v110, matKey);
      this.addQuad(v101, v100, v110, v111, matKey);
      this.addQuad(v000, v001, v011, v010, matKey);
    }

    addGroundQuad(ptsXZ, y, matKey) {
      const p0 = [ptsXZ[0][0], y, ptsXZ[0][1]];
      const p1 = [ptsXZ[1][0], y, ptsXZ[1][1]];
      const p2 = [ptsXZ[2][0], y, ptsXZ[2][1]];
      const p3 = [ptsXZ[3][0], y, ptsXZ[3][1]];
      const crossY = (p1[2] - p0[2]) * (p2[0] - p0[0]) - (p1[0] - p0[0]) * (p2[2] - p0[2]);
      if (crossY < 0) this.addQuad(p0, p3, p2, p1, matKey, [0, 1, 0]);
      else this.addQuad(p0, p1, p2, p3, matKey, [0, 1, 0]);
    }

    addRoadStrip(p0, p1, width, y, matKey) {
      const dx = p1[0] - p0[0], dz = p1[1] - p0[1];
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) return;
      const nx = -dz / len * width * 0.5, nz = dx / len * width * 0.5;
      this.addGroundQuad([
        [p0[0] - nx, p0[1] - nz],
        [p1[0] - nx, p1[1] - nz],
        [p1[0] + nx, p1[1] + nz],
        [p0[0] + nx, p0[1] + nz],
      ], y, matKey);
    }

    addCylinder(cx, y0, cz, rBot, rTop, height, segs, matKey) {
      const y1 = y0 + height;
      for (let i = 0; i < segs; i++) {
        const a0 = 2 * Math.PI * i / segs, a1 = 2 * Math.PI * (i + 1) / segs;
        const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        const b0 = [cx + rBot * c0, y0, cz + rBot * s0];
        const b1 = [cx + rBot * c1, y0, cz + rBot * s1];
        const t0 = [cx + rTop * c0, y1, cz + rTop * s0];
        const t1 = [cx + rTop * c1, y1, cz + rTop * s1];
        this.addQuad(b1, b0, t0, t1, matKey);
        if (rTop > 1e-4) this.addTri([cx, y1, cz], t1, t0, matKey, [0, 1, 0]);
      }
    }

    addCone(cx, y0, cz, radius, height, segs, matKey) {
      const apex = [cx, y0 + height, cz];
      for (let i = 0; i < segs; i++) {
        const a0 = 2 * Math.PI * i / segs, a1 = 2 * Math.PI * (i + 1) / segs;
        const b0 = [cx + radius * Math.cos(a0), y0, cz + radius * Math.sin(a0)];
        const b1 = [cx + radius * Math.cos(a1), y0, cz + radius * Math.sin(a1)];
        this.addTri(b1, b0, apex, matKey);
      }
    }

    addFoliageCluster(cx, cy, cz, rx, ry, rz, matKey, subdiv = FOLIAGE_SUBDIV) {
      // Smooth subdivided octahedron puff (32 tris) with organic radial perturbation & crown AO gradient
      const baseV = [
        [0, 1, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1], [0, -1, 0]
      ];
      const baseT = [
        [0,2,1],[0,3,2],[0,4,3],[0,1,4],
        [5,1,2],[5,2,3],[5,3,4],[5,4,1]
      ];
      const verts = baseV.map(v => [...v]);
      const midCache = new Map();
      const getMid = (a, b) => {
        const k = a < b ? `${a}_${b}` : `${b}_${a}`;
        if (midCache.has(k)) return midCache.get(k);
        const va = verts[a], vb = verts[b];
        const mx = va[0]+vb[0], my = va[1]+vb[1], mz = va[2]+vb[2];
        const l = Math.hypot(mx, my, mz) || 1;
        const idx = verts.length;
        verts.push([mx/l, my/l, mz/l]);
        midCache.set(k, idx);
        return idx;
      };
      let tris = [];
      for (const [a, b, c] of baseT) {
        const ab = getMid(a, b), bc = getMid(b, c), ca = getMid(c, a);
        tris.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
      }
      // Procedural refinement: extra subdivision passes for a rounder, less faceted crown
      for (let pass = 1; pass < subdiv; pass++) {
        const next = [];
        for (const [a, b, c] of tris) {
          const ab = getMid(a, b), bc = getMid(b, c), ca = getMid(c, a);
          next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
        }
        tris = next;
      }
      const m = MATS[matKey];
      const phase = cx * 0.7 + cz * 1.1;
      // Deterministic 3D hash -> leafy irregularity. Shared vertices get the same value, so no seams.
      const hash3 = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + phase) * 43758.5453; return s - Math.floor(s); };
      const pts = verts.map(([vx, vy, vz]) => {
        const lumps = 0.11 * (hash3(vx * 3.1, vy * 3.1, vz * 3.1) - 0.5) + 0.06 * (hash3(vx * 7.3, vy * 7.3, vz * 7.3) - 0.5);
        const bump = 1.0 + 0.17 * Math.sin(vx * 4.2 + phase) * Math.cos(vz * 4.5 - phase) + 0.10 * Math.sin(vy * 5.0 + cx) + lumps;
        const squashY = vy < 0 ? ry * 0.72 : ry;
        return [cx + vx * rx * bump, cy + vy * squashY * bump, cz + vz * rz * bump];
      });
      const cols = verts.map(([, vy]) => {
        // Organic vertical crown shading: darker AO underside, warm sunlit outer top
        const grad = 0.74 + 0.36 * (vy * 0.5 + 0.5);
        return [Math.min(1, m[0] * grad), Math.min(1, m[1] * grad), Math.min(1, m[2] * grad)];
      });
      for (const [a, b, c] of tris) {
        this.pushRawTri(pts[a], pts[b], pts[c], verts[a], verts[b], verts[c], cols[a], cols[b], cols[c], m[3], m[3], m[3]);
      }
    }

    addBuilding(cx, cz, width, depth, angleDeg, wallH, roofH, roofType, roofMat, wallMat, hasSolar, glassBuilder) {
      const rad = angleDeg * Math.PI / 180;
      const c = Math.cos(rad), s = Math.sin(rad);
      const tx = (lx, ly, lz) => [cx + lx * c - lz * s, ly, cz + lx * s + lz * c];

      // Grounded concrete foundation plinth + perimeter walkway apron
      this.addBox(cx, 0.22, cz, width + 1.1, 0.44, depth + 1.1, angleDeg, 'concrete_yard');
      const baseY = 0.44;
      this.addBox(cx, baseY + wallH * 0.5, cz, width, wallH, depth, angleDeg, wallMat);

      // Architectural windows with recessed frame sills/headers (glass routed to Phase 2 IOR 1.50 pass!)
      if (width >= 8.0 && wallH >= 2.8) {
        const winTarget = glassBuilder || this;
        const winY = baseY + wallH * 0.58;
        const winH = Math.min(1.25, wallH * 0.34);
        const numWin = Math.max(2, Math.floor(width / 4.2));
        const spacing = (width - 2.0) / numWin;
        const winW = Math.min(2.2, spacing * 0.62);
        for (let i = 0; i < numWin; i++) {
          const lx = -(width - 2.0) * 0.5 + (i + 0.5) * spacing;
          for (const side of [-1, 1]) {
            const zFace = side * (depth * 0.5 + 0.05);
            const wpos = tx(lx, winY, zFace + side * 0.03);
            winTarget.addBox(wpos[0], wpos[1], wpos[2], winW, winH, 0.08, angleDeg, 'window_glass');
            // Subtle dark aluminium window sill & top lintel trim
            const sillPos = tx(lx, winY - winH * 0.54, zFace + side * 0.06);
            this.addBox(sillPos[0], sillPos[1], sillPos[2], winW + 0.22, 0.11, 0.16, angleDeg, 'metal_post');
            const topPos = tx(lx, winY + winH * 0.54, zFace + side * 0.05);
            this.addBox(topPos[0], topPos[1], topPos[2], winW + 0.22, 0.09, 0.14, angleDeg, 'metal_post');
          }
        }
      }

      const ov = 0.95;
      const hw = width * 0.5 + ov, hd = depth * 0.5 + ov;
      const ry0 = baseY + wallH, ry1 = ry0 + roofH;
      const c0 = tx(-hw, ry0, -hd), c1 = tx(hw, ry0, -hd);
      const c2 = tx(hw, ry0, hd),   c3 = tx(-hw, ry0, hd);

      if (roofType === 'hip') {
        if (width >= depth) {
          const rhw = Math.max(0.2, (width - depth) * 0.5);
          const r0 = tx(-rhw, ry1, 0), r1 = tx(rhw, ry1, 0);
          this.addQuad(c1, c0, r0, r1, roofMat);
          this.addQuad(c3, c2, r1, r0, roofMat);
          this.addTri(c2, c1, r1, roofMat);
          this.addTri(c0, c3, r0, roofMat);
          this.addBox(cx, ry1 + 0.08, cz, rhw * 2.0 + 0.3, 0.18, 0.32, angleDeg, 'metal_post');
        } else {
          const rhd = Math.max(0.2, (depth - width) * 0.5);
          const r0 = tx(0, ry1, -rhd), r1 = tx(0, ry1, rhd);
          this.addQuad(c0, c3, r1, r0, roofMat);
          this.addQuad(c2, c1, r0, r1, roofMat);
          this.addTri(c1, c0, r0, roofMat);
          this.addTri(c3, c2, r1, roofMat);
          this.addBox(cx, ry1 + 0.08, cz, 0.32, 0.18, rhd * 2.0 + 0.3, angleDeg, 'metal_post');
        }
        this.addQuad(c0, c1, c2, c3, 'wall_light_grey');
      } else {
        const r0 = tx(-hw, ry1, 0), r1 = tx(hw, ry1, 0);
        this.addQuad(c1, c0, r0, r1, roofMat);
        this.addQuad(c3, c2, r1, r0, roofMat);
        // Architectural roof ridge cap
        this.addBox(cx, ry1 + 0.07, cz, hw * 2.0 + 0.1, 0.16, 0.30, angleDeg, 'metal_post');
        const w0 = tx(-width * 0.5, ry0, -depth * 0.5), w1 = tx(width * 0.5, ry0, -depth * 0.5);
        const w2 = tx(width * 0.5, ry0, depth * 0.5),   w3 = tx(-width * 0.5, ry0, depth * 0.5);
        const wr0 = tx(-width * 0.5, ry1, 0), wr1 = tx(width * 0.5, ry1, 0);
        this.addTri(w1, w2, wr1, wallMat);
        this.addTri(w3, w0, wr0, wallMat);
        this.addQuad(c0, c1, c2, c3, 'wall_light_grey');

        // Rooftop industrial HVAC / exhaust vents on non-solar mid/large buildings
        // Procedural rooftop plant: rule-based row of AC units (count scales with roof length)
        // with a stack on every second unit. Heights follow the gable slope so nothing floats.
        if (!hasSolar && width >= 8.0) {
          const unitCols = Math.max(1, Math.floor(width / 9.0));
          for (let ui = 0; ui < unitCols; ui++) {
            const fx = -0.5 + (ui + 0.5) / unitCols;
            const lx = width * fx * 0.9;
            const lz = depth * (ui % 2 ? 0.22 : -0.22);
            const surfY = ry0 + roofH * Math.max(0, 1 - Math.abs(lz) / hd);
            const unit = tx(lx, surfY + 0.375, lz);
            this.addBox(unit[0], unit[1], unit[2], 1.6, 0.75, 1.2, angleDeg, 'wall_industrial');
            if (ui % 2 === 0) {
              const sz = lz - 1.1;
              const sBase = ry0 + roofH * Math.max(0, 1 - Math.abs(sz) / hd) - 0.2;
              const st = tx(lx + 1.2, sBase, sz);
              this.addCylinder(st[0], st[1], st[2], 0.22, 0.22, 1.6 + roofH * 0.2, 8, 'metal_post');
            }
          }
        }

        if (hasSolar) {
          const slopeAng = Math.atan2(roofH, hd);
          const cols = Math.max(3, Math.floor((width - 2.0) / 3.8));
          const colW = (width - 2.4) / cols;
          const panelW = colW * 0.84;
          const offsetN = 0.24;
          for (const side of [-1, 1]) {
            const ny = Math.cos(slopeAng), nz = side * Math.sin(slopeAng);
            for (let ci = 0; ci < cols; ci++) {
              const lx0 = -(width - 2.4) * 0.5 + ci * colW + (colW - panelW) * 0.5;
              const lx1 = lx0 + panelW;
              for (const [padX, padT, off, mKey] of [[0.14, -0.02, offsetN - 0.06, 'solar_frame'], [0.00, 0.00, offsetN, 'solar_panel']]) {
                const px0 = lx0 - padX, px1 = lx1 + padX;
                const pt0 = Math.max(0.06, 0.14 + padT), pt1 = Math.min(0.94, 0.86 - padT);
                const zA = side * hd * pt0 + nz * off, yA = ry1 - roofH * pt0 + ny * off;
                const zB = side * hd * pt1 + nz * off, yB = ry1 - roofH * pt1 + ny * off;
                const p0 = tx(px0, yA, zA), p1 = tx(px1, yA, zA);
                const p2 = tx(px1, yB, zB), p3 = tx(px0, yB, zB);
                if (side > 0) this.addQuad(p3, p2, p1, p0, mKey);
                else this.addQuad(p0, p1, p2, p3, mKey);
              }
            }
          }
        }
      }
    }

    addPickup(vx, vz, ang, bodyMat = 'vehicle_white', beacon = true) {
      this.addBox(vx, 0.72, vz, 4.8, 0.75, 1.85, ang, bodyMat);
      const rad = ang * Math.PI / 180;
      const cxC = vx + 0.45 * Math.cos(rad), czC = vz + 0.45 * Math.sin(rad);
      this.addBox(cxC, 1.42, czC, 2.0, 0.72, 1.68, ang, 'window_glass');
      this.addBox(cxC, 1.82, czC, 1.85, 0.12, 1.62, ang, bodyMat);
      if (beacon) this.addBox(cxC, 1.98, czC, 0.35, 0.22, 0.95, ang, 'vehicle_orange');
      const hlX = vx + 2.42 * Math.cos(rad), hlZ = vz + 2.42 * Math.sin(rad);
      this.addBox(hlX, 0.75, hlZ, 0.10, 0.22, 1.4, ang, 'lamp_bulb');
      for (const lx of [-1.45, 1.45]) {
        for (const lz of [-0.90, 0.90]) {
          const wx = vx + lx * Math.cos(rad) - lz * Math.sin(rad);
          const wz = vz + lx * Math.sin(rad) + lz * Math.cos(rad);
          this.addBox(wx, 0.38, wz, 0.72, 0.72, 0.30, ang, 'vehicle_dark');
        }
      }
    }

    addBus(vx, vz, ang) {
      this.addBox(vx, 1.55, vz, 9.2, 2.3, 2.45, ang, 'vehicle_bus');
      this.addBox(vx, 2.00, vz, 8.6, 0.85, 2.50, ang, 'window_glass');
      this.addBox(vx, 2.75, vz, 9.0, 0.18, 2.38, ang, 'vehicle_white');
      const rad = ang * Math.PI / 180;
      const hlX = vx + 4.62 * Math.cos(rad), hlZ = vz + 4.62 * Math.sin(rad);
      this.addBox(hlX, 0.90, hlZ, 0.10, 0.28, 1.9, ang, 'lamp_bulb');
    }

    addOilPalm(wx, wz, groundY, sc) {
      const h = 5.4 * sc;
      const y0 = groundY - 0.30;
      this.addCylinder(wx, y0, wz, 0.38 * sc, 0.22 * sc, h + 0.30, 6, 'trunk_wood');
      const crownY = groundY + h + 0.15;
      const baseAng = randRange(0, 45);
      // 2-tier graceful arched 10-frond oil palm crown (4 upper upright + 6 lower sweeping)
      const tiers = [
        { count: 6, angOff: 0,  len: 4.5 * sc, rise: 1.05 * sc, droop: -0.95 * sc, w: 0.92 * sc, mat: 'foliage_palm' },
        { count: 4, angOff: 30, len: 3.3 * sc, rise: 1.85 * sc, droop:  0.55 * sc, w: 0.76 * sc, mat: 'foliage_mid' },
      ];
      for (const tier of tiers) {
        for (let fi = 0; fi < tier.count; fi++) {
          const a = (baseAng + tier.angOff + fi * (360 / tier.count) + randRange(-8, 8)) * Math.PI / 180;
          const ca = Math.cos(a), sa = Math.sin(a), pa = -sa, pb = ca;
          const L = tier.len, W = tier.w;
          const p0 = [wx, crownY, wz];
          const p1L = [wx + ca*L*0.32 + pa*W*0.75, crownY + tier.rise*0.72, wz + sa*L*0.32 + pb*W*0.75];
          const p1R = [wx + ca*L*0.32 - pa*W*0.75, crownY + tier.rise*0.72, wz + sa*L*0.32 - pb*W*0.75];
          const p2L = [wx + ca*L*0.70 + pa*W*0.95, crownY + tier.rise*0.95 + tier.droop*0.25, wz + sa*L*0.70 + pb*W*0.95];
          const p2R = [wx + ca*L*0.70 - pa*W*0.95, crownY + tier.rise*0.95 + tier.droop*0.25, wz + sa*L*0.70 - pb*W*0.95];
          const pTip = [wx + ca*L, crownY + tier.droop, wz + sa*L];
          // Double-sided curved frond arch
          this.addTri(p0, p1L, p1R, tier.mat);
          this.addQuad(p1R, p1L, p2L, p2R, tier.mat);
          this.addTri(p2R, p2L, pTip, tier.mat);
          this.addTri(p0, p1R, p1L, 'foliage_dark');
          this.addQuad(p1L, p1R, p2R, p2L, 'foliage_dark');
          this.addTri(p2L, p2R, pTip, 'foliage_dark');
        }
      }
    }

    addTropicalTree(wx, wz, groundY, sc, dark) {
      const h = 3.8 * sc;
      const y0 = groundY - 0.30;
      const leanX = randRange(-0.22, 0.22) * sc;
      const leanZ = randRange(-0.22, 0.22) * sc;
      this.addCylinder(wx, y0, wz, 0.32 * sc, 0.18 * sc, h + 0.30, 6, 'trunk_wood');
      const mMain = dark ? 'foliage_dark' : 'foliage_mid';
      const mAlt  = dark ? 'foliage_mid'  : 'foliage_palm';
      // 4 sculpted multi-cluster organic broadleaf puffs (replaces stiff geometric pyramids!)
      const topY = groundY + h + 0.7 * sc;
      this.addFoliageCluster(wx + leanX, topY + 0.8 * sc, wz + leanZ, 2.35 * sc, 1.95 * sc, 2.25 * sc, mMain);
      this.addFoliageCluster(wx + 1.25 * sc, topY - 0.15 * sc, wz + 0.65 * sc, 1.75 * sc, 1.45 * sc, 1.65 * sc, mAlt);
      this.addFoliageCluster(wx - 1.15 * sc, topY - 0.10 * sc, wz + 0.75 * sc, 1.65 * sc, 1.40 * sc, 1.70 * sc, mMain);
      this.addFoliageCluster(wx + 0.15 * sc, topY - 0.25 * sc, wz - 1.15 * sc, 1.80 * sc, 1.50 * sc, 1.60 * sc, mAlt);
      // Procedural leaf sprigs: small puffs on a jittered ring so the silhouette is ragged, not a ball
      const sprigs = 3 + Math.floor(rand() * 2);
      for (let i = 0; i < sprigs; i++) {
        const a = (i / sprigs) * Math.PI * 2 + randRange(-0.3, 0.3);
        const d = 2.7 * sc;
        this.addFoliageCluster(wx + Math.cos(a) * d, topY - 0.4 * sc + randRange(-0.2, 0.5) * sc, wz + Math.sin(a) * d,
          0.95 * sc, 0.78 * sc, 0.92 * sc, i % 2 ? mAlt : mMain, 1);
      }
    }

    // Signature Starbucks-inspired Coffeehouse with circular green siren medallion logo & drive-thru
    addStarbucksCafe(cx, cz, angleDeg, glassBuilder) {
      const rad = angleDeg * Math.PI / 180;
      const c = Math.cos(rad), s = Math.sin(rad);
      const tx = (lx, ly, lz) => [cx + lx * c - lz * s, ly, cz + lx * s + lz * c];

      // Paved café terrace + wooden outdoor patio deck
      this.addBox(cx, 0.14, cz, 30.0, 0.28, 22.0, angleDeg, 'concrete_yard');
      const deckC = tx(-2.0, 0.30, 6.2);
      this.addBox(deckC[0], deckC[1], deckC[2], 18.0, 0.16, 6.5, angleDeg, 'sbux_wood');

      // Main modern coffeehouse body (dark espresso walls + warm wood cladding + emerald fascia)
      const bodyC = tx(0.0, 2.35, -1.2);
      this.addBox(bodyC[0], bodyC[1], bodyC[2], 19.5, 4.4, 11.2, angleDeg, 'sbux_dark');
      const woodBand = tx(0.0, 3.85, -1.2);
      this.addBox(woodBand[0], woodBand[1], woodBand[2], 19.9, 1.15, 11.6, angleDeg, 'sbux_wood');
      // Signature cantilevered dark roof overhang + green accent fascia stripe
      const roofC = tx(0.0, 4.88, -0.4);
      this.addBox(roofC[0], roofC[1], roofC[2], 23.0, 0.55, 14.2, angleDeg, 'roof_charcoal');
      const greenTrim = tx(0.0, 4.90, 6.72);
      this.addBox(greenTrim[0], greenTrim[1], greenTrim[2], 23.1, 0.42, 0.22, angleDeg, 'sbux_green');

      // Floor-to-ceiling refractive glass storefront facing Jalan Provinsi (+Z local)
      if (glassBuilder) {
        const gC = tx(-1.0, 2.05, 4.46);
        glassBuilder.addBox(gC[0], gC[1], gC[2], 15.2, 3.1, 0.16, angleDeg, 'window_glass');
        const gSide = tx(9.82, 2.05, -1.2);
        glassBuilder.addBox(gSide[0], gSide[1], gSide[2], 0.16, 3.1, 8.2, angleDeg, 'window_glass');
      }
      // Drive-thru side shelter canopy
      const dtC = tx(-11.8, 3.9, -1.2);
      this.addBox(dtC[0], dtC[1], dtC[2], 5.6, 0.30, 9.2, angleDeg, 'sbux_dark');
      for (const lz of [-4.8, 2.4]) {
        const p = tx(-14.2, 0.2, lz);
        this.addCylinder(p[0], p[1], p[2], 0.20, 0.20, 3.7, 8, 'sbux_dark');
      }

      // Helper: Circular Emerald-Green Starbucks-style Medallion Logo (front-facing disc + glowing crown/ring)
      const addMedallion = (lx, ly, lz, radius, horizFlat = false) => {
        const mPos = tx(lx, ly, lz);
        if (horizFlat) {
          // Rooftop top-down recognizable circular green emblem!
          this.addCylinder(mPos[0], ly, mPos[2], radius, radius, 0.24, 18, 'sbux_green');
          this.addCylinder(mPos[0], ly + 0.14, mPos[2], radius * 0.78, radius * 0.78, 0.16, 18, 'logo_white');
          this.addCylinder(mPos[0], ly + 0.22, mPos[2], radius * 0.62, radius * 0.62, 0.14, 18, 'sbux_green');
          this.addCylinder(mPos[0], ly + 0.29, mPos[2], radius * 0.30, radius * 0.12, 0.14, 6, 'logo_white');
        } else {
          // Vertical illuminated circular medallion facing street (+Z local)
          const segs = 16;
          const addDiscLayer = (radD, zOff, matKey) => {
            const ctr = tx(lx, ly, lz + zOff);
            for (let i = 0; i < segs; i++) {
              const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
              const p1 = tx(lx + Math.cos(a0) * radD, ly + Math.sin(a0) * radD, lz + zOff);
              const p2 = tx(lx + Math.cos(a1) * radD, ly + Math.sin(a1) * radD, lz + zOff);
              this.addTri(ctr, p1, p2, matKey);
              this.addTri(ctr, p2, p1, matKey);
            }
          };
          addDiscLayer(radius, 0.00, 'sbux_green');
          addDiscLayer(radius * 0.80, 0.08, 'logo_white');
          addDiscLayer(radius * 0.64, 0.14, 'sbux_green_glow');
          // Stylized central white star/siren crest
          addDiscLayer(radius * 0.32, 0.20, 'logo_white');
        }
      };

      // Prominent Front Roof Parapet Medallion + Rooftop Aerial Medallion + Roadside Pylon Totem
      const parap = tx(0.0, 6.2, 6.35);
      this.addBox(parap[0], parap[1], parap[2], 6.4, 2.3, 0.45, angleDeg, 'sbux_dark');
      addMedallion(0.0, 6.35, 6.65, 1.55, false);
      addMedallion(0.0, 5.18, -0.8, 3.6, true); // Crisp green circular logo visible from top-down!

      // Roadside tall pylon sign right next to Jalan Provinsi
      const pyBase = tx(12.2, 0.2, 8.6);
      this.addCylinder(pyBase[0], pyBase[1], pyBase[2], 0.32, 0.26, 7.6, 8, 'sbux_dark');
      const pyBox = tx(12.2, 6.8, 8.6);
      this.addBox(pyBox[0], pyBox[1], pyBox[2], 3.0, 3.0, 0.55, angleDeg, 'sbux_green');
      addMedallion(12.2, 6.8, 8.92, 1.25, false);

      // 3 Emerald-Green Outdoor Patio Umbrellas
      for (const ux of [-7.0, -2.0, 3.0]) {
        const umb = tx(ux, 0.35, 7.4);
        this.addCylinder(umb[0], umb[1], umb[2], 0.08, 0.08, 2.5, 6, 'metal_post');
        this.addCylinder(umb[0], umb[1] + 2.45, umb[2], 1.65, 0.12, 0.55, 8, 'sbux_green');
      }
    }

    // Signature Richeese Factory-inspired Flagship QSR Complex with Crimson Red & Cheesy Gold Logo
    addRicheeseFactory(cx, cz, angleDeg, glassBuilder) {
      const rad = angleDeg * Math.PI / 180;
      const c = Math.cos(rad), s = Math.sin(rad);
      const tx = (lx, ly, lz) => [cx + lx * c - lz * s, ly, cz + lx * s + lz * c];

      // Large QSR concrete plaza + drive-thru asphalt loop
      this.addBox(cx, 0.14, cz, 56.0, 0.28, 38.0, angleDeg, 'concrete_yard');
      const dtLane = tx(0.0, 0.17, 14.5);
      this.addBox(dtLane[0], dtLane[1], dtLane[2], 52.0, 0.08, 6.5, angleDeg, 'asphalt');

      // Main Flagship Richeese Dining Hall (Crimson Red + Charcoal + Cheesy Golden-Yellow Fascia)
      const mainC = tx(-4.0, 3.1, 0.0);
      this.addBox(mainC[0], mainC[1], mainC[2], 36.0, 5.9, 19.0, angleDeg, 'sbux_dark');
      // Signature Crimson Red Upper Band & Bold Golden-Yellow Cheese Stripe
      const redBand = tx(-4.0, 5.25, 0.0);
      this.addBox(redBand[0], redBand[1], redBand[2], 36.8, 1.9, 19.8, angleDeg, 'richeese_red');
      const goldBand = tx(-4.0, 4.18, 0.0);
      this.addBox(goldBand[0], goldBand[1], goldBand[2], 37.1, 0.48, 20.1, angleDeg, 'richeese_glow');
      // Crimson Red Roof Slab with bold Yellow-Gold Border Trim
      const roofC = tx(-4.0, 6.35, 0.0);
      this.addBox(roofC[0], roofC[1], roofC[2], 37.4, 0.45, 20.4, angleDeg, 'richeese_red');
      const roofInner = tx(-4.0, 6.60, 0.0);
      this.addBox(roofInner[0], roofInner[1], roofInner[2], 33.0, 0.18, 16.0, angleDeg, 'roof_charcoal');

      // Secondary Kitchen / Delivery Wing on the East
      const wingC = tx(20.0, 2.55, -2.5);
      this.addBox(wingC[0], wingC[1], wingC[2], 14.0, 4.8, 16.5, angleDeg, 'wall_cream');
      const wingRoof = tx(20.0, 5.15, -2.5);
      this.addBox(wingRoof[0], wingRoof[1], wingRoof[2], 14.8, 0.50, 17.2, angleDeg, 'richeese_red');

      // Wide Dining Storefront Refractive Glass (+Z facing Jalan Provinsi)
      if (glassBuilder) {
        const gFront = tx(-4.0, 2.05, 9.62);
        glassBuilder.addBox(gFront[0], gFront[1], gFront[2], 29.0, 3.2, 0.18, angleDeg, 'window_glass');
        const gWest = tx(-22.12, 2.05, 0.0);
        glassBuilder.addBox(gWest[0], gWest[1], gWest[2], 0.18, 3.2, 13.0, angleDeg, 'window_glass');
      }
      // Entrance Crimson Canopy Overhang
      const canC = tx(-4.0, 3.85, 11.4);
      this.addBox(canC[0], canC[1], canC[2], 14.5, 0.40, 3.8, angleDeg, 'richeese_red');

      // Iconic Richeese-style Bold Red/Yellow Crown Crest Logo (Roof Top-Down + Front Fascia + Tall Totem)
      // 1. Huge Rooftop Aerial Crest (Red shield + Glowing Cheesy Gold emblem)
      const topRed = tx(-4.0, 6.82, 0.0);
      this.addBox(topRed[0], topRed[1], topRed[2], 16.0, 0.30, 9.2, angleDeg, 'richeese_red');
      const topGold = tx(-4.0, 7.05, 0.0);
      this.addBox(topGold[0], topGold[1], topGold[2], 13.0, 0.25, 6.2, angleDeg, 'richeese_gold');
      const topCrown = tx(-4.0, 7.22, 0.0);
      this.addCylinder(topCrown[0], topCrown[1], topCrown[2], 2.4, 2.4, 0.22, 8, 'richeese_red');
      this.addCylinder(topCrown[0], topCrown[1] + 0.14, topCrown[2], 1.35, 1.35, 0.18, 6, 'richeese_glow');

      // 2. Elevated Front Parapet Glowing Lightbox Emblem
      const signBack = tx(-4.0, 7.85, 9.65);
      this.addBox(signBack[0], signBack[1], signBack[2], 14.0, 2.7, 0.55, angleDeg, 'richeese_red');
      const signGold = tx(-4.0, 7.85, 9.98);
      this.addBox(signGold[0], signGold[1], signGold[2], 12.2, 1.85, 0.22, angleDeg, 'richeese_glow');
      const signCore = tx(-4.0, 7.85, 10.14);
      this.addBox(signCore[0], signCore[1], signCore[2], 9.0, 0.85, 0.16, angleDeg, 'richeese_red_glow');

      // 3. Tall Roadside Richeese Totem Pylon facing Jalan Provinsi
      const totBase = tx(-21.5, 0.2, 15.2);
      this.addCylinder(totBase[0], totBase[1], totBase[2], 0.42, 0.34, 9.5, 8, 'richeese_red');
      const totPanel = tx(-21.5, 8.2, 15.2);
      this.addBox(totPanel[0], totPanel[1], totPanel[2], 4.8, 3.6, 0.70, angleDeg, 'richeese_red');
      const totGlow = tx(-21.5, 8.2, 15.58);
      this.addBox(totGlow[0], totGlow[1], totGlow[2], 3.9, 2.5, 0.16, angleDeg, 'richeese_glow');
      const totBar = tx(-21.5, 8.2, 15.70);
      this.addBox(totBar[0], totBar[1], totBar[2], 2.8, 0.85, 0.12, angleDeg, 'richeese_red_glow');
    }

    // Heavy-Vehicle Mining WASH PAD (Drive-Through South Bay, 3 Yellow Spray Gantries, North Utility Tanks)
    addWashPad(cx, cz, angleDeg) {
      const rad = angleDeg * Math.PI / 180;
      const c = Math.cos(rad), s = Math.sin(rad);
      const tx = (lx, ly, lz) => [cx + lx * c - lz * s, ly, cz + lx * s + lz * c];

      // Main reinforced concrete slab + wet glossy wash bay apron (beneath asphalt Y=0.17 to avoid Z-fighting)
      const slabC = tx(-1.0, 0.08, -2.5);
      this.addBox(slabC[0], slabC[1], slabC[2], 38.0, 0.16, 33.0, angleDeg, 'concrete_yard');
      const wetBayN = tx(-2.0, 0.11, -4.7);
      this.addBox(wetBayN[0], wetBayN[1], wetBayN[2], 30.0, 0.12, 8.6, angleDeg, 'wash_wet_slab');

      // Safety yellow perimeter guide curbs along both wash lanes (cleanly flanking the South drive-through bay!)
      for (const lz of [-9.4, 0.0, 9.4]) {
        const curb = tx(-2.0, 0.36, lz);
        this.addBox(curb[0], curb[1], curb[2], 29.0, 0.34, 0.65, angleDeg, 'road_yellow');
      }

      // 3 Overhead High-Pressure Steel Spray Gantry Arches spanning both wash lanes
      for (const gx of [-12.0, -2.0, 8.0]) {
        for (const gz of [-9.4, 0.0, 9.4]) {
          const post = tx(gx, 0.20, gz);
          this.addCylinder(post[0], post[1], post[2], 0.28, 0.25, 6.2, 8, 'road_yellow');
        }
        const beam = tx(gx, 6.45, 0.0);
        this.addBox(beam[0], beam[1], beam[2], 0.68, 0.68, 19.6, angleDeg, 'road_yellow');
        // High-pressure spray boom lights
        const lamp = tx(gx, 6.02, -4.6);
        this.addBox(lamp[0], lamp[1], lamp[2], 0.45, 0.22, 1.4, angleDeg, 'lamp_bulb');
        const lamp2 = tx(gx, 6.02, 4.6);
        this.addBox(lamp2[0], lamp2[1], lamp2[2], 0.45, 0.22, 1.4, angleDeg, 'lamp_bulb');
      }

      // Pump house shed + 2 tall pressurized blue water tanks neatly aligned on the NORTH utility flank (lz = -14.2)
      const pump = tx(-7.5, 1.60, -14.2);
      this.addBox(pump[0], pump[1], pump[2], 7.4, 3.0, 5.4, angleDeg, 'wall_industrial');
      const pumpRoof = tx(-7.5, 3.25, -14.2);
      this.addBox(pumpRoof[0], pumpRoof[1], pumpRoof[2], 8.0, 0.35, 6.0, angleDeg, 'roof_slate');
      for (const txOff of [2.5, 8.6]) {
        const tank = tx(txOff, 0.16, -14.2);
        this.addCylinder(tank[0], tank[1], tank[2], 2.25, 2.25, 5.4, 14, 'wash_tank');
        this.addCylinder(tank[0], tank[1] + 5.4, tank[2], 2.25, 0.35, 0.75, 14, 'roof_silver');
      }
    }

    // Iconic BIB CAMP Main Entry/Exit Gate Portal Arch spanning gate_main (Start / Finish Line!)
    addMainGateArch(ax, az, bx, bz) {
      const dx = bx - ax, dz = bz - az;
      const len = Math.hypot(dx, dz) || 1;
      const ux = dx / len, uz = dz / len;
      const nx = -uz, nz = ux;
      // Place portal arch 58% along gate_main, safely flanking the 10.4m road at +/- 6.2m
      const mx = ax + ux * (len * 0.58), mz = az + uz * (len * 0.58);
      const angDeg = Math.atan2(nz, nx) * 180 / Math.PI;
      const span = 13.0;
      for (const side of [-span * 0.5, span * 0.5]) {
        const px = mx + nx * side, pz = mz + nz * side;
        this.addBox(px, 0.45, pz, 1.35, 0.90, 1.35, angDeg, 'concrete_yard');
        this.addBox(px, 3.45, pz, 0.85, 5.80, 0.85, angDeg, 'sbux_dark');
        this.addBox(px, 5.85, pz, 0.95, 0.45, 0.95, angDeg, 'road_yellow');
      }
      // Overhead steel gantry header beam (clear height 5.6m — trucks & cars drive freely beneath!)
      this.addBox(mx, 6.25, mz, span + 1.4, 1.35, 1.05, angDeg, 'sbux_dark');
      // Illuminated emerald-gold-white BIB CAMP header fascia on both sides (Entry & Exit)
      for (const face of [-0.56, 0.56]) {
        const fx = mx + ux * face, fz = mz + uz * face;
        this.addBox(fx, 6.25, fz, span - 1.2, 0.96, 0.14, angDeg, 'sbux_green_glow');
        this.addBox(fx + ux * (face > 0 ? 0.08 : -0.08), 6.28, fz + uz * (face > 0 ? 0.08 : -0.08), span - 2.8, 0.44, 0.08, angDeg, 'logo_white');
      }
      // Top safety gold trim & dual HDR warning beacons
      this.addBox(mx, 7.02, mz, span + 1.6, 0.22, 1.15, angDeg, 'richeese_glow');
      for (const side of [-span * 0.45, span * 0.45]) {
        this.addCylinder(mx + nx * side, 7.12, mz + nz * side, 0.24, 0.18, 0.42, 8, 'vehicle_orange');
      }
    }
  }

  function buildWorld(terrainSys) {
    const g = new GeometryBuilder();
    const glassG = new GeometryBuilder();
    const roadNet = global.BIBRoadNetwork || null;
    const colliders = [];
    const addCol = (cx, cz, width, depth, angleDeg = 0, tag = 'obstacle') => {
      colliders.push({ cx, cz, width, depth, angleDeg, tag });
    };

    // 1. Phase 1 Subdivided Vertex-Displaced Terrain (96x144 quads + smooth computeVertexNormals)
    terrainSys.appendDisplacedTerrain(g, WORLD_W, WORLD_H, 96, 144);

    // 2. CAMP GOLF COURSE (Z17): 100% Open Golf Course — ZERO buildings, 3 Putting Greens, Flags & Sand Bunkers!
    const GOLF_GREENS = [
      [348, 504, 9.2],
      [296, 536, 8.4],
      [344, 566, 9.6],
    ];
    for (const [gpx, gpy, grad] of GOLF_GREENS) {
      const [gx, gz] = pxToWorld(gpx, gpy);
      const golfY = terrainSys.sampleTerrainHeight(gx, gz);
      g.addCylinder(gx, golfY + 0.02, gz, grad, grad, 0.09, 18, 'grass_fairway');
      g.addCylinder(gx, golfY + 0.10, gz, 0.08, 0.06, 4.0, 6, 'metal_post');
      g.addTri([gx, golfY + 4.10, gz], [gx, golfY + 3.22, gz], [gx + 1.8, golfY + 3.66, gz], 'accent_flag');
      g.addTri([gx, golfY + 4.10, gz], [gx + 1.8, golfY + 3.66, gz], [gx, golfY + 3.22, gz], 'accent_flag');
    }
    // Sculpted white sand bunkers across CAMP GOLF COURSE
    for (const [spx, spy, srad] of [[322, 488, 6.2], [282, 558, 5.8], [322, 578, 6.8], [364, 534, 5.4]]) {
      const [sx, sz] = pxToWorld(spx, spy);
      if (roadNet && roadNet.isNearRoad(sx, sz, srad + 1.5)) continue;
      const sy = terrainSys.sampleTerrainHeight(sx, sz);
      g.addCylinder(sx, sy - 0.04, sz, srad, srad * 0.85, 0.12, 14, 'sand_bank');
    }

    // 3. Merged Single CAMP POOL Basin (Z16 — Twin Ponds merged into ONE cohesive large lagoon!)
    const [poolX, poolZ] = pxToWorld(182, 532);
    const pondCenters = [[poolX, poolZ, 54.0]];
    // Natural sandy cove extending gently into the northern edge of CAMP POOL
    const [sbx, sbz] = pxToWorld(182, 502);
    g.addCylinder(sbx, -0.78, sbz, 8.8, 5.6, 0.72, 16, 'sand_bank');

    // 4. Displaced Natural Rock Boulders (auto-filtered so ZERO rocks encroach on any black asphalt road!)
    const BOULDERS = [
      // Perimeter boulders around unified CAMP POOL
      [112, 504, 3.4, 1.9, 2.8, 1.1], [118, 492, 2.3, 1.3, 2.0, 2.3],
      [154, 488, 2.8, 1.6, 2.4, 3.7], [218, 492, 3.0, 1.7, 2.5, 4.9],
      [178, 572, 3.1, 1.6, 2.6, 6.1], [244, 512, 3.3, 1.9, 2.7, 7.3],
      [246, 546, 2.6, 1.4, 2.2, 8.5], [128, 566, 2.9, 1.6, 2.4, 9.2],
      // Perimeter laterite & Kebun Karet boulders
      [368, 304, 4.0, 2.2, 3.2, 10.9], [368, 412, 3.8, 2.1, 3.1, 12.1],
      [272, 424, 3.2, 1.8, 2.6, 14.5], [46, 178, 2.9, 1.6, 2.4, 15.7], [46, 304, 3.0, 1.6, 2.4, 16.9],
      // Submerged & half-submerged riverbed boulders inside unified CAMP POOL (showcase caustics & refraction!)
      [142, 522, 2.8, 1.1, 2.4, 21.3], [168, 542, 3.2, 1.0, 2.6, 22.7],
      [194, 524, 2.9, 1.0, 2.5, 24.1], [218, 540, 3.0, 1.0, 2.5, 26.9],
      [152, 554, 2.4, 0.9, 2.1, 28.3], [204, 556, 2.5, 0.9, 2.2, 29.7],
    ];
    for (const [px, py, rx, ry, rz, sv] of BOULDERS) {
      const [bx, bz] = pxToWorld(px, py);
      if (roadNet && roadNet.isNearRoad(bx, bz, Math.max(rx, rz) + 1.4)) continue;
      terrainSys.appendDisplacedBoulder(g, bx, bz, rx, ry, rz, sv);
      if (terrainSys.sampleTerrainHeight(bx, bz) > WATER_Y + 0.05) {
        addCol(bx, bz, rx * 1.45, rz * 1.45, 0, 'boulder');
      }
    }

    // 5. Concrete Parking Aprons (Parkiran Plaza Z05 & MABES Z08) beneath the Black Asphalt Road Network
    g.addGroundQuad([[164,122],[274,174],[248,212],[144,158]].map(p => pxToWorld(...p)), 0.10, 'concrete_yard');
    for (let i = 0; i < 8; i++) {
      const f = 0.16 + i * 0.095, bx = 166 + 88 * f, by = 136 + 44 * f;
      const pA = pxToWorld(bx, by), pB = pxToWorld(bx - 5, by + 8);
      if (roadNet && (roadNet.isNearRoad(pA[0], pA[1], 0.4) || roadNet.isNearRoad(pB[0], pB[1], 0.4))) continue;
      g.addRoadStrip(pA, pB, 0.22, 0.13, 'road_marking');
    }
    g.addGroundQuad([[264,202],[344,218],[298,282],[242,262]].map(p => pxToWorld(...p)), 0.10, 'concrete_yard');

    // 6. COMPLETE INTERCONNECTED BLACK ASPHALT ROAD NETWORK (Connecting ALL 17 Zones Z01..Z17!)
    const hy0 = pxToWorld(0, 8), hy1 = pxToWorld(387, 192);
    const hdx = hy1[0] - hy0[0], hdz = hy1[1] - hy0[1], hlen = Math.hypot(hdx, hdz);
    const ux = hdx / hlen, uz = hdz / hlen, hnx = -uz, hnz = ux;
    if (roadNet) {
      roadNet.appendRoadNetworkGeometry(g);
    } else {
      g.addRoadStrip(hy0, hy1, 11.4, 0.17, 'asphalt');
    }
    // Iconic Main Gate Entry/Exit Portal Arch spanning gate_main (Z05 Start/Finish Line!)
    const gateA = pxToWorld(256, 130), gateB = pxToWorld(238, 168);
    g.addMainGateArch(gateA[0], gateA[1], gateB[0], gateB[1]);
    {
      const gdx = gateB[0] - gateA[0], gdz = gateB[1] - gateA[1], glen = Math.hypot(gdx, gdz) || 1;
      const gux = gdx / glen, guz = gdz / glen, gnx = -guz, gnz = gux;
      const mx = gateA[0] + gux * (glen * 0.58), mz = gateA[1] + guz * (glen * 0.58);
      for (const side of [-6.5, 6.5]) {
        addCol(mx + gnx * side, mz + gnz * side, 1.35, 1.35, 0, 'gate_pillar');
      }
    }

    // 7. CAMP SPORT ARENA (Z13)
    const [ccx, ccz] = pxToWorld(214, 376);
    const cAng = 37, cRad = cAng * Math.PI / 180, cc = Math.cos(cRad), cs = Math.sin(cRad);
    const ctx = (lx, ly, lz) => [ccx + lx * cc - lz * cs, ly, ccz + lx * cs + lz * cc];
    g.addBox(ccx, 0.14, ccz, 19.5, 0.28, 36.0, cAng, 'court_border');
    g.addBox(ccx, 0.25, ccz, 14.2, 0.12, 26.8, cAng, 'court_green');
    addCol(ccx, ccz, 19.2, 35.6, cAng, 'sport_arena');
    for (const lx of [-5.6, 5.6]) { const p = ctx(lx, 0.33, 0); g.addBox(p[0], p[1], p[2], 0.18, 0.04, 23.6, cAng, 'road_marking'); }
    for (const lz of [-11.8, 11.8, -6.2, 6.2]) { const p = ctx(0, 0.33, lz); g.addBox(p[0], p[1], p[2], 11.4, 0.04, 0.18, cAng, 'road_marking'); }
    { const p = ctx(0, 0.33, 0); g.addBox(p[0], p[1], p[2], 0.18, 0.04, 12.4, cAng, 'road_marking'); }
    { const p = ctx(0, 0.78, 0); g.addBox(p[0], p[1], p[2], 12.4, 0.90, 0.08, cAng, 'road_marking'); }
    for (const lx of [-6.3, 6.3]) { const p = ctx(lx, 0.28, 0); g.addCylinder(p[0], p[1], p[2], 0.10, 0.10, 1.15, 6, 'metal_post'); }
    for (const lx of [-9.4, 9.4]) {
      for (const lz of [-17.5, -8.7, 0, 8.7, 17.5]) { const p = ctx(lx, 0.26, lz); g.addCylinder(p[0], p[1], p[2], 0.09, 0.09, 3.6, 6, 'metal_post'); }
      for (const lz of [-17.5, 17.5]) {
        const p = ctx(lx, 0.26, lz);
        g.addCylinder(p[0], p[1], p[2], 0.15, 0.12, 8.5, 6, 'metal_post');
        g.addBox(p[0], 8.8, p[2], 1.3, 0.5, 0.6, cAng, 'lamp_bulb');
      }
    }

    // 8. Signature BIB CAMP Custom Landmarks: Starbucks (Z03), Richeese Factory (Z04), & WASH PAD (Z14)
    const [sbxC, sbzC] = pxToWorld(208, 66);
    g.addStarbucksCafe(sbxC, sbzC, 25, glassG);
    addCol(sbxC, sbzC - 0.8, 19.8, 11.4, 25, 'starbucks');

    const [rcxC, rczC] = pxToWorld(332, 114);
    g.addRicheeseFactory(rcxC, rczC, 25, glassG);
    addCol(rcxC, rczC, 44.0, 19.4, 25, 'richeese');

    const [wpxC, wpzC] = pxToWorld(316, 362);
    g.addWashPad(wpxC, wpzC, 18);
    {
      const wr = 18 * Math.PI / 180, wc = Math.cos(wr), ws = Math.sin(wr);
      const wtx = (lx, lz) => [wpxC + lx * wc - lz * ws, wpzC + lx * ws + lz * wc];
      const [pmx, pmz] = wtx(-7.5, -14.2); addCol(pmx, pmz, 7.6, 5.6, 18, 'wash_pump');
      for (const txOff of [2.5, 8.6]) { const [tx, tz] = wtx(txOff, -14.2); addCol(tx, tz, 4.4, 4.4, 0, 'wash_tank'); }
      for (const gx of [-12.0, -2.0, 8.0]) {
        for (const gz of [-9.4, 0.0, 9.4]) {
          const [px, pz] = wtx(gx, gz);
          addCol(px, pz, 0.72, 0.72, 0, 'wash_post');
        }
      }
    }

    // 9. BIB CAMP Architectural Buildings (Office Legend merged, Canteen, Mabes, Camps, 3 Twin Camps 14/15/16; 0 buildings in Golf Course!)
    const BUILDINGS = [
      // Z02 Kebun Karet edge utility sheds
      [68,14,48,15,28,3.8,1.6,'gable','roof_bright','wall_cream',false],
      [86,80,16,13,28,3.2,1.4,'hip','roof_slate','wall_cream',false],
      // Z06 MAIN OFFICE + Gate Security Post
      [186,198,52,46,37,5.6,3.6,'hip','roof_silver','wall_cream',false],
      [154,158,18,15,37,3.4,1.5,'gable','roof_silver','wall_cream',false],
      // Z07: 1 Merged North Building = OFFICE LEGEND (solar) + 1 South Building = CANTEEN (solar)
      [232,240,52,44,127,4.6,2.2,'gable','roof_bright','wall_light_grey',true],
      [193,274,68,20,37,4.0,2.0,'gable','roof_charcoal','wall_cream',true],
      // Z08 MABES (Eastern operational complex)
      [272,182,22,11,30,3.0,1.4,'hip','roof_red','wall_cream',false],
      [294,200,26,15,37,3.8,1.7,'gable','roof_bright','wall_light_grey',false],
      [292,220,24,14,37,3.8,1.6,'gable','roof_silver','wall_brick',false],
      [322,236,28,16,37,4.2,1.8,'gable','roof_slate','wall_brick',false],
      [346,212,30,22,127,4.6,2.0,'gable','roof_silver','wall_industrial',false],
      [316,256,20,14,37,3.5,1.5,'gable','roof_charcoal','wall_industrial',false],
      // Z09 (4 blocks top to bottom): CAMP BOSS, CAMP 2, CAMP 18, CAMP 3
      [110,218,26,21,37,3.6,1.8,'gable','roof_bright','wall_cream',false],
      [90,245,26,20,37,3.6,1.8,'gable','roof_slate','wall_cream',false],
      [74,266,24,18,37,3.6,1.8,'gable','roof_slate','wall_cream',false],
      [60,286,24,19,37,3.6,1.7,'gable','roof_bright','wall_cream',false],
      // Z10 (6 blocks): CAMP 1, CAMP 19, CAMP 7, CAMP 8, CAMP GM1, CAMP GM2
      [146,242,28,20,37,3.6,1.8,'gable','roof_silver','wall_cream',false],
      [122,272,28,24,37,4.0,2.1,'hip','roof_slate','wall_cream',false],
      [98,304,34,21,127,3.6,1.8,'gable','roof_bright','wall_cream',false],
      [116,330,44,16,37,3.6,1.7,'gable','roof_silver','wall_cream',false],
      [142,348,16,14,37,3.2,1.4,'gable','roof_charcoal','wall_light_grey',false],
      [158,360,14,12,37,3.2,1.4,'gable','roof_silver','wall_light_grey',false],
      // Z11 (5 blocks): Laundry, CAMP 5, CAMP OYO, CAMP 6, CAMP 9
      [20,332,34,15,35,3.5,1.6,'gable','roof_silver','wall_cream',false],
      [62,346,32,18,127,3.6,1.8,'gable','roof_bright','wall_cream',false],
      [82,362,26,16,37,3.6,1.7,'gable','roof_silver','wall_cream',false],
      [108,376,32,16,37,3.6,1.8,'gable','roof_bright','wall_cream',false],
      [134,394,26,17,37,3.6,1.7,'gable','roof_silver','wall_cream',false],
      // Z12 (3 identical twin buildings): CAMP 14, CAMP 15, CAMP 16
      [118,415,24,21,4,3.8,1.9,'gable','roof_silver','wall_cream',false],
      [116,442,24,21,4,3.8,1.9,'gable','roof_silver','wall_cream',false],
      [114,469,24,21,4,3.8,1.9,'gable','roof_silver','wall_cream',false],
    ];
    for (const [px,py,wp,dp,ang,wh,rh,rt,rm,wm,sol] of BUILDINGS) {
      const [wx, wz] = pxToWorld(px, py);
      g.addBuilding(wx, wz, wp * SCALE, dp * SCALE, ang, wh, rh, rt, rm, wm, sol, glassG);
      addCol(wx, wz, wp * SCALE, dp * SCALE, ang, 'building');
    }

    // 10. Parked Vehicles (strictly inside parking bays & North Wash Bay — NEVER blocking black asphalt lanes!)
    for (const [px, py, ang] of [
      [182,158,127],[194,164,127],[206,170,127],[218,176,127],
      [286,258,127],[298,264,127],[308,244,37],
      [314,352,18], // Mining LV parked in North Wash Bay (South Bay is 100% open black asphalt drive-through!)
    ]) {
      const [vx, vz] = pxToWorld(px, py);
      if (roadNet && roadNet.isNearRoad(vx, vz, 1.8)) continue;
      g.addPickup(vx, vz, ang, 'vehicle_white', true);
      addCol(vx, vz, 4.4, 1.9, ang, 'parked_vehicle');
    }
    for (const [px, py, ang] of [[172, 148, 127], [286, 236, 37]]) {
      const [vx, vz] = pxToWorld(px, py);
      if (roadNet && roadNet.isNearRoad(vx, vz, 2.6)) continue;
      g.addBus(vx, vz, ang);
      addCol(vx, vz, 8.8, 2.5, ang, 'parked_bus');
    }

    // Jalan Provinsi Streetlights cleanly placed outside road shoulders (hnx * 7.8m)
    for (const tf of [0.10, 0.26, 0.42, 0.58, 0.74, 0.90]) {
      const lx = hy0[0] + hdx * tf + hnx * 7.8, lz = hy0[1] + hdz * tf + hnz * 7.8;
      if (roadNet && roadNet.isNearRoad(lx, lz, 1.2)) continue;
      g.addCylinder(lx, 0, lz, 0.14, 0.10, 7.5, 6, 'metal_post');
      g.addBox(lx - hnx * 0.85, 7.4, lz - hnz * 0.85, 1.6, 0.22, 0.48, 25, 'lamp_bulb');
      addCol(lx, lz, 0.55, 0.55, 0, 'lamp_post');
    }

    // 11. Vegetation Placed Flush on Displaced Terrain (auto-cleared from ALL black asphalt roads!)
    for (let row = 0, py = 366; py < 588; py += 16, row++) {
      const xOff = (row % 2) ? 8 : 0;
      for (let px = 10 + xOff; px < 104; px += 15) {
        if ((py < 405 && px > 52) || (py > 405 && px > 94)) continue;
        const [wx, wz] = pxToWorld(px + randRange(-2.2, 2.2), py + randRange(-2.2, 2.2));
        if (roadNet && roadNet.isNearRoad(wx, wz, 3.6)) continue;
        g.addOilPalm(wx, wz, terrainSys.sampleTerrainHeight(wx, wz), randRange(0.88, 1.16));
        addCol(wx, wz, 1.1, 1.1, 0, 'tree_trunk');
      }
    }
    for (let py = 42; py < 318; py += 17) {
      for (let px = 10; px < 146; px += 17) {
        if (py < 8 + 0.475 * px + 18) continue;
        const borderX = py >= 130 ? 162 - (py - 130) * 0.73 : 162;
        if (px > borderX - 26) continue;
        const [wx, wz] = pxToWorld(px + randRange(-4, 4), py + randRange(-4, 4));
        if (roadNet && roadNet.isNearRoad(wx, wz, 3.4)) continue;
        g.addTropicalTree(wx, wz, terrainSys.sampleTerrainHeight(wx, wz), randRange(0.95, 1.45), rand() < 0.55);
        addCol(wx, wz, 1.1, 1.1, 0, 'tree_trunk');
      }
    }
    for (let py = 12; py < 74; py += 16) {
      for (let px = 250; px < 378; px += 16) {
        const [wx, wz] = pxToWorld(px + randRange(-3, 3), py + randRange(-3, 3));
        if (roadNet && roadNet.isNearRoad(wx, wz, 3.4)) continue;
        g.addTropicalTree(wx, wz, terrainSys.sampleTerrainHeight(wx, wz), randRange(0.9, 1.35), rand() < 0.5);
        addCol(wx, wz, 1.1, 1.1, 0, 'tree_trunk');
      }
    }
    for (const [px, py] of [
      [166,308],[178,326],[192,338],[154,300],[144,314],[232,200],[242,210],
      [144,176],[128,198],[256,342],[272,324],[294,304],[254,404],
      [278,418],[308,434],[248,484],[262,512],[252,554],[224,584],
      [182,584],[144,582],[274,578],[344,458],[366,466],[268,452]
    ]) {
      const [wx, wz] = pxToWorld(px, py);
      if (roadNet && roadNet.isNearRoad(wx, wz, 3.4)) continue;
      g.addTropicalTree(wx, wz, terrainSys.sampleTerrainHeight(wx, wz), randRange(0.85, 1.30), rand() < 0.4);
      addCol(wx, wz, 1.1, 1.1, 0, 'tree_trunk');
    }

    // Lush multi-puff tropical wetland shrubs framing the single unified CAMP POOL perimeter
    for (const [px, py, sc] of [
      [108,512,1.15],[108,538,1.05],[122,566,1.10],[150,574,1.15],[184,575,1.20],
      [216,574,1.10],[244,560,1.15],[250,532,1.05],[244,504,1.15],[226,488,1.05],
      [196,486,1.00],[164,486,1.05],[136,488,1.10],
    ]) {
      const [wx, wz] = pxToWorld(px, py);
      if (roadNet && roadNet.isNearRoad(wx, wz, 2.4)) continue;
      const gy = terrainSys.sampleTerrainHeight(wx, wz);
      g.addFoliageCluster(wx, gy + 0.52 * sc, wz, 1.35 * sc, 0.78 * sc, 1.25 * sc, 'foliage_dark');
      g.addFoliageCluster(wx + 0.85 * sc, gy + 0.40 * sc, wz + 0.55 * sc, 0.95 * sc, 0.62 * sc, 0.90 * sc, 'foliage_palm');
      g.addFoliageCluster(wx - 0.75 * sc, gy + 0.36 * sc, wz - 0.50 * sc, 0.88 * sc, 0.56 * sc, 0.95 * sc, 'foliage_dark');
    }

    return { opaqueBuilder: g, glassBuilder: glassG, pondCenters, colliders };
  }

  function buildDynamicVehicle(kind) {
    const g = new GeometryBuilder();
    if (kind === 'bus') g.addBus(0, 0, 0);
    else g.addPickup(0, 0, 0, kind === 'orange' ? 'vehicle_orange' : 'vehicle_white', kind !== 'orange');
    return g;
  }

  function initBIBViewer() {
    const canvas = document.getElementById('gl-canvas');
    const gl = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true });
    if (!gl) {
      document.body.innerHTML = '<div class="p-6 text-sm">WebGL tidak didukung pada browser ini.</div>';
      return;
    }

    const procTex = global.BIBProceduralTextures;
    const terrainMod = global.BIBTerrainDisplacement;
    const shaderMod = global.BIBSurfaceShaders;
    const waterMod = global.BIBWaterGlassPipeline;
    const atmosMod = global.BIBLightingAtmosphere;
    const postMod = global.BIBPostProcess;
    const skyDome = global.BIBSkyAtmosphere ? global.BIBSkyAtmosphere.createSkyDome(gl) : null;

    const texSet = procTex.createProceduralTextureSet(gl, 128);
    const terrainSys = terrainMod.createTerrainSystem(pxToWorld, procTex);

    function compileShader(type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh);
        console.error('Opaque shader compile error:', log);
        throw new Error(log);
      }
      return sh;
    }

    const prog = gl.createProgram();
    gl.attachShader(prog, compileShader(gl.VERTEX_SHADER, shaderMod.VERTEX_SHADER));
    gl.attachShader(prog, compileShader(gl.FRAGMENT_SHADER, shaderMod.FRAGMENT_SHADER));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      console.error('Opaque program link error:', log);
      throw new Error(log);
    }

    const loc = {
      aPos: gl.getAttribLocation(prog, 'aPos'),
      aNorm: gl.getAttribLocation(prog, 'aNorm'),
      aCol: gl.getAttribLocation(prog, 'aCol'),
      aMatId: gl.getAttribLocation(prog, 'aMatId'),
      uVP: gl.getUniformLocation(prog, 'uVP'),
      uModel: gl.getUniformLocation(prog, 'uModel'),
      uCamPos: gl.getUniformLocation(prog, 'uCamPos'),
      uSunDir: gl.getUniformLocation(prog, 'uSunDir'),
      uSunCol: gl.getUniformLocation(prog, 'uSunCol'),
      uSkyCol: gl.getUniformLocation(prog, 'uSkyCol'),
      uGroundCol: gl.getUniformLocation(prog, 'uGroundCol'),
      uFogCol: gl.getUniformLocation(prog, 'uFogCol'),
      uTime: gl.getUniformLocation(prog, 'uTime'),
      uNightFactor: gl.getUniformLocation(prog, 'uNightFactor'),
      uRenderMode: gl.getUniformLocation(prog, 'uRenderMode'),
      uWaterLevel: gl.getUniformLocation(prog, 'uWaterLevel'),
      uClipSign: gl.getUniformLocation(prog, 'uClipSign'),
      uLightVP: gl.getUniformLocation(prog, 'uLightVP'),
      uTexShadow: gl.getUniformLocation(prog, 'uTexShadow'),
      uUseShadow: gl.getUniformLocation(prog, 'uUseShadow'),
      uShadowParams: gl.getUniformLocation(prog, 'uShadowParams'),
      uShadowStrength: gl.getUniformLocation(prog, 'uShadowStrength'),
      uSSSStrength: gl.getUniformLocation(prog, 'uSSSStrength'),
      uFogParams: gl.getUniformLocation(prog, 'uFogParams'),
      uFogMaxOpacity: gl.getUniformLocation(prog, 'uFogMaxOpacity'),
      uOutputLinear: gl.getUniformLocation(prog, 'uOutputLinear'),
      uHDRScale: gl.getUniformLocation(prog, 'uHDRScale'),
      uEnhancements: gl.getUniformLocation(prog, 'uEnhancements'),
      uTexNoisePack: gl.getUniformLocation(prog, 'uTexNoisePack'),
      uTexOrganicNH: gl.getUniformLocation(prog, 'uTexOrganicNH'),
      uTexMineralNH: gl.getUniformLocation(prog, 'uTexMineralNH'),
      uTexWoodNH: gl.getUniformLocation(prog, 'uTexWoodNH'),
    };

    function uploadMesh(builder) {
      const makeBuf = (arr) => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
        return b;
      };
      return {
        count: builder.pos.length / 3,
        pos: makeBuf(builder.pos),
        norm: makeBuf(builder.norm),
        col: makeBuf(builder.col),
        matId: makeBuf(builder.matId),
        raw: builder,
        wirePos: null,
        wireCount: 0,
      };
    }

    function ensureWireframe(mesh) {
      if (mesh.wirePos) return;
      const p = mesh.raw.pos;
      const tris = p.length / 9;
      const lines = new Float32Array(tris * 18);
      let o = 0;
      for (let i = 0; i < p.length; i += 9) {
        lines[o++] = p[i];     lines[o++] = p[i+1]; lines[o++] = p[i+2];
        lines[o++] = p[i+3];   lines[o++] = p[i+4]; lines[o++] = p[i+5];
        lines[o++] = p[i+3];   lines[o++] = p[i+4]; lines[o++] = p[i+5];
        lines[o++] = p[i+6];   lines[o++] = p[i+7]; lines[o++] = p[i+8];
        lines[o++] = p[i+6];   lines[o++] = p[i+7]; lines[o++] = p[i+8];
        lines[o++] = p[i];     lines[o++] = p[i+1]; lines[o++] = p[i+2];
      }
      mesh.wirePos = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.wirePos);
      gl.bufferData(gl.ARRAY_BUFFER, lines, gl.STATIC_DRAW);
      mesh.wireCount = tris * 6;
    }

    const built = buildWorld(terrainSys);
    const worldMesh = uploadMesh(built.opaqueBuilder);
    const glassMesh = uploadMesh(built.glassBuilder);
    ensureWireframe(glassMesh);
    const vehWhiteMesh = uploadMesh(buildDynamicVehicle('white'));
    const vehOrangeMesh = uploadMesh(buildDynamicVehicle('orange'));
    const vehBusMesh = uploadMesh(buildDynamicVehicle('bus'));

    // Initialize Phase 2 Water/Glass, Phase 3 Soft Shadows/Atmosphere, & Phase 4 HDR Post-Processing
    const initW = Math.max(300, canvas.clientWidth || 1100);
    const initH = Math.max(200, canvas.clientHeight || 760);
    const waterPipe = waterMod.createWaterGlassPipeline(gl, WATER_Y, initW, initH, built.pondCenters, terrainSys);
    const atmos = atmosMod.createLightingAtmosphereSystem(gl, initW, initH);
    const post = postMod.createPostProcessPipeline(gl, initW, initH);
    global.__BIB_ATMOS__ = atmos.config;
    global.__BIB_POST__ = post.config;
    global.__BIB_WATER__ = waterPipe.config;

    const totalTris = Math.round((worldMesh.count + glassMesh.count) / 3) + waterPipe.waterTris;
    const statTrisEl = document.getElementById('stat-tris');
    if (statTrisEl) statTrisEl.textContent = totalTris.toLocaleString();
    const statFboEl = document.getElementById('stat-fbo');
    const statShadowEl = document.getElementById('stat-shadow');
    const statHdrEl = document.getElementById('stat-hdr');

    const hy0 = pxToWorld(0, 8), hy1 = pxToWorld(387, 192);
    const hdx = hy1[0] - hy0[0], hdz = hy1[1] - hy0[1], hlen = Math.hypot(hdx, hdz);
    const hNx = -hdz / hlen, hNz = hdx / hlen, hAngleRad = Math.atan2(hdz, hdx);
    const TRAFFIC = [
      { mesh: vehWhiteMesh,  t: 0.15, dir:  1, speed: 0.036, lane:  2.5 },
      { mesh: vehBusMesh,    t: 0.58, dir:  1, speed: 0.026, lane:  2.5 },
      { mesh: vehOrangeMesh, t: 0.82, dir: -1, speed: 0.042, lane: -2.5 },
      { mesh: vehWhiteMesh,  t: 0.35, dir: -1, speed: 0.034, lane: -2.5 },
    ];

    const POIS = [
      { id: 'jalan_provinsi', name: 'Jalan Provinsi', zone: 'Z01 • Akses Utama', worldPos: wp3(150, 78, 9), cam: { yaw: 0.45, pitch: 0.56, dist: 165 }, desc: 'Akses utama keluar masuk area BIB CAMP dengan lalu lintas kendaraan operasional & lampu jalan HDR.' },
      { id: 'kebun_karet', name: 'Kebun Karet', zone: 'Z02 • Hutan Barat Laut', worldPos: wp3(68, 140, 10), cam: { yaw: 0.70, pitch: 0.48, dist: 130 }, desc: 'Kawasan rimbun Kebun Karet di sisi barat laut perbatasan Jalan Provinsi.' },
      { id: 'starbucks', name: 'Starbucks', zone: 'Z03 • Coffeehouse', worldPos: wp3(208, 66, 9), cam: { yaw: 0.35, pitch: 0.28, dist: 48 }, desc: 'Kedai kopi bergaya Starbucks lengkap dengan logo medali hijau, teras kayu outdoor, payung hijau, & drive-thru.' },
      { id: 'richeese', name: 'Richeese Factory', zone: 'Z04 • Restoran QSR', worldPos: wp3(332, 114, 11), cam: { yaw: 0.42, pitch: 0.30, dist: 72 }, desc: 'Restoran bergaya Richeese Factory beraksen merah-kuning keju, crest atap & totem neon HDR, serta jalur drive-thru.' },
      { id: 'parkiran_plaza', name: 'Parkiran Plaza', zone: 'Z05 • Gerbang & Parkir', worldPos: wp3(222, 158, 8), cam: { yaw: 0.55, pitch: 0.46, dist: 105 }, desc: 'Gerbang masuk utama BIB CAMP, palang portal, dan pelataran parkir armada LV & bus.' },
      { id: 'main_office', name: 'MAIN OFFICE', zone: 'Z06 • Pusat Komando', worldPos: wp3(186, 198, 11), cam: { yaw: 0.70, pitch: 0.38, dist: 78 }, desc: 'Gedung utama dan pusat operasional manajemen BIB CAMP.' },
      { id: 'office_legend', name: 'OFFICE LEGEND', zone: 'Z07A • Gedung Utara', worldPos: wp3(232, 240, 10), cam: { yaw: -0.52, pitch: 0.44, dist: 85 }, desc: 'Satu gedung besar gabungan di utara Z07 beratap panel surya.' },
      { id: 'canteen', name: 'CANTEEN', zone: 'Z07B • Gedung Selatan', worldPos: wp3(193, 274, 9), cam: { yaw: -0.52, pitch: 0.30, dist: 62 }, desc: 'Kantin utama BIB CAMP dengan atap panel surya & kaca refraktif IOR 1.50.' },
      { id: 'mabes', name: 'MABES', zone: 'Z08 • Komplek Timur', worldPos: wp3(314, 224, 9), cam: { yaw: -0.62, pitch: 0.48, dist: 110 }, desc: 'Komplek bangunan operasional & halaman armada sisi timur.' },
      { id: 'z09_camps', name: 'CAMP BOSS / 2 / 18 / 3', zone: 'Z09 • 4 Blok Utara-Barat', worldPos: wp3(84, 252, 8), cam: { yaw: 0.85, pitch: 0.55, dist: 110 }, desc: '4 blok berurutan atas ke bawah: CAMP BOSS, CAMP 2, CAMP 18, dan CAMP 3.' },
      { id: 'z10_camps', name: 'CAMP 1 / 19 / 7 / 8 / GM1 / GM2', zone: 'Z10 • 6 Blok Tengah', worldPos: wp3(128, 304, 8), cam: { yaw: 0.78, pitch: 0.56, dist: 115 }, desc: '6 blok hunian tengah: CAMP 1, CAMP 19, CAMP 7, CAMP 8, CAMP GM1, dan CAMP GM2.' },
      { id: 'z11_camps', name: 'Laundry • CAMP 5 / OYO / 6 / 9', zone: 'Z11 • 5 Blok Barat Daya', worldPos: wp3(80, 366, 8), cam: { yaw: 0.92, pitch: 0.52, dist: 115 }, desc: '5 blok selatan-barat: Laundry, CAMP 5, CAMP OYO, CAMP 6, dan CAMP 9.' },
      { id: 'z12_camps', name: 'CAMP 14 • CAMP 15 • CAMP 16', zone: 'Z12 • 3 Gedung Kembar', worldPos: wp3(116, 442, 9), cam: { yaw: 0.95, pitch: 0.44, dist: 85 }, desc: '3 gedung kembar identik berjajar rapi di utara CAMP POOL: CAMP 14, CAMP 15, dan CAMP 16.' },
      { id: 'sport_arena', name: 'CAMP SPORT ARENA', zone: 'Z13 • Arena Olahraga', worldPos: wp3(214, 376, 9), cam: { yaw: -0.45, pitch: 0.58, dist: 88 }, desc: 'Lapangan olahraga dengan 4 tiang lampu sorot HDR emissive bloom.' },
      { id: 'wash_pad', name: 'WASH PAD', zone: 'Z14 • Fasilitas Cuci Unit', worldPos: wp3(316, 362, 10), cam: { yaw: -0.68, pitch: 0.36, dist: 84 }, desc: 'Area cuci kendaraan tambang lengkap dengan 3 gantry semprot kuning, apron beton basah, & 2 tangki air.' },
      { id: 'sarang_cobra', name: 'SARANG COBRA', zone: 'Z15 • Kebun Sawit Barat', worldPos: wp3(50, 492, 10), cam: { yaw: 1.05, pitch: 0.28, dist: 96 }, desc: 'Perkebunan kelapa sawit lebat dengan efek SSS backlit hangat saat senja.' },
      { id: 'camp_pool', name: 'CAMP POOL', zone: 'Z16 • Kolam Utama', worldPos: wp3(182, 532, 4), cam: { yaw: 0.22, pitch: 0.25, dist: 82 }, desc: 'Satu kolam luas gabungan dengan Planar Reflection 0.5x, Refraksi IOR 1.333, Caustics Voronoi, & foam tepi.' },
      { id: 'camp_golf', name: 'CAMP GOLF COURSE', zone: 'Z17 • Lapangan Golf', worldPos: wp3(322, 526, 8), cam: { yaw: -0.52, pitch: 0.48, dist: 135 }, desc: '100% area lapangan golf terbuka tanpa bangunan: 3 putting green berbendera, bunker pasir, & fairway bergaris.' },
    ];

    const CAM_PRESETS = {
      iso:       { target: [0, 0, 12],          yaw: 0.62,  pitch: 0.68, dist: 385 },
      brands:    { target: wp3(276, 94, 4.0),   yaw: 0.28,  pitch: 0.26, dist: 112 },
      water:     { target: wp3(182, 524, 0.8),  yaw: 0.14,  pitch: 0.24, dist: 86  },
      wash_pad:  { target: wp3(316, 362, 2.5),  yaw: -0.68, pitch: 0.34, dist: 74  },
      sss_fog:   { target: wp3(114, 444, 4.5),  yaw: 1.06,  pitch: 0.18, dist: 94  },
      gate:      { target: wp3(224, 158, 3.0),  yaw: 0.52,  pitch: 0.40, dist: 96  },
      top:       { target: [0, 0, 0],           yaw: 0.00,  pitch: 1.54, dist: 605 },
    };

    function mat4Perspective(fovRad, aspect, near, far) {
      const f = 1.0 / Math.tan(fovRad * 0.5), nf = 1 / (near - far);
      return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0]);
    }
    function mat4LookAt(eye, target, up) {
      let zx = eye[0]-target[0], zy = eye[1]-target[1], zz = eye[2]-target[2];
      let zl = Math.hypot(zx, zy, zz) || 1; zx/=zl; zy/=zl; zz/=zl;
      let xx = up[1]*zz - up[2]*zy, xy = up[2]*zx - up[0]*zz, xz = up[0]*zy - up[1]*zx;
      let xl = Math.hypot(xx, xy, xz) || 1; xx/=xl; xy/=xl; xz/=xl;
      const yx = zy*xz - zz*xy, yy = zz*xx - zx*xz, yz = zx*xy - zy*xx;
      return new Float32Array([
        xx,yx,zx,0, xy,yy,zy,0, xz,yz,zz,0,
        -(xx*eye[0]+xy*eye[1]+xz*eye[2]), -(yx*eye[0]+yy*eye[1]+yz*eye[2]), -(zx*eye[0]+zy*eye[1]+zz*eye[2]), 1,
      ]);
    }
    function mat4Mul(a, b) {
      const out = new Float32Array(16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
        out[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
      return out;
    }
    function mat4TranslateRotY(x, y, z, rad) {
      const c = Math.cos(rad), s = Math.sin(rad);
      return new Float32Array([c,0,s,0, 0,1,0,0, -s,0,c,0, x,y,z,1]);
    }
    const MAT_IDENTITY = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
    function projectToScreen(vp, p, w, h) {
      const x = vp[0]*p[0]+vp[4]*p[1]+vp[8]*p[2]+vp[12], y = vp[1]*p[0]+vp[5]*p[1]+vp[9]*p[2]+vp[13];
      const z = vp[2]*p[0]+vp[6]*p[1]+vp[10]*p[2]+vp[14], cw = vp[3]*p[0]+vp[7]*p[1]+vp[11]*p[2]+vp[15];
      if (cw <= 0.01) return null;
      const nz = z / cw; if (nz < -1 || nz > 1) return null;
      return [((x/cw)*0.5+0.5)*w, (1-((y/cw)*0.5+0.5))*h];
    }

    const MODE_INDEX = { pbr: 0, graybox: 1, wire: 2, normal: 3, roughness: 4, noise: 5 };
    const roadNet = global.BIBRoadNetwork || null;
    const hasGameplayKit = Boolean(global.THREE && global.DoubleCabinGameplay && typeof global.DoubleCabinGameplay.mount === 'function');

    const state = {
      yaw: CAM_PRESETS.iso.yaw, pitch: CAM_PRESETS.iso.pitch, dist: CAM_PRESETS.iso.dist, target: [...CAM_PRESETS.iso.target],
      goalYaw: CAM_PRESETS.iso.yaw, goalPitch: CAM_PRESETS.iso.pitch, goalDist: CAM_PRESETS.iso.dist, goalTarget: [...CAM_PRESETS.iso.target],
      autoOrbit: false, showPois: !hasGameplayKit, timeMode: 'day', renderMode: 'pbr',
      qualityPreset: 'high', maxDpr: 1.5, enhancements: true,
      driveMode: hasGameplayKit,
    };

    // -----------------------------------------------------------------------
    // Double Cabin Gameplay Kit Integration (Three.js Bridge + Tight Colliders)
    // -----------------------------------------------------------------------
    let threeScene = null;
    let threeCamera = null;
    let gameplay = null;

    if (hasGameplayKit) {
      const THREE = global.THREE;
      threeScene = new THREE.Scene();
      threeCamera = new THREE.PerspectiveCamera(52, initW / Math.max(1, initH), 0.32, 950);

      // Decompose rotated OBB obstacles into tight interior THREE.Mesh collider boxes
      // so zero phantom corners ever block diagonal black asphalt roads!
      const colliderMeshes = [];
      const addColliderBox = (cx, cz, w, d) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, 4.0, d), null);
        m.position.set(cx, 2.0, cz);
        m.userData.isColliderOnly = true;
        colliderMeshes.push(m);
      };

      for (const col of built.colliders) {
        const normAng = ((col.angleDeg % 90) + 90) % 90;
        const isAligned = normAng < 6 || normAng > 84;
        if (isAligned || (col.width <= 3.5 && col.depth <= 3.5)) {
          const effW = (Math.abs(Math.round(col.angleDeg / 90)) % 2 === 1) ? col.depth : col.width;
          const effD = (Math.abs(Math.round(col.angleDeg / 90)) % 2 === 1) ? col.width : col.depth;
          addColliderBox(col.cx, col.cz, Math.max(0.5, effW - 0.15), Math.max(0.5, effD - 0.15));
        } else {
          // Subdivide rotated building strictly inside its rotated footprint
          const rad = col.angleDeg * Math.PI / 180;
          const c = Math.cos(rad), s = Math.sin(rad);
          const step = 3.2;
          const subSize = 2.6;
          const nx = Math.max(1, Math.floor((col.width - 1.2) / step));
          const nz = Math.max(1, Math.floor((col.depth - 1.2) / step));
          for (let ix = 0; ix < nx; ix++) {
            const lx = -(col.width - subSize) * 0.5 + (nx === 1 ? 0 : (ix / (nx - 1)) * (col.width - subSize));
            for (let iz = 0; iz < nz; iz++) {
              const lz = -(col.depth - subSize) * 0.5 + (nz === 1 ? 0 : (iz / (nz - 1)) * (col.depth - subSize));
              const wx = col.cx + lx * c - lz * s;
              const wz = col.cz + lx * s + lz * c;
              if (roadNet && roadNet.isNearRoad(wx, wz, 0.9)) continue;
              addColliderBox(wx, wz, subSize, subSize);
            }
          }
        }
      }

      // CAMP POOL water boundary colliders (keeps vehicle from driving into the lagoon)
      const [poolWX, poolWZ] = pxToWorld(182, 532);
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        const wx = poolWX + (Math.cos(a) * 24.5) / 0.56;
        const wz = poolWZ + (Math.sin(a) * 24.5) / 0.96;
        if (roadNet && roadNet.isNearRoad(wx, wz, 1.5)) continue;
        addColliderBox(wx, wz, 5.2, 5.2);
      }

      // Outer BIB CAMP perimeter boundary walls (prevents driving off the 278.64m x 427.68m map)
      addColliderBox(0, -WORLD_H * 0.5 - 1.5, WORLD_W + 6, 3.0);
      addColliderBox(0,  WORLD_H * 0.5 + 1.5, WORLD_W + 6, 3.0);
      addColliderBox(-WORLD_W * 0.5 - 1.5, 0, 3.0, WORLD_H + 6);
      addColliderBox( WORLD_W * 0.5 + 1.5, 0, 3.0, WORLD_H + 6);

      // Exact BIB CAMP Entry Gate spawn, 4 patrol checkpoints on black asphalt, & Exit Gate
      const gateA = pxToWorld(256, 130), gateB = pxToWorld(238, 168);
      const spawnX = gateA[0] + (gateB[0] - gateA[0]) * 0.28;
      const spawnZ = gateA[1] + (gateB[1] - gateA[1]) * 0.28;
      const spawnYaw = Math.atan2(-(gateB[0] - gateA[0]), -(gateB[1] - gateA[1]));

      const cp1 = pxToWorld(262, 205); // East Spine: Main Office / Office Legend / Mabes
      const cp2 = pxToWorld(314, 368); // Drive-Through Wash Pad South Spray Bay
      const cp3 = pxToWorld(200, 480); // Camp Pool North Scenic Ring Road
      const cp4 = pxToWorld(116, 164); // West Boulevard / Kebun Karet -> Parkiran Plaza
      const exitW = pxToWorld(251, 140); // Gerbang Keluar BIB CAMP (Portal Arch)

      const getGroundHeight = (x, z) => {
        const ty = terrainSys.sampleTerrainHeight(x, z);
        if (roadNet && roadNet.isNearRoad(x, z, 0.45)) return Math.max(ty, 0.17);
        return ty;
      };

      // Pre-position camera cleanly behind spawn so frame 1 opens immediately on the truck!
      const sSin = Math.sin(spawnYaw), sCos = Math.cos(spawnYaw);
      threeCamera.position.set(spawnX + sSin * 9.6, 0.17 + 4.9, spawnZ + sCos * 9.6);
      threeCamera.lookAt({ x: spawnX - sSin * 6.0, y: 0.17 + 1.4, z: spawnZ - sCos * 6.0 });

      gameplay = global.DoubleCabinGameplay.mount({
        THREE,
        scene: threeScene,
        camera: threeCamera,
        spawn: { x: spawnX, y: 0.17, z: spawnZ, yaw: spawnYaw },
        checkpoints: [
          { x: cp1[0], z: cp1[1], label: 'Pos 1: Main Office & Mabes', radius: 6.5 },
          { x: cp2[0], z: cp2[1], label: 'Pos 2: Drive-Through Wash Pad', radius: 6.5 },
          { x: cp3[0], z: cp3[1], label: 'Pos 3: Camp Pool & Camp 14-16', radius: 6.5 },
          { x: cp4[0], z: cp4[1], label: 'Pos 4: Komplek Camp & Parkiran', radius: 6.5 },
        ],
        exitGate: { x: exitW[0], z: exitW[1], radius: 5.5 },
        colliderMeshes,
        getGroundHeight,
        maxHits: 3,
        levelNumber: 1,
        levelName: 'BIB CAMP — Patroli & Inspeksi',
      });
      global.__BIB_GAMEPLAY__ = gameplay;
    }

    const presetMod = global.BIBRenderPreset12 || null;
    const LIGHTING = presetMod ? presetMod.cloneLightingModes() : {
      day:    { bg:[0.54,0.74,0.92], sunDir:[0.64,0.62,0.45], sunCol:[1.0,0.95,0.84], skyCol:[0.48,0.70,0.95], groundCol:[0.22,0.24,0.18], fogCol:[0.66,0.80,0.93], night:0.0 },
      sunset: { bg:[0.88,0.52,0.32], sunDir:[-0.84,0.24,0.48], sunCol:[1.0,0.56,0.24], skyCol:[0.56,0.42,0.62], groundCol:[0.22,0.16,0.14], fogCol:[0.85,0.50,0.32], night:0.46 },
      night:  { bg:[0.04,0.07,0.14], sunDir:[-0.35,0.78,-0.52], sunCol:[0.36,0.50,0.78], skyCol:[0.09,0.14,0.26], groundCol:[0.04,0.06,0.10], fogCol:[0.06,0.09,0.17], night:1.0 },
    };

    const updateHudTelemetry = () => {
      if (statFboEl) {
        const bi = waterPipe.getBufferInfo();
        statFboEl.textContent = !state.enhancements ? 'OFF (Before)' : (bi.fboSupported ? `Refl ${bi.reflectSize}` : 'Fallback EnvMap');
      }
      if (statShadowEl) {
        const ai = atmos.getInfo();
        statShadowEl.textContent = !state.enhancements ? 'OFF (Before)' : `${ai.shadowRes} • Rays ${ai.shaftsRes}`;
      }
      if (statHdrEl) {
        const pi = post.getInfo();
        statHdrEl.textContent = !state.enhancements
          ? 'Baseline (Before)'
          : `${pi.hdrMode} • ACES • ${post.config.bloomEnabled ? 'Bloom' : 'NoBloom'}`;
      }
    };

    function syncSlidersUI() {
      const setVal = (id, val, fmt) => {
        const inp = document.getElementById(id);
        const out = document.getElementById(id + '-val');
        if (inp) inp.value = String(val);
        if (out) out.textContent = fmt(val);
      };
      setVal('ctrl-exposure', post.config.exposure, v => Number(v).toFixed(2));
      setVal('ctrl-fog', atmos.config.fogDensity, v => Number(v).toFixed(4));
      setVal('ctrl-bloom', post.config.bloomEnabled ? post.config.bloomStrength : 0.0, v => Number(v).toFixed(2));
      setVal('ctrl-shadow', atmos.config.shadowSoftness, v => Number(v).toFixed(2));
      setVal('ctrl-clarity', waterPipe.config.clarity, v => `${Math.round(Number(v) * 100)}%`);
      setVal('ctrl-wave', waterPipe.config.waveHeight, v => `${Math.round(Number(v) * 100)}%`);
    }

    function applyQualityPreset(presetKey) {
      const p = presetMod
        ? presetMod.applyPresetToPipeline(presetKey, { state, atmos, waterPipe, post })
        : postMod.QUALITY_PRESETS[presetKey];
      if (!p) return;
      if (!presetMod) {
        state.qualityPreset = presetKey;
        state.maxDpr = p.maxDpr;
        atmos.setShadowMapSize(p.shadowMapSize);
        atmos.config.shadowSoftness = p.shadowSoftness;
        atmos.config.godRaysEnabled = p.godRaysEnabled;
        atmos.config.godRaysScale = p.godRaysScale;
        atmos.config.sssStrength = p.sssStrength;

        waterPipe.config.planarReflection = p.planarReflection;
        waterPipe.config.refractionEnabled = p.refractionEnabled;
        waterPipe.config.reflectScale = p.reflectScale;
        waterPipe.config.refractScale = p.refractScale;

        post.config.bloomEnabled = p.bloomEnabled;
        post.config.bloomScale = p.bloomScale;
      }
      if (p.bloomEnabled && post.config.bloomStrength < 0.05) {
        post.config.bloomStrength = postMod.DEFAULT_POST_CONFIG.bloomStrength;
      }

      document.querySelectorAll('.preset-btn').forEach(btn => {
        btn.classList.toggle('is-active', btn.dataset.preset === presetKey);
      });
      syncSlidersUI();
      updateHudTelemetry();
    }

    function setEnhancementsMode(enabled) {
      state.enhancements = Boolean(enabled);
      document.querySelectorAll('.compare-btn').forEach(btn => {
        btn.classList.toggle('is-active', (btn.dataset.compare === 'after') === state.enhancements);
      });
      const badge = document.getElementById('compare-badge');
      if (badge) {
        badge.textContent = state.enhancements ? 'AFTER (F1–F4)' : 'BEFORE (DASAR)';
        badge.classList.toggle('hidden', state.enhancements);
      }
      updateHudTelemetry();
    }

    function setDriveMode(isDrive) {
      state.driveMode = Boolean(isDrive && gameplay);
      canvas.classList.toggle('orbit-cursor', !state.driveMode);
      const bDrive = document.getElementById('btn-mode-drive');
      const bOrbit = document.getElementById('btn-mode-orbit');
      if (bDrive) bDrive.classList.toggle('is-active', state.driveMode);
      if (bOrbit) bOrbit.classList.toggle('is-active', !state.driveMode);
      const hudRoot = document.getElementById('dcgk-hud-root');
      if (hudRoot) hudRoot.style.display = state.driveMode ? 'block' : 'none';
    }

    const poiLayer = document.getElementById('poi-layer'), poiCard = document.getElementById('poi-card');
    if (poiLayer) poiLayer.style.display = state.showPois ? 'block' : 'none';
    const poiEls = POIS.map(p => {
      const el = document.createElement('button');
      el.className = 'poi-pin';
      el.innerHTML = `<span class="poi-dot"></span><span>${p.name}</span>`;
      el.addEventListener('click', e => {
        e.stopPropagation();
        setDriveMode(false);
        state.autoOrbit = false; updateAutoOrbitBtn();
        state.goalTarget = [...p.worldPos]; state.goalYaw = p.cam.yaw; state.goalPitch = p.cam.pitch; state.goalDist = p.cam.dist;
        document.getElementById('poi-zone').textContent = p.zone;
        document.getElementById('poi-title').textContent = p.name;
        document.getElementById('poi-desc').textContent = p.desc;
        document.getElementById('poi-coords').textContent = `World Pos: X ${p.worldPos[0].toFixed(1)}m • Z ${p.worldPos[2].toFixed(1)}m`;
        if (poiCard) poiCard.classList.remove('hidden');
      });
      if (poiLayer) poiLayer.appendChild(el);
      return { poi: p, el };
    });
    const poiCloseBtn = document.getElementById('poi-close');
    if (poiCloseBtn && poiCard) poiCloseBtn.addEventListener('click', () => poiCard.classList.add('hidden'));

    // OrbitControls — automatically disabled during Double Cabin Driving Mode (optional via Free Orbit button)
    let dragging = false, dragMode = 'orbit', lastX = 0, lastY = 0, lastPinchDist = 0;
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('mousedown', e => {
      if (state.driveMode) return;
      dragging = true; dragMode = (e.button === 2 || e.shiftKey) ? 'pan' : 'orbit';
      lastX = e.clientX; lastY = e.clientY; state.autoOrbit = false; updateAutoOrbitBtn();
    });
    window.addEventListener('mouseup', () => dragging = false);
    window.addEventListener('mousemove', e => {
      if (!dragging || state.driveMode) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY; lastX = e.clientX; lastY = e.clientY;
      applyDrag(dx, dy, dragMode);
    });
    canvas.addEventListener('wheel', e => {
      if (state.driveMode) return;
      e.preventDefault(); state.goalDist = Math.max(24, Math.min(620, state.goalDist * (1 + e.deltaY * 0.0011)));
    }, { passive: false });
    canvas.addEventListener('touchstart', e => {
      if (state.driveMode) return;
      state.autoOrbit = false; updateAutoOrbitBtn();
      if (e.touches.length === 1) { dragging = true; dragMode = 'orbit'; lastX = e.touches[0].clientX; lastY = e.touches[0].clientY; }
      else if (e.touches.length === 2) { dragging = false; lastPinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); }
    }, { passive: true });
    canvas.addEventListener('touchmove', e => {
      if (state.driveMode) return;
      if (e.touches.length === 1 && dragging) {
        const dx = e.touches[0].clientX - lastX, dy = e.touches[0].clientY - lastY; lastX = e.touches[0].clientX; lastY = e.touches[0].clientY;
        applyDrag(dx, dy, 'orbit');
      } else if (e.touches.length === 2) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        if (lastPinchDist > 0) state.goalDist = Math.max(24, Math.min(620, state.goalDist * (lastPinchDist / d)));
        lastPinchDist = d;
      }
    }, { passive: true });
    canvas.addEventListener('touchend', () => { dragging = false; lastPinchDist = 0; });

    function applyDrag(dx, dy, mode) {
      if (mode === 'orbit') {
        state.goalYaw -= dx * 0.007;
        state.goalPitch = Math.max(0.12, Math.min(1.54, state.goalPitch + dy * 0.006));
      } else {
        const ps = state.dist * 0.0014, rx = Math.cos(state.yaw), rz = -Math.sin(state.yaw), fx = -Math.sin(state.yaw), fz = -Math.cos(state.yaw);
        state.goalTarget[0] = Math.max(-160, Math.min(160, state.goalTarget[0] - dx*rx*ps + dy*fx*ps));
        state.goalTarget[2] = Math.max(-230, Math.min(230, state.goalTarget[2] - dx*rz*ps + dy*fz*ps));
      }
    }

    function setActiveGroup(selector, activeEl) {
      document.querySelectorAll(selector).forEach(btn => btn.classList.toggle('is-active', btn === activeEl));
    }

    const btnModeDrive = document.getElementById('btn-mode-drive');
    const btnModeOrbit = document.getElementById('btn-mode-orbit');
    if (btnModeDrive) btnModeDrive.addEventListener('click', () => setDriveMode(true));
    if (btnModeOrbit) btnModeOrbit.addEventListener('click', () => setDriveMode(false));

    document.querySelectorAll('.cam-btn').forEach(btn => btn.addEventListener('click', () => {
      const p = CAM_PRESETS[btn.dataset.cam];
      if (!p) return;
      setDriveMode(false);
      state.goalTarget = [...p.target]; state.goalYaw = p.yaw; state.goalPitch = p.pitch; state.goalDist = p.dist;
      state.autoOrbit = false; updateAutoOrbitBtn(); setActiveGroup('.cam-btn', btn);
    }));
    document.querySelectorAll('.time-btn').forEach(btn => btn.addEventListener('click', () => { state.timeMode = btn.dataset.time; setActiveGroup('.time-btn', btn); }));
    document.querySelectorAll('.mode-btn').forEach(btn => btn.addEventListener('click', () => { state.renderMode = btn.dataset.mode; setActiveGroup('.mode-btn', btn); }));

    const btnOrbit = document.getElementById('btn-orbit');
    function updateAutoOrbitBtn() {
      if (!btnOrbit) return;
      btnOrbit.textContent = state.autoOrbit ? 'Orbit: ON' : 'Auto Orbit';
      btnOrbit.classList.toggle('is-active', state.autoOrbit);
    }
    if (btnOrbit) btnOrbit.addEventListener('click', () => {
      if (state.driveMode) setDriveMode(false);
      state.autoOrbit = !state.autoOrbit; updateAutoOrbitBtn();
    });
    const btnPois = document.getElementById('btn-pois');
    if (btnPois) {
      btnPois.textContent = state.showPois ? 'POI: ON' : 'POI: OFF';
      btnPois.classList.toggle('is-active', state.showPois);
      btnPois.addEventListener('click', () => {
        state.showPois = !state.showPois;
        btnPois.textContent = state.showPois ? 'POI: ON' : 'POI: OFF';
        btnPois.classList.toggle('is-active', state.showPois);
        if (poiLayer) poiLayer.style.display = state.showPois ? 'block' : 'none';
      });
    }

    // Phase 4 Minimalist Collapsible Graphics Panel Controls (default: collapsed)
    const gfxToggle = document.getElementById('gfx-panel-toggle');
    const gfxBody = document.getElementById('gfx-panel-body');
    const gfxChevron = document.getElementById('gfx-panel-chevron');
    if (gfxToggle && gfxBody) {
      gfxToggle.addEventListener('click', () => {
        const willOpen = gfxBody.classList.contains('hidden');
        gfxBody.classList.toggle('hidden', !willOpen);
        if (gfxChevron) gfxChevron.textContent = willOpen ? '▴' : '▾';
      });
    }
    document.querySelectorAll('.preset-btn').forEach(btn => btn.addEventListener('click', () => applyQualityPreset(btn.dataset.preset)));
    document.querySelectorAll('.compare-btn').forEach(btn => btn.addEventListener('click', () => setEnhancementsMode(btn.dataset.compare === 'after')));

    const bindSlider = (id, onVal) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', () => {
        onVal(parseFloat(el.value));
        syncSlidersUI();
        updateHudTelemetry();
      });
    };
    bindSlider('ctrl-exposure', v => { post.config.exposure = v; });
    bindSlider('ctrl-fog',      v => { atmos.config.fogDensity = v; });
    bindSlider('ctrl-bloom',    v => { post.config.bloomStrength = v; post.config.bloomEnabled = v > 0.005; });
    bindSlider('ctrl-shadow',   v => { atmos.config.shadowSoftness = v; });
    bindSlider('ctrl-clarity',  v => { waterPipe.config.clarity = v; });
    bindSlider('ctrl-wave',     v => { waterPipe.config.waveHeight = v; });

    applyQualityPreset('high');
    setEnhancementsMode(true);
    setDriveMode(hasGameplayKit);

    const btnGlb = document.getElementById('btn-download-glb');
    if (btnGlb) btnGlb.addEventListener('click', () => {
      const raw = worldMesh.raw, vCount = raw.pos.length / 3;
      const posArr = new Float32Array(raw.pos), normArr = new Float32Array(raw.norm), colArr = new Float32Array(raw.col);
      let minP = [Infinity, Infinity, Infinity], maxP = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < posArr.length; i += 3) for (let k = 0; k < 3; k++) { if (posArr[i+k]<minP[k]) minP[k]=posArr[i+k]; if (posArr[i+k]>maxP[k]) maxP[k]=posArr[i+k]; }
      const binLen = posArr.byteLength + normArr.byteLength + colArr.byteLength, binBuf = new Uint8Array(binLen);
      binBuf.set(new Uint8Array(posArr.buffer), 0); binBuf.set(new Uint8Array(normArr.buffer), posArr.byteLength); binBuf.set(new Uint8Array(colArr.buffer), posArr.byteLength + normArr.byteLength);
      const gltf = { asset:{version:'2.0',generator:'BIB CAMP 3D Simulator'}, scene:0, scenes:[{name:'BIB_CAMP',nodes:[0]}], nodes:[{name:'BIB_CAMP_Map',mesh:0}], meshes:[{name:'MapMesh',primitives:[{attributes:{POSITION:0,NORMAL:1,COLOR_0:2},mode:4}]}], buffers:[{byteLength:binLen}], bufferViews:[{buffer:0,byteOffset:0,byteLength:posArr.byteLength,target:34962},{buffer:0,byteOffset:posArr.byteLength,byteLength:normArr.byteLength,target:34962},{buffer:0,byteOffset:posArr.byteLength+normArr.byteLength,byteLength:colArr.byteLength,target:34962}], accessors:[{bufferView:0,componentType:5126,count:vCount,type:'VEC3',min:minP,max:maxP},{bufferView:1,componentType:5126,count:vCount,type:'VEC3'},{bufferView:2,componentType:5126,count:vCount,type:'VEC3'}] };
      let js = JSON.stringify(gltf); while (js.length % 4 !== 0) js += ' ';
      const jb = new TextEncoder().encode(js), tl = 12 + 8 + jb.byteLength + 8 + binBuf.byteLength, out = new ArrayBuffer(tl), dv = new DataView(out), u8 = new Uint8Array(out);
      dv.setUint32(0,0x46546C67,true); dv.setUint32(4,2,true); dv.setUint32(8,tl,true); dv.setUint32(12,jb.byteLength,true); dv.setUint32(16,0x4E4F534A,true); u8.set(jb,20);
      const bo = 20 + jb.byteLength; dv.setUint32(bo,binBuf.byteLength,true); dv.setUint32(bo+4,0x004E4942,true); u8.set(binBuf,bo+8);
      const blob = new Blob([out], { type: 'model/gltf-binary' }), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'bib_camp_3d_map.glb'; a.click(); URL.revokeObjectURL(a.href);
    });

    function bindOpaqueMesh(mesh, modelMat, wireframe) {
      gl.uniformMatrix4fv(loc.uModel, false, modelMat);
      if (wireframe && mesh.raw) {
        ensureWireframe(mesh);
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.wirePos); gl.enableVertexAttribArray(loc.aPos); gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.disableVertexAttribArray(loc.aNorm); gl.disableVertexAttribArray(loc.aCol); gl.disableVertexAttribArray(loc.aMatId);
        gl.drawArrays(gl.LINES, 0, mesh.wireCount);
      } else {
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.pos); gl.enableVertexAttribArray(loc.aPos); gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.norm); gl.enableVertexAttribArray(loc.aNorm); gl.vertexAttribPointer(loc.aNorm, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.col); gl.enableVertexAttribArray(loc.aCol); gl.vertexAttribPointer(loc.aCol, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.matId); gl.enableVertexAttribArray(loc.aMatId); gl.vertexAttribPointer(loc.aMatId, 1, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
      }
    }

    function drawPositionOnlyScene(posAttribLoc, modelUniformLoc) {
      const drawPos = (mesh, mm) => {
        gl.uniformMatrix4fv(modelUniformLoc, false, mm);
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.pos);
        gl.enableVertexAttribArray(posAttribLoc);
        gl.vertexAttribPointer(posAttribLoc, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
      };
      drawPos(worldMesh, MAT_IDENTITY);
      for (const v of TRAFFIC) {
        const vx = hy0[0] + hdx * v.t + hNx * v.lane;
        const vz = hy0[1] + hdz * v.t + hNz * v.lane;
        const ang = v.dir > 0 ? hAngleRad : hAngleRad + Math.PI;
        drawPos(v.mesh, mat4TranslateRotY(vx, 0.16, vz, ang));
      }
      // Player White 4x4 Double Cabin casts real 2048^2 soft shadows!
      if (threeScene && global.THREE && global.THREE.__bridge) {
        global.THREE.__bridge.drawSceneShadow(gl, threeScene, drawPos);
      }
    }

    function drawOpaqueScene(vpMat, camEye, light, tSec, modeIdx, isWire, clipSign, lightVP, outputLinear, hdrScale) {
      gl.useProgram(prog);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texSet.noisePack); gl.uniform1i(loc.uTexNoisePack, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texSet.organicNormalHeight); gl.uniform1i(loc.uTexOrganicNH, 1);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, texSet.mineralNormalHeight); gl.uniform1i(loc.uTexMineralNH, 2);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, texSet.woodNormalHeight); gl.uniform1i(loc.uTexWoodNH, 3);

      const shadowTex = atmos.getShadowTexture();
      const useSh = Boolean(shadowTex && lightVP && modeIdx === 0 && state.enhancements);
      if (useSh) {
        gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, shadowTex); gl.uniform1i(loc.uTexShadow, 6);
      }

      const ac = atmos.config;
      gl.uniformMatrix4fv(loc.uVP, false, vpMat);
      gl.uniformMatrix4fv(loc.uLightVP, false, lightVP || MAT_IDENTITY);
      gl.uniform3fv(loc.uCamPos, camEye);
      gl.uniform3fv(loc.uSunDir, light.sunDir);
      gl.uniform3fv(loc.uSunCol, light.sunCol);
      gl.uniform3fv(loc.uSkyCol, light.skyCol);
      gl.uniform3fv(loc.uGroundCol, light.groundCol);
      gl.uniform3fv(loc.uFogCol, light.fogCol);
      gl.uniform1f(loc.uTime, tSec);
      gl.uniform1f(loc.uNightFactor, light.night);
      gl.uniform1f(loc.uRenderMode, modeIdx);
      gl.uniform1f(loc.uWaterLevel, WATER_Y);
      gl.uniform1f(loc.uClipSign, clipSign);
      gl.uniform1f(loc.uUseShadow, useSh ? 1.0 : 0.0);
      gl.uniform4f(loc.uShadowParams, ac.shadowBias, ac.shadowSlopeBias, ac.shadowNormalBias, ac.shadowSoftness / ac.shadowMapSize);
      gl.uniform1f(loc.uShadowStrength, ac.shadowStrength * (1.0 - light.night * 0.45));
      gl.uniform1f(loc.uSSSStrength, ac.sssStrength);
      gl.uniform4f(loc.uFogParams, ac.fogStartDist, ac.fogDensity, ac.fogHeightBase, ac.fogHeightFalloff);
      gl.uniform1f(loc.uFogMaxOpacity, ac.fogMaxOpacity);
      gl.uniform1f(loc.uOutputLinear, outputLinear ? 1.0 : 0.0);
      gl.uniform1f(loc.uHDRScale, typeof hdrScale === 'number' ? hdrScale : 1.0);
      gl.uniform1f(loc.uEnhancements, state.enhancements ? 1.0 : 0.0);

      bindOpaqueMesh(worldMesh, MAT_IDENTITY, isWire);
      for (const v of TRAFFIC) {
        const vx = hy0[0] + hdx * v.t + hNx * v.lane;
        const vz = hy0[1] + hdz * v.t + hNz * v.lane;
        const ang = v.dir > 0 ? hAngleRad : hAngleRad + Math.PI;
        bindOpaqueMesh(v.mesh, mat4TranslateRotY(vx, 0.16, vz, ang), isWire);
      }
      // Player White 4x4 Double Cabin + Glowing Checkpoint Rings + Waypoint Arrow
      if (threeScene && global.THREE && global.THREE.__bridge) {
        global.THREE.__bridge.drawSceneMain(gl, threeScene, (cache, mm) => bindOpaqueMesh(cache, mm, false));
      }
    }

    let prevTime = performance.now(), fpsAccum = 0, fpsFrames = 0;
    const compassEl = document.getElementById('compass-needle');
    const fpsEl = document.getElementById('stat-fps');

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, state.maxDpr);
      const w = canvas.clientWidth, h = canvas.clientHeight;
      const tw = Math.max(1, Math.floor(w * dpr)), th = Math.max(1, Math.floor(h * dpr));
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
        updateHudTelemetry();
      }
    }

    function renderFrame(now, instantSnap = false) {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) * 0.001));
      prevTime = now;
      const tSec = now * 0.001;

      fpsAccum += dt; fpsFrames++;
      if (fpsAccum >= 0.5) {
        if (fpsEl) fpsEl.textContent = Math.round(fpsFrames / fpsAccum);
        fpsAccum = 0; fpsFrames = 0;
      }

      resize();

      // Update Double Cabin Gameplay physics, controls, checkpoints & smooth follow camera BEFORE rendering!
      if (gameplay) {
        gameplay.update(dt);
      }

      for (const v of TRAFFIC) v.t = (v.t + v.dir * v.speed * dt + 1.0) % 1.0;

      const aspect = canvas.width / Math.max(1, canvas.height);
      let eye, camTarget, nearPlane, farPlane, fovRad;

      if (state.driveMode && threeCamera) {
        // All 3 driving camera modes (Chase, Hood, Top) are spring-damped in double_cabin_gameplay_kit.js
        eye = [threeCamera.position.x, threeCamera.position.y, threeCamera.position.z];
        camTarget = [threeCamera.target.x, threeCamera.target.y, threeCamera.target.z];
        nearPlane = 0.28;
        farPlane = 950.0;
        fovRad = 52 * Math.PI / 180;
      } else {
        if (state.autoOrbit) state.goalYaw += dt * 0.22;
        const k = instantSnap ? 1.0 : (1 - Math.exp(-8.5 * dt));
        state.yaw += (state.goalYaw - state.yaw) * k;
        state.pitch += (state.goalPitch - state.pitch) * k;
        state.dist += (state.goalDist - state.dist) * k;
        for (let i = 0; i < 3; i++) state.target[i] += (state.goalTarget[i] - state.target[i]) * k;
        if (compassEl) compassEl.style.transform = `rotate(${(state.yaw * 180 / Math.PI).toFixed(1)}deg)`;

        eye = [
          state.target[0] + state.dist * Math.cos(state.pitch) * Math.sin(state.yaw),
          state.target[1] + state.dist * Math.sin(state.pitch),
          state.target[2] + state.dist * Math.cos(state.pitch) * Math.cos(state.yaw),
        ];
        camTarget = state.target;
        nearPlane = Math.max(1.5, state.dist * 0.055);
        farPlane = Math.max(680.0, state.dist + 520.0);
        fovRad = 42 * Math.PI / 180;
      }

      const eyeRef = [eye[0], 2.0 * WATER_Y - eye[1], eye[2]];
      const targetRef = [camTarget[0], 2.0 * WATER_Y - camTarget[1], camTarget[2]];

      const proj = mat4Perspective(fovRad, aspect, nearPlane, farPlane);
      const vpMain = mat4Mul(proj, mat4LookAt(eye, camTarget, [0, 1, 0]));
      const vpReflect = mat4Mul(proj, mat4LookAt(eyeRef, targetRef, [0, 1, 0]));

      const light = LIGHTING[state.timeMode];
      const modeIdx = MODE_INDEX[state.renderMode] ?? 0;
      const isWire = modeIdx === 2;
      const useEnh = state.enhancements && modeIdx === 0;

      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);

      // PASS 0..3: Soft Shadows (2048^2), Planar Reflection (0.5x), Refraction (0.75x), God-Rays (0.5x)
      let lightVP = null;
      let hasGodRays = false;
      if (useEnh) {
        lightVP = atmos.renderShadowPass(light.sunDir, drawPositionOnlyScene);
        if (waterPipe.beginReflectionPass(canvas.width, canvas.height)) {
          gl.clearColor(light.bg[0], light.bg[1], light.bg[2], 1.0);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          if (skyDome) skyDome.renderSky(eyeRef, targetRef, fovRad, aspect, light, state.timeMode, tSec, false, 1.0, true);
          drawOpaqueScene(vpReflect, eyeRef, light, tSec, 0, false, 1.0, lightVP, false, 1.0);
        }
        if (waterPipe.beginRefractionPass(canvas.width, canvas.height)) {
          gl.clearColor(light.bg[0], light.bg[1], light.bg[2], 1.0);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          drawOpaqueScene(vpMain, eye, light, tSec, 0, false, 0.0, lightVP, false, 1.0);
        }
        waterPipe.endOffscreenPasses(canvas.width, canvas.height);
        hasGodRays = atmos.renderGodRaysOcclusion(canvas.width, canvas.height, vpMain, eye, camTarget, light, state.timeMode, drawPositionOnlyScene);
      }

      // PASS 4: Main Scene -> Linear HDR FBO (or direct to screen for Before / diagnostic views)
      const useComposer = useEnh && post.beginScenePass(canvas.width, canvas.height);
      const outLinear = useComposer;
      const hdrScale = useComposer ? post.hdrScale : 1.0;

      if (!useComposer) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
      }

      if (isWire || modeIdx >= 3) {
        gl.clearColor(0.06, 0.09, 0.14, 1.0);
      } else if (outLinear) {
        gl.clearColor(
          Math.pow(light.bg[0], 2.2) * hdrScale,
          Math.pow(light.bg[1], 2.2) * hdrScale,
          Math.pow(light.bg[2], 2.2) * hdrScale,
          1.0
        );
      } else {
        gl.clearColor(light.bg[0], light.bg[1], light.bg[2], 1.0);
      }
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      if (skyDome && !isWire && modeIdx < 3) {
        skyDome.renderSky(eye, camTarget, fovRad, aspect, light, state.timeMode, tSec, outLinear, hdrScale, state.enhancements && modeIdx === 0);
      }

      drawOpaqueScene(vpMain, eye, light, tSec, modeIdx, isWire, 0.0, lightVP, outLinear, hdrScale);

      const passParams = {
        vp: vpMain, vpReflect, eye, light, tSec, modeIdx, isWire, texSet,
        atmosConfig: atmos.config,
        outputLinear: outLinear,
        hdrScale,
        enhancements: state.enhancements,
      };
      waterPipe.renderWater(passParams);
      waterPipe.renderGlass(glassMesh, MAT_IDENTITY, passParams);

      if (useEnh && hasGodRays) {
        atmos.compositeGodRays(state.timeMode, hdrScale);
      }

      // PASS 5 & 6: Selective HDR Bloom (0.5x/0.25x) + Single-Pass ACES + sRGB
      if (useComposer) {
        post.compositeToScreen(canvas.width, canvas.height);
      }

      if (state.showPois && poiLayer) {
        const cw = canvas.clientWidth, ch = canvas.clientHeight;
        for (const item of poiEls) {
          const sp = projectToScreen(vpMain, item.poi.worldPos, cw, ch);
          if (!sp || sp[0] < -40 || sp[0] > cw + 40 || sp[1] < -20 || sp[1] > ch + 20) {
            item.el.style.opacity = '0';
            item.el.style.pointerEvents = 'none';
          } else {
            item.el.style.opacity = '1';
            item.el.style.pointerEvents = 'auto';
            item.el.style.left = `${sp[0].toFixed(1)}px`;
            item.el.style.top = `${sp[1].toFixed(1)}px`;
          }
        }
      }
    }

    function loop(now) {
      requestAnimationFrame(loop);
      if (global.__QA_PAUSE_RAF__) return;
      renderFrame(now, false);
    }

    global.__BIB_VERIFY__ = {
      getStatus: () => ({
        glError: gl.getError(),
        tris: totalTris,
        waterTris: waterPipe.waterTris,
        glassTris: Math.round(glassMesh.count / 3),
        preset: state.qualityPreset,
        maxDpr: state.maxDpr,
        enhancements: state.enhancements,
        driveMode: state.driveMode,
        gameplayState: gameplay ? gameplay.getState() : null,
        buffers: waterPipe.getBufferInfo(),
        atmosphere: atmos.getInfo(),
        post: post.getInfo(),
      }),
      audit12Aspek: () => (presetMod ? presetMod.auditRenderPipeline(gl, { state, atmos, waterPipe, post }) : null),
      setDriveMode: (on) => {
        setDriveMode(on);
        renderFrame(performance.now(), true);
        return gl.getError();
      },
      stepFrame: (dtSec = 0.016) => {
        prevTime = performance.now() - dtSec * 1000;
        renderFrame(performance.now(), false);
        return gl.getError();
      },
      setView: (presetKey, renderMode, timeMode, hidePois, qualityPreset, compareMode, openPanel) => {
        if (presetKey && CAM_PRESETS[presetKey]) {
          setDriveMode(false);
          const p = CAM_PRESETS[presetKey];
          state.goalTarget = [...p.target]; state.goalYaw = p.yaw; state.goalPitch = p.pitch; state.goalDist = p.dist;
        }
        if (renderMode) state.renderMode = renderMode;
        if (timeMode) state.timeMode = timeMode;
        if (typeof hidePois === 'boolean') {
          state.showPois = !hidePois;
          if (poiLayer) poiLayer.style.display = state.showPois ? 'block' : 'none';
        }
        if (qualityPreset && postMod.QUALITY_PRESETS[qualityPreset]) applyQualityPreset(qualityPreset);
        if (compareMode === 'before' || compareMode === 'after') setEnhancementsMode(compareMode === 'after');
        if (typeof openPanel === 'boolean' && gfxBody) {
          gfxBody.classList.toggle('hidden', !openPanel);
          if (gfxChevron) gfxChevron.textContent = openPanel ? '▴' : '▾';
        }
        renderFrame(performance.now(), true);
        return gl.getError();
      },
    };

    const params = new URLSearchParams(window.location.search);
    if (params.has('cam') || params.has('mode') || params.has('time') || params.has('pois') || params.has('preset') || params.has('compare') || params.has('panel')) {
      global.__BIB_VERIFY__.setView(
        params.get('cam') || null,
        params.get('mode') || 'pbr',
        params.get('time') || 'day',
        params.get('pois') === '0',
        params.get('preset') || null,
        params.get('compare') || null,
        params.get('panel') === '1'
      );
    }

    requestAnimationFrame(loop);
  }

  global.initBIBViewer = initBIBViewer;
})(typeof window !== 'undefined' ? window : globalThis);

