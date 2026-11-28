# Hevy MCP

Let Codex read your completed Hevy workouts and edit your saved routines. Requires Node.js 22+.

## Setup

1. Give Codex this repo and ask it to install the server, copy `credentials.example.json` to `~/.config/hevy-mcp/credentials.json`, and open that file in your editor.
2. Create an [Hevy OAuth app](https://developers.hevy.com/apps) with redirect URL `http://localhost:8765/callback` and scopes `read-workout`, `modify-routine`, `read-exercise`.
3. Paste the app’s client ID and secret into the empty values in `credentials.json`, then save. Leave the redirect URL unchanged. You edit this file yourself; don’t paste the secret into chat.
4. Tell Codex you’ve saved it. Codex runs login; approve access on the Hevy page that opens. Codex then verifies the connection and registers the server.

After setup, Codex starts the server automatically and reuses the saved login.

## For Codex

Run `npm ci --ignore-scripts`. Create the credentials directory with mode `0700` and copy the empty template with file mode `0600`; preserve any existing credentials. Open the file in the user’s editor and wait for them to save it. Do not run the interactive `npm run setup` on their behalf or print credentials or tokens.

Once saved, run `npm run login` and `npm run status`, then register:

```sh
codex mcp add hevy -- <absolute-node-path> <absolute-path-to-repo>/src/server.js
```

Credentials and tokens stay in `~/.config/hevy-mcp/`, outside the repo. Never commit them.

## API reference

| Tool | Inputs |
| --- | --- |
| `list_workouts` | `page=1`, `page_size=10`, `detail="summary"` or `"full"` |
| `get_workout` | `workout_id` |
| `get_exercise_history` | `exercise_template_id`, optional `start_date`, `end_date` (ISO 8601) |
| `list_routines` | `page=1`, `page_size=10`, `detail="summary"` or `"full"` |
| `get_routine` | `routine_id`; returns the routine and revision |
| `search_exercises` | `query`, `limit=20` |
| `update_routine` | `routine_id`, `expected_revision`, optional `title`, `folder_id`, `operations`, `dry_run=false` |

Read a routine before editing and pass its revision to `update_routine`. Use `dry_run: true` to preview. Weights are kg; indices are zero-based. [Detailed API notes](docs/API.md).
