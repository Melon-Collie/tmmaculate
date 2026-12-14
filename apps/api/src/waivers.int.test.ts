// Waivers: the real app and Postgres, a small made-up NBA, and a clock the
// tests move by hand. Claims are settled at 8 in the morning Eastern unless
// a league says otherwise, which
// is 13:00 UTC in these winter weeks.
import type { StatLine } from "@tmmaculate/scoring";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import type {
  League,
  LeagueDraft,
  LeaguePlayerList,
  LeagueWaivers,
  NewClaim,
  RosterMove,
  TeamRoster,
  WaiverClaim,
} from "./contract.ts";
import { createDb } from "./db/client.ts";
import { games, playerGameStats, players, teams } from "./db/schema.ts";
import { loadEnv } from "./env.ts";
import { createDraftService } from "./leagues/draft.ts";
import { createFeedService } from "./leagues/feed.ts";
import { createLineupService } from "./leagues/lineups.ts";
import { createMatchupService } from "./leagues/matchups.ts";
import { createRosterService } from "./leagues/rosters.ts";
import { createLeagueService } from "./leagues/service.ts";
import { settleDueLeagues } from "./leagues/sweep.ts";
import { createTradeService } from "./leagues/trades.ts";
import { createWaiverService } from "./leagues/waivers.ts";
import { createLiveService } from "./live/index.ts";
import { createEmailSettingsService } from "./notices/settings.ts";
import { MIGRATIONS_DIR } from "./paths.ts";
import { noticesOf, TEST_ORIGIN, testBrowser } from "./testing.ts";
import { createTokenService } from "./tokens.ts";

const database = createDb(loadEnv().DATABASE_URL);
const { db } = database;

/** A Sunday afternoon in the 2026-27 season. */
const START = "2026-11-29T20:00:00Z";
let clock = new Date(START);
const now = () => clock;
const at = (iso: string) => {
  clock = new Date(iso);
};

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
  emailEnabled: false,
  leagues: createLeagueService(db, now),
  rosters: createRosterService(db, now),
  lineups: createLineupService(db, now),
  matchups: createMatchupService(db, now),
  draft: createDraftService(db, now),
  trades: createTradeService(db, now),
  waivers: createWaiverService(db, now),
  feed: createFeedService(db, now),
  tokens: createTokenService(db, now),
  emails: createEmailSettingsService(db),
  live: createLiveService(db),
});

/** Ten made-up players, best first: what each scored in the one game so far. */
const POOL = [
  ["Ace Guard", "G", 40],
  ["Bo Forward", "F", 35],
  ["Cy Center", "C", 30],
  ["Di Guard", "G", 28],
  ["Ed Forward", "F", 25],
  ["Flo Center", "C", 22],
  ["Gus Guard", "G", 20],
  ["Hal Forward", "F", 18],
  ["Ike Guard", "G", 15],
  ["Jo Center", "C", 10],
] as const;
type Name = (typeof POOL)[number][0];
let idOf: Record<Name, number>;

async function seedNba() {
  const [bos, det] = (
    await db
      .insert(teams)
      .values([
        { abbreviation: "BOS", location: "Boston", name: "Celtics" },
        { abbreviation: "DET", location: "Detroit", name: "Pistons" },
      ])
      .returning({ id: teams.id })
  ).map((row) => row.id);
  if (!bos || !det) throw new Error("teams missing");
  const people = await db
    .insert(players)
    .values(POOL.map(([fullName, position]) => ({ fullName, position, teamId: bos })))
    .returning({ id: players.id, name: players.fullName });
  idOf = Object.fromEntries(people.map((row) => [row.name, row.id])) as Record<Name, number>;
  const [game] = await db
    .insert(games)
    .values({
      season: 2027,
      stage: "regular",
      gameDay: "2026-11-24",
      startsAt: new Date("2026-11-24T23:00:00Z"),
      status: "final",
      homeTeamId: bos,
      awayTeamId: det,
    })
    .returning({ id: games.id });
  if (!game) throw new Error("game missing");
  await db.insert(playerGameStats).values(
    POOL.map(([name, , points]) => ({
      gameId: game.id,
      playerId: idOf[name],
      teamId: bos,
      starter: true,
      didNotPlay: false,
      minutes: 30,
      stats: { points } satisfies StatLine,
      isFinal: true,
      sourceProvider: "test",
    })),
  );
}

beforeAll(() => database.migrate(MIGRATIONS_DIR));
afterAll(() => database.close());
beforeEach(async () => {
  at(START);
  await db.execute(sql`truncate users, leagues, teams, players, games restart identity cascade`);
  await seedNba();
});

type Browser = ReturnType<typeof testBrowser>;

async function signedUp(name: string) {
  const user = testBrowser(app);
  const res = await user.post("/api/auth/sign-up/email", {
    name,
    email: `${name.toLowerCase()}@example.com`,
    password: "correct horse battery",
  });
  expect(res.status).toBe(200);
  return user;
}

const messageOf = async (res: Response, status: number) => {
  const body = (await res.json()) as { error?: { message: string } };
  expect(res.status, JSON.stringify(body)).toBe(status);
  return body.error?.message;
};
const rosterOf = async (user: Browser, base: string, teamId: number) =>
  ((await (await user.get(`${base}/teams/${teamId}`)).json()) as TeamRoster).players
    .map((player) => player.name)
    .sort();
const waiversOf = async (user: Browser, base: string) =>
  (await (await user.get(`${base}/waivers`)).json()) as LeagueWaivers;
/** The waivers a request answers with, which must have worked. */
const done = async (res: Response | Promise<Response>, status = 200): Promise<LeagueWaivers> => {
  const answer = await res;
  const body = (await answer.json()) as LeagueWaivers;
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body;
};
/** "Team Ben, Team Cat, Team Ana": the waiver order. */
const orderOf = async (user: Browser, base: string) =>
  (await waiversOf(user, base)).teams.map((row) => row.team.name);
const budgetsOf = async (user: Browser, base: string) =>
  (await waiversOf(user, base)).teams.map((row) => `${row.team.name} $${row.faabLeft}`);
/** "Ace Guard: won" or "Ace Guard: lost, <why>" for a team's settled claims, newest first. */
const results = (waivers: LeagueWaivers) =>
  waivers.results.map(
    (claim) => `${claim.player.name}: ${claim.status}${claim.reason ? `, ${claim.reason}` : ""}`,
  );
const pending = (waivers: LeagueWaivers) =>
  waivers.claims.map(
    (claim: WaiverClaim) =>
      `${claim.player.name}${claim.bid === null ? "" : ` $${claim.bid}`}${claim.drop ? ` for ${claim.drop.name}` : ""}`,
  );
/** When a claim for a free player would run, as the player list has it. */
const claimRunsAt = async (user: Browser, base: string, name: Name) => {
  const list = (await (
    await user.get(`${base}/players?search=${encodeURIComponent(name)}`)
  ).json()) as LeaguePlayerList;
  return list.players[0]?.claimRunsAt;
};
const movesOf = async (user: Browser, base: string) =>
  ((await (await user.get(`${base}/moves`)).json()) as { moves: RosterMove[] }).moves.map(
    (move) =>
      `${move.player.name}: ${move.kind} ${move.teamName}${move.bid === null ? "" : ` $${move.bid}`} at ${move.at}`,
  );

const PEOPLE = ["Ana", "Ben", "Cat"] as const;

/**
 * A league of Ana (the commissioner), Ben and Cat, who joined in that order
 * and so stand in that waiver order. Rosters hold three players. Each team
 * starts with the players named, which the commissioner puts there.
 */
async function made(settings: Record<string, unknown> = {}, rosters: Name[][] = [[], [], []]) {
  const users: Browser[] = [];
  let league: League | undefined;
  for (const [index, name] of PEOPLE.entries()) {
    const user = await signedUp(name);
    users.push(user);
    const res =
      index === 0
        ? await user.post("/api/v1/leagues", {
            name: "Friday Night Hoops",
            teamName: "Team Ana",
            rosterSize: 3,
            lineupSlots: { G: 1, F: 1, C: 1, UTIL: 0 },
            ...settings,
          })
        : await user.post(`/api/v1/invites/${league?.inviteCode}/join`, {
            teamName: `Team ${name}`,
          });
    expect(res.status).toBe(201);
    league = (await res.json()) as League;
  }
  if (!league) throw new Error("no league");
  const [ana, ben, cat] = users as [Browser, Browser, Browser];
  const base = `/api/v1/leagues/${league.id}`;
  const teamIds = league.teams.map((team) => team.id);
  const [anaTeam, benTeam, catTeam] = teamIds as [number, number, number];
  // The commissioner fills her own team before anyone else's, while nothing
  // needs a claim yet; other teams she can always add to.
  for (const [index, names] of rosters.entries()) {
    for (const name of names) {
      const by = index === 0 && settings.freeAgents === "claims" ? null : ana;
      if (!by) {
        await db.execute(
          sql`insert into roster_players (league_id, team_id, player_id, acquired_at) values (${league.id}, ${anaTeam}, ${idOf[name]}, ${START})`,
        );
        continue;
      }
      const added = await by.post(`${base}/teams/${teamIds[index]}/players`, {
        playerId: idOf[name],
      });
      expect(added.status, name).toBe(201);
    }
  }
  const claim = (user: Browser, name: Name, more: Partial<NewClaim> = {}) =>
    user.post(`${base}/waivers/claims`, { playerId: idOf[name], ...more });
  const drop = (user: Browser, teamId: number, name: Name) =>
    user.delete(`${base}/teams/${teamId}/players/${idOf[name]}`);
  const add = (user: Browser, teamId: number, name: Name) =>
    user.post(`${base}/teams/${teamId}/players`, { playerId: idOf[name] });
  return { ana, ben, cat, league, base, teamIds, anaTeam, benTeam, catTeam, claim, drop, add };
}

/** The run on a day of the first week of December 2026. */
const run = (day: number) => `2026-12-0${day}T13:00:00.000Z`;

describe("a league's waiver settings", () => {
  it("start as a rolling order with two days on waivers, and are the commissioner's to change", async () => {
    const { ana, ben, league, base } = await made();
    expect(league).toMatchObject({
      waivers: "rolling",
      freeAgents: "open",
      waiverDays: 2,
      waiverHour: 8,
      faabBudget: 100,
    });
    expect(await waiversOf(ben, base)).toMatchObject({
      type: "rolling",
      freeAgents: "open",
      waiverDays: 2,
      // Sunday afternoon: the next run is Monday morning.
      nextRunAt: "2026-11-30T13:00:00.000Z",
      closed: null,
      teams: [
        { team: { name: "Team Ana" }, priority: 1, faabLeft: null },
        { team: { name: "Team Ben" }, priority: 2, faabLeft: null },
        { team: { name: "Team Cat" }, priority: 3, faabLeft: null },
      ],
      claims: [],
      results: [],
    });

    expect((await ben.patch(base, { waivers: "faab" })).status).toBe(403);
    const changed = await ana.patch(base, { waivers: "faab", waiverDays: 3, faabBudget: 250 });
    expect(await changed.json()).toMatchObject({ waivers: "faab", waiverDays: 3, faabBudget: 250 });
    expect(await budgetsOf(ben, base)).toEqual(["Team Ana $250", "Team Ben $250", "Team Cat $250"]);
    expect((await ana.patch(base, { waiverDays: 8 })).status).toBe(400);
    expect((await ana.patch(base, { faabBudget: -1 })).status).toBe(400);
  });

  it("are not for people outside the league", async () => {
    const { base } = await made();
    const eve = await signedUp("Eve");
    expect((await eve.get(`${base}/waivers`)).status).toBe(404);
    expect((await eve.post(`${base}/waivers/claims`, { playerId: idOf["Ace Guard"] })).status).toBe(
      404,
    );
  });
});

describe("a dropped player", () => {
  it("is on waivers for the league's days, and goes to the claim highest in the order", async () => {
    const { ana, ben, cat, base, anaTeam, benTeam, catTeam, claim, drop, add } = await made({}, [
      ["Ace Guard", "Di Guard"],
      [],
      [],
    ]);
    expect(await claimRunsAt(ben, base, "Bo Forward")).toBeNull();
    expect((await drop(ana, anaTeam, "Ace Guard")).status).toBe(200);
    expect((await drop(ana, anaTeam, "Di Guard")).status).toBe(200);
    // Dropped on Sunday afternoon; two days later is Tuesday afternoon, and
    // the first run after that is Wednesday's.
    expect(await claimRunsAt(ben, base, "Ace Guard")).toBe(run(2));
    expect(await messageOf(await add(ben, benTeam, "Ace Guard"), 409)).toBe(
      "Ace Guard is on waivers. Put in a claim for him.",
    );

    const claimed = await done(claim(cat, "Ace Guard"), 201);
    expect(claimed.claims).toMatchObject([
      {
        player: { name: "Ace Guard", positions: ["G"], nbaTeam: "BOS" },
        bid: null,
        runsAt: run(2),
      },
    ]);
    at("2026-12-01T12:00:00Z");
    await done(claim(ben, "Ace Guard"), 201);
    // A team's claims are its own business.
    expect((await waiversOf(ana, base)).claims).toEqual([]);
    expect(pending(await waiversOf(ben, base))).toEqual(["Ace Guard"]);

    // Nothing happens before the run.
    at("2026-12-02T12:59:00Z");
    expect(await rosterOf(ana, base, benTeam)).toEqual([]);
    // Nobody looks until Thursday; the claim was settled on Wednesday morning all the same.
    at("2026-12-03T18:00:00Z");
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard"]);
    expect(await rosterOf(ana, base, catTeam)).toEqual([]);
    expect((await movesOf(ana, base))[0]).toBe(`Ace Guard: claim Team Ben at ${run(2)}`);
    expect(results(await waiversOf(ben, base))).toEqual(["Ace Guard: won"]);
    expect(results(await waiversOf(cat, base))).toEqual([
      "Ace Guard: lost, Team Ben was ahead in the waiver order.",
    ]);
    expect((await waiversOf(cat, base)).claims).toEqual([]);
    // Whoever wins goes to the back.
    expect(await orderOf(ana, base)).toEqual(["Team Ana", "Team Cat", "Team Ben"]);

    // Nobody claimed Di, so he is a free agent again.
    expect(await claimRunsAt(cat, base, "Di Guard")).toBeNull();
    expect(await messageOf(await claim(cat, "Di Guard"), 409)).toBe(
      "Di Guard is a free agent. Add him to your team; there is nothing to wait for.",
    );
    expect((await add(cat, catTeam, "Di Guard")).status).toBe(201);
  });

  it("is a free agent at once in a league with no days on waivers", async () => {
    const { ana, ben, base, anaTeam, benTeam, drop, add } = await made({ waiverDays: 0 }, [
      ["Ace Guard"],
      [],
      [],
    ]);
    await drop(ana, anaTeam, "Ace Guard");
    expect(await claimRunsAt(ben, base, "Ace Guard")).toBeNull();
    expect((await add(ben, benTeam, "Ace Guard")).status).toBe(201);
  });

  it("can be put on another team by the commissioner, and then a claim for him loses", async () => {
    const { ana, ben, cat, base, anaTeam, benTeam, catTeam, claim, drop, add } = await made({}, [
      ["Ace Guard"],
      [],
      [],
    ]);
    await drop(ana, anaTeam, "Ace Guard");
    await done(claim(ben, "Ace Guard"), 201);
    // Not onto her own team: there she waits like everyone else.
    expect((await add(ana, anaTeam, "Ace Guard")).status).toBe(409);
    expect((await add(ana, catTeam, "Ace Guard")).status).toBe(201);
    expect(await messageOf(await claim(cat, "Ace Guard"), 409)).toBe(
      "Ace Guard is already on your team.",
    );
    expect(await messageOf(await claim(ana, "Ace Guard"), 409)).toBe("Ace Guard is on Team Cat.");

    at("2026-12-02T14:00:00Z");
    expect(results(await waiversOf(ben, base))).toEqual([
      "Ace Guard: lost, Team Cat had him by then.",
    ]);
    expect(await rosterOf(ben, base, benTeam)).toEqual([]);
    // Losing costs nothing.
    expect(await orderOf(ana, base)).toEqual(["Team Ana", "Team Ben", "Team Cat"]);
  });
});

describe("claims in a rolling order", () => {
  const CLAIMS = { freeAgents: "claims" };

  it("give each team the claim it wants most when its turn comes", async () => {
    const { ana, ben, cat, base, anaTeam, benTeam, catTeam, claim, add } = await made(CLAIMS);
    // Every free agent needs a claim here, and they run every morning.
    expect(await claimRunsAt(ana, base, "Ace Guard")).toBe("2026-11-30T13:00:00.000Z");
    expect(await messageOf(await add(ben, benTeam, "Ace Guard"), 409)).toBe(
      "This league gives out its free agents by claim. Put in a claim for Ace Guard.",
    );
    await done(claim(ana, "Ace Guard"), 201);
    await done(claim(ana, "Bo Forward"), 201);
    await done(claim(ben, "Ace Guard"), 201);
    await done(claim(ben, "Cy Center"), 201);
    await done(claim(cat, "Bo Forward"), 201);
    expect(await messageOf(await claim(ana, "Ace Guard"), 409)).toBe(
      "Your team already has a claim in for Ace Guard. Change that one.",
    );

    at("2026-11-30T13:00:00Z");
    // Ana is first and gets Ace, then stands behind Cat. Ben misses Ace but
    // keeps his place and gets Cy. Then it is Cat's turn, and Bo is hers.
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Ace Guard"]);
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Cy Center"]);
    expect(await rosterOf(ana, base, catTeam)).toEqual(["Bo Forward"]);
    expect(results(await waiversOf(ana, base)).sort()).toEqual([
      "Ace Guard: won",
      "Bo Forward: lost, Team Cat was ahead in the waiver order.",
    ]);
    expect(results(await waiversOf(ben, base)).sort()).toEqual([
      "Ace Guard: lost, Team Ana was ahead in the waiver order.",
      "Cy Center: won",
    ]);
    expect(await orderOf(ana, base)).toEqual(["Team Ana", "Team Ben", "Team Cat"]);
  });

  it("go by the order a team puts its claims in", async () => {
    const { ana, ben, cat, base, anaTeam, benTeam, claim } = await made(CLAIMS);
    await done(claim(ana, "Ace Guard"), 201);
    const two = await done(claim(ana, "Bo Forward"), 201);
    await done(claim(ben, "Ace Guard"), 201);
    const [ace, bo] = two.claims.map((one) => one.id) as [number, number];

    const order = `${base}/waivers/claims/order`;
    expect(await messageOf(await ana.put(order, { claimIds: [bo] }), 409)).toBe(
      "Name each of your team's pending claims once. One of them may just have been settled.",
    );
    expect((await cat.put(order, { claimIds: [bo, ace] })).status).toBe(409);
    expect(pending(await done(ana.put(order, { claimIds: [bo, ace] })))).toEqual([
      "Bo Forward",
      "Ace Guard",
    ]);

    at("2026-11-30T13:00:00Z");
    // Ana's turn went to Bo, so Ace was still there when Ben's came.
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Bo Forward"]);
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard"]);
    expect(results(await waiversOf(ana, base)).sort()).toEqual([
      "Ace Guard: lost, Team Ben was ahead in the waiver order.",
      "Bo Forward: won",
    ]);
  });

  it("can be changed and taken back until they are settled", async () => {
    const { ana, ben, base, anaTeam, claim } = await made(CLAIMS, [
      ["Di Guard", "Gus Guard"],
      [],
      [],
    ]);
    const made1 = await done(claim(ana, "Ace Guard"), 201);
    const id = made1.claims[0]?.id as number;
    const one = `${base}/waivers/claims/${id}`;
    expect(await messageOf(await ana.patch(one, { bid: 5 }), 409)).toBe(
      "This league does not settle waivers by bids.",
    );
    expect(await messageOf(await ana.patch(one, { dropPlayerId: idOf["Bo Forward"] }), 404)).toBe(
      "The player to drop is not on your team.",
    );
    expect(pending(await done(ana.patch(one, { dropPlayerId: idOf["Di Guard"] })))).toEqual([
      "Ace Guard for Di Guard",
    ]);
    expect(pending(await done(ana.patch(one, { dropPlayerId: null })))).toEqual(["Ace Guard"]);
    // Somebody else's claim is not there to change.
    expect((await ben.patch(one, { dropPlayerId: null })).status).toBe(404);
    expect((await ben.delete(one)).status).toBe(404);

    const other = await done(claim(ana, "Bo Forward"), 201);
    const second = other.claims[1]?.id as number;
    expect(pending(await done(ana.delete(`${base}/waivers/claims/${second}`)))).toEqual([
      "Ace Guard",
    ]);
    expect(await messageOf(await ana.delete(`${base}/waivers/claims/${second}`), 409)).toBe(
      "This claim was cancelled.",
    );

    at("2026-11-30T13:00:00Z");
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Ace Guard", "Di Guard", "Gus Guard"]);
    expect(await messageOf(await ana.patch(one, { dropPlayerId: null }), 409)).toBe(
      "This claim has already been settled.",
    );
    // A claim that was taken back is not a result.
    expect(results(await waiversOf(ana, base))).toEqual(["Ace Guard: won"]);
  });
});

describe("making room", () => {
  const CLAIMS = { freeAgents: "claims" };
  const FULL: Name[][] = [["Di Guard", "Gus Guard", "Ike Guard"], [], []];

  it("drops the player a claim names when it wins, and puts him on waivers", async () => {
    const { ana, ben, base, anaTeam, claim } = await made(CLAIMS, FULL);
    expect(await messageOf(await claim(ana, "Ace Guard"), 409)).toBe(
      "Team Ana has 3 players, the most this league allows. Say whom it drops if the claim wins.",
    );
    await done(claim(ana, "Ace Guard", { dropPlayerId: idOf["Ike Guard"] }), 201);
    // Ben wants Ike the moment he is let go, which is too soon: he is on waivers.
    at("2026-11-30T13:00:00Z");
    expect(await rosterOf(ben, base, anaTeam)).toEqual(["Ace Guard", "Di Guard", "Gus Guard"]);
    expect((await movesOf(ben, base)).slice(0, 2).sort()).toEqual([
      "Ace Guard: claim Team Ana at 2026-11-30T13:00:00.000Z",
      "Ike Guard: drop Team Ana at 2026-11-30T13:00:00.000Z",
    ]);
    // Let go on Monday morning: two days is Wednesday morning's run.
    expect(await claimRunsAt(ben, base, "Ike Guard")).toBe(run(2));
    // Anyone else still runs the next morning.
    expect(await claimRunsAt(ben, base, "Bo Forward")).toBe(run(1));
  });

  it("loses a claim whose player to drop has gone, or that has no room left", async () => {
    const { ana, base, anaTeam, claim, drop } = await made(CLAIMS, [
      ["Di Guard", "Gus Guard"],
      [],
      [],
    ]);
    await done(claim(ana, "Ace Guard", { dropPlayerId: idOf["Di Guard"] }), 201);
    await done(claim(ana, "Bo Forward"), 201);
    await done(claim(ana, "Cy Center"), 201);
    expect((await drop(ana, anaTeam, "Di Guard")).status).toBe(200);

    at("2026-11-30T13:00:00Z");
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Bo Forward", "Cy Center", "Gus Guard"]);
    expect(results(await waiversOf(ana, base)).sort()).toEqual([
      "Ace Guard: lost, Di Guard, the player to drop for him, was no longer on the team.",
      "Bo Forward: won",
      "Cy Center: won",
    ]);

    await done(claim(ana, "Ed Forward", { dropPlayerId: idOf["Gus Guard"] }), 201);
    await done(claim(ana, "Flo Center", { dropPlayerId: idOf["Gus Guard"] }), 201);
    at("2026-12-01T13:00:00Z");
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Bo Forward", "Cy Center", "Ed Forward"]);
    expect(results(await waiversOf(ana, base))[0]).toBe(
      "Flo Center: lost, Gus Guard, the player to drop for him, was no longer on the team.",
    );
  });
});

describe("claims by bids", () => {
  const FAAB = { waivers: "faab", freeAgents: "claims", faabBudget: 50 };

  it("give the player to the highest bid, and to the team ahead in the order when bids are equal", async () => {
    const { ana, ben, cat, base, benTeam, claim } = await made(FAAB);
    expect(await budgetsOf(ana, base)).toEqual(["Team Ana $50", "Team Ben $50", "Team Cat $50"]);
    expect(await messageOf(await claim(ana, "Ace Guard", { bid: 60 }), 409)).toBe(
      "Team Ana has $50 left to bid with, not $60.",
    );
    expect((await claim(ana, "Ace Guard", { bid: -1 })).status).toBe(400);
    expect(pending(await done(claim(ana, "Ace Guard", { bid: 10 }), 201))).toEqual([
      "Ace Guard $10",
    ]);
    await done(claim(cat, "Ace Guard", { bid: 20 }), 201);
    await done(claim(ben, "Ace Guard", { bid: 20 }), 201);
    // A bid of nothing is a bid.
    expect(pending(await done(claim(cat, "Jo Center"), 201))).toEqual([
      "Ace Guard $20",
      "Jo Center $0",
    ]);

    at("2026-11-30T13:00:00Z");
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard"]);
    expect((await movesOf(ana, base)).sort()).toEqual([
      "Ace Guard: claim Team Ben $20 at 2026-11-30T13:00:00.000Z",
      "Jo Center: claim Team Cat $0 at 2026-11-30T13:00:00.000Z",
    ]);
    expect(results(await waiversOf(ana, base))).toEqual(["Ace Guard: lost, Team Ben bid $20."]);
    expect(results(await waiversOf(cat, base)).sort()).toEqual([
      "Ace Guard: lost, Team Ben bid the same and was ahead in the waiver order.",
      "Jo Center: won",
    ]);
    // Only the winner pays, and winners go to the back in the order they won.
    expect(await budgetsOf(ana, base)).toEqual(["Team Ana $50", "Team Ben $30", "Team Cat $50"]);
  });

  it("cannot spend more than a team has by the time they are settled", async () => {
    const { ana, base, anaTeam, claim } = await made(FAAB);
    // Either bid fits the budget; the two together do not.
    await done(claim(ana, "Bo Forward", { bid: 30 }), 201);
    const both = await done(claim(ana, "Ace Guard", { bid: 30 }), 201);
    const [bo, ace] = both.claims.map((one) => one.id) as [number, number];
    // Between her own equal bids, the one she wants more goes first.
    await done(ana.put(`${base}/waivers/claims/order`, { claimIds: [ace, bo] }));

    at("2026-11-30T13:00:00Z");
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Ace Guard"]);
    expect(results(await waiversOf(ana, base)).sort()).toEqual([
      "Ace Guard: won",
      "Bo Forward: lost, The bid of $30 was more than the $20 the team had left.",
    ]);
    expect((await budgetsOf(ana, base))[2]).toBe("Team Ana $20");
    expect(await messageOf(await claim(ana, "Bo Forward", { bid: 21 }), 409)).toBe(
      "Team Ana has $20 left to bid with, not $21.",
    );
    const raised = await done(claim(ana, "Bo Forward", { bid: 5 }), 201);
    const id = raised.claims[0]?.id as number;
    expect(pending(await done(ana.patch(`${base}/waivers/claims/${id}`, { bid: 20 })))).toEqual([
      "Bo Forward $20",
    ]);
  });
});

describe("waivers and the draft", () => {
  const draftOf = async (res: Response | Promise<Response>) => {
    const answer = await res;
    const body = (await answer.json()) as LeagueDraft;
    expect(answer.status, JSON.stringify(body)).toBe(200);
    if (!body.draft) throw new Error("the league has no draft");
    return body.draft;
  };

  it("put everyone a draft leaves over on waivers, in the reverse of the order it went in", async () => {
    const { ana, ben, cat, base, teamIds, anaTeam, catTeam, claim, drop, add } = await made({}, [
      ["Ace Guard"],
      [],
      [],
    ]);
    await drop(ana, anaTeam, "Ace Guard");
    await done(claim(ben, "Ace Guard"), 201);

    await draftOf(ana.put(`${base}/draft`, { rounds: 1, order: "linear" }));
    // A draft has the rosters to itself, so the claim that was waiting is off.
    expect(results(await waiversOf(ben, base))).toEqual([
      "Ace Guard: lost, The league set up a draft.",
    ]);
    expect((await waiversOf(ben, base)).closed).toBe(
      "The league's rosters are closed until its draft is over.",
    );
    expect(await messageOf(await claim(ben, "Ace Guard"), 409)).toBe(
      "The league's rosters are closed until its draft is over.",
    );

    await draftOf(ana.put(`${base}/draft/order`, { teamIds }));
    at("2026-11-30T02:00:00Z");
    await draftOf(ana.post(`${base}/draft/start`));
    const take = (user: Browser, number: number, name: Name) =>
      user.post(`${base}/draft/picks`, { playerId: idOf[name], pick: number });
    await draftOf(take(ana, 1, "Bo Forward"));
    await draftOf(take(ben, 2, "Cy Center"));
    expect((await draftOf(take(cat, 3, "Di Guard"))).status).toBe("done");

    // Whoever picked last is first in line.
    expect(await orderOf(ana, base)).toEqual(["Team Cat", "Team Ben", "Team Ana"]);
    // The draft ended on Sunday night Eastern; two days on is Tuesday night,
    // and the first run after that is Wednesday's. That goes for Ace too,
    // whose own time on waivers the draft wiped out.
    expect(await claimRunsAt(ana, base, "Ace Guard")).toBe(run(2));
    expect(await claimRunsAt(ana, base, "Jo Center")).toBe(run(2));
    expect(await messageOf(await add(cat, catTeam, "Jo Center"), 409)).toBe(
      "Jo Center is on waivers. Put in a claim for him.",
    );
    await done(claim(ana, "Ace Guard"), 201);
    await done(claim(cat, "Ace Guard"), 201);

    at("2026-12-02T13:00:00Z");
    expect(await rosterOf(ana, base, catTeam)).toEqual(["Ace Guard", "Di Guard"]);
    // After that the rest are free agents.
    expect(await claimRunsAt(ana, base, "Jo Center")).toBeNull();
    expect((await add(ben, teamIds[1] as number, "Jo Center")).status).toBe(201);
  });
});

describe("the commissioner's hand", () => {
  it("puts the teams in an order, after the claims that were due", async () => {
    const { ana, ben, cat, base, anaTeam, benTeam, catTeam, claim } = await made({
      freeAgents: "claims",
    });
    const order = (user: Browser, teamIds: number[]) =>
      user.put(`${base}/waivers/order`, { teamIds });
    expect((await order(ben, [benTeam, anaTeam, catTeam])).status).toBe(403);
    expect(await messageOf(await order(ana, [benTeam, anaTeam]), 409)).toBe(
      "Name each of the league's teams once.",
    );
    expect(await messageOf(await order(ana, [benTeam, anaTeam, anaTeam]), 409)).toBe(
      "Name each of the league's teams once.",
    );
    const set = await done(order(ana, [catTeam, benTeam, anaTeam]));
    expect(set.teams.map((row) => [row.team.name, row.priority])).toEqual([
      ["Team Cat", 1],
      ["Team Ben", 2],
      ["Team Ana", 3],
    ]);

    // Both want Ace; the run goes by the order as it stood then.
    await done(claim(ben, "Ace Guard"), 201);
    await done(claim(cat, "Ace Guard"), 201);
    at("2026-11-30T14:00:00Z");
    await done(order(ana, [benTeam, anaTeam, catTeam]));
    expect(await rosterOf(ana, base, catTeam)).toEqual(["Ace Guard"]);
    expect(await orderOf(ben, base)).toEqual(["Team Ben", "Team Ana", "Team Cat"]);
  });

  it("says what a team has left to bid with", async () => {
    const { ana, ben, base, benTeam, claim } = await made({
      waivers: "faab",
      faabBudget: 100,
      freeAgents: "claims",
    });
    const budget = (user: Browser, teamId: number, faabLeft: number) =>
      user.put(`${base}/waivers/teams/${teamId}/budget`, { faabLeft });
    expect((await budget(ben, benTeam, 100)).status).toBe(403);
    expect((await budget(ana, 999, 10)).status).toBe(404);
    expect((await budget(ana, benTeam, -1)).status).toBe(400);
    expect(await messageOf(await budget(ana, benTeam, 101), 409)).toBe(
      "The league's budget is $100. Raise it in the settings to give a team more.",
    );
    await done(budget(ana, benTeam, 40));
    expect(await budgetsOf(ben, base)).toEqual(["Team Ana $100", "Team Ben $40", "Team Cat $100"]);
    expect(await messageOf(await claim(ben, "Ace Guard", { bid: 41 }), 409)).toMatch(/\$40/);
    await done(claim(ben, "Ace Guard", { bid: 40 }), 201);
    at("2026-11-30T14:00:00Z");
    expect(await budgetsOf(ben, base)).toEqual(["Team Ana $100", "Team Cat $100", "Team Ben $0"]);

    expect((await ana.patch(base, { waivers: "rolling" })).status).toBe(200);
    expect(await messageOf(await budget(ana, benTeam, 10), 409)).toBe(
      "This league does not settle claims by bids.",
    );
    expect((await ana.patch(base, { waivers: "none" })).status).toBe(200);
    expect((await ana.put(`${base}/waivers/order`, { teamIds: [1, 2, 3] })).status).toBe(409);
  });
});

describe("the hour of the daily run", () => {
  it("is the league's to choose, and the sweep keeps to it", async () => {
    const { ana, ben, cat, base, benTeam, claim } = await made({
      freeAgents: "claims",
      waiverHour: 20,
    });
    expect((await ana.patch(base, { waiverHour: 24 })).status).toBe(400);
    // Sunday afternoon: tonight at 8, which is 01:00 UTC on Monday.
    expect((await waiversOf(ben, base)).nextRunAt).toBe("2026-11-30T01:00:00.000Z");
    expect(await claimRunsAt(ben, base, "Ace Guard")).toBe("2026-11-30T01:00:00.000Z");
    await done(claim(ben, "Ace Guard"), 201);

    at("2026-11-30T00:59:00Z");
    expect(await settleDueLeagues(db, now())).toBe(0);
    at("2026-11-30T01:02:00Z");
    expect(await settleDueLeagues(db, now())).toBe(1);
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard"]);
    expect((await movesOf(ana, base))[0]).toBe(
      "Ace Guard: claim Team Ben at 2026-11-30T01:00:00.000Z",
    );

    // A claim that waits is settled at the hour the league has by then.
    await done(claim(cat, "Bo Forward"), 201);
    expect(pending(await waiversOf(cat, base))).toEqual(["Bo Forward"]);
    const changed = await ana.patch(base, { waiverHour: 6 });
    expect(await changed.json()).toMatchObject({ waiverHour: 6 });
    expect((await waiversOf(cat, base)).claims).toMatchObject([
      { runsAt: "2026-11-30T11:00:00.000Z" },
    ]);
    at("2026-11-30T11:30:00Z");
    expect(results(await waiversOf(cat, base))).toEqual(["Bo Forward: won"]);
  });
});

describe("turning waivers off", () => {
  it("ends the claims that are waiting and takes everyone off waivers", async () => {
    const { ana, ben, base, anaTeam, benTeam, claim, drop, add } = await made({}, [
      ["Ace Guard"],
      [],
      [],
    ]);
    await drop(ana, anaTeam, "Ace Guard");
    await done(claim(ben, "Ace Guard"), 201);
    expect((await ana.patch(base, { waivers: "none" })).status).toBe(200);

    const after = await waiversOf(ben, base);
    expect(after).toMatchObject({
      type: "none",
      nextRunAt: null,
      closed: "This league has no waivers: the first team to add a free agent gets him.",
      claims: [],
    });
    expect(results(after)).toEqual(["Ace Guard: lost, The league turned waivers off."]);
    expect(await messageOf(await claim(ben, "Ace Guard"), 409)).toBe(
      "This league has no waivers: the first team to add a free agent gets him.",
    );
    expect(await claimRunsAt(ben, base, "Ace Guard")).toBeNull();
    expect((await add(ben, benTeam, "Ace Guard")).status).toBe(201);

    // Turned back on, a player dropped while they were off is not on them.
    await drop(ben, benTeam, "Ace Guard");
    await ana.patch(base, { waivers: "rolling" });
    expect(await claimRunsAt(ben, base, "Ace Guard")).toBeNull();
  });
});

describe("waivers and the week", () => {
  it("settle a claim before the week closes when its run came first", async () => {
    const { ana, ben, base, benTeam, claim } = await made({ freeAgents: "claims" });
    await done(claim(ben, "Ace Guard"), 201);
    // Nobody looks for nine days. Monday's run came four hours before the
    // week of the 23rd closed, so Ben had Ace by then; the game he played on
    // the 24th was before that, though, and does not count for Ben.
    at("2026-12-08T18:00:00Z");
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard"]);
    expect((await movesOf(ana, base))[0]).toBe(
      "Ace Guard: claim Team Ben at 2026-11-30T13:00:00.000Z",
    );
  });
});

describe("waivers and the next season", () => {
  it("keep the order, fill every budget again and end the claims that were waiting", async () => {
    const { ana, ben, cat, league, base, claim } = await made({
      waivers: "faab",
      freeAgents: "claims",
      waiverDays: 3,
      faabBudget: 40,
    });
    await done(claim(ben, "Ace Guard", { bid: 15 }), 201);
    at("2026-12-01T00:00:00Z");
    expect(await budgetsOf(ana, base)).toEqual(["Team Ana $40", "Team Cat $40", "Team Ben $25"]);
    await done(claim(cat, "Bo Forward", { bid: 1 }), 201);

    const res = await ana.post(`${base}/next-season`);
    expect(res.status).toBe(201);
    const next = (await res.json()) as League;
    expect(next).toMatchObject({
      waivers: "faab",
      freeAgents: "claims",
      waiverDays: 3,
      faabBudget: 40,
    });
    expect(await budgetsOf(ana, `/api/v1/leagues/${next.id}`)).toEqual([
      "Team Ana $40",
      "Team Cat $40",
      "Team Ben $40",
    ]);

    // The season that ended keeps its record and settles nothing more.
    at("2026-12-05T00:00:00Z");
    const old = await waiversOf(cat, `/api/v1/leagues/${league.id}`);
    expect(old).toMatchObject({ closed: "This season is over.", nextRunAt: null, claims: [] });
    expect(results(old)).toEqual(["Bo Forward: lost, The season ended before it was settled."]);
  });
});

describe("word of a waiver run", () => {
  it("tells each team whom it got and whom it did not, with nobody there", async () => {
    const { ana, ben, cat, claim } = await made({ freeAgents: "claims" });
    await done(claim(ana, "Ace Guard"), 201);
    await done(claim(ana, "Bo Forward"), 201);
    await done(claim(ben, "Ace Guard"), 201);
    await done(claim(cat, "Bo Forward"), 201);
    expect(await settleDueLeagues(db, now())).toBe(0);
    expect(await noticesOf(db)).toEqual([]);

    at("2026-11-30T13:05:00Z");
    expect(await settleDueLeagues(db, now())).toBe(1);
    const ran = "2026-11-30T13:00:00.000Z";
    expect((await noticesOf(db)).sort()).toEqual([
      `Ana: claims_settled claims:1:${ran} {"won":["Ace Guard"],"lost":["Bo Forward"]}`,
      `Ben: claims_settled claims:2:${ran} {"won":[],"lost":["Ace Guard"]}`,
      `Cat: claims_settled claims:3:${ran} {"won":["Bo Forward"],"lost":[]}`,
    ]);
    expect(await settleDueLeagues(db, now())).toBe(0);
  });
});
