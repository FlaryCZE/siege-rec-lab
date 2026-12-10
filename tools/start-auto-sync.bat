@echo off
setlocal enabledelayedexpansion
title Siege Rec Lab - Windows Auto-Sync Watcher
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 18+ is required. Download it from https://nodejs.org/
  pause
  exit /b 1
)

if not exist ".auto-sync.env" (
  echo ============================================================
  echo   Siege Rec Lab - First-Time Auto-Sync Setup
  echo ============================================================
  echo Your settings will be saved locally to tools\.auto-sync.env
  echo (ignored by git so your secret never gets committed).
  echo.
  set /p "API_URL=Cloudflare Worker URL [press Enter for config.json default]: "
  set /p "SYNC_SECRET=Write SYNC_SECRET passphrase: "
  set /p "REPLAY_DIR=MatchReplay folder path [press Enter to auto-detect]: "
  set /p "TRACKED_NAMES=Ubisoft names to auto-refresh [default: Flary.RJCT,UncleRemix,TotallyNotRemix]: "
  if "!TRACKED_NAMES!"=="" set "TRACKED_NAMES=Flary.RJCT,UncleRemix,TotallyNotRemix"
  (
    echo API_URL=!API_URL!
    echo SYNC_SECRET=!SYNC_SECRET!
    echo REPLAY_DIR=!REPLAY_DIR!
    echo TRACKED_NAMES=!TRACKED_NAMES!
  ) > ".auto-sync.env"
  echo.
  echo Saved tools\.auto-sync.env! Starting watcher...
  echo.
)

node auto-sync.mjs %*
if errorlevel 1 (
  echo.
  echo Watcher exited with an error. Press any key to close...
  pause >nul
)
