// The browser uses the Supabase publishable key only. Discord's client secret stays in Supabase.
const key = 'siege-teams:discord-pkce';
const base64url = bytes => btoa(String.fromCharCode(...bytes))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export async function beginDiscord(config, browser = window) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const redirect = new URL(browser.location.pathname, browser.location.origin).href;
  const url = new URL('/auth/v1/authorize', config.supabase);
  url.search = new URLSearchParams({
    provider:'discord', redirect_to:redirect,
    code_challenge:base64url(new Uint8Array(digest)), code_challenge_method:'s256',
  });
  browser.sessionStorage.setItem(key, JSON.stringify({ verifier, redirect, created:Date.now() }));
  browser.location.assign(url.href);
}

export async function finishDiscord(config, browser = window) {
  const url = new URL(browser.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const code = url.searchParams.get('code');
  const failed = [fragment, url.searchParams].some(p => p.has('error') || p.has('error_code'));
  if (!code && !failed && !fragment.has('access_token')) return null;
  browser.history.replaceState(null, '', url.pathname);
  const value = browser.sessionStorage.getItem(key);
  browser.sessionStorage.removeItem(key);
  if (failed) throw Error('Discord sign-in was cancelled or declined. You can try again.');
  const pending = JSON.parse(value || 'null');
  if (!code || !pending?.verifier || pending.redirect !== url.origin + url.pathname ||
      Date.now() - pending.created > 10 * 60 * 1000) {
    throw Error('Start Discord sign-in again in this tab.');
  }
  const response = await fetch(config.supabase + '/auth/v1/token?grant_type=pkce', {
    method:'POST', redirect:'error', cache:'no-store',
    headers:{ apikey:config.publishableKey, 'Content-Type':'application/json' },
    body:JSON.stringify({ auth_code:code, code_verifier:pending.verifier }),
  });
  if (!response.ok) throw Error('Discord sign-in expired. Try again.');
  const { access_token } = await response.json();
  if (!access_token) throw Error('Could not complete Discord sign-in.');
  return access_token;
}
