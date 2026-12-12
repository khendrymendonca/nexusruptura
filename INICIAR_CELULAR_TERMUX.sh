#!/data/data/com.termux/files/usr/bin/bash
# NEXUS: RUPTURA VIRTUAL - iniciar servidor pelo celular Android (Termux)
# Equivalente ao INICIAR_SERVIDOR.bat do notebook.
cd "$(dirname "$0")" || exit 1

# Primeira vez: instala o que falta
command -v node >/dev/null 2>&1 || { echo "Instalando Node.js..."; pkg install -y nodejs; }
command -v cloudflared >/dev/null 2>&1 || { echo "Instalando cloudflared (link online)..."; pkg install -y cloudflared; }

# Mantém o celular acordado enquanto o servidor roda
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock

# Encerra instância anterior
pkill -f "node .*server.js" 2>/dev/null
pkill cloudflared 2>/dev/null

echo "=============================================================="
echo "  Iniciando NEXUS: RUPTURA VIRTUAL (celular)"
echo "  Neste celular: http://localhost:3030"
echo "  O link online (trycloudflare.com) aparece abaixo em instantes"
echo "=============================================================="

while true; do
  node server.js
  echo "[AVISO] Servidor interrompido. Reiniciando em 2s... (Ctrl+C para sair)"
  sleep 2
done