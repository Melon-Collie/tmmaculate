import { createBalldontlieProvider } from "./balldontlie.ts";
import { createEspnProvider } from "./espn.ts";
import { createGetJson } from "./http.ts";
import type { StatsProvider } from "./types.ts";

export const PROVIDER_IDS = ["espn", "balldontlie"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const isProviderId = (text: string | undefined): text is ProviderId =>
  (PROVIDER_IDS as readonly string[]).includes(text ?? "");

/** What a provider needs from the operator. The names are those of the settings. */
export interface ProviderSettings {
  BALLDONTLIE_API_KEY?: string | undefined;
  /** What the key's plan allows: 5 on the free plan, 60 on ALL-STAR, 600 on GOAT. */
  BALLDONTLIE_REQUESTS_PER_MINUTE?: number | undefined;
}

/** Requests to ESPN start at least this far apart, whatever is asking. */
const ESPN_REQUEST_INTERVAL_MS = 300;

/** How far under a plan's limit to stay, so a slow clock on either side is no trouble. */
const HEADROOM = 1.1;

export function createProvider(id: ProviderId, settings: ProviderSettings = {}): StatsProvider {
  switch (id) {
    case "espn":
      return createEspnProvider({
        getJson: createGetJson({ minIntervalMs: ESPN_REQUEST_INTERVAL_MS }),
      });
    case "balldontlie": {
      const key = settings.BALLDONTLIE_API_KEY;
      if (!key) {
        throw new Error("balldontlie needs a key of your own: set BALLDONTLIE_API_KEY.");
      }
      const perMinute = settings.BALLDONTLIE_REQUESTS_PER_MINUTE ?? 60;
      return createBalldontlieProvider({
        getJson: createGetJson({
          minIntervalMs: Math.ceil((60_000 / perMinute) * HEADROOM),
          // The bare key: balldontlie wants no "Bearer" in front of it.
          headers: { authorization: key },
        }),
      });
    }
  }
}
