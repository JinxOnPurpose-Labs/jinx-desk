import type { DeskClient } from "./bot";
import { allowed, type Store } from "./core";
export function handler(client: DeskClient, store: Store, app: string, now = () => Date.now()) {
  const running = new Set<Promise<unknown>>();
  const fetch = async (
    req: Request,
    lifetime?: { waitUntil(p: Promise<unknown>): void },
  ): Promise<Response> => {
    const url = new URL(req.url);
    if (url.pathname === "/health" && req.method === "GET") return Response.json({ ok: true });
    if (url.pathname !== "/interactions") return new Response("Not found", { status: 404 });
    if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
    const ts = req.headers.get("x-signature-timestamp") ?? "";
    if (!/^\d{10}$/.test(ts) || Math.abs(now() - Number(ts) * 1000) > 300000)
      return new Response("Unauthorized", { status: 401 });
    if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
      return new Response("Invalid content type", { status: 415 });
    if (Number(req.headers.get("content-length") ?? 0) > 32768)
      return new Response("Too large", { status: 413 });
    const reader = req.body?.getReader();
    if (!reader) return new Response("Empty body", { status: 400 });
    let size = 0;
    const parts: Uint8Array[] = [];
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 32768) {
          void reader.cancel();
          return new Response("Too large", { status: 413 });
        }
        parts.push(value);
      }
    } catch {
      return new Response("Invalid body", { status: 400 });
    }
    const bytes = new Uint8Array(size);
    let off = 0;
    for (const p of parts) {
      bytes.set(p, off);
      off += p.length;
    }
    const verified = new Request(req.url, { method: "POST", headers: req.headers, body: bytes });
    if (!(await client.verify(verified))) return new Response("Unauthorized", { status: 401 });
    let raw: any;
    try {
      raw = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }
    if (raw.application_id !== app) return new Response("Unauthorized", { status: 401 });
    if (raw.type === 1) return Response.json({ type: 1 });
    if (![2, 3].includes(raw.type)) return new Response("Unsupported interaction", { status: 400 });
    if (!allowed(raw, app))
      return Response.json({
        type: 4,
        data: {
          content: "This bot is not available to this actor or channel.",
          flags: 64,
          allowed_mentions: { parse: [] },
        },
      });
    if (running.size >= 8) return new Response("Busy", { status: 429 });
    try {
      if (!store.claim(raw.id, now()))
        return new Response("Interaction already handled", { status: 409 });
    } catch {
      return new Response("Storage unavailable", { status: 503 });
    }
    // One authenticated delivery only. No retries after unknown REST outcomes.
    const task = client
      .handleInteraction(raw, {})
      .catch(() => {
        console.error("Interaction failed; no replay performed.");
      })
      .finally(() => running.delete(task));
    running.add(task);
    lifetime?.waitUntil(task);
    return new Response("Accepted", { status: 202 });
  };
  return Object.assign(fetch, {
    drain: async () => {
      await Promise.allSettled(running);
    },
  });
}
