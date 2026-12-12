/**
 * Gera um executável único (Nexus-Ruptura.exe) para Windows usando Node.js SEA
 * (Single Executable Application), embutindo server.js, toda a pasta public/
 * e o tools/cloudflared.exe para multiplayer online automático.
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const CLOUDFLARED_PATH = path.join(ROOT_DIR, "tools", "cloudflared.exe");
const DIST_DIR = path.join(ROOT_DIR, "dist");
const OUTPUT_EXE = path.join(DIST_DIR, "Nexus-Ruptura.exe");

const SKIP_CLOUDFLARED = process.argv.includes("--no-cloudflared");

function collectFiles(dir, basePrefix, map) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const key = `${basePrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      collectFiles(fullPath, key, map);
    } else if (entry.isFile()) {
      map[key] = fullPath;
    }
  }
}

function main() {
  console.log("==============================================================");
  console.log("🔨 BUILD EXECUTÁVEL ÚNICO — NEXUS: RUPTURA VIRTUAL");
  console.log("==============================================================");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nexus-ruptura-sea-"));
  const blobPath = path.join(tmpDir, "sea-prep.blob");
  const seaConfigPath = path.join(tmpDir, "sea-config.json");
  const tmpExePath = path.join(tmpDir, "Nexus-Ruptura.exe");

  try {
    const assets = {};
    collectFiles(PUBLIC_DIR, "public", assets);
    const publicCount = Object.keys(assets).length;
    console.log(`📦 Assets de public/ coletados: ${publicCount} arquivos`);

    if (!SKIP_CLOUDFLARED && fs.existsSync(CLOUDFLARED_PATH)) {
      assets["tools/cloudflared.exe"] = CLOUDFLARED_PATH;
      console.log("🌐 Incluindo tools/cloudflared.exe (túnel Cloudflare automático)");
    } else {
      console.log("ℹ️  Build sem cloudflared.exe (usará SSH nativo ou modo local/LAN)");
    }

    const seaConfig = {
      main: path.join(ROOT_DIR, "server.js"),
      output: blobPath,
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
      assets,
    };

    fs.writeFileSync(seaConfigPath, JSON.stringify(seaConfig, null, 2), "utf8");

    console.log("⚙️  1/3 Gerando pacote SEA (pode levar alguns segundos)...");
    execFileSync(process.execPath, ["--experimental-sea-config", seaConfigPath], {
      stdio: "inherit",
    });

    console.log("📋 2/3 Copiando runtime do Node.js...");
    fs.copyFileSync(process.execPath, tmpExePath);

    console.log("💉 3/3 Injetando jogo no executável (postject)...");
    const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
    execFileSync(
      npxCmd,
      [
        "--yes",
        "postject",
        tmpExePath,
        "NODE_SEA_BLOB",
        blobPath,
        "--sentinel-fuse",
        "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
      ],
      { stdio: "inherit", shell: process.platform === "win32" }
    );

    fs.mkdirSync(DIST_DIR, { recursive: true });
    console.log(`💾 Salvando executável final em: ${OUTPUT_EXE}`);
    fs.copyFileSync(tmpExePath, OUTPUT_EXE);

    const sizeMb = (fs.statSync(OUTPUT_EXE).size / (1024 * 1024)).toFixed(1);
    console.log("==============================================================");
    console.log(`✅ PRONTO! Executável gerado com sucesso (${sizeMb} MB):`);
    console.log(`   ${OUTPUT_EXE}`);
    console.log("==============================================================");
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

main();
