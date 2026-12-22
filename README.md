# Jinx Desk

Separate Discord toolbox built with **Buape Carbon0.18.0 on Cloudflare Workers**, with a SQLite-backed Durable Object per approved application/guild/channel. **Worker deployed; Discord endpoint configured. Server installation, private-channel permissions, six guild commands and actual Carbon setup-card posting are verified. Real owner slash/button acceptance is still pending. No VM service.**

## Commands

- `/desk`: help/privacy.
- `/poll question:"What next?" choices:"A|B|C" hours:24`: persistent button poll; `/poll-status id:...` reads results. One current vote per permitted user, changeable vote, creator close/lazy expiry and message binding. Initial commands/votes are owner-only, not open server polls.
- `/time when:2026-12-22T18:00:00-05:00`: fixed EST/UTC plus Discord timestamps, explicitly labelled viewer-local where Discord renders them.
- `/links action:add url:https://example.org title:"Reference"`: explicit public links in this bot's own queue. `list`, `get id:...`, `remove id:...`. No personal Reading List sync or chat harvesting. Structural URL checks are not DNS/trust verification. Never submit secrets/signed links/private notes.
- `/project name:plu|wild|hub action:overview|issues|prs|checks|release|lookup number:...`: rich cards and bounded read-only public project information. Fresh immutable repo-ID/name/public checks. No private repos, GitHub tokens, writes, merges, deployment/admin actions. Unauthenticated GitHub API rate limits apply. CI/release listings do not prove deployment/device/security acceptance.

Public targets: PLU Hub1466042397, Pocket Wild1467283873, hub/Lab1468260207. Private backup/workbench/unit/retired targets excluded.

## Runtime and privacy

Production entry `src/worker.ts`, binding/migration source `wrangler.jsonc`. One `DeskState` SQLite Durable Object is selected by configured app+guild+channel, never an arbitrary request-provided object name. Storage uses `ctx.storage.sql` and synchronous transactions. Authenticated Carbon callbacks are attached to the Durable Object's `ctx.waitUntil()` so they survive returning HTTP202. No alarms/cron, Gateway, message-content intent, history reading, AI service or provider/account migration.

Owner829909201262084096/guild993993868712349716/channel1310457505767489567 ONLY. DMs/threads/other channels/guilds/admins are not implicitly authorized. Application must be separate, never Jinx1549255172461699123 or MessageKit1248573510620676108. Widening scope requires approval/tests.

New bot token belongs ONLY in a Cloudflare **secret binding `DESK_BOT_TOKEN`**, never plaintext vars/config/source/logs/Discord. Public configuration vars: `DESK_APPLICATION_ID`, `DESK_PUBLIC_KEY`. The NEW bot token was securely provisioned as a verified secret_text Worker binding, never embedded in code. Worker fails503 without bindings; do not call this production-ready from local tests.

Carbon handles signature verification; wrapper adds freshness/body/replay/application/actor/guild/channel guards. Poll actions are bound to app/guild/channel/creator/message and serialized. Uncertain Discord response outcomes are consumed, not retried; rate-limit queues disabled. Replies ephemeral except requested polls; mentions disabled. No deploy/events/admin HTTP route. `/health` is liveness/configuration only, not Discord acceptance.

SQLite persists poll choices, vote Discord IDs and explicit public links. Limits500polls/1000links/20000recent nonces; nonce metadata expires after7days, records/history are not silently deleted at capacity. Workers logs contain only sanitized messages. **Automatic outbound traces are disabled** because Discord interaction/webhook token paths must not enter traces. No sensitive bodies/headers are logged by app code. Cloudflare operator/platform retention remains outside this app's guarantees.

## Checks and local tools

Project-local dependencies/lock. Tested with existing Bun1.4.3 plus Node22.22.1. No global pi/Wrangler install performed.

```sh
npm ci --ignore-scripts
bun test
npm run typecheck
npm run build
npm run test:workers
npm audit --omit=dev
```

Build output `dist/worker.js` is a Worker module, not a Bun server. `src/bun-store.ts` is a local test/one-shot registration adapter only. `src/server.ts` is a disabled VM-prototype stub; original source is archived in the task case. No `start`/VM service command exists. Time logic is self-contained in `src/time.ts`, vendored from the owner’s pure Jinx Tools implementation with unchanged behavior. No sibling workspace checkout or hosted Executor credentials are required.

18unit groups/126assertions plus a **real local workerd/SQLite Durable Object test** cover signatures, scope, replay, poll creation, persistence across full runtime restart and voting afterward. External Discord HTTP is mocked, no cloud resources touched. These checks do not prove real Discord callbacks, commands, permissions, live secrets or hosted availability.

## Live setup and current handoff

1. Owner creates a new Discord application/bot. ID/public key are public configuration; do not post bot token in chat or reuse Jinx/MessageKit/provider credentials.
2. Verify intended Cloudflare account and plan/SQLite-DO allowance/cost before creating ONLY the new jinx-desk Worker/binding/migration. No existing hub/PLU/Executor services, DNS/tunnels or paid plan may be modified by inference. Workers is owner-selected; do not suggest or launch a VM service.
3. Supply ID/public key as vars and securely provision the NEW token via the approved Cloudflare secret mechanism, not command-line value/source/vars.
4. Explicit one-shot guild command registration can run locally with protected0600 token file and0700 registration-ledger directory (`src/register.ts`, `DESK_APPROVE_GUILD_REGISTRATION=1`). This is not bot hosting. It prechecks an empty command list, records intent, updates only the new app's exact guild commands and verifies readback. Do not remove/replay uncertain ledgers. No global/startup auto-registration.
5. Invite only the new bot with bot+applications.commands, no Administrator. Grant View/Send/Embed ONLY in approved channel and deny history. Configure its separately approved Workers HTTPS `/interactions` endpoint in Developer Portal.
6. Verify real signed handshake, owner-only slash commands/buttons, state persistence and denial boundaries before calling it live. No automatic deployment/startup/migration from these instructions.

Source guide `docs/projects/jinx-desk.md`, case `.internal/jinx-desk-1584430810377879593/`.

Current deployment: https://jinx-desk.xanderxx.workers.dev, actual version/module/hash/source/config proofs in the task case. Health200/unsigned401/deploy404 and Discord endpoint readback passed; original hub unchanged, free-plan defaults/no billing changes. Official existing cf CLI consumed source-derived prebuilt output in the task staging directory, not a Wrangler migration. First custom-limits/free-plan validation failure was repaired by removing limits; both intents preserved, successful deployment consumed. Bot app1584635984698675212 joined, exact private-channel permissions and six guild commands registered/read back; setup card posted/read back. Owner /desk or /project and poll/button acceptance remain. No automatic retry/deploy or full live acceptance claim.

## Repository and deployment distinction

This repository contains source/tests only, no tokens, state databases or private operator ledgers. The EST helper is vendored so a clean checkout is self-contained. That packaging-only change is tested but has not been redeployed: the live Worker still uses the previously verified deployment in the private operator record. Creating this repo does not authorize another deployment, a public release or broader bot access. Reconcile the existing Worker/SQLite namespace and migration state before any deploy, especially when switching tooling; never recreate the Durable Object or blindly apply a new-class migration against existing data. Operator evidence and consume-once registration/deployment ledgers remain outside this repo in the private workspace.
