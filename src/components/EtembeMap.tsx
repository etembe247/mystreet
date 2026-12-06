import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
/* Vite serves the MapLibre dependency from a bundled chunk, so the library's
   default sibling worker URL does not exist. Import the worker through Vite so
   the map actually parses tiles on the deployed site. */
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

maplibregl.setWorkerUrl(maplibreWorkerUrl);

import { supabase } from "@/integrations/supabase/client";
import { db } from "@/integrations/supabase/db";
import { mediaUrls, uploadMedia } from "@/mesh/storage";
import {
  activeReports,
  approximateLocation,
  boundsOf,
  circlePolygon,
  communityCentre,
  distanceMetres,
  firstRoute,
  formatDistance,
  formatDuration,
  ISSUE_LABELS,
  PLACE_CATEGORIES,
  placeLabel,
  REPORTABLE_ISSUES,
  routeProgress,
  routeStep,
  stepIndexForDistance,
  withinRadius,
  type Coordinates,
  type IssueType,
  type MapPlace,
  type MapReport,
  type OsrmRoute,
  type RouteResult,
} from "@/mesh/map";
import { $, avatarClass, confirmAction, esc, initials, openModal, toast, timeAgo } from "@/mesh/ui";

/* Endpoints are swappable: set a self-hosted service in Map settings. */
const DEFAULT_SERVICES = {
  style: "https://tiles.openfreemap.org/styles/liberty",
  photon: "https://photon.komoot.io",
  valhalla: "https://valhalla1.openstreetmap.de",
  osrm: "https://router.project-osrm.org",
};
type Services = typeof DEFAULT_SERVICES;

const MODES = [
  { id: "driving", label: "Drive", profile: "driving" },
  { id: "walking", label: "Walk", profile: "foot" },
  { id: "cycling", label: "Cycle", profile: "bike" },
] as const;
type ModeId = (typeof MODES)[number]["id"];

/** Reports that describe how the road is behaving right now. */
const TRAFFIC_CATEGORIES = ["traffic", "road", "flood", "water"];
const AREA_STORAGE = "my-street:community-area";

const readArea = (): { radius: number; show: boolean } => {
  try {
    const raw = localStorage.getItem(AREA_STORAGE);
    if (!raw) return { radius: 800, show: false };
    const parsed = JSON.parse(raw) as { radius?: number; show?: boolean };
    return { radius: Math.max(100, Math.min(10_000, Number(parsed.radius) || 800)), show: Boolean(parsed.show) };
  } catch {
    return { radius: 800, show: false };
  }
};

/** Spoken and displayed instruction for a route step. */
const navText = (step: { name?: string | undefined; maneuver: { type: string; modifier?: string } }) => {
  const action = step.maneuver.type.replaceAll("_", " ");
  const modifier = step.maneuver.modifier?.replaceAll("_", " ");
  return `${modifier ? `${modifier[0]!.toUpperCase()}${modifier.slice(1)} ` : ""}${action}${step.name ? ` onto ${step.name}` : ""}`;
};

type GeocodeHit = {
  label: string;
  detail: string;
  coordinates: Coordinates;
};
type Community = { id: string; name: string; area: string };
type MapPlaceView = MapPlace & { business?: boolean; catalogue?: boolean };
type Selected = { kind: "place"; place: MapPlaceView } | { kind: "report"; report: MapReport };
type RouteState = {
  start: Coordinates | null;
  end: Coordinates | null;
  startLabel: string;
  endLabel: string;
  mode: ModeId;
  options: RouteResult[];
  active: number;
  loading: boolean;
  note: string;
};

const readServices = (): Services => {
  try {
    const raw = localStorage.getItem("my-street:map-services");
    if (!raw) return { ...DEFAULT_SERVICES };
    const parsed = JSON.parse(raw) as Partial<Services>;
    return {
      style: parsed.style?.trim() || DEFAULT_SERVICES.style,
      photon: parsed.photon?.trim().replace(/\/$/, "") || DEFAULT_SERVICES.photon,
      valhalla: parsed.valhalla?.trim().replace(/\/$/, "") || DEFAULT_SERVICES.valhalla,
      osrm: parsed.osrm?.trim().replace(/\/$/, "") || DEFAULT_SERVICES.osrm,
    };
  } catch {
    return { ...DEFAULT_SERVICES };
  }
};

const coordsOf = (longitude: number, latitude: number): Coordinates => ({ latitude, longitude });

async function geocode(query: string, services: Services, near?: Coordinates | null): Promise<GeocodeHit[]> {
  const params = new URLSearchParams({ q: query, limit: "7" });
  if (near) {
    params.set("lat", String(near.latitude));
    params.set("lon", String(near.longitude));
  }
  const res = await fetch(`${services.photon}/api/?${params.toString()}`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("Search is unavailable right now");
  const body = (await res.json()) as {
    features?: {
      geometry?: { coordinates?: [number, number] };
      properties?: Record<string, string | undefined>;
    }[];
  };
  return (body.features ?? [])
    .map((f) => {
      const point = f.geometry?.coordinates;
      const props = f.properties ?? {};
      if (!point) return null;
      const name = props["name"] ?? props["street"] ?? props["city"] ?? "Location";
      const detail = [props["street"], props["district"], props["city"], props["state"], props["country"]]
        .filter((part) => part && part !== name)
        .join(" · ");
      return { label: name, detail, coordinates: coordsOf(point[0], point[1]) } satisfies GeocodeHit;
    })
    .filter((hit): hit is GeocodeHit => Boolean(hit));
}

async function reverseLabel(point: Coordinates, services: Services): Promise<string> {
  try {
    const res = await fetch(`${services.photon}/reverse?lon=${point.longitude}&lat=${point.latitude}&limit=1`);
    if (!res.ok) return "";
    const body = (await res.json()) as { features?: { properties?: Record<string, string | undefined> }[] };
    const props = body.features?.[0]?.properties ?? {};
    return [props["street"], props["district"], props["city"]].filter(Boolean).join(", ");
  } catch {
    return "";
  }
}

/* Decode a Valhalla encoded polyline (precision 6) into [lng, lat] pairs. */
function decodePolyline(encoded: string, precision = 6): [number, number][] {
  const factor = 10 ** precision;
  const points: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    result = 0;
    shift = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    points.push([lng / factor, lat / factor]);
  }
  return points;
}

const VALHALLA_MANEUVER: Record<number, { type: string; modifier?: string }> = {
  1: { type: "depart" },
  2: { type: "depart", modifier: "right" },
  3: { type: "depart", modifier: "left" },
  4: { type: "arrive" },
  5: { type: "arrive", modifier: "right" },
  6: { type: "arrive", modifier: "left" },
  7: { type: "new name" },
  8: { type: "continue" },
  9: { type: "turn", modifier: "left" },
  10: { type: "turn", modifier: "right" },
  11: { type: "merge" },
  12: { type: "roundabout", modifier: "left" },
  13: { type: "roundabout", modifier: "right" },
  14: { type: "turn", modifier: "left" },
  15: { type: "turn", modifier: "right" },
  16: { type: "keep", modifier: "left" },
  17: { type: "keep", modifier: "right" },
  18: { type: "ramp", modifier: "left" },
  19: { type: "ramp", modifier: "right" },
  20: { type: "ramp", modifier: "straight" },
  21: { type: "exit", modifier: "left" },
  22: { type: "exit", modifier: "right" },
  23: { type: "continue", modifier: "straight" },
  24: { type: "continue", modifier: "left" },
  25: { type: "continue", modifier: "right" },
  26: { type: "merge", modifier: "left" },
  27: { type: "merge", modifier: "right" },
};

async function fetchValhalla(
  from: Coordinates,
  to: Coordinates,
  mode: ModeId,
  services: Services,
): Promise<{ options: RouteResult[]; note: string } | null> {
  const costing = mode === "walking" ? "pedestrian" : mode === "cycling" ? "bicycle" : "auto";
  const body = { locations: [{ lat: from.latitude, lon: from.longitude }, { lat: to.latitude, lon: to.longitude }], costing, directions_options: { units: "kilometers" } };
  const url = `${services.valhalla}/route?json=${encodeURIComponent(JSON.stringify(body))}`;
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    trip?: {
      summary?: { length: number; time: number };
      legs?: { shape?: string; maneuvers?: { type: number; instruction: string; length: number; time: number; street_names?: string[] }[] }[];
    };
  };
  const trip = data.trip;
  if (!trip?.legs?.length) return null;
  const leg = trip.legs[0]!;
  const geometry = leg.shape ? decodePolyline(leg.shape, 6) : [];
  if (!geometry.length) return null;
  const steps = (leg.maneuvers ?? []).map((m) => ({
    distance: Math.round((m.length || 0) * 1000),
    name: m.street_names?.join(", ") || m.instruction,
    maneuver: VALHALLA_MANEUVER[m.type] ?? { type: "continue" },
  }));
  const distance = Math.round((trip.summary?.length || 0) * 1000);
  const duration = Math.round(trip.summary?.time || 0);
  return {
    options: [{ distance, duration, geometry, steps }],
    note: mode === "driving" ? "Estimated from the road network via Valhalla, not live traffic." : "Estimated from the map's path network via Valhalla.",
  };
}

async function fetchRoute(
  from: Coordinates,
  to: Coordinates,
  mode: ModeId,
  services: Services,
): Promise<{ options: RouteResult[]; note: string }> {
  try {
    const result = await fetchValhalla(from, to, mode, services);
    if (result) return result;
  } catch {
    /* fall back to OSRM */
  }
  const profile = MODES.find((m) => m.id === mode)?.profile ?? "driving";
  const url = `${services.osrm}/route/v1/${profile}/${from.longitude},${from.latitude};${to.longitude},${to.latitude}?overview=full&geometries=geojson&steps=true&alternatives=3`;
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    if (res.status === 400 && detail.toLowerCase().includes("profile")) {
      throw new Error("This routing server only supports driving. Add a self-hosted OSRM or Valhalla URL in Map settings for walking and cycling.");
    }
    throw new Error("The routing service did not answer. Try again, or use a self-hosted routing server.");
  }
  const body = (await res.json()) as { code?: string; message?: string; routes?: OsrmRoute[] };
  if (body.code && body.code !== "Ok") throw new Error(body.message ?? "No route found between these points.");
  const options = (body.routes ?? [])
    .map((route) => firstRoute({ routes: [route] }))
    .filter((route): route is RouteResult => Boolean(route));
  if (!options.length) throw new Error("No route found between these points.");
  return {
    options,
    note: mode === "driving" ? "Estimated from the road network, not live traffic." : "Estimated from the map's path network.",
  };
}

const categoryColor = (category: string) =>
  category === "pharmacy" || category === "hospital"
    ? "#b5524b"
    : category === "restaurant" || category === "market" || category === "mama_put"
      ? "#c98a36"
      : category === "school" || category === "church" || category === "mosque"
        ? "#5e78ba"
        : category === "public_place" || category === "event"
          ? "#7158a3"
          : "#1ec9a1";

const issueColor = (type: string) =>
  type === "free" ? "#1ec9a1" : type === "slow" || type === "accident" ? "#d9a03c" : type === "heavy" ? "#c2703c" : "#2b3a4a";

const asFeatures = <T extends { id: string }>(rows: T[], point: (row: T) => Coordinates | null, properties: (row: T) => Record<string, unknown>) => ({
  type: "FeatureCollection" as const,
  features: rows.flatMap((row) => {
    const p = point(row);
    return p
      ? [{ type: "Feature" as const, id: row.id, geometry: { type: "Point" as const, coordinates: [p.longitude, p.latitude] }, properties: { id: row.id, ...properties(row) } }]
      : [];
  }),
});

export default function EtembeMap() {
  const container = useRef<HTMLDivElement | null>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [services, setServices] = useState<Services>(() => (typeof window === "undefined" ? { ...DEFAULT_SERVICES } : readServices()));
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [communities, setCommunities] = useState<Community[]>([]);
  const [currentCommunity, setCurrentCommunity] = useState<string | null>(null);
  const [places, setPlaces] = useState<MapPlaceView[]>([]);
  const [reports, setReports] = useState<MapReport[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [photos, setPhotos] = useState<Map<string, string>>(new Map());
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<GeocodeHit[] | null>(null);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [pending, setPending] = useState<Coordinates | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [location, setLocation] = useState<Coordinates | null>(null);
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState("");
  const [route, setRoute] = useState<RouteState>({
    start: null,
    end: null,
    startLabel: "",
    endLabel: "",
    mode: "driving",
    options: [],
    active: 0,
    loading: false,
    note: "",
  });
  const [areaRadius, setAreaRadius] = useState(() => (typeof window === "undefined" ? 800 : readArea().radius));
  const [showArea, setShowArea] = useState(() => (typeof window === "undefined" ? false : readArea().show));
  const [nav, setNav] = useState<{ active: boolean; step: number; progress: number }>({ active: false, step: 0, progress: 0 });
  const navWatch = useRef<number | null>(null);
  const spokenStep = useRef<number>(-1);
  const routeRef = useRef(route);
  routeRef.current = route;
  const placesRef = useRef<MapPlaceView[]>([]);
  placesRef.current = places;
  const reportsRef = useRef<MapReport[]>([]);
  reportsRef.current = reports;

  const centre = useMemo(() => {
    const points = places.map((p) => coordsOf(p.longitude, p.latitude));
    const reportPoints = reports.flatMap((r) => (r.latitude != null && r.longitude != null ? [coordsOf(r.longitude, r.latitude)] : []));
    return communityCentre(points, reportPoints);
  }, [places, reports]);

  const communityName = useMemo(
    () => communities.find((c) => c.id === currentCommunity)?.name ?? "Your street",
    [communities, currentCommunity],
  );

  /* ---------------- data ---------------- */
  const loadData = useCallback(async () => {
    const { data: session } = await supabase.auth.getUser();
    if (!session.user) return;
    const { data: profile } = await supabase.from("profiles").select("community_id").eq("id", session.user.id).maybeSingle();
    setCurrentCommunity(profile?.community_id ?? null);
    const [membership, follows] = await Promise.all([
      supabase.from("memberships").select("community_id"),
      db.from("community_follows").select("community_id"),
    ]);
    const ids = [...new Set([...(membership.data ?? []).map((m) => m.community_id), ...(follows.data ?? []).map((f) => f.community_id)])];
    if (!ids.length) {
      setPlaces([]);
      setReports([]);
      return;
    }
    const [communityRows, placeRows, businessRows, reportRows] = await Promise.all([
      supabase.from("communities").select("id,name,area").in("id", ids),
      supabase
        .from("community_places")
        .select("id,community_id,name,category,description,location_label,latitude,longitude,hours,phone,photo_path")
        .in("community_id", ids)
        .order("name")
        .limit(500),
      db
        .from("businesses")
        .select("id,name,category,description,address_label,latitude,longitude,hours,phone,logo_path,catalogue_published")
        .not("latitude", "is", null)
        .limit(200),
      supabase
        .from("posts")
        .select("id,community_id,author_id,body,category,issue_type,latitude,longitude,location_label,created_at")
        .in("community_id", ids)
        .not("issue_type", "is", null)
        .gte("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString())
        .order("created_at", { ascending: false })
        .limit(400),
    ]);
    setCommunities((communityRows.data ?? []) as Community[]);
    const listed = ((businessRows.data ?? []) as {
      id: string;
      name: string;
      category: string;
      description: string;
      address_label: string;
      latitude: number;
      longitude: number;
      hours: string;
      phone: string;
      logo_path: string | null;
      catalogue_published: boolean;
    }[]).map((business) => ({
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
      catalogue: business.catalogue_published,
    }));
    const placeList: MapPlaceView[] = [...((placeRows.data ?? []) as MapPlace[]), ...listed];
    setPlaces(placeList);
    const fresh = activeReports((reportRows.data ?? []) as MapReport[]).filter(
      (r) => r.latitude != null && r.longitude != null && r.issue_type !== "checkpoint",
    );
    setReports(fresh);
    const authorIds = [...new Set(fresh.map((r) => r.author_id))];
    if (authorIds.length) {
      const { data: people } = await db.from("profiles").select("id,display_name,username").in("id", authorIds);
      const nameMap = new Map<string, string>();
      ((people ?? []) as { id: string; display_name: string | null; username: string | null }[]).forEach((person) => {
        nameMap.set(person.id, person.display_name || person.username || "Neighbour");
      });
      setNames(nameMap);
    }
    const photoPaths = placeList.map((p) => p.photo_path).filter((p): p is string => Boolean(p));
    if (photoPaths.length) setPhotos(await mediaUrls("place-photos", photoPaths));
    const centreNow = communityCentre(
      placeList.map((p) => coordsOf(p.longitude, p.latitude)),
      fresh.map((r) => coordsOf(r.longitude!, r.latitude!)),
    );
    if (centreNow && map.current && !map.current.getSource("route")) {
      map.current.easeTo({ center: [centreNow.longitude, centreNow.latitude], zoom: 14, duration: 600 });
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  /* ---------------- map lifecycle ---------------- */
  useEffect(() => {
    if (!container.current || map.current) return;
    let instance: maplibregl.Map;
    try {
      instance = new maplibregl.Map({
        container: container.current,
        style: services.style,
        center: [3.3792, 6.5244],
        zoom: 14,
        attributionControl: false,
      });
    } catch {
      setError("The map could not start on this device.");
      return;
    }
    map.current = instance;
    /* The map is mounted inside a flexible app frame: keep the WebGL canvas the
       size of its panel when the phone rotates or the bottom navigation moves. */
    const observer = new ResizeObserver(() => instance.resize());
    if (container.current) observer.observe(container.current);
    requestAnimationFrame(() => instance.resize());
    const firstResize = window.setTimeout(() => instance.resize(), 400);
    instance.once("load", () => instance.resize());
    instance.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    instance.on("load", () => {
      instance.addSource("places", { type: "geojson", data: asFeatures([], () => null, () => ({})), cluster: true, clusterRadius: 46, clusterMaxZoom: 15 });
      instance.addSource("reports", { type: "geojson", data: asFeatures([], () => null, () => ({})), cluster: true, clusterRadius: 40, clusterMaxZoom: 15 });
      instance.addSource("route", { type: "geojson", data: asFeatures([], () => null, () => ({})) });
      instance.addSource("stops", { type: "geojson", data: asFeatures([], () => null, () => ({})) });
      instance.addSource("me", { type: "geojson", data: asFeatures([], () => null, () => ({})) });
      instance.addSource("area", { type: "geojson", data: { type: "FeatureCollection", features: [] } });

      instance.addLayer({
        id: "route-line",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#1ec9a1", "line-width": 5 },
      } as maplibregl.LayerSpecification);
      instance.addLayer({
        id: "route-casing",
        type: "line",
        source: "route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#0d3d31", "line-width": 8, "line-opacity": 0.25 },
      } as maplibregl.LayerSpecification);
      instance.addLayer({
        id: "area-fill",
        type: "fill",
        source: "area",
        paint: { "fill-color": "#1ec9a1", "fill-opacity": 0.07 },
      } as maplibregl.LayerSpecification);
      instance.addLayer({
        id: "area-line",
        type: "line",
        source: "area",
        paint: { "line-color": "#1ec9a1", "line-width": 1.5, "line-opacity": 0.7, "line-dasharray": [2, 2] },
      } as maplibregl.LayerSpecification);
      instance.addLayer({
        id: "reports-cluster",
        type: "circle",
        source: "reports",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": "#1b2b3f",
          "circle-radius": ["step", ["get", "point_count"], 15, 5, 19, 20, 23],
          "circle-opacity": 0.9,
          "circle-stroke-color": "#fff",
          "circle-stroke-width": 2,
        },
      } as maplibregl.LayerSpecification);
      instance.addLayer({
        id: "reports-cluster-count",
        type: "symbol",
        source: "reports",
        filter: ["has", "point_count"],
        layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 11, "text-font": ["Noto Sans Regular"] },
        paint: { "text-color": "#fff" },
      } as maplibregl.LayerSpecification);
      instance.addLayer({
        id: "places-cluster",
        type: "circle",
        source: "places",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": "#1ec9a1",
          "circle-radius": ["step", ["get", "point_count"], 16, 8, 20, 30, 25],
          "circle-stroke-color": "#fff",
          "circle-stroke-width": 2,
        },
      } as maplibregl.LayerSpecification);
      instance.addLayer({
        id: "places-cluster-count",
        type: "symbol",
        source: "places",
        filter: ["has", "point_count"],
        layout: { "text-field": ["get", "point_count_abbreviated"], "text-size": 11, "text-font": ["Noto Sans Regular"] },
        paint: { "text-color": "#08271f" },
      } as maplibregl.LayerSpecification);
      instance.addLayer({
        id: "places-points",
        type: "circle",
        source: "places",
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": 7,
          "circle-stroke-color": "#fff",
          "circle-stroke-width": 2,
        },
      } as maplibregl.LayerSpecification);
      instance.addLayer({
        id: "places-labels",
        type: "symbol",
        source: "places",
        filter: ["!", ["has", "point_count"]],
        minzoom: 14,
        layout: { "text-field": ["get", "name"], "text-size": 10, "text-offset": [0, 1.2], "text-anchor": "top", "text-font": ["Noto Sans Regular"] },
        paint: { "text-color": "#132235", "text-halo-color": "#fff", "text-halo-width": 1.4 },
      } as maplibregl.LayerSpecification);
      instance.addLayer({
        id: "reports-points",
        type: "circle",
        source: "reports",
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-color": ["get", "color"],
          "circle-radius": 8,
          "circle-stroke-color": "#fff",
          "circle-stroke-width": 2.5,
        },
      } as maplibregl.LayerSpecification);
      instance.addLayer({
        id: "route-stops",
        type: "circle",
        source: "stops",
        paint: { "circle-color": ["get", "color"], "circle-radius": 7, "circle-stroke-color": "#fff", "circle-stroke-width": 3 },
      } as maplibregl.LayerSpecification);
      instance.addLayer({
        id: "me-dot",
        type: "circle",
        source: "me",
        paint: { "circle-color": "#2e7cf6", "circle-radius": 7, "circle-stroke-color": "#fff", "circle-stroke-width": 3 },
      } as maplibregl.LayerSpecification);

      instance.on("click", "places-cluster", (event) => {
        const feature = instance.queryRenderedFeatures(event.point, { layers: ["places-cluster"] })[0];
        const clusterId = feature?.properties?.["cluster_id"] as number | undefined;
        const source = instance.getSource("places") as maplibregl.GeoJSONSource | undefined;
        if (clusterId == null || !source) return;
        void source.getClusterExpansionZoom(clusterId).then((zoom) => {
          const [lng, lat] = (feature?.geometry as { coordinates: [number, number] }).coordinates;
          instance.easeTo({ center: [lng, lat], zoom, duration: 400 });
        });
      });
      instance.on("click", "reports-cluster", (event) => {
        const feature = instance.queryRenderedFeatures(event.point, { layers: ["reports-cluster"] })[0];
        const clusterId = feature?.properties?.["cluster_id"] as number | undefined;
        const source = instance.getSource("reports") as maplibregl.GeoJSONSource | undefined;
        if (clusterId == null || !source) return;
        void source.getClusterExpansionZoom(clusterId).then((zoom) => {
          const [lng, lat] = (feature?.geometry as { coordinates: [number, number] }).coordinates;
          instance.easeTo({ center: [lng, lat], zoom, duration: 400 });
        });
      });
      instance.on("click", "places-points", (event) => {
        const id = event.features?.[0]?.properties?.["id"] as string | undefined;
        if (!id) return;
        const place = placesRef.current.find((row) => row.id === id);
        if (place) setSelected({ kind: "place", place });
      });
      instance.on("click", "reports-points", (event) => {
        const id = event.features?.[0]?.properties?.["id"] as string | undefined;
        if (!id) return;
        const report = reportsRef.current.find((row) => row.id === id);
        if (report) setSelected({ kind: "report", report });
      });
      for (const layer of ["places-cluster", "reports-cluster", "places-points", "reports-points"]) {
        instance.on("mouseenter", layer, () => (instance.getCanvas().style.cursor = "pointer"));
        instance.on("mouseleave", layer, () => (instance.getCanvas().style.cursor = ""));
      }
      instance.on("click", (event) => {
        const hits = instance.queryRenderedFeatures(event.point, {
          layers: ["places-points", "reports-points", "places-cluster", "reports-cluster"],
        });
        if (hits.length) return;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- syncing overlays ---------------- */
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;
    const source = instance.getSource("places") as maplibregl.GeoJSONSource | undefined;
    source?.setData(
      asFeatures(places, (p) => coordsOf(p.longitude, p.latitude), (p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        color: categoryColor(p.category),
      })) as Parameters<maplibregl.GeoJSONSource["setData"]>[0],
    );
  }, [places, ready]);

  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;
    const source = instance.getSource("reports") as maplibregl.GeoJSONSource | undefined;
    source?.setData(
      asFeatures(
        filter === "traffic" ? reports.filter((r) => TRAFFIC_CATEGORIES.includes(r.category)) : reports,
        (r) => (r.latitude != null && r.longitude != null ? coordsOf(r.longitude, r.latitude) : null),
        (r) => ({ id: r.id, color: issueColor(r.issue_type ?? ""), issue: r.issue_type }),
      ) as Parameters<maplibregl.GeoJSONSource["setData"]>[0],
    );
  }, [reports, filter, ready]);

  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;
    const active = route.options[route.active];
    const lineSource = instance.getSource("route") as maplibregl.GeoJSONSource | undefined;
    lineSource?.setData(
      (active
        ? {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                geometry: { type: "LineString", coordinates: active.geometry },
                properties: {},
              },
            ],
          }
        : asFeatures([], () => null, () => ({}))) as Parameters<maplibregl.GeoJSONSource["setData"]>[0],
    );
    const stops = instance.getSource("stops") as maplibregl.GeoJSONSource | undefined;
    stops?.setData(
      (route.start && route.end
        ? {
            type: "FeatureCollection",
            features: [
              { type: "Feature", geometry: { type: "Point", coordinates: [route.start.longitude, route.start.latitude] }, properties: { color: "#132235" } },
              { type: "Feature", geometry: { type: "Point", coordinates: [route.end.longitude, route.end.latitude] }, properties: { color: "#1ec9a1" } },
            ],
          }
        : asFeatures([], () => null, () => ({}))) as Parameters<maplibregl.GeoJSONSource["setData"]>[0],
    );
    if (active) {
      const [west, south, east, north] = boundsOf(active.geometry.map(([lng, lat]) => coordsOf(lat, lng))) ?? [0, 0, 0, 0];
      instance.fitBounds(
        [
          [west, south],
          [east, north],
        ],
        { padding: { top: 90, bottom: 260, left: 40, right: 40 }, duration: 700 },
      );
    }
  }, [route.options, route.active, route.start, route.end, ready]);

  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;
    const source = instance.getSource("area") as maplibregl.GeoJSONSource | undefined;
    source?.setData(
      (showArea && centre
        ? {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                geometry: { type: "Polygon", coordinates: [circlePolygon(centre, areaRadius)] },
                properties: {},
              },
            ],
          }
        : { type: "FeatureCollection", features: [] }) as Parameters<maplibregl.GeoJSONSource["setData"]>[0],
    );
  }, [showArea, areaRadius, centre, ready]);

  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;
    const source = instance.getSource("me") as maplibregl.GeoJSONSource | undefined;
    source?.setData(
      asFeatures(location ? [{ id: "me", ...location }] : [], (p) => coordsOf(p.longitude, p.latitude), () => ({})) as Parameters<maplibregl.GeoJSONSource["setData"]>[0],
    );
  }, [location, ready]);

  useEffect(() => {
    const onVisible = () => {
      map.current?.resize();
      if (centre && map.current) map.current.easeTo({ center: [centre.longitude, centre.latitude], zoom: 14, duration: 500 });
    };
    window.addEventListener("my-street:map-visible", onVisible);
    return () => window.removeEventListener("my-street:map-visible", onVisible);
  }, [centre]);

  useEffect(() => {
    if (notice) toast(notice);
  }, [notice]);

  /* ---------------- actions ---------------- */
  const locate = useCallback(() => {
    if (!navigator.geolocation) return toast("This device cannot share a location.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const point = coordsOf(position.coords.longitude, position.coords.latitude);
        setLocation(point);
        setLocating(false);
        map.current?.easeTo({ center: [point.longitude, point.latitude], zoom: 16, duration: 500 });
      },
      () => {
        setLocating(false);
        toast("Location was not shared. You can still search or tap the map.");
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }, []);

  const runSearch = useCallback(async () => {
    const q = query.trim();
    if (q.length < 2) return toast("Type at least 2 letters.");
    const direct = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (direct) {
      const point = coordsOf(Number(direct[2]), Number(direct[1]));
      if (Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180) {
        setHits([{ label: "Dropped pin", detail: `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`, coordinates: point }]);
        map.current?.easeTo({ center: [point.longitude, point.latitude], zoom: 16 });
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
  }, [query, services, location, centre]);

  const planRoute = useCallback(
    async (from: Coordinates, to: Coordinates, mode: ModeId, startLabel: string, endLabel: string) => {
      setRoute((r) => ({ ...r, start: from, end: to, startLabel, endLabel, mode, loading: true, note: "" }));
      try {
        const result = await fetchRoute(from, to, mode, services);
        setRoute((r) => ({ ...r, options: result.options, active: 0, loading: false, note: result.note }));
      } catch (err) {
        setRoute((r) => ({ ...r, options: [], loading: false, note: err instanceof Error ? err.message : "Routing failed." }));
      }
    },
    [services],
  );

  const closeAndLocate = useCallback(
    (destination: Coordinates, label: string) => {
      $("modalBackdrop").classList.add("hidden");
      if (!navigator.geolocation) return toast("This device cannot share a location.");
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const point = coordsOf(position.coords.longitude, position.coords.latitude);
          setLocation(point);
          void planRoute(point, destination, routeRef.current.mode, "My location", label);
        },
        () => toast("Location was not shared. Search a start instead."),
        { timeout: 10_000 },
      );
    },
    [planRoute],
  );

  const setDestination = useCallback(
    (point: Coordinates, label: string) => {
      setHits(null);
      setSelected(null);
      const start = location ?? route.start;
      if (start) {
        void planRoute(start, point, routeRef.current.mode, location ? "My location" : routeRef.current.startLabel || "Start", label);
      } else {
        setRoute((r) => ({ ...r, end: point, endLabel: label, options: [], note: "Tap “Use my location” or choose a starting point." }));
        openModal(
          `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">DIRECTIONS</p><h2>Where from?</h2>
           <p>Choose a starting point. Your location is only used when you allow it.</p>
           <div class="modal-actions"><button class="button-secondary" id="routeUseLocation">Use my location</button><button class="button-primary" id="routePickStart">Search a start</button></div>`,
          () => {
            $("routeUseLocation").onclick = () => closeAndLocate(point, label);
            $("routePickStart").onclick = () => {
              $("modalBackdrop").classList.add("hidden");
              setRoute((r) => ({ ...r, end: point, endLabel: label }));
              toast("Search a place, then choose “Start” on a result.");
            };
          },
        );
      }
    },
    [closeAndLocate, location, planRoute, route.start],
  );

  const changeMode = (mode: ModeId) => {
    setRoute((r) => ({ ...r, mode }));
    if (route.start && route.end) void planRoute(route.start, route.end, mode, route.startLabel, route.endLabel);
  };

  const stopNavigation = useCallback(() => {
    if (navWatch.current != null) navigator.geolocation.clearWatch(navWatch.current);
    navWatch.current = null;
    spokenStep.current = -1;
    setNav({ active: false, step: 0, progress: 0 });
  }, []);

  const startNavigation = useCallback(() => {
    const active = routeRef.current.options[routeRef.current.active];
    if (!active) return toast("Plan a route first.");
    if (!navigator.geolocation) return toast("Turn-by-turn guidance needs a device that can share a location.");
    spokenStep.current = -1;
    setNav({ active: true, step: 0, progress: 0 });
    if (navWatch.current != null) navigator.geolocation.clearWatch(navWatch.current);
    navWatch.current = navigator.geolocation.watchPosition(
      (position) => {
        const point = coordsOf(position.coords.longitude, position.coords.latitude);
        setLocation(point);
        const current = routeRef.current.options[routeRef.current.active];
        if (!current) return;
        const progress = routeProgress(current.geometry, point);
        setNav((state) => (state.active ? { ...state, step: stepIndexForDistance(current.steps, progress), progress } : state));
        map.current?.easeTo({ center: [point.longitude, point.latitude], zoom: 17, duration: 700 });
      },
      () => toast("Location was not shared, so guidance cannot follow you. The steps are still listed."),
      { enableHighAccuracy: true, maximumAge: 2_000, timeout: 12_000 },
    );
  }, []);

  useEffect(
    () => () => {
      if (navWatch.current != null) navigator.geolocation.clearWatch(navWatch.current);
      navWatch.current = null;
    },
    [],
  );

  const reportIssue = () => {
    const point = pending ?? location ?? centre ?? coordsOf(7.4893, 9.0579);
    openModal(
      `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">COMMUNITY REPORT</p><h2>What is happening?</h2>
       <p>Reports are shown for a short time and only as an approximate area — never your exact address.</p>
       <form id="reportForm"><div class="modal-field"><label for="reportIssue">TYPE</label><select id="reportIssue">${REPORTABLE_ISSUES.map(
         (issue) => `<option value="${issue}">${ISSUE_LABELS[issue]}</option>`,
       ).join("")}</select></div>
       <div class="modal-field"><label for="reportBody">DESCRIPTION</label><textarea id="reportBody" maxlength="1000" required placeholder="e.g. Flood water across the road near the junction"></textarea></div>
       <div class="modal-field"><label for="reportPlace">AREA (NO HOUSE NUMBERS)</label><input id="reportPlace" maxlength="120" required /></div>
       <p class="modal-note">Never post someone's home address, and never report police or security checkpoints.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Send report</button></div></form>`,
      () => {
        const placeInput = $<HTMLInputElement>("reportPlace");
        if (!placeInput.value) void reverseLabel(point, services).then((label) => (placeInput.value = label || "Approximate area"));
        $<HTMLFormElement>("reportForm").onsubmit = async (event) => {
          event.preventDefault();
          const approximate = approximateLocation(point.latitude, point.longitude);
          const { error: err } = await supabase.rpc("report_map_issue", {
            _issue_type: $<HTMLSelectElement>("reportIssue").value,
            _body: $<HTMLTextAreaElement>("reportBody").value.trim(),
            _latitude: approximate.latitude,
            _longitude: approximate.longitude,
            _location_label: $<HTMLInputElement>("reportPlace").value.trim(),
          });
          if (err) return toast(err.message);
          $("modalBackdrop").classList.add("hidden");
          toast("Report shared with your street.");
          setPending(null);
          await loadData();
        };
      },
    );
  };

  const addPlace = (point: Coordinates) => {
    const community = currentCommunity ?? communities[0]?.id;
    if (!community) return toast("Pick your community first.");
    openModal(
      `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">${esc(communityName.toUpperCase())}</p><h2>Add a place</h2>
       <p>Shops, businesses, pharmacies, schools, markets and public places help the whole street.</p>
       <form id="placeForm"><div class="modal-field"><label for="placeName">NAME</label><input id="placeName" maxlength="100" required /></div>
       <div class="modal-field"><label for="placeCategory">CATEGORY</label><select id="placeCategory">${PLACE_CATEGORIES.filter((c) => c.id !== "all")
         .map((c) => `<option value="${c.id}">${c.label}</option>`)
         .join("")}</select></div>
       <div class="modal-field"><label for="placeArea">STREET OR LANDMARK</label><input id="placeArea" maxlength="160" required /></div>
       <div class="modal-field"><label for="placeDescription">DESCRIPTION</label><textarea id="placeDescription" maxlength="1000" placeholder="What can people find here?"></textarea></div>
       <div class="modal-field"><label for="placeHours">OPENING HOURS</label><input id="placeHours" maxlength="160" placeholder="e.g. Mon–Sat, 8am–7pm" /></div>
       <div class="modal-field"><label for="placePhone">PHONE (OPTIONAL, PUBLIC)</label><input id="placePhone" maxlength="30" inputmode="tel" /></div>
       <div class="modal-field"><label for="placePhoto">PHOTO (OPTIONAL)</label><input id="placePhoto" type="file" accept="image/*" /></div>
       <p class="modal-note">Only add a business or public place — never a private home address.</p>
       <div class="modal-actions"><button class="button-primary" type="submit">Add place</button></div></form>`,
      () => {
        void reverseLabel(point, services).then((label) => {
          const area = $<HTMLInputElement>("placeArea");
          if (!area.value) area.value = label || "Approximate area";
        });
        $<HTMLFormElement>("placeForm").onsubmit = async (event) => {
          event.preventDefault();
          const file = $<HTMLInputElement>("placePhoto").files?.[0] ?? null;
          let photoPath: string | null = null;
          if (file) {
            const path = `${community}/${crypto.randomUUID()}.${file.name.split(".").pop() ?? "jpg"}`;
            const upload = await uploadMedia("place-photos", path, file, { contentType: file.type });
            if (upload.error || !upload.url) return toast("The photo could not be uploaded. Try without it.");
            photoPath = upload.url;
          }
          const { error: err } = await supabase.from("community_places").insert({
            community_id: community,
            name: $<HTMLInputElement>("placeName").value.trim(),
            category: $<HTMLSelectElement>("placeCategory").value,
            description: $<HTMLTextAreaElement>("placeDescription").value.trim(),
            location_label: $<HTMLInputElement>("placeArea").value.trim(),
            latitude: point.latitude,
            longitude: point.longitude,
            hours: $<HTMLInputElement>("placeHours").value.trim(),
            phone: $<HTMLInputElement>("placePhone").value.trim(),
            photo_path: photoPath,
          });
          if (err) return toast(err.message);
          $("modalBackdrop").classList.add("hidden");
          toast("Place added to the map.");
          setPending(null);
          await loadData();
        };
      },
    );
  };

  const saveOfflineArea = useCallback(async () => {
    if (!("caches" in window)) return toast("This browser cannot store the map offline.");
    const instance = map.current;
    if (!instance) return toast("Open the map before saving an area.");
    toast("Saving this area for offline use…");
    try {
      const bounds = instance.getBounds();
      const styleResponse = await fetch(services.style);
      const style = (await styleResponse.json()) as { sources?: Record<string, { tiles?: string[] }> };
      const templates = Object.values(style.sources ?? {}).flatMap((source) => source.tiles ?? []);
      if (!templates.length) return toast("This map style cannot be preloaded. Tiles still cache as you view them.");
      const cache = await caches.open("my-street-map-v1");
      const urls = new Set<string>();
      const toTile = (latitude: number, longitude: number, zoom: number) => {
        const scale = 2 ** zoom;
        const lat = (latitude * Math.PI) / 180;
        return {
          x: Math.floor(((longitude + 180) / 360) * scale),
          y: Math.floor(((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * scale),
        };
      };
      for (const template of templates) {
        for (let zoom = 13; zoom <= 15; zoom += 1) {
          const west = toTile(0, bounds.getWest(), zoom).x;
          const east = toTile(0, bounds.getEast(), zoom).x;
          const north = toTile(bounds.getNorth(), 0, zoom).y;
          const south = toTile(bounds.getSouth(), 0, zoom).y;
          for (let x = west; x <= east; x += 1) {
            for (let y = north; y <= south; y += 1) {
              urls.add(template.replace("{z}", String(zoom)).replace("{x}", String(x)).replace("{y}", String(y)));
            }
          }
        }
      }
      const list = [...urls].slice(0, 300);
      let saved = 0;
      for (const url of list) {
        try {
          const response = await fetch(url);
          if (response.ok) {
            await cache.put(url, response.clone());
            saved += 1;
          }
        } catch {
          /* skip a tile the server refuses */
        }
      }
      await cache.add(services.style).catch(() => undefined);
      toast(`Saved ${saved} map tiles for this area. Search and routing still need a connection.`);
    } catch {
      toast("The area could not be saved. Check your connection and try again.");
    }
  }, [services.style]);

  const openSettings = () => {
    openModal(
      `<button class="modal-close" aria-label="Close">×</button><p class="eyebrow">MAP SOURCES</p><h2>Map settings</h2>
       <p>MY STREET uses OpenStreetMap data through open services. You can point these at your own self-hosted servers.</p>
       <div class="modal-field"><label for="styleUrl">MAP STYLE URL</label><input id="styleUrl" value="${esc(services.style)}" /></div>
       <div class="modal-field"><label for="photonUrl">SEARCH (PHOTON) URL</label><input id="photonUrl" value="${esc(services.photon)}" /></div>
       <div class="modal-field"><label for="valhallaUrl">ROUTING (VALHALLA) URL</label><input id="valhallaUrl" value="${esc(services.valhalla)}" /></div>
       <div class="modal-field"><label for="osrmUrl">ROUTING (OSRM FALLBACK) URL</label><input id="osrmUrl" value="${esc(services.osrm)}" /></div>
       <div class="modal-field"><label for="areaRadiusInput">COMMUNITY AREA RADIUS (METRES)</label><input id="areaRadiusInput" type="number" min="100" max="10000" step="100" value="${areaRadius}" /></div>
       <label class="radio-choice"><input type="checkbox" id="showAreaInput" ${showArea ? "checked" : ""} /> Show the approximate community area</label>
       <p class="modal-note">Public OSM demo servers are shared, rate-limited and not guaranteed. Heavy use needs your own servers. The community area is a circle around what your street has mapped — not an official boundary.</p>
       <button class="button-secondary full-width" id="saveOffline" type="button">Save this area for offline use</button>
       <div class="modal-actions"><button class="button-secondary" id="resetServices">Reset</button><button class="button-primary" id="saveServices">Save</button></div>`,
      () => {
        $("saveOffline").onclick = () => void saveOfflineArea();
        $("resetServices").onclick = () => {
          localStorage.removeItem("my-street:map-services");
          setServices({ ...DEFAULT_SERVICES });
          $("modalBackdrop").classList.add("hidden");
          toast("Map sources reset.");
        };
        $("saveServices").onclick = () => {
          const next: Services = {
            style: $<HTMLInputElement>("styleUrl").value.trim() || DEFAULT_SERVICES.style,
            photon: $<HTMLInputElement>("photonUrl").value.trim().replace(/\/$/, "") || DEFAULT_SERVICES.photon,
            valhalla: $<HTMLInputElement>("valhallaUrl").value.trim().replace(/\/$/, "") || DEFAULT_SERVICES.valhalla,
            osrm: $<HTMLInputElement>("osrmUrl").value.trim().replace(/\/$/, "") || DEFAULT_SERVICES.osrm,
          };
          const radius = Math.max(100, Math.min(10_000, Number($<HTMLInputElement>("areaRadiusInput").value || 800)));
          const show = $<HTMLInputElement>("showAreaInput").checked;
          localStorage.setItem(AREA_STORAGE, JSON.stringify({ radius, show }));
          setAreaRadius(radius);
          setShowArea(show);
          localStorage.setItem("my-street:map-services", JSON.stringify(next));
          setServices(next);
          $("modalBackdrop").classList.add("hidden");
          toast("Map sources saved. Reload the map to apply the style.");
        };
      },
    );
  };

  const shownPlaces = useMemo(() => (filter === "all" ? places : places.filter((p) => p.category === filter)), [places, filter]);
  const nearby = useMemo(() => {
    const origin = location ?? centre;
    const rows = shownPlaces.map((place) => ({
      ...place,
      metres: origin ? distanceMetres(origin, coordsOf(place.longitude, place.latitude)) : Number.POSITIVE_INFINITY,
    }));
    return rows.sort((a, b) => a.metres - b.metres);
  }, [shownPlaces, location, centre]);
  const activeRoute = route.options[route.active] ?? null;
  const shownReports = useMemo(
    () => (filter === "traffic" ? reports.filter((r) => TRAFFIC_CATEGORIES.includes(r.category)) : reports),
    [reports, filter],
  );
  const visibleReports = useMemo(
    () => shownReports.filter((r) => filter === "all" || filter === "reports" || filter === "traffic" || r.category === filter),
    [shownReports, filter],
  );

  useEffect(() => {
    if (!nav.active || !activeRoute) return;
    const step = activeRoute.steps[nav.step];
    if (!step || spokenStep.current === nav.step) return;
    spokenStep.current = nav.step;
    if (!("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(navText(step)));
    } catch {
      /* speech is optional */
    }
  }, [nav.active, nav.step, activeRoute]);

  const navRemaining = activeRoute ? Math.max(0, activeRoute.distance - nav.progress) : 0;
  const navRemainingTime = activeRoute && activeRoute.distance > 0 ? (activeRoute.duration * navRemaining) / activeRoute.distance : 0;

  return (
    <div className="etembe-map">
      <div ref={container} className="etembe-map-canvas" aria-label="Community map" role="application" />
      {!ready && <div className="map-status">{error || "Loading the map…"}</div>}

      <div className="map-top-stack">
        <form
          className="map-search"
          onSubmit={(event) => {
            event.preventDefault();
            void runSearch();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m16 16 4 4" />
          </svg>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`Search ${communityName}, streets, businesses`}
            aria-label="Search the map"
            autoComplete="off"
          />
          <button type="submit" aria-label="Search" disabled={searching}>
            {searching ? "…" : "Go"}
          </button>
        </form>
        <div className="map-chips" role="tablist" aria-label="Map categories">
          {PLACE_CATEGORIES.map((category) => (
            <button
              key={category.id}
              type="button"
              role="tab"
              aria-selected={filter === category.id}
              className={`map-chip ${filter === category.id ? "selected" : ""}`}
              onClick={() => setFilter(category.id)}
            >
              {category.label}
            </button>
          ))}
          <button
            type="button"
            role="tab"
            aria-selected={filter === "traffic"}
            className={`map-chip ${filter === "traffic" ? "selected" : ""}`}
            onClick={() => setFilter("traffic")}
          >
            Traffic
          </button>
        </div>
      </div>

      <div className="map-controls">
        <button type="button" aria-label="Use my location" onClick={locate} className={locating ? "on" : ""}>
          <svg viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="3.2" />
            <path d="M12 2v3m0 14v3M2 12h3m14 0h3" />
          </svg>
        </button>
        <button type="button" aria-label="Zoom in" onClick={() => map.current?.zoomIn()}>
          +
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => map.current?.zoomOut()}>
          −
        </button>
        <button type="button" aria-label="Map list" onClick={() => setListOpen((open) => !open)}>
          <svg viewBox="0 0 24 24">
            <path d="M4 6h16M4 12h16M4 18h10" />
          </svg>
        </button>
        <button type="button" aria-label="Map settings" onClick={openSettings}>
          <svg viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="3" />
            <path d="M19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.5-2.3 1a7 7 0 0 0-2-1.2L14.2 3h-4l-.4 2.6a7 7 0 0 0-2 1.2l-2.3-1-2 3.5 2 1.5a7 7 0 0 0 0 2.4l-2 1.5 2 3.5 2.3-1a7 7 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7 7 0 0 0 2-1.2l2.3 1 2-3.5-2-1.5c.1-.4.1-.8.1-1.2Z" />
          </svg>
        </button>
      </div>

      <div className="map-report-row">
        <button type="button" className="map-report-button" onClick={reportIssue}>
          <span className="status-dot" /> Report a problem
        </button>
        {pending && (
          <div className="map-pending">
            <span>{pending.latitude.toFixed(4)}, {pending.longitude.toFixed(4)}</span>
            <button type="button" onClick={() => addPlace(pending)}>Add place</button>
            <button type="button" onClick={() => setDestination(pending, "Dropped pin")}>Directions</button>
            <button type="button" aria-label="Clear pin" onClick={() => setPending(null)}>×</button>
          </div>
        )}
      </div>

      {hits && (
        <div className="map-sheet">
          <div className="map-sheet-head">
            <strong>Search results</strong>
            <button type="button" onClick={() => setHits(null)} aria-label="Close results">×</button>
          </div>
          {hits.length ? (
            hits.map((hit, index) => (
              <div className="community-row" key={`${hit.label}-${index}`}>
                <span>
                  <strong>{esc(hit.label)}</strong>
                  <small>{esc(hit.detail || `${hit.coordinates.latitude.toFixed(4)}, ${hit.coordinates.longitude.toFixed(4)}`)}</small>
                </span>
                <button
                  type="button"
                  className="connect-button"
                  onClick={() => {
                    map.current?.easeTo({ center: [hit.coordinates.longitude, hit.coordinates.latitude], zoom: 16, duration: 500 });
                    setDestination(hit.coordinates, hit.label);
                  }}
                >
                  Go
                </button>
                <button
                  type="button"
                  className="connect-button"
                  onClick={() => {
                    setRoute((r) => ({ ...r, start: hit.coordinates, startLabel: hit.label }));
                    setHits(null);
                    toast("Starting point set.");
                  }}
                >
                  Start
                </button>
              </div>
            ))
          ) : (
            <p className="tiny-note">Nothing found. Try a street, landmark or business name.</p>
          )}
        </div>
      )}

      {(route.end || route.options.length > 0) && !nav.active && (
        <div className="map-sheet map-route-sheet">
          <div className="map-sheet-head">
            <strong>{route.start ? `${route.startLabel || "Start"} → ${route.endLabel || "Destination"}` : "Directions"}</strong>
            <button
              type="button"
              aria-label="Cancel route"
              onClick={() => setRoute({ start: null, end: null, startLabel: "", endLabel: "", mode: route.mode, options: [], active: 0, loading: false, note: "" })}
            >
              ×
            </button>
          </div>
          <div className="map-modes" role="tablist" aria-label="Travel mode">
            {MODES.map((mode) => (
              <button
                key={mode.id}
                type="button"
                role="tab"
                aria-selected={route.mode === mode.id}
                className={`map-mode ${route.mode === mode.id ? "selected" : ""}`}
                onClick={() => changeMode(mode.id)}
              >
                {mode.label}
              </button>
            ))}
          </div>
          {route.loading && <p className="tiny-note">Calculating the route…</p>}
          {route.note && <p className="tiny-note">{route.note}</p>}
          {activeRoute && (
            <>
              <div className="map-route-summary">
                <div>
                  <strong>{formatDuration(activeRoute.duration)}</strong>
                  <span>{formatDistance(activeRoute.distance)}</span>
                </div>
                <div className="map-route-actions">
                  <button type="button" className="button-primary" onClick={startNavigation}>
                    Start
                  </button>
                  <button
                    type="button"
                    className="connect-button"
                    onClick={() => {
                      if (!route.start || !route.end) return;
                      void planRoute(route.start, route.end, route.mode, route.startLabel, route.endLabel);
                    }}
                  >
                    Recalculate
                  </button>
                  {location && route.end && (
                    <button type="button" className="connect-button" onClick={() => void planRoute(location, route.end!, route.mode, "My location", route.endLabel)}>
                      From here
                    </button>
                  )}
                </div>
              </div>
              {route.options.length > 1 && (
                <div className="map-chips map-alternatives">
                  {route.options.map((option, index) => (
                    <button
                      key={index}
                      type="button"
                      className={`map-chip ${route.active === index ? "selected" : ""}`}
                      onClick={() => setRoute((r) => ({ ...r, active: index }))}
                    >
                      {index === 0 ? "Fastest" : `Alt ${index}`} · {formatDuration(option.duration)}
                    </button>
                  ))}
                </div>
              )}
              <ol className="map-steps">
                {activeRoute.steps.slice(0, 40).map((step, index) => (
                  <li key={index}>{esc(routeStep({ distance: step.distance, name: step.name, maneuver: step.maneuver }))}</li>
                ))}
              </ol>
            </>
          )}
        </div>
      )}

      {nav.active && activeRoute && (
        <div className="map-sheet map-route-sheet map-nav-sheet">
          <div className="map-sheet-head">
            <strong>Turn-by-turn</strong>
            <button type="button" aria-label="End guidance" onClick={stopNavigation}>
              ×
            </button>
          </div>
          <p className="map-nav-instruction">{esc(navText(activeRoute.steps[nav.step] ?? { maneuver: { type: "continue" } }))}</p>
          <p className="tiny-note">
            Step {Math.min(nav.step + 1, activeRoute.steps.length)} of {activeRoute.steps.length} · {formatDistance(navRemaining)} left · {formatDuration(navRemainingTime)}
          </p>
          <p className="tiny-note">Guidance follows your device location while this is open. Route times are estimates, not live traffic.</p>
          <div className="map-actions">
            <button type="button" className="button-secondary" onClick={() => setNav((state) => ({ ...state, step: Math.max(0, state.step - 1) }))}>
              Previous
            </button>
            <button type="button" className="button-secondary" onClick={() => setNav((state) => ({ ...state, step: Math.min(activeRoute.steps.length - 1, state.step + 1) }))}>
              Next
            </button>
            <button
              type="button"
              className="button-secondary"
              onClick={() => {
                const step = activeRoute.steps[nav.step];
                if (!step || !("speechSynthesis" in window)) return;
                window.speechSynthesis.cancel();
                window.speechSynthesis.speak(new SpeechSynthesisUtterance(navText(step)));
              }}
            >
              Speak
            </button>
            <button type="button" className="button-primary" onClick={stopNavigation}>
              End
            </button>
          </div>
        </div>
      )}

      {selected && (
        <div className="map-sheet">
          <div className="map-sheet-head">
            <strong>{selected.kind === "place" ? selected.place.name : ISSUE_LABELS[(selected.report.issue_type ?? "slow") as IssueType] ?? "Report"}</strong>
            <button type="button" aria-label="Close details" onClick={() => setSelected(null)}>×</button>
          </div>
          {selected.kind === "place" ? (
            <>
              <div className="map-place-row">
                {selected.place.photo_path && photos.get(selected.place.photo_path) ? (
                  <img src={photos.get(selected.place.photo_path)} alt={selected.place.name} className="map-place-photo" />
                ) : (
                  <span className={`avatar ${avatarClass(selected.place.name)}`}>{esc(initials(selected.place.name))}</span>
                )}
                <div className="map-item-copy">
                  <strong>{esc(placeLabel(selected.place.category))}</strong>
                  <small>{esc(selected.place.location_label)}{selected.place.hours ? ` · ${esc(selected.place.hours)}` : ""}</small>
                </div>
              </div>
              {selected.place.description && <p className="map-detail-text">{esc(selected.place.description)}</p>}
              <div className="map-actions">
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() =>
                    setDestination(coordsOf(selected.place.longitude, selected.place.latitude), selected.place.name)
                  }
                >
                  Directions
                </button>
                {selected.place.phone && (
                  <a className="button-secondary" href={`tel:${selected.place.phone}`}>
                    Call
                  </a>
                )}
                {selected.place.business && selected.place.catalogue && (
                  <button
                    type="button"
                    className="button-primary"
                    onClick={() => {
                      const id = selected.place.id;
                      setSelected(null);
                      window.dispatchEvent(new CustomEvent("my-street:open-catalogue", { detail: id }));
                    }}
                  >
                    Catalogue
                  </button>
                )}
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => {
                    map.current?.easeTo({ center: [selected.place.longitude, selected.place.latitude], zoom: 17, duration: 500 });
                    setSelected(null);
                  }}
                >
                  Show on map
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="map-detail-text">{esc(selected.report.body)}</p>
              <p className="tiny-note">
                {esc(selected.report.location_label ?? "Approximate area")} · {timeAgo(selected.report.created_at)} ·{" "}
                {names.get(selected.report.author_id) ?? "Neighbour"}
              </p>
              <p className="tiny-note">Community reports are temporary and disappear automatically so they are not mistaken for live information.</p>
              <div className="map-actions">
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() =>
                    setDestination(
                      coordsOf(selected.report.longitude ?? 0, selected.report.latitude ?? 0),
                      selected.report.location_label ?? "Report",
                    )
                  }
                >
                  Directions
                </button>
                <button
                  type="button"
                  className="button-secondary"
                  onClick={async () => {
                    const ok = await confirmAction("Report this post", "Send this community report to moderators?", "Report");
                    if (!ok) return;
                    const { error: err } = await db.rpc("report_content", {
                      _entity: "post",
                      _entity_id: selected.report.id,
                      _reason: "Community report looks wrong or unsafe",
                    });
                    toast(err ? err.message : "Thanks. Moderators will review it.");
                  }}
                >
                  Report
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {listOpen && (
        <div className="map-sheet map-list-sheet">
          <div className="map-sheet-head">
            <strong>{communityName} · {nearby.length} places</strong>
            <button type="button" aria-label="Close list" onClick={() => setListOpen(false)}>×</button>
          </div>
          <div className="map-list-scroll">
            {visibleReports.length > 0 && (
              <div className="map-list-group">
                <span className="eyebrow">CURRENT REPORTS</span>
                {visibleReports.slice(0, 8).map((report) => (
                  <button
                    key={report.id}
                    type="button"
                    className="conversation-row map-item map-item-issue"
                    onClick={() => {
                      setSelected({ kind: "report", report });
                      setListOpen(false);
                      if (report.latitude != null && report.longitude != null)
                        map.current?.easeTo({ center: [report.longitude, report.latitude], zoom: 16 });
                    }}
                  >
                    <span className="avatar amber">!</span>
                    <span className="map-item-copy">
                      <strong>{ISSUE_LABELS[(report.issue_type ?? "slow") as IssueType]}</strong>
                      <small>{report.location_label ?? "Approximate area"} · {timeAgo(report.created_at)}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
            <div className="map-list-group">
              <span className="eyebrow">NEARBY PLACES</span>
              {nearby.length ? (
                nearby.map((place) => (
                  <button
                    key={place.id}
                    type="button"
                    className="conversation-row map-item"
                    onClick={() => {
                      setSelected({ kind: "place", place });
                      setListOpen(false);
                      map.current?.easeTo({ center: [place.longitude, place.latitude], zoom: 16 });
                    }}
                  >
                    <span className={`avatar ${avatarClass(place.name)}`}>{esc(initials(place.name))}</span>
                    <span className="map-item-copy">
                      <strong>{place.name}</strong>
                      <small>{placeLabel(place.category)} · {place.location_label}</small>
                    </span>
                    {Number.isFinite(place.metres) && <span className="distance">{formatDistance(place.metres)}</span>}
                  </button>
                ))
              ) : (
                <p className="tiny-note">No places yet. Tap the map to add a shop or public place.</p>
              )}
            </div>
          </div>
        </div>
      )}

      <p className="map-attribution">
        © OpenStreetMap contributors · OpenFreeMap · Photon · OSRM. Route times are estimates, not live traffic. The community area is an approximate circle, not an official boundary.
      </p>
      {location && nearby.length > 0 && (
        <p className="map-privacy-note">
          Showing {withinRadius(location, nearby.slice(0, 3).map((p) => ({ id: p.id, latitude: p.latitude, longitude: p.longitude })), 5000).length > 0
            ? "what is around you"
            : "your community"}{" "}
          — your exact location is never published.
        </p>
      )}
    </div>
  );
}
