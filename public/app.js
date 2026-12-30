/**
 * NEXUS: RUPTURA · ONLINE — Cliente Multiplayer Limpo
 * - Tela Inicial em 2 etapas (Logo + ONLINE -> Nome -> Abrir nova sala ou Entrar em sala existente)
 * - Lobby com personagens travados (exclusivos), Universo Inicial fixo em "O Alerta"
 * - Apenas as artes dos personagens + textos atualizados de Habilidade e Despertar Nexus (sem usar imagens de cartas antigas)
 * - Persistência contra F5 no localStorage + Sincronização 300ms
 */

(function () {
  const TILES = window.NEXUS_TILES || [];
  const CHARACTERS = window.NEXUS_CHARACTERS || [];
  const THEMES = window.NEXUS_THEMES || {};
  const UNIVERSES = window.NEXUS_UNIVERSES || [];
  const EVENTS_BY_UNIVERSE = window.NEXUS_EVENTS || {};

  const STORAGE_KEY = "nexus_room_identities_v1";
  const NICKNAME_KEY = "nexus_last_nickname_v1";
  const INTRO_DONE_KEY = "nexus_intro_done_v1";
  const HORIZON_MODE_KEY = "nexus_horizon_mode_v1";

  const SVG_DIE_PIPS = {
    1: [[15, 15]],
    2: [[8, 8], [22, 22]],
    3: [[8, 8], [15, 15], [22, 22]],
    4: [[8, 8], [22, 8], [8, 22], [22, 22]],
    5: [[8, 8], [22, 8], [15, 15], [8, 22], [22, 22]],
    6: [[8, 7], [22, 7], [8, 15], [22, 15], [8, 23], [22, 23]],
  };

  const CUBE_FACES = [
    { cls: "front",  val: 1 },
    { cls: "back",   val: 2 },
    { cls: "right",  val: 3 },
    { cls: "left",   val: 4 },
    { cls: "top",    val: 5 },
    { cls: "bottom", val: 6 },
  ];

  /* ==========================================================================
     1. IDENTIDADES SALVAS NO NAVEGADOR (ANTI-F5)
     ========================================================================== */
  function readIdentities() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function getRoomIdentity(code) {
    const clean = String(code || "").toUpperCase().trim();
    return readIdentities()[clean] || null;
  }

  function setRoomIdentity(code, identity) {
    try {
      const clean = String(code || "").toUpperCase().trim();
      const all = readIdentities();
      all[clean] = { ...identity, updatedAt: Date.now() };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch {}
  }

  function removeRoomIdentity(code) {
    try {
      const clean = String(code || "").toUpperCase().trim();
      const all = readIdentities();
      delete all[clean];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch {}
  }

  function parseRoomCodeFromInput(input) {
    const raw = String(input || "").trim();
    if (!raw) return "";
    try {
      if (raw.includes("room=")) {
        const u = new URL(raw, location.origin);
        const c = u.searchParams.get("room");
        if (c) return c.toUpperCase().replace(/[^A-Z0-9]/g, "");
      }
    } catch {}
    return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  /* ==========================================================================
     2. ESTADO LOCAL & CÂMERA
     ========================================================================== */
  const app = {
    view: "entry", // 'entry' | 'lobby' | 'game'
    nickname: "",
    roomCode: "",
    token: "",
    youId: null,
    isHost: false,
    networkInfo: null,
    revision: -1,
    room: null,
    table: null,
    pollTimer: null,
    lastActivePlayerId: null,
    inspectedCharId: "orion",
    inspectedRightPlayerId: null,
    lastRupturePromptSeqSeen: 0,
    lastAnimatedEventSeqSeen: 0,
    lastUniverseTransitionSeqSeen: 0,
    musicRevealedTransitionSeq: 0,
    lastQuakeAnimSeqSeen: 0,
    lastRuptureAlertSeqSeen: 0,
    pendingQuakeLaunch: null,
    openStreamRooms: [],
    trainingMode: false,
    trainingStep: "welcome_roll",
    trainingHudCollapsed: false,
    trainingUniverseShown: false,
    rouletteInterval: null,
    activePointers: new Map(),
    pinchInitialDist: null,
    pinchInitialScale: 1,

    cam: {
      movable: false,
      tilt: 0,
      rotation: 0,
      scale: 0.72,
      x: 0,
      y: 0,
      panning: null,
    },

    draggingPawn: null,

    customStyle: {
      bgImage: "assets/bg_multiverso_clean.jpg",
      bgOverlayOpacity: 0.08,
      useSpecialTextures: true,
      showTrailLine: false,
      showRuptureNumbers: false,
      hexScale: 1.0,
      hexOpacity: 0.78,
      strokeWidth: 3.5,
    },
  };

  const els = {};

  function cacheElements() {
    els.entryView = document.getElementById("entryView");
    els.lobbyView = document.getElementById("lobbyView");
    els.gameView = document.getElementById("gameView");
    els.globalFeedback = document.getElementById("globalFeedback");

    // Passo 1, 2 e 3 da Tela Inicial Cinematográfica
    els.stepNameForm = document.getElementById("stepNameForm");
    els.inpNickname = document.getElementById("inpNickname");
    els.stepBriefingBox = document.getElementById("stepBriefingBox");
    els.btnBriefingYes = document.getElementById("btnBriefingYes");
    els.btnBriefingBack = document.getElementById("btnBriefingBack");
    els.stepActionBox = document.getElementById("stepActionBox");
    els.lblPlayerGreeting = document.getElementById("lblPlayerGreeting");
    els.btnChangeName = document.getElementById("btnChangeName");
    els.btnQuickCreateRoom = document.getElementById("btnQuickCreateRoom");
    els.joinCodeForm = document.getElementById("joinCodeForm");
    els.inpRoomCode = document.getElementById("inpRoomCode");
    els.savedRoomsWrap = document.getElementById("savedRoomsWrap");
    els.savedRoomsList = document.getElementById("savedRoomsList");

    // Overlay Cinematográfico de Início de Missão
    els.missionIntroOverlay = document.getElementById("missionIntroOverlay");
    els.missionStageLoading = document.getElementById("missionStageLoading");
    els.missionStageBrief = document.getElementById("missionStageBrief");
    els.missionProgressBar = document.getElementById("missionProgressBar");
    els.missionIntroTitle = document.getElementById("missionIntroTitle");
    els.missionIntroAgents = document.getElementById("missionIntroAgents");
    els.missionIntroLuck = document.getElementById("missionIntroLuck");
    els.btnSkipMissionIntro = document.getElementById("btnSkipMissionIntro");

    // Lobby
    els.lobbyCodePill = document.getElementById("lobbyCodePill");
    els.lobbyInviteCode = document.getElementById("lobbyInviteCode");
    els.btnCopyRoomCode = document.getElementById("btnCopyRoomCode");
    els.btnCopyInvite = document.getElementById("btnCopyInvite");
    els.btnBackToDirectory = document.getElementById("btnBackToDirectory");
    els.lobbyCharModeBar = document.getElementById("lobbyCharModeBar");
    els.lobbyCharModeDesc = document.getElementById("lobbyCharModeDesc");
    els.lobbyCharModeControls = document.getElementById("lobbyCharModeControls");
    els.btnModeChooseChar = document.getElementById("btnModeChooseChar");
    els.btnModeRandomChar = document.getElementById("btnModeRandomChar");
    els.lobbyCharModeGuestBadge = document.getElementById("lobbyCharModeGuestBadge");
    els.lobbyRandomModeBanner = document.getElementById("lobbyRandomModeBanner");
    els.lobbyDetailCard = document.getElementById("lobbyDetailCard");
    els.lobbyListCard = document.getElementById("lobbyListCard");
    els.lobbyPlayerCount = document.getElementById("lobbyPlayerCount");
    els.btnAddExtraAgent = document.getElementById("btnAddExtraAgent");
    els.btnShuffleTurnOrder = document.getElementById("btnShuffleTurnOrder");
    els.lobbyPlayersList = document.getElementById("lobbyPlayersList");
    els.lobbyCharactersGrid = document.getElementById("lobbyCharactersGrid");
    els.lobbyCharDetail = document.getElementById("lobbyCharDetail");
    els.btnLobbyReady = document.getElementById("btnLobbyReady");
    els.lobbyGuestWaitNotice = document.getElementById("lobbyGuestWaitNotice");
    els.btnLobbyStartSimulator = document.getElementById("btnLobbyStartSimulator");
    els.btnLobbyStartPlaytest = document.getElementById("btnLobbyStartPlaytest");

    // Mesa Topbar & Dados na Mesa
    els.roundCounterText = document.getElementById("roundCounterText");
    els.tableRoomCodeLabel = document.getElementById("tableRoomCodeLabel");
    els.btnTableCopyCode = document.getElementById("btnTableCopyCode");
    els.btnTableCopyLink = document.getElementById("btnTableCopyLink");
    els.topTurnOrderBar = document.getElementById("topTurnOrderBar");
    els.tableDiceTray = document.getElementById("tableDiceTray");
    els.tableDiceClickArea = document.getElementById("tableDiceClickArea");
    els.btnToggleDiceCount = document.getElementById("btnToggleDiceCount");
    els.btnSetDice1 = document.getElementById("btnSetDice1");
    els.btnSetDice2 = document.getElementById("btnSetDice2");
    els.btnMobileDiceToggle = document.getElementById("btnMobileDiceToggle");
    els.btnRollDice = document.getElementById("btnRollDice");
    els.cubeMoveDie1 = document.getElementById("cubeMoveDie1");
    els.cubeMoveDie2 = document.getElementById("cubeMoveDie2");
    els.diceSummaryText = document.getElementById("diceSummaryText");
    els.diceSumValue = document.getElementById("diceSumValue");
    els.btnRollEventTop = document.getElementById("btnRollEventTop");
    els.cubeEventDie1 = document.getElementById("cubeEventDie1");
    els.cubeEventDie2 = document.getElementById("cubeEventDie2");
    els.topEventStatusText = document.getElementById("topEventStatusText");
    els.btnNextTurnSidebar = document.getElementById("btnNextTurnSidebar");

    // Câmera & Menu
    els.btnCamZoomOut = document.getElementById("btnCamZoomOut");
    els.btnCamZoomIn = document.getElementById("btnCamZoomIn");
    els.btnCamTilt = document.getElementById("btnCamTilt");
    els.btnCamRotateLeft = document.getElementById("btnCamRotateLeft");
    els.btnCamRotateRight = document.getElementById("btnCamRotateRight");
    els.btnCamReset = document.getElementById("btnCamReset");
    els.btnSwitchModeToggle = document.getElementById("btnSwitchModeToggle");
    els.lblSwitchMode = document.getElementById("lblSwitchMode");
    els.btnReturnLobby = document.getElementById("btnReturnLobby");
    els.btnResetPlayers = document.getElementById("btnResetPlayers");
    els.btnLobbyCloseSession = document.getElementById("btnLobbyCloseSession");
    els.btnTableCloseSession = document.getElementById("btnTableCloseSession");

    // Tabuleiro
    els.boardViewport = document.getElementById("boardViewport");
    els.mesa3d = document.getElementById("mesa3d");
    els.boardBgLayer = document.getElementById("boardBgLayer");
    els.boardTintOverlay = document.getElementById("boardTintOverlay");
    els.boardSvg = document.getElementById("boardSvg");
    els.standeesLayer = document.getElementById("standeesLayer");
    els.turnNoticeBanner = document.getElementById("turnNoticeBanner");
    els.turnNoticeText = document.getElementById("turnNoticeText");

    // Lateral / HUD Esquerdo e Direito
    els.leftUniverseDock = document.getElementById("leftUniverseDock");
    els.leftUniverseTitleText = document.getElementById("leftUniverseTitleText");
    els.leftUniverseBody = document.getElementById("leftUniverseBody");
    els.btnToggleLeftHud = document.getElementById("btnToggleLeftHud");
    els.leftUniverseModulatorsList = document.getElementById("leftUniverseModulatorsList");
    els.universeDescriptionBox = document.getElementById("universeDescriptionBox");
    els.allPlayersRollsStrip = document.getElementById("allPlayersRollsStrip");
    els.rightDiceDock = document.getElementById("rightDiceDock");
    els.universeSelect = document.getElementById("universeSelect");
    els.btnOpenUniverseInfo = document.getElementById("btnOpenUniverseInfo");
    els.btnOpenEventsTable = document.getElementById("btnOpenEventsTable");
    els.universeObjectiveBar = document.getElementById("universeObjectiveBar");
    els.specialMechanicsWrap = document.getElementById("specialMechanicsWrap");
    els.meteorTrackSection = document.getElementById("meteorTrackSection");
    els.meteorStatusLabel = document.getElementById("meteorStatusLabel");
    els.meteorDestructionInfo = document.getElementById("meteorDestructionInfo");
    els.btnMeteorPrev = document.getElementById("btnMeteorPrev");
    els.btnMeteorNext = document.getElementById("btnMeteorNext");
    els.btnMeteorReset = document.getElementById("btnMeteorReset");
    els.meteorTrackGrid = document.getElementById("meteorTrackGrid");
    els.tokensBarSection = document.getElementById("tokensBarSection");
    els.tokensStatusText = document.getElementById("tokensStatusText");
    els.btnSpawnTokens = document.getElementById("btnSpawnTokens");
    els.btnClearTokens = document.getElementById("btnClearTokens");
    els.eventPanelCard = document.getElementById("eventPanelCard");
    els.eventUniverseLabel = document.getElementById("eventUniverseLabel");
    els.eventEffectBox = document.getElementById("eventEffectBox");
    els.playersCountLabel = document.getElementById("playersCountLabel");
    els.playersList = document.getElementById("playersList");

    // Modais
    els.cardPreviewModal = document.getElementById("cardPreviewModal");
    els.cardPreviewBackdrop = document.getElementById("cardPreviewBackdrop");
    els.cardPreviewTitle = document.getElementById("cardPreviewTitle");
    els.cardPreviewImg = document.getElementById("cardPreviewImg");
    els.cardPreviewAbilityUsage = document.getElementById("cardPreviewAbilityUsage");
    els.cardPreviewAbilityText = document.getElementById("cardPreviewAbilityText");
    els.cardPreviewAwakeningUsage = document.getElementById("cardPreviewAwakeningUsage");
    els.cardPreviewAwakeningText = document.getElementById("cardPreviewAwakeningText");
    els.btnCloseCardPreview = document.getElementById("btnCloseCardPreview");

    els.heroAbilitiesModal = document.getElementById("heroAbilitiesModal");
    els.heroAbilitiesBackdrop = document.getElementById("heroAbilitiesBackdrop");
    els.heroAbilitiesModalTitle = document.getElementById("heroAbilitiesModalTitle");
    els.heroAbilitiesModalBody = document.getElementById("heroAbilitiesModalBody");
    els.btnCloseHeroAbilities = document.getElementById("btnCloseHeroAbilities");

    els.universeInfoModal = document.getElementById("universeInfoModal");
    els.universeInfoBackdrop = document.getElementById("universeInfoBackdrop");
    els.universeInfoModalTitle = document.getElementById("universeInfoModalTitle");
    els.universeInfoModalBody = document.getElementById("universeInfoModalBody");
    els.btnCloseUniverseInfo = document.getElementById("btnCloseUniverseInfo");

    els.eventsTableModal = document.getElementById("eventsTableModal");
    els.eventsTableBackdrop = document.getElementById("eventsTableBackdrop");
    els.eventsTableModalTitle = document.getElementById("eventsTableModalTitle");
    els.btnCloseEventsTable = document.getElementById("btnCloseEventsTable");
    els.eventsTableModalList = document.getElementById("eventsTableModalList");

    els.btnMobileDrawerToggle = document.getElementById("btnMobileDrawerToggle");
    els.sidebarEl = document.querySelector("#gameView .sidebar");

    els.useAbilityModal = document.getElementById("useAbilityModal");
    els.useAbilityBackdrop = document.getElementById("useAbilityBackdrop");
    els.useAbilityModalTitle = document.getElementById("useAbilityModalTitle");
    els.btnCloseUseAbility = document.getElementById("btnCloseUseAbility");
    els.useAbilityModalBody = document.getElementById("useAbilityModalBody");

    els.ruptureRouletteModal = document.getElementById("ruptureRouletteModal");
    els.ruptureRouletteBackdrop = document.getElementById("ruptureRouletteBackdrop");
    els.ruptureModalTitle = document.getElementById("ruptureModalTitle");
    els.ruptureModalSub = document.getElementById("ruptureModalSub");
    els.btnCloseRuptureModal = document.getElementById("btnCloseRuptureModal");
    els.modalEventDie1 = document.getElementById("modalEventDie1");
    els.modalEventDie2 = document.getElementById("modalEventDie2");
    els.ruptureRollControls = document.getElementById("ruptureRollControls");
    els.ruptureEventsGrid = document.getElementById("ruptureEventsGrid");
    els.ruptureResultPanel = document.getElementById("ruptureResultPanel");

    // HUD do Meteoro e Canhão Ablon-13 (Grid lado a lado acima do mapa)
    els.ablonHudGrid = document.getElementById("ablonHudGrid");
    els.overdriveHudGrid = document.getElementById("overdriveHudGrid");
    els.overdrivePasswordCard = document.getElementById("overdrivePasswordCard");
    els.overdriveAlertsCard = document.getElementById("overdriveAlertsCard");
    els.holoBgCanvas = document.getElementById("holo-bg-canvas");
    els.bottomMeteorHud = document.getElementById("bottomMeteorHud");
    els.bottomMeteorVal = document.getElementById("bottomMeteorVal");
    els.bottomMeteorSub = document.getElementById("bottomMeteorSub");
    els.bottomMeteorBonusBadge = document.getElementById("bottomMeteorBonusBadge");
    els.bottomMeteorRuptureBadge = document.getElementById("bottomMeteorRuptureBadge");
    els.btnBottomMeteorPrev = document.getElementById("btnBottomMeteorPrev");
    els.btnBottomMeteorNext = document.getElementById("btnBottomMeteorNext");
    els.bottomMeteorSteps = document.getElementById("bottomMeteorSteps");

    // Modal de Animação de Troca de Universo (Hexágono + Regras + Confirmação Coletiva)
    els.universeTransitionModal = document.getElementById("universeTransitionModal");
    els.universeTransitionBackdrop = document.getElementById("universeTransitionBackdrop");
    els.hexRouletteStage = document.getElementById("hexRouletteStage");
    els.hexRouletteKicker = document.getElementById("hexRouletteKicker");
    els.hexRouletteSub = document.getElementById("hexRouletteSub");
    els.hexRouletteWrap = document.getElementById("hexRouletteWrap");
    els.hexRouletteIcon = document.getElementById("hexRouletteIcon");
    els.hexRouletteName = document.getElementById("hexRouletteName");
    els.hexRouletteStatusTag = document.getElementById("hexRouletteStatusTag");
    els.hexRoulettePoolList = document.getElementById("hexRoulettePoolList");
    els.universeRulesDialog = document.getElementById("universeRulesDialog");
    els.universePortalVfx = document.getElementById("universePortalVfx");
    els.universeTransitionKicker = document.getElementById("universeTransitionKicker");
    els.universeTransitionTitle = document.getElementById("universeTransitionTitle");
    els.universeTransitionSubtitle = document.getElementById("universeTransitionSubtitle");
    els.universeQuakeBanner = document.getElementById("universeQuakeBanner");
    els.universeTransitionRulesBox = document.getElementById("universeTransitionRulesBox");
    els.universeConfirmSection = document.getElementById("universeConfirmSection");
    els.universeConfirmCounter = document.getElementById("universeConfirmCounter");
    els.universeConfirmPlayersList = document.getElementById("universeConfirmPlayersList");
    els.btnConfirmUniverseRules = document.getElementById("btnConfirmUniverseRules");
    els.btnForceConfirmAll = document.getElementById("btnForceConfirmAll");
    els.universeManualFooter = document.getElementById("universeManualFooter");
    els.btnApplyDimensionalQuake = document.getElementById("btnApplyDimensionalQuake");
    els.quakeWaitingNotice = document.getElementById("quakeWaitingNotice");
    els.btnCloseUniverseTransition = document.getElementById("btnCloseUniverseTransition");

    // Modal Admin de Gerenciamento de Salas
    els.btnOpenAdminRooms = document.getElementById("btnOpenAdminRooms");
    els.btnOpenAdminRoomsInline = document.getElementById("btnOpenAdminRoomsInline");
    els.adminRoomsModal = document.getElementById("adminRoomsModal");
    els.adminRoomsBackdrop = document.getElementById("adminRoomsBackdrop");
    els.btnCloseAdminRooms = document.getElementById("btnCloseAdminRooms");
    els.adminAuthForm = document.getElementById("adminAuthForm");
    els.inpAdminPassword = document.getElementById("inpAdminPassword");
    els.adminFeedback = document.getElementById("adminFeedback");
    els.adminRoomsPanel = document.getElementById("adminRoomsPanel");
    els.adminRoomsCount = document.getElementById("adminRoomsCount");
    els.btnAdminRefreshRooms = document.getElementById("btnAdminRefreshRooms");
    els.btnAdminCloseAllRooms = document.getElementById("btnAdminCloseAllRooms");
    els.adminPanelFeedback = document.getElementById("adminPanelFeedback");
    els.adminRoomsList = document.getElementById("adminRoomsList");
    els.adminLogsList = document.getElementById("adminLogsList");
    els.btnAdminExportAllJson = document.getElementById("btnAdminExportAllJson");
    els.btnAdminExportAllTxt = document.getElementById("btnAdminExportAllTxt");
    els.matchFinishModal = document.getElementById("matchFinishModal");
    els.matchFinishBadge = document.getElementById("matchFinishBadge");
    els.matchFinishHeadline = document.getElementById("matchFinishHeadline");
    els.matchFinishReason = document.getElementById("matchFinishReason");
    els.matchFinishMeta = document.getElementById("matchFinishMeta");
    els.matchFinishActions = document.getElementById("matchFinishActions");
    els.btnMatchPlayAgain = document.getElementById("btnMatchPlayAgain");
    els.btnMatchBackToLobby = document.getElementById("btnMatchBackToLobby");
    els.matchRematchVoteBox = document.getElementById("matchRematchVoteBox");
    els.matchVoteButtons = document.getElementById("matchVoteButtons");
    els.btnVoteKeepChars = document.getElementById("btnVoteKeepChars");
    els.btnVoteChangeChars = document.getElementById("btnVoteChangeChars");
    els.matchVoteStatus = document.getElementById("matchVoteStatus");
    els.matchVoteHostControls = document.getElementById("matchVoteHostControls");
    els.btnHostFinishVote = document.getElementById("btnHostFinishVote");
    els.matchPickRemainingBox = document.getElementById("matchPickRemainingBox");
    els.matchPickRemainingInfo = document.getElementById("matchPickRemainingInfo");
    els.matchRemainingCharsGrid = document.getElementById("matchRemainingCharsGrid");
    els.matchPickRemainingStatus = document.getElementById("matchPickRemainingStatus");
    els.matchPickHostControls = document.getElementById("matchPickHostControls");
    els.btnHostStartAfterPick = document.getElementById("btnHostStartAfterPick");
    els.matchFinishSpectatorNote = document.getElementById("matchFinishSpectatorNote");
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function setFeedback(msg, isError = false) {
    if (!els.globalFeedback) return;
    if (!msg) {
      els.globalFeedback.classList.add("hidden");
      return;
    }
    els.globalFeedback.textContent = msg;
    els.globalFeedback.dataset.error = String(isError);
    els.globalFeedback.classList.remove("hidden");
  }

  /* ==========================================================================
     3. API HTTP & COMANDOS
     ========================================================================== */
  function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function apiRequest(path, { method = "GET", token = "", data = null, retries = 2, timeoutMs = 10000 } = {}) {
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(path, {
          method,
          headers: {
            Accept: "application/json",
            ...(data ? { "Content-Type": "application/json" } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: data ? JSON.stringify(data) : undefined,
          cache: "no-store",
          signal: controller.signal,
        });

        const rawText = await res.text();
        let json = null;
        if (rawText && rawText.trim().length > 0) {
          try {
            json = JSON.parse(rawText);
          } catch {
            json = null;
          }
        }

        // Resposta vazia, truncada ou HTML de proxy/túnel (evita "Unexpected end of JSON input")
        if (!json || typeof json !== "object") {
          const isDeadTunnel = res.status === 404 || res.status === 502 || res.status === 530;
          const netErr = new Error(
            isDeadTunnel
              ? "Servidor indisponível neste link (verifique se o servidor está aberto ou se o link do túnel mudou)."
              : "Resposta incompleta da rede. Tente novamente."
          );
          netErr.status = res.status || 0;
          netErr.isTransient = true;
          throw netErr;
        }

        if (!res.ok) {
          const err = new Error(json.error || "Erro na operação.");
          err.status = res.status;
          err.roomClosed = Boolean(json.roomClosed);
          err.roomMissing = Boolean(json.roomMissing);
          err.sessionMismatch = Boolean(json.sessionMismatch);
          err.isTransient = [408, 429, 502, 503, 504].includes(res.status);
          throw err;
        }

        return json;
      } catch (err) {
        clearTimeout(timeout);
        if (err && (err.name === "AbortError" || err instanceof TypeError)) {
          const transient = new Error("Conexão instável com o servidor. Tentando novamente...");
          transient.isTransient = true;
          transient.status = 0;
          lastErr = transient;
        } else {
          lastErr = err;
        }

        if (lastErr && lastErr.isTransient && attempt < retries) {
          await waitMs(350 * (attempt + 1));
          continue;
        }
        throw lastErr;
      } finally {
        clearTimeout(timeout);
      }
    }
    throw lastErr || new Error("Falha de comunicação com o servidor.");
  }

  async function tryRecoverActiveRoom() {
    if (!app.roomCode || !app.token) return false;
    if (app.room && app.table) {
      try {
        const rec = await apiRequest(`/api/rooms/${app.roomCode}/recover`, {
          method: "POST",
          token: app.token,
          retries: 1,
          data: {
            snapshotRoom: app.room,
            snapshotTable: app.table,
            revision: app.revision,
            playerId: app.youId,
            token: app.token,
          },
        });
        if (rec && rec.room) {
          if (rec.token) app.token = rec.token;
          if (rec.playerId) app.youId = rec.playerId;
          setRoomIdentity(app.roomCode, {
            token: app.token,
            playerId: app.youId,
            name: app.nickname || "Jogador",
            roomName: rec.room.roomName,
          });
          applyServerPayload(rec, true);
          return true;
        }
      } catch (err) {
        if (err && err.roomClosed) throw err;
      }
    }
    // Fallback: tenta reconectar via join preservando o playerId/nickname
    try {
      const saved = getRoomIdentity(app.roomCode);
      const joined = await apiRequest(`/api/rooms/${app.roomCode}/join`, {
        method: "POST",
        token: app.token || saved?.token || "",
        retries: 1,
        data: {
          nickname: app.nickname || saved?.name || "Jogador",
          playerId: app.youId || saved?.playerId || undefined,
          spectator: app.spectator || undefined,
        },
      });
      if (joined && joined.room) {
        app.token = joined.token;
        app.youId = joined.playerId || joined.youId || app.youId;
        setRoomIdentity(app.roomCode, {
          token: app.token,
          playerId: app.youId,
          name: app.nickname || "Jogador",
          roomName: joined.room.roomName,
        });
        applyServerPayload(joined, true);
        return true;
      }
    } catch (err) {
      if (err && err.roomClosed) throw err;
    }
    return false;
  }

  async function sendCommand(type, payload = {}) {
    if (app.trainingMode) {
      return handleTrainingCommand(type, payload);
    }
    if (!app.roomCode || !app.token) return;
    if (app.spectator) return; // Espectadores só assistem
    const cmdId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
    try {
      const result = await apiRequest(`/api/rooms/${app.roomCode}/command`, {
        method: "POST",
        token: app.token,
        retries: 2,
        data: { type, cmdId, ...payload },
      });
      applyServerPayload(result);
      return result;
    } catch (err) {
      if (err && (err.roomMissing || err.sessionMismatch) && !err.roomClosed) {
        try {
          const recovered = await tryRecoverActiveRoom();
          if (recovered) {
            const retryRes = await apiRequest(`/api/rooms/${app.roomCode}/command`, {
              method: "POST",
              token: app.token,
              retries: 1,
              data: { type, cmdId, ...payload },
            });
            applyServerPayload(retryRes);
            return retryRes;
          }
        } catch {}
      }
      if (err && err.isTransient) {
        console.warn("[Nexus] Oscilação temporária ao enviar comando:", type, err.message);
        return;
      }
      alert(err.message || "Não foi possível realizar a ação.");
      throw err;
    }
  }

  /* ==========================================================================
     4. PROJEÇÃO 3D & CÂMERA
     ========================================================================== */
  function screenToPlane(matrix, x, y) {
    const a = matrix.m11 - x * matrix.m14;
    const b = matrix.m21 - x * matrix.m24;
    const c = x * matrix.m44 - matrix.m41;
    const d = matrix.m12 - y * matrix.m14;
    const e = matrix.m22 - y * matrix.m24;
    const f = y * matrix.m44 - matrix.m42;
    const determinant = a * e - b * d;
    if (Math.abs(determinant) < 1e-10) return null;
    return {
      x: (c * e - b * f) / determinant,
      y: (a * f - c * d) / determinant,
    };
  }

  function boardPointFromEvent(event) {
    const mesa = els.mesa3d;
    if (!mesa) return { x: 720, y: 405 };
    const style = getComputedStyle(mesa);
    const origin = style.transformOrigin.split(" ").map(parseFloat);
    const parent = mesa.offsetParent || els.boardViewport;
    const rect = parent.getBoundingClientRect();
    const point = screenToPlane(
      new DOMMatrix(style.transform),
      event.clientX - rect.left - parent.clientLeft - mesa.offsetLeft - origin[0],
      event.clientY - rect.top - parent.clientTop - mesa.offsetTop - origin[1]
    );
    return point
      ? { x: point.x + origin[0], y: point.y + origin[1] }
      : { x: mesa.offsetWidth / 2, y: mesa.offsetHeight / 2 };
  }

  let depthPending = false;
  function updateDepth() {
    if (depthPending) return;
    depthPending = true;
    requestAnimationFrame(() => {
      depthPending = false;
      if (!els.standeesLayer) return;
      const pieces = [...els.standeesLayer.querySelectorAll(".peca-standee")].map((el) => ({
        el,
        y: el.getBoundingClientRect().bottom,
      }));
      pieces.sort((a, b) => a.y - b.y || a.el.id.localeCompare(b.el.id));
      pieces.forEach(({ el }, idx) => {
        el.style.zIndex = String(20 + idx);
      });
    });
  }

  function applyCameraTransform() {
    const mesa = els.mesa3d;
    if (!mesa) return;
    const { x, y, tilt, scale, rotation } = app.cam;
    mesa.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) perspective(1800px) rotateX(${tilt}deg) scale(${scale}) rotate(${rotation}deg)`;
    mesa.style.setProperty("--piece-facing", `${-rotation}deg`);
    if (els.btnCamTilt) {
      els.btnCamTilt.classList.toggle("active", tilt > 0);
      els.btnCamTilt.textContent = tilt > 0 ? "3D" : "2D";
    }
    updateDepth();
  }

  function resetCameraHome() {
    if (!els.boardViewport) return;
    const isFs = Boolean(els.gameView && els.gameView.classList.contains("fullscreen-board-mode"));
    const rect = els.boardViewport.getBoundingClientRect();
    const vw = rect.width || els.boardViewport.clientWidth || window.innerWidth;
    const vh = rect.height || els.boardViewport.clientHeight || (isFs ? window.innerHeight : window.innerHeight - 48);
    if (vw < 20 || vh < 20) return;
    const padX = isFs ? 8 : 10;
    const padY = isFs ? 8 : 10;
    const maxScale = isFs ? 1.65 : 1.55;
    const fitScale = Math.max(0.24, Math.min(maxScale, Math.min((vw - padX) / 1440, (vh - padY) / 810)));
    app.cam.scale = Number(fitScale.toFixed(4));
    app.cam.x = 0;
    app.cam.y = app.cam.tilt > 0 ? 8 : 0;
    app.cam.rotation = 0;
    applyCameraTransform();
  }

  function zoomCamera(factor) {
    const next = Math.max(0.28, Math.min(1.65, app.cam.scale * factor));
    app.cam.x *= next / app.cam.scale;
    app.cam.y *= next / app.cam.scale;
    app.cam.scale = next;
    applyCameraTransform();
  }

  /* ==========================================================================
     5. CUBOS DE DADOS 3D
     ========================================================================== */
  function buildDieFaceSvg(value, isEvent = false) {
    const pipCol = isEvent ? "#facc15" : "#ffffff";
    const coords = SVG_DIE_PIPS[value] || SVG_DIE_PIPS[1];
    const circles = coords
      .map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="2.8" fill="${pipCol}" />`)
      .join("");
    return `<svg viewBox="0 0 30 30" width="24" height="24" aria-hidden="true">${circles}</svg>`;
  }

  function init3dCubeElement(sceneEl, isEvent = false) {
    if (!sceneEl) return;
    const cube = sceneEl.querySelector(".cube-3d");
    if (!cube) return;
    cube.innerHTML = CUBE_FACES.map(
      (f) => `<div class="cube-face ${f.cls}">${buildDieFaceSvg(f.val, isEvent)}</div>`
    ).join("");
  }

  function apply3dCubeRotation(sceneEl, rot) {
    if (!sceneEl || !rot) return;
    const cube = sceneEl.querySelector(".cube-3d");
    if (cube) {
      cube.style.transform = `rotateX(${rot.x}deg) rotateY(${rot.y}deg)`;
    }
  }

  /* ===== Ícones SVG Tech para todos os Universos ===== */
  const UNIVERSE_TECH_ICONS = {
    "o-alerta": `<svg class="uni-tech-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 21 7 21 17 12 22 3 17 3 7"/><circle cx="12" cy="12" r="3"/><path d="M12 6v2M12 16v2M6.8 9l1.7 1M15.5 14l1.7 1M17.2 9l-1.7 1M8.5 14l-1.7 1"/></svg>`,
    "a-praga": `<svg class="uni-tech-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="2.2"/><path d="M12 9.5A4.5 4.5 0 1 0 7.7 4.2M14.2 13.3A4.5 4.5 0 1 0 19.5 17.5M9.8 13.3A4.5 4.5 0 1 0 4.5 17.5"/><circle cx="12" cy="12" r="8.5" stroke-dasharray="3 3"/></svg>`,
    "ablon-13": `<svg class="uni-tech-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="15" cy="9" r="4.5"/><path d="M3 21l7.5-7.5M4 15l4-4M9 20l4-4"/><circle cx="15" cy="9" r="8" stroke-dasharray="2.5 3"/></svg>`,
    "overdrive": `<svg class="uni-tech-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>`,
    "ira-de-gaia": `<svg class="uni-tech-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3.5 12h4l2-4.5 3 9 2-4.5h6"/></svg>`,
    "elisia": `<svg class="uni-tech-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2l8 4v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10V6l8-4z"/><path d="M9 12l2 2 4-4"/></svg>`,
  };

  function getUniverseTechIcon(uid) {
    return UNIVERSE_TECH_ICONS[uid] || UNIVERSE_TECH_ICONS["o-alerta"];
  }

  /* ===== Dado do Cataclisma (Ira de Gaia) — Acrílico Translúcido + Ícones Tech ===== */
  const GAIA_TECH_ICONS = {
    terremoto: `<svg class="gaia-tech-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12h4l2-5 3 10 2.5-7 2 4H22"/><path d="M5 19h14" opacity="0.55"/></svg>`,
    vulcao: `<svg class="gaia-tech-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20L10 9h4l6 11H4z"/><path d="M12 9V4M9 5.5L7.5 3.5M15 5.5l1.5-2"/></svg>`,
    tsunami: `<svg class="gaia-tech-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 16c2.5-4.5 5.5-7 9-7 2.2 0 3.5 1.3 3.5 2.8 0 1.4-1.1 2.2-2.3 2.2-1 0-1.7-.6-1.7-1.5"/><path d="M2 19.5c3 0 4.5-1.5 7.5-1.5s4.5 1.5 7.5 1.5 3-1 5-1.5"/></svg>`,
    tornado: `<svg class="gaia-tech-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18M5 9h14M7.5 13h9M9.5 17h5M11.5 20.5h1.5"/></svg>`,
  };

  const GAIA_FACES = {
    1: { kind: "terremoto", name: "Terremoto", color: "#fbbf24", tint: "rgba(217, 119, 6, 0.34)" },
    2: { kind: "vulcao", name: "Erupção Vulcânica", color: "#f87171", tint: "rgba(220, 38, 38, 0.34)" },
    3: { kind: "vulcao", name: "Erupção Vulcânica", color: "#f87171", tint: "rgba(220, 38, 38, 0.34)" },
    4: { kind: "tsunami", name: "Tsunami", color: "#38bdf8", tint: "rgba(14, 165, 233, 0.34)" },
    5: { kind: "tsunami", name: "Tsunami", color: "#38bdf8", tint: "rgba(14, 165, 233, 0.34)" },
    6: { kind: "tornado", name: "Tornado", color: "#e2e8f0", tint: "rgba(168, 85, 247, 0.34)" },
  };

  const DUEL_SWORDS_SVG = `<svg class="gaia-tech-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 17.5L3 6V3h3l11.5 11.5"/><path d="M13 19l6-6M16 16l4 4M19 21l2-2"/><path d="M9.5 17.5L21 6V3h-3L6.5 14.5"/><path d="M11 19l-6-6M8 16l-4 4M5 21l-2-2"/></svg>`;

  function initDuelDie() {
    const scene = document.getElementById("cubeDuelDie");
    const cube = scene && scene.querySelector(".cube-3d");
    if (!cube) return;
    cube.innerHTML = CUBE_FACES.map((f) => {
      const isSwordFace = f.val === 1 || f.val === 6;
      const inner = isSwordFace
        ? `<span class="gaia-ico">${DUEL_SWORDS_SVG}</span>`
        : buildDieFaceSvg(f.val, true);
      return `<div class="cube-face ${f.cls} gaia-face duel-face" style="--gaia-tint:rgba(217, 119, 6, 0.36);--gaia-col:#fde047" title="Duelo Elísia (1 Dado)">${inner}</div>`;
    }).join("");
    cube.style.transform = "rotateX(-18deg) rotateY(28deg)";

    const zone = document.getElementById("duelZone");
    if (zone) {
      zone.addEventListener("click", openDuelPicker);
      zone.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          openDuelPicker();
        }
      });
    }
  }

  function initGaiaDie() {
    const scene = document.getElementById("cubeCataclysmDie");
    const cube = scene && scene.querySelector(".cube-3d");
    if (!cube) return;
    cube.innerHTML = CUBE_FACES.map((f) => {
      const g = GAIA_FACES[f.val];
      const svg = GAIA_TECH_ICONS[g.kind] || "";
      return `<div class="cube-face ${f.cls} gaia-face" style="--gaia-tint:${g.tint};--gaia-col:${g.color}" title="${g.name}"><span class="gaia-ico">${svg}</span></div>`;
    }).join("");
    const click = document.getElementById("cataclysmDieClick");
    if (click) click.addEventListener("click", () => sendCommand("table.rollCataclysm", {}));
  }

  function renderCataclysm(t) {
    const zone = document.getElementById("cataclysmZone");
    if (!zone) return;
    const isGaia = t.activeUniverseId === "ira-de-gaia";
    zone.classList.toggle("hidden", !isGaia);
    if (!isGaia) return;
    zone.classList.toggle("pending", Boolean(t.cataclysmPending));
    const scene = document.getElementById("cubeCataclysmDie");
    if (t.cataclysmDie) apply3dCubeRotation(scene, t.cataclysmDie.rotation);
    const status = document.getElementById("cataclysmStatus");
    const ac = t.activeCataclysm;
    if (status) {
      if (t.cataclysmPending) {
        status.innerHTML = `<span class="cat-pending-tag">ROLE AGORA</span>`;
      } else if (ac) {
        const svg = GAIA_TECH_ICONS[ac.kind] || "";
        status.innerHTML = `
          <div class="cat-active-stack">
            <span class="cat-active-chip">${svg}<span>${escapeHtml(ac.title)}</span></span>
            ${ac.effect ? `<span class="cat-active-effect">${escapeHtml(ac.effect)}</span>` : ""}
          </div>
        `;
      } else {
        status.textContent = "Fim de rodada";
      }
    }
    zone.title = ac ? `${ac.title}: ${ac.effect}` : "Dado do Cataclisma — role ao fim de cada rodada";
    // Aviso na tela para TODOS quando um cataclisma é rolado
    if (app.cataclysmSeqSeen === undefined) app.cataclysmSeqSeen = ac ? ac.seq : 0;
    if (ac && ac.seq > app.cataclysmSeqSeen) {
      app.cataclysmSeqSeen = ac.seq;
      playCataclysmCenterRoll(ac, t.cataclysmDie?.rotation);
    }
  }

  function playCataclysmCenterRoll(ac, finalRot) {
    document.getElementById("cataclysmStageOverlay")?.remove();
    app.cataclysmOverlayActive = true;
    const overlay = document.createElement("div");
    overlay.id = "cataclysmStageOverlay";
    overlay.className = `cataclysm-stage-overlay kind-${ac.kind || "tornado"}`;

    const facesHtml = CUBE_FACES.map((f) => {
      const g = GAIA_FACES[f.val];
      const svg = GAIA_TECH_ICONS[g.kind] || "";
      return `<div class="cube-face ${f.cls} gaia-face" style="--gaia-tint:${g.tint};--gaia-col:${g.color}"><span class="gaia-ico">${svg}</span></div>`;
    }).join("");

    overlay.innerHTML = `
      <div class="cataclysm-stage-card">
        <span class="cataclysm-stage-kicker">IRA DE GAIA · CATACLISMA</span>
        <div class="cataclysm-stage-die-wrap">
          <div class="scene-3d scene-cataclysm-big gaia-die">
            <div class="cube-3d" id="stageCataclysmCube">${facesHtml}</div>
          </div>
        </div>
        <div class="cataclysm-stage-result" id="stageCataclysmResult">
          <strong>${escapeHtml(ac.title.toUpperCase())}</strong>
          <span>${escapeHtml(ac.effect)}</span>
          <small>rolado por ${escapeHtml(ac.rollerName || "Agente")}</small>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const cube = overlay.querySelector("#stageCataclysmCube");
    const resultBox = overlay.querySelector("#stageCataclysmResult");

    // Começa em um ângulo inicial diferente e gira com suspense até parar no cataclisma sorteado
    if (cube) {
      const targetX = finalRot ? finalRot.x : 720;
      const targetY = finalRot ? finalRot.y : 720;
      cube.style.transition = "none";
      cube.style.transform = `rotateX(${targetX - 760}deg) rotateY(${targetY - 900}deg)`;
      void cube.offsetWidth;
      cube.style.transition = "transform 1.55s cubic-bezier(0.14, 0.86, 0.24, 1)";
      cube.style.transform = `rotateX(${targetX}deg) rotateY(${targetY}deg)`;
    }

    let autoCloseTimer = null;
    const closeStage = () => {
      clearTimeout(revealTimer);
      if (autoCloseTimer) clearTimeout(autoCloseTimer);
      overlay.classList.add("closing");
      setTimeout(() => {
        overlay.remove();
        app.cataclysmOverlayActive = false;
        if (app.view === "game" && app.table) {
          const gk = app.table.activeUniverseId === "ira-de-gaia" ? app.table.activeCataclysm?.kind || "" : "";
          const gSeq = app.table.activeUniverseId === "ira-de-gaia" ? app.table.activeCataclysm?.seq || 0 : 0;
          app.settledGaiaKind = gk;
          app.settledGaiaSeq = gSeq;
          renderBoardSvg();
          document.body.classList.toggle("gaia-tornado-storm", gk === "tornado");
          if (window.NexusFxEngine) {
            const activeP = app.room?.players?.[app.table.activePlayerIndex];
            window.NexusFxEngine.syncState({
              view: app.view,
              universeId: app.table.activeUniverseId,
              themeId: app.table.currentThemeId,
              cataclysmKind: gk,
              cataclysmSeq: gSeq,
              epicenterId: activeP ? activeP.position : 30,
              tiles: TILES,
            });
          }
          if (
            !app.tvMode &&
            !app.spectator &&
            !app.spectatorMode &&
            app.table.activeUniverseId === "ira-de-gaia" &&
            app.table.activeCataclysm &&
            app.table.activeCataclysm.volcanoPending
          ) {
            setTimeout(() => {
              sendCommand("table.applyCataclysmAfterStage", { seq: gSeq });
            }, 350);
          }
        }
      }, 450);
    };

    const revealTimer = setTimeout(() => {
      if (resultBox) resultBox.classList.add("revealed");
      overlay.classList.add("landed");
      autoCloseTimer = setTimeout(closeStage, 3000);
    }, 1520);

    overlay.addEventListener("click", () => {
      if (overlay.classList.contains("landed")) closeStage();
    });
  }

  /* ==========================================================================
     6. TELAS (ENTRY CINEMATOGRÁFICO EM 3 PASSOS -> LOBBY -> GAME)
     ========================================================================== */
  function clearMissionIntroTimers() {
    if (Array.isArray(app.missionIntroTimers)) {
      app.missionIntroTimers.forEach((id) => clearTimeout(id));
    }
    app.missionIntroTimers = [];
  }

  function closeMissionIntro() {
    clearMissionIntroTimers();
    if (!els.missionIntroOverlay || els.missionIntroOverlay.classList.contains("hidden")) return;
    els.missionIntroOverlay.classList.add("closing");
    const t = setTimeout(() => {
      if (els.missionIntroOverlay) {
        els.missionIntroOverlay.classList.add("hidden");
        els.missionIntroOverlay.classList.remove("closing");
      }
    }, 600);
    app.missionIntroTimers.push(t);
  }

  function playMissionIntro() {
    if (!els.missionIntroOverlay || !app.room) return;
    clearMissionIntroTimers();

    const activeUniId = (app.table && app.table.activeUniverseId) || "o-alerta";
    const uni = UNIVERSES.find((u) => u.id === activeUniId) || UNIVERSES[0];
    const missionName = uni ? uni.name : "O Alerta";

    const chosen = (app.room.players || []).filter((p) => p.hasChosenChar);
    const orderedPlayers = chosen.length ? chosen : app.room.players || [];
    const agentList = orderedPlayers.map(
      (p, idx) => `${idx + 1}º ${p.name}${p.hasChosenChar && p.charName ? ` (${p.charName})` : ""}`
    );
    const agentsText = agentList.length ? agentList.join(" · ") : app.nickname || "Agente";

    const rawTeam = String(app.room.roomName || "").trim();
    const teamLabel = rawTeam
      ? /^equipe\b/i.test(rawTeam)
        ? rawTeam
        : `Equipe ${rawTeam}`
      : "Equipe Nexus";

    const missionFullText = teamLabel.toUpperCase();
    if (els.missionIntroTitle) {
      els.missionIntroTitle.textContent = "";
      els.missionIntroTitle.classList.add("typewriter-mode", "typing");
    }
    if (els.missionIntroAgents) {
      els.missionIntroAgents.textContent = `Ordem Sorteada: ${agentsText}`;
      els.missionIntroAgents.classList.toggle("hidden", orderedPlayers.some((p) => p.hasChosenChar));
    }
    const squadGrid = document.getElementById("missionSquadGrid");
    if (squadGrid) {
      squadGrid.innerHTML = orderedPlayers
        .map((p, idx) => {
          const ch = CHARACTERS.find((c) => c.id === p.charId);
          const art = ch ? (ch.portrait || tableArtSrc(ch) || ch.art || ch.avatar) : "";
          const col = ch ? ch.color : "#38bdf8";
          const charTitle = ch ? ch.name : "Agente";
          return `
            <div class="mission-squad-card" style="--sq-col:${col};animation-delay:${idx * 170}ms">
              <span class="mission-squad-order">#${idx + 1}</span>
              <div class="mission-squad-art-wrap">
                ${art ? `<img src="${art}" alt="${escapeHtml(charTitle)}" class="mission-squad-art" />` : `<div class="mission-squad-art-ph">🎭</div>`}
              </div>
              <div class="mission-squad-char">${escapeHtml(charTitle)}</div>
              <div class="mission-squad-player">${escapeHtml(p.name || "Jogador")}</div>
            </div>`;
        })
        .join("");
    }
    if (els.missionIntroLuck) els.missionIntroLuck.classList.remove("visible");

    if (els.missionStageLoading) {
      els.missionStageLoading.classList.remove("hidden", "fade-out");
    }
    if (els.missionStageBrief) {
      els.missionStageBrief.classList.add("hidden");
      els.missionStageBrief.classList.remove("visible");
    }
    if (els.missionProgressBar) {
      els.missionProgressBar.classList.remove("running");
      void els.missionProgressBar.offsetWidth;
      els.missionProgressBar.classList.add("running");
    }

    els.missionIntroOverlay.classList.remove("hidden", "closing");

    app.missionIntroTimers.push(
      setTimeout(() => {
        if (els.missionStageLoading) els.missionStageLoading.classList.add("fade-out");
      }, 2000),
      setTimeout(() => {
        if (els.missionStageLoading) els.missionStageLoading.classList.add("hidden");
        if (els.missionStageBrief) {
          els.missionStageBrief.classList.remove("hidden");
          void els.missionStageBrief.offsetWidth;
          els.missionStageBrief.classList.add("visible");
        }
        if (els.missionIntroTitle) {
          let i = 0;
          const stepMs = 30;
          for (let idx = 0; idx <= missionFullText.length; idx++) {
            app.missionIntroTimers.push(
              setTimeout(() => {
                if (!els.missionIntroTitle) return;
                els.missionIntroTitle.textContent = missionFullText.slice(0, idx);
                if (idx >= missionFullText.length) {
                  els.missionIntroTitle.classList.remove("typing");
                }
              }, idx * stepMs)
            );
          }
        }
      }, 2400),
      setTimeout(() => {
        if (els.missionIntroLuck) els.missionIntroLuck.classList.add("visible");
      }, 4800),
      setTimeout(() => {
        closeMissionIntro();
      }, 8200)
    );
  }

  function isMobileViewport() {
    return Boolean(
      window.matchMedia &&
        window.matchMedia("(max-width: 960px), (pointer: coarse) and (max-height: 580px)").matches
    );
  }

  function syncMobileDeviceClass() {
    const mobile = isMobileViewport();
    document.body.classList.toggle("is-mobile-device", mobile);
    return mobile;
  }

  function setFsSidebarCollapsed(collapsed) {
    app.fsSidebarCollapsed = Boolean(collapsed);
    if (els.gameView) {
      els.gameView.classList.toggle("fs-sidebar-collapsed", app.fsSidebarCollapsed);
    }
    const panel = document.getElementById("fsSidebarPanel");
    const expandBtn = document.getElementById("fsBtnExpandSidebar");
    const menu = document.getElementById("fsSettingsMenu");
    if (panel) panel.classList.toggle("hidden", app.fsSidebarCollapsed);
    if (expandBtn) expandBtn.classList.toggle("hidden", !app.fsSidebarCollapsed);
    if (app.fsSidebarCollapsed && menu) menu.classList.add("hidden");
    requestAnimationFrame(() => {
      resetCameraHome();
      setTimeout(resetCameraHome, 140);
    });
  }

  function requestNativeFullscreen({ lockLandscape = true } = {}) {
    const docEl = document.documentElement;
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    const applyOrientation = () => {
      if (!screen.orientation) return;
      if (lockLandscape && !app.horizonMode && isMobileViewport() && typeof screen.orientation.lock === "function") {
        try {
          screen.orientation.lock("landscape").catch(() => {});
        } catch {}
      } else if (app.horizonMode && typeof screen.orientation.unlock === "function") {
        try {
          screen.orientation.unlock();
        } catch {}
      }
    };
    if (!fsEl) {
      const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
      if (req) {
        try {
          const p = req.call(docEl);
          if (p && typeof p.then === "function") {
            p.then(applyOrientation).catch(applyOrientation);
            return;
          }
        } catch {}
      }
    }
    applyOrientation();
  }

  function toggleHorizonOrientation() {
    const isLandscape = window.innerWidth > window.innerHeight;
    const target = isLandscape ? "portrait" : "landscape";
    const doLock = () => {
      if (screen.orientation && typeof screen.orientation.lock === "function") {
        screen.orientation.lock(target).catch(() => {
          try {
            if (typeof screen.orientation.unlock === "function") screen.orientation.unlock();
          } catch {}
        });
      }
    };
    const docEl = document.documentElement;
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (!fsEl) {
      const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
      if (req) {
        try {
          const p = req.call(docEl);
          if (p && typeof p.then === "function") {
            p.then(doLock).catch(doLock);
            return;
          }
        } catch {}
      }
    }
    doLock();
  }

  let currentEntryStep = 1;
  let handlingPopState = false;
  let baseViewportHeight = window.innerHeight || 0;
  function isTextFieldEl(el) {
    return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA") && el.type !== "range" && el.type !== "checkbox" && el.type !== "radio");
  }
  function blurActiveTextField() {
    const ae = document.activeElement;
    if (isTextFieldEl(ae) && typeof ae.blur === "function") ae.blur();
  }
  function pushNavHistory(tag) {
    if (handlingPopState) return;
    try {
      history.pushState({ nexusNav: tag }, "", location.pathname + location.search);
    } catch {}
  }

  function switchView(viewName) {
    blurActiveTextField();
    const prevView = app.view;
    if (viewName !== prevView && (viewName === "lobby" || viewName === "game")) {
      pushNavHistory(viewName);
    }
    app.view = viewName;
    els.entryView.classList.toggle("hidden", viewName !== "entry");
    els.lobbyView.classList.toggle("hidden", viewName !== "lobby");
    els.gameView.classList.toggle("hidden", viewName !== "game");

    if (viewName === "entry") {
      if (window.NexusFxEngine) window.NexusFxEngine.syncState({ view: "entry" });
      closeRoomEventStream();
      syncHorizonButtons();
      renderSavedRoomsList();
      pruneStaleSavedRooms();
    } else if (viewName === "lobby") {
      if (window.NexusFxEngine) window.NexusFxEngine.syncState({ view: "lobby" });
      ensureRoomEventStream();
      syncHorizonButtons();
    } else if (viewName === "game") {
      ensureRoomEventStream();
      if (app.horizonMode) {
        setHorizonMode(true, true);
        if (isMobileViewport()) {
          requestNativeFullscreen({ lockLandscape: false });
          if (!app._mobileFsTouchBound) {
            app._mobileFsTouchBound = true;
            const tryFsOnce = () => {
              if (app.view === "game" && isMobileViewport()) {
                requestNativeFullscreen({ lockLandscape: !app.horizonMode });
              }
            };
            window.addEventListener("touchend", tryFsOnce, { once: true, passive: true });
            window.addEventListener("click", tryFsOnce, { once: true });
          }
        }
      } else if (isMobileViewport()) {
        app.cam.movable = true;
        if (els.btnCamLock) {
          els.btnCamLock.classList.add("active");
          els.btnCamLock.textContent = "✋ Móvel";
        }
        setFullscreenBoardMode(true, false);
        if (!app._mobileFsTouchBound) {
          app._mobileFsTouchBound = true;
          const tryFsOnce = () => {
            if (app.view === "game" && isMobileViewport() && !app.horizonMode) {
              requestNativeFullscreen();
            }
          };
          window.addEventListener("touchend", tryFsOnce, { once: true, passive: true });
          window.addEventListener("click", tryFsOnce, { once: true });
        }
      }
      if (prevView === "lobby" && app.room && app.missionIntroPlayedForRoom !== app.room.code) {
        app.missionIntroPlayedForRoom = app.room.code;
        playMissionIntro();
      }
      setTimeout(() => {
        if (!app.horizonMode) {
          resetCameraHome();
          updateDepth();
        }
      }, 40);
    }
  }

  function showEntryStep(stepNumber) {
    blurActiveTextField();
    if (stepNumber !== currentEntryStep && stepNumber !== 1) {
      pushNavHistory("step-" + stepNumber);
    }
    currentEntryStep = stepNumber;
    if (els.stepNameForm) els.stepNameForm.classList.toggle("hidden", stepNumber !== 1);
    if (els.stepBriefingBox) els.stepBriefingBox.classList.toggle("hidden", stepNumber !== 2);
    if (els.stepActionBox) els.stepActionBox.classList.toggle("hidden", stepNumber !== 3);

    const entryBox = els.entryView && els.entryView.querySelector(".cine-entry-box");
    if (entryBox) {
      entryBox.classList.toggle("wide-doors", stepNumber === 3);
    }

    if (stepNumber === 1) {
      if (els.inpNickname) els.inpNickname.focus();
    } else if (stepNumber === 2) {
      if (els.stepBriefingBox) {
        els.stepBriefingBox.classList.remove("animate-in");
        void els.stepBriefingBox.offsetWidth;
        els.stepBriefingBox.classList.add("animate-in");
      }
    } else if (stepNumber === 3) {
      if (els.lblPlayerGreeting) els.lblPlayerGreeting.textContent = app.nickname;
      renderSavedRoomsList();
      refreshStreamingRooms();
    }
  }

  async function refreshStreamingRooms() {
    const box = document.getElementById("streamingRoomsList");
    if (!box) return;
    try {
      const res = await apiRequest("/api/streams", { retries: 0, timeoutMs: 5000 });
      const rooms = (res && res.rooms) || [];
      app.openStreamRooms = rooms;
      renderSavedRoomsList();
      if (!rooms.length) {
        box.innerHTML = `<div class="stream-empty">Nenhuma partida ao vivo no momento.</div>`;
        return;
      }
      box.innerHTML = rooms
        .map((r) => {
          const u = UNIVERSES.find((item) => item.id === r.activeUniverseId);
          const uName = u ? u.name : r.activeUniverseId || "O Alerta";
          const st = r.status === "started" ? `▶ Rodada ${r.round || 1}` : r.status === "finished" ? "🏁 Finalizada" : "⏳ Lobby";
          return `
            <button type="button" class="stream-room-item" data-stream-code="${escapeHtml(r.code)}">
              <div class="stream-room-top">
                <span class="stream-room-code">${escapeHtml(r.code)}</span>
                <strong>${escapeHtml(r.roomName || `Sala ${r.code}`)}</strong>
              </div>
              <div class="stream-room-meta">${escapeHtml(st)} · ${escapeHtml(uName)} · ${r.playerCount || 0}/8</div>
            </button>
          `;
        })
        .join("");

      box.querySelectorAll("[data-stream-code]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const code = btn.getAttribute("data-stream-code");
          if (code) connectToExistingRoom(code, app.nickname || "Espectador", true);
        });
      });
    } catch {
      box.innerHTML = `<div class="stream-empty">Não foi possível carregar as salas.</div>`;
    }
  }

  function updateUrlWithRoom(code) {
    const url = code ? `${location.pathname}?room=${encodeURIComponent(code)}` : location.pathname;
    history.replaceState(null, "", url);
  }

  /* ===== Duelo (Elísia) ===== */
  function renderDuel(t) {
    const isElisia = t.activeUniverseId === "elisia";
    const btn = document.getElementById("btnStartDuel");
    if (btn) btn.classList.toggle("hidden", !isElisia);

    const duelZone = document.getElementById("duelZone");
    if (duelZone) {
      duelZone.classList.toggle("hidden", !isElisia);
      if (isElisia) {
        const statusEl = document.getElementById("duelZoneStatus");
        const dActive = t.duel;
        duelZone.classList.toggle("pending", Boolean(dActive && dActive.status === "rolling"));
        if (statusEl) {
          if (dActive && dActive.status === "rolling") {
            statusEl.innerHTML = `<span class="cat-pending-tag">EM DUELO · 1 Dado</span>`;
          } else {
            statusEl.textContent = "Desafiar agente (1 Dado)";
          }
        }
      }
    }

    let ov = document.getElementById("duelOverlay");
    const d = t.duel;
    if (!isElisia || !d) {
      if (ov) ov.remove();
      return;
    }
    if (!ov) {
      ov = document.createElement("div");
      ov.id = "duelOverlay";
      ov.className = "duel-overlay";
      document.body.appendChild(ov);
    }
    const sideHtml = (pl, roll, label) => {
      const ch = pl ? CHARACTERS.find((c) => c.id === pl.charId) : null;
      const canRoll = roll === null && d.status === "rolling" && pl && canControlPlayer(pl);
      return `<div class="duel-side" style="--duel-col:${ch ? ch.color : "#facc15"}">
        <small>${label}</small>
        <strong>${escapeHtml(pl ? pl.name : "?")}</strong>
        <div class="duel-die ${roll !== null ? "rolled" : ""}">${roll === null ? "?" : roll}</div>
        ${
          roll === null
            ? canRoll
              ? `<button type="button" class="btn-primary duel-roll" data-pid="${pl.id}">🎲 Rolar d6</button>`
              : `<span class="duel-wait">aguardando…</span>`
            : ""
        }
      </div>`;
    };
    const c = app.room.players.find((p) => p.id === d.challengerId);
    const tg = app.room.players.find((p) => p.id === d.targetId);
    ov.innerHTML = `<div class="duel-box">
      <h2>⚔️ DUELO</h2>
      <div class="duel-arena">${sideHtml(c, d.challengerRoll, "Desafiante")}<span class="duel-vs">VS</span>${sideHtml(tg, d.targetRoll, "Desafiado")}</div>
      ${
        d.status === "done"
          ? `<p class="duel-outcome">${escapeHtml(d.outcome)}</p><button type="button" class="btn-primary" id="btnDuelClose">Fechar duelo</button>`
          : `<p class="duel-hint">Ambos rolam 1 Dado. Maior vence (+2 casas). Empate ou derrota: o desafiante recua para a casa do desafiado.</p><button type="button" class="btn-ghost btn-xs" id="btnDuelCancel">Cancelar duelo</button>`
      }
    </div>`;
    ov.querySelectorAll(".duel-roll").forEach((b) =>
      b.addEventListener("click", () => sendCommand("table.duelRoll", { asPlayerId: b.dataset.pid }))
    );
    const closeBtn = document.getElementById("btnDuelClose");
    if (closeBtn) closeBtn.addEventListener("click", () => sendCommand("table.endDuel", {}));
    const cancelBtn = document.getElementById("btnDuelCancel");
    if (cancelBtn) cancelBtn.addEventListener("click", () => sendCommand("table.endDuel", {}));
  }

  function openDuelPicker() {
    if (!app.room || !app.table) return;
    const challenger = actingPlayer() || app.room.players[app.table.activePlayerIndex];
    if (!challenger) return;
    document.getElementById("duelPickerOverlay")?.remove();
    const targets = app.room.players.filter((p) => p.hasChosenChar && p.id !== challenger.id);
    const ov = document.createElement("div");
    ov.id = "duelPickerOverlay";
    ov.className = "uni-picker-overlay";
    ov.innerHTML = `<div class="uni-picker-box" style="max-width:480px">
      <div class="uni-picker-head"><h2>⚔️ Desafiar para um Duelo</h2><button type="button" class="btn-ghost btn-xs" id="duelPickClose">✕</button></div>
      <p class="uni-picker-warn" style="border-color:#facc15;color:#fde68a">Desafiante: <b>${escapeHtml(challenger.name)}</b>. Quem você quer desafiar?</p>
      <div class="duel-targets">${
        targets
          .map((p) => {
            const ch = CHARACTERS.find((c) => c.id === p.charId);
            return `<button type="button" class="duel-target-btn" data-pid="${p.id}" style="--duel-col:${ch ? ch.color : "#facc15"}"><strong>${escapeHtml(p.name)}</strong><small>${ch ? ch.name : ""} · Casa ${p.position}</small></button>`;
          })
          .join("") || "<p>Não há outros jogadores.</p>"
      }</div>
    </div>`;
    document.body.appendChild(ov);
    const close = () => ov.remove();
    ov.querySelector("#duelPickClose").addEventListener("click", close);
    ov.addEventListener("click", (e) => {
      if (e.target === ov) close();
    });
    ov.querySelectorAll(".duel-target-btn").forEach((b) =>
      b.addEventListener("click", () => {
        sendCommand("table.startDuel", { challengerId: challenger.id, targetId: b.dataset.pid });
        close();
      })
    );
  }

  /* ===== Seletor de Universo (modal estilizado) ===== */
  function openUniversePicker() {
    if (!app.table) return;
    document.getElementById("universePickerOverlay")?.remove();
    const current = app.table.activeUniverseId;
    const ov = document.createElement("div");
    ov.id = "universePickerOverlay";
    ov.className = "uni-picker-overlay";
    const cards = UNIVERSES.map(
      (u) => `<button type="button" class="uni-card ${u.id === current ? "current" : ""}" data-uid="${u.id}" style="--uni-col:${u.color}">
        <div class="uni-card-head">
          <span class="uni-card-icon" style="color:${u.color}">${getUniverseTechIcon(u.id)}</span>
          <strong>${escapeHtml(u.name)}</strong>
        </div>
        <span>${escapeHtml(u.players || "")}</span>
        ${u.id === current ? "<em>ATUAL</em>" : ""}
      </button>`
    ).join("");
    ov.innerHTML = `<div class="uni-picker-box">
      <div class="uni-picker-head"><h2>Trocar Universo</h2><button type="button" class="btn-ghost btn-xs" id="uniPickClose">✕</button></div>
      <div class="uni-grid">${cards}</div>
      <div class="uni-confirm"><span id="uniPickText"></span><button type="button" class="btn-primary" id="uniPickConfirm" disabled>Ativar</button></div>
    </div>`;
    document.body.appendChild(ov);
    const close = () => ov.remove();
    let selected = null;
    ov.querySelector("#uniPickClose").addEventListener("click", close);
    ov.addEventListener("click", (e) => {
      if (e.target === ov) close();
    });
    ov.querySelectorAll(".uni-card").forEach((card) =>
      card.addEventListener("click", () => {
        if (card.dataset.uid === current) return;
        selected = UNIVERSES.find((u) => u.id === card.dataset.uid);
        ov.querySelectorAll(".uni-card").forEach((c) => c.classList.toggle("selected", c === card));
        ov.querySelector("#uniPickText").textContent = `Ativar: ${selected.name}`;
        ov.querySelector("#uniPickConfirm").disabled = false;
      })
    );
    ov.querySelector("#uniPickConfirm").addEventListener("click", () => {
      if (!selected) return;
      sendCommand("table.setUniverse", { universeId: selected.id, themeId: selected.themeId });
      close();
    });
  }

  /* ===== Modo Tela Cheia (Tabuleiro 100% + Dock Compacto no Canto Inferior Esquerdo) ===== */
  function setFullscreenBoardMode(enabled, skipBrowserApi = false) {
    if (!els.gameView) return;
    app.fullscreenBoard = Boolean(enabled);
    els.gameView.classList.toggle("fullscreen-board-mode", app.fullscreenBoard);
    const dock = document.getElementById("fsDock");
    if (dock) dock.classList.toggle("hidden", !app.fullscreenBoard || Boolean(app.tvMode));
    const menu = document.getElementById("fsSettingsMenu");
    if (menu) menu.classList.add("hidden");

    if (!skipBrowserApi) {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (app.fullscreenBoard && !fsEl) {
        requestNativeFullscreen();
      } else if (!app.fullscreenBoard && fsEl) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) {
          try {
            const p = exit.call(document);
            if (p && typeof p.catch === "function") p.catch(() => {});
          } catch {}
        }
      }
    }

    if (app.fullscreenBoard) renderFullscreenDock();
    requestAnimationFrame(() => {
      resetCameraHome();
      setTimeout(resetCameraHome, 160);
    });
  }

  function syncHorizonButtons() {
    const on = Boolean(app.horizonMode);
    const entryBtn = document.getElementById("btnToggleHorizonEntry");
    const entryPill = document.getElementById("hzEntryStatusPill");
    if (entryBtn) {
      entryBtn.classList.toggle("active", on);
      entryBtn.setAttribute("aria-pressed", String(on));
    }
    if (entryPill) entryPill.textContent = on ? "ATIVO" : "OFF";

    const lobbyBtn = document.getElementById("btnToggleHorizonLobby");
    const lobbyTxt = document.getElementById("hzLobbyStatusText");
    if (lobbyBtn) {
      lobbyBtn.classList.toggle("active", on);
      lobbyBtn.setAttribute("aria-pressed", String(on));
    }
    if (lobbyTxt) lobbyTxt.textContent = on ? "ATIVO" : "OFF";
  }

  function setHorizonMode(enabled, skipStorage = false) {
    app.horizonMode = Boolean(enabled);
    if (!skipStorage) {
      try {
        localStorage.setItem(HORIZON_MODE_KEY, app.horizonMode ? "1" : "0");
      } catch {}
    }
    syncHorizonButtons();

    const hzPanel = document.getElementById("horizonPanel");
    if (app.view !== "game" || !els.gameView) {
      if (hzPanel) hzPanel.classList.add("hidden");
      document.body.classList.remove("hz-active");
      return;
    }
    document.body.classList.toggle("hz-active", app.horizonMode);

    if (app.horizonMode) {
      app.fullscreenBoard = false;
      els.gameView.classList.remove("fullscreen-board-mode");
      const dock = document.getElementById("fsDock");
      if (dock) dock.classList.add("hidden");
      els.gameView.classList.add("horizon-mode");
      if (hzPanel) hzPanel.classList.remove("hidden");
      if (isMobileViewport()) requestNativeFullscreen({ lockLandscape: false });
      renderHorizonPanel();
    } else {
      els.gameView.classList.remove("horizon-mode");
      if (hzPanel) hzPanel.classList.add("hidden");
      if (isMobileViewport()) {
        app.cam.movable = true;
        setFullscreenBoardMode(true, true);
        requestNativeFullscreen({ lockLandscape: true });
      } else {
        requestAnimationFrame(() => {
          resetCameraHome();
          updateDepth();
        });
      }
    }
  }

  function renderHorizonPanel() {
    if (!app.horizonMode || !app.room || !app.table) return;
    const panel = document.getElementById("horizonPanel");
    if (!panel) return;

    const t = app.table;
    const uid = t.activeUniverseId;
    const u = UNIVERSES.find((item) => item.id === uid) || UNIVERSES[0];
    const me =
      actingPlayer() ||
      app.room.players.find((p) => p.id === app.youId) ||
      app.room.players.find((p) => p.hasChosenChar) ||
      app.room.players[0];
    const isMeZombie = Boolean(me && me.isZombie);
    panel.classList.toggle("hz-zombie-mode", isMeZombie);

    const uBadge = document.getElementById("hzUniverseBadge");
    const hzUniSel = document.getElementById("hzUniverseSelect");
    if (uBadge && u) {
      uBadge.textContent = u.name.toUpperCase();
      uBadge.style.color = u.color || "#38bdf8";
      uBadge.classList.toggle("hidden", Boolean(app.isHost));
    }
    if (hzUniSel) {
      hzUniSel.classList.toggle("hidden", !app.isHost);
      if (u && hzUniSel.value !== u.id) hzUniSel.value = u.id;
    }

    const activePlayer = app.room.players[t.activePlayerIndex];
    const isMyTurn = Boolean(me && activePlayer && activePlayer.id === me.id);
    const turnBanner = document.getElementById("hzTurnBanner");
    const turnText = document.getElementById("hzTurnBannerText");
    const roundTag = document.getElementById("hzRoundTag");
    if (turnBanner) turnBanner.classList.toggle("my-turn", isMyTurn);
    if (turnText) {
      turnText.innerHTML = isMyTurn
        ? `<svg class="hz-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg><span>SUA VEZ · ${escapeHtml((me.name || "").toUpperCase())}</span>`
        : activePlayer
          ? `<svg class="hz-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg><span>Vez de ${escapeHtml(activePlayer.name)} · C${activePlayer.position || 0}</span>`
          : `<span>Aguardando início...</span>`;
    }
    if (roundTag) roundTag.textContent = `R${t.round || 1}`;

    // Radar de Proximidade (0 → 80)
    const radarEl = document.getElementById("hzProximityRadar");
    if (radarEl) {
      const racers = (app.room.players || []).filter((p) => p.hasChosenChar);
      const markersHtml = racers
        .map((p) => {
          const ch = CHARACTERS.find((c) => c.id === p.charId);
          const col = p.isZombie ? "#4ade80" : ch?.color || "#38bdf8";
          const pos = Math.max(0, Math.min(80, p.position || 0));
          const pct = (pos / 80) * 100;
          const isTurn = activePlayer && activePlayer.id === p.id;
          const isMe = me && me.id === p.id;
          return `<span class="hz-radar-pin ${isTurn ? "is-turn" : ""} ${isMe ? "is-me" : ""}" style="left:${pct.toFixed(1)}%;--pin-col:${col}" title="${escapeHtml(p.name)}: Casa ${pos}/80"><em>${pos}</em></span>`;
        })
        .join("");
      radarEl.innerHTML = `
        <div class="hz-radar-track">
          <span class="hz-radar-tick" style="left:0%">0</span>
          <span class="hz-radar-tick" style="left:25%">20</span>
          <span class="hz-radar-tick" style="left:50%">40</span>
          <span class="hz-radar-tick" style="left:75%">60</span>
          <span class="hz-radar-tick end" style="left:100%">80</span>
          <div class="hz-radar-fill"></div>
          ${markersHtml}
        </div>
      `;
    }

    // Seletor de agentes locais caso jogue com mais de 1 personagem no mesmo celular
    const localsBar = document.getElementById("hzLocalAgentsBar");
    if (localsBar) {
      const locals = localPlayers();
      if (locals.length <= 1) {
        localsBar.classList.add("hidden");
        localsBar.innerHTML = "";
      } else {
        localsBar.classList.remove("hidden");
        localsBar.innerHTML = locals
          .map((p) => {
            const pch = CHARACTERS.find((c) => c.id === p.charId);
            const active = me && p.id === me.id;
            return `<button type="button" class="local-chip ${active ? "active" : ""}" data-hz-pid="${p.id}" style="--chip-col:${pch ? pch.color : "#38bdf8"}">${escapeHtml(p.name)} (Casa ${p.position || 0})</button>`;
          })
          .join("");
        localsBar.querySelectorAll("[data-hz-pid]").forEach((b) =>
          b.addEventListener("click", () => {
            app.actingAsId = b.getAttribute("data-hz-pid");
            renderHorizonPanel();
          })
        );
      }
    }

    // 1. Carta do Personagem (Sem emojis, retrato vertical completo)
    const charCard = document.getElementById("hzCharacterCard");
    if (charCard && me) {
      const ch = CHARACTERS.find((c) => c.id === me.charId) || CHARACTERS[0];
      const portraitSrc = tableArtSrc(ch) || ch.art || ch.avatar;
      const adrState = getLastSurvivorAdrenalineState();
      const hasAdr = Boolean(adrState && adrState.survivor.id === me.id);

      let badgesHtml = `<span class="hz-mini-badge"><svg class="hz-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 21 7 21 17 12 22 3 17 3 7 12 2"/></svg> Casa <b>${me.position || 0}</b>/80</span>`;
      if (me.isZombie) {
        badgesHtml += `<span class="hz-mini-badge" style="border-color:#4ade80;color:#bbf7d0">Zumbi</span>`;
        if (me.zombieReverse) {
          badgesHtml += `<span class="hz-mini-badge" style="border-color:#fb923c;color:#fed7aa">Reverso</span>`;
        }
      }
      if (uid === "overdrive") badgesHtml += `<span class="hz-mini-badge" style="border-color:#22d3ee;color:#a5f3fc">Fichas: ${me.pieces || 0}/2</span>`;
      if (uid === "ablon-13") {
        const totalHeld = app.room.players.reduce((s, pl) => s + (pl.pieces || 0), 0);
        badgesHtml += `<span class="hz-mini-badge" style="border-color:#fb923c;color:#fed7aa">Meteoro ${t.meteorPosition || 0}/12 · ${totalHeld}/6</span>`;
      }
      if (hasAdr) {
        badgesHtml += `<span class="hz-mini-badge" style="border-color:#facc15;color:#fef08a">${adrState.zombieWithin5 ? "Adrenalina" : "Último Sobrev."}</span>`;
      }

      charCard.style.setProperty("--hz-col", me.isZombie ? "#4ade80" : ch.color);
      charCard.innerHTML = `
        <div class="hz-portrait-frame">
          <img src="${portraitSrc}" alt="${escapeHtml(ch.name)}" class="hz-char-portrait" />
        </div>
        <div class="hz-char-info">
          <div class="hz-char-name">${escapeHtml(me.name)}</div>
          <div class="hz-char-sub">Agente ${escapeHtml(ch.name)}</div>
          <div class="hz-char-badges">${badgesHtml}</div>
          <button type="button" id="hzBtnOpenMyCard" class="hz-open-card-btn">
            <svg class="hz-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            <span>Carta &amp; Habilidades</span>
          </button>
        </div>
      `;
      const btnCard = document.getElementById("hzBtnOpenMyCard");
      if (btnCard) btnCard.addEventListener("click", () => openUseAbilityModal(me));
    }

    // 2. Callout de Ponto de Ruptura (?) quando ativo + Transição de Universo pendente
    const rupCallout = document.getElementById("hzRuptureCalloutBtn");
    const rupOff = rupturesDisabledByMeteor();
    const myRuptureActive = Boolean(
      !isMeZombie && !rupOff && t.activeRuptureAlert && (!me || t.activeRuptureAlert.playerId === me.id || isMyTurn)
    );
    if (rupCallout) {
      rupCallout.classList.toggle("hidden", !myRuptureActive);
    }
    const uTransCallout = document.getElementById("hzUniverseTransitionCalloutBtn");
    const uTransPending = Boolean(
      t.lastUniverseTransition &&
        t.lastUniverseTransition.requiresConfirmation &&
        !t.lastUniverseTransition.allConfirmed
    );
    if (uTransCallout) {
      uTransCallout.classList.toggle("hidden", !uTransPending);
    }

    // 3. Dados + Botões inteligentes de mover pelo dado
    const btn1D = document.getElementById("hzBtn1D");
    const btn2D = document.getElementById("hzBtn2D");
    const effective2D = Boolean(t.diceCount === 2 || (me && me.isZombie));
    if (btn1D) btn1D.classList.toggle("active", !effective2D);
    if (btn2D) btn2D.classList.toggle("active", effective2D);

    const diceBanner = document.getElementById("hzDiceModeBanner");
    if (diceBanner && me) {
      const adrState = getLastSurvivorAdrenalineState();
      const adrActive = Boolean(adrState && adrState.survivor.id === me.id && adrState.zombieWithin5);
      if (me.isZombie && me.zombieReverse) {
        diceBanner.textContent = "ZUMBI REVERSO: Role 2 Dados e escolha qual usar (Fim → Início).";
        diceBanner.className = "hz-dice-mode-banner zombie-reverse";
      } else if (me.isZombie) {
        diceBanner.textContent = "MODO ZUMBI: Role 2 Dados e escolha Dado 1 ou Dado 2.";
        diceBanner.className = "hz-dice-mode-banner zombie";
      } else if (adrActive) {
        diceBanner.textContent = "ADRENALINA ATIVA (Zumbi a ≤ 5 casas): 2 Dados liberados.";
        diceBanner.className = "hz-dice-mode-banner adrenaline";
      } else {
        diceBanner.className = "hz-dice-mode-banner hidden";
        diceBanner.textContent = "";
      }
    }

    const diceDisp = document.getElementById("hzDiceDisplay");
    const rollSub = document.getElementById("hzRollSubLabel");
    const autoMoveWrap = document.getElementById("hzAutoMoveWrap");
    const cmdStation = document.getElementById("hzCommandStation");
    const myRoll = me && me.lastRoll ? me.lastRoll : null;
    const plh = t.pendingLandingHighlight;
    const hasPendingMove = Boolean(plh && me && plh.playerId === me.id && myRoll);
    const readyToPass = Boolean(myRoll && !hasPendingMove);
    if (cmdStation) {
      cmdStation.classList.toggle("state-roll", !myRoll);
      cmdStation.classList.toggle("state-move", hasPendingMove);
      cmdStation.classList.toggle("state-pass", readyToPass);
    }

    const svgDie3d = `<svg class="hz-die-3d-svg" viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><polygon points="18 3 32 10.5 32 25.5 18 33 4 25.5 4 10.5" fill="rgba(56,189,248,0.14)"/><polyline points="4 10.5 18 18 32 10.5"/><line x1="18" y1="18" x2="18" y2="33"/><circle cx="18" cy="10.5" r="1.6" fill="currentColor" stroke="none"/><circle cx="11" cy="21.5" r="1.5" fill="currentColor" stroke="none"/><circle cx="25" cy="21.5" r="1.5" fill="currentColor" stroke="none"/></svg>`;

    if (diceDisp && rollSub) {
      if (myRoll) {
        diceDisp.innerHTML =
          myRoll.count === 2
            ? `<span class="hz-die-chip">${myRoll.d1}</span><span class="hz-die-sep">|</span><span class="hz-die-chip">${myRoll.d2}</span>`
            : `<span class="hz-die-chip">${myRoll.d1}</span>`;
        rollSub.textContent = effective2D
          ? "ROLAR NOVAMENTE (2D)"
          : "ROLAR NOVAMENTE (1D)";
      } else {
        diceDisp.innerHTML = svgDie3d;
        rollSub.textContent = me && me.isZombie ? "TOQUE PARA ROLAR 2 DADOS (ZUMBI)" : "TOQUE PARA ROLAR";
      }
    }

    if (autoMoveWrap && me) {
      if (!myRoll) {
        autoMoveWrap.classList.add("hidden");
        autoMoveWrap.innerHTML = "";
      } else {
        autoMoveWrap.classList.remove("hidden");
        const isTornado = uid === "ira-de-gaia" && t.activeCataclysm && t.activeCataclysm.kind === "tornado";
        const isZombieRev = Boolean(me.isZombie && me.zombieReverse);
        const sign = isTornado || isZombieRev ? -1 : 1;
        const verb = isZombieRev ? "Voltar" : isTornado ? "Recuar" : "Avançar";
        const curPos = me.position || 0;
        const btns = [];

        if (myRoll.count === 2) {
          const dest1 = Math.max(0, Math.min(80, curPos + sign * myRoll.d1));
          const dest2 = Math.max(0, Math.min(80, curPos + sign * myRoll.d2));
          btns.push(
            `<button type="button" class="hz-move-dice-btn" data-hz-move-delta="${sign * myRoll.d1}">${verb} Dado 1 (${sign > 0 ? "+" : ""}${sign * myRoll.d1} → C${dest1})</button>`
          );
          if (myRoll.d2 !== myRoll.d1) {
            btns.push(
              `<button type="button" class="hz-move-dice-btn" data-hz-move-delta="${sign * myRoll.d2}">${verb} Dado 2 (${sign > 0 ? "+" : ""}${sign * myRoll.d2} → C${dest2})</button>`
            );
          }
        } else {
          const steps = myRoll.d1;
          const dest = Math.max(0, Math.min(80, curPos + sign * steps));
          btns.push(
            `<button type="button" class="hz-move-dice-btn" style="${hasPendingMove ? "" : "opacity:0.82"}" data-hz-move-delta="${sign * steps}">${verb} ${sign > 0 ? "+" : ""}${sign * steps} (C${curPos} → C${dest})</button>`
          );
          if (sign > 0 && uid === "ablon-13" && (t.meteorPosition || 0) >= 3) {
            const destBonus = Math.max(0, Math.min(80, curPos + steps + 1));
            btns.push(
              `<button type="button" class="hz-move-dice-btn" data-hz-move-delta="${steps + 1}">Bônus Meteoro +${steps + 1} (→ C${destBonus})</button>`
            );
          }
        }

        autoMoveWrap.innerHTML = btns.join("");
        autoMoveWrap.querySelectorAll("[data-hz-move-delta]").forEach((b) => {
          b.addEventListener("click", () => {
            const d = Number(b.getAttribute("data-hz-move-delta")) || 0;
            if (d !== 0) sendCommand("table.movePlayer", { playerId: me.id, delta: d });
          });
        });
      }
    }

    // 4. Posição atual + Ações secundárias do universo
    const tileLbl = document.getElementById("hzCurrentTileLabel");
    if (tileLbl && me) tileLbl.textContent = `Casa ${me.position || 0} / 80`;

    const hzEvBtn = document.getElementById("hzBtnEvent");
    if (hzEvBtn) {
      hzEvBtn.classList.toggle("hidden", isMeZombie);
      hzEvBtn.disabled = rupOff || isMeZombie;
      hzEvBtn.classList.toggle("rupture-btn-disabled", rupOff);
    }
    const hzEvTblBtn = document.getElementById("hzBtnEventsTable");
    if (hzEvTblBtn) hzEvTblBtn.classList.toggle("hidden", isMeZombie);
    const hzDuel = document.getElementById("hzBtnDuel");
    if (hzDuel) hzDuel.classList.toggle("hidden", isMeZombie || uid !== "elisia");

    const hzCat = document.getElementById("hzBtnCataclysm");
    if (hzCat) {
      hzCat.classList.toggle("hidden", isMeZombie || uid !== "ira-de-gaia");
      hzCat.classList.toggle("rupture-ready-glow", Boolean(t.cataclysmPending));
    }

    const hzResort = document.getElementById("hzBtnResortPieces");
    if (hzResort) {
      hzResort.classList.toggle("hidden", isMeZombie || !(uid === "overdrive" && me && (me.pieces || 0) > 0));
    }

    // 5. Log do Último Evento Nexus + Histórico recente
    const lastEvBox = document.getElementById("hzLastEventHighlight");
    if (lastEvBox) {
      const evRes = t.lastEventResult;
      if (evRes) {
        const evU = UNIVERSES.find((item) => item.id === (evRes.universeId || uid)) || u;
        const evTbl = EVENTS_BY_UNIVERSE[evU.id] || EVENTS_BY_UNIVERSE["o-alerta"] || {};
        const evInfo = evTbl[evRes.sum] || { title: `Evento #${evRes.sum}`, effect: "" };
        lastEvBox.classList.remove("hidden");
        lastEvBox.innerHTML = `
          <div class="hz-ev-head"><strong>${escapeHtml(evRes.rolledByName || "Agente")}</strong> rolou <strong>${evRes.d1} + ${evRes.d2} = ${evRes.sum}</strong></div>
          <div class="hz-ev-title">${escapeHtml(evInfo.title || "")}</div>
          <div class="hz-ev-effect">${escapeHtml(evInfo.effect || "")}</div>
        `;
      } else {
        lastEvBox.classList.add("hidden");
        lastEvBox.innerHTML = "";
      }
    }
    const histEl = document.getElementById("hzHistoryList");
    if (histEl) {
      const items = (t.history || []).slice(0, 10);
      histEl.innerHTML = items.length
        ? items.map((h) => `<div class="hz-hist-item">${escapeHtml(h.text || "")}</div>`).join("")
        : "Nenhum evento registrado ainda.";
    }
  }

  function renderFullscreenDock() {
    if (!app.room || !app.table) return;
    const dock = document.getElementById("fsDock");
    if (!dock || !app.fullscreenBoard) return;

    const t = app.table;
    const uid = t.activeUniverseId;
    const u = UNIVERSES.find((item) => item.id === uid) || UNIVERSES[0];

    const uName = document.getElementById("fsUniverseName");
    if (uName) {
      uName.textContent = u.name.toUpperCase();
      uName.style.color = u.color;
    }

    const roomCodeEl = document.getElementById("fsMenuRoomCode");
    if (roomCodeEl) roomCodeEl.textContent = app.room.code;

    // 1. Ordem de turnos + ícones dos personagens (+ peças do Overdrive ao lado de cada ícone)
    const turnWrap = document.getElementById("fsTurnOrder");
    if (turnWrap) {
      turnWrap.innerHTML = "";
      const chosen = app.room.players.filter((p) => p.hasChosenChar);
      const byTile = {};
      if (uid === "overdrive") {
        chosen.forEach((p) => {
          if (p.position > 0) (byTile[p.position] = byTile[p.position] || []).push(p);
        });
      }
      const collidingIds = new Set();
      Object.values(byTile).forEach((grp) => {
        if (grp.length > 1) grp.forEach((p) => collidingIds.add(p.id));
      });

      app.room.players.forEach((p, idx) => {
        if (!p.hasChosenChar) return;
        const ch = CHARACTERS.find((c) => c.id === p.charId) || CHARACTERS[0];
        const isCurrent = idx === t.activePlayerIndex;
        const nPieces = p.pieces || 0;
        const isColl = uid === "overdrive" && collidingIds.has(p.id) && nPieces > 0;

        const item = document.createElement("div");
        item.className = `fs-char-slot ${isCurrent ? "active-turn" : ""} ${p.isZombie ? "is-zombie" : ""} ${isColl ? "collision" : ""} ${isPlayerLostToMeteor(p) ? "meteor-lost" : ""}`;
        item.style.setProperty("--fs-col", p.isZombie ? "#4ade80" : ch.color);
        item.title = `${idx + 1}º: ${p.name} (${ch.name} · Casa ${p.position}) — Clique para ver ficha/habilidades`;
        const chipIconSvg = `<svg class="fs-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>`;
        const resortIconSvg = `<svg class="fs-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>`;
        const rollChip = p.lastRoll
          ? `<span class="fs-char-roll">${p.lastRoll.count === 2 ? `${p.lastRoll.d1}|${p.lastRoll.d2}` : p.lastRoll.d1 ?? p.lastRoll.sum}</span>`
          : "";
        item.innerHTML = `
          <div class="fs-char-top">
            <div class="fs-char-avatar-wrap">
              <img src="${ch.portrait || ch.avatar || ch.art}" alt="${ch.name}" class="fs-char-avatar" />
              <span class="fs-turn-num">${idx + 1}º</span>
              ${p.isZombie ? `<span class="fs-zombie-dot" title="Zumbi">Z</span>` : ""}
            </div>
            <div class="fs-char-meta">
              <span class="fs-char-name">${escapeHtml(p.name.slice(0, 10))}</span>
              <span class="fs-char-pos">C${p.position || 0}</span>
            </div>
            ${
              uid === "overdrive"
                ? `<span class="fs-overdrive-count ${isColl ? "warn" : ""}" title="Fichas coletadas no Overdrive">${chipIconSvg}<span>${nPieces}/2</span>${
                    nPieces > 0 ? `<button type="button" class="fs-mini-resort" data-pid="${p.id}" title="Re-sortear fichas de ${escapeHtml(p.name)}">${resortIconSvg}</button>` : ""
                  }</span>`
                : ""
            }
          </div>
          ${rollChip}
        `;
        item.addEventListener("click", (ev) => {
          const resortBtn = ev.target.closest(".fs-mini-resort");
          if (resortBtn) {
            ev.stopPropagation();
            if (confirm(`Re-sortear as ${nPieces} ficha(s) de ${p.name} de volta na trilha?`)) {
              sendCommand("table.resortPieces", { playerId: p.id });
            }
            return;
          }
          openUseAbilityModal(p);
        });
        turnWrap.appendChild(item);
      });
    }

    // 2. Dados + Controles de Rolagem
    const btn1D = document.getElementById("fsBtn1D");
    const btn2D = document.getElementById("fsBtn2D");
    if (btn1D) btn1D.classList.toggle("active", t.diceCount !== 2);
    if (btn2D) btn2D.classList.toggle("active", t.diceCount === 2);

    const [d1, d2] = t.diceValues || [1, 6];
    const rollVal = document.getElementById("fsRollValue");
    if (rollVal) rollVal.textContent = t.diceCount === 2 ? `${d1} | ${d2}` : `${d1}`;

    const fsDockRight = document.getElementById("fsDockRight");
    const fsActiveP = app.room.players[t.activePlayerIndex] || actingPlayer();
    const fsHasRolled = Boolean(fsActiveP && fsActiveP.lastRoll);
    if (fsDockRight) {
      fsDockRight.classList.toggle("state-roll", !fsHasRolled);
      fsDockRight.classList.toggle("state-pass", fsHasRolled);
    }
    const fsRollLbl = document.getElementById("fsRollActionLbl");
    if (fsRollLbl) fsRollLbl.textContent = fsHasRolled ? `${t.diceCount === 2 ? `${d1}|${d2}` : d1}` : "ROLAR DADOS";

    const plusOne = document.getElementById("fsPlusOne");
    if (plusOne) plusOne.classList.toggle("hidden", !(uid === "ablon-13" && (t.meteorPosition || 0) >= 3));

    const evBtn = document.getElementById("fsBtnEvent");
    if (evBtn) {
      const rupOff = rupturesDisabledByMeteor();
      evBtn.disabled = rupOff;
      evBtn.classList.toggle("rupture-btn-disabled", rupOff);
      evBtn.title = rupOff ? "Pontos de Ruptura (?) desativados na Rodada 7+ do Ablon-13" : "Ativar Ponto de Ruptura (2 Dados)";
    }

    const duelBtn = document.getElementById("fsBtnDuel");
    if (duelBtn) duelBtn.classList.toggle("hidden", uid !== "elisia");

    const catBtn = document.getElementById("fsBtnCataclysm");
    if (catBtn) {
      const isGaia = uid === "ira-de-gaia";
      catBtn.classList.toggle("hidden", !isGaia);
      catBtn.classList.toggle("pending", Boolean(isGaia && t.cataclysmPending));
      catBtn.innerHTML =
        t.activeCataclysm && GAIA_TECH_ICONS[t.activeCataclysm.kind]
          ? GAIA_TECH_ICONS[t.activeCataclysm.kind]
          : `<svg class="fs-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L4 20h16L12 2z"/><path d="M12 9v4M12 17h.01"/></svg>`;
      catBtn.title = t.activeCataclysm
        ? `Cataclisma: ${t.activeCataclysm.title} — ${t.activeCataclysm.effect} (Clique para rolar)`
        : "Rolar Dado do Cataclisma (Ira de Gaia)";
    }

    // Visor Central do Dock Tático (Última rolagem + Estado do Universo)
    const vRoll = document.getElementById("fsVisorRollText");
    const vUni = document.getElementById("fsVisorUniText");
    if (vRoll) {
      const roller = t.lastDiceRollerName;
      vRoll.textContent = roller
        ? `${roller} rolou ${t.diceCount === 2 ? `${d1} | ${d2}` : d1}`
        : `Rodada ${t.round || 1} · Aguardando rolagem`;
    }
    if (vUni) {
      if (uid === "overdrive") {
        const onB = (t.blackTokens || []).filter((tok) => !tok.collected).length;
        vUni.textContent = `${onB} ficha(s) na trilha`;
      } else if (uid === "ablon-13") {
        const held = app.room.players.reduce((s, p) => s + (p.pieces || 0), 0);
        vUni.textContent = `Meteoro ${t.meteorPosition || 0}/12 · ${held}/6 peças`;
      } else if (uid === "ira-de-gaia" && t.activeCataclysm) {
        vUni.textContent = `${t.activeCataclysm.title}`;
      } else {
        vUni.textContent = `Rodada ${t.round || 1}`;
      }
    }

    // Chips de jogadores locais (mesmo PC) com rótulo claro
    const localWrap = document.getElementById("fsLocalChips");
    if (localWrap) {
      const locals = localPlayers();
      if (locals.length < 2) {
        localWrap.classList.add("hidden");
        localWrap.innerHTML = "";
      } else {
        const acting = actingPlayer();
        localWrap.classList.remove("hidden");
        localWrap.innerHTML =
          `<span class="fs-chips-label">AGENTE NO CONTROLE</span>` +
          locals
            .map((p) => {
              const ch = CHARACTERS.find((c) => c.id === p.charId);
            const isAct = acting && acting.id === p.id;
            return `<button type="button" class="lp-chip ${isAct ? "acting" : ""}" data-pid="${p.id}" style="--lp-col:${ch ? ch.color : "#38bdf8"}">${escapeHtml(p.name.slice(0, 8))}</button>`;
          })
          .join("");
        localWrap.querySelectorAll(".lp-chip").forEach((b) =>
          b.addEventListener("click", () => {
            app.actingAsId = b.dataset.pid;
            renderLocalPlayersBar();
            renderFullscreenDock();
          })
        );
      }
    }

    // 3. Barra do Ablon-13 (Coleta de Peças + Meteoro)
    const ablonBar = document.getElementById("fsAblonBar");
    if (ablonBar) {
      if (uid !== "ablon-13") {
        ablonBar.classList.add("hidden");
      } else {
        const chosen = app.room.players.filter((p) => p.hasChosenChar);
        const held = chosen.reduce((s, p) => s + (p.pieces || 0), 0);
        const missing = Math.max(0, 6 - held);
        const m = t.meteorPosition || 0;
        const dots = Array.from({ length: 6 }, (_, i) => `<span class="ph-dot ${i < held ? "on" : ""}">⚙️</span>`).join("");
        ablonBar.classList.remove("hidden");
        ablonBar.innerHTML = `
          <span class="fs-ablon-meteor">☄️ <b>${m}/12</b>
            <button type="button" class="fs-step-btn" data-m="-1">−</button>
            <button type="button" class="fs-step-btn" data-m="1">+</button>
          </span>
          <span class="fs-sep-sm"></span>
          <span class="ph-dots">${dots}</span>
          <span class="fs-ablon-txt">${missing === 0 ? "✅ 6/6" : `Faltam <b>${missing}</b>`}</span>
        `;
        ablonBar.querySelectorAll(".fs-step-btn").forEach((b) =>
          b.addEventListener("click", () => sendCommand("table.setMeteor", { position: m + Number(b.dataset.m) }))
        );
      }
    }

    // 4. Log de rolagens dos dados
    const rollsLog = document.getElementById("fsRollsLog");
    if (rollsLog) {
      const withRoll = app.room.players.filter((p) => p.hasChosenChar && p.lastRoll);
      if (!withRoll.length) {
        rollsLog.classList.add("hidden");
      } else {
        rollsLog.classList.remove("hidden");
        rollsLog.innerHTML =
          `<span class="fs-log-kicker">🎲</span>` +
          withRoll
            .map((p) => {
              const lr = p.lastRoll;
              const val = lr.count === 2 ? `${lr.d1} | ${lr.d2}` : `${lr.d1 ?? lr.sum}`;
              const isLatest = t.lastDiceRollerId === p.id;
              return `<span class="fs-roll-chip ${isLatest ? "latest" : ""}" style="border-color:${p.color}">${escapeHtml(p.name.slice(0, 9))}: <b>${val}</b></span>`;
            })
            .join("");
      }
    }

    // 5. Log do Último Evento Nexus
    const lastEvEl = document.getElementById("fsLastEvent");
    if (lastEvEl) {
      const res = t.lastEventResult;
      if (!res) {
        lastEvEl.classList.add("hidden");
      } else {
        const evUid = res.universeId || uid;
        const table = EVENTS_BY_UNIVERSE[evUid] || EVENTS_BY_UNIVERSE["o-alerta"] || {};
        const ev = table[res.sum] || { title: `Evento #${res.sum}`, effect: "" };
        lastEvEl.classList.remove("hidden");
        lastEvEl.innerHTML = `<span class="event-sum-pill">⚡ ${res.sum}</span> <strong>${escapeHtml(ev.title)}:</strong> <span class="fs-ev-desc">${escapeHtml(ev.effect)}</span>`;
      }
    }

    // 6. Sincroniza texto do botão de trava no menu de configurações
    const fsCamLock = document.getElementById("fsMenuCamLock");
    const fsCamTools = document.getElementById("fsMenuCamTools");
    if (fsCamLock) fsCamLock.textContent = app.cam.movable ? "✋ Tabuleiro Móvel (clique p/ travar)" : "🔒 Tabuleiro Fixo (clique p/ liberar)";
    if (fsCamTools) fsCamTools.classList.toggle("hidden", !app.cam.movable);
  }

  function setupExtraUi() {
    const bu = document.getElementById("btnChangeUniverse");
    if (bu) bu.addEventListener("click", openUniversePicker);
    const bd = document.getElementById("btnStartDuel");
    if (bd) bd.addEventListener("click", openDuelPicker);

    const btnFs = document.getElementById("btnFullscreenMode");
    if (btnFs) btnFs.addEventListener("click", () => setFullscreenBoardMode(!app.fullscreenBoard));

    // ===== MODO HORIZON: Toggles e Controles =====
    const bindHzToggle = (id) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener("click", () => setHorizonMode(!app.horizonMode));
    };
    bindHzToggle("btnToggleHorizonEntry");
    bindHzToggle("btnToggleHorizonLobby");
    bindHzToggle("btnHorizonMode");

    const fsHzBtn = document.getElementById("fsMenuHorizonMode");
    if (fsHzBtn) {
      fsHzBtn.addEventListener("click", () => {
        const sm = document.getElementById("fsSettingsMenu");
        if (sm) sm.classList.add("hidden");
        setHorizonMode(true);
      });
    }

    const bindHz = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("click", fn);
    };
    const setHzDrawerOpen = (open) => {
      const dr = document.getElementById("hzMenuDrawer");
      const bd = document.getElementById("hzMenuBackdrop");
      if (dr) dr.classList.toggle("hidden", !open);
      if (bd) bd.classList.toggle("hidden", !open);
    };
    bindHz("hzBtnMenu", () => {
      const dr = document.getElementById("hzMenuDrawer");
      setHzDrawerOpen(dr ? dr.classList.contains("hidden") : true);
    });
    bindHz("hzBtnCloseMenu", () => setHzDrawerOpen(false));
    bindHz("hzMenuBackdrop", () => setHzDrawerOpen(false));
    bindHz("hzUniverseBadge", openUniverseInfoModal);
    bindHz("hzBtnRules", openUniverseInfoModal);
    bindHz("hzBtnDrawerRules", () => {
      setHzDrawerOpen(false);
      openUniverseInfoModal();
    });
    bindHz("hzBtnPairTv", () => setHzDrawerOpen(false));
    bindHz("hzBtnShowBoard", () => setHorizonMode(false));
    bindHz("hzBtnLeave", () => {
      setHzDrawerOpen(false);
      if (!confirm("Sair do controle desta partida neste aparelho? (A sala continuará aberta na TV/PC.)")) return;
      app.roomCode = "";
      app.token = "";
      app.missionIntroPlayedForRoom = null;
      if (els.gameView) els.gameView.classList.remove("horizon-mode", "fullscreen-board-mode");
      document.body.classList.remove("hz-active");
      updateUrlWithRoom("");
      switchView("entry");
      showEntryStep(3);
    });
    bindHz("hzBtn1D", () => sendCommand("table.setDiceCount", { count: 1 }));
    bindHz("hzBtn2D", () => sendCommand("table.setDiceCount", { count: 2 }));
    bindHz("hzBtnRollMain", () => {
      const payload = rollPayload();
      const me = actingPlayer() || (app.room && app.room.players.find((p) => p.id === app.youId));
      if (me && me.isZombie) payload.count = 2;
      sendCommand("table.rollMoveDice", payload);
    });
    bindHz("hzBtnLobby", () => {
      setHzDrawerOpen(false);
      app.manualLobbyVisit = true;
      switchView("lobby");
      renderLobbyView();
    });
    bindHz("hzUniverseTransitionCalloutBtn", () => {
      if (app.table && app.table.lastUniverseTransition) {
        openUniverseTransitionModal(app.table.lastUniverseTransition, { skipHexRoulette: true });
      }
    });
    const hzUniSel = document.getElementById("hzUniverseSelect");
    if (hzUniSel) {
      hzUniSel.addEventListener("change", (e) => {
        const u = UNIVERSES.find((item) => item.id === e.target.value);
        sendCommand("table.setUniverse", { universeId: e.target.value, themeId: u?.themeId });
      });
    }
    bindHz("hzRuptureCalloutBtn", async () => {
      await sendCommand("table.activateRupturePoint", {});
      openRuptureModal();
    });
    bindHz("hzBtnEvent", async () => {
      await sendCommand("table.activateRupturePoint", {});
      openRuptureModal();
    });
    bindHz("hzBtnEventsTable", openEventsTableModal);
    bindHz("hzBtnDuel", openDuelPicker);
    bindHz("hzBtnCataclysm", () => sendCommand("table.rollCataclysm", {}));
    bindHz("hzBtnResortPieces", () => {
      const me = actingPlayer() || (app.room && app.room.players.find((p) => p.id === app.youId));
      if (!me || !me.pieces) return;
      if (confirm(`Re-sortear suas ${me.pieces} ficha(s) de volta no tabuleiro?`)) {
        sendCommand("table.resortPieces", { playerId: me.id });
      }
    });
    bindHz("hzBtnNextTurn", () => sendCommand("table.nextTurn", {}));

    document.querySelectorAll("[data-hz-delta]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const delta = Number(btn.getAttribute("data-hz-delta")) || 0;
        const me = actingPlayer() || (app.room && app.room.players.find((p) => p.id === app.youId));
        if (me && delta !== 0) {
          sendCommand("table.movePlayer", { playerId: me.id, delta });
        }
      });
    });

    const hzGotoForm = document.getElementById("hzGotoTileForm");
    if (hzGotoForm) {
      hzGotoForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const inp = document.getElementById("hzInpGotoTile");
        if (!inp || inp.value === "") return;
        const tileId = Math.max(0, Math.min(80, Math.round(Number(inp.value))));
        if (Number.isNaN(tileId)) return;
        const me = actingPlayer() || (app.room && app.room.players.find((p) => p.id === app.youId));
        if (me) {
          sendCommand("table.movePlayer", { playerId: me.id, tileId });
          inp.value = "";
          inp.blur();
        }
      });
    }

    document.addEventListener("fullscreenchange", () => {
      if (!document.fullscreenElement && app.fullscreenBoard && !isMobileViewport()) {
        setFullscreenBoardMode(false, true);
      }
    });

    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("click", fn);
    };
    bind("fsBtnRules", openUniverseInfoModal);
    bind("fsBtnSwapUniverse", openUniversePicker);
    bind("fsBtnCollapseSidebar", () => setFsSidebarCollapsed(true));
    bind("fsBtnExpandSidebar", () => setFsSidebarCollapsed(false));
    bind("fsBtnNextTurn", () => sendCommand("table.nextTurn", {}));
    bind("fsBtn1D", () => sendCommand("table.setDiceCount", { count: 1 }));
    bind("fsBtn2D", () => sendCommand("table.setDiceCount", { count: 2 }));
    bind("fsBtnRollDice", () => sendCommand("table.rollMoveDice", rollPayload()));
    bind("fsBtnEvent", async () => {
      await sendCommand("table.activateRupturePoint", {});
      openRuptureModal();
    });
    bind("fsBtnMyHeroQuick", () => {
      const target =
        actingPlayer() ||
        (app.room && app.room.players.find((pl) => pl.id === app.youId)) ||
        (app.room && app.room.players[0]);
      if (target) openUseAbilityModal(target);
    });
    bind("fsBtnQuickCenter", () => {
      resetCameraHome();
      updateDepth();
    });
    bind("fsBtnDuel", openDuelPicker);
    bind("fsBtnCataclysm", () => sendCommand("table.rollCataclysm", {}));

    const settingsMenu = document.getElementById("fsSettingsMenu");
    bind("fsBtnSettings", (ev) => {
      ev.stopPropagation();
      if (settingsMenu) settingsMenu.classList.toggle("hidden");
    });
    document.addEventListener("click", (ev) => {
      if (
        settingsMenu &&
        !settingsMenu.classList.contains("hidden") &&
        !ev.target.closest(".fs-settings-wrap, #fsSettingsMenu")
      ) {
        settingsMenu.classList.add("hidden");
      }
    });

    const closeMenuAnd = (fn) => () => {
      if (settingsMenu) settingsMenu.classList.add("hidden");
      fn();
    };
    bind("fsMenuMyAbilities", closeMenuAnd(() => {
      const target =
        actingPlayer() ||
        (app.room && app.room.players.find((pl) => pl.id === app.youId)) ||
        (app.room && app.room.players[0]);
      if (target) openUseAbilityModal(target);
    }));
    bind("fsMenuBrowserFs", closeMenuAnd(requestNativeFullscreen));
    bind("fsMenuCopyCode", closeMenuAnd(() => copyRoomCodeOnly()));
    bind("fsMenuRoomBox", closeMenuAnd(() => copyRoomCodeOnly()));
    bind("fsMenuCopyLink", closeMenuAnd(copyRoomInviteLink));
    bind("fsMenuCamLock", () => {
      const lockBtn = document.getElementById("btnCamLock");
      if (lockBtn) lockBtn.click();
      renderFullscreenDock();
    });
    bind("fsCamOut", () => {
      if (app.cam.movable) zoomCamera(1 / 1.15);
    });
    bind("fsCamIn", () => {
      if (app.cam.movable) zoomCamera(1.15);
    });
    bind("fsCamReset", resetCameraHome);
    bind("fsMenuEventsTable", closeMenuAnd(openEventsTableModal));
    bind("fsMenuLobby", closeMenuAnd(() => {
      setFullscreenBoardMode(false);
      app.manualLobbyVisit = true;
      switchView("lobby");
      renderLobbyView();
    }));
    bind("fsMenuReset", closeMenuAnd(() => {
      const m = document.getElementById("resetMatchConfirmModal");
      if (m) m.classList.remove("hidden");
    }));
    bind("fsMenuCloseSession", closeMenuAnd(() => {
      setFullscreenBoardMode(false);
      requestCloseRoomSession();
    }));
    bind("fsMenuExitFullscreen", () => setFullscreenBoardMode(false));
  }

  function canControlPlayer(p) {
    if (!p || !app.youId) return false;
    return p.id === app.youId || p.ownerId === app.youId;
  }

  /* ===== Vários jogadores no MESMO computador (hot-seat) ===== */
  function localPlayers() {
    return app.room ? app.room.players.filter((p) => p.hasChosenChar && canControlPlayer(p)) : [];
  }

  function actingPlayer() {
    const locals = localPlayers();
    if (!locals.length || !app.table) return null;
    const active = app.room.players[app.table.activePlayerIndex];
    // Quando o turno muda para alguém deste computador, os dados passam a rolar como essa pessoa
    if (app.lastActiveIdx !== app.table.activePlayerIndex) {
      app.lastActiveIdx = app.table.activePlayerIndex;
      if (active && locals.some((p) => p.id === active.id)) app.actingAsId = active.id;
    }
    if (!locals.some((p) => p.id === app.actingAsId)) {
      app.actingAsId = active && locals.some((p) => p.id === active.id) ? active.id : locals[0].id;
    }
    return locals.find((p) => p.id === app.actingAsId) || locals[0];
  }

  function rollPayload() {
    const active = app.room && app.table ? app.room.players[app.table.activePlayerIndex] : null;
    if (active && canControlPlayer(active)) {
      return { asPlayerId: active.id };
    }
    const a = actingPlayer();
    return a ? { asPlayerId: a.id } : {};
  }

  function renderLocalPlayersBar() {
    const bar = document.getElementById("localPlayersBar");
    if (!bar || !app.room || !app.table) return;
    const locals = localPlayers();
    if (locals.length < 2) {
      bar.classList.add("hidden");
      return;
    }
    const acting = actingPlayer();
    const activeP = app.room.players[app.table.activePlayerIndex];
    bar.classList.remove("hidden");
    bar.innerHTML =
      `<span class="lp-title">Rolando como:</span>` +
      locals
        .map((p) => {
          const ch = CHARACTERS.find((c) => c.id === p.charId);
          const isAct = acting && acting.id === p.id;
          const isTurn = activeP && activeP.id === p.id;
          return `<button type="button" class="lp-chip ${isAct ? "acting" : ""} ${isTurn ? "turn" : ""}" data-pid="${p.id}" style="--lp-col:${ch ? ch.color : "#38bdf8"}">${escapeHtml(p.name)}${isTurn ? " 🎯" : ""}</button>`;
        })
        .join("");
    bar.querySelectorAll(".lp-chip").forEach((btn) =>
      btn.addEventListener("click", () => {
        app.actingAsId = btn.dataset.pid;
        renderLocalPlayersBar();
      })
    );
  }

  function applyServerPayload(payload, forceRender = false) {
    if (!payload || !payload.room) return;
    const isNewRevision = payload.revision > app.revision || forceRender;

    const prevSpecCount = app.spectatorCount || 0;
    if (typeof payload.spectator === "boolean") app.spectator = payload.spectator;
    app.spectatorCount = payload.spectatorCount || 0;
    if (!app.tvMode && !app.spectator && isMobileViewport() && prevSpecCount === 0 && app.spectatorCount > 0 && !app.horizonMode) {
      setHorizonMode(true);
    }
    app.youId = payload.youId || app.youId;
    app.isHost = Boolean(payload.isHost);
    updateSpectatorBanner();
    app.networkInfo = payload.networkInfo || app.networkInfo;
    app.room = payload.room;
    app.table = payload.table || app.table;

    if (!isNewRevision) {
      if (app.view === "lobby") renderLobbyPlayers();
      return;
    }

    const isInitialJoin = app.revision === -1;
    app.revision = payload.revision;
    if (isInitialJoin && app.table) {
      app.lastAnimatedEventSeqSeen = app.table.lastEventRollSeq || app.table.lastEventResult?.seq || 0;
      app.lastRupturePromptSeqSeen = app.table.pendingRupturePrompt?.seq || 0;
      const initTrans = app.table.lastUniverseTransition;
      // Se entrou/deu F5 enquanto ainda aguarda confirmação de universo, deixa sincronizar o painel de confirmação
      app.lastUniverseTransitionSeqSeen =
        initTrans && initTrans.requiresConfirmation && !initTrans.allConfirmed ? initTrans.seq - 1 : initTrans?.seq || 0;
      app.musicRevealedTransitionSeq = initTrans?.seq || 0;
      if (initTrans && initTrans.requiresConfirmation && !initTrans.allConfirmed) {
        app.hexAnimatedSeq = initTrans.seq;
      }
      app.lastQuakeAnimSeqSeen = app.table.lastQuakeAnim?.seq || 0;
      app.lastRuptureAlertSeqSeen = app.table.activeRuptureAlert?.seq || 0;
      app.lastFinalIncursionRollSeqSeen = app.table.finalIncursionPrompt?.rolledSeq || 0;
      if (app.table.finalIncursionPrompt?.status === "rolled") {
        app.dismissedIncursionSeq = app.table.finalIncursionPrompt.seq;
      }
    }
    const me = app.room.players.find((p) => p.id === app.youId);

    checkSfx(isInitialJoin);
    // Só leva automaticamente para a mesa quando a sala muda de 'lobby' para 'started' (ou se o jogador ainda não tinha aberto o lobby para trocar de personagem)
    if (app.room.status === "started" && app.view === "lobby" && me && me.hasChosenChar && !app.manualLobbyVisit) {
      switchView("game");
    }
    if (!app.spectator && !app.tvMode && app.room.status === "lobby" && app.view === "game") {
      app.manualLobbyVisit = false;
      switchView("lobby");
    }

    if (app.tvMode && app.room.status === "started" && app.missionIntroPlayedForRoom !== app.room.code) {
      app.missionIntroPlayedForRoom = app.room.code;
      playMissionIntro();
    }

    renderLobbyView();
    renderGameView();
    renderMatchFinishModal();
    syncTvLobbyOverlay();
  }

  /* ==========================================================================
     7. SALAS SALVAS E CONEXÃO
     ========================================================================== */
  async function pruneStaleSavedRooms() {
    try {
      const all = readIdentities();
      const codes = Object.keys(all);
      if (!codes.length) return;
      const maxAgeMs = 7 * 24 * 60 * 60 * 1000;
      const now = Date.now();
      let changed = false;
      for (const code of codes) {
        const entry = all[code];
        if (!entry || !entry.token || (entry.updatedAt && now - entry.updatedAt > maxAgeMs)) {
          delete all[code];
          changed = true;
          continue;
        }
        try {
          await apiRequest(`/api/rooms/${encodeURIComponent(code)}?token=${encodeURIComponent(entry.token)}`, {
            retries: 0,
            timeoutMs: 4000,
          });
        } catch (err) {
          if (err && (err.status === 404 || err.status === 410 || err.data?.roomClosed || err.data?.roomMissing)) {
            delete all[code];
            changed = true;
          }
        }
      }
      if (changed) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
        renderSavedRoomsList();
      }
    } catch {}
  }

  async function closeRoomFromEntry(code, identity, isOpenOnServer) {
    if (!code) return;
    const label = identity?.roomName ? `${identity.roomName} (${code})` : `Sala ${code}`;

    if (identity && identity.token && isOpenOnServer !== false) {
      if (!window.confirm(`Encerrar a sala ${label} para todos os jogadores?`)) return;
      try {
        const res = await apiRequest(`/api/rooms/${encodeURIComponent(code)}/command`, {
          method: "POST",
          token: identity.token,
          data: { type: "room.close", password: "" },
        });
        if (res && res.closed) {
          removeRoomIdentity(code);
          app.openStreamRooms = (app.openStreamRooms || []).filter((r) => r.code !== code);
          renderSavedRoomsList();
          refreshStreamingRooms();
          setFeedback(`Sala ${code} encerrada com sucesso.`, false);
          return;
        }
      } catch (err) {
        if (err && (err.status === 404 || err.status === 410 || err.data?.roomClosed || err.data?.roomMissing)) {
          removeRoomIdentity(code);
          app.openStreamRooms = (app.openStreamRooms || []).filter((r) => r.code !== code);
          renderSavedRoomsList();
          refreshStreamingRooms();
          return;
        }
      }
    }

    let pwd = app.adminPassword || "";
    if (!pwd) {
      const typed = window.prompt(
        `Para encerrar a sala ${label}, informe a senha de Admin:`
      );
      if (typed === null) return;
      pwd = typed.trim();
      if (!pwd) return;
    } else if (!window.confirm(`Encerrar permanentemente a sala ${label}?`)) {
      return;
    }

    try {
      const res = await apiRequest("/api/admin/rooms/close", {
        method: "POST",
        data: { password: pwd, code },
      });
      app.adminPassword = pwd;
      removeRoomIdentity(code);
      app.openStreamRooms = res?.rooms || (app.openStreamRooms || []).filter((r) => r.code !== code);
      renderSavedRoomsList();
      refreshStreamingRooms();
      setFeedback(`Sala ${code} encerrada com sucesso.`, false);
    } catch (err) {
      if (err && err.status === 403) {
        app.adminPassword = "";
      }
      setFeedback(err?.message || "Não foi possível fechar a sala.", true);
    }
  }

  function renderSavedRoomsList() {
    if (!els.savedRoomsList || !els.savedRoomsWrap) return;
    const savedMap = new Map(
      Object.entries(readIdentities())
        .filter(([code, id]) => /^[A-Z0-9]{4,12}$/.test(code) && id && id.token)
    );
    const streamRooms = Array.isArray(app.openStreamRooms) ? app.openStreamRooms : [];
    const streamMap = new Map(streamRooms.map((r) => [r.code, r]));

    const combined = [];
    const seen = new Set();

    for (const r of streamRooms) {
      if (!r || !r.code || seen.has(r.code)) continue;
      seen.add(r.code);
      combined.push({
        code: r.code,
        identity: savedMap.get(r.code) || null,
        stream: r,
        updatedAt: r.updatedAt || savedMap.get(r.code)?.updatedAt || 0,
      });
    }

    for (const [savedCode, identity] of savedMap.entries()) {
      if (seen.has(savedCode)) continue;
      seen.add(savedCode);
      combined.push({
        code: savedCode,
        identity,
        stream: streamMap.get(savedCode) || null,
        updatedAt: identity.updatedAt || 0,
      });
    }

    combined.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    if (!combined.length) {
      els.savedRoomsWrap.classList.add("hidden");
      return;
    }

    els.savedRoomsWrap.classList.remove("hidden");
    els.savedRoomsList.innerHTML = "";

    for (const item of combined.slice(0, 6)) {
      const { code: savedCode, identity, stream } = item;
      const row = document.createElement("div");
      row.className = "saved-room-row";
      const roomTitle = escapeHtml(
        stream?.roomName || identity?.roomName || `Sala ${savedCode}`
      );
      const statusTxt = stream
        ? stream.status === "started"
          ? `Rodada ${stream.round || 1} · ${stream.playerCount || 0}/8`
          : stream.status === "finished"
            ? `Finalizada · ${stream.playerCount || 0}/8`
            : `Lobby · ${stream.playerCount || 0}/8`
        : identity?.name
          ? `${escapeHtml(identity.name)}${identity.spectator ? " · Espectador" : ""}`
          : "Salva";

      const actionLabel = identity ? "Entrar" : "Assistir";
      row.innerHTML = `
        <span><strong>${roomTitle}</strong> · <span class="saved-room-code">${escapeHtml(savedCode)}</span> (${statusTxt})</span>
        <div style="display:flex;gap:6px;align-items:center">
          <button type="button" class="btn-ghost btn-xs btn-saved-enter">${actionLabel}</button>
          <button type="button" class="btn-ghost btn-xs btn-danger-outline btn-saved-remove" title="Fechar sala">✕ Fechar</button>
        </div>
      `;
      row.querySelector(".btn-saved-enter").addEventListener("click", () => {
        if (identity) {
          connectToExistingRoom(savedCode, app.nickname || identity.name, Boolean(identity.spectator));
        } else {
          connectToExistingRoom(savedCode, app.nickname || "Espectador", true);
        }
      });
      row.querySelector(".btn-saved-remove").addEventListener("click", () => {
        closeRoomFromEntry(savedCode, identity, Boolean(stream));
      });
      els.savedRoomsList.appendChild(row);
    }
  }

  async function createNewRoom() {
    try {
      setFeedback("Abrindo nova sala...", false);
      const nick = app.nickname || els.inpNickname.value.trim() || "Jogador";
      const rawTeamName = (document.getElementById("inpTeamName")?.value || "").trim().slice(0, 32);
      const roomName = rawTeamName || `Equipe ${nick}`;
      const result = await apiRequest("/api/rooms", {
        method: "POST",
        data: { nickname: nick, roomName, visibility: "open" },
      });

      app.roomCode = result.code;
      app.token = result.token;
      app.revision = -1;

      setRoomIdentity(result.code, {
        token: result.token,
        playerId: result.playerId,
        name: nick,
        roomName: result.room.roomName,
      });

      setFeedback("");
      updateUrlWithRoom(result.code);
      applyServerPayload(result, true);
      switchView("lobby");
      if (!app.tvMode && isMobileViewport()) {
        openMobileModePrompt();
      }
    } catch (err) {
      setFeedback(err.message || "Erro ao criar sala.", true);
    }
  }

  function updateSpectatorBanner() {
    document.body.classList.toggle("spectator-mode", Boolean(app.spectator));
    let b = document.getElementById("spectatorBanner");
    if (!app.spectator || app.view === "entry") {
      if (b) b.remove();
      return;
    }
    if (!b) {
      b = document.createElement("div");
      b.id = "spectatorBanner";
      b.className = "spectator-banner";
      b.innerHTML = `<svg class="holo-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg><strong>MODO ESPECTADOR</strong> · somente assistindo <button type="button" id="btnLeaveSpectator">Sair</button>`;
      document.body.appendChild(b);
      const btn = document.getElementById("btnLeaveSpectator");
      if (btn) {
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const code = app.roomCode;
          closeRoomEventStream();
          if (code) removeRoomIdentity(code);
          app.spectator = false;
          app.roomCode = "";
          app.token = "";
          app.room = null;
          app.table = null;
          app.youId = null;
          app.fullscreenBoard = false;
          app.horizonMode = false;
          if (els.gameView) els.gameView.classList.remove("fullscreen-board-mode", "horizon-mode");
          document.body.classList.remove("hz-active");
          const dock = document.getElementById("fsDock");
          if (dock) dock.classList.add("hidden");
          const hzPanel = document.getElementById("horizonPanel");
          if (hzPanel) hzPanel.classList.add("hidden");
          updateUrlWithRoom("");
          updateSpectatorBanner();
          switchView("entry");
          showEntryStep(3);
        });
      }
    }
  }

  async function connectToExistingRoom(rawCode, nickname, asSpectator = false, isAutoReconnect = false) {
    const code = parseRoomCodeFromInput(rawCode);
    if (!code || code.length < 4) {
      setFeedback("Informe um código ou link de sala válido.", true);
      return;
    }

    try {
      setFeedback(`Entrando na sala ${code}...`, false);
      const saved = getRoomIdentity(code);
      const finalNick = (nickname || app.nickname || saved?.name || localStorage.getItem(NICKNAME_KEY) || "Jogador").trim();
      app.nickname = finalNick;
      localStorage.setItem(NICKNAME_KEY, finalNick);

      const wantSpectator = Boolean(asSpectator || (saved && saved.spectator));
      const result = await apiRequest(`/api/rooms/${code}/join`, {
        method: "POST",
        token: saved?.token || "",
        data: {
          nickname: finalNick,
          playerId: wantSpectator ? undefined : saved?.playerId || undefined,
          spectator: wantSpectator || undefined,
        },
      });
      app.spectator = Boolean(result.spectator);
      if (app.spectator) app.youId = null;

      app.roomCode = result.code;
      app.token = result.token;
      app.revision = -1;

      setRoomIdentity(result.code, {
        token: result.token,
        playerId: result.playerId,
        name: finalNick,
        roomName: result.room.roomName,
        spectator: app.spectator || undefined,
      });

      setFeedback("");
      updateUrlWithRoom(result.code);
      const me = result.room?.players?.find((p) => p.id === result.youId);
      // Se o convidado entrou numa partida já em andamento mas ainda não escolheu personagem, fica no Lobby até clicar em "Entrar na Partida"!
      const shouldGoToGame = app.spectator
        ? true
        : (result.room.status === "started" || result.room.status === "finished") && me && me.hasChosenChar;
      app.manualLobbyVisit = !app.spectator && result.room.status === "started" && (!me || !me.hasChosenChar);
      applyServerPayload(result, true);
      switchView(shouldGoToGame ? "game" : "lobby");
      if (!isAutoReconnect && !app.spectator && !app.tvMode && isMobileViewport()) {
        openMobileModePrompt();
      }
    } catch (err) {
      setFeedback(err.message || "Não foi possível entrar na sala.", true);
    }
  }

  /* ==========================================================================
     8. LOBBY (PERSONAGENS EXCLUSIVOS + HABILIDADES EM TEXTO LIMPO)
     ========================================================================== */
  function renderLobbyView() {
    if (!app.room) return;
    if (els.lobbyInviteCode) els.lobbyInviteCode.textContent = app.room.code;
    if (els.lobbyPlayerCount) els.lobbyPlayerCount.textContent = String(app.room.players.length);
    const btnCount = document.getElementById("lobbyPlayerCountBtn");
    if (btnCount) btnCount.textContent = String(app.room.players.length);
    if (els.btnLobbyCloseSession) els.btnLobbyCloseSession.classList.toggle("hidden", !app.isHost);
    document.body.classList.toggle("mobile-horizon-lobby", Boolean(isMobileViewport() && app.horizonMode));

    const isStarted = app.room.status === "started";
    const isRandomChars = app.room.characterMode === "random";

    const me = app.room.players.find((p) => p.id === app.youId);
    if (me && me.wantsRandom) {
      app.inspectedCharId = null;
    } else if (me && me.charId) {
      app.inspectedCharId = me.charId;
    } else if (!app.inspectedCharId) {
      const firstFree = CHARACTERS.find((c) => !app.room.players.some((p) => p.charId === c.id)) || CHARACTERS[0];
      app.inspectedCharId = firstFree.id;
    }

    // Ordem agora é sorteada automaticamente ao iniciar a partida
    if (els.btnShuffleTurnOrder) {
      els.btnShuffleTurnOrder.classList.add("hidden");
    }

    // Seletor de Modo de Personagens (Escolha Livre vs Sem Escolha / Sorteio)
    if (els.btnModeChooseChar) {
      els.btnModeChooseChar.classList.toggle("active", !isRandomChars);
    }
    if (els.btnModeRandomChar) {
      els.btnModeRandomChar.classList.toggle("active", isRandomChars);
    }
    const btnHostSettings = document.getElementById("btnOpenHostSettings");
    if (btnHostSettings) {
      btnHostSettings.classList.toggle("hidden", !app.isHost || isStarted);
    }
    const maxLbl = document.getElementById("lobbyPlayerMaxLabel");
    if (maxLbl) {
      maxLbl.textContent = String(app.room.maxPlayers || 8);
    }
    if (els.lobbyCharModeControls) {
      els.lobbyCharModeControls.classList.toggle("hidden", !app.isHost || isStarted);
    }
    if (els.lobbyCharModeGuestBadge) {
      els.lobbyCharModeGuestBadge.classList.toggle("hidden", app.isHost && !isStarted);
      els.lobbyCharModeGuestBadge.textContent = isRandomChars
        ? "🎲 Aleatório"
        : "🎭 Selecionar";
    }
    if (els.lobbyCharModeDesc) {
      els.lobbyCharModeDesc.textContent = isRandomChars
        ? "Personagens sorteados ao iniciar."
        : "Cada jogador escolhe seu personagem.";
    }

    const hideCharPicker = isRandomChars && !isStarted;
    if (els.lobbyRandomModeBanner) {
      els.lobbyRandomModeBanner.classList.toggle("hidden", !hideCharPicker);
    }
    if (els.lobbyDetailCard) {
      els.lobbyDetailCard.classList.toggle("hidden", hideCharPicker);
    }
    if (els.lobbyListCard) {
      els.lobbyListCard.classList.toggle("hidden", hideCharPicker);
    }

    const totalPlayers = app.room.players.length;
    const readyCount = app.room.players.filter((p) => (isRandomChars || p.hasChosenChar || p.wantsRandom) && p.ready).length;
    const everyoneReady = totalPlayers > 0 && readyCount === totalPlayers;

    const myControlled = app.room.players.filter((p) => canControlPlayer(p));
    const myCanReady = myControlled.length > 0 && (isRandomChars || myControlled.every((p) => p.hasChosenChar || p.wantsRandom));
    const myAllReady = myCanReady && myControlled.every((p) => p.ready);

    if (els.btnLobbyStartPlaytest) {
      els.btnLobbyStartPlaytest.classList.add("hidden");
    }

    if (isStarted) {
      if (els.btnLobbyReady) els.btnLobbyReady.classList.add("hidden");
      if (els.lobbyGuestWaitNotice) els.lobbyGuestWaitNotice.classList.add("hidden");
      if (els.btnLobbyStartSimulator) {
        els.btnLobbyStartSimulator.classList.remove("hidden");
        els.btnLobbyStartSimulator.disabled = !myCanReady;
        els.btnLobbyStartSimulator.textContent = myCanReady
          ? "▶ Entrar na Partida em Andamento"
          : "👆 Escolha um Personagem para Entrar";
      }
    } else {
      // Sala no Lobby: todos marcam "Pronto" e SOMENTE o Host pode clicar em "Iniciar Partida" quando todos estiverem prontos!
      if (els.btnLobbyReady) {
        els.btnLobbyReady.classList.remove("hidden");
        els.btnLobbyReady.disabled = !myCanReady;
        els.btnLobbyReady.classList.toggle("is-ready", myAllReady);
        els.btnLobbyReady.classList.toggle("can-ready", myCanReady && !myAllReady);
        els.btnLobbyReady.textContent = !myCanReady
          ? "👆 Escolha seu Personagem p/ dar Pronto"
          : myAllReady
            ? "✓ Pronto! (Clique se quiser cancelar)"
            : "✅ Pronto!";
      }

      if (app.isHost) {
        if (els.lobbyGuestWaitNotice) els.lobbyGuestWaitNotice.classList.add("hidden");
        if (els.btnLobbyStartSimulator) {
          els.btnLobbyStartSimulator.classList.remove("hidden");
          els.btnLobbyStartSimulator.disabled = !everyoneReady;
          els.btnLobbyStartSimulator.textContent = everyoneReady ? "🚀 Iniciar" : "🔒 Iniciar";
        }
      } else {
        if (els.btnLobbyStartSimulator) els.btnLobbyStartSimulator.classList.add("hidden");
        if (els.lobbyGuestWaitNotice) {
          els.lobbyGuestWaitNotice.classList.remove("hidden");
          els.lobbyGuestWaitNotice.textContent = everyoneReady
            ? `✨ Todos prontos (${readyCount}/${totalPlayers})! Aguardando o anfitrião iniciar a partida...`
            : `⏳ Prontos: ${readyCount}/${totalPlayers} · O anfitrião iniciará quando todos estiverem prontos.`;
        }
      }
    }

    renderLobbyPlayers();
    if (!hideCharPicker) {
      renderLobbyCharacterPicker();
      renderLobbyCharacterDetail(app.inspectedCharId);
    }
  }

  function renderLobbyPlayers() {
    if (!els.lobbyPlayersList || !app.room) return;
    els.lobbyPlayersList.innerHTML = "";
    const isStarted = app.room.status === "started";
    const isRandomChars = app.room.characterMode === "random";

    app.room.players.forEach((p, idx) => {
      const ch = p.charId ? CHARACTERS.find((c) => c.id === p.charId) : null;
      const isMe = p.id === app.youId;
      const li = document.createElement("li");
      li.className = "lobby-player-item";
      const isTarget =
        !isRandomChars &&
        lobbyTargetPlayer() &&
        lobbyTargetPlayer().id === p.id &&
        app.room.players.filter((x) => canControlPlayer(x)).length > 1;
      if (isTarget) li.classList.add("targeting");
      if (!isRandomChars && canControlPlayer(p)) {
        li.classList.add("local-controllable");
        li.addEventListener("click", (ev) => {
          if (ev.target.closest("button")) return;
          app.lobbyTargetId = p.id;
          renderLobbyPlayers();
          renderLobbyCharacterPicker();
        });
      }
      li.style.borderLeftColor = ch ? ch.color : isRandomChars ? "#38bdf8" : "#64748b";

      const canShowReadyState = isRandomChars || Boolean(ch) || Boolean(p.wantsRandom);
      const readyIconSvg = !isStarted && canShowReadyState
        ? p.ready
          ? `<span class="lobby-status-ico is-ready" title="Pronto"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>`
          : `<span class="lobby-status-ico is-waiting" title="Aguardando confirmação"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg></span>`
        : "";
      const miniPortraitHtml = ch
        ? `<img src="${ch.portrait || ch.avatar || ch.art}" alt="${escapeHtml(ch.name)}" class="lobby-player-mini-portrait" style="--mini-col:${ch.color}" />`
        : "";

      li.className = `${li.className} lobby-slot-filled${isMe ? " is-current-user" : ""}`;
      li.innerHTML = `
        <div class="lobby-player-left">
          <span class="lobby-rank-num ${idx === 0 ? "is-first" : ""}" title="${isStarted ? "Ordem" : "Slot"}">${idx + 1}</span>
          <div class="lobby-player-meta">
            <div class="lobby-player-name-row">
              <strong class="lobby-player-name-txt">${escapeHtml(p.name)}</strong>
              ${isMe ? `<span class="you-badge-pill">VOCÊ</span>` : ""}
            </div>
            <div class="lobby-player-char-sub">
              ${
                ch
                  ? `<span style="color:${ch.color}">${ch.name}</span>`
                  : isRandomChars || p.wantsRandom
                    ? `<span style="color:#38bdf8">Na Sorte (ao iniciar)</span>`
                    : `<span style="color:#facc15">Escolhendo...</span>`
              }
            </div>
          </div>
        </div>
        <div class="lobby-player-actions">
          ${miniPortraitHtml}
          ${readyIconSvg}
          ${
            app.isHost && !p.isHost
              ? `<button type="button" class="btn-ghost btn-xs btn-kick" title="Remover jogador">✕</button>`
              : ""
          }
        </div>
      `;

      const kickBtn = li.querySelector(".btn-kick");
      if (kickBtn) {
        kickBtn.addEventListener("click", () => sendCommand("lobby.removePlayer", { playerId: p.id }));
      }
      els.lobbyPlayersList.appendChild(li);
    });

    // Slots vazios "Aguardando..." ficam ocultos e só aparecem quando jogadores entrarem na partida

    const mobCode = document.getElementById("mobDrawerCodeLbl");
    if (mobCode) mobCode.textContent = app.room.code;
    const mobCnt = document.getElementById("mobDrawerPlayerCount");
    if (mobCnt) mobCnt.textContent = String(app.room.players.length);
    const mobClose = document.getElementById("btnMobCloseSession");
    if (mobClose) mobClose.classList.toggle("hidden", !app.isHost);
    const mobList = document.getElementById("mobileDrawerPlayersList");
    if (mobList && els.lobbyPlayersList) {
      mobList.innerHTML = els.lobbyPlayersList.innerHTML;
    }
  }

  function lobbyTargetPlayer() {
    if (!app.room) return null;
    const me = app.room.players.find((p) => p.id === app.youId);
    const picked = app.room.players.find((p) => p.id === app.lobbyTargetId && canControlPlayer(p));
    return picked || me || null;
  }

  function renderLobbyCharacterPicker() {
    if (!els.lobbyCharactersGrid || !app.room) return;
    els.lobbyCharactersGrid.innerHTML = "";
    const me = lobbyTargetPlayer();
    const localCount = app.room.players.filter((p) => canControlPlayer(p)).length;
    const hint = document.querySelector(".lobby-list-card .muted-hint");
    if (hint) {
      if (localCount > 1 && me) {
        hint.textContent = `Escolhendo para: ${me.name}. (Clique no nome de outro jogador deste PC, na lista de turnos, para trocar.)`;
        hint.classList.remove("hidden");
      } else {
        hint.textContent = "";
        hint.classList.add("hidden");
      }
    }

    for (const ch of CHARACTERS) {
      const owner = app.room.players.find((p) => p.charId === ch.id);
      const isMine = Boolean(me && me.charId === ch.id);
      const isTakenByOther = Boolean(owner && !isMine);

      const card = document.createElement("button");
      card.type = "button";
      card.className = `char-icon-tile char-flip-card ${isMine ? "selected-by-me" : ""} ${isTakenByOther ? "taken-by-other" : ""} ${app.inspectedCharId === ch.id ? "inspected" : ""}`;
      card.style.setProperty("--row-col", ch.color);
      card.innerHTML = `
        <div class="char-card-flip-inner">
          <div class="char-card-face char-card-front">
            <img src="${ch.portrait || ch.avatar || ch.art}" alt="${ch.name}" class="char-tile-avatar" />
            <div class="char-tile-footer">
              ${isMine ? `<span class="char-selected-pill">SELECIONADO</span>` : ""}
              <strong class="char-tile-name" style="color:${ch.color}">${ch.name}</strong>
            </div>
          </div>
          <div class="char-card-face char-card-back">
            <img src="assets/logo.png" alt="Nexus" class="char-back-logo" />
            <span class="char-back-owner">${isTakenByOther ? escapeHtml(owner.name) : ""}</span>
          </div>
        </div>
      `;

      card.addEventListener("click", () => {
        app.inspectedCharId = ch.id;
        renderLobbyCharacterDetail(ch.id);
        if (isTakenByOther || isMine) return;
        sendCommand("lobby.selectCharacter", { charId: ch.id, playerId: me ? me.id : undefined });
      });

      els.lobbyCharactersGrid.appendChild(card);
    }

    const freeCount = CHARACTERS.filter((c) => !app.room.players.some((p) => p.charId === c.id)).length;
    if (freeCount > 0) {
      const isMyRandom = Boolean(me && me.wantsRandom);
      const randCard = document.createElement("button");
      randCard.type = "button";
      randCard.className = `char-icon-tile char-tile-random ${isMyRandom ? "selected-by-me" : ""}`;
      randCard.innerHTML = `
        <div class="char-tile-random-ico" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="3"/>
            <circle cx="8.5" cy="8.5" r="1.2" fill="currentColor"/>
            <circle cx="15.5" cy="8.5" r="1.2" fill="currentColor"/>
            <circle cx="12" cy="12" r="1.2" fill="currentColor"/>
            <circle cx="8.5" cy="15.5" r="1.2" fill="currentColor"/>
            <circle cx="15.5" cy="15.5" r="1.2" fill="currentColor"/>
          </svg>
        </div>
        <strong class="char-tile-name" style="color:#38bdf8">Na Sorte</strong>
      `;
      randCard.addEventListener("click", () => {
        app.inspectedCharId = null;
        sendCommand("lobby.selectCharacter", { random: true, playerId: me ? me.id : undefined });
      });
      els.lobbyCharactersGrid.appendChild(randCard);
    }
  }

  function formatAbilityWithTooltips(text) {
    let html = escapeHtml(text || "");
    const terms = [
      { re: /\b(Eventos?\s+Nexus)\b/gi, tip: "Casas marcadas com ? no tabuleiro: ao parar nelas, role 2 dados para ativar um efeito ou trocar de Universo." },
      { re: /\b(Pontos?\s+de\s+Ruptura)\b/gi, tip: "Casas especiais (?) que disparam Eventos Nexus e podem causar uma troca de Universo." },
      { re: /\b(Despertar\s+Nexus)\b/gi, tip: "Poder especial do agente, ativado automaticamente quando a partida sai de O Alerta." },
      { re: /\b(Zumbis?)\b/gi, tip: "No universo A Praga, jogadores infectados caçam sobreviventes para transformá-los." },
      { re: /\b(líder)\b/gi, tip: "O jogador que está na casa mais avançada da trilha." },
    ];
    for (const t of terms) {
      html = html.replace(t.re, (m) => `<span class="nexus-term-tip" tabindex="0" data-tip="${escapeHtml(t.tip)}">${m}</span>`);
    }
    return html;
  }

  function getAbilityUsageIconSvg(usage) {
    const u = String(usage || "Constante").toLowerCase();
    if (u.includes("universo")) {
      // Único (Universo): ícone de órbita / planeta
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(-22 12 12)"/></svg>`;
    }
    if (u.includes("partida")) {
      // Único (Partida): ícone de carga única / ampulheta
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg>`;
    }
    // Constante: ícone de infinito
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z"/></svg>`;
  }

  function formatUsageWithTooltip(usage) {
    const u = String(usage || "Constante");
    const tipMap = {
      "Constante": "Efeito passivo ativo continuamente durante a partida ou universo.",
      "Único (Partida)": "Pode ser usado apenas 1 vez em toda a partida.",
      "Único (Universo)": "Renova sempre que a partida muda para um novo Universo.",
    };
    const tip = tipMap[u] || "Frequência de uso desta habilidade.";
    return `<span class="usage-badge nexus-term-tip" tabindex="0" data-tip="${escapeHtml(tip)}">${escapeHtml(u)}</span>`;
  }

  function renderLobbyCharacterDetail(charId) {
    if (!els.lobbyCharDetail) return;
    const me = lobbyTargetPlayer();
    const isStarted = app.room && app.room.status === "started";
    const isReady = Boolean(me && me.ready);
    const canConfirm = Boolean(me && (me.charId || me.wantsRandom || (app.room && app.room.characterMode === "random")));

    if (!charId && me && me.wantsRandom) {
      els.lobbyCharDetail.style.setProperty("--hero-col", "#38bdf8");
      els.lobbyCharDetail.innerHTML = `
        <div class="lobby-stage-showcase lobby-stage-random">
          <div class="lobby-stage-spotlight" aria-hidden="true"></div>
          <div class="lobby-stage-orbit" aria-hidden="true"></div>
          <div class="lobby-stage-random-emblem" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="3"/>
              <circle cx="8.5" cy="8.5" r="1.2" fill="currentColor"/>
              <circle cx="15.5" cy="8.5" r="1.2" fill="currentColor"/>
              <circle cx="12" cy="12" r="1.2" fill="currentColor"/>
              <circle cx="8.5" cy="15.5" r="1.2" fill="currentColor"/>
              <circle cx="15.5" cy="15.5" r="1.2" fill="currentColor"/>
            </svg>
          </div>
          <div class="lobby-stage-pedestal" aria-hidden="true"></div>
        </div>
        <div class="lobby-stage-info-card">
          <div class="lobby-stage-header">
            <span class="lobby-stage-emblem" style="color:#38bdf8" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15 9 22 12 15 15 12 22 9 15 2 12 9 9 12 2"/></svg>
            </span>
            <h3 class="lobby-stage-name" style="color:#38bdf8">NA SORTE</h3>
          </div>
          <div class="lobby-stage-ability">
            <div class="lobby-stage-ab-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.1" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.1" fill="currentColor"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/></svg>
            </div>
            <div class="lobby-stage-ab-body">
              <strong class="lobby-stage-ab-title">SORTEIO EXCLUSIVO</strong>
              <span class="lobby-stage-ab-usage">Automático</span>
              <p class="lobby-stage-ab-desc">Seu agente permanece oculto no Lobby e será sorteado automaticamente entre os personagens disponíveis assim que a partida iniciar.</p>
            </div>
          </div>
          ${!isStarted ? `<button type="button" id="btnStageConfirmReady" class="lobby-stage-confirm-btn ${isReady ? "is-ready" : ""}">${isReady ? "PRONTO ✓ (CANCELAR)" : "CONFIRMAR / PRONTO"}</button>` : ""}
        </div>
      `;
      const btnConf = document.getElementById("btnStageConfirmReady");
      if (btnConf) btnConf.addEventListener("click", () => sendCommand("lobby.toggleReady", {}));
      return;
    }

    const ch = CHARACTERS.find((c) => c.id === charId) || CHARACTERS[0];
    if (!ch) return;

    els.lobbyCharDetail.style.setProperty("--hero-col", ch.color);
    els.lobbyCharDetail.innerHTML = `
      <div class="lobby-stage-showcase">
        <div class="lobby-stage-spotlight" aria-hidden="true"></div>
        <div class="lobby-stage-orbit" aria-hidden="true"></div>
        <img class="lobby-big-art lobby-stage-art" src="${lobbyArtSrc(ch)}" alt="${escapeHtml(ch.name)}" />
        <div class="lobby-stage-pedestal" aria-hidden="true"></div>
      </div>
      <div class="lobby-stage-info-card">
        <div class="lobby-stage-header">
          <h3 class="lobby-stage-name" style="color:${ch.color}">${escapeHtml(ch.name).toUpperCase()}</h3>
        </div>

        <div class="lobby-stage-ability">
          <div class="lobby-stage-ab-icon is-common" title="${escapeHtml(ch.abilityUsage || "Constante")}">
            ${getAbilityUsageIconSvg(ch.abilityUsage || "Constante")}
          </div>
          <div class="lobby-stage-ab-body">
            <div class="lobby-stage-ab-title-row">
              <strong class="lobby-stage-ab-title">HABILIDADE</strong>
              <span class="lobby-ab-tier is-common">COMUM</span>
            </div>
            <div class="lobby-stage-ab-usage">${formatUsageWithTooltip(ch.abilityUsage || "Constante")}</div>
            <div class="lobby-stage-ab-desc">${formatAbilityWithTooltips(ch.ability)}</div>
          </div>
        </div>

        <div class="lobby-stage-ability is-awakening">
          <div class="lobby-stage-ab-icon is-gold" title="${escapeHtml(ch.awakeningUsage || "Constante")}">
            ${getAbilityUsageIconSvg(ch.awakeningUsage || "Constante")}
          </div>
          <div class="lobby-stage-ab-body">
            <div class="lobby-stage-ab-title-row">
              <strong class="lobby-stage-ab-title"><span class="nexus-term-tip" tabindex="0" data-tip="Poder especial liberado quando a partida sai do universo inicial (O Alerta).">DESPERTAR NEXUS</span></strong>
              <span class="lobby-ab-tier is-nexus">NEXUS</span>
            </div>
            <div class="lobby-stage-ab-usage">${formatUsageWithTooltip(ch.awakeningUsage || "Constante")}</div>
            <div class="lobby-stage-ab-desc">${formatAbilityWithTooltips(ch.awakening)}</div>
          </div>
        </div>

        ${
          !isStarted
            ? `<button type="button" id="btnStageConfirmReady" class="lobby-stage-confirm-btn ${isReady ? "is-ready" : ""}" ${!canConfirm ? "disabled" : ""}>${
                !canConfirm
                  ? "ESCOLHA UM AGENTE"
                  : isReady
                    ? "PRONTO ✓ (CANCELAR)"
                    : "CONFIRMAR / PRONTO"
              }</button>`
            : ""
        }
      </div>
    `;

    const btnConf = document.getElementById("btnStageConfirmReady");
    if (btnConf && canConfirm) {
      btnConf.addEventListener("click", () => sendCommand("lobby.toggleReady", {}));
    }
  }

  /* ==========================================================================
     9. RENDERIZAÇÃO DA MESA DE JOGO
     ========================================================================== */
  function renderGameView() {
    if (!app.room || !app.table) return;
    const t = app.table;

    // Detecta Abalo Dimensional recém-disparado ANTES de renderStandees para lançar os peões com tremor!
    if (!t.lastQuakeAnim) {
      app.lastQuakeAnimSeqSeen = 0;
    } else if (t.lastQuakeAnim.seq > app.lastQuakeAnimSeqSeen) {
      app.lastQuakeAnimSeqSeen = t.lastQuakeAnim.seq;
      app.pendingQuakeLaunch = t.lastQuakeAnim;
      closeUniverseTransitionModal();
      playDimensionalQuakeEffect(t.lastQuakeAnim);
    }

    els.gameView.classList.toggle("playtest-mode", Boolean(t.isPlaytestMode));
    if (els.lblSwitchMode) {
      els.lblSwitchMode.textContent = t.isPlaytestMode ? "Modo Virtual" : "Modo Playtest";
    }

    if (els.tableRoomCodeLabel) {
      els.tableRoomCodeLabel.textContent = `Sala ${app.room.code}`;
    }
    if (els.roundCounterText) {
      els.roundCounterText.textContent = `Rodada ${t.round || 1}`;
    }

    const OFFICIAL_UNIVERSE_THEME_MAP = {
      "o-alerta": "o-alerta",
      "a-praga": "a-praga",
      "ablon-13": "ablon-13",
      "overdrive": "code-404",
      "elisia": "elisia",
      "ira-de-gaia": "ruptura-dimensional",
    };
    const effectiveThemeId = !app.trainingMode
      ? OFFICIAL_UNIVERSE_THEME_MAP[t.activeUniverseId] || t.currentThemeId
      : t.currentThemeId;
    if (effectiveThemeId && THEMES[effectiveThemeId]) {
      const th = THEMES[effectiveThemeId];
      app.customStyle.bgImage = th.bgImage;
      app.customStyle.bgOverlayOpacity = th.bgOverlayOpacity;
      app.customStyle.useSpecialTextures = th.useSpecialTextures;
      app.customStyle.showTrailLine = th.showTrailLine;
    }
    const isElisiaTheme = t.activeUniverseId === "elisia" || t.currentThemeId === "elisia";
    const acPending = t.activeUniverseId === "ira-de-gaia" ? t.activeCataclysm : null;
    const willTriggerCataclysmOverlay = Boolean(
      acPending && acPending.seq > (app.cataclysmSeqSeen || 0)
    );
    const gaiaOverlayOpen = Boolean(
      app.cataclysmOverlayActive ||
      document.getElementById("cataclysmStageOverlay") ||
      willTriggerCataclysmOverlay
    );
    if (!gaiaOverlayOpen) {
      app.settledGaiaKind = t.activeUniverseId === "ira-de-gaia" ? t.activeCataclysm?.kind || "" : "";
      app.settledGaiaSeq = t.activeUniverseId === "ira-de-gaia" ? t.activeCataclysm?.seq || 0 : 0;
    }
    const gaiaKind = t.activeUniverseId === "ira-de-gaia" ? (app.settledGaiaKind || "") : "";
    const gaiaSeq = t.activeUniverseId === "ira-de-gaia" ? (app.settledGaiaSeq || 0) : 0;
    const atmMode = gaiaKind === "tornado" ? "tornado" : isElisiaTheme ? "elisia" : "";
    document.body.classList.toggle("elisia-desert-storm", atmMode === "elisia");
    document.body.classList.toggle("gaia-tornado-storm", atmMode === "tornado");
    if (window.NexusFxEngine) {
      const activeP = app.room?.players?.[t.activePlayerIndex];
      window.NexusFxEngine.syncState({
        view: app.view,
        universeId: t.activeUniverseId,
        themeId: t.currentThemeId,
        cataclysmKind: gaiaKind,
        cataclysmSeq: gaiaSeq,
        epicenterId: activeP ? activeP.position : 30,
        tiles: TILES,
      });
    }

    if (els.btnToggleDiceCount) {
      els.btnToggleDiceCount.textContent = t.diceCount === 2 ? "2D" : "1D";
      els.btnToggleDiceCount.classList.toggle("mode-2d", t.diceCount === 2);
    }
    if (els.btnSetDice1) {
      els.btnSetDice1.classList.toggle("active", t.diceCount !== 2);
    }
    if (els.btnSetDice2) {
      els.btnSetDice2.classList.toggle("active", t.diceCount === 2);
    }
    if (els.cubeMoveDie2) {
      els.cubeMoveDie2.classList.toggle("hidden", t.diceCount !== 2);
    }
    if (t.diceRotation) {
      apply3dCubeRotation(els.cubeMoveDie1, t.diceRotation.d1);
      apply3dCubeRotation(els.cubeMoveDie2, t.diceRotation.d2);
    }
    const [d1, d2] = t.diceValues || [1, 6];
    renderCataclysm(t);
    const plusOne = document.getElementById("dicePlusOne");
    if (plusOne) plusOne.classList.toggle("hidden", !(t.activeUniverseId === "ablon-13" && (t.meteorPosition || 0) >= 3));
    if (els.btnRollEventTop) {
      const rupOff = rupturesDisabledByMeteor();
      const rupAlert = !rupOff && Boolean(t.activeRuptureAlert);
      els.btnRollEventTop.disabled = rupOff;
      els.btnRollEventTop.classList.toggle("rupture-btn-disabled", rupOff);
      els.btnRollEventTop.classList.toggle("rupture-ready-glow", rupAlert);
      els.btnRollEventTop.title = rupOff
        ? "Pontos de Ruptura (?) desativados na Rodada 7+ do Ablon-13"
        : rupAlert
          ? `⚡ Ponto de Ruptura ativo na Casa ${t.activeRuptureAlert.tileId}! Clique para rolar os Eventos Nexus (2 Dados)`
          : "Abrir e rolar Tabela de Eventos Nexus (2 Dados)";
      if (els.topEventStatusText) {
        els.topEventStatusText.textContent = rupOff ? "OFF" : rupAlert ? "ROLAR!" : "2 Dados";
      }
    }
    const fsEvBtn = document.getElementById("fsBtnEvent");
    if (fsEvBtn) {
      fsEvBtn.classList.toggle("rupture-ready-glow", !rupturesDisabledByMeteor() && Boolean(t.activeRuptureAlert));
    }

    // Mantém a animação de relâmpagos/glitches ativa na casa (?) enquanto o jogador não clicar em Evento (?)
    syncRuptureTileSurge(t.activeRuptureAlert);
    if (!t.activeRuptureAlert) {
      app.lastRuptureAlertSeqSeen = 0;
    } else if (t.activeRuptureAlert.seq > app.lastRuptureAlertSeqSeen) {
      app.lastRuptureAlertSeqSeen = t.activeRuptureAlert.seq;
      const tile = TILES[t.activeRuptureAlert.tileId];
      if (tile) {
        const xPx = tile.cx;
        const yPx = tile.cy;
        spawnGlitchBurst(xPx, yPx, "#ec4899");
        setTimeout(() => spawnGlitchBurst(xPx, yPx, "#00f0ff"), 240);
      }
    }
    renderLocalPlayersBar();
    renderDuel(t);
    renderAdrenalineSignal();
    renderFullscreenDock();
    renderHorizonPanel();
    const rollerPrefix = t.lastDiceRollerName ? `${t.lastDiceRollerName} tirou: ` : "Resultado: ";
    if (els.diceSummaryText && els.diceSumValue) {
      if (t.diceCount === 1) {
        els.diceSummaryText.textContent = "ÚLTIMA ROLAGEM (1 Dado)";
        els.diceSumValue.textContent = `${rollerPrefix}🎲 ${d1}`;
      } else {
        els.diceSummaryText.textContent = "ÚLTIMA ROLAGEM (2 Dados · ESCOLHA UM)";
        els.diceSumValue.textContent = `${rollerPrefix}🎲 ${d1} | ${d2}`;
      }
    }

    // Exibe na mesa os resultados de TODOS os jogadores que rolaram dados (para eventos como "Todos rolam 1 Dado")
    if (els.allPlayersRollsStrip) {
      const playersWithRoll = app.room.players.filter((p) => p.hasChosenChar && p.lastRoll);
      if (!playersWithRoll.length) {
        els.allPlayersRollsStrip.innerHTML = `<span class="roll-strip-hint">Clique nos dados ao lado para rolar</span>`;
      } else {
        els.allPlayersRollsStrip.innerHTML = playersWithRoll
          .map((p) => {
            const lr = p.lastRoll;
            const detail = lr.count === 2 ? `${lr.d1} | ${lr.d2}` : `${lr.d1 ?? lr.sum}`;
            const isLatest = t.lastDiceRollerId === p.id;
            return `
              <div class="player-roll-pill ${isLatest ? "latest" : ""}" style="border-color:${p.color}">
                <span class="pr-dot" style="background:${p.color}"></span>
                <span class="pr-name">${escapeHtml(p.name)}:</span>
                <strong class="pr-val">🎲 ${detail}</strong>
              </div>
            `;
          })
          .join("");
      }
    }

    // Aplica o tema visual do Universo Ativo nos Dados da Mesa e do Modal!
    if (els.tableDiceTray) {
      els.tableDiceTray.setAttribute("data-universe-theme", t.activeUniverseId || "o-alerta");
    }
    if (els.ruptureRouletteModal) {
      els.ruptureRouletteModal.setAttribute("data-universe-theme", t.activeUniverseId || "o-alerta");
    }

    if (t.eventDiceRotation) {
      apply3dCubeRotation(els.cubeEventDie1, t.eventDiceRotation.d1);
      apply3dCubeRotation(els.cubeEventDie2, t.eventDiceRotation.d2);
    }
    if (els.topEventStatusText && t.eventDiceValues) {
      const ev1 = t.eventDiceValues[0] || 3;
      const ev2 = t.eventDiceValues[1] || 4;
      els.topEventStatusText.textContent = `Último: ${ev1} + ${ev2} = ${ev1 + ev2}`;
    }

    const activePlayer = app.room.players[t.activePlayerIndex] || app.room.players[0];
    if (activePlayer && activePlayer.id !== app.lastActivePlayerId) {
      app.lastActivePlayerId = activePlayer.id;
      announceTurn(activePlayer);
    }
    if (activePlayer && els.btnRollDice) {
      els.btnRollDice.style.borderColor = activePlayer.color;
    }

    updateUniverseSidebarUI();
    renderMeteorTrack();
    updateTokensStatusUI();
    renderEventEffectCard();
    const dmHist = document.getElementById("desktopMiniHistory");
    if (dmHist) {
      const items = (t.history || []).slice(0, 3);
      if (items.length) {
        dmHist.classList.remove("hidden");
        dmHist.innerHTML =
          `<div class="dmh-title">ÚLTIMAS JOGADAS</div>` +
          items.map((h) => `<div class="dmh-item">${escapeHtml(h.text || "")}</div>`).join("");
      } else {
        dmHist.classList.add("hidden");
        dmHist.innerHTML = "";
      }
    }
    renderBoardSvg();
    renderStandeesLayer();
    renderPlayersList();
    syncRuptureModalWithState();
  }

  function getMeteorDestroyedMaxTile() {
    if (!app.table || app.table.activeUniverseId !== "ablon-13") return 0;
    const m = app.table.meteorPosition || 0;
    if (m <= 2) return 0;
    if (m <= 4) return 12;
    if (m <= 6) return 25;
    if (m <= 8) return 40;
    if (m <= 10) return 55;
    if (m === 11) return 70;
    return 80;
  }

  // Jogador eliminado ou numa casa já destruída pelo meteoro Ablon-13: removido do tabuleiro (avatar cinza)
  function isPlayerLostToMeteor(p) {
    if (!p) return false;
    if (p.eliminated) return true;
    const max = getMeteorDestroyedMaxTile();
    return max > 0 && (p.position || 0) >= 1 && p.position <= max;
  }

  function rupturesDisabledByMeteor() {
    return Boolean(app.table && app.table.activeUniverseId === "ablon-13" && (app.table.meteorPosition || 0) >= 7);
  }

  function getFlatTopHexPoints(cx, cy, w, h, scale = 1.0) {
    const rx = (w / 2) * scale;
    const ry = (h / 2) * scale;
    const pts = [
      [cx - rx, cy],
      [cx - rx * 0.5, cy - ry],
      [cx + rx * 0.5, cy - ry],
      [cx + rx, cy],
      [cx + rx * 0.5, cy + ry],
      [cx - rx * 0.5, cy + ry],
    ];
    return pts.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" ");
  }

  function applyOpacity(colorStr, opacity) {
    if (!colorStr) return `rgba(16, 41, 69, ${opacity})`;
    if (colorStr.startsWith("#")) {
      const clean = colorStr.replace("#", "");
      if (clean.length !== 6) return colorStr;
      const r = parseInt(clean.substring(0, 2), 16);
      const g = parseInt(clean.substring(2, 4), 16);
      const b = parseInt(clean.substring(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${opacity.toFixed(2)})`;
    }
    const match = colorStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (match) {
      return `rgba(${match[1]}, ${match[2]}, ${match[3]}, ${opacity.toFixed(2)})`;
    }
    return colorStr;
  }

  function getTileVisualStyle(tile) {
    const themeId = app.table?.currentThemeId || "multiverso-original";
    const theme = THEMES[themeId] || THEMES["multiverso-original"];
    const opacity = app.customStyle.hexOpacity;

    const zStyle =
      theme.uniformZone ||
      (theme.zones && theme.zones[tile.zone]) ||
      THEMES["multiverso-original"].zones[1];

    if (tile.type === "rupture") {
      return {
        fill: applyOpacity(zStyle.ruptureFill, Math.min(1, opacity + 0.08)),
        stroke: zStyle.ruptureStroke,
        text: zStyle.ruptureText || "#ffffff",
      };
    }
    return {
      fill: applyOpacity(zStyle.fill, opacity),
      stroke: zStyle.stroke,
      text: zStyle.text,
    };
  }

  const UNIVERSE_CLASS_MAP = {
    "o-alerta": "universe-alerta",
    "ablon-13": "universe-ablon",
    "overdrive": "universe-overdrive",
    "a-praga": "universe-praga",
    "elisia": "universe-elisia",
    "ira-de-gaia": "universe-gaia",
  };
  let lastBoardUniverseId = null;

  function triggerRuptureSweep() {
    const sweep = document.getElementById("ruptureSweepOverlay");
    if (!sweep) return;
    sweep.classList.remove("active");
    void sweep.offsetWidth;
    sweep.classList.add("active");
    clearTimeout(sweep._timer);
    sweep._timer = setTimeout(() => sweep.classList.remove("active"), 840);
  }

  function renderBoardSvg() {
    if (!els.boardSvg || !app.room || !app.table) return;
    const cs = app.customStyle;
    const uid = app.table.activeUniverseId || "o-alerta";
    const OFFICIAL_UNIVERSE_THEME_MAP = {
      "o-alerta": "o-alerta",
      "a-praga": "a-praga",
      "ablon-13": "ablon-13",
      "overdrive": "code-404",
      "elisia": "elisia",
      "ira-de-gaia": "ruptura-dimensional",
    };
    const resolvedThemeId = !app.trainingMode
      ? OFFICIAL_UNIVERSE_THEME_MAP[uid] || app.table.currentThemeId
      : app.table.currentThemeId;
    const activeThemeObj = THEMES[resolvedThemeId] || THEMES["o-alerta"] || THEMES["multiverso-original"];
    if (!app.trainingMode && activeThemeObj && activeThemeObj.bgImage) {
      cs.bgImage = activeThemeObj.bgImage;
    }
    const isBakedHexes = Boolean(activeThemeObj && activeThemeObj.bakedHexes && !app.trainingMode);
    if (els.mesa3d) {
      els.mesa3d.setAttribute("data-universe-theme", uid);
      Object.values(UNIVERSE_CLASS_MAP).forEach((cls) => els.mesa3d.classList.remove(cls));
      els.mesa3d.classList.add(UNIVERSE_CLASS_MAP[uid] || "universe-alerta");
      els.mesa3d.classList.toggle("baked-hexes", isBakedHexes);
      els.mesa3d.classList.toggle("training-holo-mode", Boolean(app.trainingMode));
    }
    if (lastBoardUniverseId !== null && lastBoardUniverseId !== uid) {
      triggerRuptureSweep();
    }
    lastBoardUniverseId = uid;
    // A arte de fundo é renderizada dentro do próprio #boardSvg (mesmo viewBox 1440x810 dos hexágonos)
    // para garantir alinhamento 1:1 absoluto em qualquer resolução, proporção ou zoom de tela.
    els.boardBgLayer.style.backgroundImage = "none";
    els.boardTintOverlay.style.opacity = "0";
    if (els.mesa3d) {
      els.mesa3d.style.setProperty("--bg-parallax-x", "0px");
      els.mesa3d.style.setProperty("--bg-parallax-y", "0px");
    }

    const svgNS = "http://www.w3.org/2000/svg";
    els.boardSvg.innerHTML = "";

    const defs = document.createElementNS(svgNS, "defs");
    const bgClip = document.createElementNS(svgNS, "clipPath");
    bgClip.setAttribute("id", "boardBgClip");
    const bgClipRect = document.createElementNS(svgNS, "rect");
    bgClipRect.setAttribute("x", "0");
    bgClipRect.setAttribute("y", "0");
    bgClipRect.setAttribute("width", "1440");
    bgClipRect.setAttribute("height", "810");
    bgClipRect.setAttribute("rx", "12");
    bgClipRect.setAttribute("ry", "12");
    bgClip.appendChild(bgClipRect);
    defs.appendChild(bgClip);

    [
      { id: "pat-tile-0", href: "assets/tile0_inicio.png" },
      { id: "pat-tile-30", href: "assets/tile30_convergencia.png" },
      { id: "pat-tile-79", href: "assets/tile79_incursao.png" },
      { id: "pat-tile-80", href: "assets/tile80_fim.png" },
    ].forEach((sp) => {
      const pat = document.createElementNS(svgNS, "pattern");
      pat.setAttribute("id", sp.id);
      pat.setAttribute("patternUnits", "objectBoundingBox");
      pat.setAttribute("width", "1");
      pat.setAttribute("height", "1");

      const img = document.createElementNS(svgNS, "image");
      img.setAttribute("href", sp.href);
      img.setAttribute("x", "0");
      img.setAttribute("y", "0");
      img.setAttribute("width", "105");
      img.setAttribute("height", "91");
      img.setAttribute("preserveAspectRatio", "xMidYMid slice");
      pat.appendChild(img);
      defs.appendChild(pat);
    });
    els.boardSvg.appendChild(defs);

    if (!app.trainingMode && cs.bgImage) {
      const bgImg = document.createElementNS(svgNS, "image");
      bgImg.setAttribute("id", "boardBgSvgImage");
      bgImg.setAttribute("href", cs.bgImage);
      bgImg.setAttribute("x", "0");
      bgImg.setAttribute("y", "0");
      bgImg.setAttribute("width", "1440");
      bgImg.setAttribute("height", "810");
      bgImg.setAttribute("preserveAspectRatio", "none");
      bgImg.setAttribute("clip-path", "url(#boardBgClip)");
      bgImg.setAttribute("pointer-events", "none");
      els.boardSvg.appendChild(bgImg);
    }

    const tilesLayer = document.createElementNS(svgNS, "g");
    tilesLayer.setAttribute("id", "tilesLayer");
    const activePlayer = app.room.players[app.table.activePlayerIndex];
    const destroyedMaxTile = getMeteorDestroyedMaxTile();
    const ruptureOff = rupturesDisabledByMeteor();

    // Casa onde o jogador vai parar após rolar o dado
    // Ira de Gaia: apenas Tornado aponta para trás (recuo); Vulcão avança normalmente
    let landingTargetTileId = null;
    let landingTargetColor = "#38bdf8";
    const plh = app.table.pendingLandingHighlight;
    const gaiaCatKind =
      app.table.activeUniverseId === "ira-de-gaia" && app.table.activeCataclysm
        ? app.table.activeCataclysm.kind
        : null;
    const reverseLanding = gaiaCatKind === "tornado";
    if (plh && plh.steps > 0) {
      const rollerP = app.room.players.find((p) => p.id === plh.playerId);
      if (rollerP && !rollerP.isZombie) {
        const delta = reverseLanding ? -plh.steps : plh.steps;
        landingTargetTileId = Math.max(0, Math.min(80, (rollerP.position || 0) + delta));
        const rollerCh = CHARACTERS.find((c) => c.id === rollerP.charId);
        if (rollerCh && rollerCh.color) landingTargetColor = rollerCh.color;
      }
    }

    const chargedRuptureTileId =
      !ruptureOff && app.table.activeRuptureAlert ? app.table.activeRuptureAlert.tileId : null;
    const gaiaOverlayOpen = Boolean(app.cataclysmOverlayActive || document.getElementById("cataclysmStageOverlay"));
    if (!gaiaOverlayOpen) {
      app.settledGaiaKind = app.table.activeUniverseId === "ira-de-gaia" ? app.table.activeCataclysm?.kind || "" : "";
    }
    const gaiaKind = app.table.activeUniverseId === "ira-de-gaia" ? (app.settledGaiaKind || "") : "";
    const gaiaCatSeq = app.table.activeCataclysm?.seq || 1;

    const trainingTiles = app.trainingMode
      ? TILES.slice(0, 31).map((tl) => {
          const isTrainRupture = [4, 10, 16, 22, 27].includes(tl.id);
          if (tl.id === 30) return { ...tl, type: "fim" };
          if (isTrainRupture) return { ...tl, type: "rupture" };
          return tl;
        })
      : TILES;

    // Linha holográfica ligando as 30 casas no modo treino
    if (app.trainingMode) {
      const trailPoly = document.createElementNS(svgNS, "polyline");
      trailPoly.setAttribute("class", "training-holo-trail");
      trailPoly.setAttribute(
        "points",
        trainingTiles.map((tl) => `${tl.cx.toFixed(1)},${tl.cy.toFixed(1)}`).join(" ")
      );
      trailPoly.setAttribute("fill", "none");
      trailPoly.setAttribute("stroke", "rgba(34, 211, 238, 0.32)");
      trailPoly.setAttribute("stroke-width", "4");
      trailPoly.setAttribute("stroke-dasharray", "8 6");
      trailPoly.setAttribute("stroke-linecap", "round");
      trailPoly.setAttribute("stroke-linejoin", "round");
      trailPoly.setAttribute("pointer-events", "none");
      tilesLayer.appendChild(trailPoly);
    }

    trainingTiles.forEach((tile) => {
      const isDestroyed = tile.id >= 1 && tile.id <= destroyedMaxTile;
      const isRuptureOff = (ruptureOff && tile.type === "rupture") || (tile.id === 30 && Boolean(app.table.convergence30Used));
      const isLandingTarget = landingTargetTileId !== null && tile.id === landingTargetTileId;
      const isRuptureCharged = chargedRuptureTileId !== null && tile.id === chargedRuptureTileId;
      // Vulcão agora resolve imediatamente após o dado (par +2 / ímpar -1), então não mantém casas acesas no tabuleiro
      const isGaiaLava = false;
      const isGaiaTsunami = gaiaKind === "tsunami";
      const isGaiaShortCircuit =
        isGaiaTsunami && (tile.type === "rupture" || tile.type === "convergence" || tile.type === "incursion");

      const g = document.createElementNS(svgNS, "g");
      g.setAttribute(
        "class",
        `hex-tile-group ${activePlayer && activePlayer.position === tile.id ? "active-tile" : ""} ${isLandingTarget ? "landing-target" : ""} ${isRuptureCharged ? "rupture-charged" : ""} ${isDestroyed ? "destroyed-tile" : ""} ${isRuptureOff ? "rupture-disabled" : ""} ${isGaiaLava ? "gaia-lava-tile" : ""} ${isGaiaTsunami ? "gaia-tsunami-tile" : ""} ${isGaiaShortCircuit ? "gaia-shortcircuit-tile" : ""}`
      );
      if (isLandingTarget) {
        g.style.setProperty("--landing-col", landingTargetColor);
      }
      g.setAttribute("data-tile-id", tile.id);

      const style = getTileVisualStyle(tile);
      const outerPts = getFlatTopHexPoints(tile.cx, tile.cy, tile.w, tile.h, cs.hexScale);
      const innerPts = getFlatTopHexPoints(tile.cx, tile.cy, tile.w, tile.h, cs.hexScale * 0.9);

      const poly = document.createElementNS(svgNS, "polygon");
      poly.setAttribute("class", "hex-polygon");
      poly.setAttribute("points", outerPts);
      poly.setAttribute("pointer-events", "all");

      if (app.trainingMode) {
        if (tile.id === 0) {
          poly.setAttribute("fill", "rgba(14, 116, 144, 0.78)");
          poly.setAttribute("stroke", "#38bdf8");
          poly.setAttribute("stroke-width", "3.2");
        } else if (tile.id === 30) {
          poly.setAttribute("fill", "rgba(6, 78, 59, 0.82)");
          poly.setAttribute("stroke", "#34d399");
          poly.setAttribute("stroke-width", "3.6");
        } else if (tile.type === "rupture") {
          poly.setAttribute("fill", "rgba(88, 28, 135, 0.72)");
          poly.setAttribute("stroke", "#e879f9");
          poly.setAttribute("stroke-width", "3");
        } else {
          poly.setAttribute("fill", "rgba(6, 26, 48, 0.68)");
          poly.setAttribute("stroke", "#22d3ee");
          poly.setAttribute("stroke-width", "2.4");
        }
      } else if (isBakedHexes) {
        if (isGaiaLava) {
          poly.setAttribute("fill", "rgba(234, 88, 12, 0.32)");
          poly.setAttribute("stroke", "#fb923c");
          poly.setAttribute("stroke-width", "3");
        } else if (isGaiaTsunami) {
          poly.setAttribute("fill", isGaiaShortCircuit ? "rgba(14, 116, 144, 0.34)" : "rgba(12, 74, 138, 0.24)");
          poly.setAttribute("stroke", isGaiaShortCircuit ? "#fde047" : "#38bdf8");
          poly.setAttribute("stroke-width", "2.6");
        } else {
          poly.setAttribute("fill", "transparent");
          poly.setAttribute("stroke", "transparent");
          poly.setAttribute("stroke-width", "2.8");
        }
      } else if (cs.useSpecialTextures && tile.id === 0) {
        poly.setAttribute("fill", "url(#pat-tile-0)");
        poly.setAttribute("stroke", "#0f172a");
        poly.setAttribute("stroke-width", cs.strokeWidth + 0.5);
      } else if (cs.useSpecialTextures && tile.id === 30 && !app.trainingMode) {
        poly.setAttribute("fill", "url(#pat-tile-30)");
        poly.setAttribute("stroke", "#9333ea");
        poly.setAttribute("stroke-width", cs.strokeWidth + 0.8);
      } else if (cs.useSpecialTextures && tile.id === 30 && app.trainingMode) {
        poly.setAttribute("fill", "url(#pat-tile-80)");
        poly.setAttribute("stroke", "#10b981");
        poly.setAttribute("stroke-width", cs.strokeWidth + 1.0);
      } else if (cs.useSpecialTextures && tile.id === 79) {
        poly.setAttribute("fill", "url(#pat-tile-79)");
        poly.setAttribute("stroke", "#f8fafc");
        poly.setAttribute("stroke-width", cs.strokeWidth + 0.5);
      } else if (cs.useSpecialTextures && tile.id === 80) {
        poly.setAttribute("fill", "url(#pat-tile-80)");
        poly.setAttribute("stroke", "#e2e8f0");
        poly.setAttribute("stroke-width", cs.strokeWidth + 0.5);
      } else if (isGaiaLava) {
        poly.setAttribute("fill", "rgba(194, 48, 12, 0.90)");
        poly.setAttribute("stroke", "#fb923c");
        poly.setAttribute("stroke-width", cs.strokeWidth + 0.5);
        poly.setAttribute("filter", "url(#gaia-lava-glow)");
      } else if (isGaiaTsunami) {
        poly.setAttribute("fill", isGaiaShortCircuit ? "rgba(14, 116, 144, 0.9)" : "rgba(12, 74, 138, 0.84)");
        poly.setAttribute("stroke", isGaiaShortCircuit ? "#fde047" : "#38bdf8");
        poly.setAttribute("stroke-width", cs.strokeWidth);
      } else {
        poly.setAttribute("fill", style.fill);
        poly.setAttribute("stroke", style.stroke);
        poly.setAttribute("stroke-width", cs.strokeWidth);
      }
      poly.setAttribute("stroke-linejoin", "round");
      g.appendChild(poly);

      if (!isBakedHexes) {
        const innerPoly = document.createElementNS(svgNS, "polygon");
        innerPoly.setAttribute("points", innerPts);
        innerPoly.setAttribute("fill", "none");
        innerPoly.setAttribute("stroke", "rgba(255, 255, 255, 0.2)");
        innerPoly.setAttribute("stroke-width", "1.2");
        innerPoly.setAttribute("pointer-events", "none");
        g.appendChild(innerPoly);

        if (!(cs.useSpecialTextures && ((tile.id === 30 && !app.trainingMode) || tile.id === 79))) {
          const text = document.createElementNS(svgNS, "text");
          text.setAttribute("class", "hex-label");
          text.setAttribute("x", tile.cx);
          text.setAttribute("y", tile.cy + 1);

          if (tile.id === 0) {
            text.setAttribute("font-size", "16");
            text.setAttribute("fill", "#ffffff");
            text.textContent = "INÍCIO";
          } else if (tile.id === 30 && app.trainingMode) {
            text.setAttribute("class", "hex-label hex-label-fim");
            text.setAttribute("font-size", "17");
            text.setAttribute("fill", "#a7f3d0");
            text.textContent = "META";
          } else if (tile.id === 80) {
            text.setAttribute("class", "hex-label hex-label-fim");
            text.setAttribute("font-size", "18");
            text.setAttribute("fill", "#ffffff");
            text.textContent = "FIM";
          } else if (tile.type === "rupture") {
            text.setAttribute("font-size", "42");
            text.setAttribute("fill", app.trainingMode ? "#f5d0fe" : isRuptureOff ? "rgba(148, 163, 184, 0.35)" : style.text);
            text.textContent = "?";
          } else {
            text.setAttribute("font-size", "31");
            text.setAttribute("fill", app.trainingMode ? "#e0f2fe" : style.text);
            text.textContent = tile.label;
          }
          g.appendChild(text);
        }
      }

      if (isRuptureOff && !isDestroyed) {
        const ban = document.createElementNS(svgNS, "text");
        ban.setAttribute("class", "rupture-off-mark");
        ban.setAttribute("x", tile.cx);
        ban.setAttribute("y", tile.cy + 2);
        ban.setAttribute("text-anchor", "middle");
        ban.setAttribute("dominant-baseline", "central");
        ban.setAttribute("font-size", "38");
        ban.setAttribute("pointer-events", "none");
        ban.textContent = "🚫";
        g.appendChild(ban);
      }

      g.addEventListener("click", () => {
        if (app.draggingPawn) return;
        const mover = actingPlayer();
        sendCommand("table.movePlayer", { playerId: mover ? mover.id : app.youId, tileId: tile.id });
      });

      tilesLayer.appendChild(g);
    });

    els.boardSvg.appendChild(tilesLayer);

    // Barricadas leves em SVG nas bordas externas de alguns hexágonos em A Praga (quando não usa hexágonos da arte)
    if (uid === "a-praga" && !isBakedHexes) {
      const barricadesLayer = document.createElementNS(svgNS, "g");
      barricadesLayer.setAttribute("class", "praga-barricades-layer");
      barricadesLayer.setAttribute("pointer-events", "none");

      const barricadeTileIds = [2, 7, 11, 14, 18, 22, 27, 29, 34, 38, 43, 47, 52, 57, 61, 64, 68, 73, 76];
      const tileMap = new Map(trainingTiles.map((tl) => [tl.id, tl]));

      barricadeTileIds.forEach((tid, idx) => {
        const tile = tileMap.get(tid);
        if (!tile) return;

        const rx = (tile.w / 2) * cs.hexScale;
        const ry = (tile.h / 2) * cs.hexScale;
        const verts = [
          [tile.cx - rx, tile.cy],
          [tile.cx - rx * 0.5, tile.cy - ry],
          [tile.cx + rx * 0.5, tile.cy - ry],
          [tile.cx + rx, tile.cy],
          [tile.cx + rx * 0.5, tile.cy + ry],
          [tile.cx - rx * 0.5, tile.cy + ry],
        ];

        // Encontra arestas externas livres (sem outro hexágono encostado)
        const freeEdges = [];
        for (let e = 0; e < 6; e++) {
          const p1 = verts[e];
          const p2 = verts[(e + 1) % 6];
          const mx = (p1[0] + p2[0]) / 2;
          const my = (p1[1] + p2[1]) / 2;
          const nx = mx - tile.cx;
          const ny = my - tile.cy;
          const nLen = Math.hypot(nx, ny) || 1;
          const ux = nx / nLen;
          const uy = ny / nLen;
          const tx = mx + ux * 46;
          const ty = my + uy * 46;

          const hasNeighbor = trainingTiles.some(
            (other) => other.id !== tile.id && Math.hypot(other.cx - tx, other.cy - ty) < 62
          );
          if (!hasNeighbor) {
            freeEdges.push({ p1, p2, mx, my, ux, uy });
          }
        }
        if (!freeEdges.length) return;

        const chosen = freeEdges[idx % freeEdges.length];
        const angle = (Math.atan2(chosen.p2[1] - chosen.p1[1], chosen.p2[0] - chosen.p1[0]) * 180) / Math.PI;
        const bx = chosen.mx + chosen.ux * 2.5;
        const by = chosen.my + chosen.uy * 2.5;

        const bg = document.createElementNS(svgNS, "g");
        bg.setAttribute("transform", `translate(${bx.toFixed(1)}, ${by.toFixed(1)}) rotate(${angle.toFixed(1)})`);

        const variant = idx % 3;
        if (variant === 0) {
          // Barreira de concreto/trânsito com faixas de alerta amarelo e preto
          const base = document.createElementNS(svgNS, "rect");
          base.setAttribute("x", "-19");
          base.setAttribute("y", "-4.5");
          base.setAttribute("width", "38");
          base.setAttribute("height", "9");
          base.setAttribute("rx", "2");
          base.setAttribute("fill", "#475569");
          base.setAttribute("stroke", "#0f172a");
          base.setAttribute("stroke-width", "1.4");
          bg.appendChild(base);

          [-12, -2, 8].forEach((sx) => {
            const stripe = document.createElementNS(svgNS, "polygon");
            stripe.setAttribute("points", `${sx},-3.5 ${sx + 5},-3.5 ${sx + 2},3.5 ${sx - 3},3.5`);
            stripe.setAttribute("fill", "#facc15");
            bg.appendChild(stripe);
          });
        } else if (variant === 1) {
          // Tábuas de madeira improvisadas + arame farpado
          const plank1 = document.createElementNS(svgNS, "rect");
          plank1.setAttribute("x", "-20");
          plank1.setAttribute("y", "-4.2");
          plank1.setAttribute("width", "40");
          plank1.setAttribute("height", "4.4");
          plank1.setAttribute("rx", "1");
          plank1.setAttribute("fill", "#92400e");
          plank1.setAttribute("stroke", "#291509");
          plank1.setAttribute("stroke-width", "1.2");
          bg.appendChild(plank1);

          const plank2 = document.createElementNS(svgNS, "rect");
          plank2.setAttribute("x", "-17");
          plank2.setAttribute("y", "0.2");
          plank2.setAttribute("width", "34");
          plank2.setAttribute("height", "4");
          plank2.setAttribute("rx", "1");
          plank2.setAttribute("fill", "#78350f");
          plank2.setAttribute("stroke", "#291509");
          plank2.setAttribute("stroke-width", "1.2");
          bg.appendChild(plank2);

          const wire = document.createElementNS(svgNS, "path");
          wire.setAttribute("d", "M -18,-5 L -12,-1 L -6,-5 L 0,-1 L 6,-5 L 12,-1 L 18,-5");
          wire.setAttribute("fill", "none");
          wire.setAttribute("stroke", "#cbd5e1");
          wire.setAttribute("stroke-width", "1.1");
          bg.appendChild(wire);
        } else {
          // Sacos de areia empilhados na borda
          [
            { x: -16, y: -3.5, w: 11, h: 6.5, fill: "#78716c" },
            { x: -5.5, y: -4.2, w: 11, h: 7, fill: "#a8a29e" },
            { x: 5, y: -3.5, w: 11, h: 6.5, fill: "#78716c" },
          ].forEach((s) => {
            const bag = document.createElementNS(svgNS, "rect");
            bag.setAttribute("x", String(s.x));
            bag.setAttribute("y", String(s.y));
            bag.setAttribute("width", String(s.w));
            bag.setAttribute("height", String(s.h));
            bag.setAttribute("rx", "3");
            bag.setAttribute("fill", s.fill);
            bag.setAttribute("stroke", "#1c1917");
            bag.setAttribute("stroke-width", "1.2");
            bg.appendChild(bag);
          });
        }

        barricadesLayer.appendChild(bg);
      });

      els.boardSvg.appendChild(barricadesLayer);
    }

    const tokensLayer = document.createElementNS(svgNS, "g");
    const activeUnivForTokens = UNIVERSES.find((item) => item.id === app.table.activeUniverseId);
    if (activeUnivForTokens && activeUnivForTokens.hasBlackTokens) {
      (app.table.blackTokens || []).forEach((tok) => {
      if (tok.collected || (app.table.activeUniverseId === "ablon-13" && tok.destroyed)) return;
      const tile = TILES[tok.tileId];
      if (!tile) return;

      const g = document.createElementNS(svgNS, "g");
      const isOverdriveTok = app.table.activeUniverseId === "overdrive";
      const isAblonTok = app.table.activeUniverseId === "ablon-13";
      const isDestroyedAblon = isAblonTok && Boolean(tok.destroyed);
      g.setAttribute(
        "class",
        isAblonTok
          ? `board-black-token ablon-energy-marker ${isDestroyedAblon ? "is-destroyed-token" : ""}`
          : isOverdriveTok
            ? "board-black-token overdrive-chip-marker"
            : "board-black-token"
      );
      g.setAttribute("data-token-tile-id", String(tok.tileId));
      const tx = tile.cx + 31;
      const ty = tile.cy - 31;
      g.setAttribute("transform", `translate(${tx.toFixed(1)}, ${ty.toFixed(1)})`);

      if (isAblonTok || isOverdriveTok) {
        const ring = document.createElementNS(svgNS, "circle");
        ring.setAttribute("class", isAblonTok ? "energy-ring" : "od-marker-ring");
        ring.setAttribute("cx", "0");
        ring.setAttribute("cy", "0");
        ring.setAttribute("r", "18");
        ring.setAttribute("fill", isDestroyedAblon ? "rgba(239, 68, 68, 0.14)" : "rgba(34, 211, 238, 0.14)");
        ring.setAttribute("stroke", isDestroyedAblon ? "#ef4444" : "#22d3ee");
        ring.setAttribute("stroke-width", "1.4");
        if (isDestroyedAblon) ring.setAttribute("stroke-dasharray", "3 3");
        g.appendChild(ring);
      }

      const tokColor = isDestroyedAblon ? "#ef4444" : "#22d3ee";
      const disc = document.createElementNS(svgNS, "circle");
      disc.setAttribute("cx", "0");
      disc.setAttribute("cy", "0");
      disc.setAttribute("r", isAblonTok || isOverdriveTok ? "13.5" : "15");
      disc.setAttribute("fill", "#060b14");
      disc.setAttribute("stroke", tokColor);
      disc.setAttribute("stroke-width", isAblonTok || isOverdriveTok ? "2.1" : "2.6");
      g.appendChild(disc);

      const iconSvg = document.createElementNS(svgNS, "svg");
      iconSvg.setAttribute("x", "-8.5");
      iconSvg.setAttribute("y", "-8.5");
      iconSvg.setAttribute("width", "17");
      iconSvg.setAttribute("height", "17");
      iconSvg.setAttribute("viewBox", "0 0 24 24");
      iconSvg.setAttribute("fill", "none");
      iconSvg.setAttribute("stroke", tokColor);
      iconSvg.setAttribute("stroke-width", "2.1");
      iconSvg.setAttribute("stroke-linecap", "round");
      iconSvg.setAttribute("stroke-linejoin", "round");
      iconSvg.innerHTML = isOverdriveTok
        ? `<circle cx="8" cy="12" r="3.5" fill="rgba(34,211,238,0.2)"/><path d="M11.5 12H20"/><path d="M16.5 12v3M19.5 12v2.4"/>`
        : `<polygon points="12 2 20 7 20 17 12 22 4 17 4 7" fill="rgba(34,211,238,0.18)"/><circle cx="12" cy="12" r="3" fill="${tokColor}" stroke="none"/><path d="M12 5v2M12 17v2M5.5 8.5l1.7 1M16.8 14.5l1.7 1M18.5 8.5l-1.7 1M7.2 14.5l-1.7 1"/>`;
      g.appendChild(iconSvg);

      g.addEventListener("click", (e) => {
        e.stopPropagation();
        sendCommand("table.collectToken", { tileId: tok.tileId });
      });

        tokensLayer.appendChild(g);
      });
    }
    els.boardSvg.appendChild(tokensLayer);
  }

  /* ==========================================================================
     10. MINIATURAS "PAPER STANDEE"
     ========================================================================== */
  function findNearestHexTile(x, y) {
    let bestTile = TILES[0];
    let bestDist = Infinity;
    for (const tile of TILES) {
      const dx = tile.cx - x;
      const dy = tile.cy - y;
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        bestTile = tile;
      }
    }
    return bestTile;
  }

  // =========================================================================
  // SISTEMA DE ANIMAÇÕES INDIVIDUAIS POR PERSONAGEM (SPRITESHEETS EM GRADE)
  // =========================================================================
  // Cada personagem pode definir sua própria spritesheet em grade (cols x rows)
  // e seus estados (idle, runRight, runLeft, stop, teleportOut, teleportIn).
  // Personagens sem entrada aqui continuam usando o formato padrão 6x1.
  // Helper para converter índices row-major (como no Orionjson.json) em frames { col, row, duration }
  function framesFromIndices(indices, cols, fps = 8, extra = {}) {
    const dur = Math.max(40, Math.round(1000 / Math.max(1, fps)));
    return indices.map((idx) => ({
      col: idx % cols,
      row: Math.floor(idx / cols),
      duration: dur,
      ...extra,
    }));
  }

  const ORION_SHEETS = {
    idle: "spritesheets/Orion/Orion_aguardando.png?v=20261230a",
    run: "spritesheets/Orion/Orion_correndo.png?v=20261230a",
    dash: encodeURI("spritesheets/Orion/Orion_Avança.png?v=20261230a"),
    nexus: "spritesheets/Orion/Orion_nexus.png?v=20261230a",
  };

  const VENUS_SHEETS = {
    idle: "spritesheets/Venus/Venus_aguardand.png?v=20261230a",
    run: "spritesheets/Venus/Venus_correndo.png?v=20261230a",
    comum: "spritesheets/Venus/Venus_comum.png?v=20261230a",
    nexus: "spritesheets/Venus/Venus_nexus.png?v=20261230a",
  };

  // Precarrega todas as spritesheets para evitar piscadas ao trocar de estado
  [...Object.values(ORION_SHEETS), ...Object.values(VENUS_SHEETS)].forEach((url) => {
    const img = new Image();
    img.src = url;
  });

  const CHARACTER_ANIMATIONS = {
    orion: {
      mode: "grid",
      mediaKey: "orion_spritesheets",
      fallbackUrl: ORION_SHEETS.idle,
      cols: 8,
      rows: 2,
      // Cada spritesheet do Orion é 2172x724 (8x2 = 16 frames, proporção 3:4 -> 72x96px no tabuleiro)
      width: 72,
      height: 96,
      topOffset: -62,
      flipLeft: true,
      flipRight: false,
      teleportGlow: "#38bdf8",
      states: {
        idle: {
          sheet: ORION_SHEETS.idle,
          cols: 8,
          rows: 2,
          // Pose estática limpa enquanto aguarda (sem efeito slideshow/tremido)
          frames: [{ col: 0, row: 0, duration: 1000 }],
          loop: true,
        },
        runRight: {
          sheet: ORION_SHEETS.run,
          cols: 8,
          rows: 2,
          frames: framesFromIndices([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], 8, 12),
          loop: true,
        },
        stop: {
          sheet: ORION_SHEETS.idle,
          cols: 8,
          rows: 2,
          frames: [{ col: 0, row: 0, duration: 100 }],
          loop: false,
          next: "idle",
        },
        dash: {
          sheet: ORION_SHEETS.dash,
          cols: 8,
          rows: 2,
          frames: framesFromIndices([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], 8, 14),
          loop: false,
          next: "idle",
        },
        nexus: {
          sheet: ORION_SHEETS.nexus,
          cols: 8,
          rows: 2,
          frames: [
            ...framesFromIndices([0, 1, 2, 3, 4, 5], 8, 13),
            ...framesFromIndices([6, 7, 8, 9, 10], 8, 11, { fx: "lightning" }),
            ...framesFromIndices([11, 12, 13, 14, 15], 8, 12),
          ],
          loop: false,
          next: "idle",
        },
      },
    },
    venus: {
      mode: "grid",
      mediaKey: "venus_spritesheets",
      fallbackUrl: VENUS_SHEETS.idle,
      cols: 8,
      rows: 2,
      // Cada spritesheet da Venus é 2172x724 (8x2 = 16 frames, proporção 3:4 -> 72x96px no tabuleiro)
      width: 72,
      height: 96,
      topOffset: -62,
      flipLeft: true,
      flipRight: false,
      teleportGlow: "#ec4899",
      states: {
        idle: {
          sheet: VENUS_SHEETS.idle,
          cols: 8,
          rows: 2,
          // Pose estática limpa enquanto aguarda (sem efeito slideshow/tremido)
          frames: [{ col: 0, row: 0, duration: 1000 }],
          loop: true,
        },
        runRight: {
          sheet: VENUS_SHEETS.run,
          cols: 8,
          rows: 2,
          frames: framesFromIndices([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], 8, 12),
          loop: true,
        },
        stop: {
          sheet: VENUS_SHEETS.idle,
          cols: 8,
          rows: 2,
          frames: [{ col: 0, row: 0, duration: 100 }],
          loop: false,
          next: "idle",
        },
        comum: {
          sheet: VENUS_SHEETS.comum,
          cols: 8,
          rows: 2,
          frames: framesFromIndices([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], 8, 12),
          loop: false,
          next: "idle",
        },
        nexusStart: {
          sheet: VENUS_SHEETS.nexus,
          cols: 8,
          rows: 2,
          frames: framesFromIndices([0, 1, 2, 3, 4, 5, 6, 7], 8, 12),
          loop: false,
          holdLast: true,
        },
        nexusEnd: {
          sheet: VENUS_SHEETS.nexus,
          cols: 8,
          rows: 2,
          frames: framesFromIndices([8, 9, 10, 11, 12, 13, 14, 15], 8, 12),
          loop: false,
          next: "idle",
        },
      },
    },
  };

  function getCharacterAnimConfig(charId) {
    return (charId && CHARACTER_ANIMATIONS[charId]) || null;
  }

  function stopStandeeAnimTimer(el) {
    if (!el) return;
    if (el._animTimer) {
      clearTimeout(el._animTimer);
      el._animTimer = null;
    }
  }

  function renderStandeeAnimFrame(el, frame, stateDef = null) {
    if (!el || !el._animConfig || !frame) return;
    const fig = el.querySelector(".standee-figure");
    if (!fig) return;
    const cfg = el._animConfig;
    const w = (stateDef && stateDef.width) || cfg.width || cfg.size || 86;
    const h = (stateDef && stateDef.height) || cfg.height || cfg.size || 86;
    const cols = (stateDef && stateDef.cols) || cfg.cols || 4;
    const rows = (stateDef && stateDef.rows) || cfg.rows || 4;
    if (stateDef && stateDef.sheet) {
      const targetBg = `url("${stateDef.sheet}")`;
      if (fig.dataset.animSheet !== stateDef.sheet) {
        fig.dataset.animSheet = stateDef.sheet;
        fig.style.backgroundImage = targetBg;
      }
    }
    el.style.setProperty("--sprite-cols", String(cols));
    el.style.setProperty("--sprite-rows", String(rows));
    fig.style.backgroundPosition = `${-frame.col * w}px ${-frame.row * h}px`;
    el.classList.toggle("anim-fx-lightning", frame.fx === "lightning");
  }

  function setStandeeAnimState(el, requestedState, onComplete = null, forceRestart = false) {
    if (!el || !el._animConfig) {
      if (typeof onComplete === "function") onComplete();
      return;
    }
    const cfg = el._animConfig;
    const states = cfg.states || {};
    let stateName = requestedState;
    if (stateName === "run") {
      stateName = el.classList.contains("facing-left") && states.runLeft ? "runLeft" : "runRight";
    }
    if (!states[stateName]) {
      stateName = states.idle ? "idle" : Object.keys(states)[0];
    }
    const stateDef = states[stateName];
    if (!stateDef || !Array.isArray(stateDef.frames) || stateDef.frames.length === 0) {
      if (typeof onComplete === "function") onComplete();
      return;
    }

    if (!forceRestart && el._animState === stateName && stateDef.loop) {
      return;
    }

    stopStandeeAnimTimer(el);
    el._animState = stateName;
    let frameIdx = 0;

    const playNext = () => {
      if (!el.isConnected || el._animState !== stateName) return;
      const frame = stateDef.frames[frameIdx];
      renderStandeeAnimFrame(el, frame, stateDef);

      if (stateDef.frames.length === 1 && stateDef.loop) {
        return;
      }

      const dur = Math.max(40, Number(frame.duration) || 120);
      el._animTimer = setTimeout(() => {
        if (!el.isConnected || el._animState !== stateName) return;
        frameIdx += 1;
        if (frameIdx >= stateDef.frames.length) {
          if (stateDef.loop) {
            frameIdx = 0;
            playNext();
          } else if (stateDef.holdLast) {
            el._animTimer = null;
          } else {
            el._animTimer = null;
            el.classList.remove("anim-fx-lightning");
            if (typeof onComplete === "function") {
              onComplete();
            } else if (stateDef.next) {
              setStandeeAnimState(el, stateDef.next, null, true);
            }
          }
        } else {
          playNext();
        }
      }, dur);
    };

    playNext();
  }

  function applyStandeeAnimConfig(el, charId) {
    const cfg = getCharacterAnimConfig(charId);
    const prevCfg = el._animConfig || null;
    if (cfg && cfg.mode === "grid") {
      const w = cfg.width || cfg.size || 86;
      const h = cfg.height || cfg.size || 86;
      el._animConfig = cfg;
      el.classList.add("has-custom-anim");
      el.classList.toggle("no-flip-left", cfg.flipLeft === false);
      el.classList.toggle("flip-right", Boolean(cfg.flipRight));
      el.style.setProperty("--sprite-size", `${w}px`);
      el.style.setProperty("--sprite-width", `${w}px`);
      el.style.setProperty("--sprite-height", `${h}px`);
      el.style.setProperty("--sprite-top-offset", `${cfg.topOffset ?? -68}px`);
      el.style.setProperty("--sprite-cols", String(cfg.cols || 4));
      el.style.setProperty("--sprite-rows", String(cfg.rows || 4));
      el.style.setProperty("--anim-fx-col", cfg.teleportGlow || "#a855f7");
      if (prevCfg !== cfg || !el._animState) {
        setStandeeAnimState(el, "idle", null, true);
      }
    } else {
      if (prevCfg) {
        stopStandeeAnimTimer(el);
        el._animConfig = null;
        el._animState = null;
        const fig = el.querySelector(".standee-figure");
        if (fig) fig.style.backgroundPosition = "";
      }
      el.classList.remove("has-custom-anim", "no-flip-left", "flip-right", "anim-fx-lightning", "is-teleporting");
      el.style.removeProperty("--sprite-size");
      el.style.removeProperty("--sprite-width");
      el.style.removeProperty("--sprite-height");
      el.style.removeProperty("--sprite-top-offset");
      el.style.removeProperty("--sprite-cols");
      el.style.removeProperty("--sprite-rows");
      el.style.removeProperty("--anim-fx-col");
    }
  }

  function cancelStandeeWalk(el) {
    if (!el) return;
    if (el._walkTimer) {
      clearTimeout(el._walkTimer);
      el._walkTimer = null;
    }
    if (el._quakeRaf) {
      cancelAnimationFrame(el._quakeRaf);
      el._quakeRaf = null;
    }
    el._walking = false;
    el._walkTarget = null;
    el.style.transition = "";
    el.style.removeProperty("--quake-tilt");
    el.classList.remove("is-running", "is-teleporting", "anim-fx-lightning", "glitch-out", "glitch-in", "quake-launched", "quake-suck-in", "quake-drop-in");
    if (el._animConfig) {
      setStandeeAnimState(el, "idle");
    }
  }

  function spawnGlitchBurst(xPx, yPx, color) {
    if (!els.standeesLayer) return;
    const fx = document.createElement("div");
    fx.className = "glitch-teleport-fx";
    fx.style.left = `${xPx.toFixed(1)}px`;
    fx.style.top = `${yPx.toFixed(1)}px`;
    fx.style.setProperty("--glitch-col", color || "#38bdf8");
    // Feixe luminoso + faixas de glitch + 10 brilhinhos (sparkles) na cor do personagem
    let html = `<div class="glitch-beam"></div><div class="glitch-slice s1"></div><div class="glitch-slice s2"></div><div class="glitch-slice s3"></div>`;
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2 + (Math.random() * 0.5 - 0.25);
      const rad = 22 + Math.random() * 34;
      const dx = Math.cos(ang) * rad;
      const dy = Math.sin(ang) * rad - 26;
      const sz = 4 + Math.random() * 6;
      const delay = Math.floor(Math.random() * 120);
      html += `<span class="glitch-spark" style="--dx:${dx.toFixed(1)}px;--dy:${dy.toFixed(1)}px;--sz:${sz.toFixed(1)}px;animation-delay:${delay}ms"></span>`;
    }
    fx.innerHTML = html;
    els.standeesLayer.appendChild(fx);
    setTimeout(() => fx.remove(), 620);
  }

  function glitchTeleportStandee(el, fromTile, toTile, finalLeftPx, finalTopPx, color) {
    cancelStandeeWalk(el);

    // Se o personagem possui animação própria de teleporte (ex: Orion v2), executa a sequência da spritesheet!
    if (el._animConfig && el._animConfig.states?.teleportOut && el._animConfig.states?.teleportIn) {
      el._walking = true;
      el._walkTarget = toTile;
      el.style.transition = "none";
      el.classList.add("is-teleporting");

      setStandeeAnimState(
        el,
        "teleportOut",
        () => {
          if (!el._walking) return;
          el.style.left = `${finalLeftPx.toFixed(1)}px`;
          el.style.top = `${finalTopPx.toFixed(1)}px`;
          updateDepth();

          setStandeeAnimState(
            el,
            "teleportIn",
            () => {
              if (!el._walking) return;
              el._walking = false;
              el._walkTarget = null;
              el._walkTimer = null;
              el.style.transition = "";
              el.classList.remove("is-teleporting", "anim-fx-lightning");
              setStandeeAnimState(el, "idle", null, true);
            },
            true
          );
        },
        true
      );
      return;
    }

    const oldLeft = parseFloat(el.style.left) || (TILES[fromTile]?.cx || 0);
    const oldTop = parseFloat(el.style.top) || (TILES[fromTile]?.cy || 0);

    el._walking = true;
    el._walkTarget = toTile;
    el.style.transition = "none";
    el.style.setProperty("--glitch-col", color || "#38bdf8");
    el.classList.add("glitch-out");
    spawnGlitchBurst(oldLeft, oldTop, color);

    // Fase 1 -> 2: some na origem e rematerializa com glitch + brilhinhos na casa de destino
    el._walkTimer = setTimeout(() => {
      if (!el._walking) return;
      el.classList.remove("glitch-out");
      el.style.left = `${finalLeftPx.toFixed(1)}px`;
      el.style.top = `${finalTopPx.toFixed(1)}px`;
      updateDepth();
      el.classList.add("glitch-in");
      spawnGlitchBurst(finalLeftPx, finalTopPx, color);

      el._walkTimer = setTimeout(() => {
        el._walking = false;
        el._walkTarget = null;
        el._walkTimer = null;
        el.style.transition = "";
        el.classList.remove("glitch-in");
      }, 420);
    }, 340);
  }

  function syncRuptureTileSurge(activeAlert) {
    if (!els.standeesLayer) return;
    const existing = els.standeesLayer.querySelector("#activeRuptureSurge");
    if (!activeAlert || rupturesDisabledByMeteor()) {
      if (existing) existing.remove();
      return;
    }
    const tile = TILES[activeAlert.tileId];
    if (!tile) {
      if (existing) existing.remove();
      return;
    }
    const xPx = tile.cx;
    const yPx = tile.cy;

    if (existing && Number(existing.dataset.tileId) === activeAlert.tileId) {
      existing.style.left = `${xPx.toFixed(1)}px`;
      existing.style.top = `${yPx.toFixed(1)}px`;
      return;
    }
    if (existing) existing.remove();

    const fx = document.createElement("div");
    fx.id = "activeRuptureSurge";
    fx.className = "rupture-tile-surge";
    fx.dataset.tileId = String(activeAlert.tileId);
    fx.style.left = `${xPx.toFixed(1)}px`;
    fx.style.top = `${yPx.toFixed(1)}px`;
    fx.innerHTML = `
      <div class="rupture-surge-ring"></div>
      <svg class="rupture-bolts-svg" viewBox="-70 -70 140 140" aria-hidden="true">
        <polyline class="r-bolt b1" points="0,0 -14,-22 -4,-34 -24,-60" />
        <polyline class="r-bolt b2" points="0,0 18,-18 10,-32 34,-54" />
        <polyline class="r-bolt b3" points="0,0 26,6 36,-4 60,12" />
        <polyline class="r-bolt b4" points="0,0 -24,8 -38,-2 -58,18" />
        <polyline class="r-bolt b5" points="0,0 10,24 22,30 16,56" />
        <polyline class="r-bolt b6" points="0,0 -12,22 -24,32 -18,54" />
      </svg>
      <div class="rupture-glitch-bar g1"></div>
      <div class="rupture-glitch-bar g2"></div>
      <div class="rupture-glitch-bar g3"></div>
    `;
    els.standeesLayer.appendChild(fx);
  }

  function spawnPurpleRift(xPx, yPx, isDrop = false) {
    if (!els.standeesLayer) return;
    const rift = document.createElement("div");
    rift.className = `quake-rift-tear ${isDrop ? "drop-rift" : "suck-rift"}`;
    rift.style.left = `${xPx.toFixed(1)}px`;
    rift.style.top = `${yPx.toFixed(1)}px`;
    els.standeesLayer.appendChild(rift);
    setTimeout(() => rift.remove(), 950);
  }

  function playDimensionalQuakeEffect(quakeAnim) {
    const vp = els.boardViewport || document.getElementById("boardViewport");
    if (!vp) return;

    // Tremor suave no tabuleiro
    vp.classList.remove("board-quake-shake");
    void vp.offsetWidth;
    vp.classList.add("board-quake-shake");
    setTimeout(() => vp.classList.remove("board-quake-shake"), 650);

    // Flash roxo dimensional + onda de choque
    const ring = document.createElement("div");
    ring.className = "quake-shockwave-ring";
    vp.appendChild(ring);
    setTimeout(() => ring.remove(), 1100);

    // Banner compacto no topo
    const oldBanner = vp.querySelector(".quake-impact-banner");
    if (oldBanner) oldBanner.remove();
    const banner = document.createElement("div");
    banner.className = "quake-impact-banner";
    banner.innerHTML = `<strong>⚡ RUPTURA DETECTADA!</strong>`;
    vp.appendChild(banner);
    setTimeout(() => banner.remove(), 2200);
  }

  function launchStandeeByQuake(el, fromTile, toTile, finalLeftPx, finalTopPx, color) {
    cancelStandeeWalk(el);
    const startLeft = parseFloat(el.style.left) || (TILES[fromTile]?.cx || 0);
    const startTop = parseFloat(el.style.top) || (TILES[fromTile]?.cy || 0);

    el._walking = true;
    el._walkTarget = toTile;
    el.style.transition = "none";

    // Fase 1: Rasgo roxo abre no local atual e suga o personagem para dentro
    spawnPurpleRift(startLeft, startTop - 18, false);
    spawnGlitchBurst(startLeft, startTop, "#a855f7");
    el.classList.add("quake-suck-in");

    // Fase 2: Rasgo roxo abre acima da nova casa (10 casas atrás) e o personagem cai no tabuleiro!
    el._walkTimer = setTimeout(() => {
      if (!el._walking) return;
      el.classList.remove("quake-suck-in");
      el.style.left = `${finalLeftPx.toFixed(1)}px`;
      el.style.top = `${finalTopPx.toFixed(1)}px`;
      updateDepth();

      spawnPurpleRift(finalLeftPx, finalTopPx - 58, true);
      el.classList.add("quake-drop-in");

      setTimeout(() => {
        spawnGlitchBurst(finalLeftPx, finalTopPx, "#c084fc");
      }, 280);

      el._walkTimer = setTimeout(() => {
        el._walking = false;
        el._walkTarget = null;
        el._walkTimer = null;
        el.style.transition = "";
        el.classList.remove("quake-drop-in");
        updateDepth();
      }, 540);
    }, 460);
  }

  function playRuptureShutdownVisual(tileId) {
    if (!els.standeesLayer) return;
    const tile = TILES[tileId];
    if (!tile) return;
    const oldFx = els.standeesLayer.querySelector(`#ruptureShutdownFx_${tileId}`);
    if (oldFx) oldFx.remove();

    const fx = document.createElement("div");
    fx.id = `ruptureShutdownFx_${tileId}`;
    fx.className = "rupture-shutdown-fx";
    fx.style.left = `${tile.cx.toFixed(1)}px`;
    fx.style.top = `${tile.cy.toFixed(1)}px`;
    fx.innerHTML = `
      <div class="rs-powerdown-disc"></div>
      <div class="rs-shock-ring"></div>
      <svg class="rs-bolts" viewBox="-70 -70 140 140" aria-hidden="true">
        <polyline class="rs-bolt b1" points="0,0 -16,-20 -6,-34 -26,-56" />
        <polyline class="rs-bolt b2" points="0,0 18,-16 8,-30 34,-50" />
        <polyline class="rs-bolt b3" points="0,0 26,8 38,-4 58,14" />
        <polyline class="rs-bolt b4" points="0,0 -26,10 -40,-2 -58,20" />
      </svg>
    `;
    els.standeesLayer.appendChild(fx);
    // Animação puramente visual: desliga momentaneamente e depois o Ponto de Ruptura volta ao normal
    setTimeout(() => fx.classList.add("is-powering-up"), 1350);
    setTimeout(() => fx.remove(), 2050);
  }

  function playOrionNexusShutdown(el, tileId) {
    if (!el) return;
    if (el._animConfig && el._animConfig.states?.nexus) {
      el.classList.add("is-teleporting");
      setStandeeAnimState(
        el,
        "nexus",
        () => {
          el.classList.remove("is-teleporting", "anim-fx-lightning");
          setStandeeAnimState(el, "idle", null, true);
        },
        true
      );
      // Dispara o choque/desligamento no ponto de ruptura no exato instante da mão no chão
      setTimeout(() => playRuptureShutdownVisual(tileId), 420);
    } else {
      playRuptureShutdownVisual(tileId);
    }
  }

  function dashStandeePath(el, fromTile, toTile, finalLeftPx, finalTopPx) {
    cancelStandeeWalk(el);
    const startX = parseFloat(el.style.left) || (TILES[fromTile]?.cx || 0);
    if (Math.abs(finalLeftPx - startX) > 1.5) {
      el.classList.toggle("facing-left", finalLeftPx < startX);
    }
    el._walking = true;
    el._walkTarget = toTile;
    el.classList.add("is-running", "is-dashing");
    el.style.transition = "none";

    // Pequena antecipação (frames iniciais de agachar/ligar propulsores) antes de deslizar rapidamente até o destino
    if (el._animConfig && el._animConfig.states?.dash) {
      setStandeeAnimState(el, "dash", null, true);
    }

    el._walkTimer = setTimeout(() => {
      if (!el._walking) return;
      el.style.transition = "left 460ms cubic-bezier(0.22, 1, 0.36, 1), top 460ms cubic-bezier(0.22, 1, 0.36, 1)";
      el.style.left = `${finalLeftPx.toFixed(1)}px`;
      el.style.top = `${finalTopPx.toFixed(1)}px`;
      updateDepth();

      el._walkTimer = setTimeout(() => {
        el._walking = false;
        el._walkTarget = null;
        el._walkTimer = null;
        el.style.transition = "";
        el.classList.remove("is-running", "is-dashing");
        updateDepth();
      }, 620);
    }, 260);
  }

  function walkStandeePath(el, fromTile, toTile, finalLeftPx, finalTopPx) {
    cancelStandeeWalk(el);
    const dir = toTile > fromTile ? 1 : -1;
    const dist = Math.abs(toTile - fromTile);
    const stepMs = Math.max(145, Math.min(260, Math.round(1800 / Math.max(1, dist))));
    let curTile = fromTile;
    let curX = parseFloat(el.style.left) || (TILES[fromTile]?.cx || 0);

    el._walking = true;
    el._walkTarget = toTile;
    el.classList.add("is-running");
    el.style.transition = `left ${stepMs}ms linear, top ${stepMs}ms linear`;

    const advance = () => {
      if (!el._walking) return;
      curTile += dir;
      const isLast = curTile === toTile;
      const tObj = TILES[curTile] || TILES[toTile] || TILES[0];
      const nx = isLast ? finalLeftPx : tObj.cx;
      const ny = isLast ? finalTopPx : tObj.cy;

      if (Math.abs(nx - curX) > 1.5) {
        el.classList.toggle("facing-left", nx < curX);
      }
      if (el._animConfig) {
        setStandeeAnimState(el, "run");
      }
      curX = nx;
      el.style.left = `${nx.toFixed(1)}px`;
      el.style.top = `${ny.toFixed(1)}px`;
      updateDepth();

      if (isLast) {
        el._walkTimer = setTimeout(() => {
          el._walking = false;
          el._walkTarget = null;
          el._walkTimer = null;
          el.style.transition = "";
          el.classList.remove("is-running");
          if (el._animConfig) {
            setStandeeAnimState(el, "stop", null, true);
          }
        }, stepMs + 20);
      } else {
        el._walkTimer = setTimeout(advance, stepMs);
      }
    };

    advance();
  }

  function getLastSurvivorAdrenalineState() {
    if (!app.room || !app.table || app.table.activeUniverseId !== "a-praga") return null;
    const chosen = app.room.players.filter((p) => p.hasChosenChar);
    if (chosen.length < 2) return null;
    const zombies = chosen.filter((p) => p.isZombie);
    const survivors = chosen.filter((p) => !p.isZombie);
    if (zombies.length < 1 || survivors.length !== 1) return null;
    const survivor = survivors[0];
    let nearestDist = Infinity;
    zombies.forEach((z) => {
      const d = Math.abs((z.position || 0) - (survivor.position || 0));
      if (d < nearestDist) nearestDist = d;
    });
    return {
      survivor,
      nearestDist,
      zombieWithin5: nearestDist <= 5,
    };
  }

  function renderAdrenalineSignal() {
    // Removido qualquer banner/toast no meio da tela:
    // A Adrenalina aparece apenas como aura dourada no sprite e no card abaixo do Despertar Nexus do próprio jogador.
    const banner = document.getElementById("adrenalineBanner");
    if (banner) banner.remove();
  }

  function renderStandeesLayer() {
    if (!els.standeesLayer || !app.room || !app.table) return;
    if (!app.pawnRenderedTile) app.pawnRenderedTile = {};
    if (!app.pawnSkipWalk) app.pawnSkipWalk = {};
    if (!app.lastMoveActionSeq) app.lastMoveActionSeq = {};
    const adrState = getLastSurvivorAdrenalineState();

    const playersByTile = {};
    app.room.players.forEach((p, idx) => {
      playersByTile[p.position] = playersByTile[p.position] || [];
      playersByTile[p.position].push({ player: p, index: idx });
    });

    const currentIds = new Set(
      app.room.players.filter((p) => p.hasChosenChar && !isPlayerLostToMeteor(p)).map((p) => `standee_${p.id}`)
    );
    [...els.standeesLayer.querySelectorAll(".peca-standee")].forEach((el) => {
      if (!currentIds.has(el.id)) el.remove();
    });

    app.room.players.forEach((p, idx) => {
      if (!p.hasChosenChar) return; // Jogador ainda escolhendo personagem: não aparece no tabuleiro
      if (isPlayerLostToMeteor(p)) return; // Eliminado pelo meteoro: some do tabuleiro
      if (app.draggingPawn && app.draggingPawn.playerId === p.id) return;

      const tile = TILES[p.position] || TILES[0];
      const groupOnTile = playersByTile[p.position] || [];
      const slotIndex = groupOnTile.findIndex((item) => item.index === idx);
      const totalOnTile = groupOnTile.length;

      let spreadX = p.offsetX || 0;
      let spreadY = p.offsetY || 0;

      if (totalOnTile > 1 && spreadX === 0 && spreadY === 0) {
        const angle = (slotIndex / totalOnTile) * Math.PI * 2 - Math.PI / 2;
        const radius = totalOnTile === 2 ? 18 : 22;
        spreadX = Math.cos(angle) * radius;
        spreadY = Math.sin(angle) * radius;
      }

      const leftPx = tile.cx + spreadX;
      const topPx = tile.cy + spreadY;

      const isCurrent = idx === app.table.activePlayerIndex;
      const isMine = canControlPlayer(p);
      const ch = CHARACTERS.find((c) => c.id === p.charId) || CHARACTERS[0];
      const animCfg = getCharacterAnimConfig(ch.id);
      const customSpriteEntry = animCfg
        ? media.personagens.get(animCfg.mediaKey.toLowerCase())
        : media.personagens.get(`${ch.id}_sprite`.toLowerCase());
      const defaultSprites = {
        orion: "personagens/orion_sprite.png",
        paradox: "personagens/paradox_sprite.png",
        venus: "personagens/venus_sprite.png",
        nebula: "personagens/nebula_sprite.png",
        firestar: "personagens/firestar_sprite.png",
        lyra: "personagens/lyra_sprite.png",
        altair: "personagens/altair_sprite.png",
        nyx: "personagens/nyx_sprite.png",
      };
      const spriteUrl = customSpriteEntry
        ? mediaUrl("personagens", customSpriteEntry)
        : (animCfg && animCfg.fallbackUrl) || defaultSprites[ch.id] || null;
      const artSrc = spriteUrl || tableArtSrc(ch) || ch.art || ch.avatar;

      let el = document.getElementById(`standee_${p.id}`);
      const isNewEl = !el;
      if (!el) {
        el = document.createElement("div");
        el.id = `standee_${p.id}`;
        el.className = "peca-standee";
        el.innerHTML = `
          <div class="standee-turn-tag hidden">SUA VEZ</div>
          <div class="standee-figure"></div>
          <div class="standee-badge"></div>
        `;
        installStandeeDrag(el, p.id);
        els.standeesLayer.appendChild(el);
      }

      const prevTile = app.pawnRenderedTile[p.id];
      const skipWalk = app.pawnSkipWalk[p.id] === p.position;
      if (skipWalk) delete app.pawnSkipWalk[p.id];

      const moveMeta = app.table.lastMoveActions && app.table.lastMoveActions[p.id];
      const hasNewMoveMeta = Boolean(moveMeta && moveMeta.seq > (app.lastMoveActionSeq[p.id] || 0));
      if (hasNewMoveMeta) {
        app.lastMoveActionSeq[p.id] = moveMeta.seq;
      }
      const isEffectAdvanceOrRetreat = Boolean(
        hasNewMoveMeta && (moveMeta.actionType === "AVANCO" || moveMeta.actionType === "RECUO")
      );

      const isAdrenalineReady = Boolean(adrState && adrState.survivor.id === p.id && adrState.zombieWithin5);
      el.classList.toggle("active-turn", isCurrent);
      el.classList.toggle("is-zombie", Boolean(p.isZombie));
      el.classList.remove("has-zombie-art");
      el.classList.toggle("has-sprite", Boolean(spriteUrl));
      applyStandeeAnimConfig(el, spriteUrl ? ch.id : null);
      el.classList.toggle("last-survivor-adrenaline", isAdrenalineReady);
      el.classList.toggle("adrenaline-danger", isAdrenalineReady);
      el.style.cursor = "grab";
      el.title = `Arraste para mover ${p.name}`;
      el.style.setProperty("--pawn-color", p.isZombie ? "#4ade80" : ch.color);

      if (!isNewEl && typeof prevTile === "number" && prevTile !== p.position && !skipWalk) {
        const pawnColor = p.isZombie ? "#4ade80" : ch.color;
        app.pawnRenderedTile[p.id] = p.position;
        triggerHexTrailGlow(prevTile, p.position, pawnColor);
        triggerHexRipple(p.position, pawnColor);
        if (app.pendingQuakeLaunch) {
          if (el._animConfig && el._animConfig.states?.dash) {
            dashStandeePath(el, prevTile, p.position, leftPx, topPx);
          } else {
            launchStandeeByQuake(el, prevTile, p.position, leftPx, topPx, pawnColor);
          }
        } else if (isEffectAdvanceOrRetreat && el._animConfig && el._animConfig.states?.dash) {
          dashStandeePath(el, prevTile, p.position, leftPx, topPx);
        } else if (Math.abs(p.position - prevTile) > 10) {
          glitchTeleportStandee(el, prevTile, p.position, leftPx, topPx, pawnColor);
        } else {
          walkStandeePath(el, prevTile, p.position, leftPx, topPx);
        }
      } else if (el._walking && el._walkTarget === p.position) {
        // Mantém a caminhada casa a casa em andamento sem interromper
      } else {
        cancelStandeeWalk(el);
        app.pawnRenderedTile[p.id] = p.position;
        el.style.left = `${leftPx.toFixed(1)}px`;
        el.style.top = `${topPx.toFixed(1)}px`;
      }

      const turnTag = el.querySelector(".standee-turn-tag");
      if (turnTag) {
        turnTag.classList.toggle("hidden", !isCurrent);
        if (isCurrent) {
          turnTag.textContent = isMine ? "SUA VEZ" : "JOGANDO";
          turnTag.classList.toggle("playing-other", !isMine);
        }
      }

      const fig = el.querySelector(".standee-figure");
      if (fig && (!el._animConfig || !fig.dataset.animSheet)) {
        fig.style.backgroundImage = `url("${artSrc}")`;
      }

      const badge = el.querySelector(".standee-badge");
      if (badge) {
        badge.textContent = p.name.slice(0, 10);
      }
    });

    const nexusFx = app.table.lastOrionNexusFx;
    if (!nexusFx) {
      app.lastOrionNexusFxSeqSeen = 0;
    } else if (nexusFx.seq > (app.lastOrionNexusFxSeqSeen || 0)) {
      app.lastOrionNexusFxSeqSeen = nexusFx.seq;
      const fxEl = document.getElementById(`standee_${nexusFx.playerId}`);
      playOrionNexusShutdown(fxEl, nexusFx.tileId);
    }

    const venusComumFx = app.table.lastVenusComumFx;
    if (!venusComumFx) {
      app.lastVenusComumFxSeqSeen = 0;
    } else if (venusComumFx.seq > (app.lastVenusComumFxSeqSeen || 0)) {
      app.lastVenusComumFxSeqSeen = venusComumFx.seq;
      const venusP = app.room.players.find((pl) => pl.id === venusComumFx.venusId);
      const targetP = app.room.players.find((pl) => pl.id === venusComumFx.targetId);
      const tileId = venusP ? venusP.position : null;
      const tile = tileId !== null ? TILES[tileId] : null;
      if (tile && els.standeesLayer) {
        const oldFx = els.standeesLayer.querySelector(`#venusPinkHexFx_${tileId}`);
        if (oldFx) oldFx.remove();
        const fx = document.createElement("div");
        fx.id = `venusPinkHexFx_${tileId}`;
        fx.className = "venus-pink-hex-fx";
        fx.style.left = `${tile.cx.toFixed(1)}px`;
        fx.style.top = `${tile.cy.toFixed(1)}px`;
        fx.innerHTML = `<div class="venus-hex-glow"></div><div class="venus-hex-ring"></div>`;
        els.standeesLayer.appendChild(fx);
        setTimeout(() => fx.classList.add("is-fading"), 1350);
        setTimeout(() => fx.remove(), 1950);
      }
      // Pausa legível no alvo empurrado: segura visualmente 480ms na casa da Venus e depois recua suavemente
      const tEl = targetP ? document.getElementById(`standee_${targetP.id}`) : null;
      if (tEl && tile && targetP) {
        const destTile = TILES[targetP.position] || tile;
        tEl.style.transition = "none";
        tEl.style.left = `${tile.cx.toFixed(1)}px`;
        tEl.style.top = `${tile.cy.toFixed(1)}px`;
        setTimeout(() => {
          if (!tEl.isConnected) return;
          tEl.style.transition = "left 640ms cubic-bezier(0.22, 1, 0.36, 1), top 640ms cubic-bezier(0.22, 1, 0.36, 1)";
          tEl.style.left = `${destTile.cx.toFixed(1)}px`;
          tEl.style.top = `${destTile.cy.toFixed(1)}px`;
          setTimeout(() => { if (tEl.isConnected) tEl.style.transition = ""; }, 680);
        }, 480);
      }
      if (targetP) {
        showQuickCopyToast(`💗 Venus: ${targetP.name} voltou 1 casa!`);
      }
    }

    const venusNexusFx = app.table.lastVenusNexusFx;
    if (!venusNexusFx) {
      app.lastVenusNexusFxSeqSeen = 0;
    } else if (venusNexusFx.seq > (app.lastVenusNexusFxSeqSeen || 0)) {
      app.lastVenusNexusFxSeqSeen = venusNexusFx.seq;
      const vEl = document.getElementById(`standee_${venusNexusFx.venusId}`);
      if (vEl && vEl._animConfig?.states) {
        if (venusNexusFx.phase === "start" && vEl._animConfig.states.nexusStart) {
          vEl.classList.add("is-teleporting");
          setStandeeAnimState(vEl, "nexusStart", null, true);
        } else if (venusNexusFx.phase === "end" && vEl._animConfig.states.nexusEnd) {
          setStandeeAnimState(
            vEl,
            "nexusEnd",
            () => {
              vEl.classList.remove("is-teleporting");
              setStandeeAnimState(vEl, "idle", null, true);
            },
            true
          );
        }
      }
    }

    app.pendingQuakeLaunch = null;
    updateDepth();
  }

  function installStandeeDrag(el, playerId) {
    el.addEventListener("pointerdown", (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      // Qualquer jogador pode mover peões a qualquer momento para cumprir eventos manuais
      event.preventDefault();
      event.stopPropagation();
      try { el.setPointerCapture(event.pointerId); } catch {}
      cancelStandeeWalk(el);

      const pt = boardPointFromEvent(event);
      const startLeft = parseFloat(el.style.left) || 0;
      const startTop = parseFloat(el.style.top) || 0;

      app.draggingPawn = {
        el,
        pointerId: event.pointerId,
        playerId,
        offsetX: pt.x - startLeft,
        offsetY: pt.y - startTop,
        moved: false,
        targetTileId: null,
      };
      el.classList.add("dragging");
    });
  }

  /* ==========================================================================
     11. BARRA LATERAL & MODAIS (SEM CARTAS ANTIGAS)
     ========================================================================== */
  function updateUniverseSidebarUI() {
    if (!app.table) return;
    const u = UNIVERSES.find((item) => item.id === app.table.activeUniverseId) || UNIVERSES[0];
    if (!u) return;

    if (els.universeSelect && els.universeSelect.value !== u.id) {
      els.universeSelect.value = u.id;
    }
    if (els.leftUniverseTitleText) {
      els.leftUniverseTitleText.innerHTML = `<span class="left-uni-icon" style="color:${u.color}">${getUniverseTechIcon(u.id)}</span><span>${escapeHtml(u.name.toUpperCase())}</span>`;
      els.leftUniverseTitleText.style.color = "#ffffff";
    }
    if (els.eventUniverseLabel) {
      els.eventUniverseLabel.textContent = u.name;
      els.eventUniverseLabel.style.color = u.color;
    }
    if (els.universeObjectiveBar) {
      els.universeObjectiveBar.style.borderLeftColor = u.color;
      els.universeObjectiveBar.innerHTML = `<strong style="color:${u.color}">Objetivo:</strong> ${escapeHtml(u.objective)}`;
    }
    if (els.universeDescriptionBox) {
      els.universeDescriptionBox.textContent = u.description || "";
    }
    if (els.leftUniverseModulatorsList) {
      const mods = u.modulators && u.modulators.length ? u.modulators : ["Nenhum modulador especial."];
      els.leftUniverseModulatorsList.innerHTML = mods
        .map((m) => `<li>${escapeHtml(m)}</li>`)
        .join("");
    }

    const showTokens = Boolean(u.hasBlackTokens);
    if (els.tokensBarSection) els.tokensBarSection.classList.toggle("hidden", !showTokens);
    if (els.specialMechanicsWrap) {
      els.specialMechanicsWrap.classList.toggle("hidden", !showTokens);
    }
  }

  function getMeteorDestructionLabel(m) {
    if (m <= 2) return "Nenhuma casa destruída";
    if (m <= 4) return "Casas 1 a 12 apagadas · +1 nos dados";
    if (m <= 6) return "Casas 1 a 25 apagadas · +1 nos dados";
    if (m <= 8) return "Casas 1 a 40 apagadas · '?' Desabilitados (30 e 79 ativas)!";
    if (m <= 10) return "Casas 1 a 55 apagadas · '?' Desabilitados (30 e 79 ativas)!";
    if (m === 11) return "Casas 1 a 70 apagadas · '?' Desabilitados (30 e 79 ativas)!";
    return "Casas 1 a 80 apagadas (Impacto Total!)";
  }

  const METEOR_STEP_HINTS = {
    1: "Sem casas destruídas",
    2: "Sem casas destruídas",
    3: "Casas 1-12 apagadas · +1 nos dados",
    4: "Casas 1-12 apagadas · +1 nos dados",
    5: "Casas 1-25 apagadas · +1 nos dados",
    6: "Casas 1-25 apagadas · +1 nos dados",
    7: "Casas 1-40 apagadas · '?' OFF (30/79)",
    8: "Casas 1-40 apagadas · '?' OFF (30/79)",
    9: "Casas 1-55 apagadas · '?' OFF (30/79)",
    10: "Casas 1-55 apagadas · '?' OFF (30/79)",
    11: "Casas 1-70 apagadas · '?' OFF (30/79)",
    12: "Casas 1-80 apagadas · Impacto total",
  };

  let lastRenderedMeteorPos = null;

  function renderMeteorTrack() {
    if (!app.table) return;
    const isAblon = app.table.activeUniverseId === "ablon-13";
    const m = app.table.meteorPosition || 0;
    const subText = getMeteorDestructionLabel(m);

    if (els.meteorTrackGrid) {
      els.meteorTrackGrid.innerHTML = "";
      for (let i = 1; i <= 12; i++) {
        const cell = document.createElement("button");
        cell.type = "button";
        const isCurrent = m === i;
        cell.className = `meteor-step-cell ${isCurrent ? "current" : ""}`;
        cell.textContent = String(i);
        cell.addEventListener("click", () => {
          sendCommand("table.setMeteor", { position: m === i ? i - 1 : i });
        });
        els.meteorTrackGrid.appendChild(cell);
      }
    }

    if (els.meteorStatusLabel) els.meteorStatusLabel.textContent = `${m}/12`;
    if (els.meteorDestructionInfo) els.meteorDestructionInfo.textContent = subText;

    if (els.ablonHudGrid) {
      els.ablonHudGrid.classList.toggle("hidden", !isAblon);
    }

    // Atualiza o Card 1 (Impacto do Meteoro) no Grid Holográfico acima do tabuleiro
    if (els.bottomMeteorHud) {
      els.bottomMeteorHud.classList.toggle("hidden", !isAblon);
      if (isAblon) {
        if (lastRenderedMeteorPos !== null && m > lastRenderedMeteorPos) {
          els.bottomMeteorHud.classList.remove("shake");
          void els.bottomMeteorHud.offsetWidth;
          els.bottomMeteorHud.classList.add("shake");
        }
        lastRenderedMeteorPos = m;

        if (els.bottomMeteorVal) els.bottomMeteorVal.textContent = `${m} / 12`;
        if (els.bottomMeteorSub) els.bottomMeteorSub.textContent = subText;
        if (els.bottomMeteorBonusBadge) els.bottomMeteorBonusBadge.classList.toggle("hidden", m < 3);
        if (els.bottomMeteorRuptureBadge) els.bottomMeteorRuptureBadge.classList.toggle("hidden", m < 7);

        if (els.bottomMeteorSteps) {
          els.bottomMeteorSteps.innerHTML = "";
          for (let i = 1; i <= 12; i++) {
            const btn = document.createElement("button");
            btn.type = "button";
            const tooltip = `Estágio ${i}: ${METEOR_STEP_HINTS[i] || ""}`;
            btn.className = `meteor-step ${m === i ? "current" : m > i ? "passed" : ""}`;
            btn.setAttribute("data-tooltip", tooltip);
            btn.setAttribute("aria-label", tooltip);
            btn.textContent = String(i);
            btn.addEventListener("click", () => {
              sendCommand("table.setMeteor", { position: m === i ? i - 1 : i });
            });
            els.bottomMeteorSteps.appendChild(btn);
          }
        }
      } else {
        lastRenderedMeteorPos = null;
      }
    }
  }

  function setBoardTileChipHighlight(tileId, active) {
    const svg = els.boardSvg;
    if (!svg) return;
    const tileEl = svg.querySelector(`.hex-tile-group[data-tile-id="${tileId}"]`);
    if (tileEl) tileEl.classList.toggle("chip-hover-highlight", active);
    const tokEl = svg.querySelector(`.board-black-token[data-token-tile-id="${tileId}"]`);
    if (tokEl) tokEl.classList.toggle("chip-hover-highlight", active);
  }

  function updateTokensStatusUI() {
    if (!app.table || !app.room) return;
    const uid = app.table.activeUniverseId;
    const tokens = app.table.blackTokens || [];
    const activeTokens = tokens.filter((t) => !t.collected).sort((a, b) => a.tileId - b.tileId);
    const onBoard = activeTokens.length;
    const chosen = app.room.players.filter((p) => p.hasChosenChar);
    const held = chosen.reduce((s, p) => s + (p.pieces || 0), 0);

    // Oculta controles de debug (Sortear 6 Peças) durante partida normal; visível apenas em Playtest
    const tokensBarSec = document.getElementById("tokensBarSection");
    if (tokensBarSec) {
      const showAdminBar = Boolean(app.table.isPlaytestMode && (uid === "ablon-13" || uid === "overdrive"));
      tokensBarSec.classList.toggle("hidden", !showAdminBar);
    }
    const specWrap = document.getElementById("specialMechanicsWrap");
    if (specWrap) {
      const showSpec = Boolean(app.table.isPlaytestMode && (uid === "ablon-13" || uid === "overdrive"));
      specWrap.classList.toggle("hidden", !showSpec);
    }

    // HUD acima do tabuleiro, visível para todos
    let hud = document.getElementById("piecesHud");
    const vp = els.boardViewport;
    const topHudBar = document.getElementById("universeTopHudBar");
    const ablonGrid = els.ablonHudGrid || document.getElementById("ablonHudGrid");
    const odGrid = els.overdriveHudGrid || document.getElementById("overdriveHudGrid");
    const odPassCard = els.overdrivePasswordCard || document.getElementById("overdrivePasswordCard");
    const odAlertCard = els.overdriveAlertsCard || document.getElementById("overdriveAlertsCard");
    if (!vp) return;
    if (!hud) {
      hud = document.createElement("section");
      hud.id = "piecesHud";
      hud.className = "cannon-card hidden";
      if (ablonGrid) ablonGrid.appendChild(hud);
      else if (topHudBar) topHudBar.appendChild(hud);
      else vp.appendChild(hud);
    }
    if (uid !== "ablon-13" && uid !== "overdrive") {
      hud.classList.add("hidden");
      if (ablonGrid) ablonGrid.classList.add("hidden");
      if (odGrid) odGrid.classList.add("hidden");
      return;
    }

    if (uid === "ablon-13") {
      if (odGrid) odGrid.classList.add("hidden");
      if (ablonGrid && hud.parentElement !== ablonGrid) {
        ablonGrid.appendChild(hud);
      }
      if (ablonGrid) ablonGrid.classList.remove("hidden");
      hud.className = "cannon-card";
      hud.classList.remove("hidden");
      const cannonSlots =
        Array.isArray(app.table.cannonSlots) && app.table.cannonSlots.length === 6
          ? app.table.cannonSlots
          : [1, 2, 3, 4, 5, 6].map((num, idx) => ({
              num,
              status: idx < held ? "collected" : "missing",
              collectedBy: null,
            }));
      const collectedCount = cannonSlots.filter((s) => s.status === "collected").length;
      const missing = Math.max(0, 6 - collectedCount);
      const intactTokens = activeTokens.filter((tk) => !tk.destroyed);

      const slotsHtml = cannonSlots
        .map((slot) => {
          const st = slot.status || "missing";
          const stClass =
            st === "collected"
              ? "on"
              : st === "destroyed"
                ? "is-destroyed"
                : st === "repaired"
                  ? "is-repaired"
                  : "";
          const tip =
            st === "collected"
              ? `Peça #${slot.num} coletada${slot.collectedBy ? ` por ${slot.collectedBy}` : ""}`
              : st === "destroyed"
                ? `Peça #${slot.num} DANIFICADA pelo meteoro (tire ${slot.num} duas vezes: 1× conserta, 1× coleta)`
                : st === "repaired"
                  ? `Peça #${slot.num} CONSERTADA (tire ${slot.num} mais 1× para coletar)`
                  : `Peça #${slot.num} faltando (tire ${slot.num} nos dados do Canhão)`;
          const miniTag =
            st === "destroyed"
              ? `<em class="cannon-slot-tag danger">2×</em>`
              : st === "repaired"
                ? `<em class="cannon-slot-tag warn">1×</em>`
                : "";
          return `<span class="cannon-slot cannon-slot-numbered ${stClass}" title="${escapeHtml(tip)}">
            <svg viewBox="0 0 36 32" aria-hidden="true">
              <polygon class="slot-hex" points="9,2 27,2 34,16 27,30 9,30 2,16"/>
              <polygon class="slot-core" points="18,9 24,16 18,23 12,16"/>
            </svg>
            <b class="cannon-slot-num">${slot.num}</b>
            ${miniTag}
          </span>`;
        })
        .join("");
      const chipsHtml = intactTokens.length
        ? intactTokens
            .map(
              (tok) =>
                `<button type="button" class="piece-chip" data-chip-tile="${tok.tileId}" title="Ficha do CA na Casa ${tok.tileId}">${tok.tileId}</button>`
            )
            .join("")
        : missing === 0
          ? `<span class="cannon-complete-note">Canhão completo (1–6) — corram para a casa 80!</span>`
          : `<span class="cannon-chips-label">Sem fichas intactas no mapa</span>`;

      hud.innerHTML = `
        <div class="ablon-card-header">
          <div class="ablon-card-title-group">
            <span class="ablon-card-icon cannon-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <polygon points="12 2 20 7 20 17 12 22 4 17 4 7" fill="rgba(34,211,238,0.16)"/>
                <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>
                <path d="M12 5v2M12 17v2M5.5 8.5l1.7 1M16.8 14.5l1.7 1M18.5 8.5l-1.7 1M7.2 14.5l-1.7 1"/>
              </svg>
            </span>
            <h3 class="ablon-card-title">CANHÃO DE ANTIMATÉRIA</h3>
          </div>
          <span class="ablon-stat-badge cannon-badge ${missing === 0 ? "complete" : ""}">${collectedCount} / 6 coletadas</span>
        </div>
        <div class="cannon-slots-row" role="group" aria-label="Slots do canhão 1 a 6">${slotsHtml}</div>
        <div class="cannon-rule-hint">Ao passar por uma ficha, escolha 1 dos dois dados (1–6) para coletar ou consertar a peça correspondente.</div>
        <div class="cannon-chips-row">
          ${intactTokens.length ? `<span class="cannon-chips-label">Fichas no mapa:</span>` : ""}
          ${chipsHtml}
        </div>`;

      hud.querySelectorAll(".piece-chip").forEach((chip) => {
        const tid = Number(chip.dataset.chipTile);
        chip.addEventListener("mouseenter", () => setBoardTileChipHighlight(tid, true));
        chip.addEventListener("mouseleave", () => setBoardTileChipHighlight(tid, false));
        chip.addEventListener("focus", () => setBoardTileChipHighlight(tid, true));
        chip.addEventListener("blur", () => setBoardTileChipHighlight(tid, false));
      });
      return;
    }

    // Overdrive: oculta grid do Ablon-13 e exibe o grid tático em 2 cards
    if (ablonGrid) ablonGrid.classList.add("hidden");
    hud.classList.add("hidden");
    if (odGrid) odGrid.classList.remove("hidden");

    const byTile = {};
    chosen.forEach((p) => {
      if (p.position > 0) (byTile[p.position] = byTile[p.position] || []).push(p);
    });
    const collidingIds = new Set();
    Object.values(byTile).forEach((grp) => {
      if (grp.length > 1) grp.forEach((p) => collidingIds.add(p.id));
    });

    const qualifiedPlayers = chosen.filter((p) => (p.pieces || 0) >= 2);

    if (odPassCard) {
      const playersHtml = chosen
        .map((p) => {
          const n = p.pieces || 0;
          const extra = Math.max(0, n - 2);
          const ch = CHARACTERS.find((c) => c.id === p.charId);
          const ready = n >= 2;
          const coll = collidingIds.has(p.id) && n > 0;
          const slots = [0, 1]
            .map(
              (idx) =>
                `<span class="od-slot-hex ${idx < n ? "on" : ""}" aria-hidden="true"><svg viewBox="0 0 24 22"><polygon class="slot-hex" points="6,2 18,2 22,11 18,20 6,20 2,11"/></svg></span>`
            )
            .join("");
          return `<div class="od-player-row ${ready ? "ready" : ""} ${coll ? "collision" : ""}" style="--ph-col:${ch ? ch.color : "#22d3ee"}">
            <span class="od-player-dot"></span>
            <span class="od-player-name">${escapeHtml(p.name)}</span>
            <span class="od-hex-slots">${slots}</span>
            ${extra > 0 ? `<span class="od-extra-badge" title="${extra} ficha(s) extra(s) — total: ${n}. Ao re-sortear, todas voltam à trilha.">+${extra}</span>` : ""}
            ${ready && extra === 0 ? `<span class="od-ready-tag">OK</span>` : ""}
            ${n > 0 ? `<button type="button" class="ph-resort" data-pid="${p.id}" title="Re-sortear todas as ${n} ficha(s) de ${escapeHtml(p.name)}">↺</button>` : ""}
          </div>`;
        })
        .join("");

      const chipsHtml = activeTokens.length
        ? activeTokens
            .map(
              (tok) =>
                `<button type="button" class="piece-chip" data-chip-tile="${tok.tileId}" title="Ficha na casa ${tok.tileId}">${tok.tileId}</button>`
            )
            .join("")
        : `<span class="cannon-chips-label">Nenhuma ficha ativa no mapa</span>`;

      odPassCard.innerHTML = `
        <div class="ablon-card-header">
          <div class="ablon-card-title-group">
            <span class="ablon-card-icon cannon-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="8" cy="12" r="3.5" fill="rgba(34,211,238,0.18)"/>
                <path d="M11.5 12H21"/>
                <path d="M17 12v3M20 12v2.4"/>
              </svg>
            </span>
            <h3 class="ablon-card-title">PROTOCOLO DE SENHA</h3>
          </div>
          <span class="ablon-stat-badge cannon-badge">${onBoard} fichas na trilha</span>
        </div>
        <div class="od-players-list">${playersHtml || `<span class="cannon-chips-label">Aguardando jogadores</span>`}</div>
        <div class="cannon-chips-row">
          ${activeTokens.length ? `<span class="cannon-chips-label">Casas:</span>` : ""}
          ${chipsHtml}
        </div>`;

      odPassCard.querySelectorAll(".piece-chip").forEach((chip) => {
        const tid = Number(chip.dataset.chipTile);
        chip.addEventListener("mouseenter", () => setBoardTileChipHighlight(tid, true));
        chip.addEventListener("mouseleave", () => setBoardTileChipHighlight(tid, false));
        chip.addEventListener("focus", () => setBoardTileChipHighlight(tid, true));
        chip.addEventListener("blur", () => setBoardTileChipHighlight(tid, false));
      });
      odPassCard.querySelectorAll(".ph-resort").forEach((btn) =>
        btn.addEventListener("click", () => {
          const pl = app.room.players.find((p) => p.id === btn.dataset.pid);
          if (pl && confirm(`Re-sortear TODAS as ${pl.pieces} ficha(s) de ${pl.name} de volta na trilha?`)) {
            sendCommand("table.resortPieces", { playerId: pl.id });
          }
        })
      );
    }

    if (odAlertCard) {
      const collisionActive = collidingIds.size > 0;
      const qualifiedHtml = qualifiedPlayers.length
        ? qualifiedPlayers
            .map((p) => {
              const n = p.pieces || 0;
              const extra = Math.max(0, n - 2);
              const ch = CHARACTERS.find((c) => c.id === p.charId);
              return `<span class="od-qualified-chip" style="--ph-col:${ch ? ch.color : "#10b981"}">
                <span class="od-player-dot"></span>
                <span>${escapeHtml(p.name)}</span>
                <strong class="od-qualified-count">${n}/2</strong>
                ${extra > 0 ? `<span class="od-extra-badge" title="${extra} ficha(s) extra(s)">+${extra} extra</span>` : ""}
              </span>`;
            })
            .join("")
        : `<span class="cannon-chips-label">Nenhum jogador atingiu 2 fichas ainda</span>`;

      odAlertCard.innerHTML = `
        <div class="ablon-card-header">
          <div class="ablon-card-title-group">
            <span class="ablon-card-icon" style="color:#10b981" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" fill="rgba(16,185,129,0.16)"/>
                <path d="m9 12 2 2 4-4"/>
              </svg>
            </span>
            <h3 class="ablon-card-title">ACESSO LIBERADO (2+ FICHAS)</h3>
          </div>
          <span class="ablon-stat-badge cannon-badge ${qualifiedPlayers.length ? "complete" : ""}">${qualifiedPlayers.length} / ${chosen.length} prontos</span>
        </div>
        <div class="od-qualified-list">${qualifiedHtml}</div>
        <div class="od-alerts-body">
          <span class="od-collision-badge">${collisionActive ? "COLISÃO ATIVA" : "Colisão: -10 casas"}</span>
          <span class="od-alerts-note">Re-sorteio devolve todas as fichas coletadas.</span>
        </div>`;
    }
  }

  /* ==========================================================================
     ONDINHA DE IMPACTO NOS HEXÁGONOS (HEX LANDING RIPPLE)
     ========================================================================== */
  function triggerHexTrailGlow(fromTile, toTile, color) {
    const svg = els.boardSvg;
    if (!svg || fromTile === toTile) return;
    const step = toTile > fromTile ? 1 : -1;
    const dist = Math.abs(toTile - fromTile);
    if (dist <= 1) return;
    const stepsToGlow = Math.min(dist - 1, 14);
    for (let i = 1; i <= stepsToGlow; i++) {
      const tid = fromTile + step * i;
      setTimeout(() => {
        const g = svg.querySelector(`.hex-tile-group[data-tile-id="${tid}"]`);
        if (!g) return;
        g.style.setProperty("--trail-col", color || "#00f0ff");
        g.classList.remove("hex-trail-glow");
        void g.getBoundingClientRect();
        g.classList.add("hex-trail-glow");
        setTimeout(() => g.classList.remove("hex-trail-glow"), 460);
      }, i * 52);
    }
  }

  function triggerHexRipple(hexId, color) {
    const svg = els.boardSvg;
    const tile = TILES[hexId];
    if (!svg || !tile) return;

    const tileGroup = svg.querySelector(`.hex-tile-group[data-tile-id="${hexId}"]`);
    if (tileGroup) {
      tileGroup.classList.remove("hex-landing");
      void tileGroup.getBoundingClientRect();
      tileGroup.classList.add("hex-landing");
      setTimeout(() => tileGroup.classList.remove("hex-landing"), 360);
    }

    const svgNS = "http://www.w3.org/2000/svg";
    const poly = document.createElementNS(svgNS, "polygon");
    const scale = (app.customStyle && app.customStyle.hexScale) || 0.94;
    poly.setAttribute("class", "hex-ripple-wave");
    poly.setAttribute("points", getFlatTopHexPoints(tile.cx, tile.cy, tile.w, tile.h, scale));
    poly.setAttribute("stroke", color || "#22d3ee");
    poly.setAttribute("stroke-width", "3.2");
    svg.appendChild(poly);
    setTimeout(() => {
      if (poly.parentNode) poly.parentNode.removeChild(poly);
    }, 670);
  }
  window.triggerHexRipple = triggerHexRipple;

  /* ==========================================================================
     CAMADA ATMOSFÉRICA VIVA (CANVAS 2D TRANSPARENTE) + PARALLAX 2.5D
     ========================================================================== */
  const holoBgState = {
    canvas: null,
    ctx: null,
    universeId: "o-alerta",
    rafId: null,
    running: false,
    parallaxBound: false,
    entities: [],
    t: 0,
  };

  function bindBoardBgParallax() {
    if (holoBgState.parallaxBound) return;
    holoBgState.parallaxBound = true;
    if (els.mesa3d) {
      els.mesa3d.style.setProperty("--bg-parallax-x", "0px");
      els.mesa3d.style.setProperty("--bg-parallax-y", "0px");
    }
  }

  function getHoloAccentHex(uid) {
    if (uid === "overdrive") return "#22d3ee";
    if (uid === "a-praga") return "#4ade80";
    if (uid === "ablon-13") return "#f97316";
    if (uid === "elisia") return "#fbbf24";
    if (uid === "ira-de-gaia") return "#10b981";
    return "#00f0ff";
  }

  function buildHoloEntities(uid) {
    const list = [];
    const count = uid === "overdrive" ? 28 : uid === "a-praga" ? 22 : uid === "ablon-13" ? 26 : 18;
    for (let i = 0; i < count; i++) {
      list.push({
        x: Math.random() * 1440,
        y: Math.random() * 810,
        vx: (Math.random() - 0.5) * (uid === "a-praga" ? 14 : 20),
        vy: uid === "overdrive" ? -(10 + Math.random() * 22) : -(6 + Math.random() * 14),
        r: uid === "overdrive" ? 1.2 + Math.random() * 2.2 : 1.5 + Math.random() * 3.2,
        phase: Math.random() * Math.PI * 2,
        dir: i % 2 === 0 ? 1 : -1,
      });
    }
    holoBgState.entities = list;
  }

  function drawHoloBgFrame() {
    if (!holoBgState.running || !holoBgState.ctx || document.hidden) {
      holoBgState.rafId = null;
      return;
    }
    const ctx = holoBgState.ctx;
    const W = 1440;
    const H = 810;
    const uid = holoBgState.universeId;
    const accent = getHoloAccentHex(uid);

    holoBgState.t += 0.016;
    const time = holoBgState.t;

    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = accent;
    ctx.fillStyle = accent;

    if (uid === "o-alerta") {
      // Brilho ambiente ciano/azul calmo nas bordas + poeira cósmica mínima
      const edgeGlow = ctx.createRadialGradient(W * 0.5, H * 0.5, 220, W * 0.5, H * 0.5, 760);
      edgeGlow.addColorStop(0, "rgba(56, 189, 248, 0)");
      edgeGlow.addColorStop(1, "rgba(14, 116, 144, 0.14)");
      ctx.globalAlpha = 1;
      ctx.fillStyle = edgeGlow;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = accent;
      holoBgState.entities.forEach((e) => {
        e.x = (e.x + e.vx * 0.015 + W) % W;
        e.y = (e.y + e.vy * 0.012 + H) % H;
        ctx.globalAlpha = 0.08 + 0.1 * (0.5 + 0.5 * Math.sin(time * 1.1 + e.phase));
        ctx.beginPath();
        ctx.arc(e.x, e.y, Math.max(1.1, e.r * 0.6), 0, Math.PI * 2);
        ctx.fill();
      });
    } else if (uid === "overdrive") {
      // Pulsos rápidos de energia ciano/magenta percorrendo linhas sutis ao fundo + micro-faíscas
      ctx.lineWidth = 1.25;
      for (let i = 0; i < 4; i++) {
        const y = 130 + i * 185;
        const speed = 260 + i * 55;
        const px = ((time * speed + i * 310) % (W + 260)) - 130;
        const grad = ctx.createLinearGradient(px - 110, y, px + 110, y);
        const col = i % 2 === 0 ? "34, 211, 238" : "232, 121, 249";
        grad.addColorStop(0, `rgba(${col}, 0)`);
        grad.addColorStop(0.5, `rgba(${col}, 0.18)`);
        grad.addColorStop(1, `rgba(${col}, 0)`);
        ctx.strokeStyle = grad;
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.moveTo(px - 110, y);
        ctx.lineTo(px + 110, y);
        ctx.stroke();
      }
      ctx.fillStyle = accent;
      holoBgState.entities.forEach((e) => {
        e.x = (e.x + e.vx * 0.016 + W) % W;
        e.y = (e.y + e.vy * 0.025 + H) % H;
        ctx.globalAlpha = 0.12 + 0.16 * (0.5 + 0.5 * Math.sin(time * 2.2 + e.phase));
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r * 0.85, 0, Math.PI * 2);
        ctx.fill();
      });
    } else if (uid === "a-praga") {
      // Névoa baixa esverdeada concentrada nas bordas da mesa + esporos lentos
      const fogShift = Math.sin(time * 0.2) * 70;
      const fog = ctx.createLinearGradient(0, H * 0.62, 0, H);
      fog.addColorStop(0, "rgba(74, 222, 128, 0)");
      fog.addColorStop(1, "rgba(20, 83, 45, 0.28)");
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = fog;
      ctx.fillRect(0, H * 0.62, W, H * 0.38);

      const haze = ctx.createRadialGradient(W * 0.28 + fogShift, H * 0.88, 30, W * 0.28 + fogShift, H * 0.88, 420);
      haze.addColorStop(0, "rgba(74, 222, 128, 0.11)");
      haze.addColorStop(1, "rgba(74, 222, 128, 0)");
      ctx.fillStyle = haze;
      ctx.fillRect(0, 0, W, H);

      ctx.fillStyle = "#84cc16";
      holoBgState.entities.forEach((e) => {
        e.x = (e.x + e.vx * 0.02 + W) % W;
        e.y = (e.y + e.vy * 0.014 + Math.sin(time + e.phase) * 0.15 + H) % H;
        ctx.globalAlpha = 0.11 + 0.18 * (0.5 + 0.5 * Math.sin(time * 1.2 + e.phase));
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r * 0.9, 0, Math.PI * 2);
        ctx.fill();
      });
    } else if (uid === "ablon-13") {
      // Varredor/mira orbital geométrica sutil, fagulhas âmbar e alerta nos setores sob risco
      const cx = W * 0.5;
      const cy = H * 0.5;
      const mPos = (app.table && app.table.meteorPosition) || 0;
      const riskAlpha = mPos >= 3 ? Math.min(0.14, 0.04 + mPos * 0.008) : 0.05;
      const glow = ctx.createRadialGradient(cx, cy, 40, cx, cy, 580);
      glow.addColorStop(0, `rgba(249, 115, 22, ${riskAlpha.toFixed(3)})`);
      glow.addColorStop(1, "rgba(249, 115, 22, 0)");
      ctx.globalAlpha = 1;
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = accent;
      ctx.globalAlpha = 0.12;
      ctx.lineWidth = 1.1;
      [250, 410].forEach((rad) => {
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.stroke();
      });
      const sweep = time * 0.35;
      ctx.globalAlpha = 0.15;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(sweep) * 520, cy + Math.sin(sweep) * 520);
      ctx.stroke();

      ctx.fillStyle = "#fdba74";
      holoBgState.entities.forEach((e) => {
        e.x = (e.x + (e.vx + 16) * 0.018 + W) % W;
        e.y = (e.y + e.vy * 0.02 + H) % H;
        ctx.globalAlpha = 0.12 + 0.14 * (0.5 + 0.5 * Math.sin(time * 1.6 + e.phase));
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r * 0.8, 0, Math.PI * 2);
        ctx.fill();
      });
    } else if (uid === "elisia") {
      // Luz quente dourada/arenosa atravessando diagonalmente com partículas finas
      const sun = ctx.createLinearGradient(0, 0, W * 0.72, H * 0.85);
      sun.addColorStop(0, "rgba(251, 191, 36, 0.14)");
      sun.addColorStop(0.55, "rgba(251, 191, 36, 0.04)");
      sun.addColorStop(1, "rgba(251, 191, 36, 0)");
      ctx.globalAlpha = 1;
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#fde68a";
      holoBgState.entities.forEach((e) => {
        e.x = (e.x + 14 * 0.025 + W) % W;
        e.y = (e.y + 8 * 0.022 + H) % H;
        ctx.globalAlpha = 0.1 + 0.14 * (0.5 + 0.5 * Math.sin(time * 1.3 + e.phase));
        ctx.beginPath();
        ctx.arc(e.x, e.y, Math.max(1.1, e.r * 0.65), 0, Math.PI * 2);
        ctx.fill();
      });
    } else {
      // Ira de Gaia: partículas sutis harmonizadas com efeitos climáticos existentes
      holoBgState.entities.forEach((e) => {
        e.x = (e.x + e.vx * 0.02 + W) % W;
        e.y = (e.y + e.vy * 0.016 + H) % H;
        ctx.globalAlpha = 0.09 + 0.1 * (0.5 + 0.5 * Math.sin(time * 1.2 + e.phase));
        ctx.beginPath();
        ctx.arc(e.x, e.y, Math.max(1.1, e.r * 0.65), 0, Math.PI * 2);
        ctx.fill();
      });
    }

    ctx.globalAlpha = 1;
    holoBgState.rafId = requestAnimationFrame(drawHoloBgFrame);
  }

  function syncHoloBgUniverse(uid) {
    bindBoardBgParallax();
    const canvas = els.holoBgCanvas || document.getElementById("holo-bg-canvas");
    if (!canvas) return;
    if (!holoBgState.canvas) {
      holoBgState.canvas = canvas;
      holoBgState.ctx = canvas.getContext("2d");
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          if (holoBgState.rafId) {
            cancelAnimationFrame(holoBgState.rafId);
            holoBgState.rafId = null;
          }
        } else if (holoBgState.running && !holoBgState.rafId) {
          holoBgState.rafId = requestAnimationFrame(drawHoloBgFrame);
        }
      });
    }
    const nextUid = uid || "o-alerta";
    if (holoBgState.universeId !== nextUid || !holoBgState.entities.length) {
      holoBgState.universeId = nextUid;
      buildHoloEntities(nextUid);
    }
    if (!holoBgState.running) {
      holoBgState.running = true;
    }
    if (!document.hidden && !holoBgState.rafId) {
      holoBgState.rafId = requestAnimationFrame(drawHoloBgFrame);
    }
  }

  function renderEventEffectCard() {
    if (!els.eventEffectBox || !app.table) return;
    const res = app.table.lastEventResult;
    const card = document.getElementById("eventPanelCard");

    // Mostra apenas a informação do ÚLTIMO evento Nexus ativado (sem narração)
    if (!res) {
      if (card) card.classList.add("hidden");
      els.eventEffectBox.innerHTML = "";
      return;
    }
    if (card) card.classList.remove("hidden");

    const evUniverseId = res.universeId || app.table.activeUniverseId;
    const u = UNIVERSES.find((item) => item.id === evUniverseId) || UNIVERSES[0];
    const table = EVENTS_BY_UNIVERSE[u.id] || EVENTS_BY_UNIVERSE["o-alerta"] || {};
    const ev = table[res.sum] || { title: `Evento #${res.sum}`, effect: "Consulte a tabela." };

    els.eventEffectBox.innerHTML = `
      <div class="last-event-line">
        <span class="event-sum-pill">🎲 ${res.sum}</span>
        <strong>${escapeHtml(ev.title)}</strong>
      </div>
      <div class="last-event-effect">${escapeHtml(ev.effect)}</div>
    `;
  }

  function formatAbilityMarkerChip(usageStr, isUsed, isAwakening, isNexusLocked) {
    const isConstant = /constante/i.test(usageStr || "");
    const prefix = isAwakening ? "⚡ Nexus" : "Hab.";
    if (isAwakening && isNexusLocked) {
      return `<span class="ability-status-chip chip-awakening chip-locked" title="Despertar Nexus bloqueado enquanto estiver em O Alerta">${prefix}: 🔒</span>`;
    }
    if (isConstant) {
      return `<span class="ability-status-chip ${isAwakening ? "chip-awakening" : ""}" title="${escapeHtml(usageStr)}">${prefix}: ∞</span>`;
    }
    const shortScope = /partida/i.test(usageStr || "") ? "1x Partida" : "1x Univ.";
    if (isUsed) {
      return `<span class="ability-status-chip ${isAwakening ? "chip-awakening" : ""} chip-used" title="Já utilizada (${escapeHtml(usageStr)})">${prefix}: Usada ✕</span>`;
    }
    return `<span class="ability-status-chip ${isAwakening ? "chip-awakening" : ""}" title="Disponível (${escapeHtml(usageStr)})">${prefix}: ${shortScope} ●</span>`;
  }

  const TRANSPARENT_CHAR_ARTS = {
    orion: "assets/orion_semfundo.png?v=2",
    venus: "assets/venus_semfundo.png",
    paradox: "assets/paradoxo_semfundo.png",
    nebula: "assets/nebula_semfundo.png",
    firestar: "assets/firestar_semfundo.png",
    lyra: "assets/lyra_semfundo.png",
    altair: "assets/altair_semfundo.png",
    nyx: "assets/nyx_semfundo.png",
  };

  const CHAR_CARD_BACK_IMG = "assets/cards/back_personagens.png?v=20261223hd";
  const CHAR_FRONT_CARDS = {
    orion: "assets/cards/front_orion.png?v=20261223hd",
    venus: "assets/cards/front_venus.png?v=20261223hd",
    paradox: "assets/cards/front_paradox.png?v=20261223hd",
    nebula: "assets/cards/front_nebula.png?v=20261223hd",
    firestar: "assets/cards/front_firestar.png?v=20261223hd",
    lyra: "assets/cards/front_lyra.png?v=20261223hd",
    altair: "assets/cards/front_altair.png?v=20261223hd",
    nyx: "assets/cards/front_nyx.png?v=20261223hd",
  };

  function showHeroCardZoom(cardEl, imgSrc, heroColor) {
    if (!cardEl || !imgSrc) return;
    let preview = document.getElementById("heroCardZoomPreview");
    if (!preview) {
      preview = document.createElement("div");
      preview.id = "heroCardZoomPreview";
      preview.className = "hero-card-zoom-preview hidden";
      preview.setAttribute("aria-hidden", "true");
      preview.innerHTML = `<img class="hero-card-zoom-img" alt="" />`;
      document.body.appendChild(preview);
    }
    const img = preview.querySelector(".hero-card-zoom-img");
    if (img) img.src = imgSrc;
    preview.style.setProperty("--hero-color", heroColor || "#38bdf8");

    const rect = cardEl.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const zoomW = Math.min(360, Math.round(vw * 0.3));
    const zoomH = Math.round(zoomW * (1412 / 944));
    let left = rect.right + 16;
    if (left + zoomW > vw - 12) {
      left = Math.max(12, rect.left - zoomW - 16);
    }
    let top = rect.top + rect.height / 2 - zoomH / 2;
    top = Math.max(14, Math.min(vh - zoomH - 14, top));
    preview.style.width = `${zoomW}px`;
    preview.style.left = `${Math.round(left)}px`;
    preview.style.top = `${Math.round(top)}px`;
    preview.classList.remove("hidden");
    requestAnimationFrame(() => preview.classList.add("visible"));
  }

  function hideHeroCardZoom() {
    const preview = document.getElementById("heroCardZoomPreview");
    if (!preview) return;
    preview.classList.remove("visible");
    preview.classList.add("hidden");
  }

  /* ==========================================================================
     ARTES PERSONALIZADAS (pasta public/personagens) E ÁUDIO (pasta public/audio)
     Nomes fixos:  personagens/orion_arte_lobby.png | orion_arte_mesa.png
                   audio/musica_lobby.mp3 | musica_o-alerta.mp3 | som_dado.mp3 ...
     ========================================================================== */
  const media = { personagens: new Map(), personagensExt: new Map(), audio: new Map(), signature: "" };

  async function loadMedia() {
    try {
      const resp = await fetch("/api/media", { cache: "no-store" });
      if (!resp.ok) return false;
      const raw = await resp.text();
      if (!raw || !raw.trim()) return false;
      const data = JSON.parse(raw);
      const signature = JSON.stringify(data);
      if (signature === media.signature) return false;
      media.signature = signature;
      for (const key of ["personagens", "personagensExt", "audio"]) {
        media[key] = new Map();
        for (const f of data[key] || []) {
          media[key].set(f.name.replace(/\.[^.]+$/, "").toLowerCase(), f);
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  function mediaUrl(folder, entry) {
    return `${folder}/${encodeURIComponent(entry.name)}?v=${entry.v}`;
  }

  function customCharArt(charId, kind) {
    const entry = media.personagens.get(`${charId}_arte_${kind}`.toLowerCase());
    return entry ? mediaUrl("personagens", entry) : null;
  }

  const CHAR_SEMFUNDO_ALIASES = {
    orion: ["orion_semfundo"],
    venus: ["venus_semfundo", "rosa_semfundo"],
    paradox: ["paradox_semfundo", "paradoxo_semfundo"],
    nebula: ["nebula_semfundo"],
    firestar: ["firestar_semfundo"],
    lyra: ["lyra_semfundo"],
    altair: ["altair_semfundo"],
    nyx: ["nyx_semfundo"],
  };

  function extSemFundoArt(charId) {
    const names = CHAR_SEMFUNDO_ALIASES[charId] || [`${charId}_semfundo`];
    for (const nm of names) {
      const eExt = media.personagensExt.get(nm);
      if (eExt) return mediaUrl("personagens-ext", eExt);
      const eLocal = media.personagens.get(nm);
      if (eLocal) return mediaUrl("personagens", eLocal);
    }
    return null;
  }

  const LOBBY_FULL_ARTS = {
    orion: "personagens_arte_completa/Orion.png?v=20261229a",
    venus: "personagens_arte_completa/Venus.png?v=20261229a",
    paradox: "personagens_arte_completa/Paradox.png?v=20261229a",
    nebula: "personagens_arte_completa/Nebula.png?v=20261229a",
    firestar: "personagens_arte_completa/Firestar.png?v=20261229a",
    lyra: "personagens_arte_completa/Lyra.png?v=20261229a",
    altair: "personagens_arte_completa/Altair.png?v=20261229a",
    nyx: "personagens_arte_completa/Nyx.png?v=20261229a",
  };

  function lobbyArtSrc(ch) {
    return LOBBY_FULL_ARTS[ch.id] || customCharArt(ch.id, "lobby") || extSemFundoArt(ch.id) || TRANSPARENT_CHAR_ARTS[ch.id] || ch.art || ch.avatar;
  }

  function tableArtSrc(ch) {
    return customCharArt(ch.id, "mesa") || customCharArt(ch.id, "lobby") || extSemFundoArt(ch.id) || TRANSPARENT_CHAR_ARTS[ch.id] || ch.art || ch.avatar;
  }

  const savedMusicVolRaw = localStorage.getItem("nexus_music_vol");
  const sound = {
    unlocked: false,
    muted: localStorage.getItem("nexus_muted") === "1",
    // Começa baixo por padrão (15%) para não assustar novos jogadores ao entrar no lobby
    musicVol: savedMusicVolRaw !== null ? Number(savedMusicVolRaw) : 0.15,
    userAdjustedMusic: savedMusicVolRaw !== null,
    sfxVol: Number(localStorage.getItem("nexus_sfx_vol") ?? 0.75),
    musicEl: null,
    currentUrl: "",
    fadeTimer: null,
    fadeMultiplier: 1,
    isLobbyTrack: false,
    seen: null,
  };

  function findAudioUrl(...bases) {
    for (const base of bases) {
      const entry = media.audio.get(String(base).toLowerCase());
      if (entry) return mediaUrl("audio", entry);
    }
    return null;
  }

  function stopMusicFade() {
    if (sound.fadeTimer) {
      clearInterval(sound.fadeTimer);
      sound.fadeTimer = null;
    }
    sound.fadeMultiplier = 1;
  }

  function computeEffectiveMusicVolume() {
    const base = Math.max(0, Math.min(1, sound.musicVol));
    // No lobby/entrada a música fica naturalmente mais suave (55% do slider, máx 0.14 se o jogador não aumentou manualmente)
    let target = base;
    if (sound.isLobbyTrack) {
      target = sound.userAdjustedMusic ? base * 0.65 : Math.min(base, 0.12);
    }
    return Math.max(0, Math.min(1, target * sound.fadeMultiplier));
  }

  function startMusicFadeIn(durationMs = 3600) {
    if (sound.fadeTimer) clearInterval(sound.fadeTimer);
    sound.fadeMultiplier = 0.04;
    if (sound.musicEl) {
      sound.musicEl.volume = computeEffectiveMusicVolume();
    }
    const steps = 36;
    const stepMs = Math.max(40, Math.round(durationMs / steps));
    let curStep = 0;
    sound.fadeTimer = setInterval(() => {
      curStep += 1;
      sound.fadeMultiplier = Math.min(1, curStep / steps);
      if (sound.musicEl) {
        sound.musicEl.volume = computeEffectiveMusicVolume();
      }
      if (curStep >= steps) {
        stopMusicFade();
      }
    }, stepMs);
  }

  function getMusicUniverseIdWithoutSpoiler() {
    if (!app.table) return "o-alerta";
    const uTrans = app.table.lastUniverseTransition;
    if (uTrans) {
      const transitionStillAnimating =
        Boolean(app.incursionAnimating) ||
        Boolean(app.hexRouletteRunning) ||
        Boolean(app.rouletteInterval) ||
        uTrans.seq > (app.musicRevealedTransitionSeq || 0);
      if (transitionStillAnimating && uTrans.fromUniverseId) {
        return uTrans.fromUniverseId;
      }
    }
    return app.table.activeUniverseId;
  }

  function updateMusic() {
    if (window.NexusGalaxy && typeof window.NexusGalaxy.isOpen === "function" && window.NexusGalaxy.isOpen()) {
      stopMusicFade();
      if (sound.musicEl && !sound.musicEl.paused) sound.musicEl.pause();
      return;
    }
    let url = null;
    const inGame = app.view === "game" && Boolean(app.table);
    sound.isLobbyTrack = !inGame;
    if (inGame) {
      const safeUid = getMusicUniverseIdWithoutSpoiler();
      url = findAudioUrl(`musica_${safeUid}`, "musica_mesa");
    } else {
      url = findAudioUrl("musica_lobby", "musica_mesa");
    }
    if (!sound.musicEl) {
      sound.musicEl = new Audio();
      sound.musicEl.loop = true;
    }
    const el = sound.musicEl;
    if (window.NexusHexBg) window.NexusHexBg.attachAudio(el);
    el.muted = sound.muted;
    if (!url || !sound.unlocked) {
      if (!url && !el.paused) el.pause();
      if (!url) sound.currentUrl = "";
      el.volume = computeEffectiveMusicVolume();
      return;
    }
    if (sound.currentUrl !== url) {
      sound.currentUrl = url;
      el.src = url;
      // Fade-in suave (mais longo no lobby para nunca dar susto, e suave na revelação de novo universo)
      startMusicFadeIn(inGame ? 1800 : 3800);
    } else {
      el.volume = computeEffectiveMusicVolume();
    }
    if (el.paused) {
      startMusicFadeIn(inGame ? 1800 : 3800);
      el.play().catch(() => {});
    }
  }

  function playSfx(...bases) {
    if (!sound.unlocked || sound.muted) return;
    const url = findAudioUrl(...bases);
    if (!url) return;
    const a = new Audio(url);
    a.volume = Math.max(0, Math.min(1, sound.sfxVol));
    a.play().catch(() => {});
  }

  function checkSfx(isInitial) {
    const t = app.table;
    if (!t) return;
    const cur = {
      roll: t.lastRollSeq || 0,
      ev: t.lastEventRollSeq || 0,
      rup: t.pendingRupturePrompt?.seq || 0,
      uni: t.lastUniverseTransition?.seq || 0,
      cat: t.lastCataclysmSeq || 0,
      duel: t.lastDuelRollSeq || 0,
    };
    const prev = sound.seen;
    sound.seen = cur;
    if (isInitial || !prev) return;
    if (cur.duel > prev.duel) playSfx("som_dado");
    if (cur.cat > prev.cat) playSfx("som_cataclisma", "som_dado");
    if (cur.roll > prev.roll) playSfx("som_dado");
    if (cur.ev > prev.ev) playSfx("som_dado_evento", "som_dado");
    if (cur.rup > prev.rup) playSfx("som_ruptura");
    if (cur.uni > prev.uni) playSfx("som_universo");
  }

  function setupAudioUi() {
    const unlock = () => {
      if (window.NexusHexBg) window.NexusHexBg.resumeAudio();
      if (sound.unlocked) return;
      sound.unlocked = true;
      updateMusic();
    };
    document.addEventListener("pointerdown", unlock);
    document.addEventListener("keydown", unlock);

    const btnToggle = document.getElementById("btnAudioToggle");
    const panel = document.getElementById("audioSliders");
    const rngMusic = document.getElementById("rngMusic");
    const rngSfx = document.getElementById("rngSfx");
    const btnMute = document.getElementById("btnMute");
    const refreshUi = () => {
      if (btnToggle) btnToggle.textContent = sound.muted ? "🔇" : "🔊";
      if (btnMute) btnMute.textContent = sound.muted ? "Ativar som" : "Silenciar";
      if (rngMusic) rngMusic.value = String(Math.round(sound.musicVol * 100));
      if (rngSfx) rngSfx.value = String(Math.round(sound.sfxVol * 100));
    };
    refreshUi();
    if (btnToggle && panel) btnToggle.addEventListener("click", () => panel.classList.toggle("hidden"));
    if (rngMusic)
      rngMusic.addEventListener("input", () => {
        stopMusicFade();
        sound.userAdjustedMusic = true;
        sound.musicVol = Number(rngMusic.value) / 100;
        localStorage.setItem("nexus_music_vol", String(sound.musicVol));
        updateMusic();
      });
    if (rngSfx)
      rngSfx.addEventListener("input", () => {
        sound.sfxVol = Number(rngSfx.value) / 100;
        localStorage.setItem("nexus_sfx_vol", String(sound.sfxVol));
      });
    if (btnMute)
      btnMute.addEventListener("click", () => {
        sound.muted = !sound.muted;
        localStorage.setItem("nexus_muted", sound.muted ? "1" : "0");
        refreshUi();
        updateMusic();
        if (window.NexusGalaxy && typeof window.NexusGalaxy.syncAudio === "function") {
          window.NexusGalaxy.syncAudio();
        }
      });

    window.NexusAudio = {
      pauseMusic: () => {
        stopMusicFade();
        if (sound.musicEl && !sound.musicEl.paused) sound.musicEl.pause();
      },
      resumeMusic: () => {
        updateMusic();
      },
      isMuted: () => Boolean(sound.muted),
      getMusicVol: () => computeEffectiveMusicVolume(),
    };

    loadMedia().then(updateMusic);
    setInterval(updateMusic, 1500);
    // Detecta artes/áudios novos colocados nas pastas sem precisar reiniciar
    setInterval(async () => {
      if (!(await loadMedia())) return;
      if (app.room && app.view === "lobby") renderLobbyView();
      if (app.room && app.table && app.view === "game") renderPlayersList();
      updateMusic();
    }, 8000);
  }

  function renderPlayersList() {
    if (!app.room || !app.table) return;
    if (els.topTurnOrderBar) els.topTurnOrderBar.innerHTML = "";
    if (els.playersList) els.playersList.innerHTML = "";

    if (els.playersCountLabel) {
      els.playersCountLabel.textContent = `${app.room.players.length}`;
    }

    const u = UNIVERSES.find((item) => item.id === app.table.activeUniverseId) || UNIVERSES[0];
    const showPiecesBadge = Boolean(u && u.hasBlackTokens);
    const showZombieBtn = Boolean(u && u.hasZombies);
    const isNexusLocked = app.table.activeUniverseId === "o-alerta";

    // 1. TOPO: HEXÁGONOS DOS PERSONAGENS NA ORDEM DE TURNOS (O DA VEZ MAIOR E DESTACADO, COMO NO MOCKUP!)
    app.room.players.forEach((p, idx) => {
      if (!p.hasChosenChar) return;
      const isCurrent = idx === app.table.activePlayerIndex;
      const isMe = p.id === app.youId;
      const isMine = canControlPlayer(p);
      const ch = CHARACTERS.find((c) => c.id === p.charId) || CHARACTERS[0];
      const avatarSrc = ch.portrait || ch.avatar || ch.art;
      const posLabel = p.position === 0 ? "Início" : p.position === 80 ? "FIM" : `Casa ${p.position}`;

      if (els.topTurnOrderBar) {
        const hexItem = document.createElement("div");
        const isInspected = app.inspectedRightPlayerId === p.id;
        hexItem.className = `mockup-top-hex-item ${isCurrent ? "active-turn" : ""} ${isInspected ? "inspected" : ""} ${p.isZombie ? "is-zombie" : ""} ${isPlayerLostToMeteor(p) ? "meteor-lost" : ""}`;
        hexItem.style.setProperty("--hex-color", p.isZombie ? "#4ade80" : ch.color);
        hexItem.title = `${idx + 1}º no turno: ${p.name} (${ch.name} · ${posLabel}) — Clique para ver no painel direito`;

        const rollBadgeHtml = p.lastRoll
          ? `<span class="hex-last-roll-badge" title="Última rolagem de ${escapeHtml(p.name)}">🎲${
              p.lastRoll.count === 2 ? `${p.lastRoll.d1}|${p.lastRoll.d2}` : p.lastRoll.d1 ?? p.lastRoll.sum
            }</span>`
          : "";

        const turnTagText = isCurrent ? (isMine ? "SUA VEZ" : "JOGANDO") : `${idx + 1}º`;

        hexItem.innerHTML = `
          <div class="hex-frame-outer">
            <div class="hex-frame-inner">
              <img src="${avatarSrc}" alt="${ch.name}" class="hex-avatar-img" />
            </div>
          </div>
          ${rollBadgeHtml}
          <span class="hex-turn-caption ${isCurrent ? "current" : ""}">${p.isZombie ? "🧟 " : ""}${escapeHtml(p.name)} · ${turnTagText}</span>
        `;

        hexItem.addEventListener("click", () => {
          app.inspectedRightPlayerId = p.id;
          renderPlayersList();
        });

        els.topTurnOrderBar.appendChild(hexItem);
      }
    });

    // 2. CANTO DIREITO FIEL AO MOCKUP: ARTE GRANDE DO PERSONAGEM + NOME DO JOGADOR EM DESTAQUE + HABILIDADES DELE
    if (els.playersList) {
      const chosenPlayers = app.room.players.filter((p) => p.hasChosenChar);
      if (!chosenPlayers.length) return;

      const mePlayer = chosenPlayers.find((p) => p.id === app.youId);
      const activeTurnPlayer = app.room.players[app.table.activePlayerIndex];
      const displayedPlayer =
        chosenPlayers.find((p) => p.id === app.inspectedRightPlayerId) ||
        mePlayer ||
        activeTurnPlayer ||
        chosenPlayers[0];

      if (!displayedPlayer) return;
      const dispIdx = app.room.players.findIndex((p) => p.id === displayedPlayer.id);
      const isCurrent = dispIdx === app.table.activePlayerIndex;
      const isMine = canControlPlayer(displayedPlayer);
      const ch = CHARACTERS.find((c) => c.id === displayedPlayer.charId) || CHARACTERS[0];
      const fullArtSrc = tableArtSrc(ch);
      const hasTransparentArt = Boolean(
        extSemFundoArt(ch.id) || TRANSPARENT_CHAR_ARTS[ch.id] || customCharArt(ch.id, "mesa") || customCharArt(ch.id, "lobby")
      );
      const posLabel =
        displayedPlayer.position === 0
          ? "Casa Início"
          : displayedPlayer.position === 80
          ? "Casa 80 (FIM)"
          : `Casa ${displayedPlayer.position}`;

      const habConstant = /constante/i.test(ch.abilityUsage || "");
      const awkConstant = /constante/i.test(ch.awakeningUsage || "");
      const adrStateRight = getLastSurvivorAdrenalineState();
      const showAdrenalineCard = Boolean(
        adrStateRight && adrStateRight.survivor.id === displayedPlayer.id && canControlPlayer(displayedPlayer)
      );

      // Seletor rápido removido: clique nos retratos do topo para inspecionar qualquer jogador
      const hasActionableSkill =
        showAdrenalineCard ||
        (!habConstant && !displayedPlayer.abilityUsed) ||
        (!isNexusLocked && !awkConstant && !displayedPlayer.awakeningUsed);
      const habBadgeText = showAdrenalineCard
        ? adrStateRight.zombieWithin5
          ? "Adrenalina Ativa"
          : "Adrenalina"
        : !habConstant && !displayedPlayer.abilityUsed
          ? "Habilidade Pronta"
          : !isNexusLocked && !awkConstant && !displayedPlayer.awakeningUsed
            ? "Despertar Pronto"
            : "Ver Habilidades";

      const frontCardSrc = CHAR_FRONT_CARDS[ch.id] || null;
      if (app.heroCardLastCharId !== `${displayedPlayer.id}:${ch.id}`) {
        app.heroCardLastCharId = `${displayedPlayer.id}:${ch.id}`;
        app.heroCardFlipped = false;
      }
      const isCardFlipped = Boolean(app.heroCardFlipped);

      const boltIconSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
      const bioIconSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="2.2"/><path d="M12 9.5A4.5 4.5 0 1 0 7.7 4.2M14.2 13.3A4.5 4.5 0 1 0 19.5 17.5M9.8 13.3A4.5 4.5 0 1 0 4.5 17.5"/></svg>`;

      // Só exibe botão de ativar habilidade quando houver poder ativo acionável (habilidade única ou Adrenalina).
      // Para personagens com carta oficial e habilidades constantes (como Orion), as habilidades já estão na própria carta.
      const showActionPill = Boolean(hasActionableSkill || !frontCardSrc);
      const showFooterBar = Boolean(showActionPill || showZombieBtn);

      els.playersList.innerHTML = `
        <div class="mockup-right-hero left-hero-showcase hero-card-mode" style="--hero-color:${ch.color}">
          <div class="hero-card-stage">
            <div class="hero-card-3d ${isCardFlipped ? "is-flipped" : ""} ${displayedPlayer.isZombie ? "is-zombie" : ""} ${showAdrenalineCard && adrStateRight.zombieWithin5 ? "adrenaline-pulse" : ""}" id="btnHeroCardFlip" role="button" tabindex="0" title="Passe o mouse para ampliar · Clique para virar a carta">
              <div class="hero-card-inner">
                <div class="hero-card-face hero-card-front ${frontCardSrc ? "has-official-card" : "is-fallback-card"}">
                  ${
                    frontCardSrc
                      ? `<img src="${frontCardSrc}" alt="Carta ${escapeHtml(ch.name)}" class="hero-card-img" />`
                      : `<img src="${CHAR_CARD_BACK_IMG}" alt="" class="hero-card-img hero-card-fallback-bg" aria-hidden="true" />
                         <div class="hero-card-fallback-overlay">
                           <img src="${fullArtSrc}" alt="${escapeHtml(ch.name)}" class="hero-card-fallback-art" />
                           <span class="hero-card-fallback-name">${escapeHtml(ch.name).toUpperCase()}</span>
                         </div>`
                  }
                  <div class="hero-card-sheen" aria-hidden="true"></div>
                  ${
                    displayedPlayer.isZombie
                      ? `<div class="hero-card-zombie-badge">${bioIconSvg}<span>ZUMBI</span></div>`
                      : ""
                  }
                </div>
                <div class="hero-card-face hero-card-back">
                  <img src="${CHAR_CARD_BACK_IMG}" alt="Verso da carta Nexus: Ruptura" class="hero-card-img" />
                </div>
              </div>
            </div>
          </div>

          ${
            showFooterBar
              ? `<div class="hero-card-footer-actions">
                  ${
                    showActionPill
                      ? `<button type="button" id="btnOpenHeroAbilities" class="hero-card-action-pill ${hasActionableSkill ? "is-ready" : ""} ${showAdrenalineCard && adrStateRight.zombieWithin5 ? "adrenaline-pulse" : ""}" title="Ativar habilidade do personagem">
                          <span class="hero-card-pill-ico">${boltIconSvg}</span>
                          <span>${habBadgeText}</span>
                        </button>`
                      : ""
                  }
                  ${
                    showZombieBtn
                      ? `<button type="button" class="hero-side-zombie-btn hero-card-zombie-toggle ${displayedPlayer.isZombie ? "is-zombie" : "is-human"}" id="btnHeroZombie" title="Clique para alternar entre Humano e Zumbi">
                          <span class="zombie-status-dot" aria-hidden="true"></span>
                          <span class="zombie-status-label">${displayedPlayer.isZombie ? "Zumbi" : "Humano"}</span>
                        </button>`
                      : ""
                  }
                </div>`
              : ""
          }

          <div class="hero-nameplate-full">
            <h2 class="mockup-player-big-name" style="--name-glow:${ch.color}" title="${escapeHtml(displayedPlayer.name)}">${escapeHtml(displayedPlayer.name).toUpperCase()}</h2>
            <span class="mockup-agent-subtitle">Agente ${escapeHtml(ch.name)} · ${posLabel}</span>
          </div>
        </div>
      `;

      els.playersList.querySelectorAll("[data-inspect-pid]").forEach((btn) => {
        btn.addEventListener("click", () => {
          app.inspectedRightPlayerId = btn.getAttribute("data-inspect-pid");
          renderPlayersList();
        });
      });

      const bindHero = (id, fn) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener("click", fn);
      };
      bindHero("btnOpenHeroAbilities", () => openHeroAbilitiesModal(displayedPlayer.id));

      const cardEl = document.getElementById("btnHeroCardFlip");
      if (cardEl) {
        const currentZoomSrc = () => (app.heroCardFlipped ? CHAR_CARD_BACK_IMG : frontCardSrc || CHAR_CARD_BACK_IMG);
        const toggleFlip = () => {
          app.heroCardFlipped = !app.heroCardFlipped;
          cardEl.classList.toggle("is-flipped", app.heroCardFlipped);
          if (cardEl.matches(":hover")) {
            showHeroCardZoom(cardEl, currentZoomSrc(), ch.color);
          }
        };
        cardEl.addEventListener("click", toggleFlip);
        cardEl.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            toggleFlip();
          }
        });
        cardEl.addEventListener("mouseenter", () => {
          if (frontCardSrc || app.heroCardFlipped) {
            showHeroCardZoom(cardEl, currentZoomSrc(), ch.color);
          }
        });
        cardEl.addEventListener("mouseleave", hideHeroCardZoom);
      }
      bindHero("btnHeroZombie", () => sendCommand("table.toggleZombie", { playerId: displayedPlayer.id }));

      // Se o modal local de habilidades estiver aberto, atualiza em tempo real
      if (els.heroAbilitiesModal && !els.heroAbilitiesModal.classList.contains("hidden")) {
        renderHeroAbilitiesModalContent();
      }
    }
  }

  let turnNoticeTimeout = null;
  function announceTurn(player) {
    if (!player || !els.turnNoticeBanner) return;
    els.turnNoticeText.innerHTML = `Vez de <strong>${escapeHtml(player.name)}</strong> (${escapeHtml(player.charName)})`;
    els.turnNoticeBanner.style.borderColor = player.color;
    els.turnNoticeBanner.classList.remove("hidden", "fade-out");

    clearTimeout(turnNoticeTimeout);
    turnNoticeTimeout = setTimeout(() => {
      els.turnNoticeBanner.classList.add("fade-out");
      setTimeout(() => {
        els.turnNoticeBanner.classList.add("hidden");
        els.turnNoticeBanner.classList.remove("fade-out");
      }, 260);
    }, 1400);
  }

  // Modal de Ficha Limpa (SÓ ARTE DO PERSONAGEM + TEXTO ATUALIZADO, SEM CARTA ANTIGA)
  function openCardPreview(charId) {
    const ch = CHARACTERS.find((c) => c.id === charId) || CHARACTERS[0];
    if (!els.cardPreviewModal) return;
    els.cardPreviewTitle.textContent = `${ch.name} · Cor ${ch.colorName}`;
    els.cardPreviewImg.src = ch.portrait || ch.art || ch.avatar;
    els.cardPreviewImg.style.borderColor = ch.color;
    if (els.cardPreviewAbilityUsage) {
      els.cardPreviewAbilityUsage.innerHTML = formatUsageWithTooltip(ch.abilityUsage || "Constante");
    }
    els.cardPreviewAbilityText.innerHTML = formatAbilityWithTooltips(ch.ability || "");
    if (els.cardPreviewAwakeningUsage) {
      els.cardPreviewAwakeningUsage.innerHTML = formatUsageWithTooltip(ch.awakeningUsage || "Constante");
    }
    els.cardPreviewAwakeningText.innerHTML = formatAbilityWithTooltips(ch.awakening || "");
    els.cardPreviewModal.classList.remove("hidden");
  }

  function closeCardPreview() {
    if (els.cardPreviewModal) els.cardPreviewModal.classList.add("hidden");
  }

  function openHeroAbilitiesModal(playerId) {
    if (!app.room) return;
    const p =
      app.room.players.find((pl) => pl.id === playerId) ||
      app.room.players.find((pl) => pl.id === app.inspectedRightPlayerId) ||
      app.room.players.find((pl) => pl.id === app.youId) ||
      app.room.players[0];
    if (p) {
      openUseAbilityModal(p);
    }
  }

  function closeHeroAbilitiesModal() {
    if (els.heroAbilitiesModal) els.heroAbilitiesModal.classList.add("hidden");
  }

  function renderHeroAbilitiesModalContent() {
    if (!els.heroAbilitiesModalBody || !app.room || !app.table) return;
    const p =
      app.room.players.find((pl) => pl.id === app.heroAbilitiesModalPlayerId) ||
      app.room.players.find((pl) => pl.id === app.inspectedRightPlayerId) ||
      app.room.players.find((pl) => pl.id === app.youId) ||
      app.room.players[0];
    if (!p) return;

    const ch = CHARACTERS.find((c) => c.id === p.charId) || CHARACTERS[0];
    const habConstant = /constante/i.test(ch.abilityUsage || "");
    const awkConstant = /constante/i.test(ch.awakeningUsage || "");
    const isNexusLocked = app.table.activeUniverseId === "o-alerta";
    const adrState = getLastSurvivorAdrenalineState();
    const showAdrenaline = Boolean(adrState && adrState.survivor.id === p.id);

    if (els.heroAbilitiesModalTitle) {
      els.heroAbilitiesModalTitle.textContent = `⚡ ${p.name} · Agente ${ch.name}`;
    }

    els.heroAbilitiesModalBody.innerHTML = `
      <div class="mockup-abilities-stack modal-abilities-stack" style="--hero-color:${ch.color}">
        <div class="sheet-ability-item">
          <div class="sheet-ability-head">
            <span class="sheet-ability-name">Habilidade (${escapeHtml(ch.abilityUsage)})</span>
            ${
              habConstant
                ? `<span class="sheet-status-tag const">∞ Constante</span>`
                : `<button type="button" id="btnModalHeroToggleHab" class="sheet-toggle-used-btn ${p.abilityUsed ? "used" : "avail"}">
                     ${p.abilityUsed ? "✕ Já Usada" : "● Usar Habilidade"}
                   </button>`
            }
          </div>
          <p class="sheet-ability-desc">${formatAbilityWithTooltips(ch.ability)}</p>
        </div>

        <div class="sheet-ability-item awakening">
          <div class="sheet-ability-head">
            <span class="sheet-ability-name" style="color:var(--gold)">⚡ Despertar Nexus (${escapeHtml(ch.awakeningUsage)})</span>
            ${
              isNexusLocked
                ? `<span class="sheet-status-tag locked">🔒 2º Universo</span>`
                : awkConstant
                  ? `<span class="sheet-status-tag const">∞ Constante</span>`
                  : `<button type="button" id="btnModalHeroToggleAwk" class="sheet-toggle-used-btn ${p.awakeningUsed ? "used" : "avail"}">
                       ${p.awakeningUsed ? "✕ Já Usado" : "● Usar Despertar"}
                     </button>`
            }
          </div>
          <p class="sheet-ability-desc">${formatAbilityWithTooltips(ch.awakening)}</p>
        </div>

        ${
          showAdrenaline
            ? `<div class="sheet-ability-item adrenaline-card ${adrState.zombieWithin5 ? "danger-close" : ""}">
                 <div class="sheet-ability-head">
                   <span class="sheet-ability-name" style="color:#fde047">⚡ Adrenalina (Último Sobrevivente)</span>
                   <span class="sheet-status-tag adr-tag">${
                     adrState.zombieWithin5 ? `🔥 Zumbi a ${adrState.nearestDist} casa(s)` : "● Ativa"
                   }</span>
                 </div>
                 <p class="sheet-ability-desc">Se houver um Zumbi a até 5 casas de distância, você pode rolar o dado de movimento novamente.</p>
               </div>`
            : ""
        }
      </div>
    `;

    const btnHab = document.getElementById("btnModalHeroToggleHab");
    if (btnHab) {
      btnHab.addEventListener("click", () =>
        sendCommand("table.toggleAbilityUsed", { playerId: p.id, kind: "ability" })
      );
    }
    const btnAwk = document.getElementById("btnModalHeroToggleAwk");
    if (btnAwk) {
      btnAwk.addEventListener("click", () =>
        sendCommand("table.toggleAbilityUsed", { playerId: p.id, kind: "awakening" })
      );
    }
  }

  function openUniverseInfoModal() {
    if (!els.universeInfoModal || !app.table) return;
    const u = UNIVERSES.find((item) => item.id === app.table.activeUniverseId) || UNIVERSES[0];
    if (!u) return;

    els.universeInfoModalTitle.textContent = `Universo: ${u.name}`;
    const modsHtml = (u.modulators || []).map((m) => `<li>${escapeHtml(m)}</li>`).join("");
    let tableHtml = "";
    if (u.meteorDestructionTable && u.meteorDestructionTable.length) {
      const rows = u.meteorDestructionTable
        .map(
          (r) =>
            `<tr><td><strong>${escapeHtml(r.step)}</strong></td><td>${escapeHtml(r.destroyed)}</td><td>${escapeHtml(r.note || "—")}</td></tr>`
        )
        .join("");
      tableHtml = `
        <div class="u-info-block">
          <h4>Tabela da Zona de Impacto (Ablon-13)</h4>
          <table class="meteor-table" style="width:100%;border-collapse:collapse;font-size:0.84rem;margin-top:6px">
            <thead>
              <tr style="border-bottom:1px solid rgba(255,255,255,0.15);text-align:left">
                <th style="padding:5px">Rodada</th>
                <th style="padding:5px">Casas Destruídas</th>
                <th style="padding:5px">Efeito</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    }

    els.universeInfoModalBody.innerHTML = `
      <div class="u-info-block"><h4>Descrição</h4><p>${escapeHtml(u.description || "")}</p></div>
      <div class="u-info-block"><h4>Objetivo</h4><p><strong>${escapeHtml(u.objective || "")}</strong></p></div>
      <div class="u-info-block"><h4>Modificadores / Moduladores</h4><ul class="u-info-list">${modsHtml}</ul></div>
      ${tableHtml}
    `;
    els.universeInfoModal.classList.remove("hidden");
  }

  function closeUniverseInfoModal() {
    if (els.universeInfoModal) els.universeInfoModal.classList.add("hidden");
  }

  function openEventsTableModal() {
    if (!els.eventsTableModal || !app.table) return;
    const u = UNIVERSES.find((item) => item.id === app.table.activeUniverseId) || UNIVERSES[0];
    const table = EVENTS_BY_UNIVERSE[u.id] || {};
    const activeEventP = app.room.players[app.table.activePlayerIndex];
    const canForceEvent = Boolean(activeEventP && activeEventP.charId === "paradox");
    els.eventsTableModalTitle.textContent = `Eventos (2 a 12) · ${u.name}`;
    els.eventsTableModalList.innerHTML = canForceEvent
      ? `<p class="events-table-note">✨ Vez do Paradox: ele pode escolher e ativar um evento.</p>`
      : `<p class="events-table-note">🎲 Os eventos só são ativados pelos dados. (Apenas o Paradox pode escolher.)</p>`;

    for (let sum = 2; sum <= 12; sum++) {
      const ev = table[sum] || { title: `Evento #${sum}`, effect: "" };
      const row = document.createElement("div");
      row.className = "event-table-row";
      row.innerHTML = `
        <div class="event-table-sum">${sum}</div>
        <div class="event-table-text"><strong>${escapeHtml(ev.title)}:</strong> ${escapeHtml(ev.effect)}</div>
        ${canForceEvent ? `<button type="button" class="btn-ghost btn-xs">Ativar</button>` : ""}
      `;
      const actBtn = row.querySelector("button");
      if (actBtn) {
        actBtn.addEventListener("click", () => {
          sendCommand("table.forceEventSum", { sum });
          closeEventsTableModal();
        });
      }
      els.eventsTableModalList.appendChild(row);
    }
    els.eventsTableModal.classList.remove("hidden");
  }

  function closeEventsTableModal() {
    if (els.eventsTableModal) els.eventsTableModal.classList.add("hidden");
  }

  /* ==========================================================================
     12B. MODAL DE USO DE HABILIDADE E ROLETA/GRID DE PONTO DE RUPTURA (2 Dados)
     ========================================================================== */
  function openUseAbilityModal(playerObj) {
    if (!els.useAbilityModal || !playerObj || !app.room || !app.table) return;
    const ch = CHARACTERS.find((c) => c.id === playerObj.charId) || CHARACTERS[0];
    const isNexusLocked = app.table.activeUniverseId === "o-alerta";
    const isMine = canControlPlayer(playerObj);
    const others = app.room.players.filter((o) => o.id !== playerObj.id && o.hasChosenChar);
    const u = UNIVERSES.find((item) => item.id === app.table.activeUniverseId) || UNIVERSES[0];
    const showPiecesBadge = Boolean(u && u.hasBlackTokens);
    const showZombieBtn = Boolean(u && u.hasZombies) || app.table.isPlaytestMode;

    els.useAbilityModalTitle.textContent = `${ch.name} (${ch.colorName}) · Jogador: ${playerObj.name}`;

    const habChip = formatAbilityMarkerChip(ch.abilityUsage, playerObj.abilityUsed, false, false);
    const awkChip = formatAbilityMarkerChip(ch.awakeningUsage, playerObj.awakeningUsed, true, isNexusLocked);

    // 1. Bloco de Habilidade Comum
    let commonActionHtml = `<small style="color:var(--text-muted)">∞ Habilidade Constante — aplicada automaticamente pelo jogo.</small>`;
    if (ch.id === "paradox") {
      if (playerObj.abilityUsed) {
        commonActionHtml = `<small style="color:#ff80ab;font-weight:700">✕ STATUS: JÁ UTILIZADA NESTA PARTIDA.</small>`;
      } else if (isMine) {
        const evTbl = EVENTS_BY_UNIVERSE[app.table.activeUniverseId] || EVENTS_BY_UNIVERSE["o-alerta"] || {};
        const opts = [3, 4, 5, 6, 7, 8, 9, 10, 11]
          .map((n) => {
            const ev = evTbl[n] || { title: `Evento #${n}` };
            return `<option value="${n}">${n} — ${escapeHtml(ev.title)}</option>`;
          })
          .join("");
        const initialEv = evTbl[3] || { title: "Evento #3", effect: "" };
        commonActionHtml = `
          <div style="display:flex;gap:8px;margin-top:6px">
            <select id="selParadoxEventSum" class="clean-select">${opts}</select>
            <button id="btnExecParadoxAbility" type="button" class="btn-secondary btn-sm">Usar Habilidade</button>
          </div>
          <div id="paradoxEventPreview" class="paradox-event-preview">
            <strong>#${3} · ${escapeHtml(initialEv.title)}</strong>
            <span>${escapeHtml(initialEv.effect || "")}</span>
          </div>
        `;
      } else {
        commonActionHtml = `<small style="color:#4ade80;font-weight:700">● STATUS: DISPONÍVEL (1x na Partida)</small>`;
      }
    } else if (ch.id === "lyra") {
      if (playerObj.abilityUsed) {
        commonActionHtml = `<small style="color:#ff80ab;font-weight:700">✕ STATUS: JÁ UTILIZADA NESTA PARTIDA.</small>`;
      } else if (isMine) {
        commonActionHtml = `<button id="btnExecLyraAbility" type="button" class="btn-primary" style="margin-top:6px">Usar Habilidade (+6 casas)</button>`;
      } else {
        commonActionHtml = `<small style="color:#4ade80;font-weight:700">● STATUS: DISPONÍVEL (1x na Partida)</small>`;
      }
    } else if (ch.id === "firestar") {
      if (playerObj.canAdjustEvenRoll && !playerObj.evenAdjustedThisRoll && isMine) {
        commonActionHtml = `
          <div style="display:flex;gap:8px;margin-top:6px">
            <button id="btnFirestarMinus" type="button" class="btn-secondary btn-sm">Subtrair -1 casa</button>
            <button id="btnFirestarPlus" type="button" class="btn-primary btn-sm">Somar +1 casa</button>
          </div>
        `;
      } else {
        commonActionHtml = `<small style="color:var(--text-muted)">∞ Constante — disponível logo após rolar um número PAR no dado de movimento.</small>`;
      }
    }

    // 2. Bloco de Despertar Nexus
    const effectiveAwkId =
      ch.id === "paradox" && playerObj.copiedAwakeningFrom ? playerObj.copiedAwakeningFrom : ch.id;
    const effectiveAwkChar = CHARACTERS.find((c) => c.id === effectiveAwkId) || ch;

    let awakeningActionHtml = "";
    if (isNexusLocked) {
      awakeningActionHtml = `<small style="color:var(--text-muted)">🔒 STATUS: BLOQUEADO (Ativa quando o 1º novo Universo entrar em jogo).</small>`;
    } else if (playerObj.awakeningUsed && !/constante/i.test(effectiveAwkChar.awakeningUsage || "")) {
      awakeningActionHtml = `<small style="color:#ff80ab;font-weight:700">✕ STATUS: JÁ UTILIZADO NESTE UNIVERSO (Renova se o Universo mudar).</small>`;
    } else if (!isMine) {
      const isConstAwk = /constante/i.test(effectiveAwkChar.awakeningUsage || "");
      awakeningActionHtml = `<small style="color:${isConstAwk ? "var(--accent)" : "#4ade80"};font-weight:700">${
        isConstAwk ? "∞ STATUS: CONSTANTE (Ativo)" : "● STATUS: DISPONÍVEL NESTE UNIVERSO"
      }</small>`;
    } else if (ch.id === "paradox" && !playerObj.copiedAwakeningFrom) {
      if (!others.length) {
        awakeningActionHtml = `<small style="color:var(--text-muted)">Nenhum outro jogador na sala para copiar.</small>`;
      } else {
        const pOpts = others
          .map((o) => `<option value="${o.id}">${escapeHtml(o.name)} (${escapeHtml(o.charName)})</option>`)
          .join("");
        awakeningActionHtml = `
          <div style="display:flex;gap:8px;margin-top:6px">
            <select id="selParadoxCopyTarget" class="clean-select">${pOpts}</select>
            <button id="btnExecParadoxCopy" type="button" class="btn-secondary btn-sm">Copiar Despertar</button>
          </div>
        `;
      }
    } else if (effectiveAwkId === "venus" || effectiveAwkId === "lyra" || effectiveAwkId === "altair") {
      if (!others.length) {
        awakeningActionHtml = `<small style="color:var(--text-muted)">É necessário outro jogador na partida como alvo.</small>`;
      } else {
        const pOpts = others
          .map((o) => `<option value="${o.id}">${escapeHtml(o.name)} (Casa ${o.position})</option>`)
          .join("");
        awakeningActionHtml = `
          <div style="display:flex;gap:8px;margin-top:6px">
            <select id="selAwakeningTarget" class="clean-select">${pOpts}</select>
            <button id="btnExecTargetAwakening" type="button" class="btn-primary btn-sm">Usar Despertar Nexus</button>
          </div>
        `;
      }
    } else if (effectiveAwkId === "firestar") {
      const minT = Math.max(0, playerObj.position - 5);
      const maxT = Math.min(80, playerObj.position + 5);
      const tileOpts = [];
      for (let tId = minT; tId <= maxT; tId++) {
        if (tId === playerObj.position) continue;
        const occ = app.room.players.some((o) => o.id !== playerObj.id && o.hasChosenChar && o.position === tId);
        if (!occ) tileOpts.push(`<option value="${tId}">Casa ${tId} (${tId > playerObj.position ? `+${tId - playerObj.position}` : tId - playerObj.position})</option>`);
      }
      awakeningActionHtml = tileOpts.length
        ? `<div style="display:flex;gap:8px;margin-top:6px">
             <select id="selFirestarTile" class="clean-select">${tileOpts.join("")}</select>
             <button id="btnExecFirestarAwakening" type="button" class="btn-primary btn-sm">Mover sem dado</button>
           </div>`
        : `<small style="color:#fca5a5">Nenhuma casa livre em até 5 espaços.</small>`;
    } else if (effectiveAwkId === "nyx") {
      awakeningActionHtml = `<button id="btnExecNyxAwakening" type="button" class="btn-primary" style="margin-top:6px">Pular rolagem e avançar +3 casas</button>`;
    } else {
      awakeningActionHtml = `<small style="color:var(--text-muted)">∞ Despertar Constante — aplicado automaticamente.</small>`;
    }

    const artSrc = ch.art || ch.avatar;
    const adrStateModal = getLastSurvivorAdrenalineState();
    const showAdrModal = Boolean(adrStateModal && adrStateModal.survivor.id === playerObj.id);

    els.useAbilityModalBody.innerHTML = `
      <div class="char-modal-hero">
        <img src="${artSrc}" alt="${ch.name}" class="char-modal-avatar" style="border-color:${ch.color}" />
        <div class="char-modal-meta">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <strong style="font-size:1.1rem;color:${ch.color}">${escapeHtml(ch.name)}</strong>
            <span class="usage-pill">Casa ${playerObj.position}</span>
            ${playerObj.isZombie ? `<span class="zombie-badge-pill">🧟 Zumbi</span>` : ""}
          </div>
          <div class="ability-markers-row" style="margin-top:4px">
            ${habChip}
            ${awkChip}
          </div>
          ${
            showZombieBtn || showPiecesBadge
              ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px">
                   ${
                     showZombieBtn
                       ? `<button id="btnModalToggleZombie" type="button" class="micro-btn">🧟 Alternar Zumbi</button>`
                       : ""
                   }
                   ${
                     showPiecesBadge
                       ? `<span class="pieces-readonly-badge" title="Fichas coletadas no tabuleiro">⚙️ Fichas: <strong>${playerObj.pieces || 0}</strong></span>`
                       : ""
                   }
                 </div>`
              : ""
          }
        </div>
      </div>

      <div class="ability-box">
        <div class="ability-box-head">
          <span class="ability-title">Habilidade Comum</span>
          ${formatUsageWithTooltip(ch.abilityUsage || "Constante")}
        </div>
        <p>${formatAbilityWithTooltips(ch.ability)}</p>
        ${commonActionHtml}
      </div>

      <div class="ability-box awakening">
        <div class="ability-box-head">
          <span class="ability-title">⚡ <span class="nexus-term-tip" tabindex="0" data-tip="Poder especial liberado quando a partida sai do universo inicial (O Alerta).">Despertar Nexus</span> ${effectiveAwkId !== ch.id ? `(Copiado: ${escapeHtml(effectiveAwkChar.name)})` : ""}</span>
          ${formatUsageWithTooltip(effectiveAwkChar.awakeningUsage || "Constante")}
        </div>
        <p>${formatAbilityWithTooltips(effectiveAwkChar.awakening)}</p>
        ${awakeningActionHtml}
      </div>

      ${
        showAdrModal
          ? `<div class="ability-box" style="border-color:#facc15">
               <div class="ability-box-head">
                 <span class="ability-title" style="color:#fde047">⚡ Adrenalina (Último Sobrevivente)</span>
                 <span class="usage-pill">${
                   adrStateModal.zombieWithin5 ? `🔥 Zumbi a ${adrStateModal.nearestDist} casa(s)` : "● Ativa"
                 }</span>
               </div>
               <p>Se houver um Zumbi a até 5 casas de distância, você pode rolar o dado de movimento novamente.</p>
             </div>`
          : ""
      }
    `;

    const bindQuick = (id, fn) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener("click", fn);
    };
    bindQuick("btnModalToggleZombie", async () => {
      await sendCommand("table.toggleZombie", { playerId: playerObj.id });
      closeUseAbilityModal();
    });

    const bindExec = (id, fn) => {
      const btn = document.getElementById(id);
      if (btn) {
        btn.addEventListener("click", async () => {
          await fn();
          closeUseAbilityModal();
        });
      }
    };

    const selParadox = document.getElementById("selParadoxEventSum");
    if (selParadox) {
      selParadox.addEventListener("change", () => {
        const sum = Number(selParadox.value) || 3;
        const evTbl = EVENTS_BY_UNIVERSE[app.table.activeUniverseId] || EVENTS_BY_UNIVERSE["o-alerta"] || {};
        const ev = evTbl[sum] || { title: `Evento #${sum}`, effect: "" };
        const prev = document.getElementById("paradoxEventPreview");
        if (prev) {
          prev.innerHTML = `<strong>#${sum} · ${escapeHtml(ev.title)}</strong><span>${escapeHtml(ev.effect || "")}</span>`;
        }
      });
    }
    bindExec("btnExecParadoxAbility", () => {
      const sum = Number(document.getElementById("selParadoxEventSum").value);
      return sendCommand("table.useAbility", { playerId: playerObj.id, kind: "ability", sum });
    });
    bindExec("btnExecLyraAbility", () =>
      sendCommand("table.useAbility", { playerId: playerObj.id, kind: "ability" })
    );
    bindExec("btnFirestarMinus", () =>
      sendCommand("table.useAbility", { playerId: playerObj.id, kind: "ability", delta: -1 })
    );
    bindExec("btnFirestarPlus", () =>
      sendCommand("table.useAbility", { playerId: playerObj.id, kind: "ability", delta: 1 })
    );
    bindExec("btnExecParadoxCopy", () => {
      const targetPlayerId = document.getElementById("selParadoxCopyTarget").value;
      return sendCommand("table.useAbility", {
        playerId: playerObj.id,
        kind: "awakening",
        subAction: "copy",
        targetPlayerId,
      });
    });
    bindExec("btnExecTargetAwakening", () => {
      const targetPlayerId = document.getElementById("selAwakeningTarget").value;
      return sendCommand("table.useAbility", {
        playerId: playerObj.id,
        kind: "awakening",
        targetPlayerId,
      });
    });
    bindExec("btnExecFirestarAwakening", () => {
      const targetTileId = Number(document.getElementById("selFirestarTile").value);
      return sendCommand("table.useAbility", {
        playerId: playerObj.id,
        kind: "awakening",
        targetTileId,
      });
    });
    bindExec("btnExecNyxAwakening", () =>
      sendCommand("table.useAbility", { playerId: playerObj.id, kind: "awakening" })
    );

    els.useAbilityModal.classList.remove("hidden");
  }

  function closeUseAbilityModal() {
    if (els.useAbilityModal) els.useAbilityModal.classList.add("hidden");
  }

  // Roleta / Grid Visual de Ponto de Ruptura (2 a 12) + Dados 3D + Ações Manuais
  function openRuptureModal() {
    if (!els.ruptureRouletteModal || !app.table || !app.room) return;
    if (els.ruptureEventsGrid) els.ruptureEventsGrid.classList.add("hidden");
    const tblBtn = document.getElementById("btnToggleRuptureTable");
    if (tblBtn) tblBtn.textContent = "Ver Tabela (2–12)";
    renderRuptureModalContent();
    els.ruptureRouletteModal.classList.remove("hidden");
  }

  function closeRuptureModal() {
    if (els.ruptureRouletteModal) els.ruptureRouletteModal.classList.add("hidden");
  }

  function closeEventResultPopup() {
    const ov = document.getElementById("eventResultPopupOverlay");
    if (ov) ov.remove();
  }

  function showEventResultPopup(evRes, opts = {}) {
    if (!evRes || !app.table || !app.room) return;
    if (app.dismissedEventPopupSeq === evRes.seq) return;
    closeEventResultPopup();

    const animateDice = opts.animateDice !== false;
    const onAfterReveal = typeof opts.onAfterReveal === "function" ? opts.onAfterReveal : null;

    const u = UNIVERSES.find((item) => item.id === (evRes.universeId || app.table.activeUniverseId)) || UNIVERSES[0];
    const table = EVENTS_BY_UNIVERSE[u.id] || EVENTS_BY_UNIVERSE["o-alerta"] || {};
    const ev = table[evRes.sum] || { title: `Evento #${evRes.sum}`, effect: "" };
    const rollerPlayer = evRes.rolledById ? app.room.players.find((p) => p.id === evRes.rolledById) : null;
    const isMyRoll = Boolean(rollerPlayer && canControlPlayer(rollerPlayer));
    const isSpectatorView = Boolean(app.tvMode || app.spectator || app.spectatorMode);

    let extraActionHtml = "";
    if (isMyRoll && ev.infectSelf) {
      extraActionHtml = `<button type="button" id="btnPopupInfectSelf" class="btn-secondary btn-sm">Marcar como Zumbi</button>`;
    } else if (isMyRoll && ev.meteorDelta) {
      extraActionHtml = `<button type="button" id="btnPopupMeteorDelta" class="btn-secondary btn-sm">Ajustar Marcador Ablon-13 (${ev.meteorDelta})</button>`;
    }

    const ov = document.createElement("div");
    ov.id = "eventResultPopupOverlay";
    ov.className = `event-result-popup-overlay ${animateDice ? "is-rolling" : ""}`;
    ov.style.setProperty("--ev-accent", u.color || "#00f0ff");
    ov.innerHTML = `
      <div class="event-result-popup-card" role="dialog" aria-modal="true">
        <button type="button" class="event-popup-close-x" id="btnCloseEventPopupX" title="Fechar">✕</button>
        <div class="event-popup-kicker">
          EVENTO NEXUS${typeof evRes.tileId === "number" ? ` · CASA ${evRes.tileId}` : ""}
        </div>
        <div class="event-popup-roller">
          Ativado por <strong>${escapeHtml(evRes.rolledByName || "Agente")}</strong> em <span>${escapeHtml(u.name)}</span>
        </div>
        <div class="event-popup-dice-row ${animateDice ? "rolling" : ""}">
          <span class="event-popup-die" id="evPopupDie1">${animateDice ? "?" : evRes.d1}</span>
          <span class="event-popup-plus">+</span>
          <span class="event-popup-die" id="evPopupDie2">${animateDice ? "?" : evRes.d2}</span>
          <span class="event-popup-plus">=</span>
          <span class="event-popup-sum" id="evPopupSum">${animateDice ? "…" : evRes.sum}</span>
        </div>
        <div id="evPopupRevealBody" class="event-popup-reveal-body ${animateDice ? "is-hidden" : ""}">
          <h3 class="event-popup-title">${escapeHtml(evRes.isRupture ? "RUPTURA DETECTADA!" : ev.title)}</h3>
          <p class="event-popup-effect">${escapeHtml(evRes.isRupture ? "Preparando salto dimensional para um novo Universo..." : ev.effect)}</p>
          ${extraActionHtml && !isSpectatorView ? `<div class="event-popup-actions">${extraActionHtml}</div>` : ""}
          ${
            !isSpectatorView && !onAfterReveal
              ? `<div class="event-popup-actions"><button type="button" id="btnEventPopupContinue" class="btn-primary btn-sm">Continuar</button></div>`
              : ""
          }
          <div class="event-popup-dismiss-hint">${
            onAfterReveal
              ? "Iniciando transição de universo..."
              : isSpectatorView
                ? "Fechando automaticamente..."
                : "Clique em Continuar ou fora da janela para encerrar o turno"
          }</div>
        </div>
      </div>
    `;

    let autoCloseTimer = null;
    let rollInterval = null;
    let rollTimeout = null;
    let revealDone = !animateDice;

    const cleanupTimers = () => {
      if (autoCloseTimer) { clearTimeout(autoCloseTimer); autoCloseTimer = null; }
      if (rollInterval) { clearInterval(rollInterval); rollInterval = null; }
      if (rollTimeout) { clearTimeout(rollTimeout); rollTimeout = null; }
    };

    const dismiss = () => {
      if (!revealDone) return;
      cleanupTimers();
      app.dismissedEventPopupSeq = evRes.seq;
      ov.classList.add("closing");
      setTimeout(() => ov.remove(), 180);
      if (
        !isSpectatorView &&
        !onAfterReveal &&
        app.table &&
        ((app.table.pendingRupturePrompt && app.table.pendingRupturePrompt.status === "rolled") ||
          (app.table.lastEventResult && !app.table.lastEventResult.applied && !app.table.lastEventResult.isRupture))
      ) {
        const promptPid = app.table.pendingRupturePrompt?.playerId || app.table.lastEventResult?.rolledById;
        const promptP = promptPid ? app.room.players.find((p) => p.id === promptPid) : null;
        if (isMyRoll || (promptP && canControlPlayer(promptP)) || app.room.hostId === app.youId) {
          sendCommand("table.dismissRupturePrompt", {});
        }
      }
    };

    const startPostRevealTimers = () => {
      if (onAfterReveal) {
        autoCloseTimer = setTimeout(() => {
          cleanupTimers();
          ov.remove();
          onAfterReveal();
        }, 1250);
      } else if (isSpectatorView) {
        const btnXHide = ov.querySelector("#btnCloseEventPopupX");
        if (btnXHide && app.tvMode) btnXHide.classList.add("hidden");
        autoCloseTimer = setTimeout(dismiss, 4500);
      }
    };

    if (animateDice) {
      try { sound.playDice(); } catch {}
      const d1El = ov.querySelector("#evPopupDie1");
      const d2El = ov.querySelector("#evPopupDie2");
      const sumEl = ov.querySelector("#evPopupSum");
      const diceRow = ov.querySelector(".event-popup-dice-row");
      const revealBody = ov.querySelector("#evPopupRevealBody");
      rollInterval = setInterval(() => {
        const r1 = Math.floor(Math.random() * 6) + 1;
        const r2 = Math.floor(Math.random() * 6) + 1;
        if (d1El) d1El.textContent = String(r1);
        if (d2El) d2El.textContent = String(r2);
        if (sumEl) sumEl.textContent = String(r1 + r2);
      }, 65);
      rollTimeout = setTimeout(() => {
        if (rollInterval) { clearInterval(rollInterval); rollInterval = null; }
        if (d1El) d1El.textContent = String(evRes.d1);
        if (d2El) d2El.textContent = String(evRes.d2);
        if (sumEl) sumEl.textContent = String(evRes.sum);
        if (diceRow) diceRow.classList.remove("rolling");
        ov.classList.remove("is-rolling");
        if (revealBody) revealBody.classList.remove("is-hidden");
        revealDone = true;
        startPostRevealTimers();
      }, 900);
    } else {
      startPostRevealTimers();
    }

    ov.addEventListener("click", (e) => {
      if (e.target === ov) dismiss();
    });
    const btnX = ov.querySelector("#btnCloseEventPopupX");
    if (btnX) btnX.addEventListener("click", dismiss);
    const btnCont = ov.querySelector("#btnEventPopupContinue");
    if (btnCont) btnCont.addEventListener("click", dismiss);

    const btnInf = ov.querySelector("#btnPopupInfectSelf");
    if (btnInf) {
      btnInf.addEventListener("click", async () => {
        await sendCommand("table.applyEventEffect", { effectType: "infectSelf" });
        dismiss();
      });
    }
    const btnMet = ov.querySelector("#btnPopupMeteorDelta");
    if (btnMet) {
      btnMet.addEventListener("click", async () => {
        await sendCommand("table.applyEventEffect", { effectType: "meteorDelta", delta: ev.meteorDelta });
        dismiss();
      });
    }

    document.body.appendChild(ov);
  }

  function closeFinalIncursionOverlay() {
    const ov = document.getElementById("finalIncursionOverlay");
    if (ov) ov.remove();
  }

  function renderFinalIncursionStage(fp) {
    if (!fp || !app.room) {
      if (!app.incursionAnimating) closeFinalIncursionOverlay();
      return;
    }
    if (fp.status === "rolled" && !app.incursionAnimating) {
      // Se já foi dispensado localmente OU se é um colapso cuja animação já rodou, fecha o overlay para não bloquear o modal de Novo Universo!
      const collapseAlreadySeen = fp.collapsed && (fp.rolledSeq || 0) <= (app.lastFinalIncursionRollSeqSeen || 0);
      if (app.dismissedIncursionSeq === fp.seq || collapseAlreadySeen) {
        app.dismissedIncursionSeq = fp.seq;
        closeFinalIncursionOverlay();
        return;
      }
    }

    closeRuptureModal();
    closeEventResultPopup();

    let ov = document.getElementById("finalIncursionOverlay");
    const isNewOverlay = !ov;
    if (!ov) {
      ov = document.createElement("div");
      ov.id = "finalIncursionOverlay";
      ov.className = "final-incursion-overlay";
      const facesHtml = CUBE_FACES.map(
        (f) => `<div class="cube-face ${f.cls}">${buildDieFaceSvg(f.val, true)}</div>`
      ).join("");
      ov.innerHTML = `
        <div class="final-incursion-card">
          <span class="incursion-kicker">⚠️ CASA 79 · INCURSÃO FINAL</span>
          <h2 class="incursion-title" id="incursionTitleText">Incursão final detectada, o destino está em suas mãos!</h2>
          <p class="incursion-sub" id="incursionSubText"></p>
          <div class="incursion-die-stage">
            <div class="scene-3d scene-incursion-xl event-die">
              <div class="cube-3d" id="incursionStageCube">${facesHtml}</div>
            </div>
          </div>
          <div id="incursionActionArea" class="incursion-action-area"></div>
        </div>
      `;
      document.body.appendChild(ov);
      // Usa SEMPRE o estado atual da mesa (antes usava o estado antigo "awaiting_roll" e o clique fora nunca funcionava)
      ov.addEventListener("click", (e) => {
        const isConfirmBtn = Boolean(e.target.closest("#btnConfirmIncursionSafe"));
        if (e.target !== ov && !isConfirmBtn) return;
        const cur = app.table && app.table.finalIncursionPrompt;
        if (!cur || cur.status !== "rolled" || app.incursionAnimating) return;
        dismissFinalIncursionLocal(cur.seq);
        if (cur.collapsed && app.table?.lastUniverseTransition && !app.table.lastUniverseTransition.allConfirmed) {
          openUniverseTransitionModal(app.table.lastUniverseTransition);
        }
      });
    }

    const rollerP = app.room.players.find((p) => p.id === fp.playerId);
    const canRoll = Boolean((rollerP && canControlPlayer(rollerP)) || app.isHost);
    const subEl = ov.querySelector("#incursionSubText");
    const actionEl = ov.querySelector("#incursionActionArea");
    const cubeEl = ov.querySelector("#incursionStageCube");

    if (subEl) {
      subEl.innerHTML = `<strong>${escapeHtml(fp.playerName)}</strong> chegou à Casa 79! Todos acompanham o destino no 1 Dado:<br/><span class="inc-rule-safe">1 a 3: Seguro (Nada acontece)</span> · <span class="inc-rule-danger">4 a 6: COLAPSO (-20 casas + Novo Universo)!</span>`;
    }

    if (fp.status === "awaiting_roll") {
      if (isNewOverlay && cubeEl) {
        cubeEl.style.transform = "rotateX(-22deg) rotateY(32deg)";
      }
      if (actionEl) {
        actionEl.innerHTML = canRoll
          ? `<button type="button" id="btnRollFinalIncursion" class="btn-primary btn-lg incursion-roll-btn">🎲 Rolar Dado da Incursão Final (1 Dado)</button>`
          : `<div class="incursion-live-watch">👀 Acompanhando <strong>${escapeHtml(fp.playerName)}</strong> rolar o dado decisivo ao vivo...</div>`;
        const btn = actionEl.querySelector("#btnRollFinalIncursion");
        if (btn) {
          btn.addEventListener("click", () => {
            btn.disabled = true;
            sendCommand("table.rollFinalIncursion", {});
          });
        }
      }
      return;
    }

    // Status === "rolled": anima o giro épico do dado para TODOS na sala!
    if (fp.rolledSeq && fp.rolledSeq > (app.lastFinalIncursionRollSeqSeen || 0)) {
      app.lastFinalIncursionRollSeqSeen = fp.rolledSeq;
      app.incursionAnimating = true;

      // Reserva o transitionSeq para encadear o Hexágono só DEPOIS que o dado 1 Dado parar!
      const uTrans = app.table?.lastUniverseTransition;
      if (fp.collapsed && uTrans && fp.transitionSeq === uTrans.seq) {
        app.lastUniverseTransitionSeqSeen = uTrans.seq;
      }

      if (actionEl) {
        actionEl.innerHTML = `<div class="incursion-live-watch">🎲 Rolando o dado do destino...</div>`;
      }

      if (cubeEl && fp.rotation) {
        cubeEl.style.transition = "none";
        cubeEl.style.transform = `rotateX(${fp.rotation.x - 760}deg) rotateY(${fp.rotation.y - 900}deg)`;
        void cubeEl.offsetWidth;
        cubeEl.style.transition = "transform 1.55s cubic-bezier(0.14, 0.86, 0.24, 1)";
        cubeEl.style.transform = `rotateX(${fp.rotation.x}deg) rotateY(${fp.rotation.y}deg)`;
      }

      setTimeout(() => {
        const currentOv = document.getElementById("finalIncursionOverlay");
        const curAction = currentOv && currentOv.querySelector("#incursionActionArea");
        if (fp.collapsed) {
          if (currentOv) currentOv.classList.add("collapse-hit");
          if (curAction) {
            curAction.innerHTML = `<div class="incursion-verdict collapse">💥 TIROU ${fp.rollValue} (4+) — COLAPSO DIMENSIONAL ATIVADO!</div>`;
          }
          setTimeout(() => {
            app.incursionAnimating = false;
            app.dismissedIncursionSeq = fp.seq;
            closeFinalIncursionOverlay();
            if (app.table && app.table.lastUniverseTransition) {
              openUniverseTransitionModal(app.table.lastUniverseTransition);
            }
          }, 1400);
        } else {
          app.incursionAnimating = false;
          if (curAction) {
            curAction.innerHTML = incursionSafeVerdictHtml(fp.rollValue);
          }
        }
      }, 1580);
    } else if (!app.incursionAnimating && actionEl && !fp.collapsed && !actionEl.querySelector("#btnConfirmIncursionSafe")) {
      actionEl.innerHTML = incursionSafeVerdictHtml(fp.rollValue);
    }
  }

  function incursionSafeVerdictHtml(rollValue) {
    return `
      <div class="incursion-verdict safe">🛡️ TIROU ${rollValue} — SOBREVIVEU À INCURSÃO! Nada acontece!</div>
      <button type="button" id="btnConfirmIncursionSafe" class="btn-primary btn-lg incursion-confirm-btn">✅ Confirmar</button>
      <div class="event-popup-dismiss-hint">ou clique fora desta janela</div>
    `;
  }

  function dismissFinalIncursionLocal(seq) {
    // Fecha NA HORA na tela deste jogador (sem esperar resposta do servidor)
    app.dismissedIncursionSeq = seq;
    app.incursionAnimating = false;
    closeFinalIncursionOverlay();
  }

  let orionChoiceListenersBound = false;
  function syncOrionEventChoiceModal() {
    const modal = document.getElementById("orionEventChoiceModal");
    if (!modal || !app.table || !app.room) return;

    if (!orionChoiceListenersBound) {
      orionChoiceListenersBound = true;
      const btnYes = document.getElementById("btnOrionChoiceYes");
      const btnNo = document.getElementById("btnOrionChoiceNo");
      if (btnYes) {
        btnYes.addEventListener("click", async () => {
          btnYes.disabled = true;
          if (btnNo) btnNo.disabled = true;
          try {
            await sendCommand("table.orionEventDecision", { activate: true });
          } finally {
            btnYes.disabled = false;
            if (btnNo) btnNo.disabled = false;
          }
        });
      }
      if (btnNo) {
        btnNo.addEventListener("click", async () => {
          btnNo.disabled = true;
          if (btnYes) btnYes.disabled = true;
          try {
            await sendCommand("table.orionEventDecision", { activate: false });
          } finally {
            btnNo.disabled = false;
            if (btnYes) btnYes.disabled = false;
          }
        });
      }
    }

    const choice = app.table.pendingOrionEventChoice;
    if (!choice || app.tvMode || app.spectatorMode) {
      modal.classList.add("hidden");
      return;
    }

    const targetP = app.room.players.find((p) => p.id === choice.playerId);
    const isMyOrion = Boolean(targetP && canControlPlayer(targetP));
    if (!isMyOrion) {
      modal.classList.add("hidden");
      return;
    }

    const titleEl = document.getElementById("orionChoiceTitle");
    const subEl = document.getElementById("orionChoiceSub");
    if (titleEl) titleEl.textContent = `Casa ${choice.tileId} · Evento Nexus`;
    if (subEl) subEl.textContent = "Deseja ativar o evento?";
    modal.classList.remove("hidden");
  }

  let zombieChoiceListenersBound = false;
  function syncZombieDiceChoiceModal() {
    const modal = document.getElementById("zombieDiceChoiceModal");
    if (!modal || !app.table || !app.room) return;

    if (!zombieChoiceListenersBound) {
      zombieChoiceListenersBound = true;
      const btn1 = document.getElementById("btnZombieDie1");
      const btn2 = document.getElementById("btnZombieDie2");
      const pick = async (idx) => {
        const ch = app.table && app.table.pendingZombieDiceChoice;
        if (!ch) return;
        const val = idx === 1 ? ch.d1 : ch.d2;
        if (btn1) btn1.disabled = true;
        if (btn2) btn2.disabled = true;
        try {
          await sendCommand("table.chooseZombieDie", { dieValue: val });
        } finally {
          if (btn1) btn1.disabled = false;
          if (btn2) btn2.disabled = false;
        }
      };
      if (btn1) btn1.addEventListener("click", () => pick(1));
      if (btn2) btn2.addEventListener("click", () => pick(2));
    }

    const choice = app.table.pendingZombieDiceChoice;
    if (!choice || app.tvMode || app.spectatorMode) {
      modal.classList.add("hidden");
      return;
    }

    const targetP = app.room.players.find((p) => p.id === choice.playerId);
    if (!targetP || !canControlPlayer(targetP)) {
      modal.classList.add("hidden");
      return;
    }

    const v1 = document.getElementById("zombieDieVal1");
    const v2 = document.getElementById("zombieDieVal2");
    if (v1) v1.textContent = String(choice.d1);
    if (v2) v2.textContent = String(choice.d2);
    modal.classList.remove("hidden");
  }

  function syncEventTargetPickModal() {
    const modal = document.getElementById("eventTargetPickModal");
    if (!modal || !app.table || !app.room) return;
    const pick = app.table.pendingEventTargetPick;
    if (!pick || app.tvMode || app.spectator || app.spectatorMode) {
      modal.classList.add("hidden");
      return;
    }

    const actor = app.room.players.find((p) => p.id === pick.actorId);
    const canChoose = Boolean((actor && canControlPlayer(actor)) || app.isHost);
    if (!canChoose) {
      modal.classList.add("hidden");
      return;
    }

    const badgeEl = document.getElementById("eventTargetPickBadge");
    const titleEl = document.getElementById("eventTargetPickTitle");
    const promptEl = document.getElementById("eventTargetPickPrompt");
    const listEl = document.getElementById("eventTargetPickList");

    if (badgeEl) badgeEl.textContent = `EVENTO #${pick.sum} · ESCOLHER ALVO`;
    if (titleEl) titleEl.textContent = pick.title || "Escolha um jogador";
    if (promptEl) promptEl.textContent = pick.prompt || "Selecione o jogador afetado:";

    const deltaLabel =
      pick.targetDelta > 0
        ? `+${pick.targetDelta} casas`
        : pick.targetDelta < 0
          ? `${pick.targetDelta} casas`
          : "";

    if (listEl) {
      const candidates = (pick.candidateIds || [])
        .map((id) => app.room.players.find((p) => p.id === id))
        .filter(Boolean);
      listEl.innerHTML = candidates
        .map((p) => {
          const ch = CHARACTERS.find((c) => c.id === p.charId);
          const col = ch ? ch.color : "#38bdf8";
          const avatarSrc = ch && (ch.portrait || ch.avatar) ? (ch.portrait || ch.avatar) : "assets/portraits/portrait_orion.png?v=3";
          return `
            <button type="button" class="event-target-row" data-event-target-id="${p.id}" style="--et-col:${col}">
              <img src="${avatarSrc}" alt="${escapeHtml(p.name)}" class="event-target-avatar" />
              <div class="event-target-meta">
                <strong>${escapeHtml(p.name)}</strong>
                <small>${escapeHtml(ch ? ch.name : "Agente")} · Casa ${p.position || 0}</small>
              </div>
              ${deltaLabel ? `<span class="event-target-delta ${pick.targetDelta < 0 ? "is-neg" : "is-pos"}">${deltaLabel}</span>` : ""}
            </button>
          `;
        })
        .join("");

      listEl.querySelectorAll("[data-event-target-id]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          listEl.querySelectorAll("button").forEach((b) => (b.disabled = true));
          try {
            await sendCommand("table.eventPickTarget", {
              targetPlayerId: btn.getAttribute("data-event-target-id"),
            });
            modal.classList.add("hidden");
          } catch {
            listEl.querySelectorAll("button").forEach((b) => (b.disabled = false));
          }
        });
      });
    }

    modal.classList.remove("hidden");
  }

  function syncCannonRollModal() {
    const modal = document.getElementById("cannonRollModal");
    if (!modal || !app.table || !app.room) return;
    const dieChoice = app.table.pendingCannonDieChoice;
    if (dieChoice) {
      const actor = app.room.players.find((p) => p.id === dieChoice.playerId);
      const isPassive = Boolean(app.tvMode || app.spectator || app.spectatorMode);
      const canAct = !isPassive && Boolean((actor && canControlPlayer(actor)) || app.isHost);
      const titleEl = document.getElementById("cannonRollTitle");
      const subEl = document.getElementById("cannonRollSub");
      const slotsBarEl = document.getElementById("cannonRollSlotsBar");
      const diceStageEl = document.getElementById("cannonRollDiceStage");
      const outcomesEl = document.getElementById("cannonRollOutcomes");
      const actionsEl = document.getElementById("cannonRollActions");

      if (titleEl) titleEl.textContent = `Escolha 1 dado para o Canhão · ${dieChoice.playerName}`;
      if (subEl) subEl.textContent = "Apenas 1 dos dois dados tirados pode ser usado para coletar ou consertar uma peça.";
      if (slotsBarEl) {
        const slots = Array.isArray(app.table.cannonSlots) && app.table.cannonSlots.length === 6
          ? app.table.cannonSlots
          : [1, 2, 3, 4, 5, 6].map((num) => ({ num, status: "missing" }));
        slotsBarEl.innerHTML = slots
          .map((s) => {
            const st = s.status || "missing";
            const stLbl = st === "collected" ? "OK" : st === "destroyed" ? "2×" : st === "repaired" ? "1×" : "Falta";
            return `<div class="cr-slot-pill is-${st}"><strong>${s.num}</strong><small>${stLbl}</small></div>`;
          })
          .join("");
      }
      if (diceStageEl) {
        diceStageEl.innerHTML = `
          <div class="cr-dice-pair">
            <span class="cr-die rolled">${dieChoice.d1}</span>
            <span class="cr-die-sep">ou</span>
            <span class="cr-die rolled">${dieChoice.d2}</span>
          </div>
        `;
      }
      if (outcomesEl) outcomesEl.innerHTML = "";
      if (actionsEl) {
        if (canAct) {
          actionsEl.innerHTML = (dieChoice.options || [])
            .map(
              (o) => `<button type="button" class="btn-primary cannon-roll-btn" data-pick-cannon-die="${o.die}">Dado [${o.die}] · ${escapeHtml(o.actionLabel)}</button>`
            )
            .join("");
          actionsEl.querySelectorAll("[data-pick-cannon-die]").forEach((btn) => {
            btn.addEventListener("click", async () => {
              const die = Number(btn.getAttribute("data-pick-cannon-die"));
              actionsEl.querySelectorAll("button").forEach((b) => { b.disabled = true; });
              try {
                await sendCommand("table.pickCannonDie", { die });
              } catch {
                actionsEl.querySelectorAll("button").forEach((b) => { b.disabled = false; });
              }
            });
          });
        } else {
          actionsEl.innerHTML = `<span class="cr-wait-note">Aguardando ${escapeHtml(dieChoice.playerName)} escolher qual dado usar no Canhão...</span>`;
        }
      }
      modal.classList.remove("hidden");
      return;
    }

    const cr = app.table.pendingCannonRoll;
    if (!cr) {
      modal.classList.add("hidden");
      return;
    }

    const actor = app.room.players.find((p) => p.id === cr.playerId);
    const isPassive = Boolean(app.tvMode || app.spectator || app.spectatorMode);
    const canAct = !isPassive && Boolean((actor && canControlPlayer(actor)) || app.isHost);

    const titleEl = document.getElementById("cannonRollTitle");
    const subEl = document.getElementById("cannonRollSub");
    const slotsBarEl = document.getElementById("cannonRollSlotsBar");
    const diceStageEl = document.getElementById("cannonRollDiceStage");
    const outcomesEl = document.getElementById("cannonRollOutcomes");
    const actionsEl = document.getElementById("cannonRollActions");

    const crossedStr = Array.isArray(cr.crossedTileIds) && cr.crossedTileIds.length ? cr.crossedTileIds.join(", ") : "?";
    if (titleEl) {
      titleEl.textContent =
        cr.status === "rolled"
          ? `Resultado da Coleta · ${cr.playerName}`
          : `${cr.playerName} passou pela Casa ${crossedStr}`;
    }
    if (subEl) {
      subEl.textContent =
        cr.status === "rolled"
          ? "Peças compatíveis são encaixadas automaticamente de trás pra frente no tabuleiro."
          : "Role 2 dados: cada número compatível com uma peça faltante (1–6) coleta ou conserta no Canhão!";
    }

    const slots =
      Array.isArray(app.table.cannonSlots) && app.table.cannonSlots.length === 6
        ? app.table.cannonSlots
        : [1, 2, 3, 4, 5, 6].map((num) => ({ num, status: "missing" }));

    if (slotsBarEl) {
      slotsBarEl.innerHTML = slots
        .map((s) => {
          const st = s.status || "missing";
          const stLbl =
            st === "collected" ? "OK" : st === "destroyed" ? "2×" : st === "repaired" ? "1×" : "Falta";
          return `<div class="cr-slot-pill is-${st}">
            <strong>${s.num}</strong>
            <small>${stLbl}</small>
          </div>`;
        })
        .join("");
    }

    if (diceStageEl) {
      if (cr.status === "rolled") {
        diceStageEl.innerHTML = `
          <div class="cr-dice-pair">
            <span class="cr-die rolled">${cr.d1}</span>
            <span class="cr-die-sep">e</span>
            <span class="cr-die rolled">${cr.d2}</span>
          </div>
        `;
      } else {
        diceStageEl.innerHTML = `
          <div class="cr-dice-pair">
            <span class="cr-die">?</span>
            <span class="cr-die-sep">e</span>
            <span class="cr-die">?</span>
          </div>
        `;
      }
    }

    if (outcomesEl) {
      if (cr.status === "rolled" && Array.isArray(cr.outcomes) && cr.outcomes.length) {
        outcomesEl.innerHTML = cr.outcomes
          .map((o) => `<div class="cr-outcome-item is-${o.kind || "already"}">${escapeHtml(o.label)}</div>`)
          .join("");
      } else {
        outcomesEl.innerHTML = "";
      }
    }

    if (actionsEl) {
      if (cr.status === "awaiting_roll") {
        actionsEl.innerHTML = canAct
          ? `<button type="button" id="btnDoCannonRoll" class="btn-primary cannon-roll-btn">Rolar 2D6 (Canhão)</button>`
          : `<span class="cr-wait-note">Aguardando ${escapeHtml(cr.playerName)} rolar os dados do Canhão...</span>`;
        const btnRoll = document.getElementById("btnDoCannonRoll");
        if (btnRoll) {
          btnRoll.addEventListener("click", async () => {
            btnRoll.disabled = true;
            try {
              try { sound.playDice(); } catch {}
              await sendCommand("table.rollCannonDice", {});
            } catch {
              btnRoll.disabled = false;
            }
          });
        }
      } else {
        actionsEl.innerHTML = canAct
          ? `<button type="button" id="btnDismissCannonRoll" class="btn-primary cannon-roll-btn">Continuar</button>`
          : `<span class="cr-wait-note">Aguardando ${escapeHtml(cr.playerName)} continuar...</span>`;
        const btnDone = document.getElementById("btnDismissCannonRoll");
        if (btnDone) {
          btnDone.addEventListener("click", async () => {
            btnDone.disabled = true;
            try {
              await sendCommand("table.dismissCannonRoll", {});
            } catch {
              btnDone.disabled = false;
            }
          });
        }
      }
    }

    modal.classList.remove("hidden");
  }

  function syncRuptureModalWithState() {
    if (!app.table || !app.room) return;
    syncOrionEventChoiceModal();
    syncZombieDiceChoiceModal();
    syncEventTargetPickModal();
    const autoCannon = app.table.lastCannonAutoFx;
    if (!autoCannon) {
      app.lastCannonAutoFxSeqSeen = 0;
    } else if (autoCannon.seq > (app.lastCannonAutoFxSeqSeen || 0)) {
      app.lastCannonAutoFxSeqSeen = autoCannon.seq;
      const summary = (autoCannon.outcomes || []).map((o) => o.label).join(" · ");
      if (summary) {
        showQuickCopyToast(`⚙️ ${autoCannon.playerName}: ${summary}`);
      }
    }

    syncCannonRollModal();
    const prompt = app.table.pendingRupturePrompt;
    const evRes = app.table.lastEventResult;
    const uTrans = app.table.lastUniverseTransition;
    const finInc = app.table.finalIncursionPrompt;

    // 0. Casa 79 — Incursão Final: evento épico onde TODOS os jogadores acompanham a rolagem!
    if (finInc) {
      renderFinalIncursionStage(finInc);
      if (finInc.status === "awaiting_roll" || app.incursionAnimating) {
        return;
      }
    } else if (!app.incursionAnimating) {
      closeFinalIncursionOverlay();
    }

    // 1. Ponto de Ruptura (?): abre a tela de eventos SOMENTE para o jogador que caiu lá!
    if (prompt && prompt.status === "awaiting_roll" && prompt.seq > app.lastRupturePromptSeqSeen) {
      app.lastRupturePromptSeqSeen = prompt.seq;
      const promptPlayer = app.room.players.find((p) => p.id === prompt.playerId);
      if (promptPlayer && canControlPlayer(promptPlayer)) {
        closeEventResultPopup();
        openRuptureModal();
      }
    }

    // 2. Quando o jogador rola os dados 2 Dados do Evento Nexus:
    if (evRes && evRes.seq && evRes.seq > app.lastAnimatedEventSeqSeen) {
      app.lastAnimatedEventSeqSeen = evRes.seq;
      const pendingTransition =
        evRes.isRupture && uTrans && uTrans.seq > app.lastUniverseTransitionSeqSeen ? uTrans : null;

      // Fecha a janela de seleção/tabela de quem rolou
      closeRuptureModal();

      if (pendingTransition) {
        // RUPTURA DETECTADA: exibe primeiro a rolagem dos 2D6 para todos (jogadores + espectadores) e em seguida abre o Hexágono de Troca de Universo!
        app.lastUniverseTransitionSeqSeen = pendingTransition.seq;
        closeEventResultPopup();
        showEventResultPopup(evRes, {
          animateDice: true,
          onAfterReveal: () => openUniverseTransitionModal(pendingTransition, { triggerEventResult: evRes }),
        });
        return;
      }

      // Evento comum: exibe a animação de rolagem 2D6 + revelação do evento para TODOS (jogadores, TV e espectadores)!
      if (app.table.eventRollChallenge) {
        closeEventResultPopup();
        showEventResultPopup(evRes, {
          animateDice: true,
          onAfterReveal: () => renderEventRollChallenge(app.table.eventRollChallenge),
        });
      } else {
        showEventResultPopup(evRes, { animateDice: true });
      }
      return;
    }

    if (!evRes) {
      app.lastAnimatedEventSeqSeen = 0;
      app.dismissedEventPopupSeq = 0;
      closeEventResultPopup();
    }

    // 3. Troca de Universo direta (ex: Casa 30 Ponto de Convergência, ou reconexão durante confirmação pendente)
    if (!uTrans) {
      app.lastUniverseTransitionSeqSeen = 0;
      app.musicRevealedTransitionSeq = 0;
      app.hexAnimatedSeq = 0;
      closeUniverseTransitionModal();
    } else if (uTrans.seq > app.lastUniverseTransitionSeqSeen) {
      app.lastUniverseTransitionSeqSeen = uTrans.seq;
      closeRuptureModal();
      closeEventResultPopup();
      openUniverseTransitionModal(uTrans);
      return;
    } else if (
      els.universeTransitionModal &&
      !els.universeTransitionModal.classList.contains("hidden")
    ) {
      // Atualiza em tempo real o contador de confirmações (X/Y) ou fecha se todos já confirmaram (ou na TV assim que todos confirmarem!)
      if (uTrans.requiresConfirmation && uTrans.allConfirmed && (app.tvMode || app.spectator || uTrans.requiresDimensionalQuake === false)) {
        closeUniverseTransitionModal();
      } else if (!app.hexRouletteRunning) {
        renderUniverseConfirmTracker(uTrans);
      }
    }

    if (els.ruptureRouletteModal && !els.ruptureRouletteModal.classList.contains("hidden") && !app.rouletteInterval) {
      // Se o prompt já foi resolvido/cancelado, garante que não fique preso
      if (!prompt || prompt.status !== "awaiting_roll") {
        closeRuptureModal();
      } else {
        renderRuptureModalContent(false);
      }
    }

    // 4. Painel interativo de "Role o dado" para eventos especiais
    if (!app.rouletteInterval) {
      renderEventRollChallenge(app.table.eventRollChallenge);
    }
  }

  let tvChallengeAutoTimer = null;
  function renderEventRollChallenge(ch) {
    let ov = document.getElementById("eventRollChallengeOverlay");
    const isPassiveViewer = Boolean(app.tvMode || app.spectator);
    if (!ch || !app.room || (isPassiveViewer && ch.seq && app.dismissedChallengeSeq === ch.seq)) {
      if (tvChallengeAutoTimer) { clearTimeout(tvChallengeAutoTimer); tvChallengeAutoTimer = null; }
      if (ov) ov.remove();
      return;
    }
    // Se o modal da roleta ainda estiver aberto após terminar de girar, fecha para dar palco ao desafio de rolagem
    closeRuptureModal();

    if (!ov) {
      ov = document.createElement("div");
      ov.id = "eventRollChallengeOverlay";
      ov.className = "event-challenge-overlay";
      document.body.appendChild(ov);
    }

    const rollBtnLabel = ch.diceCount === 2 ? "🎲 Rolar 2 Dados (Evento)" : "🎲 Rolar Dado (Evento)";
    const initiator = app.room.players.find((p) => p.id === ch.initiatorId);
    const canPick = Boolean(ch.needsPick && (canControlPlayer(initiator) || app.isHost));

    let bodyHtml = "";
    if (ch.needsPick) {
      const candidates = app.room.players.filter((p) => p.charId && p.id !== ch.initiatorId);
      if (canPick) {
        bodyHtml = `
          <div class="ec-prompt-title">Escolha qual jogador vai rolar o dado com você:</div>
          <div class="ec-pick-grid">
            ${candidates
              .map((p) => {
                const pch = CHARACTERS.find((c) => c.id === p.charId);
                return `<button type="button" class="ec-pick-btn" data-pick-pid="${p.id}" style="--ec-col:${pch ? pch.color : "#38bdf8"}">
                  <strong>${escapeHtml(p.name)}</strong>
                  <small>${escapeHtml(pch ? pch.name : "")} · Casa ${p.position || 0}</small>
                </button>`;
              })
              .join("")}
          </div>
        `;
      } else {
        bodyHtml = `<div class="ec-waiting">⏳ Aguardando <strong>${escapeHtml(ch.initiatorName)}</strong> escolher um jogador...</div>`;
      }
    } else {
      const rollsMap = ch.rolls || {};
      const rolledEntries = ch.targetIds
        .map((id) => ({ id, r: rollsMap[id] }))
        .filter((x) => Boolean(x.r));
      const allDone = ch.targetIds.length > 0 && rolledEntries.length === ch.targetIds.length;
      const minVal = allDone ? Math.min(...rolledEntries.map((x) => x.r.sum)) : null;
      const maxVal = allDone ? Math.max(...rolledEntries.map((x) => x.r.sum)) : null;

      const cardsHtml = ch.targetIds
        .map((pid) => {
          const pl = app.room.players.find((p) => p.id === pid);
          if (!pl) return "";
          const pch = CHARACTERS.find((c) => c.id === pl.charId);
          const col = pch ? pch.color : "#38bdf8";
          const roll = rollsMap[pid];
          const canRollThis = !roll && (canControlPlayer(pl) || app.isHost);
          let tag = "";
          if (roll && allDone) {
            if ((ch.summaryRule === "lowest" || ch.summaryRule === "lowest_highest") && roll.sum === minVal) {
              tag = `<span class="ec-badge danger">MENOR</span>`;
            } else if (ch.summaryRule === "lowest_highest" && roll.sum === maxVal && maxVal !== minVal) {
              tag = `<span class="ec-badge good">MAIOR</span>`;
            } else if (ch.summaryRule === "odd" && roll.sum % 2 === 1) {
              tag = `<span class="ec-badge danger">ÍMPAR (-1)</span>`;
            } else if (ch.summaryRule === "low_high") {
              tag = roll.sum <= 3 ? `<span class="ec-badge danger">VOLTE 1</span>` : `<span class="ec-badge good">AVANCE 1</span>`;
            } else if (ch.summaryRule === "six_bonus") {
              tag = roll.sum === 6 ? `<span class="ec-badge good">PEÇA MAIS PRÓXIMA!</span>` : `<span class="ec-badge">SEM BÔNUS</span>`;
            } else if (ch.summaryRule === "retreat_val") {
              tag = `<span class="ec-badge danger">VOLTE ${roll.sum}</span>`;
            } else if (ch.summaryRule === "double_val") {
              tag = `<span class="ec-badge good">AVANCE ${roll.sum * 2}</span>`;
            } else if (ch.summaryRule === "extra_move") {
              tag = `<span class="ec-badge good">AVANCE ${roll.sum}</span>`;
            } else if (ch.summaryRule === "shared_winds" && roll.values.length >= 2) {
              tag = `<span class="ec-badge good">DADOS: ${roll.values[0]} E ${roll.values[1]}</span>`;
            } else if (ch.summaryRule === "balance" && roll.values.length >= 2) {
              tag = `<span class="ec-badge good">INDIQUE: +${roll.values[0]} / -${roll.values[1]} (OU INVERSO)</span>`;
            } else if (ch.summaryRule === "venus_awakening") {
              const vGain = roll.sum <= 3 ? 3 : roll.sum + 2;
              tag = `<span class="ec-badge good">+${vGain} CASAS P/ ${escapeHtml((ch.venusCasterName || "VENUS").toUpperCase())}</span>`;
            }
          }
          const diceDisplay = roll
            ? roll.values.map((v) => `<span class="ec-die rolled">${v}</span>`).join("")
            : `<span class="ec-die">?</span>`;
          return `
            <div class="ec-player-card ${roll ? "done" : "pending"}" style="--ec-col:${col}">
              <strong class="ec-player-name">${escapeHtml(pl.name)}</strong>
              <div class="ec-dice-pair">${diceDisplay}</div>
              ${tag}
              ${
                canRollThis
                  ? `<button type="button" class="btn-primary ec-roll-btn" data-roll-pid="${pl.id}">${rollBtnLabel}</button>`
                  : !roll
                    ? `<span class="ec-wait-lbl">aguardando...</span>`
                    : ""
              }
            </div>
          `;
        })
        .join("");

      const myPending = ch.targetIds.find((pid) => {
        if (rollsMap[pid]) return false;
        const pl = app.room.players.find((p) => p.id === pid);
        return Boolean(pl && canControlPlayer(pl));
      });

      const headerCallout = myPending
        ? `<div class="ec-callout">${ch.diceCount === 2 ? "🎲 ROLE OS DADOS!" : "🎲 ROLE O DADO!"}</div>`
        : allDone
          ? `<div class="ec-callout done">✅ TODOS ROLARAM!</div>`
          : `<div class="ec-callout waiting">⏳ AGUARDANDO ROLAGENS...</div>`;

      bodyHtml = `
        ${headerCallout}
        <div class="ec-players-grid">${cardsHtml}</div>
        <div class="ec-footer">
          ${
            !isPassiveViewer && (allDone || app.isHost || canControlPlayer(initiator))
              ? `<button type="button" class="btn-primary ec-close-btn" id="btnCloseEventChallenge">${
                  allDone ? "Concluir · Voltar ao Tabuleiro" : "Fechar Painel"
                }</button>`
              : isPassiveViewer && allDone
                ? `<span class="ec-wait-lbl">Fechando em 5s...</span>`
                : ""
          }
        </div>
      `;
    }

    const ecHeaderLabel =
      ch.kind === "venus_awakening"
        ? `⚡ ${escapeHtml(ch.title.toUpperCase())}`
        : `⚡ EVENTO NEXUS #${ch.sum} · ${escapeHtml(ch.title.toUpperCase())}`;

    ov.innerHTML = `
      <div class="event-challenge-box">
        <span class="ec-kicker">${ecHeaderLabel}</span>
        <p class="ec-effect">${escapeHtml(ch.effect)}</p>
        ${bodyHtml}
      </div>
    `;

    ov.querySelectorAll("[data-pick-pid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        sendCommand("table.eventChallengePickTarget", { targetPlayerId: btn.getAttribute("data-pick-pid") });
      });
    });
    ov.querySelectorAll("[data-roll-pid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        btn.disabled = true;
        sendCommand("table.eventChallengeRoll", { asPlayerId: btn.getAttribute("data-roll-pid") });
      });
    });
    const closeBtn = ov.querySelector("#btnCloseEventChallenge");
    if (closeBtn) {
      closeBtn.addEventListener("click", () => {
        sendCommand("table.eventChallengeClose", {});
      });
    }
    if (isPassiveViewer && !ch.needsPick && Array.isArray(ch.targetIds) && ch.targetIds.length > 0 && ch.rolls && ch.targetIds.every((id) => Boolean(ch.rolls[id]))) {
      if (!tvChallengeAutoTimer) {
        const curSeq = ch.seq || 0;
        tvChallengeAutoTimer = setTimeout(() => {
          tvChallengeAutoTimer = null;
          if (curSeq) app.dismissedChallengeSeq = curSeq;
          const el = document.getElementById("eventRollChallengeOverlay");
          if (el) el.remove();
        }, 5000);
      }
    } else if (tvChallengeAutoTimer) {
      clearTimeout(tvChallengeAutoTimer);
      tvChallengeAutoTimer = null;
    }
  }

  function playRuptureRouletteAnimation(finalSum, diceRot, pendingTransition = null) {
    if (!els.ruptureEventsGrid) return;
    renderRuptureModalContent(true);

    // Força um giro inicial nos dados 3D do modal e depois anima para o ângulo final sorteado
    if (els.modalEventDie1 && els.modalEventDie2) {
      const c1 = els.modalEventDie1.querySelector(".cube-3d");
      const c2 = els.modalEventDie2.querySelector(".cube-3d");
      if (c1 && c2) {
        c1.style.transition = "none";
        c2.style.transition = "none";
        c1.style.transform = "rotateX(-720deg) rotateY(-540deg)";
        c2.style.transform = "rotateX(-540deg) rotateY(-720deg)";
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            c1.style.transition = "transform 1.15s cubic-bezier(0.18, 0.89, 0.32, 1.18)";
            c2.style.transition = "transform 1.15s cubic-bezier(0.18, 0.89, 0.32, 1.18)";
            if (diceRot) {
              apply3dCubeRotation(els.modalEventDie1, diceRot.d1);
              apply3dCubeRotation(els.modalEventDie2, diceRot.d2);
            }
          });
        });
      }
    }

    clearInterval(app.rouletteInterval);
    let step = 0;
    const totalSteps = 16;
    app.rouletteInterval = setInterval(() => {
      step++;
      const currentHighlight = step >= totalSteps ? finalSum : ((step % 11) + 2);
      els.ruptureEventsGrid.querySelectorAll(".rupture-grid-cell").forEach((cell) => {
        const s = Number(cell.dataset.sum);
        cell.classList.toggle("roulette-cursor", step < totalSteps && s === currentHighlight);
        cell.classList.toggle("roulette-winner", step >= totalSteps && s === finalSum);
      });

      if (step >= totalSteps) {
        clearInterval(app.rouletteInterval);
        app.rouletteInterval = null;
        renderRuptureModalContent(false);

        if (pendingTransition) {
          setTimeout(() => {
            openUniverseTransitionModal(pendingTransition);
          }, 950);
        } else if (app.table && app.table.eventRollChallenge) {
          setTimeout(() => {
            if (app.table && app.table.eventRollChallenge) {
              renderEventRollChallenge(app.table.eventRollChallenge);
            }
          }, 950);
        }
      }
    }, 75);
  }

  function clearHexRouletteTimers() {
    if (Array.isArray(app.hexRouletteTimers)) {
      app.hexRouletteTimers.forEach((id) => clearTimeout(id));
    }
    app.hexRouletteTimers = [];
    app.hexRouletteRunning = false;
  }

  function renderUniverseConfirmTracker(trans) {
    if (!els.universeConfirmSection || !els.universeManualFooter) return;
    if (!trans || !trans.requiresConfirmation || trans.allConfirmed) {
      els.universeConfirmSection.classList.add("hidden");
      els.universeManualFooter.classList.remove("hidden");
      return;
    }

    els.universeManualFooter.classList.add("hidden");
    els.universeConfirmSection.classList.remove("hidden");

    const allPlayers = (app.room?.players || []).filter((p) => p.hasChosenChar);
    const activeList = allPlayers.length ? allPlayers : app.room?.players || [];
    const confirmedSet = new Set(trans.confirmedPlayerIds || []);
    const confirmedCount = activeList.filter((p) => confirmedSet.has(p.id)).length;
    const totalCount = activeList.length;

    if (els.universeConfirmCounter) {
      const actionSuffix =
        trans.requiresDimensionalQuake !== false
          ? ` · Ao confirmar todos, o Abalo Dimensional (${trans.quakeSteps || -10} casas) inicia!`
          : ` · Ao confirmar todos, a partida prossegue!`;
      els.universeConfirmCounter.textContent = app.tvMode || app.spectator
        ? `📺 Aguardando jogadores confirmarem no celular: ${confirmedCount} / ${totalCount}${actionSuffix}`
        : `Confirmados: ${confirmedCount} / ${totalCount}${actionSuffix}`;
    }

    if (els.universeConfirmPlayersList) {
      els.universeConfirmPlayersList.innerHTML = activeList
        .map((p) => {
          const done = confirmedSet.has(p.id);
          return `<span class="u-confirm-chip ${done ? "done" : "pending"}">
            <span class="u-confirm-ico">${done ? "✓" : "⏳"}</span>
            <span>${escapeHtml(p.name)}</span>
          </span>`;
        })
        .join("");
    }

    if (app.tvMode || app.spectator) {
      if (els.btnConfirmUniverseRules) els.btnConfirmUniverseRules.classList.add("hidden");
      if (els.btnForceConfirmAll) els.btnForceConfirmAll.classList.add("hidden");
      return;
    }

    const myControlled = activeList.filter((p) => canControlPlayer(p));
    const iHaveConfirmed =
      myControlled.length > 0 && myControlled.every((p) => confirmedSet.has(p.id));

    if (els.btnConfirmUniverseRules) {
      els.btnConfirmUniverseRules.classList.remove("hidden");
      els.btnConfirmUniverseRules.disabled = iHaveConfirmed;
      els.btnConfirmUniverseRules.classList.toggle("is-confirmed", iHaveConfirmed);
      els.btnConfirmUniverseRules.textContent = iHaveConfirmed
        ? `✓ Confirmado! Aguardando jogadores (${confirmedCount}/${totalCount})...`
        : `✅ Confirmar Regras (${confirmedCount}/${totalCount})`;
    }

    if (els.btnForceConfirmAll) {
      els.btnForceConfirmAll.classList.toggle("hidden", !(app.isHost && confirmedCount < totalCount));
    }
  }

  function playHexagonUniverseRoulette(trans, opts, onFinished) {
    if (!els.hexRouletteStage || !els.universeRulesDialog) {
      onFinished();
      return;
    }
    clearHexRouletteTimers();
    app.hexRouletteRunning = true;

    els.universeRulesDialog.classList.add("hidden");
    els.hexRouletteStage.classList.remove("hidden");
    if (els.hexRouletteWrap) els.hexRouletteWrap.classList.remove("hex-winner-locked");

    const evRes = opts && opts.triggerEventResult;
    const sourceUpper = String(trans.triggerSource || "RUPTURA DETECTADA").toUpperCase();
    if (els.hexRouletteKicker) {
      els.hexRouletteKicker.textContent = evRes
        ? `⚡ RUPTURA DETECTADA! · 2 Dados = ${evRes.d1} + ${evRes.d2} = ${evRes.sum}`
        : `⚡ ${sourceUpper}`;
    }
    if (els.hexRouletteSub) {
      els.hexRouletteSub.textContent = `Sorteando o próximo destino entre os Universos disponíveis na partida...`;
    }
    if (els.hexRouletteStatusTag) {
      els.hexRouletteStatusTag.textContent = "ROLETANDO UNIVERSOS...";
    }

    const rawCandidates = Array.isArray(trans.candidateUniverseIds) && trans.candidateUniverseIds.length
      ? trans.candidateUniverseIds
      : UNIVERSES.filter((u) => u.id !== "o-alerta").map((u) => u.id);

    const uniqueIds = Array.from(new Set([...rawCandidates, trans.toUniverseId]));
    const poolObjs = uniqueIds
      .map((id) => UNIVERSES.find((u) => u.id === id))
      .filter(Boolean);

    if (!poolObjs.length) {
      app.hexRouletteRunning = false;
      onFinished();
      return;
    }

    const winnerIdx = Math.max(0, poolObjs.findIndex((u) => u.id === trans.toUniverseId));

    if (els.hexRoulettePoolList) {
      els.hexRoulettePoolList.innerHTML = poolObjs
        .map(
          (u) => `<span class="hex-pool-pill" data-hex-uid="${u.id}" style="--pill-col:${u.color}">
            ${escapeHtml(u.name)}
          </span>`
        )
        .join("");
    }

    // Monta 20 passos com desaceleração progressiva terminando exatamente em winnerIdx!
    const totalCycles = Math.max(18, poolObjs.length * 5);
    const startOffset = (winnerIdx - (totalCycles - 1) % poolObjs.length + poolObjs.length * 10) % poolObjs.length;
    const sequence = [];
    for (let i = 0; i < totalCycles; i++) {
      sequence.push(poolObjs[(startOffset + i) % poolObjs.length]);
    }
    sequence[sequence.length - 1] = poolObjs[winnerIdx];

    let cumulativeMs = 0;
    sequence.forEach((uItem, stepIdx) => {
      const progress = stepIdx / (sequence.length - 1);
      const stepDelay = Math.round(70 + Math.pow(progress, 2.5) * 290);
      cumulativeMs += stepIdx === 0 ? 40 : stepDelay;

      const tId = setTimeout(() => {
        const isLast = stepIdx === sequence.length - 1;
        if (els.hexRouletteStage) {
          els.hexRouletteStage.style.setProperty("--hex-accent", uItem.color || "#00f0ff");
        }
        if (els.hexRouletteIcon) {
          els.hexRouletteIcon.innerHTML = getUniverseTechIcon(uItem.id);
        }
        if (els.hexRouletteName) {
          els.hexRouletteName.textContent = uItem.name.toUpperCase();
          els.hexRouletteName.classList.remove("hex-tick-pop");
          void els.hexRouletteName.offsetWidth;
          els.hexRouletteName.classList.add("hex-tick-pop");
        }
        if (els.hexRoulettePoolList) {
          els.hexRoulettePoolList.querySelectorAll(".hex-pool-pill").forEach((pill) => {
            const match = pill.getAttribute("data-hex-uid") === uItem.id;
            pill.classList.toggle("active-cursor", match && !isLast);
            pill.classList.toggle("winner-pill", match && isLast);
          });
        }

        if (isLast) {
          if (els.hexRouletteWrap) els.hexRouletteWrap.classList.add("hex-winner-locked");
          if (els.hexRouletteStatusTag) {
            els.hexRouletteStatusTag.textContent = "✨ UNIVERSO SELECIONADO!";
          }
          const revealId = setTimeout(() => {
            app.hexRouletteRunning = false;
            onFinished();
          }, 1150);
          app.hexRouletteTimers.push(revealId);
        }
      }, cumulativeMs);

      app.hexRouletteTimers.push(tId);
    });
  }

  function openUniverseTransitionModal(trans, opts = {}) {
    if (!els.universeTransitionModal || !trans) return;
    const u = UNIVERSES.find((item) => item.id === trans.toUniverseId) || UNIVERSES[0];
    if (!u) return;

    const dialog = els.universeRulesDialog || els.universeTransitionModal.querySelector(".universe-transition-dialog");
    if (dialog) {
      dialog.style.setProperty("--universe-accent", u.color || "#c084fc");
    }

    if (els.universeTransitionKicker) {
      els.universeTransitionKicker.textContent = trans.universeChanged
        ? `🌌 ${trans.triggerSource || "RUPTURA DETECTADA"} · UNIVERSO ${trans.changeNumber || 1}/2 ATIVADO`
        : `⚡ ${trans.triggerSource || "RUPTURA DETECTADA"}`;
    }
    if (els.universeTransitionTitle) {
      els.universeTransitionTitle.textContent = trans.universeChanged
        ? u.name.toUpperCase()
        : `O destino de vocês permanece o mesmo. O desafio continua em ${u.name}`;
      els.universeTransitionTitle.style.color = u.color || "#ffffff";
      els.universeTransitionTitle.style.fontSize = trans.universeChanged ? "" : "clamp(1.15rem, 2.5vw, 1.45rem)";
    }
    if (els.universeTransitionSubtitle) {
      els.universeTransitionSubtitle.textContent = "";
    }

    if (els.universeQuakeBanner) {
      const showQuake = trans.requiresDimensionalQuake !== false;
      els.universeQuakeBanner.classList.toggle("hidden", !showQuake);
      if (showQuake) {
        const stepsAbs = Math.abs(trans.quakeSteps || -10);
        els.universeQuakeBanner.innerHTML = trans.quakeApplied
          ? `
            <strong>💥 ABALO DIMENSIONAL (-${stepsAbs} CASAS):</strong>
            <span>Todos os agentes voltaram <strong>${stepsAbs} casas</strong>!</span>
          `
          : `
            <strong>💥 ABALO DIMENSIONAL (-${stepsAbs} CASAS):</strong>
            <span>Assim que <strong>todos os jogadores clicarem em Confirmar</strong> abaixo, a animação do Abalo Dimensional acontecerá e todos voltarão <strong>${stepsAbs} casas</strong> automaticamente!</span>
          `;
      }
    }

    if (els.universeTransitionRulesBox) {
      els.universeTransitionRulesBox.innerHTML = `
        <div class="u-info-block u-summary-card" style="border-left:4px solid ${u.color}">
          <div class="u-summary-row">
            <span class="u-summary-label">UNIVERSO</span>
            <strong class="u-summary-val" style="color:${u.color}">${escapeHtml(u.name)}</strong>
          </div>
          <div class="u-summary-row">
            <span class="u-summary-label">MISSÃO</span>
            <span class="u-summary-val">${escapeHtml(u.mission || u.description || "")}</span>
          </div>
          <div class="u-summary-row">
            <span class="u-summary-label">OBJETIVO</span>
            <strong class="u-summary-val">${escapeHtml(u.shortObjective || u.objective || "")}</strong>
          </div>
        </div>
      `;
    }

    renderUniverseConfirmTracker(trans);
    if (!trans.requiresConfirmation) {
      if (els.btnApplyDimensionalQuake) els.btnApplyDimensionalQuake.classList.add("hidden");
      if (els.quakeWaitingNotice) els.quakeWaitingNotice.classList.add("hidden");
      if (els.btnCloseUniverseTransition) {
        els.btnCloseUniverseTransition.classList.toggle("hidden", Boolean(app.tvMode));
        els.btnCloseUniverseTransition.textContent = "Entendido · Continuar Partida";
      }
      if (app.tvMode) {
        setTimeout(closeUniverseTransitionModal, 5000);
      }
    }

    els.universeTransitionModal.classList.remove("hidden");

    const shouldPlayHex = Boolean(
      trans.showHexRoulette &&
      !opts.skipHexRoulette &&
      !trans.allConfirmed &&
      app.hexAnimatedSeq !== trans.seq
    );

    if (shouldPlayHex) {
      app.hexAnimatedSeq = trans.seq;
      playHexagonUniverseRoulette(trans, opts, () => {
        app.musicRevealedTransitionSeq = Math.max(app.musicRevealedTransitionSeq || 0, trans.seq || 0);
        updateMusic();
        if (els.hexRouletteStage) els.hexRouletteStage.classList.add("hidden");
        if (els.universeRulesDialog) els.universeRulesDialog.classList.remove("hidden");
        if (app.table && app.table.lastUniverseTransition) {
          renderUniverseConfirmTracker(app.table.lastUniverseTransition);
        }
      });
    } else {
      clearHexRouletteTimers();
      app.musicRevealedTransitionSeq = Math.max(app.musicRevealedTransitionSeq || 0, trans.seq || 0);
      updateMusic();
      if (els.hexRouletteStage) els.hexRouletteStage.classList.add("hidden");
      if (els.universeRulesDialog) els.universeRulesDialog.classList.remove("hidden");
    }
  }

  function closeUniverseTransitionModal() {
    clearHexRouletteTimers();
    if (els.universeTransitionModal) {
      els.universeTransitionModal.classList.add("hidden");
    }
  }

  /* ==========================================================================
     CÂMARA UNIVERSAL (DETALHES COMPLETOS & ESTATÍSTICAS)
     ========================================================================== */
  let ucSelectedUniverseId = "ablon-13";
  let ucStatsCache = {};

  async function fetchUniverseStats() {
    try {
      const res = await fetch("/api/universe-stats", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data && data.stats && typeof data.stats === "object") {
          ucStatsCache = data.stats;
        }
      }
    } catch {}
  }

  function renderUniverseChamberDetail(uId) {
    const detail = document.getElementById("ucUniverseDetail");
    if (!detail) return;
    const u = UNIVERSES.find((item) => item.id === uId) || UNIVERSES[0];
    if (!u) return;
    ucSelectedUniverseId = u.id;

    const theme = THEMES[u.themeId] || THEMES[u.id] || null;
    const bgImg = theme && theme.bgImage ? theme.bgImage : "";
    const appearances = Number(ucStatsCache[u.id]) || 0;
    const modsHtml = (u.modulators || []).map((m) => `<li>${escapeHtml(m)}</li>`).join("");
    const meteorRows = Array.isArray(u.meteorDestructionTable) && u.meteorDestructionTable.length
      ? `
        <div class="uc-section">
          <h4>TABELA DA ZONA DE IMPACTO</h4>
          <div class="uc-table-wrap">
            <table class="uc-meteor-table">
              <thead><tr><th>Rodada</th><th>Casas Destruídas</th><th>Efeito</th></tr></thead>
              <tbody>
                ${u.meteorDestructionTable
                  .map(
                    (r) => `<tr><td>${escapeHtml(r.step)}</td><td>${escapeHtml(r.destroyed)}</td><td>${escapeHtml(r.note || "—")}</td></tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      `
      : "";

    detail.style.setProperty("--uc-col", u.color || "#38bdf8");
    detail.innerHTML = `
      <div class="uc-hero" ${bgImg ? `style="background-image:linear-gradient(180deg, rgba(6,12,24,0.45), rgba(6,12,24,0.96)), url('${bgImg}')"` : ""}>
        <div class="uc-hero-top">
          <span class="uc-uni-icon" style="color:${u.color}">${getUniverseTechIcon(u.id)}</span>
          <div>
            <h3 class="uc-detail-name" style="color:${u.color}">${escapeHtml(u.name.toUpperCase())}</h3>
            <span class="uc-detail-sub">${escapeHtml(u.playersLabel || "")}</span>
          </div>
        </div>
        <div class="uc-stats-strip">
          <div class="uc-stat-pill">
            <span>Jogadores</span>
            <strong>${escapeHtml(u.players || "2 a 8 jogadores")}</strong>
          </div>
          <div class="uc-stat-pill is-highlight">
            <span>Partidas registradas</span>
            <strong>${appearances}</strong>
          </div>
        </div>
      </div>

      <div class="uc-body">
        <div class="uc-section">
          <h4>HISTÓRIA</h4>
          <p>${escapeHtml(u.description || "")}</p>
        </div>
        <div class="uc-section uc-mission-grid">
          <div class="uc-mini-card" style="border-left:3px solid ${u.color}">
            <span>MISSÃO</span>
            <p>${escapeHtml(u.mission || u.description || "")}</p>
          </div>
          <div class="uc-mini-card" style="border-left:3px solid ${u.color}">
            <span>OBJETIVO</span>
            <p>${escapeHtml(u.objective || "")}</p>
          </div>
        </div>
        <div class="uc-section">
          <h4>REGRAS &amp; MODIFICADORES COMPLETOS</h4>
          <ul class="uc-mods-list">${modsHtml}</ul>
        </div>
        ${meteorRows}
      </div>
    `;
  }

  function renderUniverseChamberList() {
    const list = document.getElementById("ucUniverseList");
    if (!list) return;
    list.innerHTML = "";
    UNIVERSES.forEach((u) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `uc-uni-tab ${u.id === ucSelectedUniverseId ? "active" : ""}`;
      btn.style.setProperty("--uc-col", u.color || "#38bdf8");
      const count = Number(ucStatsCache[u.id]) || 0;
      btn.innerHTML = `
        <span class="uc-tab-ico">${getUniverseTechIcon(u.id)}</span>
        <span class="uc-tab-meta">
          <strong>${escapeHtml(u.name)}</strong>
          <small>${escapeHtml(u.players || "2 a 8")} · ${count} ${count === 1 ? "partida" : "partidas"}</small>
        </span>
      `;
      btn.addEventListener("click", () => {
        ucSelectedUniverseId = u.id;
        renderUniverseChamberList();
        renderUniverseChamberDetail(u.id);
      });
      list.appendChild(btn);
    });
  }

  async function openUniverseChamberModal(initialUniverseId = null) {
    const modal = document.getElementById("universeChamberModal");
    if (!modal) return;
    if (initialUniverseId && UNIVERSES.some((u) => u.id === initialUniverseId)) {
      ucSelectedUniverseId = initialUniverseId;
    } else if (!UNIVERSES.some((u) => u.id === ucSelectedUniverseId)) {
      ucSelectedUniverseId = UNIVERSES[0]?.id || "o-alerta";
    }
    renderUniverseChamberList();
    renderUniverseChamberDetail(ucSelectedUniverseId);
    modal.classList.remove("hidden");
    await fetchUniverseStats();
    renderUniverseChamberList();
    renderUniverseChamberDetail(ucSelectedUniverseId);
  }

  function closeUniverseChamberModal() {
    const modal = document.getElementById("universeChamberModal");
    if (modal) modal.classList.add("hidden");
  }

  document.getElementById("btnOpenUniverseChamberEntry")?.addEventListener("click", () => openUniverseChamberModal());
  document.getElementById("btnOpenChamberFromTransition")?.addEventListener("click", () => {
    const activeId = app.table?.activeUniverseId || null;
    openUniverseChamberModal(activeId);
  });
  document.getElementById("btnCloseUniverseChamber")?.addEventListener("click", closeUniverseChamberModal);
  document.getElementById("ucBackdrop")?.addEventListener("click", closeUniverseChamberModal);

  function renderRuptureModalContent(isAnimating = false) {
    if (!els.ruptureEventsGrid || !app.table || !app.room) return;
    const t = app.table;
    const prompt = t.pendingRupturePrompt;
    const evRes = t.lastEventResult;
    const awaitingRoll = Boolean(prompt && prompt.status === "awaiting_roll");

    // Se estamos exibindo um evento recém-sorteado (que pode ter trocado o universo em Ruptura Detectada), mostra a tabela do universo onde o dado foi rolado!
    const displayUniverseId = awaitingRoll
      ? prompt.universeId || t.activeUniverseId
      : evRes?.universeId || t.activeUniverseId;
    const u = UNIVERSES.find((item) => item.id === displayUniverseId) || UNIVERSES[0];
    const table = EVENTS_BY_UNIVERSE[u.id] || EVENTS_BY_UNIVERSE["o-alerta"] || {};

    const triggerPlayer = prompt
      ? app.room.players.find((p) => p.id === prompt.playerId)
      : app.room.players[t.activePlayerIndex];
    const canAct = canControlPlayer(triggerPlayer) || app.isHost;

    els.ruptureModalTitle.textContent = prompt
      ? `EVENTO NEXUS · CASA ${prompt.tileId}`
      : `EVENTO NEXUS · ${u.name.toUpperCase()}`;
    els.ruptureModalSub.textContent = awaitingRoll
      ? `${prompt.playerName}: Role 2D6 para sortear o evento`
      : `Trocas de Universo: ${t.universeChangesCount || 0}/2`;

    if (t.eventDiceRotation && !isAnimating) {
      apply3dCubeRotation(els.modalEventDie1, t.eventDiceRotation.d1);
      apply3dCubeRotation(els.modalEventDie2, t.eventDiceRotation.d2);
    }

    const diceStageEl = document.getElementById("ruptureDiceStage");
    if (diceStageEl) diceStageEl.classList.toggle("hidden", Boolean(!isAnimating && !awaitingRoll && evRes));

    // Controles de Rolagem (Etapa 1: Foco total em ROLAR 2D6 / IGNORAR EVENTO)
    let controlsHtml = "";
    if (awaitingRoll) {
      if (canAct) {
        controlsHtml += `<button id="btnModalRoll2 Dados" type="button" class="btn-primary rupture-main-roll-btn">ROLAR 2D6</button>`;
        if (triggerPlayer && triggerPlayer.charId === "orion") {
          controlsHtml += `<button id="btnModalOrionIgnore" type="button" class="btn-secondary rupture-sec-btn">IGNORAR EVENTO</button>`;
        }
        if (triggerPlayer && triggerPlayer.charId === "paradox" && !triggerPlayer.abilityUsed) {
          controlsHtml += `<button id="btnModalParadoxPick" type="button" class="btn-secondary rupture-sec-btn">ESCOLHER 3–11 (PARADOX)</button>`;
        }
      } else if (triggerPlayer) {
        controlsHtml = `<span class="clean-sub-label" style="color:#fde047">Aguardando <strong>${escapeHtml(triggerPlayer.name)}</strong> rolar 2D6...</span>`;
      }
    }
    els.ruptureRollControls.innerHTML = controlsHtml;

    const tblBtn = document.getElementById("btnToggleRuptureTable");
    if (tblBtn) {
      tblBtn.classList.toggle("hidden", Boolean(!isAnimating && !awaitingRoll && evRes));
      if (!tblBtn.dataset.bound) {
        tblBtn.dataset.bound = "1";
        tblBtn.addEventListener("click", () => {
          if (!els.ruptureEventsGrid) return;
          const hiddenNow = els.ruptureEventsGrid.classList.toggle("hidden");
          tblBtn.textContent = hiddenNow ? "Ver Tabela (2–12)" : "Ocultar Tabela";
        });
      }
    }

    const rollBtn = document.getElementById("btnModalRoll2 Dados");
    if (rollBtn) rollBtn.addEventListener("click", () => sendCommand("table.rollEventDice", {}));

    const orionBtn = document.getElementById("btnModalOrionIgnore");
    if (orionBtn) {
      orionBtn.addEventListener("click", async () => {
        await sendCommand("table.dismissRupturePrompt", { reason: "orion_ignore" });
        closeRuptureModal();
      });
    }

    const paradoxBtn = document.getElementById("btnModalParadoxPick");
    if (paradoxBtn && triggerPlayer) {
      paradoxBtn.addEventListener("click", () => {
        closeRuptureModal();
        openUseAbilityModal(triggerPlayer);
      });
    }

    // Grid 2 a 12 (ícone SVG em vez de emoji)
    const winnerSum = !isAnimating && !awaitingRoll && evRes ? evRes.sum : null;
    if (!isAnimating && !awaitingRoll && evRes) {
      els.ruptureEventsGrid.classList.add("hidden");
    }
    const miniDieSvg = `<svg class="holo-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><polygon points="12 2 21 7 21 17 12 22 3 17 3 7"/><polyline points="3 7 12 12 21 7"/><line x1="12" y1="12" x2="12" y2="22"/></svg>`;
    els.ruptureEventsGrid.innerHTML = "";
    for (let sum = 2; sum <= 12; sum++) {
      const ev = table[sum] || { title: `Evento #${sum}`, effect: "" };
      const cell = document.createElement("div");
      cell.dataset.sum = String(sum);
      cell.className = `rupture-grid-cell ${ev.isRupture ? "is-rupture-cell" : ""} ${winnerSum === sum ? "roulette-winner" : ""}`;
      cell.innerHTML = `
        <div class="rupture-cell-head">
          <span class="rupture-cell-num">${miniDieSvg} ${sum}</span>
          <span class="rupture-cell-title">${escapeHtml(ev.title)}</span>
        </div>
        <div class="rupture-cell-desc">${escapeHtml(ev.effect)}</div>
      `;
      els.ruptureEventsGrid.appendChild(cell);
    }

    // Se ainda está aguardando o jogador rolar os dados, não exibe resultado antigo
    if (isAnimating || awaitingRoll || !evRes) {
      els.ruptureResultPanel.classList.add("hidden");
      return;
    }

    const ev = table[evRes.sum] || { title: `Evento #${evRes.sum}`, effect: "" };
    els.ruptureResultPanel.classList.remove("hidden");

    let auxActionBtnHtml = "";
    if (ev.isRupture && app.table.lastUniverseTransition) {
      auxActionBtnHtml = `
        <button id="btnReopenUniverseTransition" type="button" class="btn-primary btn-sm">
          🌌 Ver Novo Universo e Regras
        </button>
      `;
    } else if (ev.infectSelf) {
      auxActionBtnHtml = `
        <button id="btnExecModalInfect" type="button" class="btn-secondary btn-sm">
          🧟 Marcar como Zumbi
        </button>
      `;
    } else if (ev.meteorDelta) {
      auxActionBtnHtml = `
        <button id="btnExecModalMeteor" type="button" class="btn-secondary btn-sm">
          ☄️ Voltar Marcador Ablon-13 (-1)
        </button>
      `;
    }

    els.ruptureResultPanel.innerHTML = `
      <div>
        <span class="event-sum-pill">🎲 Resultado: ${evRes.d1} + ${evRes.d2} = ${evRes.sum}${
          evRes.rolledByName ? ` · Rolado por ${escapeHtml(evRes.rolledByName)}` : ""
        }</span>
        <strong style="margin-left:8px;font-size:1rem;color:#ffffff">${escapeHtml(ev.title)}</strong>
        <p style="margin-top:6px;font-size:0.92rem;color:#f1f5f9">${escapeHtml(ev.effect)}</p>
      </div>

      <div class="manual-tools-row" style="justify-content:space-between">
        <span style="font-size:0.82rem;color:var(--accent);font-weight:600">
          ✋ Aplicado pelos jogadores: movam seus peões manualmente no tabuleiro conforme o efeito acima.
        </span>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          ${auxActionBtnHtml}
          <button id="btnManualConcludeEvent" type="button" class="btn-primary btn-sm">Fechar e Mover Peões</button>
        </div>
      </div>
    `;

    const bindModalClick = (id, handler) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener("click", handler);
    };

    bindModalClick("btnReopenUniverseTransition", () => {
      closeRuptureModal();
      openUniverseTransitionModal(app.table.lastUniverseTransition);
    });
    bindModalClick("btnExecModalInfect", () => sendCommand("table.applyEventEffect", { effectType: "infectSelf" }));
    bindModalClick("btnExecModalMeteor", () =>
      sendCommand("table.applyEventEffect", { effectType: "meteorDelta", delta: ev.meteorDelta })
    );
    bindModalClick("btnManualConcludeEvent", async () => {
      await sendCommand("table.dismissRupturePrompt", {});
      closeRuptureModal();
    });
  }

  /* ==========================================================================
     12. POLLING E EVENTOS
     ========================================================================== */
  /* ==========================================================================
     PAINEL ADMIN: LISTAR E ENCERRAR QUALQUER SALA COM SENHA
     ========================================================================== */
  function setAdminMsg(el, text, isError = false) {
    if (!el) return;
    if (!text) {
      el.classList.add("hidden");
      el.textContent = "";
      return;
    }
    el.textContent = text;
    el.dataset.error = isError ? "true" : "false";
    el.classList.remove("hidden");
  }

  function openAdminRoomsModal() {
    if (!els.adminRoomsModal) return;
    setAdminMsg(els.adminFeedback, "");
    setAdminMsg(els.adminPanelFeedback, "");
    els.adminRoomsModal.classList.remove("hidden");
    if (app.adminPassword) {
      if (els.adminAuthForm) els.adminAuthForm.classList.add("hidden");
      if (els.adminRoomsPanel) els.adminRoomsPanel.classList.remove("hidden");
      refreshAdminRoomsList();
    } else {
      if (els.adminAuthForm) els.adminAuthForm.classList.remove("hidden");
      if (els.adminRoomsPanel) els.adminRoomsPanel.classList.add("hidden");
      if (els.inpAdminPassword) {
        els.inpAdminPassword.value = "";
        els.inpAdminPassword.focus();
      }
    }
  }

  function closeAdminRoomsModal() {
    if (els.adminRoomsModal) els.adminRoomsModal.classList.add("hidden");
  }

  function renderAdminRoomsList(rooms) {
    if (!els.adminRoomsList) return;
    const list = Array.isArray(rooms) ? rooms : [];
    if (els.adminRoomsCount) {
      els.adminRoomsCount.textContent =
        list.length === 1 ? "1 sala aberta" : `${list.length} salas abertas`;
    }
    const btnAdminDeleteAllLogs = document.getElementById("btnAdminDeleteAllLogs");
    if (btnAdminDeleteAllLogs) {
      btnAdminDeleteAllLogs.addEventListener("click", () => adminDeleteLog("", true));
    }
    if (els.btnAdminCloseAllRooms) {
      els.btnAdminCloseAllRooms.disabled = list.length === 0;
    }
    if (!list.length) {
      els.adminRoomsList.innerHTML = `<div class="admin-empty-rooms">Nenhuma sala aberta no servidor no momento.</div>`;
      return;
    }

    els.adminRoomsList.innerHTML = list
      .map((r) => {
        const u = UNIVERSES.find((item) => item.id === r.activeUniverseId);
        const uName = u ? u.name : r.activeUniverseId || "O Alerta";
        const statusLabel =
          r.status === "finished"
            ? `🏁 Finalizada${r.matchResult?.winnerNames?.length ? ` (${r.matchResult.winnerNames.join(", ")})` : ""}`
            : r.status === "started"
              ? `Em jogo · Rodada ${r.round || 1}`
              : "Lobby";
        const names = (r.players || []).map((p) => p.name).join(", ") || "Sem jogadores";
        const specTxt = r.spectatorCount ? ` · 👁 ${r.spectatorCount}` : "";
        return `
          <div class="admin-room-card">
            <div class="admin-room-info">
              <div class="admin-room-title">
                <span class="admin-room-code">${escapeHtml(r.code)}</span>
                <strong>${escapeHtml(r.roomName || `Sala ${r.code}`)}</strong>
              </div>
              <div class="admin-room-meta">${escapeHtml(statusLabel)} · ${escapeHtml(uName)} · ${r.playerCount || 0} jogador(es)${specTxt}: ${escapeHtml(names)}</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
              <button type="button" class="btn-secondary btn-xs" data-admin-spectate-code="${escapeHtml(r.code)}" title="Assistir esta partida como espectador">
                👁 Assistir
              </button>
              <button type="button" class="btn-ghost btn-xs" data-admin-log-code="${escapeHtml(r.code)}" title="Exportar log desta sala (JSON)">
                📥 Log
              </button>
              <button type="button" class="btn-ghost btn-xs btn-danger-outline" data-admin-close-code="${escapeHtml(r.code)}">
                ✕ Fechar
              </button>
            </div>
          </div>
        `;
      })
      .join("");

    els.adminRoomsList.querySelectorAll("[data-admin-spectate-code]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.getAttribute("data-admin-spectate-code");
        if (!code) return;
        closeAdminRoomsModal();
        connectToExistingRoom(code, app.nickname || "Espectador", true);
      });
    });

    els.adminRoomsList.querySelectorAll("[data-admin-log-code]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.getAttribute("data-admin-log-code");
        if (code) exportAdminLogs(code, "json");
      });
    });

    els.adminRoomsList.querySelectorAll("[data-admin-close-code]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.getAttribute("data-admin-close-code");
        if (code) adminCloseRoom(code);
      });
    });
  }

  function renderAdminLogsList(logs) {
    if (!els.adminLogsList) return;
    const list = Array.isArray(logs) ? logs : [];
    if (!list.length) {
      els.adminLogsList.innerHTML = `<div class="admin-empty-rooms">Nenhum log de partida gravado ainda.</div>`;
      return;
    }
    els.adminLogsList.innerHTML = list
      .map((l) => {
        const dt = l.lastTs ? new Date(l.lastTs).toLocaleString("pt-BR") : "-";
        const statusTxt = l.status === "finished" ? "🏁 Finalizada" : l.status === "started" ? "▶ Em jogo" : l.isActiveRoom ? "Lobby" : "Encerrada";
        const uTxt = (l.universes || []).join(", ") || "o-alerta";
        return `
          <div class="admin-room-card">
            <div class="admin-room-info">
              <div class="admin-room-title">
                <span class="admin-room-code">${escapeHtml(l.code)}</span>
                <strong>${escapeHtml(l.roomName || `Sala ${l.code}`)}</strong>
              </div>
              <div class="admin-room-meta">${escapeHtml(statusTxt)} · ${l.entryCount || 0} eventos · Universos: ${escapeHtml(uTxt)} · Último: ${escapeHtml(dt)}</div>
            </div>
            <div style="display:flex;gap:6px">
              <button type="button" class="btn-ghost btn-xs" data-log-export-json="${escapeHtml(l.code)}">📥 JSON</button>
              <button type="button" class="btn-ghost btn-xs" data-log-export-txt="${escapeHtml(l.code)}">📄 TXT</button>
              <button type="button" class="btn-ghost btn-xs btn-danger-outline" data-log-delete-code="${escapeHtml(l.code)}" title="Excluir este log">🗑️</button>
            </div>
          </div>
        `;
      })
      .join("");

    els.adminLogsList.querySelectorAll("[data-log-export-json]").forEach((btn) => {
      btn.addEventListener("click", () => exportAdminLogs(btn.getAttribute("data-log-export-json"), "json"));
    });
    els.adminLogsList.querySelectorAll("[data-log-export-txt]").forEach((btn) => {
      btn.addEventListener("click", () => exportAdminLogs(btn.getAttribute("data-log-export-txt"), "txt"));
    });
    els.adminLogsList.querySelectorAll("[data-log-delete-code]").forEach((btn) => {
      btn.addEventListener("click", () => adminDeleteLog(btn.getAttribute("data-log-delete-code"), false));
    });
  }

  async function adminDeleteLog(code = "", deleteAll = false) {
    if (!app.adminPassword) return;
    const msg = deleteAll
      ? "Excluir PERMANENTEMENTE todos os logs de partidas gravados?"
      : `Excluir o log da sala ${code}?`;
    if (!confirm(msg)) return;
    try {
      const res = await apiRequest("/api/admin/logs/delete", {
        method: "POST",
        data: { password: app.adminPassword, code: code || undefined, deleteAll: Boolean(deleteAll) },
      });
      renderAdminLogsList(res.logs || []);
      setAdminMsg(
        els.adminPanelFeedback,
        deleteAll ? `${res.deletedCount || 0} log(s) excluído(s).` : `Log da sala ${code} excluído.`,
        false
      );
    } catch (err) {
      setAdminMsg(els.adminPanelFeedback, err.message || "Erro ao excluir log.", true);
    }
  }

  async function exportAdminLogs(code = "", format = "json") {
    if (!app.adminPassword) return;
    setAdminMsg(els.adminPanelFeedback, "Gerando arquivo de log...", false);
    try {
      const res = await apiRequest("/api/admin/logs/export", {
        method: "POST",
        data: { password: app.adminPassword, code: code || undefined, format },
      });
      const blob = new Blob([res.content || ""], { type: res.mimeType || "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename || `nexus-logs.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setAdminMsg(els.adminPanelFeedback, `Log exportado: ${res.filename}`, false);
    } catch (err) {
      setAdminMsg(els.adminPanelFeedback, err.message || "Erro ao exportar logs.", true);
    }
  }

  function renderMatchFinishModal() {
    if (!els.matchFinishModal) return;
    const isFinished = app.room && app.room.status === "finished" && app.table?.matchResult;
    if (!isFinished || app.view === "entry") {
      els.matchFinishModal.classList.add("hidden");
      return;
    }

    const mr = app.table.matchResult;
    const rv = app.table.rematchVote;
    const isSpec = Boolean(app.spectator);
    const isHost = Boolean(app.isHost);

    els.matchFinishModal.classList.remove("hidden");
    if (els.matchFinishBadge) {
      els.matchFinishBadge.textContent = `🏁 PARTIDA FINALIZADA · ${(mr.universeName || "").toUpperCase()}`;
    }
    if (els.matchFinishHeadline) {
      els.matchFinishHeadline.textContent = mr.headline || "Partida Finalizada!";
    }
    if (els.matchFinishReason) {
      els.matchFinishReason.textContent = mr.reason || "";
    }
    if (els.matchFinishMeta) {
      const winnersTxt = mr.winnerNames && mr.winnerNames.length
        ? `🏆 Vencedor(es): <strong>${escapeHtml(mr.winnerNames.join(", "))}</strong>`
        : "Sem vencedores nesta partida";
      els.matchFinishMeta.innerHTML = `${winnersTxt} · Rodada ${mr.round || 1}`;
    }

    if (els.matchFinishSpectatorNote) {
      els.matchFinishSpectatorNote.classList.toggle("hidden", !isSpec);
    }

    if (!rv) {
      els.matchFinishActions?.classList.toggle("hidden", isSpec);
      els.matchRematchVoteBox?.classList.add("hidden");
      els.matchPickRemainingBox?.classList.add("hidden");
      return;
    }

    els.matchFinishActions?.classList.add("hidden");

    if (rv.status === "voting") {
      els.matchRematchVoteBox?.classList.remove("hidden");
      els.matchPickRemainingBox?.classList.add("hidden");

      const myControllable = (app.room.players || []).filter(
        (p) => (p.id === app.youId || p.ownerId === app.youId) && (rv.voterIds || []).includes(p.id)
      );
      const alreadyVotedAll = myControllable.length > 0 && myControllable.every((p) => Boolean(rv.votes?.[p.id]));

      if (els.matchVoteButtons) {
        els.matchVoteButtons.classList.toggle("hidden", isSpec || myControllable.length === 0 || alreadyVotedAll);
      }
      if (els.matchVoteHostControls) {
        els.matchVoteHostControls.classList.toggle("hidden", isSpec || !isHost);
      }

      if (els.matchVoteStatus) {
        const rows = (rv.voterIds || []).map((id) => {
          const p = (app.room.players || []).find((pl) => pl.id === id);
          const v = rv.votes?.[id];
          const badge =
            v === "change"
              ? `<span class="vote-pill change">🎭 Trocar</span>`
              : v === "keep"
                ? `<span class="vote-pill keep">🛡️ Manter</span>`
                : `<span class="vote-pill pending">⏳ Aguardando</span>`;
          return `<div class="vote-row"><span>${escapeHtml(p ? p.name : id)}</span>${badge}</div>`;
        });
        els.matchVoteStatus.innerHTML = rows.join("");
      }
      return;
    }

    if (rv.status === "pick_remaining") {
      els.matchRematchVoteBox?.classList.add("hidden");
      els.matchPickRemainingBox?.classList.remove("hidden");

      const changerIds = Array.isArray(rv.changerIds) ? rv.changerIds : [];
      const confirmedIds = Array.isArray(rv.confirmedChangerIds) ? rv.confirmedChangerIds : [];
      const usedByOthers = new Set(
        (app.room.players || [])
          .filter((p) => p.charId && !changerIds.includes(p.id))
          .map((p) => p.charId)
      );
      const myPendingChanger = !isSpec
        ? (app.room.players || []).find(
            (p) =>
              (p.id === app.youId || p.ownerId === app.youId) &&
              changerIds.includes(p.id) &&
              !confirmedIds.includes(p.id)
          )
        : null;

      if (els.matchPickRemainingInfo) {
        els.matchPickRemainingInfo.textContent = myPendingChanger
          ? `Você (${myPendingChanger.name}) votou para trocar. Escolha um dos personagens restantes ou mantenha o atual:`
          : "A maioria manteve os personagens. Aguardando quem votou para trocar escolher entre os restantes...";
      }

      if (els.matchRemainingCharsGrid) {
        if (myPendingChanger) {
          const takenByConfirmedChangers = new Set(
            (app.room.players || [])
              .filter((p) => p.id !== myPendingChanger.id && p.charId)
              .map((p) => p.charId)
          );
          const available = CHARACTERS.filter((c) => !usedByOthers.has(c.id) && !takenByConfirmedChangers.has(c.id));
          els.matchRemainingCharsGrid.innerHTML =
            available
              .map(
                (c) => `
                  <button type="button" class="btn-secondary btn-sm match-rem-char-btn" data-pick-rem-char="${escapeHtml(c.id)}" style="border-color:${c.color}">
                    <span class="dot" style="background:${c.color}"></span> ${escapeHtml(c.name)} (${escapeHtml(c.colorName)})
                  </button>
                `
              )
              .join("") +
            `<button type="button" class="btn-ghost btn-sm" data-pick-rem-keep="1">Manter atual</button>`;

          els.matchRemainingCharsGrid.querySelectorAll("[data-pick-rem-char]").forEach((btn) => {
            btn.addEventListener("click", () => {
              sendCommand("table.pickRemainingCharacter", {
                playerId: myPendingChanger.id,
                charId: btn.getAttribute("data-pick-rem-char"),
              });
            });
          });
          const keepBtn = els.matchRemainingCharsGrid.querySelector("[data-pick-rem-keep]");
          if (keepBtn) {
            keepBtn.addEventListener("click", () => {
              sendCommand("table.pickRemainingCharacter", {
                playerId: myPendingChanger.id,
                keepCurrent: true,
              });
            });
          }
        } else {
          els.matchRemainingCharsGrid.innerHTML = "";
        }
      }

      if (els.matchPickRemainingStatus) {
        const rows = changerIds.map((id) => {
          const p = (app.room.players || []).find((pl) => pl.id === id);
          const ch = p?.charId ? CHARACTERS.find((c) => c.id === p.charId) : null;
          const done = confirmedIds.includes(id);
          return `<div class="vote-row"><span>${escapeHtml(p ? p.name : id)} (${escapeHtml(ch ? ch.name : "-")})</span><span class="vote-pill ${done ? "keep" : "pending"}">${done ? "✓ Pronto" : "⏳ Escolhendo"}</span></div>`;
        });
        els.matchPickRemainingStatus.innerHTML = rows.join("");
      }

      if (els.matchPickHostControls) {
        els.matchPickHostControls.classList.toggle("hidden", isSpec || !isHost);
      }
    }
  }

  async function refreshAdminRoomsList() {
    if (!app.adminPassword) return;
    setAdminMsg(els.adminPanelFeedback, "");
    try {
      const res = await apiRequest("/api/admin/rooms", {
        method: "POST",
        data: { password: app.adminPassword },
      });
      renderAdminRoomsList(res.rooms || []);
      renderAdminLogsList(res.logs || []);
    } catch (err) {
      if (err && err.status === 403) {
        app.adminPassword = "";
        if (els.adminAuthForm) els.adminAuthForm.classList.remove("hidden");
        if (els.adminRoomsPanel) els.adminRoomsPanel.classList.add("hidden");
        setAdminMsg(els.adminFeedback, err.message || "Senha incorreta.", true);
      } else {
        setAdminMsg(els.adminPanelFeedback, err.message || "Erro ao carregar salas.", true);
      }
    }
  }

  async function adminCloseRoom(code) {
    if (!app.adminPassword) return;
    if (!confirm(`Encerrar permanentemente a sala ${code}?`)) return;
    try {
      const res = await apiRequest("/api/admin/rooms/close", {
        method: "POST",
        data: { password: app.adminPassword, code },
      });
      removeRoomIdentity(code);
      app.openStreamRooms = res.rooms || [];
      renderSavedRoomsList();
      refreshStreamingRooms();
      renderAdminRoomsList(res.rooms || []);
      setAdminMsg(els.adminPanelFeedback, `Sala ${code} encerrada com sucesso.`, false);
    } catch (err) {
      setAdminMsg(els.adminPanelFeedback, err.message || "Não foi possível fechar a sala.", true);
    }
  }

  async function adminCloseAllRooms() {
    if (!app.adminPassword) return;
    if (!confirm("Encerrar TODAS as salas abertas no servidor?")) return;
    try {
      const res = await apiRequest("/api/admin/rooms/close", {
        method: "POST",
        data: { password: app.adminPassword, closeAll: true },
      });
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {}
      app.openStreamRooms = [];
      renderSavedRoomsList();
      refreshStreamingRooms();
      renderAdminRoomsList(res.rooms || []);
      setAdminMsg(els.adminPanelFeedback, `${res.closedCount || 0} sala(s) encerrada(s) com sucesso.`, false);
    } catch (err) {
      setAdminMsg(els.adminPanelFeedback, err.message || "Não foi possível fechar as salas.", true);
    }
  }

  async function requestCloseRoomSession() {
    if (!app.roomCode || !app.token) return;
    let password = "";
    if (!app.isHost) {
      const typed = window.prompt(
        "Apenas o host (quem abriu a sala) pode encerrar a partida livremente.\nPara confirmar como Admin, responda:\n\nPreto, Branco ou Verde?"
      );
      if (typed === null) return;
      password = typed.trim();
      if (password !== "070812") {
        alert("Resposta incorreta! A partida não foi encerrada.");
        return;
      }
    } else {
      const ok = window.confirm("Deseja realmente encerrar esta partida e apagar a sala para todos os jogadores?");
      if (!ok) return;
    }

    try {
      const closedCode = app.roomCode;
      const res = await apiRequest(`/api/rooms/${closedCode}/command`, {
        method: "POST",
        token: app.token,
        data: { type: "room.close", password },
      });
      if (res && res.closed) {
        removeRoomIdentity(closedCode);
        app.roomCode = "";
        app.token = "";
        app.room = null;
        app.table = null;
        closeRuptureModal();
        closeUseAbilityModal();
        updateUrlWithRoom("");
        app.missionIntroPlayedForRoom = null;
        switchView("entry");
        showEntryStep(3);
        setFeedback(`Sessão ${closedCode} encerrada com sucesso.`, false);
      }
    } catch (err) {
      alert(err.message || "Não foi possível fechar a sessão.");
    }
  }

  function closeRoomEventStream() {
    if (app.sseSource) {
      try {
        app.sseSource.close();
      } catch {}
      app.sseSource = null;
    }
    app.sseKey = "";
    app.sseConnected = false;
  }

  function ensureRoomEventStream() {
    if (app.trainingMode || !app.roomCode || !app.token || app.view === "entry" || typeof EventSource === "undefined") {
      closeRoomEventStream();
      return;
    }
    const desiredKey = `${app.roomCode}:${app.token}`;
    if (app.sseSource && app.sseKey === desiredKey && app.sseSource.readyState !== EventSource.CLOSED) {
      return;
    }
    closeRoomEventStream();

    const pidParam = app.youId ? `&pid=${encodeURIComponent(app.youId)}` : "";
    const streamUrl = `/api/rooms/${encodeURIComponent(app.roomCode)}/events?token=${encodeURIComponent(app.token)}${pidParam}`;
    try {
      const es = new EventSource(streamUrl);
      app.sseSource = es;
      app.sseKey = desiredKey;

      es.onopen = () => {
        if (app.sseSource !== es) return;
        app.sseConnected = true;
        app.missingRoomStrikes = 0;
      };

      es.addEventListener("state", (ev) => {
        if (app.sseSource !== es) return;
        app.sseConnected = true;
        app.lastSseMsgAt = Date.now();
        app.missingRoomStrikes = 0;
        if (!ev.data) return;
        try {
          const payload = JSON.parse(ev.data);
          applyServerPayload(payload);
        } catch {}
      });

      es.addEventListener("closed", () => {
        if (app.sseSource !== es) return;
        const code = app.roomCode;
        closeRoomEventStream();
        if (code) handleExplicitRoomClosed(code);
      });

      es.onerror = () => {
        if (app.sseSource !== es) return;
        app.sseConnected = false;
        if (es.readyState === EventSource.CLOSED) {
          app.sseSource = null;
          app.sseKey = "";
        }
      };
    } catch {
      app.sseConnected = false;
    }
  }

  function handleExplicitRoomClosed(closedCode) {
    closeRoomEventStream();
    removeRoomIdentity(closedCode);
    app.roomCode = "";
    app.token = "";
    app.room = null;
    app.table = null;
    app.missingRoomStrikes = 0;
    closeRuptureModal();
    closeUseAbilityModal();
    updateUrlWithRoom("");
    app.missionIntroPlayedForRoom = null;
    app.spectator = false;
    app.fullscreenBoard = false;
    app.horizonMode = false;
    if (els.gameView) els.gameView.classList.remove("fullscreen-board-mode", "horizon-mode");
    document.body.classList.remove("hz-active");
    updateSpectatorBanner();
    if (app.tvMode) {
      showTvPicker();
      return;
    }
    switchView("entry");
    showEntryStep(3);
    setFeedback(`A sessão da sala ${closedCode} foi encerrada.`, true);
  }

  async function pollLoop() {
    if (app.roomCode && app.token && app.view !== "entry" && !app.trainingMode) {
      ensureRoomEventStream();
      // Quando o canal SSE em tempo real está ativo, só faz um check leve de segurança ocasional; se cair, assume o polling rápido na hora!
      const shouldSkipPoll = app.sseConnected && Date.now() - (app.lastSafetyPollAt || 0) < 3800;
      if (!shouldSkipPoll) {
        app.lastSafetyPollAt = Date.now();
        try {
          const pidParam = app.youId ? `&pid=${encodeURIComponent(app.youId)}` : "";
          const result = await apiRequest(
            `/api/rooms/${app.roomCode}?rev=${encodeURIComponent(app.revision)}${pidParam}`,
            { token: app.token, retries: 0, timeoutMs: 7000 }
          );
          app.missingRoomStrikes = 0;
          if (result && result.unchanged) {
            // Sem alterações na mesa — resposta ultraleve!
            if (result.networkInfo) app.networkInfo = result.networkInfo;
          } else if (result && result.publicOnly) {
            await tryRecoverActiveRoom();
            ensureRoomEventStream();
          } else if (result) {
            applyServerPayload(result);
          }
        } catch (err) {
          if (err && err.roomClosed) {
            handleExplicitRoomClosed(app.roomCode);
          } else if (err && err.roomMissing) {
            try {
              const recovered = await tryRecoverActiveRoom();
              if (recovered) {
                app.missingRoomStrikes = 0;
                ensureRoomEventStream();
              } else {
                app.missingRoomStrikes = (app.missingRoomStrikes || 0) + 1;
                if (app.missingRoomStrikes >= 6) {
                  handleExplicitRoomClosed(app.roomCode);
                }
              }
            } catch (recErr) {
              if (recErr && recErr.roomClosed) {
                handleExplicitRoomClosed(app.roomCode);
              }
            }
          }
        }
      }
    }
    const isLocalOrLan = /^(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/i.test(
      location.hostname
    );
    const interval = app.sseConnected
      ? 1000
      : app.view === "game"
        ? isLocalOrLan
          ? 380
          : 650
        : isLocalOrLan
          ? 1200
          : 1600;
    app.pollTimer = setTimeout(pollLoop, interval);
  }

  async function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {}
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) return true;
    } catch {}
    return false;
  }

  function showQuickCopyToast(msg) {
    let toast = document.getElementById("quickCopyToast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "quickCopyToast";
      toast.className = "quick-copy-toast";
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.classList.add("visible");
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => {
      toast.classList.remove("visible");
    }, 2200);
  }

  async function copyRoomCodeOnly() {
    const code = (app.room && app.room.code) || app.roomCode;
    if (!code) return;
    const copied = await copyTextToClipboard(code);
    if (copied) {
      showQuickCopyToast(`🔑 Código copiado: ${code}`);
    } else {
      window.prompt("Copie o código da sala abaixo:", code);
    }
  }

  async function copyRoomInviteLink() {
    if (!app.roomCode) return;

    // Consulta o link público atualizado (já verificado nos DNS autoritativos da Cloudflare) para evitar DNS_PROBE_FINISHED_NXDOMAIN
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const netRes = await fetch("/api/network", { cache: "no-store" });
        if (!netRes.ok) break;
        const netData = await netRes.json();
        if (netData && typeof netData === "object") {
          app.networkInfo = netData;
          if (netData.publicUrl || !netData.tunnelPending || attempt === 19) break;
          if (attempt === 0) {
            setFeedback("⏳ Sincronizando DNS do link online na Cloudflare (~15s)... aguarde um instante.");
          }
          await new Promise((r) => setTimeout(r, 1300));
        } else {
          break;
        }
      }
      setFeedback("");
    } catch {}

    // Se o anfitrião abriu via localhost, troca automaticamente pelo Link Público Online (se ativo) ou pelo IP da Rede (ex: http://192.168.0.133:3030) para que outros computadores consigam entrar!
    let baseOrigin = location.origin;
    const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(baseOrigin);
    if (isLocalhost && app.networkInfo) {
      baseOrigin = app.networkInfo.publicUrl || app.networkInfo.lanUrl || baseOrigin;
    }

    const primaryUrl = `${baseOrigin}${location.pathname}?room=${app.roomCode}`;
    const lanUrl = app.networkInfo?.lanUrl ? `${app.networkInfo.lanUrl}${location.pathname}?room=${app.roomCode}` : primaryUrl;
    const publicUrl = app.networkInfo?.publicUrl ? `${app.networkInfo.publicUrl}${location.pathname}?room=${app.roomCode}` : null;

    let infoMsg = `Link de convite copiado para outros computadores:\n\n`;
    if (publicUrl) {
      infoMsg += `🌐 Qualquer Computador (Internet): ${publicUrl}\n`;
    } else if (app.networkInfo?.tunnelPending) {
      infoMsg += `⏳ Link da Internet propagando DNS (~10s). Aguarde alguns segundos e clique em Copiar novamente para pegar o link online!\n`;
    }
    infoMsg += `🏠 Mesma Rede / Wi-Fi: ${lanUrl}\n`;
    infoMsg += `🔑 Código da Sala: ${app.roomCode}`;

    const copied = await copyTextToClipboard(publicUrl || lanUrl);
    if (copied) {
      alert(infoMsg);
    } else {
      window.prompt("Copie o link abaixo para enviar aos outros jogadores:", publicUrl || lanUrl);
    }
  }

  function initSelectors() {
    [els.universeSelect, document.getElementById("hzUniverseSelect")].forEach((sel) => {
      if (!sel) return;
      sel.innerHTML = "";
      UNIVERSES.forEach((u) => {
        const opt = document.createElement("option");
        opt.value = u.id;
        opt.textContent = u.name;
        sel.appendChild(opt);
      });
    });
  }

  function bindEvents() {
    // PASSO 1 DA TELA INICIAL: Digitar Codinome -> Ir para Briefing do Projeto Escathon
    els.stepNameForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const nick = els.inpNickname.value.trim();
      if (nick.length < 2) return;
      app.nickname = nick;
      localStorage.setItem(NICKNAME_KEY, nick);
      setFeedback("");

      showEntryStep(2);
    });

    // PASSO 2: Briefing do Projeto Escathon -> Sim -> Nova Partida / Entrar numa Sala
    if (els.btnBriefingYes) {
      els.btnBriefingYes.addEventListener("click", () => {
        localStorage.setItem(INTRO_DONE_KEY, "1");
        showEntryStep(3);
      });
    }
    if (els.btnBriefingBack) {
      els.btnBriefingBack.addEventListener("click", () => {
        showEntryStep(1);
      });
    }

    const btnRefreshStreams = document.getElementById("btnRefreshStreams");
    if (btnRefreshStreams) {
      btnRefreshStreams.addEventListener("click", refreshStreamingRooms);
    }
    const btnToggleLobbyPlayers = document.getElementById("btnToggleLobbyPlayers");
    const btnCloseLobbyPlayersDrawer = document.getElementById("btnCloseLobbyPlayersDrawer");
    const lobbyPlayersCard = document.getElementById("lobbyPlayersCard");
    if (btnToggleLobbyPlayers && lobbyPlayersCard) {
      btnToggleLobbyPlayers.addEventListener("click", () => {
        lobbyPlayersCard.classList.toggle("drawer-open");
      });
    }
    if (btnCloseLobbyPlayersDrawer && lobbyPlayersCard) {
      btnCloseLobbyPlayersDrawer.addEventListener("click", () => {
        lobbyPlayersCard.classList.remove("drawer-open");
      });
    }

    const rModal = document.getElementById("resetMatchConfirmModal");
    const closeRModal = () => { if (rModal) rModal.classList.add("hidden"); };
    const bCancelR1 = document.getElementById("btnCancelResetMatch");
    const bCancelR2 = document.getElementById("btnCancelResetMatchX");
    const bBackR = document.getElementById("resetMatchBackdrop");
    const bConfirmR = document.getElementById("btnConfirmResetMatch");
    if (bCancelR1) bCancelR1.addEventListener("click", closeRModal);
    if (bCancelR2) bCancelR2.addEventListener("click", closeRModal);
    if (bBackR) bBackR.addEventListener("click", closeRModal);
    if (bConfirmR) bConfirmR.addEventListener("click", () => {
      closeRModal();
      sendCommand("table.resetMatch", {});
    });

    const btnTvLobbyBack = document.getElementById("btnTvLobbyBack");
    if (btnTvLobbyBack) {
      btnTvLobbyBack.addEventListener("click", () => {
        closeRoomEventStream();
        app.roomCode = "";
        app.token = "";
        app.room = null;
        app.table = null;
        showTvPicker();
      });
    }

    const fsPrompt = document.getElementById("tvFullscreenPrompt");
    const bTvFsYes = document.getElementById("btnTvConfirmFs");
    const bTvFsNo = document.getElementById("btnTvSkipFs");
    if (bTvFsYes) bTvFsYes.addEventListener("click", () => {
      requestNativeFullscreen();
      if (fsPrompt) fsPrompt.classList.add("hidden");
    });
    if (bTvFsNo) bTvFsNo.addEventListener("click", () => {
      if (fsPrompt) fsPrompt.classList.add("hidden");
    });

    let lastInputBlurAt = 0;
    const isTextField = isTextFieldEl;
    const updateBaseVh = () => {
      const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight || 0;
      if (!isTextField(document.activeElement) && vh > baseViewportHeight) {
        baseViewportHeight = vh;
      }
    };
    window.addEventListener("resize", updateBaseVh);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", updateBaseVh);
    document.addEventListener("submit", () => {
      blurActiveTextField();
    }, true);
    document.addEventListener("focusout", (e) => {
      if (isTextField(e.target)) lastInputBlurAt = Date.now();
    });
    document.addEventListener("pointerdown", (e) => {
      const ae = document.activeElement;
      if (isTextField(ae) && e.target !== ae && !isTextField(e.target)) {
        ae.blur();
      }
    }, { passive: true });

    try { history.replaceState({ nexusNav: "root" }, "", location.pathname + location.search); } catch {}
    window.addEventListener("popstate", () => {
      handlingPopState = true;
      try {
        const ae = document.activeElement;
        const curVh = (window.visualViewport && window.visualViewport.height) || window.innerHeight || 0;
        const kbOpenByHeight = baseViewportHeight > 0 && curVh > 0 && curVh < baseViewportHeight * 0.78;
        if (isTextField(ae) || kbOpenByHeight || Date.now() - lastInputBlurAt < 900) {
          if (ae && typeof ae.blur === "function") ae.blur();
          try { history.pushState({ nexusNav: "kb-dismiss" }, "", location.pathname + location.search); } catch {}
          return;
        }
        const pairModal = document.getElementById("pairTvModal");
        if (pairModal && !pairModal.classList.contains("hidden")) { closePairTvModal(); return; }
        if (els.universeTransitionModal && !els.universeTransitionModal.classList.contains("hidden")) { closeUniverseTransitionModal(); return; }
        if (els.eventsTableModal && !els.eventsTableModal.classList.contains("hidden")) { closeEventsTableModal(); return; }
        if (els.universeInfoModal && !els.universeInfoModal.classList.contains("hidden")) { closeUniverseInfoModal(); return; }
        if (els.useAbilityModal && !els.useAbilityModal.classList.contains("hidden")) { closeUseAbilityModal(); return; }
        if (els.ruptureRouletteModal && !els.ruptureRouletteModal.classList.contains("hidden")) { closeRuptureModal(); return; }

        if (app.tvMode) {
          if (app.room) {
            closeRoomEventStream();
            app.roomCode = "";
            app.token = "";
            app.room = null;
            app.table = null;
            showTvPicker();
          }
          return;
        }
        if (app.view === "game") {
          if (app.trainingMode) {
            exitTrainingMode();
            return;
          }
          app.manualLobbyVisit = true;
          switchView("lobby");
          renderLobbyView();
          return;
        }
        if (app.view === "lobby") {
          switchView("entry");
          showEntryStep(3);
          return;
        }
        if (app.view === "entry") {
          if (currentEntryStep === 3) showEntryStep(2);
          else if (currentEntryStep === 2) showEntryStep(1);
        }
      } finally {
        handlingPopState = false;
      }
    });

    const inlineNickForm = document.getElementById("inlineNickEditForm");
    const inpInlineNick = document.getElementById("inpInlineNick");
    const btnCancelInlineNick = document.getElementById("btnCancelInlineNick");

    els.btnChangeName.addEventListener("click", () => {
      if (!inlineNickForm) return;
      const isHidden = inlineNickForm.classList.contains("hidden");
      inlineNickForm.classList.toggle("hidden", !isHidden);
      if (isHidden && inpInlineNick) {
        inpInlineNick.value = app.nickname || "";
        inpInlineNick.focus();
        inpInlineNick.select();
      }
    });

    if (btnCancelInlineNick && inlineNickForm) {
      btnCancelInlineNick.addEventListener("click", () => {
        inlineNickForm.classList.add("hidden");
      });
    }

    if (inlineNickForm && inpInlineNick) {
      inlineNickForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const nextNick = inpInlineNick.value.trim().slice(0, 24);
        if (nextNick.length < 2) return;
        app.nickname = nextNick;
        localStorage.setItem(NICKNAME_KEY, nextNick);
        if (els.inpNickname) els.inpNickname.value = nextNick;
        if (els.lblPlayerGreeting) els.lblPlayerGreeting.textContent = nextNick;
        inlineNickForm.classList.add("hidden");
      });
    }

    // PASSO 3 DA TELA INICIAL: Abrir nova sala OU Entrar em sala existente
    els.btnQuickCreateRoom.addEventListener("click", () => {
      createNewRoom();
    });

    els.joinCodeForm.addEventListener("submit", (e) => {
      e.preventDefault();
      connectToExistingRoom(els.inpRoomCode.value, app.nickname);
    });
    const btnSpectate = document.getElementById("btnJoinSpectator");
    if (btnSpectate) {
      btnSpectate.addEventListener("click", () => {
        connectToExistingRoom(els.inpRoomCode.value, app.nickname, true);
      });
    }

    if (els.btnSkipMissionIntro) {
      els.btnSkipMissionIntro.addEventListener("click", () => {
        closeMissionIntro();
      });
    }

    // Painel Admin: Gerenciar e Fechar Salas
    if (els.btnOpenAdminRooms) {
      els.btnOpenAdminRooms.addEventListener("click", openAdminRoomsModal);
    }
    if (els.btnOpenAdminRoomsInline) {
      els.btnOpenAdminRoomsInline.addEventListener("click", openAdminRoomsModal);
    }
    if (els.btnCloseAdminRooms) {
      els.btnCloseAdminRooms.addEventListener("click", closeAdminRoomsModal);
    }
    if (els.adminRoomsBackdrop) {
      els.adminRoomsBackdrop.addEventListener("click", closeAdminRoomsModal);
    }
    if (els.adminAuthForm) {
      els.adminAuthForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const pwd = (els.inpAdminPassword?.value || "").trim();
        if (!pwd) return;
        setAdminMsg(els.adminFeedback, "");
        try {
          const res = await apiRequest("/api/admin/rooms", {
            method: "POST",
            data: { password: pwd },
          });
          app.adminPassword = pwd;
          if (els.adminAuthForm) els.adminAuthForm.classList.add("hidden");
          if (els.adminRoomsPanel) els.adminRoomsPanel.classList.remove("hidden");
          renderAdminRoomsList(res.rooms || []);
          renderAdminLogsList(res.logs || []);
        } catch (err) {
          setAdminMsg(els.adminFeedback, err.message || "Senha de administrador incorreta.", true);
        }
      });
    }
    if (els.btnAdminRefreshRooms) {
      els.btnAdminRefreshRooms.addEventListener("click", refreshAdminRoomsList);
    }
    if (els.btnAdminExportAllJson) {
      els.btnAdminExportAllJson.addEventListener("click", () => exportAdminLogs("", "json"));
    }
    if (els.btnAdminExportAllTxt) {
      els.btnAdminExportAllTxt.addEventListener("click", () => exportAdminLogs("", "txt"));
    }
    const btnAdminDeleteAllLogs = document.getElementById("btnAdminDeleteAllLogs");
    if (btnAdminDeleteAllLogs) {
      btnAdminDeleteAllLogs.addEventListener("click", () => adminDeleteLog("", true));
    }
    if (els.btnAdminCloseAllRooms) {
      els.btnAdminCloseAllRooms.addEventListener("click", adminCloseAllRooms);
    }
    if (els.btnMatchPlayAgain) {
      els.btnMatchPlayAgain.addEventListener("click", () => sendCommand("table.startRematchVote", {}));
    }
    if (els.btnMatchBackToLobby) {
      els.btnMatchBackToLobby.addEventListener("click", () => sendCommand("table.returnToLobby", {}));
    }
    if (els.btnVoteKeepChars) {
      els.btnVoteKeepChars.addEventListener("click", () => sendCommand("table.castRematchVote", { vote: "keep" }));
    }
    if (els.btnVoteChangeChars) {
      els.btnVoteChangeChars.addEventListener("click", () => sendCommand("table.castRematchVote", { vote: "change" }));
    }
    if (els.btnHostFinishVote) {
      els.btnHostFinishVote.addEventListener("click", () => sendCommand("table.finishRematchVote", {}));
    }
    if (els.btnHostStartAfterPick) {
      els.btnHostStartAfterPick.addEventListener("click", () => sendCommand("table.pickRemainingCharacter", { startNow: true, keepCurrent: true }));
    }

    // Lobby
    els.btnBackToDirectory.addEventListener("click", () => {
      app.roomCode = "";
      app.token = "";
      app.missionIntroPlayedForRoom = null;
      updateUrlWithRoom("");
      switchView("entry");
      showEntryStep(3);
    });

    els.btnCopyInvite.addEventListener("click", copyRoomInviteLink);
    els.btnTableCopyLink.addEventListener("click", copyRoomInviteLink);
    if (els.btnCopyRoomCode) {
      els.btnCopyRoomCode.addEventListener("click", copyRoomCodeOnly);
    }
    if (els.btnTableCopyCode) {
      els.btnTableCopyCode.addEventListener("click", copyRoomCodeOnly);
    }
    [els.lobbyCodePill, els.tableRoomCodeLabel].forEach((pillEl) => {
      if (!pillEl) return;
      pillEl.addEventListener("click", copyRoomCodeOnly);
      pillEl.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          copyRoomCodeOnly();
        }
      });
    });

    if (els.btnModeChooseChar) {
      els.btnModeChooseChar.addEventListener("click", () => {
        if (!app.isHost || app.room?.characterMode !== "random") return;
        sendCommand("lobby.setCharacterMode", { characterMode: "choose" });
      });
    }
    if (els.btnModeRandomChar) {
      els.btnModeRandomChar.addEventListener("click", () => {
        if (!app.isHost || app.room?.characterMode === "random") return;
        sendCommand("lobby.setCharacterMode", { characterMode: "random" });
      });
    }

    els.btnAddExtraAgent.addEventListener("click", () => {
      const name = prompt("Nome do jogador que vai jogar NESTE computador (ex: sua esposa):", "");
      if (name === null) return;
      sendCommand("lobby.addBotOrLocalPlayer", { name: name.trim() || undefined });
    });
    if (els.btnShuffleTurnOrder) {
      els.btnShuffleTurnOrder.addEventListener("click", () => {
        sendCommand("lobby.shuffleTurnOrder", {});
      });
    }

    if (els.btnLobbyReady) {
      els.btnLobbyReady.addEventListener("click", async () => {
        await sendCommand("lobby.toggleReady", {});
      });
    }

    els.btnLobbyStartSimulator.addEventListener("click", async () => {
      const me = app.room?.players?.find((p) => p.id === app.youId);
      const isRandomChars = app.room?.characterMode === "random";
      if (!isRandomChars && (!me || (!me.hasChosenChar && !me.wantsRandom))) {
        alert("Clique em um dos personagens livres (ou Na Sorte) antes de entrar na partida!");
        return;
      }
      if (app.room?.status !== "started" && !app.isHost) {
        alert("Apenas o anfitrião da sala pode iniciar a partida!");
        return;
      }
      app.manualLobbyVisit = false;
      await sendCommand("lobby.startGame", { isPlaytestMode: false });
      switchView("game");
    });

    els.btnLobbyStartPlaytest.addEventListener("click", async () => {
      const me = app.room?.players?.find((p) => p.id === app.youId);
      const isRandomChars = app.room?.characterMode === "random";
      if (!isRandomChars && (!me || (!me.hasChosenChar && !me.wantsRandom))) {
        alert("Clique em um dos personagens livres (ou Na Sorte) antes de entrar na partida!");
        return;
      }
      app.manualLobbyVisit = false;
      await sendCommand("lobby.startGame", { isPlaytestMode: true });
      switchView("game");
    });

    // Mesa
    els.btnToggleDiceCount.addEventListener("click", () => {
      const next = app.table?.diceCount === 2 ? 1 : 2;
      sendCommand("table.setDiceCount", { count: next });
    });
    if (els.btnSetDice1) {
      els.btnSetDice1.addEventListener("click", () => {
        sendCommand("table.setDiceCount", { count: 1 });
      });
    }
    if (els.btnSetDice2) {
      els.btnSetDice2.addEventListener("click", () => {
        sendCommand("table.setDiceCount", { count: 2 });
      });
    }

    els.btnRollDice.addEventListener("click", async () => {
      await sendCommand("table.rollMoveDice", rollPayload());
    });
    if (els.tableDiceClickArea) {
      els.tableDiceClickArea.addEventListener("click", async () => {
        await sendCommand("table.rollMoveDice", rollPayload());
      });
    }

    if (els.btnRollEventTop) {
      els.btnRollEventTop.addEventListener("click", async () => {
        await sendCommand("table.activateRupturePoint", {});
        openRuptureModal();
      });
    }

    els.btnNextTurnSidebar.addEventListener("click", () => {
      sendCommand("table.nextTurn", {});
    });

    document.querySelectorAll("[data-pt-move]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const delta = Number(btn.getAttribute("data-pt-move"));
        sendCommand("table.movePlayer", { playerId: app.youId, delta });
      });
    });

    // Câmera & Suporte Completo a Toque (Tabuleiro FIXO por padrão — só move/dá zoom se o jogador ativar!)
    const btnCamLock = document.getElementById("btnCamLock");
    const updateCameraMovableUI = () => {
      const movable = Boolean(app.cam.movable);
      if (btnCamLock) {
        btnCamLock.textContent = movable ? "✋ Móvel" : "🔒 Fixo";
        btnCamLock.classList.toggle("active", movable);
        btnCamLock.title = movable
          ? "Tabuleiro móvel ativo — clique para travar novamente"
          : "Tabuleiro fixo — clique para liberar movimento e zoom";
      }
      if (els.boardViewport) {
        els.boardViewport.classList.toggle("board-fixed", !movable);
      }
      [els.btnCamZoomOut, els.btnCamZoomIn, els.btnCamTilt, els.btnCamReset].forEach((b) => {
        if (b) b.classList.toggle("hidden", !movable);
      });
      if (!movable) {
        app.cam.panning = null;
        app.activePointers.clear();
        app.pinchInitialDist = null;
      }
    };
    updateCameraMovableUI();
    if (btnCamLock) {
      btnCamLock.addEventListener("click", () => {
        app.cam.movable = !app.cam.movable;
        updateCameraMovableUI();
      });
    }

    els.btnCamZoomIn.addEventListener("click", () => {
      if (app.cam.movable) zoomCamera(1.15);
    });
    els.btnCamZoomOut.addEventListener("click", () => {
      if (app.cam.movable) zoomCamera(1 / 1.15);
    });
    els.btnCamTilt.addEventListener("click", () => {
      if (!app.cam.movable) return;
      app.cam.tilt = app.cam.tilt > 0 ? 0 : 20;
      applyCameraTransform();
    });
    els.btnCamRotateLeft.addEventListener("click", () => {
      if (!app.cam.movable) return;
      app.cam.rotation -= 25;
      applyCameraTransform();
    });
    els.btnCamRotateRight.addEventListener("click", () => {
      if (!app.cam.movable) return;
      app.cam.rotation += 25;
      applyCameraTransform();
    });
    els.btnCamReset.addEventListener("click", resetCameraHome);

    if (els.btnToggleLeftHud && els.leftUniverseDock) {
      els.btnToggleLeftHud.addEventListener("click", () => {
        els.leftUniverseDock.classList.remove("mobile-open");
        if (els.btnMobileDrawerToggle) {
          els.btnMobileDrawerToggle.textContent = "🎲 Dados & Personagem";
        }
      });
    }

    if (els.btnMobileDrawerToggle && els.leftUniverseDock) {
      els.btnMobileDrawerToggle.addEventListener("click", () => {
        const isOpen = els.leftUniverseDock.classList.toggle("mobile-open");
        els.btnMobileDrawerToggle.setAttribute("aria-expanded", String(isOpen));
        els.btnMobileDrawerToggle.textContent = isOpen ? "✕ Fechar Painel" : "🎲 Dados & Personagem";
      });
    }

    if (els.btnMobileDiceToggle && els.rightDiceDock) {
      els.btnMobileDiceToggle.addEventListener("click", () => {
        if (els.leftUniverseDock) els.leftUniverseDock.classList.remove("mobile-open");
        if (els.btnMobileDrawerToggle) els.btnMobileDrawerToggle.textContent = "🌌 Universo";
        const isOpen = els.rightDiceDock.classList.toggle("mobile-open");
        els.btnMobileDiceToggle.setAttribute("aria-expanded", String(isOpen));
        els.btnMobileDiceToggle.textContent = isOpen ? "✕ Personagens" : "🃏 Personagens";
      });
    }

    els.boardViewport.addEventListener("pointerdown", (event) => {
      if (!app.cam.movable) return;
      if (event.button !== undefined && event.button !== 0) return;
      if (app.draggingPawn) return;
      if (event.target.closest(".peca-standee, .board-black-token, .mobile-drawer-btn, .bottom-meteor-hud, .table-dice-tray, .cyber-hud-left, .cyber-hud-right")) return;

      app.activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (app.activePointers.size === 2) {
        const pts = [...app.activePointers.values()];
        app.pinchInitialDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        app.pinchInitialScale = app.cam.scale;
        app.cam.panning = null;
      } else if (app.activePointers.size === 1) {
        app.cam.panning = {
          pointerId: event.pointerId,
          startX: event.clientX - app.cam.x,
          startY: event.clientY - app.cam.y,
        };
      }
    });

    els.boardViewport.addEventListener(
      "wheel",
      (event) => {
        if (!app.cam.movable) return;
        event.preventDefault();
        zoomCamera(Math.exp(-event.deltaY * 0.001));
      },
      { passive: false }
    );

    window.addEventListener("pointermove", (event) => {
      if (app.draggingPawn) {
        if (app.draggingPawn.pointerId !== undefined && event.pointerId !== app.draggingPawn.pointerId) return;
        const pt = boardPointFromEvent(event);
        const prevDragLeft = parseFloat(app.draggingPawn.el.style.left) || 0;
        const left = Math.max(20, Math.min(1420, pt.x - app.draggingPawn.offsetX));
        const top = Math.max(20, Math.min(790, pt.y - app.draggingPawn.offsetY));
        app.draggingPawn.el.style.left = `${left}px`;
        app.draggingPawn.el.style.top = `${top}px`;
        app.draggingPawn.moved = true;
        if (app.draggingPawn.el.classList.contains("has-sprite")) {
          if (Math.abs(left - prevDragLeft) > 1.5) {
            app.draggingPawn.el.classList.toggle("facing-left", left < prevDragLeft);
          }
          app.draggingPawn.el.classList.add("is-running");
          if (app.draggingPawn.el._animConfig) {
            setStandeeAnimState(app.draggingPawn.el, "run");
          }
        }

        const svgX = left;
        const svgY = top;
        const nearest = findNearestHexTile(svgX, svgY);
        app.draggingPawn.targetTileId = nearest ? nearest.id : null;

        els.boardSvg.querySelectorAll(".hex-tile-group").forEach((g) => {
          const tid = Number(g.getAttribute("data-tile-id"));
          g.classList.toggle("drop-target-tile", tid === app.draggingPawn.targetTileId);
        });
        updateDepth();
        return;
      }

      if (app.activePointers.has(event.pointerId)) {
        app.activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      }

      if (app.activePointers.size === 2 && app.pinchInitialDist > 10) {
        const pts = [...app.activePointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        const targetScale = Math.max(0.28, Math.min(1.65, app.pinchInitialScale * (dist / app.pinchInitialDist)));
        app.cam.scale = targetScale;
        applyCameraTransform();
        return;
      }

      if (app.cam.panning && (app.cam.panning.pointerId === undefined || app.cam.panning.pointerId === event.pointerId)) {
        app.cam.x = event.clientX - app.cam.panning.startX;
        app.cam.y = event.clientY - app.cam.panning.startY;
        applyCameraTransform();
      }
    });

    const handlePointerUpOrCancel = (event) => {
      app.activePointers.delete(event.pointerId);
      if (app.activePointers.size < 2) {
        app.pinchInitialDist = null;
      }

      if (app.draggingPawn && (app.draggingPawn.pointerId === undefined || app.draggingPawn.pointerId === event.pointerId)) {
        const { el, playerId, moved, targetTileId } = app.draggingPawn;
        app.draggingPawn = null;
        el.classList.remove("dragging");
        el.classList.remove("is-running");
        if (el._animConfig) {
          setStandeeAnimState(el, "stop", null, true);
        }
        els.boardSvg.querySelectorAll(".drop-target-tile").forEach((g) => g.classList.remove("drop-target-tile"));

        if (moved && typeof targetTileId === "number") {
          if (!app.pawnSkipWalk) app.pawnSkipWalk = {};
          app.pawnSkipWalk[playerId] = targetTileId;
          sendCommand("table.movePlayer", { playerId, tileId: targetTileId });
        } else {
          renderStandeesLayer();
        }
      }

      if (app.cam.panning && app.cam.panning.pointerId === event.pointerId) {
        app.cam.panning = null;
      }
    };

    window.addEventListener("pointerup", handlePointerUpOrCancel);
    window.addEventListener("pointercancel", handlePointerUpOrCancel);

    const handleViewportBoardRefit = () => {
      const mobileNow = syncMobileDeviceClass();
      if (app.view === "game") {
        if (mobileNow && !app.horizonMode && !app.fullscreenBoard) {
          setFullscreenBoardMode(true, true);
        }
        resetCameraHome();
        updateDepth();
      }
    };

    window.addEventListener("resize", handleViewportBoardRefit);
    window.addEventListener("orientationchange", () => {
      handleViewportBoardRefit();
      setTimeout(handleViewportBoardRefit, 220);
    });
    document.addEventListener("fullscreenchange", () => {
      setTimeout(handleViewportBoardRefit, 80);
    });
    document.addEventListener("webkitfullscreenchange", () => {
      setTimeout(handleViewportBoardRefit, 80);
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", handleViewportBoardRefit);
    }

    if (typeof ResizeObserver !== "undefined" && els.boardViewport) {
      const ro = new ResizeObserver(() => {
        if (app.view === "game" && !app.cam.panning) {
          resetCameraHome();
          updateDepth();
        }
      });
      ro.observe(els.boardViewport);
    }

    els.btnSwitchModeToggle.addEventListener("click", () => {
      sendCommand("table.setMode", { isPlaytestMode: !app.table?.isPlaytestMode });
    });

    els.btnReturnLobby.addEventListener("click", () => {
      app.manualLobbyVisit = true;
      switchView("lobby");
    });

    els.btnResetPlayers.addEventListener("click", () => {
      sendCommand("table.resetMatch", {});
    });

    if (els.btnLobbyCloseSession) {
      els.btnLobbyCloseSession.addEventListener("click", requestCloseRoomSession);
    }
    if (els.btnTableCloseSession) {
      els.btnTableCloseSession.addEventListener("click", requestCloseRoomSession);
    }

    els.universeSelect.addEventListener("change", (e) => {
      const u = UNIVERSES.find((item) => item.id === e.target.value);
      sendCommand("table.setUniverse", { universeId: e.target.value, themeId: u?.themeId });
    });

    els.btnMeteorPrev.addEventListener("click", () => {
      sendCommand("table.setMeteor", { position: (app.table?.meteorPosition || 0) - 1 });
    });
    els.btnMeteorNext.addEventListener("click", () => {
      sendCommand("table.setMeteor", { position: (app.table?.meteorPosition || 0) + 1 });
    });
    els.btnMeteorReset.addEventListener("click", () => {
      sendCommand("table.setMeteor", { position: 0 });
    });
    if (els.btnBottomMeteorPrev) {
      els.btnBottomMeteorPrev.addEventListener("click", () => {
        sendCommand("table.setMeteor", { position: (app.table?.meteorPosition || 0) - 1 });
      });
    }
    if (els.btnBottomMeteorNext) {
      els.btnBottomMeteorNext.addEventListener("click", () => {
        sendCommand("table.setMeteor", { position: (app.table?.meteorPosition || 0) + 1 });
      });
    }

    els.btnSpawnTokens.addEventListener("click", () => sendCommand("table.spawnTokens", {}));
    els.btnClearTokens.addEventListener("click", () => sendCommand("table.clearTokens", {}));

    els.btnCloseCardPreview.addEventListener("click", closeCardPreview);
    els.cardPreviewBackdrop.addEventListener("click", closeCardPreview);
    if (els.btnCloseHeroAbilities) els.btnCloseHeroAbilities.addEventListener("click", closeHeroAbilitiesModal);
    if (els.heroAbilitiesBackdrop) els.heroAbilitiesBackdrop.addEventListener("click", closeHeroAbilitiesModal);
    els.btnOpenUniverseInfo.addEventListener("click", openUniverseInfoModal);
    els.btnCloseUniverseInfo.addEventListener("click", closeUniverseInfoModal);
    els.universeInfoBackdrop.addEventListener("click", closeUniverseInfoModal);
    els.btnOpenEventsTable.addEventListener("click", openEventsTableModal);
    els.btnCloseEventsTable.addEventListener("click", closeEventsTableModal);
    els.eventsTableBackdrop.addEventListener("click", closeEventsTableModal);

    if (els.btnCloseUseAbility) els.btnCloseUseAbility.addEventListener("click", closeUseAbilityModal);
    if (els.useAbilityBackdrop) els.useAbilityBackdrop.addEventListener("click", closeUseAbilityModal);
    if (els.btnCloseRuptureModal) els.btnCloseRuptureModal.addEventListener("click", closeRuptureModal);
    if (els.ruptureRouletteBackdrop) els.ruptureRouletteBackdrop.addEventListener("click", closeRuptureModal);
    if (els.btnConfirmUniverseRules) {
      els.btnConfirmUniverseRules.addEventListener("click", async () => {
        els.btnConfirmUniverseRules.disabled = true;
        try {
          await sendCommand("table.confirmUniverseTransition", {});
        } catch {
          els.btnConfirmUniverseRules.disabled = false;
        }
      });
    }
    if (els.btnForceConfirmAll) {
      els.btnForceConfirmAll.addEventListener("click", async () => {
        if (!confirm("Confirmar a transição por todos os jogadores (caso alguém esteja ausente)?")) return;
        await sendCommand("table.confirmUniverseTransition", { forceAll: true });
      });
    }
    if (els.btnApplyDimensionalQuake) {
      els.btnApplyDimensionalQuake.addEventListener("click", async () => {
        els.btnApplyDimensionalQuake.disabled = true;
        try {
          await sendCommand("table.applyDimensionalQuake", {});
        } finally {
          els.btnApplyDimensionalQuake.disabled = false;
        }
      });
    }
    if (els.btnCloseUniverseTransition) {
      els.btnCloseUniverseTransition.addEventListener("click", closeUniverseTransitionModal);
    }
    if (els.universeTransitionBackdrop) {
      els.universeTransitionBackdrop.addEventListener("click", () => {
        const trans = app.table?.lastUniverseTransition;
        if (trans && trans.requiresConfirmation && !trans.allConfirmed) return;
        closeUniverseTransitionModal();
      });
    }

    bindPairTvModal();

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closePairTvModal();
        closeEventResultPopup();
        closeCardPreview();
        closeUniverseInfoModal();
        closeEventsTableModal();
        closeUseAbilityModal();
        closeRuptureModal();
        const trans = app.table?.lastUniverseTransition;
        if (!trans || !trans.requiresConfirmation || trans.allConfirmed) {
          closeUniverseTransitionModal();
        }
      }
    });
  }

  /* ===== MODO TV: tela só do tabuleiro (espectador, sem controles) ===== */
  let tvPickerTimer = null;
  let tvPairTimer = null;
  let activeTvPairCode = "";
  let qrScanStream = null;
  let qrScanRaf = null;

  function renderQrInto(el, text, cellSize = 6) {
    if (!el || typeof window.qrcode !== "function") return;
    try {
      const qr = window.qrcode(0, "M");
      qr.addData(String(text));
      qr.make();
      el.innerHTML = qr.createSvgTag({ cellSize, margin: 2, scalable: true });
    } catch {}
  }

  function syncTvLobbyOverlay() {
    const mystery = document.getElementById("tvRuptureMysteryOverlay");
    if (mystery) {
      const pr = app.table && app.table.pendingRupturePrompt;
      const showMystery = Boolean(app.tvMode && pr && pr.status === "awaiting_roll");
      mystery.classList.toggle("hidden", !showMystery);
      if (showMystery) {
        const txt = document.getElementById("tvRuptureMysteryText");
        if (txt) txt.textContent = `${pr.playerName || "Um agente"} caiu no Ponto de Ruptura (Casa ${pr.tileId ?? "?"})!`;
      }
    }
    const overlay = document.getElementById("tvLobbyOverlay");
    const cornerWidget = document.getElementById("tvCornerQrWidget");
    const isTvInRoom = Boolean(app.tvMode && app.room && app.room.code);
    const shouldShowLobbyQr = Boolean(isTvInRoom && app.room.status === "lobby");
    const shouldShowCornerQr = Boolean(isTvInRoom && app.room.status !== "lobby");

    if (cornerWidget) {
      cornerWidget.classList.toggle("hidden", !shouldShowCornerQr);
      cornerWidget.classList.toggle("is-postmatch", Boolean(isTvInRoom && app.room.status === "finished"));
      if (shouldShowCornerQr) {
        const cornerCodeEl = document.getElementById("tvCornerRoomCode");
        if (cornerCodeEl) cornerCodeEl.textContent = app.room.code;
        const cornerQrBox = document.getElementById("tvCornerQrBox");
        if (cornerQrBox && cornerQrBox.dataset.roomCode !== app.room.code) {
          cornerQrBox.dataset.roomCode = app.room.code;
          renderQrInto(cornerQrBox, `${location.origin}/?room=${app.room.code}`, 5);
        }
      }
    }

    if (!overlay) return;
    overlay.classList.toggle("hidden", !shouldShowLobbyQr);
    if (!shouldShowLobbyQr) return;

    const codeEl = document.getElementById("tvLobbyRoomCode");
    if (codeEl) codeEl.textContent = app.room.code;

    const qrBox = document.getElementById("tvLobbyQrBox");
    if (qrBox && qrBox.dataset.roomCode !== app.room.code) {
      qrBox.dataset.roomCode = app.room.code;
      renderQrInto(qrBox, `${location.origin}/?room=${app.room.code}`, 7);
    }

    const listEl = document.getElementById("tvLobbyPlayers");
    if (listEl) {
      const players = app.room.players || [];
      if (!players.length) {
        listEl.innerHTML = `<span class="tv-lobby-empty">Nenhum jogador conectado ainda...</span>`;
      } else {
        listEl.innerHTML = players
          .map((p) => {
            const st = p.ready ? "✅ Pronto" : p.hasChosenChar ? "🎭 Escolheu" : "⏳ Escolhendo";
            return `<div class="tv-lobby-player ${p.ready ? "ready" : ""}"><span>${escapeHtml(p.name)}</span><small>${st}</small></div>`;
          })
          .join("");
      }
    }
  }

  function stopTvPickerTimers() {
    if (tvPickerTimer) { clearInterval(tvPickerTimer); tvPickerTimer = null; }
    if (tvPairTimer) { clearInterval(tvPairTimer); tvPairTimer = null; }
  }

  async function tvJoin(code) {
    stopTvPickerTimers();
    activeTvPairCode = "";
    const picker = document.getElementById("tvPicker");
    if (picker) picker.remove();
    await connectToExistingRoom(code, "📺 TV", true);
    if (app.spectator && app.room) {
      setFullscreenBoardMode(true, true);
      syncTvLobbyOverlay();
    } else {
      showTvPicker();
    }
  }

  async function tvCreateRoom() {
    stopTvPickerTimers();
    activeTvPairCode = "";
    try {
      const data = await apiRequest("/api/rooms", {
        method: "POST",
        data: { nickname: "📺 TV", visibility: "open", asTv: true },
        retries: 1,
        timeoutMs: 10000,
      });
      const picker = document.getElementById("tvPicker");
      if (picker) picker.remove();
      app.roomCode = data.code;
      app.token = data.token;
      app.youId = null;
      app.spectator = true;
      setRoomIdentity(data.code, {
        token: data.token,
        playerId: null,
        name: "📺 TV",
        spectator: true,
        roomName: data.room?.roomName || `Sala ${data.code}`,
      });
      updateUrlWithRoom(data.code);
      applyServerPayload(data, true);
      switchView("game");
      setFullscreenBoardMode(true, true);
      syncTvLobbyOverlay();
      ensureRoomEventStream();
    } catch (err) {
      alert((err && err.message) || "Não foi possível criar a sala na TV.");
      showTvPicker();
    }
  }

  function showTvPicker() {
    document.body.classList.add("tv-mode");
    const overlay = document.getElementById("tvLobbyOverlay");
    if (overlay) overlay.classList.add("hidden");
    const cornerWidget = document.getElementById("tvCornerQrWidget");
    if (cornerWidget) cornerWidget.classList.add("hidden");
    let el = document.getElementById("tvPicker");
    if (el) return;
    el = document.createElement("div");
    el.id = "tvPicker";
    el.className = "tv-picker";
    el.innerHTML = `
      <h1>NEXUS: RUPTURA · MODO TV</h1>
      <div id="tvConnectPanel" class="tv-connect-panel">
        <div class="tv-connect-grid">
          <div class="tv-pair-box">
            <span class="tv-pair-label">AGUARDANDO SALA DO HOST</span>
            <div id="tvPairQrBox" class="tv-qr-box"></div>
            <strong id="tvPairCodeValue" class="tv-pair-code">····</strong>
            <small>1. No celular, crie uma nova sala.<br/>2. Clique em <b>Conectar Sala à TV</b> e leia este QR Code (ou digite os 4 dígitos).<br/>Assim que conectar, o QR Code da sala aparecerá aqui para todos os jogadores entrarem!</small>
          </div>
          <div class="tv-local-col">
            <span class="tv-pair-label">Salas abertas</span>
            <div id="tvRoomList" class="tv-room-list">Aguardando o Host criar uma sala...</div>
            <form id="tvCodeForm" class="tv-code-form">
              <input id="tvCodeInput" placeholder="ou digite o código da sala" autocomplete="off" />
              <button type="submit">Conectar</button>
            </form>
          </div>
        </div>
      </div>`;
    document.body.appendChild(el);

    const requestNewPairCode = async () => {
      try {
        const res = await apiRequest("/api/tv/pair", { method: "POST", retries: 1, timeoutMs: 6000 });
        if (res && res.pairCode) {
          activeTvPairCode = res.pairCode;
          const codeEl = document.getElementById("tvPairCodeValue");
          if (codeEl) codeEl.textContent = activeTvPairCode;
          const qrBox = document.getElementById("tvPairQrBox");
          if (qrBox) renderQrInto(qrBox, `nexus-tv:${activeTvPairCode}`, 6);
        }
      } catch {}
    };

    const checkPairStatus = async () => {
      if (!activeTvPairCode) return;
      try {
        const res = await apiRequest(`/api/tv/pair/${encodeURIComponent(activeTvPairCode)}`, { retries: 0, timeoutMs: 4000 });
        if (res && res.roomCode) {
          tvJoin(res.roomCode);
        }
      } catch (err) {
        if (err && err.status === 404) {
          activeTvPairCode = "";
          requestNewPairCode();
        }
      }
    };

    const refresh = async () => {
      try {
        const data = await apiRequest("/api/rooms", { retries: 0, timeoutMs: 5000 });
        const rooms = (data && data.rooms) || [];
        const box = document.getElementById("tvRoomList");
        if (!box) return;
        if (!rooms.length) {
          box.textContent = "Nenhuma sala aberta neste Wi-Fi. Aguardando o Host...";
          return;
        }
        box.innerHTML = "";
        rooms.forEach((r) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "tv-room-btn";
          b.textContent = `${r.roomName || "Sala"} · ${r.code} · ${r.playerCount} jogador(es)`;
          b.addEventListener("click", () => tvJoin(r.code));
          box.appendChild(b);
        });
      } catch {}
    };

    requestNewPairCode();
    refresh();
    stopTvPickerTimers();
    tvPickerTimer = setInterval(refresh, 3000);
    tvPairTimer = setInterval(checkPairStatus, 1200);

    el.querySelector("#tvCodeForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const code = parseRoomCodeFromInput(el.querySelector("#tvCodeInput").value);
      if (code) tvJoin(code);
    });
  }

  /* ===== CONECTAR TV PELO CELULAR (modal com link, leitor QR e código manual) ===== */
  function stopQrScanner() {
    if (qrScanRaf) { cancelAnimationFrame(qrScanRaf); qrScanRaf = null; }
    if (qrScanStream) {
      qrScanStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      qrScanStream = null;
    }
    const wrap = document.getElementById("qrScannerWrap");
    if (wrap) wrap.classList.add("hidden");
  }

  async function handleScannedQrPayload(rawText) {
    const text = String(rawText || "").trim();
    const fb = document.getElementById("pairTvFeedback");
    const showFb = (msg, ok = false) => {
      if (!fb) return;
      fb.textContent = msg;
      fb.classList.remove("hidden");
      fb.classList.toggle("success", ok);
    };

    // Caso 1: QR Code de pareamento da TV (nexus-tv:ABCD)
    const tvMatch = /^nexus-tv:([A-Z0-9]{4})$/i.exec(text) || /^([A-Z0-9]{4})$/i.exec(text);
    if (tvMatch) {
      const pairCode = tvMatch[1].toUpperCase();
      if (!app.roomCode || !app.token) {
        showFb(`Código da TV ${pairCode} lido! Crie ou entre em uma sala primeiro para conectar esta TV.`);
        return;
      }
      try {
        await apiRequest(`/api/tv/pair/${encodeURIComponent(pairCode)}/claim`, {
          method: "POST",
          token: app.token,
          data: { roomCode: app.roomCode },
          retries: 0,
          timeoutMs: 8000,
        });
        if (!app.tvMode) setHorizonMode(true);
        showFb("✅ TV conectada! Seu celular entrou no Modo Horizon.", true);
        setTimeout(closePairTvModal, 1400);
      } catch (err) {
        showFb((err && err.message) || "Não foi possível conectar a TV.");
      }
      return;
    }

    // Caso 2: QR Code de uma sala já aberta na TV (URL ?room=CODIGO ou código 6-12 chars)
    const roomCode = parseRoomCodeFromInput(text);
    if (roomCode) {
      closePairTvModal();
      if (!app.tvMode) setHorizonMode(true);
      const nick = app.nickname || (els.inpNickname && els.inpNickname.value.trim()) || "Agente";
      await connectToExistingRoom(roomCode, nick, false);
      return;
    }

    showFb("QR Code não reconhecido. Aponte para o QR Code do Nexus na TV.");
  }

  async function startQrScanner() {
    const wrap = document.getElementById("qrScannerWrap");
    const video = document.getElementById("qrScannerVideo");
    const canvas = document.getElementById("qrScannerCanvas");
    const fb = document.getElementById("pairTvFeedback");
    if (!wrap || !video || !canvas) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (fb) { fb.textContent = "Câmera indisponível neste navegador. Digite o código manualmente abaixo."; fb.classList.remove("hidden", "success"); }
      return;
    }
    try {
      stopQrScanner();
      qrScanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      video.srcObject = qrScanStream;
      await video.play();
      wrap.classList.remove("hidden");
      if (fb) fb.classList.add("hidden");

      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const tick = () => {
        if (!qrScanStream) return;
        if (video.readyState === video.HAVE_ENOUGH_DATA && typeof window.jsQR === "function") {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const hit = window.jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
          if (hit && hit.data) {
            stopQrScanner();
            handleScannedQrPayload(hit.data);
            return;
          }
        }
        qrScanRaf = requestAnimationFrame(tick);
      };
      qrScanRaf = requestAnimationFrame(tick);
    } catch {
      stopQrScanner();
      if (fb) { fb.textContent = "Não foi possível abrir a câmera. Permita o acesso ou digite o código abaixo."; fb.classList.remove("hidden", "success"); }
    }
  }

  function openPairTvModal(autoScan = false) {
    const modal = document.getElementById("pairTvModal");
    const inp = document.getElementById("inpPairTvCode");
    const fb = document.getElementById("pairTvFeedback");
    const fullLbl = document.getElementById("pairTvFullUrlLabel");
    if (!modal) return;
    if (fb) { fb.textContent = ""; fb.classList.add("hidden"); fb.classList.remove("success"); }
    if (inp) inp.value = "";
    if (fullLbl) fullLbl.textContent = `(${location.origin}/tv)`;
    modal.classList.remove("hidden");
    if (autoScan) startQrScanner();
  }

  function closePairTvModal() {
    stopQrScanner();
    const modal = document.getElementById("pairTvModal");
    if (modal) modal.classList.add("hidden");
  }

  /* ===== GERENCIAR SALA (MODAL DO HOST NO LOBBY) ===== */
  const HOST_ALT_UNIVERSES = [
    { id: "a-praga", name: "A Praga", color: "#4ade80" },
    { id: "ablon-13", name: "Ablon-13", color: "#fb923c" },
    { id: "overdrive", name: "Overdrive", color: "#22d3ee" },
    { id: "ira-de-gaia", name: "Ira de Gaia", color: "#c084fc" },
    { id: "elisia", name: "Elísia", color: "#facc15" },
  ];

  let hostSettingsDraft = {
    maxPlayers: 8,
    characterMode: "choose",
    allowedUniverses: HOST_ALT_UNIVERSES.map((u) => u.id),
  };

  function renderHostSettingsModalDraft() {
    const curCount = (app.room && app.room.players ? app.room.players.length : 1);
    const maxGrid = document.getElementById("hostMaxPlayersGrid");
    if (maxGrid) {
      maxGrid.innerHTML = [2, 3, 4, 5, 6, 7, 8]
        .map((n) => {
          const disabled = n < curCount;
          const active = hostSettingsDraft.maxPlayers === n;
          return `<button type="button" class="hs-num-btn ${active ? "active" : ""}" data-max-p="${n}" ${
            disabled ? "disabled" : ""
          }>${n}</button>`;
        })
        .join("");
      maxGrid.querySelectorAll("[data-max-p]").forEach((btn) => {
        btn.addEventListener("click", () => {
          hostSettingsDraft.maxPlayers = Number(btn.getAttribute("data-max-p")) || 8;
          renderHostSettingsModalDraft();
        });
      });
    }

    const btnChoose = document.getElementById("hsCharModeChoose");
    const btnRandom = document.getElementById("hsCharModeRandom");
    if (btnChoose) btnChoose.classList.toggle("active", hostSettingsDraft.characterMode !== "random");
    if (btnRandom) btnRandom.classList.toggle("active", hostSettingsDraft.characterMode === "random");

    const uniGrid = document.getElementById("hostUniversesGrid");
    const hintEl = document.getElementById("hsUniCountHint");
    const selectedSet = new Set(hostSettingsDraft.allowedUniverses);
    if (hintEl) {
      hintEl.textContent = `${selectedSet.size} selecionado(s) · mínimo 2`;
      hintEl.classList.toggle("is-invalid", selectedSet.size < 2);
    }
    if (uniGrid) {
      uniGrid.innerHTML = HOST_ALT_UNIVERSES.map((u) => {
        const checked = selectedSet.has(u.id);
        return `<button type="button" class="hs-uni-chip ${checked ? "active" : ""}" data-uni-id="${u.id}" style="--hs-ucol:${u.color}">
          <span class="hs-uni-check">${checked ? "✓" : ""}</span>
          <span>${u.name}</span>
        </button>`;
      }).join("");
      uniGrid.querySelectorAll("[data-uni-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const uid = btn.getAttribute("data-uni-id");
          if (selectedSet.has(uid)) {
            selectedSet.delete(uid);
          } else {
            selectedSet.add(uid);
          }
          hostSettingsDraft.allowedUniverses = Array.from(selectedSet);
          renderHostSettingsModalDraft();
        });
      });
    }
  }

  function openHostRoomSettingsModal() {
    if (!app.room || !app.isHost) return;
    const modal = document.getElementById("hostRoomSettingsModal");
    const inpName = document.getElementById("inpHostRoomName");
    const fb = document.getElementById("hostSettingsFeedback");
    if (!modal) return;
    if (fb) { fb.textContent = ""; fb.classList.add("hidden"); }
    if (inpName) inpName.value = app.room.roomName || "";
    hostSettingsDraft = {
      maxPlayers: Math.max(2, Math.min(8, Number(app.room.maxPlayers) || 8)),
      characterMode: app.room.characterMode === "random" ? "random" : "choose",
      allowedUniverses:
        Array.isArray(app.room.allowedUniverses) && app.room.allowedUniverses.length >= 2
          ? [...app.room.allowedUniverses]
          : HOST_ALT_UNIVERSES.map((u) => u.id),
    };
    renderHostSettingsModalDraft();
    modal.classList.remove("hidden");
  }

  function closeHostRoomSettingsModal() {
    const modal = document.getElementById("hostRoomSettingsModal");
    if (modal) modal.classList.add("hidden");
  }

  function bindHostRoomSettingsModal() {
    const btnOpen = document.getElementById("btnOpenHostSettings");
    const btnClose = document.getElementById("btnCloseHostSettings");
    const btnCancel = document.getElementById("btnCancelHostSettings");
    const backdrop = document.getElementById("hostRoomSettingsBackdrop");
    const form = document.getElementById("hostRoomSettingsForm");
    const btnChoose = document.getElementById("hsCharModeChoose");
    const btnRandom = document.getElementById("hsCharModeRandom");

    if (btnOpen) btnOpen.addEventListener("click", openHostRoomSettingsModal);
    if (btnClose) btnClose.addEventListener("click", closeHostRoomSettingsModal);
    if (btnCancel) btnCancel.addEventListener("click", closeHostRoomSettingsModal);
    if (backdrop) backdrop.addEventListener("click", closeHostRoomSettingsModal);
    if (btnChoose) btnChoose.addEventListener("click", () => { hostSettingsDraft.characterMode = "choose"; renderHostSettingsModalDraft(); });
    if (btnRandom) btnRandom.addEventListener("click", () => { hostSettingsDraft.characterMode = "random"; renderHostSettingsModalDraft(); });

    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fb = document.getElementById("hostSettingsFeedback");
        const inpName = document.getElementById("inpHostRoomName");
        if (hostSettingsDraft.allowedUniverses.length < 2) {
          if (fb) {
            fb.textContent = "Selecione pelo menos 2 universos alternativos (além de O Alerta).";
            fb.classList.remove("hidden");
          }
          return;
        }
        try {
          await sendCommand("lobby.updateRoomSettings", {
            roomName: inpName ? inpName.value.trim() : "",
            maxPlayers: hostSettingsDraft.maxPlayers,
            characterMode: hostSettingsDraft.characterMode,
            allowedUniverses: hostSettingsDraft.allowedUniverses,
          });
          closeHostRoomSettingsModal();
        } catch (err) {
          if (fb) {
            fb.textContent = (err && err.message) || "Não foi possível salvar as configurações.";
            fb.classList.remove("hidden");
          }
        }
      });
    }
  }

  function bindPairTvModal() {
    bindHostRoomSettingsModal();
    const btnLobby = document.getElementById("btnPairTv");
    const btnHz = document.getElementById("hzBtnPairTv");
    const btnEntryScan = document.getElementById("btnScanQrEntry");
    const btnClose = document.getElementById("btnClosePairTv");
    const backdrop = document.getElementById("pairTvBackdrop");
    const btnScan = document.getElementById("btnStartQrScan");
    const btnStopScan = document.getElementById("btnStopQrScan");
    const form = document.getElementById("pairTvForm");
    const inp = document.getElementById("inpPairTvCode");
    const fb = document.getElementById("pairTvFeedback");

    if (btnLobby) btnLobby.addEventListener("click", () => openPairTvModal(false));
    if (btnHz) btnHz.addEventListener("click", () => openPairTvModal(false));
    if (btnEntryScan) btnEntryScan.addEventListener("click", () => openPairTvModal(true));
    if (btnClose) btnClose.addEventListener("click", closePairTvModal);
    if (backdrop) backdrop.addEventListener("click", closePairTvModal);
    if (btnScan) btnScan.addEventListener("click", startQrScanner);
    if (btnStopScan) btnStopScan.addEventListener("click", stopQrScanner);

    if (inp) {
      inp.addEventListener("input", () => {
        inp.value = inp.value.replace(/[^0-9]/g, "").slice(0, 4);
      });
    }

    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const code = (inp ? inp.value : "").replace(/[^0-9]/g, "").slice(0, 4);
        if (code.length !== 4) {
          if (fb) { fb.textContent = "Digite os 4 números exibidos na TV."; fb.classList.remove("hidden", "success"); }
          return;
        }
        await handleScannedQrPayload(`nexus-tv:${code}`);
      });
    }
  }

  async function initTvMode() {
    app.tvMode = true;
    document.body.classList.add("tv-mode");
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    const fsPrompt = document.getElementById("tvFullscreenPrompt");
    if (fsPrompt && !fsEl) fsPrompt.classList.remove("hidden");
    const urlCode = parseRoomCodeFromInput(new URLSearchParams(location.search).get("room") || "");
    if (urlCode) {
      await tvJoin(urlCode);
    } else {
      showTvPicker();
    }
    pollLoop();
  }

  // Detector automático de viewport em tempo real (desconta barras de endereço mobile)
  function syncViewportLayout() {
    const vw = window.visualViewport ? window.visualViewport.width : window.innerWidth;
    const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    if (!vw || !vh) return;
    const rw = Math.round(vw);
    const rh = Math.round(vh);
    const root = document.documentElement;
    root.style.setProperty("--app-vw", `${rw}px`);
    root.style.setProperty("--app-vh", `${rh}px`);
    root.style.setProperty("--app-h", `${rh}px`);

    const isMobileLandscape = vh <= 500 && vw > vh;
    const isMobilePortrait = vw <= 600 && vh >= vw;
    const isCompactWidth = vw <= 920;
    const isDesktop = vw > 920 && vh > 500;

    document.body.classList.toggle("vp-mobile-landscape", isMobileLandscape);
    document.body.classList.toggle("vp-mobile-portrait", isMobilePortrait);
    document.body.classList.toggle("vp-compact-width", isCompactWidth);
    document.body.classList.toggle("vp-desktop", isDesktop);
  }

  function syncAppHeight() {
    syncViewportLayout();
  }

  function openMobileModePrompt() {
    const m = document.getElementById("mobileModePromptModal");
    if (m) m.classList.remove("hidden");
  }

  function closeMobileModePrompt() {
    const m = document.getElementById("mobileModePromptModal");
    if (m) m.classList.add("hidden");
  }

  function setupResponsiveTooltips() {
    let tipBox = document.getElementById("nexusFloatingTip");
    if (!tipBox) {
      tipBox = document.createElement("div");
      tipBox.id = "nexusFloatingTip";
      tipBox.className = "nexus-floating-tip hidden";
      document.body.appendChild(tipBox);
    }
    const showTip = (target) => {
      const text = target && target.getAttribute("data-tip");
      if (!text) return;
      tipBox.textContent = text;
      tipBox.classList.remove("hidden");
      const rect = target.getBoundingClientRect();
      const vw = window.innerWidth || 360;
      const vh = window.innerHeight || 640;
      const bw = Math.min(280, vw - 20);
      tipBox.style.maxWidth = `${bw}px`;
      const tipRect = tipBox.getBoundingClientRect();
      let left = rect.left + rect.width / 2 - tipRect.width / 2;
      left = Math.max(10, Math.min(vw - tipRect.width - 10, left));
      let top = rect.top - tipRect.height - 8;
      if (top < 10) top = Math.min(vh - tipRect.height - 10, rect.bottom + 8);
      tipBox.style.left = `${Math.round(left)}px`;
      tipBox.style.top = `${Math.round(top)}px`;
    };
    const hideTip = () => tipBox.classList.add("hidden");

    let lastTipTapAt = 0;
    document.addEventListener("mouseover", (e) => {
      if (Date.now() - lastTipTapAt < 500) return;
      const t = e.target.closest && e.target.closest(".nexus-term-tip");
      if (t) showTip(t);
    });
    document.addEventListener("mouseout", (e) => {
      if (Date.now() - lastTipTapAt < 500) return;
      if (e.target.closest && e.target.closest(".nexus-term-tip")) hideTip();
    });
    document.addEventListener("pointerdown", (e) => {
      const t = e.target.closest && e.target.closest(".nexus-term-tip");
      if (t) {
        lastTipTapAt = Date.now();
        e.stopPropagation();
        showTip(t);
      } else {
        hideTip();
      }
    });
    window.addEventListener("scroll", hideTip, { passive: true, capture: true });
  }

  function setupPwaInstall() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    let deferredPrompt = null;
    const btnInstall = document.getElementById("btnInstallPwa");
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredPrompt = e;
      if (btnInstall) btnInstall.classList.remove("hidden");
    });
    window.addEventListener("appinstalled", () => {
      deferredPrompt = null;
      if (btnInstall) btnInstall.classList.add("hidden");
    });
    if (btnInstall) {
      btnInstall.addEventListener("click", async () => {
        if (!deferredPrompt) return;
        deferredPrompt.prompt();
        await deferredPrompt.userChoice.catch(() => {});
        deferredPrompt = null;
        btnInstall.classList.add("hidden");
      });
    }
  }

  async function init() {
    syncViewportLayout();
    setupPwaInstall();
    setupResponsiveTooltips();
    window.addEventListener("resize", syncViewportLayout);
    window.addEventListener("orientationchange", () => {
      syncViewportLayout();
      setTimeout(syncViewportLayout, 250);
    });
    if (window.visualViewport) window.visualViewport.addEventListener("resize", syncViewportLayout);
    syncMobileDeviceClass();
    setupAudioUi();
    setupExtraUi();
    cacheElements();
    initSelectors();
    init3dCubeElement(els.cubeMoveDie1, false);
    init3dCubeElement(els.cubeMoveDie2, false);
    init3dCubeElement(els.cubeEventDie1, true);
    init3dCubeElement(els.cubeEventDie2, true);
    initGaiaDie();
    initDuelDie();
    init3dCubeElement(els.modalEventDie1, true);
    init3dCubeElement(els.modalEventDie2, true);
    bindEvents();

    if (location.pathname.toLowerCase() === "/tv") {
      await initTvMode();
      return;
    }

    try {
      app.horizonMode = isMobileViewport() && localStorage.getItem(HORIZON_MODE_KEY) === "1";
    } catch {
      app.horizonMode = false;
    }
    const btnChooseMobileHorizon = document.getElementById("btnChooseMobileHorizon");
    const btnChooseMobileBoard = document.getElementById("btnChooseMobileBoard");
    if (btnChooseMobileHorizon) {
      btnChooseMobileHorizon.addEventListener("click", () => {
        setHorizonMode(true);
        if (app.room) renderLobbyView();
        closeMobileModePrompt();
      });
    }
    if (btnChooseMobileBoard) {
      btnChooseMobileBoard.addEventListener("click", () => {
        setHorizonMode(false);
        if (app.room) renderLobbyView();
        closeMobileModePrompt();
      });
    }

    const guideModal = document.getElementById("projectGuideModal");
    const openGuide = () => {
      if (guideModal) guideModal.classList.remove("hidden");
    };
    const closeGuide = () => {
      if (guideModal) guideModal.classList.add("hidden");
    };
    ["btnOpenProjectGuideEntry", "btnOpenProjectGuideLobby", "btnOpenProjectGuideGame"].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.addEventListener("click", openGuide);
    });
    const btnCloseGuide = document.getElementById("btnCloseProjectGuide");
    const guideBackdrop = document.getElementById("projectGuideBackdrop");
    if (btnCloseGuide) btnCloseGuide.addEventListener("click", closeGuide);
    if (guideBackdrop) guideBackdrop.addEventListener("click", closeGuide);
    if (guideModal) {
      guideModal.querySelectorAll("[data-guide-tab]").forEach((tabBtn) => {
        tabBtn.addEventListener("click", () => {
          const target = tabBtn.getAttribute("data-guide-tab");
          guideModal.querySelectorAll("[data-guide-tab]").forEach((b) => b.classList.toggle("active", b === tabBtn));
          guideModal.querySelectorAll("[data-guide-panel]").forEach((p) => {
            p.classList.toggle("hidden", p.getAttribute("data-guide-panel") !== target);
          });
        });
      });
    }

    const mobDrawer = document.getElementById("mobileLobbyDrawer");
    const openMobDrawer = () => { if (mobDrawer) mobDrawer.classList.remove("hidden"); };
    const closeMobDrawer = () => { if (mobDrawer) mobDrawer.classList.add("hidden"); };
    const btnOpenMob = document.getElementById("btnOpenMobileLobbyDrawer");
    const btnCloseMob = document.getElementById("btnCloseMobileLobbyDrawer");
    const mobBackdrop = document.getElementById("mobileLobbyDrawerBackdrop");
    if (btnOpenMob) btnOpenMob.addEventListener("click", openMobDrawer);
    if (btnCloseMob) btnCloseMob.addEventListener("click", closeMobDrawer);
    if (mobBackdrop) mobBackdrop.addEventListener("click", closeMobDrawer);

    const bindMob = (id, fn) => {
      const b = document.getElementById(id);
      if (b) b.addEventListener("click", () => { closeMobDrawer(); fn(); });
    };
    bindMob("btnMobCopyCode", copyRoomCodeOnly);
    bindMob("btnMobCopyLink", copyRoomInviteLink);
    bindMob("btnMobPairTv", () => openPairTvModal(false));
    bindMob("btnMobOpenGuide", openGuide);
    bindMob("btnMobCloseSession", requestCloseRoomSession);
    bindMob("btnMobLeaveRoom", () => els.btnBackToDirectory && els.btnBackToDirectory.click());
    syncHorizonButtons();

    const savedNick = localStorage.getItem(NICKNAME_KEY) || "";
    if (savedNick) {
      els.inpNickname.value = savedNick;
      app.nickname = savedNick;
    }

    const urlCode = parseRoomCodeFromInput(new URLSearchParams(location.search).get("room") || "");
    if (urlCode) {
      els.inpRoomCode.value = urlCode;
      const savedIdentity = getRoomIdentity(urlCode);
      if (savedIdentity && savedIdentity.token) {
        await connectToExistingRoom(urlCode, savedIdentity.name, Boolean(savedIdentity.spectator), true);
        pollLoop();
        return;
      }
    }

    switchView("entry");
    const introAlreadyDone = localStorage.getItem(INTRO_DONE_KEY) === "1";
    showEntryStep(savedNick.length >= 2 && introAlreadyDone ? 3 : 1);
    pruneStaleSavedRooms();
    pollLoop();
    bindTrainingEvents();
  }

  /* ==========================================================================
     SALA DE TREINAMENTO INTERATIVA HOLOGRÁFICA (SETOR 04 · 30 CASAS · 6 ETAPAS)
     ========================================================================== */
  const TRAINING_RUPTURE_TILES = new Set([4, 10, 16, 22, 27]);
  const TRAINING_STEP_ORDER = [
    "roll_auto",
    "rupture_auto",
    "card_abilities",
    "universes_modulators",
    "actions_rules",
    "finish_run",
    "completed",
  ];

  function clearTrainingSpotlight() {
    document.querySelectorAll(".training-spotlight").forEach((el) => {
      el.classList.remove("training-spotlight");
    });
  }

  function setTrainingSpotlight(selectors = []) {
    clearTrainingSpotlight();
    if (!app.trainingMode) return;
    selectors.forEach((sel) => {
      const el = document.querySelector(sel);
      if (el) el.classList.add("training-spotlight");
    });
  }

  function openTrainingCharModal() {
    const modal = document.getElementById("trainingCharModal");
    const grid = document.getElementById("trainingCharGrid");
    if (!modal || !grid) return;
    grid.innerHTML = CHARACTERS.map((ch) => `
      <button type="button" class="training-char-card" data-train-char="${escapeHtml(ch.id)}" style="--tc-col:${ch.color}">
        <img src="${escapeHtml(ch.portrait || ch.avatar || ch.art)}" alt="${escapeHtml(ch.name)}" loading="lazy" />
        <span class="tcc-label" style="color:${ch.color}">Treinar com ${escapeHtml(ch.name)}</span>
      </button>
    `).join("");

    grid.querySelectorAll("[data-train-char]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.getAttribute("data-train-char");
        closeTrainingCharModal();
        if (cid) startTrainingSession(cid);
      });
    });

    modal.classList.remove("hidden");
  }

  function closeTrainingCharModal() {
    const modal = document.getElementById("trainingCharModal");
    if (modal) modal.classList.add("hidden");
  }

  function startTrainingSession(charId) {
    const ch = CHARACTERS.find((c) => c.id === charId) || CHARACTERS[0];
    const nick = (app.nickname || els.inpNickname?.value || "Agente").trim() || "Agente";
    closeRoomEventStream();

    app.trainingMode = true;
    app.trainingStep = "roll_auto";
    app.trainingHudCollapsed = false;
    app.trainingUniverseShown = false;
    app.spectator = false;
    app.tvMode = false;
    app.roomCode = "TREINO";
    app.token = "local_training";
    app.youId = "p_train";
    app.isHost = true;
    app.revision = 1;
    app.pawnRenderedTile = {};
    app.pawnSkipWalk = {};
    app.lastAnimatedEventSeqSeen = 0;
    app.lastRupturePromptSeqSeen = 0;
    app.lastUniverseTransitionSeqSeen = 0;

    const playerObj = {
      id: "p_train",
      ownerId: "p_train",
      name: nick,
      charId: ch.id,
      charName: ch.name,
      color: ch.color,
      hasChosenChar: true,
      wantsRandom: false,
      ready: true,
      position: 0,
      offsetX: 0,
      offsetY: 0,
      isZombie: false,
      pieces: 0,
      abilityUsed: false,
      awakeningUsed: false,
      lastRoll: null,
    };

    app.room = {
      code: "TREINO",
      roomName: "Simulador Holográfico",
      status: "started",
      hostId: "p_train",
      players: [playerObj],
    };

    app.table = {
      round: 1,
      activePlayerIndex: 0,
      activeUniverseId: "o-alerta",
      currentThemeId: "blueprint-escathon",
      diceCount: 1,
      diceValues: [1, 1],
      diceRotation: { d1: 1, d2: 1 },
      hasRolledThisTurn: false,
      lastDiceRollerId: null,
      lastDiceRollerName: null,
      activeRuptureAlert: null,
      pendingRupturePrompt: null,
      lastEventResult: null,
      lastEventRollSeq: 0,
      lastUniverseTransition: null,
      eventRollChallenge: null,
      finalIncursionPrompt: null,
      tokens: [],
      history: [{ text: `Simulador Holográfico iniciado com ${ch.name} (Meta: Casa 30).` }],
    };

    switchView("game");
    setFullscreenBoardMode(false, true);
    applyServerPayload({
      revision: 1,
      youId: "p_train",
      isHost: true,
      spectator: false,
      room: app.room,
      table: app.table,
    }, true);
    renderTrainingGuideHud();
  }

  function exitTrainingMode() {
    clearTrainingSpotlight();
    app.trainingMode = false;
    app.roomCode = "";
    app.token = "";
    app.room = null;
    app.table = null;
    app.youId = null;
    app.isHost = false;
    app.revision = -1;
    closeRuptureModal();
    closeUniverseTransitionModal();
    closeEventResultPopup();
    const hud = document.getElementById("trainingGuideHud");
    if (hud) hud.classList.add("hidden");
    setFullscreenBoardMode(false, true);
    switchView("entry");
    showEntryStep(3);
  }

  function pushTrainingState() {
    app.revision += 1;
    applyServerPayload({
      revision: app.revision,
      youId: "p_train",
      isHost: true,
      spectator: false,
      room: app.room,
      table: app.table,
    }, true);
    renderTrainingGuideHud();
  }

  function advanceTrainingStep(nextStep) {
    if (!app.trainingMode) return;
    app.trainingStep = nextStep;
    renderTrainingGuideHud();
  }

  function triggerTrainingUniverseTour(targetUid = "a-praga") {
    const t = app.table;
    if (!t) return;
    const nextUni = UNIVERSES.find((u) => u.id === targetUid) || UNIVERSES[1] || UNIVERSES[0];
    const prevUid = t.activeUniverseId || "o-alerta";
    const seq = (t.lastUniverseTransition?.seq || 0) + 1;
    t.activeUniverseId = nextUni.id;
    t.currentThemeId = "blueprint-escathon";
    t.lastUniverseTransition = {
      seq,
      fromUniverseId: prevUid,
      toUniverseId: nextUni.id,
      reason: "Simulação de Troca de Universo",
      requiresConfirmation: true,
      confirmedPlayerIds: [],
      allConfirmed: false,
      requiresDimensionalQuake: false,
    };
    app.trainingUniverseShown = true;
    t.history.unshift({ text: `Universo simulado alterado para ${nextUni.name}!` });
    if (app.trainingStep === "universes_modulators") {
      t.hasRolledThisTurn = false;
      app.trainingStep = "actions_rules";
    }
    pushTrainingState();
  }

  function triggerTrainingAutoEvent() {
    if (!app.trainingMode || !app.room || !app.table) return;
    const t = app.table;
    const p = app.room.players[0];
    if (!p) return;
    // Sorteia um evento demonstrativo (evita 2/12 no primeiro teste para mostrar o efeito de movimento)
    const d1 = Math.floor(Math.random() * 5) + 1;
    const d2 = Math.floor(Math.random() * 5) + 2;
    const sum = Math.min(11, Math.max(3, d1 + d2));
    const u = UNIVERSES.find((item) => item.id === t.activeUniverseId) || UNIVERSES[0];
    const ev = (u.events && u.events[sum]) || { title: "Evento Nexus", effect: "Energia dimensional aplicada automaticamente!" };
    const seq = (t.lastEventRollSeq || 0) + 1;
    t.lastEventRollSeq = seq;
    t.eventDiceValues = [d1, d2];
    t.eventDiceRotation = { d1, d2 };
    t.activeRuptureAlert = null;
    t.pendingRupturePrompt = null;
    t.lastEventResult = {
      seq,
      d1,
      d2,
      sum,
      universeId: u.id,
      rolledById: p.id,
      rolledByName: p.name,
      isRupture: false,
      title: ev.title,
      effect: ev.effect,
    };
    t.history.unshift({ text: `Evento Nexus #${sum} rolado automaticamente: ${ev.title}` });
    t.round += 1;
    t.hasRolledThisTurn = false;
    if (app.trainingStep === "rupture_auto") {
      app.trainingStep = "card_abilities";
    }
    pushTrainingState();
  }

  function handleTrainingCommand(type, payload = {}) {
    if (!app.trainingMode || !app.room || !app.table) return;
    const t = app.table;
    const p = app.room.players[0];
    if (!p) return;

    if (type === "table.setDiceCount") {
      t.diceCount = (payload.count ?? payload.diceCount) === 2 ? 2 : 1;
      pushTrainingState();
      return;
    }

    if (type === "table.rollMoveDice" || type === "table.rollMove") {
      let d1 = Math.floor(Math.random() * 6) + 1;
      let d2 = t.diceCount === 2 ? Math.floor(Math.random() * 6) + 1 : d1;
      let steps = t.diceCount === 2 ? Math.max(d1, d2) : d1;

      // Na etapa de Ruptura, calibra a rolagem para cair exatamente no próximo Ponto de Ruptura (?)
      if (app.trainingStep === "rupture_auto") {
        const nextRup = [4, 10, 16, 22, 27].find((id) => id > p.position);
        if (nextRup !== undefined) {
          const diff = nextRup - p.position;
          if (diff >= 1 && diff <= 6) {
            d1 = diff;
            d2 = t.diceCount === 2 ? Math.max(1, diff - 1) : diff;
            steps = diff;
          } else {
            p.position = Math.max(0, nextRup - 3);
            d1 = 3;
            d2 = 2;
            steps = 3;
          }
        }
      }

      t.diceValues = [d1, d2];
      t.diceRotation = { d1, d2 };
      t.hasRolledThisTurn = false;
      t.lastDiceRollerId = p.id;
      t.lastDiceRollerName = p.name;
      t.lastRollSeq = (t.lastRollSeq || 0) + 1;
      p.lastRoll = { count: t.diceCount, d1, d2, sum: steps };

      const prevPos = p.position;
      p.position = Math.min(30, prevPos + steps);
      t.history.unshift({
        text: `${p.name} rolou ${t.diceCount === 2 ? `${d1} | ${d2}` : d1} e realizou MOVIMENTO automático: Casa ${prevPos} → ${p.position}.`,
      });

      if (p.position >= 30) {
        p.position = 30;
        t.activeRuptureAlert = null;
        app.trainingStep = "completed";
        pushTrainingState();
        return;
      }

      if (app.trainingStep === "roll_auto") {
        t.round += 1;
        t.history.unshift({ text: `Turno encerrado automaticamente → Rodada ${t.round}.` });
        app.trainingStep = "rupture_auto";
        pushTrainingState();
        return;
      }

      if (TRAINING_RUPTURE_TILES.has(p.position) || app.trainingStep === "rupture_auto") {
        const rSeq = (t.activeRuptureAlert?.seq || 0) + 1;
        t.activeRuptureAlert = { seq: rSeq, tileId: p.position, playerId: p.id };
        pushTrainingState();
        // Dispara o Evento Nexus automaticamente após o peão chegar na casa (?)
        setTimeout(() => {
          triggerTrainingAutoEvent();
        }, 700);
        return;
      }

      t.round += 1;
      pushTrainingState();
      return;
    }

    if (type === "table.movePlayer" || type === "table.movePawn") {
      const nextPos =
        payload.tileId !== undefined
          ? Number(payload.tileId) || 0
          : (p.position || 0) + (Number(payload.delta) || 0);
      p.position = Math.max(0, Math.min(30, nextPos));
      if (p.position >= 30) {
        t.activeRuptureAlert = null;
        app.trainingStep = "completed";
      }
      pushTrainingState();
      return;
    }

    if (type === "table.nextTurn" || type === "table.endTurn") {
      t.round += 1;
      t.hasRolledThisTurn = false;
      pushTrainingState();
      return;
    }

    if (type === "table.activateRupturePoint" || type === "table.openRupturePrompt") {
      triggerTrainingAutoEvent();
      return;
    }

    if (type === "table.rollEventDice" || type === "table.rollEvent") {
      triggerTrainingAutoEvent();
      return;
    }

    if (type === "table.setUniverse") {
      const uid = payload.universeId || "a-praga";
      triggerTrainingUniverseTour(uid);
      return;
    }

    if (type === "table.toggleAbilityUsed" || type === "table.useAbility") {
      if (payload.kind === "awakening") {
        p.awakeningUsed = !p.awakeningUsed;
      } else {
        p.abilityUsed = !p.abilityUsed;
      }
      t.history.unshift({ text: `${p.name} testou ${payload.kind === "awakening" ? "o Despertar Nexus" : "sua Habilidade"} no simulador.` });
      if (app.trainingStep === "card_abilities") {
        app.trainingStep = "universes_modulators";
      }
      pushTrainingState();
      return;
    }

    if (type === "table.toggleZombie") {
      p.isZombie = !p.isZombie;
      pushTrainingState();
      return;
    }

    if (type === "table.confirmUniverseTransition") {
      if (t.lastUniverseTransition) {
        t.lastUniverseTransition.confirmedPlayerIds = [p.id];
        t.lastUniverseTransition.allConfirmed = true;
      }
      pushTrainingState();
      return;
    }

    if (type === "table.dismissEventPopup" || type === "table.eventChallengeClose") {
      t.eventRollChallenge = null;
      pushTrainingState();
    }
  }

  function renderTrainingGuideHud() {
    const hud = document.getElementById("trainingGuideHud");
    if (!hud) return;
    if (!app.trainingMode || !app.room || !app.table) {
      hud.classList.add("hidden");
      clearTrainingSpotlight();
      return;
    }
    hud.classList.remove("hidden");

    const p = app.room.players[0];
    const ch = CHARACTERS.find((c) => c.id === p?.charId) || CHARACTERS[0];
    const stepEl = document.getElementById("tghStepCounter");
    const progressEl = document.getElementById("tghProgressFill");
    const titleEl = document.getElementById("tghTitle");
    const objEl = document.getElementById("tghObjective");
    const textEl = document.getElementById("tghText");
    const extraEl = document.getElementById("tghExtra");
    const actionsEl = document.getElementById("tghActions");
    const bodyEl = document.getElementById("tghBody");
    if (bodyEl) bodyEl.classList.toggle("hidden", Boolean(app.trainingHudCollapsed));

    const stepsMeta = {
      roll_auto: {
        idx: 1,
        num: "Etapa 1/6",
        title: "1. Rolar Dado & Turno Automático",
        objective: "Clique diretamente no dado 3D destacado na barra esquerda",
        text: `Bem-vindo ao Simulador Holográfico com ${ch.name}! O jogo é totalmente automatizado: clique no dado 3D à esquerda para rolar. Seu peão avança sozinho na trilha e, ao final do efeito da casa, a vez passa automaticamente para o próximo jogador (não há botão de Passar Vez).`,
        extra: "",
        spotlight: ["#tableDiceClickArea"],
        actions: [],
      },
      rupture_auto: {
        idx: 2,
        num: "Etapa 2/6",
        title: "2. Pontos de Ruptura (?) Automáticos",
        objective: "Clique no dado 3D para cair em uma casa roxa (?)",
        text: `Você avançou para a Casa ${p.position}! Agora role novamente para cair em um Ponto de Ruptura (?). Ao parar nele durante um MOVIMENTO, os 2 Dados de Evento rolam automaticamente ao vivo na tela para todos e o efeito é aplicado sozinho!`,
        extra: ch.id === "orion"
          ? `<strong>Dica do Orion:</strong> Na partida real, como Orion tem habilidade constante, o jogo pergunta somente para você se deseja ativar ou ignorar o Evento.`
          : "",
        spotlight: ["#tableDiceClickArea"],
        actions: [],
      },
      card_abilities: {
        idx: 3,
        num: "Etapa 3/6",
        title: "3. Carta 3D & Despertar Nexus",
        objective: "Passe o mouse na sua Carta à esquerda para dar zoom ou clique para virar",
        text: `A carta oficial do seu agente exibe suas duas habilidades o tempo todo: passe o mouse para ampliar em alta definição e clique na carta para virá-la. O Despertar Nexus é desbloqueado na 1ª troca de universo.`,
        extra: `<strong>Comum:</strong> ${escapeHtml(ch.ability)}<br/><strong>Despertar Nexus:</strong> ${escapeHtml(ch.awakening)}`,
        spotlight: ["#btnHeroCardFlip"],
        actions: [{ id: "btnTrainSkipStep", label: "Próxima Etapa →", cls: "btn-secondary btn-xs" }],
      },
      universes_modulators: {
        idx: 4,
        num: "Etapa 4/6",
        title: "4. Moduladores & Os 6 Universos",
        objective: "Clique em \"Ler Moduladores\", \"Eventos\" ou simule uma Troca de Universo",
        text: `Cada universo transforma o tabuleiro, as regras e os eventos automaticamente! Use "Ler Moduladores" para ver as regras ativas, "Eventos" para consultar a tabela (2 a 12) e "⇄" para testar outro universo.`,
        extra: `<strong>O Alerta:</strong> corrida até 80 · <strong>A Praga:</strong> Paciente Zero + Zumbis (2D) · <strong>Ablon-13:</strong> Pânico (soma 2D6) + 6 peças do Canhão · <strong>Overdrive:</strong> 2 peças + colisões · <strong>Elísia:</strong> duelos · <strong>Ira de Gaia:</strong> cataclismas automáticos.`,
        spotlight: ["#btnOpenUniverseInfo", "#btnOpenEventsTable", "#btnChangeUniverse"],
        actions: [
          { id: "btnTrainUniverse", label: "Simular Troca de Universo", cls: "btn-primary btn-xs" },
          { id: "btnTrainSkipStep", label: "Próxima Etapa →", cls: "btn-secondary btn-xs" },
        ],
      },
      actions_rules: {
        idx: 5,
        num: "Etapa 5/6",
        title: "5. Movimento vs Avanço, Recuo e Troca",
        objective: "Leia a regra de ouro das casas especiais e siga para a reta final",
        text: `No Nexus: Ruptura existem 4 ações de posição: apenas o MOVIMENTO (rolar o dado no seu turno) ativa casas especiais (?). Efeitos de AVANÇO, RECUO e TROCA nunca ativam casas. A quantidade de dados (1D ou 2D) também é ajustada automaticamente pelo jogo conforme o universo ou estado do agente.`,
        extra: `<strong>Dica:</strong> Como Zumbi (A Praga) você rola 2 dados e escolhe qual valor usar; em Ablon-13 (Pânico) você anda automaticamente a soma dos 2 dados!`,
        spotlight: [],
        actions: [{ id: "btnTrainSkipStep", label: "Ir para Etapa Final →", cls: "btn-primary btn-xs" }],
      },
      finish_run: {
        idx: 6,
        num: "Etapa 6/6",
        title: "6. Chegue à Casa 30 (META)",
        objective: "Clique no dado 3D até cruzar a casa verde META (Casa 30)",
        text: `Excelente! Agora continue rolando o dado 3D — o movimento e a passagem de turno acontecem automaticamente — até cruzar a Casa 30 (META) e concluir seu treinamento holográfico.`,
        extra: "",
        spotlight: ["#tableDiceClickArea"],
        actions: [{ id: "btnTrainFinishNow", label: "Pular para a Casa 30 (META)", cls: "btn-primary btn-xs" }],
      },
      completed: {
        idx: 6,
        num: "Concluído ✓",
        title: "Treinamento Concluído!",
        objective: "Você dominou o fluxo automatizado de Nexus: Ruptura!",
        text: `Parabéns, ${escapeHtml(p.name)}! Você já domina o movimento automático, Eventos Nexus ao vivo, Carta 3D do Agente, Moduladores e os 6 Universos. Agora é só criar uma sala ou conectar à TV e jogar!`,
        extra: "",
        spotlight: [],
        actions: [
          { id: "btnTrainFinishGoPlay", label: "Ir para os Setores", cls: "btn-primary btn-xs" },
          { id: "btnTrainPickAnother", label: "Treinar com Outro Agente", cls: "btn-secondary btn-xs" },
        ],
      },
    };

    const meta = stepsMeta[app.trainingStep] || stepsMeta.roll_auto;
    if (stepEl) stepEl.textContent = meta.num;
    if (progressEl) progressEl.style.width = `${Math.min(100, (meta.idx / 6) * 100)}%`;
    if (titleEl) titleEl.textContent = meta.title;
    if (objEl) {
      if (meta.objective) {
        objEl.textContent = `▶ ${meta.objective}`;
        objEl.classList.remove("hidden");
      } else {
        objEl.classList.add("hidden");
      }
    }
    if (textEl) textEl.textContent = meta.text;
    if (extraEl) {
      if (meta.extra) {
        extraEl.innerHTML = meta.extra;
        extraEl.classList.remove("hidden");
      } else {
        extraEl.innerHTML = "";
        extraEl.classList.add("hidden");
      }
    }

    setTrainingSpotlight(app.trainingHudCollapsed ? [] : meta.spotlight || []);

    if (actionsEl) {
      const nextIdx = TRAINING_STEP_ORDER.indexOf(app.trainingStep) + 1;
      const hasSkip =
        meta.actions.every((a) => a.id !== "btnTrainSkipStep") &&
        app.trainingStep !== "completed" &&
        app.trainingStep !== "finish_run";
      const allActions = [
        ...meta.actions,
        ...(hasSkip ? [{ id: "btnTrainSkipStep", label: "Pular etapa →", cls: "btn-ghost btn-xs" }] : []),
      ];
      actionsEl.innerHTML = allActions
        .map((a) => `<button type="button" id="${a.id}" class="${a.cls}">${a.label}</button>`)
        .join("");

      const bEv = document.getElementById("btnTrainOpenEvent");
      if (bEv) bEv.addEventListener("click", () => openRuptureModal());
      const bUni = document.getElementById("btnTrainUniverse");
      if (bUni) bUni.addEventListener("click", () => triggerTrainingUniverseTour("a-praga"));
      const bSkip = document.getElementById("btnTrainSkipStep");
      if (bSkip && nextIdx < TRAINING_STEP_ORDER.length) {
        bSkip.addEventListener("click", () => {
          const next = TRAINING_STEP_ORDER[nextIdx];
          if (next === "finish_run" || next === "rupture_auto") app.table.hasRolledThisTurn = false;
          advanceTrainingStep(next);
        });
      }
      const bFinishNow = document.getElementById("btnTrainFinishNow");
      if (bFinishNow) bFinishNow.addEventListener("click", () => handleTrainingCommand("table.movePlayer", { tileId: 30 }));
      const bFinish = document.getElementById("btnTrainFinishGoPlay");
      if (bFinish) bFinish.addEventListener("click", () => exitTrainingMode());
      const bOther = document.getElementById("btnTrainPickAnother");
      if (bOther) bOther.addEventListener("click", () => openTrainingCharModal());
    }
  }

  function bindTrainingEvents() {
    const btnEntry = document.getElementById("btnStartTrainingEntry");
    if (btnEntry) btnEntry.addEventListener("click", openTrainingCharModal);
    const btnClose = document.getElementById("btnCloseTrainingCharModal");
    if (btnClose) btnClose.addEventListener("click", closeTrainingCharModal);
    const backdrop = document.getElementById("trainingCharBackdrop");
    if (backdrop) backdrop.addEventListener("click", closeTrainingCharModal);
    const btnExit = document.getElementById("btnExitTraining");
    if (btnExit) btnExit.addEventListener("click", exitTrainingMode);
    const btnToggle = document.getElementById("btnToggleTrainingHud");
    if (btnToggle) {
      btnToggle.addEventListener("click", () => {
        app.trainingHudCollapsed = !app.trainingHudCollapsed;
        btnToggle.textContent = app.trainingHudCollapsed ? "▸" : "▾";
        renderTrainingGuideHud();
      });
    }
    const btnHzRotate = document.getElementById("hzBtnRotate");
    if (btnHzRotate) {
      btnHzRotate.addEventListener("click", toggleHorizonOrientation);
    }

    // Detecta cliques na Carta 3D e nos botões de Moduladores/Eventos para avançar automaticamente o tutorial
    document.addEventListener("click", (ev) => {
      if (!app.trainingMode || !app.table) return;
      const target = ev.target;
      if (!target || typeof target.closest !== "function") return;
      if (app.trainingStep === "card_abilities" && target.closest("#btnHeroCardFlip")) {
        setTimeout(() => {
          if (app.trainingMode && app.trainingStep === "card_abilities") {
            advanceTrainingStep("universes_modulators");
          }
        }, 650);
      } else if (
        app.trainingStep === "universes_modulators" &&
        (target.closest("#btnOpenUniverseInfo") || target.closest("#btnOpenEventsTable"))
      ) {
        setTimeout(() => {
          if (app.trainingMode && app.trainingStep === "universes_modulators") {
            app.table.hasRolledThisTurn = false;
            advanceTrainingStep("actions_rules");
          }
        }, 350);
      }
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
