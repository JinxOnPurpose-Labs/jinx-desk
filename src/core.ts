import { formatEst } from "./time";
export class DeskError extends Error {}
export const SCOPE = Object.freeze({
  owner: "829909201262084096",
  guild: "993993868712349716",
  channel: "1310457505767489567",
});
export function allowed(raw: any, app: string) {
  return (
    raw?.application_id === app &&
    raw.guild_id === SCOPE.guild &&
    raw.channel_id === SCOPE.channel &&
    raw.member?.user?.id === SCOPE.owner &&
    !raw.member?.user?.bot
  );
}
export function safe(s: string, max = 250) {
  return String(s)
    .slice(0, max)
    .replace(/@/g, "@\u200b")
    .replace(/[\\`*_{}[\]()<>#|~]/g, "\\$&");
}
export function text(s: string, max: number) {
  if (typeof s !== "string" || !s.trim() || s.length > max)
    throw new DeskError("Invalid or oversized text");
  return s.trim();
}
export function publicUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(text(raw, 1800));
  } catch {
    throw new DeskError("Use a valid public HTTPS URL");
  }
  const h = u.hostname.toLowerCase();
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    h.includes(":") ||
    h.startsWith("[") ||
    /^\d/.test(h) ||
    !h.includes(".") ||
    h === "localhost" ||
    /\.(?:local|internal|lan|test|invalid|localhost|ts\.net)$/.test(h)
  )
    throw new DeskError("Use an ordinary public HTTPS link without credentials or ports");
  for (const k of u.searchParams.keys())
    if (/token|secret|password|signature|credential|authorization|api.?key|^sig$|^code$/i.test(k))
      throw new DeskError("Signed or secret-bearing URLs must not be saved");
  u.hash = "";
  return u.toString();
}
export function timestamp(iso: string) {
  let v: ReturnType<typeof formatEst>;
  try {
    v = formatEst(iso);
  } catch {
    throw new DeskError("Use a valid ISO date/time with explicit Z or numeric offset");
  }
  const n = Math.floor(Date.parse(v.utc) / 1000);
  return `**EST:** ${v.est}\n**UTC:** ${v.utc}\nDiscord display (viewer-local): <t:${n}:f>\nRelative: <t:${n}:R>`;
}
export type Poll = {
  id: string;
  title: string;
  choices: string[];
  owner: string;
  guild: string;
  channel: string;
  message: string | null;
  expires: number;
  closed: number;
};
export interface SqlDB {
  exec(sql: string): unknown;
  query(sql: string): {
    get(...args: any[]): any;
    all(...args: any[]): any[];
    run(...args: any[]): { changes: number; lastInsertRowid: number | bigint };
  };
  transaction<T>(fn: () => T): () => T;
  close(): void;
}
export class StoreBase {
  db: SqlDB;
  constructor(db: SqlDB) {
    this.db = db;
    this.db.exec(
      `CREATE TABLE IF NOT EXISTS app_identity(id INTEGER PRIMARY KEY CHECK(id=1),application TEXT NOT NULL);CREATE TABLE IF NOT EXISTS interactions(id TEXT PRIMARY KEY,at INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS polls(id TEXT PRIMARY KEY,title TEXT NOT NULL,choices TEXT NOT NULL,owner TEXT NOT NULL,guild TEXT NOT NULL,channel TEXT NOT NULL,message TEXT,expires INTEGER NOT NULL,closed INTEGER NOT NULL DEFAULT 0);CREATE TABLE IF NOT EXISTS votes(poll TEXT NOT NULL REFERENCES polls(id),user TEXT NOT NULL,choice INTEGER NOT NULL,PRIMARY KEY(poll,user));CREATE TABLE IF NOT EXISTS links(id INTEGER PRIMARY KEY,url TEXT NOT NULL,title TEXT NOT NULL,owner TEXT NOT NULL,guild TEXT NOT NULL,channel TEXT NOT NULL,at INTEGER NOT NULL,UNIQUE(url,owner,guild,channel));`,
    );
  }
  bindApplication(id: string) {
    this.db.transaction(() => {
      const old = this.db.query("SELECT application FROM app_identity WHERE id=1").get() as any;
      if (old && old.application !== id)
        throw new DeskError("State belongs to another bot application");
      this.db.query("INSERT OR IGNORE INTO app_identity VALUES(1,?)").run(id);
    })();
  }
  claim(id: string, now = Date.now()) {
    if (!/^\d{15,22}$/.test(id)) return false;
    return this.db.transaction(() => {
      this.db.query("DELETE FROM interactions WHERE at < ?").run(now - 7 * 86400000);
      if ((this.db.query("SELECT count(*) n FROM interactions").get() as any).n >= 20000)
        throw new DeskError("Interaction ledger capacity reached");
      return (
        this.db.query("INSERT OR IGNORE INTO interactions VALUES(?,?)").run(id, now).changes === 1
      );
    })();
  }
  createPoll(title: string, choices: string[], hours: number, now = Date.now()) {
    title = text(title, 180);
    choices = choices.map((c) => text(c, 70));
    if (
      choices.length < 2 ||
      choices.length > 5 ||
      new Set(choices).size !== choices.length ||
      !Number.isInteger(hours) ||
      hours < 1 ||
      hours > 168
    )
      throw new DeskError("Use 2 to 5 unique choices and duration1 to168hours");
    if ((this.db.query("SELECT count(*) n FROM polls").get() as any).n >= 500)
      throw new DeskError("Poll capacity reached; no old polls were deleted");
    const id = crypto.randomUUID().replace(/-/g, "");
    this.db
      .query("INSERT INTO polls(id,title,choices,owner,guild,channel,expires)VALUES(?,?,?,?,?,?,?)")
      .run(
        id,
        title,
        JSON.stringify(choices),
        SCOPE.owner,
        SCOPE.guild,
        SCOPE.channel,
        now + hours * 3600000,
      );
    return this.poll(id);
  }
  poll(id: string) {
    const p = this.db.query("SELECT * FROM polls WHERE id=?").get(id) as any;
    if (!p) throw new DeskError("Poll not found");
    return { ...p, choices: JSON.parse(p.choices) } as Poll;
  }
  bind(id: string, message: string) {
    if (!/^\d{15,22}$/.test(message)) throw new DeskError("Invalid message identity");
    const p = this.poll(id);
    if (p.message && p.message !== message) throw new DeskError("Poll message mismatch");
    this.db.query("UPDATE polls SET message=? WHERE id=? AND message IS NULL").run(message, id);
    if (this.poll(id).message !== message) throw new DeskError("Poll message mismatch");
  }
  act(id: string, choice: number | null, raw: any, app: string, now = Date.now()) {
    return this.db.transaction(() => {
      if (!allowed(raw, app) || raw.message?.author?.id !== app || !raw.message?.author?.bot)
        throw new DeskError("Not authorized");
      const p = this.poll(id);
      if (
        p.owner !== raw.member.user.id ||
        p.guild !== raw.guild_id ||
        p.channel !== raw.channel_id
      )
        throw new DeskError("Poll scope mismatch");
      this.bind(id, raw.message.id);
      if (choice === null) {
        this.db.query("UPDATE polls SET closed=1 WHERE id=?").run(id);
        return this.poll(id);
      }
      if (p.closed || now >= p.expires) throw new DeskError("Poll is closed");
      if (!Number.isInteger(choice) || choice < 0 || choice >= p.choices.length)
        throw new DeskError("Invalid choice");
      this.db
        .query(
          "INSERT INTO votes VALUES(?,?,?)ON CONFLICT(poll,user)DO UPDATE SET choice=excluded.choice",
        )
        .run(id, raw.member.user.id, choice);
      return this.poll(id);
    })();
  }
  counts(id: string) {
    const p = this.poll(id),
      counts = p.choices.map(() => 0);
    for (const r of this.db
      .query("SELECT choice,count(*) n FROM votes WHERE poll=? GROUP BY choice")
      .all(id) as any[])
      counts[r.choice] = r.n;
    return counts;
  }
  addLink(url: string, title: string, now = Date.now()) {
    url = publicUrl(url);
    title = text(title, 120);
    return this.db.transaction(() => {
      const old = this.db
        .query("SELECT id FROM links WHERE url=? AND owner=? AND guild=? AND channel=?")
        .get(url, SCOPE.owner, SCOPE.guild, SCOPE.channel) as any;
      if (old) return { id: old.id, created: false };
      if ((this.db.query("SELECT count(*) n FROM links").get() as any).n >= 1000)
        throw new DeskError("Link capacity reached");
      const row = this.db
        .query("INSERT INTO links(url,title,owner,guild,channel,at)VALUES(?,?,?,?,?,?)")
        .run(url, title, SCOPE.owner, SCOPE.guild, SCOPE.channel, now);
      return { id: Number(row.lastInsertRowid), created: true };
    })();
  }
  links() {
    return this.db
      .query(
        "SELECT id,title,url FROM links WHERE owner=? AND guild=? AND channel=? ORDER BY id DESC LIMIT 8",
      )
      .all(SCOPE.owner, SCOPE.guild, SCOPE.channel) as { id: number; title: string; url: string }[];
  }
  removeLink(id: number) {
    if (!Number.isSafeInteger(id) || id < 1) throw new DeskError("Invalid link ID");
    return (
      this.db
        .query("DELETE FROM links WHERE id=? AND owner=? AND guild=? AND channel=?")
        .run(id, SCOPE.owner, SCOPE.guild, SCOPE.channel).changes === 1
    );
  }
  close() {
    this.db.close();
  }
}
export class Serial {
  private tails = new Map<string, Promise<unknown>>();
  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const old = this.tails.get(key) ?? Promise.resolve();
    const next = old.catch(() => {}).then(fn);
    this.tails.set(key, next);
    try {
      return await next;
    } finally {
      if (this.tails.get(key) === next) this.tails.delete(key);
    }
  }
}
export const PROJECTS = Object.freeze({
  plu: {
    id: 1466042397,
    repo: "JinxOnPurpose-Labs/plu-hub",
    name: "PLU Hub",
    site: "https://plus.xanderxx.xyz",
  },
  wild: {
    id: 1467283873,
    repo: "JinxOnPurpose-Labs/pocket-wild",
    name: "Pocket Wild",
    site: "https://jinx.xanderxx.xyz/pocket-wild/",
  },
  hub: {
    id: 1468260207,
    repo: "JinxOnPurpose-Labs/jinx-hub",
    name: "Jinx Hub / Lab",
    site: "https://jinx.xanderxx.xyz/labs/",
  },
});
export type ProjectKey = keyof typeof PROJECTS;
export class Projects {
  constructor(private fetcher: typeof fetch = fetch) {}
  private async get(path: string) {
    const r = await this.fetcher("https://api.github.com" + path, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Jinx-Desk-readonly" },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new DeskError("Public GitHub lookup unavailable; no authenticated fallback");
    const length = Number(r.headers.get("content-length") ?? 0);
    if (length > 500000) throw new DeskError("GitHub response too large");
    const reader = r.body?.getReader();
    if (!reader) throw new DeskError("Empty GitHub response");
    const parts: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const x = await reader.read();
      if (x.done) break;
      bytes += x.value.length;
      if (bytes > 500000) {
        void reader.cancel();
        throw new DeskError("GitHub response too large");
      }
      parts.push(x.value);
    }
    const all = new Uint8Array(bytes);
    let offset = 0;
    for (const part of parts) {
      all.set(part, offset);
      offset += part.length;
    }
    return JSON.parse(new TextDecoder().decode(all));
  }
  async view(key: string, action: string, number?: number) {
    if (!Object.hasOwn(PROJECTS, key)) throw new DeskError("Unknown approved public project");
    const p = PROJECTS[key as ProjectKey];
    const r = await this.get("/repositories/" + p.id);
    if (r.id !== p.id || r.private !== false || r.full_name !== p.repo)
      throw new DeskError("Repository identity/visibility mismatch");
    const base = "/repos/" + p.repo;
    let content = `**${p.name}**\n${p.site}\nhttps://github.com/${p.repo}`;
    if (action === "overview")
      return content + "\nRead-only public project desk. No issue edits, merges or deployments.";
    if (action === "issues" || action === "prs") {
      const rows = await this.get(
        base +
          (action === "issues" ? "/issues?state=open&per_page=10" : "/pulls?state=open&per_page=5"),
      );
      if (!Array.isArray(rows)) throw new DeskError("Unexpected GitHub response");
      const shown = rows.filter((x: any) => action === "prs" || !x.pull_request).slice(0, 5);
      return (
        content +
        "\n" +
        (shown.map((x: any) => `#${Number(x.number)} ${safe(x.title, 100)}`).join("\n") ||
          "No matching entries in this bounded result.")
      );
    }
    if (action === "checks") {
      const x = await this.get(base + "/actions/runs?per_page=3");
      if (!Array.isArray(x.workflow_runs)) throw new DeskError("Unexpected workflow response");
      return (
        content +
        "\n" +
        (x.workflow_runs
          .map(
            (v: any) =>
              `${safe(v.name, 50)}: ${safe(v.status, 30)} / ${safe(v.conclusion ?? "pending", 30)}`,
          )
          .join("\n") ||
          "No public workflow runs returned. Build status is not deployment or security clearance.")
      );
    }
    if (action === "release") {
      const rows = await this.get(base + "/releases?per_page=1");
      if (!Array.isArray(rows)) throw new DeskError("Unexpected release response");
      return (
        content +
        "\n" +
        (rows.length
          ? `Latest listed release: ${safe(rows[0].tag_name, 80)}\nPublished: ${safe(rows[0].published_at ?? "unknown", 40)}\nhttps://github.com/${p.repo}/releases`
          : "No published GitHub releases returned.")
      );
    }
    if (action === "lookup") {
      if (!Number.isSafeInteger(number) || (number ?? 0) < 1)
        throw new DeskError("A positive issue/PR number is required");
      const x = await this.get(base + "/issues/" + number);
      return (
        content +
        `\n#${number}: ${safe(x.title, 160)}\n${safe(x.state, 20)}\nhttps://github.com/${p.repo}/issues/${number}`
      );
    }
    throw new DeskError("Unknown read-only project action");
  }
}

export type Store = StoreBase;
