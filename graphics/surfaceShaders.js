/**
 * Phase 1 Graphics Module 3: PBR Surface Shaders
 * ---------------------------------------------------------------------------
 * Implements strictly Phase 1 (Aspects 1-4):
 *   1. Procedural Noise: World-space triplanar fBM + Voronoi/Worley noise
 *      eliminating visible tiling and slope stretching, adding natural color
 *      variation, damp patches, dust, and thin moss on upward slopes.
 *   2. Normal Mapping: Synchronized Linear tangent-space normal maps (OpenGL Y+)
 *      projected via triplanar RNM/Whiteout blending with proportional normalScale.
 *   3. Roughness Map: Crevice/height & noise-driven roughness (matte 0.80-0.95
 *      dry/dusty areas vs glossy 0.15-0.35 worn tracks, damp edges, & metals).
 *   4. Displacement / POM: Complements displaced terrain/boulders with Parallax
 *      Occlusion Mapping (POM) on low-poly walls, concrete yards, and asphalt!
 *
 * Strict Color Space Discipline:
 *   - Albedo decoded sRGB -> Linear before lighting, encoded Linear -> sRGB at output.
 *   - All Noise, Normal, Roughness, and Height/Displacement maps stay strictly Linear.
 *   - NO advanced water, NO volumetric fog, NO ACES/bloom post-processing in Phase 1.
 */
(function (global) {
  'use strict';

  const VERTEX_SHADER = `
    attribute vec3 aPos;
    attribute vec3 aNorm;
    attribute vec3 aCol;
    attribute float aMatId;

    uniform mat4 uVP;
    uniform mat4 uModel;
    uniform float uTime;
    uniform float uEnhancements;

    varying vec3 vWorldPos;
    varying vec3 vNorm;
    varying vec3 vCol;
    varying float vMatId;

    void main() {
      vec4 wp = uModel * vec4(aPos, 1.0);
      // Gentle tropical wind sway on foliage crowns & palm fronds (never moves trunks, terrain, or buildings)
      if (uEnhancements > 0.5 && aMatId > 6.5 && aMatId < 7.5 && aCol.g > aCol.r && wp.y > 2.2) {
        float swayAmp = clamp((wp.y - 2.2) * 0.032, 0.0, 0.24);
        float phase = wp.x * 0.35 + wp.z * 0.27;
        wp.x += sin(uTime * 1.45 + phase) * swayAmp;
        wp.z += cos(uTime * 1.18 + phase * 1.3) * swayAmp * 0.75;
      }
      vWorldPos = wp.xyz;
      vNorm = normalize(mat3(uModel) * aNorm);
      vCol = aCol;
      vMatId = aMatId;
      gl_Position = uVP * wp;
    }
  `;

  const FRAGMENT_SHADER = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    varying vec3 vWorldPos;
    varying vec3 vNorm;
    varying vec3 vCol;
    varying float vMatId;

    uniform vec3 uCamPos;
    uniform vec3 uSunDir;
    uniform vec3 uSunCol;
    uniform vec3 uSkyCol;
    uniform vec3 uGroundCol;
    uniform vec3 uFogCol;
    uniform float uTime;
    uniform float uNightFactor;
    uniform float uRenderMode; // 0=PBR, 1=Graybox, 2=Wireframe, 3=DebugNormal, 4=DebugRoughness, 5=DebugNoise
    uniform float uWaterLevel; // Phase 2: horizontal water plane Y (-0.22)
    uniform float uClipSign;   // Phase 2: +1.0 clips below water during planar reflection pass, 0.0 disables clip

    // Phase 3: Soft Shadows (2048x2048 Poisson PCF), SSS, and Volumetric Height Fog
    uniform mat4 uLightVP;
    uniform sampler2D uTexShadow;
    uniform float uUseShadow;
    uniform vec4 uShadowParams; // x=bias, y=slopeBias, z=normalBias, w=pcfRadiusTexels/res
    uniform float uShadowStrength;
    uniform float uSSSStrength;
    uniform vec4 uFogParams;    // x=startDist, y=density, z=heightBase, w=heightFalloff
    uniform float uFogMaxOpacity;

    // Phase 4: Linear HDR Composer output & Before/After comparison toggle
    uniform float uOutputLinear; // 1.0 = output Linear HDR * uHDRScale; 0.0 = direct sRGB
    uniform float uHDRScale;     // 1.0 for Half-Float/Float HDR, 0.25 for Scaled-Linear RGBA8
    uniform float uEnhancements; // 1.0 = full Phase 1-4 enhancements; 0.0 = Before baseline

    // Strictly LINEAR procedural DataTextures (NoColorSpace)
    uniform sampler2D uTexNoisePack;        // R=fBM, G=WorleyF1, B=WorleyEdge, A=MicroGrain
    uniform sampler2D uTexOrganicNH;        // RGB=TangentNormal(Y+), A=Height
    uniform sampler2D uTexMineralNH;        // RGB=TangentNormal(Y+), A=Height
    uniform sampler2D uTexWoodNH;           // RGB=TangentNormal(Y+), A=Height

    const float PI = 3.14159265;

    // -----------------------------------------------------------------------
    // Color Space Conversion (Strict sRGB <-> Linear, NO ACES/Bloom in Phase 1)
    // -----------------------------------------------------------------------
    vec3 sRGBToLinear(vec3 c) {
      return pow(max(c, vec3(0.0)), vec3(2.2));
    }
    vec3 linearToSRGB(vec3 c) {
      return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
    }

    // -----------------------------------------------------------------------
    // Analytic World-Space Hash & Dual-Scale Noise (Zero Tiling Across 428m!)
    // -----------------------------------------------------------------------
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float valueNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    float worldFBM(vec2 p) {
      float v = 0.0;
      float a = 0.5;
      mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
      for (int i = 0; i < 4; i++) {
        v += a * valueNoise(p);
        p = rot * p * 2.03 + vec2(17.3, 9.1);
        a *= 0.5;
      }
      return v;
    }

    // -----------------------------------------------------------------------
    // Triplanar Projection Weights (Prevents Stretching on Steep Slopes/Walls)
    // -----------------------------------------------------------------------
    vec3 triWeights(vec3 N) {
      vec3 w = pow(abs(N), vec3(4.0));
      return w / max(w.x + w.y + w.z, 0.0001);
    }

    vec4 sampleTriplanar(sampler2D tex, vec3 pos, vec3 N, float scale) {
      vec3 w = triWeights(N);
      vec4 xS = texture2D(tex, pos.zy * scale);
      vec4 yS = texture2D(tex, pos.xz * scale);
      vec4 zS = texture2D(tex, pos.xy * scale);
      return xS * w.x + yS * w.y + zS * w.z;
    }

    // -----------------------------------------------------------------------
    // Parallax Occlusion Mapping (POM) for Low-Poly Walls, Concrete & Asphalt
    // -----------------------------------------------------------------------
    vec2 computePOM(sampler2D nhTex, vec2 uv, vec3 viewTS, float heightScale) {
      vec2 p = viewTS.xy / max(abs(viewTS.z), 0.38) * heightScale;
      const float numLayers = 6.0;
      float layerDepth = 1.0 / numLayers;
      vec2 deltaUV = p / numLayers;

      vec2 curUV = uv;
      float curDepth = 0.0;
      float curHeight = 1.0 - texture2D(nhTex, curUV).a;

      for (int i = 0; i < 6; i++) {
        if (curDepth >= curHeight) break;
        curUV -= deltaUV;
        curDepth += layerDepth;
        curHeight = 1.0 - texture2D(nhTex, curUV).a;
      }

      vec2 prevUV = curUV + deltaUV;
      float afterDepth = curHeight - curDepth;
      float beforeDepth = (1.0 - texture2D(nhTex, prevUV).a) - (curDepth - layerDepth);
      float weight = clamp(afterDepth / max(afterDepth - beforeDepth, 0.0001), 0.0, 1.0);
      return mix(curUV, prevUV, weight);
    }

    // -----------------------------------------------------------------------
    // Triplanar Tangent-Space Normal Blending (Exact Whiteout, Y+ Consistent)
    // -----------------------------------------------------------------------
    vec3 unpackNormalTS(vec3 enc, float normalScale) {
      vec3 n = enc * 2.0 - 1.0;
      n.xy *= normalScale;
      return normalize(n);
    }

    vec3 perturbTriplanarNormal(sampler2D nhTex, vec3 pos, vec3 N, float scale, float normalScale, vec3 V, float pomScale, out float outHeight) {
      vec3 w = triWeights(N);

      vec2 uvX = pos.zy * scale;
      vec2 uvY = pos.xz * scale;
      vec2 uvZ = pos.xy * scale;

      if (pomScale > 0.0001) {
        if (w.y >= w.x && w.y >= w.z) {
          uvY = computePOM(nhTex, uvY, vec3(V.x, V.z, abs(V.y)), pomScale);
        } else if (w.x >= w.z) {
          uvX = computePOM(nhTex, uvX, vec3(V.z, V.y, abs(V.x)), pomScale);
        } else {
          uvZ = computePOM(nhTex, uvZ, vec3(V.x, V.y, abs(V.z)), pomScale);
        }
      }

      vec4 sX = texture2D(nhTex, uvX);
      vec4 sY = texture2D(nhTex, uvY);
      vec4 sZ = texture2D(nhTex, uvZ);
      outHeight = sX.a * w.x + sY.a * w.y + sZ.a * w.z;

      vec3 tX = unpackNormalTS(sX.rgb, normalScale);
      vec3 tY = unpackNormalTS(sY.rgb, normalScale);
      vec3 tZ = unpackNormalTS(sZ.rgb, normalScale);

      // Exact Whiteout swizzle: outward normal perturbation is sign-invariant across +/- pairs
      vec3 nX = vec3(N.x, tX.y + N.y, tX.x + N.z);
      vec3 nY = vec3(tY.x + N.x, N.y, tY.y + N.z);
      vec3 nZ = vec3(tZ.x + N.x, tZ.y + N.y, N.z);

      return normalize(nX * w.x + nY * w.y + nZ * w.z);
    }

    // -----------------------------------------------------------------------
    // Physically Based Cook-Torrance GGX BRDF (Strictly Linear Space)
    // -----------------------------------------------------------------------
    float distGGX(float NdotH, float roughness) {
      float a = roughness * roughness;
      float a2 = a * a;
      float denom = (NdotH * NdotH) * (a2 - 1.0) + 1.0;
      return a2 / max(PI * denom * denom, 0.0001);
    }

    float geomSchlickGGX(float NdotV, float roughness) {
      float r = roughness + 1.0;
      float k = (r * r) / 8.0;
      return NdotV / max(NdotV * (1.0 - k) + k, 0.0001);
    }

    float geomSmith(float NdotV, float NdotL, float roughness) {
      return geomSchlickGGX(NdotV, roughness) * geomSchlickGGX(NdotL, roughness);
    }

    vec3 fresnelSchlick(float cosTheta, vec3 F0) {
      return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
    }

    // -----------------------------------------------------------------------
    // Phase 3 (Aspect 8): 2048x2048 12-Tap Rotated Poisson-Disk Soft Shadows
    // -----------------------------------------------------------------------
    float unpackDepthRGBA(vec4 v) {
      const vec4 bitShift = vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0);
      return dot(v, bitShift);
    }

    float sampleShadowSoft(vec3 worldPos, vec3 geoN, vec3 L) {
      if (uUseShadow < 0.5) return 1.0;
      float NdotLGeo = max(dot(geoN, L), 0.0);
      // Calibrated normalBias + slope-scaled depthBias prevents acne & peter-panning
      vec3 offsetPos = worldPos + geoN * (uShadowParams.z + (1.0 - NdotLGeo) * 0.20);
      vec4 sc = uLightVP * vec4(offsetPos, 1.0);
      vec3 proj = (sc.xyz / max(sc.w, 0.0001)) * 0.5 + 0.5;
      if (proj.x <= 0.002 || proj.x >= 0.998 || proj.y <= 0.002 || proj.y >= 0.998 || proj.z >= 0.999) {
        return 1.0;
      }
      float bias = max(uShadowParams.y * (1.0 - NdotLGeo), uShadowParams.x);
      float curZ = proj.z - bias;
      float radius = uShadowParams.w;

      // Interleaved Gradient Noise: better spatial spread than hash21, so the PCF rotation reads as less grainy
      float ang = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
      float ca = cos(ang), sa = sin(ang);
      mat2 rot = mat2(ca, -sa, sa, ca);

      float lit = 0.0;
      lit += step(curZ, unpackDepthRGBA(texture2D(uTexShadow, proj.xy + (rot * vec2(-0.326, -0.406)) * radius)));
      lit += step(curZ, unpackDepthRGBA(texture2D(uTexShadow, proj.xy + (rot * vec2(-0.840, -0.074)) * radius)));
      lit += step(curZ, unpackDepthRGBA(texture2D(uTexShadow, proj.xy + (rot * vec2(-0.696,  0.457)) * radius)));
      lit += step(curZ, unpackDepthRGBA(texture2D(uTexShadow, proj.xy + (rot * vec2(-0.203,  0.621)) * radius)));
      lit += step(curZ, unpackDepthRGBA(texture2D(uTexShadow, proj.xy + (rot * vec2( 0.962, -0.195)) * radius)));
      lit += step(curZ, unpackDepthRGBA(texture2D(uTexShadow, proj.xy + (rot * vec2( 0.473, -0.480)) * radius)));
      lit += step(curZ, unpackDepthRGBA(texture2D(uTexShadow, proj.xy + (rot * vec2( 0.519,  0.767)) * radius)));
      lit += step(curZ, unpackDepthRGBA(texture2D(uTexShadow, proj.xy + (rot * vec2( 0.185, -0.893)) * radius)));
      lit += step(curZ, unpackDepthRGBA(texture2D(uTexShadow, proj.xy + (rot * vec2( 0.507,  0.064)) * radius)));
      lit += step(curZ, unpackDepthRGBA(texture2D(uTexShadow, proj.xy + (rot * vec2( 0.896,  0.412)) * radius)));
      lit += step(curZ, unpackDepthRGBA(texture2D(uTexShadow, proj.xy + (rot * vec2(-0.322, -0.933)) * radius)));
      lit += step(curZ, unpackDepthRGBA(texture2D(uTexShadow, proj.xy + (rot * vec2(-0.792, -0.598)) * radius)));

      float vis = lit / 12.0;
      vec2 edge = min(proj.xy, 1.0 - proj.xy);
      float edgeFade = smoothstep(0.0, 0.04, min(edge.x, edge.y));
      return mix(1.0, vis, edgeFade);
    }

    // -----------------------------------------------------------------------
    // Phase 3 (Aspect 9): Subsurface Scattering (Wrap Diffuse + Backlit Glow)
    // -----------------------------------------------------------------------
    vec3 computeSSS(vec3 N, vec3 V, vec3 L, vec3 sunLin, vec3 tintLin, float wrap, float backAmt, float rimAmt, float shadowVis) {
      float wrapNdotL = max(0.0, (dot(N, L) + wrap) / (1.0 + wrap));
      vec3 backDir = normalize(L + N * 0.45);
      float backScatter = pow(clamp(dot(V, -backDir), 0.0, 1.0), 3.2);
      float rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), 2.2);
      float trans = (backScatter * backAmt + rim * rimAmt * wrapNdotL + wrapNdotL * 0.16) * mix(0.28, 1.0, shadowVis);
      return sunLin * tintLin * trans * uSSSStrength;
    }

    // -----------------------------------------------------------------------
    // Phase 3 (Aspect 10): Volumetric Height-Based Atmospheric Fog
    // -----------------------------------------------------------------------
    vec3 applyHeightFog(vec3 colorLin, vec3 worldPos, vec3 camPos, vec3 L, vec3 fogColSRGB, vec3 sunColSRGB) {
      vec3 ray = worldPos - camPos;
      float dist = length(ray);
      float effDist = max(0.0, dist - uFogParams.x);
      if (effDist <= 0.001) return colorLin;

      float baseH = uFogParams.z;
      float falloff = uFogParams.w;
      float hCam = max(0.0, camPos.y - baseH);
      float hPos = max(0.0, worldPos.y - baseH);
      float dh = hPos - hCam;
      float avgDensity = (abs(dh) < 0.05)
        ? exp(-hPos * falloff)
        : abs(exp(-hCam * falloff) - exp(-hPos * falloff)) / max(abs(dh) * falloff, 0.0001);

      vec3 rayDir = ray / max(dist, 0.0001);
      // Physically, looking nearly straight down (top-down camera) traverses only a thin vertical layer of valley haze
      float verticalPathScale = 1.0 - smoothstep(0.45, 0.92, abs(rayDir.y)) * 0.82;
      // Gentle valley mist pooling over low ponds & palm basins (Y < 2.5m)
      float valleyPool = exp(-max(0.0, worldPos.y - baseH) * 0.45) * 0.35;
      float opticalDepth = effDist * verticalPathScale * uFogParams.y * (avgDensity + valleyPool * smoothstep(20.0, 160.0, effDist));
      float fogAmt = clamp(1.0 - exp(-opticalDepth), 0.0, uFogMaxOpacity);

      float sunAlign = pow(max(dot(rayDir, L), 0.0), 6.0);
      vec3 fogLin = mix(sRGBToLinear(fogColSRGB), sRGBToLinear(sunColSRGB) * 0.92, sunAlign * 0.42);
      return mix(colorLin, fogLin, fogAmt);
    }

    void main() {
      // Phase 2 Planar Reflection Clip Plane: exclude submerged geometry below water plane
      if (uClipSign > 0.5 && vWorldPos.y < uWaterLevel - 0.04) {
        discard;
      }

      if (uRenderMode > 1.5 && uRenderMode < 2.5) {
        gl_FragColor = vec4(0.18, 0.82, 0.96, 1.0);
        return;
      }

      vec3 geoN = normalize(vNorm);
      vec3 V = normalize(uCamPos - vWorldPos);
      vec3 L = normalize(uSunDir);
      int matId = int(vMatId + 0.5);

      // Decode sRGB vertex albedo to Linear BEFORE any lighting/blending
      vec3 albedo = sRGBToLinear(vCol);
      vec3 N = geoN;
      float roughness = 0.85;
      float metallic = 0.0;
      vec3 emissive = vec3(0.0);

      // Dual-scale world-space procedural noise (eliminates all visible tiling!)
      float macroFBM = worldFBM(vWorldPos.xz * 0.022);
      float mesoFBM  = worldFBM(vWorldPos.xz * 0.085 + vec2(4.2, -7.1));
      vec4 packMed   = sampleTriplanar(uTexNoisePack, vWorldPos, geoN, 0.055);
      vec4 packFine  = sampleTriplanar(uTexNoisePack, vWorldPos, geoN, 0.24);
      float heightVal = 0.5;
      float debugNoiseVis = macroFBM;

      // Single merged CAMP POOL elliptical distance for seamless wet shorelines & underwater caustics
      vec2 poolD = (vWorldPos.xz - vec2(-8.28, 169.20)) * vec2(0.56, 0.96);
      float pondDist = length(poolD);
      float shoreWet = clamp(1.0 - smoothstep(20.0, 35.0, pondDist), 0.0, 1.0);

      if (uEnhancements < 0.5 && uRenderMode < 0.5) {
        // Before (Baseline) Comparison Mode: simple flat Lambert + basic ambient without Phase 1-4 enhancements
        float baseNdotL = max(dot(geoN, L), 0.0);
        float baseHemi = geoN.y * 0.5 + 0.5;
        vec3 baseSun = sRGBToLinear(uSunCol) * (1.85 - uNightFactor * 1.15);
        vec3 baseAmb = mix(sRGBToLinear(uGroundCol), sRGBToLinear(uSkyCol), baseHemi) * (0.68 - uNightFactor * 0.28);
        vec3 baseLin = albedo * (baseSun * baseNdotL / PI + baseAmb);
        if (matId == 13) baseLin += albedo * (0.45 + uNightFactor * 0.9);
        if (matId == 10) baseLin += sRGBToLinear(vec3(1.0, 0.78, 0.38)) * (uNightFactor * 0.7);
        gl_FragColor = vec4(linearToSRGB(baseLin), 1.0);
        return;
      }

      if (matId == 0) {
        // SEAMLESS PER-PIXEL DOMAIN-WARPED TERRAIN BIOMES (Zero triangle sawtooth edges!)
        vec2 satPx = vWorldPos.xz / 0.72 + vec2(193.5, 297.0);
        vec2 warpPx = satPx + vec2(macroFBM - 0.5, mesoFBM - 0.5) * 9.5;

        N = perturbTriplanarNormal(uTexOrganicNH, vWorldPos, geoN, 0.24, 0.82, V, 0.0, heightVal);

        // 1. Natural Kalimantan tropical grass (rich deep olive, authentic forest-meadow green, dry straw)
        float lushMix = smoothstep(0.24, 0.78, macroFBM * 0.62 + packMed.r * 0.38);
        float dryPatch = smoothstep(0.54, 0.86, mesoFBM * 0.68 + packMed.g * 0.32);
        float bladeMicro = mix(0.80, 1.18, packFine.r);
        vec3 grassDark = sRGBToLinear(vec3(0.11, 0.19, 0.08));
        vec3 grassLush = sRGBToLinear(vec3(0.18, 0.29, 0.12));
        vec3 grassWarm = sRGBToLinear(vec3(0.32, 0.31, 0.16));
        vec3 turfCol = mix(grassDark, grassLush, lushMix);
        turfCol = mix(turfCol, grassWarm, dryPatch * 0.45) * bladeMicro;

        // 2. CAMP GOLF COURSE (SE): Lush manicured fairway with mowed diagonal stripes
        float golfMask = smoothstep(234.0, 254.0, warpPx.x) * smoothstep(440.0, 462.0, warpPx.y);
        if (golfMask > 0.01) {
          float stripeWave = 0.5 + 0.5 * sin((vWorldPos.x * 0.78 + vWorldPos.z * 0.62) * 0.72);
          float stripe = smoothstep(0.30, 0.70, stripeWave);
          vec3 fairwayA = sRGBToLinear(vec3(0.15, 0.33, 0.12));
          vec3 fairwayB = sRGBToLinear(vec3(0.22, 0.42, 0.16));
          vec3 golfCol = mix(fairwayA, fairwayB, stripe) * mix(0.90, 1.08, packFine.r);
          turfCol = mix(turfCol, golfCol, golfMask * 0.94);
        }

        // 3. East WASH PAD Laterite Clearing: Smooth domain-warped red-ochre gravel & clay soil
        float slopeDiag = (warpPx.x - 266.0) - (374.0 - warpPx.y) * 0.18;
        float latMask = smoothstep(268.0, 286.0, warpPx.x)
                      * smoothstep(228.0, 246.0, warpPx.y)
                      * (1.0 - smoothstep(438.0, 456.0, warpPx.y))
                      * smoothstep(-4.0, 12.0, slopeDiag);
        float latPebble = packFine.g;
        vec3 latDry  = sRGBToLinear(vec3(0.62, 0.44, 0.28)) * mix(0.82, 1.18, packMed.r * 0.55 + latPebble * 0.45);
        vec3 latDamp = sRGBToLinear(vec3(0.38, 0.25, 0.16));
        vec3 latCol  = mix(latDry, latDamp, smoothstep(0.55, 0.85, (1.0 - heightVal) * packMed.g) * 0.55);
        turfCol = mix(turfCol, latCol, latMask);

        // 4. Seamless Merged CAMP POOL Shoreline (organic domain-warped wet bank -> sandy mud -> submerged bed)
        float pondWarp = (macroFBM - 0.5) * 3.6 + (mesoFBM - 0.5) * 1.6;
        float pondBankMask = 1.0 - smoothstep(22.0, 31.0, pondDist + pondWarp);
        float lowBankMask = clamp(pondBankMask * (1.0 - smoothstep(0.10, 1.15, vWorldPos.y - uWaterLevel)), 0.0, 1.0);
        float wetEdgeMask = clamp(pondBankMask * (1.0 - smoothstep(-0.05, 0.34, vWorldPos.y - uWaterLevel)), 0.0, 1.0);

        vec3 bankSand = sRGBToLinear(vec3(0.52, 0.42, 0.29)) * mix(0.84, 1.16, packFine.g);
        vec3 bankMoss = sRGBToLinear(vec3(0.18, 0.30, 0.14));
        vec3 bankCol = mix(bankSand, bankMoss, smoothstep(0.45, 0.82, mesoFBM) * 0.40);
        turfCol = mix(turfCol, bankCol, lowBankMask * 0.92);
        turfCol = mix(turfCol, turfCol * vec3(0.46, 0.44, 0.40), wetEdgeMask * 0.82);

        albedo = turfCol;
        roughness = mix(0.93, 0.82, heightVal);
        roughness = mix(roughness, 0.94, latMask * 0.5);
        roughness = mix(roughness, 0.76, golfMask * 0.45);
        roughness = mix(roughness, 0.20, wetEdgeMask * 0.88);
        debugNoiseVis = lushMix * 0.45 + latMask * 0.35 + wetEdgeMask * 0.20;
      } else if (matId == 1) {
        // ASPHALT (Jl. Ahmad Yani): Deep charcoal aggregate + dual worn glossy tire tracks + dusty shoulders + POM
        vec3 warpPos = vWorldPos + vec3(macroFBM * 1.4, 0.0, mesoFBM * 1.4);
        N = perturbTriplanarNormal(uTexOrganicNH, warpPos, geoN, 0.62, 0.82, V, 0.012, heightVal);

        // Project onto highway local cross-section to synthesize authentic dual tire wear ruts
        vec2 hRel = vWorldPos.xz - vec2(40.0, -210.0);
        float hCross = hRel.x * 0.9715 - hRel.y * 0.2368;
        float tireTrack = exp(-pow(abs(abs(mod(hCross + 4.5, 5.2) - 2.6) - 0.85), 2.0) * 7.5);
        float crackZone = smoothstep(0.56, 0.82, macroFBM);
        float crackMask = (1.0 - smoothstep(0.03, 0.14, packMed.b)) * crackZone;
        float dustPatch = smoothstep(0.48, 0.84, macroFBM * 0.65 + packMed.r * 0.35);

        albedo *= mix(0.76, 1.08, packFine.a);
        albedo = mix(albedo, albedo * 0.74, tireTrack * 0.45); // darker oil-polished tire grooves
        albedo = mix(albedo, sRGBToLinear(vec3(0.16, 0.15, 0.14)), dustPatch * 0.08);
        albedo *= (1.0 - crackMask * 0.42);

        roughness = mix(0.82, 0.91, dustPatch);
        roughness = mix(roughness, 0.24, clamp(tireTrack * 0.75 + mesoFBM * 0.25, 0.0, 1.0) * (1.0 - dustPatch * 0.55));
        roughness = mix(roughness, 0.18, crackMask * 0.35);
        debugNoiseVis = 0.50 * tireTrack + 0.50 * packFine.a;
      } else if (matId == 2) {
        // CONCRETE YARDS & COMPOUND ROADS: 4m x 4m expansion joints + bevel normal + parking grime + POM
        vec3 warpPos = vWorldPos + vec3(mesoFBM * 1.1, 0.0, macroFBM * 1.1);
        N = perturbTriplanarNormal(uTexOrganicNH, warpPos, geoN, 0.44, 0.58, V, 0.015, heightVal);

        // Crisp 4m x 4m concrete slab expansion joint grooves
        vec2 slabUV = fract(vWorldPos.xz * 0.25);
        vec2 jointDist = min(slabUV, 1.0 - slabUV);
        float jointLine = 1.0 - smoothstep(0.008, 0.026, min(jointDist.x, jointDist.y));
        float slabTint = mix(0.94, 1.05, hash21(floor(vWorldPos.xz * 0.25)));

        float dust = smoothstep(0.38, 0.78, macroFBM * 0.68 + packMed.r * 0.32);
        float dampStain = smoothstep(0.58, 0.85, (1.0 - mesoFBM) * packMed.r);
        float crevice = 1.0 - smoothstep(0.20, 0.55, heightVal);

        albedo *= slabTint;
        albedo = mix(albedo * 0.94, albedo * vec3(1.06, 0.98, 0.86), dust * 0.36);
        albedo *= mix(1.0, 0.72, dampStain * 0.48 + crevice * 0.18);
        albedo *= (1.0 - jointLine * 0.38);

        // Subtle joint edge normal crease
        if (geoN.y > 0.85 && jointLine > 0.05) {
          vec2 jSign = sign(slabUV - 0.5);
          N = normalize(N + vec3(jSign.x, 0.0, jSign.y) * jointLine * 0.18);
        }

        roughness = mix(0.82, 0.93, dust);
        roughness = mix(roughness, 0.28, dampStain * 0.78);
        roughness = mix(roughness, 0.95, jointLine * 0.7);
        debugNoiseVis = jointLine * 0.5 + dust * 0.5;
      } else if (matId == 3) {
        // LATERITE SOIL & SAND BANK: Triplanar pebble normal + damp crevices + sparse moss
        N = perturbTriplanarNormal(uTexOrganicNH, vWorldPos, geoN, 0.28, 1.05, V, 0.0, heightVal);
        float pebble = packFine.g;
        float damp = clamp(shoreWet * 0.9 + (1.0 - heightVal) * 0.45, 0.0, 1.0);
        float mossMask = smoothstep(0.60, 0.85, geoN.y) * smoothstep(0.55, 0.82, macroFBM) * (1.0 - shoreWet * 0.3);
        albedo *= mix(0.80, 1.18, packMed.r * 0.6 + pebble * 0.4);
        albedo = mix(albedo, albedo * vec3(0.50, 0.46, 0.42), damp * 0.58);
        albedo = mix(albedo, sRGBToLinear(vec3(0.18, 0.33, 0.14)), mossMask * 0.42);
        roughness = mix(0.95, 0.84, pebble);
        roughness = mix(roughness, 0.24, damp * 0.78);
        debugNoiseVis = pebble * 0.5 + damp * 0.5;
      } else if (matId == 4) {
        // DISPLACED NATURAL BOULDERS / ROCKS: Triplanar Worley rock fractures + lush top moss + wet base
        N = perturbTriplanarNormal(uTexMineralNH, vWorldPos, geoN, 0.34, 1.20, V, 0.0, heightVal);
        float strata = worldFBM(vec2(vWorldPos.x * 0.2 + vWorldPos.z * 0.2, vWorldPos.y * 0.85));
        float crevice = 1.0 - smoothstep(0.08, 0.36, packFine.b);
        float topMoss = smoothstep(0.55, 0.85, N.y) * smoothstep(0.36, 0.74, macroFBM);
        float wetBase = 1.0 - smoothstep(-0.25, 0.32, vWorldPos.y - uWaterLevel);
        albedo *= mix(0.68, 1.22, strata * 0.65 + heightVal * 0.35);
        albedo *= (1.0 - crevice * 0.48);
        albedo = mix(albedo, sRGBToLinear(vec3(0.16, 0.33, 0.13)), topMoss * 0.70);
        albedo = mix(albedo, albedo * 0.48, wetBase * 0.75);
        roughness = mix(0.92, 0.76, heightVal);
        roughness = mix(roughness, 0.22, clamp(wetBase + crevice * 0.35, 0.0, 1.0) * 0.80);
        debugNoiseVis = strata * 0.5 + (1.0 - crevice) * 0.5;
      } else if (matId == 5) {
        // BUILDING WALLS: Architectural facade courses + plaster POM + rain streaks + grounded base dirt
        N = perturbTriplanarNormal(uTexOrganicNH, vWorldPos, geoN, 0.46, 0.68, V, 0.016, heightVal);
        float streak = worldFBM(vec2((vWorldPos.x + vWorldPos.z) * 0.85, vWorldPos.y * 0.14));
        float stain = smoothstep(0.32, 0.82, streak);
        float baseDamp = 1.0 - smoothstep(0.28, 1.45, vWorldPos.y);
        // Subtle architectural horizontal reveal lines every 1.45m on vertical walls
        float coursePos = fract(vWorldPos.y / 1.45);
        float courseGroove = (1.0 - abs(geoN.y)) * (1.0 - smoothstep(0.02, 0.06, min(coursePos, 1.0 - coursePos)));

        // Procedural running-bond brick (brick facades only; detected by red dominance in vertex colour)
        float brickMortar = 0.0;
        float isBrick = step(0.15, vCol.r - vCol.g);
        if (isBrick > 0.5) {
          float yRow = vWorldPos.y / 0.24;
          float row = floor(yRow);
          float xa = (vWorldPos.x + vWorldPos.z) / 0.48 + 0.5 * mod(row, 2.0);
          float bx = fract(xa), by = fract(yRow);
          float mortarDist = min(min(bx, 1.0 - bx) * 0.48, min(by, 1.0 - by) * 0.24);
          brickMortar = 1.0 - smoothstep(0.008, 0.018, mortarDist);
          float brickId = hash21(vec2(floor(xa), row));
          albedo *= mix(0.80, 1.16, brickId);
          albedo = mix(albedo, sRGBToLinear(vec3(0.70, 0.68, 0.64)), brickMortar * 0.85);
        }
        albedo *= mix(0.88, 1.05, stain);
        albedo *= (1.0 - courseGroove * 0.18);
        albedo = mix(albedo, albedo * vec3(0.68, 0.66, 0.60), baseDamp * 0.52);
        if (courseGroove > 0.05) {
          N = normalize(N + vec3(0.0, (coursePos < 0.5 ? -0.22 : 0.22) * courseGroove, 0.0));
        }
        roughness = mix(0.92, 0.78, heightVal);
        roughness = mix(roughness, 0.42, baseDamp * 0.55);
        roughness = mix(roughness, 0.97, brickMortar);
        debugNoiseVis = stain * 0.55 + baseDamp * 0.45;
      } else if (matId == 6) {
        // CORRUGATED SPANDEK METAL & CLAY TILE ROOFS: Crisp directional ribs with distance specular anti-aliasing
        N = perturbTriplanarNormal(uTexWoodNH, vWorldPos, geoN, 0.42, 0.72, V, 0.0, heightVal);
        float weather = smoothstep(0.30, 0.80, macroFBM * 0.52 + packMed.r * 0.48);
        float isMetallicRoof = step(0.28, vCol.b);
        float camDistRoof = length(uCamPos - vWorldPos);
        float ribFade = 1.0 - smoothstep(48.0, 175.0, camDistRoof);
        if (isMetallicRoof > 0.5) {
          // Sharp corrugated metal spandek sheet ribs (distance-filtered to prevent distant specular moire)
          float ribCoord = (vWorldPos.x * 1.4 + vWorldPos.z * 0.5) * 3.8;
          float ribWave = sin(ribCoord);
          float ribDeriv = cos(ribCoord);
          N = normalize(N + vec3(ribDeriv * 0.24, 0.0, ribDeriv * 0.08) * ribFade);
          albedo *= mix(1.0, mix(0.88, 1.10, ribWave * 0.5 + 0.5), ribFade) * mix(0.88, 1.08, weather);
          metallic = 0.48;
          float closeRough = mix(0.28, 0.48, weather * 0.65 + (1.0 - (ribWave * 0.5 + 0.5)) * 0.22);
          roughness = mix(0.54, closeRough, ribFade);
        } else {
          // Overlapping terracotta clay roof tile courses
          float tileRow = fract(vWorldPos.y * 2.8 + (vWorldPos.x + vWorldPos.z) * 0.85);
          float tileCol = sin((vWorldPos.x - vWorldPos.z) * 6.5);
          N = normalize(N + vec3(tileCol * 0.14, (tileRow - 0.5) * 0.20, 0.0) * ribFade);
          albedo *= mix(0.84, 1.12, mix(0.5, tileRow, ribFade) * 0.6 + weather * 0.4);
          metallic = 0.04;
          roughness = mix(0.66, 0.82, weather);
        }
        debugNoiseVis = weather;
      } else if (matId == 7) {
        // WOOD TRUNKS & LUSH TROPICAL FOLIAGE: Fibrous bark + sun-dappled organic canopy variation
        float isBark = step(vCol.g, vCol.r);
        if (isBark > 0.5) {
          N = perturbTriplanarNormal(uTexWoodNH, vWorldPos, geoN, 0.72, 1.05, V, 0.0, heightVal);
          albedo *= mix(0.76, 1.14, packMed.r * 0.55 + heightVal * 0.45);
          roughness = mix(0.95, 0.82, heightVal);
        } else {
          N = perturbTriplanarNormal(uTexOrganicNH, vWorldPos, geoN, 0.48, 0.78, V, 0.0, heightVal);
          float leafVar = packMed.r * 0.50 + macroFBM * 0.35 + packFine.g * 0.15;
          float crownSun = smoothstep(-0.30, 0.85, geoN.y);
          // Natural Kalimantan rainforest canopy: deep cool-shadowed inner leaves + rich olive-emerald sunlit crowns
          vec3 shadeLeaf = sRGBToLinear(vec3(0.06, 0.13, 0.06));
          vec3 midLeaf   = albedo * vec3(0.62, 0.72, 0.58);
          vec3 sunLeaf   = sRGBToLinear(vec3(0.22, 0.33, 0.13));
          albedo = mix(shadeLeaf, midLeaf, smoothstep(0.10, 0.65, crownSun * 0.6 + leafVar * 0.4));
          albedo = mix(albedo, sunLeaf, smoothstep(0.45, 0.92, crownSun * 0.55 + leafVar * 0.45) * 0.65);
          roughness = mix(0.88, 0.48, crownSun * heightVal);
        }
        debugNoiseVis = packMed.r;
      } else if (matId == 8) {
        // SOLAR PANELS: Photovoltaic cell grid + crisp glossy glass sheen
        float cellX = smoothstep(0.90, 0.98, abs(sin(vWorldPos.x * 3.2)));
        float cellZ = smoothstep(0.90, 0.98, abs(sin(vWorldPos.z * 3.2)));
        float gridLine = max(cellX, cellZ);
        albedo = mix(albedo, sRGBToLinear(vec3(0.55, 0.68, 0.88)), gridLine * 0.42);
        metallic = 0.50;
        roughness = mix(0.16, 0.34, macroFBM * 0.35 + gridLine * 0.5);
        debugNoiseVis = gridLine;
      } else if (matId == 9) {
        roughness = 0.22;
        metallic = 0.08;
        debugNoiseVis = 0.5;
      } else if (matId == 10) {
        // VEHICLE WINDOWS (Reflective glass by day, warm HDR emissive at night)
        roughness = 0.14;
        metallic = 0.35;
        emissive = sRGBToLinear(vec3(1.0, 0.78, 0.38)) * (uNightFactor * 2.25);
      } else if (matId == 11) {
        // VEHICLES, SAFETY BEACONS & PAINTED METAL
        roughness = 0.22;
        metallic = 0.42;
        float isOrangeBeacon = step(0.85, vCol.r) * step(vCol.b, 0.15) * step(0.35, vCol.g);
        emissive = sRGBToLinear(vec3(1.0, 0.48, 0.08)) * (isOrangeBeacon * (0.55 + uNightFactor * 2.10));
      } else if (matId == 12) {
        // SPORTS COURT & ROAD MARKINGS (Micro-grit acrylic texture)
        N = perturbTriplanarNormal(uTexOrganicNH, vWorldPos, geoN, 0.48, 0.44, V, 0.0, heightVal);
        albedo *= mix(0.93, 1.06, packMed.r);
        roughness = mix(0.84, 0.68, heightVal);
      } else if (matId == 13) {
        // FLOODLIGHTS / STREETLIGHTS / HEADLIGHTS / BRANDED HDR LOGOS (Starbucks & Richeese)
        roughness = 0.18;
        emissive = albedo * (1.75 + uNightFactor * 2.55);
      }

      // ---------------------------------------------------------------------
      // Phase 1 Diagnostic Inspection Views (Normal / Roughness / Noise / Graybox)
      // ---------------------------------------------------------------------
      if (uRenderMode > 2.5 && uRenderMode < 3.5) {
        gl_FragColor = vec4(N * 0.5 + 0.5, 1.0);
        return;
      }
      if (uRenderMode > 3.5 && uRenderMode < 4.5) {
        gl_FragColor = vec4(vec3(roughness), 1.0);
        return;
      }
      if (uRenderMode > 4.5) {
        gl_FragColor = vec4(vec3(debugNoiseVis, heightVal, packMed.b), 1.0);
        return;
      }

      if (uRenderMode > 0.5 && uRenderMode < 1.5) {
        float lum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
        albedo = mix(vec3(0.26, 0.28, 0.32), vec3(0.64, 0.67, 0.72), clamp(lum * 1.3, 0.0, 1.0));
        metallic = 0.0;
        roughness = 0.86;
        if (geoN.y > 0.75 && vWorldPos.y < 3.5) {
          vec2 g10 = abs(fract(vWorldPos.xz / 10.0 - 0.5) - 0.5) / 0.04;
          float line10 = 1.0 - clamp(min(g10.x, g10.y), 0.0, 1.0);
          vec2 g50 = abs(fract(vWorldPos.xz / 50.0 - 0.5) - 0.5) / 0.015;
          float line50 = 1.0 - clamp(min(g50.x, g50.y), 0.0, 1.0);
          albedo = mix(albedo, vec3(0.10, 0.25, 0.48), line10 * 0.40);
          albedo = mix(albedo, vec3(0.85, 0.26, 0.04), line50 * 0.70);
        }
      }

      // ---------------------------------------------------------------------
      // Cinematic Linear PBR Lighting + Soft Shadows + Subsurface Scattering
      // ---------------------------------------------------------------------
      vec3 H = normalize(L + V);
      float NdotL = max(dot(N, L), 0.0);
      float NdotV = max(dot(N, V), 0.001);
      float NdotH = max(dot(N, H), 0.0);
      float HdotV = max(dot(H, V), 0.0);

      float shadowVis = sampleShadowSoft(vWorldPos, geoN, L);
      float directShadow = mix(1.0 - uShadowStrength, 1.0, shadowVis);

      vec3 F0 = mix(vec3(0.04), albedo, metallic);
      float D = distGGX(NdotH, roughness);
      float G = geomSmith(NdotV, NdotL, roughness);
      vec3  F = fresnelSchlick(HdotV, F0);

      vec3 specular = (D * G * F) / max(4.0 * NdotV * NdotL, 0.001);
      vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);

      // Punchy cinematic sunlight vs cool sky shadow fill
      vec3 sunLin = sRGBToLinear(uSunCol) * (2.95 - uNightFactor * 2.05);
      vec3 direct = (kD * albedo / PI + specular) * sunLin * NdotL * directShadow;

      vec3 sssLin = vec3(0.0);
      if (uRenderMode < 0.5) {
        if (matId == 7 && step(vCol.g, vCol.r) < 0.5) {
          vec3 leafTint = sRGBToLinear(vec3(0.32, 0.50, 0.12));
          sssLin = computeSSS(N, V, L, sunLin, leafTint, 0.45, 0.78, 0.28, shadowVis);
        } else if (matId == 0) {
          vec3 grassTint = sRGBToLinear(vec3(0.24, 0.40, 0.12));
          sssLin = computeSSS(N, V, L, sunLin, grassTint, 0.22, 0.24, 0.12, shadowVis);
        }
      }

      float hemi = N.y * 0.5 + 0.5;
      vec3 skyLin = sRGBToLinear(uSkyCol);
      vec3 gndLin = sRGBToLinear(uGroundCol);
      vec3 ambientLight = mix(gndLin, skyLin, hemi) * (0.44 - uNightFactor * 0.16);
      vec3 envSpec = F * skyLin * (1.0 - roughness) * (0.55 - uNightFactor * 0.28) * mix(0.38, 1.0, shadowVis);

      // Grounded architectural & micro-crevice Ambient Occlusion
      float ao = mix(0.76, 1.0, clamp((vWorldPos.y + 0.15) / 2.4, 0.0, 1.0));
      if (geoN.y > 0.88 && vWorldPos.y < 0.45) ao = 1.0;
      ao *= mix(0.84, 1.0, heightVal);

      vec3 causticsLin = vec3(0.0);
      if (vWorldPos.y < uWaterLevel - 0.01 && uRenderMode < 0.5) {
        float inPondZone = step(pondDist, 32.0);
        if (inPondZone > 0.5) {
          float subDepth = max(0.0, uWaterLevel - vWorldPos.y);
          vec2 caustXZ = vWorldPos.xz + L.xz * (subDepth / max(L.y, 0.28));
          vec2 uvC1 = caustXZ * 0.145 + vec2( uTime * 0.038,  uTime * 0.026);
          vec2 uvC2 = caustXZ * 0.185 + vec2(-uTime * 0.032,  uTime * 0.041);
          float c1 = texture2D(uTexNoisePack, uvC1).b;
          float c2 = texture2D(uTexNoisePack, uvC2).b;
          float web = pow(clamp(1.0 - min(c1, c2) * 1.18, 0.0, 1.0), 3.4);
          float shimmer = pow(clamp(1.0 - (c1 + c2) * 0.62, 0.0, 1.0), 2.6) * 0.38;
          float depthAtten = smoothstep(0.03, 0.24, subDepth) * exp(-subDepth * 0.78);
          float sunAtten = NdotL * smoothstep(0.08, 0.45, L.y) * (1.0 - uNightFactor * 0.85) * shadowVis;
          causticsLin = sunLin * vec3(0.82, 1.04, 1.06) * (web + shimmer) * depthAtten * sunAtten * ao * 0.78;
        }
      }

      vec3 colorLin = (direct + albedo * ambientLight + envSpec) * ao + sssLin + causticsLin + emissive;
      colorLin = applyHeightFog(colorLin, vWorldPos, uCamPos, L, uFogCol, uSunCol);

      if (uOutputLinear > 0.5) {
        gl_FragColor = vec4(max(colorLin, vec3(0.0)) * uHDRScale, 1.0);
      } else {
        gl_FragColor = vec4(linearToSRGB(colorLin), 1.0);
      }
    }
  `;

  global.BIBSurfaceShaders = {
    VERTEX_SHADER,
    FRAGMENT_SHADER,
  };
})(typeof window !== 'undefined' ? window : globalThis);
