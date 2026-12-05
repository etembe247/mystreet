export type IssueType = "free" | "slow" | "heavy" | "blocked" | "checkpoint" | "accident" | "flood" | "road_blocked";
export type Coordinates = { latitude: number; longitude: number };

export const ISSUE_LABELS: Record<IssueType, string> = {
  free: "Traffic free",
  slow: "Slow traffic",
  heavy: "Heavy traffic",
  blocked: "Blocked",
  checkpoint: "Checkpoint",
  accident: "Accident",
  flood: "Flood",
  road_blocked: "Road blocked",
};

/**
 * Checkpoints are deliberately not surfaced: real-time law-enforcement
 * positions must never be published on the community map.
 */
export const REPORTABLE_ISSUES: IssueType[] = ["free", "slow", "heavy", "blocked", "accident", "flood", "road_blocked"];

export const PLACE_CATEGORIES = [
  { id: "all", label: "All" },
  { id: "business", label: "Business" },
  { id: "shop", label: "Shop" },
  { id: "restaurant", label: "Food" },
  { id: "pharmacy", label: "Pharmacy" },
  { id: "hospital", label: "Hospital" },
  { id: "school", label: "School" },
  { id: "market", label: "Market" },
  { id: "public_place", label: "Public place" },
  { id: "service", label: "Service" },
  { id: "event", label: "Event" },
  { id: "atm", label: "ATM" },
  { id: "petrol", label: "Petrol" },
  { id: "mama_put", label: "Mama put" },
  { id: "church", label: "Church" },
  { id: "mosque", label: "Mosque" },
] as const;

export type PlaceCategory = (typeof PLACE_CATEGORIES)[number]["id"];

export const placeLabel = (id: string) => PLACE_CATEGORIES.find((c) => c.id === id)?.label ?? "Place";

export type MapPlace = {
  id: string;
  community_id: string;
  name: string;
  category: string;
  description: string;
  location_label: string;
  latitude: number;
  longitude: number;
  hours: string;
  phone: string;
  photo_path: string | null;
};

export type MapReport = {
  id: string;
  community_id: string;
  body: string;
  category: string;
  issue_type: string | null;
  latitude: number | null;
  longitude: number | null;
  location_label: string | null;
  created_at: string;
  author_id: string;
};

export function trafficTone(type: string): "free" | "slow" | "heavy" | "blocked" | "community" {
  if (type === "free") return "free";
  if (type === "slow" || type === "checkpoint" || type === "accident" || type === "flood") return "slow";
  if (type === "heavy") return "heavy";
  if (type === "blocked" || type === "road_blocked") return "blocked";
  return "community";
}

export function approximateLocation(latitude: number, longitude: number, random: () => number = Math.random): Coordinates {
  const angle = random() * Math.PI * 2;
  const metres = 120 + random() * 130;
  const lat = latitude + (Math.cos(angle) * metres) / 111_320;
  const lngScale = Math.max(Math.cos(latitude * Math.PI / 180), 0.01);
  const longitudeOffset = (Math.sin(angle) * metres) / (111_320 * lngScale);
  return {
    latitude: Math.max(-90, Math.min(90, lat)),
    longitude: Math.max(-180, Math.min(180, longitude + longitudeOffset)),
  };
}

export function distanceMetres(a: Coordinates, b: Coordinates): number {
  const rad = (n: number) => n * Math.PI / 180;
  const dLat = rad(b.latitude - a.latitude), dLng = rad(b.longitude - a.longitude);
  const lat1 = rad(a.latitude), lat2 = rad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function formatDistance(metres: number): string {
  if (!Number.isFinite(metres)) return "—";
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${Math.max(mins, 1)} min`;
  const hours = Math.floor(mins / 60), rest = mins % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export function nearestRouteDistance(position: Coordinates, route: [number, number][]): number {
  if (!route.length) return Number.POSITIVE_INFINITY;
  return Math.min(...route.map(([longitude, latitude]) => distanceMetres(position, { latitude, longitude })));
}

/** Where a segment from a to b the position projects onto, as a 0-1 fraction. */
function projectionFraction(a: Coordinates, b: Coordinates, position: Coordinates): number {
  const scale = Math.cos((a.latitude * Math.PI) / 180) || 0.01;
  const ax = a.longitude * scale, ay = a.latitude;
  const bx = b.longitude * scale, by = b.latitude;
  const px = position.longitude * scale, py = position.latitude;
  const dx = bx - ax, dy = by - ay;
  const length = dx * dx + dy * dy;
  if (!length) return 0;
  return Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
}

/**
 * Distance already travelled along the route, in metres, from the point on the
 * line closest to the current position. Used to pick the current step while
 * navigating.
 */
export function routeProgress(route: [number, number][], position: Coordinates): number {
  if (route.length < 2) return 0;
  let best = Number.POSITIVE_INFINITY;
  let bestProgress = 0;
  let travelled = 0;
  for (let index = 1; index < route.length; index += 1) {
    const from = { latitude: route[index - 1]![1], longitude: route[index - 1]![0] };
    const to = { latitude: route[index]![1], longitude: route[index]![0] };
    const segment = distanceMetres(from, to);
    const fraction = projectionFraction(from, to, position);
    const projected = {
      latitude: from.latitude + (to.latitude - from.latitude) * fraction,
      longitude: from.longitude + (to.longitude - from.longitude) * fraction,
    };
    const offset = distanceMetres(position, projected);
    if (offset < best) {
      best = offset;
      bestProgress = travelled + segment * fraction;
    }
    travelled += segment;
  }
  return bestProgress;
}

/** Index of the step the traveller is on, from metres already covered. */
export function stepIndexForDistance(steps: { distance: number }[], travelled: number): number {
  if (!steps.length) return 0;
  let covered = 0;
  for (let index = 0; index < steps.length; index += 1) {
    covered += Math.max(0, Number(steps[index]!.distance) || 0);
    if (travelled < covered) return index;
  }
  return steps.length - 1;
}

/** A closed ring approximating a community area. Never an official boundary. */
export function circlePolygon(centre: Coordinates, radiusMetres: number, points = 64): [number, number][] {
  const ring: [number, number][] = [];
  const radius = Math.max(50, radiusMetres);
  const scale = Math.max(Math.cos((centre.latitude * Math.PI) / 180), 0.01);
  for (let index = 0; index <= points; index += 1) {
    const angle = (index / points) * Math.PI * 2;
    ring.push([
      centre.longitude + (Math.cos(angle) * radius) / (111_320 * scale),
      centre.latitude + (Math.sin(angle) * radius) / 111_320,
    ]);
  }
  return ring;
}

export function navigationInstruction(step: { maneuver: { type: string; modifier?: string } }): string {
  const action = step.maneuver.type.replaceAll("_", " ");
  const modifier = step.maneuver.modifier?.replaceAll("_", " ");
  return `In 200 metres, ${modifier ? `${modifier} ` : ""}${action}`;
}

/** Full instruction for OSRM steps, with the road name when the engine knows it. */
export function routeStep(step: {
  distance: number;
  name?: string | undefined;
  maneuver: { type: string; modifier?: string };
}): string {
  const action = step.maneuver.type.replaceAll("_", " ");
  const modifier = step.maneuver.modifier?.replaceAll("_", " ");
  const road = step.name?.trim();
  const instruction = `${modifier ? `${modifier[0]!.toUpperCase()}${modifier.slice(1)} ` : ""}${action}`;
  return `${instruction}${road ? ` onto ${road}` : ""} · ${formatDistance(step.distance)}`;
}

export type OsrmStep = { distance: number; name?: string | undefined; maneuver: { type: string; modifier?: string } };
export type OsrmRoute = {
  distance: number;
  duration: number;
  geometry: { coordinates: [number, number][] };
  legs?: { steps?: OsrmStep[] }[];
};
export type RouteResult = {
  distance: number;
  duration: number;
  geometry: [number, number][];
  steps: OsrmStep[];
};

/** Reads the first route from an OSRM `route/v1` response, or null when empty. */
export function firstRoute(payload: { routes?: OsrmRoute[] } | null): RouteResult | null {
  const route = payload?.routes?.[0];
  if (!route) return null;
  const steps = route.legs?.flatMap((leg) => leg.steps ?? []) ?? [];
  return { distance: route.distance, duration: route.duration, geometry: route.geometry.coordinates, steps };
}

export function parsePoint(value: string): Coordinates | null {
  const match = value.trim().match(/^(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!match) return null;
  const latitude = Number(match[1]), longitude = Number(match[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

/** Bounds of a set of points, so the map can frame the community view. */
export function boundsOf(points: Coordinates[]): [number, number, number, number] | null {
  if (!points.length) return null;
  let west = 180, south = 90, east = -180, north = -90;
  for (const point of points) {
    west = Math.min(west, point.longitude);
    east = Math.max(east, point.longitude);
    south = Math.min(south, point.latitude);
    north = Math.max(north, point.latitude);
  }
  return [west, south, east, north];
}

/**
 * Community reports are temporary by nature. Anything older than its window
 * stops being presented as current on the map.
 */
export const REPORT_WINDOW_HOURS: Record<string, number> = {
  traffic: 6,
  flood: 24,
  water: 48,
  electricity: 48,
  road: 24 * 7,
};

export function reportWindowHours(issueType: string | null, category: string): number {
  if (issueType === "flood") return 24;
  if (issueType === "blocked" || issueType === "road_blocked") return 24;
  return REPORT_WINDOW_HOURS[category] ?? 24;
}

export function activeReports<T extends { created_at: string; category: string; issue_type: string | null }>(
  reports: T[],
  now = Date.now(),
): T[] {
  return reports.filter((r) => {
    const age = now - new Date(r.created_at).getTime();
    return age >= 0 && age <= reportWindowHours(r.issue_type, r.category) * 3_600_000;
  });
}

export function isExpired(createdAt: string, issueType: string | null, category: string, now = Date.now()) {
  return now - new Date(createdAt).getTime() > reportWindowHours(issueType, category) * 3_600_000;
}

/** Approximate community centre from what the community has on the map. */
export function communityCentre(places: Coordinates[], reports: Coordinates[]): Coordinates | null {
  const points = [...places, ...reports];
  if (!points.length) return null;
  const lat = points.reduce((sum, p) => sum + p.latitude, 0) / points.length;
  const lng = points.reduce((sum, p) => sum + p.longitude, 0) / points.length;
  return { latitude: lat, longitude: lng };
}

export function withinRadius(centre: Coordinates, points: (Coordinates & { id: string })[], radiusMetres: number) {
  return points
    .map((p) => ({ ...p, metres: distanceMetres(centre, p) }))
    .filter((p) => p.metres <= radiusMetres)
    .sort((a, b) => a.metres - b.metres);
}
