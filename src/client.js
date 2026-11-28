import { Auth } from './auth.js';

export class HevyClient {
  constructor(auth = new Auth(), fetcher = fetch) { this.auth = auth; this.fetcher = fetcher; }

  async request(path, { method = 'GET', query = {}, body } = {}) {
    const creatingExercise = method === 'POST' && path === 'exercise_templates';
    const creatingRoutine = method === 'POST' && path === 'routines';
    const uncertainWrite = creatingExercise
      ? 'The exercise may have been created; search exercises before retrying.'
      : creatingRoutine
      ? 'The routine may have been created. List routines before retrying.'
      : 'The edit may have succeeded; read the routine before retrying.';
    const url = new URL(`https://api.hevyapp.com/v1/${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    let token = await this.auth.accessToken();
    for (let attempt = 0; attempt < 2; attempt++) {
      let response;
      try {
        response = await this.fetcher(url, {
          method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/json',
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(20_000), redirect: 'error',
        });
      } catch {
        throw new Error(method === 'GET' ? 'Unable to reach Hevy. Try again later.'
          : `Hevy did not return a response. ${uncertainWrite}`);
      }
      if (response.status === 401 && attempt === 0) {
        token = await this.auth.accessToken(token); continue;
      }
      if (response.status === 429) throw new Error('Hevy rate limit reached. Wait up to five minutes before retrying; Hevy provides no Retry-After header.');
      if (response.status === 403) throw new Error(creatingExercise
        ? 'Hevy denied custom exercise creation. Check the modify-exercise OAuth scope and reconnect if needed. Free accounts are limited to seven custom exercises.'
        : creatingRoutine
        ? 'Hevy denied routine creation. Check the modify-routine OAuth scope. Free accounts are limited to four routines outside programs.'
        : 'Hevy denied access. Check that the OAuth app has read-workout, modify-routine, and read-exercise (or modify-exercise) scopes, then reconnect if needed.');
      if (response.status === 404) throw new Error('Hevy could not find that item on the connected account.');
      if (!response.ok) throw new Error(`Hevy returned HTTP ${response.status}.${method !== 'GET' ? ` ${uncertainWrite}` : ''}`);
      try { return await response.json(); }
      catch {
        throw new Error(`Hevy returned an unreadable response.${method !== 'GET' ? ` ${uncertainWrite}` : ''}`);
      }
    }
  }
}
