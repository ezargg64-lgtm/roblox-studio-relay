@echo off
rem Daftarkan relay supaya jalan otomatis setiap login Windows.
rem Jalankan file ini sekali (double-click). Hapus dengan uninstall-autostart.bat.
set "RELAY_DIR=%~dp0"
schtasks /Create /TN "MuseOS Roblox Relay" /TR "\"%RELAY_DIR%start-relay.bat\"" /SC ONLOGON /RL LIMITED /F
if errorlevel 1 (
  echo Gagal membuat scheduled task. Coba jalankan sebagai administrator.
) else (
  echo Berhasil. Relay akan jalan otomatis setiap login Windows.
  echo Studio tetap harus dibuka manual dan MCP-nya dinyalakan.
)
pause
