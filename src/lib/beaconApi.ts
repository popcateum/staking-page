import { LocalizedError } from "../i18n/locale";
import type { NetworkConfig } from "./config";
import popstar from "./popstar.json" with { type: "json" };

type Reply<T> = {
  data: T;
  finalized?: boolean;
  execution_optimistic?: boolean;
  version?: string;
};
type BeaconReader = <T>(path: string) => Promise<Reply<T>>;
const readers = new Map<string, BeaconReader>();
const readIntervalMs = 200;
const maxRetries = 2;
const maxAutoWaitMs = 8000;

export function beaconReader(c: NetworkConfig) {
  // The public endpoint permits the Pages origin. Local Vite serves the same reads through its proxy.
  const localProxy =
    c.beaconApiUrl === popstar.beaconApiUrl &&
    ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  const url = new URL(
    localProxy ? "/beacon-api" : c.beaconApiUrl || "/beacon-api",
    window.location.href,
  );
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new LocalizedError(
      "Check the beacon API configuration.",
      "비콘 API 설정을 확인하세요.",
    );
  const endpoint = url.href.replace(/\/$/, "") + "/eth/v1/";
  const existing = readers.get(endpoint);
  if (existing) return existing;
  const reader = createReader(endpoint);
  readers.set(endpoint, reader);
  return reader;
}

function rateLimitError(until: number) {
  const seconds = Math.max(1, Math.ceil((until - Date.now()) / 1000));
  return new LocalizedError(
    `The beacon API is receiving too many requests. Refresh the status in ${seconds} ${seconds === 1 ? "second" : "seconds"}.`,
    `비콘 API 요청이 많습니다. ${seconds}초 후 상태를 다시 조회하세요.`,
  );
}

function retryDelay(header: string | null, attempt: number) {
  const minimum = 1000 * 2 ** attempt;
  if (!header) return minimum;
  const delay = /^\d+$/.test(header)
    ? Number(header) * 1000
    : Date.parse(header) - Date.now();
  return Number.isFinite(delay) ? Math.max(minimum, delay) : minimum;
}

function createReader(endpoint: string): BeaconReader {
  const pending = new Map<string, Promise<Reply<unknown>>>();
  let queue = Promise.resolve();
  let nextRead = 0;
  let limitedUntil = 0;

  async function read(path: string): Promise<Reply<unknown>> {
    if (Date.now() < limitedUntil) throw rateLimitError(limitedUntil);
    for (let attempt = 0; ; attempt++) {
      const delay = Math.max(nextRead, limitedUntil) - Date.now();
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      // Space even fast local proxy responses so the next group cannot burst.
      nextRead = Date.now() + readIntervalMs;
      const r = await fetch(endpoint + path, {
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      if (r.status === 429) {
        const wait = retryDelay(r.headers.get("Retry-After"), attempt);
        limitedUntil = Date.now() + wait;
        if (attempt >= maxRetries || wait > maxAutoWaitMs)
          throw rateLimitError(limitedUntil);
        continue;
      }
      if (!r.ok || !r.headers.get("content-type")?.includes("json"))
        throw new LocalizedError(
          `Unable to reach the beacon API at ${path} (${r.status}).`,
          `비콘 API에 연결할 수 없습니다. ${path} (${r.status})`,
        );
      const body = await r.json();
      if (body.execution_optimistic === true || body.data == null)
        throw new LocalizedError(
          "Wait for the beacon node to finish verifying the execution block.",
          "비콘 노드가 실행 블록 검증을 마칠 때까지 기다려 주세요.",
        );
      return body;
    }
  }
  return function get<T>(path: string) {
    let result = pending.get(path);
    if (!result) {
      result = queue.then(() => read(path)).finally(() => pending.delete(path));
      queue = result.then(
        () => undefined,
        () => undefined,
      );
      pending.set(path, result);
    }
    return result as Promise<Reply<T>>;
  };
}
