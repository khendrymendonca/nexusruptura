@echo off
chcp 65001 >nul
title NEXUS: RUPTURA VIRTUAL - Servidor Multiplayer (Cloudflare + Tempo Real)
echo ==============================================================
echo   Iniciando NEXUS: RUPTURA VIRTUAL (Cloudflare + Tempo Real)
echo ==============================================================
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3030" ^| findstr "LISTENING"') do (
  taskkill /F /PID %%a >nul 2>&1
)
taskkill /F /IM ssh.exe >nul 2>&1
taskkill /F /IM cloudflared.exe >nul 2>&1

:server_loop
node "%~dp0server.js"
echo.
echo [AVISO] O servidor foi interrompido. Reiniciando automaticamente em 2 segundos... (Pressione Ctrl+C para fechar)
timeout /t 2 >nul
goto server_loop
