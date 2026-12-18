(() => {
  "use strict";

  const canvas = document.getElementById("hex-neon-bg");
  const entryView = document.getElementById("entryView");
  if (!canvas) return;

  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return;

  const SECTOR_COLORS = {
    default: [56, 189, 248], // Ciano (#38bdf8)
    create: [56, 189, 248],  // Setor 01: Ciano (#38bdf8)
    join: [250, 204, 21],    // Setor 02: Dourado (#facc15)
    stream: [168, 85, 247],  // Setor 03: Roxo (#a855f7)
    guide: [16, 185, 129],   // Setor 04: Esmeralda (#10b981)
  };

  const HEX_RADIUS = 38;
  const MOUSE_RADIUS = 190;
  const RIPPLE_BAND = 46;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let hexagons = [];
  let ripples = [];
  let rafId = null;
  let running = false;
  let lastTime = performance.now();

  const pointer = {
    x: -9999,
    y: -9999,
    active: false,
  };

  const currentRgb = [...SECTOR_COLORS.default];
  let targetRgb = [...SECTOR_COLORS.default];
  let activeSector = "default";
  let rgbMix = 1; // 1 = ciclo RGB contínuo; 0 = cor fixa do setor em hover

  function hslToRgb(h, s, l) {
    const hue = ((h % 360) + 360) % 360 / 360;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [
      Math.round(hue2rgb(hue + 1 / 3) * 255),
      Math.round(hue2rgb(hue) * 255),
      Math.round(hue2rgb(hue - 1 / 3) * 255),
    ];
  }

  // Estado Web Audio API
  const audioState = {
    ctx: null,
    analyser: null,
    dataArray: null,
    attachedEl: null,
    bassSmooth: 0,
    failed: false,
  };

  function buildHexGrid() {
    hexagons = [];
    const r = HEX_RADIUS;
    const dx = r * 1.5;
    const dy = Math.sqrt(3) * r;
    const cols = Math.ceil(width / dx) + 3;
    const rows = Math.ceil(height / dy) + 3;

    for (let col = -1; col < cols; col++) {
      const cx = col * dx;
      const yOffset = (col & 1) === 0 ? 0 : dy * 0.5;
      for (let row = -1; row < rows; row++) {
        const cy = row * dy + yOffset;
        hexagons.push({
          cx,
          cy,
          energy: 0,
          phase: (col * 0.45 + row * 0.65) % (Math.PI * 2),
        });
      }
    }
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    buildHexGrid();
  }

  function drawHexPath(cx, cy, r) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const angle = (Math.PI / 3) * i;
      const px = cx + r * Math.cos(angle);
      const py = cy + r * Math.sin(angle);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  function spawnRipple(x, y) {
    const maxDim = Math.hypot(width, height);
    ripples.push({
      x,
      y,
      radius: 10,
      maxRadius: Math.min(maxDim * 0.85, 920),
      speed: 520,
      alpha: 1,
    });
    if (ripples.length > 6) ripples.shift();
  }

  function setSectorColor(key) {
    activeSector = key && SECTOR_COLORS[key] ? key : "default";
    targetRgb = [...(SECTOR_COLORS[activeSector] || SECTOR_COLORS.default)];
  }

  function attachAudio(audioEl) {
    if (!audioEl || audioState.failed) return;
    if (audioState.attachedEl === audioEl && audioState.analyser) return;

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        audioState.failed = true;
        return;
      }

      if (audioEl._nexusAudioCtx && audioEl._nexusAnalyser) {
        audioState.ctx = audioEl._nexusAudioCtx;
        audioState.analyser = audioEl._nexusAnalyser;
        audioState.dataArray = new Uint8Array(audioState.analyser.frequencyBinCount);
        audioState.attachedEl = audioEl;
        return;
      }

      const actx = audioState.ctx || new AudioCtx();
      const analyser = actx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;

      const source = audioEl._nexusMediaSource || actx.createMediaElementSource(audioEl);
      audioEl._nexusMediaSource = source;
      audioEl._nexusAudioCtx = actx;
      audioEl._nexusAnalyser = analyser;

      source.connect(analyser);
      analyser.connect(actx.destination);

      audioState.ctx = actx;
      audioState.analyser = analyser;
      audioState.dataArray = new Uint8Array(analyser.frequencyBinCount);
      audioState.attachedEl = audioEl;
    } catch {
      // Fallback silencioso caso o navegador bloqueie ou o elemento já esteja roteado
      audioState.failed = true;
    }
  }

  function resumeAudio() {
    if (audioState.ctx && audioState.ctx.state === "suspended") {
      audioState.ctx.resume().catch(() => {});
    }
  }

  function readBassEnergy() {
    const el = audioState.attachedEl;
    const isPlaying = Boolean(
      el && !el.paused && !el.muted && el.volume > 0 && audioState.analyser && audioState.dataArray
    );
    if (!isPlaying || !audioState.ctx || audioState.ctx.state !== "running") {
      audioState.bassSmooth += (0 - audioState.bassSmooth) * 0.1;
      return audioState.bassSmooth;
    }

    try {
      audioState.analyser.getByteFrequencyData(audioState.dataArray);
      let sum = 0;
      const count = 7; // índices 0 a 6 (graves)
      for (let i = 0; i < count; i++) {
        sum += audioState.dataArray[i] || 0;
      }
      const norm = Math.min(1, sum / (count * 255));
      audioState.bassSmooth += (norm - audioState.bassSmooth) * 0.25;
      return audioState.bassSmooth;
    } catch {
      return 0;
    }
  }

  function animate(now) {
    if (!running) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    const bass = readBassEnergy();
    const timeSec = now * 0.001;
    const baseHue = (timeSec * 36 + bass * 25) % 360;
    const [rgbCenterR, rgbCenterG, rgbCenterB] = hslToRgb(baseHue, 0.92, 0.58);

    // Transição suave entre ciclo RGB (padrão) e cor do setor em hover
    const targetMix = activeSector === "default" ? 1 : 0;
    rgbMix += (targetMix - rgbMix) * (1 - Math.exp(-dt * 6.5));

    // Lerp suave da cor neon do setor
    const colorLerp = 1 - Math.exp(-dt * 6.5);
    currentRgb[0] += (targetRgb[0] - currentRgb[0]) * colorLerp;
    currentRgb[1] += (targetRgb[1] - currentRgb[1]) * colorLerp;
    currentRgb[2] += (targetRgb[2] - currentRgb[2]) * colorLerp;

    const rCol = Math.round(currentRgb[0] * (1 - rgbMix) + rgbCenterR * rgbMix);
    const gCol = Math.round(currentRgb[1] * (1 - rgbMix) + rgbCenterG * rgbMix);
    const bCol = Math.round(currentRgb[2] * (1 - rgbMix) + rgbCenterB * rgbMix);

    ctx.clearRect(0, 0, width, height);

    // Pulso radial sutil no centro da tela reagindo aos graves
    const centerPulseAlpha = 0.06 + bass * 0.14 + Math.sin(timeSec * 1.4) * 0.015;
    const centerGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.42,
      10,
      width * 0.5,
      height * 0.42,
      Math.max(width, height) * 0.58
    );
    centerGrad.addColorStop(0, `rgba(${rCol}, ${gCol}, ${bCol}, ${centerPulseAlpha.toFixed(3)})`);
    centerGrad.addColorStop(1, "rgba(2, 4, 10, 0)");
    ctx.fillStyle = centerGrad;
    ctx.fillRect(0, 0, width, height);

    // Atualiza ondas de choque (ripples)
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      rp.radius += rp.speed * dt;
      rp.alpha = Math.max(0, 1 - rp.radius / rp.maxRadius);
      if (rp.radius >= rp.maxRadius) {
        ripples.splice(i, 1);
      }
    }

    const decayRate = Math.exp(-dt * 4.2);
    const riseRate = 1 - Math.exp(-dt * 24);
    const baseLineWidth = 1.0 + bass * 1.35;
    const drawRadius = HEX_RADIUS - 2;

    for (let i = 0; i < hexagons.length; i++) {
      const h = hexagons[i];

      // Energia de proximidade do cursor/toque
      let target = 0;
      if (pointer.active) {
        const dist = Math.hypot(h.cx - pointer.x, h.cy - pointer.y);
        if (dist < MOUSE_RADIUS) {
          const factor = 1 - dist / MOUSE_RADIUS;
          target = Math.max(target, factor * factor);
        }
      }

      // Energia das ondas de clique
      for (let j = 0; j < ripples.length; j++) {
        const rp = ripples[j];
        const dist = Math.hypot(h.cx - rp.x, h.cy - rp.y);
        const diff = Math.abs(dist - rp.radius);
        if (diff < RIPPLE_BAND) {
          const wave = (1 - diff / RIPPLE_BAND) * rp.alpha;
          if (wave > target) target = wave;
        }
      }

      if (target > h.energy) {
        h.energy += (target - h.energy) * riseRate;
      } else {
        h.energy *= decayRate;
        if (h.energy < 0.004) h.energy = 0;
      }

      // Ondulação ambiente matemática + modulação de graves
      const ambientWave = (Math.sin(timeSec * 1.3 + h.phase) + 1) * 0.5;
      const fillAlpha = 0.012 + ambientWave * 0.022 + bass * 0.055 + h.energy * 0.22;
      const strokeAlpha = 0.06 + ambientWave * 0.05 + bass * 0.16 + h.energy * 0.68;

      let hr = rCol;
      let hg = gCol;
      let hb = bCol;
      if (rgbMix > 0.02) {
        const hexHue = baseHue + (h.cx * 0.12 + h.cy * 0.12);
        const [rr, gg, bb] = hslToRgb(hexHue, 0.92, 0.58);
        hr = Math.round(currentRgb[0] * (1 - rgbMix) + rr * rgbMix);
        hg = Math.round(currentRgb[1] * (1 - rgbMix) + gg * rgbMix);
        hb = Math.round(currentRgb[2] * (1 - rgbMix) + bb * rgbMix);
      }

      drawHexPath(h.cx, h.cy, drawRadius);
      ctx.fillStyle = `rgba(${hr}, ${hg}, ${hb}, ${Math.min(0.45, fillAlpha).toFixed(3)})`;
      ctx.fill();

      ctx.lineWidth = baseLineWidth + h.energy * 1.25;
      ctx.strokeStyle = `rgba(${hr}, ${hg}, ${hb}, ${Math.min(0.95, strokeAlpha).toFixed(3)})`;
      ctx.stroke();
    }

    rafId = requestAnimationFrame(animate);
  }

  function isEntryVisible() {
    if (document.hidden) return false;
    if (!entryView) return true;
    return !entryView.classList.contains("hidden");
  }

  function start() {
    if (running) return;
    running = true;
    canvas.style.display = "block";
    lastTime = performance.now();
    rafId = requestAnimationFrame(animate);
  }

  function stop() {
    if (!running) return;
    running = false;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (entryView && entryView.classList.contains("hidden")) {
      canvas.style.display = "none";
    }
  }

  function syncVisibility() {
    if (isEntryVisible()) start();
    else stop();
  }

  // Eventos de ponteiro e clique (apenas quando a tela inicial está ativa)
  window.addEventListener(
    "mousemove",
    (e) => {
      if (!running) return;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
    },
    { passive: true }
  );

  window.addEventListener(
    "mouseleave",
    () => {
      pointer.active = false;
    },
    { passive: true }
  );

  window.addEventListener(
    "touchstart",
    (e) => {
      resumeAudio();
      if (!running || !e.touches || !e.touches.length) return;
      const t = e.touches[0];
      pointer.x = t.clientX;
      pointer.y = t.clientY;
      pointer.active = true;
      spawnRipple(t.clientX, t.clientY);
    },
    { passive: true }
  );

  window.addEventListener(
    "touchmove",
    (e) => {
      if (!running || !e.touches || !e.touches.length) return;
      const t = e.touches[0];
      pointer.x = t.clientX;
      pointer.y = t.clientY;
      pointer.active = true;
    },
    { passive: true }
  );

  window.addEventListener(
    "touchend",
    () => {
      pointer.active = false;
    },
    { passive: true }
  );

  window.addEventListener(
    "pointerdown",
    (e) => {
      resumeAudio();
      if (!running) return;
      if (e.pointerType === "mouse") {
        spawnRipple(e.clientX, e.clientY);
      }
    },
    { passive: true }
  );

  window.addEventListener("keydown", resumeAudio, { passive: true });
  window.addEventListener("resize", resize, { passive: true });
  document.addEventListener("visibilitychange", syncVisibility);

  // Hover / foco dinâmico por setor
  const sectorMap = [
    [".tech-door.door-create", "create"],
    [".tech-door.door-join", "join"],
    [".tech-door.door-stream", "stream"],
    [".tech-door.door-guide", "guide"],
  ];

  sectorMap.forEach(([selector, colorKey]) => {
    const el = document.querySelector(selector);
    if (!el) return;
    el.addEventListener("mouseenter", () => setSectorColor(colorKey));
    el.addEventListener("focusin", () => setSectorColor(colorKey));
    el.addEventListener("mouseleave", () => setSectorColor("default"));
    el.addEventListener("focusout", (ev) => {
      if (!el.contains(ev.relatedTarget)) setSectorColor("default");
    });
  });

  // Observa saída/retorno à tela de entrada para pausar/retomar o rAF
  if (entryView && typeof MutationObserver !== "undefined") {
    const obs = new MutationObserver(syncVisibility);
    obs.observe(entryView, { attributes: true, attributeFilter: ["class"] });
  }

  window.NexusHexBg = {
    attachAudio,
    resumeAudio,
    syncVisibility,
    setSectorColor,
  };

  resize();
  syncVisibility();
})();
