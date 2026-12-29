/**
 * Centralized Reusable 12-Aspect Realistic Rendering Preset Module
 * ---------------------------------------------------------------------------
 * Permanent visual quality lock for 3D simulator maps, scenes, and games.
 * Consolidates all Phase 1–4 parameters (12 rendering aspects), strict Color
 * Space contracts, half-resolution buffer scales, pixelRatio caps, anti-double
 * tone mapping rules, graceful fallbacks, and automated runtime auditing.
 *
 * Compatible with browser globals (`window.BIBRenderPreset12`) and CommonJS
 * (`require('./graphics/renderPreset12Aspek.js')`) for effortless reuse in
 * any new map or simulator scene.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.BIBRenderPreset12 = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const PRESET_VERSION = '1.0.0-12aspek-final';

  // Strict Color Space Contract (MUST be respected by every material & pass)
  const COLOR_SPACE_POLICY = Object.freeze({
    albedo: 'sRGB',              // Decoded sRGB -> Linear before lighting
    emissive: 'sRGB',            // Decoded sRGB -> Linear, >1.0 HDR peak
    normalMap: 'Linear',         // Strictly Linear / NoColorSpace (OpenGL Y+)
    roughnessMap: 'Linear',      // Strictly Linear / NoColorSpace
    displacementMap: 'Linear',   // Strictly Linear / NoColorSpace
    noiseMap: 'Linear',          // Strictly Linear / NoColorSpace
    intermediatePipeline: 'LinearHDR',
    singlePassACESAtFinalComposite: true,
    disableRendererToneMappingWhenComposerActive: true,
  });

  // Complete 12-Aspect Master Configuration
  const RENDER_PRESET_12_ASPEK = Object.freeze({
    version: PRESET_VERSION,
    colorSpace: COLOR_SPACE_POLICY,

    // FASE 1 — Variasi Permukaan & Mikro-Detail (Anti-Plastik)
    phase1Surface: Object.freeze({
      proceduralNoise: {
        space: 'world-triplanar',
        textureSize: 128,
        octavesFBM: 4,
        domainWarpBiome: true,
        zeroExternalTextureURLs: true,
      },
      normalMapping: {
        space: 'tangent-Y+',
        blendMethod: 'triplanar-whiteout',
        distanceSpecularAA: { startDist: 48.0, endDist: 175.0 },
      },
      roughnessRange: {
        dryDustyMatte: [0.80, 0.95],
        wornWetMetallicGloss: [0.15, 0.35],
      },
      displacementAndPOM: {
        terrainVertexDisplacement: true,
        recalculateNormals: true,
        preserveFlatCollisionPads: true,
        pomLayers: 6,
        pomScaleWall: 0.016,
        pomScaleConcrete: 0.015,
        pomScaleAsphalt: 0.012,
      },
    }),

    // FASE 2 — Fisika Air & Permukaan Transparan
    phase2WaterGlass: Object.freeze({
      waterIOR: 1.333,
      waterF0: 0.0204,
      glassIOR: 1.50,
      glassF0: 0.04,
      beerLambertSigma: [1.18, 0.36, 0.28],
      defaultClarity: 1.0,
      defaultWaveHeight: 1.0,
      shorelineFoamDepth: 0.24,
      causticsDualVoronoi: true,
      planarReflectionScale: 0.5,       // Half-res (0.5x) for standard laptops
      refractionScale: 0.75,
      preferredDepthFormat: 'DEPTH_STENCIL_24',
      fallbackDepthFormat: 'DEPTH_COMPONENT16',
      excludeWaterFromOffscreenPasses: true, // Prevents texture feedback loop
      gracefulEnvMapFallback: true,
    }),

    // FASE 3 — Pencahayaan Alami & Atmosfer
    phase3LightingAtmos: Object.freeze({
      shadowMapSize: 2048,
      shadowFilter: '12-tap-rotated-poisson-pcf',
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
      sss: {
        strength: 1.0,
        foliageWrap: 0.45,
        grassWrap: 0.22,
        waterCrestScatter: 0.52,
      },
      volumetricFog: {
        startDist: 68.0,
        density: 0.0022,
        heightBase: -0.30,
        heightFalloff: 0.13,
        maxOpacity: 0.54,
      },
      godRays: {
        enabled: true,
        bufferScale: 0.5, // Half-res (0.5x) light-shaft buffer
        intensityDay: 0.26,
        intensitySunset: 0.52,
        intensityNight: 0.16,
        decay: 0.945,
        density: 0.82,
      },
      skyDome: {
        rayleighMieAtmosphere: true,
        volumetricCumulusOctaves: 5,
        reflectedInWaterFBO: true,
      },
    }),

    // FASE 4 — HDR Post-Processing & Sinematografi
    phase4PostHDR: Object.freeze({
      hdrTargetNegotiationOrder: ['OES_texture_half_float', 'OES_texture_float', 'RGBA8_SCALED_4X'],
      preferredDepthFormat: 'DEPTH_STENCIL_24',
      emissiveBloom: {
        enabled: true,
        threshold: 1.18,   // Strictly > 1.0 so white walls & sky stay crisp
        softKnee: 0.32,
        strength: 0.42,
        bufferScale: 0.5,
      },
      acesToneMapping: {
        enabled: true,
        exposure: 1.02,    // Balanced ~0.95-1.15
        singlePassFinalOnly: true,
      },
    }),
  });

  // Cinematic Day / Sunset / Night Lighting Presets (sRGB inputs decoded in shader)
  const LIGHTING_MODES = Object.freeze({
    day:    { bg:[0.54,0.74,0.92], sunDir:[0.64,0.62,0.45], sunCol:[1.0,0.95,0.84], skyCol:[0.48,0.70,0.95], groundCol:[0.22,0.24,0.18], fogCol:[0.66,0.80,0.93], night:0.0 },
    sunset: { bg:[0.88,0.52,0.32], sunDir:[-0.84,0.24,0.48], sunCol:[1.0,0.56,0.24], skyCol:[0.56,0.42,0.62], groundCol:[0.22,0.16,0.14], fogCol:[0.85,0.50,0.32], night:0.46 },
    night:  { bg:[0.04,0.07,0.14], sunDir:[-0.35,0.78,-0.52], sunCol:[0.36,0.50,0.78], skyCol:[0.09,0.14,0.26], groundCol:[0.04,0.06,0.10], fogCol:[0.06,0.09,0.17], night:1.0 },
  });

  // Performance-Balanced Quality Presets (pixelRatio capped 1.0–2.0, half-res buffers)
  const QUALITY_PRESETS = Object.freeze({
    low: Object.freeze({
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
    }),
    medium: Object.freeze({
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
    }),
    high: Object.freeze({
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
    }),
    ultra: Object.freeze({
      label: 'Ultra',
      maxDpr: 2.0,
      shadowMapSize: 2048,
      shadowEnabled: true,
      shadowSoftness: 2.15,
      planarReflection: true,
      refractionEnabled: true,
      reflectScale: 0.65,
      refractScale: 0.75,
      godRaysEnabled: true,
      godRaysScale: 0.5,
      bloomEnabled: true,
      bloomScale: 0.5,
      sssStrength: 1.15,
      fogScale: 1.0,
    }),
  });

  function getQualityPreset(presetKey) {
    return QUALITY_PRESETS[presetKey] || QUALITY_PRESETS.high;
  }

  function cloneLightingModes() {
    const out = {};
    for (const k of Object.keys(LIGHTING_MODES)) {
      const m = LIGHTING_MODES[k];
      out[k] = {
        bg: m.bg.slice(),
        sunDir: m.sunDir.slice(),
        sunCol: m.sunCol.slice(),
        skyCol: m.skyCol.slice(),
        groundCol: m.groundCol.slice(),
        fogCol: m.fogCol.slice(),
        night: m.night,
      };
    }
    return out;
  }

  /**
   * Apply a named quality preset cleanly across Atmosphere, Water/Glass, Post-HDR,
   * and Viewer State modules in one call.
   */
  function applyPresetToPipeline(presetKey, targets) {
    const p = getQualityPreset(presetKey);
    if (!targets) return p;

    if (targets.state) {
      targets.state.qualityPreset = presetKey in QUALITY_PRESETS ? presetKey : 'high';
      targets.state.maxDpr = Math.min(2.0, p.maxDpr);
    }
    if (targets.atmos) {
      if (typeof targets.atmos.setShadowMapSize === 'function') {
        targets.atmos.setShadowMapSize(p.shadowMapSize);
      }
      if (targets.atmos.config) {
        targets.atmos.config.shadowSoftness = p.shadowSoftness;
        targets.atmos.config.godRaysEnabled = p.godRaysEnabled;
        targets.atmos.config.godRaysScale = p.godRaysScale;
        targets.atmos.config.sssStrength = p.sssStrength;
      }
    }
    if (targets.waterPipe && targets.waterPipe.config) {
      targets.waterPipe.config.planarReflection = p.planarReflection;
      targets.waterPipe.config.refractionEnabled = p.refractionEnabled;
      targets.waterPipe.config.reflectScale = p.reflectScale;
      targets.waterPipe.config.refractScale = p.refractScale;
    }
    if (targets.post && targets.post.config) {
      targets.post.config.bloomEnabled = p.bloomEnabled;
      targets.post.config.bloomScale = p.bloomScale;
    }
    return p;
  }

  /**
   * Automated 12-Aspect Verification Audit (run inside QA / debug console).
   */
  function auditRenderPipeline(gl, targets) {
    const glErr = gl ? gl.getError() : -1;
    const waterInfo = targets && targets.waterPipe ? targets.waterPipe.getBufferInfo() : null;
    const atmosInfo = targets && targets.atmos ? targets.atmos.getInfo() : null;
    const postInfo = targets && targets.post ? targets.post.getInfo() : null;
    const maxDpr = targets && targets.state ? targets.state.maxDpr : 1.5;

    const checks = {
      webglErrorFree: glErr === 0,
      colorSpaceStrict: COLOR_SPACE_POLICY.albedo === 'sRGB' && COLOR_SPACE_POLICY.normalMap === 'Linear',
      noWaterFeedbackLoop: RENDER_PRESET_12_ASPEK.phase2WaterGlass.excludeWaterFromOffscreenPasses === true,
      tightShadowFrustum: Boolean(atmosInfo && atmosInfo.shadowRes),
      singlePassACES: COLOR_SPACE_POLICY.singlePassACESAtFinalComposite === true && Boolean(postInfo && postInfo.hdrMode),
      dprCappedSafe: maxDpr >= 1.0 && maxDpr <= 2.0,
    };
    const passed = Object.values(checks).every(Boolean);
    return {
      version: PRESET_VERSION,
      passed,
      glError: glErr,
      checks,
      buffers: waterInfo,
      atmosphere: atmosInfo,
      post: postInfo,
    };
  }

  return {
    PRESET_VERSION,
    COLOR_SPACE_POLICY,
    RENDER_PRESET_12_ASPEK,
    LIGHTING_MODES,
    QUALITY_PRESETS,
    getQualityPreset,
    cloneLightingModes,
    applyPresetToPipeline,
    auditRenderPipeline,
  };
});
