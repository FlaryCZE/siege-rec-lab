# Siege Rec Lab — Cloudflare Worker (Website Match Storage + Live Ubisoft Rank/RP API)

Deploy this free-tier Cloudflare Worker to unlock:
1. **Saved Matches on the Website**: Matches, Tracked Profiles (`Flary.RJCT`, `UncleRemix` + `TotallyNotRemix`), and RP history are stored in Cloudflare KV so they persist across browsers/devices and can be viewed by anyone you share the site URL with (write-protected by your `SYNC_SECRET`).
2. **Live Ubisoft Connect Ranked 2.0 Rank & RP Sync**: Fetches live Rank, RP, Peak RP, Champ #, Ranked W–L, and automatically records timestamped RP snapshots to calculate exact `+RP / -RP` changes.

## 3-Minute Free Setup

Requires a free [Cloudflare](https://dash.cloudflare.com/) account and Node.js 18+.

```bash
cd worker
npm install

# 1. Log in to Cloudflare
npx wrangler login

# 2. Create the KV namespace for storing matches & RP snapshots
npx wrangler kv namespace create SIEGE_KV
```

Copy the returned `id` into `worker/wrangler.toml` (`id = "..."`), then set your secrets:

```bash
# Passphrase required to upload/delete matches from the web app (viewing is public)
npx wrangler secret put SYNC_SECRET

# Live Ranked 2.0 / 3.0 Rank & RP (Recommended: stats.cc Secret API key from https://developers.stats.cc)
npx wrangler secret put STATSCC_API_KEY

# Optional alternative: Arenyze R6 API key from https://r6.arenyze.com
# npx wrangler secret put ARENYZE_API_KEY

# 3. Deploy!
npx wrangler deploy
```

Wrangler will print your live Worker URL, e.g. `https://siege-rec-lab-api.<your-subdomain>.workers.dev`.

## Connect to Siege Rec Lab

- **Just for you**: Open your Siege Rec Lab site → click **Cloud & Rank** in the top bar → paste your Worker URL + `SYNC_SECRET` → click **Test & Connect**.
- **For everyone visiting your GitHub Pages URL (like UncleRemix)**: Put your Worker URL into `config.json` at the repo root (`{ "apiUrl": "https://siege-rec-lab-api....workers.dev" }`) and push—everyone who opens the site automatically sees your saved Match Log & live Ranks read-only, while only you (with `SYNC_SECRET`) can upload or delete matches!
