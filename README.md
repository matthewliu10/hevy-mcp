# Hevy MCP

Read completed Hevy workouts, create and edit saved routines, and create custom exercises through Codex.

## For the user

1. Give Codex this repo and say **“Set up Hevy MCP for me. Follow the README.”** Codex handles installation and opens a credentials file for you.
2. Create an [Hevy OAuth app](https://developers.hevy.com/apps) using these settings:

   | Setting | Value |
   | --- | --- |
   | Name | Any name, e.g. `My Hevy MCP` |
   | Redirect URL | `http://localhost:8765/callback` |
   | Scopes | `read-workout`, `modify-routine`, `modify-exercise` (includes exercise reads) |

3. In the file Codex opened, fill in `client_id` and `client_secret`. Leave `redirect_uri` unchanged, save, and tell Codex **“Saved, continue.”** Don’t paste the secret into chat.
4. Approve access on the Hevy page Codex opens. Codex finishes setup and checks the connection.

No terminal commands needed from you. Future sessions reuse the saved login.

## For Codex

Execute these steps for the user:

1. Clone this repo if needed. Check for Node.js 22+ and run `npm ci --ignore-scripts` in the repo.
2. Create `~/.config/hevy-mcp/` with mode `0700`. Copy `credentials.example.json` to `~/.config/hevy-mcp/credentials.json` with mode `0600`, preserving any existing credentials. Open it in the user’s editor.
3. Tell the user the file is ready and point them to **For the user** above. **Wait for them to confirm they saved it.** Do not run the interactive `npm run setup`, request secrets in chat, or print credential/token values.
4. After their confirmation, run `npm run login`. Keep the process running while they approve access in their browser; on platforms where the browser doesn’t open automatically, open the authorization URL printed by the command. Wait for the terminal to confirm connection.
5. Run `npm run status` to verify access. Register the server using absolute paths:

   ```sh
   codex mcp add hevy -- <absolute-node-path> <absolute-path-to-repo>/src/server.js
   ```

6. Verify the registration with `codex mcp get hevy` and tell the user setup is complete. Codex manages starting the server; tokens refresh automatically.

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
| `create_custom_exercise` | `title`, `exercise_type`, `equipment_category`, `muscle_group`, optional `other_muscles` |
| `create_routine` | `title`, `exercises`, optional `folder_id`, `notes`, `dry_run=false` |
| `update_routine` | `routine_id`, `expected_revision`, optional `title`, `folder_id`, `operations`, `dry_run=false` |

Read a routine before editing and pass its revision to `update_routine`. Use `dry_run: true` to preview. Weights are kg; indices are zero-based. [Detailed API notes](docs/API.md).

Existing OAuth apps need `modify-exercise` and a new login to use custom exercise creation. Search before creating to avoid duplicates. Hevy's documented API cannot edit or delete custom exercises.
