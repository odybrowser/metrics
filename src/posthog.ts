import { isRecord, type AnalyticsEvent } from "./schema";

type Destination = { host: string; token: string };

const LIBRARY = "ody-metrics/1";
const encoder = new TextEncoder();

export async function pseudonym(installation: string, secret: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(installation));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function capture(events: AnalyticsEvent[], distinctId: string, destination: Destination, now: number) {
  const sentAt = new Date(now).toISOString();
  const batch = events.map((event) => ({
    event: event.name,
    uuid: event.id,
    distinct_id: distinctId,
    timestamp: `${event.day}T12:00:00.000Z`,
    options: { process_person_profile: false, disable_skew_correction: true },
    properties: {
      ...event.properties,
      app_version: event.appVersion,
      app_build: event.appBuild,
      schema: 1,
      $geoip_disable: true,
    },
  }));
  return new Request(new URL("/i/v1/analytics/events", destination.host), {
    method: "POST",
    redirect: "manual",
    headers: {
      Authorization: `Bearer ${destination.token}`,
      "Content-Type": "application/json",
      "User-Agent": LIBRARY,
      "PostHog-Sdk-Info": LIBRARY,
      "PostHog-Request-Id": crypto.randomUUID(),
      "PostHog-Attempt": "1",
      "PostHog-Request-Timestamp": sentAt,
    },
    body: JSON.stringify({ created_at: sentAt, batch }),
  });
}

const SETTLED = ["ok", "warning", "drop"];

export async function isSettled(response: Response, events: AnalyticsEvent[]) {
  if (response.status !== 200) return false;
  const body = await response.json<unknown>().catch(() => null);
  if (!isRecord(body) || !isRecord(body.results)) return false;
  const { results } = body;
  return events.every(({ id }) => {
    if (!Object.hasOwn(results, id)) return false;
    const entry = results[id];
    return isRecord(entry) && typeof entry.result === "string" && SETTLED.includes(entry.result);
  });
}
