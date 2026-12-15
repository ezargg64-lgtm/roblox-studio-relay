@echo off
schtasks /Delete /TN "MuseOS Roblox Relay" /F
if errorlevel 1 (
  echo Scheduled task tidak ditemukan atau gagal dihapus.
) else (
  echo Autostart relay dihapus.
)
pause
