// API tokens: how a script signs in. A person makes one on their account
// page and sends it as `Authorization: Bearer tmm_...`; the request is then
// theirs, as if they had made it in a browser. A token that can only read
// makes no changes.
//
// The token itself is shown once, when it is made. Only its SHA-256 is kept,
// which is enough here because a token is 32 random bytes, not a password
// someone chose.
import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { SessionUser } from "./auth.ts";
import type { ApiToken, NewApiToken, TokenAccess } from "./contract.ts";
import type { Db } from "./db/client.ts";
import { apiTokens, leagues, users } from "./db/schema.ts";
import { LeagueError, requireMember } from "./leagues/access.ts";
import { chainOf } from "./leagues/seasons.ts";

/** What every token starts with, so one can be told from other secrets. */
export const TOKEN_PREFIX = "tmm_";
/** One person keeps at most this many. */
export const MAX_TOKENS = 10;
export const MAX_TOKEN_NAME = 60;
/** How many requests a token may make in a minute. */
export const REQUESTS_A_MINUTE = 120;

const MINUTE = 60 * 1000;
/** `last_used_at` is written this often at most, not with every request. */
const USE_NOTED_EVERY = 5 * MINUTE;

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

/** The token a request carries, or null when it carries none. */
export function bearerOf(authorization: string | undefined): string | null {
  const [scheme, token, ...rest] = (authorization ?? "").trim().split(/\s+/);
  if (scheme?.toLowerCase() !== "bearer" || !token || rest.length > 0) return null;
  return token;
}

export type TokenService = ReturnType<typeof createTokenService>;

export function createTokenService(db: Db, now: () => Date = () => new Date()) {
  // Requests made in the minute that is running, by token. Kept in memory:
  // it is there to stop a script that has run away, not to meter anything.
  const spent = new Map<number, { since: number; requests: number }>();

  const described = (row: typeof apiTokens.$inferSelect, leagueName: string | null): ApiToken => ({
    id: row.id,
    name: row.name,
    access: row.access,
    league: row.leagueId === null ? null : { id: row.leagueId, name: leagueName ?? "" },
    ending: row.ending,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  });

  return {
    /** A person's tokens, the oldest first. */
    async list(user: SessionUser): Promise<ApiToken[]> {
      const rows = await db
        .select({ token: apiTokens, leagueName: leagues.name })
        .from(apiTokens)
        .leftJoin(leagues, eq(leagues.id, apiTokens.leagueId))
        .where(eq(apiTokens.userId, user.id))
        .orderBy(asc(apiTokens.id));
      return rows.map(({ token, leagueName }) => described(token, leagueName));
    },

    /** Makes a token. The answer is the only place the token itself ever is. */
    async create(
      user: SessionUser,
      {
        name,
        access,
        leagueId,
      }: { name: string; access: TokenAccess; leagueId?: number | null | undefined },
    ): Promise<NewApiToken> {
      // A token for one league is for a league its owner is in.
      const league = leagueId == null ? null : (await requireMember(db, leagueId, user)).league;
      const have = await db.$count(apiTokens, eq(apiTokens.userId, user.id));
      if (have >= MAX_TOKENS) {
        throw new LeagueError(
          "conflict",
          `You already have ${MAX_TOKENS} API tokens, the most one account keeps. Revoke one first.`,
        );
      }
      const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
      const [row] = await db
        .insert(apiTokens)
        .values({
          userId: user.id,
          name,
          access,
          leagueId: league?.id ?? null,
          hash: hashOf(token),
          ending: token.slice(-4),
          createdAt: now(),
        })
        .returning();
      if (!row) throw new Error("The token was not written");
      return { ...described(row, league?.name ?? null), token };
    },

    /** Ends a token: whatever still sends it is signed out. */
    async revoke(user: SessionUser, tokenId: number): Promise<void> {
      const gone = await db
        .delete(apiTokens)
        .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, user.id)))
        .returning({ id: apiTokens.id });
      if (gone.length === 0) throw new LeagueError("not_found", "You have no such API token.");
      spent.delete(tokenId);
    },

    /** Whose token this is and what it may do, or null when it is nobody's. */
    async userOf(token: string): Promise<{
      id: number;
      access: TokenAccess;
      leagueId: number | null;
      user: SessionUser;
    } | null> {
      if (!token.startsWith(TOKEN_PREFIX)) return null;
      const [row] = await db
        .select({
          id: apiTokens.id,
          access: apiTokens.access,
          leagueId: apiTokens.leagueId,
          lastUsedAt: apiTokens.lastUsedAt,
          userId: users.id,
          name: users.name,
          email: users.email,
          emailVerified: users.emailVerified,
        })
        .from(apiTokens)
        .innerJoin(users, eq(users.id, apiTokens.userId))
        .where(eq(apiTokens.hash, hashOf(token)));
      if (!row) return null;
      const at = now();
      if (!row.lastUsedAt || at.getTime() - row.lastUsedAt.getTime() >= USE_NOTED_EVERY) {
        await db.update(apiTokens).set({ lastUsedAt: at }).where(eq(apiTokens.id, row.id));
      }
      const { id, access, leagueId, userId, name, email, emailVerified } = row;
      return { id, access, leagueId, user: { id: userId, name, email, emailVerified } };
    },

    /**
     * Whether a token made for one league may ask for this path: the league
     * itself in any of its seasons, and who the token's owner is.
     */
    async reaches(leagueId: number, method: string, path: string): Promise<boolean> {
      if (method === "GET" && path === "/api/v1/me") return true;
      const asked = /^\/api\/v1\/leagues\/(\d+)(?:\/|$)/.exec(path)?.[1];
      if (asked === undefined) return false;
      if (Number(asked) === leagueId) return true;
      return (await chainOf(db, leagueId)).includes(Number(asked));
    },

    /**
     * Counts a request against a token's minute. Null when it may go ahead,
     * or how many seconds until the token may ask again.
     */
    spend(tokenId: number): number | null {
      const at = now().getTime();
      const window = spent.get(tokenId);
      if (!window || at - window.since >= MINUTE) {
        spent.set(tokenId, { since: at, requests: 1 });
        return null;
      }
      window.requests += 1;
      if (window.requests <= REQUESTS_A_MINUTE) return null;
      return Math.max(1, Math.ceil((window.since + MINUTE - at) / 1000));
    },
  };
}
