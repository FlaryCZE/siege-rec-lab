# Competitive teams

Open **Teams** from the Individual sidebar or visit `teams.html`. Use **Explore sample team** to try a read-only set of synthetic maps. A new local team starts empty. It uses a separate IndexedDB database on this browser and origin. Anyone using that browser profile can open it. Clearing site data removes local teams.

1. Choose **New team**, then import match folders, individual .rec files or recexport folders. Check the game type, opponent and your lineup for each map. Matches the decoder marks Ranked, including its unknown-type fallback, start unchecked.
2. Filter scrims and officials by opponent and map. The lineup table can also split by attack or defense. **Map pool** counts recorded rounds with known winners. First-kill conversion and first-death recovery use only rounds with a recorded opening. Replay scores show the last known score. Missing rounds have no estimated stats.
3. Open **Review** for round playback, heatmaps and both scoreboards. Site labels are estimates. Player aggregation prefers profile IDs, then handles, then anonymous slots scoped to a match. Substitutes are included when they play on the selected team.
4. Choose **Continue with Discord**, then create a **Shared** team and import there. In **Members**, invite the teammate with their numeric Discord user ID, shown in their Teams header after sign-in. They must use the same Discord account to accept in Teams within seven days. No Discord message is sent. Editors can add, edit and delete replays. Viewers can review them. Only the owner can issue or revoke invites and remove members.

Local data is never copied to a shared team automatically. To move a match, import the original files again in the shared team. Team mode uses no ranked API, stats.cc enrichment or legacy sync. Imports contain decoded telemetry and player identities. Share only with intended viewers. Removing access blocks future requests and cannot recall data already downloaded. Refresh to see changes. The same-origin Pages app defaults to Keep me signed in. Clear it on shared devices for an in-memory session. The Worker exchanges PKCE codes for remembered sessions and rotates the HttpOnly, Secure, SameSite=Strict cookie on restoration or renewal (30-day sliding lifetime). Signing out clears it and requests local Supabase logout. Existing tabs from older releases need one fresh login.

Overview groups scrims by local replay date, with an Undated bucket for missing timestamps. Map, opponent and side filters narrow the report. Entry conversion counts wins after the first kill. Late pressure requires recorded action timer ticks spanning 20 seconds and no earlier recorded plant start or completion. Estimated sites are flagged after three or more defences with a majority lost. Review links open distinct lost rounds.

## D1-only shared trial

The [Teams trial](https://siege-rec-lab-teams.pages.dev/) runs on a separate Pages origin. The homepage and synthetic demo are public. The API checks Supabase Discord sessions and D1 membership. The owner allowlist only controls creation of shared teams. Other users can use local mode and accept invites.

1. Follow the Discord provider setup below. For this build set the Supabase Site URL to the trial origin **with a trailing slash**. The app returns to the root, not `/teams.html`.
2. Apply `worker/teams.sql` to an empty D1 database. In the private D1 console run `INSERT OR IGNORE INTO trial_creators(discord_id) VALUES ('YOUR_NUMERIC_USER_ID');` using the intended owner’s Discord ID as text. Never commit personal IDs.
3. Create a Cloudflare Pages direct upload project and bind its production D1 database as `TEAM_DB` before deployment. No R2 subscription is needed.
4. Set `APP_ORIGIN` to the exact HTTPS project origin without a trailing slash, `SUPABASE_URL` to the Supabase project origin, and `SUPABASE_PUBLISHABLE_KEY` to the public key. Run `node scripts/build-team-trial.mjs <fresh-directory>`. Zip only the contents of the new directory, including `_worker.js`, `_routes.json` and `_headers`. Upload that ZIP as the Pages production deployment. Git pushes do not publish this trial.
5. Check that `/teams` rejects signed-out requests, then try **Continue with Discord** at the site root. The allowlisted owner should see **Shared** under **New team**. Check uploads, invitations, revocation and deletion with a second account before relying on the trial for scrims.

Trial replays are gzip-compressed, base64-encoded and split into 768 KiB text parts. The cap is 6 MiB compressed per match and 192 MiB compressed across the trial. Updates and parts commit together. Deleting a game cascades to its parts. Keep the original .rec files. Browser memory, daily request limits and Worker CPU can still constrain large libraries. Do not switch a populated D1 trial to R2 without migrating the replay payloads.

## Standalone Worker with R2 (optional alternative)

Leave `js/team-config.js` empty for local-only use. The private Worker runs independently of the individual Worker. Never point team traffic at the legacy API. Its existing public reads remain unchanged.

1. Configure [Discord sign-in through Supabase](https://supabase.com/docs/guides/auth/social-sign-in/auth-discord) for a dedicated Teams project.
   - Create a Discord application. In Discord Developer Portal → OAuth2 → Redirects, add the callback shown by Supabase, typically `https://<project-ref>.supabase.co/auth/v1/callback`.
   - In Supabase → Authentication → Sign In / Providers, enable Discord and enter the Discord client ID and secret there only. Keep signups enabled. Disable Email, anonymous sign-in and other providers for this dedicated project. No SMTP, bot or guild permissions are needed.
   - Under Supabase → Authentication → URL Configuration, add the exact frontend return URL to Redirect URLs, including any subdirectory and `/teams.html`. Use a trusted HTTPS site URL. This is a separate redirect from the Discord callback above.
   - The app exchanges a single-use code with PKCE in the initiating tab. The Worker requires an OAuth session and a single Discord identity from Supabase. Users with multiple linked identities cannot sign in to this version.
2. In Cloudflare, create an empty D1 database and a private R2 bucket with public access disabled. From `worker/`, copy `wrangler.teams.example.toml` to `wrangler.teams.toml`. Enter the D1 ID, bucket name, exact frontend origin (scheme and host, no path), Supabase project URL and publishable key. Use a separate test environment first.
3. Apply the schema to a fresh D1 database and deploy only the team service. The earlier, unreleased email-based schema is incompatible. Do not reuse a populated email-based D1 database.

```sh
npx wrangler d1 execute siege-teams --remote --file=teams.sql --config wrangler.teams.toml
npx wrangler deploy --config wrangler.teams.toml
```

4. In `js/team-config.js`, set `api` to that Worker's HTTPS origin, `supabase` to the same Supabase project URL and `publishableKey` to the same public key. Omit trailing slashes. Never include a service role or secret key. Serve the static files at the configured origin using HTTPS. Use a dedicated origin for the app. No frontend build is required.
5. Verify with separate accounts. Check that the signed-out API returns 401, an unrelated account gets 403, a viewer can review but cannot save, and a removed account loses access on refresh. Check the Discord redirect and invitation acceptance, replay upload and deletion against real storage before inviting a roster.

The Worker asks Supabase Auth to verify the bearer token for each request. D1 stores memberships, invitations and replay versions. Discord IDs are stored as text. Teams does not store emails in D1. R2 holds gzip-compressed match JSON under server-generated team and version IDs. Conflicting writes return 409. Refresh before retrying. Each replay is limited to 64 MiB decoded and 16 MiB compressed for R2 uploads. The client loads the entire selected team into memory. This initial version is for small trusted team trials. Evaluate upload quotas, rate limits, orphaned-object cleanup, retention, privacy and the outstanding commercial rollout requirements before public signup. Billing, ranked account migration and production hosting are separate milestones.

## Verification

Run the following with a recent Node version supporting `node:sqlite`. The team test uses actual SQLite statements, stubbed Supabase identities, D1 replay parts and in-memory R2.

```sh
node tests/test_pipeline.mjs
node tests/test_worker.mjs
node tests/test_teams.mjs
```
