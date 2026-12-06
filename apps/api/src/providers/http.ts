import { ProviderError } from "./types.ts";

/** Fetches a URL and returns its parsed JSON body, or rejects with a `ProviderError`. */
export type GetJson = (url: string) => Promise<unknown>;

export interface HttpOptions {
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  /** Start requests at least this far apart, queueing any that come sooner. */
  minIntervalMs?: number;
  /** Sent with every request: a provider's key, for one that needs it. */
  headers?: Record<string, string>;
}

/**
 * A `GetJson` that turns every failure into a `ProviderError` of the right
 * kind. In particular a block page (HTML served with any status) is reported
 * as "blocked" instead of surfacing as a confusing JSON parse error.
 */
export function createGetJson({
  fetch = globalThis.fetch,
  timeoutMs = 10_000,
  minIntervalMs = 0,
  headers = {},
}: HttpOptions = {}): GetJson {
  let nextStart = 0;

  return async (url) => {
    const start = Math.max(Date.now(), nextStart);
    nextStart = start + minIntervalMs;
    if (start > Date.now()) {
      await new Promise((resolve) => setTimeout(resolve, start - Date.now()));
    }

    let res: Response;
    try {
      res = await fetch(url, {
        headers: { accept: "application/json", ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (cause) {
      throw new ProviderError("unavailable", `Request failed: ${url}`, { cause });
    }

    if (res.status === 401) {
      // Trying again soon would not help: someone has to change the key or the plan.
      throw new ProviderError(
        "blocked",
        `Refused with HTTP 401 (is the key right, and does its plan include this?): ${url}`,
      );
    }
    if (res.status === 403 || res.status === 429) {
      throw new ProviderError("blocked", `Refused with HTTP ${res.status}: ${url}`);
    }
    if (res.status === 404) {
      throw new ProviderError("not_found", `Not found: ${url}`);
    }
    if (!res.ok) {
      throw new ProviderError("unavailable", `HTTP ${res.status}: ${url}`);
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("json")) {
      throw new ProviderError(
        "blocked",
        `Expected JSON but got "${contentType}" (likely a block page): ${url}`,
      );
    }

    try {
      return await res.json();
    } catch (cause) {
      throw new ProviderError("invalid_response", `Body is not valid JSON: ${url}`, { cause });
    }
  };
}
