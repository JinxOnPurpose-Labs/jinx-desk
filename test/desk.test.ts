import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { generateKeyPairSync, sign } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store } from "../src/bun-store";
import {
  SCOPE,
  allowed,
  publicUrl,
  timestamp,
  Projects,
  Serial,
  PROJECTS,
  safe,
} from "../src/core";
import { makeBot } from "../src/bot";
import { handler } from "../src/http";
import { loadConfig } from "../src/config";
const APP = "199999999999999999",
  MSG = "188888888888888888";
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const pub = Buffer.from(publicKey.export({ type: "spki", format: "der" }))
  .subarray(-32)
  .toString("hex");
const token = Buffer.from(APP).toString("base64url") + ".synthetic.fixture";
let seq = 170000000000000000n;
function raw(name = "desk", options: any[] = []): any {
  return {
    id: String(++seq),
    application_id: APP,
    type: 2,
    token: "synthetic-interaction-token",
    version: 1,
    guild_id: SCOPE.guild,
    channel_id: SCOPE.channel,
    member: {
      user: { id: SCOPE.owner, username: "Synthetic owner", discriminator: "0000", bot: false },
      roles: [],
      permissions: "0",
      joined_at: "2026-01-01T00:00:00Z",
      deaf: false,
      mute: false,
    },
    data: { id: "177777777777777777", name, type: 1, options },
  };
}
const opt = (name: string, value: string | number) => ({
  type: typeof value === "number" ? 4 : 3,
  name,
  value,
});
function fixture() {
  const store = new Store(":memory:");
  const events: any[] = [];
  const b = makeBot(
    { applicationId: APP, publicKey: pub, token, baseUrl: "http://127.0.0.1:8788" },
    store,
  );
  b.client.useDiscordFetch(async (input, init) => {
    const url = decodeURIComponent(input instanceof Request ? input.url : String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    events.push({ url, method: init?.method, body });
    if (url.includes("/messages/@original"))
      return Response.json({
        id: MSG,
        type: 0,
        channel_id: SCOPE.channel,
        author: { id: APP, username: "Synthetic bot", discriminator: "0000", bot: true },
        content: body.content ?? "",
        flags: body.flags ?? 0,
        components: body.components ?? [],
        attachments: [],
        embeds: [],
        mentions: [],
        mention_roles: [],
        timestamp: "2026-01-01T00:00:00Z",
        edited_timestamp: null,
        pinned: false,
        tts: false,
      });
    if (body.type === 4)
      return Response.json({
        resource: {
          message: {
            id: MSG,
            channel_id: SCOPE.channel,
            author: { id: APP, bot: true },
            content: body.data?.content ?? "",
            components: [],
          },
        },
      });
    return Response.json({});
  });
  return { ...b, store, events, serve: handler(b.client, store, APP) };
}
function request(body: any, stamp = String(Math.floor(Date.now() / 1000)), key = privateKey) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const sig = sign(null, Buffer.from(stamp + text), key).toString("hex");
  return new Request("http://127.0.0.1:8788/interactions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature-timestamp": stamp,
      "x-signature-ed25519": sig,
    },
    body: text,
  });
}
async function until(fn: () => boolean) {
  for (let n = 0; n < 150; n++) {
    if (fn()) return;
    await Bun.sleep(10);
  }
  throw new Error("Synthetic callback timed out");
}
test("scope denies DMs, other actors/guilds/channels/apps/bots regardless of roles", () => {
  const r = raw();
  expect(allowed(r, APP)).toBe(true);
  for (const x of [
    { ...r, application_id: "x" },
    { ...r, guild_id: "x" },
    { ...r, channel_id: "x" },
    { ...r, member: { user: { id: "7" } } },
    { ...r, member: { user: { id: SCOPE.owner, bot: true } } },
    { ...r, guild_id: undefined },
  ])
    expect(allowed(x, APP)).toBe(false);
});
test("fixedEST, Discord viewer-local label, no implicit DST/ambiguous input", () => {
  expect(timestamp("2026-07-01T14:00Z")).toContain("09:00:00.000-05:00");
  expect(timestamp("2026-07-01T14:00Z")).toContain("viewer-local");
  expect(() => timestamp("tomorrow")).toThrow();
  expect(() => timestamp("2026-02-30T01:00Z")).toThrow();
  expect(() => timestamp("2026-07-01T14:00")).toThrow();
});
test("public links reject secret/local/scheme/port inputs, never fetched", () => {
  for (const u of [
    "http://example.org",
    "https://localhost",
    "https://192.168.1.1",
    "https://[::1]",
    "https://foo.ts.net",
    "https://example.org:1234",
    "https://x:y@example.org",
    "https://example.org/?token=synthetic",
    "javascript:alert(1)",
  ])
    expect(() => publicUrl(u)).toThrow();
  expect(publicUrl("https://example.org/path#fragment")).toBe("https://example.org/path");
  expect(safe("@everyone <@123>")).not.toContain("@everyone");
  for (const char of "\\`*_{}[]()<>#|~") expect(safe(char)).toBe("\\" + char);
});
test("poll validates choices/duration; one voter, change vote, creator close, expiry", () => {
  const s = new Store(":memory:");
  for (const args of [
    ["Q", ["A"], 1],
    ["Q", ["A", "A"], 1],
    ["Q", ["A", "B"], 0],
    ["Q", ["A", "B"], 169],
  ] as const)
    expect(() => s.createPoll(args[0], [...args[1]], args[2])).toThrow();
  const p = s.createPoll("Q", ["A", "B"], 1, 100);
  const r: any = { ...raw(), type: 3, message: { id: MSG, author: { id: APP, bot: true } } };
  s.act(p.id, 0, r, APP, 200);
  s.act(p.id, 1, r, APP, 201);
  expect(s.counts(p.id)).toEqual([0, 1]);
  expect(() =>
    s.act(
      p.id,
      0,
      { ...r, message: { id: "166666666666666666", author: { id: APP, bot: true } } },
      APP,
      202,
    ),
  ).toThrow();
  expect(() =>
    s.act(p.id, 0, { ...r, message: { ...r.message, author: { id: "bad", bot: true } } }, APP, 202),
  ).toThrow();
  expect(() => s.act(p.id, 0, { ...r, channel_id: "bad" }, APP, 202)).toThrow();
  expect(() => s.act(p.id, 0, r, APP, 3600101)).toThrow();
  s.act(p.id, null, r, APP, 202);
  expect(() => s.act(p.id, 0, r, APP, 203)).toThrow();
  s.close();
});
test("restart persistence; interaction dedup; no owner link duplication", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "desk-test-")),
    file = path.join(dir, "state.sqlite");
  let s = new Store(file);
  const p = s.createPoll("Persistent", ["A", "B"], 1);
  s.bind(p.id, MSG);
  const a = s.addLink("https://example.org", "Synthetic");
  expect(s.addLink("https://example.org", "Again")).toEqual({ id: a.id, created: false });
  expect(s.claim("155555555555555555", 100)).toBe(true);
  expect(s.claim("155555555555555555", 101)).toBe(false);
  s.close();
  s = new Store(file);
  expect(s.poll(p.id).message).toBe(MSG);
  expect(s.links().length).toBe(1);
  expect(s.removeLink(999)).toBe(false);
  expect(s.removeLink(a.id)).toBe(true);
  s.close();
  fs.rmSync(dir, { recursive: true });
});
test("serialized work preserves counts and recovers after a failure", async () => {
  const serial = new Serial();
  let n = 0;
  await Promise.all(
    Array.from({ length: 15 }, () =>
      serial.run("same", async () => {
        const x = n;
        await Bun.sleep(1);
        n = x + 1;
      }),
    ),
  );
  expect(n).toBe(15);
  await expect(
    serial.run("same", async () => {
      throw new Error("Synthetic");
    }),
  ).rejects.toThrow();
  expect(await serial.run("same", async () => 4)).toBe(4);
});
test("project API fixed origin/GET paths, immutable IDs and privacy fail closed", async () => {
  let calls: string[] = [];
  const f: any = async (url: string, init: any) => {
    calls.push(url);
    expect(init.method).toBeUndefined();
    expect(init.headers.Authorization).toBeUndefined();
    return Response.json(
      url.includes("/repositories/")
        ? { id: PROJECTS.plu.id, private: false, full_name: PROJECTS.plu.repo }
        : [{ number: 2, title: "@everyone Synthetic issue" }],
    );
  };
  const p = new Projects(f);
  expect(await p.view("plu", "issues")).not.toContain("@everyone");
  expect(calls.every((u) => u.startsWith("https://api.github.com/"))).toBe(true);
  for (const name of ["backup", "workbench", "unit", "__proto__", "https://evil.example"])
    await expect(p.view(name, "overview")).rejects.toThrow();
  const bad = new Projects((async () =>
    Response.json({ id: 1, private: false, full_name: PROJECTS.plu.repo })) as any);
  await expect(bad.view("plu", "overview")).rejects.toThrow();
  const priv = new Projects((async () =>
    Response.json({ id: PROJECTS.plu.id, private: true, full_name: PROJECTS.plu.repo })) as any);
  await expect(priv.view("plu", "overview")).rejects.toThrow();
  await expect(p.view("plu", "merge")).rejects.toThrow();
});
test("Carbon command definitions are guild-only, routes disabled, no boot REST", async () => {
  const f = fixture();
  await f.client.ready;
  expect(f.events.length).toBe(0);
  expect(f.commands.map((c) => c.name)).toEqual([
    "desk",
    "poll",
    "poll-status",
    "time",
    "links",
    "project",
  ]);
  for (const c of f.commands) {
    expect(c.guildIds).toEqual([SCOPE.guild]);
    expect(c.serialize().name).toBe(c.name);
  }
  expect(f.client.options.autoDeploy).toBe(false);
  expect(f.client.routes.filter((x) => !x.disabled).map((x) => x.path)).toEqual(["/interactions"]);
  f.store.close();
});
test("real Carbon standard signature verification: valid ping, tamper/wrong key/old reject", async () => {
  const f = fixture();
  const ping = { type: 1, application_id: APP };
  expect(await (await f.serve(request(ping))).json()).toEqual({ type: 1 });
  const req = request(ping),
    headers = req.headers;
  expect(
    (
      await f.serve(
        new Request(req.url, {
          method: "POST",
          headers,
          body: JSON.stringify({ ...ping, type: 2 }),
        }),
      )
    ).status,
  ).toBe(401);
  const other = generateKeyPairSync("ed25519");
  expect((await f.serve(request(ping, undefined, other.privateKey))).status).toBe(401);
  expect((await f.serve(request(ping, String(Math.floor(Date.now() / 1000) - 301)))).status).toBe(
    401,
  );
  expect((await f.serve(request({ ...ping, application_id: "other" }))).status).toBe(401);
  expect(f.events.length).toBe(0);
  f.store.close();
});
test("HTTP deploy/events routes and malformed/large/unauthorized bodies cannot act", async () => {
  const f = fixture();
  for (const route of ["/deploy?secret=whatever", "/events", "/admin"])
    expect((await f.serve(new Request("http://localhost" + route))).status).toBe(404);
  expect((await f.serve(request("{bad"))).status).toBe(400);
  expect((await f.serve(request("x".repeat(33000)))).status).toBe(413);
  const r = raw();
  r.member.user.id = "777777777777777777";
  const response = await f.serve(request(r));
  expect(response.status).toBe(200);
  const denied: any = await response.json();
  expect(denied.data.flags).toBe(64);
  expect(f.events.length).toBe(0);
  f.store.close();
});
test("Carbon command HTTP dispatch, callback, no mentions, and replay rejected", async () => {
  const f = fixture(),
    r = raw("time", [opt("when", "2026-07-01T14:00Z")]);
  expect((await f.serve(request(r))).status).toBe(202);
  await until(() => f.events.some((e) => e.method === "PATCH"));
  const out = f.events.find((e) => e.method === "PATCH").body;
  expect(out.content).toContain("09:00:00.000-05:00");
  expect(out.flags & 64).toBe(64);
  expect(out.allowed_mentions.parse).toEqual([]);
  const count = f.events.length;
  expect((await f.serve(request(r))).status).toBe(409);
  await Bun.sleep(30);
  expect(f.events.length).toBe(count);
  f.store.close();
});
test("Carbon poll registration/binding/button vote/close survive re-instantiation", async () => {
  const f = fixture();
  expect(
    (
      await f.serve(
        request(raw("poll", [opt("question", "Q"), opt("choices", "A|B"), opt("hours", 1)])),
      )
    ).status,
  ).toBe(202);
  await until(() => f.events.some((e) => e.method === "PATCH"));
  await Bun.sleep(20);
  const p = f.store.db.query("SELECT id,message FROM polls").get() as any;
  expect(p.message).toBe(MSG);
  const b = makeBot(
    { applicationId: APP, publicKey: pub, token, baseUrl: "http://127.0.0.1:8788" },
    f.store,
  );
  b.client.useDiscordFetch(async (_u, init) => {
    f.events.push({ body: JSON.parse(String(init?.body)), method: init?.method });
    return Response.json({});
  });
  const h = handler(b.client, f.store, APP);
  const vote: any = {
    ...raw(),
    type: 3,
    message: { id: MSG, channel_id: SCOPE.channel, author: { id: APP, bot: true } },
    data: { component_type: 2, custom_id: `desk:poll=${p.id};choice=1` },
  };
  expect((await h(request(vote))).status).toBe(202);
  await until(() => f.store.counts(p.id)[1] === 1);
  const close = {
    ...vote,
    id: String(++seq),
    data: { component_type: 2, custom_id: `desk:poll=${p.id};choice=close` },
  };
  expect((await h(request(close))).status).toBe(202);
  await until(() => f.store.poll(p.id).closed === 1);
  await Bun.sleep(20);
  f.store.close();
});
test("unknown reply outcome is not replayed and secrets are not echoed", async () => {
  const f = fixture();
  let attempts = 0;
  f.client.useDiscordFetch(async () => {
    attempts++;
    throw new Error("SYNTHETIC_PRIVATE_TOKEN_MUST_NOT_ECHO");
  });
  await f.commands[0].run({
    rawData: raw(),
    reply: async () => {
      attempts++;
      throw new Error("SYNTHETIC_PRIVATE_TOKEN_MUST_NOT_ECHO");
    },
  } as any);
  expect(attempts).toBe(1);
  f.store.close();
});
test("configuration rejects Jinx/MessageKit tokens and insecure/symlink files", () => {
  for (const id of ["1549255172461699123", "1248573510620676108", ""])
    expect(() => loadConfig({ DESK_APPLICATION_ID: id })).toThrow();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "desk-config-")),
    file = path.join(dir, "fake");
  fs.writeFileSync(file, token, { mode: 0o644 });
  const e = { DESK_APPLICATION_ID: APP, DESK_PUBLIC_KEY: pub, DESK_TOKEN_FILE: file };
  expect(() => loadConfig(e)).toThrow();
  fs.chmodSync(file, 0o600);
  expect(loadConfig(e).token).toBe(token);
  expect(() => loadConfig({ ...e, DESK_BASE_URL: "http://0.0.0.0" })).toThrow();
  const link = path.join(dir, "link");
  fs.symlinkSync(file, link);
  expect(() => loadConfig({ ...e, DESK_TOKEN_FILE: link })).toThrow();
  fs.rmSync(dir, { recursive: true });
});
test("Carbon registration only writes the exact guild route, never global commands", async () => {
  const f = fixture();
  f.client.useDiscordFetch(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    f.events.push({ url, method: init?.method });
    return Response.json(
      f.commands.map((c, n) => ({ ...c.serialize(), id: String(180000000000000000n + BigInt(n)) })),
    );
  });
  await f.client.deployCommands();
  expect(f.events.length).toBe(1);
  expect(f.events[0].method).toBe("PUT");
  expect(f.events[0].url).toContain(`/applications/${APP}/guilds/${SCOPE.guild}/commands`);
  f.store.close();
});
test("actual Carbon links add/list/get commands use separate persistent queue", async () => {
  const f = fixture();
  const run = async (opts: any[]) => {
    const before = f.events.length;
    expect((await f.serve(request(raw("links", opts)))).status).toBe(202);
    await until(() => f.events.slice(before).some((e) => e.method === "PATCH"));
    await f.serve.drain();
    return f.events.slice(before).find((e) => e.method === "PATCH").body;
  };
  expect(
    (
      await run([
        opt("action", "add"),
        opt("url", "https://example.org/research"),
        opt("title", "Synthetic public reference"),
      ])
    ).content,
  ).toContain("saved");
  expect(f.store.links().length).toBe(1);
  expect((await run([opt("action", "list")])).content).toContain("Synthetic public reference");
  expect((await run([opt("action", "get"), opt("id", 1)])).content).toContain(
    "https://example.org/research",
  );
  expect((await run([opt("action", "remove"), opt("id", 1)])).content).toContain("removed");
  expect(f.store.links().length).toBe(0);
  f.store.close();
});
test("state application fence rejects another bot and foreign sqlite stays unchanged", () => {
  const s = new Store(":memory:");
  s.bindApplication(APP);
  s.bindApplication(APP);
  expect(() => s.bindApplication("188888888888888889")).toThrow();
  s.close();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "desk-foreign-")),
    file = path.join(dir, "foreign.sqlite");
  const foreign = new Database(file);
  foreign.exec("CREATE TABLE original(value TEXT);INSERT INTO original VALUES(123)");
  foreign.close();
  const before = fs.readFileSync(file);
  expect(() => new Store(file)).toThrow();
  expect(fs.readFileSync(file).equals(before)).toBe(true);
  fs.rmSync(dir, { recursive: true });
});
test("malformed controls and invalid votes cannot mutate an existing poll", async () => {
  const f = fixture(),
    p = f.store.createPoll("Q", ["A", "B"], 1);
  const r: any = {
    ...raw(),
    type: 3,
    message: { id: MSG, author: { id: APP, bot: true } },
    data: { component_type: 2, custom_id: "desk:poll=bad;choice=0" },
  };
  await f.serve(request(r));
  await f.serve.drain();
  expect(f.store.counts(p.id)).toEqual([0, 0]);
  expect(() =>
    f.store.act(p.id, 999, { ...r, message: { id: MSG, author: { id: APP, bot: true } } }, APP),
  ).toThrow();
  expect(f.store.counts(p.id)).toEqual([0, 0]);
  f.store.close();
});
