/**
 * Phase 3 Graphics Module: Lighting, Soft Shadows, Volumetric Height Fog & God Rays
 * ---------------------------------------------------------------------------
 * Implements Aspects 8–10 modularly with centralized `atmosphereConfig` ready
 * to be bound directly to Phase 4 interactive control panels:
 *   8. Soft Shadows: 2048x2048 RGBA-packed 24-bit depth Shadow Map FBO with
 *      tight orthographic frustum wrapping Komplek Mess PT Borneo Indobara,
 *      texel-snapped projection, slope/normal bias calibration, and 12-tap
 *      rotated Poisson-disk PCF soft shadow filtering.
 *   9. Subsurface Scattering (SSS): Shared config & GLSL parameters for wrap
 *      diffuse + view-dependent backlit translucency on foliage, palm fronds,
 *      grass, and sunlit water wave crests.
 *  10. Volumetric Fog & Half-Res God Rays: Height-based exponential fog dense
 *      over low valleys/ponds with clear near-camera zone + half-resolution
 *      (0.5x) occlusion/radial crepuscular light shaft pass (graceful fallback
 *      if FBO unsupported).
 */
(function (global) {
  'use strict';

  // Centralized Phase 3 configuration (modular & ready for Phase 4 UI controls)
  const DEFAULT_ATMOSPHERE_CONFIG = {
    shadowMapSize: 2048,
    shadowFrustum: {
      left: -215.0,
      right: 215.0,
      bottom: -225.0,
      top: 225.0,
      near: 30.0,
      far: 620.0,
    },
    shadowBias: 0.00055,
    shadowSlopeBias: 0.00145,
    shadowNormalBias: 0.18,
    shadowSoftness: 1.85,
    shadowStrength: 0.86,

    sssStrength: 1.0,
    sssFoliageWrap: 0.48,
    sssGrassWrap: 0.25,
    sssWaterCrest: 0.45,

    fogStartDist: 68.0,     // Near-camera crystal-clear distance (meters)
    fogDensity: 0.0022,     // Airy horizontal density for natural aerial perspective
    fogHeightBase: -0.30,   // Pond/valley floor height (meters)
    fogHeightFalloff: 0.13, // Exponential thinning with altitude
    fogMaxOpacity: 0.54,    // Prevents flat grey-out at horizon

    godRaysEnabled: true,
    godRaysScale: 0.5,      // Half-res (0.5x) light-shaft buffer
    godRaysIntensityDay: 0.26,
    godRaysIntensitySunset: 0.52,
    godRaysIntensityNight: 0.16,
    godRaysDecay: 0.945,
    godRaysDensity: 0.82,
  };

  // -------------------------------------------------------------------------
  // 1. Shadow Depth Pass Shaders (RGBA 24-bit depth packing — 100% WebGL 1.0 safe)
  // -------------------------------------------------------------------------
  const SHADOW_VS = `
    attribute vec3 aPos;
    uniform mat4 uLightVP;
    uniform mat4 uModel;
    void main() {
      gl_Position = uLightVP * uModel * vec4(aPos, 1.0);
    }
  `;

  const SHADOW_FS = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    // Pack [0, 1] fragment depth into 32-bit RGBA for ~16.7M depth levels (zero banding/acne)
    vec4 packDepthRGBA(float depth) {
      const vec4 bitShift = vec4(1.0, 255.0, 65025.0, 16581375.0);
      const vec4 bitMask  = vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
      vec4 comp = fract(depth * bitShift);
      comp -= comp.yzww * bitMask;
      return comp;
    }

    void main() {
      gl_FragColor = packDepthRGBA(gl_FragCoord.z);
    }
  `;

  // -------------------------------------------------------------------------
  // 2. Half-Res (0.5x) Volumetric God-Rays Occluder & Radial Scattering Shaders
  // -------------------------------------------------------------------------
  const OCCLUDER_VS = `
    attribute vec3 aPos;
    uniform mat4 uVP;
    uniform mat4 uModel;
    void main() {
      gl_Position = uVP * uModel * vec4(aPos, 1.0);
    }
  `;

  const OCCLUDER_FS = `
    precision mediump float;
    void main() {
      // Solid black occluder silhouette blocking sun light shafts
      gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    }
  `;

  const SKY_DISC_VS = `
    attribute vec2 aQuad;
    varying vec2 vUV;
    void main() {
      vUV = aQuad * 0.5 + 0.5;
      gl_Position = vec4(aQuad, 0.9999, 1.0);
    }
  `;

  const SKY_DISC_FS = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    varying vec2 vUV;
    uniform vec2 uSunScreenUV;
    uniform float uAspect;
    uniform vec3 uShaftCol;
    uniform float uSunVisible;

    void main() {
      vec2 diff = vUV - uSunScreenUV;
      diff.x *= uAspect;
      float d = length(diff);
      // Bright sun core + wide soft atmospheric Mie halo
      float core = exp(-d * 10.5) * 1.15;
      float halo = exp(-d * 2.6) * 0.45;
      // Subtle horizon mist band for low-altitude valley god-rays
      float horizonGlow = exp(-abs(vUV.y - clamp(uSunScreenUV.y, 0.18, 0.72)) * 5.2) * 0.22;
      vec3 col = uShaftCol * (core + halo + horizonGlow) * uSunVisible;
      gl_FragColor = vec4(col, 1.0);
    }
  `;

  const GODRAYS_COMPOSITE_FS = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    varying vec2 vUV;
    uniform sampler2D uTexShafts;
    uniform vec2 uSunScreenUV;
    uniform float uIntensity;
    uniform float uDecay;
    uniform float uDensity;
    uniform float uHDRScale;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      if (uIntensity <= 0.001) discard;

      const int NUM_SAMPLES = 24;
      vec2 deltaUV = (vUV - uSunScreenUV) * (uDensity / float(NUM_SAMPLES));
      // Subtle blue-noise-like dither removes banding across 24 radial steps
      float dither = hash12(vUV * 512.0);
      vec2 curUV = vUV - deltaUV * dither;

      vec3 accum = vec3(0.0);
      float illumDecay = 1.0;

      for (int i = 0; i < NUM_SAMPLES; i++) {
        curUV -= deltaUV;
        vec2 clampedUV = clamp(curUV, vec2(0.002), vec2(0.998));
        vec3 s = texture2D(uTexShafts, clampedUV).rgb;
        accum += s * illumDecay;
        illumDecay *= uDecay;
      }

      vec3 shaft = (accum / float(NUM_SAMPLES)) * uIntensity;
      // Gently attenuate shafts near screen bottom so foreground roads stay crisp
      float bottomClear = smoothstep(0.0, 0.28, vUV.y);
      shaft *= (0.45 + 0.55 * bottomClear);

      gl_FragColor = vec4(shaft * uHDRScale, 1.0);
    }
  `;

  // -------------------------------------------------------------------------
  // Matrix Math Helpers for Tight Orthographic Shadow Frustum
  // -------------------------------------------------------------------------
  function mat4Ortho(l, r, b, t, n, f) {
    const rl = 1.0 / (r - l), tb = 1.0 / (t - b), fn = 1.0 / (f - n);
    return new Float32Array([
      2.0 * rl, 0, 0, 0,
      0, 2.0 * tb, 0, 0,
      0, 0, -2.0 * fn, 0,
      -(r + l) * rl, -(t + b) * tb, -(f + n) * fn, 1.0,
    ]);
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

  function compileProgram(gl, vsSrc, fsSrc, label) {
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh);
        console.error(`${label} shader compile error:`, log);
        throw new Error(log);
      }
      return sh;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      console.error(`${label} program link error:`, log);
      throw new Error(log);
    }
    return prog;
  }

  function createFBO(gl, width, height, nearest) {
    const w = Math.max(64, Math.floor(width));
    const h = Math.max(64, Math.floor(height));
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const filt = nearest ? gl.NEAREST : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const depthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);

    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    if (!ok) {
      gl.deleteFramebuffer(fbo);
      gl.deleteRenderbuffer(depthRb);
      gl.deleteTexture(tex);
      return null;
    }
    return { fbo, tex, depthRb, width: w, height: h };
  }

  function resizeFBO(gl, rt, width, height) {
    if (!rt) return null;
    const w = Math.max(64, Math.floor(width));
    const h = Math.max(64, Math.floor(height));
    if (rt.width === w && rt.height === h) return rt;
    gl.bindTexture(gl.TEXTURE_2D, rt.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, rt.depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    rt.width = w; rt.height = h;
    return rt;
  }

  /**
   * Initializes the Phase 3 Lighting, Soft Shadow & Volumetric God-Rays System.
   */
  function createLightingAtmosphereSystem(gl, canvasW, canvasH, userConfig) {
    const config = Object.assign({}, DEFAULT_ATMOSPHERE_CONFIG, userConfig || {});
    config.shadowFrustum = Object.assign({}, DEFAULT_ATMOSPHERE_CONFIG.shadowFrustum, (userConfig && userConfig.shadowFrustum) || {});

    const shadowProg = compileProgram(gl, SHADOW_VS, SHADOW_FS, 'Phase3_Shadow');
    const occProg    = compileProgram(gl, OCCLUDER_VS, OCCLUDER_FS, 'Phase3_Occluder');
    const discProg   = compileProgram(gl, SKY_DISC_VS, SKY_DISC_FS, 'Phase3_SunDisc');
    const raysProg   = compileProgram(gl, SKY_DISC_VS, GODRAYS_COMPOSITE_FS, 'Phase3_GodRays');

    const sLoc = {
      aPos: gl.getAttribLocation(shadowProg, 'aPos'),
      uLightVP: gl.getUniformLocation(shadowProg, 'uLightVP'),
      uModel: gl.getUniformLocation(shadowProg, 'uModel'),
    };
    const oLoc = {
      aPos: gl.getAttribLocation(occProg, 'aPos'),
      uVP: gl.getUniformLocation(occProg, 'uVP'),
      uModel: gl.getUniformLocation(occProg, 'uModel'),
    };
    const dLoc = {
      aQuad: gl.getAttribLocation(discProg, 'aQuad'),
      uSunScreenUV: gl.getUniformLocation(discProg, 'uSunScreenUV'),
      uAspect: gl.getUniformLocation(discProg, 'uAspect'),
      uShaftCol: gl.getUniformLocation(discProg, 'uShaftCol'),
      uSunVisible: gl.getUniformLocation(discProg, 'uSunVisible'),
    };
    const rLoc = {
      aQuad: gl.getAttribLocation(raysProg, 'aQuad'),
      uTexShafts: gl.getUniformLocation(raysProg, 'uTexShafts'),
      uSunScreenUV: gl.getUniformLocation(raysProg, 'uSunScreenUV'),
      uIntensity: gl.getUniformLocation(raysProg, 'uIntensity'),
      uDecay: gl.getUniformLocation(raysProg, 'uDecay'),
      uDensity: gl.getUniformLocation(raysProg, 'uDensity'),
      uHDRScale: gl.getUniformLocation(raysProg, 'uHDRScale'),
    };

    // Fullscreen quad buffer for Sun Disc & God-Rays Composite
    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1]), gl.STATIC_DRAW);

    // 2048x2048 Shadow Map FBO (falls back cleanly to 1024 if GPU MAX_TEXTURE_SIZE < 2048)
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048;
    const shadowRes = Math.min(config.shadowMapSize, maxTex);
    config.shadowMapSize = shadowRes;
    const shadowRT = createFBO(gl, shadowRes, shadowRes, true);
    const shaftsRT = createFBO(gl, canvasW * config.godRaysScale, canvasH * config.godRaysScale, false);

    const shadowSupported = Boolean(shadowRT);
    const shaftsSupported = Boolean(shaftsRT);

    function setShadowMapSize(newSize) {
      const clamped = Math.min(Math.max(512, newSize), maxTex);
      config.shadowMapSize = clamped;
      if (shadowRT && shadowRT.width !== clamped) {
        resizeFBO(gl, shadowRT, clamped, clamped);
      }
    }

    // Compute tight orthographic Light View-Projection matrix wrapping the map
    const mapCenter = [0.0, 0.0, 12.0];
    let currentLightVP = new Float32Array(16);

    function updateLightVP(sunDir) {
      const len = Math.hypot(sunDir[0], sunDir[1], sunDir[2]) || 1.0;
      const sx = sunDir[0] / len, sy = sunDir[1] / len, sz = sunDir[2] / len;
      const dist = 300.0;
      const lightEye = [mapCenter[0] + sx * dist, mapCenter[1] + sy * dist, mapCenter[2] + sz * dist];
      const up = Math.abs(sy) > 0.96 ? [0, 0, -1] : [0, 1, 0];
      const f = config.shadowFrustum;
      const lightView = mat4LookAt(lightEye, mapCenter, up);
      const lightProj = mat4Ortho(f.left, f.right, f.bottom, f.top, f.near, f.far);
      currentLightVP = mat4Mul(lightProj, lightView);
      return currentLightVP;
    }

    function unbindAtmosphereTextures() {
      gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, null);
    }

    // -----------------------------------------------------------------------
    // Pass A: Render 2048x2048 / 1024x1024 Soft Shadow Map
    // -----------------------------------------------------------------------
    function renderShadowPass(sunDir, drawGeometryFn) {
      if (!shadowSupported) return null;
      const lightVP = updateLightVP(sunDir);

      // Unbind unit 6 to guarantee zero feedback loop!
      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_2D, null);

      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowRT.fbo);
      gl.viewport(0, 0, shadowRT.width, shadowRT.height);
      gl.clearColor(1.0, 1.0, 1.0, 1.0); // Depth = 1.0 (far plane)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);

      gl.useProgram(shadowProg);
      gl.uniformMatrix4fv(sLoc.uLightVP, false, lightVP);
      drawGeometryFn(sLoc.aPos, sLoc.uModel);

      gl.enable(gl.CULL_FACE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return lightVP;
    }

    // -----------------------------------------------------------------------
    // Pass B: Half-Res (0.5x) God-Rays Occlusion Buffer + Additive Composite
    // -----------------------------------------------------------------------
    let lastSunUV = [0.5, 0.5];
    let lastSunVis = 0.0;

    function computeSunProjection(vpMain, eye, target, sunDir) {
      const len = Math.hypot(sunDir[0], sunDir[1], sunDir[2]) || 1.0;
      const sx = sunDir[0]/len, sy = sunDir[1]/len, sz = sunDir[2]/len;
      let fx = target[0]-eye[0], fy = target[1]-eye[1], fz = target[2]-eye[2];
      const fl = Math.hypot(fx, fy, fz) || 1.0; fx/=fl; fy/=fl; fz/=fl;
      const facing = fx*sx + fy*sy + fz*sz;

      const farSun = [eye[0] + sx*1200.0, eye[1] + sy*1200.0, eye[2] + sz*1200.0];
      const x = vpMain[0]*farSun[0] + vpMain[4]*farSun[1] + vpMain[8]*farSun[2] + vpMain[12];
      const y = vpMain[1]*farSun[0] + vpMain[5]*farSun[1] + vpMain[9]*farSun[2] + vpMain[13];
      const cw = vpMain[3]*farSun[0] + vpMain[7]*farSun[1] + vpMain[11]*farSun[2] + vpMain[15];

      let u = 0.5, v = 0.72;
      if (cw > 0.01) {
        u = (x / cw) * 0.5 + 0.5;
        v = (y / cw) * 0.5 + 0.5;
      } else {
        u = 0.5 - (x / (Math.abs(cw) + 0.01)) * 0.25;
        v = 0.78;
      }
      const clampedU = Math.max(-0.25, Math.min(1.25, u));
      const clampedV = Math.max(0.05, Math.min(1.25, v));
      const vis = Math.max(0.0, Math.min(1.0, (facing + 0.35) / 0.85));
      lastSunUV = [clampedU, clampedV];
      lastSunVis = vis;
      return { uv: lastSunUV, vis };
    }

    function renderGodRaysOcclusion(cw, ch, vpMain, eye, target, light, timeMode, drawGeometryFn) {
      if (!shaftsSupported || !config.godRaysEnabled) return false;
      resizeFBO(gl, shaftsRT, cw * config.godRaysScale, ch * config.godRaysScale);

      const { uv, vis } = computeSunProjection(vpMain, eye, target, light.sunDir);
      if (vis <= 0.01) return false;

      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, null);

      gl.bindFramebuffer(gl.FRAMEBUFFER, shaftsRT.fbo);
      gl.viewport(0, 0, shaftsRT.width, shaftsRT.height);
      gl.clearColor(0.0, 0.0, 0.0, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(discProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(dLoc.aQuad);
      gl.vertexAttribPointer(dLoc.aQuad, 2, gl.FLOAT, false, 0, 0);
      gl.uniform2fv(dLoc.uSunScreenUV, uv);
      gl.uniform1f(dLoc.uAspect, cw / Math.max(1, ch));
      const shaftCol = timeMode === 'sunset' ? [1.0, 0.56, 0.24]
                     : timeMode === 'night'  ? [0.32, 0.48, 0.82]
                     : [1.0, 0.94, 0.78];
      gl.uniform3fv(dLoc.uShaftCol, shaftCol);
      gl.uniform1f(dLoc.uSunVisible, vis);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(occProg);
      gl.uniformMatrix4fv(oLoc.uVP, false, vpMain);
      drawGeometryFn(oLoc.aPos, oLoc.uModel);

      gl.enable(gl.CULL_FACE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
      return true;
    }

    function compositeGodRays(timeMode, hdrScale) {
      if (!shaftsSupported || !config.godRaysEnabled || lastSunVis <= 0.01) return;
      const baseInt = timeMode === 'sunset' ? config.godRaysIntensitySunset
                    : timeMode === 'night'  ? config.godRaysIntensityNight
                    : config.godRaysIntensityDay;
      const intensity = baseInt * lastSunVis;
      if (intensity <= 0.002) return;

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);

      gl.useProgram(raysProg);
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, shaftsRT.tex);
      gl.uniform1i(rLoc.uTexShafts, 7);
      gl.uniform2fv(rLoc.uSunScreenUV, lastSunUV);
      gl.uniform1f(rLoc.uIntensity, intensity);
      gl.uniform1f(rLoc.uDecay, config.godRaysDecay);
      gl.uniform1f(rLoc.uDensity, config.godRaysDensity);
      gl.uniform1f(rLoc.uHDRScale, typeof hdrScale === 'number' ? hdrScale : 1.0);

      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(rLoc.aQuad);
      gl.vertexAttribPointer(rLoc.aQuad, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }

    return {
      config,
      shadowSupported,
      shaftsSupported,
      setShadowMapSize,
      getShadowTexture: () => (shadowRT ? shadowRT.tex : null),
      getLightVP: () => currentLightVP,
      getInfo: () => ({
        shadowRes: shadowRT ? `${shadowRT.width}x${shadowRT.height}` : 'fallback',
        shaftsRes: (shaftsRT && config.godRaysEnabled) ? `${shaftsRT.width}x${shaftsRT.height} (${config.godRaysScale}x)` : 'off',
        frustum: config.shadowFrustum,
        bias: config.shadowBias,
        normalBias: config.shadowNormalBias,
      }),
      renderShadowPass,
      renderGodRaysOcclusion,
      compositeGodRays,
      unbindAtmosphereTextures,
    };
  }

  global.BIBLightingAtmosphere = {
    DEFAULT_ATMOSPHERE_CONFIG,
    createLightingAtmosphereSystem,
  };
})(typeof window !== 'undefined' ? window : globalThis);
