# Competitive teams

Open **Teams** from the Individual sidebar or visit `teams.html`. Use **Explore sample team** to try a read-only set of synthetic maps. A new local team starts empty. It uses a separate IndexedDB database on this browser and origin. Anyone using that browser profile can open it. Clearing site data removes local teams.

1. Choose **New team**, then import match folders, individual .rec files or recexport folders. Check the game type, opponent and your lineup for each map. Matches the decoder marks Ranked, including its unknown-type fallback, start unchecked.
2. Filter scrims and officials by opponent and map. The lineup table can also split by attack or defense. **Map pool** counts recorded rounds with known winners. First-kill conversion and first-death recovery use only rounds with a recorded opening. Replay scores show the last known score. Missing rounds have no estimated stats.
3. Open **Review** for round playback, heatmaps and both scoreboards. Site labels are estimates. Player aggregation prefers profile IDs, then handles, then anonymous slots scoped to a match. Substitutes are included when they play on the selected team.
4. To share, sign in, create a **Shared** team and import there. In **Members**, the owner creates an invitation for a specific email. Tell the teammate to open Teams and sign in with that address. They can accept in the app for seven days. The sign-in code is emailed, the invitation is in-app only. Editors can add, edit and delete replays. Viewers can review them. Only the owner can issue or revoke invites and remove members.

Local data is never copied to a shared team automatically. To move a match, import the original files again in the shared team. Team mode uses no ranked API, stats.cc enrichment or legacy sync. Imports contain decoded telemetry and player identities. Share only with intended viewers. Removing access blocks future requests and cannot recall data already downloaded. Refresh to see changes. Signing out clears the app's in-memory access token. Reloading or expiry requires a new sign-in.

## Configure a private deployment

Leave `js/team-config.js` empty for local-only use. The private Worker runs independently of the individual Worker. Never point team traffic at the legacy API. Its existing public reads remain unchanged.

1. Set up Supabase Auth with email authentication, confirmation enabled and an appropriate SMTP sender. In both **Magic link or OTP** and **Confirm signup** templates include `{{ .Token }}` for email codes. [Passwordless email setup](https://supabase.com/docs/guides/auth/auth-email-passwordless)
2. In Cloudflare, create an empty D1 database and a private R2 bucket with public access disabled. From `worker/`, copy `wrangler.teams.example.toml` to `wrangler.teams.toml`. Enter the D1 ID, bucket name, exact frontend origin (scheme and host, no path), Supabase project URL and publishable key. Use a separate test environment first.
3. Apply the schema and deploy only the team service.

```sh
npx wrangler d1 execute siege-teams --remote --file=teams.sql --config wrangler.teams.toml
npx wrangler deploy --config wrangler.teams.toml
```

4. In `js/team-config.js`, set `api` to that Worker's HTTPS origin, `supabase` to the same Supabase project URL and `publishableKey` to the same public key. Omit trailing slashes. Never include a service role or secret key. Serve the static files at the configured origin using HTTPS. Use a dedicated origin for the app. No frontend build is required.
5. Verify with separate accounts. Check that the signed-out API returns 401, an unrelated account gets 403, a viewer can review but cannot save, and a removed account loses access on refresh. Check email delivery, replay upload and deletion against real storage before inviting a roster.

The Worker asks Supabase Auth to verify the bearer token for each request. D1 stores memberships, invitations and replay versions. R2 holds gzip-compressed match JSON under server-generated team and version IDs. Conflicting writes return 409. Refresh before retrying. Each replay is limited to 64 MiB decoded and 16 MiB compressed for shared uploads. The client loads the entire selected team into memory. This initial version is for small trusted team trials. Evaluate upload quotas, rate limits, orphaned-object cleanup, retention, privacy and the outstanding commercial rollout requirements before public signup. Billing, ranked account migration and production hosting are separate milestones.

## Verification

Run the following with a recent Node version supporting `node:sqlite`. The team test uses actual SQLite statements, stubbed Supabase identities and in-memory R2.

```sh
node tests/test_pipeline.mjs
node tests/test_worker.mjs
node tests/test_teams.mjs
```
