# Siege Rec Lab — Windows MatchReplay Auto-Sync Watcher

Automatically decodes new Rainbow Six Siege `.rec` replays the moment a match ends, uploads them (Gzip-compressed) to your Siege Rec Lab Cloudflare Worker, and triggers a live `stats.cc` Ranked RP refresh — zero npm dependencies required.

## Requirements
- **Node.js 18+** ([nodejs.org](https://nodejs.org/))
- This repository cloned or downloaded locally

## Quick Start (Windows)
1. Double-click **`tools\start-auto-sync.bat`** (or run it from CMD).
2. On first run, it prompts once for:
   - Your **Cloudflare Worker URL** (press Enter to use `config.json` automatically)
   - Your **SYNC_SECRET** write passphrase
   - Your **MatchReplay** folder path (press Enter to auto-detect Steam / Ubisoft Connect installs)
   - Your tracked Ubisoft usernames for automatic post-match rank refresh
3. Leave the terminal minimized while playing Siege — every finished match uploads automatically within ~10 seconds!

> Your credentials are saved locally in `tools/.auto-sync.env` (and uploaded history in `tools/.auto-sync-state.json`). Both files are gitignored and never committed.

## CLI Options
```bash
# Watch continuously (default)
node tools/auto-sync.mjs

# Upload all unsynced matches once and exit
node tools/auto-sync.mjs --once

# Test local WASM decoding without uploading anything
node tools/auto-sync.mjs --dry-run --dir "C:\Path\To\MatchReplay"
```
