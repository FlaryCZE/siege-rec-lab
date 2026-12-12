// The browser uses the Supabase publishable key only. Discord's client secret stays in Supabase.
const key = 'siege-teams:discord-pkce';
const base64url = bytes => btoa(String.fromCharCode(...bytes))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

export async function beginDiscord(config, browser = window, remember = false) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const redirect = new URL(browser.location.pathname, browser.location.origin).href;
  const url = new URL('/auth/v1/authorize', config.supabase);
  url.search = new URLSearchParams({
    provider:'discord', redirect_to:redirect,
    code_challenge:base64url(new Uint8Array(digest)), code_challenge_method:'s256',
  });
  browser.sessionStorage.setItem(key, JSON.stringify({ verifier, redirect, remember, created:Date.now() }));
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
  if (pending.remember && config.api === url.origin) {
    const token = await sessionRequest({auth_code:code, code_verifier:pending.verifier});
    if (!token) throw Error('Could not complete Discord sign-in.');
    return token;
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

async function sessionRequest(data, logoutToken) {
  const operation = async () => {
    const headers = { 'X-Team-Session':'1', 'Content-Type':'application/json' };
    if (logoutToken) headers.Authorization = 'Bearer ' + logoutToken;
    const res = await fetch('/teams/session', {
      method:logoutToken ? 'DELETE' : 'POST', headers, redirect:'error',
      credentials:'same-origin', cache:'no-store', body:JSON.stringify(data),
    });
    if (!res.ok) throw Error(logoutToken ? 'Could not sign out. Retry when online.' : 'Discord session unavailable. Try again.');
    return (await res.json()).access_token || null;
  };
  return globalThis.navigator?.locks
    ? navigator.locks.request('siege-session', operation) : operation();
}

export async function discordSession(config) {
  const sameOrigin = config.api === location.origin;
  let token = await finishDiscord(config);
  if (!token && sameOrigin) token = await sessionRequest({});
  if (!token) return null;
  const subject = jwt => JSON.parse(atob(jwt.split('.')[1].replaceAll('-', '+').replaceAll('_', '/'))).sub;
  return {
    get token() { return token; },
    async renew() {
      if (!sameOrigin) return false;
      const next = await sessionRequest({});
      if (!next || subject(next) !== subject(token)) return false;
      token = next;
      return true;
    },
    async logout() {
      if (sameOrigin) await sessionRequest({}, token);
      token = null;
    },
  };
}
