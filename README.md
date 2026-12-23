# Jinx Desk

A small Discord toolbox for polls, useful timestamps, saved links and project updates. Built with [Buape Carbon](https://carbon.buape.com/carbon) and hosted on [Cloudflare Workers](https://developers.cloudflare.com/workers/), with SQLite-backed [Durable Objects](https://developers.cloudflare.com/durable-objects/) for persistent state.

Slash commands and buttons, without an always-on server or a conversational AI service.

## What it does

- **Button polls:** create a poll, change your vote, check results and close voting. Polls survive runtime restarts.
- **Time conversion:** turn an explicit-offset date into fixed EST, UTC and Discord timestamps.
- **Saved links:** keep an explicitly saved public-link queue, separate from any other reading-list service.
- **Project updates:** view project cards, open issues and pull requests, recent CI runs, releases and individual issue/PR details.

Project lookups use GitHub's public API. They are read-only and require no GitHub token.

> **Current scope:** this is a personal bot, not an open multi-server service. Commands and poll votes are restricted to the configured owner, guild and channel. Forks need their own application and access configuration.

## Commands

### Help

```text
/desk
```

Show the command overview and privacy boundaries.

### Polls

```text
/poll question:"What should we build next?" choices:"Tooling|Website|Game" hours:24
/poll-status id:<poll-id>
```

Choose two to five unique options, separated by `|`. Each permitted voter has one current vote and can change it. The creator can close the poll with its button; voting also stops at expiry.

### Timestamps

```text
/time when:2027-01-15T18:00:00-05:00
```

Input must include `Z` or a numeric UTC offset. **EST means UTC−05:00 year-round**, not daylight-saving-aware Eastern Time. Discord's own timestamp displays are labelled separately because they render in each viewer's timezone.

### Saved links

```text
/links action:add url:https://example.org/article title:"Useful reference"
/links action:list
/links action:get id:1
/links action:remove id:1
```

Only explicit saves enter the queue. The bot does not harvest links from chat. URLs must be ordinary HTTPS links without credentials; URL validation is not a guarantee that a destination is trustworthy.

### Projects

```text
/project name:plu action:overview
/project name:wild action:issues
/project name:hub action:prs
/project name:hub action:checks
/project name:plu action:release
/project name:plu action:lookup number:1
```

The included project keys are `plu`, `wild` and `hub`. Repository IDs, canonical names and public visibility are checked before lookups. Results are bounded, and GitHub's unauthenticated rate limits apply.

There are no issue edits, merges, deployments or repository administration commands. A CI result is not a deployment or security verdict.

## How it works

```text
Discord interaction
        ↓
Cloudflare Worker
        ↓
Scoped SQLite Durable Object
        ↓
Carbon command or button handler
        ↓
Discord response
```

- `src/worker.ts`: Worker entry point, bindings and Durable Object.
- `src/bot.ts`: Carbon commands, cards and button handlers.
- `src/core.ts`: access rules, persistent state and public project lookups.
- `src/http.ts`: request verification, scope checks and replay protection.
- `src/time.ts`: self-contained EST conversion.
- `wrangler.jsonc`: Worker configuration and SQLite class migration.

Callbacks use `ctx.waitUntil()`. Related database changes use synchronous transactions, and poll updates are serialized. No Gateway connection, message-content intent, scheduled polling or message-history scanning is required.

## Development

Install **Node.js 22.19+** and **Bun**. Development has been tested with Node 22.22.1 and Bun 1.4.3.

```sh
git clone https://github.com/JinxOnPurpose-Labs/jinx-desk.git
cd jinx-desk
npm ci --ignore-scripts
npm run hooks:install

npm run check
bun test
npm run typecheck
npm run build
npm run test:workers
```

The build produces `dist/worker.js`, a **Cloudflare Worker module**, not a Node or Bun server.

The test suite covers command handling, authorization, signatures, replay rejection, polls, saved links and persistence. The Workers runtime test uses real local `workerd` and SQLite Durable Objects, including a restart test. Discord HTTP is mocked; local tests do not replace live interaction checks.

## Code quality

[Oxlint](https://oxc.rs/docs/guide/usage/linter) checks the source and [Oxfmt](https://oxc.rs/docs/guide/usage/formatter) keeps formatting consistent.

```sh
npm run lint          # Lint; warnings fail the check
npm run format        # Apply formatting
npm run format:check  # Check formatting without writing
npm run check         # Lint, formatting and TypeScript
```

[Lefthook](https://lefthook.dev/) requires lint and formatting checks before commits and pushes. The pre-push hook also runs TypeScript checks. After an install with lifecycle scripts disabled, run `npm run hooks:install` to install the repository-local hooks. Hooks are local developer checks, not GitHub branch protection; this change does not configure remote required checks.

## Configure your own deployment

The checked-in configuration targets the original bot. **Do not deploy it unchanged to another account.**

1. Create a separate application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. Choose your Worker name and set your owner, guild and channel in `SCOPE` in `src/core.ts`. Update relevant test fixtures when changing scope.
3. Set your public application ID and verification key in the Worker configuration. Keep the bot token in a **secret**, never a plaintext configuration variable.
4. Review `PROJECTS` in `src/core.ts` and the project choices in `src/bot.ts` for your own public repositories.
5. Verify your Cloudflare account, plan and existing migration state before deploying the Worker and its SQLite-backed `DeskState` class.
6. Invite the bot with `bot` and `applications.commands`. It needs View Channel, Send Messages and Embed Links in the intended channel, **not Administrator**.
7. Set the application's Interactions Endpoint URL to your Worker's HTTPS `/interactions` route, then register the guild commands.

### Worker bindings

- **`DESK_APPLICATION_ID`**: public Discord application ID.
- **`DESK_PUBLIC_KEY`**: public Discord verification key.
- **`DESK_BOT_TOKEN`**: secret binding containing this bot's token.
- **`DESK_STATE`**: SQLite Durable Object binding for `DeskState`.

SQLite-backed Durable Objects are available on Workers Free, subject to its quotas. Check current [platform pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) before deployment. No paid-plan upgrade is required by this project.

### Guild command registration

`src/register.ts` is an explicit, one-shot local registration utility, not a hosting process. It requires these local settings:

- `DESK_APPLICATION_ID` and `DESK_PUBLIC_KEY`.
- `DESK_TOKEN_FILE`: absolute path to an owner-only, nonsymlink token file with mode `0600`.
- `DESK_STATE_DIR`: dedicated owner-only directory with mode `0700`, used for the registration ledger.
- `DESK_BASE_URL`: your Worker origin.

After configuring them:

```sh
DESK_APPROVE_GUILD_REGISTRATION=1 npm run register
```

Registration checks that the target guild command list is empty, records its intent and verifies the result. If commands or a ledger already exist, inspect them rather than deleting state or blindly rerunning it. Registration is never performed automatically at Worker startup.

## Security and storage

- Access is checked against the configured application, owner, guild and channel. Server roles do not bypass it.
- Carbon verifies Discord signatures; the wrapper adds timestamp, request-size and replay guards.
- Replies are ephemeral except for requested poll messages. Mentions are disabled.
- Poll controls are bound to their stored application scope and message.
- Uncertain Discord response outcomes are not automatically retried.
- The app exposes no HTTP deployment, events or administration route.
- Tokens, request bodies and raw errors are not logged. Automatic outbound tracing is disabled to keep token-bearing Discord callback paths out of traces.

SQLite stores poll text, vote Discord IDs and explicitly saved public links. Capacity limits fail closed rather than silently deleting poll/link history. Replay metadata expires after seven days. Cloudflare's platform retention is outside the app's guarantees.

Do not submit credentials, signed URLs or private notes to the link queue. Keep tokens, databases and registration ledgers outside version control.

## Deployment checks

`GET /health` checks configuration and liveness only. After deployment, verify Discord's endpoint handshake, a real slash command, poll buttons and the access restrictions in the intended server.

Before updating an existing installation, reconcile its Worker and Durable Object migration state. Do not recreate the namespace or apply a new-class migration blindly against existing data. A source update is not an automatic deployment.
