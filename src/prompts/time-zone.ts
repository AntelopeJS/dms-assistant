import type { User } from "@antelopejs/interface-dms/auth/db";
import { DEFAULT_TIME_ZONE, TIME_ZONE_COOKIE } from "../constants/prompts";
import { isTimeZone } from "./schedule";

const COOKIE_SEPARATOR = ";";
const VALUE_SEPARATOR = "=";

function cookieValue(
  header: string | undefined,
  name: string,
): string | undefined {
  for (const pair of (header ?? "").split(COOKIE_SEPARATOR)) {
    const at = pair.indexOf(VALUE_SEPARATOR);
    if (at < 0 || pair.slice(0, at).trim() !== name) continue;
    try {
      return decodeURIComponent(pair.slice(at + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * The zone a member's schedule is saved in: their profile's, else the one
 * the dashboard keeps in the `dms-time-zone` cookie, else UTC. A zone `Intl`
 * does not know is skipped.
 */
export function memberTimeZone(
  user: Pick<User, "timeZone">,
  cookieHeader: string | undefined,
): string {
  const candidates = [
    user.timeZone,
    cookieValue(cookieHeader, TIME_ZONE_COOKIE),
  ];
  return (
    candidates.find(
      (zone): zone is string =>
        typeof zone === "string" && zone.length > 0 && isTimeZone(zone),
    ) ?? DEFAULT_TIME_ZONE
  );
}
