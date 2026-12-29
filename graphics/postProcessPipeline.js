/**
 * Phase 4 Graphics Module: Linear HDR Post-Processing (Emissive Bloom & ACES Tone Mapping)
 * ---------------------------------------------------------------------------
 * Implements Aspects 11–12 with strict Linear HDR discipline:
 *  11. Selective Emissive Bloom:
 *      - Renders main scene into a Linear HDR FBO (auto-negotiates Half-Float
 *        OES_texture_half_float -> Float OES_texture_float -> Scaled-Linear
 *        RGBA8 [0..4.0 HDR range] graceful fallback so it NEVER renders black).
 *      - Extracts ONLY luminance > 1.18 (with soft knee 0.32) so sunlit white
 *        walls (~0.81) and daytime sky (~0.56) stay crisp and un-blurred, while
 *        emissive lamps, floodlights, headlights, lit night windows, and sun
 *        specular peaks glow softly.
 *      - Multi-pass separable 9-tap Gaussian blur on half-res (0.5x) / quarter-res
 *        (0.25x) ping-pong buffers with strict texture unbinding (zero feedback loops).
 *  12. Single-Pass ACES Filmic Tone Mapping + Single Linear -> sRGB Output:
 *      - Applied ONCE at the final composite pass to default framebuffer `null`
 *        (exposure default 1.05). All preceding main scene passes output pure
 *        Linear HDR (`uOutputLinear = 1.0`) to prevent double tone mapping or
 *        double gamma.
 */
(function (global) {
  'use strict';

  const DEFAULT_POST_CONFIG = {
    exposure: 1.02,         // Balanced ACES exposure (~0.95-1.15)
    bloomEnabled: true,
    bloomThreshold: 1.18,   // Strictly > 1.0 so white walls & bright sky do NOT bloom
    bloomKnee: 0.32,        // Soft transition starts at 0.86 (> sunlit diffuse ceiling)
    bloomStrength: 0.42,    // Subtle emissive & sun-glint halo
    bloomScale: 0.5,        // Half-res (0.5x) bloom buffer (0.25x on Medium)
    acesEnabled: true,
  };

  const QUALITY_PRESETS = {
    low: {
      label: 'Low',
      maxDpr: 1.0,
      shadowMapSize: 1024,
      shadowEnabled: true,
      shadowSoftness: 1.15,
      planarReflection: false,
      refractionEnabled: false,
      reflectScale: 0.35,
      refractScale: 0.5,
      godRaysEnabled: false,
      godRaysScale: 0.35,
      bloomEnabled: false,
      bloomScale: 0.25,
      sssStrength: 0.4,
      fogScale: 0.75,
    },
    medium: {
      label: 'Medium',
      maxDpr: 1.25,
      shadowMapSize: 1024,
      shadowEnabled: true,
      shadowSoftness: 1.55,
      planarReflection: true,
      refractionEnabled: true,
      reflectScale: 0.35,
      refractScale: 0.5,
      godRaysEnabled: false,
      godRaysScale: 0.4,
      bloomEnabled: true,
      bloomScale: 0.25,
      sssStrength: 0.8,
      fogScale: 1.0,
    },
    high: {
      label: 'High',
      maxDpr: 1.5,
      shadowMapSize: 2048,
      shadowEnabled: true,
      shadowSoftness: 1.85,
      planarReflection: true,
      refractionEnabled: true,
      reflectScale: 0.5,
      refractScale: 0.75,
      godRaysEnabled: true,
      godRaysScale: 0.5,
      bloomEnabled: true,
      bloomScale: 0.5,
      sssStrength: 1.0,
      fogScale: 1.0,
    },
    ultra: {
      label: 'Ultra',
      maxDpr: 2.0,
      shadowMapSize: 2048,
      shadowEnabled: true,
      shadowSoftness: 2.15,
      planarReflection: true,
      refractionEnabled: true,
      reflectScale: 0.5,
      refractScale: 0.75,
      godRaysEnabled: true,
      godRaysScale: 0.5,
      bloomEnabled: true,
      bloomScale: 0.5,
      sssStrength: 1.15,
      fogScale: 1.0,
    },
  };

  // -------------------------------------------------------------------------
  // Fullscreen Post-Processing Shaders
  // -------------------------------------------------------------------------
  const QUAD_VS = `
    attribute vec2 aQuad;
    varying vec2 vUV;
    void main() {
      vUV = aQuad * 0.5 + 0.5;
      gl_Position = vec4(aQuad, 0.0, 1.0);
    }
  `;

  // Selective HDR Bright-Pass Extraction (Threshold > 1.0 + Soft Knee)
  const BLOOM_EXTRACT_FS = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    varying vec2 vUV;
    uniform sampler2D uTexScene;
    uniform float uInvHDRScale;
    uniform float uHDRScale;
    uniform float uThreshold;
    uniform float uKnee;
    uniform vec2 uTexelSize;

    vec3 extractBright(vec3 hdr) {
      float luma = dot(hdr, vec3(0.2126, 0.7152, 0.0722));
      float knee = max(uKnee, 0.001);
      float rq = clamp(luma - uThreshold + knee, 0.0, 2.0 * knee);
      rq = (rq * rq) / (4.0 * knee);
      float contrib = max(rq, luma - uThreshold) / max(luma, 0.0001);
      // Softly cap extreme single-pixel specular fireflies
      vec3 bright = hdr * max(contrib, 0.0);
      return min(bright, vec3(6.0));
    }

    void main() {
      // 4-tap box downsample suppresses sub-pixel shimmer on thin specular highlights
      vec2 o = uTexelSize * 0.5;
      vec3 c0 = texture2D(uTexScene, vUV + vec2(-o.x, -o.y)).rgb * uInvHDRScale;
      vec3 c1 = texture2D(uTexScene, vUV + vec2( o.x, -o.y)).rgb * uInvHDRScale;
      vec3 c2 = texture2D(uTexScene, vUV + vec2(-o.x,  o.y)).rgb * uInvHDRScale;
      vec3 c3 = texture2D(uTexScene, vUV + vec2( o.x,  o.y)).rgb * uInvHDRScale;
      vec3 b = (extractBright(c0) + extractBright(c1) + extractBright(c2) + extractBright(c3)) * 0.25;
      gl_FragColor = vec4(b * uHDRScale, 1.0);
    }
  `;

  // Separable 9-Tap Gaussian Blur (Horizontal / Vertical Ping-Pong)
  const BLUR_FS = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    varying vec2 vUV;
    uniform sampler2D uTexSrc;
    uniform vec2 uDirection; // (radius/width, 0) or (0, radius/height)

    void main() {
      vec3 sum = texture2D(uTexSrc, vUV).rgb * 0.22702703;
      sum += texture2D(uTexSrc, clamp(vUV + uDirection * 1.38461538, vec2(0.002), vec2(0.998))).rgb * 0.31621622;
      sum += texture2D(uTexSrc, clamp(vUV - uDirection * 1.38461538, vec2(0.002), vec2(0.998))).rgb * 0.31621622;
      sum += texture2D(uTexSrc, clamp(vUV + uDirection * 3.23076923, vec2(0.002), vec2(0.998))).rgb * 0.07027027;
      sum += texture2D(uTexSrc, clamp(vUV - uDirection * 3.23076923, vec2(0.002), vec2(0.998))).rgb * 0.07027027;
      gl_FragColor = vec4(sum, 1.0);
    }
  `;

  // Final Composite: Linear HDR + Selective Bloom -> ACES Filmic Tone Mapping -> Single Linear-to-sRGB
  const COMPOSITE_FS = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    varying vec2 vUV;
    uniform sampler2D uTexScene;
    uniform sampler2D uTexBloom;
    uniform float uInvHDRScale;
    uniform float uBloomStrength;
    uniform float uExposure;
    uniform float uUseACES;

    // Krzysztof Narkowicz ACES Filmic Tone Mapping (strictly single-pass in Linear space)
    vec3 acesFilm(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    vec3 linearToSRGB(vec3 c) {
      return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
    }

    void main() {
      vec3 hdr = texture2D(uTexScene, vUV).rgb * uInvHDRScale;
      if (uBloomStrength > 0.001) {
        vec3 bloom = texture2D(uTexBloom, vUV).rgb * uInvHDRScale;
        hdr += bloom * uBloomStrength;
      }

      vec3 mapped;
      if (uUseACES > 0.5) {
        mapped = acesFilm(max(hdr, vec3(0.0)) * uExposure);
      } else {
        mapped = clamp(hdr * uExposure, 0.0, 1.0);
      }

      // Single Linear -> sRGB conversion at the very end of the entire rendering pipeline
      gl_FragColor = vec4(linearToSRGB(mapped), 1.0);
    }
  `;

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

  function createColorFBO(gl, width, height, texType, withDepth) {
    const w = Math.max(32, Math.floor(width));
    const h = Math.max(32, Math.floor(height));

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, texType, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    let depthRb = null;
    let depthFormat = gl.DEPTH_COMPONENT16;
    let ok = false;

    if (withDepth) {
      // Prefer core WebGL 1.0 DEPTH_STENCIL (24-bit depth D24S8) to eliminate Z-fighting completely
      const depthAttempts = [
        { fmt: gl.DEPTH_STENCIL, attach: gl.DEPTH_STENCIL_ATTACHMENT },
        { fmt: gl.DEPTH_COMPONENT16, attach: gl.DEPTH_ATTACHMENT },
      ];
      for (const att of depthAttempts) {
        const rb = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
        gl.renderbufferStorage(gl.RENDERBUFFER, att.fmt, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, att.attach, gl.RENDERBUFFER, rb);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
          depthRb = rb;
          depthFormat = att.fmt;
          ok = true;
          break;
        }
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, att.attach, gl.RENDERBUFFER, null);
        gl.deleteRenderbuffer(rb);
      }
    } else {
      ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    if (!ok) {
      gl.deleteFramebuffer(fbo);
      if (depthRb) gl.deleteRenderbuffer(depthRb);
      gl.deleteTexture(tex);
      return null;
    }

    return { fbo, tex, depthRb, depthFormat, width: w, height: h, texType };
  }

  function resizeColorFBO(gl, rt, width, height) {
    if (!rt) return null;
    const w = Math.max(32, Math.floor(width));
    const h = Math.max(32, Math.floor(height));
    if (rt.width === w && rt.height === h) return rt;
    gl.bindTexture(gl.TEXTURE_2D, rt.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, rt.texType, null);
    if (rt.depthRb) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, rt.depthRb);
      gl.renderbufferStorage(gl.RENDERBUFFER, rt.depthFormat || gl.DEPTH_COMPONENT16, w, h);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    rt.width = w;
    rt.height = h;
    return rt;
  }

  /**
   * Initializes the Phase 4 Linear HDR Post-Processing Composer with graceful fallback:
   *   1. Half-Float Linear HDR FBO (OES_texture_half_float + linear)
   *   2. Float Linear HDR FBO (OES_texture_float + linear)
   *   3. Scaled-Linear RGBA8 HDR FBO (uHDRScale = 0.25 -> [0..4.0] linear range, exact blending!)
   *   4. Direct-to-screen fallback if FBOs are completely unavailable.
   */
  function createPostProcessPipeline(gl, canvasW, canvasH, userConfig) {
    const config = Object.assign({}, DEFAULT_POST_CONFIG, userConfig || {});

    const extractProg = compileProgram(gl, QUAD_VS, BLOOM_EXTRACT_FS, 'Phase4_BloomExtract');
    const blurProg    = compileProgram(gl, QUAD_VS, BLUR_FS, 'Phase4_BloomBlur');
    const compProg    = compileProgram(gl, QUAD_VS, COMPOSITE_FS, 'Phase4_ACESComposite');

    const eLoc = {
      aQuad: gl.getAttribLocation(extractProg, 'aQuad'),
      uTexScene: gl.getUniformLocation(extractProg, 'uTexScene'),
      uInvHDRScale: gl.getUniformLocation(extractProg, 'uInvHDRScale'),
      uHDRScale: gl.getUniformLocation(extractProg, 'uHDRScale'),
      uThreshold: gl.getUniformLocation(extractProg, 'uThreshold'),
      uKnee: gl.getUniformLocation(extractProg, 'uKnee'),
      uTexelSize: gl.getUniformLocation(extractProg, 'uTexelSize'),
    };
    const bLoc = {
      aQuad: gl.getAttribLocation(blurProg, 'aQuad'),
      uTexSrc: gl.getUniformLocation(blurProg, 'uTexSrc'),
      uDirection: gl.getUniformLocation(blurProg, 'uDirection'),
    };
    const cLoc = {
      aQuad: gl.getAttribLocation(compProg, 'aQuad'),
      uTexScene: gl.getUniformLocation(compProg, 'uTexScene'),
      uTexBloom: gl.getUniformLocation(compProg, 'uTexBloom'),
      uInvHDRScale: gl.getUniformLocation(compProg, 'uInvHDRScale'),
      uBloomStrength: gl.getUniformLocation(compProg, 'uBloomStrength'),
      uExposure: gl.getUniformLocation(compProg, 'uExposure'),
      uUseACES: gl.getUniformLocation(compProg, 'uUseACES'),
    };

    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1]), gl.STATIC_DRAW);

    // Negotiate highest-precision Linear HDR FBO supported by this WebGL context
    let hdrMode = 'Direct-sRGB';
    let texType = gl.UNSIGNED_BYTE;
    let hdrScale = 1.0;
    let hdrRT = null;
    let bloomA = null;
    let bloomB = null;

    const extHalf = gl.getExtension('OES_texture_half_float');
    const extHalfLin = gl.getExtension('OES_texture_half_float_linear');
    gl.getExtension('EXT_color_buffer_half_float');
    const extFloat = gl.getExtension('OES_texture_float');
    const extFloatLin = gl.getExtension('OES_texture_float_linear');
    gl.getExtension('WEBGL_color_buffer_float');

    const candidates = [];
    if (extHalf && extHalfLin) {
      candidates.push({ name: 'Half-Float HDR', type: extHalf.HALF_FLOAT_OES, scale: 1.0 });
    }
    if (extFloat && extFloatLin) {
      candidates.push({ name: 'Float32 HDR', type: gl.FLOAT, scale: 1.0 });
    }
    // Scaled-Linear RGBA8 supports [0..4.0] Linear HDR with exact hardware alpha & additive blending!
    candidates.push({ name: 'Scaled-Linear HDR', type: gl.UNSIGNED_BYTE, scale: 0.25 });

    for (const cand of candidates) {
      const testMain = createColorFBO(gl, canvasW, canvasH, cand.type, true);
      const testBA = testMain ? createColorFBO(gl, canvasW * config.bloomScale, canvasH * config.bloomScale, cand.type, false) : null;
      const testBB = testBA ? createColorFBO(gl, canvasW * config.bloomScale, canvasH * config.bloomScale, cand.type, false) : null;
      // Clear any harmless WebGL error from probing unsupported float attachments
      while (gl.getError() !== gl.NO_ERROR) {}
      if (testMain && testBA && testBB) {
        hdrRT = testMain;
        bloomA = testBA;
        bloomB = testBB;
        texType = cand.type;
        hdrScale = cand.scale;
        hdrMode = cand.name;
        break;
      } else {
        for (const rt of [testMain, testBA, testBB]) {
          if (rt) {
            gl.deleteFramebuffer(rt.fbo);
            if (rt.depthRb) gl.deleteRenderbuffer(rt.depthRb);
            gl.deleteTexture(rt.tex);
          }
        }
      }
    }

    const supported = Boolean(hdrRT && bloomA && bloomB);
    if (!supported) {
      console.warn('Phase 4 HDR FBO unsupported; gracefully falling back to direct-to-screen rendering.');
    }

    function unbindPostUnits() {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
    }

    function beginScenePass(cw, ch) {
      if (!supported) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, cw, ch);
        return false;
      }
      resizeColorFBO(gl, hdrRT, cw, ch);
      resizeColorFBO(gl, bloomA, cw * config.bloomScale, ch * config.bloomScale);
      resizeColorFBO(gl, bloomB, cw * config.bloomScale, ch * config.bloomScale);
      unbindPostUnits();
      gl.bindFramebuffer(gl.FRAMEBUFFER, hdrRT.fbo);
      gl.viewport(0, 0, hdrRT.width, hdrRT.height);
      return true;
    }

    function drawQuad(attribLoc) {
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(attribLoc);
      gl.vertexAttribPointer(attribLoc, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    function compositeToScreen(cw, ch) {
      if (!supported) return;

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);

      const invScale = 1.0 / hdrScale;
      const doBloom = config.bloomEnabled && config.bloomStrength > 0.001;

      if (doBloom) {
        // Pass 5A: Selective HDR Luminance Extract (> 1.18 + soft knee) -> bloomA
        unbindPostUnits();
        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomA.fbo);
        gl.viewport(0, 0, bloomA.width, bloomA.height);
        gl.useProgram(extractProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, hdrRT.tex);
        gl.uniform1i(eLoc.uTexScene, 0);
        gl.uniform1f(eLoc.uInvHDRScale, invScale);
        gl.uniform1f(eLoc.uHDRScale, hdrScale);
        gl.uniform1f(eLoc.uThreshold, config.bloomThreshold);
        gl.uniform1f(eLoc.uKnee, config.bloomKnee);
        gl.uniform2f(eLoc.uTexelSize, 1.0 / hdrRT.width, 1.0 / hdrRT.height);
        drawQuad(eLoc.aQuad);

        // Pass 5B & 5C: Two-stage separable 9-tap Gaussian Blur (Ping-Pong bloomA <-> bloomB)
        gl.useProgram(blurProg);
        gl.uniform1i(bLoc.uTexSrc, 0);
        const radii = [1.25, 2.25];
        for (let iter = 0; iter < radii.length; iter++) {
          const rad = radii[iter];
          // Horizontal: bloomA -> bloomB
          unbindPostUnits();
          gl.bindFramebuffer(gl.FRAMEBUFFER, bloomB.fbo);
          gl.viewport(0, 0, bloomB.width, bloomB.height);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, bloomA.tex);
          gl.uniform2f(bLoc.uDirection, rad / bloomA.width, 0.0);
          drawQuad(bLoc.aQuad);

          // Vertical: bloomB -> bloomA
          unbindPostUnits();
          gl.bindFramebuffer(gl.FRAMEBUFFER, bloomA.fbo);
          gl.viewport(0, 0, bloomA.width, bloomA.height);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, bloomB.tex);
          gl.uniform2f(bLoc.uDirection, 0.0, rad / bloomB.height);
          drawQuad(bLoc.aQuad);
        }
      }

      // Pass 6: Final ACES Filmic Tone Mapping + Single Linear -> sRGB to Screen
      unbindPostUnits();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
      gl.useProgram(compProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, hdrRT.tex);
      gl.uniform1i(cLoc.uTexScene, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, doBloom ? bloomA.tex : hdrRT.tex);
      gl.uniform1i(cLoc.uTexBloom, 1);
      gl.uniform1f(cLoc.uInvHDRScale, invScale);
      gl.uniform1f(cLoc.uBloomStrength, doBloom ? config.bloomStrength : 0.0);
      gl.uniform1f(cLoc.uExposure, config.exposure);
      gl.uniform1f(cLoc.uUseACES, config.acesEnabled ? 1.0 : 0.0);
      drawQuad(cLoc.aQuad);

      unbindPostUnits();
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
    }

    return {
      config,
      supported,
      hdrMode,
      hdrScale,
      getInfo: () => ({
        supported,
        hdrMode,
        hdrScale,
        bloomRes: bloomA ? `${bloomA.width}x${bloomA.height} (${config.bloomScale}x)` : 'off',
        exposure: config.exposure,
        bloomStrength: config.bloomEnabled ? config.bloomStrength : 0.0,
        acesEnabled: config.acesEnabled,
      }),
      beginScenePass,
      compositeToScreen,
    };
  }

  global.BIBPostProcess = {
    DEFAULT_POST_CONFIG,
    QUALITY_PRESETS,
    createPostProcessPipeline,
  };
})(typeof window !== 'undefined' ? window : globalThis);
