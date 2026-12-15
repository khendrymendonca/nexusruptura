/**
 * NEXUS: RUPTURA VIRTUAL — Motor Dedicado de Efeitos Visuais (#fx-layer + Filtros SVG + Zumbi)
 * Centraliza partículas em <canvas id="fx-layer">, filtros SVG (<feTurbulence>/<feDisplacementMap>/<feGaussianBlur>)
 * e animação de caminhada mancando em A Praga, com pausa automática quando inativo.
 */
(function () {
  "use strict";

  const GRAIN_COUNT = 300;
  let canvas = null;
  let ctx = null;
  let rafId = null;
  let lastTs = 0;

  const state = {
    inGame: false,
    universeId: "",
    themeId: "",
    cataclysmKind: "",
    lastCataclysmSeqSeen: 0,
    elisiaGrains: null,
    tsunamiWave: null, // { progress: 0..1, active: bool, foam: [] }
    volcanoParticles: [], // sparks & smoke & quake debris
    tornadoParticles: null,
  };

  function ensureCanvas() {
    if (!canvas) canvas = document.getElementById("fx-layer");
    if (canvas && !ctx) ctx = canvas.getContext("2d");
    return Boolean(canvas && ctx);
  }

  function initElisiaGrains() {
    const arr = [];
    for (let i = 0; i < GRAIN_COUNT; i++) {
      arr.push({
        x: Math.random(),
        y: Math.random(),
        speed: 0.08 + Math.random() * 0.19,
        size: 0.9 + Math.random() * 2.1,
        opacity: 0.2 + Math.random() * 0.44,
        isStreak: Math.random() > 0.58,
      });
    }
    return arr;
  }

  function initTornadoParticles() {
    const arr = [];
    for (let i = 0; i < 130; i++) {
      arr.push({
        x: Math.random(),
        y: Math.random(),
        speed: 0.42 + Math.random() * 0.48,
        size: 1 + Math.random() * 2.2,
        opacity: 0.22 + Math.random() * 0.42,
        phase: Math.random() * Math.PI * 2,
      });
    }
    return arr;
  }

  function spawnTsunamiWave() {
    const foam = [];
    for (let i = 0; i < 90; i++) {
      foam.push({
        yNorm: Math.random(),
        offsetX: (Math.random() - 0.5) * 34,
        size: 1.5 + Math.random() * 3.5,
        alpha: 0.45 + Math.random() * 0.5,
      });
    }
    state.tsunamiWave = { progress: -0.15, active: true, foam };
  }

  function spawnVolcanoEruption(w, h) {
    const fx = (w || window.innerWidth || 1280) * 0.22;
    const fy = (h || window.innerHeight || 720) * 0.27;
    // Centenas de faíscas laranjas com gravidade + fumaça escura subindo
    for (let i = 0; i < 240; i++) {
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.9;
      const spd = 160 + Math.random() * 520;
      state.volcanoParticles.push({
        kind: "spark",
        x: fx + (Math.random() - 0.5) * 26,
        y: fy + (Math.random() - 0.5) * 18,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        gravity: 340 + Math.random() * 180,
        size: 1.5 + Math.random() * 2.8,
        life: 0,
        maxLife: 1.1 + Math.random() * 1.4,
      });
    }
    for (let i = 0; i < 45; i++) {
      state.volcanoParticles.push({
        kind: "smoke",
        x: fx + (Math.random() - 0.5) * 44,
        y: fy + (Math.random() - 0.5) * 24,
        vx: (Math.random() - 0.5) * 55,
        vy: -(45 + Math.random() * 90),
        gravity: -12,
        size: 18 + Math.random() * 34,
        life: 0,
        maxLife: 1.8 + Math.random() * 1.6,
      });
    }

    const gv = document.getElementById("gameView");
    if (gv) {
      gv.classList.remove("fx-screen-shake");
      void gv.offsetWidth;
      gv.classList.add("fx-screen-shake");
      setTimeout(() => gv.classList.remove("fx-screen-shake"), 750);
    }
  }

  // Injeta filtros SVG (<feTurbulence> + <feDisplacementMap> / <feGaussianBlur> + <feColorMatrix>) no #boardSvg
  function ensureBoardSvgFilters() {
    const svg = document.getElementById("boardSvg");
    if (!svg) return null;
    const svgNS = "http://www.w3.org/2000/svg";
    let defs = svg.querySelector("defs");
    if (!defs) {
      defs = document.createElementNS(svgNS, "defs");
      svg.insertBefore(defs, svg.firstChild);
    }

    if (!document.getElementById("gaia-tsunami-ripple")) {
      const f = document.createElementNS(svgNS, "filter");
      f.setAttribute("id", "gaia-tsunami-ripple");
      f.setAttribute("x", "-5%");
      f.setAttribute("y", "-5%");
      f.setAttribute("width", "110%");
      f.setAttribute("height", "110%");
      f.innerHTML = `
        <feTurbulence id="gaiaTsunamiTurb" type="turbulence" baseFrequency="0.008 0.012" numOctaves="1" seed="3" result="noise"/>
        <feDisplacementMap in="SourceGraphic" in2="noise" scale="3.8" xChannelSelector="R" yChannelSelector="G"/>
      `;
      defs.appendChild(f);
    }

    if (!document.getElementById("gaia-lava-glow")) {
      const f = document.createElementNS(svgNS, "filter");
      f.setAttribute("id", "gaia-lava-glow");
      f.setAttribute("x", "-15%");
      f.setAttribute("y", "-15%");
      f.setAttribute("width", "130%");
      f.setAttribute("height", "130%");
      f.innerHTML = `
        <feTurbulence type="fractalNoise" baseFrequency="0.08" numOctaves="2" seed="7" result="grain"/>
        <feColorMatrix in="grain" type="matrix" values="1.4 0 0 0 0.35  0.5 0 0 0 0.08  0 0 0 0 0  0 0 0 0.35 0" result="emberGrain"/>
        <feGaussianBlur in="SourceGraphic" stdDeviation="2.6" result="blur"/>
        <feMerge>
          <feMergeNode in="blur"/>
          <feMergeNode in="SourceGraphic"/>
          <feMergeNode in="emberGrain"/>
        </feMerge>
      `;
      defs.appendChild(f);
    }
    return svg;
  }

  function syncBoardSvgFilter(nowSec) {
    const svg = ensureBoardSvgFilters();
    if (!svg) return;
    const isTsunami = state.inGame && state.universeId === "ira-de-gaia" && state.cataclysmKind === "tsunami";
    const tilesLayer = document.getElementById("tilesLayer") || svg;
    if (isTsunami) {
      const turb = document.getElementById("gaiaTsunamiTurb");
      if (turb) {
        const bfX = (0.008 + Math.sin(nowSec * 0.55) * 0.0012).toFixed(4);
        const bfY = (0.012 + Math.cos(nowSec * 0.42) * 0.0015).toFixed(4);
        turb.setAttribute("baseFrequency", `${bfX} ${bfY}`);
      }
      tilesLayer.setAttribute("filter", "url(#gaia-tsunami-ripple)");
    } else {
      tilesLayer.removeAttribute("filter");
    }
  }

  function hasActiveFx() {
    if (!state.inGame) return false;
    const isElisia = state.universeId === "elisia" || state.themeId === "elisia";
    const isGaia = state.universeId === "ira-de-gaia";
    return Boolean(
      isElisia ||
        (isGaia && (state.cataclysmKind === "tsunami" || state.cataclysmKind === "tornado")) ||
        (state.tsunamiWave && state.tsunamiWave.active) ||
        state.volcanoParticles.length > 0
    );
  }

  function tick(now) {
    if (!hasActiveFx() || !ensureCanvas()) {
      rafId = null;
      if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
      syncBoardSvgFilter(now * 0.001);
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - (lastTs || now)) / 1000));
    lastTs = now;
    const nowSec = now * 0.001;

    const w = (canvas.width = window.innerWidth || 1280);
    const h = (canvas.height = window.innerHeight || 720);
    ctx.clearRect(0, 0, w, h);

    const boardEl = document.getElementById("boardSvg") || document.getElementById("boardViewport");
    const boardRect = boardEl ? boardEl.getBoundingClientRect() : null;
    const hasBoardRect = Boolean(boardRect && boardRect.width > 10 && boardRect.height > 10);

    // 1. Elísia: ~300 grãos de areia apenas sobre a área do tabuleiro (#boardSvg / #boardViewport)
    if ((state.universeId === "elisia" || state.themeId === "elisia") && hasBoardRect) {
      const rect = boardRect;
      if (!state.elisiaGrains) state.elisiaGrains = initElisiaGrains();
      const gust = 0.85 + 0.55 * Math.max(0, Math.sin(nowSec * 0.6) + 0.3 * Math.sin(nowSec * 1.4));
      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.left, rect.top, rect.width, rect.height);
      ctx.clip();
      ctx.shadowBlur = 4;
      ctx.shadowColor = "rgba(253, 224, 130, 0.55)";
      for (const g of state.elisiaGrains) {
        g.x += g.speed * gust * dt;
        g.y += g.speed * 0.22 * gust * dt;
        if (g.x > 1.02) {
          g.x = -0.02;
          g.y = Math.random();
        }
        if (g.y > 1.02) g.y = -0.02;
        const px = rect.left + g.x * rect.width;
        const py = rect.top + g.y * rect.height;
        ctx.fillStyle = `rgba(253, 224, 145, ${g.opacity.toFixed(3)})`;
        ctx.strokeStyle = `rgba(253, 224, 145, ${(g.opacity * 0.85).toFixed(3)})`;
        if (g.isStreak) {
          ctx.lineWidth = g.size * 0.8;
          ctx.beginPath();
          ctx.moveTo(px - 10 * gust, py - 1.8 * gust);
          ctx.lineTo(px, py);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(px, py, g.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // 2. Ira de Gaia - Tsunami: onda apenas na área do tabuleiro (#boardSvg / #boardViewport)
    if (state.tsunamiWave && state.tsunamiWave.active) {
      const wave = state.tsunamiWave;
      wave.progress += dt * 0.52;
      if (hasBoardRect) {
        const r = boardRect;
        const frontX = r.left + wave.progress * r.width;
        const waveWidth = r.width * 0.34;
        const grad = ctx.createLinearGradient(frontX - waveWidth, 0, frontX + 40, 0);
        grad.addColorStop(0, "rgba(14, 116, 144, 0)");
        grad.addColorStop(0.65, "rgba(14, 165, 233, 0.38)");
        grad.addColorStop(0.95, "rgba(56, 189, 248, 0.58)");
        grad.addColorStop(1, "rgba(224, 242, 254, 0.72)");

        ctx.save();
        ctx.beginPath();
        ctx.rect(r.left, r.top, r.width, r.height);
        ctx.clip();

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(frontX - waveWidth, r.top);
        for (let y = r.top; y <= r.bottom + 20; y += 20) {
          const crestX = frontX + Math.sin(y * 0.025 + nowSec * 7) * 24;
          ctx.lineTo(crestX, y);
        }
        ctx.lineTo(frontX - waveWidth, r.bottom);
        ctx.closePath();
        ctx.fill();

        for (const fm of wave.foam) {
          const fy = r.top + fm.yNorm * r.height;
          const fx = frontX + Math.sin(fy * 0.025 + nowSec * 7) * 24 + fm.offsetX;
          ctx.fillStyle = `rgba(248, 250, 252, ${fm.alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(fx, fy, fm.size, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      if (wave.progress > 1.35) wave.active = false;
    }
    syncBoardSvgFilter(nowSec);

    // 3. Ira de Gaia - Vulcão: emissor de faíscas laranjas com gravidade e fumaça escura
    if (state.volcanoParticles.length > 0) {
      for (let i = state.volcanoParticles.length - 1; i >= 0; i--) {
        const pt = state.volcanoParticles[i];
        pt.life += dt;
        if (pt.life >= pt.maxLife) {
          state.volcanoParticles.splice(i, 1);
          continue;
        }
        pt.vy += pt.gravity * dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        const tNorm = 1 - pt.life / pt.maxLife;
        if (pt.kind === "smoke") {
          ctx.fillStyle = `rgba(30, 27, 24, ${(tNorm * 0.36).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size * (1 + (1 - tNorm) * 0.8), 0, Math.PI * 2);
          ctx.fill();
        } else if (pt.kind === "debris") {
          ctx.fillStyle = `rgba(${pt.rgb || "148, 163, 184"}, ${tNorm.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.save();
          ctx.shadowBlur = 8;
          ctx.shadowColor = "rgba(249, 115, 22, 0.9)";
          ctx.fillStyle = `rgba(251, 146, 60, ${Math.min(1, tNorm * 1.2).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    // 4. Ira de Gaia - Tornado: ventania forte da direita para a esquerda apenas na área do tabuleiro
    if (state.universeId === "ira-de-gaia" && state.cataclysmKind === "tornado" && hasBoardRect) {
      const r = boardRect;
      if (!state.tornadoParticles) state.tornadoParticles = initTornadoParticles();
      ctx.save();
      ctx.beginPath();
      ctx.rect(r.left, r.top, r.width, r.height);
      ctx.clip();
      for (const tp of state.tornadoParticles) {
        tp.x -= tp.speed * dt;
        tp.y += Math.sin(nowSec * 5 + tp.phase) * 0.11 * dt;
        if (tp.x < -0.04) {
          tp.x = 1.04;
          tp.y = Math.random();
        }
        if (tp.y < -0.02) tp.y = 1.02;
        if (tp.y > 1.02) tp.y = -0.02;
        const px = r.left + tp.x * r.width;
        const py = r.top + tp.y * r.height;
        ctx.strokeStyle = `rgba(226, 232, 240, ${tp.opacity.toFixed(3)})`;
        ctx.lineWidth = tp.size;
        ctx.beginPath();
        ctx.moveTo(px + 28, py - Math.sin(nowSec * 6 + tp.phase) * 4);
        ctx.lineTo(px, py);
        ctx.stroke();
      }
      ctx.restore();
    }

    rafId = requestAnimationFrame(tick);
  }

  function ensureLoop() {
    if (!rafId && hasActiveFx()) {
      lastTs = performance.now();
      rafId = requestAnimationFrame(tick);
    }
  }

  function playQuakeAudio(kind = "rumble") {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!window._fxAudioCtx) window._fxAudioCtx = new AC();
      const ac = window._fxAudioCtx;
      if (ac.state === "suspended") ac.resume().catch(() => {});
      const now = ac.currentTime;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      if (kind === "zap") {
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(620, now);
        osc.frequency.exponentialRampToValueAtTime(140, now + 0.08);
        gain.gain.setValueAtTime(0.035, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.connect(gain).connect(ac.destination);
        osc.start(now);
        osc.stop(now + 0.09);
      } else {
        osc.type = "triangle";
        osc.frequency.setValueAtTime(68, now);
        osc.frequency.exponentialRampToValueAtTime(32, now + 0.65);
        gain.gain.setValueAtTime(0.16, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
        osc.connect(gain).connect(ac.destination);
        osc.start(now);
        osc.stop(now + 0.7);
      }
    } catch {}
  }

  function spawnCrackDebris(svgBoard, cx, cy) {
    try {
      const ctm = svgBoard.getScreenCTM();
      if (!ctm) return;
      const sx = cx * ctm.a + cy * ctm.c + ctm.e;
      const sy = cx * ctm.b + cy * ctm.d + ctm.f;
      for (let i = 0; i < 6; i++) {
        const ang = -Math.PI * Math.random();
        const spd = 45 + Math.random() * 110;
        state.volcanoParticles.push({
          kind: "debris",
          rgb: i % 2 === 0 ? "251, 146, 60" : "148, 163, 184",
          x: sx + (Math.random() - 0.5) * 12,
          y: sy + (Math.random() - 0.5) * 12,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 40,
          gravity: 280,
          size: 1.6 + Math.random() * 2.2,
          life: 0,
          maxLife: 0.6 + Math.random() * 0.45,
        });
      }
      ensureLoop();
    } catch {}
  }

  function spawnCrackOnHex(svgElement, cx, cy) {
    const ns = "http://www.w3.org/2000/svg";
    const points = [];
    let curX = cx + (Math.random() * 20 - 10);
    let curY = cy - 22;
    points.push(`${curX.toFixed(1)},${curY.toFixed(1)}`);
    for (let i = 0; i < 4; i++) {
      curX += Math.random() * 18 - 9;
      curY += 11;
      points.push(`${curX.toFixed(1)},${curY.toFixed(1)}`);
    }
    const ptsStr = points.join(" ");
    const outer = document.createElementNS(ns, "polyline");
    outer.setAttribute("points", ptsStr);
    outer.setAttribute("class", "hex-crack-outer");
    const crack = document.createElementNS(ns, "polyline");
    crack.setAttribute("points", ptsStr);
    crack.setAttribute("class", "hex-crack");
    svgElement.appendChild(outer);
    svgElement.appendChild(crack);

    spawnCrackDebris(svgElement, cx, cy);

    setTimeout(() => {
      outer.style.transition = "opacity 0.8s";
      crack.style.transition = "opacity 0.8s";
      outer.style.opacity = "0";
      crack.style.opacity = "0";
      setTimeout(() => {
        outer.remove();
        crack.remove();
      }, 800);
    }, 4000);
  }

  function triggerEarthquake(epicenterId = 30, boardCoords = []) {
    const svgBoard = document.getElementById("boardSvg");
    const coords = Array.isArray(boardCoords) && boardCoords.length ? boardCoords : window.NEXUS_TILES || [];
    if (!svgBoard || !coords.length) return;

    const epicenter = coords.find((c) => c.id === epicenterId) || coords[Math.min(30, coords.length - 1)];
    playQuakeAudio("rumble");

    const boardContainer = document.getElementById("boardViewport");
    if (boardContainer && typeof boardContainer.animate === "function") {
      boardContainer.animate(
        [
          { transform: "translate(0, 0)" },
          { transform: "translate(-6px, 4px)" },
          { transform: "translate(6px, -4px)" },
          { transform: "translate(-4px, -3px)" },
          { transform: "translate(0, 0)" },
        ],
        { duration: 400, iterations: 2 }
      );
    }

    let zapsPlayed = 0;
    coords.forEach((cell) => {
      const hexEl = svgBoard.querySelector(`.hex-tile-group[data-tile-id="${cell.id}"]`);
      if (!hexEl) return;
      const dist = Math.hypot(cell.cx - epicenter.cx, cell.cy - epicenter.cy);
      const waveDelay = Math.floor(dist * 0.65);

      setTimeout(() => {
        hexEl.classList.remove("hex-shaking");
        void hexEl.offsetWidth;
        hexEl.classList.add("hex-shaking");

        if (Math.random() < 0.3) {
          hexEl.classList.add("hex-flashing");
          if (zapsPlayed < 4) {
            zapsPlayed += 1;
            playQuakeAudio("zap");
          }
          setTimeout(() => hexEl.classList.remove("hex-flashing"), 1100);
        }

        if (dist < 180 || Math.random() < 0.15) {
          spawnCrackOnHex(svgBoard, cell.cx, cell.cy);
        }
      }, waveDelay);
    });
  }

  let quakePaneInterval = null;
  let quakePaneDelayTimeout = null;
  let lastPaneTileId = -1;

  function triggerSingleHexPane() {
    if (!state.inGame || state.universeId !== "ira-de-gaia" || state.cataclysmKind !== "terremoto") {
      stopQuakePaneLoop();
      return;
    }
    const svgBoard = document.getElementById("boardSvg");
    if (!svgBoard) return;
    const allHexes = Array.from(svgBoard.querySelectorAll(".hex-tile-group[data-tile-id]"));
    if (!allHexes.length) return;
    let pick = allHexes[Math.floor(Math.random() * allHexes.length)];
    if (allHexes.length > 1 && Number(pick.getAttribute("data-tile-id")) === lastPaneTileId) {
      pick = allHexes[(allHexes.indexOf(pick) + 1 + Math.floor(Math.random() * (allHexes.length - 1))) % allHexes.length];
    }
    lastPaneTileId = Number(pick.getAttribute("data-tile-id"));
    pick.classList.remove("gaia-lamp-fail");
    void pick.offsetWidth;
    pick.classList.add("gaia-lamp-fail");
    setTimeout(() => pick.classList.remove("gaia-lamp-fail"), 2500);
  }

  function stopQuakePaneLoop() {
    if (quakePaneDelayTimeout) {
      clearTimeout(quakePaneDelayTimeout);
      quakePaneDelayTimeout = null;
    }
    if (quakePaneInterval) {
      clearInterval(quakePaneInterval);
      quakePaneInterval = null;
    }
  }

  function startQuakePaneLoop(initialDelayMs = 1800) {
    if (quakePaneInterval || quakePaneDelayTimeout) return;
    quakePaneDelayTimeout = setTimeout(() => {
      quakePaneDelayTimeout = null;
      if (!state.inGame || state.universeId !== "ira-de-gaia" || state.cataclysmKind !== "terremoto") return;
      triggerSingleHexPane();
      quakePaneInterval = setInterval(triggerSingleHexPane, 3000);
    }, initialDelayMs);
  }

  window.NexusFxEngine = {
    trigger(evento, payload = {}) {
      const w = window.innerWidth || 1280;
      const h = window.innerHeight || 720;
      if (evento === "TSUNAMI") {
        spawnTsunamiWave();
      } else if (evento === "VULCAO") {
        spawnVolcanoEruption(w, h);
      } else if (evento === "TERREMOTO") {
        triggerEarthquake(payload.epicenterId ?? 30, payload.tiles);
        stopQuakePaneLoop();
        startQuakePaneLoop(1800);
      }
      ensureLoop();
    },

    syncState({ view, universeId, themeId, cataclysmKind, cataclysmSeq, epicenterId, tiles }) {
      state.inGame = view === "game";
      state.universeId = universeId || "";
      state.themeId = themeId || "";
      state.cataclysmKind = cataclysmKind || "";

      if (state.inGame && state.universeId === "ira-de-gaia" && cataclysmSeq && cataclysmSeq !== state.lastCataclysmSeqSeen) {
        state.lastCataclysmSeqSeen = cataclysmSeq;
        if (cataclysmKind && cataclysmKind !== state.lastTriggeredKind) {
          state.lastTriggeredKind = cataclysmKind;
          if (cataclysmKind === "tsunami") this.trigger("TSUNAMI");
          else if (cataclysmKind === "vulcao") this.trigger("VULCAO");
          else if (cataclysmKind === "terremoto") this.trigger("TERREMOTO", { epicenterId, tiles });
        }
      }

      if (state.inGame && state.universeId === "ira-de-gaia" && state.cataclysmKind === "terremoto") {
        startQuakePaneLoop(1800);
      } else {
        stopQuakePaneLoop();
      }

      if (!state.inGame || state.universeId !== "ira-de-gaia") {
        state.lastTriggeredKind = "";
      }

      if (!state.inGame) {
        state.tsunamiWave = null;
        state.volcanoParticles = [];
      }
      ensureBoardSvgFilters();
      syncBoardSvgFilter(performance.now() * 0.001);
      ensureLoop();
    },
  };
})();
