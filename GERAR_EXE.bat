@echo off
chcp 65001 >nul
title GERAR EXECUTAVEL - NEXUS: RUPTURA VIRTUAL
echo ==============================================================
echo   Gerando executavel unico: dist\Nexus-Ruptura.exe
echo ==============================================================
node "%~dp0build-exe.js"
pause
