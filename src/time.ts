// Pure formatEst implementation vendored unchanged from the owner's Jinx Tools.
// Local bound helper retained; no hosted Executor dependency or credentials.
function bounded(s: string, max: number) {
  if (typeof s !== "string" || s.length > max)
    throw new Error("Input exceeds supported text limit");
  return s;
}
export function formatEst(iso: string) {
  bounded(iso, 64);
  const m =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/.exec(
      iso,
    );
  if (!m) throw new Error("Use ISO date/time with an explicit Z or numeric offset");
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map((v) => Number(v ?? 0));
  const ms = Number((m[7] ?? "").padEnd(3, "0"));
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || se > 59)
    throw new Error("Invalid calendar date/time");
  const local = Date.UTC(y, mo - 1, d, h, mi, se, ms),
    check = new Date(local);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d)
    throw new Error("Invalid calendar date/time");
  const zone = m[8];
  let offset = 0;
  if (zone !== "Z") {
    const oh = Number(zone.slice(1, 3)),
      om = Number(zone.slice(4));
    if (oh > 14 || om > 59 || (oh === 14 && om !== 0)) throw new Error("Invalid UTC offset");
    offset = (oh * 60 + om) * (zone[0] === "-" ? -1 : 1);
  }
  const instant = local - offset * 60000;
  return {
    utc: new Date(instant).toISOString(),
    est: new Date(instant - 5 * 3600000).toISOString().replace(/Z$/, "-05:00"),
    timezone: "EST",
    offsetMinutes: -300,
    dstApplied: false,
  };
}
