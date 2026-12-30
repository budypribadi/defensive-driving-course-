/**
 * ============================================================================
 * DOUBLE CABIN GAMEPLAY KIT (Plug-and-Play Module for Any Three.js Map)
 * ============================================================================
 * Upgraded with Apple Design Fluid Interfaces & Automotive Spring Physics:
 * - Translucent Frosted Glass HUD (backdrop-filter blur + specular top edge,
 *   instant pointer-down press feedback, reduced-motion/transparency/contrast)
 * - 2nd-order Spring-Damped Follow Camera (independent X/Y/Z springs for pos
 *   & look target, velocity handoff, seamless mode switching)
 * - Dynamic Double Cabin Suspension (body roll, brake/accel pitch, heave)
 * - Steering Wheel Grab Offset + Rubber-Banding + Interruptible Spring Return
 * ============================================================================
 */
(function (global) {
  'use strict';

  const STYLE_ID = 'dcgk-hud-styles';
  const ROOT_ID = 'dcgk-hud-root';

  // --------------------------------------------------------------------------
  // Apple Design Fluid Motion Primitives (Damping + Response Spring & Rubberband)
  // --------------------------------------------------------------------------
  function stepSpring(val, vel, target, damping, response, dt) {
    const omega = (2 * Math.PI) / Math.max(0.06, response);
    const subSteps = 2;
    const h = dt / subSteps;
    let x = val;
    let v = vel;
    for (let i = 0; i < subSteps; i++) {
      const accel = omega * omega * (target - x) - 2 * damping * omega * v;
      v += accel * h;
      x += v * h;
    }
    return [x, v];
  }

  function rubberband(overshoot, dimension, constant = 0.55) {
    return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
  }

  function prefersReducedMotion() {
    return typeof global.matchMedia === 'function' && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  const HUD_CSS = `
    #${ROOT_ID} {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 9990;
      font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', 'Segoe UI', Roboto, sans-serif;
      font-optical-sizing: auto;
      -webkit-font-smoothing: antialiased;
      color: rgba(248, 250, 252, 0.96);
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
      --glass-bg: rgba(18, 24, 34, 0.52);
      --glass-bg-heavy: rgba(14, 20, 30, 0.72);
      --glass-border: rgba(255, 255, 255, 0.16);
      --glass-top: rgba(255, 255, 255, 0.30);
      --glass-shadow: 0 8px 24px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.15);
      --accent-blue: #0a84ff;
      --accent-teal: #30d158;
      --accent-amber: #ffd60a;
      --accent-red: #ff453a;
    }
    #${ROOT_ID} * { box-sizing: border-box; }

    #${ROOT_ID} .dcgk-hit-flash {
      position: fixed; inset: 0; pointer-events: none;
      box-shadow: inset 0 0 96px 24px rgba(255, 69, 58, 0.72);
      background: rgba(255, 69, 58, 0.12);
      opacity: 0; transition: opacity 200ms ease-out; z-index: 9991;
    }
    #${ROOT_ID} .dcgk-hit-flash.active { opacity: 1; }

    #${ROOT_ID} .dcgk-toast {
      position: fixed; top: 72px; left: 50%;
      transform: translateX(-50%) translateY(-8px) scale(0.96);
      background: var(--glass-bg-heavy);
      border: 1px solid var(--glass-border);
      border-top-color: var(--glass-top);
      backdrop-filter: blur(24px) saturate(190%);
      -webkit-backdrop-filter: blur(24px) saturate(190%);
      border-radius: 999px; padding: 8px 18px; font-size: 13px; font-weight: 600;
      letter-spacing: 0.005em;
      color: rgba(248, 250, 252, 0.96); opacity: 0; pointer-events: none;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.16);
      transition: opacity 200ms ease, transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
      z-index: 9995; white-space: nowrap;
    }
    #${ROOT_ID} .dcgk-toast.show { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
    #${ROOT_ID} .dcgk-toast.danger { border-color: rgba(255, 69, 58, 0.55); color: #ffd4d1; }
    #${ROOT_ID} .dcgk-toast.success { border-color: rgba(48, 209, 88, 0.55); color: #d1fae5; }

    #${ROOT_ID} .dcgk-interactive { pointer-events: auto; }

    /* Translucent Frosted Glass Circular Controls */
    #${ROOT_ID} .dcgk-circle-btn {
      width: 46px; height: 46px; border-radius: 50%;
      background: var(--glass-bg);
      border: 1px solid var(--glass-border);
      border-top-color: var(--glass-top);
      backdrop-filter: blur(22px) saturate(180%);
      -webkit-backdrop-filter: blur(22px) saturate(180%);
      box-shadow: var(--glass-shadow);
      color: #fff; font-size: 17px;
      display: flex; align-items: center; justify-content: center;
      cursor: pointer;
      transition: transform 100ms ease-out, background 150ms ease, border-color 150ms ease;
    }
    #${ROOT_ID} .dcgk-circle-btn:hover { background: var(--glass-bg-heavy); border-color: rgba(255, 255, 255, 0.28); }
    #${ROOT_ID} .dcgk-circle-btn:active { transform: scale(0.93); }

    #${ROOT_ID} .dcgk-top-left {
      position: fixed; top: 14px; left: 14px; display: flex; gap: 10px;
    }
    #${ROOT_ID} .dcgk-speed-col {
      position: fixed; left: 16px; top: 50%; transform: translateY(-68%);
      display: flex; flex-direction: column; gap: 8px;
      padding: 6px; border-radius: 999px;
      background: rgba(16, 22, 32, 0.40);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-top-color: rgba(255, 255, 255, 0.22);
      backdrop-filter: blur(20px) saturate(180%);
      -webkit-backdrop-filter: blur(20px) saturate(180%);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
    }
    #${ROOT_ID} .dcgk-speed-btn {
      width: 40px; height: 40px; border-radius: 50%;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid transparent;
      color: rgba(226, 232, 240, 0.8);
      font-size: 13px; font-weight: 700; font-variant-numeric: tabular-nums;
      cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      transition: transform 100ms ease-out, background 150ms ease, color 150ms ease, box-shadow 150ms ease;
    }
    #${ROOT_ID} .dcgk-speed-btn:hover { background: rgba(255, 255, 255, 0.14); color: #fff; }
    #${ROOT_ID} .dcgk-speed-btn:active { transform: scale(0.92); }
    #${ROOT_ID} .dcgk-speed-btn.active {
      background: rgba(10, 132, 255, 0.88);
      border-color: rgba(255, 255, 255, 0.35);
      color: #ffffff;
      box-shadow: 0 4px 14px rgba(10, 132, 255, 0.45);
    }

    /* Dynamic Island-style Mission & Telemetry Pill */
    #${ROOT_ID} .dcgk-mission-strip {
      position: fixed; top: 14px; left: 50%; transform: translateX(-50%);
      background: var(--glass-bg);
      border: 1px solid var(--glass-border);
      border-top-color: var(--glass-top);
      backdrop-filter: blur(24px) saturate(190%);
      -webkit-backdrop-filter: blur(24px) saturate(190%);
      border-radius: 999px; padding: 8px 18px; display: flex; align-items: center;
      gap: 12px; font-size: 12.5px; font-weight: 600; white-space: nowrap;
      letter-spacing: 0.005em;
      box-shadow: var(--glass-shadow);
    }
    #${ROOT_ID} .dcgk-dot {
      width: 8px; height: 8px; border-radius: 50%; background: var(--accent-teal);
      box-shadow: 0 0 10px rgba(48, 209, 88, 0.8); flex-shrink: 0;
    }
    #${ROOT_ID} .dcgk-sep { color: rgba(255, 255, 255, 0.22); }
    #${ROOT_ID} #dcgk-time { font-variant-numeric: tabular-nums; color: rgba(226, 232, 240, 0.88); }
    #${ROOT_ID} .dcgk-speed-read {
      color: #60a5fa; font-weight: 700; font-variant-numeric: tabular-nums;
      min-width: 60px; text-align: right;
    }

    #${ROOT_ID} .dcgk-top-right {
      position: fixed; top: 14px; right: 14px; display: flex; align-items: flex-start; gap: 10px;
    }
    #${ROOT_ID} .dcgk-hit-box {
      min-width: 118px; height: 46px; padding: 0 16px;
      background: var(--glass-bg);
      border: 1px solid var(--glass-border);
      border-top-color: var(--glass-top);
      backdrop-filter: blur(22px) saturate(180%);
      -webkit-backdrop-filter: blur(22px) saturate(180%);
      border-radius: 999px;
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      font-size: 13px; font-weight: 600; color: rgba(226, 232, 240, 0.85);
      box-shadow: var(--glass-shadow);
      transition: background 180ms ease, border-color 180ms ease, box-shadow 180ms ease;
    }
    #${ROOT_ID} .dcgk-hit-val {
      color: var(--accent-amber); font-size: 15px; font-weight: 800;
      font-variant-numeric: tabular-nums; letter-spacing: -0.01em;
    }
    #${ROOT_ID} .dcgk-hit-box.danger {
      background: rgba(68, 18, 22, 0.68);
      border-color: rgba(255, 69, 58, 0.55);
      box-shadow: 0 8px 24px rgba(255, 69, 58, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.14);
    }
    #${ROOT_ID} .dcgk-hit-box.danger .dcgk-hit-val { color: #ff6961; }
    #${ROOT_ID} .dcgk-right-stack { display: flex; flex-direction: column; gap: 10px; }

    /* Frosted Glass Gear Selector */
    #${ROOT_ID} .dcgk-gear-box {
      position: fixed; right: 16px; top: 46%; transform: translateY(-50%);
      width: 66px; height: 124px; border-radius: 20px;
      background: var(--glass-bg);
      border: 1px solid var(--glass-border);
      border-top-color: var(--glass-top);
      backdrop-filter: blur(24px) saturate(190%);
      -webkit-backdrop-filter: blur(24px) saturate(190%);
      box-shadow: var(--glass-shadow);
      display: flex; align-items: center; justify-content: space-between;
      padding: 12px 11px; cursor: pointer;
      transition: transform 100ms ease-out, background 150ms ease, border-color 150ms ease;
    }
    #${ROOT_ID} .dcgk-gear-box:hover { background: var(--glass-bg-heavy); }
    #${ROOT_ID} .dcgk-gear-box:active { transform: translateY(-50%) scale(0.95); }
    #${ROOT_ID} .dcgk-gear-labels {
      display: flex; flex-direction: column; justify-content: space-between;
      height: 100%; padding: 6px 0; font-size: 15px; font-weight: 800;
      color: rgba(203, 213, 225, 0.45);
    }
    #${ROOT_ID} .dcgk-gear-labels span { transition: color 180ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1); }
    #${ROOT_ID} .dcgk-gear-labels .active-d { color: #38bdf8; transform: scale(1.12); text-shadow: 0 0 10px rgba(56, 189, 248, 0.55); }
    #${ROOT_ID} .dcgk-gear-labels .active-r { color: #ff6961; transform: scale(1.12); text-shadow: 0 0 10px rgba(255, 69, 58, 0.55); }
    #${ROOT_ID} .dcgk-gear-slot {
      position: relative; width: 20px; height: 100%;
      background: rgba(0, 0, 0, 0.38);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 999px;
    }
    #${ROOT_ID} .dcgk-gear-knob {
      position: absolute; left: -5px; top: 5px; width: 28px; height: 34px; border-radius: 10px;
      background: linear-gradient(180deg, rgba(255, 255, 255, 0.34), rgba(255, 255, 255, 0.14));
      border: 1px solid rgba(255, 255, 255, 0.42);
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
      transition: top 260ms cubic-bezier(0.22, 1.18, 0.36, 1), border-color 180ms ease, background 180ms ease;
    }
    #${ROOT_ID} .dcgk-gear-box.reverse .dcgk-gear-knob {
      top: 59px;
      background: linear-gradient(180deg, rgba(255, 69, 58, 0.72), rgba(220, 38, 38, 0.48));
      border-color: rgba(255, 160, 154, 0.75);
    }

    /* Steering Wheel with Subtle Glass Backdrop Halo */
    #${ROOT_ID} .dcgk-wheel-wrap {
      position: fixed; left: 18px; bottom: 16px; width: 156px; height: 156px;
      border-radius: 50%;
      background: rgba(16, 22, 32, 0.28);
      border: 1px solid rgba(255, 255, 255, 0.14);
      backdrop-filter: blur(14px) saturate(160%);
      -webkit-backdrop-filter: blur(14px) saturate(160%);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.18);
      padding: 6px;
      cursor: grab; touch-action: none;
      transition: border-color 150ms ease, box-shadow 150ms ease;
    }
    #${ROOT_ID} .dcgk-wheel-wrap.grabbing {
      cursor: grabbing;
      border-color: rgba(56, 189, 248, 0.55);
      box-shadow: 0 14px 36px rgba(10, 132, 255, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.28);
    }
    #${ROOT_ID} .dcgk-wheel-wrap svg {
      width: 100%; height: 100%;
      filter: drop-shadow(0 6px 14px rgba(0, 0, 0, 0.45));
      will-change: transform;
    }

    /* Frosted Glass Pedals */
    #${ROOT_ID} .dcgk-pedals {
      position: fixed; right: 18px; bottom: 16px; display: flex; align-items: flex-end; gap: 14px;
    }
    #${ROOT_ID} .dcgk-pedal {
      border: 1px solid var(--glass-border);
      border-top-color: var(--glass-top);
      background: var(--glass-bg);
      backdrop-filter: blur(20px) saturate(180%);
      -webkit-backdrop-filter: blur(20px) saturate(180%);
      border-radius: 18px;
      padding: 6px; cursor: pointer;
      box-shadow: var(--glass-shadow);
      transition: transform 90ms ease-out, background 120ms ease, border-color 120ms ease;
      touch-action: none;
    }
    #${ROOT_ID} .dcgk-pedal:active, #${ROOT_ID} .dcgk-pedal.pressed {
      transform: scale(0.94) translateY(3px);
      background: var(--glass-bg-heavy);
      border-color: rgba(255, 255, 255, 0.34);
    }
    #${ROOT_ID} .dcgk-pedal-brake.pressed { border-color: rgba(255, 69, 58, 0.65); }
    #${ROOT_ID} .dcgk-pedal-gas.pressed { border-color: rgba(48, 209, 88, 0.65); }
    #${ROOT_ID} .dcgk-pedal-brake { width: 64px; height: 84px; }
    #${ROOT_ID} .dcgk-pedal-gas { width: 78px; height: 132px; }

    /* Bottom Level Pill */
    #${ROOT_ID} .dcgk-level-pill {
      position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%);
      background: var(--glass-bg);
      border: 1px solid var(--glass-border);
      border-top-color: var(--glass-top);
      backdrop-filter: blur(22px) saturate(180%);
      -webkit-backdrop-filter: blur(22px) saturate(180%);
      border-radius: 999px;
      padding: 8px 20px; font-size: 13.5px; font-weight: 700; color: rgba(248, 250, 252, 0.96);
      display: flex; align-items: center; gap: 10px;
      box-shadow: var(--glass-shadow);
    }
    #${ROOT_ID} .dcgk-lvl-num { color: var(--accent-teal); font-variant-numeric: tabular-nums; }
    #${ROOT_ID} .dcgk-lvl-sub {
      font-size: 12px; font-weight: 500; color: rgba(203, 213, 225, 0.78);
      border-left: 1px solid rgba(255, 255, 255, 0.18); padding-left: 10px;
    }

    /* Result Modal Sheet (Dim Scrim + Heavy Glass Surface) */
    #${ROOT_ID} .dcgk-modal {
      position: fixed; inset: 0; background: rgba(6, 10, 18, 0.48);
      backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
      display: flex; align-items: center; justify-content: center;
      z-index: 9998; padding: 16px; pointer-events: auto;
    }
    #${ROOT_ID} .dcgk-modal.hidden { display: none; }
    #${ROOT_ID} .dcgk-card {
      width: 100%; max-width: 420px;
      background: rgba(18, 25, 36, 0.78);
      border: 1px solid var(--glass-border);
      border-top-color: var(--glass-top);
      backdrop-filter: blur(30px) saturate(190%);
      -webkit-backdrop-filter: blur(30px) saturate(190%);
      border-radius: 24px;
      padding: 26px 24px; text-align: center;
      box-shadow: 0 28px 64px rgba(0, 0, 0, 0.58), inset 0 1px 0 rgba(255, 255, 255, 0.18);
    }
    #${ROOT_ID} .dcgk-badge {
      display: inline-block; padding: 4px 12px; border-radius: 999px;
      font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
      background: rgba(10, 132, 255, 0.18); color: #60a5fa;
      border: 1px solid rgba(10, 132, 255, 0.35); margin-bottom: 10px;
    }
    #${ROOT_ID} .dcgk-badge.success { background: rgba(48, 209, 88, 0.18); color: #4ade80; border-color: rgba(48, 209, 88, 0.4); }
    #${ROOT_ID} .dcgk-badge.danger { background: rgba(255, 69, 58, 0.18); color: #ff6961; border-color: rgba(255, 69, 58, 0.4); }
    #${ROOT_ID} .dcgk-title { font-size: 22px; font-weight: 700; letter-spacing: -0.02em; margin: 0 0 8px; }
    #${ROOT_ID} .dcgk-desc { font-size: 13.5px; line-height: 1.52; color: rgba(203, 213, 225, 0.86); margin: 0 0 20px; }
    #${ROOT_ID} .dcgk-btn-primary {
      padding: 11px 24px; border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.22);
      background: var(--accent-blue); color: #fff;
      font-size: 14px; font-weight: 600; cursor: pointer;
      box-shadow: 0 6px 18px rgba(10, 132, 255, 0.38);
      transition: transform 100ms ease-out, filter 150ms ease;
    }
    #${ROOT_ID} .dcgk-btn-primary:hover { filter: brightness(1.08); }
    #${ROOT_ID} .dcgk-btn-primary:active { transform: scale(0.96); }
    #${ROOT_ID} .dcgk-btn-sec {
      padding: 11px 18px; border-radius: 999px; border: 1px solid var(--glass-border);
      background: rgba(255, 255, 255, 0.08); color: #e2e8f0;
      font-size: 14px; font-weight: 600; cursor: pointer;
      transition: transform 100ms ease-out, background 150ms ease;
    }
    #${ROOT_ID} .dcgk-btn-sec:active { transform: scale(0.96); }
    #${ROOT_ID} .dcgk-actions { display: flex; gap: 10px; justify-content: center; }

    @media (max-width: 680px) {
      #${ROOT_ID} .dcgk-wheel-wrap { width: 126px; height: 126px; left: 10px; bottom: 10px; }
      #${ROOT_ID} .dcgk-pedal-brake { width: 54px; height: 70px; border-radius: 14px; }
      #${ROOT_ID} .dcgk-pedal-gas { width: 66px; height: 108px; border-radius: 14px; }
      #${ROOT_ID} .dcgk-gear-box { width: 58px; height: 108px; right: 10px; border-radius: 16px; }
      #${ROOT_ID} .dcgk-gear-box.reverse .dcgk-gear-knob { top: 47px; }
      #${ROOT_ID} .dcgk-lvl-sub { display: none; }
    }

    /* Apple Accessibility Signals */
    @media (prefers-reduced-motion: reduce) {
      #${ROOT_ID} .dcgk-toast,
      #${ROOT_ID} .dcgk-circle-btn,
      #${ROOT_ID} .dcgk-speed-btn,
      #${ROOT_ID} .dcgk-gear-box,
      #${ROOT_ID} .dcgk-gear-knob,
      #${ROOT_ID} .dcgk-pedal {
        transition: opacity 180ms ease, background 180ms ease !important;
      }
      #${ROOT_ID} .dcgk-toast { transform: translateX(-50%) !important; }
    }
    @media (prefers-reduced-transparency: reduce) {
      #${ROOT_ID} .dcgk-toast,
      #${ROOT_ID} .dcgk-circle-btn,
      #${ROOT_ID} .dcgk-speed-col,
      #${ROOT_ID} .dcgk-mission-strip,
      #${ROOT_ID} .dcgk-hit-box,
      #${ROOT_ID} .dcgk-gear-box,
      #${ROOT_ID} .dcgk-wheel-wrap,
      #${ROOT_ID} .dcgk-pedal,
      #${ROOT_ID} .dcgk-level-pill,
      #${ROOT_ID} .dcgk-card,
      #${ROOT_ID} .dcgk-modal {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        background: #141c28 !important;
      }
      #${ROOT_ID} .dcgk-modal { background: rgba(8, 12, 20, 0.85) !important; }
    }
    @media (prefers-contrast: more) {
      #${ROOT_ID} .dcgk-circle-btn,
      #${ROOT_ID} .dcgk-mission-strip,
      #${ROOT_ID} .dcgk-hit-box,
      #${ROOT_ID} .dcgk-gear-box,
      #${ROOT_ID} .dcgk-pedal,
      #${ROOT_ID} .dcgk-level-pill,
      #${ROOT_ID} .dcgk-card {
        background: #0f1520 !important;
        border-color: rgba(255, 255, 255, 0.72) !important;
      }
    }
  `;

  function createSoundFX() {
    let ctx = null, muted = false, osc = null, gain = null, lastBeep = 0;
    function init() {
      if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 54;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 210;
      gain = ctx.createGain();
      gain.gain.value = 0;
      osc.connect(filter); filter.connect(gain); gain.connect(ctx.destination);
      osc.start();
    }
    function playTone(freq, dur, type = 'sine', vol = 0.1) {
      if (!ctx || muted) return;
      const now = ctx.currentTime;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(now); o.stop(now + dur);
    }
    return {
      init,
      toggleMute() {
        muted = !muted;
        if (gain && ctx) gain.gain.setTargetAtTime(muted ? 0 : 0.035, ctx.currentTime, 0.05);
        return muted;
      },
      updateEngine(speedAbs, reversing, active) {
        if (!ctx || !osc || !gain) return;
        const now = ctx.currentTime;
        if (muted || !active) { gain.gain.setTargetAtTime(0, now, 0.08); return; }
        osc.frequency.setTargetAtTime(48 + Math.min(speedAbs * 4.6, 115), now, 0.06);
        gain.gain.setTargetAtTime(0.03 + Math.min(speedAbs * 0.002, 0.04), now, 0.08);
        if (reversing && now - lastBeep > 0.65) {
          lastBeep = now;
          playTone(1040, 0.14, 'square', 0.045);
        }
      },
      playHit() { playTone(120, 0.24, 'triangle', 0.24); },
      playCheckpoint() { playTone(587.3, 0.12, 'sine', 0.11); setTimeout(() => playTone(880, 0.22, 'sine', 0.11), 90); },
      playWin() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => playTone(f, 0.22, 'triangle', 0.11), i * 110)); },
      playFail() { [300, 240, 180].forEach((f, i) => setTimeout(() => playTone(f, 0.2, 'sawtooth', 0.08), i * 130)); }
    };
  }

  function buildWhiteDoubleCabin(THREE) {
    const truck = new THREE.Group();
    // Separate suspended chassis group so body roll, brake/accel pitch, and heave animate independently of grounded wheels
    const chassis = new THREE.Group();
    truck.add(chassis);

    const wheels = [];
    const whitePaint = new THREE.MeshPhysicalMaterial({ color: 0xf4f7fb, roughness: 0.24, metalness: 0.12, clearcoat: 0.85, clearcoatRoughness: 0.12 });
    const darkTrim = new THREE.MeshStandardMaterial({ color: 0x1b2129, roughness: 0.72, metalness: 0.18 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.14, metalness: 0.92 });
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0b1422, roughness: 0.06, metalness: 0.15, clearcoat: 1.0 });
    const bedLinerMat = new THREE.MeshStandardMaterial({ color: 0x14181f, roughness: 0.88 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0x6b4700, emissiveIntensity: 0.45, roughness: 0.32 });

    const addBox = (w, h, d, mat, x, y, z, shadow = true) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      if (shadow) { m.castShadow = true; m.receiveShadow = true; }
      chassis.add(m);
      return m;
    };

    addBox(1.92, 0.32, 4.75, darkTrim, 0, 0.52, 0);
    addBox(1.96, 0.64, 1.48, whitePaint, 0, 0.98, -1.62);
    addBox(1.98, 0.66, 1.88, whitePaint, 0, 1.0, -0.02);
    addBox(0.03, 0.08, 4.45, stripeMat, -1.0, 0.92, 0.05, false);
    addBox(0.03, 0.08, 4.45, stripeMat, 1.0, 0.92, 0.05, false);
    addBox(1.82, 0.62, 1.72, whitePaint, 0, 1.62, 0.04);

    const ws = addBox(1.68, 0.52, 0.08, glassMat, 0, 1.58, -0.82, false);
    ws.rotation.x = 0.24;
    addBox(1.62, 0.44, 0.06, glassMat, 0, 1.6, 0.9, false);
    [-0.92, 0.92].forEach(sx => {
      addBox(0.04, 0.42, 0.66, glassMat, sx, 1.6, -0.34, false);
      addBox(0.04, 0.42, 0.66, glassMat, sx, 1.6, 0.44, false);
    });
    [-1.08, 1.08].forEach(mx => addBox(0.22, 0.16, 0.12, whitePaint, mx, 1.38, -0.68, false));

    addBox(1.74, 0.14, 1.48, bedLinerMat, 0, 0.78, 1.64, false);
    addBox(0.14, 0.62, 1.54, whitePaint, -0.92, 1.02, 1.64);
    addBox(0.14, 0.62, 1.54, whitePaint, 0.92, 1.02, 1.64);
    addBox(1.96, 0.62, 0.14, whitePaint, 0, 1.02, 2.38);

    const rollTop = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.68, 10), darkTrim);
    rollTop.rotation.z = Math.PI / 2; rollTop.position.set(0, 1.92, 1.02); chassis.add(rollTop);
    [-0.82, 0.82].forEach(rx => {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.72, 10), darkTrim);
      p.position.set(rx, 1.56, 1.02); chassis.add(p);
    });

    const beaconMat = new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0xff9500, emissiveIntensity: 2.5, roughness: 0.15 });
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.11, 0.16, 12), beaconMat);
    beacon.position.set(0, 2.06, 0.05); chassis.add(beacon);

    addBox(1.26, 0.34, 0.08, darkTrim, 0, 0.96, -2.37, false);
    addBox(2.02, 0.26, 0.22, darkTrim, 0, 0.62, -2.38, false);
    addBox(2.02, 0.24, 0.2, chromeMat, 0, 0.62, 2.46, false);

    const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xdbeafe, emissiveIntensity: 2.2 });
    [-0.76, 0.76].forEach(hx => addBox(0.32, 0.18, 0.08, hlMat, hx, 1.0, -2.37, false));

    const brakeMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: 0xdc2626, emissiveIntensity: 1.2 });
    const revMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, emissive: 0xffffff, emissiveIntensity: 0 });
    [-0.84, 0.84].forEach(tx => {
      addBox(0.18, 0.34, 0.08, brakeMat, tx, 1.04, 2.45, false);
      addBox(0.14, 0.1, 0.08, revMat, tx, 0.82, 2.45, false);
    });

    const tireMat = new THREE.MeshStandardMaterial({ color: 0x16191e, roughness: 0.92 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xdce4ee, roughness: 0.22, metalness: 0.85 });
    const makeWheel = () => {
      const g = new THREE.Group();
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.32, 18), tireMat);
      t.rotation.z = Math.PI / 2; t.castShadow = true; g.add(t);
      const r = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.34, 12), rimMat);
      r.rotation.z = Math.PI / 2; g.add(r);
      wheels.push(g);
      return g;
    };

    const fl = new THREE.Group(); fl.position.set(-0.98, 0.42, -1.45); fl.add(makeWheel()); truck.add(fl);
    const fr = new THREE.Group(); fr.position.set(0.98, 0.42, -1.45); fr.add(makeWheel()); truck.add(fr);
    const rl = makeWheel(); rl.position.set(-0.98, 0.42, 1.48); truck.add(rl);
    const rr = makeWheel(); rr.position.set(0.98, 0.42, 1.48); truck.add(rr);

    const arrow = new THREE.Group();
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 0.65, 8),
      new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 1.5 })
    );
    cone.rotation.x = -Math.PI / 2;
    arrow.add(cone); arrow.position.set(0, 2.85, 0); truck.add(arrow);

    return { truck, chassis, fl, fr, wheels, brakeMat, revMat, beacon, arrow };
  }

  function injectHUD(opts) {
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = HUD_CSS;
      document.head.appendChild(style);
    }
    const existing = document.getElementById(ROOT_ID);
    if (existing) existing.remove();

    const root = document.createElement('div');
    root.id = ROOT_ID;
    root.innerHTML = `
      <div class="dcgk-hit-flash" id="dcgk-flash"></div>
      <div class="dcgk-toast" id="dcgk-toast"></div>
      <div class="dcgk-top-left">
        <button id="dcgk-cam" class="dcgk-circle-btn dcgk-interactive" title="Ganti Kamera (C)">📷</button>
        <button id="dcgk-snd" class="dcgk-circle-btn dcgk-interactive" title="Suara On/Off">🔊</button>
      </div>
      <div class="dcgk-mission-strip">
        <span class="dcgk-dot" id="dcgk-dot"></span>
        <span id="dcgk-mission">Menuju Tujuan</span>
        <span class="dcgk-sep">|</span>
        <span id="dcgk-time">00:00</span>
        <span class="dcgk-sep">|</span>
        <span class="dcgk-speed-read" id="dcgk-spd">0 km/h</span>
      </div>
      <div class="dcgk-speed-col">
        <button class="dcgk-speed-btn dcgk-interactive active" data-spd="1">1x</button>
        <button class="dcgk-speed-btn dcgk-interactive" data-spd="2">2x</button>
        <button class="dcgk-speed-btn dcgk-interactive" data-spd="3">3x</button>
      </div>
      <div class="dcgk-top-right">
        <div class="dcgk-hit-box" id="dcgk-hit-box">
          <span>Hit</span>
          <span class="dcgk-hit-val" id="dcgk-hit-val">0 / ${opts.maxHits}</span>
        </div>
        <div class="dcgk-right-stack">
          <button id="dcgk-pause" class="dcgk-circle-btn dcgk-interactive" title="Jeda (P)">❚❚</button>
          <button id="dcgk-restart" class="dcgk-circle-btn dcgk-interactive" title="Ulangi">↻</button>
        </div>
      </div>
      <div id="dcgk-gear" class="dcgk-gear-box dcgk-interactive" title="Ganti Gigi D/R (Shift)">
        <div class="dcgk-gear-labels">
          <span id="dcgk-gd" class="active-d">D</span>
          <span id="dcgk-gr">R</span>
        </div>
        <div class="dcgk-gear-slot"><div class="dcgk-gear-knob"></div></div>
      </div>
      <div id="dcgk-wheel" class="dcgk-wheel-wrap dcgk-interactive">
        <svg id="dcgk-wheel-svg" viewBox="0 0 200 200">
          <circle cx="100" cy="100" r="82" fill="none" stroke="rgba(18,22,28,0.88)" stroke-width="19"/>
          <circle cx="100" cy="100" r="91" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="1.5"/>
          <circle cx="100" cy="100" r="73" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
          <rect x="96" y="10" width="8" height="16" rx="3" fill="#38bdf8"/>
          <path d="M26 94 L74 90 L74 116 L30 110 Z" fill="rgba(148,163,184,0.68)"/>
          <path d="M174 94 L126 90 L126 116 L170 110 Z" fill="rgba(148,163,184,0.68)"/>
          <path d="M87 122 L113 122 L109 174 L91 174 Z" fill="rgba(148,163,184,0.68)"/>
          <circle cx="100" cy="104" r="30" fill="rgba(24,32,44,0.92)" stroke="rgba(255,255,255,0.32)" stroke-width="2.5"/>
          <circle cx="100" cy="104" r="11" fill="rgba(241,245,249,0.85)"/>
        </svg>
      </div>
      <div class="dcgk-pedals">
        <button id="dcgk-brake" class="dcgk-pedal dcgk-pedal-brake dcgk-interactive" title="Rem (Spasi/S)">
          <svg viewBox="0 0 80 104" width="100%" height="100%">
            <rect x="6" y="6" width="68" height="92" rx="12" fill="rgba(15,23,36,0.55)" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
            <g stroke="rgba(241,245,249,0.82)" stroke-width="3.5" stroke-linecap="round">
              <line x1="20" y1="36" x2="36" y2="26"/><line x1="60" y1="36" x2="44" y2="26"/>
              <line x1="20" y1="56" x2="36" y2="46"/><line x1="60" y1="56" x2="44" y2="46"/>
              <line x1="20" y1="76" x2="36" y2="66"/><line x1="60" y1="76" x2="44" y2="66"/>
            </g>
          </svg>
        </button>
        <button id="dcgk-gas" class="dcgk-pedal dcgk-pedal-gas dcgk-interactive" title="Gas (W/Panah Atas)">
          <svg viewBox="0 0 96 164" width="100%" height="100%">
            <rect x="6" y="6" width="84" height="152" rx="14" fill="rgba(15,23,36,0.55)" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
            <g stroke="rgba(241,245,249,0.82)" stroke-width="4" stroke-linecap="round">
              <line x1="22" y1="42" x2="42" y2="28"/><line x1="74" y1="42" x2="54" y2="28"/>
              <line x1="22" y1="72" x2="42" y2="58"/><line x1="74" y1="72" x2="54" y2="58"/>
              <line x1="22" y1="102" x2="42" y2="88"/><line x1="74" y1="102" x2="54" y2="88"/>
              <line x1="22" y1="132" x2="42" y2="118"/><line x1="74" y1="132" x2="54" y2="118"/>
            </g>
          </svg>
        </button>
      </div>
      <div class="dcgk-level-pill">
        <span>Level # <span class="dcgk-lvl-num">${opts.levelNumber}</span></span>
        <span class="dcgk-lvl-sub">${opts.levelName}</span>
      </div>
      <div id="dcgk-modal-result" class="dcgk-modal hidden">
        <div class="dcgk-card">
          <span id="dcgk-res-badge" class="dcgk-badge success">Misi Selesai</span>
          <h2 id="dcgk-res-title" class="dcgk-title">Zero Incident!</h2>
          <p id="dcgk-res-desc" class="dcgk-desc"></p>
          <div class="dcgk-actions">
            <button id="dcgk-res-retry" class="dcgk-btn-primary">Ulangi Misi</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(root);
    return root;
  }

  /**
   * Mounts the Double Cabin Gameplay Kit onto any existing Three.js scene.
   */
  function mount(config) {
    const THREE = config.THREE || global.THREE;
    if (!THREE) throw new Error('DoubleCabinGameplay: Three.js harus dimuat terlebih dahulu.');

    const opts = {
      scene: config.scene,
      camera: config.camera,
      spawn: config.spawn || { x: 0, y: 0, z: 0, yaw: 0 },
      checkpoints: config.checkpoints || [],
      exitGate: config.exitGate || null,
      colliderMeshes: config.colliderMeshes || [],
      obstacleBoxes: config.obstacleBoxes || [],
      getGroundHeight: config.getGroundHeight || (() => (config.spawn ? config.spawn.y || 0 : 0)),
      maxHits: config.maxHits != null ? config.maxHits : 3,
      levelNumber: config.levelNumber || 1,
      levelName: config.levelName || 'Area Operasional',
      onFinish: config.onFinish || null
    };

    const sound = createSoundFX();
    const rig = buildWhiteDoubleCabin(THREE);
    opts.scene.add(rig.truck);

    // Precompute AABB colliders from any Three.js meshes passed by the map
    const boxes = opts.obstacleBoxes.slice();
    const tmpBox = new THREE.Box3();
    const tmpCenter = new THREE.Vector3();
    const tmpSize = new THREE.Vector3();
    opts.colliderMeshes.forEach(mesh => {
      if (!mesh) return;
      mesh.updateWorldMatrix(true, true);
      tmpBox.setFromObject(mesh);
      tmpBox.getCenter(tmpCenter);
      tmpBox.getSize(tmpSize);
      if (tmpSize.x > 0.05 && tmpSize.z > 0.05) {
        boxes.push({ x: tmpCenter.x, z: tmpCenter.z, halfW: tmpSize.x / 2, halfL: tmpSize.z / 2 });
      }
    });

    // Optional checkpoint visual rings
    const cpRings = opts.checkpoints.map((cp, idx) => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(2.4, 3.0, 28),
        new THREE.MeshBasicMaterial({ color: idx === 0 ? 0x22c55e : 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: idx === 0 ? 0.85 : 0.3 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(cp.x, opts.getGroundHeight(cp.x, cp.z) + 0.18, cp.z);
      opts.scene.add(ring);
      return ring;
    });

    injectHUD(opts);

    const el = id => document.getElementById(id);
    const SPEED_LIMITS = { 1: 9.5, 2: 15.5, 3: 22.0 };
    const CAM_NAMES = ['Kamera Belakang', 'Kamera Kap Mesin', 'Kamera Atas'];

    const st = {
      status: 'playing',
      gear: 'D',
      speedMode: 1,
      cameraMode: 0,
      hits: 0,
      hitCooldown: 0,
      elapsed: 0,
      nextCp: 0,
      x: opts.spawn.x,
      z: opts.spawn.z,
      yaw: opts.spawn.yaw || 0,
      speed: 0,
      prevSpeed: 0,
      steerInput: 0,
      steerVisual: 0,
      steerVel: 0,
      wheelDeg: 0,
      gas: false,
      brake: false,
      kLeft: false,
      kRight: false,
      dragging: false
    };

    // Steering grab-offset & velocity history for Apple-style 1:1 tracking + velocity handoff
    const steerGesture = {
      startX: 0,
      startSteer: 0,
      history: [] // [{ steer, t }]
    };

    // Double Cabin 2nd-order suspension spring state (pitch, body roll, vertical heave)
    const susp = {
      pitch: 0, pitchVel: 0,
      roll: 0,  rollVel: 0,
      heave: 0, heaveVel: 0
    };

    // Independent X/Y/Z 2nd-order camera springs (position + look target)
    const camSpring = {
      initialized: false,
      px: 0, py: 0, pz: 0,
      vx: 0, vy: 0, vz: 0,
      lx: 0, ly: 0, lz: 0,
      lvx: 0, lvy: 0, lvz: 0
    };

    let toastTimer = null;
    function toast(msg, cls = '') {
      const t = el('dcgk-toast');
      t.textContent = msg;
      t.className = 'dcgk-toast show ' + cls;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { t.className = 'dcgk-toast'; }, 2200);
    }

    function syncUI() {
      el('dcgk-hit-val').textContent = `${st.hits} / ${opts.maxHits}`;
      el('dcgk-hit-box').classList.toggle('danger', st.hits > 0);
      el('dcgk-gear').classList.toggle('reverse', st.gear === 'R');
      el('dcgk-gd').className = st.gear === 'D' ? 'active-d' : '';
      el('dcgk-gr').className = st.gear === 'R' ? 'active-r' : '';
      rig.revMat.emissiveIntensity = st.gear === 'R' ? 2.2 : 0;

      if (st.nextCp < opts.checkpoints.length) {
        el('dcgk-mission').textContent = `Pos ${st.nextCp}/${opts.checkpoints.length} • ${opts.checkpoints[st.nextCp].label || 'Pos Pantau'}`;
      } else if (opts.exitGate) {
        el('dcgk-mission').textContent = 'Menuju Gerbang Keluar';
      } else {
        el('dcgk-mission').textContent = 'Patroli Area Aktif';
      }

      cpRings.forEach((r, i) => {
        r.visible = i >= st.nextCp;
        if (i === st.nextCp) { r.material.color.setHex(0x22c55e); r.material.opacity = 0.85; }
      });
    }

    function computeDesiredCamera(desiredOut, lookOut) {
      const sin = Math.sin(st.yaw), cos = Math.cos(st.yaw);
      const gy = rig.truck.position.y;
      const spdNorm = Math.min(1, Math.abs(st.speed) / 18.0);
      if (st.cameraMode === 0) {
        // Dynamic chase camera: subtle speed pullback & corner look-ahead
        const distBack = 9.4 + spdNorm * 1.1;
        const heightUp = 4.75 + spdNorm * 0.25;
        const latAhead = -st.steerInput * Math.min(1.1, Math.abs(st.speed) * 0.08);
        desiredOut.set(st.x + sin * distBack, gy + heightUp, st.z + cos * distBack);
        lookOut.set(
          st.x - sin * (6.2 + spdNorm * 1.4) + cos * latAhead,
          gy + 1.42,
          st.z - cos * (6.2 + spdNorm * 1.4) - sin * latAhead
        );
      } else if (st.cameraMode === 1) {
        // Hood / Bonnet camera: mounted ahead of roof beacon, inherits subtle chassis pitch/heave
        const pitchShift = susp.pitch * 3.2;
        desiredOut.set(st.x - sin * 1.15, gy + 1.86 + susp.heave * 0.8, st.z - cos * 1.15);
        lookOut.set(st.x - sin * 18.0, gy + 1.25 - pitchShift, st.z - cos * 18.0);
      } else {
        // Elevated top-down tactical camera
        desiredOut.set(st.x + sin * 3.5, gy + 22.0, st.z + cos * 3.5);
        lookOut.set(st.x - sin * 2.4, gy + 0.5, st.z - cos * 2.4);
      }
    }

    function snapCameraToDesired() {
      const d = new THREE.Vector3();
      const l = new THREE.Vector3();
      computeDesiredCamera(d, l);
      camSpring.px = d.x; camSpring.py = d.y; camSpring.pz = d.z;
      camSpring.vx = 0;   camSpring.vy = 0;   camSpring.vz = 0;
      camSpring.lx = l.x; camSpring.ly = l.y; camSpring.lz = l.z;
      camSpring.lvx = 0;  camSpring.lvy = 0;  camSpring.lvz = 0;
      camSpring.initialized = true;
      opts.camera.position.set(d.x, d.y, d.z);
      opts.camera.lookAt(l);
    }

    function reset() {
      st.status = 'playing';
      st.gear = 'D';
      st.hits = 0;
      st.hitCooldown = 0;
      st.elapsed = 0;
      st.nextCp = 0;
      st.x = opts.spawn.x;
      st.z = opts.spawn.z;
      st.yaw = opts.spawn.yaw || 0;
      st.speed = 0;
      st.prevSpeed = 0;
      st.steerInput = 0;
      st.steerVisual = 0;
      st.steerVel = 0;
      st.wheelDeg = 0;
      st.gas = false;
      st.brake = false;
      susp.pitch = susp.pitchVel = 0;
      susp.roll = susp.rollVel = 0;
      susp.heave = susp.heaveVel = 0;
      rig.chassis.rotation.set(0, 0, 0);
      rig.chassis.position.set(0, 0, 0);
      el('dcgk-modal-result').classList.add('hidden');
      syncUI();
      rig.truck.position.set(st.x, opts.getGroundHeight(st.x, st.z) + 0.04, st.z);
      rig.truck.rotation.y = st.yaw;
      snapCameraToDesired();
    }

    function finish(won) {
      st.status = won ? 'won' : 'failed';
      st.gas = false; st.brake = false;
      sound.updateEngine(0, false, false);
      if (won) sound.playWin(); else sound.playFail();

      const badge = el('dcgk-res-badge');
      badge.className = 'dcgk-badge ' + (won ? 'success' : 'danger');
      badge.textContent = won ? (st.hits === 0 ? 'Zero Incident • Sempurna' : 'Misi Selesai') : 'Misi Gagal';
      el('dcgk-res-title').textContent = won ? (st.hits === 0 ? 'Operasi Aman (0 Hit)!' : `Tiba dengan ${st.hits} Hit`) : 'Batas Tabrakan Terlampaui';
      el('dcgk-res-desc').textContent = won
        ? `Unit Double Cabin tiba di Gerbang Keluar dalam ${el('dcgk-time').textContent} dengan total ${st.hits} tabrakan.`
        : `Unit mencapai batas ${opts.maxHits} tabrakan. Klik Ulangi untuk mencoba lagi.`;
      el('dcgk-modal-result').classList.remove('hidden');
      if (typeof opts.onFinish === 'function') opts.onFinish({ won, hits: st.hits, elapsed: st.elapsed });
    }

    // Bind UI & Keyboard Events (instant pointer-down feedback)
    const bindPedal = (id, key) => {
      const btn = el(id);
      const down = e => { e.preventDefault(); sound.init(); if (st.status === 'playing') { st[key] = true; btn.classList.add('pressed'); } };
      const up = e => { e.preventDefault(); st[key] = false; btn.classList.remove('pressed'); };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointerleave', up);
      btn.addEventListener('pointercancel', up);
    };
    bindPedal('dcgk-gas', 'gas');
    bindPedal('dcgk-brake', 'brake');

    // Steering Wheel: 1:1 Grab-Offset Tracking + Rubber-Banding + Interruptible Spring Return
    const wheelEl = el('dcgk-wheel');
    wheelEl.addEventListener('pointerdown', e => {
      e.preventDefault(); sound.init();
      if (st.status !== 'playing') return;
      st.dragging = true;
      wheelEl.classList.add('grabbing');
      wheelEl.setPointerCapture(e.pointerId);
      // Respect exact grab offset from current presentation value (zero jump!)
      steerGesture.startX = e.clientX;
      steerGesture.startSteer = st.steerInput;
      st.steerVel = 0;
      steerGesture.history = [{ steer: st.steerInput, t: performance.now() }];
    });
    wheelEl.addEventListener('pointermove', e => {
      if (!st.dragging || st.status !== 'playing') return;
      const r = wheelEl.getBoundingClientRect();
      const span = Math.max(48, r.width * 0.48);
      const raw = steerGesture.startSteer + (e.clientX - steerGesture.startX) / span;
      // Soft rubber-banding past physical steering lock [-1, 1]
      if (raw > 1) {
        st.steerInput = 1;
        st.steerVisual = 1 + rubberband(raw - 1, 0.35, 0.55);
      } else if (raw < -1) {
        st.steerInput = -1;
        st.steerVisual = -1 + rubberband(raw + 1, 0.35, 0.55);
      } else {
        st.steerInput = raw;
        st.steerVisual = raw;
      }
      const now = performance.now();
      steerGesture.history.push({ steer: st.steerInput, t: now });
      if (steerGesture.history.length > 6) steerGesture.history.shift();
    });
    const relWheel = () => {
      if (!st.dragging) return;
      st.dragging = false;
      wheelEl.classList.remove('grabbing');
      // Velocity handoff from gesture into steering return spring
      const hist = steerGesture.history;
      if (hist.length >= 2) {
        const first = hist[0];
        const last = hist[hist.length - 1];
        const dtMs = Math.max(16, last.t - first.t);
        const vel = ((last.steer - first.steer) / dtMs) * 1000;
        st.steerVel = Math.max(-6, Math.min(6, vel));
      }
    };
    wheelEl.addEventListener('pointerup', relWheel);
    wheelEl.addEventListener('pointercancel', relWheel);

    el('dcgk-gear').addEventListener('click', () => {
      sound.init();
      if (st.status !== 'playing') return;
      st.gear = st.gear === 'D' ? 'R' : 'D';
      syncUI();
      toast(st.gear === 'D' ? 'Gigi D • Maju' : 'Gigi R • Mundur');
    });

    document.querySelectorAll(`#${ROOT_ID} .dcgk-speed-btn`).forEach(btn => {
      btn.addEventListener('click', () => {
        sound.init();
        st.speedMode = Number(btn.dataset.spd);
        document.querySelectorAll(`#${ROOT_ID} .dcgk-speed-btn`).forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        toast(`Mode Kecepatan ${st.speedMode}x`);
      });
    });

    el('dcgk-cam').addEventListener('click', () => {
      st.cameraMode = (st.cameraMode + 1) % 3;
      toast(CAM_NAMES[st.cameraMode]);
    });
    el('dcgk-snd').addEventListener('click', () => {
      sound.init();
      const m = sound.toggleMute();
      el('dcgk-snd').textContent = m ? '🔇' : '🔊';
    });
    el('dcgk-pause').addEventListener('click', () => {
      st.status = st.status === 'playing' ? 'paused' : 'playing';
      toast(st.status === 'paused' ? 'Permainan Dijeda' : 'Dilanjutkan');
    });
    el('dcgk-restart').addEventListener('click', () => { sound.init(); reset(); toast('Unit direset ke titik awal'); });
    el('dcgk-res-retry').addEventListener('click', () => { sound.init(); reset(); });

    global.addEventListener('keydown', e => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'p') { st.status = st.status === 'playing' ? 'paused' : 'playing'; return; }
      if (st.status !== 'playing') return;
      sound.init();
      if (k === 'w' || e.key === 'ArrowUp') { st.gas = true; el('dcgk-gas').classList.add('pressed'); }
      if (k === 's' || e.key === 'ArrowDown' || e.code === 'Space') { st.brake = true; el('dcgk-brake').classList.add('pressed'); }
      if (k === 'a' || e.key === 'ArrowLeft') st.kLeft = true;
      if (k === 'd' || e.key === 'ArrowRight') st.kRight = true;
      if (e.key === 'Shift' || k === 'r') { st.gear = st.gear === 'D' ? 'R' : 'D'; syncUI(); }
      if (k === 'c') { st.cameraMode = (st.cameraMode + 1) % 3; toast(CAM_NAMES[st.cameraMode]); }
    });
    global.addEventListener('keyup', e => {
      const k = e.key.toLowerCase();
      if (k === 'w' || e.key === 'ArrowUp') { st.gas = false; el('dcgk-gas').classList.remove('pressed'); }
      if (k === 's' || e.key === 'ArrowDown' || e.code === 'Space') { st.brake = false; el('dcgk-brake').classList.remove('pressed'); }
      if (k === 'a' || e.key === 'ArrowLeft') st.kLeft = false;
      if (k === 'd' || e.key === 'ArrowRight') st.kRight = false;
    });

    reset();

    function checkHit() {
      const cos = Math.cos(st.yaw), sin = Math.sin(st.yaw);
      const pts = [[-0.95, -2.25], [0.95, -2.25], [-0.95, 0], [0.95, 0], [-0.95, 2.3], [0.95, 2.3]];
      for (let i = 0; i < boxes.length; i++) {
        const ob = boxes[i];
        for (let j = 0; j < pts.length; j++) {
          const wx = st.x + pts[j][0] * cos + pts[j][1] * sin;
          const wz = st.z - pts[j][0] * sin + pts[j][1] * cos;
          if (Math.abs(wx - ob.x) <= ob.halfW + 0.14 && Math.abs(wz - ob.z) <= ob.halfL + 0.14) return ob;
        }
      }
      return null;
    }

    function update(dt) {
      const step = Math.min(0.05, dt || 0.016);
      const reducedMotion = prefersReducedMotion();
      rig.beacon.rotation.y += step * 7;

      if (st.status === 'playing') {
        st.elapsed += step;
        const m = Math.floor(st.elapsed / 60), s = Math.floor(st.elapsed % 60);
        el('dcgk-time').textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        if (st.hitCooldown > 0) st.hitCooldown -= step;

        // Interruptible steering spring (tracks 1:1 during drag, springs back to 0 on release)
        if (!st.dragging) {
          if (st.kLeft && !st.kRight) {
            [st.steerInput, st.steerVel] = stepSpring(st.steerInput, st.steerVel, -1, 0.95, 0.24, step);
          } else if (st.kRight && !st.kLeft) {
            [st.steerInput, st.steerVel] = stepSpring(st.steerInput, st.steerVel, 1, 0.95, 0.24, step);
          } else {
            [st.steerInput, st.steerVel] = stepSpring(st.steerInput, st.steerVel, 0, 0.90, 0.30, step);
            if (Math.abs(st.steerInput) < 0.002 && Math.abs(st.steerVel) < 0.01) {
              st.steerInput = 0; st.steerVel = 0;
            }
          }
          st.steerInput = Math.max(-1, Math.min(1, st.steerInput));
          st.steerVisual = st.steerInput;
        }
        st.wheelDeg = st.steerVisual * 135;
        el('dcgk-wheel-svg').style.transform = `rotate(${st.wheelDeg.toFixed(2)}deg)`;

        st.prevSpeed = st.speed;
        const maxSpd = SPEED_LIMITS[st.speedMode];
        if (st.gas) {
          const dir = st.gear === 'D' ? 1 : -1;
          const lim = st.gear === 'D' ? maxSpd : maxSpd * 0.55;
          st.speed += dir * (9.5 + st.speedMode * 2.5) * step;
          if (dir > 0 && st.speed > lim) st.speed = lim;
          if (dir < 0 && st.speed < -lim) st.speed = -lim;
        } else {
          st.speed = Math.abs(st.speed) < 0.12 ? 0 : st.speed - Math.sign(st.speed) * 4.2 * step;
        }
        if (st.brake) {
          st.speed = Math.abs(st.speed) < 0.3 ? 0 : st.speed - Math.sign(st.speed) * 22 * step;
        }
        rig.brakeMat.emissiveIntensity = st.brake ? 3.2 : 1.1;

        const steerRad = -st.steerInput * 0.52;
        rig.fl.rotation.y = steerRad;
        rig.fr.rotation.y = steerRad;
        if (Math.abs(st.speed) > 0.05) {
          st.yaw += (st.speed / 2.95) * Math.tan(steerRad) * step;
        }

        const px = st.x, pz = st.z;
        st.x -= Math.sin(st.yaw) * st.speed * step;
        st.z -= Math.cos(st.yaw) * st.speed * step;
        rig.wheels.forEach(w => { w.rotation.x -= (st.speed * step) / 0.42; });

        const ob = checkHit();
        if (ob) {
          const impactSpeed = Math.abs(st.speed);
          st.x = px; st.z = pz;
          const dx = st.x - ob.x, dz = st.z - ob.z, len = Math.hypot(dx, dz) || 1;
          st.x += (dx / len) * 0.45; st.z += (dz / len) * 0.45;
          st.speed *= -0.25;

          // Physical suspension jolt & camera velocity impulse on impact
          const jolt = Math.min(1.0, 0.35 + impactSpeed * 0.08);
          susp.heaveVel -= 0.75 * jolt;
          susp.pitchVel += (st.prevSpeed >= 0 ? 0.65 : -0.65) * jolt;
          if (!reducedMotion) {
            camSpring.vx += (dx / len) * 4.2 * jolt;
            camSpring.vy += 1.6 * jolt;
            camSpring.vz += (dz / len) * 4.2 * jolt;
          }

          if (st.hitCooldown <= 0) {
            st.hits += 1; st.hitCooldown = 1.25;
            syncUI(); sound.playHit();
            el('dcgk-flash').classList.add('active');
            setTimeout(() => el('dcgk-flash').classList.remove('active'), 220);
            toast(`Tabrakan! (Hit ${st.hits}/${opts.maxHits})`, 'danger');
            if (st.hits >= opts.maxHits) finish(false);
          }
        }

        // Dynamic Double Cabin Suspension: Pitch (brake/accel), Body Roll (cornering), & Road Heave
        const accelLong = (st.speed - st.prevSpeed) / step;
        const lateralG = (st.speed * st.speed * Math.tan(steerRad)) / 22.0;
        const motionScale = reducedMotion ? 0.35 : 1.0;

        // Forward nose-dip (+X) on braking, subtle rear-squat (-X) on acceleration
        const targetPitch = Math.max(-0.055, Math.min(0.075, -accelLong * 0.0028)) * motionScale;
        // Outward body roll (+Z/-Z) proportional to lateral cornering force
        const targetRoll = Math.max(-0.085, Math.min(0.085, -lateralG * 0.022)) * motionScale;
        // Subtle road texture micro-heave proportional to speed
        const roadRipple = Math.min(1, Math.abs(st.speed) / 10) * Math.sin(st.elapsed * 14.5) * 0.012 * motionScale;

        [susp.pitch, susp.pitchVel] = stepSpring(susp.pitch, susp.pitchVel, targetPitch, 0.72, 0.36, step);
        [susp.roll,  susp.rollVel]  = stepSpring(susp.roll,  susp.rollVel,  targetRoll,  0.70, 0.40, step);
        [susp.heave, susp.heaveVel] = stepSpring(susp.heave, susp.heaveVel, roadRipple,  0.66, 0.28, step);

        rig.chassis.rotation.x = susp.pitch;
        rig.chassis.rotation.z = susp.roll;
        rig.chassis.position.y = Math.max(-0.09, Math.min(0.09, susp.heave));

        const groundY = opts.getGroundHeight(st.x, st.z);
        rig.truck.position.set(st.x, groundY + 0.04, st.z);
        rig.truck.rotation.y = st.yaw;
        el('dcgk-spd').textContent = `${Math.round(Math.abs(st.speed) * 2.4)} km/h`;
        sound.updateEngine(Math.abs(st.speed), st.gear === 'R' && st.speed < -0.1, true);

        // Checkpoints & Exit Gate
        let target = null;
        if (st.nextCp < opts.checkpoints.length) {
          target = opts.checkpoints[st.nextCp];
          if (Math.hypot(st.x - target.x, st.z - target.z) < (target.radius || 4.8)) {
            st.nextCp += 1;
            sound.playCheckpoint();
            toast(`Melewati ${target.label || 'Pos Pantau'}`, 'success');
            syncUI();
          }
        } else if (opts.exitGate) {
          target = opts.exitGate;
          if (Math.hypot(st.x - target.x, st.z - target.z) < (target.radius || 5.2)) {
            finish(true);
          }
        }
        if (target) {
          rig.arrow.visible = true;
          rig.arrow.rotation.y = Math.atan2(-(target.x - st.x), -(target.z - st.z)) - st.yaw;
          rig.arrow.position.y = 2.85 + Math.sin(performance.now() * 0.005) * 0.14;
        } else {
          rig.arrow.visible = false;
        }
      } else {
        sound.updateEngine(0, false, false);
      }

      // 2nd-Order Spring-Damped Follow Camera (Independent X, Y, Z Springs)
      const desired = new THREE.Vector3();
      const look = new THREE.Vector3();
      computeDesiredCamera(desired, look);

      if (!camSpring.initialized) {
        snapCameraToDesired();
      } else {
        const posResp = st.cameraMode === 1 ? 0.14 : (st.cameraMode === 2 ? 0.38 : 0.36);
        const posDamp = st.cameraMode === 1 ? 1.0  : (st.cameraMode === 2 ? 0.96 : 0.92);
        const lookResp = st.cameraMode === 1 ? 0.12 : 0.22;

        [camSpring.px, camSpring.vx]   = stepSpring(camSpring.px, camSpring.vx, desired.x, posDamp, posResp, step);
        [camSpring.py, camSpring.vy]   = stepSpring(camSpring.py, camSpring.vy, desired.y, posDamp, posResp, step);
        [camSpring.pz, camSpring.vz]   = stepSpring(camSpring.pz, camSpring.vz, desired.z, posDamp, posResp, step);

        [camSpring.lx, camSpring.lvx]  = stepSpring(camSpring.lx, camSpring.lvx, look.x, 1.0, lookResp, step);
        [camSpring.ly, camSpring.lvy]  = stepSpring(camSpring.ly, camSpring.lvy, look.y, 1.0, lookResp, step);
        [camSpring.lz, camSpring.lvz]  = stepSpring(camSpring.lz, camSpring.lvz, look.z, 1.0, lookResp, step);

        opts.camera.position.set(camSpring.px, camSpring.py, camSpring.pz);
        opts.camera.lookAt(camSpring.lx, camSpring.ly, camSpring.lz);
      }
    }

    return {
      truck: rig.truck,
      chassis: rig.chassis,
      update,
      reset,
      addColliderMesh(mesh) {
        if (!mesh) return;
        mesh.updateWorldMatrix(true, true);
        tmpBox.setFromObject(mesh);
        tmpBox.getCenter(tmpCenter);
        tmpBox.getSize(tmpSize);
        boxes.push({ x: tmpCenter.x, z: tmpCenter.z, halfW: tmpSize.x / 2, halfL: tmpSize.z / 2 });
      },
      getState: () => ({ ...st })
    };
  }

  global.DoubleCabinGameplay = { mount };
})(typeof window !== 'undefined' ? window : globalThis);