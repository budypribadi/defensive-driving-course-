/**
 * ============================================================================
 * DOUBLE CABIN GAMEPLAY KIT (Plug-and-Play Module for Any Three.js Map)
 * ============================================================================
 * Cara pakai singkat untuk Agen AI:
 * 1. Muat file ini setelah Three.js (<script src="double_cabin_gameplay_kit.js"></script>)
 *    atau import sebagai modul.
 * 2. Panggil `const game = window.DoubleCabinGameplay.mount({ scene, camera, renderer, ... })`
 * 3. Di dalam loop animasi map Anda (`requestAnimationFrame`), panggil `game.update(dt)`.
 *
 * Fitur otomatis yang langsung aktif tanpa mengubah layout map Anda:
 * - Unit 3D Double Cabin Putih 4x4 (lampu LED, rotary beacon atap, lampu rem/mundur, roda belok & berputar)
 * - HUD lengkap: Setir interaktif, Pedal Gas/Rem, Tuas Gigi D/R, Mode 1x/2x/3x, Kamera (3 sudut),
 *   Penghitung Hit, Jeda, Ulangi, Status Misi, Modal Mulai/Jeda/Hasil, & Minimap
 * - Audio sintetis Web Audio API (mesin, beep mundur, benturan, checkpoint, menang/gagal)
 * - Sistem tabrakan fleksibel: terima array mesh Three.js (`colliderMeshes`) ATAU kotak koordinat (`obstacleBoxes`)
 * - Mendukung medan tidak rata lewat callback opsional `getGroundHeight(x, z)`
 * ============================================================================
 */
(function (global) {
  'use strict';

  const STYLE_ID = 'dcgk-hud-styles';
  const ROOT_ID = 'dcgk-hud-root';

  const HUD_CSS = `
    #${ROOT_ID} {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 9990;
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      color: #ffffff;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
    }
    #${ROOT_ID} * { box-sizing: border-box; }
    #${ROOT_ID} .dcgk-hit-flash {
      position: fixed; inset: 0; pointer-events: none;
      box-shadow: inset 0 0 90px 28px rgba(239, 68, 68, 0.85);
      background: rgba(239, 68, 68, 0.16);
      opacity: 0; transition: opacity 0.18s ease-out; z-index: 9991;
    }
    #${ROOT_ID} .dcgk-hit-flash.active { opacity: 1; }
    #${ROOT_ID} .dcgk-toast {
      position: fixed; top: 72px; left: 50%;
      transform: translateX(-50%) translateY(-10px);
      background: rgba(12, 18, 28, 0.9); border: 1px solid rgba(255,255,255,0.2);
      border-radius: 999px; padding: 8px 18px; font-size: 13px; font-weight: 600;
      color: #f8fafc; opacity: 0; pointer-events: none;
      transition: opacity 0.2s ease, transform 0.2s ease; z-index: 9995; white-space: nowrap;
    }
    #${ROOT_ID} .dcgk-toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
    #${ROOT_ID} .dcgk-toast.danger { border-color: rgba(239,68,68,0.85); color: #fecaca; }
    #${ROOT_ID} .dcgk-toast.success { border-color: rgba(34,197,94,0.85); color: #bbf7d0; }

    #${ROOT_ID} .dcgk-interactive { pointer-events: auto; }
    #${ROOT_ID} .dcgk-circle-btn {
      width: 48px; height: 48px; border-radius: 50%;
      background: radial-gradient(circle at 30% 30%, rgba(45,55,72,0.92), rgba(15,20,28,0.94));
      border: 2.5px solid rgba(255,255,255,0.82);
      box-shadow: 0 4px 14px rgba(0,0,0,0.55);
      color: #fff; display: flex; align-items: center; justify-content: center;
      cursor: pointer; transition: transform 0.1s ease, border-color 0.15s ease;
    }
    #${ROOT_ID} .dcgk-circle-btn:hover { border-color: #38bdf8; }
    #${ROOT_ID} .dcgk-circle-btn:active { transform: scale(0.92); }

    #${ROOT_ID} .dcgk-top-left {
      position: fixed; top: 14px; left: 14px; display: flex; gap: 10px;
    }
    #${ROOT_ID} .dcgk-speed-col {
      position: fixed; left: 16px; top: 50%; transform: translateY(-68%);
      display: flex; flex-direction: column; gap: 10px;
    }
    #${ROOT_ID} .dcgk-speed-btn {
      width: 46px; height: 46px; border-radius: 50%;
      background: radial-gradient(circle at 35% 30%, rgba(30,38,48,0.9), rgba(10,14,20,0.94));
      border: 2px solid rgba(148,163,184,0.5); color: #cbd5e1;
      font-size: 14px; font-weight: 800; cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 3px 10px rgba(0,0,0,0.5); transition: all 0.15s ease;
    }
    #${ROOT_ID} .dcgk-speed-btn.active {
      border-color: #2dd4bf; color: #5eead4;
      box-shadow: 0 0 14px rgba(45,212,191,0.7); transform: scale(1.06);
    }

    #${ROOT_ID} .dcgk-mission-strip {
      position: fixed; top: 14px; left: 50%; transform: translateX(-50%);
      background: rgba(12,18,28,0.84); border: 1px solid rgba(255,255,255,0.16);
      border-radius: 999px; padding: 7px 16px; display: flex; align-items: center;
      gap: 12px; font-size: 12.5px; font-weight: 600; white-space: nowrap;
      box-shadow: 0 4px 14px rgba(0,0,0,0.4);
    }
    #${ROOT_ID} .dcgk-dot {
      width: 8px; height: 8px; border-radius: 50%; background: #38bdf8;
      box-shadow: 0 0 8px #38bdf8; flex-shrink: 0;
    }
    #${ROOT_ID} .dcgk-sep { color: rgba(255,255,255,0.25); }
    #${ROOT_ID} .dcgk-speed-read { color: #38bdf8; font-variant-numeric: tabular-nums; min-width: 56px; text-align: right; }

    #${ROOT_ID} .dcgk-top-right {
      position: fixed; top: 14px; right: 14px; display: flex; align-items: flex-start; gap: 10px;
    }
    #${ROOT_ID} .dcgk-hit-box {
      min-width: 136px; height: 44px; padding: 0 14px;
      background: linear-gradient(180deg, rgba(16,20,26,0.92), rgba(8,11,15,0.95));
      border: 2px solid #d97706; border-radius: 6px;
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      font-size: 15px; font-weight: 700; box-shadow: 0 4px 14px rgba(0,0,0,0.55);
    }
    #${ROOT_ID} .dcgk-hit-val { color: #facc15; font-size: 18px; font-weight: 800; font-variant-numeric: tabular-nums; }
    #${ROOT_ID} .dcgk-hit-box.danger { border-color: #ef4444; box-shadow: 0 0 18px rgba(239,68,68,0.65); }
    #${ROOT_ID} .dcgk-hit-box.danger .dcgk-hit-val { color: #f87171; }
    #${ROOT_ID} .dcgk-right-stack { display: flex; flex-direction: column; gap: 10px; }

    #${ROOT_ID} .dcgk-gear-box {
      position: fixed; right: 16px; top: 46%; transform: translateY(-50%);
      width: 68px; height: 128px; border-radius: 12px;
      background: linear-gradient(145deg, #f1f5f9, #cbd5e1 65%, #94a3b8);
      border: 2px solid #475569; box-shadow: 0 6px 18px rgba(0,0,0,0.55);
      display: flex; align-items: center; justify-content: space-between;
      padding: 12px 10px; cursor: pointer;
    }
    #${ROOT_ID} .dcgk-gear-labels {
      display: flex; flex-direction: column; justify-content: space-between;
      height: 100%; padding: 4px 0; font-size: 16px; font-weight: 900; color: #1e293b;
    }
    #${ROOT_ID} .dcgk-gear-labels .active-d { color: #0284c7; transform: scale(1.15); }
    #${ROOT_ID} .dcgk-gear-labels .active-r { color: #dc2626; transform: scale(1.15); }
    #${ROOT_ID} .dcgk-gear-slot {
      position: relative; width: 22px; height: 100%; background: #1e293b; border-radius: 8px;
    }
    #${ROOT_ID} .dcgk-gear-knob {
      position: absolute; left: -5px; top: 6px; width: 32px; height: 28px; border-radius: 7px;
      background: linear-gradient(180deg, #475569, #1e293b 55%, #0f172a);
      border: 1.5px solid #94a3b8; transition: top 0.18s cubic-bezier(0.34,1.56,0.64,1);
    }
    #${ROOT_ID} .dcgk-gear-box.reverse .dcgk-gear-knob { top: 66px; border-color: #f87171; }

    #${ROOT_ID} .dcgk-wheel-wrap {
      position: fixed; left: 18px; bottom: 16px; width: 154px; height: 154px;
      cursor: grab; touch-action: none;
    }
    #${ROOT_ID} .dcgk-wheel-wrap svg { width: 100%; height: 100%; filter: drop-shadow(0 8px 16px rgba(0,0,0,0.65)); }

    #${ROOT_ID} .dcgk-pedals {
      position: fixed; right: 18px; bottom: 16px; display: flex; align-items: flex-end; gap: 16px;
    }
    #${ROOT_ID} .dcgk-pedal {
      border: none; background: transparent; padding: 0; cursor: pointer;
      transition: transform 0.08s ease; touch-action: none;
    }
    #${ROOT_ID} .dcgk-pedal:active, #${ROOT_ID} .dcgk-pedal.pressed { transform: scale(0.93) translateY(3px); }
    #${ROOT_ID} .dcgk-pedal-brake { width: 62px; height: 82px; }
    #${ROOT_ID} .dcgk-pedal-gas { width: 78px; height: 132px; }

    #${ROOT_ID} .dcgk-level-pill {
      position: fixed; bottom: 14px; left: 50%; transform: translateX(-50%);
      background: linear-gradient(180deg, rgba(16,20,28,0.92), rgba(8,10,14,0.96));
      border: 2px solid rgba(239,68,68,0.72); border-radius: 6px;
      padding: 7px 22px; font-size: 15px; font-weight: 800; color: #fff;
      display: flex; align-items: center; gap: 10px; box-shadow: 0 4px 16px rgba(0,0,0,0.6);
    }
    #${ROOT_ID} .dcgk-lvl-num { color: #4ade80; }
    #${ROOT_ID} .dcgk-lvl-sub { font-size: 11.5px; font-weight: 600; color: #94a3b8; border-left: 1px solid rgba(255,255,255,0.18); padding-left: 10px; }

    #${ROOT_ID} .dcgk-modal {
      position: fixed; inset: 0; background: rgba(8,13,22,0.55);
      display: flex; align-items: center; justify-content: center;
      z-index: 9998; padding: 16px; pointer-events: auto;
    }
    #${ROOT_ID} .dcgk-modal.hidden { display: none; }
    #${ROOT_ID} .dcgk-card {
      width: 100%; max-width: 440px;
      background: linear-gradient(180deg, rgba(22,32,46,0.96), rgba(15,23,34,0.98));
      border: 1px solid rgba(255,255,255,0.16); border-radius: 18px;
      padding: 22px; text-align: center; box-shadow: 0 22px 50px rgba(0,0,0,0.65);
    }
    #${ROOT_ID} .dcgk-badge {
      display: inline-block; padding: 4px 12px; border-radius: 999px;
      font-size: 11px; font-weight: 700; text-transform: uppercase;
      background: rgba(56,189,248,0.16); color: #38bdf8;
      border: 1px solid rgba(56,189,248,0.35); margin-bottom: 8px;
    }
    #${ROOT_ID} .dcgk-badge.success { background: rgba(34,197,94,0.16); color: #4ade80; border-color: rgba(34,197,94,0.4); }
    #${ROOT_ID} .dcgk-badge.danger { background: rgba(239,68,68,0.16); color: #f87171; border-color: rgba(239,68,68,0.4); }
    #${ROOT_ID} .dcgk-title { font-size: 20px; font-weight: 800; margin-bottom: 8px; }
    #${ROOT_ID} .dcgk-desc { font-size: 13px; line-height: 1.5; color: #cbd5e1; margin-bottom: 16px; }
    #${ROOT_ID} .dcgk-btn-primary {
      padding: 11px 22px; border-radius: 10px; border: none;
      background: linear-gradient(135deg, #0ea5e9, #2563eb); color: #fff;
      font-size: 14px; font-weight: 700; cursor: pointer;
    }
    #${ROOT_ID} .dcgk-btn-sec {
      padding: 11px 16px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.2);
      background: rgba(255,255,255,0.06); color: #e2e8f0;
      font-size: 14px; font-weight: 600; cursor: pointer;
    }
    #${ROOT_ID} .dcgk-actions { display: flex; gap: 10px; justify-content: center; }

    @media (max-width: 680px) {
      #${ROOT_ID} .dcgk-wheel-wrap { width: 122px; height: 122px; left: 10px; bottom: 10px; }
      #${ROOT_ID} .dcgk-pedal-brake { width: 50px; height: 66px; }
      #${ROOT_ID} .dcgk-pedal-gas { width: 62px; height: 106px; }
      #${ROOT_ID} .dcgk-gear-box { width: 56px; height: 108px; right: 10px; }
      #${ROOT_ID} .dcgk-gear-box.reverse .dcgk-gear-knob { top: 54px; }
      #${ROOT_ID} .dcgk-lvl-sub { display: none; }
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
      truck.add(m);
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
    rollTop.rotation.z = Math.PI / 2; rollTop.position.set(0, 1.92, 1.02); truck.add(rollTop);
    [-0.82, 0.82].forEach(rx => {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.72, 10), darkTrim);
      p.position.set(rx, 1.56, 1.02); truck.add(p);
    });

    const beaconMat = new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0xff9500, emissiveIntensity: 2.5, roughness: 0.15 });
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.11, 0.16, 12), beaconMat);
    beacon.position.set(0, 2.06, 0.05); truck.add(beacon);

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

    return { truck, fl, fr, wheels, brakeMat, revMat, beacon, arrow };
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
          <circle cx="100" cy="100" r="84" fill="none" stroke="#181c22" stroke-width="20"/>
          <circle cx="100" cy="100" r="93" fill="none" stroke="rgba(255,255,255,0.25)" stroke-width="1.5"/>
          <rect x="96" y="8" width="8" height="16" rx="2" fill="#e2e8f0"/>
          <path d="M24 94 L74 90 L74 118 L28 112 Z" fill="#64748b"/>
          <path d="M176 94 L126 90 L126 118 L172 112 Z" fill="#64748b"/>
          <path d="M86 124 L114 124 L110 176 L90 176 Z" fill="#64748b"/>
          <circle cx="100" cy="104" r="32" fill="#1e293b" stroke="#94a3b8" stroke-width="3"/>
          <circle cx="100" cy="104" r="13" fill="#e2e8f0"/>
        </svg>
      </div>
      <div class="dcgk-pedals">
        <button id="dcgk-brake" class="dcgk-pedal dcgk-pedal-brake dcgk-interactive" title="Rem (Spasi/S)">
          <svg viewBox="0 0 80 104" width="100%" height="100%">
            <rect x="4" y="4" width="72" height="96" rx="14" fill="#11161d" stroke="#e2e8f0" stroke-width="3.5"/>
            <rect x="10" y="10" width="60" height="84" rx="9" fill="#1e293b"/>
            <g stroke="#e2e8f0" stroke-width="4" stroke-linecap="round">
              <line x1="20" y1="36" x2="36" y2="26"/><line x1="60" y1="36" x2="44" y2="26"/>
              <line x1="20" y1="56" x2="36" y2="46"/><line x1="60" y1="56" x2="44" y2="46"/>
              <line x1="20" y1="76" x2="36" y2="66"/><line x1="60" y1="76" x2="44" y2="66"/>
            </g>
          </svg>
        </button>
        <button id="dcgk-gas" class="dcgk-pedal dcgk-pedal-gas dcgk-interactive" title="Gas (W/Panah Atas)">
          <svg viewBox="0 0 96 164" width="100%" height="100%">
            <rect x="4" y="4" width="88" height="156" rx="16" fill="#11161d" stroke="#e2e8f0" stroke-width="3.5"/>
            <rect x="11" y="11" width="74" height="142" rx="10" fill="#1e293b"/>
            <g stroke="#e2e8f0" stroke-width="4.5" stroke-linecap="round">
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
      shakeTime: 0,
      elapsed: 0,
      nextCp: 0,
      x: opts.spawn.x,
      z: opts.spawn.z,
      yaw: opts.spawn.yaw || 0,
      speed: 0,
      steerInput: 0,
      wheelDeg: 0,
      gas: false,
      brake: false,
      kLeft: false,
      kRight: false,
      dragging: false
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

    function reset() {
      st.status = 'playing';
      st.gear = 'D';
      st.hits = 0;
      st.hitCooldown = 0;
      st.shakeTime = 0;
      st.elapsed = 0;
      st.nextCp = 0;
      st.x = opts.spawn.x;
      st.z = opts.spawn.z;
      st.yaw = opts.spawn.yaw || 0;
      st.speed = 0;
      st.steerInput = 0;
      st.gas = false;
      st.brake = false;
      el('dcgk-modal-result').classList.add('hidden');
      syncUI();
      rig.truck.position.set(st.x, opts.getGroundHeight(st.x, st.z), st.z);
      rig.truck.rotation.y = st.yaw;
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

    // Bind UI & Keyboard Events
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

    const wheelEl = el('dcgk-wheel');
    wheelEl.addEventListener('pointerdown', e => {
      e.preventDefault(); sound.init();
      if (st.status !== 'playing') return;
      st.dragging = true; wheelEl.setPointerCapture(e.pointerId);
    });
    wheelEl.addEventListener('pointermove', e => {
      if (!st.dragging || st.status !== 'playing') return;
      const r = wheelEl.getBoundingClientRect();
      st.steerInput = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width * 0.45)));
    });
    const relWheel = () => { st.dragging = false; };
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
      rig.beacon.rotation.y += step * 7;

      if (st.status === 'playing') {
        st.elapsed += step;
        const m = Math.floor(st.elapsed / 60), s = Math.floor(st.elapsed % 60);
        el('dcgk-time').textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        if (st.hitCooldown > 0) st.hitCooldown -= step;
        if (st.shakeTime > 0) st.shakeTime -= step;

        if (!st.dragging) {
          if (st.kLeft && !st.kRight) st.steerInput = Math.max(-1, st.steerInput - step * 3.8);
          else if (st.kRight && !st.kLeft) st.steerInput = Math.min(1, st.steerInput + step * 3.8);
          else st.steerInput = Math.abs(st.steerInput) < 0.04 ? 0 : st.steerInput - Math.sign(st.steerInput) * step * 4.2;
        }
        st.wheelDeg += (st.steerInput * 135 - st.wheelDeg) * Math.min(1, step * 14);
        el('dcgk-wheel-svg').style.transform = `rotate(${st.wheelDeg}deg)`;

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
          st.x = px; st.z = pz;
          const dx = st.x - ob.x, dz = st.z - ob.z, len = Math.hypot(dx, dz) || 1;
          st.x += (dx / len) * 0.45; st.z += (dz / len) * 0.45;
          st.speed *= -0.25;
          if (st.hitCooldown <= 0) {
            st.hits += 1; st.hitCooldown = 1.25; st.shakeTime = 0.28;
            syncUI(); sound.playHit();
            el('dcgk-flash').classList.add('active');
            setTimeout(() => el('dcgk-flash').classList.remove('active'), 220);
            toast(`Tabrakan! (Hit ${st.hits}/${opts.maxHits})`, 'danger');
            if (st.hits >= opts.maxHits) finish(false);
          }
        }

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

      // Smooth Camera Follow
      const sin = Math.sin(st.yaw), cos = Math.cos(st.yaw);
      const gy = rig.truck.position.y;
      const desired = new THREE.Vector3();
      const look = new THREE.Vector3();
      if (st.cameraMode === 0) {
        desired.set(st.x + sin * 9.6, gy + 4.9, st.z + cos * 9.6);
        look.set(st.x - sin * 6.0, gy + 1.4, st.z - cos * 6.0);
      } else if (st.cameraMode === 1) {
        desired.set(st.x - sin * 0.35, gy + 2.0, st.z - cos * 0.35);
        look.set(st.x - sin * 14, gy + 1.35, st.z - cos * 14);
      } else {
        desired.set(st.x + sin * 3.5, gy + 22, st.z + cos * 3.5);
        look.set(st.x - sin * 2, gy + 0.5, st.z - cos * 2);
      }
      if (st.shakeTime > 0) {
        desired.x += (Math.random() - 0.5) * 0.4;
        desired.y += (Math.random() - 0.5) * 0.3;
      }
      opts.camera.position.lerp(desired, Math.min(1, step * 8.5));
      opts.camera.lookAt(look);
    }

    return {
      truck: rig.truck,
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