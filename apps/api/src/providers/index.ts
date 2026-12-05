import { createEspnProvider } from "./espn.ts";
import { createGetJson } from "./http.ts";
import type { StatsProvider } from "./types.ts";

export const PROVIDER_IDS = ["espn"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** Requests to a provider start at least this far apart, whatever is asking. */
const MIN_REQUEST_INTERVAL_MS = 300;

export function createProvider(id: ProviderId): StatsProvider {
  const getJson = createGetJson({ minIntervalMs: MIN_REQUEST_INTERVAL_MS });
  switch (id) {
    case "espn":
      return createEspnProvider({ getJson });
  }
}
