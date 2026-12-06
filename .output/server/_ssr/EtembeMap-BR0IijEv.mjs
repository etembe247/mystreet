import { o as __toESM } from "../_runtime.mjs";
import { n as supabase, t as db } from "./supabase-D0N7m_tL.mjs";
import { _ as toast, a as confirmAction, f as openModal, g as timeAgo, l as initials, n as avatarClass, s as esc, t as $, u as mediaUrls, v as uploadMedia } from "./ui-BxtIgrSU.mjs";
import { _ as withinRadius, a as approximateLocation, c as communityCentre, d as formatDistance, f as formatDuration, g as stepIndexForDistance, h as routeStep, i as activeReports, l as distanceMetres, m as routeProgress, n as PLACE_CATEGORIES, o as boundsOf, p as placeLabel, r as REPORTABLE_ISSUES, s as circlePolygon, t as ISSUE_LABELS, u as firstRoute } from "./map-BbBD7_Bt.mjs";
import { n as require_jsx_runtime, r as require_react } from "../_libs/react+tanstack__react-query.mjs";
import { n as PR, r as XR, t as Gz } from "../_libs/maplibre-gl.mjs";
//#region node_modules/.nitro/vite/services/ssr/assets/EtembeMap-BR0IijEv.js
var import_react = /* @__PURE__ */ __toESM(require_react());
var import_jsx_runtime = require_jsx_runtime();
Gz("/assets/maplibre-gl-worker-D_KrE9O9.js");
var DEFAULT_SERVICES = {
	style: "https://tiles.openfreemap.org/styles/liberty",
	photon: "https://photon.komoot.io",
	valhalla: "https://valhalla1.openstreetmap.de",
	osrm: "https://router.project-osrm.org"
};
var MODES = [
	{
		id: "driving",
		label: "Drive",
		profile: "driving"
	},
	{
		id: "walking",
		label: "Walk",
		profile: "foot"
	},
	{
		id: "cycling",
		label: "Cycle",
		profile: "bike"
	}
];
/** Reports that describe how the road is behaving right now. */
var TRAFFIC_CATEGORIES = [
	"traffic",
	"road",
	"flood",
	"water"
];
var AREA_STORAGE = "my-street:community-area";
var readArea = () => {
	try {
		const raw = localStorage.getItem(AREA_STORAGE);
		if (!raw) return {
			radius: 800,
			show: false
		};
		const parsed = JSON.parse(raw);
		return {
			radius: Math.max(100, Math.min(1e4, Number(parsed.radius) || 800)),
			show: Boolean(parsed.show)
		};
	} catch {
		return {
			radius: 800,
			show: false
		};
	}
};
/** Spoken and displayed instruction for a route step. */
var navText = (step) => {
	const action = step.maneuver.type.replaceAll("_", " ");
	const modifier = step.maneuver.modifier?.replaceAll("_", " ");
	return `${modifier ? `${modifier[0].toUpperCase()}${modifier.slice(1)} ` : ""}${action}${step.name ? ` onto ${step.name}` : ""}`;
};
var readServices = () => {
	try {
		const raw = localStorage.getItem("my-street:map-services");
		if (!raw) return { ...DEFAULT_SERVICES };
		const parsed = JSON.parse(raw);
		return {
			style: parsed.style?.trim() || DEFAULT_SERVICES.style,
			photon: parsed.photon?.trim().replace(/\/$/, "") || DEFAULT_SERVICES.photon,
			valhalla: parsed.valhalla?.trim().replace(/\/$/, "") || DEFAULT_SERVICES.valhalla,
			osrm: parsed.osrm?.trim().replace(/\/$/, "") || DEFAULT_SERVICES.osrm
		};
	} catch {
		return { ...DEFAULT_SERVICES };
	}
};
var coordsOf = (longitude, latitude) => ({
	latitude,
	longitude
});
async function geocode(query, services, near) {
	const params = new URLSearchParams({
		q: query,
		limit: "7"
	});
	if (near) {
		params.set("lat", String(near.latitude));
		params.set("lon", String(near.longitude));
	}
	const res = await fetch(`${services.photon}/api/?${params.toString()}`, { headers: { Accept: "application/json" } });
	if (!res.ok) throw new Error("Search is unavailable right now");
	return ((await res.json()).features ?? []).map((f) => {
		const point = f.geometry?.coordinates;
		const props = f.properties ?? {};
		if (!point) return null;
		const name = props["name"] ?? props["street"] ?? props["city"] ?? "Location";
		return {
			label: name,
			detail: [
				props["street"],
				props["district"],
				props["city"],
				props["state"],
				props["country"]
			].filter((part) => part && part !== name).join(" · "),
			coordinates: coordsOf(point[0], point[1])
		};
	}).filter((hit) => Boolean(hit));
}
async function reverseLabel(point, services) {
	try {
		const res = await fetch(`${services.photon}/reverse?lon=${point.longitude}&lat=${point.latitude}&limit=1`);
		if (!res.ok) return "";
		const props = (await res.json()).features?.[0]?.properties ?? {};
		return [
			props["street"],
			props["district"],
			props["city"]
		].filter(Boolean).join(", ");
	} catch {
		return "";
	}
}
function decodePolyline(encoded, precision = 6) {
	const factor = 10 ** precision;
	const points = [];
	let index = 0;
	let lat = 0;
	let lng = 0;
	while (index < encoded.length) {
		let result = 0;
		let shift = 0;
		let byte;
		do {
			byte = encoded.charCodeAt(index++) - 63;
			result |= (byte & 31) << shift;
			shift += 5;
		} while (byte >= 32);
		lat += result & 1 ? ~(result >> 1) : result >> 1;
		result = 0;
		shift = 0;
		do {
			byte = encoded.charCodeAt(index++) - 63;
			result |= (byte & 31) << shift;
			shift += 5;
		} while (byte >= 32);
		lng += result & 1 ? ~(result >> 1) : result >> 1;
		points.push([lng / factor, lat / factor]);
	}
	return points;
}
var VALHALLA_MANEUVER = {
	1: { type: "depart" },
	2: {
		type: "depart",
		modifier: "right"
	},
	3: {
		type: "depart",
		modifier: "left"
	},
	4: { type: "arrive" },
	5: {
		type: "arrive",
		modifier: "right"
	},
	6: {
		type: "arrive",
		modifier: "left"
	},
	7: { type: "new name" },
	8: { type: "continue" },
	9: {
		type: "turn",
		modifier: "left"
	},
	10: {
		type: "turn",
		modifier: "right"
	},
	11: { type: "merge" },
	12: {
		type: "roundabout",
		modifier: "left"
	},
	13: {
		type: "roundabout",
		modifier: "right"
	},
	14: {
		type: "turn",
		modifier: "left"
	},
	15: {
		type: "turn",
		modifier: "right"
	},
	16: {
		type: "keep",
		modifier: "left"
	},
	17: {
		type: "keep",
		modifier: "right"
	},
	18: {
		type: "ramp",
		modifier: "left"
	},
	19: {
		type: "ramp",
		modifier: "right"
	},
	20: {
		type: "ramp",
		modifier: "straight"
	},
	21: {
		type: "exit",
		modifier: "left"
	},
	22: {
		type: "exit",
		modifier: "right"
	},
	23: {
		type: "continue",
		modifier: "straight"
	},
	24: {
		type: "continue",
		modifier: "left"
	},
	25: {
		type: "continue",
		modifier: "right"
	},
	26: {
		type: "merge",
		modifier: "left"
	},
	27: {
		type: "merge",
		modifier: "right"
	}
};
async function fetchValhalla(from, to, mode, services) {
	const costing = mode === "walking" ? "pedestrian" : mode === "cycling" ? "bicycle" : "auto";
	const body = {
		locations: [{
			lat: from.latitude,
			lon: from.longitude
		}, {
			lat: to.latitude,
			lon: to.longitude
		}],
		costing,
		directions_options: { units: "kilometers" }
	};
	const url = `${services.valhalla}/route?json=${encodeURIComponent(JSON.stringify(body))}`;
	const res = await fetch(url, { headers: { Accept: "application/json" } });
	if (!res.ok) return null;
	const trip = (await res.json()).trip;
	if (!trip?.legs?.length) return null;
	const leg = trip.legs[0];
	const geometry = leg.shape ? decodePolyline(leg.shape, 6) : [];
	if (!geometry.length) return null;
	const steps = (leg.maneuvers ?? []).map((m) => ({
		distance: Math.round((m.length || 0) * 1e3),
		name: m.street_names?.join(", ") || m.instruction,
		maneuver: VALHALLA_MANEUVER[m.type] ?? { type: "continue" }
	}));
	return {
		options: [{
			distance: Math.round((trip.summary?.length || 0) * 1e3),
			duration: Math.round(trip.summary?.time || 0),
			geometry,
			steps
		}],
		note: mode === "driving" ? "Estimated from the road network via Valhalla, not live traffic." : "Estimated from the map's path network via Valhalla."
	};
}
async function fetchRoute(from, to, mode, services) {
	try {
		const result = await fetchValhalla(from, to, mode, services);
		if (result) return result;
	} catch {}
	const profile = MODES.find((m) => m.id === mode)?.profile ?? "driving";
	const url = `${services.osrm}/route/v1/${profile}/${from.longitude},${from.latitude};${to.longitude},${to.latitude}?overview=full&geometries=geojson&steps=true&alternatives=3`;
	const res = await fetch(url, { headers: { Accept: "application/json" } });
	if (!res.ok) {
		const detail = await res.text().catch(() => "");
		if (res.status === 400 && detail.toLowerCase().includes("profile")) throw new Error("This routing server only supports driving. Add a self-hosted OSRM or Valhalla URL in Map settings for walking and cycling.");
		throw new Error("The routing service did not answer. Try again, or use a self-hosted routing server.");
	}
	const body = await res.json();
	if (body.code && body.code !== "Ok") throw new Error(body.message ?? "No route found between these points.");
	const options = (body.routes ?? []).map((route) => firstRoute({ routes: [route] })).filter((route) => Boolean(route));
	if (!options.length) throw new Error("No route found between these points.");
	return {
		options,
		note: mode === "driving" ? "Estimated from the road network, not live traffic." : "Estimated from the map's path network."
	};
}
var categoryColor = (category) => category === "pharmacy" || category === "hospital" ? "#b5524b" : category === "restaurant" || category === "market" || category === "mama_put" ? "#c98a36" : category === "school" || category === "church" || category === "mosque" ? "#5e78ba" : category === "public_place" || category === "event" ? "#7158a3" : "#1ec9a1";
var issueColor = (type) => type === "free" ? "#1ec9a1" : type === "slow" || type === "accident" ? "#d9a03c" : type === "heavy" ? "#c2703c" : "#2b3a4a";
var asFeatures = (rows, point, properties) => ({
	type: "FeatureCollection",
	features: rows.flatMap((row) => {
		const p = point(row);
		return p ? [{
			type: "Feature",
			id: row.id,
			geometry: {
				type: "Point",
				coordinates: [p.longitude, p.latitude]
			},
			properties: {
				id: row.id,
				...properties(row)
			}
		}] : [];
	})
});
function EtembeMap() {
	const container = (0, import_react.useRef)(null);
	const map = (0, import_react.useRef)(null);
	const [services, setServices] = (0, import_react.useState)(() => typeof window === "undefined" ? { ...DEFAULT_SERVICES } : readServices());
	const [ready, setReady] = (0, import_react.useState)(false);
	const [error, setError] = (0, import_react.useState)("");
	const [communities, setCommunities] = (0, import_react.useState)([]);
	const [currentCommunity, setCurrentCommunity] = (0, import_react.useState)(null);
	const [places, setPlaces] = (0, import_react.useState)([]);
	const [reports, setReports] = (0, import_react.useState)([]);
	const [names, setNames] = (0, import_react.useState)(/* @__PURE__ */ new Map());
	const [photos, setPhotos] = (0, import_react.useState)(/* @__PURE__ */ new Map());
	const [filter, setFilter] = (0, import_react.useState)("all");
	const [query, setQuery] = (0, import_react.useState)("");
	const [searching, setSearching] = (0, import_react.useState)(false);
	const [hits, setHits] = (0, import_react.useState)(null);
	const [selected, setSelected] = (0, import_react.useState)(null);
	const [pending, setPending] = (0, import_react.useState)(null);
	const [listOpen, setListOpen] = (0, import_react.useState)(false);
	const [location, setLocation] = (0, import_react.useState)(null);
	const [locating, setLocating] = (0, import_react.useState)(false);
	const [notice, setNotice] = (0, import_react.useState)("");
	const [route, setRoute] = (0, import_react.useState)({
		start: null,
		end: null,
		startLabel: "",
		endLabel: "",
		mode: "driving",
		options: [],
		active: 0,
		loading: false,
		note: ""
	});
	const [areaRadius, setAreaRadius] = (0, import_react.useState)(() => typeof window === "undefined" ? 800 : readArea().radius);
	const [showArea, setShowArea] = (0, import_react.useState)(() => typeof window === "undefined" ? false : readArea().show);
	const [nav, setNav] = (0, import_react.useState)({
		active: false,
		step: 0,
		progress: 0
	});
	const navWatch = (0, import_react.useRef)(null);
	const spokenStep = (0, import_react.useRef)(-1);
	const routeRef = (0, import_react.useRef)(route);
	routeRef.current = route;
	const placesRef = (0, import_react.useRef)([]);
	placesRef.current = places;
	const reportsRef = (0, import_react.useRef)([]);
	reportsRef.current = reports;
	const centre = (0, import_react.useMemo)(() => {
		const points = places.map((p) => coordsOf(p.longitude, p.latitude));
		const reportPoints = reports.flatMap((r) => r.latitude != null && r.longitude != null ? [coordsOf(r.longitude, r.latitude)] : []);
		return communityCentre(points, reportPoints);
	}, [places, reports]);
	const communityName = (0, import_react.useMemo)(() => communities.find((c) => c.id === currentCommunity)?.name ?? "Your street", [communities, currentCommunity]);
	const loadData = (0, import_react.useCallback)(async () => {
		const { data: session } = await supabase.auth.getUser();
		if (!session.user) return;
		const { data: profile } = await supabase.from("profiles").select("community_id").eq("id", session.user.id).maybeSingle();
		setCurrentCommunity(profile?.community_id ?? null);
		const [membership, follows] = await Promise.all([supabase.from("memberships").select("community_id"), db.from("community_follows").select("community_id")]);
		const ids = [.../* @__PURE__ */ new Set([...(membership.data ?? []).map((m) => m.community_id), ...(follows.data ?? []).map((f) => f.community_id)])];
		if (!ids.length) {
			setPlaces([]);
			setReports([]);
			return;
		}
		const [communityRows, placeRows, businessRows, reportRows] = await Promise.all([
			supabase.from("communities").select("id,name,area").in("id", ids),
			supabase.from("community_places").select("id,community_id,name,category,description,location_label,latitude,longitude,hours,phone,photo_path").in("community_id", ids).order("name").limit(500),
			db.from("businesses").select("id,name,category,description,address_label,latitude,longitude,hours,phone,logo_path,catalogue_published").not("latitude", "is", null).limit(200),
			supabase.from("posts").select("id,community_id,author_id,body,category,issue_type,latitude,longitude,location_label,created_at").in("community_id", ids).not("issue_type", "is", null).gte("created_at", (/* @__PURE__ */ new Date(Date.now() - 6048e5)).toISOString()).order("created_at", { ascending: false }).limit(400)
		]);
		setCommunities(communityRows.data ?? []);
		const listed = (businessRows.data ?? []).map((business) => ({
			id: business.id,
			community_id: "",
			name: business.name,
			category: business.category,
			description: business.description,
			location_label: business.address_label || "Business on the map",
			latitude: business.latitude,
			longitude: business.longitude,
			hours: business.hours,
			phone: business.phone,
			photo_path: business.logo_path,
			business: true,
			catalogue: business.catalogue_published
		}));
		const placeList = [...placeRows.data ?? [], ...listed];
		setPlaces(placeList);
		const fresh = activeReports(reportRows.data ?? []).filter((r) => r.latitude != null && r.longitude != null && r.issue_type !== "checkpoint");
		setReports(fresh);
		const authorIds = [...new Set(fresh.map((r) => r.author_id))];
		if (authorIds.length) {
			const { data: people } = await db.from("profiles").select("id,display_name,username").in("id", authorIds);
			const nameMap = /* @__PURE__ */ new Map();
			(people ?? []).forEach((person) => {
				nameMap.set(person.id, person.display_name || person.username || "Neighbour");
			});
			setNames(nameMap);
		}
		const photoPaths = placeList.map((p) => p.photo_path).filter((p) => Boolean(p));
		if (photoPaths.length) setPhotos(await mediaUrls("place-photos", photoPaths));
		const centreNow = communityCentre(placeList.map((p) => coordsOf(p.longitude, p.latitude)), fresh.map((r) => coordsOf(r.longitude, r.latitude)));
		if (centreNow && map.current && !map.current.getSource("route")) map.current.easeTo({
			center: [centreNow.longitude, centreNow.latitude],
			zoom: 14,
			duration: 600
		});
	}, []);
	(0, import_react.useEffect)(() => {
		loadData();
	}, [loadData]);
	(0, import_react.useEffect)(() => {
		if (!container.current || map.current) return;
		let instance;
		try {
			instance = new XR({
				container: container.current,
				style: services.style,
				center: [3.3792, 6.5244],
				zoom: 14,
				attributionControl: false
			});
		} catch {
			setError("The map could not start on this device.");
			return;
		}
		map.current = instance;
		const observer = new ResizeObserver(() => instance.resize());
		if (container.current) observer.observe(container.current);
		requestAnimationFrame(() => instance.resize());
		const firstResize = window.setTimeout(() => instance.resize(), 400);
		instance.once("load", () => instance.resize());
		instance.addControl(new PR({ compact: true }), "bottom-right");
		instance.on("load", () => {
			instance.addSource("places", {
				type: "geojson",
				data: asFeatures([], () => null, () => ({})),
				cluster: true,
				clusterRadius: 46,
				clusterMaxZoom: 15
			});
			instance.addSource("reports", {
				type: "geojson",
				data: asFeatures([], () => null, () => ({})),
				cluster: true,
				clusterRadius: 40,
				clusterMaxZoom: 15
			});
			instance.addSource("route", {
				type: "geojson",
				data: asFeatures([], () => null, () => ({}))
			});
			instance.addSource("stops", {
				type: "geojson",
				data: asFeatures([], () => null, () => ({}))
			});
			instance.addSource("me", {
				type: "geojson",
				data: asFeatures([], () => null, () => ({}))
			});
			instance.addSource("area", {
				type: "geojson",
				data: {
					type: "FeatureCollection",
					features: []
				}
			});
			instance.addLayer({
				id: "route-line",
				type: "line",
				source: "route",
				layout: {
					"line-cap": "round",
					"line-join": "round"
				},
				paint: {
					"line-color": "#1ec9a1",
					"line-width": 5
				}
			});
			instance.addLayer({
				id: "route-casing",
				type: "line",
				source: "route",
				layout: {
					"line-cap": "round",
					"line-join": "round"
				},
				paint: {
					"line-color": "#0d3d31",
					"line-width": 8,
					"line-opacity": .25
				}
			});
			instance.addLayer({
				id: "area-fill",
				type: "fill",
				source: "area",
				paint: {
					"fill-color": "#1ec9a1",
					"fill-opacity": .07
				}
			});
			instance.addLayer({
				id: "area-line",
				type: "line",
				source: "area",
				paint: {
					"line-color": "#1ec9a1",
					"line-width": 1.5,
					"line-opacity": .7,
					"line-dasharray": [2, 2]
				}
			});
			instance.addLayer({
				id: "reports-cluster",
				type: "circle",
				source: "reports",
				filter: ["has", "point_count"],
				paint: {
					"circle-color": "#1b2b3f",
					"circle-radius": [
						"step",
						["get", "point_count"],
						15,
						5,
						19,
						20,
						23
					],
					"circle-opacity": .9,
					"circle-stroke-color": "#fff",
					"circle-stroke-width": 2
				}
			});
			instance.addLayer({
				id: "reports-cluster-count",
				type: "symbol",
				source: "reports",
				filter: ["has", "point_count"],
				layout: {
					"text-field": ["get", "point_count_abbreviated"],
					"text-size": 11,
					"text-font": ["Noto Sans Regular"]
				},
				paint: { "text-color": "#fff" }
			});
			instance.addLayer({
				id: "places-cluster",
				type: "circle",
				source: "places",
				filter: ["has", "point_count"],
				paint: {
					"circle-color": "#1ec9a1",
					"circle-radius": [
						"step",
						["get", "point_count"],
						16,
						8,
						20,
						30,
						25
					],
					"circle-stroke-color": "#fff",
					"circle-stroke-width": 2
				}
			});
			instance.addLayer({
				id: "places-cluster-count",
				type: "symbol",
				source: "places",
				filter: ["has", "point_count"],
				layout: {
					"text-field": ["get", "point_count_abbreviated"],
					"text-size": 11,
					"text-font": ["Noto Sans Regular"]
				},
				paint: { "text-color": "#08271f" }
			});
			instance.addLayer({
				id: "places-points",
				type: "circle",
				source: "places",
				filter: ["!", ["has", "point_count"]],
				paint: {
					"circle-color": ["get", "color"],
					"circle-radius": 7,
					"circle-stroke-color": "#fff",
					"circle-stroke-width": 2
				}
			});
			instance.addLayer({
				id: "places-labels",
				type: "symbol",
				source: "places",
				filter: ["!", ["has", "point_count"]],
				minzoom: 14,
				layout: {
					"text-field": ["get", "name"],
					"text-size": 10,
					"text-offset": [0, 1.2],
					"text-anchor": "top",
					"text-font": ["Noto Sans Regular"]
				},
				paint: {
					"text-color": "#132235",
					"text-halo-color": "#fff",
					"text-halo-width": 1.4
				}
			});
			instance.addLayer({
				id: "reports-points",
				type: "circle",
				source: "reports",
				filter: ["!", ["has", "point_count"]],
				paint: {
					"circle-color": ["get", "color"],
					"circle-radius": 8,
					"circle-stroke-color": "#fff",
					"circle-stroke-width": 2.5
				}
			});
			instance.addLayer({
				id: "route-stops",
				type: "circle",
				source: "stops",
				paint: {
					"circle-color": ["get", "color"],
					"circle-radius": 7,
					"circle-stroke-color": "#fff",
					"circle-stroke-width": 3
				}
			});
			instance.addLayer({
				id: "me-dot",
				type: "circle",
				source: "me",
				paint: {
					"circle-color": "#2e7cf6",
					"circle-radius": 7,
					"circle-stroke-color": "#fff",
					"circle-stroke-width": 3
				}
			});
			instance.on("click", "places-cluster", (event) => {
				const feature = instance.queryRenderedFeatures(event.point, { layers: ["places-cluster"] })[0];
				const clusterId = feature?.properties?.["cluster_id"];
				const source = instance.getSource("places");
				if (clusterId == null || !source) return;
				source.getClusterExpansionZoom(clusterId).then((zoom) => {
					const [lng, lat] = (feature?.geometry).coordinates;
					instance.easeTo({
						center: [lng, lat],
						zoom,
						duration: 400
					});
				});
			});
			instance.on("click", "reports-cluster", (event) => {
				const feature = instance.queryRenderedFeatures(event.point, { layers: ["reports-cluster"] })[0];
				const clusterId = feature?.properties?.["cluster_id"];
				const source = instance.getSource("reports");
				if (clusterId == null || !source) return;
				source.getClusterExpansionZoom(clusterId).then((zoom) => {
					const [lng, lat] = (feature?.geometry).coordinates;
					instance.easeTo({
						center: [lng, lat],
						zoom,
						duration: 400
					});
				});
			});
			instance.on("click", "places-points", (event) => {
				const id = event.features?.[0]?.properties?.["id"];
				if (!id) return;
				const place = placesRef.current.find((row) => row.id === id);
				if (place) setSelected({
					kind: "place",
					place
				});
			});
			instance.on("click", "reports-points", (event) => {
				const id = event.features?.[0]?.properties?.["id"];
				if (!id) return;
				const report = reportsRef.current.find((row) => row.id === id);
				if (report) setSelected({
					kind: "report",
					report
				});
			});
			for (const layer of [
				"places-cluster",
				"reports-cluster",
				"places-points",
				"reports-points"
			]) {
				instance.on("mouseenter", layer, () => instance.getCanvas().style.cursor = "pointer");
				instance.on("mouseleave", layer, () => instance.getCanvas().style.cursor = "");
			}
			instance.on("click", (event) => {
				if (instance.queryRenderedFeatures(event.point, { layers: [
					"places-points",
					"reports-points",
					"places-cluster",
					"reports-cluster"
				] }).length) return;
				setPending(coordsOf(event.lngLat.lng, event.lngLat.lat));
				setSelected(null);
				setHits(null);
			});
			setReady(true);
		});
		instance.on("error", (event) => {
			const message = event.error?.message ?? "";
			if (message.includes("style") || message.includes("tile")) setNotice("Map tiles could not load. Check your connection or set another style in Map settings.");
		});
		return () => {
			window.clearTimeout(firstResize);
			observer.disconnect();
			instance.remove();
			map.current = null;
			setReady(false);
		};
	}, []);
	(0, import_react.useEffect)(() => {
		const instance = map.current;
		if (!instance || !ready) return;
		instance.getSource("places")?.setData(asFeatures(places, (p) => coordsOf(p.longitude, p.latitude), (p) => ({
			id: p.id,
			name: p.name,
			category: p.category,
			color: categoryColor(p.category)
		})));
	}, [places, ready]);
	(0, import_react.useEffect)(() => {
		const instance = map.current;
		if (!instance || !ready) return;
		instance.getSource("reports")?.setData(asFeatures(filter === "traffic" ? reports.filter((r) => TRAFFIC_CATEGORIES.includes(r.category)) : reports, (r) => r.latitude != null && r.longitude != null ? coordsOf(r.longitude, r.latitude) : null, (r) => ({
			id: r.id,
			color: issueColor(r.issue_type ?? ""),
			issue: r.issue_type
		})));
	}, [
		reports,
		filter,
		ready
	]);
	(0, import_react.useEffect)(() => {
		const instance = map.current;
		if (!instance || !ready) return;
		const active = route.options[route.active];
		instance.getSource("route")?.setData(active ? {
			type: "FeatureCollection",
			features: [{
				type: "Feature",
				geometry: {
					type: "LineString",
					coordinates: active.geometry
				},
				properties: {}
			}]
		} : asFeatures([], () => null, () => ({})));
		instance.getSource("stops")?.setData(route.start && route.end ? {
			type: "FeatureCollection",
			features: [{
				type: "Feature",
				geometry: {
					type: "Point",
					coordinates: [route.start.longitude, route.start.latitude]
				},
				properties: { color: "#132235" }
			}, {
				type: "Feature",
				geometry: {
					type: "Point",
					coordinates: [route.end.longitude, route.end.latitude]
				},
				properties: { color: "#1ec9a1" }
			}]
		} : asFeatures([], () => null, () => ({})));
		if (active) {
			const [west, south, east, north] = boundsOf(active.geometry.map(([lng, lat]) => coordsOf(lat, lng))) ?? [
				0,
				0,
				0,
				0
			];
			instance.fitBounds([[west, south], [east, north]], {
				padding: {
					top: 90,
					bottom: 260,
					left: 40,
					right: 40
				},
				duration: 700
			});
		}
	}, [
		route.options,
		route.active,
		route.start,
		route.end,
		ready
	]);
	(0, import_react.useEffect)(() => {
		const instance = map.current;
		if (!instance || !ready) return;
		instance.getSource("area")?.setData(showArea && centre ? {
			type: "FeatureCollection",
			features: [{
				type: "Feature",
				geometry: {
					type: "Polygon",
					coordinates: [circlePolygon(centre, areaRadius)]
				},
				properties: {}
			}]
		} : {
			type: "FeatureCollection",
			features: []
		});
	}, [
		showArea,
		areaRadius,
		centre,
		ready
	]);
	(0, import_react.useEffect)(() => {
		const instance = map.current;
		if (!instance || !ready) return;
		instance.getSource("me")?.setData(asFeatures(location ? [{
			id: "me",
			...location
		}] : [], (p) => coordsOf(p.longitude, p.latitude), () => ({})));
	}, [location, ready]);
	(0, import_react.useEffect)(() => {
		const onVisible = () => {
			map.current?.resize();
			if (centre && map.current) map.current.easeTo({
				center: [centre.longitude, centre.latitude],
				zoom: 14,
				duration: 500
			});
		};
		window.addEventListener("my-street:map-visible", onVisible);
		return () => window.removeEventListener("my-street:map-visible", onVisible);
	}, [centre]);
	(0, import_react.useEffect)(() => {
		if (notice) toast(notice);
	}, [notice]);
	const locate = (0, import_react.useCallback)(() => {
		if (!navigator.geolocation) return toast("This device cannot share a location.");
		setLocating(true);
		navigator.geolocation.getCurrentPosition((position) => {
			const point = coordsOf(position.coords.longitude, position.coords.latitude);
			setLocation(point);
			setLocating(false);
			map.current?.easeTo({
				center: [point.longitude, point.latitude],
				zoom: 16,
				duration: 500
			});
		}, () => {
			setLocating(false);
			toast("Location was not shared. You can still search or tap the map.");
		}, {
			enableHighAccuracy: true,
			timeout: 1e4,
			maximumAge: 6e4
		});
	}, []);
	const runSearch = (0, import_react.useCallback)(async () => {
		const q = query.trim();
		if (q.length < 2) return toast("Type at least 2 letters.");
		const direct = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
		if (direct) {
			const point = coordsOf(Number(direct[2]), Number(direct[1]));
			if (Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180) {
				setHits([{
					label: "Dropped pin",
					detail: `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`,
					coordinates: point
				}]);
				map.current?.easeTo({
					center: [point.longitude, point.latitude],
					zoom: 16
				});
				return;
			}
		}
		setSearching(true);
		try {
			const results = await geocode(q, services, location ?? centre);
			setHits(results);
			if (!results.length) toast("Nothing matched that search.");
		} catch (err) {
			toast(err instanceof Error ? err.message : "Search failed. Check your connection.");
		} finally {
			setSearching(false);
		}
	}, [
		query,
		services,
		location,
		centre
	]);
	const planRoute = (0, import_react.useCallback)(async (from, to, mode, startLabel, endLabel) => {
		setRoute((r) => ({
			...r,
			start: from,
			end: to,
			startLabel,
			endLabel,
			mode,
			loading: true,
			note: ""
		}));
		try {
			const result = await fetchRoute(from, to, mode, services);
			setRoute((r) => ({
				...r,
				options: result.options,
				active: 0,
				loading: false,
				note: result.note
			}));
		} catch (err) {
			setRoute((r) => ({
				...r,
				options: [],
				loading: false,
				note: err instanceof Error ? err.message : "Routing failed."
			}));
		}
	}, [services]);
	const closeAndLocate = (0, import_react.useCallback)((destination, label) => {
		$("modalBackdrop").classList.add("hidden");
		if (!navigator.geolocation) return toast("This device cannot share a location.");
		navigator.geolocation.getCurrentPosition((position) => {
			const point = coordsOf(position.coords.longitude, position.coords.latitude);
			setLocation(point);
			planRoute(point, destination, routeRef.current.mode, "My location", label);
		}, () => toast("Location was not shared. Search a start instead."), { timeout: 1e4 });
	}, [planRoute]);
	const setDestination = (0, import_react.useCallback)((point, label) => {
		setHits(null);
		setSelected(null);
		const start = location ?? route.start;
		if (start) planRoute(start, point, routeRef.current.mode, location ? "My location" : routeRef.current.startLabel || "Start", label);
		else {
			setRoute((r) => ({
				...r,
				end: point,
				endLabel: label,
				options: [],
				note: "Tap “Use my location” or choose a starting point."
			}));
			openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">DIRECTIONS</p><h2>Where from?</h2>
           <p>Choose a starting point. Your location is only used when you allow it.</p>
           <div class="modal-actions"><button class="button-secondary" id="routeUseLocation">Use my location</button><button class="button-primary" id="routePickStart">Search a start</button></div>`, () => {
				$("routeUseLocation").onclick = () => closeAndLocate(point, label);
				$("routePickStart").onclick = () => {
					$("modalBackdrop").classList.add("hidden");
					setRoute((r) => ({
						...r,
						end: point,
						endLabel: label
					}));
					toast("Search a place, then choose “Start” on a result.");
				};
			});
		}
	}, [
		closeAndLocate,
		location,
		planRoute,
		route.start
	]);
	const changeMode = (mode) => {
		setRoute((r) => ({
			...r,
			mode
		}));
		if (route.start && route.end) planRoute(route.start, route.end, mode, route.startLabel, route.endLabel);
	};
	const stopNavigation = (0, import_react.useCallback)(() => {
		if (navWatch.current != null) navigator.geolocation.clearWatch(navWatch.current);
		navWatch.current = null;
		spokenStep.current = -1;
		setNav({
			active: false,
			step: 0,
			progress: 0
		});
	}, []);
	const startNavigation = (0, import_react.useCallback)(() => {
		if (!routeRef.current.options[routeRef.current.active]) return toast("Plan a route first.");
		if (!navigator.geolocation) return toast("Turn-by-turn guidance needs a device that can share a location.");
		spokenStep.current = -1;
		setNav({
			active: true,
			step: 0,
			progress: 0
		});
		if (navWatch.current != null) navigator.geolocation.clearWatch(navWatch.current);
		navWatch.current = navigator.geolocation.watchPosition((position) => {
			const point = coordsOf(position.coords.longitude, position.coords.latitude);
			setLocation(point);
			const current = routeRef.current.options[routeRef.current.active];
			if (!current) return;
			const progress = routeProgress(current.geometry, point);
			setNav((state) => state.active ? {
				...state,
				step: stepIndexForDistance(current.steps, progress),
				progress
			} : state);
			map.current?.easeTo({
				center: [point.longitude, point.latitude],
				zoom: 17,
				duration: 700
			});
		}, () => toast("Location was not shared, so guidance cannot follow you. The steps are still listed."), {
			enableHighAccuracy: true,
			maximumAge: 2e3,
			timeout: 12e3
		});
	}, []);
	(0, import_react.useEffect)(() => () => {
		if (navWatch.current != null) navigator.geolocation.clearWatch(navWatch.current);
		navWatch.current = null;
	}, []);
	const reportIssue = () => {
		const point = pending ?? location ?? centre ?? coordsOf(7.4893, 9.0579);
		openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">COMMUNITY REPORT</p><h2>What is happening?</h2>
       <p>Reports are shown for a short time and only as an approximate area — never your exact address.</p>
       <form id="reportForm"><div class="modal-field"><label for="reportIssue">TYPE</label><select id="reportIssue">${REPORTABLE_ISSUES.map((issue) => `<option value="${issue}">${ISSUE_LABELS[issue]}</option>`).join("")}</select></div>
       <div class="modal-field"><label for="reportBody">DESCRIPTION</label><textarea id="reportBody" maxlength="1000" required placeholder="e.g. Flood water across the road near the junction"></textarea></div>
       <div class="modal-field"><label for="reportPlace">AREA (NO HOUSE NUMBERS)</label><input id="reportPlace" maxlength="120" required /></div>
       <p class="modal-note">Never post someone's home address, and never report police or security checkpoints.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Send report</button></div></form>`, () => {
			const placeInput = $("reportPlace");
			if (!placeInput.value) reverseLabel(point, services).then((label) => placeInput.value = label || "Approximate area");
			$("reportForm").onsubmit = async (event) => {
				event.preventDefault();
				const approximate = approximateLocation(point.latitude, point.longitude);
				const { error: err } = await supabase.rpc("report_map_issue", {
					_issue_type: $("reportIssue").value,
					_body: $("reportBody").value.trim(),
					_latitude: approximate.latitude,
					_longitude: approximate.longitude,
					_location_label: $("reportPlace").value.trim()
				});
				if (err) return toast(err.message);
				$("modalBackdrop").classList.add("hidden");
				toast("Report shared with your street.");
				setPending(null);
				await loadData();
			};
		});
	};
	const addPlace = (point) => {
		const community = currentCommunity ?? communities[0]?.id;
		if (!community) return toast("Pick your community first.");
		openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">${esc(communityName.toUpperCase())}</p><h2>Add a place</h2>
       <p>Shops, businesses, pharmacies, schools, markets and public places help the whole street.</p>
       <form id="placeForm"><div class="modal-field"><label for="placeName">NAME</label><input id="placeName" maxlength="100" required /></div>
       <div class="modal-field"><label for="placeCategory">CATEGORY</label><select id="placeCategory">${PLACE_CATEGORIES.filter((c) => c.id !== "all").map((c) => `<option value="${c.id}">${c.label}</option>`).join("")}</select></div>
       <div class="modal-field"><label for="placeArea">STREET OR LANDMARK</label><input id="placeArea" maxlength="160" required /></div>
       <div class="modal-field"><label for="placeDescription">DESCRIPTION</label><textarea id="placeDescription" maxlength="1000" placeholder="What can people find here?"></textarea></div>
       <div class="modal-field"><label for="placeHours">OPENING HOURS</label><input id="placeHours" maxlength="160" placeholder="e.g. Mon–Sat, 8am–7pm" /></div>
       <div class="modal-field"><label for="placePhone">PHONE (OPTIONAL, PUBLIC)</label><input id="placePhone" maxlength="30" inputmode="tel" /></div>
       <div class="modal-field"><label for="placePhoto">PHOTO (OPTIONAL)</label><input id="placePhoto" type="file" accept="image/*" /></div>
       <p class="modal-note">Only add a business or public place — never a private home address.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Add place</button></div></form>`, () => {
			reverseLabel(point, services).then((label) => {
				const area = $("placeArea");
				if (!area.value) area.value = label || "Approximate area";
			});
			$("placeForm").onsubmit = async (event) => {
				event.preventDefault();
				const file = $("placePhoto").files?.[0] ?? null;
				let photoPath = null;
				if (file) {
					const path = `${community}/${crypto.randomUUID()}.${file.name.split(".").pop() ?? "jpg"}`;
					const upload = await uploadMedia("place-photos", path, file, { contentType: file.type });
					if (upload.error || !upload.url) return toast("The photo could not be uploaded. Try without it.");
					photoPath = upload.url;
				}
				const { error: err } = await supabase.from("community_places").insert({
					community_id: community,
					name: $("placeName").value.trim(),
					category: $("placeCategory").value,
					description: $("placeDescription").value.trim(),
					location_label: $("placeArea").value.trim(),
					latitude: point.latitude,
					longitude: point.longitude,
					hours: $("placeHours").value.trim(),
					phone: $("placePhone").value.trim(),
					photo_path: photoPath
				});
				if (err) return toast(err.message);
				$("modalBackdrop").classList.add("hidden");
				toast("Place added to the map.");
				setPending(null);
				await loadData();
			};
		});
	};
	const saveOfflineArea = (0, import_react.useCallback)(async () => {
		if (!("caches" in window)) return toast("This browser cannot store the map offline.");
		const instance = map.current;
		if (!instance) return toast("Open the map before saving an area.");
		toast("Saving this area for offline use…");
		try {
			const bounds = instance.getBounds();
			const style = await (await fetch(services.style)).json();
			const templates = Object.values(style.sources ?? {}).flatMap((source) => source.tiles ?? []);
			if (!templates.length) return toast("This map style cannot be preloaded. Tiles still cache as you view them.");
			const cache = await caches.open("my-street-map-v1");
			const urls = /* @__PURE__ */ new Set();
			const toTile = (latitude, longitude, zoom) => {
				const scale = 2 ** zoom;
				const lat = latitude * Math.PI / 180;
				return {
					x: Math.floor((longitude + 180) / 360 * scale),
					y: Math.floor((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 * scale)
				};
			};
			for (const template of templates) for (let zoom = 13; zoom <= 15; zoom += 1) {
				const west = toTile(0, bounds.getWest(), zoom).x;
				const east = toTile(0, bounds.getEast(), zoom).x;
				const north = toTile(bounds.getNorth(), 0, zoom).y;
				const south = toTile(bounds.getSouth(), 0, zoom).y;
				for (let x = west; x <= east; x += 1) for (let y = north; y <= south; y += 1) urls.add(template.replace("{z}", String(zoom)).replace("{x}", String(x)).replace("{y}", String(y)));
			}
			const list = [...urls].slice(0, 300);
			let saved = 0;
			for (const url of list) try {
				const response = await fetch(url);
				if (response.ok) {
					await cache.put(url, response.clone());
					saved += 1;
				}
			} catch {}
			await cache.add(services.style).catch(() => void 0);
			toast(`Saved ${saved} map tiles for this area. Search and routing still need a connection.`);
		} catch {
			toast("The area could not be saved. Check your connection and try again.");
		}
	}, [services.style]);
	const openSettings = () => {
		openModal(`<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">MAP SOURCES</p><h2>Map settings</h2>
       <p>MY STREET uses OpenStreetMap data through open services. You can point these at your own self-hosted servers.</p>
       <div class="modal-field"><label for="styleUrl">MAP STYLE URL</label><input id="styleUrl" value="${esc(services.style)}" /></div>
       <div class="modal-field"><label for="photonUrl">SEARCH (PHOTON) URL</label><input id="photonUrl" value="${esc(services.photon)}" /></div>
       <div class="modal-field"><label for="valhallaUrl">ROUTING (VALHALLA) URL</label><input id="valhallaUrl" value="${esc(services.valhalla)}" /></div>
       <div class="modal-field"><label for="osrmUrl">ROUTING (OSRM FALLBACK) URL</label><input id="osrmUrl" value="${esc(services.osrm)}" /></div>
       <div class="modal-field"><label for="areaRadiusInput">COMMUNITY AREA RADIUS (METRES)</label><input id="areaRadiusInput" type="number" min="100" max="10000" step="100" value="${areaRadius}" /></div>
       <label class="radio-choice"><input type="checkbox" id="showAreaInput" ${showArea ? "checked" : ""} /> Show the approximate community area</label>
       <p class="modal-note">Public OSM demo servers are shared, rate-limited and not guaranteed. Heavy use needs your own servers. The community area is a circle around what your street has mapped — not an official boundary.</p>
       <button class="button-secondary full-width" id="saveOffline" type="button">Save this area for offline use</button>
       <div class="modal-actions"><button class="button-secondary" id="resetServices">Reset</button><button class="button-primary" id="saveServices">Save</button></div>`, () => {
			$("saveOffline").onclick = () => void saveOfflineArea();
			$("resetServices").onclick = () => {
				localStorage.removeItem("my-street:map-services");
				setServices({ ...DEFAULT_SERVICES });
				$("modalBackdrop").classList.add("hidden");
				toast("Map sources reset.");
			};
			$("saveServices").onclick = () => {
				const next = {
					style: $("styleUrl").value.trim() || DEFAULT_SERVICES.style,
					photon: $("photonUrl").value.trim().replace(/\/$/, "") || DEFAULT_SERVICES.photon,
					valhalla: $("valhallaUrl").value.trim().replace(/\/$/, "") || DEFAULT_SERVICES.valhalla,
					osrm: $("osrmUrl").value.trim().replace(/\/$/, "") || DEFAULT_SERVICES.osrm
				};
				const radius = Math.max(100, Math.min(1e4, Number($("areaRadiusInput").value || 800)));
				const show = $("showAreaInput").checked;
				localStorage.setItem(AREA_STORAGE, JSON.stringify({
					radius,
					show
				}));
				setAreaRadius(radius);
				setShowArea(show);
				localStorage.setItem("my-street:map-services", JSON.stringify(next));
				setServices(next);
				$("modalBackdrop").classList.add("hidden");
				toast("Map sources saved. Reload the map to apply the style.");
			};
		});
	};
	const shownPlaces = (0, import_react.useMemo)(() => filter === "all" ? places : places.filter((p) => p.category === filter), [places, filter]);
	const nearby = (0, import_react.useMemo)(() => {
		const origin = location ?? centre;
		return shownPlaces.map((place) => ({
			...place,
			metres: origin ? distanceMetres(origin, coordsOf(place.longitude, place.latitude)) : Number.POSITIVE_INFINITY
		})).sort((a, b) => a.metres - b.metres);
	}, [
		shownPlaces,
		location,
		centre
	]);
	const activeRoute = route.options[route.active] ?? null;
	const shownReports = (0, import_react.useMemo)(() => filter === "traffic" ? reports.filter((r) => TRAFFIC_CATEGORIES.includes(r.category)) : reports, [reports, filter]);
	const visibleReports = (0, import_react.useMemo)(() => shownReports.filter((r) => filter === "all" || filter === "reports" || filter === "traffic" || r.category === filter), [shownReports, filter]);
	(0, import_react.useEffect)(() => {
		if (!nav.active || !activeRoute) return;
		const step = activeRoute.steps[nav.step];
		if (!step || spokenStep.current === nav.step) return;
		spokenStep.current = nav.step;
		if (!("speechSynthesis" in window)) return;
		try {
			window.speechSynthesis.cancel();
			window.speechSynthesis.speak(new SpeechSynthesisUtterance(navText(step)));
		} catch {}
	}, [
		nav.active,
		nav.step,
		activeRoute
	]);
	const navRemaining = activeRoute ? Math.max(0, activeRoute.distance - nav.progress) : 0;
	const navRemainingTime = activeRoute && activeRoute.distance > 0 ? activeRoute.duration * navRemaining / activeRoute.distance : 0;
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "etembe-map",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				ref: container,
				className: "etembe-map-canvas",
				"aria-label": "Community map",
				role: "application"
			}),
			!ready && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
				className: "map-status",
				children: error || "Loading the map…"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "map-top-stack",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", {
					className: "map-search",
					onSubmit: (event) => {
						event.preventDefault();
						runSearch();
					},
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", {
							viewBox: "0 0 24 24",
							"aria-hidden": "true",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", {
								cx: "11",
								cy: "11",
								r: "7"
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "m16 16 4 4" })]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", {
							value: query,
							onChange: (event) => setQuery(event.target.value),
							placeholder: `Search ${communityName}, streets, businesses`,
							"aria-label": "Search the map",
							autoComplete: "off"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "submit",
							"aria-label": "Search",
							disabled: searching,
							children: searching ? "…" : "Go"
						})
					]
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "map-chips",
					role: "tablist",
					"aria-label": "Map categories",
					children: [PLACE_CATEGORIES.map((category) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						role: "tab",
						"aria-selected": filter === category.id,
						className: `map-chip ${filter === category.id ? "selected" : ""}`,
						onClick: () => setFilter(category.id),
						children: category.label
					}, category.id)), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						role: "tab",
						"aria-selected": filter === "traffic",
						className: `map-chip ${filter === "traffic" ? "selected" : ""}`,
						onClick: () => setFilter("traffic"),
						children: "Traffic"
					})]
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "map-controls",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						"aria-label": "Use my location",
						onClick: locate,
						className: locating ? "on" : "",
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", {
							viewBox: "0 0 24 24",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", {
								cx: "12",
								cy: "12",
								r: "3.2"
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M12 2v3m0 14v3M2 12h3m14 0h3" })]
						})
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						"aria-label": "Zoom in",
						onClick: () => map.current?.zoomIn(),
						children: "+"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						"aria-label": "Zoom out",
						onClick: () => map.current?.zoomOut(),
						children: "−"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						"aria-label": "Map list",
						onClick: () => setListOpen((open) => !open),
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("svg", {
							viewBox: "0 0 24 24",
							children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M4 6h16M4 12h16M4 18h10" })
						})
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						"aria-label": "Map settings",
						onClick: openSettings,
						children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", {
							viewBox: "0 0 24 24",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", {
								cx: "12",
								cy: "12",
								r: "3"
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.5-2.3 1a7 7 0 0 0-2-1.2L14.2 3h-4l-.4 2.6a7 7 0 0 0-2 1.2l-2.3-1-2 3.5 2 1.5a7 7 0 0 0 0 2.4l-2 1.5 2 3.5 2.3-1a7 7 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7 7 0 0 0 2-1.2l2.3 1 2-3.5-2-1.5c.1-.4.1-.8.1-1.2Z" })]
						})
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "map-report-row",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
					type: "button",
					className: "map-report-button",
					onClick: reportIssue,
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "status-dot" }), " Report a problem"]
				}), pending && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "map-pending",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
							pending.latitude.toFixed(4),
							", ",
							pending.longitude.toFixed(4)
						] }),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							onClick: () => addPlace(pending),
							children: "Add place"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							onClick: () => setDestination(pending, "Dropped pin"),
							children: "Directions"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							"aria-label": "Clear pin",
							onClick: () => setPending(null),
							children: "×"
						})
					]
				})]
			}),
			hits && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "map-sheet",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "map-sheet-head",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "Search results" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						onClick: () => setHits(null),
						"aria-label": "Close results",
						children: "×"
					})]
				}), hits.length ? hits.map((hit, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "community-row",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: esc(hit.label) }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("small", { children: esc(hit.detail || `${hit.coordinates.latitude.toFixed(4)}, ${hit.coordinates.longitude.toFixed(4)}`) })] }),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "connect-button",
							onClick: () => {
								map.current?.easeTo({
									center: [hit.coordinates.longitude, hit.coordinates.latitude],
									zoom: 16,
									duration: 500
								});
								setDestination(hit.coordinates, hit.label);
							},
							children: "Go"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "connect-button",
							onClick: () => {
								setRoute((r) => ({
									...r,
									start: hit.coordinates,
									startLabel: hit.label
								}));
								setHits(null);
								toast("Starting point set.");
							},
							children: "Start"
						})
					]
				}, `${hit.label}-${index}`)) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
					className: "tiny-note",
					children: "Nothing found. Try a street, landmark or business name."
				})]
			}),
			(route.end || route.options.length > 0) && !nav.active && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "map-sheet map-route-sheet",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "map-sheet-head",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: route.start ? `${route.startLabel || "Start"} → ${route.endLabel || "Destination"}` : "Directions" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							"aria-label": "Cancel route",
							onClick: () => setRoute({
								start: null,
								end: null,
								startLabel: "",
								endLabel: "",
								mode: route.mode,
								options: [],
								active: 0,
								loading: false,
								note: ""
							}),
							children: "×"
						})]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
						className: "map-modes",
						role: "tablist",
						"aria-label": "Travel mode",
						children: MODES.map((mode) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							role: "tab",
							"aria-selected": route.mode === mode.id,
							className: `map-mode ${route.mode === mode.id ? "selected" : ""}`,
							onClick: () => changeMode(mode.id),
							children: mode.label
						}, mode.id))
					}),
					route.loading && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "tiny-note",
						children: "Calculating the route…"
					}),
					route.note && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "tiny-note",
						children: route.note
					}),
					activeRoute && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
						/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "map-route-summary",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: formatDuration(activeRoute.duration) }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: formatDistance(activeRoute.distance) })] }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
								className: "map-route-actions",
								children: [
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
										type: "button",
										className: "button-primary",
										onClick: startNavigation,
										children: "Start"
									}),
									/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
										type: "button",
										className: "connect-button",
										onClick: () => {
											if (!route.start || !route.end) return;
											planRoute(route.start, route.end, route.mode, route.startLabel, route.endLabel);
										},
										children: "Recalculate"
									}),
									location && route.end && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
										type: "button",
										className: "connect-button",
										onClick: () => void planRoute(location, route.end, route.mode, "My location", route.endLabel),
										children: "From here"
									})
								]
							})]
						}),
						route.options.length > 1 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
							className: "map-chips map-alternatives",
							children: route.options.map((option, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
								type: "button",
								className: `map-chip ${route.active === index ? "selected" : ""}`,
								onClick: () => setRoute((r) => ({
									...r,
									active: index
								})),
								children: [
									index === 0 ? "Fastest" : `Alt ${index}`,
									" · ",
									formatDuration(option.duration)
								]
							}, index))
						}),
						/* @__PURE__ */ (0, import_jsx_runtime.jsx)("ol", {
							className: "map-steps",
							children: activeRoute.steps.slice(0, 40).map((step, index) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("li", { children: esc(routeStep({
								distance: step.distance,
								name: step.name,
								maneuver: step.maneuver
							})) }, index))
						})
					] })
				]
			}),
			nav.active && activeRoute && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "map-sheet map-route-sheet map-nav-sheet",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "map-sheet-head",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "Turn-by-turn" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							"aria-label": "End guidance",
							onClick: stopNavigation,
							children: "×"
						})]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "map-nav-instruction",
						children: esc(navText(activeRoute.steps[nav.step] ?? { maneuver: { type: "continue" } }))
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
						className: "tiny-note",
						children: [
							"Step ",
							Math.min(nav.step + 1, activeRoute.steps.length),
							" of ",
							activeRoute.steps.length,
							" · ",
							formatDistance(navRemaining),
							" left · ",
							formatDuration(navRemainingTime)
						]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "tiny-note",
						children: "Guidance follows your device location while this is open. Route times are estimates, not live traffic."
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "map-actions",
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: "button-secondary",
								onClick: () => setNav((state) => ({
									...state,
									step: Math.max(0, state.step - 1)
								})),
								children: "Previous"
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: "button-secondary",
								onClick: () => setNav((state) => ({
									...state,
									step: Math.min(activeRoute.steps.length - 1, state.step + 1)
								})),
								children: "Next"
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: "button-secondary",
								onClick: () => {
									const step = activeRoute.steps[nav.step];
									if (!step || !("speechSynthesis" in window)) return;
									window.speechSynthesis.cancel();
									window.speechSynthesis.speak(new SpeechSynthesisUtterance(navText(step)));
								},
								children: "Speak"
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: "button-primary",
								onClick: stopNavigation,
								children: "End"
							})
						]
					})
				]
			}),
			selected && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "map-sheet",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "map-sheet-head",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: selected.kind === "place" ? selected.place.name : ISSUE_LABELS[selected.report.issue_type ?? "slow"] ?? "Report" }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						"aria-label": "Close details",
						onClick: () => setSelected(null),
						children: "×"
					})]
				}), selected.kind === "place" ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "map-place-row",
						children: [selected.place.photo_path && photos.get(selected.place.photo_path) ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("img", {
							src: photos.get(selected.place.photo_path),
							alt: selected.place.name,
							className: "map-place-photo"
						}) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: `avatar ${avatarClass(selected.place.name)}`,
							children: esc(initials(selected.place.name))
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "map-item-copy",
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: esc(placeLabel(selected.place.category)) }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("small", { children: [esc(selected.place.location_label), selected.place.hours ? ` · ${esc(selected.place.hours)}` : ""] })]
						})]
					}),
					selected.place.description && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "map-detail-text",
						children: esc(selected.place.description)
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "map-actions",
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: "button-secondary",
								onClick: () => setDestination(coordsOf(selected.place.longitude, selected.place.latitude), selected.place.name),
								children: "Directions"
							}),
							selected.place.phone && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("a", {
								className: "button-secondary",
								href: `tel:${selected.place.phone}`,
								children: "Call"
							}),
							selected.place.business && selected.place.catalogue && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: "button-primary",
								onClick: () => {
									const id = selected.place.id;
									setSelected(null);
									window.dispatchEvent(new CustomEvent("my-street:open-catalogue", { detail: id }));
								},
								children: "Catalogue"
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: "button-secondary",
								onClick: () => {
									map.current?.easeTo({
										center: [selected.place.longitude, selected.place.latitude],
										zoom: 17,
										duration: 500
									});
									setSelected(null);
								},
								children: "Show on map"
							})
						]
					})
				] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "map-detail-text",
						children: esc(selected.report.body)
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
						className: "tiny-note",
						children: [
							esc(selected.report.location_label ?? "Approximate area"),
							" · ",
							timeAgo(selected.report.created_at),
							" ·",
							" ",
							names.get(selected.report.author_id) ?? "Neighbour"
						]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
						className: "tiny-note",
						children: "Community reports are temporary and disappear automatically so they are not mistaken for live information."
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "map-actions",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "button-secondary",
							onClick: () => setDestination(coordsOf(selected.report.longitude ?? 0, selected.report.latitude ?? 0), selected.report.location_label ?? "Report"),
							children: "Directions"
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
							type: "button",
							className: "button-secondary",
							onClick: async () => {
								if (!await confirmAction("Report this post", "Send this community report to moderators?", "Report")) return;
								const { error: err } = await db.rpc("report_content", {
									_entity: "post",
									_entity_id: selected.report.id,
									_reason: "Community report looks wrong or unsafe"
								});
								toast(err ? err.message : "Thanks. Moderators will review it.");
							},
							children: "Report"
						})]
					})
				] })]
			}),
			listOpen && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "map-sheet map-list-sheet",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "map-sheet-head",
					children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("strong", { children: [
						communityName,
						" · ",
						nearby.length,
						" places"
					] }), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						"aria-label": "Close list",
						onClick: () => setListOpen(false),
						children: "×"
					})]
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "map-list-scroll",
					children: [visibleReports.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "map-list-group",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "eyebrow",
							children: "CURRENT REPORTS"
						}), visibleReports.slice(0, 8).map((report) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							className: "conversation-row map-item map-item-issue",
							onClick: () => {
								setSelected({
									kind: "report",
									report
								});
								setListOpen(false);
								if (report.latitude != null && report.longitude != null) map.current?.easeTo({
									center: [report.longitude, report.latitude],
									zoom: 16
								});
							},
							children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
								className: "avatar amber",
								children: "!"
							}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
								className: "map-item-copy",
								children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: ISSUE_LABELS[report.issue_type ?? "slow"] }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("small", { children: [
									report.location_label ?? "Approximate area",
									" · ",
									timeAgo(report.created_at)
								] })]
							})]
						}, report.id))]
					}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "map-list-group",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
							className: "eyebrow",
							children: "NEARBY PLACES"
						}), nearby.length ? nearby.map((place) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							className: "conversation-row map-item",
							onClick: () => {
								setSelected({
									kind: "place",
									place
								});
								setListOpen(false);
								map.current?.easeTo({
									center: [place.longitude, place.latitude],
									zoom: 16
								});
							},
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									className: `avatar ${avatarClass(place.name)}`,
									children: esc(initials(place.name))
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
									className: "map-item-copy",
									children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: place.name }), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("small", { children: [
										placeLabel(place.category),
										" · ",
										place.location_label
									] })]
								}),
								Number.isFinite(place.metres) && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									className: "distance",
									children: formatDistance(place.metres)
								})
							]
						}, place.id)) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
							className: "tiny-note",
							children: "No places yet. Tap the map to add a shop or public place."
						})]
					})]
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", {
				className: "map-attribution",
				children: "© OpenStreetMap contributors · OpenFreeMap · Photon · OSRM. Route times are estimates, not live traffic. The community area is an approximate circle, not an official boundary."
			}),
			location && nearby.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("p", {
				className: "map-privacy-note",
				children: [
					"Showing ",
					withinRadius(location, nearby.slice(0, 3).map((p) => ({
						id: p.id,
						latitude: p.latitude,
						longitude: p.longitude
					})), 5e3).length > 0 ? "what is around you" : "your community",
					" ",
					"— your exact location is never published."
				]
			})
		]
	});
}
//#endregion
export { EtembeMap as default };
