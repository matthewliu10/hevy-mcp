import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/storage.js';
import { Auth, validateRedirect, receiveCode } from '../src/auth.js';
import { HevyClient } from '../src/client.js';
import { applyChanges, revision, updateRoutine, writableRoutine } from '../src/routines.js';
import { createTools } from '../src/tools.js';
import { createServer } from '../src/server.js';
import { createServer as createHttpServer } from 'node:http';

const fixture = () => ({
  id: 'routine-1', title: 'Upper', folder_id: 3, updated_at: '2026-11-27T10:00:00Z',
  exercises: [{ index: 0, title: 'Bench Press', exercise_template_id: 'BENCH', notes: 'Pause', rest_seconds: 120, superset_id: null,
    sets: [{ index: 0, type: 'warmup', weight_kg: 20, reps: 10, rep_range: null, duration_seconds: null, distance_meters: null, custom_metric: null },
      { index: 1, type: 'normal', weight_kg: 80, reps: null, rep_range: { start: 8, end: 12 }, duration_seconds: null, distance_meters: null, custom_metric: null }] },
  { index: 1, title: 'Row', exercise_template_id: 'ROW', notes: null, rest_seconds: 90, superset_id: null,
    sets: [{ index: 0, type: 'normal', weight_kg: 40, reps: 10, rep_range: null }] }],
});

async function temporaryStore(t) {
  const directory = await mkdtemp(join(tmpdir(), 'hevy-mcp-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return new Store(directory);
}

test('targeted routine edit preserves warmups, ranges, rest timers, notes and other exercises', () => {
  const original = fixture();
  const changed = applyChanges(original, { operations: [{ op: 'update_set', exercise_index: 0, expected_exercise_template_id: 'BENCH', set_index: 1, changes: { weight_kg: 82.5 } }] });
  assert.equal(changed.exercises[0].sets[1].weight_kg, 82.5);
  assert.deepEqual(changed.exercises[0].sets[1].rep_range, { start: 8, end: 12 });
  assert.equal(changed.exercises[0].sets[0].type, 'warmup');
  assert.equal(changed.exercises[0].notes, 'Pause');
  assert.equal(changed.exercises[0].rest_seconds, 120);
  assert.equal(changed.exercises[1].sets[0].weight_kg, 40);
  assert.equal(original.exercises[0].sets[1].weight_kg, 80);
  assert.ok(!('index' in changed.exercises[0]));
  assert.ok(!('title' in changed.exercises[0]));
  assert.ok(!('index' in changed.exercises[0].sets[0]));
});

test('sequential insertion, movement, set removal and identity checks', () => {
  const changed = applyChanges(fixture(), { operations: [
    { op: 'move_exercise', exercise_index: 1, expected_exercise_template_id: 'ROW', to_index: 0 },
    { op: 'insert_set', exercise_index: 0, expected_exercise_template_id: 'ROW', at_index: 1, set: { type: 'normal', reps: 12 } },
    { op: 'remove_set', exercise_index: 0, expected_exercise_template_id: 'ROW', set_index: 0 },
  ] });
  assert.equal(changed.exercises[0].exercise_template_id, 'ROW');
  assert.equal(changed.exercises[0].sets[0].reps, 12);
  assert.throws(() => applyChanges(fixture(), { operations: [{ op: 'remove_exercise', exercise_index: 0, expected_exercise_template_id: 'ROW' }] }), /identity/);
  assert.throws(() => applyChanges(fixture(), { operations: [{ op: 'remove_exercise', exercise_index: 99, expected_exercise_template_id: 'ROW' }] }), /range/);
});

test('stale routine revision and dry run never PUT; successful edit sends preserved payload', async t => {
  const store = await temporaryStore(t);
  const before = fixture();
  const calls = [];
  const client = { request: async (path, options) => {
    calls.push({ path, options });
    return { routine: options?.body ? { ...before, ...options.body.routine } : before };
  } };
  await assert.rejects(updateRoutine(client, store, { routine_id: before.id, expected_revision: 'stale', title: 'New' }), /changed/);
  assert.equal(calls.length, 1);
  const args = { routine_id: before.id, expected_revision: revision(before), title: 'New' };
  const preview = await updateRoutine(client, store, { ...args, dry_run: true });
  assert.equal(preview.saved, false);
  assert.equal(calls.length, 2);
  const result = await updateRoutine(client, store, args);
  assert.equal(result.saved, true);
  assert.equal(calls.length, 4);
  assert.equal(calls.at(-1).options.method, 'PUT');
  assert.equal(calls.at(-1).options.body.routine.exercises.length, 2);
});

test('revision is independent of JSON key order; rep range conflicts require explicit clearing', () => {
  assert.equal(revision({ a: 1, b: 2 }), revision({ b: 2, a: 1 }));
  const operation = { op: 'update_set', exercise_index: 0, expected_exercise_template_id: 'BENCH', set_index: 1, changes: { reps: 10 } };
  assert.throws(() => applyChanges(fixture(), { operations: [operation] }), /clear the other/);
  operation.changes.rep_range = null;
  assert.equal(applyChanges(fixture(), { operations: [operation] }).exercises[0].sets[1].reps, 10);
});

test('concurrent OAuth refresh across instances uses refresh token once, stores rotation and private permissions', async t => {
  const store = await temporaryStore(t);
  await store.write('credentials', { client_id: 'client', client_secret: 'secret' });
  await store.write('tokens', { client_id: 'client', access_token: 'old-access', refresh_token: 'old-refresh', expires_at: 0 });
  let exchanges = 0;
  const fetcher = async (url, options) => {
    exchanges++;
    assert.equal(String(url), 'https://hevy.com/api/token');
    assert.equal(options.body.get('refresh_token'), 'old-refresh');
    return Response.json({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 });
  };
  const first = new Auth(store, fetcher);
  const second = new Auth(new Store(store.directory), fetcher);
  assert.deepEqual(await Promise.all([first.accessToken(), second.accessToken()]), ['new-access', 'new-access']);
  assert.equal(exchanges, 1);
  assert.equal((await store.read('tokens')).refresh_token, 'new-refresh');
  assert.equal((await stat(join(store.directory, 'tokens.json'))).mode & 0o777, 0o600);
  assert.equal((await stat(store.directory)).mode & 0o777, 0o700);
});

test('401 refreshes once; 429 and uncertain writes are never automatically retried', async () => {
  const accessCalls = [];
  const auth = { accessToken: async rejected => { accessCalls.push(rejected); return rejected ? 'new' : 'old'; } };
  let calls = 0;
  const client = new HevyClient(auth, async (_url, options) => {
    calls++;
    if (calls === 1) return new Response('', { status: 401 });
    assert.equal(options.headers.Authorization, 'Bearer new');
    return Response.json({ workouts: [] });
  });
  await client.request('workouts');
  assert.deepEqual(accessCalls, [undefined, 'old']);
  let limited = 0;
  await assert.rejects(new HevyClient(auth, async () => { limited++; return new Response('', { status: 429 }); }).request('workouts'), /rate limit/);
  assert.equal(limited, 1);
  let writes = 0;
  await assert.rejects(new HevyClient(auth, async () => { writes++; throw new Error('sensitive upstream detail'); }).request('routines/id', { method: 'PUT', body: {} }), /may have succeeded/);
  assert.equal(writes, 1);
});

test('exercise search loads all pages, matches name words, and reuses cache', async () => {
  const calls = [];
  const tools = createTools({ request: async (_path, options) => {
    calls.push(options.query.page);
    return { page_count: 2, exercise_templates: options.query.page === 1 ? [{ id: 'a', title: 'Bench Press (Barbell)' }] : [{ id: 'b', title: 'Bench Press (Dumbbell)' }] };
  } });
  const search = tools.find(tool => tool.name === 'search_exercises');
  const result = await search.run({ query: 'bench dumbbell', limit: 20 });
  assert.deepEqual(result.exercises.map(exercise => exercise.id), ['b']);
  await search.run({ query: 'bench', limit: 20 });
  assert.deepEqual(calls, [1, 2]);
});

const customExercise = {
  title: 'Cable Y Raise', exercise_type: 'weight_reps',
  equipment_category: 'machine', muscle_group: 'shoulders',
};

test('custom exercise creation works through MCP and validates inputs before sending', async t => {
  const requests = [];
  const server = createServer(createTools({ request: async (path, options) => {
    requests.push({ path, options });
    return { id: 123 };
  } }));
  const client = new Client({ name: 'creation-test', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  t.after(async () => { await client.close(); await server.close(); });
  const { tools } = await client.listTools();
  const annotations = tools.find(tool => tool.name === 'create_custom_exercise').annotations;
  assert.equal(annotations.readOnlyHint, false);
  assert.equal(annotations.idempotentHint, false);
  const result = await client.callTool({ name: 'create_custom_exercise', arguments: { ...customExercise, title: ' Cable Y Raise ' } });
  assert.deepEqual(result.structuredContent, { id: 123 });
  assert.deepEqual(requests, [{ path: 'exercise_templates', options: {
    method: 'POST', body: { exercise: { ...customExercise, other_muscles: [] } },
  } }]);
  for (const overrides of [{ title: ' ' }, { exercise_type: 'invalid' }, { equipment_category: 'cable' }, { other_muscles: ['invalid'] }]) {
    const invalid = await client.callTool({ name: 'create_custom_exercise', arguments: { ...customExercise, ...overrides } });
    assert.equal(invalid.isError, true);
  }
  assert.equal(requests.length, 1);
});

test('creation refreshes cached search results, including after an uncertain write', async () => {
  const catalog = [{ id: 'existing', title: 'Bench Press' }];
  let reads = 0;
  let uncertain = false;
  const tools = createTools({ request: async (_path, options) => {
    if (options?.method === 'POST') {
      catalog.push({ id: String(catalog.length), title: options.body.exercise.title });
      if (uncertain) throw new Error('The exercise may have been created');
      return { id: catalog.length - 1 };
    }
    reads++;
    return { page_count: 1, exercise_templates: structuredClone(catalog) };
  } });
  const search = tools.find(tool => tool.name === 'search_exercises');
  const create = tools.find(tool => tool.name === 'create_custom_exercise');
  assert.equal((await search.run({ query: 'raise', limit: 20 })).total_matches, 0);
  await create.run(create.schema.parse({ ...customExercise, other_muscles: ['traps'] }));
  assert.equal((await search.run({ query: 'raise', limit: 20 })).total_matches, 1);
  uncertain = true;
  await assert.rejects(create.run(create.schema.parse({ ...customExercise, title: 'Another Raise' })), /may have been created/);
  assert.equal((await search.run({ query: 'raise', limit: 20 })).total_matches, 2);
  assert.equal(reads, 3);
});

test('a catalog read started before creation cannot overwrite the refreshed catalog', async () => {
  let releaseOldRead;
  const oldRead = new Promise(resolve => { releaseOldRead = resolve; });
  let reads = 0;
  const tools = createTools({ request: async (_path, options) => {
    if (options?.method === 'POST') return { id: 123 };
    if (++reads === 1) return oldRead;
    return { page_count: 1, exercise_templates: [{ id: '123', title: customExercise.title }] };
  } });
  const search = tools.find(tool => tool.name === 'search_exercises');
  const create = tools.find(tool => tool.name === 'create_custom_exercise');
  const staleSearch = search.run({ query: 'raise', limit: 20 });
  await create.run(create.schema.parse(customExercise));
  assert.equal((await search.run({ query: 'raise', limit: 20 })).total_matches, 1);
  releaseOldRead({ page_count: 1, exercise_templates: [] });
  await staleSearch;
  assert.equal((await search.run({ query: 'raise', limit: 20 })).total_matches, 1);
  assert.equal(reads, 2);
});

test('custom exercise failures report scope, account limits, and uncertain creation without retries', async () => {
  const auth = { accessToken: async () => 'access' };
  const denied = new HevyClient(auth, async () => new Response('', { status: 403 }));
  await assert.rejects(denied.request('exercise_templates', { method: 'POST', body: {} }), /modify-exercise.*seven/);
  let attempts = 0;
  const failed = new HevyClient(auth, async () => { attempts++; throw new Error('Network failure'); });
  await assert.rejects(failed.request('exercise_templates', { method: 'POST', body: {} }), /may have been created; search exercises/);
  assert.equal(attempts, 1);
});

test('routine creation previews and saves complete exercise data through MCP, rejecting invalid sets', async t => {
  const requests = [];
  const server = createServer(createTools({ request: async (path, options) => {
    requests.push({ path, options });
    return { routine: { id: 'new-routine', ...options.body.routine } };
  } }));
  const client = new Client({ name: 'routine-creation-test', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  t.after(async () => { await client.close(); await server.close(); });
  const { tools } = await client.listTools();
  const annotations = tools.find(tool => tool.name === 'create_routine').annotations;
  assert.equal(annotations.readOnlyHint, false);
  assert.equal(annotations.idempotentHint, false);
  const input = {
    title: ' Upper A ', notes: 'Focus on controlled movement.',
    exercises: writableRoutine(fixture()).exercises,
  };
  input.exercises[0].superset_id = 1;
  input.exercises[1].superset_id = 1;
  const expected = { ...input, title: 'Upper A', folder_id: null };
  const preview = await client.callTool({ name: 'create_routine', arguments: { ...input, dry_run: true } });
  assert.deepEqual(preview.structuredContent, { saved: false, proposed: expected });
  assert.equal(requests.length, 0);
  const result = await client.callTool({ name: 'create_routine', arguments: input });
  const saved = { id: 'new-routine', ...expected };
  assert.deepEqual(result.structuredContent, { saved: true, routine: saved, revision: revision(saved) });
  assert.deepEqual(requests, [{ path: 'routines', options: { method: 'POST', body: { routine: expected } } }]);
  const invalidInputs = [
    { ...input, title: ' ' },
    { ...input, exercises: [{ exercise_template_id: '', sets: [] }] },
    { ...input, exercises: [{ exercise_template_id: 'BENCH', rest_seconds: -1, sets: [] }] },
    { ...input, exercises: [{ exercise_template_id: 'BENCH', sets: [{ type: 'normal', rep_range: { start: 12, end: 8 } }] }] },
    { ...input, exercises: [{ exercise_template_id: 'BENCH', sets: [{ type: 'normal', reps: 10, rep_range: { start: 8, end: 12 } }] }] },
    { ...input, exercises: [{ exercise_template_id: 'BENCH', sets: [{ type: 'normal', rep_range: { start: null, end: 12 } }] }] },
  ];
  for (const invalid of invalidInputs) {
    const response = await client.callTool({ name: 'create_routine', arguments: invalid });
    assert.equal(response.isError, true);
  }
  assert.equal(requests.length, 1);
});

test('routine creation errors distinguish permissions, account limits and uncertain writes without retries', async () => {
  const auth = { accessToken: async () => 'access' };
  const denied = new HevyClient(auth, async () => new Response('', { status: 403 }));
  await assert.rejects(denied.request('routines', { method: 'POST', body: {} }), /modify-routine.*four/);
  for (const fetcher of [
    async () => { throw new Error('Network failure'); },
    async () => new Response('Unavailable', { status: 503 }),
    async () => new Response('Not JSON', { status: 201 }),
  ]) {
    let attempts = 0;
    const client = new HevyClient(auth, async (...args) => { attempts++; return fetcher(...args); });
    await assert.rejects(client.request('routines', { method: 'POST', body: {} }), /routine may have been created\. List routines before retrying/);
    assert.equal(attempts, 1);
  }
  const tool = createTools({ request: async () => ({ routine: null }) }).find(tool => tool.name === 'create_routine');
  await assert.rejects(tool.run({ title: 'Upper A', exercises: [] }), /routine may have been created\. List routines before retrying/);
});

test('MCP client discovers nine tools and exercises summary/full data and error handling', async t => {
  const workout = { ...fixture(), start_time: '2026-11-27T10:00:00Z', end_time: '2026-11-27T11:00:00Z', routine_id: 'routine-1' };
  const requests = [];
  const tools = createTools({ request: async (path, options) => {
    requests.push({ path, options });
    if (path === 'workouts') return { page: 1, page_count: 3, workouts: [workout] };
    throw new Error('Deliberate test error');
  } });
  const server = createServer(tools);
  const client = new Client({ name: 'test', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  t.after(async () => { await client.close(); await server.close(); });
  const list = await client.listTools();
  assert.equal(list.tools.length, 9);
  assert.equal(list.tools.find(tool => tool.name === 'update_routine').annotations.readOnlyHint, false);
  const summary = await client.callTool({ name: 'list_workouts', arguments: {} });
  assert.equal(summary.structuredContent.page_count, 3);
  assert.equal(summary.structuredContent.workouts[0].duration_seconds, 3600);
  assert.equal(summary.structuredContent.workouts[0].exercises[0].sets, undefined);
  assert.deepEqual(requests[0].options.query, { page: 1, pageSize: 10 });
  const full = await client.callTool({ name: 'list_workouts', arguments: { detail: 'full' } });
  assert.equal(full.structuredContent.workouts[0].exercises[0].sets[1].weight_kg, 80);
  const error = await client.callTool({ name: 'get_workout', arguments: { workout_id: 'missing' } });
  assert.equal(error.isError, true);
  const invalid = await client.callTool({ name: 'list_workouts', arguments: { page_size: 11 } });
  assert.equal(invalid.isError, true);
});

test('real stdio MCP process starts and lists tools without credentials or stdout noise', async t => {
  const client = new Client({ name: 'stdio-test', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../src/server.js', import.meta.url))], stderr: 'pipe' });
  await client.connect(transport);
  t.after(() => client.close());
  assert.equal((await client.listTools()).tools.length, 9);
});

test('OAuth callback rejects incorrect state and accepts a matching callback', async () => {
  const placeholder = createHttpServer();
  await new Promise(resolve => placeholder.listen(0, '127.0.0.1', resolve));
  const port = placeholder.address().port;
  await new Promise(resolve => placeholder.close(resolve));
  const redirect = new URL(`http://127.0.0.1:${port}/callback`);
  const code = await receiveCode(redirect, 'random-state', async () => {
    assert.equal((await fetch(`${redirect}?state=wrong&code=bad`)).status, 400);
    assert.equal((await fetch(`${redirect}?state=random-state&code=good`)).status, 200);
  }, 5000);
  assert.equal(code, 'good');
  assert.throws(() => validateRedirect('https://example.com/callback'), /localhost/);
  assert.throws(() => validateRedirect('http://localhost:8765/callback?secret=x'), /query/);
});
