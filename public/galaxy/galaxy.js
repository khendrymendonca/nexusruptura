(() => {
  "use strict";

  const btnPortal = document.getElementById("btnGalaxyIncursionPortal");
  const btnExit = document.getElementById("btnExitGalaxyView");
  const entryView = document.getElementById("entryView");
  const galaxyView = document.getElementById("galaxyView");
  const spaceCanvas = document.getElementById("galaxySpaceCanvas");

  if (!btnPortal || !galaxyView || !entryView) return;

  let isGalaxyOpen = false;
  let galaxyAudio = null;
  let fadeTimer = null;

  /* ==========================================================================
     TRILHA SONORA GALAXY INCURSION
     ========================================================================== */
  function ensureGalaxyAudio() {
    if (!galaxyAudio) {
      galaxyAudio = new Audio("galaxy/musica_galaxy.mp4");
      galaxyAudio.loop = true;
      galaxyAudio.preload = "auto";
    }
    return galaxyAudio;
  }

  function targetVolume() {
    if (window.NexusAudio && typeof window.NexusAudio.getMusicVol === "function") {
      return Math.max(0.18, Math.min(0.65, window.NexusAudio.getMusicVol() * 1.4));
    }
    return 0.25;
  }

  function isMuted() {
    return Boolean(window.NexusAudio && typeof window.NexusAudio.isMuted === "function" && window.NexusAudio.isMuted());
  }

  function syncAudio() {
    if (!galaxyAudio) return;
    galaxyAudio.muted = isMuted();
    if (!isGalaxyOpen) {
      if (fadeTimer) { clearInterval(fadeTimer); fadeTimer = null; }
      if (!galaxyAudio.paused) galaxyAudio.pause();
      return;
    }
    if (galaxyAudio.paused) {
      galaxyAudio.volume = 0.02;
      galaxyAudio.play().then(() => {
        if (fadeTimer) clearInterval(fadeTimer);
        const target = targetVolume();
        fadeTimer = setInterval(() => {
          if (!galaxyAudio || !isGalaxyOpen) {
            clearInterval(fadeTimer);
            fadeTimer = null;
            return;
          }
          const next = Math.min(target, galaxyAudio.volume + 0.025);
          galaxyAudio.volume = next;
          if (next >= target) {
            clearInterval(fadeTimer);
            fadeTimer = null;
          }
        }, 80);
      }).catch(() => {});
    } else {
      galaxyAudio.volume = targetVolume();
    }
  }

  /* ==========================================================================
     FUNDO ESPACIAL 3D (SpaceVoyageBackground - Estrelas, Planetas e Meteoros)
     ========================================================================== */
  const STAR_COLORS = ["#ffffff", "#dbeafe", "#e9d5ff", "#bae6fd", "#fde68a"];

  const spaceCfg = {
    speed: 0.4,
    starCount: 240,
    meteorRate: 0.015,
    maxDepth: 1000,
  };

  let spaceCtx = spaceCanvas ? spaceCanvas.getContext("2d") : null;
  let spaceRafId = 0;
  let spaceWidth = 0;
  let spaceHeight = 0;
  let spaceDpr = 1;
  let stars = [];
  let meteors = [];
  let spaceTime = 0;
  let spaceInitialized = false;

  function resizeSpaceCanvas() {
    if (!spaceCanvas || !spaceCtx) return;
    spaceWidth = window.innerWidth;
    spaceHeight = window.innerHeight;
    spaceDpr = Math.min(window.devicePixelRatio || 1, 2);
    spaceCanvas.width = Math.max(1, Math.floor(spaceWidth * spaceDpr));
    spaceCanvas.height = Math.max(1, Math.floor(spaceHeight * spaceDpr));
    spaceCanvas.style.width = `${spaceWidth}px`;
    spaceCanvas.style.height = `${spaceHeight}px`;
    spaceCtx.setTransform(spaceDpr, 0, 0, spaceDpr, 0, 0);
  }

  function createStar(randomZ = true) {
    const z = randomZ ? Math.random() * spaceCfg.maxDepth : spaceCfg.maxDepth;
    return {
      x: (Math.random() - 0.5) * spaceWidth * 2,
      y: (Math.random() - 0.5) * spaceHeight * 2,
      z,
      prevZ: z,
      color: STAR_COLORS[Math.floor(Math.random() * STAR_COLORS.length)],
      size: 0.7 + Math.random() * 1.4,
    };
  }

  function spawnMeteor() {
    const fromTop = Math.random() > 0.35;
    const startX = fromTop ? Math.random() * spaceWidth * 1.2 : spaceWidth + 40;
    const startY = fromTop ? -40 : Math.random() * spaceHeight * 0.6;
    const angle = (130 + Math.random() * 25) * (Math.PI / 180);
    const velocity = 9 + Math.random() * 9;
    const isWarm = Math.random() > 0.7;

    meteors.push({
      x: startX,
      y: startY,
      vx: Math.cos(angle) * velocity,
      vy: Math.sin(angle) * velocity,
      length: 70 + Math.random() * 110,
      life: 0,
      maxLife: 45 + Math.random() * 35,
      color: isWarm ? "#fdba74" : "#7dd3fc",
      width: 1.2 + Math.random() * 1.4,
    });
  }

  function initSpaceEntities() {
    resizeSpaceCanvas();
    stars = Array.from({ length: spaceCfg.starCount }, () => createStar(true));
    meteors = [];
    spaceInitialized = true;
  }

  function renderSpaceFrame() {
    if (!isGalaxyOpen || !spaceCtx) return;
    const ctx = spaceCtx;
    spaceTime += 0.004;

    ctx.fillStyle = "#060713";
    ctx.fillRect(0, 0, spaceWidth, spaceHeight);

    const drawNebula = (cx, cy, r, color) => {
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, color);
      g.addColorStop(1, "transparent");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, spaceWidth, spaceHeight);
    };

    drawNebula(
      spaceWidth * 0.22 + Math.sin(spaceTime) * 35,
      spaceHeight * 0.28 + Math.cos(spaceTime * 0.8) * 25,
      Math.max(spaceWidth, spaceHeight) * 0.5,
      "rgba(88, 28, 135, 0.22)"
    );
    drawNebula(
      spaceWidth * 0.78 + Math.cos(spaceTime * 0.7) * 30,
      spaceHeight * 0.78 + Math.sin(spaceTime * 0.9) * 20,
      Math.max(spaceWidth, spaceHeight) * 0.45,
      "rgba(180, 83, 9, 0.14)"
    );
    drawNebula(
      spaceWidth * 0.5,
      spaceHeight * 0.5,
      Math.max(spaceWidth, spaceHeight) * 0.35,
      "rgba(14, 165, 233, 0.08)"
    );

    const cx = spaceWidth / 2;
    const cy = spaceHeight / 2;
    const fov = 420;

    for (const s of stars) {
      s.prevZ = s.z;
      s.z -= spaceCfg.speed * 4.5;

      if (s.z <= 1) {
        const fresh = createStar(false);
        s.x = fresh.x;
        s.y = fresh.y;
        s.z = fresh.z;
        s.prevZ = fresh.z;
        continue;
      }

      const sx = cx + (s.x / s.z) * fov;
      const sy = cy + (s.y / s.z) * fov;
      const px = cx + (s.x / s.prevZ) * fov;
      const py = cy + (s.y / s.prevZ) * fov;

      if (sx < -20 || sx > spaceWidth + 20 || sy < -20 || sy > spaceHeight + 20) {
        const fresh = createStar(false);
        s.x = fresh.x;
        s.y = fresh.y;
        s.z = fresh.z;
        s.prevZ = fresh.z;
        continue;
      }

      const depthRatio = 1 - s.z / spaceCfg.maxDepth;
      const alpha = Math.min(1, depthRatio * 1.4);
      const radius = s.size * (0.4 + depthRatio * 1.4);

      if (depthRatio > 0.55) {
        ctx.strokeStyle = s.color;
        ctx.globalAlpha = alpha * 0.45;
        ctx.lineWidth = radius * 0.8;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(sx, sy);
        ctx.stroke();
      }

      ctx.fillStyle = s.color;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (Math.random() < spaceCfg.meteorRate && meteors.length < 4) {
      spawnMeteor();
    }

    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      m.x += m.vx;
      m.y += m.vy;
      m.life += 1;

      const progress = m.life / m.maxLife;
      const alpha = progress < 0.2 ? progress / 0.2 : 1 - (progress - 0.2) / 0.8;

      if (m.life >= m.maxLife) {
        meteors.splice(i, 1);
        continue;
      }

      const mag = Math.hypot(m.vx, m.vy);
      const tailX = m.x - (m.vx / mag) * m.length;
      const tailY = m.y - (m.vy / mag) * m.length;

      const grad = ctx.createLinearGradient(m.x, m.y, tailX, tailY);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.25, m.color);
      grad.addColorStop(1, "transparent");

      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.strokeStyle = grad;
      ctx.lineWidth = m.width;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(tailX, tailY);
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = m.color;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.width * 1.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    spaceRafId = requestAnimationFrame(renderSpaceFrame);
  }

  function startSpaceVoyage() {
    if (!spaceCanvas || !spaceCtx) return;
    if (!spaceInitialized) initSpaceEntities();
    else resizeSpaceCanvas();
    if (!spaceRafId) {
      spaceRafId = requestAnimationFrame(renderSpaceFrame);
    }
  }

  function stopSpaceVoyage() {
    if (spaceRafId) {
      cancelAnimationFrame(spaceRafId);
      spaceRafId = 0;
    }
  }

  window.addEventListener("resize", () => {
    if (isGalaxyOpen) resizeSpaceCanvas();
  }, { passive: true });

  /* ==========================================================================
     NAVEGAÇÃO PORTAL GALAXY INCURSION
     ========================================================================== */
  function openGalaxyView() {
    isGalaxyOpen = true;
    entryView.classList.add("hidden");
    galaxyView.classList.remove("hidden");
    galaxyView.setAttribute("aria-hidden", "false");
    if (window.NexusHexBg && typeof window.NexusHexBg.syncVisibility === "function") {
      window.NexusHexBg.syncVisibility();
    }
    if (window.NexusAudio && typeof window.NexusAudio.pauseMusic === "function") {
      window.NexusAudio.pauseMusic();
    }
    startSpaceVoyage();
    ensureGalaxyAudio();
    syncAudio();
  }

  function closeGalaxyView() {
    isGalaxyOpen = false;
    stopSpaceVoyage();
    syncAudio();
    if (galaxyAudio) galaxyAudio.currentTime = 0;
    galaxyView.classList.add("hidden");
    galaxyView.setAttribute("aria-hidden", "true");
    entryView.classList.remove("hidden");
    if (window.NexusHexBg && typeof window.NexusHexBg.syncVisibility === "function") {
      window.NexusHexBg.syncVisibility();
    }
    if (window.NexusAudio && typeof window.NexusAudio.resumeMusic === "function") {
      window.NexusAudio.resumeMusic();
    }
  }

  btnPortal.addEventListener("click", openGalaxyView);
  if (btnExit) btnExit.addEventListener("click", closeGalaxyView);

  window.NexusGalaxy = {
    open: openGalaxyView,
    close: closeGalaxyView,
    isOpen: () => isGalaxyOpen,
    syncAudio,
  };
})();
