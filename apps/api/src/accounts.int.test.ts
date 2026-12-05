// Accounts and leagues end to end: the real app, Better Auth and Postgres,
// driven over HTTP the way a browser would.
import { DEFAULT_NBA_RULES } from "@tmmaculate/scoring";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createAuth, resolveAuthSecret } from "./auth.ts";
import { createDb } from "./db/client.ts";
import { instanceSecrets } from "./db/schema.ts";
import { loadEnv } from "./env.ts";
import { createLeagueService, type LeagueDetail } from "./leagues/service.ts";
import { MIGRATIONS_DIR } from "./paths.ts";
import { TEST_ORIGIN } from "./testing.ts";

const database = createDb(loadEnv().DATABASE_URL);
const { db } = database;

const auth = createAuth({
  db,
  secret: "a-secret-for-tests-that-is-long-enough",
  appUrl: TEST_ORIGIN,
  trustedOrigins: [],
});
const app = createApp({
  pingDb: database.ping,
  authHandler: auth.handler,
  getUser: auth.getUser,
  trustedOrigins: [TEST_ORIGIN],
  leagues: createLeagueService(db),
});

beforeAll(() => database.migrate(MIGRATIONS_DIR));
afterAll(() => database.close());
beforeEach(async () => {
  await db.execute(sql`truncate users, leagues, instance_secrets restart identity cascade`);
});

/** A browser: it keeps the cookies it is given and sends them back. */
function browser() {
  const cookies = new Map<string, string>();

  async function request(
    method: string,
    path: string,
    body?: unknown,
    origin = TEST_ORIGIN,
  ): Promise<Response> {
    const res = await app.request(path, {
      method,
      headers: {
        origin,
        cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    for (const header of res.headers.getSetCookie()) {
      const [pair = "", ...attributes] = header.split(";");
      const name = pair.slice(0, pair.indexOf("=")).trim();
      const value = pair.slice(pair.indexOf("=") + 1);
      const expired = attributes.some((attribute) => /^\s*max-age=0$/i.test(attribute));
      if (expired || value === "") cookies.delete(name);
      else cookies.set(name, value);
    }
    return res;
  }

  return {
    get: (path: string) => request("GET", path),
    post: (path: string, body?: unknown) => request("POST", path, body),
    patch: (path: string, body: unknown) => request("PATCH", path, body),
    delete: (path: string) => request("DELETE", path),
    /** The same delete, but made by a page on another site in this browser. */
    deleteFrom: (origin: string, path: string) => request("DELETE", path, undefined, origin),
  };
}

const PASSWORD = "correct horse battery";

/** A browser signed up and in as a new user called `name`. */
async function signedUp(name: string) {
  const user = browser();
  const res = await user.post("/api/auth/sign-up/email", {
    name,
    email: `${name.toLowerCase()}@example.com`,
    password: PASSWORD,
  });
  expect(res.status).toBe(200);
  const me = (await (await user.get("/api/v1/me")).json()) as { id: string };
  return { ...user, id: me.id };
}

/** Ana's league "Friday Night Hoops", with her team "Bricklayers". */
async function leagueOf(ana: Awaited<ReturnType<typeof signedUp>>, extra: object = {}) {
  const res = await ana.post("/api/v1/leagues", {
    name: "Friday Night Hoops",
    teamName: "Bricklayers",
    ...extra,
  });
  expect(res.status).toBe(201);
  return (await res.json()) as LeagueDetail;
}

async function joined(name: string, league: LeagueDetail, teamName = `${name}'s team`) {
  const user = await signedUp(name);
  const res = await user.post(`/api/v1/invites/${league.inviteCode}/join`, { teamName });
  expect(res.status).toBe(201);
  const after = (await res.json()) as LeagueDetail;
  const team = after.teams.find((candidate) => candidate.owner.id === user.id);
  if (!team) throw new Error("joined, but has no team");
  return { ...user, teamId: team.id };
}

const errorCode = async (res: Response) =>
  ((await res.json()) as { error: { code: string } }).error.code;

describe("accounts", () => {
  it("signs up, stays signed in, signs out and signs back in", async () => {
    const ana = browser();
    expect((await ana.get("/api/v1/me")).status).toBe(401);

    const signUp = await ana.post("/api/auth/sign-up/email", {
      name: "Ana",
      email: "ana@example.com",
      password: PASSWORD,
    });
    expect(signUp.status).toBe(200);
    const me = await ana.get("/api/v1/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({
      id: expect.any(String),
      name: "Ana",
      email: "ana@example.com",
    });

    expect((await ana.post("/api/auth/sign-out", {})).status).toBe(200);
    expect((await ana.get("/api/v1/me")).status).toBe(401);

    const signIn = await ana.post("/api/auth/sign-in/email", {
      email: "ana@example.com",
      password: PASSWORD,
    });
    expect(signIn.status).toBe(200);
    expect((await ana.get("/api/v1/me")).status).toBe(200);
  });

  it("refuses a wrong password, a second account for an email, and a short password", async () => {
    await signedUp("Ana");

    const wrong = await browser().post("/api/auth/sign-in/email", {
      email: "ana@example.com",
      password: "not the password",
    });
    expect(wrong.status).toBe(401);

    const again = await browser().post("/api/auth/sign-up/email", {
      name: "Also Ana",
      email: "ana@example.com",
      password: PASSWORD,
    });
    expect(again.ok).toBe(false);

    const short = await browser().post("/api/auth/sign-up/email", {
      name: "Ben",
      email: "ben@example.com",
      password: "short",
    });
    expect(short.ok).toBe(false);
  });

  it("refuses to sign in from another site's page", async () => {
    await signedUp("Ana");
    const res = await app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ email: "ana@example.com", password: PASSWORD }),
    });
    expect(res.status).toBe(403);
  });

  it("stores passwords hashed", async () => {
    await signedUp("Ana");
    const rows = await db.execute<{ password: string }>(sql`select password from accounts`);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.password).not.toContain(PASSWORD);
  });
});

describe("the auth secret", () => {
  it("is generated once and kept, unless one is configured", async () => {
    const first = await resolveAuthSecret(db, undefined);
    expect(first.length).toBeGreaterThanOrEqual(32);
    expect(await resolveAuthSecret(db, undefined)).toBe(first);
    expect(await db.select().from(instanceSecrets)).toHaveLength(1);

    expect(await resolveAuthSecret(db, "x".repeat(40))).toBe("x".repeat(40));
  });
});

describe("creating a league", () => {
  it("makes the creator commissioner with the first team, and uses the defaults", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);

    expect(league).toMatchObject({
      name: "Friday Night Hoops",
      sport: "nba",
      maxTeams: 10,
      scoringRules: DEFAULT_NBA_RULES,
      commissionerId: ana.id,
      teams: [{ name: "Bricklayers", owner: { id: ana.id, name: "Ana" } }],
    });
    expect(league.inviteCode.length).toBeGreaterThanOrEqual(12);

    const list = await (await ana.get("/api/v1/leagues")).json();
    expect(list).toEqual({
      leagues: [
        {
          id: league.id,
          name: "Friday Night Hoops",
          sport: "nba",
          maxTeams: 10,
          teamCount: 1,
          commissionerId: ana.id,
          myTeam: { id: league.teams[0]?.id, name: "Bricklayers" },
        },
      ],
    });
    expect(await (await ana.get(`/api/v1/leagues/${league.id}`)).json()).toEqual(league);
  });

  it("accepts a size and custom scoring rules", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana, { maxTeams: 4, scoringRules: { points: 1, blocks: 4.5 } });
    expect(league).toMatchObject({ maxTeams: 4, scoringRules: { points: 1, blocks: 4.5 } });
  });

  it("refuses names that are blank and rules it does not understand", async () => {
    const ana = await signedUp("Ana");
    const blank = await ana.post("/api/v1/leagues", { name: "   ", teamName: "Bricklayers" });
    expect(blank.status).toBe(400);

    const badRules = await ana.post("/api/v1/leagues", {
      name: "League",
      teamName: "Team",
      scoringRules: { dunks: 2 },
    });
    expect(badRules.status).toBe(400);
    expect(await (await ana.get("/api/v1/leagues")).json()).toEqual({ leagues: [] });
  });

  it("does not show a league to someone who is not in it", async () => {
    const league = await leagueOf(await signedUp("Ana"));
    const ben = await signedUp("Ben");

    const res = await ben.get(`/api/v1/leagues/${league.id}`);
    expect(res.status).toBe(404);
    expect(await (await ben.get("/api/v1/leagues")).json()).toEqual({ leagues: [] });
  });
});

describe("joining a league", () => {
  it("shows what an invite leads to, signed in or not", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const preview = {
      leagueId: league.id,
      name: "Friday Night Hoops",
      sport: "nba",
      maxTeams: 10,
      teamCount: 1,
      commissionerName: "Ana",
    };

    const signedOut = await browser().get(`/api/v1/invites/${league.inviteCode}`);
    expect(await signedOut.json()).toEqual({ ...preview, isMember: false });
    const asAna = await ana.get(`/api/v1/invites/${league.inviteCode}`);
    expect(await asAna.json()).toEqual({ ...preview, isMember: true });

    expect((await browser().get("/api/v1/invites/not-a-code")).status).toBe(404);
  });

  it("adds a team for the person joining", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const ben = await joined("Ben", league, "Airballs");

    const after = (await (await ben.get(`/api/v1/leagues/${league.id}`)).json()) as LeagueDetail;
    expect(after.teams.map((team) => [team.name, team.owner.name])).toEqual([
      ["Bricklayers", "Ana"],
      ["Airballs", "Ben"],
    ]);
    expect(await (await ben.get("/api/v1/leagues")).json()).toMatchObject({
      leagues: [{ id: league.id, teamCount: 2, myTeam: { name: "Airballs" } }],
    });
  });

  it("refuses a second team, a taken name, a full league and a bad code", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana, { maxTeams: 2 });
    const join = `/api/v1/invites/${league.inviteCode}/join`;

    const twice = await ana.post(join, { teamName: "Another" });
    expect(twice.status).toBe(409);

    const ben = await signedUp("Ben");
    // Team names are compared without regard to case.
    const taken = await ben.post(join, { teamName: "BRICKLAYERS" });
    expect(taken.status).toBe(409);
    expect((await ben.post(join, { teamName: "Airballs" })).status).toBe(201);

    const cy = await signedUp("Cy");
    const full = await cy.post(join, { teamName: "Latecomers" });
    expect(full.status).toBe(409);
    expect(((await full.json()) as { error: { message: string } }).error.message).toContain("full");

    const bad = await cy.post("/api/v1/invites/not-a-code/join", { teamName: "Latecomers" });
    expect(bad.status).toBe(404);
  });

  it("lets only one of two people take the last spot at the same moment", async () => {
    const league = await leagueOf(await signedUp("Ana"), { maxTeams: 2 });
    const ben = await signedUp("Ben");
    const cy = await signedUp("Cy");
    const join = `/api/v1/invites/${league.inviteCode}/join`;

    const results = await Promise.all([
      ben.post(join, { teamName: "Airballs" }),
      cy.post(join, { teamName: "Latecomers" }),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
  });
});

describe("running a league", () => {
  it("lets the commissioner, and nobody else, change its settings", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const ben = await joined("Ben", league);
    const path = `/api/v1/leagues/${league.id}`;

    const notAllowed = await ben.patch(path, { name: "Ben's League" });
    expect(notAllowed.status).toBe(403);

    const changed = await ana.patch(path, {
      name: "Saturday Morning Hoops",
      maxTeams: 12,
      scoringRules: { points: 1, turnovers: -2 },
    });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({
      name: "Saturday Morning Hoops",
      maxTeams: 12,
      scoringRules: { points: 1, turnovers: -2 },
    });

    // Only what is sent changes.
    const partial = await ana.patch(path, { maxTeams: 8 });
    expect(await partial.json()).toMatchObject({ name: "Saturday Morning Hoops", maxTeams: 8 });
  });

  it("refuses to shrink a league below the teams it has", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    await joined("Ben", league);
    await joined("Cy", league);

    const res = await ana.patch(`/api/v1/leagues/${league.id}`, { maxTeams: 2 });
    expect(res.status).toBe(409);
    expect((await ana.patch(`/api/v1/leagues/${league.id}`, { maxTeams: 3 })).status).toBe(200);
  });

  it("turns old invite links off when the code is replaced", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const ben = await joined("Ben", league);

    expect((await ben.post(`/api/v1/leagues/${league.id}/invite-code`)).status).toBe(403);
    const res = await ana.post(`/api/v1/leagues/${league.id}/invite-code`);
    const { inviteCode } = (await res.json()) as LeagueDetail;
    expect(inviteCode).not.toBe(league.inviteCode);

    const cy = await signedUp("Cy");
    const old = await cy.post(`/api/v1/invites/${league.inviteCode}/join`, { teamName: "Cy's" });
    expect(old.status).toBe(404);
    expect((await cy.post(`/api/v1/invites/${inviteCode}/join`, { teamName: "Cy's" })).status).toBe(
      201,
    );
  });

  it("lets a team's owner or the commissioner rename it, to a name nobody has", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const ben = await joined("Ben", league, "Airballs");
    const cy = await joined("Cy", league, "Latecomers");
    const bensTeam = `/api/v1/leagues/${league.id}/teams/${ben.teamId}`;

    expect((await cy.patch(bensTeam, { name: "Losers" })).status).toBe(403);
    expect((await ben.patch(bensTeam, { name: "latecomers" })).status).toBe(409);

    const byOwner = (await (await ben.patch(bensTeam, { name: "Swish" })).json()) as LeagueDetail;
    expect(byOwner.teams.map((team) => team.name)).toEqual(["Bricklayers", "Swish", "Latecomers"]);
    // Changing only the capitals of your own name is fine.
    expect((await ben.patch(bensTeam, { name: "SWISH" })).status).toBe(200);

    expect((await ana.patch(bensTeam, { name: "Renamed by Ana" })).status).toBe(200);
    expect(
      (await ana.patch(`/api/v1/leagues/${league.id}/teams/999`, { name: "Ghosts" })).status,
    ).toBe(404);
  });

  it("lets a member leave and the commissioner remove a team, but not leave", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const ben = await joined("Ben", league);
    const cy = await joined("Cy", league);
    const team = (id: number | undefined) => `/api/v1/leagues/${league.id}/teams/${id}`;

    expect((await ben.delete(team(cy.teamId))).status).toBe(403);
    expect(await errorCode(await ana.delete(team(league.teams[0]?.id)))).toBe("conflict");

    expect((await ben.delete(team(ben.teamId))).status).toBe(204);
    expect(await (await ben.get("/api/v1/leagues")).json()).toEqual({ leagues: [] });
    expect((await ben.get(`/api/v1/leagues/${league.id}`)).status).toBe(404);

    expect((await ana.delete(team(cy.teamId))).status).toBe(204);
    const after = (await (await ana.get(`/api/v1/leagues/${league.id}`)).json()) as LeagueDetail;
    expect(after.teams.map((t) => t.owner.name)).toEqual(["Ana"]);
  });

  it("lets only the commissioner delete the league", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const ben = await joined("Ben", league);
    const path = `/api/v1/leagues/${league.id}`;

    expect((await ben.delete(path)).status).toBe(403);
    expect((await ana.delete(path)).status).toBe(204);
    expect((await ana.get(path)).status).toBe(404);
    expect(await (await ben.get("/api/v1/leagues")).json()).toEqual({ leagues: [] });
  });

  it("refuses changes sent from another site's page, even with a valid session", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const res = await ana.deleteFrom("https://evil.example", `/api/v1/leagues/${league.id}`);
    expect(res.status).toBe(403);
    expect((await ana.get(`/api/v1/leagues/${league.id}`)).status).toBe(200);
  });
});
