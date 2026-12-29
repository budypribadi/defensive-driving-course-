/**
 * Atmospheric Sky Dome & Procedural Volumetric Clouds Module
 * ---------------------------------------------------------------------------
 * Eliminates flat solid-color backgrounds by rendering a physically-inspired
 * Rayleigh + Mie sky dome with visible sun disk, solar aureole, horizon haze,
 * starry night sky, and animated multi-octave sunlit cumulus clouds.
 *
 * Renders into BOTH:
 *   - Planar Reflection FBO (0.5x, sRGB) so Twin Ponds reflect real skies & clouds
 *   - Main Linear HDR FBO (Linear * hdrScale) so sky blends seamlessly with
 *     height fog, god rays, selective HDR sun bloom, and ACES tone mapping.
 */
(function (global) {
  'use strict';

  const SKY_VS = `
    attribute vec2 aQuad;
    varying vec2 vNDC;
    void main() {
      vNDC = aQuad;
      gl_Position = vec4(aQuad, 0.9999, 1.0);
    }
  `;

  const SKY_FS = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    varying vec2 vNDC;

    uniform vec3 uCamForward;
    uniform vec3 uCamRight;
    uniform vec3 uCamUp;
    uniform float uTanHalfFov;
    uniform float uAspect;
    uniform vec3 uSunDir;
    uniform vec3 uSunCol;
    uniform vec3 uSkyCol;
    uniform vec3 uFogCol;
    uniform float uTime;
    uniform float uNightFactor;
    uniform float uSunsetFactor;
    uniform float uOutputLinear;
    uniform float uHDRScale;
    uniform float uEnhancements;

    vec3 sRGBToLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }
    vec3 linearToSRGB(vec3 c) { return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)); }

    float hash21(vec2 p) {
      p = fract(p * vec2(127.1, 311.7));
      p += dot(p, p + 34.53);
      return fract(p.x * p.y);
    }

    float vNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
        mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    float cloudFBM(vec2 p) {
      float v = 0.0;
      float a = 0.52;
      mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
      for (int i = 0; i < 5; i++) {
        v += a * vNoise(p);
        p = rot * p * 2.04 + vec2(13.1, 7.7);
        a *= 0.50;
      }
      return v;
    }

    void main() {
      // Reconstruct world-space ray direction per pixel from camera basis
      vec3 rd = normalize(
        uCamForward +
        uCamRight * (vNDC.x * uAspect * uTanHalfFov) +
        uCamUp    * (vNDC.y * uTanHalfFov)
      );

      if (uEnhancements < 0.5) {
        gl_FragColor = vec4(uSkyCol, 1.0);
        return;
      }

      vec3 L = normalize(uSunDir);
      float elev = clamp(rd.y, -0.2, 1.0);
      float up = max(rd.y, 0.0);

      // Physical Rayleigh-inspired zenith-to-horizon atmospheric gradient (Linear)
      vec3 dayZenith   = sRGBToLinear(vec3(0.16, 0.42, 0.78));
      vec3 dayHorizon  = sRGBToLinear(vec3(0.68, 0.83, 0.94));
      vec3 setZenith   = sRGBToLinear(vec3(0.20, 0.24, 0.48));
      vec3 setHorizon  = sRGBToLinear(vec3(0.95, 0.56, 0.30));
      vec3 niteZenith  = sRGBToLinear(vec3(0.02, 0.04, 0.10));
      vec3 niteHorizon = sRGBToLinear(vec3(0.07, 0.11, 0.20));

      vec3 zenithCol  = mix(dayZenith,  setZenith,  uSunsetFactor);
      vec3 horizonCol = mix(dayHorizon, setHorizon, uSunsetFactor);
      zenithCol  = mix(zenithCol,  niteZenith,  uNightFactor);
      horizonCol = mix(horizonCol, niteHorizon, uNightFactor);

      float rayleighCurve = pow(1.0 - up, 2.8);
      vec3 skyLin = mix(zenithCol, horizonCol, rayleighCurve);

      // Below horizon ground bounce haze (prevents hard seam when orbiting or reflecting)
      vec3 belowCol = mix(horizonCol * 0.72, sRGBToLinear(vec3(0.16, 0.22, 0.15)), 0.35);
      skyLin = mix(belowCol, skyLin, smoothstep(-0.12, 0.02, rd.y));

      // Mie forward scattering solar aureole + crisp HDR Sun/Moon Disk
      float sunDot = max(dot(rd, L), 0.0);
      vec3 sunColLin = sRGBToLinear(uSunCol);
      float mieWide = pow(sunDot, 5.0) * (0.32 + uSunsetFactor * 0.55) * (1.0 - uNightFactor * 0.75);
      float mieTight = pow(sunDot, 48.0) * (0.45 + uSunsetFactor * 0.65) * (1.0 - uNightFactor * 0.6);
      float sunDisk = smoothstep(0.9986, 0.9995, sunDot) * (2.6 - uNightFactor * 1.4);
      skyLin += sunColLin * (mieWide + mieTight + sunDisk);

      // Subtle horizon sunset band glow near sun azimuth
      if (uSunsetFactor > 0.05) {
        float horizBand = exp(-abs(rd.y) * 9.5) * pow(sunDot, 2.0) * uSunsetFactor;
        skyLin += sRGBToLinear(vec3(1.0, 0.44, 0.16)) * horizBand * 0.65;
      }

      // Procedural layered tropical cumulus clouds projected onto curved sky dome
      if (rd.y > 0.002) {
        vec2 skyUV = rd.xz / (rd.y + 0.14);
        vec2 wind = vec2(uTime * 0.012, uTime * 0.006);
        float cBase = cloudFBM(skyUV * 0.44 + wind);
        float cDetail = cloudFBM(skyUV * 1.35 - wind * 1.2 + vec2(cBase * 0.72));
        float coverage = mix(0.41, 0.39, uSunsetFactor);
        float density = smoothstep(coverage, 0.74, cBase * 0.68 + cDetail * 0.32);

        // Directional self-shadowing inside clouds toward sun
        vec2 sunStep = L.xz / max(L.y + 0.35, 0.25) * 0.08;
        float cSunSample = cloudFBM((skyUV + sunStep) * 0.44 + wind);
        float litEdge = clamp(1.0 - (cSunSample - cBase) * 3.2, 0.18, 1.0);
        float silverLining = pow(sunDot, 8.0) * (1.0 - density * 0.60) * 0.62;

        vec3 cloudLit = mix(sRGBToLinear(vec3(1.00, 0.99, 0.96)), sRGBToLinear(vec3(1.0, 0.68, 0.40)), uSunsetFactor);
        vec3 cloudShadow = mix(sRGBToLinear(vec3(0.38, 0.48, 0.64)), sRGBToLinear(vec3(0.30, 0.20, 0.34)), uSunsetFactor);
        cloudLit = mix(cloudLit, sRGBToLinear(vec3(0.16, 0.22, 0.34)), uNightFactor);
        cloudShadow = mix(cloudShadow, sRGBToLinear(vec3(0.04, 0.06, 0.12)), uNightFactor);

        vec3 cloudCol = mix(cloudShadow, cloudLit, litEdge) + sunColLin * silverLining * (1.0 - uNightFactor * 0.85);
        // Keep clouds visible down to low tropical horizon angles (great for pond reflections!)
        float horizonFade = smoothstep(0.004, 0.095, rd.y);
        skyLin = mix(skyLin, cloudCol, density * horizonFade * 0.92);
      }

      // Crisp procedural starfield at night (only above horizon & clear sky)
      if (uNightFactor > 0.5 && rd.y > 0.08) {
        vec2 starCell = floor(rd.xz / (rd.y + 0.35) * 140.0);
        float starRnd = hash21(starCell);
        float star = smoothstep(0.994, 0.999, starRnd) * smoothstep(0.08, 0.35, rd.y);
        float twinkle = 0.7 + 0.3 * sin(uTime * 2.5 + starRnd * 80.0);
        skyLin += vec3(0.85, 0.92, 1.0) * star * twinkle * uNightFactor * 1.4;
      }

      if (uOutputLinear > 0.5) {
        gl_FragColor = vec4(max(skyLin, vec3(0.0)) * uHDRScale, 1.0);
      } else {
        gl_FragColor = vec4(linearToSRGB(skyLin), 1.0);
      }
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

  function createSkyDome(gl) {
    const prog = compileProgram(gl, SKY_VS, SKY_FS, 'SkyDome');
    const loc = {
      aQuad: gl.getAttribLocation(prog, 'aQuad'),
      uCamForward: gl.getUniformLocation(prog, 'uCamForward'),
      uCamRight: gl.getUniformLocation(prog, 'uCamRight'),
      uCamUp: gl.getUniformLocation(prog, 'uCamUp'),
      uTanHalfFov: gl.getUniformLocation(prog, 'uTanHalfFov'),
      uAspect: gl.getUniformLocation(prog, 'uAspect'),
      uSunDir: gl.getUniformLocation(prog, 'uSunDir'),
      uSunCol: gl.getUniformLocation(prog, 'uSunCol'),
      uSkyCol: gl.getUniformLocation(prog, 'uSkyCol'),
      uFogCol: gl.getUniformLocation(prog, 'uFogCol'),
      uTime: gl.getUniformLocation(prog, 'uTime'),
      uNightFactor: gl.getUniformLocation(prog, 'uNightFactor'),
      uSunsetFactor: gl.getUniformLocation(prog, 'uSunsetFactor'),
      uOutputLinear: gl.getUniformLocation(prog, 'uOutputLinear'),
      uHDRScale: gl.getUniformLocation(prog, 'uHDRScale'),
      uEnhancements: gl.getUniformLocation(prog, 'uEnhancements'),
    };

    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1]), gl.STATIC_DRAW);

    function renderSky(eye, target, fovRad, aspect, light, timeMode, tSec, outputLinear, hdrScale, enhancements) {
      let fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
      const fl = Math.hypot(fx, fy, fz) || 1.0; fx /= fl; fy /= fl; fz /= fl;
      // Right = normalize(cross(forward, worldUp(0,1,0))) = normalize(-fz, 0, fx)
      let rx = -fz, ry = 0.0, rz = fx;
      const rl = Math.hypot(rx, ry, rz) || 1.0;
      if (rl < 0.001) { rx = 1; ry = 0; rz = 0; } else { rx /= rl; rz /= rl; }
      // Up = cross(right, forward)
      const ux = ry * fz - rz * fy;
      const uy = rz * fx - rx * fz;
      const uz = rx * fy - ry * fx;

      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);

      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
      gl.enableVertexAttribArray(loc.aQuad);
      gl.vertexAttribPointer(loc.aQuad, 2, gl.FLOAT, false, 0, 0);

      gl.uniform3f(loc.uCamForward, fx, fy, fz);
      gl.uniform3f(loc.uCamRight, rx, ry, rz);
      gl.uniform3f(loc.uCamUp, ux, uy, uz);
      gl.uniform1f(loc.uTanHalfFov, Math.tan(fovRad * 0.5));
      gl.uniform1f(loc.uAspect, aspect);
      gl.uniform3fv(loc.uSunDir, light.sunDir);
      gl.uniform3fv(loc.uSunCol, light.sunCol);
      gl.uniform3fv(loc.uSkyCol, light.skyCol);
      gl.uniform3fv(loc.uFogCol, light.fogCol);
      gl.uniform1f(loc.uTime, tSec);
      gl.uniform1f(loc.uNightFactor, timeMode === 'night' ? 1.0 : 0.0);
      gl.uniform1f(loc.uSunsetFactor, timeMode === 'sunset' ? 1.0 : 0.0);
      gl.uniform1f(loc.uOutputLinear, outputLinear ? 1.0 : 0.0);
      gl.uniform1f(loc.uHDRScale, typeof hdrScale === 'number' ? hdrScale : 1.0);
      gl.uniform1f(loc.uEnhancements, enhancements ? 1.0 : 0.0);

      gl.drawArrays(gl.TRIANGLES, 0, 6);

      gl.depthMask(true);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
    }

    return { renderSky };
  }

  global.BIBSkyAtmosphere = { createSkyDome };
})(typeof window !== 'undefined' ? window : globalThis);
