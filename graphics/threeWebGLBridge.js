/**
 * Lightweight Three.js-Compatible Bridge for BIB CAMP 12-Aspect PBR & HDR WebGL Engine
 * ------------------------------------------------------------------------------------
 * Provides the exact Three.js API surface (`window.THREE`: Vector3, Euler, Color, Box3,
 * Object3D, Group, Scene, PerspectiveCamera, BoxGeometry, CylinderGeometry, ConeGeometry,
 * RingGeometry, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, MeshBasicMaterial)
 * so plug-and-play Three.js gameplay modules like `double_cabin_gameplay_kit.js` run
 * 100% natively inside the BIB CAMP 12-aspect PBR + HDR + Soft-Shadow + Planar-Reflection
 * WebGL renderer with ZERO external CDN dependencies.
 */
(function (global) {
  'use strict';

  const DoubleSide = 2;

  class Vector3 {
    constructor(x = 0, y = 0, z = 0) {
      this.x = x; this.y = y; this.z = z;
    }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone() { return new Vector3(this.x, this.y, this.z); }
    lerp(v, alpha) {
      this.x += (v.x - this.x) * alpha;
      this.y += (v.y - this.y) * alpha;
      this.z += (v.z - this.z) * alpha;
      return this;
    }
    add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
    sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  }

  class Euler {
    constructor(x = 0, y = 0, z = 0, order = 'XYZ') {
      this.x = x; this.y = y; this.z = z; this.order = order;
    }
    set(x, y, z, order) {
      this.x = x; this.y = y; this.z = z;
      if (order) this.order = order;
      return this;
    }
  }

  class Color {
    constructor(val = 0xffffff) {
      this.r = 1; this.g = 1; this.b = 1;
      this.set(val);
    }
    setHex(hex) {
      const h = Math.floor(Number(hex) || 0);
      this.r = ((h >> 16) & 255) / 255;
      this.g = ((h >> 8) & 255) / 255;
      this.b = (h & 255) / 255;
      return this;
    }
    set(val) {
      if (val instanceof Color) {
        this.r = val.r; this.g = val.g; this.b = val.b;
      } else if (typeof val === 'number') {
        this.setHex(val);
      } else if (typeof val === 'string' && val.startsWith('#')) {
        this.setHex(parseInt(val.slice(1), 16));
      }
      return this;
    }
    getHex() {
      return ((Math.round(this.r * 255) & 255) << 16) |
             ((Math.round(this.g * 255) & 255) << 8) |
             (Math.round(this.b * 255) & 255);
    }
  }

  function mat4Identity() {
    return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  }

  function mat4Multiply(a, b, out) {
    const o = out || new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      const b0 = b[c*4], b1 = b[c*4+1], b2 = b[c*4+2], b3 = b[c*4+3];
      o[c*4]   = a[0]*b0 + a[4]*b1 + a[8]*b2  + a[12]*b3;
      o[c*4+1] = a[1]*b0 + a[5]*b1 + a[9]*b2  + a[13]*b3;
      o[c*4+2] = a[2]*b0 + a[6]*b1 + a[10]*b2 + a[14]*b3;
      o[c*4+3] = a[3]*b0 + a[7]*b1 + a[11]*b2 + a[15]*b3;
    }
    return o;
  }

  // Standard Three.js right-handed column-major local matrix: T * Rx * Ry * Rz * S
  function composeLocalMatrix(pos, rot, scale, out) {
    const cx = Math.cos(rot.x), sx = Math.sin(rot.x);
    const cy = Math.cos(rot.y), sy = Math.sin(rot.y);
    const cz = Math.cos(rot.z), sz = Math.sin(rot.z);

    // Intrinsic XYZ (M = Rx * Ry * Rz)
    const ae = cx * cz, af = cx * sz, be = sx * cz, bf = sx * sz;
    const m00 = cy * cz;
    const m01 = -cy * sz;
    const m02 = sy;

    const m10 = af + be * sy;
    const m11 = ae - bf * sy;
    const m12 = -sx * cy;

    const m20 = bf - ae * sy;
    const m21 = be + af * sy;
    const m22 = cx * cy;

    const o = out || new Float32Array(16);
    o[0]  = m00 * scale.x; o[1]  = m10 * scale.x; o[2]  = m20 * scale.x; o[3]  = 0;
    o[4]  = m01 * scale.y; o[5]  = m11 * scale.y; o[6]  = m21 * scale.y; o[7]  = 0;
    o[8]  = m02 * scale.z; o[9]  = m12 * scale.z; o[10] = m22 * scale.z; o[11] = 0;
    o[12] = pos.x;         o[13] = pos.y;         o[14] = pos.z;         o[15] = 1;
    return o;
  }

  function transformPointMat4(m, x, y, z) {
    return [
      m[0]*x + m[4]*y + m[8]*z  + m[12],
      m[1]*x + m[5]*y + m[9]*z  + m[13],
      m[2]*x + m[6]*y + m[10]*z + m[14],
    ];
  }

  class Object3D {
    constructor() {
      this.position = new Vector3(0, 0, 0);
      this.rotation = new Euler(0, 0, 0, 'XYZ');
      this.scale = new Vector3(1, 1, 1);
      this.children = [];
      this.parent = null;
      this.visible = true;
      this.castShadow = false;
      this.receiveShadow = false;
      this.userData = {};
      this.matrix = mat4Identity();
      this.matrixWorld = mat4Identity();
    }
    add(...objs) {
      for (const obj of objs) {
        if (!obj) continue;
        if (obj.parent) obj.parent.remove(obj);
        obj.parent = this;
        this.children.push(obj);
      }
      return this;
    }
    remove(obj) {
      const idx = this.children.indexOf(obj);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        obj.parent = null;
      }
      return this;
    }
    updateMatrix() {
      composeLocalMatrix(this.position, this.rotation, this.scale, this.matrix);
    }
    updateWorldMatrix(updateParents = false, updateChildren = false) {
      if (updateParents && this.parent) {
        this.parent.updateWorldMatrix(true, false);
      }
      this.updateMatrix();
      if (this.parent) {
        mat4Multiply(this.parent.matrixWorld, this.matrix, this.matrixWorld);
      } else {
        this.matrixWorld.set(this.matrix);
      }
      if (updateChildren) {
        for (let i = 0; i < this.children.length; i++) {
          this.children[i].updateWorldMatrix(false, true);
        }
      }
    }
  }

  class Group extends Object3D {}
  class Scene extends Object3D {}

  class PerspectiveCamera extends Object3D {
    constructor(fov = 48, aspect = 1.5, near = 0.2, far = 1200) {
      super();
      this.fov = fov;
      this.aspect = aspect;
      this.near = near;
      this.far = far;
      this.target = new Vector3(0, 0, -1);
    }
    lookAt(xOrVec, y, z) {
      if (xOrVec && typeof xOrVec === 'object') {
        this.target.copy(xOrVec);
      } else {
        this.target.set(xOrVec || 0, y || 0, z || 0);
      }
    }
  }

  // Geometry Builders (strict CCW outward normals)
  class BufferGeometry {
    constructor(positions, normals, minV, maxV) {
      this.positions = new Float32Array(positions);
      this.normals = new Float32Array(normals);
      this.min = new Vector3(minV[0], minV[1], minV[2]);
      this.max = new Vector3(maxV[0], maxV[1], maxV[2]);
    }
  }

  function pushQuad(pos, norm, p0, p1, p2, p3, n) {
    pos.push(
      p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2],
      p0[0], p0[1], p0[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]
    );
    for (let i = 0; i < 6; i++) norm.push(n[0], n[1], n[2]);
  }

  function pushTriAuto(pos, norm, p0, p1, p2, forcedN = null) {
    let nx, ny, nz;
    if (forcedN) {
      [nx, ny, nz] = forcedN;
    } else {
      const ux = p1[0]-p0[0], uy = p1[1]-p0[1], uz = p1[2]-p0[2];
      const vx = p2[0]-p0[0], vy = p2[1]-p0[1], vz = p2[2]-p0[2];
      nx = uy*vz - uz*vy; ny = uz*vx - ux*vz; nz = ux*vy - uy*vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
    }
    pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }

  class BoxGeometry extends BufferGeometry {
    constructor(w = 1, h = 1, d = 1) {
      const hx = w * 0.5, hy = h * 0.5, hz = d * 0.5;
      const pos = [], norm = [];
      pushQuad(pos, norm, [-hx, -hy,  hz], [ hx, -hy,  hz], [ hx,  hy,  hz], [-hx,  hy,  hz], [ 0,  0,  1]); // +Z
      pushQuad(pos, norm, [ hx, -hy, -hz], [-hx, -hy, -hz], [-hx,  hy, -hz], [ hx,  hy, -hz], [ 0,  0, -1]); // -Z
      pushQuad(pos, norm, [-hx,  hy,  hz], [ hx,  hy,  hz], [ hx,  hy, -hz], [-hx,  hy, -hz], [ 0,  1,  0]); // +Y
      pushQuad(pos, norm, [-hx, -hy, -hz], [ hx, -hy, -hz], [ hx, -hy,  hz], [-hx, -hy,  hz], [ 0, -1,  0]); // -Y
      pushQuad(pos, norm, [ hx, -hy,  hz], [ hx, -hy, -hz], [ hx,  hy, -hz], [ hx,  hy,  hz], [ 1,  0,  0]); // +X
      pushQuad(pos, norm, [-hx, -hy, -hz], [-hx, -hy,  hz], [-hx,  hy,  hz], [-hx,  hy, -hz], [-1,  0,  0]); // -X
      super(pos, norm, [-hx, -hy, -hz], [hx, hy, hz]);
    }
  }

  class CylinderGeometry extends BufferGeometry {
    constructor(rTop = 1, rBot = 1, height = 1, segs = 12) {
      const hy = height * 0.5;
      const pos = [], norm = [];
      const nSeg = Math.max(6, Math.round(segs));
      for (let i = 0; i < nSeg; i++) {
        const a0 = (i / nSeg) * Math.PI * 2;
        const a1 = ((i + 1) / nSeg) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0);
        const c1 = Math.cos(a1), s1 = Math.sin(a1);
        const b0 = [rBot * c0, -hy, rBot * s0];
        const b1 = [rBot * c1, -hy, rBot * s1];
        const t0 = [rTop * c0,  hy, rTop * s0];
        const t1 = [rTop * c1,  hy, rTop * s1];
        // Outward side wall (CCW viewed from outside)
        pushTriAuto(pos, norm, b1, b0, t0);
        pushTriAuto(pos, norm, b1, t0, t1);
        // Top cap (+Y)
        if (rTop > 1e-4) pushTriAuto(pos, norm, [0, hy, 0], t1, t0, [0, 1, 0]);
        // Bottom cap (-Y)
        if (rBot > 1e-4) pushTriAuto(pos, norm, [0, -hy, 0], b0, b1, [0, -1, 0]);
      }
      const rMax = Math.max(rTop, rBot);
      super(pos, norm, [-rMax, -hy, -rMax], [rMax, hy, rMax]);
    }
  }

  class ConeGeometry extends BufferGeometry {
    constructor(radius = 1, height = 1, segs = 10) {
      const hy = height * 0.5;
      const pos = [], norm = [];
      const nSeg = Math.max(5, Math.round(segs));
      const apex = [0, hy, 0];
      for (let i = 0; i < nSeg; i++) {
        const a0 = (i / nSeg) * Math.PI * 2;
        const a1 = ((i + 1) / nSeg) * Math.PI * 2;
        const b0 = [radius * Math.cos(a0), -hy, radius * Math.sin(a0)];
        const b1 = [radius * Math.cos(a1), -hy, radius * Math.sin(a1)];
        pushTriAuto(pos, norm, b1, b0, apex);
        pushTriAuto(pos, norm, [0, -hy, 0], b0, b1, [0, -1, 0]);
      }
      super(pos, norm, [-radius, -hy, -radius], [radius, hy, radius]);
    }
  }

  class RingGeometry extends BufferGeometry {
    constructor(innerR = 0.5, outerR = 1.0, segs = 24) {
      const pos = [], norm = [];
      const nSeg = Math.max(8, Math.round(segs));
      for (let i = 0; i < nSeg; i++) {
        const a0 = (i / nSeg) * Math.PI * 2;
        const a1 = ((i + 1) / nSeg) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0);
        const c1 = Math.cos(a1), s1 = Math.sin(a1);
        const in0  = [innerR * c0, innerR * s0, 0];
        const out0 = [outerR * c0, outerR * s0, 0];
        const out1 = [outerR * c1, outerR * s1, 0];
        const in1  = [innerR * c1, innerR * s1, 0];
        pushQuad(pos, norm, in0, out0, out1, in1, [0, 0, 1]);
      }
      super(pos, norm, [-outerR, -outerR, -0.02], [outerR, outerR, 0.02]);
    }
  }

  class Material {
    constructor(params = {}) {
      this.color = new Color(params.color !== undefined ? params.color : 0xffffff);
      this.emissive = new Color(params.emissive !== undefined ? params.emissive : 0x000000);
      this.emissiveIntensity = params.emissiveIntensity !== undefined ? params.emissiveIntensity : 0.0;
      this.roughness = params.roughness !== undefined ? params.roughness : 0.6;
      this.metalness = params.metalness !== undefined ? params.metalness : 0.0;
      this.clearcoat = params.clearcoat || 0.0;
      this.opacity = params.opacity !== undefined ? params.opacity : 1.0;
      this.transparent = Boolean(params.transparent);
      this.side = params.side || 0;
      this.isBasic = false;
    }
  }
  class MeshStandardMaterial extends Material {}
  class MeshPhysicalMaterial extends Material {}
  class MeshBasicMaterial extends Material {
    constructor(params = {}) {
      super(params);
      this.isBasic = true;
    }
  }

  class Mesh extends Object3D {
    constructor(geometry, material) {
      super();
      this.geometry = geometry;
      this.material = material || new MeshStandardMaterial();
      this._glCache = null;
    }
  }

  class Box3 {
    constructor() {
      this.min = new Vector3(Infinity, Infinity, Infinity);
      this.max = new Vector3(-Infinity, -Infinity, -Infinity);
    }
    makeEmpty() {
      this.min.set(Infinity, Infinity, Infinity);
      this.max.set(-Infinity, -Infinity, -Infinity);
      return this;
    }
    expandByPoint(x, y, z) {
      if (x < this.min.x) this.min.x = x;
      if (y < this.min.y) this.min.y = y;
      if (z < this.min.z) this.min.z = z;
      if (x > this.max.x) this.max.x = x;
      if (y > this.max.y) this.max.y = y;
      if (z > this.max.z) this.max.z = z;
      return this;
    }
    setFromObject(obj) {
      this.makeEmpty();
      obj.updateWorldMatrix(true, true);
      const visit = (node) => {
        if (node instanceof Mesh && node.geometry) {
          const g = node.geometry;
          const xs = [g.min.x, g.max.x], ys = [g.min.y, g.max.y], zs = [g.min.z, g.max.z];
          for (let ix = 0; ix < 2; ix++) {
            for (let iy = 0; iy < 2; iy++) {
              for (let iz = 0; iz < 2; iz++) {
                const p = transformPointMat4(node.matrixWorld, xs[ix], ys[iy], zs[iz]);
                this.expandByPoint(p[0], p[1], p[2]);
              }
            }
          }
        }
        for (let i = 0; i < node.children.length; i++) visit(node.children[i]);
      };
      visit(obj);
      return this;
    }
    getCenter(target) {
      return target.set(
        (this.min.x + this.max.x) * 0.5,
        (this.min.y + this.max.y) * 0.5,
        (this.min.z + this.max.z) * 0.5
      );
    }
    getSize(target) {
      return target.set(
        Math.max(0, this.max.x - this.min.x),
        Math.max(0, this.max.y - this.min.y),
        Math.max(0, this.max.z - this.min.z)
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Native WebGL 1.0 Renderer Adapter for THREE.Scene -> BIB 12-Aspect Shader
  // ---------------------------------------------------------------------------
  function classifyMat(mat) {
    const isEmissive = mat.isBasic || (mat.emissiveIntensity >= 0.85 && (mat.emissive.r + mat.emissive.g + mat.emissive.b) > 0.05);
    let matId = 11; // glossy vehicle paint default
    if (isEmissive) matId = 13; // Phase 4 HDR Emissive Bloom!
    else if (mat.clearcoat >= 0.9 && mat.roughness <= 0.12) matId = 10; // dark tinted vehicle glass
    else if (mat.metalness >= 0.75) matId = 6; // chrome / metallic rim
    else if (mat.roughness >= 0.85) matId = 1; // rubber tires & dark bed liner
    else if (mat.roughness >= 0.65) matId = 5; // matte dark trim

    let r = mat.color.r, g = mat.color.g, b = mat.color.b;
    if (isEmissive && !mat.isBasic) {
      const boost = Math.min(1.0, 0.35 + mat.emissiveIntensity * 0.28);
      r = Math.min(1.0, r * (1.0 - boost) + mat.emissive.r * boost * 1.15);
      g = Math.min(1.0, g * (1.0 - boost) + mat.emissive.g * boost * 1.15);
      b = Math.min(1.0, b * (1.0 - boost) + mat.emissive.b * boost * 1.15);
    }
    if (mat.isBasic && mat.opacity < 0.6) {
      // Soften inactive cyan checkpoint rings slightly so active green ring pops
      r *= 0.65; g *= 0.65; b *= 0.65;
    }
    return { r, g, b, matId, key: `${matId}_${Math.round(r*255)}_${Math.round(g*255)}_${Math.round(b*255)}` };
  }

  function ensureMeshBuffers(gl, mesh) {
    const geom = mesh.geometry;
    const mat = mesh.material;
    const info = classifyMat(mat);

    if (!mesh._glCache) {
      let posArr = geom.positions;
      let normArr = geom.normals;
      // DoubleSide support (e.g. RingGeometry checkpoint markers)
      if (mat.side === DoubleSide) {
        const n = posArr.length;
        const p2 = new Float32Array(n * 2);
        const n2 = new Float32Array(n * 2);
        p2.set(posArr, 0);
        n2.set(normArr, 0);
        for (let i = 0; i < n; i += 9) {
          p2[n+i]=posArr[i];   p2[n+i+1]=posArr[i+1]; p2[n+i+2]=posArr[i+2];
          p2[n+i+3]=posArr[i+6]; p2[n+i+4]=posArr[i+7]; p2[n+i+5]=posArr[i+8];
          p2[n+i+6]=posArr[i+3]; p2[n+i+7]=posArr[i+4]; p2[n+i+8]=posArr[i+5];
          for (let k = 0; k < 9; k++) n2[n+i+k] = -normArr[i+k];
        }
        posArr = p2; normArr = n2;
      }

      const vCount = posArr.length / 3;
      const makeBuf = (arr, usage = gl.STATIC_DRAW) => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, arr, usage);
        return b;
      };
      mesh._glCache = {
        count: vCount,
        pos: makeBuf(posArr, gl.STATIC_DRAW),
        norm: makeBuf(normArr, gl.STATIC_DRAW),
        col: gl.createBuffer(),
        matId: gl.createBuffer(),
        matKey: '',
      };
    }

    const cache = mesh._glCache;
    if (cache.matKey !== info.key) {
      const cArr = new Float32Array(cache.count * 3);
      const mArr = new Float32Array(cache.count);
      for (let i = 0; i < cache.count; i++) {
        cArr[i*3] = info.r; cArr[i*3+1] = info.g; cArr[i*3+2] = info.b;
        mArr[i] = info.matId;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, cache.col);
      gl.bufferData(gl.ARRAY_BUFFER, cArr, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, cache.matId);
      gl.bufferData(gl.ARRAY_BUFFER, mArr, gl.DYNAMIC_DRAW);
      cache.matKey = info.key;
    }
    return cache;
  }

  function collectVisibleMeshes(scene) {
    scene.updateWorldMatrix(false, true);
    const list = [];
    const visit = (node) => {
      if (!node.visible) return;
      if (node instanceof Mesh && node.geometry && !(node.userData && node.userData.isColliderOnly)) {
        list.push(node);
      }
      for (let i = 0; i < node.children.length; i++) visit(node.children[i]);
    };
    visit(scene);
    return list;
  }

  function drawSceneMain(gl, scene, drawMeshFn) {
    const meshes = collectVisibleMeshes(scene);
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      const cache = ensureMeshBuffers(gl, m);
      drawMeshFn(cache, m.matrixWorld);
    }
  }

  function drawSceneShadow(gl, scene, drawShadowFn) {
    const meshes = collectVisibleMeshes(scene);
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      if (!m.castShadow) continue;
      const cache = ensureMeshBuffers(gl, m);
      drawShadowFn(cache, m.matrixWorld);
    }
  }

  const THREE = {
    DoubleSide,
    Vector3,
    Euler,
    Color,
    Box3,
    Object3D,
    Group,
    Scene,
    PerspectiveCamera,
    BufferGeometry,
    BoxGeometry,
    CylinderGeometry,
    ConeGeometry,
    RingGeometry,
    Material,
    MeshStandardMaterial,
    MeshPhysicalMaterial,
    MeshBasicMaterial,
    Mesh,
    __bridge: {
      drawSceneMain,
      drawSceneShadow,
      collectVisibleMeshes,
    },
  };

  global.THREE = THREE;
})(typeof window !== 'undefined' ? window : globalThis);
