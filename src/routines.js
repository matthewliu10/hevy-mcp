import { createHash } from 'node:crypto';
import { z } from 'zod';

const nullableNumber = z.number().finite().nonnegative().nullable();
const nullableInteger = z.number().int().nonnegative().nullable();
export const setSchema = z.object({
  type: z.enum(['warmup', 'normal', 'failure', 'dropset']),
  weight_kg: z.number().finite().nullable().optional(),
  reps: nullableInteger.optional(),
  rep_range: z.object({ start: nullableNumber, end: nullableNumber }).nullable().optional(),
  distance_meters: nullableInteger.optional(),
  duration_seconds: nullableInteger.optional(),
  custom_metric: nullableNumber.optional(),
}).strict();

export const exerciseSchema = z.object({
  exercise_template_id: z.string().min(1),
  superset_id: nullableInteger.optional(),
  rest_seconds: nullableInteger.optional(),
  notes: z.string().nullable().optional(),
  sets: z.array(setSchema),
}).strict();

const createSetSchema = setSchema.extend({
  rep_range: z.object({
    start: z.number().finite().nonnegative(),
    end: z.number().finite().nonnegative(),
  }).strict().nullable().optional(),
});

export const createRoutineSchema = z.object({
  title: z.string().trim().min(1),
  folder_id: nullableInteger.default(null),
  notes: z.string().optional(),
  exercises: z.array(exerciseSchema.extend({ sets: z.array(createSetSchema) })),
  dry_run: z.boolean().default(false),
}).strict();

const index = z.number().int().nonnegative();
const target = {
  exercise_index: index,
  expected_exercise_template_id: z.string().min(1).describe('ID at exercise_index from get_routine; prevents editing a different exercise.'),
};
export const operationSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('update_exercise'), ...target, changes: exerciseSchema.partial() }).strict(),
  z.object({ op: z.literal('insert_exercise'), at_index: index, exercise: exerciseSchema }).strict(),
  z.object({ op: z.literal('remove_exercise'), ...target }).strict(),
  z.object({ op: z.literal('move_exercise'), ...target, to_index: index }).strict(),
  z.object({ op: z.literal('update_set'), ...target, set_index: index, changes: setSchema.partial() }).strict(),
  z.object({ op: z.literal('insert_set'), ...target, at_index: index, set: setSchema }).strict(),
  z.object({ op: z.literal('remove_set'), ...target, set_index: index }).strict(),
]);

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
export function revision(routine) {
  return createHash('sha256').update(JSON.stringify(canonical(routine))).digest('hex');
}

export function unwrapRoutine(response) {
  const routine = response.routine;
  if (!routine || Array.isArray(routine) || !Array.isArray(routine.exercises)) throw new Error('Hevy returned an unexpected routine response.');
  return routine;
}

function select(source, keys) {
  return Object.fromEntries(keys.filter(key => source[key] !== undefined).map(key => [key, source[key]]));
}

export function writableRoutine(routine) {
  const output = select(routine, ['title', 'folder_id', 'notes']);
  output.exercises = routine.exercises.map(exercise => ({
    ...select(exercise, Object.keys(exerciseSchema.shape).filter(key => key !== 'sets')),
    sets: exercise.sets.map(set => select(set, Object.keys(setSchema.shape))),
  }));
  return output;
}

function checkIndex(value, length, insertion = false) {
  if (value < 0 || value > length || (!insertion && value === length)) throw new Error(`Index ${value} is out of range.`);
}

export function applyChanges(routine, changes) {
  const result = structuredClone(writableRoutine(routine));
  if (changes.title !== undefined) result.title = changes.title;
  if (changes.folder_id !== undefined) result.folder_id = changes.folder_id;
  for (const input of changes.operations || []) {
    const operation = operationSchema.parse(input);
    if (operation.op === 'insert_exercise') {
      checkIndex(operation.at_index, result.exercises.length, true);
      result.exercises.splice(operation.at_index, 0, operation.exercise);
      continue;
    }
    checkIndex(operation.exercise_index, result.exercises.length);
    const exercise = result.exercises[operation.exercise_index];
    if (exercise.exercise_template_id !== operation.expected_exercise_template_id) {
      throw new Error('Exercise identity changed. Read the routine again and use the current indices.');
    }
    switch (operation.op) {
      case 'update_exercise': Object.assign(exercise, operation.changes); break;
      case 'remove_exercise': result.exercises.splice(operation.exercise_index, 1); break;
      case 'move_exercise':
        checkIndex(operation.to_index, result.exercises.length);
        result.exercises.splice(operation.exercise_index, 1);
        result.exercises.splice(operation.to_index, 0, exercise);
        break;
      case 'update_set':
        checkIndex(operation.set_index, exercise.sets.length);
        Object.assign(exercise.sets[operation.set_index], operation.changes);
        break;
      case 'insert_set':
        checkIndex(operation.at_index, exercise.sets.length, true);
        exercise.sets.splice(operation.at_index, 0, operation.set);
        break;
      case 'remove_set':
        checkIndex(operation.set_index, exercise.sets.length);
        exercise.sets.splice(operation.set_index, 1);
        break;
    }
  }
  validateExercises(result.exercises);
  return result;
}

// Validate both new routines and edits, including fields copied from the API.
function validateExercises(exercises) {
  for (const exercise of exercises) {
    exerciseSchema.parse(exercise);
    for (const set of exercise.sets) {
      const range = set.rep_range;
      if (range?.start != null && range?.end != null && range.start > range.end) throw new Error('Rep range start must not exceed its end.');
      if (range && (range.start != null || range.end != null) && set.reps != null) {
        throw new Error('Set either reps or rep_range; clear the other with null.');
      }
    }
  }
}

export async function createRoutine(client, input) {
  const { dry_run, ...routine } = createRoutineSchema.parse(input);
  validateExercises(routine.exercises);
  if (dry_run) return { saved: false, proposed: routine };
  const response = await client.request('routines', { method: 'POST', body: { routine } });
  let saved;
  try { saved = unwrapRoutine(response); }
  catch { throw new Error('Hevy returned an unexpected creation response. The routine may have been created. List routines before retrying.'); }
  return { saved: true, routine: saved, revision: revision(saved) };
}

export async function updateRoutine(client, store, input) {
  return store.locked('routines', async () => {
    const path = `routines/${encodeURIComponent(input.routine_id)}`;
    const before = unwrapRoutine(await client.request(path));
    if (revision(before) !== input.expected_revision) throw new Error('Routine changed since it was read. Call get_routine again before editing.');
    const after = applyChanges(before, input);
    const changed = JSON.stringify(canonical(writableRoutine(before))) !== JSON.stringify(canonical(after));
    if (input.dry_run || !changed) return { changed, saved: false, revision: revision(before), before, proposed: after };
    const saved = unwrapRoutine(await client.request(path, { method: 'PUT', body: { routine: after } }));
    return { changed: true, saved: true, revision: revision(saved), routine: saved };
  });
}
