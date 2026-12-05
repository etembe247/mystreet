//#region node_modules/.nitro/vite/services/ssr/assets/map-BbBD7_Bt.js
var ISSUE_LABELS = {
	free: "Traffic free",
	slow: "Slow traffic",
	heavy: "Heavy traffic",
	blocked: "Blocked",
	checkpoint: "Checkpoint",
	accident: "Accident",
	flood: "Flood",
	road_blocked: "Road blocked"
};
/**
* Checkpoints are deliberately not surfaced: real-time law-enforcement
* positions must never be published on the community map.
*/
var REPORTABLE_ISSUES = [
	"free",
	"slow",
	"heavy",
	"blocked",
	"accident",
	"flood",
	"road_blocked"
];
var PLACE_CATEGORIES = [
	{
		id: "all",
		label: "All"
	},
	{
		id: "business",
		label: "Business"
	},
	{
		id: "shop",
		label: "Shop"
	},
	{
		id: "restaurant",
		label: "Food"
	},
	{
		id: "pharmacy",
		label: "Pharmacy"
	},
	{
		id: "hospital",
		label: "Hospital"
	},
	{
		id: "school",
		label: "School"
	},
	{
		id: "market",
		label: "Market"
	},
	{
		id: "public_place",
		label: "Public place"
	},
	{
		id: "service",
		label: "Service"
	},
	{
		id: "event",
		label: "Event"
	},
	{
		id: "atm",
		label: "ATM"
	},
	{
		id: "petrol",
		label: "Petrol"
	},
	{
		id: "mama_put",
		label: "Mama put"
	},
	{
		id: "church",
		label: "Church"
	},
	{
		id: "mosque",
		label: "Mosque"
	}
];
var placeLabel = (id) => PLACE_CATEGORIES.find((c) => c.id === id)?.label ?? "Place";
function approximateLocation(latitude, longitude, random = Math.random) {
	const angle = random() * Math.PI * 2;
	const metres = 120 + random() * 130;
	const lat = latitude + Math.cos(angle) * metres / 111320;
	const lngScale = Math.max(Math.cos(latitude * Math.PI / 180), .01);
	const longitudeOffset = Math.sin(angle) * metres / (111320 * lngScale);
	return {
		latitude: Math.max(-90, Math.min(90, lat)),
		longitude: Math.max(-180, Math.min(180, longitude + longitudeOffset))
	};
}
function distanceMetres(a, b) {
	const rad = (n) => n * Math.PI / 180;
	const dLat = rad(b.latitude - a.latitude), dLng = rad(b.longitude - a.longitude);
	const lat1 = rad(a.latitude), lat2 = rad(b.latitude);
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
	return 12742e3 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
function formatDistance(metres) {
	if (!Number.isFinite(metres)) return "—";
	return metres < 1e3 ? `${Math.round(metres)} m` : `${(metres / 1e3).toFixed(1)} km`;
}
function formatDuration(seconds) {
	if (!Number.isFinite(seconds) || seconds <= 0) return "—";
	const mins = Math.round(seconds / 60);
	if (mins < 60) return `${Math.max(mins, 1)} min`;
	const hours = Math.floor(mins / 60), rest = mins % 60;
	return rest ? `${hours} h ${rest} min` : `${hours} h`;
}
/** Where a segment from a to b the position projects onto, as a 0-1 fraction. */
function projectionFraction(a, b, position) {
	const scale = Math.cos(a.latitude * Math.PI / 180) || .01;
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
function routeProgress(route, position) {
	if (route.length < 2) return 0;
	let best = Number.POSITIVE_INFINITY;
	let bestProgress = 0;
	let travelled = 0;
	for (let index = 1; index < route.length; index += 1) {
		const from = {
			latitude: route[index - 1][1],
			longitude: route[index - 1][0]
		};
		const to = {
			latitude: route[index][1],
			longitude: route[index][0]
		};
		const segment = distanceMetres(from, to);
		const fraction = projectionFraction(from, to, position);
		const offset = distanceMetres(position, {
			latitude: from.latitude + (to.latitude - from.latitude) * fraction,
			longitude: from.longitude + (to.longitude - from.longitude) * fraction
		});
		if (offset < best) {
			best = offset;
			bestProgress = travelled + segment * fraction;
		}
		travelled += segment;
	}
	return bestProgress;
}
/** Index of the step the traveller is on, from metres already covered. */
function stepIndexForDistance(steps, travelled) {
	if (!steps.length) return 0;
	let covered = 0;
	for (let index = 0; index < steps.length; index += 1) {
		covered += Math.max(0, Number(steps[index].distance) || 0);
		if (travelled < covered) return index;
	}
	return steps.length - 1;
}
/** A closed ring approximating a community area. Never an official boundary. */
function circlePolygon(centre, radiusMetres, points = 64) {
	const ring = [];
	const radius = Math.max(50, radiusMetres);
	const scale = Math.max(Math.cos(centre.latitude * Math.PI / 180), .01);
	for (let index = 0; index <= points; index += 1) {
		const angle = index / points * Math.PI * 2;
		ring.push([centre.longitude + Math.cos(angle) * radius / (111320 * scale), centre.latitude + Math.sin(angle) * radius / 111320]);
	}
	return ring;
}
/** Full instruction for OSRM steps, with the road name when the engine knows it. */
function routeStep(step) {
	const action = step.maneuver.type.replaceAll("_", " ");
	const modifier = step.maneuver.modifier?.replaceAll("_", " ");
	const road = step.name?.trim();
	return `${`${modifier ? `${modifier[0].toUpperCase()}${modifier.slice(1)} ` : ""}${action}`}${road ? ` onto ${road}` : ""} · ${formatDistance(step.distance)}`;
}
/** Reads the first route from an OSRM `route/v1` response, or null when empty. */
function firstRoute(payload) {
	const route = payload?.routes?.[0];
	if (!route) return null;
	const steps = route.legs?.flatMap((leg) => leg.steps ?? []) ?? [];
	return {
		distance: route.distance,
		duration: route.duration,
		geometry: route.geometry.coordinates,
		steps
	};
}
/** Bounds of a set of points, so the map can frame the community view. */
function boundsOf(points) {
	if (!points.length) return null;
	let west = 180, south = 90, east = -180, north = -90;
	for (const point of points) {
		west = Math.min(west, point.longitude);
		east = Math.max(east, point.longitude);
		south = Math.min(south, point.latitude);
		north = Math.max(north, point.latitude);
	}
	return [
		west,
		south,
		east,
		north
	];
}
/**
* Community reports are temporary by nature. Anything older than its window
* stops being presented as current on the map.
*/
var REPORT_WINDOW_HOURS = {
	traffic: 6,
	flood: 24,
	water: 48,
	electricity: 48,
	road: 168
};
function reportWindowHours(issueType, category) {
	if (issueType === "flood") return 24;
	if (issueType === "blocked" || issueType === "road_blocked") return 24;
	return REPORT_WINDOW_HOURS[category] ?? 24;
}
function activeReports(reports, now = Date.now()) {
	return reports.filter((r) => {
		const age = now - new Date(r.created_at).getTime();
		return age >= 0 && age <= reportWindowHours(r.issue_type, r.category) * 36e5;
	});
}
/** Approximate community centre from what the community has on the map. */
function communityCentre(places, reports) {
	const points = [...places, ...reports];
	if (!points.length) return null;
	return {
		latitude: points.reduce((sum, p) => sum + p.latitude, 0) / points.length,
		longitude: points.reduce((sum, p) => sum + p.longitude, 0) / points.length
	};
}
function withinRadius(centre, points, radiusMetres) {
	return points.map((p) => ({
		...p,
		metres: distanceMetres(centre, p)
	})).filter((p) => p.metres <= radiusMetres).sort((a, b) => a.metres - b.metres);
}
//#endregion
export { withinRadius as _, approximateLocation as a, communityCentre as c, formatDistance as d, formatDuration as f, stepIndexForDistance as g, routeStep as h, activeReports as i, distanceMetres as l, routeProgress as m, PLACE_CATEGORIES as n, boundsOf as o, placeLabel as p, REPORTABLE_ISSUES as r, circlePolygon as s, ISSUE_LABELS as t, firstRoute as u };
