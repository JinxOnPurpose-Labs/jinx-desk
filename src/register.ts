// Explicit one-shot guild registration for the Workers bot. This is not bot hosting.
import fs from "node:fs";
import path from "node:path";
import { Routes } from "discord-api-types/v10";
import { loadConfig, statePath } from "./config";
import { makeBot } from "./bot";
import { Store } from "./bun-store";
import { SCOPE } from "./core";
export async function register() {
  process.umask(0o077);
  if (process.env.DESK_APPROVE_GUILD_REGISTRATION !== "1")
    throw new Error("Explicit guild-registration approval flag required");
  const cfg = loadConfig();
  const file = path.join(
    path.dirname(statePath()),
    `registration-${cfg.applicationId}-${SCOPE.guild}.json`,
  );
  if (fs.existsSync(file))
    throw new Error(
      "Registration ledger already exists; inspect Discord and ledger, do not replay",
    );
  const store = new Store(":memory:");
  try {
    const { client, commands } = makeBot(cfg, store);
    if (commands.some((c) => c.guildIds.length !== 1 || c.guildIds[0] !== SCOPE.guild))
      throw new Error("Registration scope mismatch");
    await client.ready;
    const route = Routes.applicationGuildCommands(client.clientId, SCOPE.guild);
    const before = (await client.rest.get(route)) as any[];
    if (!Array.isArray(before) || before.length)
      throw new Error("Existing commands require explicit reconciliation, not overwrite");
    fs.writeFileSync(
      file,
      JSON.stringify({
        phase: "registration_intent",
        application: cfg.applicationId,
        guild: SCOPE.guild,
        commands: commands.map((c) => c.name),
      }) + "\n",
      { mode: 0o600, flag: "wx" },
    );
    await client.deployCommands();
    const after = (await client.rest.get(route)) as any[];
    if (
      !Array.isArray(after) ||
      after.length !== commands.length ||
      commands.some((c) => !after.some((a) => a.name === c.name))
    )
      throw new Error("Registration readback mismatch");
    fs.writeFileSync(
      file,
      JSON.stringify({
        phase: "registered_verified",
        application: cfg.applicationId,
        guild: SCOPE.guild,
        commands: after.map((a) => ({ id: a.id, name: a.name })),
      }) + "\n",
      { mode: 0o600 },
    );
    console.log("Registered Jinx Desk commands in the approved guild; readback verified.");
  } finally {
    store.close();
  }
}
if (import.meta.main)
  register().catch(() => {
    console.error(
      "Registration blocked or outcome needs readback; details withheld. Do not blindly rerun.",
    );
    process.exitCode = 1;
  });
