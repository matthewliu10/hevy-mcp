import { z } from 'zod';
import { Store } from './storage.js';
import { HevyClient } from './client.js';
import { operationSchema, revision, unwrapRoutine, updateRoutine } from './routines.js';

const page = z.number().int().min(1).default(1);
const pageSize = z.number().int().min(1).max(10).default(10);
const detail = z.enum(['summary', 'full']).default('summary');
const id = z.string().min(1).max(200);
const date = z.iso.datetime({ offset: true });
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

export function summarizeWorkout(workout) {
  const duration = (Date.parse(workout.end_time) - Date.parse(workout.start_time)) / 1000;
  return {
    id: workout.id, title: workout.title, routine_id: workout.routine_id,
    start_time: workout.start_time, end_time: workout.end_time,
    duration_seconds: Number.isFinite(duration) ? duration : null,
    exercises: workout.exercises.map(exercise => ({
      index: exercise.index, title: exercise.title,
      exercise_template_id: exercise.exercise_template_id, set_count: exercise.sets.length,
    })),
  };
}

export function createTools(client = new HevyClient(), store = new Store()) {
  let exerciseCache;
  let loadingExercises;
  async function exercises() {
    if (exerciseCache && exerciseCache.expires > Date.now()) return exerciseCache.items;
    if (!loadingExercises) {
      loadingExercises = (async () => {
        const items = [];
        let pageNumber = 1;
        let pageCount = 1;
        do {
          const data = await client.request('exercise_templates', { query: { page: pageNumber, pageSize: 100 } });
          if (!Array.isArray(data.exercise_templates) || !Number.isInteger(data.page_count) || data.page_count < 0) {
            throw new Error('Hevy returned an unexpected exercise catalog response.');
          }
          items.push(...data.exercise_templates);
          pageCount = data.page_count;
          if (pageCount > 100) throw new Error('Exercise catalog exceeds the supported 10,000 entries.');
          pageNumber++;
        } while (pageNumber <= pageCount);
        exerciseCache = { items, expires: Date.now() + 15 * 60_000 };
        return items;
      })().finally(() => { loadingExercises = null; });
    }
    return loadingExercises;
  }
  return [
    {
      name: 'list_workouts',
      description: 'Read completed Hevy workouts, one API page at a time (max 10). Summary includes IDs and exercise names; full includes all sets and notes. No server-side date filter. Use page_count to determine coverage; do not assume one page is all history. Weights are kg, distances meters, durations seconds.',
      schema: z.object({ page, page_size: pageSize, detail }),
      annotations: readOnly,
      run: async args => {
        const data = await client.request('workouts', { query: { page: args.page, pageSize: args.page_size } });
        return { ...data, workouts: args.detail === 'full' ? data.workouts : data.workouts.map(summarizeWorkout) };
      },
    },
    {
      name: 'get_workout', description: 'Read one completed workout with every exercise, set, and note. Obtain workout_id from list_workouts or get_exercise_history. Weights kg, distances meters, durations seconds.',
      schema: z.object({ workout_id: id }), annotations: readOnly,
      run: args => client.request(`workouts/${encodeURIComponent(args.workout_id)}`),
    },
    {
      name: 'get_exercise_history', description: 'Read logged sets for one exercise template, optionally bounded by ISO 8601 start/end dates. Returns per-set entries with workout IDs. Find the exercise_template_id in a workout, routine, or search_exercises. Weights kg.',
      schema: z.object({ exercise_template_id: id, start_date: date.optional(), end_date: date.optional() }),
      annotations: readOnly,
      run: args => {
        if (args.start_date && args.end_date && Date.parse(args.start_date) > Date.parse(args.end_date)) throw new Error('start_date must not exceed end_date.');
        return client.request(`exercise_history/${encodeURIComponent(args.exercise_template_id)}`, { query: { start_date: args.start_date, end_date: args.end_date } });
      },
    },
    {
      name: 'list_routines', description: 'Read saved routines, max 10 per page. Summary returns ID, title, folder, timestamp, revision, and exercise names. Full includes all sets, rep ranges, rest timers and notes.',
      schema: z.object({ page, page_size: pageSize, detail }), annotations: readOnly,
      run: async args => {
        const data = await client.request('routines', { query: { page: args.page, pageSize: args.page_size } });
        return { ...data, routines: data.routines.map(routine => args.detail === 'full'
          ? { ...routine, revision: revision(routine) }
          : { id: routine.id, title: routine.title, folder_id: routine.folder_id, updated_at: routine.updated_at,
            revision: revision(routine), exercises: routine.exercises.map(exercise => ({ index: exercise.index, title: exercise.title, exercise_template_id: exercise.exercise_template_id, set_count: exercise.sets.length })) }) };
      },
    },
    {
      name: 'get_routine', description: 'Read a saved routine in full and its revision. Read this before editing. Exercise and set indices are zero-based; revision is required by update_routine.',
      schema: z.object({ routine_id: id }), annotations: readOnly,
      run: async args => {
        const routine = unwrapRoutine(await client.request(`routines/${encodeURIComponent(args.routine_id)}`));
        return { routine, revision: revision(routine) };
      },
    },
    {
      name: 'search_exercises', description: 'Search all available Hevy exercise templates by case-insensitive name words. Returns exact template IDs for adding/replacing routine exercises. Catalog cached in memory for 15 minutes; no exercise creation.',
      schema: z.object({ query: z.string().trim().min(1), limit: z.number().int().min(1).max(100).default(20) }),
      annotations: readOnly,
      run: async args => {
        const words = args.query.toLowerCase().split(/\s+/);
        const matches = (await exercises()).filter(exercise => words.every(word => exercise.title.toLowerCase().includes(word)));
        return { total_matches: matches.length, truncated: matches.length > args.limit, exercises: matches.slice(0, args.limit) };
      },
    },
    {
      name: 'update_routine',
      description: 'Edit an existing saved routine, preserving other documented writable fields. Requires revision from get_routine. Operations run in order, with zero-based indices referring to the result of earlier operations. Each target checks its exercise template ID. update_exercise can replace sets or change an exercise template. Set null explicitly to clear a value; when switching reps/rep_range clear the other. dry_run=true previews without writing. Uses Hevy PUT; do not retry an uncertain write before rereading. No workout edits.',
      schema: z.object({
        routine_id: id,
        expected_revision: z.string().regex(/^[a-f0-9]{64}$/),
        title: z.string().trim().min(1).optional(),
        folder_id: z.number().int().nonnegative().nullable().optional(),
        operations: z.array(operationSchema).max(100).default([]),
        dry_run: z.boolean().default(false),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
      run: args => updateRoutine(client, store, args),
    },
  ];
}
