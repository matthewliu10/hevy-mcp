import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { Store } from './storage.js';

export const AUTHORIZE_URL = 'https://hevy.com/oauth/authorize';
const TOKEN_URL = 'https://hevy.com/api/token';
export const DEFAULT_REDIRECT = 'http://localhost:8765/callback';

export function validateRedirect(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname)
      || url.username || url.password || url.search || url.hash) {
    throw new Error('Use a plain HTTP localhost or 127.0.0.1 callback with no query or fragment.');
  }
  return url;
}

export class Auth {
  constructor(store = new Store(), fetcher = fetch) {
    this.store = store;
    this.fetcher = fetcher;
  }

  async credentials() {
    const saved = await this.store.read('credentials');
    const client_id = process.env.HEVY_CLIENT_ID || saved?.client_id;
    const client_secret = process.env.HEVY_CLIENT_SECRET || saved?.client_secret;
    const redirect_uri = process.env.HEVY_REDIRECT_URI || saved?.redirect_uri || DEFAULT_REDIRECT;
    if (!client_id || !client_secret) throw new Error('Hevy OAuth is not configured. Run npm run setup in the Hevy MCP project.');
    validateRedirect(redirect_uri);
    return { client_id, client_secret, redirect_uri };
  }

  async exchange(parameters, previous = {}) {
    const { client_id, client_secret } = await this.credentials();
    let response;
    try {
      response = await this.fetcher(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ client_id, client_secret, ...parameters }),
        signal: AbortSignal.timeout(20_000), redirect: 'error',
      });
    } catch {
      throw new Error('Hevy token request failed. Run npm run login if the authorization or refresh token was consumed.');
    }
    if (!response.ok) throw new Error(`Hevy OAuth returned HTTP ${response.status}. Check the OAuth app credentials or run npm run login again.`);
    const data = await response.json();
    if (typeof data.access_token !== 'string' || !data.access_token
        || typeof data.refresh_token !== 'string' || !data.refresh_token
        || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
      throw new Error('Hevy returned an invalid token response. Run npm run login again.');
    }
    const tokens = {
      ...previous, ...data,
      client_id,
      expires_at: Date.now() + data.expires_in * 1000,
    };
    // Persist the rotated refresh token before returning the new access token.
    await this.store.write('tokens', tokens);
    return tokens;
  }

  async accessToken(rejectedToken) {
    return this.store.locked('oauth', async () => {
      const { client_id } = await this.credentials();
      const tokens = await this.store.read('tokens');
      if (!tokens || tokens.client_id !== client_id) throw new Error('Hevy is not connected to this OAuth app. Run npm run login.');
      if (tokens.expires_at > Date.now() + 60_000 && tokens.access_token !== rejectedToken) return tokens.access_token;
      return (await this.exchange({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }, tokens)).access_token;
    });
  }

  async login(onReady) {
    return this.store.locked('oauth', async () => {
      const credentials = await this.credentials();
      const redirect = validateRedirect(credentials.redirect_uri);
      const state = randomBytes(32).toString('hex');
      const authorization = new URL(AUTHORIZE_URL);
      authorization.search = new URLSearchParams({
        client_id: credentials.client_id, redirect_uri: credentials.redirect_uri, state,
      }).toString();

      const code = await receiveCode(redirect, state, () => onReady(authorization.href));
      return this.exchange({ grant_type: 'authorization_code', code });
    });
  }
}

export async function receiveCode(redirect, expectedState, onReady, timeoutMs = 5 * 60_000) {
  let timer;
  let settled = false;
  let finish;
  const result = new Promise((resolve, reject) => {
    finish = (error, code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(code);
    };
  });
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const url = new URL(request.url, redirect.origin);
    if (request.method !== 'GET' || url.pathname !== redirect.pathname) {
      response.writeHead(404).end('Not found.'); return;
    }
    const state = url.searchParams.get('state') || '';
    if (Buffer.byteLength(state) !== Buffer.byteLength(expectedState)
        || !timingSafeEqual(Buffer.from(state), Buffer.from(expectedState))) {
      response.writeHead(400).end('Invalid OAuth state. Return to the original authorization link.'); return;
    }
    if (url.searchParams.has('error')) {
      response.writeHead(400).end('Hevy authorization was declined.');
      finish(new Error('Hevy authorization was declined.')); return;
    }
    const code = url.searchParams.get('code');
    if (!code) { response.writeHead(400).end('Missing authorization code.'); return; }
    response.end('Authorization received. Check the terminal for the connection result. You can close this tab.');
    finish(null, code);
  });
  server.on('error', () => finish(new Error(`Cannot listen on ${redirect.origin}. Check that the callback port is available.`)));
  timer = setTimeout(() => finish(new Error('Hevy authorization timed out. Run npm run login again.')), timeoutMs);
  server.listen(Number(redirect.port || 80), redirect.hostname, () => {
    Promise.resolve().then(onReady).catch(error => finish(error));
  });
  try { return await result; }
  finally { server.close(); server.closeAllConnections(); }
}
