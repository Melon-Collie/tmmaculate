import { describe, expect, it } from "vitest";
import { createGetJson } from "./http.ts";
import { ProviderError } from "./types.ts";

function getJsonAnswering(respond: () => Response | Promise<Response>) {
  return createGetJson({ fetch: async () => respond(), timeoutMs: 50 });
}

async function kindOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProviderError);
  return (error as ProviderError).kind;
}

describe("createGetJson", () => {
  it("returns the parsed body", async () => {
    const getJson = getJsonAnswering(() => Response.json({ ok: true }));
    expect(await getJson("https://example.test/a")).toEqual({ ok: true });
  });

  it.each([403, 429])("reports HTTP %i as blocked", async (status) => {
    const getJson = getJsonAnswering(() => Response.json({}, { status }));
    expect(await kindOf(getJson("https://example.test/a"))).toBe("blocked");
  });

  it("reports an HTML page served with 200 as blocked, not as bad JSON", async () => {
    const getJson = getJsonAnswering(
      () =>
        new Response("<html>Access Denied</html>", { headers: { "content-type": "text/html" } }),
    );
    expect(await kindOf(getJson("https://example.test/a"))).toBe("blocked");
  });

  it("reports a refused key as blocked, and says what to look at", async () => {
    const getJson = getJsonAnswering(() => Response.json({}, { status: 401 }));
    const error = await getJson("https://example.test/a").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).kind).toBe("blocked");
    expect((error as ProviderError).message).toContain("is the key right");
  });

  it("sends the headers it was given with every request", async () => {
    const seen: (string | null)[] = [];
    const getJson = createGetJson({
      headers: { authorization: "a-key" },
      fetch: async (_url, init) => {
        const headers = new Headers(init?.headers);
        seen.push(headers.get("authorization"), headers.get("accept"));
        return Response.json({});
      },
    });
    await getJson("https://example.test/a");
    expect(seen).toEqual(["a-key", "application/json"]);
  });

  it("reports 404 as not_found", async () => {
    const getJson = getJsonAnswering(() => Response.json({}, { status: 404 }));
    expect(await kindOf(getJson("https://example.test/a"))).toBe("not_found");
  });

  it("reports a 5xx as unavailable", async () => {
    const getJson = getJsonAnswering(() => Response.json({}, { status: 503 }));
    expect(await kindOf(getJson("https://example.test/a"))).toBe("unavailable");
  });

  it("reports a network failure as unavailable and keeps the cause", async () => {
    const cause = new TypeError("fetch failed");
    const getJson = getJsonAnswering(() => {
      throw cause;
    });
    const error = await getJson("https://example.test/a").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).kind).toBe("unavailable");
    expect((error as ProviderError).cause).toBe(cause);
  });

  it("reports a timeout as unavailable", async () => {
    const getJson = createGetJson({
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    });
    expect(await kindOf(getJson("https://example.test/a"))).toBe("unavailable");
  });

  it("reports a truncated JSON body as invalid_response", async () => {
    const getJson = getJsonAnswering(
      () => new Response('{"events": [', { headers: { "content-type": "application/json" } }),
    );
    expect(await kindOf(getJson("https://example.test/a"))).toBe("invalid_response");
  });

  it("spaces requests out when a minimum interval is set", async () => {
    const startedAt: number[] = [];
    const getJson = createGetJson({
      minIntervalMs: 40,
      fetch: async () => {
        startedAt.push(Date.now());
        return Response.json({});
      },
    });
    await Promise.all([getJson("https://example.test/1"), getJson("https://example.test/2")]);
    await getJson("https://example.test/3");

    const [first = 0, second = 0, third = 0] = startedAt;
    // Timers may fire a millisecond or two early.
    expect(second - first).toBeGreaterThanOrEqual(35);
    expect(third - second).toBeGreaterThanOrEqual(35);
  });
});
