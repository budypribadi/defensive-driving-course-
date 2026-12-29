/**
 * Phase 2 Graphics Module: Water & Transparent Glass Multi-Pass Pipeline
 * ---------------------------------------------------------------------------
 * Implements Aspects 5–7 strictly without modifying Phase 1 logic:
 *   5. Refraction: Screen-space transmission pass (0.75x FBO) with IOR ~1.333
 *      for water and IOR ~1.50 for architectural glass, plus Beer-Lambert
 *      depth-based color absorption on water.
 *   6. Water Caustics: Dual-layer counter-moving Voronoi light web visible
 *      through refraction (projected onto submerged pond beds/rocks in
 *      surfaceShaders.js + reinforced shallow shimmer).
 *   7. Planar Reflection: Half-resolution (0.5x) real-time planar reflection
 *      FBO mirrored across y = WATER_Y, excluding waterMesh from both passes
 *      to guarantee zero texture feedback loops, blended with Schlick Fresnel.
 *
 * Graceful Fallback:
 *   - Verifies FRAMEBUFFER_COMPLETE on both FBOs. If unsupported by GPU/driver,
 *     cleanly falls back to analytic environment-map reflection & underwater
 *     transmittance so the screen is NEVER black.
 */
(function (global) {
  'use strict';

  const WATER_VERTEX_SHADER = `
    attribute vec3 aPos;
    attribute float aDepth;

    uniform mat4 uVP;
    uniform mat4 uVPReflect;

    varying vec3 vWorldPos;
    varying vec4 vScreenClip;
    varying vec4 vReflectClip;
    varying float vWaterDepth;

    void main() {
      vec4 wp = vec4(aPos, 1.0);
      vWorldPos = wp.xyz;
      vScreenClip = uVP * wp;
      vReflectClip = uVPReflect * wp;
      vWaterDepth = aDepth;
      gl_Position = vScreenClip;
    }
  `;

  const WATER_FRAGMENT_SHADER = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    varying vec3 vWorldPos;
    varying vec4 vScreenClip;
    varying vec4 vReflectClip;
    varying float vWaterDepth;

    uniform vec3 uCamPos;
    uniform vec3 uSunDir;
    uniform vec3 uSunCol;
    uniform vec3 uSkyCol;
    uniform vec3 uGroundCol;
    uniform vec3 uFogCol;
    uniform float uTime;
    uniform float uNightFactor;
    uniform float uRenderMode; // 0=PBR, 1=Graybox, 2=Wireframe, 3=Normal, 4=Roughness, 5=Noise
    uniform float uUseReflectFBO;
    uniform float uUseRefractFBO;
    uniform float uSSSStrength;
    uniform vec4 uFogParams;   // x=startDist, y=density, z=heightBase, w=heightFalloff
    uniform float uFogMaxOpacity;
    uniform float uOutputLinear;
    uniform float uHDRScale;
    uniform float uEnhancements;
    uniform float uWaterClarity;
    uniform float uWaveHeight;

    uniform sampler2D uTexNoisePack;   // Linear: R=fBM, G=WorleyF1, B=WorleyEdge
    uniform sampler2D uTexOrganicNH;   // Linear: RGB=TangentNormal(Y+), A=Height
    uniform sampler2D uTexReflect;     // Half-res (0.5x) Planar Reflection FBO (sRGB)
    uniform sampler2D uTexRefract;     // 0.75x Screen-Space Refraction FBO (sRGB)

    const float PI = 3.14159265;
    // Physical IOR for water = 1.333 => F0 = ((1 - 1.333)/(1 + 1.333))^2 = 0.02037
    const float WATER_F0 = 0.0204;

    vec3 sRGBToLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }
    vec3 linearToSRGB(vec3 c) { return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)); }

    vec3 unpackNormal(vec3 enc, float scale) {
      vec3 n = enc * 2.0 - 1.0;
      n.xy *= scale;
      return normalize(n);
    }

    float distGGX(float NdotH, float r) {
      float a = r * r, a2 = a * a, d = (NdotH * NdotH) * (a2 - 1.0) + 1.0;
      return a2 / max(PI * d * d, 0.0001);
    }

    vec3 applyWaterHeightFog(vec3 colorLin, vec3 worldPos, vec3 camPos, vec3 L, vec3 fogColSRGB, vec3 sunColSRGB) {
      vec3 ray = worldPos - camPos;
      float dist = length(ray);
      float effDist = max(0.0, dist - uFogParams.x);
      if (effDist <= 0.001) return colorLin;
      float baseH = uFogParams.z, falloff = uFogParams.w;
      float hCam = max(0.0, camPos.y - baseH), hPos = max(0.0, worldPos.y - baseH);
      float dh = hPos - hCam;
      float avgDensity = (abs(dh) < 0.05) ? exp(-hPos * falloff) : abs(exp(-hCam * falloff) - exp(-hPos * falloff)) / max(abs(dh) * falloff, 0.0001);
      float valleyPool = exp(-max(0.0, worldPos.y - baseH) * 0.45) * 0.35;
      float fogAmt = clamp(1.0 - exp(-effDist * uFogParams.y * (avgDensity + valleyPool * smoothstep(20.0, 160.0, effDist))), 0.0, uFogMaxOpacity);
      vec3 rayDir = ray / max(dist, 0.0001);
      float sunAlign = pow(max(dot(rayDir, L), 0.0), 6.0);
      vec3 fogLin = mix(sRGBToLinear(fogColSRGB), sRGBToLinear(sunColSRGB) * 0.92, sunAlign * 0.42);
      return mix(colorLin, fogLin, fogAmt);
    }

    void main() {
      if (uRenderMode > 1.5 && uRenderMode < 2.5) {
        gl_FragColor = vec4(0.25, 0.88, 1.0, 1.0);
        return;
      }

      if (uEnhancements < 0.5 && uRenderMode < 0.5) {
        // Before (Baseline) Mode: flat un-animated teal pond without reflection, refraction, caustics, or fog
        vec3 baseCol = sRGBToLinear(vec3(0.18, 0.44, 0.40));
        vec3 L0 = normalize(uSunDir);
        float lit0 = max(L0.y, 0.25);
        vec3 col0 = baseCol * (0.45 + 0.55 * lit0) * (1.0 - uNightFactor * 0.65);
        gl_FragColor = vec4(linearToSRGB(col0), 0.96);
        return;
      }

      // Dual-layer counter-moving wave normals scaled by uWaveHeight (strictly Linear normal map sampling)
      float wh = clamp(uWaveHeight, 0.1, 2.5);
      vec2 uv1 = vWorldPos.xz * 0.085 + vec2(uTime * 0.028, uTime * 0.020);
      vec2 uv2 = vWorldPos.xz * 0.145 + vec2(-uTime * 0.022, uTime * 0.032);
      vec4 s1 = texture2D(uTexOrganicNH, uv1);
      vec4 s2 = texture2D(uTexOrganicNH, uv2);
      vec3 n1 = unpackNormal(s1.rgb, 0.24 * wh);
      vec3 n2 = unpackNormal(s2.rgb, 0.18 * wh);
      vec3 N = normalize(vec3(n1.x + n2.x, 1.0, n1.y + n2.y));

      float swell = sin(vWorldPos.x * 0.42 + uTime * 1.45) * cos(vWorldPos.z * 0.36 - uTime * 1.15);
      N = normalize(N + vec3(swell * 0.035 * wh, 0.0, -swell * 0.035 * wh));
      float waveCrest = clamp((s1.a + s2.a) * 0.5 + swell * 0.25 * wh, 0.0, 1.0);

      vec3 V = normalize(uCamPos - vWorldPos);
      vec3 L = normalize(uSunDir);
      float NdotV = max(dot(N, V), 0.001);
      float NdotL = max(dot(N, L), 0.0);

      if (uRenderMode > 2.5 && uRenderMode < 3.5) { gl_FragColor = vec4(N * 0.5 + 0.5, 1.0); return; }
      if (uRenderMode > 3.5 && uRenderMode < 4.5) { gl_FragColor = vec4(vec3(0.08), 1.0); return; }
      if (uRenderMode > 4.5) {
        vec2 cUV1 = vWorldPos.xz * 0.14 + vec2(uTime * 0.04, -uTime * 0.03);
        vec2 cUV2 = vWorldPos.xz * 0.17 + vec2(-uTime * 0.035, uTime * 0.045);
        float c1 = texture2D(uTexNoisePack, cUV1).b;
        float c2 = texture2D(uTexNoisePack, cUV2).b;
        float caust = pow(clamp(1.0 - min(c1, c2) * 1.15, 0.0, 1.0), 3.0);
        gl_FragColor = vec4(vec3(caust, clamp(vWaterDepth * 0.7, 0.0, 1.0), 0.4), 1.0);
        return;
      }
      if (uRenderMode > 0.5 && uRenderMode < 1.5) { gl_FragColor = vec4(0.32, 0.48, 0.62, 1.0); return; }

      vec2 screenUV  = (vScreenClip.xy  / max(vScreenClip.w,  0.0001)) * 0.5 + 0.5;
      vec2 reflectUV = (vReflectClip.xy / max(vReflectClip.w, 0.0001)) * 0.5 + 0.5;

      float depthFactor = smoothstep(0.02, 0.55, vWaterDepth);
      vec2 refractOffset = N.xz * (0.032 * depthFactor);
      vec2 reflectOffset = N.xz * 0.048;

      vec2 refrUV = clamp(screenUV + refractOffset, vec2(0.004), vec2(0.996));
      vec2 reflUV = clamp(reflectUV + reflectOffset, vec2(0.004), vec2(0.996));

      vec3 skyLin = sRGBToLinear(uSkyCol);
      vec3 gndLin = sRGBToLinear(uGroundCol);
      vec3 sunLin = sRGBToLinear(uSunCol) * (2.25 - uNightFactor * 1.45);

      vec3 refractedSceneLin;
      if (uUseRefractFBO > 0.5) {
        refractedSceneLin = sRGBToLinear(texture2D(uTexRefract, refrUV).rgb);
      } else {
        vec3 bedFallback = sRGBToLinear(vec3(0.46, 0.39, 0.27)) * (0.35 + 0.65 * NdotL);
        vec2 cUV1 = vWorldPos.xz * 0.14 + vec2(uTime * 0.04, -uTime * 0.03);
        vec2 cUV2 = vWorldPos.xz * 0.17 + vec2(-uTime * 0.035, uTime * 0.045);
        float caust = pow(clamp(1.0 - min(texture2D(uTexNoisePack, cUV1).b, texture2D(uTexNoisePack, cUV2).b) * 1.15, 0.0, 1.0), 3.2);
        refractedSceneLin = bedFallback + sunLin * caust * 0.45 * NdotL;
      }

      // Beer-Lambert depth absorption modulated by Water Clarity slider
      float clarity = clamp(uWaterClarity, 0.25, 2.5);
      vec3 sigma = vec3(1.18, 0.36, 0.28) / clarity;
      float opticalDepth = max(vWaterDepth, 0.0) * (1.28 + (1.0 - NdotV) * 0.65);
      vec3 transmittance = exp(-sigma * opticalDepth);

      vec3 shallowTint = sRGBToLinear(vec3(0.12, 0.56, 0.52));
      vec3 deepCol = sRGBToLinear(vec3(0.02, 0.14, 0.19)) * (0.55 + 0.45 * (1.0 - uNightFactor * 0.65));
      vec3 waterBodyLin = refractedSceneLin * transmittance + mix(shallowTint * 0.24, deepCol, 1.0 - transmittance.g) * (1.0 - transmittance);

      // Phase 3 (Aspect 9): Subsurface Scattering glow through sunlit water wave crests
      vec3 backDir = normalize(L + N * 0.55);
      float crestScatter = pow(clamp(dot(V, -backDir), 0.0, 1.0), 3.0) * smoothstep(0.32, 0.88, waveCrest);
      vec3 waterSSSLin = sunLin * sRGBToLinear(vec3(0.10, 0.68, 0.58)) * crestScatter * (0.52 * uSSSStrength) * (1.0 - uNightFactor * 0.8);
      waterBodyLin += waterSSSLin;

      vec3 reflectionLin;
      if (uUseReflectFBO > 0.5) {
        reflectionLin = sRGBToLinear(texture2D(uTexReflect, reflUV).rgb);
      } else {
        vec3 R = reflect(-V, N);
        float skyGrad = smoothstep(-0.05, 0.45, R.y);
        reflectionLin = mix(gndLin * 0.8, skyLin * 1.15, skyGrad);
      }

      float fresnel = WATER_F0 + (1.0 - WATER_F0) * pow(clamp(1.0 - NdotV, 0.0, 1.0), 5.0);
      float reflWeight = clamp(fresnel * 1.24, 0.03, 0.95);

      vec3 colorLin = mix(waterBodyLin, reflectionLin, reflWeight);

      // Animated organic shoreline foam lapping against pond banks & submerged boulders
      float foamN1 = texture2D(uTexNoisePack, vWorldPos.xz * 0.28 + vec2(uTime * 0.025, -uTime * 0.018)).r;
      float foamN2 = texture2D(uTexNoisePack, vWorldPos.xz * 0.52 - vec2(uTime * 0.019,  uTime * 0.024)).b;
      float lapWave = 0.035 * sin(vWaterDepth * 26.0 - uTime * 2.2 + foamN1 * 4.0);
      float shoreBand = 1.0 - smoothstep(0.02, 0.24 + lapWave, vWaterDepth);
      float foamPattern = smoothstep(0.36, 0.72, foamN1 * 0.65 + (1.0 - foamN2) * 0.35 + shoreBand * 0.42);
      float foamMask = shoreBand * foamPattern * 0.72;
      vec3 foamColLin = (sRGBToLinear(vec3(0.92, 0.96, 0.95)) * (0.35 + 0.65 * NdotL)) * (1.0 - uNightFactor * 0.86);
      colorLin = mix(colorLin, foamColLin, foamMask);

      // Sharp HDR sun specular glints on ripples (delicate selective bloom > 1.18)
      vec3 H = normalize(L + V);
      float NdotH = max(dot(N, H), 0.0);
      float D = distGGX(NdotH, 0.058);
      float spec = D * fresnel * NdotL * 0.52;
      colorLin += sunLin * spec * (1.0 - foamMask * 0.85);

      float shoreAlpha = clamp(smoothstep(0.0, 0.08, vWaterDepth) + foamMask * 0.4, 0.0, 1.0);

      // Phase 3 (Aspect 10): Matching Volumetric Height-Based Atmospheric Fog
      colorLin = applyWaterHeightFog(colorLin, vWorldPos, uCamPos, L, uFogCol, uSunCol);

      if (uOutputLinear > 0.5) {
        gl_FragColor = vec4(max(colorLin, vec3(0.0)) * uHDRScale, shoreAlpha);
      } else {
        gl_FragColor = vec4(linearToSRGB(colorLin), shoreAlpha);
      }
    }
  `;

  // -------------------------------------------------------------------------
  // Refractive Architectural Glass Shader (IOR ~1.50 => F0 = 0.04)
  // -------------------------------------------------------------------------
  const GLASS_VERTEX_SHADER = `
    attribute vec3 aPos;
    attribute vec3 aNorm;

    uniform mat4 uVP;
    uniform mat4 uModel;

    varying vec3 vWorldPos;
    varying vec3 vNorm;
    varying vec4 vScreenClip;

    void main() {
      vec4 wp = uModel * vec4(aPos, 1.0);
      vWorldPos = wp.xyz;
      vNorm = normalize(mat3(uModel) * aNorm);
      vScreenClip = uVP * wp;
      gl_Position = vScreenClip;
    }
  `;

  const GLASS_FRAGMENT_SHADER = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    varying vec3 vWorldPos;
    varying vec3 vNorm;
    varying vec4 vScreenClip;

    uniform vec3 uCamPos;
    uniform vec3 uSunDir;
    uniform vec3 uSunCol;
    uniform vec3 uSkyCol;
    uniform vec3 uGroundCol;
    uniform vec3 uFogCol;
    uniform float uNightFactor;
    uniform float uRenderMode;
    uniform float uUseFBO;
    uniform vec4 uFogParams;
    uniform float uFogMaxOpacity;
    uniform float uOutputLinear;
    uniform float uHDRScale;
    uniform float uEnhancements;

    uniform sampler2D uTexOrganicNH;
    uniform sampler2D uTexRefract;

    const float PI = 3.14159265;
    // Physical IOR for architectural glass = 1.50 => F0 = ((1 - 1.5)/(1 + 1.5))^2 = 0.04
    const float GLASS_F0 = 0.04;

    vec3 sRGBToLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }
    vec3 linearToSRGB(vec3 c) { return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)); }

    float distGGX(float NdotH, float r) {
      float a = r * r, a2 = a * a, d = (NdotH * NdotH) * (a2 - 1.0) + 1.0;
      return a2 / max(PI * d * d, 0.0001);
    }

    vec3 applyGlassHeightFog(vec3 colorLin, vec3 worldPos, vec3 camPos, vec3 L, vec3 fogColSRGB, vec3 sunColSRGB) {
      vec3 ray = worldPos - camPos;
      float dist = length(ray);
      float effDist = max(0.0, dist - uFogParams.x);
      if (effDist <= 0.001) return colorLin;
      float baseH = uFogParams.z, falloff = uFogParams.w;
      float hCam = max(0.0, camPos.y - baseH), hPos = max(0.0, worldPos.y - baseH);
      float dh = hPos - hCam;
      float avgDensity = (abs(dh) < 0.05) ? exp(-hPos * falloff) : abs(exp(-hCam * falloff) - exp(-hPos * falloff)) / max(abs(dh) * falloff, 0.0001);
      float valleyPool = exp(-max(0.0, worldPos.y - baseH) * 0.45) * 0.35;
      float fogAmt = clamp(1.0 - exp(-effDist * uFogParams.y * (avgDensity + valleyPool * smoothstep(20.0, 160.0, effDist))), 0.0, uFogMaxOpacity);
      vec3 rayDir = ray / max(dist, 0.0001);
      float sunAlign = pow(max(dot(rayDir, L), 0.0), 6.0);
      vec3 fogLin = mix(sRGBToLinear(fogColSRGB), sRGBToLinear(sunColSRGB) * 0.92, sunAlign * 0.42);
      return mix(colorLin, fogLin, fogAmt);
    }

    void main() {
      if (uRenderMode > 1.5 && uRenderMode < 2.5) {
        gl_FragColor = vec4(0.65, 0.85, 1.0, 1.0);
        return;
      }

      if (uEnhancements < 0.5 && uRenderMode < 0.5) {
        vec3 baseWin = sRGBToLinear(vec3(0.15, 0.25, 0.36)) + sRGBToLinear(vec3(1.0, 0.78, 0.38)) * (uNightFactor * 0.75);
        gl_FragColor = vec4(linearToSRGB(baseWin), 1.0);
        return;
      }

      vec3 N = normalize(vNorm);
      vec2 paneUV = vec2(vWorldPos.x + vWorldPos.z, vWorldPos.y) * 0.35;
      vec3 microN = texture2D(uTexOrganicNH, paneUV).rgb * 2.0 - 1.0;
      N = normalize(N + vec3(microN.x, microN.y, microN.x) * 0.04);

      if (uRenderMode > 2.5 && uRenderMode < 3.5) { gl_FragColor = vec4(N * 0.5 + 0.5, 1.0); return; }
      if (uRenderMode > 3.5 && uRenderMode < 4.5) { gl_FragColor = vec4(vec3(0.12), 1.0); return; }
      if (uRenderMode > 4.5)                      { gl_FragColor = vec4(0.2, 0.6, 0.9, 1.0); return; }
      if (uRenderMode > 0.5 && uRenderMode < 1.5) { gl_FragColor = vec4(0.28, 0.34, 0.42, 1.0); return; }

      vec3 V = normalize(uCamPos - vWorldPos);
      vec3 L = normalize(uSunDir);
      float NdotV = max(dot(N, V), 0.001);
      float NdotL = max(dot(N, L), 0.0);

      vec3 refrVec = refract(-V, N, 1.0 / 1.50);
      vec2 screenUV = (vScreenClip.xy / max(vScreenClip.w, 0.0001)) * 0.5 + 0.5;
      vec2 refrUV = clamp(screenUV + (refrVec.xy - (-V.xy)) * 0.035, vec2(0.004), vec2(0.996));

      vec3 skyLin = sRGBToLinear(uSkyCol);
      vec3 gndLin = sRGBToLinear(uGroundCol);
      vec3 sunLin = sRGBToLinear(uSunCol) * (2.25 - uNightFactor * 1.45);

      vec3 glassTint = sRGBToLinear(vec3(0.32, 0.46, 0.56));
      vec3 transmittedLin;
      if (uUseFBO > 0.5) {
        vec3 bgLin = sRGBToLinear(texture2D(uTexRefract, refrUV).rgb);
        transmittedLin = mix(bgLin * glassTint * 0.55, sRGBToLinear(vec3(0.08, 0.14, 0.20)), 0.42);
      } else {
        transmittedLin = sRGBToLinear(vec3(0.10, 0.18, 0.26));
      }

      vec3 R = reflect(-V, N);
      float skyGrad = smoothstep(-0.15, 0.55, R.y);
      vec3 envRefl = mix(gndLin * 0.75, skyLin * 1.25, skyGrad);

      float fresnel = GLASS_F0 + (1.0 - GLASS_F0) * pow(clamp(1.0 - NdotV, 0.0, 1.0), 5.0);
      vec3 colorLin = mix(transmittedLin, envRefl, clamp(fresnel * 1.35 + 0.12, 0.12, 0.92));

      vec3 H = normalize(L + V);
      float spec = distGGX(max(dot(N, H), 0.0), 0.08) * fresnel * NdotL * 0.42;
      colorLin += sunLin * spec;

      // Warm HDR emissive interior glow on windows at sunset/night (blooms cleanly at night!)
      colorLin += sRGBToLinear(vec3(1.0, 0.78, 0.38)) * (uNightFactor * 2.25);

      colorLin = applyGlassHeightFog(colorLin, vWorldPos, uCamPos, L, uFogCol, uSunCol);

      if (uOutputLinear > 0.5) {
        gl_FragColor = vec4(max(colorLin, vec3(0.0)) * uHDRScale, 0.92);
      } else {
        gl_FragColor = vec4(linearToSRGB(colorLin), 0.92);
      }
    }
  `;

  function createRenderTarget(gl, width, height) {
    const w = Math.max(64, Math.floor(width));
    const h = Math.max(64, Math.floor(height));

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    // Prefer 24-bit DEPTH_STENCIL (core WebGL 1.0) to avoid Z-fighting in reflections/refractions
    let depthRb = gl.createRenderbuffer();
    let depthFmt = gl.DEPTH_STENCIL;
    let depthAttach = gl.DEPTH_STENCIL_ATTACHMENT;
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, depthFmt, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, depthAttach, gl.RENDERBUFFER, depthRb);
    let status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, depthAttach, gl.RENDERBUFFER, null);
      depthFmt = gl.DEPTH_COMPONENT16;
      depthAttach = gl.DEPTH_ATTACHMENT;
      gl.renderbufferStorage(gl.RENDERBUFFER, depthFmt, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, depthAttach, gl.RENDERBUFFER, depthRb);
      status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteRenderbuffer(depthRb);
      gl.deleteTexture(tex);
      return null;
    }

    return { fbo, tex, depthRb, depthFmt, width: w, height: h };
  }

  function resizeRenderTarget(gl, rt, width, height) {
    if (!rt) return null;
    const w = Math.max(64, Math.floor(width));
    const h = Math.max(64, Math.floor(height));
    if (rt.width === w && rt.height === h) return rt;
    gl.bindTexture(gl.TEXTURE_2D, rt.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, rt.depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, rt.depthFmt || gl.DEPTH_COMPONENT16, w, h);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    rt.width = w;
    rt.height = h;
    return rt;
  }

  function buildSubdividedWaterMesh(gl, waterY, pondCenters, terrainSys) {
    const pos = [];
    const depth = [];
    const wire = [];

    for (const [cx0, cz0, radius] of pondCenters) {
      const minX = cx0 - radius, maxX = cx0 + radius;
      const minZ = cz0 - radius, maxZ = cz0 + radius;
      const step = 1.6;
      const nx = Math.ceil((maxX - minX) / step);
      const nz = Math.ceil((maxZ - minZ) / step);
      const dx = (maxX - minX) / nx, dz = (maxZ - minZ) / nz;

      const pushTri = (a, b, c) => {
        const da = Math.max(0.0, waterY - terrainSys.sampleTerrainHeight(a[0], a[1]));
        const db = Math.max(0.0, waterY - terrainSys.sampleTerrainHeight(b[0], b[1]));
        const dc = Math.max(0.0, waterY - terrainSys.sampleTerrainHeight(c[0], c[1]));
        if (da <= 0.002 && db <= 0.002 && dc <= 0.002) return;
        pos.push(a[0], waterY, a[1], b[0], waterY, b[1], c[0], waterY, c[1]);
        depth.push(da, db, dc);
        wire.push(
          a[0], waterY, a[1], b[0], waterY, b[1],
          b[0], waterY, b[1], c[0], waterY, c[1],
          c[0], waterY, c[1], a[0], waterY, a[1]
        );
      };

      for (let iz = 0; iz < nz; iz++) {
        const z0 = minZ + iz * dz, z1 = z0 + dz;
        for (let ix = 0; ix < nx; ix++) {
          const x0 = minX + ix * dx, x1 = x0 + dx;
          const p00 = [x0, z0], p10 = [x1, z0], p01 = [x0, z1], p11 = [x1, z1];
          pushTri(p00, p01, p11);
          pushTri(p00, p11, p10);
        }
      }
    }

    const mk = (arr) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
      return b;
    };

    return {
      count: pos.length / 3,
      pos: mk(pos),
      depth: mk(depth),
      wirePos: mk(wire),
      wireCount: wire.length / 3,
    };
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

  function createWaterGlassPipeline(gl, waterY, canvasW, canvasH, pondPolys, terrainSys) {
    const waterProg = compileProgram(gl, WATER_VERTEX_SHADER, WATER_FRAGMENT_SHADER, 'Phase2_Water');
    const glassProg = compileProgram(gl, GLASS_VERTEX_SHADER, GLASS_FRAGMENT_SHADER, 'Phase2_Glass');

    const wLoc = {
      aPos: gl.getAttribLocation(waterProg, 'aPos'),
      aDepth: gl.getAttribLocation(waterProg, 'aDepth'),
      uVP: gl.getUniformLocation(waterProg, 'uVP'),
      uVPReflect: gl.getUniformLocation(waterProg, 'uVPReflect'),
      uCamPos: gl.getUniformLocation(waterProg, 'uCamPos'),
      uSunDir: gl.getUniformLocation(waterProg, 'uSunDir'),
      uSunCol: gl.getUniformLocation(waterProg, 'uSunCol'),
      uSkyCol: gl.getUniformLocation(waterProg, 'uSkyCol'),
      uGroundCol: gl.getUniformLocation(waterProg, 'uGroundCol'),
      uFogCol: gl.getUniformLocation(waterProg, 'uFogCol'),
      uTime: gl.getUniformLocation(waterProg, 'uTime'),
      uNightFactor: gl.getUniformLocation(waterProg, 'uNightFactor'),
      uRenderMode: gl.getUniformLocation(waterProg, 'uRenderMode'),
      uUseReflectFBO: gl.getUniformLocation(waterProg, 'uUseReflectFBO'),
      uUseRefractFBO: gl.getUniformLocation(waterProg, 'uUseRefractFBO'),
      uSSSStrength: gl.getUniformLocation(waterProg, 'uSSSStrength'),
      uFogParams: gl.getUniformLocation(waterProg, 'uFogParams'),
      uFogMaxOpacity: gl.getUniformLocation(waterProg, 'uFogMaxOpacity'),
      uOutputLinear: gl.getUniformLocation(waterProg, 'uOutputLinear'),
      uHDRScale: gl.getUniformLocation(waterProg, 'uHDRScale'),
      uEnhancements: gl.getUniformLocation(waterProg, 'uEnhancements'),
      uWaterClarity: gl.getUniformLocation(waterProg, 'uWaterClarity'),
      uWaveHeight: gl.getUniformLocation(waterProg, 'uWaveHeight'),
      uTexNoisePack: gl.getUniformLocation(waterProg, 'uTexNoisePack'),
      uTexOrganicNH: gl.getUniformLocation(waterProg, 'uTexOrganicNH'),
      uTexReflect: gl.getUniformLocation(waterProg, 'uTexReflect'),
      uTexRefract: gl.getUniformLocation(waterProg, 'uTexRefract'),
    };

    const gLoc = {
      aPos: gl.getAttribLocation(glassProg, 'aPos'),
      aNorm: gl.getAttribLocation(glassProg, 'aNorm'),
      uVP: gl.getUniformLocation(glassProg, 'uVP'),
      uModel: gl.getUniformLocation(glassProg, 'uModel'),
      uCamPos: gl.getUniformLocation(glassProg, 'uCamPos'),
      uSunDir: gl.getUniformLocation(glassProg, 'uSunDir'),
      uSunCol: gl.getUniformLocation(glassProg, 'uSunCol'),
      uSkyCol: gl.getUniformLocation(glassProg, 'uSkyCol'),
      uGroundCol: gl.getUniformLocation(glassProg, 'uGroundCol'),
      uFogCol: gl.getUniformLocation(glassProg, 'uFogCol'),
      uNightFactor: gl.getUniformLocation(glassProg, 'uNightFactor'),
      uRenderMode: gl.getUniformLocation(glassProg, 'uRenderMode'),
      uUseFBO: gl.getUniformLocation(glassProg, 'uUseFBO'),
      uFogParams: gl.getUniformLocation(glassProg, 'uFogParams'),
      uFogMaxOpacity: gl.getUniformLocation(glassProg, 'uFogMaxOpacity'),
      uOutputLinear: gl.getUniformLocation(glassProg, 'uOutputLinear'),
      uHDRScale: gl.getUniformLocation(glassProg, 'uHDRScale'),
      uEnhancements: gl.getUniformLocation(glassProg, 'uEnhancements'),
      uTexOrganicNH: gl.getUniformLocation(glassProg, 'uTexOrganicNH'),
      uTexRefract: gl.getUniformLocation(glassProg, 'uTexRefract'),
    };

    // Runtime-tunable water & FBO configuration (controlled by Phase 4 panel & presets)
    const config = {
      planarReflection: true,
      refractionEnabled: true,
      reflectScale: 0.5,
      refractScale: 0.75,
      clarity: 1.0,
      waveHeight: 1.0,
    };

    let reflectRT = createRenderTarget(gl, canvasW * config.reflectScale, canvasH * config.reflectScale);
    let refractRT = createRenderTarget(gl, canvasW * config.refractScale, canvasH * config.refractScale);
    let fboSupported = Boolean(reflectRT && refractRT);

    if (!fboSupported) {
      if (reflectRT) { gl.deleteFramebuffer(reflectRT.fbo); gl.deleteTexture(reflectRT.tex); gl.deleteRenderbuffer(reflectRT.depthRb); reflectRT = null; }
      if (refractRT) { gl.deleteFramebuffer(refractRT.fbo); gl.deleteTexture(refractRT.tex); gl.deleteRenderbuffer(refractRT.depthRb); refractRT = null; }
      console.warn('Phase 2 Water/Glass FBO unsupported on this device; using graceful environment-map fallback.');
    }

    const waterMesh = buildSubdividedWaterMesh(gl, waterY, pondPolys, terrainSys);

    function unbindPassTextures() {
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, null);
    }

    function ensureSizes(cw, ch) {
      if (!fboSupported) return;
      resizeRenderTarget(gl, reflectRT, cw * config.reflectScale, ch * config.reflectScale);
      resizeRenderTarget(gl, refractRT, cw * config.refractScale, ch * config.refractScale);
    }

    function beginReflectionPass(cw, ch) {
      if (!fboSupported || !config.planarReflection) return false;
      ensureSizes(cw, ch);
      unbindPassTextures();
      gl.bindFramebuffer(gl.FRAMEBUFFER, reflectRT.fbo);
      gl.viewport(0, 0, reflectRT.width, reflectRT.height);
      return true;
    }

    function beginRefractionPass(cw, ch) {
      if (!fboSupported || !config.refractionEnabled) return false;
      ensureSizes(cw, ch);
      unbindPassTextures();
      gl.bindFramebuffer(gl.FRAMEBUFFER, refractRT.fbo);
      gl.viewport(0, 0, refractRT.width, refractRT.height);
      return true;
    }

    function endOffscreenPasses(cw, ch) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
    }

    function renderWater(params) {
      const { vp, vpReflect, eye, light, tSec, modeIdx, isWire, texSet, outputLinear, hdrScale, enhancements } = params;
      gl.useProgram(waterProg);

      const useRefl = fboSupported && config.planarReflection && enhancements !== false;
      const useRefr = fboSupported && config.refractionEnabled && enhancements !== false;

      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texSet.noisePack);
      gl.uniform1i(wLoc.uTexNoisePack, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texSet.organicNormalHeight);
      gl.uniform1i(wLoc.uTexOrganicNH, 1);
      if (useRefl) {
        gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, reflectRT.tex);
        gl.uniform1i(wLoc.uTexReflect, 4);
      }
      if (useRefr) {
        gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, refractRT.tex);
        gl.uniform1i(wLoc.uTexRefract, 5);
      }

      gl.uniformMatrix4fv(wLoc.uVP, false, vp);
      gl.uniformMatrix4fv(wLoc.uVPReflect, false, vpReflect);
      gl.uniform3fv(wLoc.uCamPos, eye);
      gl.uniform3fv(wLoc.uSunDir, light.sunDir);
      gl.uniform3fv(wLoc.uSunCol, light.sunCol);
      gl.uniform3fv(wLoc.uSkyCol, light.skyCol);
      gl.uniform3fv(wLoc.uGroundCol, light.groundCol);
      gl.uniform3fv(wLoc.uFogCol, light.fogCol);
      gl.uniform1f(wLoc.uTime, tSec);
      gl.uniform1f(wLoc.uNightFactor, light.night);
      gl.uniform1f(wLoc.uRenderMode, modeIdx);
      gl.uniform1f(wLoc.uUseReflectFBO, useRefl ? 1.0 : 0.0);
      gl.uniform1f(wLoc.uUseRefractFBO, useRefr ? 1.0 : 0.0);
      const ac = params.atmosConfig || { sssStrength: 1.0, fogStartDist: 68.0, fogDensity: 0.0022, fogHeightBase: -0.3, fogHeightFalloff: 0.13, fogMaxOpacity: 0.54 };
      gl.uniform1f(wLoc.uSSSStrength, ac.sssStrength);
      gl.uniform4f(wLoc.uFogParams, ac.fogStartDist, ac.fogDensity, ac.fogHeightBase, ac.fogHeightFalloff);
      gl.uniform1f(wLoc.uFogMaxOpacity, ac.fogMaxOpacity);
      gl.uniform1f(wLoc.uOutputLinear, outputLinear ? 1.0 : 0.0);
      gl.uniform1f(wLoc.uHDRScale, typeof hdrScale === 'number' ? hdrScale : 1.0);
      gl.uniform1f(wLoc.uEnhancements, enhancements === false ? 0.0 : 1.0);
      gl.uniform1f(wLoc.uWaterClarity, config.clarity);
      gl.uniform1f(wLoc.uWaveHeight, config.waveHeight);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      if (isWire) {
        gl.bindBuffer(gl.ARRAY_BUFFER, waterMesh.wirePos);
        gl.enableVertexAttribArray(wLoc.aPos);
        gl.vertexAttribPointer(wLoc.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.disableVertexAttribArray(wLoc.aDepth);
        gl.drawArrays(gl.LINES, 0, waterMesh.wireCount);
      } else {
        gl.bindBuffer(gl.ARRAY_BUFFER, waterMesh.pos);
        gl.enableVertexAttribArray(wLoc.aPos);
        gl.vertexAttribPointer(wLoc.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, waterMesh.depth);
        gl.enableVertexAttribArray(wLoc.aDepth);
        gl.vertexAttribPointer(wLoc.aDepth, 1, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, waterMesh.count);
      }

      gl.disable(gl.BLEND);
      unbindPassTextures();
    }

    function renderGlass(glassMesh, modelMat, params) {
      if (!glassMesh || glassMesh.count === 0) return;
      const { vp, eye, light, modeIdx, isWire, texSet, outputLinear, hdrScale, enhancements } = params;
      gl.useProgram(glassProg);

      const useRefr = fboSupported && config.refractionEnabled && enhancements !== false;
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texSet.organicNormalHeight);
      gl.uniform1i(gLoc.uTexOrganicNH, 1);
      if (useRefr) {
        gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, refractRT.tex);
        gl.uniform1i(gLoc.uTexRefract, 5);
      }

      gl.uniformMatrix4fv(gLoc.uVP, false, vp);
      gl.uniformMatrix4fv(gLoc.uModel, false, modelMat);
      gl.uniform3fv(gLoc.uCamPos, eye);
      gl.uniform3fv(gLoc.uSunDir, light.sunDir);
      gl.uniform3fv(gLoc.uSunCol, light.sunCol);
      gl.uniform3fv(gLoc.uSkyCol, light.skyCol);
      gl.uniform3fv(gLoc.uGroundCol, light.groundCol);
      gl.uniform3fv(gLoc.uFogCol, light.fogCol);
      gl.uniform1f(gLoc.uNightFactor, light.night);
      gl.uniform1f(gLoc.uRenderMode, modeIdx);
      gl.uniform1f(gLoc.uUseFBO, useRefr ? 1.0 : 0.0);
      const ac = params.atmosConfig || { fogStartDist: 68.0, fogDensity: 0.0022, fogHeightBase: -0.3, fogHeightFalloff: 0.13, fogMaxOpacity: 0.54 };
      gl.uniform4f(gLoc.uFogParams, ac.fogStartDist, ac.fogDensity, ac.fogHeightBase, ac.fogHeightFalloff);
      gl.uniform1f(gLoc.uFogMaxOpacity, ac.fogMaxOpacity);
      gl.uniform1f(gLoc.uOutputLinear, outputLinear ? 1.0 : 0.0);
      gl.uniform1f(gLoc.uHDRScale, typeof hdrScale === 'number' ? hdrScale : 1.0);
      gl.uniform1f(gLoc.uEnhancements, enhancements === false ? 0.0 : 1.0);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      if (isWire) {
        gl.bindBuffer(gl.ARRAY_BUFFER, glassMesh.wirePos);
        gl.enableVertexAttribArray(gLoc.aPos);
        gl.vertexAttribPointer(gLoc.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.disableVertexAttribArray(gLoc.aNorm);
        gl.drawArrays(gl.LINES, 0, glassMesh.wireCount);
      } else {
        gl.bindBuffer(gl.ARRAY_BUFFER, glassMesh.pos);
        gl.enableVertexAttribArray(gLoc.aPos);
        gl.vertexAttribPointer(gLoc.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, glassMesh.norm);
        gl.enableVertexAttribArray(gLoc.aNorm);
        gl.vertexAttribPointer(gLoc.aNorm, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, glassMesh.count);
      }

      gl.disable(gl.BLEND);
      unbindPassTextures();
    }

    return {
      waterY,
      config,
      waterTris: Math.round(waterMesh.count / 3),
      getBufferInfo: () => ({
        fboSupported,
        planarReflection: config.planarReflection,
        refractionEnabled: config.refractionEnabled,
        reflectSize: (reflectRT && config.planarReflection) ? `${reflectRT.width}x${reflectRT.height} (${config.reflectScale}x)` : 'off/envmap',
        refractSize: (refractRT && config.refractionEnabled) ? `${refractRT.width}x${refractRT.height} (${config.refractScale}x)` : 'off/fallback',
      }),
      beginReflectionPass,
      beginRefractionPass,
      endOffscreenPasses,
      renderWater,
      renderGlass,
    };
  }

  global.BIBWaterGlassPipeline = {
    WATER_VERTEX_SHADER,
    WATER_FRAGMENT_SHADER,
    GLASS_VERTEX_SHADER,
    GLASS_FRAGMENT_SHADER,
    createWaterGlassPipeline,
  };
})(typeof window !== 'undefined' ? window : globalThis);
