# MCP API


| Tool | Inputs |
| --- | --- |
| `list_workouts` | `page=1`, `page_size=10`, `detail="summary"` or `"full"` |
| `get_workout` | `workout_id` |
| `get_exercise_history` | `exercise_template_id`, optional `start_date`, `end_date` (ISO 8601) |
| `list_routines` | `page=1`, `page_size=10`, `detail="summary"` or `"full"` |
| `get_routine` | `routine_id`; returns the routine and revision |
| `search_exercises` | `query`, `limit=20` |
| `create_custom_exercise` | `title`, `exercise_type`, `equipment_category`, `muscle_group`, optional `other_muscles=[]` |
| `update_routine` | `routine_id`, `expected_revision`, optional `title`, `folder_id`, `operations`, `dry_run=false` |

Routine operations: `update_exercise`, `insert_exercise`, `remove_exercise`, `move_exercise`, `update_set`, `insert_set`, `remove_set`. Targeted operations use zero-based `exercise_index` and `expected_exercise_template_id`; set edits also use `set_index` and `changes`. Insertions use `at_index`. Operations run sequentially.

`create_custom_exercise` calls `POST /v1/exercise_templates` and returns the new exercise ID. It requires `modify-exercise`, which includes exercise reads. Existing OAuth connections need that scope enabled and a new login. Creation clears the exercise search cache. Search before creating and after an uncertain response, since repeating the request can create duplicates. The documented API cannot edit or delete custom exercises. Free accounts can have up to seven custom exercises.

Exercise types: `weight_reps`, `reps_only`, `bodyweight_reps`, `bodyweight_assisted_reps`, `duration`, `weight_duration`, `distance_duration`, `short_distance_weight`.

Equipment: `none`, `barbell`, `dumbbell`, `kettlebell`, `machine`, `plate`, `resistance_band`, `suspension`, `other`.

Muscle groups: `abdominals`, `shoulders`, `biceps`, `triceps`, `forearms`, `quadriceps`, `hamstrings`, `calves`, `glutes`, `abductors`, `adductors`, `lats`, `upper_back`, `traps`, `lower_back`, `chest`, `cardio`, `neck`, `full_body`, `other`. `other_muscles` uses the same values.

Weights are kg, distances meters, durations seconds. Omitted edit fields are preserved; `null` clears nullable fields. Workout/routine pages max out at 10. Stale revisions are rejected, but edits in the Hevy app can still race with a save. Completed workouts are read-only.

Run `npm test` for the mocked API and MCP integration tests. See [Hevy API reference](https://developers.hevy.com/docs) and [OAuth docs](https://developers.hevy.com/authentication).
