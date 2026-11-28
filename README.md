# Hevy MCP

Local stdio MCP server for reading completed Hevy workouts and editing saved routines. Node.js 22+.

## Setup

1. Create an [Hevy OAuth app](https://developers.hevy.com/apps) with callback `http://localhost:8765/callback` and scopes `read-workout`, `modify-routine`, `read-exercise`.
2. Install and connect:

```sh
npm ci --ignore-scripts
npm run setup
npm run login
npm run status
```

`setup` prompts for your client ID and secret (hidden). Alternatively, copy `credentials.example.json` to `~/.config/hevy-mcp/credentials.json` and fill in the empty values. Login prints an authorization link and opens it on macOS.

Credentials and tokens stay in `~/.config/hevy-mcp/`, outside the repo. Tokens refresh automatically. Override the directory with `HEVY_CONFIG_DIR`. Never commit populated credentials or tokens.

Register in Codex using absolute paths:

```sh
codex mcp add hevy -- /absolute/path/to/node /absolute/path/to/hevy-mcp/src/server.js
```

Other MCP clients use the same Node command and server path as arguments. `npm start` runs the stdio server directly.

## Usage

Ask your assistant to show recent workouts, review exercise progress, list routines, or change a routine's sets/reps/weight. Before editing, read `get_routine` and pass its revision to `update_routine`; use `dry_run: true` to preview.

## MCP API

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
