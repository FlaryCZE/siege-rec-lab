# Siege Rec Lab — Rainbow Six Siege Replay Stats & Heatmaps

A 100% local, zero-upload Rainbow Six Siege replay statistics, spatial heatmap, and 2D tactical round replay web app built around [`SorrowXXX/r6-rec-reverse`](https://github.com/SorrowXXX/r6-rec-reverse) (`recexport` v0.1.1 / v0.1.2).

## Key Features

- **Direct `.rec` Replay Decoding in the Browser (Go WebAssembly)**: Drag raw `Match-...-R01.rec` files straight out of Ubisoft's `MatchReplay` folder — decoded entirely in browser memory via `wasm/recexport.wasm` with zero uploads.
- **Full `recexport` CSV / JSON / XLSX Folder Import**: Drag and drop an entire `MatchReplay-export/` folder, a `match-01/` folder, individual `round-01/` folders, `round.xlsx` workbooks, and optional `identity.json`.
- **Privacy First**: Supports anonymous `P1`–`P10` labels by default and provides a one-click **Privacy Toggle** to mask `identity.json` / `.rec` player names before sharing screenshots.
- **6 Analytical Views**:
  1. **Overview & Scoreboard**: Sortable player table (K/D, HS%, KOST%, Entry FK/FD, Trades <=5s, 1vX Clutches, Plants/Disables, ADS Kill %, Reloads/Rnd), clickable round strip, operator pick/win rates, bans, and `round.json` confidence/warnings inspector.
  2. **Spatial Heatmaps**: Smooth thermal heatmaps of **Where Players Die**, Kills (+ sightlines), Movement Density (10 Hz), Shots, Breaches/Destruction (`hits.csv`), and Pings/Effects, with automatic Z-floor band clustering, custom Floor Plan PNG overlay alignment, and PNG export.
  3. **2D Tactical Replay**: Interactive top-down round playback with Play/Pause, 0.5x–4x speed, timeline scrubber with kill/plant tick marks, live player FOV aim cones (`yaw` + ADS), HP rings, shot tracers, breaches, smoke/gas/frag effects, camera watch rings, live roster status, and clickable killfeed.
  4. **Weapons & Combat**: Headshot rate by weapon, 3D engagement distance range brackets (`0–5m` to `25m+`), ADS/Lean/Stance combat split (`posture.csv`), and Health Over Time SVG (`health.csv`).
  5. **Plant & Round Pacing**: Time-to-Plant distribution (`t_planted - t_action_start`), post-plant win rate, First Blood timing, per-round action pacing bars, and auto-clustered bombsite coordinates.
  6. **Cameras & Utility Intel**: Ranks map cameras (`CAM1`…) and drones by total watch seconds (`watching.csv`), checks, destruction %, and spatial check map; plus reinforcements timing, gadgets (`objects.csv`), breaches (`hits.csv`), effects, and pings.

## Running Locally

Serve the directory with any static HTTP server (required for loading `wasm/recexport.wasm` and ES modules):

```bash
# Python
python3 -m http.server 8080

# or Node.js
npx -y serve -l 8080 .
```

Then open `http://localhost:8080` and drag your `.rec` files or `MatchReplay-export` folder onto the page.

## Rebuilding `wasm/recexport.wasm`

Requires Go 1.23+:

```bash
cd wasm-src
GOOS=js GOARCH=wasm go build -ldflags="-s -w" -o ../wasm/recexport.wasm ./cmd/recexport-wasm
```

## Verification Tests

```bash
node tests/test_pipeline.mjs
```

## Credits & License

- Built on the MIT-licensed `.rec` decoder and export engine from [`SorrowXXX/r6-rec-reverse`](https://github.com/SorrowXXX/r6-rec-reverse) (`wasm-src/LICENSE`, `wasm-src/THIRD_PARTY_NOTICES.md`), which builds on `redraskal/r6-dissect` and `ArtemisDevGroup/Chisel`.
- Independent fan project, not affiliated with or endorsed by Ubisoft. Rainbow Six Siege is a trademark of Ubisoft.
