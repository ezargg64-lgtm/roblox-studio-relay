@echo off
cd /d "%~dp0"
title MuseOS Roblox Relay
node relay.mjs
if errorlevel 1 (
  echo.
  echo Relay berhenti dengan error. Cek pesan di atas, lalu tekan tombol apa saja.
  pause
)
