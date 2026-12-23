import MF from "miniflare";
const { Miniflare, Request, Response } = MF;
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const APP = "199999999999999999",
  MSG = "188888888888888888",
  OWNER = "829909201262084096",
  GUILD = "993993868712349716",
  CHANNEL = "1310457505767489567";
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const key = Buffer.from(publicKey.export({ type: "spki", format: "der" }))
  .subarray(-32)
  .toString("hex");
const token = Buffer.from(APP).toString("base64url") + ".synthetic.fixture";
const persist = fs.mkdtempSync(path.join(os.tmpdir(), "desk-workerd-"));
const events = [];
let seq = 170000000000000000n;
function command(name, options = []) {
  return {
    id: String(++seq),
    application_id: APP,
    type: 2,
    token: "synthetic-token",
    version: 1,
    guild_id: GUILD,
    channel_id: CHANNEL,
    member: {
      user: { id: OWNER, username: "Synthetic", bot: false },
      roles: [],
      permissions: "0",
      joined_at: "2026-01-01T00:00:00Z",
      deaf: false,
      mute: false,
    },
    data: { id: "177777777777777777", type: 1, name, options },
  };
}
const opt = (name, value) => ({ type: typeof value === "number" ? 4 : 3, name, value });
function req(raw) {
  const body = JSON.stringify(raw),
    ts = String(Math.floor(Date.now() / 1000));
  return new Request("https://worker.example/interactions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature-timestamp": ts,
      "x-signature-ed25519": sign(null, Buffer.from(ts + body), privateKey).toString("hex"),
    },
    body,
  });
}
function boot() {
  const outbound = async (req) => {
    if (new URL(req.url).hostname !== "discord.com")
      throw new Error("External network disabled in tests");
    const method = req.method,
      body = await req.json();
    events.push({ method, body });
    if (method === "PATCH")
      return Response.json({
        id: MSG,
        channel_id: CHANNEL,
        author: { id: APP, bot: true },
        content: body.content ?? "",
        components: body.components ?? [],
        flags: body.flags ?? 0,
      });
    return Response.json({});
  };
  return new Miniflare(
    MF.convertV4MiniflareOptions({
      name: "jinx-desk-runtime-test",
      modules: true,
      scriptPath: path.resolve("dist/worker.js"),
      compatibilityDate: "2026-12-21",
      compatibilityFlags: ["nodejs_compat"],
      durableObjects: { DESK_STATE: { className: "DeskState", useSQLite: true } },
      resourcePersistencePath: persist,
      bindings: { DESK_APPLICATION_ID: APP, DESK_PUBLIC_KEY: key, DESK_BOT_TOKEN: token },
      outboundService: outbound,
    }),
  );
}
async function until(fn) {
  for (let i = 0; i < 150; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("Worker callback did not complete");
}
let mf;
try {
  mf = boot();
  assert.equal((await mf.dispatchFetch("https://worker.example/health")).status, 200);
  assert.equal((await mf.dispatchFetch("https://worker.example/deploy")).status, 404);
  assert.deepEqual(await (await mf.dispatchFetch(req({ type: 1, application_id: APP }))).json(), {
    type: 1,
  });
  const wrong = command("desk");
  wrong.member.user.id = "777777777777777777";
  assert.equal((await mf.dispatchFetch(req(wrong))).status, 200);
  assert.equal(events.length, 0);
  const poll = command("poll", [
    opt("question", "Workers test poll"),
    opt("choices", "A|B"),
    opt("hours", 1),
  ]);
  assert.equal((await mf.dispatchFetch(req(poll))).status, 202);
  await until(() => events.some((e) => e.method === "PATCH"));
  const created = events.find((e) => e.method === "PATCH").body;
  assert(created.content.includes("Workers test poll"));
  const id = /Poll ID: `([a-f0-9]{32})`/.exec(created.content)[1];
  assert.equal((await mf.dispatchFetch(req(poll))).status, 409);
  await mf.dispose();
  mf = boot();
  const before = events.length;
  const status = command("poll-status", [opt("id", id)]);
  assert.equal((await mf.dispatchFetch(req(status))).status, 202);
  await until(() => events.slice(before).some((e) => e.method === "PATCH"));
  assert(
    events
      .slice(before)
      .find((e) => e.method === "PATCH")
      .body.content.includes("Workers test poll"),
  );
  const beforeVote = events.length;
  const vote = {
    ...command("desk"),
    type: 3,
    message: { id: MSG, channel_id: CHANNEL, author: { id: APP, bot: true } },
    data: { component_type: 2, custom_id: `desk:poll=${id};choice=1` },
  };
  assert.equal((await mf.dispatchFetch(req(vote))).status, 202);
  await until(() => events.slice(beforeVote).some((e) => e.body.type === 7));
  assert(
    events
      .slice(beforeVote)
      .find((e) => e.body.type === 7)
      .body.data.content.includes("**1**"),
  );
  console.log(
    JSON.stringify({
      actualWorkerd: true,
      sqliteDurableObject: true,
      signedPingPassed: true,
      wrongActorDenied: true,
      pollCreated: true,
      replayDenied: true,
      pollSurvivedRuntimeRestart: true,
      voteAfterRestartPassed: true,
      networkMocked: true,
      noCloudResources: true,
    }),
  );
} finally {
  await mf?.dispose();
  fs.rmSync(persist, { recursive: true, force: true });
}
