import { DurableObject } from "cloudflare:workers";
import { StoreBase, SCOPE, type SqlDB } from "./core";
import { makeBot, type Config } from "./bot";
import { handler } from "./http";
export interface Bindings {
  DESK_STATE: DurableObjectNamespace<DeskState>;
  DESK_APPLICATION_ID: string;
  DESK_PUBLIC_KEY: string;
  DESK_BOT_TOKEN: string; // Workers secret binding, never a plaintext config value.
}
export function workerConfig(env: Bindings): Config {
  const id = env.DESK_APPLICATION_ID,
    key = env.DESK_PUBLIC_KEY,
    token = env.DESK_BOT_TOKEN;
  if (
    !/^\d{17,22}$/.test(id ?? "") ||
    ["1549255172461699123", "1248573510620676108"].includes(id) ||
    !/^[a-f0-9]{64}$/i.test(key ?? "") ||
    typeof token !== "string" ||
    token.length < 20 ||
    token.length > 512
  )
    throw new Error("Worker bindings are not configured");
  return {
    applicationId: id,
    publicKey: key,
    token,
    baseUrl: "https://desk.invalid",
    profile: "serverless",
  };
}
class WorkersSQL implements SqlDB {
  constructor(private storage: DurableObjectStorage) {}
  exec(sql: string) {
    this.storage.sql.exec(sql).toArray();
  }
  query(sql: string) {
    const storage = this.storage;
    return {
      get(...args: any[]) {
        return storage.sql.exec(sql, ...args).toArray()[0] ?? null;
      },
      all(...args: any[]) {
        return storage.sql.exec(sql, ...args).toArray();
      },
      run(...args: any[]) {
        storage.sql.exec(sql, ...args).toArray();
        const r = storage.sql
          .exec<{ n: number; id: number }>("SELECT changes() n,last_insert_rowid() id")
          .one();
        return { changes: r.n, lastInsertRowid: r.id };
      },
    };
  }
  transaction<T>(fn: () => T) {
    return () => this.storage.transactionSync(fn);
  }
  close() {} // Storage belongs to the platform, not a process/file.
}
export class DeskState extends DurableObject<Bindings> {
  private handle!: ReturnType<typeof handler>;
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const cfg = workerConfig(env);
      const store = new StoreBase(new WorkersSQL(ctx.storage));
      const { client } = makeBot(cfg, store);
      this.handle = handler(client, store, cfg.applicationId);
    });
  }
  async interact(req: Request): Promise<Response> {
    return this.handle(req, { waitUntil: (p) => this.ctx.waitUntil(p) });
  }
}
export default {
  async fetch(req: Request, env: Bindings): Promise<Response> {
    const u = new URL(req.url);
    if (u.pathname !== "/interactions" && u.pathname !== "/health")
      return new Response("Not found", { status: 404 });
    let cfg: Config;
    try {
      cfg = workerConfig(env);
    } catch {
      return new Response("Bot not configured", { status: 503 });
    }
    if (u.pathname === "/health")
      return req.method === "GET"
        ? Response.json({ ok: true })
        : new Response("Method not allowed", { status: 405 });
    if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
    const name = `${cfg.applicationId}:${SCOPE.guild}:${SCOPE.channel}`;
    return env.DESK_STATE.getByName(name).interact(req);
  },
} satisfies ExportedHandler<Bindings>;
