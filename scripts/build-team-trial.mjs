// Usage: node scripts/build-team-trial.mjs <new-output-directory>
// Package the contents (not the enclosing directory) for Pages Direct Upload.
import { readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../',import.meta.url));
const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, APP_ORIGIN } = process.env;
if (!process.argv[2] || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(SUPABASE_URL) ||
    !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(SUPABASE_PUBLISHABLE_KEY) ||
    !/^https:\/\/[a-z0-9.-]+$/.test(APP_ORIGIN)) {
  throw Error('Provide a fresh output directory and set APP_ORIGIN, SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.');
}
const out = resolve(process.argv[2]);
mkdirSync(out);
const read = file => readFileSync(join(root,file),'utf8');
const write = (file,data) => writeFileSync(join(out,file),data);
for (const file of ['styles.css','teams.css','wasm/wasm_exec.js','wasm/recexport.wasm','assets/operators','assets/maps']) {
  cpSync(join(root,file),join(out,file),{recursive:true});
}
mkdirSync(join(out,'js'));
const seen = new Set();
function addModule(name) {
  if (seen.has(name)) return;
  seen.add(name);
  const source = read('js/'+name);
  write('js/'+name,source);
  for (const [,dep] of source.matchAll(/from ['"]\.\/([a-z0-9-]+\.js)(?:\?[^'"]*)?['"]/g)) addModule(dep);
}
addModule('teams.js');
write('index.html',read('teams.html')
  .replaceAll('href="./teams.html"','href="/"')
  .replaceAll('href="./index.html"','href="https://flarycze.github.io/siege-rec-lab/"'));
const config = {api:APP_ORIGIN,supabase:SUPABASE_URL,publishableKey:SUPABASE_PUBLISHABLE_KEY};
write('js/team-config.js','export const teamConfig = '+JSON.stringify(config)+';\n');
const params = { APP_ORIGIN, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, REPLAY_STORAGE:'d1' };
write('_worker.js',read('worker/src/teams.js').replace('export default {','const teams = {')+
  '\nexport default { async fetch(req,env) {\n'+
  '  const path = new URL(req.url).pathname;\n'+
  '  if (path === "/teams" || path.startsWith("/teams/")) return teams.fetch(req, {TEAM_DB:env.TEAM_DB,...'+JSON.stringify(params)+'});\n'+
  '  return env.ASSETS.fetch(req);\n} };\n');
write('_routes.json', JSON.stringify({version:1,include:['/teams','/teams/*'],exclude:[]}));
write('_headers','/*\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n  X-Robots-Tag: noindex, nofollow\n');
console.log('Packaged '+seen.size+' modules for '+APP_ORIGIN);
