// Accounts and sessions, built on Better Auth. It serves everything under
// /api/auth (sign-up, sign-in, sign-out, the current session) and owns the
// users, sessions, accounts and verifications tables.
import { randomBytes } from "node:crypto";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { openAPI } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { accounts, instanceSecrets, sessions, users, verifications } from "./db/schema.ts";

export interface AuthOptions {
  db: Db;
  /** Signs session cookies. Changing it signs everyone out. */
  secret: string;
  /** The address people open the app at, e.g. "https://fantasy.example.com". */
  appUrl: string;
  /** Other origins allowed to make signed-in requests, such as a dev server. */
  trustedOrigins: string[];
  /**
   * Addresses of the reverse proxies in front of the app, if any. With them
   * set, a client's address is read from X-Forwarded-For; without, it is the
   * address the connection came from.
   */
  trustedProxies?: string[];
}

/** Carries the connection's address to Better Auth, which cannot see the socket. */
const CLIENT_IP_HEADER = "x-client-ip";

/** The signed-in person, as the rest of the API sees them. */
export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

export function createAuth({
  db,
  secret,
  appUrl,
  trustedOrigins,
  trustedProxies = [],
}: AuthOptions) {
  const behindProxy = trustedProxies.length > 0;

  const auth = betterAuth({
    appName: "tmmaculate",
    baseURL: appUrl,
    secret,
    trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      usePlural: true,
      schema: { users, sessions, accounts, verifications },
    }),
    // No email is sent yet, so addresses are not verified and there is no
    // password reset. Both need an email sender first.
    emailAndPassword: { enabled: true },
    advanced: {
      cookiePrefix: "tmmaculate",
      // Browsers drop Secure cookies on plain http, which is how a self-hosted
      // copy on a home network is reached.
      useSecureCookies: appUrl.startsWith("https://"),
      // Better Auth skips its origin checks when NODE_ENV is "test" unless told
      // otherwise. Say so explicitly, so tests exercise what production runs.
      disableOriginCheck: false,
      disableCSRFCheck: false,
      // Sign-in attempts are rate limited per client address.
      ipAddress: behindProxy ? { trustedProxies } : { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    telemetry: { enabled: false },
    // Serves the reference for the /api/auth endpoints at /api/auth/reference.
    plugins: [openAPI()],
  });

  return {
    /**
     * Answers any request under /api/auth. `connectionAddress` is where the
     * connection came from, when the server knows.
     */
    handler(request: Request, connectionAddress?: string) {
      if (behindProxy) return auth.handler(request);
      // Never trust a value the client sent for our own header.
      const headers = new Headers(request.headers);
      headers.delete(CLIENT_IP_HEADER);
      if (connectionAddress) headers.set(CLIENT_IP_HEADER, connectionAddress);
      return auth.handler(new Request(request, { headers }));
    },

    /** The user a request's session cookie belongs to, or null. */
    async getUser(headers: Headers): Promise<SessionUser | null> {
      const session = await auth.api.getSession({ headers });
      if (!session) return null;
      const { id, name, email } = session.user;
      return { id, name, email };
    },
  };
}

const AUTH_SECRET_NAME = "auth_secret";

/**
 * The secret to sign sessions with: the configured one, or one this instance
 * generated on its first start and keeps in its database. Keeping it there
 * costs nothing in security (the same database holds the sessions themselves)
 * and means a self-hosted copy needs no setup.
 */
export async function resolveAuthSecret(db: Db, configured: string | undefined): Promise<string> {
  if (configured) return configured;
  // Two instances starting at once must end up with the same secret.
  await db
    .insert(instanceSecrets)
    .values({ name: AUTH_SECRET_NAME, value: randomBytes(32).toString("base64url") })
    .onConflictDoNothing();
  const [row] = await db
    .select({ value: instanceSecrets.value })
    .from(instanceSecrets)
    .where(eq(instanceSecrets.name, AUTH_SECRET_NAME));
  if (!row) throw new Error("Could not store the generated auth secret");
  return row.value;
}
