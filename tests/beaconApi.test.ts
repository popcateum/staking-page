import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { beaconReader } from "../src/lib/beaconApi";
import { parseConfig } from "../src/lib/config";
import network from "./fixtures/rehearsal-network.json";

let endpoint = 0;
function reader() {
  return beaconReader({
    ...parseConfig(network),
    beaconApiUrl: `https://beacon-${++endpoint}.example`,
  });
}
function limited(retryAfter?: string) {
  return new Response(null, {
    status: 429,
    headers: retryAfter ? { "Retry-After": retryAfter } : {},
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  vi.stubGlobal("window", { location: new URL("https://staking.example/") });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shares in-flight reads, spaces distinct requests and reads fresh data after completion", async () => {
  const starts: number[] = [];
  vi.stubGlobal("fetch", () => {
    starts.push(Date.now());
    return Promise.resolve(Response.json({ data: starts.length }));
  });
  const get = reader();
  const reads = Promise.all([get("head"), get("head"), get("root")]);
  await vi.runAllTimersAsync();
  expect((await reads).map((r) => r.data)).toEqual([1, 1, 2]);
  expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(200);
  const next = get("head");
  await vi.runAllTimersAsync();
  expect((await next).data).toBe(3);
});

it.each([
  [undefined, 1000],
  ["2", 2000],
  ["Thu, 01 Jan 2026 00:00:03 GMT", 3000],
] as const)(
  "retries a throttled GET after %s and then resumes queued reads",
  async (header, delay) => {
    const starts: number[] = [];
    vi.stubGlobal("fetch", () => {
      starts.push(Date.now());
      return Promise.resolve(
        starts.length === 1 ? limited(header) : Response.json({ data: [] }),
      );
    });
    const get = reader();
    const reads = Promise.all([get("pending_consolidations"), get("root")]);
    await vi.runAllTimersAsync();
    expect(await reads).toHaveLength(2);
    expect(starts[1] - starts[0]).toBe(delay);
    expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(200);
  },
);

it.each([
  [undefined, 3, 4],
  ["30", 1, 30],
] as const)(
  "stops retries and applies the same cooldown to queued reads for %s",
  async (header, attempts, seconds) => {
    const fetch = vi.fn(async () => limited(header));
    vi.stubGlobal("fetch", fetch);
    const get = reader();
    const outcomes = Promise.allSettled([
      get("pending_consolidations"),
      get("root"),
    ]);
    await vi.runAllTimersAsync();
    for (const result of await outcomes) {
      expect(result).toMatchObject({
        status: "rejected",
        reason: { text: { ko: expect.stringContaining(`${seconds}초 후`) } },
      });
    }
    expect(fetch).toHaveBeenCalledTimes(attempts);
    await vi.advanceTimersByTimeAsync(seconds * 1000);
    fetch.mockResolvedValueOnce(Response.json({ data: "recovered" }));
    expect((await get("root")).data).toBe("recovered");
  },
);
