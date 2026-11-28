# Hevy MCP

Let Codex read your completed Hevy workouts and edit your saved routines.

## Setup

Give Codex this repo and ask: **“Install this MCP server and connect it to my Hevy account.”**

You’ll need to:

1. Create an [Hevy OAuth app](https://developers.hevy.com/apps).
   - Redirect URL: `http://localhost:8765/callback`
   - Scopes: `read-workout`, `modify-routine`, `read-exercise`
2. Enter your client ID and secret when prompted locally.
3. Approve the connection on Hevy’s website.

That’s it. Codex starts the server automatically; login stays saved.

## Try it

- “Show my latest workout.”
- “How has my bench press progressed?”
- “Change my Upper B routine to three sets of eight.”

## For Codex

Requires Node.js 22+. Run `npm ci --ignore-scripts`, then `npm run setup`, `npm run login`, and `npm run status`. Register `src/server.js` with `codex mcp add hevy -- <absolute-node-path> <absolute-server-path>`.

Credentials and tokens stay in `~/.config/hevy-mcp/`. Never commit them. [Tool API](docs/API.md).
