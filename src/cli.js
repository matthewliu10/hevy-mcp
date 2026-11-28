import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { spawn } from 'node:child_process';
import { Auth, DEFAULT_REDIRECT, validateRedirect } from './auth.js';
import { Store } from './storage.js';
import { HevyClient } from './client.js';

async function prompt(label, hidden = false) {
  if (!process.stdin.isTTY) throw new Error('Run setup in an interactive terminal, or set HEVY_CLIENT_ID and HEVY_CLIENT_SECRET locally.');
  process.stdout.write(label);
  const silent = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  silent.isTTY = true;
  const input = createInterface({ input: process.stdin, output: hidden ? silent : process.stdout, terminal: true });
  try { return (await input.question('')).trim(); }
  finally { input.close(); if (hidden) process.stdout.write('\n'); }
}

async function main() {
  const store = new Store();
  const auth = new Auth(store);
  switch (process.argv[2]) {
    case 'setup': {
      const client_id = await prompt('Hevy client ID: ');
      const client_secret = await prompt('Hevy client secret (hidden): ', true);
      const redirect_uri = (await prompt(`Redirect URI [${DEFAULT_REDIRECT}]: `)) || DEFAULT_REDIRECT;
      if (!client_id || !client_secret) throw new Error('Client ID and secret must not be empty.');
      validateRedirect(redirect_uri);
      await store.locked('oauth', () => store.write('credentials', { client_id, client_secret, redirect_uri }));
      console.log(`Credentials saved privately in ${store.directory}. Run npm run login next.`);
      break;
    }
    case 'login': {
      const tokens = await auth.login(url => {
        console.log(`Authorize Hevy MCP in your browser:\n${url}\nWaiting up to five minutes for authorization…`);
        if (process.platform === 'darwin') {
          const browser = spawn('open', [url], { stdio: 'ignore' });
          browser.on('error', () => {});
        }
      });
      console.log(`Connected${tokens.username ? ` as ${tokens.username}` : ''}. Tokens saved privately.`);
      break;
    }
    case 'status': {
      await auth.credentials();
      if (!(await store.read('tokens'))) { console.log('OAuth app configured. Not connected yet; run npm run login.'); break; }
      const result = await new HevyClient(auth).request('workouts/count');
      console.log(`Connected to Hevy. Completed workouts: ${result.workout_count}.`);
      break;
    }
    default: throw new Error('Usage: node src/cli.js setup|login|status');
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
