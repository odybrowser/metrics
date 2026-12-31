export const SCHEMA = 1;
export const MAX_BODY_BYTES = 8192;
export const MAX_EVENTS = 20;
export const OLDEST_DAY = 14;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const BUILD = /^\d{1,10}$/;

const FEATURES = [
  "peek", "split_view", "spaces", "profiles", "favorites", "pinned_tabs", "folders", "command_bar", "little_ody",
  "import", "ad_blocker", "memory_saver",
] as const;

type Rule = RegExp | readonly string[];
type Rules = { required?: Record<string, Rule>; optional?: Record<string, Rule> };

const EVENTS = {
  "installation.enrolled": {
    required: { kind: ["new", "existing", "unknown"] },
    optional: { previous_build: BUILD },
  },
  "browser.updated": { required: { previous_build: BUILD } },
  "browser.active": { required: { spaces: ["1", "2", "3-5", "6+"] } },
  "space.created": { required: { source: ["editor", "moved_items", "folder"] } },
  "space.multiple_used": {},
  "feature.used": { required: { feature: FEATURES } },
} as const satisfies Record<string, Rules>;

type Fields<T> = { [K in keyof T]: T[K] extends readonly string[] ? T[K][number] : string };
type Properties<T> = T extends { required: infer Required }
  ? Fields<Required> & (T extends { optional: infer Optional } ? Partial<Fields<Optional>> : unknown)
  : Record<string, never>;

type Payload = {
  [Name in keyof typeof EVENTS]: { name: Name; properties: Properties<(typeof EVENTS)[Name]> };
}[keyof typeof EVENTS];

export type AnalyticsEvent = Payload & {
  id: string;
  day: string;
  appVersion: string;
  appBuild: string;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnly(record: Record<string, unknown>, keys: string[]) {
  return Object.keys(record).every((key) => keys.includes(key));
}

function matches(value: unknown, rule: Rule): value is string {
  return typeof value === "string" && (rule instanceof RegExp ? rule.test(value) : rule.includes(value));
}

function isDay(value: unknown, now: number): value is string {
  if (typeof value !== "string" || !DAY.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) return false;
  const today = Date.parse(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`);
  const days = (time - today) / 86_400_000;
  return days <= 1 && days >= -OLDEST_DAY;
}

function isEventName(name: unknown): name is keyof typeof EVENTS {
  return typeof name === "string" && Object.hasOwn(EVENTS, name);
}

function isPayload(payload: { name: unknown; properties: unknown }): payload is Payload {
  const { name, properties } = payload;
  if (!isEventName(name) || !isRecord(properties)) return false;
  const { required = {}, optional = {} }: Rules = EVENTS[name];
  if (!hasOnly(properties, [...Object.keys(required), ...Object.keys(optional)])) return false;
  for (const [key, rule] of Object.entries(required)) {
    if (!Object.hasOwn(properties, key) || !matches(properties[key], rule)) return false;
  }
  for (const [key, rule] of Object.entries(optional)) {
    if (Object.hasOwn(properties, key) && !matches(properties[key], rule)) return false;
  }
  return true;
}

function eventOf(event: unknown, now: number): AnalyticsEvent | null {
  if (!isRecord(event) || !hasOnly(event, ["id", "name", "day", "app_version", "app_build", "properties"])) {
    return null;
  }
  const payload = { name: event.name, properties: event.properties };
  if (!isPayload(payload) || typeof event.id !== "string" || !UUID.test(event.id)) return null;
  if (!isDay(event.day, now)) return null;
  if (!matches(event.app_version, VERSION) || !matches(event.app_build, BUILD)) return null;
  return {
    id: event.id.toLowerCase(),
    ...payload,
    day: event.day,
    appVersion: event.app_version,
    appBuild: event.app_build,
  };
}

export function parse(body: unknown, now: number) {
  if (!isRecord(body) || !hasOnly(body, ["schema", "installation", "events"]) || body.schema !== SCHEMA) return null;
  if (typeof body.installation !== "string" || !UUID.test(body.installation)) return null;
  if (!Array.isArray(body.events) || body.events.length === 0 || body.events.length > MAX_EVENTS) return null;
  const events: AnalyticsEvent[] = [];
  const ids = new Set<string>();
  for (const item of body.events) {
    const event = eventOf(item, now);
    if (!event || ids.has(event.id)) return null;
    ids.add(event.id);
    events.push(event);
  }
  return { installation: body.installation.toLowerCase(), events };
}
