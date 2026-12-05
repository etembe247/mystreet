import { describe, expect, it } from "vitest";
import {
  approximateLocation,
  circlePolygon,
  distanceMetres,
  navigationInstruction,
  routeProgress,
  stepIndexForDistance,
  trafficTone,
} from "@/mesh/map";

describe("community map rules", () => {
  it("moves issue pins away from the exact reported position", () => {
    const result = approximateLocation(6.5244, 3.3792, () => 0.5);
    expect(result).not.toEqual({ latitude: 6.5244, longitude: 3.3792 });
    const distance = distanceMetres({ latitude: 6.5244, longitude: 3.3792 }, result);
    expect(distance).toBeGreaterThanOrEqual(120);
    expect(distance).toBeLessThanOrEqual(250);
  });
  it("uses green for free traffic", () => expect(trafficTone("free")).toBe("free"));
  it("uses yellow for slow traffic", () => expect(trafficTone("slow")).toBe("slow"));
  it("uses red for heavy traffic", () => expect(trafficTone("heavy")).toBe("heavy"));
  it("uses black for a blocked road", () => expect(trafficTone("road_blocked")).toBe("blocked"));
  it("announces a turn 200 metres ahead", () =>
    expect(navigationInstruction({ maneuver: { type: "turn", modifier: "right" } })).toBe(
      "In 200 metres, right turn",
    ));
});

describe("turn-by-turn guidance", () => {
  const line: [number, number][] = [
    [7, 9],
    [7, 9.01],
    [7.01, 9.01],
  ];

  it("measures how far along the route the traveller is", () => {
    const start = routeProgress(line, { latitude: 9, longitude: 7 });
    const middle = routeProgress(line, { latitude: 9.005, longitude: 7 });
    const end = routeProgress(line, { latitude: 9.01, longitude: 7.01 });
    expect(start).toBeLessThan(5);
    expect(middle).toBeGreaterThan(400);
    expect(end).toBeGreaterThan(middle);
  });

  it("selects the step the traveller has reached", () => {
    const steps = [{ distance: 100 }, { distance: 100 }, { distance: 100 }];
    expect(stepIndexForDistance(steps, 0)).toBe(0);
    expect(stepIndexForDistance(steps, 150)).toBe(1);
    expect(stepIndexForDistance(steps, 10_000)).toBe(2);
    expect(stepIndexForDistance([], 50)).toBe(0);
  });

  it("draws a closed approximate ring around the community centre", () => {
    const ring = circlePolygon({ latitude: 9, longitude: 7 }, 500, 32);
    expect(ring).toHaveLength(33);
    expect(ring[0]![0]).toBeCloseTo(ring[ring.length - 1]![0], 10);
    expect(ring[0]![1]).toBeCloseTo(ring[ring.length - 1]![1], 10);
    const edge = distanceMetres(
      { latitude: 9, longitude: 7 },
      { latitude: ring[0]![1], longitude: ring[0]![0] },
    );
    expect(edge).toBeGreaterThan(480);
    expect(edge).toBeLessThan(520);
  });
});
