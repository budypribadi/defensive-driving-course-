/**
 * Phase 1 Graphics Module 2: Subdivided Terrain & Boulder Vertex Displacement
 * ---------------------------------------------------------------------------
 * Implements:
 *   - Collider-safe terrain height field `sampleTerrainHeight(x, z)` that keeps
 *     all roads, parking aprons, building pads, and the sports court strictly
 *     level at Y = 0.0 so pijakan/collider heights remain 100% intact.
 *   - High-subdivision terrain mesh (96x144 grid) deformed by world-space fBM
 *     + Worley noise with smooth basin depression under the Twin Retention Ponds
 *     and rolling berms/hills in the forest, oil palm, laterite, and golf zones.
 *   - Smooth area-weighted `computeVertexNormals()` recalculated AFTER vertex
 *     deformation so terrain and rock shading remain completely seamless.
 *   - Subdivided icosphere boulders displaced by radial fBM + Worley rock noise.
 */
(function (global) {
  'use strict';

  function smoothstep(edge0, edge1, x) {
    const t = Math.max(0.0, Math.min(1.0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3.0 - 2.0 * t);
  }

  function distToSegmentSq(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-6) return (px - ax) * (px - ax) + (pz - az) * (pz - az);
    const t = Math.max(0.0, Math.min(1.0, ((px - ax) * dx + (pz - az) * dz) / lenSq));
    const cx = ax + t * dx, cz = az + t * dz;
    return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
  }

  /**
   * Area-weighted smooth vertex normal recalculation (equivalent to Three.js computeVertexNormals).
   * Must be called AFTER any vertex displacement!
   */
  function computeVertexNormals(positions, indices) {
    const normals = new Float32Array(positions.length);
    for (let i = 0; i < indices.length; i += 3) {
      const i0 = indices[i] * 3, i1 = indices[i + 1] * 3, i2 = indices[i + 2] * 3;
      const ax = positions[i0], ay = positions[i0 + 1], az = positions[i0 + 2];
      const bx = positions[i1], by = positions[i1 + 1], bz = positions[i1 + 2];
      const cx = positions[i2], cy = positions[i2 + 1], cz = positions[i2 + 2];

      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      // Unnormalized cross product weights each triangle naturally by its area
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;

      normals[i0] += nx; normals[i0 + 1] += ny; normals[i0 + 2] += nz;
      normals[i1] += nx; normals[i1 + 1] += ny; normals[i1 + 2] += nz;
      normals[i2] += nx; normals[i2 + 1] += ny; normals[i2 + 2] += nz;
    }

    for (let i = 0; i < normals.length; i += 3) {
      const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1.0;
      normals[i] /= len;
      normals[i + 1] /= len;
      normals[i + 2] /= len;
    }
    return normals;
  }

  /**
   * Creates a calibrated height sampler bound to Komplek Mess PT Borneo Indobara coordinates.
   */
  function createTerrainSystem(pxToWorld, noiseLib) {
    // Key corridor & pad centers in world meters (BIB CAMP Master Layout)
    const hy0 = pxToWorld(0, 8), hy1 = pxToWorld(387, 192);
    const golfRd0 = pxToWorld(156, 396), golfRd1 = pxToWorld(387, 514);
    // Merged single large CAMP POOL basin center (px 182, 532 -> wx -8.28, wz 169.20)
    const poolCenter = pxToWorld(182, 532);

    // Rotated compound bounding box (center ~ (178, 286) rotated 37 deg)
    const compC = pxToWorld(178, 286);
    const compRad = -37.0 * Math.PI / 180.0;
    const compCos = Math.cos(compRad), compSin = Math.sin(compRad);

    // Key flat architectural pads (Starbucks, Richeese Factory, 3 Twin Camps 14-16, Wash Pad)
    const northC = pxToWorld(295, 108);
    const starbucksC = pxToWorld(208, 66);
    const southMessC = pxToWorld(116, 442);
    const washPadC = pxToWorld(316, 362);

    /**
     * Returns how much terrain displacement is allowed at world (x, z):
     *   0.0 = strictly flat compound / road / building / court collider pad
     *   1.0 = full natural terrain displacement
     */
    function displacementMask(x, z) {
      let mask = 1.0;

      // 1. Jalan Provinsi highway corridor (keep flat +/- 14m, smooth transition to 24m)
      const dHy = Math.sqrt(distToSegmentSq(x, z, hy0[0], hy0[1], hy1[0], hy1[1]));
      mask = Math.min(mask, smoothstep(13.5, 24.0, dHy));

      // 2. Golf access road corridor
      const dGr = Math.sqrt(distToSegmentSq(x, z, golfRd0[0], golfRd0[1], golfRd1[0], golfRd1[1]));
      mask = Math.min(mask, smoothstep(8.0, 16.0, dGr));

      // 3. Main BIB CAMP compound (Main Office, Office Legend, Canteen, Mabes, Camps, Sport Arena)
      const dx = x - compC[0], dz = z - compC[1];
      const lx = dx * compCos - dz * compSin;
      const lz = dx * compSin + dz * compCos;
      const boxDist = Math.max(Math.abs(lx) - 86.0, Math.abs(lz) - 98.0);
      mask = Math.min(mask, smoothstep(0.0, 18.0, boxDist));

      // 4. North commercial pads (Richeese Factory + Starbucks)
      const dNorth = Math.hypot((x - northC[0]) * 0.72, (z - northC[1]) * 1.15);
      mask = Math.min(mask, smoothstep(42.0, 58.0, dNorth));
      const dSbux = Math.hypot(x - starbucksC[0], z - starbucksC[1]);
      mask = Math.min(mask, smoothstep(24.0, 36.0, dSbux));

      // 5. South 3 Twin Camps (CAMP 14, CAMP 15, CAMP 16) & East WASH PAD
      const dSouthMess = Math.hypot(x - southMessC[0], z - southMessC[1]);
      mask = Math.min(mask, smoothstep(32.0, 44.0, dSouthMess));
      const dWash = Math.hypot(x - washPadC[0], z - washPadC[1]);
      mask = Math.min(mask, smoothstep(28.0, 40.0, dWash));

      // 6. North-West Kebun Karet roadside structures (CAMP GOLF COURSE now 100% open rolling fairway!)
      const nwPads = [[68, 14, 24], [86, 80, 14]];
      for (const [px, py, rad] of nwPads) {
        const [wx, wz] = pxToWorld(px, py);
        mask = Math.min(mask, smoothstep(rad, rad + 11.0, Math.hypot(x - wx, z - wz)));
      }

      // 7. Complete BIB CAMP Interconnected Black Asphalt Road Network (keep every drivable road strictly level at Y = 0.0!)
      if (global.BIBRoadNetwork && typeof global.BIBRoadNetwork.signedDistToRoadEdge === 'function') {
        const dRoad = global.BIBRoadNetwork.signedDistToRoadEdge(x, z);
        mask = Math.min(mask, smoothstep(2.5, 11.0, dRoad));
      }

      return mask;
    }

    /**
     * Real-world metric terrain elevation Y (meters) at (x, z).
     * Shared by both the subdivided terrain mesh AND tree/boulder/collider placement!
     */
    function sampleTerrainHeight(x, z) {
      // Single merged CAMP POOL lagoon basin (depressed smoothly below water surface y=-0.22)
      const dPool = Math.hypot((x - poolCenter[0]) * 0.56, (z - poolCenter[1]) * 0.96);
      const basin = 1.0 - smoothstep(14.5, 29.0, dPool);
      const pondDepression = basin * -1.60;

      // Subtle natural earthen embankment rim right outside CAMP POOL edge
      const rimPool = Math.exp(-Math.pow((dPool - 31.5) / 7.5, 2.0)) * 0.58;

      const flatMask = displacementMask(x, z);

      // Multi-octave world-space fBM rolling Kalimantan terrain + ridged Worley mounds
      const macro = noiseLib.fbm2D(x * 0.011 + 3.1, z * 0.011 - 1.7, 4, 411);
      const detail = noiseLib.fbm2D(x * 0.042 - 5.4, z * 0.042 + 2.3, 3, 733);
      const wCell = noiseLib.worley2D(x * 0.022, z * 0.022, 919);

      // Natural elevation rise toward outer West jungle & East laterite berm
      const westRidge = smoothstep(-58.0, -135.0, x) * (1.8 + Math.max(0.0, macro) * 2.6);
      const eastBerm  = smoothstep(58.0, 132.0, x) * smoothstep(-35.0, 90.0, z) * (1.2 + (1.0 - wCell.f1) * 1.6);
      const gentleRoll = (macro * 1.15 + detail * 0.35);

      const displaced = (westRidge + eastBerm + gentleRoll + rimPool) * flatMask;
      return pondDepression + (basin > 0.25 ? displaced * 0.15 : displaced);
    }

    /**
     * Generates a subdivided, vertex-displaced terrain diorama mesh with
     * area-weighted recalculated smooth normals (`computeVertexNormals`).
     */
    function appendDisplacedTerrain(builder, worldW, worldH, segX, segZ) {
      const cols = segX + 1, rows = segZ + 1;
      const positions = new Float32Array(cols * rows * 3);
      const colors = new Float32Array(cols * rows * 3);
      const matIds = new Float32Array(cols * rows);
      const indices = [];

      const halfW = worldW * 0.5, halfH = worldH * 0.5;
      const poolC = pxToWorld(182, 532);

      // Zone helpers matching the exact satellite map land-use regions
      for (let rz = 0; rz < rows; rz++) {
        const vz = rz / segZ;
        const z = -halfH + vz * worldH;
        const py = vz * 594.0;
        for (let rx = 0; rx < cols; rx++) {
          const vx = rx / segX;
          const x = -halfW + vx * worldW;
          const px = vx * 387.0;
          const y = sampleTerrainHeight(x, z);

          const vi = rz * cols + rx;
          positions[vi * 3]     = x;
          positions[vi * 3 + 1] = y;
          positions[vi * 3 + 2] = z;

          // Determine natural biome albedo (sRGB) & material ID per vertex
          let r = 0.24, g = 0.42, b = 0.19, matId = 0; // grass_base

          // East WASH PAD laterite zone (~px 270..387, py 235..448)
          const inLaterite = (px > 272 && py > 235 && py < 448 && (px - 266) > (374 - py) * 0.18);
          // CAMP GOLF COURSE manicured grass (~px 240..387, py 448..594)
          const inGolf = (px > 240 && py >= 448);
          // Merged CAMP POOL earthen shoreline
          const dPool = Math.hypot((x - poolC[0]) * 0.56, (z - poolC[1]) * 0.96);
          const inPondBank = (dPool < 29.5);

          if (inPondBank) {
            r = 0.50; g = 0.40; b = 0.27; matId = 3; // damp laterite pool bank
          } else if (inLaterite) {
            r = 0.58; g = 0.46; b = 0.30; matId = 3; // laterite soil
          } else if (inGolf) {
            r = 0.28; g = 0.56; b = 0.22; matId = 0; // golf grass
          }

          colors[vi * 3]     = r;
          colors[vi * 3 + 1] = g;
          colors[vi * 3 + 2] = b;
          matIds[vi]         = matId;
        }
      }

      // Build triangle indices with +Y outward CCW winding
      for (let rz = 0; rz < segZ; rz++) {
        for (let rx = 0; rx < segX; rx++) {
          const i00 = rz * cols + rx;
          const i10 = i00 + 1;
          const i01 = i00 + cols;
          const i11 = i01 + 1;
          // CCW looking down from +Y: i00 -> i01 -> i11 and i00 -> i11 -> i10
          indices.push(i00, i01, i11);
          indices.push(i00, i11, i10);
        }
      }

      // Recalculate smooth normals AFTER vertex displacement!
      const normals = computeVertexNormals(positions, indices);

      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i], b = indices[i + 1], c = indices[i + 2];
        // Unified terrain matId=0 enables smooth per-pixel domain-warped biome blending
        // (zero triangle-grid sawtooth edges on pond shorelines & laterite field!)
        builder.pushRawTri(
          [positions[a*3], positions[a*3+1], positions[a*3+2]],
          [positions[b*3], positions[b*3+1], positions[b*3+2]],
          [positions[c*3], positions[c*3+1], positions[c*3+2]],
          [normals[a*3],   normals[a*3+1],   normals[a*3+2]],
          [normals[b*3],   normals[b*3+1],   normals[b*3+2]],
          [normals[c*3],   normals[c*3+1],   normals[c*3+2]],
          [colors[a*3],    colors[a*3+1],    colors[a*3+2]],
          [colors[b*3],    colors[b*3+1],    colors[b*3+2]],
          [colors[c*3],    colors[c*3+1],    colors[c*3+2]],
          0, 0, 0
        );
      }

      // Add clean architectural diorama perimeter skirt down to y = -4.0m
      const skirtY = -4.0;
      const pushSkirt = (iA, iB) => {
        const ax = positions[iA*3], ay = positions[iA*3+1], az = positions[iA*3+2];
        const bx = positions[iB*3], by = positions[iB*3+1], bz = positions[iB*3+2];
        builder.addQuad([ax, skirtY, az], [bx, skirtY, bz], [bx, by, bz], [ax, ay, az], 'soil_laterite');
      };
      for (let rx = 0; rx < segX; rx++) {
        pushSkirt(rx, rx + 1); // North edge (-Z)
        pushSkirt(segZ * cols + rx + 1, segZ * cols + rx); // South edge (+Z)
      }
      for (let rz = 0; rz < segZ; rz++) {
        pushSkirt((rz + 1) * cols, rz * cols); // West edge (-X)
        pushSkirt(rz * cols + segX, (rz + 1) * cols + segX); // East edge (+X)
      }
    }

    /**
     * Generates a subdivided icosphere boulder displaced along its radial normal
     * using Worley + fBM rock noise, then recalculates smooth vertex normals!
     */
    function appendDisplacedBoulder(builder, cx, cz, radiusX, radiusY, radiusZ, seedVal) {
      const groundY = sampleTerrainHeight(cx, cz);
      // Base icosahedron (12 verts, 20 tris) -> subdivide 2x => 320 tris per rock!
      const t = (1.0 + Math.sqrt(5.0)) * 0.5;
      let verts = [
        [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
        [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
        [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
      ].map(v => {
        const l = Math.hypot(v[0], v[1], v[2]);
        return [v[0] / l, v[1] / l, v[2] / l];
      });
      let tris = [
        [0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],
        [1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],
        [3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],
        [4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1],
      ];

      // Subdivide twice for crisp organic rock displacement
      for (let sub = 0; sub < 2; sub++) {
        const midCache = new Map();
        const getMid = (a, b) => {
          const key = a < b ? `${a}_${b}` : `${b}_${a}`;
          if (midCache.has(key)) return midCache.get(key);
          const va = verts[a], vb = verts[b];
          const mx = va[0] + vb[0], my = va[1] + vb[1], mz = va[2] + vb[2];
          const l = Math.hypot(mx, my, mz) || 1;
          const idx = verts.length;
          verts.push([mx / l, my / l, mz / l]);
          midCache.set(key, idx);
          return idx;
        };
        const next = [];
        for (const [a, b, c] of tris) {
          const ab = getMid(a, b), bc = getMid(b, c), ca = getMid(c, a);
          next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
        }
        tris = next;
      }

      // Apply radial vertex displacement via fBM + Worley rock noise
      const positions = new Float32Array(verts.length * 3);
      for (let i = 0; i < verts.length; i++) {
        const [nx, ny, nz] = verts[i];
        const n1 = noiseLib.fbm2D(nx * 2.1 + seedVal, nz * 2.1 + ny * 1.7 - seedVal, 3, 613);
        const w1 = noiseLib.worley2D(nx * 2.4 + ny * 1.2 + seedVal, nz * 2.4 - ny * 1.1, 887);
        const disp = 0.78 + 0.24 * (1.0 - w1.f1) + 0.16 * n1;
        // Flatten underside slightly so boulder embeds firmly into terrain
        const yScale = ny < 0 ? radiusY * 0.55 : radiusY;
        positions[i * 3]     = cx + nx * radiusX * disp;
        positions[i * 3 + 1] = groundY + radiusY * 0.28 + ny * yScale * disp;
        positions[i * 3 + 2] = cz + nz * radiusZ * disp;
      }

      const indices = [];
      for (const [a, b, c] of tris) indices.push(a, b, c);
      // Recalculate smooth vertex normals after displacement!
      const normals = computeVertexNormals(positions, indices);
      const rockCol = [0.46, 0.45, 0.42]; // sRGB stone base

      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i], b = indices[i + 1], c = indices[i + 2];
        builder.pushRawTri(
          [positions[a*3], positions[a*3+1], positions[a*3+2]],
          [positions[b*3], positions[b*3+1], positions[b*3+2]],
          [positions[c*3], positions[c*3+1], positions[c*3+2]],
          [normals[a*3],   normals[a*3+1],   normals[a*3+2]],
          [normals[b*3],   normals[b*3+1],   normals[b*3+2]],
          [normals[c*3],   normals[c*3+1],   normals[c*3+2]],
          rockCol, rockCol, rockCol,
          4, 4, 4 // matId = 4 (Natural Displaced Rock)
        );
      }
    }

    return {
      sampleTerrainHeight,
      displacementMask,
      appendDisplacedTerrain,
      appendDisplacedBoulder,
      computeVertexNormals,
    };
  }

  global.BIBTerrainDisplacement = {
    createTerrainSystem,
    computeVertexNormals,
  };
})(typeof window !== 'undefined' ? window : globalThis);
