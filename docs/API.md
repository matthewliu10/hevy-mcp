# MCP API


| Tool | Inputs |
| --- | --- |
| `list_workouts` | `page=1`, `page_size=10`, `detail="summary"` or `"full"` |
| `get_workout` | `workout_id` |
| `get_exercise_history` | `exercise_template_id`, optional `start_date`, `end_date` (ISO 8601) |
| `list_routines` | `page=1`, `page_size=10`, `detail="summary"` or `"full"` |
| `get_routine` | `routine_id`; returns the routine and revision |
| `search_exercises` | `query`, `limit=20` |
| `update_routine` | `routine_id`, `expected_revision`, optional `title`, `folder_id`, `operations`, `dry_run=false` |

Routine operations: `update_exercise`, `insert_exercise`, `remove_exercise`, `move_exercise`, `update_set`, `insert_set`, `remove_set`. Targeted operations use zero-based `exercise_index` and `expected_exercise_template_id`; set edits also use `set_index` and `changes`. Insertions use `at_index`. Operations run sequentially.

Weights are kg, distances meters, durations seconds. Omitted edit fields are preserved; `null` clears nullable fields. Workout/routine pages max out at 10. Stale revisions are rejected, but edits in the Hevy app can still race with a save. Completed workouts are read-only.

Run `npm test` for the mocked API and MCP integration tests. See [Hevy API reference](https://developers.hevy.com/docs) and [OAuth docs](https://developers.hevy.com/authentication).
