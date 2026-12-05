// Shared by tests. Not used by the app.
import type { AppDeps } from "./app.ts";
import type { LeagueService } from "./leagues/service.ts";

export const TEST_ORIGIN = "http://localhost:3000";

/**
 * Everything `createApp` needs besides the database ping, for tests that do
 * not involve accounts: nobody is ever signed in, and touching the league
 * service is a test failure.
 */
export function signedOutDeps(): Omit<AppDeps, "pingDb"> {
  return {
    authHandler: () => new Response(null, { status: 404 }),
    getUser: async () => null,
    trustedOrigins: [TEST_ORIGIN],
    emailEnabled: false,
    leagues: new Proxy({} as LeagueService, {
      get: (_, method) => () => {
        throw new Error(`leagues.${String(method)} was called for a signed-out request`);
      },
    }),
  };
}
