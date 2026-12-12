// Accounts and sessions, built on Better Auth. It serves everything under
// /api/auth (sign-up, sign-in, sign-out, the current session) and owns the
// users, sessions, accounts and verifications tables.
import { randomBytes } from "node:crypto";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { openAPI } from "better-auth/plugins";
import { and, eq, isNull } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import {
  accounts,
  fantasyTeams,
  instanceSecrets,
  leagues,
  sessions,
  users,
  verifications,
} from "./db/schema.ts";
import type { EmailMessage } from "./email/mailer.ts";
import { passwordResetEmail, verificationEmail } from "./email/messages.ts";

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
  /**
   * Sends an email in the background, without waiting for it. Left out, the
   * instance has no email: addresses are not verified and passwords cannot
   * be reset.
   */
  sendEmail?: ((message: EmailMessage) => void) | undefined;
  /**
   * Who can make an account. "invite": only someone who signs up from a
   * league's invite link, and the first person on a new installation (or
   * nobody could ever start). "open", the default: anyone.
   */
  signups?: "open" | "invite";
}

/** The request header a sign-up from an invite link carries the link's code in. */
export const INVITE_HEADER = "x-invite-code";

export const MAX_NAME_LENGTH = 60;

/**
 * A display name as it is stored: no space at either end, single spaces
 * inside. Refuses one that is then empty or too long.
 */
function cleanName(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, " ");
  if (cleaned.length < 1 || cleaned.length > MAX_NAME_LENGTH) {
    throw new APIError("BAD_REQUEST", {
      code: "INVALID_NAME",
      message: `Your name must be 1 to ${MAX_NAME_LENGTH} characters long.`,
    });
  }
  return cleaned;
}

/** How long the link in an email works. */
const VERIFICATION_LINK_SECONDS = 24 * 60 * 60;
const RESET_LINK_SECONDS = 60 * 60;

/** Carries the connection's address to Better Auth, which cannot see the socket. */
const CLIENT_IP_HEADER = "x-client-ip";

/** The signed-in person, as the rest of the API sees them. */
export interface SessionUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
}

export function createAuth({
  db,
  secret,
  appUrl,
  trustedOrigins,
  trustedProxies = [],
  sendEmail,
  signups = "open",
}: AuthOptions) {
  const behindProxy = trustedProxies.length > 0;

  /** Whether making an account takes an invite right now. */
  async function needsInvite(): Promise<boolean> {
    if (signups === "open") return false;
    const [anyone] = await db.select({ id: users.id }).from(users).limit(1);
    return anyone !== undefined;
  }

  /** Refuses a new account that needs an invite and has none that works. */
  async function checkInvite(headers: Headers | undefined): Promise<void> {
    if (!(await needsInvite())) return;
    const code = headers?.get(INVITE_HEADER);
    const [league] = code
      ? await db
          .select({ id: leagues.id })
          .from(leagues)
          .where(and(eq(leagues.inviteCode, code), isNull(leagues.endedAt)))
      : [];
    if (league) return;
    // A link that hands a team over invites its new owner just as well.
    const [team] = code
      ? await db
          .select({ id: fantasyTeams.id })
          .from(fantasyTeams)
          .innerJoin(leagues, eq(leagues.id, fantasyTeams.leagueId))
          .where(and(eq(fantasyTeams.handoverCode, code), isNull(leagues.endedAt)))
      : [];
    if (team) return;
    throw new APIError("FORBIDDEN", {
      code: "INVITE_REQUIRED",
      message:
        "New accounts are by invitation here. Open the invite link a league sent you and create your account from there.",
    });
  }

  // Links in an email lead back to where the person asked from when that is
  // one of our own addresses (in development, the dev server), and otherwise
  // to the app's address. Never to an address a request merely claims.
  const ownOrigins = new Set([appUrl, ...trustedOrigins]);
  function pageLink(request: Request | undefined, path: string, token: string) {
    const origin = request?.headers.get("origin");
    const base = origin && ownOrigins.has(origin) ? origin : appUrl;
    return `${base}${path}?token=${encodeURIComponent(token)}`;
  }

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
    // Nobody has to verify before using the app: a new account is signed in
    // at once and reminded to confirm its address.
    emailAndPassword: {
      enabled: true,
      ...(sendEmail
        ? {
            resetPasswordTokenExpiresIn: RESET_LINK_SECONDS,
            // Whoever knew the old password is signed out everywhere.
            revokeSessionsOnPasswordReset: true,
            sendResetPassword: async ({ user, token }, request) => {
              const link = pageLink(request, "/reset-password", token);
              sendEmail({ to: user.email, ...passwordResetEmail(link) });
            },
            // Only someone who can read the inbox gets this far, which is all
            // that verifying an address proves.
            onPasswordReset: async ({ user }) => {
              await db
                .update(users)
                .set({ emailVerified: true, updatedAt: new Date() })
                .where(and(eq(users.id, user.id), eq(users.emailVerified, false)));
            },
          }
        : {}),
    },
    ...(sendEmail
      ? {
          emailVerification: {
            sendOnSignUp: true,
            expiresIn: VERIFICATION_LINK_SECONDS,
            sendVerificationEmail: async ({ user, token }, request) => {
              const link = pageLink(request, "/verify-email", token);
              sendEmail({ to: user.email, ...verificationEmail(link) });
            },
          },
        }
      : {}),
    // An address changes when the link sent to the new one is opened, which
    // shows the inbox is theirs. An account that never confirmed its address
    // (every account, where there is no mail server) changes it at once:
    // nothing was proven about the old one either. The handler below asks
    // for the password first.
    user: { changeEmail: { enabled: true, updateEmailWithoutVerification: true } },
    // Display names are shown to other people, so the same rule holds however
    // one is set: at sign-up or changed later.
    databaseHooks: {
      user: {
        // Every way an account can come to exist passes through here.
        create: {
          before: async (user, context) => {
            const name = cleanName(user.name);
            await checkInvite(context?.headers);
            return { data: { name } };
          },
        },
        update: {
          before: async (user) =>
            typeof user.name === "string" ? { data: { name: cleanName(user.name) } } : undefined,
        },
      },
    },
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

  /**
   * Changing the address takes the password, like changing the password
   * does: with the address goes the way to reset the password, so a session
   * left open on a shared computer must not be enough. Better Auth does not
   * ask, so this does before the request reaches it. Null when it may go on.
   */
  async function refusedForPassword(request: Request): Promise<Response | null> {
    if (request.method !== "POST" || !CHANGE_EMAIL.test(new URL(request.url).pathname)) return null;
    const sent = (await request
      .clone()
      .json()
      .catch(() => null)) as { password?: unknown } | null;
    const password = typeof sent?.password === "string" ? sent.password : "";
    try {
      await auth.api.verifyPassword({ headers: request.headers, body: { password } });
      return null;
    } catch (error) {
      if (!(error instanceof APIError)) throw error;
      return Response.json(
        { code: error.body?.code ?? "INVALID_PASSWORD", message: error.body?.message ?? "" },
        { status: error.statusCode },
      );
    }
  }

  return {
    /**
     * Answers any request under /api/auth. `connectionAddress` is where the
     * connection came from, when the server knows.
     */
    async handler(request: Request, connectionAddress?: string) {
      const refused = await refusedForPassword(request);
      if (refused) return refused;
      if (behindProxy) return auth.handler(request);
      // Never trust a value the client sent for our own header.
      const headers = new Headers(request.headers);
      headers.delete(CLIENT_IP_HEADER);
      if (connectionAddress) headers.set(CLIENT_IP_HEADER, connectionAddress);
      return auth.handler(new Request(request, { headers }));
    },

    /** Whether making an account takes an invite link right now. */
    needsInvite,

    /** The user a request's session cookie belongs to, or null. */
    async getUser(headers: Headers): Promise<SessionUser | null> {
      const session = await auth.api.getSession({ headers });
      if (!session) return null;
      const { id, name, email, emailVerified } = session.user;
      return { id, name, email, emailVerified };
    },
  };
}

const CHANGE_EMAIL = /\/api\/auth\/change-email\/?$/;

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
