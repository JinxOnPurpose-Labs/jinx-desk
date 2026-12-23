// Original Bun VM adapter is archived in the task case, never a deployment target.
export async function start(): Promise<never> {
  throw new Error("Jinx Desk runs on Cloudflare Workers, not a VM service");
}
if (import.meta.main) {
  console.error("VM startup disabled. Use the Cloudflare Workers build.");
  process.exitCode = 1;
}
