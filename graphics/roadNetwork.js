/**
 * BIB CAMP Unified Drivable Black Asphalt Road Network Module
 * ---------------------------------------------------------------------------
 * Single source of truth shared by:
 *   1. Terrain Displacement (`terrainDisplacement.js`): keeps every road corridor
 *      strictly level (Y = 0.0) so no terrain hump ever pokes through asphalt.
 *   2. 3D Scene Builder (`sceneViewerApp.js`): renders dark black asphalt roads,
 *      crisp white edge lines, dashed yellow centerlines, and automatically keeps
 *      trees, oil palms, shrubs, and boulders clear of every driving lane.
 *   3. Upcoming Driving Simulator Gameplay: defines entry/exit gate checkpoints,
 *      drivable lane centerlines, and off-road / collision detection bounds.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.BIBRoadNetwork = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const IMG_W = 387.0, IMG_H = 594.0, SCALE = 0.72;
  function pxToWorld(px, py) {
    return [(px - IMG_W * 0.5) * SCALE, (py - IMG_H * 0.5) * SCALE];
  }

  /**
   * Complete interconnected drivable black asphalt network connecting ALL 17 zones
   * of BIB CAMP with smooth intersections and zero dead-end traps.
   * Coordinates are in map pixel space [0..387] x [0..594]; width is in meters.
   */
  const ROAD_SEGMENTS = [
    // 1. Z01 — JALAN PROVINSI (Main Artery Highway)
    { id: 'provinsi_main', a: [0, 8], b: [387, 192], width: 11.4, shoulder: 14.0, centerDash: true, edgeLines: true, zone: 'Z01' },

    // 2. Z03 — STARBUCKS Access & Drive-Thru Apron (North of Jalan Provinsi)
    { id: 'sbux_in',    a: [176, 92],  b: [184, 78],  width: 5.8, shoulder: 7.2, centerDash: false, edgeLines: true, zone: 'Z03' },
    { id: 'sbux_front', a: [184, 78],  b: [222, 96],  width: 5.8, shoulder: 7.2, centerDash: false, edgeLines: true, zone: 'Z03' },
    { id: 'sbux_out',   a: [222, 96],  b: [216, 111], width: 5.8, shoulder: 7.2, centerDash: false, edgeLines: true, zone: 'Z03' },

    // 3. Z04 — RICHEESE FACTORY Access & Drive-Thru Connector (NE of Jalan Provinsi)
    { id: 'rch_in',     a: [294, 148], b: [304, 132], width: 6.4, shoulder: 8.0, centerDash: false, edgeLines: true, zone: 'Z04' },
    { id: 'rch_front',  a: [304, 132], b: [358, 156], width: 6.4, shoulder: 8.0, centerDash: false, edgeLines: true, zone: 'Z04' },
    { id: 'rch_out',    a: [358, 156], b: [350, 175], width: 6.4, shoulder: 8.0, centerDash: false, edgeLines: true, zone: 'Z04' },

    // 4. Z05 — GERBANG UTAMA (Entry/Exit Portal) & PARKIRAN PLAZA Ring
    { id: 'gate_main',      a: [256, 130], b: [238, 168], width: 10.4, shoulder: 12.4, centerDash: true,  edgeLines: true, zone: 'Z05' },
    { id: 'plaza_north',    a: [238, 168], b: [152, 128], width: 8.2,  shoulder: 9.8,  centerDash: true,  edgeLines: true, zone: 'Z05' },
    { id: 'plaza_west_in',  a: [152, 128], b: [116, 164], width: 7.6,  shoulder: 9.2,  centerDash: true,  edgeLines: true, zone: 'Z05' },
    { id: 'plaza_east_out', a: [238, 168], b: [248, 174], width: 7.8,  shoulder: 9.4,  centerDash: true,  edgeLines: true, zone: 'Z05' },

    // 5. Z02 — KEBUN KARET Scenic Access Loop (Northwest)
    { id: 'karet_in',   a: [116, 164], b: [66, 132],  width: 6.2, shoulder: 7.6, centerDash: false, edgeLines: true, zone: 'Z02' },
    { id: 'karet_west', a: [66, 132],  b: [24, 198],  width: 6.2, shoulder: 7.6, centerDash: false, edgeLines: true, zone: 'Z02' },
    { id: 'karet_out',  a: [24, 198],  b: [74, 214],  width: 6.2, shoulder: 7.6, centerDash: false, edgeLines: true, zone: 'Z02' },

    // 6. MAIN COMPOUND SPINE — Z06 (MAIN OFFICE), Z07 (OFFICE LEGEND & CANTEEN), Z08 (MABES)
    // West Boulevard along Kebun Karet & west of Z09 (CAMP BOSS -> CAMP 3)
    { id: 'west_blvd_n', a: [116, 164], b: [74, 214],  width: 7.4, shoulder: 9.0, centerDash: true, edgeLines: true, zone: 'Z09' },
    { id: 'west_blvd_s', a: [74, 214],  b: [28, 286],  width: 7.4, shoulder: 9.0, centerDash: true, edgeLines: true, zone: 'Z09' },

    // Main East Spine between Z06/Z07 (MAIN OFFICE, OFFICE LEGEND, CANTEEN) & Z08 (MABES) -> Z13 (SPORT ARENA) -> South Hub
    { id: 'east_spine_n1', a: [248, 174], b: [262, 205], width: 7.0, shoulder: 8.4, centerDash: true, edgeLines: true, zone: 'Z08' },
    { id: 'east_spine_n2', a: [262, 205], b: [274, 236], width: 7.0, shoulder: 8.4, centerDash: true, edgeLines: true, zone: 'Z08' },
    { id: 'east_spine_m',  a: [274, 236], b: [262, 288], width: 7.2, shoulder: 8.6, centerDash: true, edgeLines: true, zone: 'Z07' },
    { id: 'east_spine_s',  a: [262, 288], b: [168, 394], width: 7.8, shoulder: 9.4, centerDash: true, edgeLines: true, zone: 'Z13' },

    // Central Plaza & Canteen Connectors (passing cleanly around MAIN OFFICE & south of CANTEEN)
    { id: 'cross_office_n', a: [116, 164], b: [142, 200], width: 6.0, shoulder: 7.4, centerDash: false, edgeLines: true, zone: 'Z06' },
    { id: 'canteen_plaza',  a: [262, 288], b: [184, 340], width: 6.4, shoulder: 7.8, centerDash: false, edgeLines: true, zone: 'Z07' },
    { id: 'canteen_south',  a: [184, 340], b: [168, 394], width: 6.4, shoulder: 7.8, centerDash: false, edgeLines: true, zone: 'Z07' },

    // Z08 — MABES Outer Ring Road (completely circling all 6 MABES buildings with wide clearance!)
    { id: 'mabes_n',  a: [248, 174], b: [276, 152], width: 6.4, shoulder: 7.8, centerDash: false, edgeLines: true, zone: 'Z08' },
    { id: 'mabes_ne', a: [276, 152], b: [376, 196], width: 6.4, shoulder: 7.8, centerDash: false, edgeLines: true, zone: 'Z08' },
    { id: 'mabes_se', a: [376, 196], b: [358, 278], width: 6.4, shoulder: 7.8, centerDash: false, edgeLines: true, zone: 'Z08' },
    { id: 'mabes_sw', a: [358, 278], b: [262, 288], width: 6.4, shoulder: 7.8, centerDash: false, edgeLines: true, zone: 'Z08' },

    // Alley between Z09 (CAMP BOSS/2/18/3) and Z10 (CAMP 1/19/7/8)
    { id: 'mess_z09_top', a: [142, 200], b: [130, 224], width: 5.4, shoulder: 6.6, centerDash: false, edgeLines: false, zone: 'Z09' },
    { id: 'mess_z09_z10', a: [130, 224], b: [78, 296],  width: 5.2, shoulder: 6.4, centerDash: false, edgeLines: false, zone: 'Z09' },
    { id: 'mess_z09_bot', a: [78, 296],  b: [62, 320],  width: 5.4, shoulder: 6.6, centerDash: false, edgeLines: false, zone: 'Z10' },

    // Street between Z10 (CAMP 7/8/GM1/GM2) and Z11 (Laundry/CAMP 5/OYO/6/9) -> South Hub (168, 394)
    { id: 'mess_z10_z11_a', a: [28, 286],  b: [62, 320],  width: 6.2, shoulder: 7.6, centerDash: false, edgeLines: true, zone: 'Z11' },
    { id: 'mess_z10_z11_b', a: [62, 320],  b: [168, 394], width: 6.2, shoulder: 7.6, centerDash: false, edgeLines: true, zone: 'Z11' },

    // 7. Z14 — WASH PAD Straight Drive-Through Tunnel (Enter West, Pass Under 3 Yellow Gantries, Exit East -> South!)
    { id: 'wash_enter',  a: [262, 288], b: [285, 359], width: 6.6, shoulder: 8.0, centerDash: true,  edgeLines: true, zone: 'Z14' },
    { id: 'wash_bay',    a: [285, 359], b: [344, 378], width: 6.2, shoulder: 7.4, centerDash: false, edgeLines: true, zone: 'Z14' },
    { id: 'wash_exit_e', a: [344, 378], b: [348, 438], width: 7.0, shoulder: 8.6, centerDash: true,  edgeLines: true, zone: 'Z14' },
    { id: 'wash_exit_s', a: [348, 438], b: [284, 456], width: 7.2, shoulder: 8.8, centerDash: true,  edgeLines: true, zone: 'Z14' },

    // 8. Z13 (CAMP SPORT ARENA) -> Z17 (CAMP GOLF COURSE) Main Diagonal Avenue
    { id: 'south_diag_1', a: [168, 394], b: [284, 456], width: 8.0, shoulder: 9.6, centerDash: true, edgeLines: true, zone: 'Z13' },
    { id: 'south_diag_2', a: [284, 456], b: [368, 496], width: 7.4, shoulder: 9.0, centerDash: true, edgeLines: true, zone: 'Z17' },

    // 9. Z12 (CAMP 14, CAMP 15, CAMP 16) Access & North Shore of Z16 (CAMP POOL)
    { id: 'twin_camp_rd', a: [168, 394], b: [148, 478], width: 7.6, shoulder: 9.2, centerDash: true, edgeLines: true, zone: 'Z12' },

    // 10. Z15 — SARANG COBRA (West Oil Palm Scenic Driving Loop) branching cleanly from CAMP POOL West/South
    { id: 'cobra_in',   a: [92, 504],  b: [74, 434],  width: 6.4, shoulder: 7.8, centerDash: false, edgeLines: true, zone: 'Z15' },
    { id: 'cobra_nw',   a: [74, 434],  b: [30, 398],  width: 6.4, shoulder: 7.8, centerDash: false, edgeLines: true, zone: 'Z15' },
    { id: 'cobra_west', a: [30, 398],  b: [24, 488],  width: 6.4, shoulder: 7.8, centerDash: false, edgeLines: true, zone: 'Z15' },
    { id: 'cobra_sw',   a: [24, 488],  b: [46, 566],  width: 6.4, shoulder: 7.8, centerDash: false, edgeLines: true, zone: 'Z15' },
    { id: 'cobra_out',  a: [46, 566],  b: [116, 582], width: 6.4, shoulder: 7.8, centerDash: false, edgeLines: true, zone: 'Z15' },

    // 11. Z16 — CAMP POOL Full Scenic Perimeter Ring Road (completely surrounding the single merged pool!)
    { id: 'pool_nw', a: [92, 504],  b: [148, 478], width: 7.0, shoulder: 8.6, centerDash: true, edgeLines: true, zone: 'Z16' },
    { id: 'pool_n',  a: [148, 478], b: [250, 482], width: 7.0, shoulder: 8.6, centerDash: true, edgeLines: true, zone: 'Z16' },
    { id: 'pool_ne', a: [250, 482], b: [264, 532], width: 7.0, shoulder: 8.6, centerDash: true, edgeLines: true, zone: 'Z16' },
    { id: 'pool_se', a: [264, 532], b: [248, 582], width: 7.0, shoulder: 8.6, centerDash: true, edgeLines: true, zone: 'Z16' },
    { id: 'pool_s',  a: [248, 582], b: [116, 582], width: 7.0, shoulder: 8.6, centerDash: true, edgeLines: true, zone: 'Z16' },
    { id: 'pool_sw', a: [116, 582], b: [92, 566],  width: 7.0, shoulder: 8.6, centerDash: true, edgeLines: true, zone: 'Z16' },
    { id: 'pool_w',  a: [92, 566],  b: [92, 504],  width: 7.0, shoulder: 8.6, centerDash: true, edgeLines: true, zone: 'Z16' },

    // 12. Z17 — CAMP GOLF COURSE Scenic Perimeter Loop (connects Pool East <-> Golf Greens <-> Golf Avenue)
    { id: 'golf_conn', a: [250, 482], b: [284, 456], width: 7.0, shoulder: 8.6, centerDash: false, edgeLines: true, zone: 'Z17' },
    { id: 'golf_e',    a: [368, 496], b: [370, 580], width: 6.6, shoulder: 8.2, centerDash: false, edgeLines: true, zone: 'Z17' },
    { id: 'golf_s',    a: [370, 580], b: [248, 582], width: 6.6, shoulder: 8.2, centerDash: false, edgeLines: true, zone: 'Z17' },
  ];

  // Precomputed world-space segments for fast distance queries & smooth junction discs
  const WORLD_SEGMENTS = ROAD_SEGMENTS.map(seg => {
    const a = pxToWorld(seg.a[0], seg.a[1]);
    const b = pxToWorld(seg.b[0], seg.b[1]);
    return { ...seg, wa: a, wb: b };
  });

  // Unique intersection nodes (world coords + max connected road width for seamless asphalt junction rounds)
  const nodeMap = new Map();
  for (const s of WORLD_SEGMENTS) {
    for (const [ptPx, ptW] of [[s.a, s.wa], [s.b, s.wb]]) {
      const key = `${ptPx[0]}_${ptPx[1]}`;
      const prev = nodeMap.get(key);
      if (!prev) {
        nodeMap.set(key, { px: ptPx, wx: ptW[0], wz: ptW[1], radius: s.width * 0.52, shoulderR: s.shoulder * 0.52 });
      } else {
        prev.radius = Math.max(prev.radius, s.width * 0.52);
        prev.shoulderR = Math.max(prev.shoulderR, s.shoulder * 0.52);
      }
    }
  }
  const JUNCTION_NODES = Array.from(nodeMap.values());

  function distToSegmentSq(x, z, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-6) return (x - ax) * (x - ax) + (z - az) * (z - az);
    const t = Math.max(0.0, Math.min(1.0, ((x - ax) * dx + (z - az) * dz) / lenSq));
    const cx = ax + t * dx, cz = az + t * dz;
    return (x - cx) * (x - cx) + (z - cz) * (z - cz);
  }

  /**
   * Returns minimum distance (meters) from world point (x, z) to the EDGE of any
   * black asphalt road (negative means inside the drivable asphalt surface!).
   */
  function signedDistToRoadEdge(x, z) {
    let minSigned = Infinity;
    for (let i = 0; i < WORLD_SEGMENTS.length; i++) {
      const s = WORLD_SEGMENTS[i];
      const d = Math.sqrt(distToSegmentSq(x, z, s.wa[0], s.wa[1], s.wb[0], s.wb[1]));
      const signed = d - s.width * 0.5;
      if (signed < minSigned) minSigned = signed;
    }
    return minSigned;
  }

  /**
   * Returns true if world point (x, z) is within `clearanceM` meters of any black
   * asphalt road edge (used to keep trees, palms, shrubs & boulders off the road!).
   */
  function isNearRoad(x, z, clearanceM = 2.8) {
    return signedDistToRoadEdge(x, z) < clearanceM;
  }

  /**
   * Renders the complete interconnected black asphalt road network, smooth rounded
   * intersection pads, concrete curb shoulders, white edge lines, and dashed yellow
   * centerlines directly into a GeometryBuilder.
   */
  function appendRoadNetworkGeometry(builder) {
    // 1. Concrete shoulder/curb base & rounded intersection pads (prevents ugly miter gaps!)
    for (const n of JUNCTION_NODES) {
      builder.addCylinder(n.wx, 0.08, n.wz, n.shoulderR, n.shoulderR, 0.04, 14, 'concrete_yard');
      builder.addCylinder(n.wx, 0.13, n.wz, n.radius,    n.radius,    0.04, 14, 'asphalt');
    }

    // 2. Asphalt strips + curb shoulders + crisp road markings
    for (const s of WORLD_SEGMENTS) {
      const [ax, az] = s.wa, [bx, bz] = s.wb;
      const dx = bx - ax, dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) continue;
      const ux = dx / len, uz = dz / len;
      const nx = -uz, nz = ux;

      // Subtle concrete shoulder curb beneath black asphalt
      builder.addRoadStrip(s.wa, s.wb, s.shoulder, 0.12, 'concrete_yard');
      // Primary drivable black asphalt surface (Y = 0.17m)
      builder.addRoadStrip(s.wa, s.wb, s.width, 0.17, 'asphalt');

      // White road edge lines inset 0.45m from asphalt border (stop 2.5m before junctions for clean intersections)
      if (s.edgeLines && len > 8.0) {
        const inset = Math.min(2.6, len * 0.18);
        const halfEdge = s.width * 0.5 - 0.45;
        for (const side of [-halfEdge, halfEdge]) {
          builder.addRoadStrip(
            [ax + ux * inset + nx * side, az + uz * inset + nz * side],
            [bx - ux * inset + nx * side, bz - uz * inset + nz * side],
            0.22, 0.21, 'road_marking'
          );
        }
      }

      // Dashed yellow centerline for two-way driving clarity
      if (s.centerDash && len > 10.0) {
        const startT = 3.5, endT = len - 3.5;
        for (let t = startT; t + 3.6 < endT; t += 8.6) {
          builder.addRoadStrip(
            [ax + ux * t, az + uz * t],
            [ax + ux * (t + 4.0), az + uz * (t + 4.0)],
            0.26, 0.21, 'road_yellow'
          );
        }
      }
    }

    // 3. Entry/Exit Gate Zebra Crosswalk & Start/Finish Checker Line at Parkiran Plaza Gate (Z05)
    const gA = pxToWorld(256, 130), gB = pxToWorld(238, 168);
    const gdx = gB[0] - gA[0], gdz = gB[1] - gA[1], glen = Math.hypot(gdx, gdz) || 1;
    const gux = gdx / glen, guz = gdz / glen, gnx = -guz, gnz = gux;
    const gateMidX = gA[0] + gux * (glen * 0.62), gateMidZ = gA[1] + guz * (glen * 0.62);
    for (let si = -4; si <= 4; si++) {
      const sx = gateMidX + gnx * (si * 1.05), sz = gateMidZ + gnz * (si * 1.05);
      builder.addRoadStrip([sx - gux * 1.4, sz - guz * 1.4], [sx + gux * 1.4, sz + guz * 1.4], 0.52, 0.22, 'road_marking');
    }
  }

  // Official Gate Start/Finish metadata for upcoming driving gameplay
  const GATE_CHECKPOINT = Object.freeze({
    entryPx: [247, 149],
    entryWorld: pxToWorld(247, 149),
    headingRad: Math.atan2(pxToWorld(238, 168)[1] - pxToWorld(256, 130)[1], pxToWorld(238, 168)[0] - pxToWorld(256, 130)[0]),
  });

  return {
    ROAD_SEGMENTS,
    WORLD_SEGMENTS,
    JUNCTION_NODES,
    GATE_CHECKPOINT,
    signedDistToRoadEdge,
    isNearRoad,
    appendRoadNetworkGeometry,
  };
});
