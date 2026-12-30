/**
 * NEXUS: RUPTURA VIRTUAL — Servidor Multialayer Online com Persistência em Disco
 * Arquitetura insairada no Zombicide BG-Games:
 * - Sem dependências externas (Node.js puro) e sem Supabase.
 * - Persistência atômica em arquivos JSON por sala em ./data/rooms/{CODE}.json.
 * - Identidade persistente por jogador via Bearer Token salvo no localStorage (sobrevive a F5 / fechar navegador).
 * - Sincronização em tempo real via HTTP Short-Polling (/api/rooms/:code/state) + Controle de Revisão (revision).
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");
const zlib = require("zlib");
const dns = require("dns");

const PORT = process.env.PORT || 3030;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "070812";
const PUBLIC_DIR = path.join(__dirname, "public");
const ROOMS_DIR = path.join(__dirname, "data", "rooms");
const LOGS_DIR = path.join(__dirname, "data", "match_logs");
const UNIVERSE_STATS_FILE = path.join(__dirname, "data", "universe_stats.json");

function loadUniverseStats() {
  try {
    if (fs.existsSync(UNIVERSE_STATS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(UNIVERSE_STATS_FILE, "utf8"));
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {}
  return {};
}

function recordUniverseAppearance(universeId) {
  if (!universeId) return;
  try {
    const dir = path.dirname(UNIVERSE_STATS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const stats = loadUniverseStats();
    stats[universeId] = (Number(stats[universeId]) || 0) + 1;
    fs.writeFileSync(UNIVERSE_STATS_FILE, JSON.stringify(stats, null, 2), "utf8");
  } catch {}
}
const CLOSED_ROOMS_FILE = path.join(__dirname, "data", "closed_rooms.json");
const TUNNEL_URL_FILE = path.join(__dirname, "data", "tunnel_url.txt");
const { spawn } = require("child_process");

// Proteção global anti-crash: evita que erros transitórios de socket/disco derrubem partidas ativas
process.on("uncaughtException", (err) => {
  console.error("⚠️ [ANTI-CRASH] Exceção não capturada interceptada:", err && err.message ? err.message : err);
});
process.on("unhandledRejection", (reason) => {
  console.error("⚠️ [ANTI-CRASH] Promise rejeitada interceptada:", reason);
});

let detectedLanIp = "localhost";
let lastLanIpCheckAt = 0;
let publicTunnelUrl = process.env.EXISTING_TUNNEL_URL || null;
let reusedExistingTunnel = false;

function isCloudflaredAlreadyRunning() {
  if (process.platform !== "win32") return false;
  try {
    const { execFileSync } = require("child_process");
    const out = execFileSync("tasklist", ["/FI", "IMAGENAME eq cloudflared.exe", "/NH"], {
      encoding: "utf8",
      windowsHide: true,
    });
    return /cloudflared\.exe/i.test(out);
  } catch {
    return false;
  }
}

try {
  // Reaproveita tunnel_url.txt anterior se SKIP_TUNNEL=1 OU se o cloudflared.exe já estiver ativo num auto-restart rápido
  const cfAlive = isCloudflaredAlreadyRunning();
  if (!publicTunnelUrl && (process.env.SKIP_TUNNEL === "1" || cfAlive) && fs.existsSync(TUNNEL_URL_FILE)) {
    const saved = fs.readFileSync(TUNNEL_URL_FILE, "utf8").trim();
    if (saved.startsWith("https://")) {
      publicTunnelUrl = saved;
      if (cfAlive) reusedExistingTunnel = true;
    }
  }
} catch {}

function refreshNetworkAddresses(force = false) {
  const now = Date.now();
  if (!force && now - lastLanIpCheckAt < 30000) return;
  lastLanIpCheckAt = now;
  try {
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === "IPv4" && !net.internal && !net.address.startsWith("169.254.")) {
          detectedLanIp = net.address;
          return;
        }
      }
    }
  } catch {}
}
refreshNetworkAddresses(true);

function resolveCloudflaredBin() {
  const envPath = process.env.CLOUDFLARED_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;
  const isWin = process.platform === "win32";
  const local = path.join(__dirname, "tools", isWin ? "cloudflared.exe" : "cloudflared");
  if (fs.existsSync(local)) return local;
  if (!isWin) {
    // Android (Termux) / Linux / macOS: procura o cloudflared instalado no PATH
    for (const dir of String(process.env.PATH || "").split(path.delimiter)) {
      if (!dir) continue;
      const p = path.join(dir, "cloudflared");
      try { if (fs.existsSync(p)) return p; } catch {}
    }
  }
  return local;
}
const CLOUDFLARED_BIN = resolveCloudflaredBin();
let activeTunnelProc = null;
let pendingTunnelUrl = null;
let tunnelVerifyTimer = null;

const cfAuthNs1Resolver = new dns.Resolver();
const cfAuthNs2Resolver = new dns.Resolver();
try {
  // Nameservers autoritativos reais de trycloudflare.com (kevin & marjory):
  // Consultar diretamente os autoritativos NUNCA gera cache negativo (NXDOMAIN de 60s) no roteador/DNS local!
  cfAuthNs1Resolver.setServers(["172.64.33.191", "108.162.193.191", "173.245.59.191"]);
  cfAuthNs2Resolver.setServers(["173.245.58.193", "172.64.32.193", "108.162.192.193"]);
} catch {}

function flushWindowsDnsCacheAsync() {
  if (process.platform !== "win32") return;
  try {
    const fp = spawn("ipconfig", ["/flushdns"], { stdio: "ignore", windowsHide: true });
    fp.on("error", () => {});
  } catch {}
}

function publishVerifiedTunnelUrl(url, label) {
  if (!url || publicTunnelUrl === url) return;
  flushWindowsDnsCacheAsync();
  publicTunnelUrl = url;
  pendingTunnelUrl = null;
  try {
    fs.writeFileSync(TUNNEL_URL_FILE, publicTunnelUrl, "utf8");
  } catch {}
  console.log(`🌐 ${label}: ${publicTunnelUrl}`);
  if (typeof broadcastAllRoomsState === "function") {
    broadcastAllRoomsState();
  }
}

function resolveWithResolver(resolver, hostname) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }, 2500);
    try {
      resolver.resolve4(hostname, (err, addresses) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(!err && Array.isArray(addresses) && addresses.length > 0);
        }
      });
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(false);
      }
    }
  });
}

// Aguarda AMBOS os nameservers autoritativos (kevin & marjory.ns.cloudflare.com) publicarem o registro
// antes de tocar no DNS local ou exibir a URL — impede 100% que o DNS local (ex: 192.168.0.111) grave NXDOMAIN por 60s!
function verifyAndPublishTunnelUrl(candidateUrl, procRef, label) {
  if (!candidateUrl || publicTunnelUrl === candidateUrl || pendingTunnelUrl === candidateUrl) return;
  pendingTunnelUrl = candidateUrl;
  if (tunnelVerifyTimer) {
    clearTimeout(tunnelVerifyTimer);
    tunnelVerifyTimer = null;
  }

  let hostname = "";
  try {
    hostname = new URL(candidateUrl).hostname;
  } catch {
    publishVerifiedTunnelUrl(candidateUrl, label);
    return;
  }

  // Não exibe a URL clicável antes da propagação para ninguém abrir cedo demais e gravar NXDOMAIN no cache!
  console.log("⏳ Túnel conectado na Cloudflare — sincronizando DNS global (~15 a 25s), aguarde o link ficar pronto...");
  let attempts = 0;
  const maxAttempts = 24; // ~36s de teto máximo antes de liberar por fallback

  const checkDns = async () => {
    if (procRef && activeTunnelProc !== procRef) return;
    attempts += 1;

    const [okNs1, okNs2] = await Promise.all([
      resolveWithResolver(cfAuthNs1Resolver, hostname),
      resolveWithResolver(cfAuthNs2Resolver, hostname),
    ]);

    if (procRef && activeTunnelProc !== procRef) return;

    if (okNs1 && okNs2) {
      // Margem extra de 4s para todos os nós Anycast da Cloudflare sincronizarem antes da 1ª consulta no DNS local
      tunnelVerifyTimer = setTimeout(() => {
        if (procRef && activeTunnelProc !== procRef) return;
        dns.lookup(hostname, (localErr) => {
          if (procRef && activeTunnelProc !== procRef) return;
          if (!localErr) {
            publishVerifiedTunnelUrl(candidateUrl, label);
          } else {
            tunnelVerifyTimer = setTimeout(() => {
              if (procRef && activeTunnelProc !== procRef) return;
              publishVerifiedTunnelUrl(candidateUrl, label);
            }, 3500);
          }
        });
      }, 4000);
      return;
    }

    if (attempts >= maxAttempts) {
      publishVerifiedTunnelUrl(candidateUrl, label);
      return;
    }
    tunnelVerifyTimer = setTimeout(checkDns, 1500);
  };

  tunnelVerifyTimer = setTimeout(checkDns, 1500);
}

function startOnlineTunnel() {
  const isHostedCloud = Boolean(process.env.RENDER || process.env.RENDER_EXTERNAL_URL || process.env.RAILWAY_ENVIRONMENT);
  if (process.env.SKIP_TUNNEL === "1" || isHostedCloud || reusedExistingTunnel) {
    if (publicTunnelUrl) {
      console.log(`🌐 LINK ONLINE MANTIDO ATIVO: ${publicTunnelUrl}`);
    }
    return;
  }
  if (activeTunnelProc) return;

  // Prioridade 1: Cloudflare Quick Tunnel (tools/cloudflared.exe) — protocolo HTTP/2 evita bloqueios de UDP/QUIC em roteadores residenciais
  if (fs.existsSync(CLOUDFLARED_BIN)) {
    try {
      const cfArgs = [
        "tunnel",
        "--url",
        `http://127.0.0.1:${PORT}`,
        "--no-autoupdate",
        "--protocol",
        "http2",
      ];
      const proc = spawn(CLOUDFLARED_BIN, cfArgs, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      activeTunnelProc = proc;
      const extractCfUrl = (chunk) => {
        const text = String(chunk || "");
        const m = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
        if (m && m[0] && publicTunnelUrl !== m[0] && pendingTunnelUrl !== m[0]) {
          verifyAndPublishTunnelUrl(m[0], proc, "LINK ONLINE CLOUDFLARE (DNS PRONTO / QUALQUER REDE)");
        }
      };
      if (proc.stdout) {
        proc.stdout.on("data", extractCfUrl);
        proc.stdout.on("error", () => {});
      }
      if (proc.stderr) {
        proc.stderr.on("data", extractCfUrl);
        proc.stderr.on("error", () => {});
      }
      proc.on("close", () => {
        if (activeTunnelProc === proc) {
          activeTunnelProc = null;
          publicTunnelUrl = null;
          pendingTunnelUrl = null;
        }
        setTimeout(startOnlineTunnel, 3000);
      });
      proc.on("error", () => {
        if (activeTunnelProc === proc) {
          activeTunnelProc = null;
          publicTunnelUrl = null;
          pendingTunnelUrl = null;
        }
      });
      return;
    } catch {
      activeTunnelProc = null;
    }
  }

  // Fallback: SSH Reverso com chave dedicada fixa (para manter o mesmo subdomínio caso reconecte)
  try {
    const sshKeyPath = path.join(__dirname, "data", "tunnel_ssh_key");
    if (!fs.existsSync(sshKeyPath)) {
      try {
        const { execFileSync } = require("child_process");
        execFileSync("ssh-keygen", ["-t", "ed25519", "-f", sshKeyPath, "-N", "", "-q"], { windowsHide: true });
      } catch {}
    }
    const sshArgs = [
      "-C",
      "-T",
      ...(fs.existsSync(sshKeyPath) ? ["-i", sshKeyPath] : []),
      "-o",
      "StrictHostKeyChecking=no",
      "-o",
      "TCPKeepAlive=yes",
      "-o",
      "ServerAliveInterval=15",
      "-o",
      "ServerAliveCountMax=3",
      "-o",
      "ConnectTimeout=10",
      "-o",
      "ExitOnForwardFailure=yes",
      `-R80:127.0.0.1:${PORT}`,
      "serveo.net",
    ];
    const proc = spawn("ssh", sshArgs, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    activeTunnelProc = proc;
    const extractUrl = (chunk) => {
      const text = String(chunk || "");
      const m = text.match(/https:\/\/[a-zA-Z0-9.-]+\.serveousercontent\.com/);
      if (m && m[0] && publicTunnelUrl !== m[0]) {
        publicTunnelUrl = m[0];
        try {
          fs.writeFileSync(TUNNEL_URL_FILE, publicTunnelUrl, "utf8");
        } catch {}
        console.log(`🌐 LINK ONLINE SSH (QUALQUER REDE/INTERNET): ${publicTunnelUrl}`);
      }
    };
    if (proc.stdout) {
      proc.stdout.on("data", extractUrl);
      proc.stdout.on("error", () => {});
    }
    if (proc.stderr) {
      proc.stderr.on("data", extractUrl);
      proc.stderr.on("error", () => {});
    }
    proc.on("close", () => {
      if (activeTunnelProc === proc) activeTunnelProc = null;
      setTimeout(startOnlineTunnel, 2500);
    });
    proc.on("error", () => {
      if (activeTunnelProc === proc) activeTunnelProc = null;
    });
  } catch {
    activeTunnelProc = null;
  }
}

if (!fs.existsSync(ROOMS_DIR)) {
  fs.mkdirSync(ROOMS_DIR, { recursive: true });
}
if (!fs.existsSync(LOGS_DIR)) {
  fs.mkdirSync(LOGS_DIR, { recursive: true });
}

function isValidAdminPassword(pwd) {
  return String(pwd || "").trim() === ADMIN_PASSWORD;
}

const CHARACTERS = [
  { id: "orion",    name: "Orion",    colorName: "Azul",     color: "#38bdf8", border: "#bae6fd", abilityUsage: "Constante",        awakeningUsage: "Constante" },
  { id: "venus",    name: "Venus",    colorName: "Pink",     color: "#ec4899", border: "#fbcfe8", abilityUsage: "Constante",        awakeningUsage: "Único (Universo)" },
  { id: "paradox",  name: "Paradox",  colorName: "Vermelho", color: "#ef4444", border: "#fecaca", abilityUsage: "Único (Partida)",  awakeningUsage: "Constante" },
  { id: "nebula",   name: "Nebula",   colorName: "Branco",   color: "#e2e8f0", border: "#ffffff", abilityUsage: "Constante",        awakeningUsage: "Constante" },
  { id: "firestar", name: "Firestar", colorName: "Amarelo",  color: "#f59e0b", border: "#fef08a", abilityUsage: "Constante",        awakeningUsage: "Único (Universo)" },
  { id: "lyra",     name: "Lyra",     colorName: "Pistache", color: "#84cc16", border: "#d9f99d", abilityUsage: "Único (Partida)",  awakeningUsage: "Único (Universo)" },
  { id: "altair",   name: "Altair",   colorName: "Marrom",   color: "#b45309", border: "#fcd34d", abilityUsage: "Constante",        awakeningUsage: "Único (Universo)" },
  { id: "nyx",      name: "Nyx",      colorName: "Preto",    color: "#475569", border: "#cbd5e1", abilityUsage: "Constante",        awakeningUsage: "Constante" },
];

// Cache em memória espelhado no disco (fonte primária da verdade; grava no disco de forma assíncrona e resiliente ao Google Drive)
const roomsCache = new Map();
const closedRoomsCache = new Map(); // code -> closedAt timestamp (diferencia sala encerrada pelo host de falha de leitura/restart)
const pendingRoomFlushes = new Map(); // code -> timeoutId
const flushingRooms = new Set();
const dirtyRoomsWhileFlushing = new Set();
const processedCmdIdsByRoom = new Map(); // code -> Array<string> (idempotência para retries de rede)

function rememberProcessedCmd(code, cmdId) {
  if (!cmdId) return false;
  const cleanId = String(cmdId).slice(0, 64);
  let list = processedCmdIdsByRoom.get(code);
  if (!list) {
    list = [];
    processedCmdIdsByRoom.set(code, list);
  }
  if (list.includes(cleanId)) return true;
  list.push(cleanId);
  if (list.length > 80) list.shift();
  return false;
}

function loadClosedRoomsRegistry() {
  try {
    if (!fs.existsSync(CLOSED_ROOMS_FILE)) return;
    const raw = fs.readFileSync(CLOSED_ROOMS_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    if (parsed && typeof parsed === "object") {
      for (const [code, ts] of Object.entries(parsed)) {
        if (Number(ts) > cutoff) {
          closedRoomsCache.set(code.toUpperCase(), Number(ts));
        }
      }
    }
  } catch {}
}

function persistClosedRoomsRegistry() {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const obj = {};
  for (const [code, ts] of closedRoomsCache.entries()) {
    if (ts > cutoff) obj[code] = ts;
    else closedRoomsCache.delete(code);
  }
  fs.promises.writeFile(CLOSED_ROOMS_FILE, JSON.stringify(obj), "utf-8").catch(() => {});
}

function generateCode(len = 4) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  const bytes = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

function generateToken() {
  return crypto.randomBytes(24).toString("hex");
}

function roomFilePath(code) {
  const safeCode = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return path.join(ROOMS_DIR, `${safeCode}.json`);
}

function tryReadRoomJsonFile(candidatePath) {
  try {
    if (!fs.existsSync(candidatePath)) return null;
    const raw = fs.readFileSync(candidatePath, "utf-8");
    if (!raw || !raw.trim()) return null;
    const room = JSON.parse(raw);
    if (room && room.code && Array.isArray(room.players) && room.table) {
      return room;
    }
  } catch {}
  return null;
}

function loadRoom(code) {
  const clean = String(code || "").toUpperCase().trim();
  if (!/^[A-Z0-9]{4,12}$/.test(clean)) return null;
  if (closedRoomsCache.has(clean)) return null;
  if (roomsCache.has(clean)) return roomsCache.get(clean);

  const file = roomFilePath(clean);
  // Tenta o arquivo principal e, se o Google Drive bloqueou/interrompeu um rename anterior, recupera do .bak ou .tmp
  const room =
    tryReadRoomJsonFile(file) ||
    tryReadRoomJsonFile(`${file}.bak`) ||
    tryReadRoomJsonFile(`${file}.tmp`);

  if (room) {
    room.code = clean;
    roomsCache.set(clean, room);
    return room;
  }
  return null;
}

async function flushRoomToDisk(code) {
  if (flushingRooms.has(code)) {
    dirtyRoomsWhileFlushing.add(code);
    return;
  }
  const room = roomsCache.get(code);
  if (!room || room.closed || closedRoomsCache.has(code)) return;

  flushingRooms.add(code);
  const file = roomFilePath(code);
  const tmpFile = `${file}.tmp`;
  const bakFile = `${file}.bak`;
  try {
    const serialized = JSON.stringify(room, null, 2);
    // Mantém backup da última versão íntegra antes de substituir
    try {
      if (fs.existsSync(file)) {
        const st = await fs.promises.stat(file);
        if (st.size > 20) {
          await fs.promises.copyFile(file, bakFile);
        }
      }
    } catch {}

    await fs.promises.writeFile(tmpFile, serialized, "utf-8");
    try {
      await fs.promises.rename(tmpFile, file);
    } catch (renameErr) {
      // No Google Drive for Desktop (Windows), rename pode falhar com EPERM/EBUSY durante a indexação: espera e faz fallback seguro
      await new Promise((r) => setTimeout(r, 150));
      try {
        await fs.promises.rename(tmpFile, file);
      } catch {
        await fs.promises.writeFile(file, serialized, "utf-8");
        await fs.promises.unlink(tmpFile).catch(() => {});
      }
    }
  } catch (err) {
    console.warn(`⚠️ Aviso ao persistir sala ${code} no disco (mantida em RAM):`, err.message || err);
  } finally {
    flushingRooms.delete(code);
    if (dirtyRoomsWhileFlushing.has(code)) {
      dirtyRoomsWhileFlushing.delete(code);
      scheduleRoomFlush(code, 250);
    }
  }
}

function scheduleRoomFlush(code, delayMs = 300) {
  const prev = pendingRoomFlushes.get(code);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    pendingRoomFlushes.delete(code);
    flushRoomToDisk(code);
  }, delayMs);
  if (typeof timer.unref === "function") timer.unref();
  pendingRoomFlushes.set(code, timer);
}

const sseClientsByRoom = new Map(); // code -> Set<{ res, playerId, token, heartbeat }>

function broadcastRoomState(room) {
  if (!room || !room.code) return;
  const clients = sseClientsByRoom.get(room.code);
  if (!clients || clients.size === 0) return;

  // Monta a base compartilhada uma única vez e só personaliza youId/isHost por destinatário (0ms de overhead!)
  const basePayload = buildClientPayload(room, null);
  for (const client of Array.from(clients)) {
    const { res, token, playerId } = client;
    if (!res || res.writableEnded || res.destroyed) {
      clearInterval(client.heartbeat);
      clients.delete(client);
      continue;
    }
    const p =
      (token && room.players.find((pl) => pl.token === token)) ||
      (playerId && room.players.find((pl) => pl.id === playerId)) ||
      null;
    if (p) p.lastSeen = Date.now();
    const spec = !p && token && Array.isArray(room.spectators) ? room.spectators.find((s) => s.token === token) : null;
    if (spec) spec.lastSeen = Date.now();
    const msg = JSON.stringify({
      ...basePayload,
      youId: p ? p.id : null,
      isHost: Boolean(p && p.id === room.hostId),
      spectator: Boolean(spec),
    });
    try {
      res.write(`event: state\ndata: ${msg}\n\n`);
    } catch {
      clearInterval(client.heartbeat);
      clients.delete(client);
    }
  }
}

function broadcastAllRoomsState() {
  for (const room of roomsCache.values()) {
    if (room && !room.closed) {
      broadcastRoomState(room);
    }
  }
}

function broadcastRoomClosed(code) {
  const clients = sseClientsByRoom.get(code);
  if (!clients || clients.size === 0) return;
  const payload = JSON.stringify({ roomClosed: true, code });
  for (const client of Array.from(clients)) {
    clearInterval(client.heartbeat);
    try {
      if (client.res && !client.res.writableEnded && !client.res.destroyed) {
        client.res.write(`event: closed\ndata: ${payload}\n\n`);
        client.res.end();
      }
    } catch {}
  }
  sseClientsByRoom.delete(code);
}

function saveRoom(room) {
  if (!room || !room.code) return;
  const clean = String(room.code).toUpperCase().trim();
  room.code = clean;
  room.updatedAt = Date.now();
  closedRoomsCache.delete(clean);
  roomsCache.set(clean, room);
  broadcastRoomState(room);
  scheduleRoomFlush(clean, 250);
}

function deleteRoom(code) {
  const clean = String(code || "").toUpperCase().trim();
  if (!clean) return;
  const pending = pendingRoomFlushes.get(clean);
  if (pending) {
    clearTimeout(pending);
    pendingRoomFlushes.delete(clean);
  }
  dirtyRoomsWhileFlushing.delete(clean);
  roomsCache.delete(clean);
  processedCmdIdsByRoom.delete(clean);
  closedRoomsCache.set(clean, Date.now());
  persistClosedRoomsRegistry();
  broadcastRoomClosed(clean);

  const file = roomFilePath(clean);
  for (const target of [file, `${file}.tmp`, `${file}.bak`]) {
    try {
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch {}
  }
}

function preloadRoomsFromDisk() {
  loadClosedRoomsRegistry();
  try {
    if (!fs.existsSync(ROOMS_DIR)) return;
    const files = fs.readdirSync(ROOMS_DIR);
    const codes = new Set();
    for (const f of files) {
      const m = f.match(/^([A-Z0-9]{4,12})\.json(?:\.(?:tmp|bak))?$/i);
      if (m) codes.add(m[1].toUpperCase());
    }
    for (const code of codes) {
      if (!closedRoomsCache.has(code)) {
        const loaded = loadRoom(code);
        // Se recuperou de um .tmp órfão sem .json principal, agenda gravação limpa
        if (loaded && !fs.existsSync(roomFilePath(code))) {
          scheduleRoomFlush(code, 500);
        }
      }
    }
  } catch {}
}

function listAllRooms() {
  preloadRoomsFromDisk();
  return Array.from(roomsCache.values()).filter((r) => r && !r.closed && !closedRoomsCache.has(r.code));
}

function getClientIp(req) {
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const raw = fwd || String(req.socket?.remoteAddress || "").trim();
  if (!raw) return "";
  if (raw === "::1") return "127.0.0.1";
  return raw.startsWith("::ffff:") ? raw.slice(7) : raw;
}

function isPrivateIp(ip) {
  if (!ip) return false;
  if (ip === "127.0.0.1") return true;
  if (ip.startsWith("10.") || ip.startsWith("192.168.")) return true;
  const m = /^172\.(\d+)\./.exec(ip);
  if (m) {
    const second = Number(m[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

function isSameLocalNetwork(ipA, ipB) {
  if (!ipA || !ipB) return false;
  if (ipA === ipB) return true;
  return isPrivateIp(ipA) && isPrivateIp(ipB);
}

function listOpenRooms(requesterIp = "") {
  try {
    return listAllRooms()
      .filter((room) => room.visibility === "open" && isSameLocalNetwork(room.creatorIp, requesterIp))
      .map((room) => sanitizeRoomForPublic(room))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 30);
  } catch {
    return [];
  }
}

function listStreamingRooms() {
  try {
    return listAllRooms()
      .filter((room) => !room.closed)
      .map((room) => ({
        ...sanitizeRoomForPublic(room),
        spectatorCount: activeSpectators(room).length,
      }))
      .sort((a, b) => {
        const rank = (s) => (s === "started" ? 0 : s === "lobby" ? 1 : 2);
        const diff = rank(a.status) - rank(b.status);
        return diff !== 0 ? diff : (b.updatedAt || 0) - (a.updatedAt || 0);
      })
      .slice(0, 30);
  } catch {
    return [];
  }
}

function sanitizeRoomForPublic(room) {
  return {
    code: room.code,
    roomName: room.roomName,
    visibility: room.visibility,
    status: room.status,
    revision: room.revision,
    updatedAt: room.updatedAt,
    activeUniverseId: room.table.activeUniverseId,
    round: room.table.round,
    playerCount: room.players.length,
    maxPlayers: Math.max(2, Math.min(8, Number(room.maxPlayers) || 8)),
    allowedUniverses: Array.isArray(room.allowedUniverses) ? room.allowedUniverses : ALL_ALTERNATIVE_UNIVERSES,
    players: room.players.map((p, idx) => ({
      id: p.id,
      playerNumber: idx + 1,
      name: p.name,
      charId: p.charId,
      ready: Boolean(p.ready),
      isHost: p.id === room.hostId,
      position: p.position,
      isZombie: p.isZombie,
      zombieReverse: Boolean(p.zombieReverse),
      eliminated: Boolean(p.eliminated),
      pieces: p.pieces,
      online: Date.now() - (p.lastSeen || 0) < 15000,
    })),
  };
}

function activeSpectators(room) {
  const now = Date.now();
  return (Array.isArray(room.spectators) ? room.spectators : []).filter((s) => now - (s.lastSeen || 0) < 60000);
}

function buildClientPayload(room, player, isSpectator = false) {
  refreshNetworkAddresses();
  return {
    spectator: Boolean(isSpectator),
    spectatorCount: activeSpectators(room).length,
    revision: room.revision,
    youId: player ? player.id : null,
    isHost: Boolean(player && player.id === room.hostId),
    networkInfo: {
      lanUrl: `http://${detectedLanIp}:${PORT}`,
      publicUrl: publicTunnelUrl,
      tunnelPending: Boolean(!publicTunnelUrl && pendingTunnelUrl),
    },
    room: {
      code: room.code,
      roomName: room.roomName,
      visibility: room.visibility,
      characterMode: room.characterMode === "random" ? "random" : "choose",
      maxPlayers: Math.max(2, Math.min(8, Number(room.maxPlayers) || 8)),
      allowedUniverses: Array.isArray(room.allowedUniverses) && room.allowedUniverses.length >= 2
        ? room.allowedUniverses
        : [...ALL_ALTERNATIVE_UNIVERSES],
      status: room.status,
      hostId: room.hostId,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      players: room.players.map((p, idx) => {
        const ch = p.charId ? CHARACTERS.find((c) => c.id === p.charId) : null;
        return {
          id: p.id,
          ownerId: p.ownerId || p.id,
          playerNumber: idx + 1,
          name: p.name,
          charId: ch ? ch.id : null,
          charName: ch ? ch.name : "Escolhendo...",
          colorName: ch ? ch.colorName : "Sem personagem",
          color: ch ? ch.color : "#64748b",
          border: ch ? ch.border : "#94a3b8",
          hasChosenChar: Boolean(ch),
          wantsRandom: Boolean(p.wantsRandom),
          ready: Boolean(p.ready),
          position: p.position,
          offsetX: p.offsetX || 0,
          offsetY: p.offsetY || 0,
          isZombie: Boolean(p.isZombie),
          zombieReverse: Boolean(p.zombieReverse),
          eliminated: Boolean(p.eliminated),
          pieces: p.pieces || 0,
          abilityUsed: Boolean(p.abilityUsed),
          awakeningUsed: Boolean(p.awakeningUsed),
          copiedAwakeningFrom: p.copiedAwakeningFrom || null,
          canAdjustEvenRoll: Boolean(p.canAdjustEvenRoll),
          evenAdjustedThisRoll: Boolean(p.evenAdjustedThisRoll),
          lastRoll: p.lastRoll || null,
          isHost: p.id === room.hostId,
          online: Date.now() - (p.lastSeen || 0) < 15000,
        };
      }),
    },
    table: room.table,
  };
}

function canControlTarget(actor, target) {
  if (!actor || !target) return false;
  return target.id === actor.id || target.ownerId === actor.id;
}

function shuffleArrayInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function pickAvailableCharacter(room, preferredId = null) {
  const taken = new Set(room.players.map((p) => p.charId).filter(Boolean));
  if (preferredId && !taken.has(preferredId) && CHARACTERS.some((c) => c.id === preferredId)) {
    return preferredId;
  }
  const available = CHARACTERS.find((c) => !taken.has(c.id));
  return available ? available.id : CHARACTERS[room.players.length % CHARACTERS.length].id;
}

function pickRandomAvailableCharacter(room) {
  const taken = new Set(room.players.map((p) => p.charId).filter(Boolean));
  const pool = CHARACTERS.filter((c) => !taken.has(c.id));
  if (pool.length > 0) {
    return pool[Math.floor(Math.random() * pool.length)].id;
  }
  return CHARACTERS[Math.floor(Math.random() * CHARACTERS.length)].id;
}

function assignRandomCharactersToAll(room) {
  const pool = shuffleArrayInPlace([...CHARACTERS]);
  room.players.forEach((p, idx) => {
    p.charId = pool[idx % pool.length].id;
  });
}

function createDefaultCannonSlots() {
  return [1, 2, 3, 4, 5, 6].map((num) => ({
    num,
    status: "missing", // missing | destroyed | repaired | collected
    collectedBy: null,
  }));
}

function ensureCannonSlots(room) {
  if (!room || !room.table) return [];
  if (!Array.isArray(room.table.cannonSlots) || room.table.cannonSlots.length !== 6) {
    room.table.cannonSlots = createDefaultCannonSlots();
  }
  return room.table.cannonSlots;
}

function removeBackmostAblonToken(room, preferDestroyed = false) {
  const tokens = (room && room.table && room.table.blackTokens) || [];
  const intact = tokens.filter((tk) => !tk.collected && !tk.destroyed).sort((a, b) => a.tileId - b.tileId);
  const destroyed = tokens.filter((tk) => !tk.collected && tk.destroyed).sort((a, b) => a.tileId - b.tileId);
  const pick = preferDestroyed ? destroyed[0] || intact[0] : intact[0] || destroyed[0];
  if (pick) {
    pick.collected = true;
    return pick;
  }
  return null;
}

function getOverdriveBoardConstraints(room) {
  const activePs = ((room && room.players) || []).filter((p) => Boolean(p.charId) && !p.eliminated);
  const occupied = new Set(activePs.map((p) => p.position || 0));
  const lastPlayerPos = activePs.length ? Math.min(...activePs.map((p) => p.position || 0)) : 0;
  return { occupied, lastPlayerPos };
}

function rollOverdriveTile(usedTiles, occupiedTiles, { preferHighTens = false, minExclusive = -1 } = {}) {
  for (let attempts = 0; attempts < 300; attempts++) {
    const d1 = Math.floor(Math.random() * 6) + 1;
    const d2 = Math.floor(Math.random() * 6) + 1;
    const tileId = preferHighTens
      ? Math.max(d1, d2) * 10 + Math.min(d1, d2)
      : Math.min(d1, d2) * 10 + Math.max(d1, d2);
    if (
      tileId >= 11 &&
      tileId <= 66 &&
      tileId > minExclusive &&
      !usedTiles.has(tileId) &&
      !occupiedTiles.has(tileId)
    ) {
      return tileId;
    }
  }
  // Fallback determinístico: procura casas válidas à frente do último jogador (sem jogador e sem ficha repetida)
  for (let tileId = Math.max(11, minExclusive + 1); tileId <= 78; tileId++) {
    if (!usedTiles.has(tileId) && !occupiedTiles.has(tileId)) return tileId;
  }
  for (let tileId = 11; tileId <= 78; tileId++) {
    if (!usedTiles.has(tileId) && !occupiedTiles.has(tileId)) return tileId;
  }
  return 11;
}

function rerollOneOverdriveToken(room) {
  if (!room || !room.table) return null;
  const t = room.table;
  t.blackTokens = Array.isArray(t.blackTokens) ? t.blackTokens : [];
  const activeTokens = t.blackTokens.filter((tk) => !tk.collected);
  const used = new Set(activeTokens.map((tk) => tk.tileId));
  const { occupied, lastPlayerPos } = getOverdriveBoardConstraints(room);
  const behindNow = activeTokens.filter((tk) => tk.tileId < lastPlayerPos).length;
  const mustBeAhead = behindNow >= 2;
  const tileId = rollOverdriveTile(used, occupied, {
    preferHighTens: mustBeAhead,
    minExclusive: mustBeAhead ? lastPlayerPos : -1,
  });
  t.blackTokens.push({ tileId, collected: false, destroyed: false });
  t.blackTokens.sort((a, b) => a.tileId - b.tileId);
  return tileId;
}

function collectOverdriveTokensOnPath(room, p, oldPos, newPos) {
  if (!room || !room.table || !p || room.table.activeUniverseId !== "overdrive") return;
  const tokens = (room.table.blackTokens || [])
    .filter((tk) => !tk.collected && tk.tileId > oldPos && tk.tileId <= newPos)
    .sort((a, b) => a.tileId - b.tileId);
  for (const tok of tokens) {
    if ((p.pieces || 0) >= 2) break; // Limite máximo de 2 peças por jogador no Overdrive
    tok.collected = true;
    p.pieces = (p.pieces || 0) + 1;
    addHistory(room, `⚙️ ${p.name} coletou uma peça na Casa ${tok.tileId} (${p.pieces}/2)!`, "highlight");
  }
}

function resolvePragaZombieContact(room, mover, rawDieValue = 0) {
  if (!room || !room.table || room.table.activeUniverseId !== "a-praga" || !mover || mover.eliminated) return;
  const pos = mover.position || 0;
  const sameTileOthers = (room.players || []).filter(
    (other) => other.id !== mover.id && other.charId && !other.eliminated && (other.position || 0) === pos
  );
  if (!sameTileOthers.length) return;

  if (mover.isZombie) {
    // Toque do Zumbi acontece ANTES da passiva da Venus: qualquer sobrevivente na casa (incluindo Venus) é infectado!
    const victims = sameTileOthers.filter((other) => !other.isZombie);
    victims.forEach((v) => {
      v.isZombie = true;
      v.zombieReverse = false;
      addHistory(room, `🧟 INFECÇÃO! ${mover.name} (Zumbi) alcançou ${v.name} na Casa ${pos} — ${v.name} agora é um Zumbi!`, "highlight");
    });
  } else {
    // Sobrevivente caiu na casa de um Zumbi: sobrevivente avança +1 casa; Zumbi recua 3 (ou volta ao Início se tirou 6!)
    const zombiesHere = sameTileOthers.filter((other) => Boolean(other.isZombie));
    if (zombiesHere.length > 0) {
      const oldMover = mover.position || 0;
      mover.position = Math.min(80, oldMover + 1);
      mover.offsetX = 0;
      mover.offsetY = 0;
      const rolledSix = Number(rawDieValue) === 6;
      zombiesHere.forEach((z) => {
        const oldZ = z.position || 0;
        if (rolledSix) {
          z.position = 0;
          z.zombieReverse = false;
        } else {
          z.position = Math.max(0, oldZ - 3);
        }
        z.offsetX = 0;
        z.offsetY = 0;
      });
      const zNames = zombiesHere.map((z) => z.name).join(", ");
      addHistory(
        room,
        rolledSix
          ? `💥 FUGA CRÍTICA (6 no dado)! ${mover.name} avançou +1 (→ Casa ${mover.position}) e mandou ${zNames} de volta ao Início (Casa 0)!`
          : `🏃 FUGA! ${mover.name} escapou de ${zNames}: ${mover.name} avançou +1 (→ Casa ${mover.position}) e ${zNames} recuou 3 casas!`,
        "highlight"
      );
    }
  }
}

function resolveOverdriveCollisionAndVenus(room, mover) {
  if (!room || !room.table || !mover || mover.eliminated) return;
  const t = room.table;
  const pos = mover.position || 0;
  if (pos <= 0 || pos >= 80) return;

  const isOverdrive = t.activeUniverseId === "overdrive";
  const isPanicActive = t.activeUniverseId === "ablon-13";
  const sameTileOthers = (room.players || []).filter(
    (other) => other.id !== mover.id && other.charId && !other.eliminated && (other.position || 0) === pos
  );
  if (!sameTileOthers.length) return;

  // 1. Overdrive: Colisão contra quem TEM peças (volta 5 casas, perde 1 peça rerolada no mapa).
  //    Acontece ANTES da passiva da Venus; se a Venus tiver peças, ela sofre o impacto e sai da casa.
  if (isOverdrive) {
    for (const target of sameTileOthers) {
      if ((target.pieces || 0) > 0) {
        const oldT = target.position || 0;
        target.position = Math.max(0, oldT - 5);
        target.offsetX = 0;
        target.offsetY = 0;
        target.pieces = Math.max(0, (target.pieces || 0) - 1);
        const respawnTile = rerollOneOverdriveToken(room);
        addHistory(
          room,
          `💥 COLISÃO (Overdrive)! ${mover.name} atingiu ${target.name} na Casa ${pos}: ${target.name} voltou 5 casas (→ Casa ${target.position}) e perdeu 1 peça (rerolada na Casa ${respawnTile})!`,
          "highlight"
        );
      }
    }
  }

  // 2. Passiva base da Venus (fora do Pânico de Ablon-13): se ainda houver outro jogador na mesma casa, empurra 1 casa para trás.
  if (!isPanicActive) {
    const remainingSameTile = (room.players || []).filter(
      (other) => other.id !== mover.id && other.charId && !other.eliminated && (other.position || 0) === (mover.position || 0)
    );
    for (const other of remainingSameTile) {
      if (mover.charId === "venus") {
        other.position = Math.max(0, (other.position || 0) - 1);
        other.offsetX = 0;
        other.offsetY = 0;
        recordMoveAction(room, other, POSITION_ACTIONS.RECUO, (other.position || 0) + 1, other.position);
        room.table.venusComumFxSeq = (room.table.venusComumFxSeq || 0) + 1;
        room.table.lastVenusComumFx = { seq: room.table.venusComumFxSeq, venusId: mover.id, targetId: other.id };
        addHistory(room, `💗 Passiva Venus: ${other.name} voltou 1 casa (→ Casa ${other.position}).`, "info");
      } else if (other.charId === "venus") {
        mover.position = Math.max(0, (mover.position || 0) - 1);
        mover.offsetX = 0;
        mover.offsetY = 0;
        recordMoveAction(room, mover, POSITION_ACTIONS.RECUO, (mover.position || 0) + 1, mover.position);
        room.table.venusComumFxSeq = (room.table.venusComumFxSeq || 0) + 1;
        room.table.lastVenusComumFx = { seq: room.table.venusComumFxSeq, venusId: other.id, targetId: mover.id };
        addHistory(room, `💗 Passiva de ${other.name} (Venus): ${mover.name} voltou 1 casa (→ Casa ${mover.position}).`, "info");
        break;
      }
    }
  }
}

function checkTokenPickup(room, p) {
  if (!room || !room.table || !p) return;
  // Em Ablon-13, a coleta do Canhão de Antimatéria ocorre via rolagem 2D6 ao passar/parar por uma ficha (não coleta direta)
  if (room.table.activeUniverseId === "ablon-13") return;
  if (room.table.activeUniverseId === "overdrive" && (p.pieces || 0) >= 2) return;
  const tok = room.table.blackTokens.find((tk) => !tk.collected && !tk.destroyed && tk.tileId === p.position);
  if (tok) {
    tok.collected = true;
    p.pieces = (p.pieces || 0) + 1;
    addHistory(room, `⚙️ ${p.name} coletou uma peça na casa ${p.position}!`, "highlight");
  }
}

const POSITION_ACTIONS = {
  MOVIMENTO: "MOVIMENTO",
  AVANCO: "AVANCO",
  RECUO: "RECUO",
  TROCA: "TROCA",
};

const roomAutoPassTimers = new Map(); // code -> Timeout (mantido fora do objeto room para evitar JSON circular)

function commitAsyncRoomUpdate(room) {
  if (!room || !room.code) return;
  room.revision = (room.revision || 0) + 1;
  saveRoom(room);
}

function clearAutoPassTimer(room) {
  if (!room) return;
  const key = room.code || "";
  const existing = key ? roomAutoPassTimers.get(key) : null;
  if (existing) {
    clearTimeout(existing);
    roomAutoPassTimers.delete(key);
  }
  if (room.table) {
    room.table.autoPassPending = false;
  }
}

function applyPendingVolcanoCataclysm(room, expectedSeq = null) {
  if (!room || !room.table || room.status !== "started" || room.table.activeUniverseId !== "ira-de-gaia") return false;
  const ac = room.table.activeCataclysm;
  if (!ac || ac.kind !== "vulcao" || !ac.volcanoPending) return false;
  if (expectedSeq && ac.seq !== expectedSeq) return false;
  ac.volcanoPending = false;

  const activePs = (room.players || []).filter((p) => Boolean(p.charId) && !p.eliminated);
  activePs.forEach((p) => {
    const pos = p.position || 0;
    if (pos <= 0 || pos >= 80) return;
    if (pos % 2 === 0) {
      p.position = Math.min(80, pos + 2);
      p.offsetX = 0;
      p.offsetY = 0;
      addHistory(room, `🌋 Erupção (Casa par): ${p.name} avançou +2 casas (${pos} → ${p.position})!`, "event");
    } else {
      if (p.gaiaClimateShield) {
        p.gaiaClimateShield = false;
        addHistory(room, `🛡️ ${p.name} bloqueou o recuo da Erupção com o Escudo Climático!`, "highlight");
      } else {
        p.position = Math.max(0, pos - 1);
        p.offsetX = 0;
        p.offsetY = 0;
        addHistory(room, `🌋 Erupção (Casa ímpar): ${p.name} recuou -1 casa (${pos} → ${p.position})!`, "event");
      }
    }
  });
  evaluateMatchOutcome(room);
  return true;
}

function triggerGaiaCataclysm(room, rollerName = "Gaia") {
  if (!room || !room.table || room.table.activeUniverseId !== "ira-de-gaia") return null;
  const t = room.table;
  // Sem repetição de Cataclisma: se cair no mesmo da rodada anterior, rerola automaticamente até sair diferente!
  const prevKind = t.activeCataclysm ? t.activeCataclysm.kind : "";
  let value = 1;
  let cat = GAIA_CATACLYSMS[1];
  for (let attempt = 0; attempt < 40; attempt++) {
    value = Math.floor(Math.random() * 6) + 1;
    cat = GAIA_CATACLYSMS[value];
    if (!prevKind || cat.kind !== prevKind) break;
  }
  t.lastCataclysmSeq = (t.lastCataclysmSeq || 0) + 1;
  t.cataclysmDie = { value, rotation: randomSpinAngles(value) };
  t.cataclysmPending = false;
  t.activeCataclysm = {
    seq: t.lastCataclysmSeq,
    value,
    kind: cat.kind,
    icon: cat.icon,
    title: cat.title,
    effect: cat.effect,
    rollerName: rollerName || "Gaia",
    round: t.round,
    volcanoPending: cat.kind === "vulcao",
  };
  addHistory(
    room,
    `${cat.icon} CATACLISMA (Rodada ${t.round})! Dado de Gaia (${value}): ${cat.title}. ${cat.effect}`,
    "highlight"
  );

  // Fallback de segurança caso nenhum cliente feche o overlay antes: aplica após ~5.4s (depois que o dado sair da tela)
  if (cat.kind === "vulcao") {
    const curSeq = t.lastCataclysmSeq;
    setTimeout(() => {
      if (applyPendingVolcanoCataclysm(room, curSeq)) {
        commitAsyncRoomUpdate(room);
      }
    }, 5400);
  }
  return t.activeCataclysm;
}

function advanceTurnInternal(room) {
  if (!room || !room.table || !room.players || room.players.length === 0) return;
  const t = room.table;
  clearAutoPassTimer(room);
  const activeP = room.players[t.activePlayerIndex];
  if (activeP) {
    activeP.canAdjustEvenRoll = false;
    activeP.evenAdjustedThisRoll = false;
  }
  t.pendingLandingHighlight = null;
  t.activeRuptureAlert = null;
  t.pendingOrionEventChoice = null;
  t.pendingZombieDiceChoice = null;
  t.pendingEventTargetPick = null;
  t.pendingCannonRoll = null;
  t.pendingCannonDieChoice = null;
  const total = room.players.length;
  let nextIdx = t.activePlayerIndex;
  let wrappedRound = false;
  for (let step = 0; step < total; step++) {
    nextIdx = (nextIdx + 1) % total;
    if (nextIdx === 0) wrappedRound = true;
    const cand = room.players[nextIdx];
    if (cand && !cand.eliminated) break;
  }
  if (wrappedRound) {
    t.round += 1;
    if (t.activeUniverseId === "ablon-13" && t.meteorPosition < 12) {
      t.meteorPosition += 1;
      addHistory(room, `☄️ Fim da rodada! O Meteoro Ablon-13 avançou para ${t.meteorPosition}/12!`, "highlight");
      applyAblonMeteorElimination(room);
    }
    if (t.activeUniverseId === "ira-de-gaia") {
      triggerGaiaCataclysm(room, "Gaia");
    }
    // Se o avanço do meteoro acabou de eliminar o jogador que iria jogar agora, pula para o próximo vivo
    if (room.players[nextIdx] && room.players[nextIdx].eliminated) {
      for (let step = 0; step < total; step++) {
        const tryIdx = (nextIdx + 1 + step) % total;
        if (room.players[tryIdx] && !room.players[tryIdx].eliminated) {
          nextIdx = tryIdx;
          break;
        }
      }
    }
  }
  t.activePlayerIndex = nextIdx;
  const nextP = room.players[nextIdx];
  if (nextP && !nextP.eliminated) {
    if (nextP.nexusDisabledUntilTurn) {
      nextP.nexusDisabledUntilTurn = false;
      addHistory(room, `🔓 Habilidade Nexus de ${nextP.name} reativada no início do turno.`, "info");
    }
    addHistory(room, `⏭ Vez de ${nextP.name} (Rodada ${t.round}).`);
  }
}

function hasPendingTurnBlockingState(room) {
  const t = room && room.table;
  if (!t) return true;
  if (t.matchEndedAt || room.status !== "started") return true;
  if (t.pendingOrionEventChoice) return true;
  if (t.pendingZombieDiceChoice) return true;
  if (t.pendingEventTargetPick) return true;
  if (t.pendingCannonRoll) return true;
  if (t.pendingCannonDieChoice) return true;
  if (t.eventRollChallenge) return true;
  if (t.pendingRupturePrompt) return true;
  if (t.finalIncursionPrompt) return true;
  if (
    t.lastUniverseTransition &&
    !t.lastUniverseTransition.allConfirmed &&
    (t.lastUniverseTransition.requiresDimensionalQuake !== false ||
      (Array.isArray(t.lastUniverseTransition.requiredPlayerIds) && t.lastUniverseTransition.requiredPlayerIds.length > 0))
  ) {
    return true;
  }
  return false;
}

function scheduleAutoPassTurn(room, delayMs = 1100) {
  if (!room || !room.table || !room.players || room.players.length === 0) return;
  clearAutoPassTimer(room);
  if (hasPendingTurnBlockingState(room)) return;
  room.table.autoPassPending = true;
  const key = room.code || "";
  const timer = setTimeout(() => {
    if (key) roomAutoPassTimers.delete(key);
    if (!room || !room.table) return;
    room.table.autoPassPending = false;
    if (hasPendingTurnBlockingState(room)) {
      commitAsyncRoomUpdate(room);
      return;
    }
    advanceTurnInternal(room);
    evaluateMatchOutcome(room);
    commitAsyncRoomUpdate(room);
  }, delayMs);
  if (key) roomAutoPassTimers.set(key, timer);
}

function computeAutoMoveForTurn(room, roller, d1, d2, diceCount) {
  const t = room.table;
  const base = diceCount === 2 ? d1 + d2 : d1;
  if (roller.isZombie) {
    return {
      steps: base,
      direction: roller.zombieReverse ? -1 : 1,
      note: "",
    };
  }
  if (t.activeUniverseId === "ablon-13") {
    const afterThirdRound = (Number(t.meteorPosition) || 0) >= 3 || (Number(t.round) || 1) > 3;
    if (afterThirdRound) {
      return {
        steps: base + 1,
        direction: 1,
        note: "Ablon-13 (+1 no movimento após 3ª rodada)",
      };
    }
  }
  if (roller.throttledPenalty && roller.throttledPenalty < 0) {
    const pen = roller.throttledPenalty;
    roller.throttledPenalty = 0;
    const adjusted = Math.max(1, base + pen);
    return {
      steps: adjusted,
      direction: 1,
      note: `Throttling (${pen} no dado, mín. 1)`,
    };
  }
  const gaiaKind = t.activeUniverseId === "ira-de-gaia" && t.activeCataclysm ? t.activeCataclysm.kind : "";
  if (gaiaKind === "terremoto") {
    if (roller.gaiaClimateShield) {
      roller.gaiaClimateShield = false;
      return {
        steps: base,
        direction: 1,
        note: "Escudo Climático (imune ao Terremoto)",
      };
    }
    const isNaturalSix = diceCount === 1 && d1 === 6;
    const steps = isNaturalSix ? 6 : Math.max(1, base - 1);
    return {
      steps,
      direction: 1,
      note: isNaturalSix ? "Terremoto (6 natural: movimento normal)" : "Terremoto (-1 no dado, mín. 1)",
    };
  }
  if (gaiaKind === "tornado") {
    if (roller.gaiaClimateShield) {
      roller.gaiaClimateShield = false;
      return {
        steps: base,
        direction: 1,
        note: "Escudo Climático (imune ao Tornado)",
      };
    }
    // Tornado com escudo único: se houver um jogador na casa seguinte à frente (oldPos + 1),
    // quem rolou usa esse jogador como escudo — avança normalmente e o jogador da frente recua!
    const shieldCandidate = (room.players || []).find(
      (other) =>
        other.id !== roller.id &&
        other.charId &&
        !other.eliminated &&
        (other.position || 0) === (roller.position || 0) + 1
    );
    if (shieldCandidate) {
      return {
        steps: base,
        direction: 1,
        tornadoShieldTargetId: shieldCandidate.id,
        note: `Tornado (Escudo: ${shieldCandidate.name})`,
      };
    }
    return {
      steps: base,
      direction: -1,
      note: "Tornado (sentido invertido)",
    };
  }
  return { steps: base, direction: 1, note: "" };
}

function executeAutomaticTurnMovement(room, roller, d1, d2, diceCount) {
  const t = room.table;
  const { steps, direction, note, tornadoShieldTargetId } = computeAutoMoveForTurn(room, roller, d1, d2, diceCount);
  const oldPos = roller.position || 0;
  let targetPos = Math.max(0, Math.min(80, oldPos + steps * direction));

  // Se usou escudo único no Tornado: o jogador imediatamente à frente (oldPos + 1) recebe o recuo!
  if (tornadoShieldTargetId) {
    const shieldP = (room.players || []).find((p) => p.id === tornadoShieldTargetId);
    if (shieldP) {
      const oldS = shieldP.position || 0;
      shieldP.position = Math.max(0, oldS - steps);
      shieldP.offsetX = 0;
      shieldP.offsetY = 0;
      addHistory(
        room,
        `🌪️ ESCUDO NO TORNADO! ${roller.name} usou ${shieldP.name} (Casa ${oldS}) como escudo — ${shieldP.name} recuou ${steps} casa(s) (→ Casa ${shieldP.position})!`,
        "highlight"
      );
    }
  }

  // Verifica se ultrapassou pelo menos 1 jogador durante o MOVIMENTO
  let surpassedAny = false;
  if (direction > 0 && targetPos > oldPos) {
    room.players.forEach((other) => {
      if (other.id !== roller.id && other.charId && !other.eliminated && other.position > oldPos && other.position < targetPos) {
        surpassedAny = true;
      }
    });
  }

  const notes = [];
  if (note) notes.push(note);

  // Habilidade Nexus (Despertar) do Orion — Constante após a 1ª troca de Universo:
  // Ao ultrapassar pelo menos 1 jogador durante o MOVIMENTO, avança +1 casa extra (ainda parte do MOVIMENTO!).
  const hasNexusAwakened = t.activeUniverseId !== "o-alerta";
  const nexusBlocked = Boolean(t.globalNexusSuppressed || roller.nexusDisabledUntilTurn);
  const effectiveAwakeningChar =
    roller.charId === "paradox" && roller.copiedAwakeningFrom ? roller.copiedAwakeningFrom : roller.charId;
  if (hasNexusAwakened && !nexusBlocked && effectiveAwakeningChar === "orion" && surpassedAny && direction > 0 && targetPos < 80) {
    targetPos = Math.min(80, targetPos + 1);
    notes.push("Despertar Orion (+1 casa extra por ultrapassar)");
  }

  roller.position = targetPos;
  roller.offsetX = 0;
  roller.offsetY = 0;
  t.pendingLandingHighlight = null;

  // Coleta de ficha na casa (Overdrive coleta por passagem ou parada até o limite de 2 peças!)
  if (t.activeUniverseId === "overdrive" && direction > 0 && roller.position > oldPos) {
    collectOverdriveTokensOnPath(room, roller, oldPos, roller.position);
  } else {
    checkTokenPickup(room, roller);
  }

  // A Praga: Contato Zumbi × Sobrevivente acontece ANTES da passiva da Venus (Zumbi infecta Venus no toque!)
  if (t.activeUniverseId === "a-praga") {
    resolvePragaZombieContact(room, roller, diceCount === 1 ? d1 : steps);
  }

  // Colisão do Overdrive (contra quem tem peças) e Passiva base da Venus
  resolveOverdriveCollisionAndVenus(room, roller);

  // Zumbi inverte sentido nas extremidades
  if (roller.isZombie) {
    if (!roller.zombieReverse && roller.position >= 80) {
      roller.zombieReverse = true;
      addHistory(room, `🔄 ${roller.name} (Zumbi) bateu na casa Fim (80) e agora faz o caminho reverso!`, "highlight");
    } else if (roller.zombieReverse && roller.position <= 0) {
      roller.zombieReverse = false;
      addHistory(room, `🔄 ${roller.name} (Zumbi) voltou ao Início (0) e retoma o sentido normal.`, "highlight");
    }
  } else {
    roller.zombieReverse = false;
  }

  recordMoveAction(room, roller, POSITION_ACTIONS.MOVIMENTO, oldPos, roller.position);
  const noteSuffix = notes.length ? ` (${notes.join(" · ")})` : "";
  addHistory(
    room,
    `📍 ${roller.name} realizou MOVIMENTO: Casa ${oldPos} → ${roller.position}${noteSuffix}.`
  );

  // Ablon-13: Ao passar ou parar em uma casa com ficha do Canhão de Antimatéria intacta,
  // apenas 1 dos dados tirados conta para construir/consertar o Canhão:
  // - Se 0 servirem: apenas registra no histórico.
  // - Se apenas 1 número único servir: aplica automaticamente (sem clique extra).
  // - Se os 2 números diferentes servirem: abre escolha rápida para o jogador escolher qual dado usar.
  if (t.activeUniverseId === "ablon-13" && direction > 0 && roller.position > oldPos && !roller.isZombie) {
    const slots = ensureCannonSlots(room);
    const hasMissingSlots = slots.some((s) => s.status !== "collected");
    const crossedTokens = (t.blackTokens || []).filter(
      (tk) => !tk.collected && !tk.destroyed && tk.tileId > oldPos && tk.tileId <= roller.position
    );
    if (hasMissingSlots && crossedTokens.length > 0) {
      const diceVals = diceCount === 2 ? [d1, d2] : [d1];
      const uniqueActionable = [];
      const seen = new Set();
      for (const val of diceVals) {
        if (seen.has(val)) continue;
        seen.add(val);
        const slot = slots.find((s) => s.num === val);
        if (slot && slot.status !== "collected") {
          uniqueActionable.push({
            die: val,
            status: slot.status,
            actionLabel:
              slot.status === "destroyed"
                ? `Consertar peça #${val} (faltará 1× para coletar)`
                : slot.status === "repaired"
                  ? `Coletar peça #${val} (após conserto)`
                  : `Coletar peça #${val}`,
          });
        }
      }

      const crossedIds = crossedTokens.map((tk) => tk.tileId);
      const diceLabel = diceVals.map((v) => `[${v}]`).join(" e ");

      if (uniqueActionable.length >= 2) {
        t.cannonDieChoiceSeq = (t.cannonDieChoiceSeq || 0) + 1;
        t.pendingCannonDieChoice = {
          seq: t.cannonDieChoiceSeq,
          playerId: roller.id,
          playerName: roller.name,
          d1,
          d2,
          options: uniqueActionable,
          crossedTileIds: crossedIds,
          pendingLandingCheck: true,
        };
        addHistory(
          room,
          `⚙️ Canhão (dados ${diceLabel}): ${roller.name} passou pela Casa ${crossedIds.join(", ")} — escolha 1 dos dois dados para coletar/consertar!`,
          "highlight"
        );
        applyAblonMeteorElimination(room);
        evaluateMatchOutcome(room);
        return;
      }

      const outcomes = [];
      if (uniqueActionable.length === 1) {
        const val = uniqueActionable[0].die;
        const slot = slots.find((s) => s.num === val);
        if (slot.status === "missing") {
          slot.status = "collected";
          slot.collectedBy = roller.name;
          const removed = removeBackmostAblonToken(room, false);
          roller.pieces = (roller.pieces || 0) + 1;
          outcomes.push({
            die: val,
            kind: "collected",
            tileRemoved: removed ? removed.tileId : null,
            label: `Dado [${val}] → Peça #${val} COLETADA automaticamente!`,
          });
        } else if (slot.status === "destroyed") {
          slot.status = "repaired";
          outcomes.push({
            die: val,
            kind: "repaired",
            tileRemoved: null,
            label: `Dado [${val}] → Peça #${val} CONSERTADA! (Tire ${val} mais 1× para coletar)`,
          });
        } else if (slot.status === "repaired") {
          slot.status = "collected";
          slot.collectedBy = roller.name;
          const removed = removeBackmostAblonToken(room, true);
          roller.pieces = (roller.pieces || 0) + 1;
          outcomes.push({
            die: val,
            kind: "collected",
            tileRemoved: removed ? removed.tileId : null,
            label: `Dado [${val}] → Peça #${val} COLETADA após conserto!`,
          });
        }
      } else {
        outcomes.push({
          die: diceVals[0],
          kind: "already",
          tileRemoved: null,
          label: `Dados ${diceLabel} já estão coletados no Canhão.`,
        });
      }

      t.cannonAutoFxSeq = (t.cannonAutoFxSeq || 0) + 1;
      t.lastCannonAutoFx = {
        seq: t.cannonAutoFxSeq,
        playerId: roller.id,
        playerName: roller.name,
        dice: diceVals,
        crossedTileIds: crossedIds,
        outcomes,
      };
      const summary = outcomes.map((o) => o.label).join(" · ");
      addHistory(
        room,
        `⚙️ Canhão (dados ${diceLabel}): ${roller.name} passou pela Casa ${crossedIds.join(", ")} — ${summary}`,
        "highlight"
      );
    }
  }

  // Apenas MOVIMENTO ativa casas especiais!
  const triggeredSpecial =
    oldPos !== roller.position
      ? triggerRuptureOnLanding(room, roller, true, POSITION_ACTIONS.MOVIMENTO)
      : false;
  applyAblonMeteorElimination(room);
  evaluateMatchOutcome(room);

  if (!triggeredSpecial && !hasPendingTurnBlockingState(room)) {
    scheduleAutoPassTurn(room, 1150);
  }
}

function applyMovementPassives(room, mover, oldPos, newPos, notesArr) {
  // Efeito Pânico (Ablon-13): Habilidades comuns (base) ficam desativadas; apenas Despertares Nexus funcionam.
  const isPanicActive = Boolean(room && room.table && room.table.activeUniverseId === "ablon-13");

  // 1. Altair (Constante - Comum): Sempre que ultrapassar um jogador durante o seu movimento, faça-o recuar 1 casa.
  // 2. Orion Despertar (Constante - Nexus, quando não está no universo inicial): Se ultrapassar pelo menos 1 jogador, +1 casa extra.
  let surpassedAny = false;
  if (newPos > oldPos) {
    room.players.forEach((other) => {
      if (other.id !== mover.id && other.charId && other.position > oldPos && other.position < newPos) {
        surpassedAny = true;
        if (!isPanicActive && mover.charId === "altair") {
          other.position = Math.max(0, other.position - 1);
          notesArr.push(`Altair fez ${other.name} recuar 1 casa`);
        }
      }
    });
  }

  const hasNexusAwakened = room.table.activeUniverseId !== "o-alerta";
  const effectiveAwakeningChar = mover.charId === "paradox" && mover.copiedAwakeningFrom ? mover.copiedAwakeningFrom : mover.charId;
  if (hasNexusAwakened && effectiveAwakeningChar === "orion" && surpassedAny && newPos < 80) {
    newPos = Math.min(80, newPos + 1);
    notesArr.push(`Despertar Orion +1 casa por ultrapassar`);
  }

  mover.position = newPos;
  mover.offsetX = 0;
  mover.offsetY = 0;

  // 3. Venus (Constante - Comum): Se houver outro jogador na mesma casa que você (ou cair na casa de Venus), o outro volta 1 casa.
  if (!isPanicActive) {
    room.players.forEach((other) => {
      if (other.id !== mover.id && other.charId && other.position === mover.position && mover.position > 0 && mover.position < 80) {
        if (mover.charId === "venus") {
          other.position = Math.max(0, other.position - 1);
          notesArr.push(`Passiva Venus: ${other.name} voltou 1 casa`);
        } else if (other.charId === "venus") {
          mover.position = Math.max(0, mover.position - 1);
          notesArr.push(`Passiva de ${other.name} (Venus): ${mover.name} voltou 1 casa`);
        }
      }
    });
  }

  checkTokenPickup(room, mover);
}

const UNIVERSE_THEMES = {
  "o-alerta": "o-alerta",
  "a-praga": "a-praga",
  "ablon-13": "ablon-13",
  "overdrive": "code-404",
  "elisia": "elisia",
  "ira-de-gaia": "ruptura-dimensional",
};

const RUPTURE_TILES = new Set([5, 10, 15, 20, 25, 35, 40, 45, 50, 55, 60, 65, 70, 75]);

const RUPTURE_SUMS_BY_UNIVERSE = {
  "o-alerta": [2, 12],
  "a-praga": [2],
  "ablon-13": [2],
  "overdrive": [2],
  "elisia": [2, 12],
  "ira-de-gaia": [2],
};

function isRuptureEventForUniverse(universeId, sum) {
  const list = RUPTURE_SUMS_BY_UNIVERSE[universeId] || [2, 12];
  return list.includes(Number(sum));
}

const UNIVERSE_MIN_PLAYERS = {
  "o-alerta": 2,
  "ablon-13": 2,
  "ira-de-gaia": 2,
  "a-praga": 3,
  "overdrive": 3,
  "elisia": 5,
};

const ALL_ALTERNATIVE_UNIVERSES = ["ablon-13", "ira-de-gaia", "a-praga", "overdrive", "elisia"];

function normalizeAllowedUniverses(list) {
  if (!Array.isArray(list)) return [...ALL_ALTERNATIVE_UNIVERSES];
  const valid = Array.from(new Set(list.filter((u) => ALL_ALTERNATIVE_UNIVERSES.includes(u))));
  return valid.length >= 2 ? valid : [...ALL_ALTERNATIVE_UNIVERSES];
}

function isUniverseCompatible(universeId, playerCount) {
  const min = UNIVERSE_MIN_PLAYERS[universeId] || 2;
  return (Number(playerCount) || 0) >= min;
}

function buildShuffledUniverseDeck(playerCount, allowedUniverses = null) {
  const count = Number(playerCount) || 0;
  const allowed = normalizeAllowedUniverses(allowedUniverses);
  // Filtra pelos universos permitidos pelo Host e compatíveis com o nº de jogadores;
  // se o Host selecionou manualmente universos e o filtro de compatibilidade deixar menos de 2, honra a seleção do Host.
  let pool = allowed.filter((u) => isUniverseCompatible(u, count));
  if (pool.length < 2) {
    pool = [...allowed];
  }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}

const UNIVERSES_WITH_TOKENS = new Set(["ablon-13", "overdrive"]);

// Sorteia uma casa para uma peça/ficha: 2d6 (menor = dezena, maior = unidade), sem repetir casa
function rollTokenTile(usedTiles) {
  for (let attempts = 0; attempts < 200; attempts++) {
    const d1 = Math.floor(Math.random() * 6) + 1;
    const d2 = Math.floor(Math.random() * 6) + 1;
    const tileId = Math.min(d1, d2) * 10 + Math.max(d1, d2);
    if (!usedTiles.has(tileId) && tileId >= 11 && tileId <= 66) return tileId;
  }
  for (let tileId = 11; tileId <= 66; tileId++) {
    const ten = Math.floor(tileId / 10);
    const unit = tileId % 10;
    if (!usedTiles.has(tileId) && ten <= unit && ten >= 1 && unit <= 6) return tileId;
  }
  return 11;
}

const UNIVERSE_DISPLAY_NAMES = {
  "o-alerta": "O Alerta",
  "a-praga": "A Praga",
  "ablon-13": "Ablon-13",
  "overdrive": "Overdrive",
  "elisia": "Elísia",
  "ira-de-gaia": "Ira de Gaia",
};

function getAblonMaxDestroyedTile(meteorPos) {
  const m = Number(meteorPos) || 0;
  if (m >= 12) return 80;
  if (m >= 11) return 70;
  if (m >= 9) return 55;
  if (m >= 7) return 40;
  if (m >= 5) return 25;
  if (m >= 3) return 12;
  return 0;
}

function applyAblonMeteorElimination(room) {
  if (!room || !room.table || room.table.activeUniverseId !== "ablon-13") return;
  const m = Number(room.table.meteorPosition) || 0;
  const maxDestroyed = getAblonMaxDestroyedTile(m);
  if (maxDestroyed <= 0) return;

  const activePlayers = (room.players || []).filter((p) => Boolean(p.charId));
  const list = activePlayers.length ? activePlayers : room.players || [];
  for (const p of list) {
    if (p.eliminated) continue;
    if (m >= 12 || (p.position >= 1 && p.position <= maxDestroyed)) {
      p.eliminated = true;
      addHistory(
        room,
        m >= 12
          ? `💀 IMPACTO TOTAL (12/12)! ${p.name} foi eliminado pelo meteoro Ablon-13!`
          : `💀 ${p.name} estava na casa ${p.position} (Zona de Impacto 1–${maxDestroyed}) e foi eliminado pelo meteoro!`,
        "elimination",
        { playerId: p.id, position: p.position, meteorPosition: m },
        p.name
      );
    }
  }

  // Peças do Canhão atingidas pelo meteoro ficam DANIFICADAS (precisam tirar o número 2×: 1× para consertar, 1× para coletar)
  const slots = ensureCannonSlots(room);
  const tokens = room.table.blackTokens || [];
  for (const tk of tokens) {
    if (!tk.collected && !tk.destroyed && tk.tileId <= maxDestroyed) {
      tk.destroyed = true;
      const victimSlot = slots.find((s) => s.status === "missing");
      if (victimSlot) {
        victimSlot.status = "destroyed";
        addHistory(
          room,
          `☄️ Ficha da Casa ${tk.tileId} destruída pelo meteoro! Peça #${victimSlot.num} do Canhão foi DANIFICADA (tire ${victimSlot.num} duas vezes: 1× conserta, 1× coleta).`,
          "highlight"
        );
      }
    }
  }
}

function finishMatch(room, result) {
  if (!room || room.status === "finished") return;
  const uId = room.table?.activeUniverseId || "o-alerta";
  const uName = UNIVERSE_DISPLAY_NAMES[uId] || uId;
  room.status = "finished";
  clearAutoPassTimer(room);
  room.table.pendingRupturePrompt = null;
  room.table.pendingOrionEventChoice = null;
  room.table.pendingZombieDiceChoice = null;
  room.table.pendingEventTargetPick = null;
  room.table.activeRuptureAlert = null;
  room.table.finalIncursionPrompt = null;
  room.table.eventRollChallenge = null;
  room.table.duel = null;
  const nowEnd = Date.now();
  const durationMs = room.table.matchStartedAt ? Math.max(0, nowEnd - room.table.matchStartedAt) : 0;
  const durationFormatted = formatDurationMs(durationMs);
  room.table.matchEndedAt = nowEnd;
  room.table.matchResult = {
    ...result,
    universeId: uId,
    universeName: uName,
    round: room.table.round || 1,
    finishedAt: nowEnd,
    matchNumber: room.table.matchNumber || 1,
    durationMs,
    durationFormatted,
  };
  room.table.rematchVote = null;
  appendMatchLog(room, {
    type: "match_timer",
    message: `⏱️ Cronômetro Partida #${room.table.matchNumber || 1} finalizada — Duração: ${durationFormatted}`,
    details: {
      matchNumber: room.table.matchNumber || 1,
      event: "end",
      durationMs,
      durationFormatted,
      headline: result.headline,
      universeId: uId,
    },
  });
  addHistory(
    room,
    `🏁 PARTIDA FINALIZADA (${uName}): ${result.headline} — ${result.reason}`,
    "victory",
    {
      matchResult: room.table.matchResult,
      players: (room.players || []).map((p) => ({
        id: p.id,
        name: p.name,
        charId: p.charId,
        position: p.position,
        isZombie: Boolean(p.isZombie),
        eliminated: Boolean(p.eliminated),
        pieces: p.pieces || 0,
      })),
    }
  );
}

function evaluateMatchOutcome(room) {
  if (!room || room.status !== "started" || !room.table) return;
  const t = room.table;
  const uId = t.activeUniverseId || "o-alerta";
  const uName = UNIVERSE_DISPLAY_NAMES[uId] || uId;
  const chosen = (room.players || []).filter((p) => Boolean(p.charId));
  const activePlayers = chosen.length ? chosen : room.players || [];
  if (!activePlayers.length) return;

  if (uId === "overdrive") {
    for (const p of activePlayers) {
      if (!p.eliminated && p.position >= 80) {
        if ((p.pieces || 0) >= 2) {
          finishMatch(room, {
            outcome: "victory",
            winnerIds: [p.id],
            winnerNames: [p.name],
            winnerTeam: "solo",
            headline: `🏆 Vitória de ${p.name}!`,
            reason: `${p.name} cruzou a casa 80 com ${p.pieces} peças em ${uName}!`,
          });
          return;
        }
        // Chegada na Casa 80 sem 2 peças: volta para a peça mais distante (mais atrás) no mapa;
        // se não houver nenhuma peça solta no mapa, recua até ficar atrás do jogador com peças mais próximo.
        const looseTokens = (t.blackTokens || []).filter((tk) => !tk.collected).sort((a, b) => a.tileId - b.tileId);
        if (looseTokens.length > 0) {
          const backmostTile = looseTokens[0].tileId;
          p.position = backmostTile;
          p.offsetX = 0;
          p.offsetY = 0;
          addHistory(
            room,
            `🔄 ${p.name} chegou à Casa 80 sem 2 peças e voltou para a peça mais atrás no mapa (Casa ${backmostTile})!`,
            "highlight",
            { playerId: p.id },
            p.name
          );
        } else {
          const holders = activePlayers
            .filter((other) => other.id !== p.id && !other.eliminated && (other.pieces || 0) > 0)
            .sort((a, b) => (b.position || 0) - (a.position || 0));
          const targetTile = holders.length > 0 ? Math.max(0, (holders[0].position || 1) - 1) : 0;
          p.position = targetTile;
          p.offsetX = 0;
          p.offsetY = 0;
          addHistory(
            room,
            holders.length > 0
              ? `🔄 ${p.name} chegou à Casa 80 sem 2 peças (sem peças soltas) e recuou para trás de ${holders[0].name} (Casa ${targetTile})!`
              : `🔄 ${p.name} chegou à Casa 80 sem 2 peças e voltou ao Início!`,
            "highlight",
            { playerId: p.id },
            p.name
          );
        }
      }
    }
    return;
  }

  if (uId === "o-alerta" || uId === "ira-de-gaia" || uId === "elisia") {
    const winner = activePlayers.find((p) => !p.eliminated && p.position >= 80);
    if (winner) {
      finishMatch(room, {
        outcome: "victory",
        winnerIds: [winner.id],
        winnerNames: [winner.name],
        winnerTeam: "solo",
        headline: `🏆 Vitória de ${winner.name}!`,
        reason: `${winner.name} alcançou a casa 80 em ${uName}!`,
      });
    }
    return;
  }

  if (uId === "a-praga") {
    const survivorAt80 = activePlayers.find((p) => !p.isZombie && !p.eliminated && p.position >= 80);
    if (survivorAt80) {
      const survivors = activePlayers.filter((p) => !p.isZombie && !p.eliminated);
      finishMatch(room, {
        outcome: "victory",
        winnerIds: survivors.map((p) => p.id),
        winnerNames: survivors.map((p) => p.name),
        reachedBy: survivorAt80.name,
        winnerTeam: "survivors",
        headline: `🏆 Sobreviventes Vencem!`,
        reason: `${survivorAt80.name} (Sobrevivente) alcançou a casa 80!`,
      });
      return;
    }
    if (activePlayers.every((p) => Boolean(p.isZombie))) {
      finishMatch(room, {
        outcome: "zombies_win",
        winnerIds: activePlayers.map((p) => p.id),
        winnerNames: activePlayers.map((p) => p.name),
        winnerTeam: "zombies",
        headline: `🧟 Zumbis Vencem!`,
        reason: `Todos os jogadores viraram Zumbis! Os sobreviventes perderam.`,
      });
    }
    return;
  }

  if (uId === "ablon-13") {
    const alive = activePlayers.filter((p) => !p.eliminated);
    if (alive.length === 0) {
      finishMatch(room, {
        outcome: "defeat",
        winnerIds: [],
        winnerNames: [],
        winnerTeam: "none",
        headline: `☄️ Fim de Partida — Todos Eliminados!`,
        reason: `Todos os jogadores foram eliminados pelo meteoro em Ablon-13!`,
      });
      return;
    }
    const totalPieces = activePlayers.reduce((s, p) => s + (p.pieces || 0), 0);
    const collectedTokens = (t.blackTokens || []).filter((tk) => tk.collected).length;
    const cannonBuilt =
      Array.isArray(t.cannonSlots) && t.cannonSlots.length === 6
        ? t.cannonSlots.every((s) => s.status === "collected")
        : Math.max(totalPieces, collectedTokens) >= 6;
    const reached = alive.find((p) => p.position >= 80);
    if (cannonBuilt && reached) {
      finishMatch(room, {
        outcome: "victory",
        winnerIds: alive.map((p) => p.id),
        winnerNames: alive.map((p) => p.name),
        reachedBy: reached.name,
        winnerTeam: "all",
        headline: `🚀 Canhão Construído — Todos Vencem!`,
        reason: `Os agentes coletaram as 6 peças do Canhão de Antimatéria e alcançaram a casa 80 (${reached.name})!`,
      });
    }
  }
}

function resetBoardForNewMatch(room, { keepCharacters = true, startImmediately = false } = {}) {
  const t = room.table;
  if (t.matchStartedAt && !t.matchEndedAt) {
    const elapsedMs = Math.max(0, Date.now() - t.matchStartedAt);
    const dur = formatDurationMs(elapsedMs);
    appendMatchLog(room, {
      type: "match_timer",
      message: `⏱️ Cronômetro Partida #${t.matchNumber || 1} encerrada ao reiniciar — Duração: ${dur}`,
      details: {
        matchNumber: t.matchNumber || 1,
        event: "reset",
        durationMs: elapsedMs,
        durationFormatted: dur,
      },
    });
  }
  t.matchNumber = (t.matchNumber || 1) + (t.matchStartedAt ? 1 : 0);
  t.matchStartedAt = null;
  t.matchEndedAt = null;
  if (room.characterMode === "random" && startImmediately) {
    assignRandomCharactersToAll(room);
  }
  room.players.forEach((p) => {
    p.position = 0;
    p.offsetX = 0;
    p.offsetY = 0;
    p.isZombie = false;
    p.zombieReverse = false;
    p.eliminated = false;
    p.pieces = 0;
    p.abilityUsed = false;
    p.awakeningUsed = false;
    p.copiedAwakeningFrom = null;
    p.canAdjustEvenRoll = false;
    p.evenAdjustedThisRoll = false;
    p.lastRoll = null;
    if (!keepCharacters) {
      p.charId = null;
      p.ready = false;
    } else {
      p.ready = startImmediately ? Boolean(p.charId) : false;
    }
  });
  t.round = 1;
  t.activePlayerIndex = 0;
  t.activeUniverseId = "o-alerta";
  t.currentThemeId = "o-alerta";
  recordUniverseAppearance("o-alerta");
  t.universeChangesCount = 0;
  t.universeDeck = buildShuffledUniverseDeck(room.players.length, room.allowedUniverses);
  t.convergence30Used = false;
  t.lastUniverseTransition = null;
  t.pendingRupturePrompt = null;
  t.activeRuptureAlert = null;
  t.pendingLandingHighlight = null;
  t.finalIncursionPrompt = null;
  t.eventRollChallenge = null;
  t.duel = null;
  t.cataclysm = null;
  t.cataclysmPending = false;
  t.lastEventResult = null;
  t.recentRolls = [];
  t.diceCount = 1;
  t.lastDiceRollerName = null;
  t.lastDiceRollerId = null;
  t.history = [];
  t.meteorPosition = 0;
  t.globalNexusSuppressed = false;
  room.players.forEach((p) => {
    p.nexusDisabledUntilTurn = false;
    p.throttledPenalty = 0;
    p.gaiaClimateShield = false;
  });
  t.blackTokens = [];
  t.matchResult = null;
  t.rematchVote = null;

  if (startImmediately) {
    shuffleArrayInPlace(room.players);
    room.status = "started";
  } else {
    room.status = "lobby";
  }
}

function resolveRematchVote(room) {
  const rv = room.table?.rematchVote;
  if (!rv || rv.status !== "voting") return;
  const voterIds = Array.isArray(rv.voterIds) ? rv.voterIds : [];
  let keepCount = 0;
  let changeCount = 0;
  for (const id of voterIds) {
    if (rv.votes[id] === "change") changeCount += 1;
    else keepCount += 1;
  }

  if (changeCount > keepCount) {
    resetBoardForNewMatch(room, { keepCharacters: false, startImmediately: false });
    addHistory(
      room,
      `🗳️ Votação encerrada: maioria (${changeCount}×${keepCount}) escolheu TROCAR de personagem. Todos voltaram ao Lobby!`,
      "vote",
      { keepCount, changeCount }
    );
    return;
  }

  const changers = room.players.filter((p) => voterIds.includes(p.id) && rv.votes[p.id] === "change");
  if (changers.length === 0) {
    resetBoardForNewMatch(room, { keepCharacters: true, startImmediately: true });
    addHistory(
      room,
      `🗳️ Todos mantiveram os mesmos personagens! Nova partida iniciada!`,
      "vote",
      { keepCount, changeCount }
    );
    return;
  }

  const usedByKeepers = new Set(
    room.players
      .filter((p) => !changers.some((c) => c.id === p.id) && p.charId)
      .map((p) => p.charId)
  );
  const remainingChars = CHARACTERS.filter((c) => !usedByKeepers.has(c.id));
  if (remainingChars.length === 0) {
    resetBoardForNewMatch(room, { keepCharacters: true, startImmediately: true });
    addHistory(
      room,
      `🗳️ Maioria manteve (${keepCount}×${changeCount}), mas não sobrou nenhum personagem disponível. Todos mantiveram seus personagens e a nova partida iniciou!`,
      "vote",
      { keepCount, changeCount }
    );
    return;
  }

  rv.status = "pick_remaining";
  rv.changerIds = changers.map((p) => p.id);
  rv.confirmedChangerIds = [];
  addHistory(
    room,
    `🗳️ Maioria manteve os personagens (${keepCount}×${changeCount}). Quem quis trocar pode escolher entre os ${remainingChars.length} personagem(ns) restante(s)!`,
    "vote",
    { keepCount, changeCount, changerIds: rv.changerIds }
  );
}

function spawnBlackTokens(room, universeIdOverride = null) {
  const uid = universeIdOverride || (room && room.table && room.table.activeUniverseId) || "";
  const usedTiles = new Set();
  const tokens = [];

  if (uid === "overdrive") {
    const { occupied, lastPlayerPos } = getOverdriveBoardConstraints(room);
    let behindCount = 0;
    while (tokens.length < 6) {
      const mustBeAhead = behindCount >= 2;
      const tileId = rollOverdriveTile(usedTiles, occupied, {
        preferHighTens: mustBeAhead,
        minExclusive: mustBeAhead ? lastPlayerPos : -1,
      });
      usedTiles.add(tileId);
      if (tileId < lastPlayerPos) behindCount += 1;
      tokens.push({ tileId, collected: false, destroyed: false });
    }
  } else {
    while (tokens.length < 6) {
      const tileId = rollTokenTile(usedTiles);
      usedTiles.add(tileId);
      tokens.push({ tileId, collected: false, destroyed: false });
    }
  }

  tokens.sort((a, b) => a.tileId - b.tileId);
  room.table.blackTokens = tokens;
  if (uid === "ablon-13") {
    room.table.cannonSlots = createDefaultCannonSlots();
  }
  return tokens;
}

// Cada troca de universo é "outra partida": reseta tudo, mantendo apenas os personagens e suas posições
function resetUniverseState(room, nextU) {
  const t = room.table;
  t.round = 1;
  t.diceCount = nextU === "ablon-13" ? 2 : 1;
  t.blackTokens = [];
  t.cannonSlots = nextU === "ablon-13" ? createDefaultCannonSlots() : [];
  t.pendingCannonRoll = null;
  t.pendingCannonDieChoice = null;
  room.players.forEach((p) => {
    p.pieces = 0;
    p.isZombie = false;
    p.zombieReverse = false;
    p.eliminated = false;
    p.awakeningUsed = false;
    p.canAdjustEvenRoll = false;
    p.evenAdjustedThisRoll = false;
    p.lastRoll = null;
    if (p.charId === "paradox") p.copiedAwakeningFrom = null;
  });
  t.meteorPosition = 0;
  t.globalNexusSuppressed = false;
  room.players.forEach((p) => {
    p.nexusDisabledUntilTurn = false;
    p.throttledPenalty = 0;
    p.gaiaClimateShield = false;
  });
  t.lastEventResult = null;
  t.pendingRupturePrompt = null;
  t.finalIncursionPrompt = null;
  t.pendingLandingHighlight = null;
  t.activeRuptureAlert = null;
  t.duel = null;
  t.cataclysmPending = false;
  t.activeCataclysm = null;
  t.cataclysmDie = null;
  t.recentRolls = [];
  t.lastDiceRollerName = null;
  t.lastDiceRollerId = null;
  t.history = [];
  if (UNIVERSES_WITH_TOKENS.has(nextU)) {
    const tokens = spawnBlackTokens(room, nextU);
    addHistory(room, `⚙️ 6 peças sorteadas nas casas: ${tokens.map((tk) => tk.tileId).join(", ")}.`, "highlight");
  }

  // A Praga: Paciente Zero garantido na ativação!
  // O último jogador da trilha (empate = último na ordem de turno) vira Zumbi e vai para 1 casa atrás do pelotão (sem ativar efeito de casa).
  if (nextU === "a-praga") {
    const activePs = (room.players || []).filter((p) => Boolean(p.charId) && !p.eliminated);
    if (activePs.length > 0) {
      const minPos = Math.min(...activePs.map((p) => p.position || 0));
      const tiedLast = activePs.filter((p) => (p.position || 0) === minPos);
      const patientZero = tiedLast[tiedLast.length - 1]; // último na ordem de turno
      patientZero.isZombie = true;
      patientZero.zombieReverse = false;
      const ahead = activePs
        .filter((p) => p.id !== patientZero.id && (p.position || 0) > (patientZero.position || 0))
        .sort((a, b) => (a.position || 0) - (b.position || 0));
      if (ahead.length > 0) {
        const targetTile = Math.max(0, (ahead[0].position || 1) - 1);
        patientZero.position = targetTile;
        patientZero.offsetX = 0;
        patientZero.offsetY = 0;
        addHistory(
          room,
          `🧟 PACIENTE ZERO! ${patientZero.name} foi infectado e posicionado atrás do pelotão (Casa ${targetTile}, sem ativar efeito de casa)!`,
          "highlight"
        );
      } else {
        addHistory(
          room,
          `🧟 PACIENTE ZERO! ${patientZero.name} foi infectado na ativação de A Praga (Casa ${patientZero.position})!`,
          "highlight"
        );
      }
    }
  }
}

function activateNextUniverse(room, triggerSource, actorName, options = {}) {
  const t = room.table;
  const fromUniverseId = t.activeUniverseId;
  // Abalo Dimensional existe SOMENTE na Incursão Final (Casa 79); trocas normais de universo não recuam ninguém.
  const requiresDimensionalQuake = Boolean(options.isFinalIncursion);
  const quakeStepsVal = requiresDimensionalQuake ? (options.quakeSteps || -20) : 0;
  const activePlayers = room.players.filter((p) => Boolean(p.charId));
  const requiredPlayerIds = (activePlayers.length ? activePlayers : room.players).map((p) => p.id);

  if ((t.universeChangesCount || 0) >= 2) {
    t.universeTransitionSeqCounter = (t.universeTransitionSeqCounter || t.lastUniverseTransition?.seq || 0) + 1;
    t.lastUniverseTransition = {
      seq: t.universeTransitionSeqCounter,
      fromUniverseId,
      toUniverseId: fromUniverseId,
      candidateUniverseIds: [fromUniverseId],
      showHexRoulette: false,
      universeChanged: false,
      changeNumber: t.universeChangesCount || 2,
      triggeredBy: actorName || "Jogador",
      triggeredByPlayerId: options.triggeredByPlayerId || null,
      triggerSource: triggerSource || "Ruptura Detectada",
      requiresConfirmation: true,
      requiredPlayerIds,
      confirmedPlayerIds: [],
      allConfirmed: false,
      requiresDimensionalQuake,
      quakeSteps: quakeStepsVal,
      quakeApplied: !requiresDimensionalQuake,
    };
    addHistory(
      room,
      `💥 ${triggerSource}! Limite de 2 trocas de Universo atingido (mantém-se ${fromUniverseId.toUpperCase()}). ${
        requiresDimensionalQuake ? `Aguardando confirmação dos jogadores para o Abalo Dimensional (${quakeStepsVal} casas)!` : ""
      }`,
      "highlight"
    );
    return t.lastUniverseTransition;
  }

  const activePlayerCount = activePlayers.length || room.players.length;
  const allowedList = normalizeAllowedUniverses(room.allowedUniverses);
  t.universeDeck = Array.isArray(t.universeDeck)
    ? t.universeDeck.filter((u) => u !== t.activeUniverseId && allowedList.includes(u))
    : [];
  if (t.universeDeck.length === 0) {
    t.universeDeck = buildShuffledUniverseDeck(activePlayerCount, allowedList).filter((u) => u !== t.activeUniverseId);
  }
  const availableInDeck = [...t.universeDeck];
  const nextU = t.universeDeck.shift();
  if (!nextU) return null;

  // Se havia apenas 1 universo restante no deck, inclui o pool permitido na animação visual do hexágono antes de cravar no sorteado
  let candidateUniverseIds = availableInDeck;
  if (candidateUniverseIds.length < 2) {
    const compatPool = buildShuffledUniverseDeck(activePlayerCount, allowedList);
    candidateUniverseIds = Array.from(new Set([...compatPool, nextU]));
  }

  t.universeChangesCount = (t.universeChangesCount || 0) + 1;
  t.activeUniverseId = nextU;
  t.currentThemeId = UNIVERSE_THEMES[nextU] || "multiverso-original";
  recordUniverseAppearance(nextU);

  resetUniverseState(room, nextU);

  const finalRequiresQuake = requiresDimensionalQuake;
  const finalQuakeSteps = quakeStepsVal;

  t.universeTransitionSeqCounter = (t.universeTransitionSeqCounter || t.lastUniverseTransition?.seq || 0) + 1;
  t.lastUniverseTransition = {
    seq: t.universeTransitionSeqCounter,
    fromUniverseId,
    toUniverseId: nextU,
    candidateUniverseIds,
    showHexRoulette: true,
    universeChanged: true,
    changeNumber: t.universeChangesCount,
    triggeredBy: actorName || "Jogador",
    triggeredByPlayerId: options.triggeredByPlayerId || null,
    triggerSource: triggerSource || "Ruptura Detectada",
    requiresConfirmation: true,
    requiredPlayerIds,
    confirmedPlayerIds: [],
    allConfirmed: false,
    requiresDimensionalQuake: finalRequiresQuake,
    quakeSteps: finalQuakeSteps,
    quakeApplied: !finalRequiresQuake,
  };

  addHistory(
    room,
    `🌌 ${triggerSource}! Novo Universo Ativo (${t.universeChangesCount}/2): ${nextU.toUpperCase()}! ${
      finalRequiresQuake
        ? `Aguardando confirmação de todos para o Abalo Dimensional (${finalQuakeSteps} casas)!`
        : "Sem Abalo Dimensional neste universo — confirme as regras para continuar!"
    }`,
    "highlight"
  );
  return t.lastUniverseTransition;
}

function executeEventNexusRoll(room, actor, { tileId, universeId } = {}) {
  const t = room.table;
  const eventUniverseId = universeId || t.activeUniverseId;
  const resolvedTileId = typeof tileId === "number" ? tileId : actor.position;
  t.activeRuptureAlert = null;

  const d1 = Math.floor(Math.random() * 6) + 1;
  const d2 = Math.floor(Math.random() * 6) + 1;
  const sum = d1 + d2;
  t.eventDiceValues = [d1, d2];
  t.eventDiceRotation = {
    d1: randomSpinAngles(d1),
    d2: randomSpinAngles(d2),
  };
  t.lastEventRollSeq = (t.lastEventRollSeq || 0) + 1;

  const isRupture = isRuptureEventForUniverse(eventUniverseId, sum);
  let transitionInfo = null;
  if (isRupture) {
    transitionInfo = activateNextUniverse(
      room,
      `Ruptura Detectada (${d1}+${d2}=${sum})`,
      actor.name,
      { requiresDimensionalQuake: true, quakeSteps: -10 }
    );
  }

  t.lastEventResult = {
    d1,
    d2,
    sum,
    universeId: eventUniverseId,
    isRupture,
    transition: transitionInfo,
    applied: false,
    seq: t.lastEventRollSeq,
    rolledByName: actor.name,
    rolledById: actor.id,
    tileId: resolvedTileId,
    autoRolled: true,
  };
  // Desafios interativos (rolagem de dado / seleção de jogador) só abrem DEPOIS que o popup do evento fechar
  t.eventRollChallenge = null;
  t.pendingEventTargetPick = null;

  if (isRupture) {
    // Em Ruptura, quem controla a transição é lastUniverseTransition — não manter pendingRupturePrompt travando o turno!
    t.pendingRupturePrompt = null;
  } else {
    t.rupturePromptSeq = (t.rupturePromptSeq || t.pendingRupturePrompt?.seq || 0) + 1;
    t.pendingRupturePrompt = {
      seq: t.rupturePromptSeq,
      playerId: actor.id,
      playerName: actor.name,
      charId: actor.charId,
      tileId: resolvedTileId,
      universeId: eventUniverseId,
      status: "rolled",
      sum,
      d1,
      d2,
    };
  }

  addHistory(
    room,
    `⚡ ${actor.name} ativou o Evento Nexus (Casa ${resolvedTileId}) e rolou 2D6: [${d1} + ${d2} = ${sum}].`,
    "event"
  );
  return t.lastEventResult;
}

function triggerRuptureOnLanding(room, targetP, triggerAllowed = true, actionType = POSITION_ACTIONS.MOVIMENTO) {
  const t = room.table;
  // Regra oficial: casas especiais SÓ ativam durante o MOVIMENTO (nunca por AVANCO, RECUO ou TROCA)
  if (!triggerAllowed || actionType !== POSITION_ACTIONS.MOVIMENTO || targetP.isZombie) {
    return false;
  }

  // Ira de Gaia — Tsunami: todas as casas especiais ficam inativas nesta rodada
  const tsunamiActive = t.activeUniverseId === "ira-de-gaia" && t.activeCataclysm && t.activeCataclysm.kind === "tsunami";
  if (tsunamiActive && (targetP.position === 30 || targetP.position === 79 || RUPTURE_TILES.has(targetP.position))) {
    addHistory(room, `🌊 ${targetP.name} parou na Casa ${targetP.position}, mas as casas especiais estão inativas pelo Tsunami!`, "info");
    return false;
  }

  // Casa 30: Ponto de Convergência (1ª vez na partida troca de universo com hexágono + confirmação + Abalo Dimensional de -10 casas; depois fica desabilitado!)
  if (targetP.position === 30) {
    if (!t.convergence30Used) {
      t.convergence30Used = true;
      t.activeRuptureAlert = null;
      activateNextUniverse(room, "Ponto de Convergência (Casa 30)", targetP.name, {
        requiresDimensionalQuake: true,
        quakeSteps: -10,
        triggeredByPlayerId: targetP.id,
      });
      return true;
    } else {
      addHistory(room, `📍 ${targetP.name} parou na Casa 30 (Ponto de Convergência já utilizado e desabilitado nesta partida).`);
      return false;
    }
  }

  // Casa 79: Incursão Final — Evento Épico onde TODOS os jogadores acompanham a rolagem de 1D6 ao vivo!
  if (targetP.position === 79) {
    t.activeRuptureAlert = null;
    t.finalIncursionSeq = (t.finalIncursionSeq || 0) + 1;
    t.finalIncursionPrompt = {
      seq: t.finalIncursionSeq,
      playerId: targetP.id,
      playerName: targetP.name,
      charId: targetP.charId,
      status: "awaiting_roll",
      rollValue: null,
      rotation: null,
      collapsed: false,
      rolledSeq: 0,
    };
    addHistory(
      room,
      `⚠️ INCURSÃO FINAL! ${targetP.name} alcançou a Casa 79! Todos os agentes acompanham a rolagem decisiva de 1D6!`,
      "highlight"
    );
    return true;
  }

  // Casas de Evento Nexus (?): 5, 10, 15, 20, 25, 35, 40, 45, 50, 55, 60, 65, 70, 75
  const isRuptureTile = RUPTURE_TILES.has(targetP.position);
  if (!isRuptureTile) {
    if (t.activeRuptureAlert && t.activeRuptureAlert.playerId === targetP.id) {
      t.activeRuptureAlert = null;
    }
    return false;
  }

  const meteorDisabled = t.activeUniverseId === "ablon-13" && (t.meteorPosition || 0) >= 7;
  if (meteorDisabled) {
    addHistory(
      room,
      `🚫 ${targetP.name} parou na casa ${targetP.position} (?), mas os Pontos de Ruptura estão desabilitados pelo Meteoro Ablon-13 (Rodada 7+)!`,
      "info"
    );
    return false;
  }

  // Habilidade Comum do Orion (Constante — ativa a partida inteira, EXCETO sob o Efeito Pânico em Ablon-13):
  // Ao parar numa casa de Evento Nexus durante o MOVIMENTO, pergunta somente para ele se deseja ativar o evento!
  if (targetP.charId === "orion" && t.activeUniverseId !== "ablon-13") {
    t.orionChoiceSeq = (t.orionChoiceSeq || 0) + 1;
    t.pendingOrionEventChoice = {
      seq: t.orionChoiceSeq,
      playerId: targetP.id,
      playerName: targetP.name,
      charId: "orion",
      tileId: targetP.position,
      universeId: t.activeUniverseId,
    };
    addHistory(
      room,
      `🛡️ ${targetP.name} (Orion) parou na Casa ${targetP.position} (?) — decidindo se ativa o Evento Nexus.`,
      "event"
    );
    return true;
  }

  // Demais personagens: já rola automaticamente os 2D6 e exibe a animação + evento para TODOS (incluindo espectadores)!
  executeEventNexusRoll(room, targetP, {
    tileId: targetP.position,
    universeId: t.activeUniverseId,
  });
  return true;
}

function matchLogFilePath(code) {
  const safeCode = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return path.join(LOGS_DIR, `${safeCode}.jsonl`);
}

function formatDurationMs(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n) => String(n).padStart(2, "0");
  const clock = `${pad(h)}:${pad(m)}:${pad(s)}`;
  if (h > 0) return `${h}h ${m}m ${s}s (${clock})`;
  if (m > 0) return `${m}m ${s}s (${clock})`;
  return `${s}s (${clock})`;
}

function appendMatchLog(room, entry) {
  if (!room || !room.code) return;
  try {
    const now = new Date();
    const record = {
      ts: now.toISOString(),
      time: now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      roomCode: room.code,
      roomName: room.roomName || `Sala ${room.code}`,
      status: room.status,
      round: room.table?.round || 1,
      universeId: room.table?.activeUniverseId || "o-alerta",
      type: entry.type || "info",
      actor: entry.actor || null,
      message: String(entry.message || ""),
      details: entry.details || null,
    };
    fs.promises.appendFile(matchLogFilePath(room.code), JSON.stringify(record) + "\n", "utf8").catch(() => {});
  } catch {}
}

function readMatchLogEntries(code) {
  const file = matchLogFilePath(code);
  if (!fs.existsSync(file)) return [];
  try {
    const raw = fs.readFileSync(file, "utf8");
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const entries = [];
    for (const line of lines) {
      try {
        entries.push(JSON.parse(line));
      } catch {}
    }
    return entries;
  } catch {
    return [];
  }
}

function listMatchLogs() {
  try {
    if (!fs.existsSync(LOGS_DIR)) return [];
    const files = fs.readdirSync(LOGS_DIR).filter((f) => /^[A-Z0-9]{4,12}\.jsonl$/i.test(f));
    const list = [];
    for (const f of files) {
      const code = f.replace(/\.jsonl$/i, "").toUpperCase();
      const fullPath = path.join(LOGS_DIR, f);
      let sizeBytes = 0;
      try {
        sizeBytes = fs.statSync(fullPath).size;
      } catch {}
      const entries = readMatchLogEntries(code);
      const first = entries[0] || null;
      const last = entries[entries.length - 1] || null;
      const universes = [...new Set(entries.map((e) => e.universeId).filter(Boolean))];
      const room = loadRoom(code);
      const players = room
        ? (room.players || []).map((p) => p.name)
        : [...new Set(entries.map((e) => e.actor).filter(Boolean))];
      list.push({
        code,
        roomName: room?.roomName || last?.roomName || `Sala ${code}`,
        status: room?.status || last?.status || "closed",
        entryCount: entries.length,
        sizeBytes,
        firstTs: first?.ts || null,
        lastTs: last?.ts || null,
        universes,
        players,
        isActiveRoom: Boolean(room),
      });
    }
    return list.sort((a, b) => String(b.lastTs || "").localeCompare(String(a.lastTs || "")));
  } catch {
    return [];
  }
}

function formatMatchLogAsTxt(code, entries, room) {
  const lines = [];
  lines.push("======================================================================");
  lines.push(`NEXUS: RUPTURA VIRTUAL — LOG DE PARTIDA (${code})`);
  lines.push(`Sala: ${room?.roomName || entries[entries.length - 1]?.roomName || code}`);
  lines.push(`Status Atual: ${room?.status || entries[entries.length - 1]?.status || "encerrada"}`);
  lines.push(`Exportado em: ${new Date().toLocaleString("pt-BR")}`);
  const timerEntries = entries.filter((e) => e.type === "match_timer" && e.details && e.details.durationFormatted);
  if (timerEntries.length) {
    lines.push("----------------------------------------------------------------------");
    lines.push("CRONÔMETRO / DURAÇÃO DAS PARTIDAS:");
    for (const te of timerEntries) {
      const mNum = te.details.matchNumber || 1;
      const reason = te.details.event === "reset" ? "Reiniciada" : "Finalizada";
      lines.push(`- Partida #${mNum} (${reason}): ${te.details.durationFormatted}${te.details.headline ? ` · ${te.details.headline}` : ""}`);
    }
  } else if (room?.table?.matchStartedAt) {
    const runningMs = Math.max(0, (room.table.matchEndedAt || Date.now()) - room.table.matchStartedAt);
    lines.push("----------------------------------------------------------------------");
    lines.push(`CRONÔMETRO ATUAL (Partida #${room.table.matchNumber || 1}): ${formatDurationMs(runningMs)} (em andamento)`);
  }
  if (room && Array.isArray(room.players)) {
    lines.push("----------------------------------------------------------------------");
    lines.push("JOGADORES ATUAIS NA SALA:");
    for (const p of room.players) {
      const ch = CHARACTERS.find((c) => c.id === p.charId);
      const flags = [
        p.isZombie ? "ZUMBI" : "Sobrevivente",
        p.eliminated ? "ELIMINADO" : null,
        p.pieces ? `${p.pieces} peça(s)` : null,
      ].filter(Boolean).join(", ");
      lines.push(`- ${p.name} | Agente: ${ch ? ch.name : "Nenhum"} | Casa: ${p.position} | ${flags}`);
    }
  }
  lines.push("----------------------------------------------------------------------");
  lines.push(`EVENTOS E ROLAGENS (${entries.length} registros):`);
  lines.push("----------------------------------------------------------------------");
  for (const e of entries) {
    const dt = e.ts ? new Date(e.ts).toLocaleString("pt-BR") : e.time || "";
    const u = e.universeId || "-";
    const r = e.round || 1;
    const t = String(e.type || "info").toUpperCase();
    lines.push(`[${dt}] [R${r} · ${u}] [${t}] ${e.message}`);
    if (e.details) {
      lines.push(`    Detalhes: ${JSON.stringify(e.details)}`);
    }
  }
  lines.push("======================================================================");
  return lines.join("\n");
}

function addHistory(room, text, type = "info", details = null, actor = null) {
  room.table.history.unshift({
    id: crypto.randomBytes(6).toString("hex"),
    time: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    text,
    type,
  });
  if (room.table.history.length > 60) {
    room.table.history.length = 60;
  }
  appendMatchLog(room, { type, actor, message: text, details });
}

function createInitialRoom({ nickname, roomName, visibility, characterMode, asTv = false, creatorIp = "" }) {
  let code = generateCode(4);
  while (loadRoom(code)) {
    code = generateCode(4);
  }

  const cleanNick = String(nickname || (asTv ? "📺 TV" : "Agente 1")).trim().slice(0, 24) || "Agente 1";
  const cleanRoomName = String(roomName || (asTv ? `Sala na TV (${code.slice(0, 4)})` : `Mesa de ${cleanNick}`)).trim().slice(0, 60) || `Mesa de ${cleanNick}`;

  const token = generateToken();
  const playerId = asTv ? null : "p_" + crypto.randomBytes(6).toString("hex");
  const tvSpectator = asTv
    ? {
        id: "s_" + crypto.randomBytes(6).toString("hex"),
        token,
        name: cleanNick,
        joinedAt: Date.now(),
        lastSeen: Date.now(),
      }
    : null;

  const room = {
    code,
    roomName: cleanRoomName,
    visibility: visibility === "open" ? "open" : "closed",
    characterMode: characterMode === "random" ? "random" : "choose", // 'choose' | 'random'
    maxPlayers: 8,
    allowedUniverses: [...ALL_ALTERNATIVE_UNIVERSES],
    status: "lobby", // 'lobby' ou 'started'
    revision: 1,
    hostId: playerId,
    creatorIp: creatorIp || "",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    spectators: tvSpectator ? [tvSpectator] : [],
    players: playerId
      ? [
          {
            id: playerId,
            token,
            name: cleanNick,
            charId: null, // Jogador escolhe no Lobby antes de entrar na mesa
            ready: false,
            position: 0,
            offsetX: 0,
            offsetY: 0,
            isZombie: false,
            pieces: 0,
            lastSeen: Date.now(),
          },
        ]
      : [],
    table: {
      round: 1,
      matchNumber: 1,
      matchStartedAt: null,
      matchEndedAt: null,
      activePlayerIndex: 0,
      isPlaytestMode: false,
      activeUniverseId: "o-alerta",
      currentThemeId: "o-alerta",
      universeChangesCount: 0,
      universeDeck: [],
      convergence30Used: false,
      lastUniverseTransition: null,
      pendingRupturePrompt: null,
      pendingOrionEventChoice: null,
      pendingZombieDiceChoice: null,
      pendingEventTargetPick: null,
      autoPassPending: false,
      diceCount: 1,
      diceValues: [1, 6],
      diceRotation: {
        d1: { x: 0, y: 0 },
        d2: { x: 0, y: 0 },
      },
      lastMoveSteps: 1,
      lastRollSeq: 0,
      eventDiceValues: [3, 4],
      eventDiceRotation: {
        d1: { x: 0, y: 0 },
        d2: { x: 0, y: 0 },
      },
      lastEventRollSeq: 0,
      lastEventResult: null,
      meteorPosition: 0,
      blackTokens: [],
      cannonSlots: [],
      pendingCannonRoll: null,
      history: [
        {
          id: "init",
          time: new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
          text: `Sala ${code} criada por ${cleanNick}.`,
          type: "system",
        },
      ],
    },
  };

  saveRoom(room);
  appendMatchLog(room, {
    type: "system",
    actor: cleanNick,
    message: `Sala ${code} criada por ${cleanNick}.`,
    details: { visibility: room.visibility, characterMode: room.characterMode, asTv },
  });
  return { room, player: room.players[0] || null, spectator: tvSpectator, token };
}

// Dado do Cataclisma (Ira de Gaia): 1 Terremoto | 2-3 Vulcão | 4-5 Tsunami | 6 Tornado
const GAIA_CATACLYSMS = {
  1: { kind: "terremoto", icon: "🏚️", title: "Terremoto", effect: "Aplica -1 no dado de movimento (mínimo 1). Quem tirar 6 escapa e avança normalmente." },
  2: { kind: "vulcao", icon: "🌋", title: "Erupção Vulcânica", effect: "Jogadores em casas pares avançam 2 casas; jogadores em casas ímpares recuam 1 casa." },
  3: { kind: "vulcao", icon: "🌋", title: "Erupção Vulcânica", effect: "Jogadores em casas pares avançam 2 casas; jogadores em casas ímpares recuam 1 casa." },
  4: { kind: "tsunami", icon: "🌊", title: "Tsunami", effect: "Todas as casas especiais (?) ficam inativas nesta rodada." },
  5: { kind: "tsunami", icon: "🌊", title: "Tsunami", effect: "Todas as casas especiais (?) ficam inativas nesta rodada." },
  6: { kind: "tornado", icon: "🌪️", title: "Tornado", effect: "Recue o valor rolado. Se houver jogador na casa seguinte à frente, use-o como escudo único (você avança e ele recua)." },
};

// Ângulos 3D exatos das 6 faces do cubo em CSS (igual ao dados.js do Zombicide)
const DIE_FACE_ANGLES = {
  1: { x: 0, y: 0 },
  2: { x: 0, y: -180 },
  3: { x: 0, y: -90 },
  4: { x: 0, y: 90 },
  5: { x: -90, y: 0 },
  6: { x: 90, y: 0 },
};

function randomSpinAngles(faceValue) {
  const base = DIE_FACE_ANGLES[faceValue] || DIE_FACE_ANGLES[1];
  const extraSpinsX = (Math.floor(Math.random() * 3) + 2) * 360;
  const extraSpinsY = (Math.floor(Math.random() * 3) + 2) * 360;
  return {
    x: base.x + extraSpinsX,
    y: base.y + extraSpinsY,
  };
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    let settled = false;
    req.on("data", (chunk) => {
      if (settled) return;
      body += chunk;
      if (body.length > 2e6) {
        settled = true;
        req.destroy();
        reject(new Error("Payload muito grande"));
      }
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      if (!body || !body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("JSON inválido"));
      }
    });
    req.on("aborted", () => {
      if (settled) return;
      settled = true;
      const err = new Error("Requisição abortada pelo cliente");
      err.clientAborted = true;
      reject(err);
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      if (err) err.clientAborted = true;
      reject(err);
    });
  });
}

function sendJson(res, status, data) {
  if (!res || res.writableEnded || res.destroyed) return;
  try {
    const rawStr = JSON.stringify(data ?? {});
    const rawBuf = Buffer.from(rawStr, "utf8");
    const headers = {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    };
    if (!res.headersSent) {
      if (res._acceptsGzip && rawBuf.length > 512) {
        const compressed = zlib.gzipSync(rawBuf, { level: 6 });
        headers["Content-Encoding"] = "gzip";
        headers["Content-Length"] = compressed.length;
        res.writeHead(status, headers);
        res.end(compressed);
        return;
      }
      headers["Content-Length"] = rawBuf.length;
      res.writeHead(status, headers);
    }
    res.end(rawBuf);
  } catch {}
}

function getBearerToken(req) {
  const auth = req.headers["authorization"] || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return "";
}

const EVENT_ROLL_CHALLENGES = {
  "o-alerta": {
    3: { title: "Movimento Extra", effect: "Role 1 dado e avance automaticamente as casas.", diceCount: 1, scope: "self", summaryRule: "extra_move" },
    7: { title: "Teste de Risco", effect: "Todos rolam 1 dado. Quem tirar o menor número recua 1 casa (empates também recuam).", diceCount: 1, scope: "all", summaryRule: "lowest", retreatDelta: -1 },
  },
  "a-praga": {
    7: { title: "Teste de Sobrevivência", effect: "Todos os sobreviventes rolam 1 dado; quem tirar ímpar recua 1 casa.", diceCount: 1, scope: "survivors", summaryRule: "odd", retreatDelta: -1 },
  },
  "ablon-13": {
    5: { title: "Turbulência", effect: "Role 1 dado. 1–3 = volte 1 casa, 4–6 = avance 1 casa.", diceCount: 1, scope: "self", summaryRule: "low_high" },
    6: { title: "Impulso Extra", effect: "Role 1 dado para se movimentar novamente.", diceCount: 1, scope: "self", summaryRule: "extra_move" },
  },
  "overdrive": {
    4: { title: "Loop Positivo", effect: "Role 1 dado e avance automaticamente a quantidade de casas que tirar.", diceCount: 1, scope: "self", summaryRule: "extra_move" },
    7: { title: "Bifurcação Binária", effect: "Role 1 dado. 1–3 = volte 1 casa, 4–6 = avance 1 casa.", diceCount: 1, scope: "self", summaryRule: "low_high" },
    9: { title: "Busca de Código", effect: "Role 1 dado de evento: se tirar 6, avance para a peça mais próxima.", diceCount: 1, scope: "self", summaryRule: "six_bonus" },
    10: { title: "Rollback Forçado", effect: "Role 1 dado e recue automaticamente a quantidade de casas que tirar.", diceCount: 1, scope: "self", summaryRule: "retreat_val" },
  },
  "elisia": {
    4: { title: "Passo Dobrado", effect: "Role 1 dado e avance o dobro do valor tirado.", diceCount: 1, scope: "self", summaryRule: "double_val" },
    5: { title: "Ventos Compartilhados", effect: "Role 2 dados: você avança o maior valor e o próximo jogador avança o outro.", diceCount: 2, scope: "self", summaryRule: "shared_winds" },
    6: { title: "Desafio ao Último", effect: "Desafie o último jogador da trilha (1d6). Se vencer, avance 2 casas.", diceCount: 1, scope: "last", summaryRule: "duel_win_plus2" },
    8: { title: "Desafio de Honra", effect: "Escolha um jogador para desafiar (1d6). Se você perder, volte 2 casas.", diceCount: 1, scope: "pick", summaryRule: "duel_lose_minus2" },
    9: { title: "Disputa Direta", effect: "Escolha qualquer jogador da partida; vocês rolam 1 dado e quem tirar o menor número volta 3 casas.", diceCount: 1, scope: "pick", summaryRule: "lowest", retreatDelta: -3 },
    11: { title: "Balança de Shar'eem", effect: "Role 2 dados: você avança o 1º valor e o líder adversário recua o 2º valor.", diceCount: 2, scope: "self", summaryRule: "balance" },
  },
  "ira-de-gaia": {
    7: { title: "Seleção Natural", effect: "Todos rolam 1 dado: quem tirar o menor número volta 3 casas e quem tirar o maior avança 2.", diceCount: 1, scope: "all", summaryRule: "lowest_highest", retreatDelta: -3, bonusDelta: 2 },
  },
};

const EVENT_AUTO_SPECS = {
  "o-alerta": {
    3: { kind: "roll_challenge" },
    4: { kind: "self_and_leader_move", selfDelta: -2, leaderDelta: -2 },
    5: { kind: "self_move", delta: 4 },
    6: { kind: "self_move", delta: 3 },
    7: { kind: "roll_challenge" },
    8: { kind: "pick_target_move", title: "Sabotagem", prompt: "Escolha um jogador para recuar 2 casas:", targetFilter: "others", selfDelta: 0, targetDelta: -2 },
    9: { kind: "all_move", delta: 2, scope: "all" },
    10: { kind: "pick_target_move", title: "Puxão Duplo", prompt: "Você recuará 3 casas. Escolha um jogador à sua frente para recuar 3 casas também:", targetFilter: "ahead", selfDelta: -3, targetDelta: -3 },
    11: { kind: "self_move", delta: 5 },
  },
  "a-praga": {
    3: { kind: "pick_target_move", title: "Fuga e Empurrão", prompt: "Você avançará 3 casas. Escolha outro jogador para recuar 1 casa:", targetFilter: "others", selfDelta: 3, targetDelta: -1 },
    4: { kind: "self_move", delta: -2 },
    5: { kind: "infect_self" },
    6: { kind: "pick_target_move", title: "Apoio Tático", prompt: "Escolha outro jogador para avançar 2 casas:", targetFilter: "others", selfDelta: 0, targetDelta: 2 },
    7: { kind: "roll_challenge" },
    8: { kind: "all_move", delta: 2, scope: "survivors" },
    9: { kind: "infect_self" },
    10: { kind: "retreat_to_nearest_human_behind", fallbackDelta: -3 },
    11: { kind: "horde_advance_or_retreat", fallbackDelta: -2 },
    12: { kind: "infect_self" },
  },
  "ablon-13": {
    3: { kind: "odd_tiles_retreat", delta: -1 },
    4: { kind: "collect_nearest_cannon" },
    5: { kind: "roll_challenge" },
    6: { kind: "roll_challenge" },
    7: { kind: "all_move", delta: 1, scope: "all" },
    8: { kind: "self_move", delta: 2 },
    9: { kind: "disable_actor_nexus" },
    10: { kind: "pick_target_move", title: "Avanço em Dupla", prompt: "Escolha outro jogador para avançar 3 casas com você:", targetFilter: "others", selfDelta: 3, targetDelta: 3 },
    11: { kind: "disable_global_nexus_until_4" },
    12: { kind: "meteor_delta", delta: -1 },
  },
  "overdrive": {
    3: { kind: "pick_target_move", title: "Overclock & Glitch", prompt: "Você avançará 3 casas. Escolha outro jogador para recuar 1 casa:", targetFilter: "others", selfDelta: 3, targetDelta: -1 },
    4: { kind: "roll_challenge" },
    5: { kind: "all_move", delta: 1, scope: "all" },
    6: { kind: "self_move", delta: -1 },
    7: { kind: "roll_challenge" },
    8: { kind: "if_has_piece_move", delta: 2 },
    9: { kind: "roll_challenge" },
    10: { kind: "roll_challenge" },
    11: { kind: "pick_target_throttle", title: "Throttling", prompt: "Escolha outro jogador para reduzir a próxima rolagem de dado dele em 2:", penalty: -2 },
    12: { kind: "self_move", delta: 4 },
  },
  "elisia": {
    3: { kind: "pick_target_nearest_rupture_back", title: "Retorno à Fenda", prompt: "Escolha um jogador para recuar até o Ponto de Ruptura (?) mais próximo atrás:" },
    4: { kind: "roll_challenge" },
    5: { kind: "roll_challenge" },
    6: { kind: "roll_challenge" },
    7: { kind: "jump_occupied_forward", steps: 2 },
    8: { kind: "roll_challenge" },
    9: { kind: "roll_challenge" },
    10: { kind: "next_player_to_next_rupture" },
    11: { kind: "roll_challenge" },
  },
  "ira-de-gaia": {
    3: { kind: "shockwave_retreat", radius: 3, delta: -2 },
    4: { kind: "self_and_leader_move", selfDelta: -2, leaderDelta: -4, onlyLeaderIfSelf: true },
    5: { kind: "tailwind_move", normalDelta: 2, leaderDelta: 1 },
    6: { kind: "all_move", delta: -1, scope: "others" },
    7: { kind: "roll_challenge" },
    8: { kind: "rescue_behind_move", delta: 2 },
    9: { kind: "even_tiles_retreat", delta: -2 },
    10: { kind: "self_move", delta: 3, climateShield: true },
    11: { kind: "self_and_last_move", selfDelta: 4, lastDelta: 3 },
    12: { kind: "gaia_double_convergence" },
  },
};

function isPlayerImmuneToEventMovement(room, p) {
  if (!room || !room.table || !p) return false;
  const hasNexusAwakened = room.table.activeUniverseId !== "o-alerta";
  const effectiveAwakening = p.charId === "paradox" && p.copiedAwakeningFrom ? p.copiedAwakeningFrom : p.charId;
  return Boolean(hasNexusAwakened && effectiveAwakening === "nebula");
}

function recordMoveAction(room, targetP, actionType, fromTile, toTile) {
  if (!room || !room.table || !targetP) return;
  const t = room.table;
  t.moveActionSeq = (t.moveActionSeq || 0) + 1;
  if (!t.lastMoveActions || typeof t.lastMoveActions !== "object") {
    t.lastMoveActions = {};
  }
  t.lastMoveActions[targetP.id] = {
    seq: t.moveActionSeq,
    actionType,
    fromTile: Number(fromTile) || 0,
    toTile: Number(toTile) || 0,
  };
}

function applyEventPositionDelta(room, targetP, delta, reasonLabel = "Evento Nexus") {
  if (!room || !targetP || !delta) return false;
  if (isPlayerImmuneToEventMovement(room, targetP)) {
    addHistory(room, `🛡️ ${targetP.name} (Despertar Nebula) é imune a movimentos de Eventos Nexus!`, "highlight");
    return false;
  }
  const oldPos = targetP.position || 0;
  const nextPos = Math.max(0, Math.min(80, oldPos + delta));
  const actionType = delta >= 0 ? POSITION_ACTIONS.AVANCO : POSITION_ACTIONS.RECUO;
  targetP.position = nextPos;
  targetP.offsetX = 0;
  targetP.offsetY = 0;
  recordMoveAction(room, targetP, actionType, oldPos, targetP.position);
  checkTokenPickup(room, targetP);
  applyAblonMeteorElimination(room);
  addHistory(
    room,
    `⚡ ${reasonLabel} (${actionType}): ${targetP.name} Casa ${oldPos} → ${targetP.position}.`,
    "event"
  );
  return true;
}

function schedulePostPopupAction(room, fn, delayMs = 280) {
  setTimeout(() => {
    if (!room || !room.table || room.status !== "started") return;
    fn();
    evaluateMatchOutcome(room);
    commitAsyncRoomUpdate(room);
    if (!hasPendingTurnBlockingState(room)) {
      scheduleAutoPassTurn(room, 1100);
    }
  }, delayMs);
}

function applyResolvedRollChallengeEffects(room, ch) {
  if (!room || !ch || ch.applied) return;
  ch.applied = true;
  const rollsMap = ch.rolls || {};
  const entries = (ch.targetIds || [])
    .map((id) => ({ id, p: room.players.find((pl) => pl.id === id), r: rollsMap[id] }))
    .filter((x) => x.p && x.r);
  if (!entries.length) return;

  if (ch.summaryRule === "extra_move") {
    const actor = entries[0].p;
    const steps = entries[0].r.sum;
    applyEventPositionDelta(room, actor, steps, ch.title || "Movimento Extra");
  } else if (ch.summaryRule === "retreat_val") {
    const actor = entries[0].p;
    const steps = entries[0].r.sum;
    applyEventPositionDelta(room, actor, -steps, ch.title || "Recuo");
  } else if (ch.summaryRule === "double_val") {
    const actor = entries[0].p;
    const steps = entries[0].r.sum * 2;
    applyEventPositionDelta(room, actor, steps, ch.title || "Passo Dobrado");
  } else if (ch.summaryRule === "low_high") {
    const actor = entries[0].p;
    const delta = entries[0].r.sum <= 3 ? -1 : 1;
    applyEventPositionDelta(room, actor, delta, ch.title || "Evento");
  } else if (ch.summaryRule === "lowest") {
    const minVal = Math.min(...entries.map((x) => x.r.sum));
    const delta = typeof ch.retreatDelta === "number" ? ch.retreatDelta : -1;
    entries
      .filter((x) => x.r.sum === minVal)
      .forEach((x) => applyEventPositionDelta(room, x.p, delta, `${ch.title} (menor: ${minVal})`));
  } else if (ch.summaryRule === "lowest_highest") {
    const minVal = Math.min(...entries.map((x) => x.r.sum));
    const maxVal = Math.max(...entries.map((x) => x.r.sum));
    const retreatDelta = typeof ch.retreatDelta === "number" ? ch.retreatDelta : -3;
    const bonusDelta = typeof ch.bonusDelta === "number" ? ch.bonusDelta : 2;
    entries
      .filter((x) => x.r.sum === minVal)
      .forEach((x) => applyEventPositionDelta(room, x.p, retreatDelta, `${ch.title} (menor: ${minVal})`));
    if (maxVal !== minVal) {
      entries
        .filter((x) => x.r.sum === maxVal)
        .forEach((x) => applyEventPositionDelta(room, x.p, bonusDelta, `${ch.title} (maior: ${maxVal})`));
    }
  } else if (ch.summaryRule === "odd") {
    const delta = typeof ch.retreatDelta === "number" ? ch.retreatDelta : -1;
    entries
      .filter((x) => x.r.sum % 2 === 1)
      .forEach((x) => applyEventPositionDelta(room, x.p, delta, `${ch.title} (ímpar: ${x.r.sum})`));
  } else if (ch.summaryRule === "shared_winds") {
    const actor = entries[0].p;
    const vals = [...(entries[0].r.values || [1, 1])].sort((a, b) => b - a);
    applyEventPositionDelta(room, actor, vals[0], `${ch.title} (maior dado)`);
    const activeList = (room.players || []).filter((p) => p.charId && !p.eliminated);
    const aIdx = activeList.findIndex((p) => p.id === actor.id);
    const nextP = activeList.length > 1 ? activeList[(aIdx + 1) % activeList.length] : null;
    if (nextP) {
      applyEventPositionDelta(room, nextP, vals[1] || vals[0], `${ch.title} (próximo jogador)`);
    }
  } else if (ch.summaryRule === "duel_win_plus2") {
    const initEntry = entries.find((e) => e.id === ch.initiatorId) || entries[0];
    const oppEntry = entries.find((e) => e.id !== initEntry.id);
    if (initEntry && oppEntry && initEntry.r.sum > oppEntry.r.sum) {
      applyEventPositionDelta(room, initEntry.p, 2, `${ch.title} (Vitória!)`);
    } else if (initEntry) {
      addHistory(room, `⚔️ ${ch.title}: ${initEntry.p.name} não venceu o duelo (sem avanço).`, "info");
    }
  } else if (ch.summaryRule === "duel_lose_minus2") {
    const initEntry = entries.find((e) => e.id === ch.initiatorId) || entries[0];
    const oppEntry = entries.find((e) => e.id !== initEntry.id);
    if (initEntry && oppEntry && initEntry.r.sum <= oppEntry.r.sum) {
      applyEventPositionDelta(room, initEntry.p, -2, `${ch.title} (Derrota)`);
    } else if (initEntry) {
      addHistory(room, `⚔️ ${ch.title}: ${initEntry.p.name} venceu o duelo e escapou do recuo!`, "info");
    }
  } else if (ch.summaryRule === "balance") {
    const actor = entries[0].p;
    const vals = entries[0].r.values || [1, 1];
    applyEventPositionDelta(room, actor, vals[0], `${ch.title} (avanço)`);
    const others = (room.players || [])
      .filter((p) => p.id !== actor.id && p.charId && !p.eliminated)
      .sort((a, b) => (b.position || 0) - (a.position || 0));
    if (others.length > 0) {
      applyEventPositionDelta(room, others[0], -(vals[1] || vals[0]), `${ch.title} (recuo)`);
    }
  } else if (ch.summaryRule === "six_bonus") {
    const actor = entries[0].p;
    if (entries[0].r.sum === 6) {
      const avail = (room.table.blackTokens || []).filter((tk) => !tk.collected);
      if (avail.length) {
        avail.sort((a, b) => Math.abs(a.tileId - actor.position) - Math.abs(b.tileId - actor.position));
        const delta = avail[0].tileId - actor.position;
        applyEventPositionDelta(room, actor, delta, ch.title || "Busca de Código");
      }
    }
  }
}

function resolvePendingEventAfterPopup(room, fallbackPlayer) {
  const t = room.table;
  const evRes = t.lastEventResult;
  t.pendingRupturePrompt = null;
  t.activeRuptureAlert = null;

  if (!evRes || evRes.applied || evRes.isRupture) {
    if (!hasPendingTurnBlockingState(room)) {
      scheduleAutoPassTurn(room, 550);
    }
    return;
  }

  evRes.applied = true;
  const actor = room.players.find((p) => p.id === evRes.rolledById) || room.players[t.activePlayerIndex] || fallbackPlayer;
  const uSpecs = EVENT_AUTO_SPECS[evRes.universeId] || {};
  const spec = uSpecs[evRes.sum];

  if (!spec || !actor) {
    if (!hasPendingTurnBlockingState(room)) {
      scheduleAutoPassTurn(room, 550);
    }
    return;
  }

  const activePlayers = (room.players || []).filter((p) => Boolean(p.charId) && !p.eliminated);

  if (spec.kind === "roll_challenge") {
    const ch = buildEventRollChallenge(room, actor, evRes.universeId, evRes.sum);
    if (ch) {
      t.eventRollChallenge = ch;
      return;
    }
  } else if (spec.kind === "self_move") {
    schedulePostPopupAction(room, () => {
      applyEventPositionDelta(room, actor, spec.delta, `Evento #${evRes.sum}`);
      if (spec.climateShield) {
        actor.gaiaClimateShield = true;
        addHistory(room, `🛡️ ${actor.name} ativou o Escudo Climático (imune ao próximo Cataclisma)!`, "highlight");
      }
    });
    return;
  } else if (spec.kind === "shockwave_retreat") {
    schedulePostPopupAction(room, () => {
      const originPos = actor.position || 0;
      const radius = spec.radius || 3;
      const affected = activePlayers.filter((p) => Math.abs((p.position || 0) - originPos) <= radius);
      affected.forEach((p) => applyEventPositionDelta(room, p, spec.delta || -2, `Evento #${evRes.sum} (Onda de Choque)`));
    });
    return;
  } else if (spec.kind === "tailwind_move") {
    schedulePostPopupAction(room, () => {
      const maxPos = activePlayers.length ? Math.max(...activePlayers.map((p) => p.position || 0)) : 0;
      activePlayers.forEach((p) => {
        const d = (p.position || 0) === maxPos ? (spec.leaderDelta ?? 1) : (spec.normalDelta ?? 2);
        applyEventPositionDelta(room, p, d, `Evento #${evRes.sum} (Vento de Cauda)`);
      });
    });
    return;
  } else if (spec.kind === "rescue_behind_move") {
    schedulePostPopupAction(room, () => {
      const behind = activePlayers
        .filter((p) => p.id !== actor.id && (p.position || 0) < (actor.position || 0))
        .sort((a, b) => (b.position || 0) - (a.position || 0));
      applyEventPositionDelta(room, actor, spec.delta || 2, `Evento #${evRes.sum} (Resgate)`);
      if (behind.length > 0) {
        applyEventPositionDelta(room, behind[0], spec.delta || 2, `Evento #${evRes.sum} (Resgate)`);
      }
    });
    return;
  } else if (spec.kind === "even_tiles_retreat") {
    schedulePostPopupAction(room, () => {
      const affected = activePlayers.filter((p) => (p.position || 0) >= 2 && (p.position || 0) % 2 === 0);
      if (affected.length) {
        affected.forEach((p) => applyEventPositionDelta(room, p, spec.delta || -2, `Evento #${evRes.sum} (Fenda Par)`));
      } else {
        addHistory(room, `⚡ Evento #${evRes.sum}: ninguém estava em casa par.`, "info");
      }
    });
    return;
  } else if (spec.kind === "infect_self") {
    schedulePostPopupAction(room, () => {
      actor.isZombie = true;
      actor.zombieReverse = false;
      addHistory(room, `🧟 CONTAMINAÇÃO! ${actor.name} agora é um Zumbi!`, "highlight");
    });
    return;
  } else if (spec.kind === "retreat_to_nearest_human_behind") {
    schedulePostPopupAction(room, () => {
      const humansBehind = activePlayers
        .filter((p) => p.id !== actor.id && !p.isZombie && (p.position || 0) < (actor.position || 0))
        .sort((a, b) => (b.position || 0) - (a.position || 0));
      if (humansBehind.length > 0) {
        const delta = (humansBehind[0].position || 0) - (actor.position || 0);
        applyEventPositionDelta(room, actor, delta, `Evento #${evRes.sum} (Recuo Tático)`);
      } else {
        applyEventPositionDelta(room, actor, spec.fallbackDelta || -3, `Evento #${evRes.sum} (Recuo Tático)`);
      }
    });
    return;
  } else if (spec.kind === "horde_advance_or_retreat") {
    schedulePostPopupAction(room, () => {
      const zombies = activePlayers.filter((p) => Boolean(p.isZombie));
      if (zombies.length > 0) {
        const actorPos = actor.position || 0;
        zombies.forEach((z) => {
          const zPos = z.position || 0;
          const step = zPos < actorPos ? 1 : zPos > actorPos ? -1 : 0;
          if (step !== 0) {
            applyEventPositionDelta(room, z, step, `Evento #${evRes.sum} (Avanço da Horda)`);
          }
        });
      } else {
        applyEventPositionDelta(room, actor, spec.fallbackDelta || -2, `Evento #${evRes.sum} (Avanço da Horda)`);
      }
    });
    return;
  } else if (spec.kind === "pick_target_nearest_rupture_back") {
    const candidates = activePlayers.filter((p) => p.id !== actor.id);
    if (!candidates.length) {
      if (!hasPendingTurnBlockingState(room)) scheduleAutoPassTurn(room, 550);
      return;
    }
    t.eventTargetPickSeq = (t.eventTargetPickSeq || 0) + 1;
    t.pendingEventTargetPick = {
      seq: t.eventTargetPickSeq,
      universeId: evRes.universeId,
      sum: evRes.sum,
      title: spec.title || "Retorno à Fenda",
      prompt: spec.prompt || "Escolha um jogador:",
      actorId: actor.id,
      actorName: actor.name,
      selfDelta: 0,
      targetDelta: 0,
      retreatToNearestRupture: true,
      candidateIds: candidates.map((p) => p.id),
    };
    return;
  } else if (spec.kind === "jump_occupied_forward") {
    schedulePostPopupAction(room, () => {
      const occupied = new Set(activePlayers.filter((p) => p.id !== actor.id).map((p) => p.position || 0));
      let cur = actor.position || 0;
      let stepsLeft = spec.steps || 2;
      while (stepsLeft > 0 && cur < 80) {
        cur += 1;
        if (!occupied.has(cur) || cur === 80) stepsLeft -= 1;
      }
      const delta = cur - (actor.position || 0);
      if (delta !== 0) applyEventPositionDelta(room, actor, delta, `Evento #${evRes.sum} (Salto nas Dunas)`);
    });
    return;
  } else if (spec.kind === "next_player_to_next_rupture") {
    schedulePostPopupAction(room, () => {
      const aIdx = activePlayers.findIndex((p) => p.id === actor.id);
      const nextP = activePlayers.length > 1 ? activePlayers[(aIdx + 1) % activePlayers.length] : actor;
      const ruptList = Array.from(RUPTURE_TILES).sort((a, b) => a - b);
      const nextRupt = ruptList.find((r) => r > (nextP.position || 0));
      if (typeof nextRupt === "number") {
        applyEventPositionDelta(room, nextP, nextRupt - (nextP.position || 0), `Evento #${evRes.sum} (Impulso ao Próximo)`);
      }
    });
    return;
  } else if (spec.kind === "gaia_double_convergence") {
    schedulePostPopupAction(room, () => {
      // Sorteia e aplica automaticamente 2 efeitos de movimento distintos de Ira de Gaia (entre #3, #4, #5, #6, #8, #9, #10, #11)
      const pool = [3, 4, 5, 6, 8, 9, 10, 11];
      shuffleArrayInPlace(pool);
      const chosenTwo = pool.slice(0, 2);
      addHistory(room, `⚡ Dupla Convergência: ativando automaticamente os Eventos #${chosenTwo[0]} e #${chosenTwo[1]}!`, "highlight");
      chosenTwo.forEach((evNum) => {
        if (evNum === 3) {
          const originPos = actor.position || 0;
          activePlayers.filter((p) => Math.abs((p.position || 0) - originPos) <= 3).forEach((p) => applyEventPositionDelta(room, p, -2, "Dupla Convergência (#3)"));
        } else if (evNum === 4) {
          const maxPos = Math.max(...activePlayers.map((p) => p.position || 0));
          const leaders = activePlayers.filter((p) => (p.position || 0) === maxPos);
          if (leaders.some((l) => l.id === actor.id)) applyEventPositionDelta(room, actor, -2, "Dupla Convergência (#4)");
          else leaders.forEach((l) => applyEventPositionDelta(room, l, -4, "Dupla Convergência (#4)"));
        } else if (evNum === 5) {
          const maxPos = Math.max(...activePlayers.map((p) => p.position || 0));
          activePlayers.forEach((p) => applyEventPositionDelta(room, p, (p.position || 0) === maxPos ? 1 : 2, "Dupla Convergência (#5)"));
        } else if (evNum === 6) {
          activePlayers.filter((p) => p.id !== actor.id).forEach((p) => applyEventPositionDelta(room, p, -1, "Dupla Convergência (#6)"));
        } else if (evNum === 8) {
          applyEventPositionDelta(room, actor, 2, "Dupla Convergência (#8)");
          const behind = activePlayers.filter((p) => p.id !== actor.id && (p.position || 0) < (actor.position || 0)).sort((a, b) => (b.position || 0) - (a.position || 0));
          if (behind[0]) applyEventPositionDelta(room, behind[0], 2, "Dupla Convergência (#8)");
        } else if (evNum === 9) {
          activePlayers.filter((p) => (p.position || 0) >= 2 && (p.position || 0) % 2 === 0).forEach((p) => applyEventPositionDelta(room, p, -2, "Dupla Convergência (#9)"));
        } else if (evNum === 10) {
          applyEventPositionDelta(room, actor, 3, "Dupla Convergência (#10)");
          actor.gaiaClimateShield = true;
        } else if (evNum === 11) {
          applyEventPositionDelta(room, actor, 4, "Dupla Convergência (#11)");
          const minPos = Math.min(...activePlayers.map((p) => p.position || 0));
          activePlayers.filter((p) => (p.position || 0) === minPos && p.id !== actor.id).forEach((l) => applyEventPositionDelta(room, l, 3, "Dupla Convergência (#11)"));
        }
      });
    });
    return;
  } else if (spec.kind === "self_and_last_move") {
    schedulePostPopupAction(room, () => {
      const minPos = activePlayers.length ? Math.min(...activePlayers.map((p) => p.position || 0)) : 0;
      const lasts = activePlayers.filter((p) => (p.position || 0) === minPos && p.id !== actor.id);
      applyEventPositionDelta(room, actor, spec.selfDelta || 4, `Evento #${evRes.sum} (Impulso Extremo)`);
      lasts.forEach((l) => applyEventPositionDelta(room, l, spec.lastDelta || 3, `Evento #${evRes.sum} (Último)`));
    });
    return;
  } else if (spec.kind === "if_has_piece_move") {
    schedulePostPopupAction(room, () => {
      if ((actor.pieces || 0) >= 1) {
        applyEventPositionDelta(room, actor, spec.delta || 2, `Evento #${evRes.sum} (Acesso Autenticado)`);
      } else {
        addHistory(room, `⚡ Evento #${evRes.sum}: ${actor.name} não possui peças ainda (sem avanço).`, "info");
      }
    });
    return;
  } else if (spec.kind === "pick_target_throttle") {
    const candidates = activePlayers.filter((p) => p.id !== actor.id);
    if (!candidates.length) {
      if (!hasPendingTurnBlockingState(room)) scheduleAutoPassTurn(room, 550);
      return;
    }
    t.eventTargetPickSeq = (t.eventTargetPickSeq || 0) + 1;
    t.pendingEventTargetPick = {
      seq: t.eventTargetPickSeq,
      universeId: evRes.universeId,
      sum: evRes.sum,
      title: spec.title || "Throttling",
      prompt: spec.prompt || "Escolha outro jogador:",
      actorId: actor.id,
      actorName: actor.name,
      selfDelta: 0,
      targetDelta: 0,
      throttlePenalty: spec.penalty || -2,
      candidateIds: candidates.map((p) => p.id),
    };
    return;
  } else if (spec.kind === "odd_tiles_retreat") {
    schedulePostPopupAction(room, () => {
      const affected = activePlayers.filter((p) => (p.position || 0) >= 1 && (p.position || 0) % 2 === 1);
      if (affected.length) {
        affected.forEach((p) => applyEventPositionDelta(room, p, spec.delta || -1, `Evento #${evRes.sum} (Casa ímpar)`));
      } else {
        addHistory(room, `⚡ Evento #${evRes.sum}: ninguém estava em casa ímpar.`, "info");
      }
    });
    return;
  } else if (spec.kind === "collect_nearest_cannon") {
    schedulePostPopupAction(room, () => {
      const slots = ensureCannonSlots(room);
      const nextSlot =
        slots.find((s) => s.status === "missing") ||
        slots.find((s) => s.status === "repaired") ||
        slots.find((s) => s.status === "destroyed");
      const removed = removeBackmostAblonToken(room, false);
      if (nextSlot) {
        nextSlot.status = "collected";
        nextSlot.collectedBy = actor.name;
      }
      actor.pieces = (actor.pieces || 0) + 1;
      addHistory(
        room,
        `⚙️ Evento #${evRes.sum}: ${actor.name} coletou peça do Canhão${removed ? ` (Casa ${removed.tileId})` : ""}${nextSlot ? ` → Slot #${nextSlot.num}` : ""}!`,
        "highlight"
      );
    });
    return;
  } else if (spec.kind === "meteor_delta") {
    schedulePostPopupAction(room, () => {
      t.meteorPosition = Math.max(0, Math.min(12, (t.meteorPosition || 0) + (spec.delta || -1)));
      addHistory(room, `☄️ Evento #${evRes.sum}: Marcador do Ablon-13 recuou para ${t.meteorPosition}/12!`, "highlight");
    });
    return;
  } else if (spec.kind === "disable_actor_nexus") {
    schedulePostPopupAction(room, () => {
      actor.nexusDisabledUntilTurn = true;
      addHistory(room, `🔒 Evento #${evRes.sum}: Habilidade Nexus de ${actor.name} desativada até o próximo turno!`, "highlight");
    });
    return;
  } else if (spec.kind === "disable_global_nexus_until_4") {
    schedulePostPopupAction(room, () => {
      t.globalNexusSuppressed = true;
      addHistory(room, `🔒 Evento #${evRes.sum}: Supressão Global — nenhuma Habilidade Nexus pode ser ativada até alguém tirar 4 no dado!`, "highlight");
    });
    return;
  } else if (spec.kind === "all_move") {
    schedulePostPopupAction(room, () => {
      const list = activePlayers.filter((p) => {
        if (spec.scope === "survivors") return !p.isZombie;
        if (spec.scope === "others") return p.id !== actor.id;
        return true;
      });
      list.forEach((p) => applyEventPositionDelta(room, p, spec.delta, `Evento #${evRes.sum}`));
    });
    return;
  } else if (spec.kind === "self_and_leader_move") {
    schedulePostPopupAction(room, () => {
      const maxPos = activePlayers.length ? Math.max(...activePlayers.map((p) => p.position || 0)) : actor.position || 0;
      const leaders = activePlayers.filter((p) => (p.position || 0) === maxPos);
      const actorIsLeader = leaders.some((p) => p.id === actor.id);
      if (spec.onlyLeaderIfSelf) {
        if (actorIsLeader) {
          applyEventPositionDelta(room, actor, spec.selfDelta, `Evento #${evRes.sum}`);
        } else {
          leaders.forEach((l) => applyEventPositionDelta(room, l, spec.leaderDelta, `Evento #${evRes.sum} (Líder)`));
        }
      } else {
        applyEventPositionDelta(room, actor, spec.selfDelta, `Evento #${evRes.sum}`);
        leaders
          .filter((l) => l.id !== actor.id)
          .forEach((l) => applyEventPositionDelta(room, l, spec.leaderDelta, `Evento #${evRes.sum} (Líder)`));
      }
    });
    return;
  } else if (spec.kind === "pick_target_move") {
    const candidates = activePlayers.filter((p) => {
      if (p.id === actor.id) return false;
      if (spec.targetFilter === "ahead") return (p.position || 0) > (actor.position || 0);
      return true;
    });
    if (!candidates.length) {
      if (spec.selfDelta) {
        schedulePostPopupAction(room, () => {
          applyEventPositionDelta(room, actor, spec.selfDelta, `Evento #${evRes.sum}`);
        });
      } else if (!hasPendingTurnBlockingState(room)) {
        scheduleAutoPassTurn(room, 550);
      }
      return;
    }
    t.eventTargetPickSeq = (t.eventTargetPickSeq || 0) + 1;
    t.pendingEventTargetPick = {
      seq: t.eventTargetPickSeq,
      universeId: evRes.universeId,
      sum: evRes.sum,
      title: spec.title || `Evento #${evRes.sum}`,
      prompt: spec.prompt || "Escolha um jogador:",
      actorId: actor.id,
      actorName: actor.name,
      selfDelta: spec.selfDelta || 0,
      targetDelta: spec.targetDelta || 0,
      candidateIds: candidates.map((p) => p.id),
    };
    return;
  }

  if (!hasPendingTurnBlockingState(room)) {
    scheduleAutoPassTurn(room, 550);
  }
}

function buildEventRollChallenge(room, actor, universeId, sum) {
  const byU = EVENT_ROLL_CHALLENGES[universeId];
  const spec = byU && byU[sum];
  if (!spec) return null;

  const activePlayers = (room.players || []).filter((p) => Boolean(p.charId));
  const list = activePlayers.length ? activePlayers : room.players || [];
  let targetIds = [];
  let needsPick = false;

  if (spec.scope === "all") {
    targetIds = list.map((p) => p.id);
  } else if (spec.scope === "survivors") {
    targetIds = list.filter((p) => !p.isZombie).map((p) => p.id);
    if (!targetIds.length) return null;
  } else if (spec.scope === "last") {
    const others = list.filter((p) => p.id !== actor.id && !p.eliminated);
    if (!others.length) return null;
    others.sort((a, b) => (a.position || 0) - (b.position || 0));
    targetIds = [actor.id, others[0].id];
  } else if (spec.scope === "pick") {
    const others = list.filter((p) => p.id !== actor.id);
    if (!others.length) return null;
    needsPick = true;
    targetIds = [actor.id];
  } else {
    targetIds = [actor.id];
  }

  return {
    kind: "event",
    sum,
    title: spec.title,
    effect: spec.effect,
    diceCount: spec.diceCount,
    needsPick,
    initiatorId: actor.id,
    initiatorName: actor.name,
    targetIds,
    rolls: {},
    summaryRule: spec.summaryRule,
    retreatDelta: spec.retreatDelta,
    bonusDelta: spec.bonusDelta,
    seq: (room.table.lastEventRollSeq || 0),
  };
}

function handleCommand(room, player, cmd) {
  const type = cmd.type;
  const t = room.table;

  switch (type) {
    case "lobby.updateRoomSettings": {
      if (player.id !== room.hostId) {
        throw new Error("Apenas o anfitrião pode configurar a sala.");
      }
      if (room.status === "started") {
        throw new Error("Não é possível alterar as configurações da sala com a partida em andamento.");
      }

      if (typeof cmd.roomName === "string") {
        const clean = cmd.roomName.trim().slice(0, 60);
        if (clean) room.roomName = clean;
      }

      if (cmd.maxPlayers !== undefined) {
        const nextMax = Math.max(2, Math.min(8, Math.round(Number(cmd.maxPlayers) || 8)));
        if (nextMax < room.players.length) {
          throw new Error(`Já existem ${room.players.length} jogadores na sala. O limite não pode ser menor que isso.`);
        }
        room.maxPlayers = nextMax;
      }

      if (Array.isArray(cmd.allowedUniverses)) {
        const valid = Array.from(new Set(cmd.allowedUniverses.filter((u) => ALL_ALTERNATIVE_UNIVERSES.includes(u))));
        if (valid.length < 2) {
          throw new Error("Selecione pelo menos 2 universos alternativos (além de O Alerta, que é padrão).");
        }
        room.allowedUniverses = valid;
        t.universeDeck = buildShuffledUniverseDeck(room.players.length, valid);
      }

      if (cmd.characterMode === "random" || cmd.characterMode === "choose") {
        const nextMode = cmd.characterMode;
        if (room.characterMode !== nextMode) {
          room.characterMode = nextMode;
          if (nextMode === "random") {
            room.players.forEach((p) => {
              p.charId = null;
            });
          } else {
            room.players.forEach((p) => {
              if (!p.charId) p.ready = false;
            });
          }
        }
      }

      const uNames = (room.allowedUniverses || ALL_ALTERNATIVE_UNIVERSES)
        .map((u) => UNIVERSE_DISPLAY_NAMES[u] || u)
        .join(", ");
      addHistory(
        room,
        `⚙️ Sala configurada por ${player.name}: "${room.roomName}" · Limite ${room.maxPlayers || 8} jog. · Personagens: ${
          room.characterMode === "random" ? "Sortido" : "Escolha Livre"
        } · Universos: ${uNames}.`,
        "highlight"
      );
      break;
    }

    case "lobby.setCharacterMode": {
      if (player.id !== room.hostId) {
        throw new Error("Apenas o anfitrião pode alterar o modo de seleção de personagens.");
      }
      if (room.status === "started") {
        throw new Error("Não é possível alterar o modo de personagens com a partida em andamento.");
      }
      const nextMode = cmd.characterMode === "random" ? "random" : "choose";
      if (room.characterMode === nextMode) break;
      room.characterMode = nextMode;
      if (nextMode === "random") {
        room.players.forEach((p) => {
          p.charId = null;
        });
        addHistory(room, `🎲 Modo de personagens alterado para: SORTEIO AUTOMÁTICO (ninguém escolhe; será sorteado ao iniciar).`, "highlight");
      } else {
        room.players.forEach((p) => {
          if (!p.charId) p.ready = false;
        });
        addHistory(room, `🎭 Modo de personagens alterado para: ESCOLHA LIVRE (cada jogador escolhe seu agente).`, "highlight");
      }
      break;
    }

    case "lobby.selectCharacter": {
      if (room.characterMode === "random") {
        throw new Error("Neste modo os personagens são sorteados automaticamente ao iniciar a partida!");
      }
      const targetPlayer = (() => {
        const cand = cmd.playerId ? room.players.find((p) => p.id === cmd.playerId) : null;
        if (cand && (player.id === room.hostId || canControlTarget(player, cand))) return cand;
        return player;
      })();
      if (cmd.random) {
        targetPlayer.charId = null;
        targetPlayer.wantsRandom = true;
        if (room.status !== "started") {
          targetPlayer.ready = false;
        }
        addHistory(room, `🎲 ${targetPlayer.name} escolheu jogar Na Sorte (personagem será revelado ao iniciar).`);
        break;
      }
      const charId = String(cmd.charId || "");
      if (!CHARACTERS.some((c) => c.id === charId)) {
        throw new Error("Personagem inválido.");
      }
      const alreadyTaken = room.players.find((p) => p.id !== targetPlayer.id && p.charId === charId);
      if (alreadyTaken) {
        throw new Error(`Este agente já está em uso por ${alreadyTaken.name}.`);
      }
      targetPlayer.charId = charId;
      targetPlayer.wantsRandom = false;
      if (room.status !== "started") {
        targetPlayer.ready = false;
      }
      const ch = CHARACTERS.find((c) => c.id === charId);
      addHistory(room, `${targetPlayer.name} escolheu o agente ${ch.name}.`);
      break;
    }

    case "lobby.toggleReady": {
      const targetList = cmd.playerId
        ? room.players.filter((p) => p.id === cmd.playerId && (player.id === room.hostId || canControlTarget(player, p)))
        : room.players.filter((p) => canControlTarget(player, p));
      if (!targetList.length) break;
      if (room.characterMode !== "random") {
        const unchosen = targetList.filter((p) => !p.charId && !p.wantsRandom);
        if (unchosen.length > 0) {
          throw new Error(`Escolha um personagem primeiro para: ${unchosen.map((p) => p.name).join(", ")}.`);
        }
      }
      const allReadyNow = targetList.every((p) => Boolean(p.ready));
      const nextReady = typeof cmd.ready === "boolean" ? cmd.ready : !allReadyNow;
      targetList.forEach((p) => {
        p.ready = nextReady;
      });
      break;
    }

    case "lobby.updateName": {
      const newName = String(cmd.name || "").trim().slice(0, 24);
      if (newName.length >= 2) {
        player.name = newName;
      }
      break;
    }

    case "lobby.updateRoom": {
      if (player.id !== room.hostId) throw new Error("Apenas o anfitrião pode configurar a sala.");
      if (typeof cmd.roomName === "string") {
        room.roomName = cmd.roomName.trim().slice(0, 60) || room.roomName;
      }
      if (cmd.visibility === "open" || cmd.visibility === "closed") {
        room.visibility = cmd.visibility;
      }
      break;
    }

    case "lobby.addBotOrLocalPlayer": {
      if (room.players.length >= 8) throw new Error("Limite máximo de 8 jogadores atingido.");
      const idx = room.players.length + 1;
      const isRandomChars = room.characterMode === "random";
      const assignedCharId =
        isRandomChars && room.status !== "started"
          ? null
          : isRandomChars
            ? pickRandomAvailableCharacter(room)
            : pickAvailableCharacter(room);
      const ch = assignedCharId ? CHARACTERS.find((c) => c.id === assignedCharId) : null;
      room.players.push({
        id: "p_" + crypto.randomBytes(6).toString("hex"),
        token: generateToken(),
        ownerId: player.id, // Pode ser controlado pelo criador
        name: cmd.name ? String(cmd.name).trim().slice(0, 24) : `Agente ${idx}`,
        charId: ch ? ch.id : null,
        ready: isRandomChars ? Boolean(player.ready) : false,
        position: 0,
        offsetX: 0,
        offsetY: 0,
        isZombie: false,
        pieces: 0,
        lastSeen: Date.now(),
      });
      addHistory(
        room,
        ch
          ? `${player.name} adicionou um slot de agente (${ch.name}).`
          : `${player.name} adicionou um slot de agente (personagem será sorteado).`
      );
      break;
    }

    case "lobby.removePlayer": {
      if (player.id !== room.hostId) throw new Error("Apenas o anfitrião pode remover jogadores.");
      const targetId = cmd.playerId;
      if (targetId === room.hostId) throw new Error("O anfitrião não pode remover a si mesmo.");
      const idx = room.players.findIndex((p) => p.id === targetId);
      if (idx !== -1) {
        const removed = room.players.splice(idx, 1)[0];
        if (t.activePlayerIndex >= room.players.length) {
          t.activePlayerIndex = 0;
        }
        addHistory(room, `${removed.name} saiu da mesa.`);
      }
      break;
    }

    case "lobby.reorderPlayer": {
      const idx = room.players.findIndex((p) => p.id === cmd.playerId);
      if (idx === -1) break;
      const dir = Number(cmd.direction) < 0 ? -1 : 1;
      const newIdx = idx + dir;
      if (newIdx >= 0 && newIdx < room.players.length) {
        const [item] = room.players.splice(idx, 1);
        room.players.splice(newIdx, 0, item);
        addHistory(room, `🔄 Ordem de turnos atualizada (${item.name} → #${newIdx + 1}).`);
      }
      break;
    }

    case "lobby.shuffleTurnOrder": {
      for (let i = room.players.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [room.players[i], room.players[j]] = [room.players[j], room.players[i]];
      }
      t.activePlayerIndex = 0;
      addHistory(room, `🎲 Ordem de turnos sorteada aleatoriamente por ${player.name}!`, "highlight");
      break;
    }

    case "lobby.startGame": {
      const isRandomChars = room.characterMode === "random";
      if (room.status !== "started") {
        if (player.id !== room.hostId) {
          throw new Error("Apenas o anfitrião (Host) da sala pode iniciar a partida.");
        }
        if (!isRandomChars) {
          const unchosen = room.players.filter((p) => !p.charId && !p.wantsRandom);
          if (unchosen.length > 0) {
            throw new Error(`Aguardando escolha de personagem de: ${unchosen.map((p) => p.name).join(", ")}.`);
          }
        }
        const notReady = room.players.filter((p) => !p.ready);
        if (notReady.length > 0) {
          throw new Error(`Aguardando todos ficarem prontos (faltam: ${notReady.map((p) => p.name).join(", ")}).`);
        }

        // Se o modo for sem escolha ("random"), sorteia 1 personagem exclusivo para cada jogador ao iniciar!
        if (isRandomChars) {
          assignRandomCharactersToAll(room);
        } else {
          room.players.forEach((p) => {
            if (p.wantsRandom && !p.charId) {
              p.charId = pickRandomAvailableCharacter(room);
            }
            p.wantsRandom = false;
          });
        }

        // Sorteia automaticamente a ordem dos jogadores assim que entram na partida!
        shuffleArrayInPlace(room.players);
        t.activePlayerIndex = 0;

        room.status = "started";
        t.isPlaytestMode = Boolean(cmd.isPlaytestMode);
        t.universeDeck = buildShuffledUniverseDeck(room.players.length, room.allowedUniverses);
        t.universeChangesCount = 0;

        const orderSummary = room.players
          .map((p, i) => {
            const ch = CHARACTERS.find((c) => c.id === p.charId);
            return `${i + 1}º ${p.name}${ch ? ` (${ch.name})` : ""}`;
          })
          .join(" · ");
        addHistory(
          room,
          isRandomChars
            ? `🎲 Partida iniciada! Personagens e ordem dos turnos sorteados: ${orderSummary}.`
            : `🎲 Partida iniciada! Ordem dos turnos sorteada: ${orderSummary}.`,
          "highlight"
        );
      } else {
        if (!player.charId) {
          if (isRandomChars || player.wantsRandom) {
            player.charId = pickRandomAvailableCharacter(room);
            player.wantsRandom = false;
          } else {
            throw new Error("Escolha um personagem antes de entrar na partida.");
          }
        }
        player.ready = true;
      }
      break;
    }

    case "table.setMode": {
      t.isPlaytestMode = Boolean(cmd.isPlaytestMode);
      break;
    }

    case "table.setDiceCount": {
      t.diceCount = cmd.count === 2 ? 2 : 1;
      break;
    }

    case "table.rollMoveDice": {
      const activeTurnPlayer = room.players[t.activePlayerIndex];
      const isFreeEventRoll = Boolean(t.suppressMovementHighlightForEvent || t.eventRollChallenge);

      let roller = player;
      if (!isFreeEventRoll && activeTurnPlayer) {
        if (activeTurnPlayer.eliminated) {
          advanceTurnInternal(room);
          break;
        }
        if (!canControlTarget(player, activeTurnPlayer)) {
          throw new Error(`Aguarde a sua vez! Agora é o turno de ${activeTurnPlayer.name}.`);
        }
        roller = activeTurnPlayer;
      } else if (cmd.asPlayerId) {
        const tgt = room.players.find((p) => p.id === cmd.asPlayerId);
        if (tgt && canControlTarget(player, tgt)) roller = tgt;
      }

      const isTurnRoll = Boolean(activeTurnPlayer && roller.id === activeTurnPlayer.id) && !isFreeEventRoll;

      if (t.pendingRupturePrompt && t.pendingRupturePrompt.status === "rolled") {
        t.pendingRupturePrompt = null;
      }
      if (
        isTurnRoll &&
        t.lastUniverseTransition &&
        !t.lastUniverseTransition.allConfirmed &&
        t.lastUniverseTransition.requiresDimensionalQuake === false
      ) {
        t.lastUniverseTransition.allConfirmed = true;
      }

      if (
        isTurnRoll &&
        (t.autoPassPending ||
          t.pendingOrionEventChoice ||
          t.pendingZombieDiceChoice ||
          t.pendingEventTargetPick ||
          t.pendingCannonRoll ||
          (t.pendingRupturePrompt && t.pendingRupturePrompt.status === "awaiting_roll") ||
          t.finalIncursionPrompt)
      ) {
        // Ignora silenciosamente cliques duplicados enquanto o peão está andando ou há decisão pendente
        break;
      }

      if (!t.matchStartedAt) {
        t.matchStartedAt = Date.now();
        t.matchEndedAt = null;
        appendMatchLog(room, {
          type: "match_timer",
          actor: roller.name,
          message: `⏱️ Cronômetro da Partida #${t.matchNumber || 1} iniciado na primeira rolagem de dado.`,
          details: {
            matchNumber: t.matchNumber || 1,
            event: "start",
            startedAt: new Date(t.matchStartedAt).toISOString(),
          },
        });
      }
      if (roller.isZombie || t.activeUniverseId === "ablon-13") {
        t.diceCount = 2;
      } else if (cmd.count === 1 || cmd.count === 2) {
        t.diceCount = cmd.count;
      } else {
        t.diceCount = 1;
      }
      const d1 = Math.floor(Math.random() * 6) + 1;
      const d2 = Math.floor(Math.random() * 6) + 1;
      const sum = t.diceCount === 2 ? d1 + d2 : d1;

      t.diceValues = [d1, d2];
      t.diceRotation = {
        d1: randomSpinAngles(d1),
        d2: randomSpinAngles(d2),
      };
      t.lastRollSeq = (t.lastRollSeq || 0) + 1;
      t.lastMoveSteps = sum;
      t.lastDiceRollerName = roller.name;
      t.lastDiceRollerId = roller.id;
      t.pendingLandingHighlight = null;

      const ch = roller.charId ? CHARACTERS.find((c) => c.id === roller.charId) : null;
      const rollRecord = {
        playerId: roller.id,
        playerName: roller.name,
        charName: ch ? ch.name : "",
        color: ch ? ch.color : "#38bdf8",
        count: t.diceCount,
        d1,
        d2,
        sum,
        seq: t.lastRollSeq,
        time: Date.now(),
      };
      roller.lastRoll = rollRecord;

      if (!Array.isArray(t.recentRolls)) t.recentRolls = [];
      t.recentRolls = [rollRecord, ...t.recentRolls.filter((r) => r.playerId !== roller.id)].slice(0, 8);

      const rollDesc = roller.isZombie
        ? `2D6 (Zumbi) = [${d1}] ou [${d2}]`
        : t.diceCount === 1
          ? `1D6 = [${d1}]`
          : `2D6 = [${d1} + ${d2} = ${sum}]`;
      addHistory(room, `🎲 ${roller.name} rolou: ${rollDesc}.`, "roll");

      // Ablon-13 Evento #11 (Supressão Global): desbloqueia Habilidades Nexus assim que qualquer jogador tirar 4 no dado!
      if (t.globalNexusSuppressed && (d1 === 4 || (t.diceCount === 2 && d2 === 4))) {
        t.globalNexusSuppressed = false;
        addHistory(room, `🔓 ${roller.name} tirou 4 no dado! Supressão Global encerrada — Habilidades Nexus liberadas!`, "highlight");
      }

      if (isTurnRoll) {
        if (roller.isZombie) {
          if (d1 === d2) {
            executeAutomaticTurnMovement(room, roller, d1, 0, 1);
          } else {
            t.zombieChoiceSeq = (t.zombieChoiceSeq || 0) + 1;
            t.pendingZombieDiceChoice = {
              seq: t.zombieChoiceSeq,
              playerId: roller.id,
              playerName: roller.name,
              d1,
              d2,
            };
            addHistory(room, `🧟 ${roller.name} (Zumbi) escolhendo entre o dado [${d1}] ou [${d2}].`, "info");
          }
        } else {
          executeAutomaticTurnMovement(room, roller, d1, d2, t.diceCount);
        }
      }
      break;
    }

    case "table.chooseZombieDie": {
      const choice = t.pendingZombieDiceChoice;
      if (!choice) break;
      const targetP = room.players.find((p) => p.id === choice.playerId);
      if (targetP && !canControlTarget(player, targetP) && player.id !== room.hostId) {
        throw new Error(`Apenas ${targetP.name} pode escolher o dado do Zumbi.`);
      }
      const chosen = Number(cmd.dieValue);
      if (chosen !== choice.d1 && chosen !== choice.d2) {
        throw new Error("Valor de dado inválido.");
      }
      t.pendingZombieDiceChoice = null;
      if (targetP) {
        addHistory(room, `🧟 ${targetP.name} (Zumbi) escolheu andar [${chosen}] casa(s).`, "roll");
        executeAutomaticTurnMovement(room, targetP, chosen, 0, 1);
      }
      break;
    }

    case "table.orionEventDecision": {
      const choice = t.pendingOrionEventChoice;
      if (!choice) break;
      const targetP = room.players.find((p) => p.id === choice.playerId);
      if (targetP && !canControlTarget(player, targetP) && player.id !== room.hostId) {
        throw new Error(`Apenas ${targetP.name} (Orion) pode decidir se ativa o Evento Nexus.`);
      }
      const activate = Boolean(cmd.activate);
      t.pendingOrionEventChoice = null;

      if (activate && targetP) {
        addHistory(room, `⚡ ${targetP.name} (Orion) escolheu ATIVAR o Evento Nexus na Casa ${choice.tileId}!`, "event");
        executeEventNexusRoll(room, targetP, {
          tileId: choice.tileId,
          universeId: choice.universeId || t.activeUniverseId,
        });
      } else {
        t.orionNexusFxSeq = (t.orionNexusFxSeq || 0) + 1;
        t.lastOrionNexusFx = {
          seq: t.orionNexusFxSeq,
          playerId: targetP ? targetP.id : choice.playerId,
          tileId: choice.tileId,
        };
        addHistory(room, `🛡️ ${choice.playerName} (Orion) escolheu NÃO ativar o Evento Nexus na Casa ${choice.tileId}.`, "highlight");
        scheduleAutoPassTurn(room, 1850);
      }
      break;
    }

    case "table.activateRupturePoint": {
      if (t.activeUniverseId === "ablon-13" && (t.meteorPosition || 0) >= 7) {
        throw new Error("Os Pontos de Ruptura (?) estão desativados a partir da Rodada 7 da trilha do Ablon-13!");
      }
      // Quando um jogador cai em um Ponto de Ruptura (?) e clica em "Ativar Ponto de Ruptura", abre a tabela/grid de eventos para todos na sala!
      t.activeRuptureAlert = null;
      t.rupturePromptSeq = (t.rupturePromptSeq || 0) + 1;
      t.pendingRupturePrompt = {
        seq: t.rupturePromptSeq,
        playerId: player.id,
        playerName: player.name,
        charId: player.charId,
        tileId: player.position,
        universeId: t.activeUniverseId,
        status: "awaiting_roll",
      };
      addHistory(
        room,
        `⚡ ${player.name} ativou o Ponto de Ruptura (Casa ${player.position})! Aguardando rolagem na Tabela de Eventos.`,
        "event"
      );
      break;
    }

    case "table.dismissRupturePrompt": {
      if (cmd.reason === "orion_ignore") {
        t.orionNexusFxSeq = (t.orionNexusFxSeq || 0) + 1;
        t.lastOrionNexusFx = {
          seq: t.orionNexusFxSeq,
          playerId: player.id,
          tileId: player.position,
        };
        addHistory(room, `🛡️ ${player.name} (Orion) escolheu ignorar o Ponto de Ruptura!`, "highlight");
        t.pendingRupturePrompt = null;
        t.pendingOrionEventChoice = null;
        t.activeRuptureAlert = null;
        if (!hasPendingTurnBlockingState(room)) {
          scheduleAutoPassTurn(room, 1850);
        }
        break;
      }
      resolvePendingEventAfterPopup(room, player);
      break;
    }

    case "table.rollCannonDice": {
      const cr = t.pendingCannonRoll;
      if (!cr || cr.status !== "awaiting_roll") break;
      const actor = room.players.find((p) => p.id === cr.playerId);
      if (actor && !canControlTarget(player, actor) && player.id !== room.hostId) {
        throw new Error(`Apenas ${actor.name} (ou o anfitrião) pode rolar os dados do Canhão.`);
      }

      const d1 = Math.floor(Math.random() * 6) + 1;
      const d2 = Math.floor(Math.random() * 6) + 1;
      const slots = ensureCannonSlots(room);
      const outcomes = [];

      for (const val of [d1, d2]) {
        const slot = slots.find((s) => s.num === val);
        if (!slot) continue;
        if (slot.status === "missing") {
          slot.status = "collected";
          slot.collectedBy = actor ? actor.name : player.name;
          const removed = removeBackmostAblonToken(room, false);
          if (actor) actor.pieces = (actor.pieces || 0) + 1;
          outcomes.push({
            die: val,
            kind: "collected",
            tileRemoved: removed ? removed.tileId : null,
            label: removed
              ? `Peça #${val} COLETADA! (Ficha da Casa ${removed.tileId} → Slot ${val})`
              : `Peça #${val} COLETADA no Canhão!`,
          });
        } else if (slot.status === "destroyed") {
          slot.status = "repaired";
          outcomes.push({
            die: val,
            kind: "repaired",
            tileRemoved: null,
            label: `Peça #${val} CONSERTADA! (Tire ${val} mais 1× para coletar)`,
          });
        } else if (slot.status === "repaired") {
          slot.status = "collected";
          slot.collectedBy = actor ? actor.name : player.name;
          const removed = removeBackmostAblonToken(room, true);
          if (actor) actor.pieces = (actor.pieces || 0) + 1;
          outcomes.push({
            die: val,
            kind: "collected",
            tileRemoved: removed ? removed.tileId : null,
            label: removed
              ? `Peça #${val} COLETADA após conserto! (Casa ${removed.tileId} → Slot ${val})`
              : `Peça #${val} COLETADA após conserto!`,
          });
        } else {
          outcomes.push({
            die: val,
            kind: "already",
            tileRemoved: null,
            label: `Peça #${val} já estava no Canhão.`,
          });
        }
      }

      cr.status = "rolled";
      cr.d1 = d1;
      cr.d2 = d2;
      cr.outcomes = outcomes;

      const summary = outcomes.map((o) => o.label).join(" · ");
      addHistory(room, `⚙️ ${actor ? actor.name : player.name} rolou 2D6 do Canhão: [${d1}] e [${d2}] — ${summary}`, "highlight");
      evaluateMatchOutcome(room);
      break;
    }

    case "table.pickCannonDie": {
      const ch = t.pendingCannonDieChoice;
      if (!ch) break;
      const actor = room.players.find((p) => p.id === ch.playerId);
      if (actor && !canControlTarget(player, actor) && player.id !== room.hostId) {
        throw new Error(`Apenas ${actor.name} (ou o anfitrião) pode escolher o dado do Canhão.`);
      }
      const chosenDie = Number(cmd.die);
      const valid = Array.isArray(ch.options) && ch.options.some((o) => o.die === chosenDie);
      if (!valid) throw new Error("Escolha um dos dois dados válidos.");

      const slots = ensureCannonSlots(room);
      const slot = slots.find((s) => s.num === chosenDie);
      let outcome = null;
      if (slot && slot.status === "missing") {
        slot.status = "collected";
        slot.collectedBy = actor ? actor.name : ch.playerName;
        const removed = removeBackmostAblonToken(room, false);
        if (actor) actor.pieces = (actor.pieces || 0) + 1;
        outcome = {
          die: chosenDie,
          kind: "collected",
          tileRemoved: removed ? removed.tileId : null,
          label: `Dado [${chosenDie}] escolhido → Peça #${chosenDie} COLETADA!`,
        };
      } else if (slot && slot.status === "destroyed") {
        slot.status = "repaired";
        outcome = {
          die: chosenDie,
          kind: "repaired",
          tileRemoved: null,
          label: `Dado [${chosenDie}] escolhido → Peça #${chosenDie} CONSERTADA! (Tire ${chosenDie} mais 1× para coletar)`,
        };
      } else if (slot && slot.status === "repaired") {
        slot.status = "collected";
        slot.collectedBy = actor ? actor.name : ch.playerName;
        const removed = removeBackmostAblonToken(room, true);
        if (actor) actor.pieces = (actor.pieces || 0) + 1;
        outcome = {
          die: chosenDie,
          kind: "collected",
          tileRemoved: removed ? removed.tileId : null,
          label: `Dado [${chosenDie}] escolhido → Peça #${chosenDie} COLETADA após conserto!`,
        };
      }

      const shouldCheckLanding = Boolean(ch.pendingLandingCheck && actor);
      t.pendingCannonDieChoice = null;

      if (outcome) {
        t.cannonAutoFxSeq = (t.cannonAutoFxSeq || 0) + 1;
        t.lastCannonAutoFx = {
          seq: t.cannonAutoFxSeq,
          playerId: actor ? actor.id : ch.playerId,
          playerName: actor ? actor.name : ch.playerName,
          dice: [chosenDie],
          crossedTileIds: ch.crossedTileIds || [],
          outcomes: [outcome],
        };
        addHistory(room, `⚙️ Canhão: ${actor ? actor.name : ch.playerName} — ${outcome.label}`, "highlight");
      }

      let triggeredSpecial = false;
      if (shouldCheckLanding && actor && !actor.eliminated) {
        triggeredSpecial = triggerRuptureOnLanding(room, actor, true, POSITION_ACTIONS.MOVIMENTO);
      }
      evaluateMatchOutcome(room);
      if (!triggeredSpecial && !hasPendingTurnBlockingState(room)) {
        scheduleAutoPassTurn(room, 700);
      }
      break;
    }

    case "table.dismissCannonRoll": {
      const cr = t.pendingCannonRoll;
      if (!cr) break;
      const actor = room.players.find((p) => p.id === cr.playerId);
      const shouldCheckLanding = Boolean(cr.pendingLandingCheck && actor);
      t.pendingCannonRoll = null;
  t.pendingCannonDieChoice = null;

      let triggeredSpecial = false;
      if (shouldCheckLanding && actor && !actor.eliminated) {
        triggeredSpecial = triggerRuptureOnLanding(room, actor, true, POSITION_ACTIONS.MOVIMENTO);
      }
      evaluateMatchOutcome(room);
      if (!triggeredSpecial && !hasPendingTurnBlockingState(room)) {
        scheduleAutoPassTurn(room, 650);
      }
      break;
    }

    case "table.eventPickTarget": {
      const pick = t.pendingEventTargetPick;
      if (!pick) break;
      const actor = room.players.find((p) => p.id === pick.actorId);
      if (actor && !canControlTarget(player, actor) && player.id !== room.hostId) {
        throw new Error(`Apenas ${actor.name} pode escolher o alvo deste evento.`);
      }
      const targetId = String(cmd.targetPlayerId || "");
      if (!Array.isArray(pick.candidateIds) || !pick.candidateIds.includes(targetId)) {
        throw new Error("Jogador alvo inválido para este evento.");
      }
      const targetP = room.players.find((p) => p.id === targetId);
      t.pendingEventTargetPick = null;
      t.pendingRupturePrompt = null;
      addHistory(room, `🎯 ${actor ? actor.name : player.name} escolheu ${targetP ? targetP.name : "alvo"} em ${pick.title}.`, "event");
      schedulePostPopupAction(room, () => {
        if (pick.retreatToNearestRupture && targetP) {
          const ruptBack = Array.from(RUPTURE_TILES)
            .filter((r) => r < (targetP.position || 0))
            .sort((a, b) => b - a);
          const dest = ruptBack.length ? ruptBack[0] : 0;
          applyEventPositionDelta(room, targetP, dest - (targetP.position || 0), pick.title);
        }
        if (pick.throttlePenalty && targetP) {
          targetP.throttledPenalty = pick.throttlePenalty;
          addHistory(room, `🐌 ${pick.title}: próxima rolagem de ${targetP.name} será reduzida em ${Math.abs(pick.throttlePenalty)}!`, "highlight");
        }
        if (pick.selfDelta && actor) {
          applyEventPositionDelta(room, actor, pick.selfDelta, pick.title);
        }
        if (pick.targetDelta && targetP) {
          applyEventPositionDelta(room, targetP, pick.targetDelta, pick.title);
        }
      });
      break;
    }

    case "table.resortPieces": {
      // Overdrive (Hackeado): o jogador que perdeu a casa re-sorteia TODAS as suas fichas de volta na trilha
      const targetP = room.players.find((p) => p.id === cmd.playerId) || player;
      const n = targetP.pieces || 0;
      if (n <= 0) throw new Error(`${targetP.name} não possui fichas para re-sortear.`);
      const used = new Set(t.blackTokens.filter((tk) => !tk.collected).map((tk) => tk.tileId));
      const placed = [];
      for (let i = 0; i < n; i++) {
        const tileId = rollTokenTile(used);
        used.add(tileId);
        t.blackTokens.push({ tileId, collected: false });
        placed.push(tileId);
      }
      targetP.pieces = 0;
      t.blackTokens.sort((a, b) => a.tileId - b.tileId);
      addHistory(room, `🎲 ${targetP.name} perdeu ${n} ficha(s) e elas voltaram à trilha nas casas: ${placed.join(", ")}.`, "highlight");
      break;
    }

    case "table.startDuel": {
      if (t.activeUniverseId !== "elisia") throw new Error("Duelos só existem no universo Elísia.");
      const challenger = room.players.find((p) => p.id === cmd.challengerId) || room.players[t.activePlayerIndex] || player;
      const target = room.players.find((p) => p.id === cmd.targetId);
      if (!target || target.id === challenger.id) throw new Error("Escolha qual jogador será desafiado.");
      if (!canControlTarget(player, challenger) && player.id !== room.hostId) {
        throw new Error("Você só pode desafiar usando o seu próprio personagem.");
      }
      t.duelSeq = (t.duelSeq || 0) + 1;
      t.duel = {
        seq: t.duelSeq,
        challengerId: challenger.id,
        targetId: target.id,
        challengerName: challenger.name,
        targetName: target.name,
        challengerRoll: null,
        targetRoll: null,
        status: "rolling",
        winnerId: null,
        outcome: "",
      };
      addHistory(room, `⚔️ ${challenger.name} desafiou ${target.name} para um DUELO!`, "highlight");
      break;
    }

    case "table.duelRoll": {
      const d = t.duel;
      if (!d || d.status !== "rolling") throw new Error("Não há duelo aguardando rolagem.");
      const asId = cmd.asPlayerId || player.id;
      const side = asId === d.challengerId ? "challenger" : asId === d.targetId ? "target" : null;
      if (!side) throw new Error("Esse jogador não participa do duelo.");
      const roller = room.players.find((p) => p.id === asId);
      if (!canControlTarget(player, roller) && player.id !== room.hostId) {
        throw new Error("Você só pode rolar pelo seu próprio personagem.");
      }
      if (d[`${side}Roll`] !== null) throw new Error("Esse jogador já rolou neste duelo.");
      d[`${side}Roll`] = Math.floor(Math.random() * 6) + 1;
      t.lastDuelRollSeq = (t.lastDuelRollSeq || 0) + 1;
      if (d.challengerRoll !== null && d.targetRoll !== null) {
        const challenger = room.players.find((p) => p.id === d.challengerId);
        const target = room.players.find((p) => p.id === d.targetId);
        const won = d.challengerRoll > d.targetRoll;
        if (won) {
          challenger.position = Math.min(80, challenger.position + 2);
          d.winnerId = challenger.id;
          d.outcome = `${challenger.name} venceu (${d.challengerRoll} x ${d.targetRoll}) e avança +2 casas!`;
        } else {
          challenger.position = target.position;
          d.winnerId = target.id;
          d.outcome = `${challenger.name} perdeu (${d.challengerRoll} x ${d.targetRoll}${
            d.challengerRoll === d.targetRoll ? ", empate conta como derrota" : ""
          }) e recua para a casa ${target.position}.`;
        }
        challenger.offsetX = 0;
        challenger.offsetY = 0;
        d.status = "done";
        addHistory(room, `⚔️ DUELO: ${d.outcome}`, "highlight");
      }
      break;
    }

    case "table.endDuel": {
      t.duel = null;
      break;
    }

    case "table.triggerDimensionalQuake": {
      // Abalo Dimensional: Todos os jogadores recuam 10 casas (sem ativar efeito de casa e respeitando imunes como Despertar de Nebula)
      const hasNexusAwakened = t.activeUniverseId !== "o-alerta";
      room.players.forEach((p) => {
        if (!p.charId) return;
        const effectiveAwakening = p.charId === "paradox" && p.copiedAwakeningFrom ? p.copiedAwakeningFrom : p.charId;
        if (hasNexusAwakened && effectiveAwakening === "nebula") {
          return;
        }
        p.position = Math.max(0, p.position - 10);
        p.offsetX = 0;
        p.offsetY = 0;
      });

      // Limite Dimensional: Máximo de 2 ativações de novos Universos após O Alerta
      let universeMsg = "Limite de 2 trocas atingido — mantém-se o Universo atual.";
      if ((t.universeChangesCount || 0) < 2) {
        if (!Array.isArray(t.universeDeck) || t.universeDeck.length === 0) {
          t.universeDeck = buildShuffledUniverseDeck(room.players.length, room.allowedUniverses).filter((u) => u !== t.activeUniverseId);
        }
        const nextU = t.universeDeck.shift();
        if (nextU) {
          t.universeChangesCount = (t.universeChangesCount || 0) + 1;
          resetUniverseState(room, nextU);
          t.activeUniverseId = nextU;
          t.currentThemeId = UNIVERSE_THEMES[nextU] || "multiverso-original";
          universeMsg = `Novo Universo revelado (${t.universeChangesCount}/2): ${nextU.toUpperCase()}!`;
        }
      }

      if (t.lastEventResult) t.lastEventResult.applied = true;
      t.pendingRupturePrompt = null;
      addHistory(room, `💥 ABALO DIMENSIONAL! Todos recuaram 10 casas! ${universeMsg}`, "highlight");
      break;
    }

    case "table.manualEventAction": {
      // Permite ao jogador da vez executar ações manuais pedidas pelos Eventos Nexus (ex: recuar/avançar outro jogador, trocar lugar, recuar ímpares/pares)
      const kind = cmd.actionKind;
      const hasNexusAwakened = t.activeUniverseId !== "o-alerta";
      const isImmune = (p) => {
        const eff = p.charId === "paradox" && p.copiedAwakeningFrom ? p.copiedAwakeningFrom : p.charId;
        return hasNexusAwakened && eff === "nebula";
      };

      if (kind === "moveTarget") {
        const targetP = room.players.find((p) => p.id === cmd.targetPlayerId);
        if (!targetP) throw new Error("Selecione um jogador alvo.");
        if (isImmune(targetP)) {
          addHistory(room, `🛡️ ${targetP.name} (Despertar Nebula) é imune a movimentos de Eventos Nexus!`, "highlight");
        } else {
          const delta = Number(cmd.delta) || 0;
          const oldP = targetP.position;
          targetP.position = Math.max(0, Math.min(80, oldP + delta));
          checkTokenPickup(room, targetP);
          addHistory(room, `⚡ Evento aplicado por ${player.name}: ${targetP.name} foi da casa ${oldP} → ${targetP.position}.`, "event");
        }
      } else if (kind === "moveParity") {
        const wantOdd = Boolean(cmd.odd);
        const delta = Number(cmd.delta) || -1;
        room.players.forEach((p) => {
          if (!p.charId || p.position === 0 || isImmune(p)) return;
          if ((p.position % 2 !== 0) === wantOdd) {
            p.position = Math.max(0, Math.min(80, p.position + delta));
          }
        });
        addHistory(room, `⚡ Evento moveu jogadores em casas ${wantOdd ? "ímpares" : "pares"} (${delta > 0 ? "+" : ""}${delta}).`, "event");
      }
      if (t.lastEventResult) t.lastEventResult.applied = true;
      break;
    }

    case "table.rollEventDice": {
      t.activeRuptureAlert = null;
      const eventUniverseId = t.pendingRupturePrompt?.universeId || t.activeUniverseId;
      const d1 = Math.floor(Math.random() * 6) + 1;
      const d2 = Math.floor(Math.random() * 6) + 1;
      const sum = d1 + d2;
      t.eventDiceValues = [d1, d2];
      t.eventDiceRotation = {
        d1: randomSpinAngles(d1),
        d2: randomSpinAngles(d2),
      };
      t.lastEventRollSeq = (t.lastEventRollSeq || 0) + 1;

      const isRupture = isRuptureEventForUniverse(eventUniverseId, sum);
      let transitionInfo = null;
      if (isRupture) {
        transitionInfo = activateNextUniverse(
          room,
          `Ruptura Detectada (${d1}+${d2}=${sum})`,
          player.name,
          { requiresDimensionalQuake: true, quakeSteps: -10 }
        );
      }

      t.lastEventResult = {
        d1,
        d2,
        sum,
        universeId: eventUniverseId,
        isRupture,
        transition: transitionInfo,
        applied: false,
        seq: t.lastEventRollSeq,
        rolledByName: player.name,
        rolledById: player.id,
        tileId: t.pendingRupturePrompt?.tileId ?? player.position,
      };
      t.eventRollChallenge = isRupture ? null : buildEventRollChallenge(room, player, eventUniverseId, sum);
      if (t.pendingRupturePrompt) {
        t.pendingRupturePrompt.status = "rolled";
        t.pendingRupturePrompt.sum = sum;
        t.pendingRupturePrompt.d1 = d1;
        t.pendingRupturePrompt.d2 = d2;
      }
      addHistory(room, `⚡ ${player.name} rolou Evento Nexus (2D6): [${d1} + ${d2} = ${sum}].`, "event");
      break;
    }

    case "table.forceEventSum": {
      const eventUniverseId = t.pendingRupturePrompt?.universeId || t.activeUniverseId;
      const sum = Math.max(2, Math.min(12, Number(cmd.sum) || 7));
      const d1 = Math.min(6, Math.max(1, Math.floor(sum / 2)));
      const d2 = sum - d1;
      t.eventDiceValues = [d1, d2];
      t.eventDiceRotation = {
        d1: randomSpinAngles(d1),
        d2: randomSpinAngles(d2),
      };
      t.lastEventRollSeq = (t.lastEventRollSeq || 0) + 1;

      const isRupture = isRuptureEventForUniverse(eventUniverseId, sum);
      let transitionInfo = null;
      if (isRupture) {
        transitionInfo = activateNextUniverse(
          room,
          `Ruptura Detectada (Evento #${sum})`,
          player.name,
          { requiresDimensionalQuake: true, quakeSteps: -10 }
        );
      }

      t.lastEventResult = {
        d1,
        d2,
        sum,
        universeId: eventUniverseId,
        isRupture,
        transition: transitionInfo,
        applied: false,
        seq: t.lastEventRollSeq,
        rolledByName: player.name,
        rolledById: player.id,
      };
      t.eventRollChallenge = isRupture ? null : buildEventRollChallenge(room, player, eventUniverseId, sum);
      if (t.pendingRupturePrompt) {
        t.pendingRupturePrompt.status = "rolled";
        t.pendingRupturePrompt.sum = sum;
        t.pendingRupturePrompt.d1 = d1;
        t.pendingRupturePrompt.d2 = d2;
      }
      addHistory(room, `🃏 ${player.name} ativou o Evento #${sum} da tabela.`, "event");
      break;
    }

    case "table.movePlayer": {
      // MESA REAL LIVRE: Qualquer jogador pode mover peões manualmente a qualquer momento.
      // Se cair em um Ponto de Ruptura, o próprio jogador clica em "Ativar Ponto de Ruptura" na mesa!
      const targetP = cmd.playerId
        ? room.players.find((p) => p.id === cmd.playerId)
        : player;
      if (!targetP) throw new Error("Jogador não encontrado.");

      const oldPos = targetP.position;
      if (typeof cmd.tileId === "number") {
        targetP.position = Math.max(0, Math.min(80, Math.round(cmd.tileId)));
      } else if (typeof cmd.delta === "number") {
        targetP.position = Math.max(0, Math.min(80, targetP.position + Math.round(cmd.delta)));
      }
      targetP.offsetX = typeof cmd.offsetX === "number" ? cmd.offsetX : 0;
      targetP.offsetY = typeof cmd.offsetY === "number" ? cmd.offsetY : 0;
      if (t.pendingLandingHighlight && t.pendingLandingHighlight.playerId === targetP.id && targetP.position !== oldPos) {
        t.pendingLandingHighlight = null;
      }

      // Coleta de ficha na casa
      const tok = t.blackTokens.find((tk) => !tk.collected && tk.tileId === targetP.position);
      if (tok) {
        tok.collected = true;
        targetP.pieces = (targetP.pieces || 0) + 1;
        addHistory(room, `⚙️ ${targetP.name} coletou uma peça na casa ${targetP.position}!`, "highlight");
      }

      if (targetP.isZombie) {
        if (!targetP.zombieReverse && targetP.position >= 80) {
          targetP.zombieReverse = true;
          addHistory(room, `🔄 ${targetP.name} (Zumbi) bateu na casa Fim (80) e agora faz o caminho reverso!`, "highlight");
        } else if (targetP.zombieReverse && targetP.position <= 0) {
          targetP.zombieReverse = false;
          addHistory(room, `🔄 ${targetP.name} (Zumbi) voltou ao Início (0) e retoma o sentido normal.`, "highlight");
        }
      } else {
        targetP.zombieReverse = false;
      }

      if (oldPos !== targetP.position && !cmd.silent) {
        const actionType =
          cmd.actionType && POSITION_ACTIONS[cmd.actionType]
            ? POSITION_ACTIONS[cmd.actionType]
            : cmd.skipTileTrigger
              ? (targetP.position > oldPos ? POSITION_ACTIONS.AVANCO : POSITION_ACTIONS.RECUO)
              : POSITION_ACTIONS.MOVIMENTO;
        const notes = [];
        if (actionType === POSITION_ACTIONS.MOVIMENTO && targetP.position > oldPos) {
          const hasNexusAwakened = t.activeUniverseId !== "o-alerta";
          const effectiveAwakeningChar =
            targetP.charId === "paradox" && targetP.copiedAwakeningFrom ? targetP.copiedAwakeningFrom : targetP.charId;
          const surpassedAny = room.players.some(
            (other) =>
              other.id !== targetP.id &&
              other.charId &&
              !other.eliminated &&
              other.position > oldPos &&
              other.position < targetP.position
          );
          if (hasNexusAwakened && effectiveAwakeningChar === "orion" && surpassedAny && targetP.position < 80) {
            targetP.position = Math.min(80, targetP.position + 1);
            notes.push("Despertar Orion (+1 casa extra por ultrapassar)");
          }
        }
        recordMoveAction(room, targetP, actionType, oldPos, targetP.position);
        const moverLabel =
          targetP.id === player.id
            ? `${targetP.name} moveu`
            : `${player.name} moveu ${targetP.name}`;
        const noteSuffix = notes.length ? ` (${notes.join(" · ")})` : "";
        addHistory(room, `📍 ${moverLabel} (${actionType}) da casa ${oldPos} → ${targetP.position}${noteSuffix}.`);
        // Apenas MOVIMENTO ativa casas especiais (?, 30, 79)! AVANCO, RECUO e TROCA não ativam!
        triggerRuptureOnLanding(room, targetP, !cmd.skipTileTrigger, actionType);
        applyAblonMeteorElimination(room);
      }
      break;
    }

    case "table.toggleAbilityUsed": {
      const targetP = room.players.find((p) => p.id === cmd.playerId) || player;
      if (cmd.kind === "awakening") {
        targetP.awakeningUsed = !targetP.awakeningUsed;
      } else {
        targetP.abilityUsed = !targetP.abilityUsed;
      }
      break;
    }

    case "table.moveAllPlayers": {
      const delta = Number(cmd.delta) || 0;
      const hasNexusAwakened = t.activeUniverseId !== "o-alerta";
      room.players.forEach((p) => {
        const effectiveAwakening = p.charId === "paradox" && p.copiedAwakeningFrom ? p.copiedAwakeningFrom : p.charId;
        // Nebula Despertar (Constante): Não pode ser movido por efeitos de Eventos Nexus
        if (hasNexusAwakened && effectiveAwakening === "nebula") {
          return;
        }
        p.position = Math.max(0, Math.min(80, p.position + delta));
        p.offsetX = 0;
        p.offsetY = 0;
      });
      if (t.lastEventResult) t.lastEventResult.applied = true;
      addHistory(room, `🌐 Evento moveu os jogadores ${delta > 0 ? "+" : ""}${delta} casas (imunes ignoraram).`, "event");
      break;
    }

    case "table.applyEventEffect": {
      const activeP = room.players[t.activePlayerIndex] || player;
      if (t.lastEventResult) t.lastEventResult.applied = true;
      const hasNexusAwakened = t.activeUniverseId !== "o-alerta";
      const effectiveAwakening = activeP && (activeP.charId === "paradox" && activeP.copiedAwakeningFrom ? activeP.copiedAwakeningFrom : activeP.charId);

      if (cmd.effectType === "infectSelf" && activeP) {
        activeP.isZombie = true;
        addHistory(room, `🧟 ${activeP.name} foi infectado pelo Evento Nexus!`, "highlight");
      } else if (cmd.effectType === "collectNearestToken" && activeP) {
        if (t.activeUniverseId === "ablon-13") {
          const slots = ensureCannonSlots(room);
          const nextSlot =
            slots.find((s) => s.status === "missing") ||
            slots.find((s) => s.status === "repaired") ||
            slots.find((s) => s.status === "destroyed");
          const removed = removeBackmostAblonToken(room, false);
          if (nextSlot) {
            nextSlot.status = "collected";
            nextSlot.collectedBy = activeP.name;
          }
          activeP.pieces = (activeP.pieces || 0) + 1;
          addHistory(
            room,
            `⚙️ ${activeP.name} atraiu uma peça do CA${removed ? ` (Casa ${removed.tileId})` : ""}${nextSlot ? ` → Slot #${nextSlot.num} do Canhão` : ""}!`,
            "highlight"
          );
        } else {
          const available = t.blackTokens.filter((tk) => !tk.collected);
          if (available.length > 0) {
            available.sort((a, b) => Math.abs(a.tileId - activeP.position) - Math.abs(b.tileId - activeP.position));
            available[0].collected = true;
            activeP.pieces = (activeP.pieces || 0) + 1;
            addHistory(room, `⚙️ ${activeP.name} atraiu a peça da casa ${available[0].tileId}!`, "highlight");
          } else {
            activeP.pieces = (activeP.pieces || 0) + 1;
          }
        }
      } else if (cmd.effectType === "selfMove" && activeP) {
        if (hasNexusAwakened && effectiveAwakening === "nebula") {
          addHistory(room, `🛡️ ${activeP.name} (Despertar Nebula) não pode ser movido por Eventos Nexus!`, "highlight");
        } else {
          const delta = Number(cmd.delta) || 0;
          const oldPos = activeP.position;
          activeP.position = Math.max(0, Math.min(80, oldPos + delta));
          addHistory(room, `⚡ Evento moveu ${activeP.name}: casa ${oldPos} → ${activeP.position}.`, "event");
        }
      } else if (cmd.effectType === "meteorDelta") {
        const delta = Number(cmd.delta) || -1;
        t.meteorPosition = Math.max(0, Math.min(12, (t.meteorPosition || 0) + delta));
        addHistory(room, `☄️ Evento moveu o marcador de Ablon-13 para ${t.meteorPosition}/12.`, "event");
        applyAblonMeteorElimination(room);
      }
      break;
    }

    case "table.useAbility": {
      const actor = cmd.playerId ? room.players.find((p) => p.id === cmd.playerId) : player;
      if (!actor || !actor.charId) throw new Error("Personagem não selecionado.");
      if (!canControlTarget(player, actor)) {
        throw new Error("Você só pode usar a habilidade do seu próprio personagem!");
      }

      const kind = cmd.kind === "awakening" ? "awakening" : "ability";
      if (t.activeUniverseId === "ablon-13" && kind === "ability") {
        throw new Error("Efeito Pânico (Ablon-13): Habilidades comuns estão desativadas neste universo! Apenas Despertares Nexus funcionam.");
      }
      if (kind === "awakening" && (t.globalNexusSuppressed || actor.nexusDisabledUntilTurn)) {
        throw new Error(
          t.globalNexusSuppressed
            ? "Supressão Global ativa: nenhuma Habilidade Nexus pode ser usada até alguém tirar 4 no dado!"
            : "Sua Habilidade Nexus está desativada até o seu próximo turno!"
        );
      }
      const hasNexusAwakened = t.activeUniverseId !== "o-alerta";
      if (kind === "awakening" && !hasNexusAwakened) {
        throw new Error("O Despertar Nexus só fica ativo após ativar outro Universo (além de O Alerta)!");
      }

      const charIdToExecute =
        kind === "awakening" && actor.charId === "paradox" && actor.copiedAwakeningFrom && cmd.subAction !== "copy"
          ? actor.copiedAwakeningFrom
          : actor.charId;

      if (kind === "ability") {
        if (actor.charId === "paradox") {
          if (actor.abilityUsed) throw new Error("Paradox já usou esta habilidade única nesta partida.");
          const chosenSum = Math.max(3, Math.min(11, Number(cmd.sum) || 7));
          actor.abilityUsed = true;
          const d1 = Math.min(6, Math.max(1, Math.floor(chosenSum / 2)));
          const d2 = chosenSum - d1;
          const eventUniverseId = t.pendingRupturePrompt?.universeId || t.activeUniverseId;
          t.eventDiceValues = [d1, d2];
          t.eventDiceRotation = { d1: randomSpinAngles(d1), d2: randomSpinAngles(d2) };
          t.lastEventRollSeq = (t.lastEventRollSeq || 0) + 1;
          t.lastEventResult = {
            d1,
            d2,
            sum: chosenSum,
            universeId: eventUniverseId,
            isRupture: false,
            applied: false,
            seq: t.lastEventRollSeq,
            rolledByName: actor.name,
            rolledById: actor.id,
          };
          t.eventRollChallenge = buildEventRollChallenge(room, actor, eventUniverseId, chosenSum);
          if (t.pendingRupturePrompt) {
            t.pendingRupturePrompt.status = "rolled";
            t.pendingRupturePrompt.sum = chosenSum;
            t.pendingRupturePrompt.d1 = d1;
            t.pendingRupturePrompt.d2 = d2;
          }
          addHistory(room, `✨ ${actor.name} usou Habilidade de Paradox (Único/Partida) e escolheu o Evento #${chosenSum}!`, "highlight");
        } else if (actor.charId === "lyra") {
          if (actor.abilityUsed) throw new Error("Lyra já usou esta habilidade única nesta partida.");
          const leaderPos = room.players.reduce((max, p) => Math.max(max, p.position || 0), 0);
          if (leaderPos - actor.position < 5) {
            throw new Error(`Lyra precisa estar a pelo menos 5 casas atrás do líder (Casa ${leaderPos}) para usar esta habilidade.`);
          }
          actor.abilityUsed = true;
          const oldPos = actor.position;
          const notes = [];
          applyMovementPassives(room, actor, oldPos, Math.min(80, oldPos + 6), notes);
          addHistory(room, `✨ ${actor.name} usou Habilidade de Lyra (Único/Partida) e avançou 6 casas (${oldPos} → ${actor.position})!`, "highlight");
        } else if (actor.charId === "firestar") {
          if (!actor.canAdjustEvenRoll || actor.evenAdjustedThisRoll) {
            throw new Error("Firestar só pode ajustar +1 ou -1 logo após rolar um número PAR no dado de movimento.");
          }
          const dir = Number(cmd.delta) >= 0 ? 1 : -1;
          actor.evenAdjustedThisRoll = true;
          actor.canAdjustEvenRoll = false;
          const oldPos = actor.position;
          const notes = [];
          applyMovementPassives(room, actor, oldPos, Math.max(0, Math.min(80, oldPos + dir)), notes);
          addHistory(room, `🔥 ${actor.name} usou Habilidade de Firestar (${dir > 0 ? "+1" : "-1"} em rolagem par): casa ${oldPos} → ${actor.position}.`, "highlight");
        } else {
          throw new Error("Esta habilidade é Constante (aplicada automaticamente durante o movimento/eventos).");
        }
      } else {
        // DESPERTAR NEXUS
        if (actor.charId === "paradox" && (!actor.copiedAwakeningFrom || cmd.subAction === "copy")) {
          const targetP = room.players.find((p) => p.id === cmd.targetPlayerId && p.id !== actor.id && p.charId);
          if (!targetP) throw new Error("Escolha outro jogador válido para copiar o Despertar.");
          actor.copiedAwakeningFrom = targetP.charId;
          actor.awakeningUsed = false;
          const copiedCh = CHARACTERS.find((c) => c.id === targetP.charId);
          addHistory(room, `⚡ ${actor.name} (Despertar Paradox) copiou o Despertar de ${targetP.name} (${copiedCh ? copiedCh.name : targetP.charId})!`, "highlight");
          break;
        }

        if (charIdToExecute === "venus") {
          if (actor.awakeningUsed) throw new Error("Este Despertar já foi usado neste Universo.");
          const targetP = room.players.find((p) => p.id === cmd.targetPlayerId && p.id !== actor.id && p.charId);
          if (!targetP) throw new Error("Escolha outro jogador válido como alvo.");

          // Só consome o Despertar e move os peões quando a rolagem for efetivamente realizada!
          t.venusNexusFxSeq = (t.venusNexusFxSeq || 0) + 1;
          t.lastVenusNexusFx = { seq: t.venusNexusFxSeq, venusId: actor.id, phase: "start" };
          t.eventRollChallenge = {
            kind: "venus_awakening",
            sum: "⚡",
            title: `Despertar de Venus (${actor.name})`,
            effect: `${targetP.name} vai avançar +1 casa e rolar 1D6: se tirar 1–3, ${actor.name} avança 3 casas; se tirar 4–6, ${actor.name} avança o resultado + 2. (Se fechar sem rolar, o Despertar não é gasto.)`,
            diceCount: 1,
            needsPick: false,
            initiatorId: actor.id,
            initiatorName: actor.name,
            venusCasterId: actor.id,
            venusCasterName: actor.name,
            targetIds: [targetP.id],
            rolls: {},
            summaryRule: "venus_awakening",
            venusApplied: false,
          };
        } else if (charIdToExecute === "firestar") {
          if (actor.awakeningUsed) throw new Error("Este Despertar já foi usado neste Universo.");
          const destTile = Number(cmd.targetTileId);
          if (Number.isNaN(destTile) || destTile < 0 || destTile > 80) throw new Error("Informe uma casa válida (0 a 80).");
          const dist = Math.abs(destTile - actor.position);
          if (dist < 1 || dist > 5) throw new Error("Escolha uma casa até 5 espaços de distância (frente ou trás).");
          const occupied = room.players.some((p) => p.id !== actor.id && p.charId && p.position === destTile);
          if (occupied) throw new Error(`A casa ${destTile} está ocupada! Escolha uma casa livre.`);
          actor.awakeningUsed = true;
          const oldPos = actor.position;
          actor.position = destTile;
          checkTokenPickup(room, actor);
          addHistory(room, `⚡ ${actor.name} usou Despertar de Firestar e moveu-se para a casa livre ${destTile} (de ${oldPos})!`, "highlight");
        } else if (charIdToExecute === "lyra") {
          if (actor.awakeningUsed) throw new Error("Este Despertar já foi usado neste Universo.");
          const targetP = room.players.find((p) => p.id === cmd.targetPlayerId && p.id !== actor.id && p.charId);
          if (!targetP) throw new Error("Escolha outro jogador válido como alvo.");
          actor.awakeningUsed = true;
          const oldA = actor.position;
          const oldT = targetP.position;
          actor.position = Math.min(80, actor.position + 5);
          targetP.position = Math.min(80, targetP.position + 5);
          checkTokenPickup(room, actor);
          checkTokenPickup(room, targetP);
          addHistory(room, `⚡ ${actor.name} usou Despertar de Lyra com ${targetP.name}: ambos avançaram +5 casas!`, "highlight");
        } else if (charIdToExecute === "altair") {
          if (actor.awakeningUsed) throw new Error("Este Despertar já foi usado neste Universo.");
          const targetP = room.players.find((p) => p.id === cmd.targetPlayerId && p.id !== actor.id && p.charId);
          if (!targetP) throw new Error("Escolha outro jogador válido para trocar de lugar.");
          if (Math.abs(targetP.position - actor.position) > 5) {
            throw new Error(`${targetP.name} está a mais de 5 casas de distância.`);
          }
          actor.awakeningUsed = true;
          const tempPos = actor.position;
          actor.position = targetP.position;
          targetP.position = tempPos;
          addHistory(room, `⚡ ${actor.name} usou Despertar de Altair e trocou de lugar com ${targetP.name} (Casas ${tempPos} ↔ ${actor.position})!`, "highlight");
        } else if (charIdToExecute === "nyx") {
          const activeP = room.players[t.activePlayerIndex];
          if (!activeP || activeP.id !== actor.id) {
            throw new Error("Use o Despertar de Nyx no seu turno (em vez de rolar o dado).");
          }
          const anyoneAheadWithin5 = room.players.some(
            (p) => p.id !== actor.id && p.charId && p.position > actor.position && p.position <= actor.position + 5
          );
          if (anyoneAheadWithin5) {
            throw new Error("Há jogadores a até 5 casas à sua frente! Não é possível usar o avanço furtivo de Nyx.");
          }
          const oldPos = actor.position;
          const notes = [];
          applyMovementPassives(room, actor, oldPos, Math.min(80, oldPos + 3), notes);
          addHistory(room, `⚡ ${actor.name} usou Despertar de Nyx (caminho livre à frente) e avançou 3 casas (${oldPos} → ${actor.position})!`, "highlight");
        } else {
          throw new Error("Este Despertar é Constante e já funciona automaticamente.");
        }
      }
      break;
    }

    case "table.nextTurn": {
      if (room.players.length === 0) break;
      const activeP = room.players[t.activePlayerIndex];
      if (activeP && !canControlTarget(player, activeP) && player.id !== room.hostId) {
        throw new Error(`Apenas ${activeP.name} (ou o anfitrião) pode encerrar o turno atual.`);
      }
      advanceTurnInternal(room);
      break;
    }

    case "table.rollCataclysm": {
      if (t.activeUniverseId !== "ira-de-gaia") {
        throw new Error("O dado do Cataclisma só existe no universo Ira de Gaia.");
      }
      triggerGaiaCataclysm(room, player.name);
      break;
    }

    case "table.applyCataclysmAfterStage": {
      applyPendingVolcanoCataclysm(room, cmd.seq || null);
      break;
    }

    case "table.selectActivePlayer": {
      if (player.id !== room.hostId) throw new Error("Apenas o anfitrião pode alterar de quem é a vez.");
      const idx = Number(cmd.index);
      if (idx >= 0 && idx < room.players.length) {
        t.activePlayerIndex = idx;
      }
      break;
    }

    case "table.toggleZombie": {
      const targetP = room.players.find((p) => p.id === cmd.playerId) || player;
      if (!canControlTarget(player, targetP) && player.id !== room.hostId) {
        throw new Error("Você só pode alterar o seu próprio personagem.");
      }
      targetP.isZombie = !targetP.isZombie;
      if (!targetP.isZombie) targetP.zombieReverse = false;
      addHistory(
        room,
        targetP.isZombie
          ? `🧟 ${targetP.name} virou um Zumbi Caçador!`
          : `💉 ${targetP.name} voltou a ser Sobrevivente.`
      );
      break;
    }

    case "table.adjustPieces": {
      throw new Error("As fichas/senhas só podem ser obtidas coletando-as diretamente no tabuleiro!");
    }

    case "table.setUniverse": {
      const fromUniverseId = t.activeUniverseId;
      const nextU = String(cmd.universeId || "o-alerta");
      clearAutoPassTimer(room);
      t.pendingOrionEventChoice = null;
      t.pendingZombieDiceChoice = null;
      t.pendingRupturePrompt = null;
      if (nextU !== t.activeUniverseId) {
        resetUniverseState(room, nextU);
      }
      t.activeUniverseId = nextU;
      t.currentThemeId = String(cmd.themeId || UNIVERSE_THEMES[nextU] || "multiverso-original");
      t.lastUniverseTransition = {
        seq: (t.lastUniverseTransition?.seq || 0) + 1,
        fromUniverseId,
        toUniverseId: nextU,
        universeChanged: nextU !== fromUniverseId,
        changeNumber: t.universeChangesCount || 1,
        triggeredBy: player.name,
        triggerSource: "Alteração de Universo",
        requiresDimensionalQuake: false,
        quakeSteps: 0,
        allConfirmed: true,
      };
      addHistory(room, `🌌 Universo alterado para: ${t.activeUniverseId.toUpperCase()}! Habilidades de Universo renovadas.`, "highlight");
      break;
    }

    case "table.setTheme": {
      t.currentThemeId = String(cmd.themeId || "multiverso-original");
      break;
    }

    case "table.setMeteor": {
      t.meteorPosition = Math.max(0, Math.min(12, Number(cmd.position) || 0));
      addHistory(room, `☄️ Marcador do Meteoro ajustado para ${t.meteorPosition}/12.`);
      applyAblonMeteorElimination(room);
      break;
    }

    case "table.toggleEliminated": {
      const targetP = room.players.find((p) => p.id === cmd.playerId) || player;
      if (!canControlTarget(player, targetP) && player.id !== room.hostId) {
        throw new Error("Você só pode alterar o seu próprio personagem.");
      }
      targetP.eliminated = !targetP.eliminated;
      addHistory(
        room,
        targetP.eliminated
          ? `💀 ${targetP.name} foi marcado como ELIMINADO.`
          : `💚 ${targetP.name} retornou ao jogo (não eliminado).`,
        "elimination",
        { playerId: targetP.id, eliminated: targetP.eliminated },
        targetP.name
      );
      break;
    }

    case "table.returnToLobby": {
      if (room.status !== "finished" && player.id !== room.hostId) {
        throw new Error("Apenas o anfitrião pode voltar ao Lobby durante uma partida em andamento.");
      }
      resetBoardForNewMatch(room, { keepCharacters: true, startImmediately: false });
      addHistory(room, `🏠 ${player.name} retornou a sala para o Lobby.`, "lobby", null, player.name);
      break;
    }

    case "table.startRematchVote": {
      if (room.status !== "finished") {
        throw new Error("A votação de revanche só pode ser iniciada após o fim da partida.");
      }
      const voters = room.players.filter((p) => Boolean(p.charId));
      const voterList = voters.length ? voters : room.players;
      t.rematchVote = {
        status: "voting",
        votes: {},
        voterIds: voterList.map((p) => p.id),
        changerIds: [],
        confirmedChangerIds: [],
        startedBy: player.name,
        createdAt: Date.now(),
      };
      addHistory(
        room,
        `🗳️ ${player.name} clicou em Jogar Novamente: aberta votação para manter os mesmos personagens ou trocar!`,
        "vote",
        { voterIds: t.rematchVote.voterIds },
        player.name
      );
      break;
    }

    case "table.castRematchVote": {
      const rv = t.rematchVote;
      if (!rv || rv.status !== "voting") {
        throw new Error("Não há votação aberta no momento.");
      }
      const vote = cmd.vote === "change" ? "change" : "keep";
      const targets = cmd.playerId
        ? room.players.filter((p) => p.id === cmd.playerId && (canControlTarget(player, p) || player.id === room.hostId))
        : room.players.filter((p) => canControlTarget(player, p));
      if (!targets.length) {
        throw new Error("Você não pode votar por este jogador.");
      }
      for (const tgt of targets) {
        if (rv.voterIds.includes(tgt.id)) {
          rv.votes[tgt.id] = vote;
        }
      }
      addHistory(
        room,
        `🗳️ ${targets.map((x) => x.name).join(", ")} votou: ${vote === "change" ? "Trocar de personagem" : "Manter mesmo personagem"}.`,
        "vote",
        { vote, targetIds: targets.map((x) => x.id) },
        player.name
      );
      const allVoted = rv.voterIds.every((id) => rv.votes[id] === "keep" || rv.votes[id] === "change");
      if (allVoted) {
        resolveRematchVote(room);
      }
      break;
    }

    case "table.finishRematchVote": {
      if (player.id !== room.hostId) {
        throw new Error("Apenas o anfitrião pode encerrar a votação antecipadamente.");
      }
      resolveRematchVote(room);
      break;
    }

    case "table.pickRemainingCharacter": {
      const rv = t.rematchVote;
      if (!rv || rv.status !== "pick_remaining") {
        throw new Error("A seleção de personagens restantes não está ativa.");
      }
      const targetP = cmd.playerId ? room.players.find((p) => p.id === cmd.playerId) : player;
      if (!targetP || (!canControlTarget(player, targetP) && player.id !== room.hostId)) {
        throw new Error("Você não pode alterar este jogador.");
      }
      if (!rv.changerIds.includes(targetP.id)) {
        throw new Error("Apenas quem votou para trocar pode escolher outro personagem agora.");
      }
      if (!cmd.keepCurrent && cmd.charId) {
        const charId = String(cmd.charId);
        if (!CHARACTERS.some((c) => c.id === charId)) {
          throw new Error("Personagem inválido.");
        }
        const conflict = room.players.find((p) => p.id !== targetP.id && p.charId === charId);
        if (conflict) {
          throw new Error(`Este personagem já está com ${conflict.name}.`);
        }
        targetP.charId = charId;
        const ch = CHARACTERS.find((c) => c.id === charId);
        addHistory(room, `🎭 ${targetP.name} trocou para ${ch.name} (${ch.colorName}).`, "vote", { playerId: targetP.id, charId }, targetP.name);
      }
      if (!rv.confirmedChangerIds.includes(targetP.id)) {
        rv.confirmedChangerIds.push(targetP.id);
      }
      const allPicked = rv.changerIds.every((id) => rv.confirmedChangerIds.includes(id));
      if (allPicked || (cmd.startNow && player.id === room.hostId)) {
        resetBoardForNewMatch(room, { keepCharacters: true, startImmediately: true });
        addHistory(room, `🚀 Trocas concluídas! Nova partida iniciada!`, "highlight");
      }
      break;
    }

    case "table.spawnTokens": {
      const usedTiles = new Set();
      const tokens = [];
      let attempts = 0;
      while (tokens.length < 6 && attempts < 100) {
        attempts++;
        const d1 = Math.floor(Math.random() * 6) + 1;
        const d2 = Math.floor(Math.random() * 6) + 1;
        const tileId = Math.min(d1, d2) * 10 + Math.max(d1, d2);
        if (!usedTiles.has(tileId) && tileId >= 11 && tileId <= 66) {
          usedTiles.add(tileId);
          tokens.push({ tileId, collected: false });
        }
      }
      tokens.sort((a, b) => a.tileId - b.tileId);
      t.blackTokens = tokens;
      addHistory(
        room,
        `⚫ 6 Peças sorteadas nas casas: ${tokens.map((tk) => tk.tileId).join(", ")}.`,
        "highlight"
      );
      break;
    }

    case "table.collectToken": {
      const tileId = Number(cmd.tileId);
      const tok = t.blackTokens.find((tk) => !tk.collected && tk.tileId === tileId);
      if (tok) {
        tok.collected = true;
        const activeP = room.players[t.activePlayerIndex] || player;
        if (activeP) {
          activeP.pieces = (activeP.pieces || 0) + 1;
          addHistory(room, `⚙️ ${activeP.name} coletou a peça da casa ${tileId}!`, "highlight");
        }
      }
      break;
    }

    case "table.clearTokens": {
      t.blackTokens = [];
      addHistory(room, `Peças removidas do tabuleiro.`);
      break;
    }

    case "table.resetMatch": {
      resetBoardForNewMatch(room, { keepCharacters: true, startImmediately: true });
      const orderSummary = room.players
        .map((p, i) => {
          const ch = CHARACTERS.find((c) => c.id === p.charId);
          return `${i + 1}º ${p.name}${ch ? ` (${ch.name})` : ""}`;
        })
        .join(" · ");
      addHistory(room, `🔄 Partida reiniciada por ${player.name}! Nova ordem sorteada: ${orderSummary}.`, "highlight");
      break;
    }

    case "table.rollFinalIncursion": {
      const fp = room.table.finalIncursionPrompt;
      if (!fp || fp.status !== "awaiting_roll") break;
      const targetP = room.players.find((p) => p.id === fp.playerId);
      if (targetP && !canControlTarget(player, targetP) && player.id !== room.hostId) {
        throw new Error(`Apenas ${targetP.name} (ou o anfitrião) pode rolar o dado da Incursão Final.`);
      }
      const roll = Math.floor(Math.random() * 6) + 1;
      const rotation = randomSpinAngles(roll);
      room.table.finalIncursionRollSeq = (room.table.finalIncursionRollSeq || 0) + 1;
      const rolledSeq = room.table.finalIncursionRollSeq;

      if (roll >= 4) {
        const rollerName = targetP ? targetP.name : fp.playerName || player.name;
        const trans = activateNextUniverse(room, `Incursão Final (Casa 79 · 1D6=${roll})`, rollerName, {
          isFinalIncursion: true,
          requiresDimensionalQuake: true,
          quakeSteps: -20,
          triggeredByPlayerId: fp.playerId,
        });
        // Mantém o resultado da rolagem épica visível para todos animarem o 1D6 antes de entrar no Hexágono!
        room.table.finalIncursionPrompt = {
          ...fp,
          status: "rolled",
          rollValue: roll,
          rotation,
          collapsed: true,
          rolledSeq,
          transitionSeq: trans ? trans.seq : null,
        };
        addHistory(
          room,
          `💥 INCURSÃO FINAL (Casa 79): ${rollerName} rolou 1D6 = [${roll}] (4+)! COLAPSO DIMENSIONAL ATIVADO!`,
          "highlight"
        );
      } else {
        fp.status = "rolled";
        fp.rollValue = roll;
        fp.rotation = rotation;
        fp.collapsed = false;
        fp.rolledSeq = rolledSeq;
        addHistory(
          room,
          `🛡️ INCURSÃO FINAL (Casa 79): ${fp.playerName} rolou 1D6 = [${roll}] (1 a 3 — Sobreviveu sem colapso!).`,
          "highlight"
        );
      }
      break;
    }

    case "table.dismissFinalIncursion": {
      const hadFinal = Boolean(room.table.finalIncursionPrompt);
      room.table.finalIncursionPrompt = null;
      if (hadFinal && !hasPendingTurnBlockingState(room)) {
        scheduleAutoPassTurn(room, 550);
      }
      break;
    }

    case "table.confirmUniverseTransition": {
      const trans = room.table.lastUniverseTransition;
      if (!trans) break;
      if (!Array.isArray(trans.confirmedPlayerIds)) {
        trans.confirmedPlayerIds = [];
      }
      const activePlayers = room.players.filter((p) => Boolean(p.charId));
      const requiredList = activePlayers.length ? activePlayers : room.players;
      trans.requiredPlayerIds = requiredList.map((p) => p.id);

      if (cmd.forceAll && player.id === room.hostId) {
        trans.confirmedPlayerIds = [...trans.requiredPlayerIds];
      } else {
        for (const p of requiredList) {
          if (canControlTarget(player, p) && !trans.confirmedPlayerIds.includes(p.id)) {
            trans.confirmedPlayerIds.push(p.id);
          }
        }
      }

      const allConfirmed =
        trans.requiredPlayerIds.length > 0 &&
        trans.requiredPlayerIds.every((id) => trans.confirmedPlayerIds.includes(id));

      if (allConfirmed && !trans.allConfirmed) {
        trans.allConfirmed = true;
        room.table.finalIncursionPrompt = null;
        room.table.pendingRupturePrompt = null;
        room.table.pendingOrionEventChoice = null;
        room.table.pendingEventTargetPick = null;
        room.table.eventRollChallenge = null;
        room.table.activeRuptureAlert = null;

        if (trans.requiresDimensionalQuake !== false && !trans.quakeApplied) {
          const stepsAbs = Math.abs(trans.quakeSteps || 10);
          room.players.forEach((p) => {
            if (!p.charId) return;
            p.position = Math.max(0, (p.position || 0) - stepsAbs);
            p.offsetX = 0;
            p.offsetY = 0;
          });
          trans.quakeApplied = true;
          if (room.table.lastEventResult && room.table.lastEventResult.transition) {
            room.table.lastEventResult.transition.quakeApplied = true;
          }
          room.table.quakeAnimSeqCounter = (room.table.quakeAnimSeqCounter || 0) + 1;
          room.table.lastQuakeAnim = {
            seq: room.table.quakeAnimSeqCounter,
            steps: stepsAbs,
            triggeredBy: "Confirmação Coletiva",
            at: Date.now(),
          };
          addHistory(
            room,
            `💥 Todos os jogadores confirmaram! ABALO DIMENSIONAL disparado — todos voltaram ${stepsAbs} casas!`,
            "highlight"
          );
        } else {
          addHistory(room, `✅ Todos os jogadores confirmaram as regras de ${trans.toUniverseId.toUpperCase()}!`, "info");
        }
        if (!hasPendingTurnBlockingState(room)) {
          scheduleAutoPassTurn(room, 900);
        }
      }
      break;
    }

    case "table.applyDimensionalQuake": {
      const trans = room.table.lastUniverseTransition;
      if (!trans || trans.requiresDimensionalQuake === false || trans.quakeApplied) {
        break;
      }
      const stepsAbs = Math.abs(trans.quakeSteps || 10);
      room.players.forEach((p) => {
        if (!p.charId) return;
        p.position = Math.max(0, (p.position || 0) - stepsAbs);
      });
      trans.quakeApplied = true;
      if (room.table.lastEventResult && room.table.lastEventResult.transition) {
        room.table.lastEventResult.transition.quakeApplied = true;
      }
      room.table.quakeAnimSeqCounter = (room.table.quakeAnimSeqCounter || 0) + 1;
      room.table.lastQuakeAnim = {
        seq: room.table.quakeAnimSeqCounter,
        steps: stepsAbs,
        triggeredBy: player.name,
        at: Date.now(),
      };
      addHistory(
        room,
        `💥 ABALO DIMENSIONAL ativado por ${player.name}! Todos os agentes foram lançados ${stepsAbs} casas para trás!`,
        "highlight"
      );
      break;
    }

    case "table.eventChallengePickTarget": {
      const ch = room.table.eventRollChallenge;
      if (!ch || !ch.needsPick) break;
      const targetId = String(cmd.targetPlayerId || "");
      const targetP = room.players.find((p) => p.id === targetId && p.charId);
      if (!targetP) throw new Error("Jogador alvo não encontrado.");
      ch.needsPick = false;
      ch.targetIds = [ch.initiatorId, targetP.id].filter(Boolean);
      addHistory(room, `🎯 ${player.name} escolheu ${targetP.name} para a rolagem do Evento Nexus.`, "event");
      break;
    }

    case "table.eventChallengeRoll": {
      const ch = room.table.eventRollChallenge;
      if (!ch || ch.needsPick) break;
      const pid = String(cmd.asPlayerId || player.id);
      if (!Array.isArray(ch.targetIds) || !ch.targetIds.includes(pid)) {
        throw new Error("Este jogador não participa desta rolagem.");
      }
      ch.rolls = ch.rolls || {};
      if (ch.rolls[pid]) break;
      const diceCount = ch.diceCount === 2 ? 2 : 1;
      const values = [];
      for (let i = 0; i < diceCount; i++) {
        values.push(Math.floor(Math.random() * 6) + 1);
      }
      const sum = values.reduce((a, b) => a + b, 0);
      ch.rolls[pid] = { values, sum };
      const roller = room.players.find((p) => p.id === pid);

      if (ch.kind === "venus_awakening" && !ch.venusApplied) {
        ch.venusApplied = true;
        const gain = sum <= 3 ? 3 : sum + 2;
        const caster = room.players.find((p) => p.id === ch.venusCasterId);
        if (caster) {
          room.table.venusNexusFxSeq = (room.table.venusNexusFxSeq || 0) + 1;
          room.table.lastVenusNexusFx = { seq: room.table.venusNexusFxSeq, venusId: caster.id, phase: "end" };
          caster.awakeningUsed = true;
          let oldRollerPos = roller ? roller.position : 0;
          if (roller) {
            applyMovementPassives(room, roller, oldRollerPos, Math.min(80, oldRollerPos + 1), []);
          }
          const oldPos = caster.position;
          const notes = [];
          applyMovementPassives(room, caster, oldPos, Math.min(80, oldPos + gain), notes);
          const ruptureDisabledByMeteor = room.table.activeUniverseId === "ablon-13" && (room.table.meteorPosition || 0) >= 7;
          if (!ruptureDisabledByMeteor && !caster.isZombie && RUPTURE_TILES.has(caster.position) && caster.position !== oldPos) {
            room.table.ruptureAlertSeqCounter = (room.table.ruptureAlertSeqCounter || 0) + 1;
            room.table.activeRuptureAlert = {
              seq: room.table.ruptureAlertSeqCounter,
              tileId: caster.position,
              playerId: caster.id,
              playerName: caster.name,
            };
          }
          ch.effect = `${roller ? roller.name : player.name} avançou +1 casa (${oldRollerPos} → ${roller ? roller.position : oldRollerPos}) e rolou [${sum}]! ${caster.name} avançou +${gain} casas (${oldPos} → ${caster.position})!`;
          addHistory(
            room,
            `⚡ Despertar de Venus: ${roller ? roller.name : player.name} (+1 casa: ${oldRollerPos} → ${roller ? roller.position : oldRollerPos}) rolou [${sum}] → ${caster.name} avançou +${gain} casas (${oldPos} → ${caster.position})!`,
            "highlight"
          );
          break;
        }
      }

      addHistory(
        room,
        `🎲 ${roller ? roller.name : player.name} rolou [${values.join(" + ")}]${diceCount > 1 ? ` = ${sum}` : ""} no desafio de evento.`,
        "event"
      );
      break;
    }

    case "table.eventChallengeClose": {
      const ch = room.table.eventRollChallenge;
      room.table.eventRollChallenge = null;
      room.table.pendingRupturePrompt = null;
      if (ch && ch.kind === "event" && !ch.applied) {
        schedulePostPopupAction(room, () => {
          applyResolvedRollChallengeEffects(room, ch);
        });
      } else if (!hasPendingTurnBlockingState(room)) {
        scheduleAutoPassTurn(room, 550);
      }
      break;
    }

    case "room.close": {
      const isHost = player.id === room.hostId;
      const providedPwd = String(cmd.password || "").trim();
      if (!isHost && !isValidAdminPassword(providedPwd)) {
        throw new Error("Senha incorreta! Apenas o Admin da sala (ou quem possui a senha) pode fechar a sessão.");
      }
      room.closed = true;
      deleteRoom(room.code);
      break;
    }

    default:
      throw new Error(`Comando desconhecido: ${type}`);
  }

  if (!room.closed && room.status === "started") {
    evaluateMatchOutcome(room);
  }

  if (!room.closed) {
    room.revision += 1;
    saveRoom(room);
  }
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
};

const AUDIO_EXTS = new Set([".mp3", ".ogg", ".wav", ".m4a", ".mp4"]);
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const CHARS_DIR = path.join(PUBLIC_DIR, "personagens");
const EXTERNAL_CHARS_DIR = path.join(__dirname, "..", "Personagens");
const AUDIO_DIR = path.join(PUBLIC_DIR, "audio");
for (const d of [CHARS_DIR, AUDIO_DIR]) {
  try {
    fs.mkdirSync(d, { recursive: true });
  } catch {}
}

// Lista as artes/áudios personalizados que o usuário colocou nas pastas (o cliente descobre sozinho o que existe)
function listMediaFiles() {
  const read = (dir, allowed) => {
    try {
      return fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((f) => f.isFile() && allowed.has(path.extname(f.name).toLowerCase()))
        .map((f) => {
          let v = 0;
          try {
            v = Math.floor(fs.statSync(path.join(dir, f.name)).mtimeMs);
          } catch {}
          return { name: f.name, v };
        });
    } catch {
      return [];
    }
  };
  return {
    personagens: read(CHARS_DIR, IMAGE_EXTS),
    personagensExt: read(EXTERNAL_CHARS_DIR, IMAGE_EXTS),
    audio: read(AUDIO_DIR, AUDIO_EXTS),
  };
}

const COMPRESSIBLE_EXTS = new Set([".html", ".css", ".js", ".json", ".webmanifest", ".svg"]);
// Cache em memória RAM para evitar latência de leitura no Google Drive (D:\Meu Drive) a cada requisição do túnel SSH
const staticFilesCache = new Map();

function getCachedStaticFile(filePath) {
  try {
    const now = Date.now();
    const cached = staticFilesCache.get(filePath);
    if (cached) {
      // Imagens e fontes servem 100% direto da RAM sem tocar no Google Drive; HTML/CSS/JS revalidam no máximo a cada 3s
      if (now - cached.checkedAt < 3000) {
        return cached;
      }
      const stat = fs.statSync(filePath);
      cached.checkedAt = now;
      if (cached.mtimeMs === stat.mtimeMs) {
        return cached;
      }
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const ext = path.extname(filePath).toLowerCase();
    const rawBuffer = fs.readFileSync(filePath);
    const gzipBuffer = COMPRESSIBLE_EXTS.has(ext) ? zlib.gzipSync(rawBuffer, { level: 9 }) : null;
    const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const entry = {
      rawBuffer,
      gzipBuffer,
      mtimeMs: stat.mtimeMs,
      checkedAt: now,
      ext,
      mimeType: MIME_TYPES[ext] || "application/octet-stream",
      etag,
    };
    staticFilesCache.set(filePath, entry);
    return entry;
  } catch {
    return null;
  }
}

function preloadStaticAssets(dirPath) {
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const item of entries) {
      const fullPath = path.join(dirPath, item.name);
      if (item.isDirectory()) {
        if (item.name !== "audio") preloadStaticAssets(fullPath);
      } else if (item.isFile()) {
        getCachedStaticFile(fullPath);
      }
    }
  } catch {}
}

function reconstructRoomFromClientSnapshot(code, body) {
  const snapRoom = body && body.snapshotRoom;
  const snapTable = body && body.snapshotTable;
  if (!snapRoom || !snapTable || !Array.isArray(snapRoom.players) || snapRoom.players.length === 0) {
    return null;
  }
  const claimPlayerId = String(body.playerId || "");
  const claimToken = String(body.token || "").trim() || generateToken();

  const players = snapRoom.players.slice(0, 8).map((sp, idx) => {
    const isClaimer = sp.id === claimPlayerId;
    return {
      id: String(sp.id || `p_${crypto.randomBytes(6).toString("hex")}`),
      ownerId: sp.ownerId || sp.id,
      token: isClaimer ? claimToken : generateToken(),
      needsTokenClaim: !isClaimer,
      name: String(sp.name || `Agente ${idx + 1}`).trim().slice(0, 24),
      charId: CHARACTERS.some((c) => c.id === sp.charId) ? sp.charId : null,
      position: Math.max(0, Math.min(80, Number(sp.position) || 0)),
      offsetX: Number(sp.offsetX) || 0,
      offsetY: Number(sp.offsetY) || 0,
      isZombie: Boolean(sp.isZombie),
      pieces: Number(sp.pieces) || 0,
      abilityUsed: Boolean(sp.abilityUsed),
      awakeningUsed: Boolean(sp.awakeningUsed),
      copiedAwakeningFrom: sp.copiedAwakeningFrom || null,
      canAdjustEvenRoll: Boolean(sp.canAdjustEvenRoll),
      evenAdjustedThisRoll: Boolean(sp.evenAdjustedThisRoll),
      lastRoll: sp.lastRoll || null,
      lastSeen: isClaimer ? Date.now() : Date.now() - 10000,
    };
  });

  const hostExists = players.some((p) => p.id === snapRoom.hostId);
  const restored = {
    code,
    roomName: String(snapRoom.roomName || `Sala ${code}`).slice(0, 60),
    visibility: snapRoom.visibility === "closed" ? "closed" : "open",
    characterMode: snapRoom.characterMode === "random" ? "random" : "choose",
    status: snapRoom.status === "started" ? "started" : "lobby",
    revision: Math.max(1, Number(body.revision) || 1),
    hostId: hostExists ? snapRoom.hostId : players[0].id,
    createdAt: Number(snapRoom.createdAt) || Date.now(),
    updatedAt: Date.now(),
    players,
    table: snapTable,
  };
  if (!Array.isArray(restored.table.history)) restored.table.history = [];
  saveRoom(restored);
  return restored;
}

// =========================================================================
// PAREAMENTO DA TV (estilo Netflix/YouTube): a TV mostra um código curto,
// o celular de um jogador digita esse código e a TV entra na sala sozinha.
// Fica só em memória: códigos expiram em 30 minutos.
// =========================================================================
const tvPairs = new Map(); // pairCode -> { createdAt, roomCode }
const TV_PAIR_ALPHABET = "0123456789"; // código numérico de 4 dígitos exibido na TV
const TV_PAIR_TTL_MS = 30 * 60 * 1000;

function cleanupTvPairs() {
  const now = Date.now();
  for (const [code, entry] of tvPairs) {
    if (now - entry.createdAt > TV_PAIR_TTL_MS) tvPairs.delete(code);
  }
}

function createTvPairCode() {
  cleanupTvPairs();
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = "";
    for (let i = 0; i < 4; i++) code += TV_PAIR_ALPHABET[crypto.randomInt(TV_PAIR_ALPHABET.length)];
    if (!tvPairs.has(code)) {
      tvPairs.set(code, { createdAt: Date.now(), roomCode: null });
      return code;
    }
  }
  return null;
}

function normalizeTvPairCode(raw) {
  return String(raw || "").replace(/[^0-9]/g, "").slice(0, 4);
}

const server = http.createServer(async (req, res) => {
  req.on("error", () => {});
  res.on("error", () => {});
  try {
    res._acceptsGzip = /\bgzip\b/i.test(req.headers["accept-encoding"] || "");
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      });
      return res.end();
    }

    const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(parsedUrl.pathname);

    // =========================================================================
    // API REST MULTIPLAYER
    // =========================================================================

    if (pathname === "/health" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, uptime: process.uptime() });
    }

    if (pathname === "/api/network" && req.method === "GET") {
      refreshNetworkAddresses();
      return sendJson(res, 200, {
        lanUrl: `http://${detectedLanIp}:${PORT}`,
        publicUrl: publicTunnelUrl,
        tunnelPending: Boolean(!publicTunnelUrl && pendingTunnelUrl),
      });
    }

    if (pathname === "/api/admin/rooms" && req.method === "POST") {
      const body = await parseJsonBody(req);
      if (!isValidAdminPassword(body.password)) {
        return sendJson(res, 403, { error: "Senha de administrador incorreta." });
      }
      const rooms = listAllRooms()
        .map((r) => ({
          code: r.code,
          roomName: r.roomName,
          status: r.status,
          visibility: r.visibility,
          activeUniverseId: r.table?.activeUniverseId || "o-alerta",
          round: r.table?.round || 1,
          playerCount: (r.players || []).length,
          spectatorCount: activeSpectators(r).length,
          matchResult: r.table?.matchResult || null,
          players: (r.players || []).map((p) => ({ id: p.id, name: p.name, charId: p.charId })),
          updatedAt: r.updatedAt || 0,
        }))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return sendJson(res, 200, { rooms, logs: listMatchLogs() });
    }

    if (pathname === "/api/admin/logs" && req.method === "POST") {
      const body = await parseJsonBody(req);
      if (!isValidAdminPassword(body.password)) {
        return sendJson(res, 403, { error: "Senha de administrador incorreta." });
      }
      return sendJson(res, 200, { logs: listMatchLogs() });
    }

    if (pathname === "/api/admin/logs/export" && req.method === "POST") {
      const body = await parseJsonBody(req);
      if (!isValidAdminPassword(body.password)) {
        return sendJson(res, 403, { error: "Senha de administrador incorreta." });
      }
      const format = String(body.format || "json").toLowerCase() === "txt" ? "txt" : "json";
      const code = body.code ? String(body.code).toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");

      if (code) {
        const entries = readMatchLogEntries(code);
        const room = loadRoom(code);
        if (!entries.length && !room) {
          return sendJson(res, 404, { error: `Nenhum log encontrado para a sala ${code}.` });
        }
        if (format === "txt") {
          return sendJson(res, 200, {
            filename: `nexus-log-${code}-${stamp}.txt`,
            mimeType: "text/plain;charset=utf-8",
            content: formatMatchLogAsTxt(code, entries, room),
          });
        }
        return sendJson(res, 200, {
          filename: `nexus-log-${code}-${stamp}.json`,
          mimeType: "application/json;charset=utf-8",
          content: JSON.stringify(
            {
              exportedAt: new Date().toISOString(),
              code,
              roomName: room?.roomName || entries[entries.length - 1]?.roomName || code,
              roomSnapshot: room ? sanitizeRoomForPublic(room) : null,
              entryCount: entries.length,
              entries,
            },
            null,
            2
          ),
        });
      }

      const allSummaries = listMatchLogs();
      const allData = allSummaries.map((s) => {
        const entries = readMatchLogEntries(s.code);
        const room = loadRoom(s.code);
        return {
          code: s.code,
          roomName: s.roomName,
          status: s.status,
          roomSnapshot: room ? sanitizeRoomForPublic(room) : null,
          entryCount: entries.length,
          entries,
        };
      });

      if (format === "txt") {
        const txtParts = allData.map((d) => formatMatchLogAsTxt(d.code, d.entries, loadRoom(d.code)));
        return sendJson(res, 200, {
          filename: `nexus-todos-logs-${stamp}.txt`,
          mimeType: "text/plain;charset=utf-8",
          content: txtParts.join("\n\n") || "Nenhum log registrado ainda.",
        });
      }
      return sendJson(res, 200, {
        filename: `nexus-todos-logs-${stamp}.json`,
        mimeType: "application/json;charset=utf-8",
        content: JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            totalRooms: allData.length,
            rooms: allData,
          },
          null,
          2
        ),
      });
    }

    if (pathname === "/api/admin/logs/delete" && req.method === "POST") {
      const body = await parseJsonBody(req);
      if (!isValidAdminPassword(body.password)) {
        return sendJson(res, 403, { error: "Senha de administrador incorreta." });
      }
      let deletedCount = 0;
      if (body.deleteAll) {
        try {
          const files = fs.readdirSync(LOGS_DIR).filter((f) => /^[A-Z0-9]{4,12}\.jsonl$/i.test(f));
          for (const f of files) {
            try {
              fs.unlinkSync(path.join(LOGS_DIR, f));
              deletedCount += 1;
            } catch {}
          }
        } catch {}
      } else if (body.code) {
        const file = matchLogFilePath(body.code);
        if (fs.existsSync(file)) {
          try {
            fs.unlinkSync(file);
            deletedCount = 1;
          } catch {}
        }
      }
      return sendJson(res, 200, { deletedCount, logs: listMatchLogs() });
    }

    if (pathname === "/api/admin/rooms/close" && req.method === "POST") {
      const body = await parseJsonBody(req);
      if (!isValidAdminPassword(body.password)) {
        return sendJson(res, 403, { error: "Senha de administrador incorreta." });
      }
      let closedCount = 0;
      if (body.closeAll) {
        const all = listAllRooms();
        for (const r of all) {
          deleteRoom(r.code);
          closedCount += 1;
        }
      } else if (body.code) {
        deleteRoom(body.code);
        closedCount = 1;
      }
      const rooms = listAllRooms()
        .map((r) => ({
          code: r.code,
          roomName: r.roomName,
          status: r.status,
          visibility: r.visibility,
          activeUniverseId: r.table?.activeUniverseId || "o-alerta",
          round: r.table?.round || 1,
          playerCount: (r.players || []).length,
          players: (r.players || []).map((p) => ({ id: p.id, name: p.name, charId: p.charId })),
          updatedAt: r.updatedAt || 0,
        }))
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      return sendJson(res, 200, { closedCount, rooms });
    }

    if (pathname === "/api/media" && req.method === "GET") {
      return sendJson(res, 200, listMediaFiles());
    }

    if (pathname === "/api/universe-stats" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, stats: loadUniverseStats() });
    }

    // 1. Listar salas abertas ou criar nova sala
    // ---- Pareamento da TV ----
    // TV pede um código novo (POST /api/tv/pair)
    if (pathname === "/api/tv/pair" && req.method === "POST") {
      const pairCode = createTvPairCode();
      if (!pairCode) return sendJson(res, 503, { error: "Não foi possível gerar código agora. Tente de novo." });
      return sendJson(res, 200, { pairCode, ttlMs: TV_PAIR_TTL_MS });
    }

    // TV pergunta se algum celular já vinculou o código (GET /api/tv/pair/ABCD)
    // Celular vincula o código à sala dele (POST /api/tv/pair/ABCD/claim)
    const tvPairMatch = pathname.match(/^\/api\/tv\/pair\/([A-Za-z0-9]{4})(\/claim)?$/);
    if (tvPairMatch) {
      cleanupTvPairs();
      const pairCode = normalizeTvPairCode(tvPairMatch[1]);
      const entry = tvPairs.get(pairCode);
      if (!tvPairMatch[2] && req.method === "GET") {
        if (!entry) return sendJson(res, 404, { error: "Código expirado.", expired: true });
        return sendJson(res, 200, { pairCode, roomCode: entry.roomCode || null });
      }
      if (tvPairMatch[2] && req.method === "POST") {
        if (!entry) {
          return sendJson(res, 404, { error: "Código da TV não encontrado ou expirado. Confira o código na tela da TV." });
        }
        const body = await parseJsonBody(req);
        const token = getBearerToken(req) || String(body.token || "").trim();
        const room = loadRoom(body.roomCode);
        if (!room) return sendJson(res, 404, { error: "Sala não encontrada." });
        const isMember = token && room.players.some((p) => p.token === token);
        if (!isMember) return sendJson(res, 403, { error: "Só jogadores da sala podem conectar uma TV." });
        entry.roomCode = room.code;
        return sendJson(res, 200, { ok: true, roomCode: room.code });
      }
      return sendJson(res, 405, { error: "Método não permitido." });
    }

    if (pathname === "/api/rooms" && req.method === "GET") {
      return sendJson(res, 200, { rooms: listOpenRooms(getClientIp(req)) });
    }

    if (pathname === "/api/streams" && req.method === "GET") {
      return sendJson(res, 200, { rooms: listStreamingRooms() });
    }

    if (pathname === "/api/rooms" && req.method === "POST") {
      const body = await parseJsonBody(req);
      const asTv = Boolean(body.asTv);
      const created = createInitialRoom({
        nickname: body.nickname,
        roomName: body.roomName,
        visibility: body.visibility,
        characterMode: body.characterMode,
        asTv,
        creatorIp: getClientIp(req),
      });
      if (asTv) {
        return sendJson(res, 201, {
          code: created.room.code,
          token: created.token,
          playerId: null,
          spectatorId: created.spectator.id,
          ...buildClientPayload(created.room, null, true),
        });
      }
      return sendJson(res, 201, {
        code: created.room.code,
        token: created.token,
        playerId: created.player.id,
        ...buildClientPayload(created.room, created.player),
      });
    }

    // 2. Rotas de uma sala específica: /api/rooms/:code[/action]
    const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)(?:\/([a-z]+))?$/);
    if (roomMatch) {
      const code = roomMatch[1].toUpperCase();
      const subAction = roomMatch[2] || "";

      // Se a sala foi encerrada explicitamente pelo Host ou Admin, informa de forma definitiva (410 Gone)
      if (closedRoomsCache.has(code)) {
        return sendJson(res, 410, {
          error: "A sessão desta sala foi encerrada pelo anfitrião.",
          roomClosed: true,
        });
      }

      let room = loadRoom(code);

      // Auto-recuperação transparente: se o servidor reiniciou num ambiente efêmero (ex: Render) enquanto a partida estava ativa
      if (subAction === "recover" && req.method === "POST") {
        const body = await parseJsonBody(req);
        const bearer = getBearerToken(req) || String(body.token || "").trim();
        if (!room) {
          room = reconstructRoomFromClientSnapshot(code, { ...body, token: bearer });
          if (!room) {
            return sendJson(res, 404, { error: "Não foi possível restaurar a sala.", roomMissing: true });
          }
        }
        let recPlayer = bearer ? room.players.find((p) => p.token === bearer) : null;
        if (!recPlayer && body.playerId) {
          const candidate = room.players.find((p) => p.id === body.playerId);
          if (candidate && candidate.needsTokenClaim && bearer) {
            candidate.token = bearer;
            candidate.needsTokenClaim = false;
            recPlayer = candidate;
            saveRoom(room);
          }
        }
        if (recPlayer) {
          recPlayer.lastSeen = Date.now();
          return sendJson(res, 200, {
            code: room.code,
            token: recPlayer.token,
            playerId: recPlayer.id,
            ...buildClientPayload(room, recPlayer),
          });
        }
        return sendJson(res, 401, { error: "Identidade não localizada na sala recuperada." });
      }

      if (!room) {
        return sendJson(res, 404, {
          error: "Sala não encontrada. Verifique o código digitado.",
          roomMissing: true,
        });
      }

      const token = getBearerToken(req) || String(parsedUrl.searchParams.get("token") || "").trim();
      let player = token ? room.players.find((p) => p.token === token) : null;
      if (!player && token) {
        const claimId = parsedUrl.searchParams.get("pid") || "";
        if (claimId) {
          const claimable = room.players.find((p) => p.id === claimId && p.needsTokenClaim);
          if (claimable) {
            claimable.token = token;
            claimable.needsTokenClaim = false;
            player = claimable;
            saveRoom(room);
          }
        }
      }
      if (player) {
        player.lastSeen = Date.now();
      }
      let spectator = null;
      if (!player && token && Array.isArray(room.spectators)) {
        spectator = room.spectators.find((s) => s.token === token) || null;
        if (spectator) spectator.lastSeen = Date.now();
      }

      // Stream SSE em Tempo Real Instantâneo (GET /api/rooms/:code/events?token=...)
      if (subAction === "events" && req.method === "GET") {
        if (!player && !spectator) {
          return sendJson(res, 401, { error: "Sessão não identificada para stream.", sessionMismatch: true });
        }
        const viewer = player || spectator;
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "Connection": "keep-alive",
          "X-Accel-Buffering": "no",
          "Access-Control-Allow-Origin": "*",
        });
        if (res.socket && typeof res.socket.setNoDelay === "function") {
          res.socket.setNoDelay(true);
        }
        if (typeof res.flushHeaders === "function") {
          res.flushHeaders();
        }

        let clients = sseClientsByRoom.get(room.code);
        if (!clients) {
          clients = new Set();
          sseClientsByRoom.set(room.code, clients);
        }

        const clientEntry = {
          res,
          token: viewer.token,
          playerId: player ? player.id : null,
          heartbeat: setInterval(() => {
            if (res.writableEnded || res.destroyed) {
              clearInterval(clientEntry.heartbeat);
              clients.delete(clientEntry);
              return;
            }
            const curRoom = roomsCache.get(room.code);
            const curPlayer = player && curRoom && curRoom.players.find((pl) => pl.id === player.id);
            if (curPlayer) curPlayer.lastSeen = Date.now();
            const curSpec = spectator && curRoom && (curRoom.spectators || []).find((s) => s.id === spectator.id);
            if (curSpec) curSpec.lastSeen = Date.now();
            try {
              res.write(`: hb ${Date.now()}\n\n`);
            } catch {
              clearInterval(clientEntry.heartbeat);
              clients.delete(clientEntry);
            }
          }, 12000),
        };
        if (typeof clientEntry.heartbeat.unref === "function") {
          clientEntry.heartbeat.unref();
        }
        clients.add(clientEntry);

        // Envia o estado inicial imediatamente na abertura do canal
        try {
          res.write(`event: state\ndata: ${JSON.stringify(buildClientPayload(room, player, Boolean(spectator)))}\n\n`);
        } catch {}

        const cleanup = () => {
          clearInterval(clientEntry.heartbeat);
          const set = sseClientsByRoom.get(room.code);
          if (set) {
            set.delete(clientEntry);
            if (set.size === 0) sseClientsByRoom.delete(room.code);
          }
        };
        req.on("close", cleanup);
        req.on("aborted", cleanup);
        res.on("close", cleanup);
        return;
      }

      // Entrar em uma sala existente (POST /api/rooms/:code/join)
      if (subAction === "join" && req.method === "POST") {
        const body = await parseJsonBody(req);
        // Modo espectador: entra somente para assistir (não ocupa vaga nem aparece como jogador)
        if (!player && body.spectator) {
          if (!Array.isArray(room.spectators)) room.spectators = [];
          let spec = spectator;
          if (!spec) {
            if (room.spectators.length >= 30) {
              return sendJson(res, 400, { error: "Limite de espectadores atingido nesta sala." });
            }
            spec = {
              id: "s_" + crypto.randomBytes(6).toString("hex"),
              token: generateToken(),
              name: String(body.nickname || "Espectador").trim().slice(0, 24) || "Espectador",
              joinedAt: Date.now(),
              lastSeen: Date.now(),
            };
            room.spectators.push(spec);
          }
          spec.lastSeen = Date.now();
          saveRoom(room);
          return sendJson(res, 200, {
            code: room.code,
            token: spec.token,
            playerId: null,
            spectatorId: spec.id,
            ...buildClientPayload(room, null, true),
          });
        }
        if (!player && body.playerId) {
          const claimable = room.players.find((p) => p.id === body.playerId && p.needsTokenClaim);
          if (claimable) {
            claimable.token = token || generateToken();
            claimable.needsTokenClaim = false;
            player = claimable;
          }
        }
        // Reconexão inteligente por nome caso o jogador tenha perdido o localStorage durante uma partida em andamento
        if (!player && body.nickname) {
          const wantedNick = String(body.nickname).trim().toLowerCase();
          if (wantedNick.length >= 2) {
            const disconnectedSameNick = room.players.find(
              (p) =>
                (!p.ownerId || p.ownerId === p.id) &&
                String(p.name || "").trim().toLowerCase() === wantedNick &&
                Date.now() - (p.lastSeen || 0) > 12000
            );
            if (disconnectedSameNick) {
              disconnectedSameNick.lastSeen = Date.now();
              player = disconnectedSameNick;
            }
          }
        }

        if (player) {
          // Jogador já faz parte da sala (reconexão)
          if (body.nickname && String(body.nickname).trim().length >= 2) {
            player.name = String(body.nickname).trim().slice(0, 24);
          }
          saveRoom(room);
          return sendJson(res, 200, {
            code: room.code,
            token: player.token,
            playerId: player.id,
            ...buildClientPayload(room, player),
          });
        }

        const maxP = Math.max(2, Math.min(8, Number(room.maxPlayers) || 8));
        if (room.players.length >= maxP) {
          return sendJson(res, 400, { error: `Esta sala já atingiu o limite configurado (${maxP}/${maxP} agentes).` });
        }

        const cleanNick = String(body.nickname || `Agente ${room.players.length + 1}`).trim().slice(0, 24);
        const isRandomChars = room.characterMode === "random";
        const preferredChar = isRandomChars
          ? room.status === "started"
            ? pickRandomAvailableCharacter(room)
            : null
          : body.charId && !room.players.some((p) => p.charId === body.charId) && CHARACTERS.some((c) => c.id === body.charId)
            ? body.charId
            : null;
        const newPlayer = {
          id: "p_" + crypto.randomBytes(6).toString("hex"),
          token: generateToken(),
          name: cleanNick || `Agente ${room.players.length + 1}`,
          charId: preferredChar,
          ready: Boolean(isRandomChars && room.status === "started" && preferredChar),
          position: 0,
          offsetX: 0,
          offsetY: 0,
          isZombie: false,
          pieces: 0,
          lastSeen: Date.now(),
        };

        room.players.push(newPlayer);
        if (!room.hostId || !room.players.some((p) => p.id === room.hostId)) {
          room.hostId = newPlayer.id;
        }
        room.revision += 1;
        addHistory(
          room,
          isRandomChars
            ? `👋 ${newPlayer.name} entrou na sala (personagem por sorteio automático).`
            : `👋 ${newPlayer.name} entrou na sala e está escolhendo seu personagem.`,
          "system"
        );
        saveRoom(room);

        return sendJson(res, 200, {
          code: room.code,
          token: newPlayer.token,
          playerId: newPlayer.id,
          ...buildClientPayload(room, newPlayer),
        });
      }

      // Consultar estado da sala / Short-Polling leve (GET /api/rooms/:code?rev=...)
      if (!subAction && req.method === "GET") {
        if (!player && spectator) {
          const sRev = parsedUrl.searchParams.get("rev");
          if (sRev !== null && Number(sRev) === room.revision && room.status === "started") {
            return sendJson(res, 200, { unchanged: true, revision: room.revision, spectator: true, youId: null, isHost: false });
          }
          return sendJson(res, 200, buildClientPayload(room, null, true));
        }
        if (!player) {
          // Se não tem token ainda, retorna resumo público para a tela de convite
          return sendJson(res, 200, {
            publicOnly: true,
            room: sanitizeRoomForPublic(room),
          });
        }
        const clientRevParam = parsedUrl.searchParams.get("rev");
        if (clientRevParam !== null && Number(clientRevParam) === room.revision && room.status === "started") {
          return sendJson(res, 200, {
            unchanged: true,
            revision: room.revision,
            youId: player.id,
            isHost: player.id === room.hostId,
            networkInfo: {
              lanUrl: `http://${detectedLanIp}:${PORT}`,
              publicUrl: publicTunnelUrl,
              tunnelPending: Boolean(!publicTunnelUrl && pendingTunnelUrl),
            },
          });
        }
        return sendJson(res, 200, buildClientPayload(room, player));
      }

      // Enviar comando de jogo ou lobby (POST /api/rooms/:code/command)
      if (subAction === "command" && req.method === "POST") {
        if (!player && spectator) {
          return sendJson(res, 403, { error: "Espectadores não podem executar ações na partida." });
        }
        if (!player) {
          return sendJson(res, 401, { error: "Sua sessão nesta sala não foi identificada. Reconectando...", sessionMismatch: true });
        }
        const body = await parseJsonBody(req);
        // Idempotência: se o mesmo comando já foi processado (retry automático do cliente após oscilação de rede), apenas devolve o estado atual
        if (body && body.cmdId && rememberProcessedCmd(room.code, body.cmdId)) {
          return sendJson(res, 200, buildClientPayload(room, player));
        }
        try {
          handleCommand(room, player, body);
          if (room.closed) {
            return sendJson(res, 200, { closed: true, code: room.code });
          }
          return sendJson(res, 200, buildClientPayload(room, player));
        } catch (cmdErr) {
          return sendJson(res, 400, { error: cmdErr.message || "Não foi possível executar a ação." });
        }
      }
    }

    // =========================================================================
    // SERVIDOR DE ARQUIVOS ESTÁTICOS (FRONTEND EM RAM + GZIP + ETAG)
    // =========================================================================
    let reqPath =
      pathname === "/" || pathname === "/mesa" || pathname === "/tv" || pathname === "/TV"
        ? "/index.html"
        : pathname;
    let filePath;
    let isExternalChars = false;
    if (reqPath.startsWith("/personagens-ext/")) {
      const extSuffix = path.normalize(reqPath.slice("/personagens-ext/".length)).replace(/^(\.\.(\/|\\|$))+/, "");
      filePath = path.join(EXTERNAL_CHARS_DIR, extSuffix);
      isExternalChars = true;
    } else {
      const safeSuffix = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, "");
      filePath = path.join(PUBLIC_DIR, safeSuffix);
    }

    const asset = getCachedStaticFile(filePath);
    if (asset) {
      const clientEtag = req.headers["if-none-match"];
      const isCustomMedia = isExternalChars || filePath.startsWith(CHARS_DIR) || filePath.startsWith(AUDIO_DIR);
      const cacheControl =
        asset.ext === ".html" || asset.ext === ".js" || asset.ext === ".css" || isCustomMedia
          ? "public, max-age=0, must-revalidate"
          : "public, max-age=86400";

      if (clientEtag && clientEtag === asset.etag) {
        res.writeHead(304, {
          ETag: asset.etag,
          "Cache-Control": cacheControl,
        });
        return res.end();
      }

      const headers = {
        "Content-Type": asset.mimeType,
        "Cache-Control": cacheControl,
        ETag: asset.etag,
      };

      if (res._acceptsGzip && asset.gzipBuffer) {
        headers["Content-Encoding"] = "gzip";
        headers["Content-Length"] = asset.gzipBuffer.length;
        res.writeHead(200, headers);
        return res.end(asset.gzipBuffer);
      }

      if (AUDIO_EXTS.has(asset.ext)) {
        headers["Accept-Ranges"] = "bytes";
        const rm = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
        if (rm) {
          const total = asset.rawBuffer.length;
          let start = rm[1] === "" ? Math.max(0, total - Number(rm[2])) : Number(rm[1]);
          let end = rm[1] !== "" && rm[2] !== "" ? Number(rm[2]) : total - 1;
          end = Math.min(end, total - 1);
          if (start > end || start >= total) {
            res.writeHead(416, { "Content-Range": `bytes */${total}` });
            return res.end();
          }
          headers["Content-Range"] = `bytes ${start}-${end}/${total}`;
          headers["Content-Length"] = end - start + 1;
          res.writeHead(206, headers);
          return res.end(asset.rawBuffer.subarray(start, end + 1));
        }
      }

      headers["Content-Length"] = asset.rawBuffer.length;
      res.writeHead(200, headers);
      return res.end(asset.rawBuffer);
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("404 - Arquivo não encontrado");
  } catch (err) {
    if (err && err.clientAborted) return;
    console.error("Erro interno no servidor:", err);
    sendJson(res, 500, { error: "Erro interno no servidor." });
  }
});

preloadRoomsFromDisk();

server.on("connection", (socket) => {
  socket.setNoDelay(true);
});

server.listen(PORT, "0.0.0.0", () => {
  refreshNetworkAddresses(true);
  console.log("==============================================================");
  console.log("🚀 NEXUS: RUPTURA VIRTUAL — SERVIDOR MULTIPLAYER ATIVO");
  console.log(`👉 Neste Computador:        http://localhost:${PORT}`);
  console.log(`👉 Outros PCs (Mesmo Wi-Fi): http://${detectedLanIp}:${PORT}`);
  console.log(`💾 Banco de Salas:          ${ROOMS_DIR}`);
  if (!process.env.RENDER && !process.env.RENDER_EXTERNAL_URL) {
    console.log("⏳ Gerando Link Público Online para jogar de qualquer lugar...");
  }
  console.log("==============================================================");
  if (!process.env.RENDER && !process.env.RENDER_EXTERNAL_URL) {
    setTimeout(() => preloadStaticAssets(PUBLIC_DIR), 50);
  }
  startOnlineTunnel();
});
