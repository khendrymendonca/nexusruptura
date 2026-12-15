/**
 * NEXUS: RUPTURA VIRTUAL — Motor Offline Local (PWA Sem Internet)
 * Simula integralmente sala, lobby, turno, dados 3D, eventos 2D6,
 * transições de universo, cataclismas, duelos e condições de vitória
 * localmente no navegador sem depender de servidor ou conexão.
 */
(function () {
  "use strict";

  const CHAR_COLORS = {
    orion: { name: "Orion", colorName: "Azul", color: "#38bdf8" },
    nyx: { name: "Nyx", colorName: "Preto", color: "#94a3b8" },
    altair: { name: "Altair", colorName: "Marrom", color: "#d97706" },
    lyra: { name: "Lyra", colorName: "Verde", color: "#22c55e" },
    firestar: { name: "Firestar", colorName: "Amarelo", color: "#facc15" },
    nebula: { name: "Nebula", colorName: "Branco", color: "#f8fafc" },
    paradox: { name: "Paradox", colorName: "Vermelho", color: "#ef4444" },
    venus: { name: "Venus", colorName: "Rosa", color: "#ec4899" },
  };

  const UNIVERSE_THEMES = {
    "o-alerta": "multiverso-original",
    "ablon-13": "ablon-13",
    "a-praga": "a-praga",
    overdrive: "overdrive",
    elisia: "elisia",
    "ira-de-gaia": "ira-de-gaia",
  };

  const UNIVERSE_NAMES = {
    "o-alerta": "O Alerta",
    "ablon-13": "Ablon-13",
    "a-praga": "A Praga",
    overdrive: "Overdrive",
    elisia: "Elísia",
    "ira-de-gaia": "Ira de Gaia",
  };

  const GAIA_FACES = {
    1: { kind: "terremoto", icon: "🌋", title: "Terremoto", effect: "Todos os jogadores sofrem abalo sísmico nas casas." },
    2: { kind: "vulcao", icon: "🌋", title: "Erupção Vulcânica", effect: "Se ao rolar o dado cair em uma casa ímpar, volta 2 casas." },
    3: { kind: "vulcao", icon: "🌋", title: "Erupção Vulcânica", effect: "Se ao rolar o dado cair em uma casa ímpar, volta 2 casas." },
    4: { kind: "tsunami", icon: "🌊", title: "Tsunami", effect: "Pontos de Ruptura e casas especiais ficam molhados e desativados." },
    5: { kind: "tsunami", icon: "🌊", title: "Tsunami", effect: "Pontos de Ruptura e casas especiais ficam molhados e desativados." },
    6: { kind: "tornado", icon: "🌪️", title: "Tornado", effect: "Recue o valor rolado no dado de movimento nesta rodada." },
  };

  const RUPTURE_TILES = new Set([5, 10, 15, 20, 25, 35, 40, 45, 50, 55, 60, 65, 70, 75]);
  const FACE_ROTATIONS = {
    1: { x: 0, y: 0 },
    2: { x: 0, y: 180 },
    3: { x: 0, y: -90 },
    4: { x: 0, y: 90 },
    5: { x: -90, y: 0 },
    6: { x: 90, y: 0 },
  };

  function randomSpin(val) {
    const base = FACE_ROTATIONS[val] || { x: 0, y: 0 };
    const sx = (Math.floor(Math.random() * 2) + 2) * 360;
    const sy = (Math.floor(Math.random() * 2) + 2) * 360;
    return { x: base.x + sx, y: base.y + sy };
  }

  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  let state = null;

  function addHist(text, type = "info") {
    if (!state) return;
    state.room.table.history.unshift({
      id: Math.random().toString(36).slice(2, 10),
      time: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      text,
      type,
    });
    if (state.room.table.history.length > 60) state.room.table.history.length = 60;
  }

  function spawnTokensForUniverse(uid) {
    if (uid !== "ablon-13" && uid !== "overdrive") return [];
    const pool = [];
    for (let i = 4; i <= 76; i++) {
      if (!RUPTURE_TILES.has(i) && i !== 30) pool.push(i);
    }
    const picked = shuffle(pool).slice(0, 6).sort((a, b) => a - b);
    return picked.map((tileId, idx) => ({ id: `tok_${idx}_${tileId}`, tileId, collected: false }));
  }

  function checkVictory() {
    const r = state.room;
    const t = r.table;
    if (r.status !== "started" || t.matchResult) return;
    const uid = t.activeUniverseId;
    const activePlayers = r.players.filter((p) => p.hasChosenChar);
    if (!activePlayers.length) return;

    const finisher = activePlayers.find((p) => !p.eliminated && !p.isZombie && p.position >= 80);
    if (uid === "ablon-13") {
      const alive = activePlayers.filter((p) => !p.eliminated);
      const held = activePlayers.reduce((s, p) => s + (p.pieces || 0), 0);
      if (alive.length === 0) {
        t.matchResult = { outcome: "defeat", headline: "DERROTA — TODOS ELIMINADOS", reason: "O meteoro destruiu todos os agentes em Ablon-13." };
        r.status = "finished";
        return;
      }
      if (finisher && held >= 6) {
        t.matchResult = { outcome: "victory", headline: "VITÓRIA DA EQUIPE!", reason: `${finisher.name} alcançou a Casa 80 com o Canhão completo (6/6 peças)!` };
        r.status = "finished";
      }
      return;
    }

    if (uid === "a-praga") {
      const survivors = activePlayers.filter((p) => !p.isZombie && !p.eliminated);
      if (survivors.length === 0) {
        t.matchResult = { outcome: "zombies_win", headline: "OS ZUMBIS VENCERAM!", reason: "Todos os agentes foram infectados em A Praga." };
        r.status = "finished";
        return;
      }
      if (finisher) {
        t.matchResult = { outcome: "victory", winnerName: finisher.name, headline: `${finisher.name.toUpperCase()} VENCEU!`, reason: "Sobrevivente alcançou a Casa 80!" };
        r.status = "finished";
      }
      return;
    }

    if (finisher) {
      t.matchResult = {
        outcome: "victory",
        winnerName: finisher.name,
        headline: `${finisher.name.toUpperCase()} VENCEU!`,
        reason: `${finisher.name} alcançou a Casa 80 em ${UNIVERSE_NAMES[uid] || uid}!`,
      };
      r.status = "finished";
    }
  }

  function applyUniverseChange(nextUid) {
    const t = state.room.table;
    t.activeUniverseId = nextUid;
    t.currentThemeId = UNIVERSE_THEMES[nextUid] || "multiverso-original";
    t.meteorPosition = 0;
    t.duel = null;
    t.activeCataclysm = null;
    t.cataclysmPending = nextUid === "ira-de-gaia";
    t.blackTokens = spawnTokensForUniverse(nextUid);
    addHist(`Universo alterado para ${UNIVERSE_NAMES[nextUid] || nextUid}.`, "universe");
  }

  function payloadSnapshot() {
    state.revision += 1;
    return {
      room: JSON.parse(JSON.stringify(state.room)),
      table: JSON.parse(JSON.stringify(state.room.table)),
      revision: state.revision,
      youId: state.youId,
      isHost: true,
      spectator: false,
      offlineMode: true,
    };
  }

  window.NexusOfflineEngine = {
    isActive() {
      return Boolean(state);
    },

    reset() {
      state = null;
    },

    startOfflineRoom({ hostName = "Agente", teamName = "Equipe Offline", characterMode = "choice" } = {}) {
      const cleanName = String(hostName || "Agente").trim().slice(0, 20) || "Agente";
      const cleanTeam = String(teamName || "").trim().slice(0, 28) || `Equipe ${cleanName}`;
      const youId = "offline_p1";
      const deck = shuffle(["ablon-13", "a-praga", "overdrive", "elisia", "ira-de-gaia"]);
      state = {
        revision: 1,
        youId,
        room: {
          code: "OFFL",
          roomName: cleanTeam,
          status: "lobby",
          characterMode,
          hostId: youId,
          players: [
            {
              id: youId,
              name: cleanName,
              charId: null,
              hasChosenChar: false,
              ready: false,
              isLocal: true,
              position: 0,
              pieces: 0,
              isZombie: false,
              zombieReverse: false,
              eliminated: false,
              abilityUsed: false,
              awakeningUsed: false,
              copiedAwakeningFrom: null,
              lastRoll: null,
              color: "#38bdf8",
            },
          ],
          table: {
            round: 1,
            activePlayerIndex: 0,
            isPlaytestMode: false,
            activeUniverseId: "o-alerta",
            currentThemeId: "multiverso-original",
            universeChangesCount: 0,
            universeDeck: deck,
            convergence30Used: false,
            lastUniverseTransition: null,
            pendingRupturePrompt: null,
            activeRuptureAlert: null,
            pendingLandingHighlight: null,
            finalIncursionPrompt: null,
            eventRollChallenge: null,
            duel: null,
            activeCataclysm: null,
            cataclysmPending: false,
            cataclysmDie: { rotation: { x: 0, y: 0 } },
            diceCount: 1,
            diceValues: [1, 6],
            diceRotation: { d1: { x: 0, y: 0 }, d2: { x: 0, y: 0 } },
            lastMoveSteps: 1,
            lastRollSeq: 0,
            lastDiceRollerName: null,
            lastDiceRollerId: null,
            eventDiceValues: [3, 4],
            eventDiceRotation: { d1: { x: 0, y: 0 }, d2: { x: 0, y: 0 } },
            lastEventRollSeq: 0,
            lastEventResult: null,
            meteorPosition: 0,
            blackTokens: [],
            recentRolls: [],
            matchResult: null,
            rematchVote: null,
            history: [
              {
                id: "off_init",
                time: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
                text: `Modo Offline iniciado por ${cleanName}. Adicione jogadores locais ou inicie a partida.`,
                type: "system",
              },
            ],
          },
        },
      };
      return payloadSnapshot();
    },

    execute(type, cmd = {}) {
      if (!state) return null;
      const r = state.room;
      const t = r.table;
      const findPlayer = (pid) => r.players.find((p) => p.id === pid) || r.players[0];

      switch (type) {
        case "lobby.setCharMode": {
          r.characterMode = cmd.mode === "random" ? "random" : "choice";
          break;
        }

        case "lobby.selectChar": {
          const target = findPlayer(cmd.asPlayerId || state.youId);
          if (!target) break;
          if (cmd.randomChoice) {
            target.charId = null;
            target.wantsRandom = true;
            target.hasChosenChar = true;
            target.ready = true;
            target.color = "#38bdf8";
          } else {
            const c = CHAR_COLORS[cmd.charId] || CHAR_COLORS.orion;
            target.charId = cmd.charId;
            target.wantsRandom = false;
            target.hasChosenChar = true;
            target.color = c.color;
          }
          break;
        }

        case "lobby.toggleReady": {
          const target = findPlayer(cmd.asPlayerId || state.youId);
          if (target) target.ready = !target.ready;
          break;
        }

        case "lobby.addLocalPlayer": {
          if (r.players.length >= 8) break;
          const idx = r.players.length + 1;
          const nm = String(cmd.name || `Agente ${idx}`).trim().slice(0, 20) || `Agente ${idx}`;
          const newId = `offline_p${Date.now()}_${idx}`;
          r.players.push({
            id: newId,
            name: nm,
            charId: null,
            hasChosenChar: false,
            ready: false,
            isLocal: true,
            position: 0,
            pieces: 0,
            isZombie: false,
            zombieReverse: false,
            eliminated: false,
            abilityUsed: false,
            awakeningUsed: false,
            copiedAwakeningFrom: null,
            lastRoll: null,
            color: "#38bdf8",
          });
          break;
        }

        case "lobby.removeLocalPlayer": {
          if (r.players.length <= 1) break;
          r.players = r.players.filter((p) => p.id !== cmd.playerId || p.id === state.youId);
          break;
        }

        case "lobby.startGame": {
          const allChars = shuffle(Object.keys(CHAR_COLORS));
          const used = new Set(r.players.map((p) => p.charId).filter(Boolean));
          r.players.forEach((p) => {
            if (!p.charId || r.characterMode === "random" || p.wantsRandom) {
              const avail = allChars.find((cid) => !used.has(cid)) || allChars[0];
              used.add(avail);
              p.charId = avail;
            }
            const c = CHAR_COLORS[p.charId] || CHAR_COLORS.orion;
            p.color = c.color;
            p.hasChosenChar = true;
            p.ready = true;
            p.position = 0;
            p.pieces = 0;
            p.lastRoll = null;
          });
          r.players = shuffle(r.players);
          r.status = "started";
          t.round = 1;
          t.activePlayerIndex = 0;
          addHist("Partida Offline iniciada!", "system");
          break;
        }

        case "table.setUniverse": {
          if (cmd.universeId && UNIVERSE_NAMES[cmd.universeId]) {
            applyUniverseChange(cmd.universeId);
          }
          break;
        }

        case "table.setTheme": {
          if (cmd.themeId) t.currentThemeId = cmd.themeId;
          break;
        }

        case "table.setDiceCount": {
          t.diceCount = cmd.count === 2 ? 2 : 1;
          break;
        }

        case "table.rollMoveDice": {
          const roller = findPlayer(cmd.asPlayerId || r.players[t.activePlayerIndex]?.id);
          if (!roller) break;
          if (cmd.count === 1 || cmd.count === 2) t.diceCount = cmd.count;
          else if (roller.isZombie) t.diceCount = 2;
          const d1 = Math.floor(Math.random() * 6) + 1;
          const d2 = Math.floor(Math.random() * 6) + 1;
          const sum = t.diceCount === 2 ? d1 + d2 : d1;
          t.diceValues = [d1, d2];
          t.diceRotation = { d1: randomSpin(d1), d2: randomSpin(d2) };
          t.lastRollSeq = (t.lastRollSeq || 0) + 1;
          t.lastMoveSteps = sum;
          t.lastDiceRollerName = roller.name;
          t.lastDiceRollerId = roller.id;
          roller.lastRoll = { count: t.diceCount, d1, d2, sum, seq: t.lastRollSeq };
          t.pendingLandingHighlight = { playerId: roller.id, steps: sum, seq: t.lastRollSeq };
          addHist(`${roller.name} rolou ${t.diceCount === 2 ? `${d1} | ${d2}` : d1}.`, "roll");
          break;
        }

        case "table.movePlayer": {
          const target = findPlayer(cmd.playerId || r.players[t.activePlayerIndex]?.id);
          if (!target) break;
          const oldPos = target.position || 0;
          let nextPos = oldPos;
          if (typeof cmd.tileId === "number") nextPos = cmd.tileId;
          else if (typeof cmd.delta === "number") nextPos = oldPos + cmd.delta;
          nextPos = Math.max(0, Math.min(80, nextPos));
          target.position = nextPos;
          t.pendingLandingHighlight = null;

          // Coleta automática de peças (Ablon-13 / Overdrive)
          const tok = (t.blackTokens || []).find((tk) => !tk.collected && tk.tileId === nextPos);
          if (tok) {
            tok.collected = true;
            target.pieces = (target.pieces || 0) + 1;
            addHist(`${target.name} coletou uma peça na Casa ${nextPos}!`, "highlight");
          }

          // Ponto de Ruptura (?) ou Convergência (30)
          const isTsunamiWet = t.activeUniverseId === "ira-de-gaia" && t.activeCataclysm?.kind === "tsunami";
          if (!isTsunamiWet && !target.isZombie && (RUPTURE_TILES.has(nextPos) || (nextPos === 30 && !t.convergence30Used))) {
            t.activeRuptureAlert = {
              playerId: target.id,
              playerName: target.name,
              tileId: nextPos,
              seq: (t.lastRollSeq || 0) + Date.now(),
            };
          }
          addHist(`${target.name} moveu de ${oldPos} para Casa ${nextPos}.`, "move");
          checkVictory();
          break;
        }

        case "table.nextTurn": {
          if (!r.players.length) break;
          const nextIdx = (t.activePlayerIndex + 1) % r.players.length;
          if (nextIdx === 0) {
            t.round = (t.round || 1) + 1;
            if (t.activeUniverseId === "ira-de-gaia") t.cataclysmPending = true;
            if (t.activeUniverseId === "ablon-13") t.meteorPosition = Math.min(12, (t.meteorPosition || 0) + 1);
            addHist(`Início da Rodada ${t.round}.`, "system");
          }
          t.activePlayerIndex = nextIdx;
          t.pendingLandingHighlight = null;
          t.activeRuptureAlert = null;
          const nextP = r.players[nextIdx];
          if (nextP) {
            nextP.lastRoll = null;
            addHist(`Vez de ${nextP.name} (Rodada ${t.round}).`, "turn");
          }
          break;
        }

        case "table.activateRupturePoint": {
          const ap = r.players[t.activePlayerIndex];
          const p = findPlayer(t.activeRuptureAlert?.playerId || ap?.id);
          const tileId = t.activeRuptureAlert?.tileId || p?.position || 0;
          t.pendingRupturePrompt = {
            playerId: p.id,
            playerName: p.name,
            tileId,
            status: "awaiting_roll",
            seq: Date.now(),
          };
          break;
        }

        case "table.rollEventDice": {
          const d1 = Math.floor(Math.random() * 6) + 1;
          const d2 = Math.floor(Math.random() * 6) + 1;
          const sum = d1 + d2;
          const prompt = t.pendingRupturePrompt;
          const roller = findPlayer(prompt?.playerId || r.players[t.activePlayerIndex]?.id);
          t.eventDiceValues = [d1, d2];
          t.eventDiceRotation = { d1: randomSpin(d1), d2: randomSpin(d2) };
          t.lastEventRollSeq = (t.lastEventRollSeq || 0) + 1;
          const isRupture = sum === 2 || sum === 12;
          t.lastEventResult = {
            seq: t.lastEventRollSeq,
            d1,
            d2,
            sum,
            universeId: t.activeUniverseId,
            rolledById: roller?.id,
            rolledByName: roller?.name || "Agente",
            tileId: prompt?.tileId ?? roller?.position ?? 0,
            isRupture,
          };
          t.pendingRupturePrompt = null;
          t.activeRuptureAlert = null;
          addHist(`${roller?.name || "Agente"} rolou Evento Nexus: ${d1} + ${d2} = ${sum}.`, "event");
          if (isRupture && (t.universeChangesCount || 0) < 2 && t.universeDeck.length) {
            const nextUid = t.universeDeck.shift();
            t.universeChangesCount = (t.universeChangesCount || 0) + 1;
            applyUniverseChange(nextUid);
          }
          break;
        }

        case "table.dismissRupturePrompt": {
          t.pendingRupturePrompt = null;
          t.activeRuptureAlert = null;
          break;
        }

        case "table.rollCataclysm": {
          const face = Math.floor(Math.random() * 6) + 1;
          const g = GAIA_FACES[face] || GAIA_FACES[1];
          t.cataclysmPending = false;
          t.cataclysmDie = { rotation: randomSpin(face) };
          t.activeCataclysm = {
            ...g,
            face,
            seq: (t.activeCataclysm?.seq || 0) + 1,
            rollerName: r.players[t.activePlayerIndex]?.name || "Agente",
          };
          addHist(`Cataclisma da Ira de Gaia: ${g.title}!`, "highlight");
          break;
        }

        case "table.toggleZombie": {
          const p = findPlayer(cmd.playerId);
          if (p) {
            p.isZombie = !p.isZombie;
            p.color = p.isZombie ? "#4ade80" : (CHAR_COLORS[p.charId]?.color || "#38bdf8");
            addHist(`${p.name} agora é ${p.isZombie ? "ZUMBI" : "Sobrevivente"}.`, "highlight");
            checkVictory();
          }
          break;
        }

        case "table.adjustMeteor": {
          t.meteorPosition = Math.max(0, Math.min(12, (t.meteorPosition || 0) + (Number(cmd.delta) || 0)));
          break;
        }

        case "table.useAbility": {
          const p = findPlayer(cmd.playerId || state.youId);
          if (!p) break;
          if (p.charId === "lyra" && !p.abilityUsed) {
            p.abilityUsed = true;
            p.position = Math.min(80, (p.position || 0) + 6);
            addHist(`${p.name} (Lyra) usou Habilidade e avançou +6 casas!`, "highlight");
            checkVictory();
          } else if (p.charId === "paradox" && !p.abilityUsed && typeof cmd.chosenSum === "number") {
            p.abilityUsed = true;
            t.lastEventRollSeq = (t.lastEventRollSeq || 0) + 1;
            t.lastEventResult = {
              seq: t.lastEventRollSeq,
              d1: Math.floor(cmd.chosenSum / 2),
              d2: Math.ceil(cmd.chosenSum / 2),
              sum: cmd.chosenSum,
              universeId: t.activeUniverseId,
              rolledById: p.id,
              rolledByName: p.name,
              tileId: p.position,
              isRupture: false,
            };
            addHist(`${p.name} (Paradox) escolheu o Evento #${cmd.chosenSum}!`, "highlight");
          }
          break;
        }

        case "table.resetMatch": {
          r.players.forEach((p) => {
            p.position = 0;
            p.pieces = 0;
            p.isZombie = false;
            p.eliminated = false;
            p.abilityUsed = false;
            p.awakeningUsed = false;
            p.lastRoll = null;
          });
          t.round = 1;
          t.activePlayerIndex = 0;
          t.matchResult = null;
          t.activeCataclysm = null;
          t.lastEventResult = null;
          t.pendingLandingHighlight = null;
          applyUniverseChange("o-alerta");
          r.status = "started";
          break;
        }

        case "lobby.returnToLobby": {
          r.status = "lobby";
          t.matchResult = null;
          break;
        }

        default:
          break;
      }

      return payloadSnapshot();
    },
  };
})();
