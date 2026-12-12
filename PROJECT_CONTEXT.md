# Siege Rec Lab — Project Context & Handoff Guide

**Owner:** Flary (`FlaryCZE` / Discord: `flaryfps` / X: `https://x.com/Flary_fps`)  
**Repo:** `https://github.com/FlaryCZE/siege-rec-lab` (branch `main`, team branch cache tag: `?v=25`)  
**Live Frontend (current):** `https://flarycze.github.io/siege-rec-lab/`  
**Cloudflare Worker API (current):** `https://siege-rec-lab-api.flaryreclab.workers.dev`  
**Stack:** Zero-build vanilla ES Modules (HTML/CSS/JS) + Go WebAssembly `.rec` decoder (`wasm/recexport.wasm`) + Cloudflare Worker (`worker/src/index.js`) with Cloudflare KV (`SIEGE_KV`).

---

## Teams branch (v25)

[Competitive teams](TEAMS.md) adds a separate `teams.html` entry, local replay libraries and an optional private Teams Worker. Shared mode uses Supabase Discord OAuth with PKCE and Discord ID invitations, and Cloudflare D1. The [shared trial](https://siege-rec-lab-teams.pages.dev/) uses the Pages bundle with D1-only replay storage and an owner allowlist. R2 is optional and inactive for this trial. The unconfigured source tree defaults to local mode. The individual Worker and the phased commercial plan below are unchanged.

## 1. What Siege Rec Lab Does (Current Feature Set — v24)

1. **Client-Side Binary `.rec` Decoding (WASM)**
   - Drag-and-drop entire `MatchReplay/` folders, individual `Match-*` folders, raw `.rec` files, or `recexport` CSV/JSON/XLSX exports.
   - `wasm/recexport.wasm` (`recexport-wasm-v0.1.2`, built from `wasm-src/` via `r6-rec-reverse`) decodes rounds entirely in the browser.
   - Automatic disconnected-match UUID stitching, `profile_id` reconnect unification, Siege DBNO kill attribution, bleedout credit, TK exclusion, and optional `stats.cc` backfill for missing/disconnected rounds.

2. **Analytics & SiegeGG-Style Rating 2.0 (`js/analytics.js`, `js/profiles.js`)**
   - **9-factor Rating 2.0** (1.00 = average round): KPR, KOST, Survival, Untraded Opening Picks, Multikills (2K–5K), 1vX Clutches, Trade Differential, Objectives (Plants/Disables), and TK penalty.
   - Partial `stats.cc` fallback rating (`computeStatsCcPlayerRating`, `~` prefix, neutral objectives).
   - **Interactive Rating Breakdown Popover** (`#rating-popover`): clicking any rating pill or Siege Rating ribbon cell renders a floating diverging horizontal bar chart of all 9 factor deltas.
   - **MVP / SVP Match Awards**: highest-rated player on winning team (`MVP`) and losing team (`SVP`) across `.rec` and `stats.cc` scoreboards, Match Log, Home, Profiles (`mvpCount`/`svpCount`), Squad Pulse, and PNG Recap cards.
   - **Auto-Detected Playstyle / Role Badges** (`detectPlayerRole`): `Entry Fragger`, `Hard Support`, `Refragger`, `Site Anchor`, `Clutch Finisher`, `Star Fragger`, `Tactical Flex`.
   - **Performance vs. Lobby Rank** (`computeVsLobbyRankBreakdown`): splits Win %, Rating, and K/D by Lobby Tier (`Champion+` → `Silver & Below`) and Relative Difficulty (`Tougher Lobbies` +120 RP, `At Your Rank` ±120 RP, `Lower Lobbies` −120 RP).
   - **Per-Operator Siege Rating 2.0, KOST & Entry FK/FD** in Overview and Profiles (**Operator Mastery & Impact** with `BEST` / `LOWEST` callouts).
   - **Other Analytics**: Auto-detected Bomb Site win rates, Attack vs. Defense splits, Ranked Sessions, Squad Chemistry (Solo/Duo/Stack), Trade & Entry Synergy Matrix, Cheater/Rollback Radar, 6-axis H2H & Season Compare Radar, Stack Map Ban Assistant, and Discord-ready 1200×630 PNG Recap Cards (`js/recap-card.js`).

3. **2D Spatial Views & Navigation**
   - **2D Tactical Replay** (`js/render-replay.js`): per-match → per-round selector with 17 calibrated map blueprints (`assets/maps/`, 63 WebPs), operator icons (`assets/operators/`, 79 SVGs), floor switching, kill feed, and playback controls. *(Note: Coach telestrator / timestamped notes was explicitly skipped by user.)*
   - **Spatial Heatmaps** (`js/render-heatmap.js`): kills, deaths, first-deaths filter, plants, floor-band filtering.
   - **Opponent Quick-Scout** (`js/render-scout-modal.js`): pre-match modal (`#scout-modal`) via topbar `Scout` button, `Ctrl+K` Command Palette (`js/command-palette.js`), Squad & Radar, and Compare. Queries live Solo/Duo & Flex ranks, recent form, Ubisoft ban check, and local/cached H2H encounters.
   - **Hash Sublink Router** (`js/router.js`): browser Back/Forward works cleanly across tabs, profile subtabs, compare subtabs, and overlays.

---

## 2. Repository Map

| Path | Role |
| --- | --- |
| `index.html` | Single-page shell, sidebar nav, top workspace bar, modals (`#import-modal`, `#cloud-modal`, `#scoreboard-modal`, `#share-card-modal`, `#scout-modal`, `#cmd-palette-modal`). |
| `styles.css` | Obsidian dark esports UI design system (~6,100 lines, responsive down to mobile). |
| `js/app.js` | Central state, IndexedDB + Cloud sync orchestration, hash routing, event wiring. |
| `js/parser.js` | `.rec`/CSV/JSON normalization, match stitching, dataset merging & deduplication. |
| `js/wasm-bridge.js` | Loads `wasm/recexport.wasm` and exposes `decodeRecFile` / `peekRecFile`. |
| `js/analytics.js` | Core round/match stats, 9-factor Rating 2.0, rating popover registry & delegation, MVP/SVP awards, per-operator ratings. |
| `js/profiles.js` | Multi-alias player profiles, seasons, maps, per-operator stats, playstyle roles, Performance vs. Lobby Rank, Ranked Sessions, Squad Chemistry, Cheater Radar, Trade/Combo Synergy, Map Ban Pool, Quick-Scout H2H lookup. |
| `js/storage.js` | IndexedDB persistence, Ranked 3.0 tier mapping (`assets/ranks/`, 42 WebPs), round dehydration/hydration. |
| `js/cloud.js` | Frontend client for the Cloudflare Worker (`/api/*`), cached `stats.cc` match store, Backup JSON export/import. |
| `js/map-blueprints.js` | 17 map blueprint calibration specs, floor Z-bands, bomb site auto-detection. |
| `js/operators.js` | 79 operator slug normalizers & SVG icon helpers. |
| `js/router.js` | Hash URL parser/serializer (`#/home`, `#/profiles/<name>/<subtab>`, etc.). |
| `js/command-palette.js` | `Ctrl+K` / `/` quick-jump palette + dynamic Quick-Scout action. |
| `js/recap-card.js` | HTML5 Canvas 1200×630 Discord Match & Profile Recap PNG generator. |
| `js/render-*.js` | View renderers: `home`, `matchlog`, `profiles`, `compare`, `overview`, `replay`, `heatmap`, `weapons`, `pacing`, `intel`, `info`, `scoreboard-modal`, `scout-modal`. |
| `js/sample-data.js` | Deterministic 2-match / 12-round demo dataset (`Flary.RJCT`, `UncleRemix`+`TotallyNotRemix`). |
| `worker/src/index.js` | Cloudflare Worker backend: KV match storage (gzip ~7.3×), `stats.cc` v2 API proxy (`https://api.stats.cc/siege`), rank snapshots, match scoreboard cache, ban radar proxy. |
| `worker/wrangler.toml` | Wrangler config (`SIEGE_KV` binding, `ALLOWED_ORIGIN`). |
| `tests/test_pipeline.mjs` | End-to-end Node test suite (demo, parser, stitching, DBNO, Rating 2.0, v24 features, WASM). |
| `tests/test_worker.mjs` | Worker route, gzip KV, `stats.cc` v2, backfill, and ban radar test suite. |

### Cache-Busting Convention
All ES module imports and stylesheet/script tags use a query string (`?v=25`). Whenever shipping a new release, bump `?v=25` → `?v=26` across `index.html`, `teams.html` and `js/*.js` so GitHub Pages / Cloudflare Pages users never hit stale module caches.

### Verification Commands
```bash
# Syntax check every JS module + run full test suite (all tests must pass before pushing)
for f in js/*.js; do node --check "$f" || exit 1; done
node tests/test_pipeline.mjs && node tests/test_worker.mjs && node tests/test_teams.mjs
```

---

## 3. Current Worker API Routes (`worker/src/index.js`)

Currently single-user authenticated via `X-Sync-Secret` header (stored as Cloudflare Worker secret):
- `GET /api/health` — Worker status
- `GET /api/state` — Match index + `meta:state` (`trackedProfiles`, `rpStore`) + cached ranks
- `GET /api/matches` / `GET /api/matches/:key` / `PUT /api/matches/:key` / `DELETE /api/matches/:key` / `DELETE /api/matches` — Gzipped match CRUD in `SIEGE_KV`
- `POST /api/admin/compress` — Compresses legacy uncompressed KV matches
- `PUT /api/meta` — Syncs `trackedProfiles` and `rpStore`
- `GET /api/rank?names=...&platform=...&refresh=1` — Live Solo/Duo & Flex ranks + recent matches via `stats.cc` v2 API
- `GET /api/statscc/matches/:matchId` — Full 10-player match scoreboard (KV-cached)
- `POST /api/statscc/bans/check` & `GET /api/statscc/bans/timeline` — Cheater / Rollback Radar via `stats.cc` bans scope

---

## 4. Next Milestone: Commercial / Multi-User SaaS Plan

The owner is planning to turn Siege Rec Lab into a **paid SaaS product**. Decisions & constraints already established:

### Recommended Target Architecture
1. **Frontend Hosting:** Migrate from GitHub Pages → **Cloudflare Pages** (GitHub Pages ToS prohibits commercial SaaS; Cloudflare Pages is free with unlimited bandwidth and commercial use allowed).
2. **3-Layer Storage Split:**
   - **`SIEGE_KV` (keep as global shared cache only):** `statscc:config:v5`, `statscc:pid:*`, `statscc:match:v2:*`, `statscc:ban:v1:*` — shared across all users to minimize `stats.cc` API calls.
   - **Cloudflare R2 (`REPLAY_BUCKET`):** Store heavy gzipped `.rec` match payloads at `users/{user_id}/matches/{match_key}.json.gz` (\$0 egress, 10 GB free, \$0.015/GB/mo after).
   - **SQL Database (Option A: Supabase Postgres + Supabase Auth [recommended for fast Discord OAuth + RLS], OR Option B: Cloudflare D1 + Clerk):** Multi-tenant tables scoped by `user_id`:
     - `users` (`id`, `email`, `discord_id`, `display_name`, `default_uplay`, `created_at`)
     - `subscriptions` (`user_id`, `plan`, `status`, `provider`, `provider_sub_id`, `current_period_end`)
     - `matches` (`user_id`, `match_key`, `statscc_match_id`, `map`, `season`, `played_at`, `score_t0`, `score_t1`, `rounds_count`, `avg_lobby_rp`, `r2_key`, `gz_bytes`)
     - `tracked_profiles` (`user_id`, `canonical_name`, `aliases`, `platform`, `sort_order`)
     - `rp_entries` (`user_id`, `match_key`, `rp_delta`, `rp_after`, `queue`, `source`)
     - `api_usage_daily` (`user_id`, `day`, `scout_lookups`, `ban_scans`)
3. **Auth & Billing:**
   - Replace `X-Sync-Secret` with per-user `Authorization: Bearer <jwt>` verified in `worker/src/index.js`.
   - Use a **Merchant of Record** (**Paddle** or **Lemon Squeezy**) to handle EU/Czechia VAT & global sales tax automatically via a `POST /api/webhooks/billing` Worker endpoint.

### Mandatory `stats.cc` Developer Terms Compliance (Version 2026-12-02)
Before opening to public/paid users, implement these **5 compliance requirements**:
1. **24-Hour Hidden-Profile Rule (Section 7):** Lower KV TTLs on `statscc:match:v2:*` and cached `stats.cc` player payloads from 30 days → **≤ 23 hours** so hidden profiles auto-expire within 24h. Permanently store only anonymized aggregate `avg_lobby_rp` on matches — never permanent third-party `stats.cc` player copies. Provide a deletion path to fulfill player removal requests within **30 days**.
2. **Do NOT Paywall `stats.cc` Activity Lookups (Clause 6.4):** *"You may not... track or identify players, to sell access to their activity."* Charge Pro strictly for **Siege Rec Lab’s own `.rec` engine & cloud infrastructure** (unlimited R2 cloud match vault, multi-device sync, 2D replay sharing, team workspaces, pro `.rec` analytics & recap cards) — keep `stats.cc` sync free/rate-limited.
3. **No Bulk Export of `stats.cc` Data (Clause 6.1):** Strip `liveRanks` / `ccMatchDetails` from the **Download Backup JSON** export in `js/cloud.js` so users only export their own `.rec` telemetry and settings.
4. **Production Access Review & Attribution (Sections 2.2, 5, 6.5, 8):** Submit Siege Rec Lab for Production Access on `developers.stats.cc` with an accurate description (including paid Pro tier and whether Quick-Scout is enabled). Follow the official `stats.cc` attribution guide while on Sandbox/Free.
5. **Privacy Policy (Section 7 — EU/UK GDPR):** Add a Privacy Policy page linked in the footer disclosing `stats.cc` data usage and listing a data-deletion contact email. Also verify `r6-rec-reverse` open-source license terms and Ubisoft Fan Content Policy compliance.

### Phased SaaS Rollout Checklist
- [ ] **Phase 0 (Compliance prep):** Drop `stats.cc` KV TTLs to ≤ 23h, strip `stats.cc` data from Backup JSON export, add Privacy Policy & Terms pages.
- [ ] **Phase 1 (Infra):** Move frontend to Cloudflare Pages; add `REPLAY_BUCKET` (R2) to `worker/wrangler.toml`; provision Supabase (Postgres + Discord/Email Auth) or Cloudflare D1; migrate existing KV matches to R2 under owner `user_id`.
- [ ] **Phase 2 (Multi-User Auth):** Add Sign-In modal in frontend; update `js/cloud.js` to send `Authorization: Bearer <jwt>`; scope all Worker `/api/matches` & `/api/meta` routes by verified `userId`.
- [ ] **Phase 3 (Billing & Quotas):** Integrate Lemon Squeezy / Paddle checkout + `POST /api/webhooks/billing` + `GET /api/me`; enforce Free vs. Pro quotas cleanly in Worker & UI.
- [ ] **Phase 4 (Launch):** Submit `stats.cc` Production Access review and launch on custom domain.
