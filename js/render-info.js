// render-info.js — Info, Credits, Attribution & Architecture page for Siege Rec Lab

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function renderInfoView(container, { dataset, state, onOpenProfile, onOpenCloud }) {
  const matchCount = dataset?.matches?.length || 0;
  const roundCount = dataset?.rounds?.length || 0;
  const tracked = state.trackedProfiles || [];

  container.innerHTML = `
    <div class="panel">
      <div class="panel-body info-hero">
        <div class="info-hero-main">
          <div class="mono" style="font-size:11px;color:var(--atk);letter-spacing:0.08em;text-transform:uppercase;margin-bottom:6px">
            ABOUT SIEGE REC LAB
          </div>
          <h2 style="margin:0 0 8px 0;font-family:var(--font-display);font-size:24px;letter-spacing:-0.02em">
            Built by <span style="color:var(--atk)">Flary</span> <span class="mono" style="font-size:15px;color:var(--text-secondary)">(Flary.RJCT)</span>
          </h2>
          <p style="margin:0;max-width:660px;color:var(--text-secondary);font-size:13.5px;line-height:1.55">
            Siege Rec Lab is a Rainbow Six Siege match replay &amp; telemetry analytics app. Drop raw <code>MatchReplay</code> folders
            to decode <code>.rec</code> files directly in your browser via Go WebAssembly, save your match log to the cloud across devices,
            and pair replays with verified Ranked Solo/Duo &amp; Flex RP data from <strong>stats.cc</strong>.
          </p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">
            <a class="btn btn-primary btn-sm" href="https://github.com/FlaryCZE/siege-rec-lab" target="_blank" rel="noopener">GitHub Repository ↗</a>
            <a class="btn btn-sm" href="https://x.com/Flary_fps" target="_blank" rel="noopener">X / @Flary_fps ↗</a>
            <button class="btn btn-sm" id="info-copy-discord" title="Click to copy Discord username">Discord: <span class="mono">flaryfps</span></button>
            <a class="btn btn-sm" href="https://stats.cc" target="_blank" rel="noopener" style="border-color:var(--def-border);color:var(--def)">stats.cc ↗</a>
            <button class="btn btn-sm btn-ghost" id="info-open-cloud">Cloud &amp; Sync Settings</button>
          </div>
        </div>
        <div class="info-stat-stack mono">
          <div><span>Saved Matches</span><strong>${matchCount}</strong></div>
          <div><span>Decoded Rounds</span><strong>${roundCount}</strong></div>
          <div><span>Cloud Status</span><strong style="color:${state.cloudConnected ? 'var(--good)' : 'var(--text-secondary)'}">${state.cloudConnected ? 'CONNECTED' : 'LOCAL'}</strong></div>
          <div><span>RP Source</span><strong style="color:var(--def)">stats.cc v2</strong></div>
        </div>
      </div>
    </div>

    <div class="info-grid-3">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Creator &amp; Maintainer</h3>
            <div class="panel-sub">Concept, curation &amp; hosting</div>
          </div>
        </div>
        <div class="panel-body" style="font-size:13px;color:var(--text-secondary);line-height:1.6">
          <p style="margin:0 0 10px 0">
            Created and maintained by <strong>Flary</strong> (<code>Flary.RJCT</code>).
          </p>
          <p style="margin:0 0 10px 0">
            X: <a href="https://x.com/Flary_fps" target="_blank" rel="noopener">@Flary_fps ↗</a> ·
            Discord: <code>flaryfps</code> ·
            GitHub: <a href="https://github.com/FlaryCZE" target="_blank" rel="noopener">@FlaryCZE</a>
          </p>
          <p style="margin:0">
            Source code, Worker backend, and replay parser tools are open-source at
            <a href="https://github.com/FlaryCZE/siege-rec-lab" target="_blank" rel="noopener">github.com/FlaryCZE/siege-rec-lab</a>.
          </p>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Live Ranked &amp; RP Data</h3>
            <div class="panel-sub">Powered by stats.cc</div>
          </div>
        </div>
        <div class="panel-body" style="font-size:13px;color:var(--text-secondary);line-height:1.55">
          <p style="margin:0 0 10px 0">
            Live Ranked Solo/Duo &amp; Flex ranks, seasonal peaks, win/loss records, and verified per-match RP gains &amp; losses
            are powered by the official <a href="https://stats.cc" target="_blank" rel="noopener"><strong>stats.cc</strong></a> Rainbow Six Siege API.
          </p>
          <p style="margin:0">
            RP changes are read-only and matched automatically to imported replays to keep logs tamper-free.
            <a href="https://developers.stats.cc" target="_blank" rel="noopener">stats.cc Developer Portal ↗</a>
          </p>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Replay Decoder Engine</h3>
            <div class="panel-sub">SorrowXXX/r6-rec-reverse</div>
          </div>
        </div>
        <div class="panel-body" style="font-size:13px;color:var(--text-secondary);line-height:1.55">
          <p style="margin:0 0 10px 0">
            Binary <code>.rec</code> replay decoding uses
            <a href="https://github.com/SorrowXXX/r6-rec-reverse" target="_blank" rel="noopener"><strong>SorrowXXX/r6-rec-reverse</strong></a>
            (<code>recexport v0.1.2</code>, MIT License), compiled to Go WebAssembly to run locally inside the browser.
          </p>
          <p style="margin:0">
            Extracts 10 Hz movement paths, kill/death coordinates, weapons, ADS/lean posture, plants, and camera intel.
          </p>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div>
          <h3 class="panel-title">Siege Rating 2.0 Methodology</h3>
          <div class="panel-sub">Transparent 9-factor composite rating modeled on SiegeGG's Rating 2.0 architecture (centered at 1.00)</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap" class="mono">
          <span class="rating-pill rating-elite rating-compact">1.25+ MVP</span>
          <span class="rating-pill rating-good rating-compact">1.08+ Strong</span>
          <span class="rating-pill rating-avg rating-compact">1.00 Avg</span>
          <span class="rating-pill rating-below rating-compact">0.78 Below</span>
          <span class="rating-pill rating-poor rating-compact">&lt;0.78 Rough</span>
        </div>
      </div>
      <div class="panel-body" style="font-size:13px;color:var(--text-secondary);line-height:1.55">
        <p style="margin:0 0 12px 0">
          Every player's performance is standardized as a z-score against Rainbow Six Siege round baselines, weighted across
          <strong>9 tactical factors</strong>, and centered at <code>1.00</code>. Hover over any rating pill anywhere in the app to inspect its exact factor-by-factor breakdown.
        </p>
        <div class="info-rating-grid mono">
          <div class="info-rating-item"><strong>1. Kills / Round (KPR)</strong><span>Baseline 0.70 · Weight 0.140</span></div>
          <div class="info-rating-item"><strong>2. KOST %</strong><span>Kill, Obj, Survive, or Traded · Baseline 65% · Weight 0.105</span></div>
          <div class="info-rating-item"><strong>3. Survival (SRV %)</strong><span>Rounds survived · Baseline 31% · Weight 0.065</span></div>
          <div class="info-rating-item"><strong>4. Untraded Entry</strong><span>Opening kills/deaths NOT traded within 5s · Weight 0.060</span></div>
          <div class="info-rating-item"><strong>5. Multikills</strong><span>Weighted 2K / 3K / 4K / 5K rounds · Weight 0.055</span></div>
          <div class="info-rating-item"><strong>6. Clutches (1vX)</strong><span>1vX clutch rounds won · Weight 0.045</span></div>
          <div class="info-rating-item"><strong>7. Objectives</strong><span>Defuser plants &amp; disables · Weight 0.045</span></div>
          <div class="info-rating-item"><strong>8. Trade Differential</strong><span>Your deaths traded minus your kills traded away · Weight 0.035</span></div>
          <div class="info-rating-item"><strong>9. Teamkills</strong><span>Direct penalty (−0.55 × TK/round)</span></div>
        </div>
        <p style="margin:10px 0 0 0;font-size:12px;color:var(--text-muted)">
          For <code>stats.cc</code>-only matches without an uploaded <code>.rec</code> replay, ratings are marked with a <code>~</code> prefix and omit plant/disable telemetry so support players are never penalized for missing objective data.
        </p>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">How It Works</h3>
            <div class="panel-sub">End-to-end replay &amp; telemetry pipeline</div>
          </div>
        </div>
        <div class="panel-body">
          <ol class="info-steps">
            <li>
              <strong>Browser WASM Decoding</strong>
              <span>Select your <code>MatchReplay/</code> folder — every <code>.rec</code> round file decodes locally in WebAssembly into structured telemetry (positions, gunfights, gadgets, cameras).</span>
            </li>
            <li>
              <strong>Cloudflare Worker + Gzipped KV Sync</strong>
              <span>Authenticated uploads gzip-compress replays (~10× capacity, thousands of matches on Cloudflare KV free tier) so anyone with the URL can browse your Match Log, Heatmaps, and 2D Replays across devices.</span>
            </li>
            <li>
              <strong>Verified stats.cc RP, Cheater Radar &amp; Windows Auto-Sync</strong>
              <span>Your Cloudflare Worker queries the official <code>stats.cc</code> v2 API for Ranked Solo/Duo &amp; Flex RP, full 10-player scoreboards, and Ubisoft cheating bans. Optionally run <code>tools/start-auto-sync.bat</code> on Windows to auto-upload every new match hands-free.</span>
            </li>
          </ol>
          <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border-subtle);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <span style="font-size:12px;color:var(--text-secondary)">Want automatic replay uploads after every Siege match?</span>
            <a class="btn btn-sm" href="https://github.com/FlaryCZE/siege-rec-lab/tree/main/tools" target="_blank" rel="noopener">Windows Auto-Sync Watcher ↗</a>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Tracked Squad &amp; Legal Notice</h3>
            <div class="panel-sub">Quick profile links &amp; disclaimers</div>
          </div>
        </div>
        <div class="panel-body" style="display:flex;flex-direction:column;gap:14px">
          <div>
            <div style="font-size:11.5px;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);margin-bottom:8px">
              Tracked Profiles
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${tracked.map((tp) => `
                <button class="pill-player" data-info-prof="${esc(tp.name)}">
                  <span class="star-on">★</span>
                  <strong>${esc(tp.name)}</strong>
                  ${tp.aliases?.length ? `<span class="mono" style="color:var(--text-muted);font-size:11px">(aka ${esc(tp.aliases.join(', '))})</span>` : ''}
                </button>
              `).join('')}
            </div>
          </div>

          <div style="padding-top:12px;border-top:1px solid var(--border-subtle);font-size:12px;color:var(--text-muted);line-height:1.6">
            <strong style="color:var(--text-secondary)">Visual Assets &amp; Map Blueprints</strong><br />
            Ranked 3.0 (<code>v7</code>) rank emblems &amp; Y11 operator SVGs via <a href="https://stats.cc" target="_blank" rel="noopener">stats.cc</a>;
            operator vector icons via <a href="https://github.com/danielwerg/r6data" target="_blank" rel="noopener">r6data</a> (MIT License).
            2D Replay &amp; Heatmap floor plans use official Rainbow Six Siege Map Blueprints from Ubisoft calibrated to <code>.rec</code> world telemetry with auto-detected Ranked bomb sites.
          </div>

          <div style="padding-top:12px;border-top:1px solid var(--border-subtle);font-size:12px;color:var(--text-muted);line-height:1.6">
            <strong style="color:var(--text-secondary)">Privacy &amp; Trademark Disclaimer</strong><br />
            Siege Rec Lab is an independent fan project and is not affiliated with, endorsed by, or connected to Ubisoft Entertainment.
            <em>Tom Clancy's Rainbow Six Siege</em>, its maps, floor plans, operator icons, and rank emblems are trademarks and copyrighted works of Ubisoft Entertainment.
            Player names can be anonymized to <code>P1–P10</code> at any time via the sidebar <strong>Names</strong> toggle.
          </div>
        </div>
      </div>
    </div>
  `;

  container.querySelector('#info-open-cloud')?.addEventListener('click', () => onOpenCloud?.());
  const copyDiscordBtn = container.querySelector('#info-copy-discord');
  copyDiscordBtn?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText('flaryfps');
      copyDiscordBtn.innerHTML = 'Copied: <span class="mono">flaryfps</span> ✓';
      setTimeout(() => {
        copyDiscordBtn.innerHTML = 'Discord: <span class="mono">flaryfps</span>';
      }, 2000);
    } catch {
      copyDiscordBtn.textContent = 'Discord: flaryfps';
    }
  });
  container.querySelectorAll('[data-info-prof]').forEach((btn) => {
    btn.addEventListener('click', () => onOpenProfile?.(btn.dataset.infoProf));
  });
}
