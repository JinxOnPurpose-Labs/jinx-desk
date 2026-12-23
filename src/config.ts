import fs from "node:fs";
import path from "node:path";
import type { Config } from "./bot";
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const applicationId = env.DESK_APPLICATION_ID ?? "",
    publicKey = env.DESK_PUBLIC_KEY ?? "";
  if (
    !/^\d{17,22}$/.test(applicationId) ||
    ["1549255172461699123", "1248573510620676108"].includes(applicationId)
  )
    throw new Error("A separate new bot application ID is required");
  if (!/^[0-9a-f]{64}$/i.test(publicKey))
    throw new Error("Discord application public key is required");
  const file = env.DESK_TOKEN_FILE;
  if (!file || !path.isAbsolute(file))
    throw new Error("Protected absolute token-file path is required");
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  let token: string;
  try {
    const st = fs.fstatSync(fd);
    if (
      !st.isFile() ||
      st.uid !== process.getuid?.() ||
      (st.mode & 0o777) !== 0o600 ||
      st.size < 20 ||
      st.size > 512
    )
      throw new Error("Unsafe token file");
    token = fs.readFileSync(fd, "utf8").trim();
  } finally {
    fs.closeSync(fd);
  }
  const baseUrl = env.DESK_BASE_URL ?? "http://127.0.0.1:8788";
  const u = new URL(baseUrl);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== "/" ||
    !["http:", "https:"].includes(u.protocol)
  )
    throw new Error("Invalid base URL");
  if (u.protocol === "http:" && u.hostname !== "127.0.0.1")
    throw new Error("Plain HTTP is allowed only on loopback");
  return { applicationId, publicKey, token, baseUrl };
}
export function statePath(env: Record<string, string | undefined> = process.env) {
  const p = env.DESK_STATE_DIR;
  if (!p || !path.isAbsolute(p))
    throw new Error("An approved absolute private state directory is required");
  if (!fs.existsSync(p)) fs.mkdirSync(p, { mode: 0o700 });
  const s = fs.lstatSync(p);
  if (
    !s.isDirectory() ||
    s.isSymbolicLink() ||
    s.uid !== process.getuid?.() ||
    (s.mode & 0o777) !== 0o700
  )
    throw new Error("Unsafe state directory");
  const file = path.join(p, "desk.sqlite");
  if (fs.existsSync(file)) {
    const d = fs.lstatSync(file);
    if (
      !d.isFile() ||
      d.isSymbolicLink() ||
      d.uid !== process.getuid?.() ||
      (d.mode & 0o777) !== 0o600
    )
      throw new Error("Unsafe state file");
  }
  return file;
}
