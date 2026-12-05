import { ProviderError } from "./types.ts";

/** Fetches a URL and returns its parsed JSON body, or rejects with a `ProviderError`. */
export type GetJson = (url: string) => Promise<unknown>;

export interface HttpOptions {
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

/**
 * A `GetJson` that turns every failure into a `ProviderError` of the right
 * kind. In particular a block page (HTML served with any status) is reported
 * as "blocked" instead of surfacing as a confusing JSON parse error.
 */
export function createGetJson({
  fetch = globalThis.fetch,
  timeoutMs = 10_000,
}: HttpOptions = {}): GetJson {
  return async (url) => {
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (cause) {
      throw new ProviderError("unavailable", `Request failed: ${url}`, { cause });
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
