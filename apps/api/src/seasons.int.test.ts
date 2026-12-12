// A league's next season and the players its teams keep: the real app and
// Postgres, a small made-up NBA, and a clock the tests move by hand.
import type { StatLine } from "@tmmaculate/scoring";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import type {
  Draft,
  League,
  LeagueDraft,
  LeagueHistory,
  LeagueSummary,
  PlayerDetail,
  TeamRoster,
} from "./contract.ts";
import { createDb } from "./db/client.ts";
import { games, leagueWeeks, playerGameStats, players, teams } from "./db/schema.ts";
import { loadEnv } from "./env.ts";
import { createDraftService } from "./leagues/draft.ts";
import { createFeedService } from "./leagues/feed.ts";
import { createLineupService } from "./leagues/lineups.ts";
import { createMatchupService } from "./leagues/matchups.ts";
import { createRosterService } from "./leagues/rosters.ts";
import { createLeagueService } from "./leagues/service.ts";
import { createTradeService } from "./leagues/trades.ts";
import { createWaiverService } from "./leagues/waivers.ts";
import { createLiveService } from "./live/index.ts";
import { createEmailSettingsService } from "./notices/settings.ts";
import { MIGRATIONS_DIR } from "./paths.ts";
import { TEST_ORIGIN, testBrowser } from "./testing.ts";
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

const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string; message: string } }).error;
const leagueOf = async (user: Browser, id: number) =>
  (await (await user.get(`/api/v1/leagues/${id}`)).json()) as League;
const listOf = async (user: Browser) =>
  ((await (await user.get("/api/v1/leagues")).json()) as { leagues: LeagueSummary[] }).leagues;
const rosterOf = async (user: Browser, leagueId: number, teamId: number) =>
  (await (await user.get(`/api/v1/leagues/${leagueId}/teams/${teamId}`)).json()) as TeamRoster;
const namesOf = (roster: TeamRoster) => roster.players.map((player) => player.name).sort();
const draftOf = async (res: Response | Promise<Response>): Promise<Draft> => {
  const answer = await res;
  const body = (await answer.json()) as LeagueDraft;
  expect(answer.status, JSON.stringify(body)).toBe(200);
  if (!body.draft) throw new Error("the league has no draft");
  return body.draft;
};
/** "1 Team Ana: Ace Guard" for every pick made. */
const board = (draft: Draft) =>
  draft.picks.map((pick) => `${pick.pick} ${pick.team.name}: ${pick.player.name}`);

/**
 * A league of Ana (the commissioner), Ben and Cat. Rosters hold three players
 * and a lineup is a guard, a forward and a center. Each team starts with the
 * players named for it.
 */
async function made(
  settings: { keepers?: number } = {},
  rosters: [Name[], Name[], Name[]] = [[], [], []],
) {
  const ana = await signedUp("Ana");
  const created = await ana.post("/api/v1/leagues", {
    name: "Friday Night Hoops",
    teamName: "Team Ana",
    rosterSize: 3,
    lineupSlots: { G: 1, F: 1, C: 1, UTIL: 0 },
    ...settings,
  });
  expect(created.status).toBe(201);
  let league = (await created.json()) as League;
  const ben = await signedUp("Ben");
  const cat = await signedUp("Cat");
  for (const [user, name] of [
    [ben, "Ben"],
    [cat, "Cat"],
  ] as const) {
    const joined = await user.post(`/api/v1/invites/${league.inviteCode}/join`, {
      teamName: `Team ${name}`,
    });
    expect(joined.status).toBe(201);
    league = (await joined.json()) as League;
  }
  const base = `/api/v1/leagues/${league.id}`;
  const teamIds = league.teams.map((team) => team.id) as [number, number, number];
  for (const [index, names] of rosters.entries()) {
    for (const name of names) {
      const added = await ana.post(`${base}/teams/${teamIds[index]}/players`, {
        playerId: idOf[name],
      });
      expect(added.status).toBe(201);
    }
  }
  return { ana, ben, cat, league, base, teamIds };
}

/** Starts the next season and answers with its league. */
async function nextSeason(user: Browser, leagueId: number) {
  const res = await user.post(`/api/v1/leagues/${leagueId}/next-season`);
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(201);
  const league = (await res.json()) as League;
  const base = `/api/v1/leagues/${league.id}`;
  const teamIds = league.teams.map((team) => team.id) as [number, number, number];
  return { league, base, teamIds };
}

describe("starting the next season", () => {
  it("makes a new league with the same settings, teams and owners", async () => {
    const { ana, ben, league } = await made({}, [["Ace Guard"], ["Bo Forward"], []]);
    expect(league).toMatchObject({ season: 2027, endedAt: null, keepers: 0 });
    // A position the commissioner corrected.
    const corrected = `/players/${idOf["Bo Forward"]}/positions`;
    const set = await ana.put(`/api/v1/leagues/${league.id}${corrected}`, {
      positions: ["F", "C"],
    });
    expect(set.status).toBe(200);
    expect(league.seasons).toEqual([{ leagueId: league.id, season: 2027 }]);

    expect((await ben.post(`/api/v1/leagues/${league.id}/next-season`)).status).toBe(403);

    at("2027-07-10T16:00:00Z");
    const next = await nextSeason(ana, league.id);
    expect(next.league).toMatchObject({
      name: "Friday Night Hoops",
      season: 2028,
      endedAt: null,
      rosterSize: 3,
      lineupSlots: { G: 1, F: 1, C: 1, UTIL: 0 },
      scoringRules: league.scoringRules,
      commissionerId: league.commissionerId,
      hasSchedule: false,
      draftStatus: null,
      createdAt: "2027-07-10T16:00:00.000Z",
    });
    expect(next.league.id).not.toBe(league.id);
    expect(next.league.teams.map((team) => [team.name, team.owner.name, team.playerCount])).toEqual(
      [
        ["Team Ana", "Ana", 0],
        ["Team Ben", "Ben", 0],
        ["Team Cat", "Cat", 0],
      ],
    );
    const seasons = [
      { leagueId: league.id, season: 2027 },
      { leagueId: next.league.id, season: 2028 },
    ];
    expect(next.league.seasons).toEqual(seasons);
    // The corrected position comes along, and can be changed there and only there.
    const playerIn = async (leagueId: number) =>
      (await (
        await ana.get(`/api/v1/leagues/${leagueId}/players/${idOf["Bo Forward"]}`)
      ).json()) as PlayerDetail;
    expect((await playerIn(next.league.id)).player.positions).toEqual(["F", "C"]);
    const changed = await ana.put(`/api/v1/leagues/${next.league.id}${corrected}`, {
      positions: ["C"],
    });
    expect(changed.status).toBe(200);
    expect((await playerIn(league.id)).player.positions).toEqual(["F", "C"]);
    expect(
      (await ana.put(`/api/v1/leagues/${league.id}${corrected}`, { positions: null })).status,
    ).toBe(409);

    // The old one is history, with what it had.
    const old = await leagueOf(ben, league.id);
    expect(old).toMatchObject({ season: 2027, endedAt: "2027-07-10T16:00:00.000Z", seasons });
    expect(old.teams.map((team) => team.playerCount)).toEqual([1, 1, 0]);
    expect((await listOf(ben)).map((one) => [one.id, one.season, one.ended])).toEqual([
      [next.league.id, 2028, false],
      [league.id, 2027, true],
    ]);

    const again = await ana.post(`/api/v1/leagues/${league.id}/next-season`);
    expect(again.status).toBe(409);
    expect((await errorOf(again)).message).toBe(
      "This season is over and can no longer change. The league continues in its next season.",
    );
  });

  it("waits for the last week of the schedule to close", async () => {
    const { ana, league, base } = await made();
    const scheduled = await ana.post(`${base}/schedule`, { firstWeek: "2026-11-30", weeks: 2 });
    expect(scheduled.status).toBe(201);

    // The second and last week closes at noon Eastern on Monday the 14th.
    at("2026-12-14T16:00:00Z");
    const early = await ana.post(`${base}/next-season`);
    expect(early.status).toBe(409);
    expect((await errorOf(early)).message).toBe(
      "This season's schedule still has weeks to play. The next season can start once its last week has closed.",
    );
    at("2026-12-14T17:00:00Z");
    expect((await nextSeason(ana, league.id)).league.season).toBe(2028);
  });

  it("waits for the playoffs too", async () => {
    const { ana, league, base } = await made();
    const scheduled = await ana.post(`${base}/schedule`, {
      firstWeek: "2026-11-30",
      weeks: 2,
      playoffTeams: 2,
    });
    expect(scheduled.status).toBe(201);
    at("2026-12-14T17:00:00Z");
    expect((await ana.post(`${base}/next-season`)).status).toBe(409);
    // The final is the week after.
    at("2026-12-21T17:00:00Z");
    await nextSeason(ana, league.id);
  });

  it("waits for a draft that is not over", async () => {
    const { ana, league, base } = await made();
    await draftOf(ana.put(`${base}/draft`, {}));
    const refused = await ana.post(`${base}/next-season`);
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).message).toBe(
      "The league's draft is not over. Finish or remove it before starting the next season.",
    );
    expect((await ana.delete(`${base}/draft`)).status).toBe(200);
    await nextSeason(ana, league.id);
  });

  it("takes the invite link along", async () => {
    const { ana, league } = await made();
    const next = await nextSeason(ana, league.id);
    expect(next.league.inviteCode).toBe(league.inviteCode);
    const old = await leagueOf(ana, league.id);
    expect(old.inviteCode).not.toBe(league.inviteCode);

    const dee = await signedUp("Dee");
    const stale = await dee.post(`/api/v1/invites/${old.inviteCode}/join`, { teamName: "Dee" });
    expect(stale.status).toBe(404);
    const joined = await dee.post(`/api/v1/invites/${league.inviteCode}/join`, {
      teamName: "Team Dee",
    });
    expect(joined.status).toBe(201);
    const joinedLeague = (await joined.json()) as League;
    expect(joinedLeague.id).toBe(next.league.id);
    // Dee was not in the season before, so she is not shown it.
    expect(joinedLeague.seasons).toEqual([{ leagueId: next.league.id, season: 2028 }]);
    expect((await dee.get(`/api/v1/leagues/${league.id}`)).status).toBe(404);
  });
});

describe("a season that is over", () => {
  it("can be read and no longer changed", async () => {
    const { ana, ben, league, base, teamIds } = await made({}, [["Ace Guard"], [], []]);
    await nextSeason(ana, league.id);

    for (const path of ["", "/players", `/teams/${teamIds[0]}`, "/draft", "/schedule", "/moves"]) {
      expect((await ben.get(`${base}${path}`)).status, path).toBe(200);
    }
    expect(namesOf(await rosterOf(ben, league.id, teamIds[0]))).toEqual(["Ace Guard"]);

    const changes = [
      ana.patch(base, { name: "Renamed" }),
      ana.post(`${base}/invite-code`),
      ana.post(`${base}/teams/${teamIds[0]}/players`, { playerId: idOf["Bo Forward"] }),
      ana.delete(`${base}/teams/${teamIds[0]}/players/${idOf["Ace Guard"]}`),
      ben.patch(`${base}/teams/${teamIds[1]}`, { name: "Renamed" }),
      ben.delete(`${base}/teams/${teamIds[1]}`),
      ana.put(`${base}/draft`, {}),
      ana.post(`${base}/schedule`, { firstWeek: "2026-12-07", weeks: 2 }),
    ];
    for (const change of changes) {
      const res = await change;
      expect(res.status).toBe(409);
      expect((await errorOf(res)).message).toMatch(/^This season is over/);
    }
  });

  it("closes no more weeks", async () => {
    const { ana, league, base } = await made();
    at("2026-12-09T16:00:00Z");
    await nextSeason(ana, league.id);
    const closed = () =>
      db
        .select({ week: leagueWeeks.week })
        .from(leagueWeeks)
        .where(eq(leagueWeeks.leagueId, league.id));
    // The week it was made in and the one after had closed by then.
    expect((await closed()).map((row) => row.week)).toEqual(["2026-11-23", "2026-11-30"]);

    at("2027-01-20T16:00:00Z");
    expect((await ana.get(`${base}/scores`)).status).toBe(200);
    expect(await closed()).toHaveLength(2);
  });

  it("is left behind by someone who leaves the new season, and stays theirs to look at", async () => {
    const { ana, ben, league } = await made();
    const next = await nextSeason(ana, league.id);
    expect((await ben.delete(`${next.base}/teams/${next.teamIds[1]}`)).status).toBe(204);
    expect((await listOf(ben)).map((one) => [one.id, one.ended])).toEqual([[league.id, true]]);
    expect((await leagueOf(ben, league.id)).seasons).toEqual([
      { leagueId: league.id, season: 2027 },
    ]);
  });

  it("opens again when the season after it is deleted", async () => {
    const { ana, league, base, teamIds } = await made();
    const next = await nextSeason(ana, league.id);
    expect((await ana.delete(next.base)).status).toBe(204);

    const old = await leagueOf(ana, league.id);
    expect(old).toMatchObject({ endedAt: null });
    expect(old.seasons).toEqual([{ leagueId: league.id, season: 2027 }]);
    const added = await ana.post(`${base}/teams/${teamIds[0]}/players`, {
      playerId: idOf["Ace Guard"],
    });
    expect(added.status).toBe(201);
    // And it can be started over.
    expect((await nextSeason(ana, league.id)).league.season).toBe(2028);
  });

  it("can be deleted without touching the season after it", async () => {
    const { ana, ben, league, base } = await made();
    const next = await nextSeason(ana, league.id);
    expect((await ben.delete(base)).status).toBe(403);
    expect((await ana.delete(base)).status).toBe(204);
    const kept = await leagueOf(ben, next.league.id);
    expect(kept).toMatchObject({ season: 2028, endedAt: null });
    expect(kept.seasons).toEqual([{ leagueId: next.league.id, season: 2028 }]);
  });
});

describe("keepers", () => {
  it("is a league setting that has to fit the roster", async () => {
    const { ana, base } = await made();
    const tooMany = await ana.patch(base, { keepers: 4 });
    expect(tooMany.status).toBe(409);
    expect((await errorOf(tooMany)).message).toBe("A team cannot keep 4 players on a roster of 3.");
    expect(((await (await ana.patch(base, { keepers: 3 })).json()) as League).keepers).toBe(3);
    const smaller = await ana.patch(base, {
      rosterSize: 2,
      lineupSlots: { G: 1, F: 1, C: 0, UTIL: 0 },
    });
    expect(smaller.status).toBe(409);
  });

  it("go along to the next season with the whole roster, to be chosen there", async () => {
    const { ana, ben, league } = await made({ keepers: 2 }, [
      ["Ace Guard", "Di Guard", "Gus Guard"],
      ["Bo Forward"],
      [],
    ]);
    at("2027-07-10T16:00:00Z");
    const next = await nextSeason(ana, league.id);
    expect(next.league).toMatchObject({ keepers: 2 });
    expect(next.league.teams.map((team) => team.playerCount)).toEqual([3, 1, 0]);

    const roster = await rosterOf(ben, next.league.id, next.teamIds[0]);
    expect(roster).toMatchObject({ keepers: 2, keepersOpen: true });
    expect(namesOf(roster)).toEqual(["Ace Guard", "Di Guard", "Gus Guard"]);
    expect(roster.players.every((player) => !player.keeper)).toBe(true);
    // The season before keeps its own.
    expect(await rosterOf(ben, league.id, league.teams[0]?.id ?? 0)).toMatchObject({
      keepersOpen: false,
    });
  });

  it("are chosen by a team's owner or the commissioner, up to the league's limit", async () => {
    const { ana, ben, base, teamIds } = await made({ keepers: 2 }, [
      ["Ace Guard", "Di Guard", "Gus Guard"],
      ["Bo Forward"],
      [],
    ]);
    const keep = (user: Browser, team: number, names: Name[]) =>
      user.put(`${base}/teams/${teamIds[team]}/keepers`, {
        playerIds: names.map((name) => idOf[name]),
      });

    const chosen = await keep(ana, 0, ["Gus Guard", "Di Guard"]);
    expect(chosen.status).toBe(200);
    const roster = (await chosen.json()) as TeamRoster;
    expect(roster.players.filter((player) => player.keeper).map((player) => player.name)).toEqual([
      "Di Guard",
      "Gus Guard",
    ]);
    // Choosing again replaces the choice.
    const changed = (await (await keep(ana, 0, ["Ace Guard"])).json()) as TeamRoster;
    expect(changed.players.filter((player) => player.keeper).map((player) => player.name)).toEqual([
      "Ace Guard",
    ]);

    const tooMany = await keep(ana, 0, ["Ace Guard", "Di Guard", "Gus Guard"]);
    expect(tooMany.status).toBe(409);
    expect((await errorOf(tooMany)).message).toBe("Team Ana can keep 2 players, not 3.");
    expect((await keep(ana, 0, ["Bo Forward"])).status).toBe(404);
    expect((await keep(ben, 0, ["Ace Guard"])).status).toBe(403);
    expect((await keep(ana, 1, ["Bo Forward"])).status).toBe(200);
    expect((await keep(ben, 1, [])).status).toBe(200);
  });

  it("cannot be chosen in a league without them", async () => {
    const { ana, base, teamIds } = await made({}, [["Ace Guard"], [], []]);
    const refused = await ana.put(`${base}/teams/${teamIds[0]}/keepers`, {
      playerIds: [idOf["Ace Guard"]],
    });
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).message).toBe("This league has no keepers.");
  });
});

describe("a draft with keepers", () => {
  /** Ana has marked two of her three, Ben has two and marked none, Cat has one. */
  async function withKeepers() {
    const league = await made({ keepers: 2 }, [
      ["Ace Guard", "Di Guard", "Gus Guard"],
      ["Bo Forward", "Ed Forward"],
      ["Cy Center"],
    ]);
    const { ana, base, teamIds } = league;
    const kept = await ana.put(`${base}/teams/${teamIds[0]}/keepers`, {
      playerIds: [idOf["Di Guard"], idOf["Gus Guard"]],
    });
    expect(kept.status).toBe(200);
    await draftOf(ana.put(`${base}/draft`, { order: "linear" }));
    const setup = await draftOf(ana.put(`${base}/draft/order`, { teamIds }));
    const pick = (user: Browser, name: Name, number: number) =>
      user.post(`${base}/draft/picks`, { playerId: idOf[name], pick: number });
    return { ...league, setup, pick };
  }

  it("leaves the rosters alone until it starts, and counts only the picks there is room for", async () => {
    const { ana, league, base, teamIds, setup } = await withKeepers();
    expect(
      setup.teams.map((entry) => [entry.team.name, entry.keepers.map((one) => one.name)]),
    ).toEqual([
      ["Team Ana", ["Di Guard", "Gus Guard"]],
      // Nothing marked: its best two will be kept.
      ["Team Ben", []],
      ["Team Cat", []],
    ]);
    expect(setup.teams.map((entry) => entry.playerCount)).toEqual([3, 2, 1]);
    // Nine roster spots, five of them taken by players who are kept.
    expect(setup.totalPicks).toBe(4);
    expect(setup.upcoming.map((turn) => [turn.pick, turn.team.name])).toEqual([
      [1, "Team Ana"],
      [2, "Team Ben"],
      [3, "Team Cat"],
      [6, "Team Cat"],
    ]);
    expect(namesOf(await rosterOf(ana, league.id, teamIds[0]))).toHaveLength(3);
    // Keepers can still change while the draft is being set up.
    const again = await ana.put(`${base}/teams/${teamIds[0]}/keepers`, {
      playerIds: [idOf["Di Guard"]],
    });
    expect(again.status).toBe(200);
    expect(((await (await ana.get(`${base}/draft`)).json()) as LeagueDraft).draft?.totalPicks).toBe(
      5,
    );
  });

  it("releases everyone else when it starts, and a team stops picking when it is full", async () => {
    const { ana, ben, cat, league, base, teamIds, pick } = await withKeepers();
    const draft = await draftOf(ana.post(`${base}/draft/start`));
    expect(draft.teams.map((entry) => entry.keepers.map((one) => one.name))).toEqual([
      ["Di Guard", "Gus Guard"],
      ["Bo Forward", "Ed Forward"],
      ["Cy Center"],
    ]);
    expect(namesOf(await rosterOf(ana, league.id, teamIds[0]))).toEqual(["Di Guard", "Gus Guard"]);
    expect(draft.totalPicks).toBe(4);
    expect(draft.onTheClock).toMatchObject({ pick: 1, round: 1, team: { name: "Team Ana" } });

    // Keepers are settled now.
    const late = await ana.put(`${base}/teams/${teamIds[0]}/keepers`, { playerIds: [] });
    expect(late.status).toBe(409);
    expect((await errorOf(late)).message).toBe(
      "The league's draft has started, so keepers can no longer change.",
    );
    // A kept player cannot be drafted, and the one let go can.
    expect((await pick(ana, "Di Guard", 1)).status).toBe(409);
    await draftOf(pick(ana, "Ace Guard", 1));
    await draftOf(pick(ben, "Flo Center", 2));
    const third = await draftOf(pick(cat, "Hal Forward", 3));
    // Ana and Ben are full, so Cat is up again, with the pick it would have had.
    expect(third.onTheClock).toMatchObject({ pick: 6, round: 2, team: { name: "Team Cat" } });
    expect(third.upcoming).toEqual([]);
    const wrong = await pick(cat, "Ike Guard", 4);
    expect(wrong.status).toBe(409);
    expect((await errorOf(wrong)).message).toBe("Pick 6 is up now, not pick 4.");

    const done = await draftOf(pick(cat, "Ike Guard", 6));
    expect(done).toMatchObject({ status: "done", totalPicks: 4, onTheClock: null });
    expect(board(done)).toEqual([
      "1 Team Ana: Ace Guard",
      "2 Team Ben: Flo Center",
      "3 Team Cat: Hal Forward",
      "6 Team Cat: Ike Guard",
    ]);
    expect(namesOf(await rosterOf(ana, league.id, teamIds[2]))).toEqual([
      "Cy Center",
      "Hal Forward",
      "Ike Guard",
    ]);
    const kept = (await rosterOf(ana, league.id, teamIds[0])).players;
    expect(
      kept
        .filter((player) => player.keeper)
        .map((player) => player.name)
        .sort(),
    ).toEqual(["Di Guard", "Gus Guard"]);
  });

  it("makes the picks nobody makes in the same order", async () => {
    const { ana, base } = await withKeepers();
    await draftOf(ana.post(`${base}/draft/start`));
    at("2026-11-30T20:00:00Z");
    const done = await draftOf(ana.get(`${base}/draft`));
    expect(done.status).toBe("done");
    // Each takes the best left who fits a slot it has open.
    expect(board(done)).toEqual([
      "1 Team Ana: Flo Center",
      "2 Team Ben: Ace Guard",
      "3 Team Cat: Hal Forward",
      "6 Team Cat: Ike Guard",
    ]);
  });

  it("keeps a team's best players when it has more than the limit and chose none", async () => {
    const { ana, league, base, teamIds } = await made({ keepers: 1 }, [
      ["Gus Guard", "Ace Guard", "Di Guard"],
      ["Ed Forward"],
      [],
    ]);
    await draftOf(ana.put(`${base}/draft`, {}));
    const draft = await draftOf(ana.post(`${base}/draft/start`));
    const keepers = Object.fromEntries(
      draft.teams.map((entry) => [entry.team.name, entry.keepers.map((one) => one.name)]),
    );
    expect(keepers).toEqual({
      "Team Ana": ["Ace Guard"],
      "Team Ben": ["Ed Forward"],
      "Team Cat": [],
    });
    expect(namesOf(await rosterOf(ana, league.id, teamIds[0]))).toEqual(["Ace Guard"]);
    expect(draft.totalPicks).toBe(7);
  });

  it("can start from empty rosters all the same", async () => {
    const { ana, league, base, teamIds } = await made({ keepers: 2 }, [["Ace Guard"], [], []]);
    const draft = await draftOf(ana.put(`${base}/draft`, { clearRosters: true }));
    expect(draft.totalPicks).toBe(9);
    expect(namesOf(await rosterOf(ana, league.id, teamIds[0]))).toEqual([]);
  });

  it("gives back only what it handed out when it is removed part way", async () => {
    const { ana, ben, league, base, teamIds, pick } = await withKeepers();
    await draftOf(ana.post(`${base}/draft/start`));
    await draftOf(pick(ana, "Ace Guard", 1));
    await draftOf(pick(ben, "Flo Center", 2));
    await draftOf(ana.post(`${base}/draft/pause`));

    // Taking a pick back puts its team on the clock again.
    const undone = await draftOf(ana.delete(`${base}/draft/picks/last`));
    expect(undone.onTheClock).toMatchObject({ pick: 2, team: { name: "Team Ben" } });
    expect(undone.totalPicks).toBe(4);

    expect((await ana.delete(`${base}/draft`)).status).toBe(200);
    expect(namesOf(await rosterOf(ana, league.id, teamIds[0]))).toEqual(["Di Guard", "Gus Guard"]);
    expect(namesOf(await rosterOf(ana, league.id, teamIds[1]))).toEqual([
      "Bo Forward",
      "Ed Forward",
    ]);
    expect(namesOf(await rosterOf(ana, league.id, teamIds[2]))).toEqual(["Cy Center"]);
  });
});

describe("the draft order from last season", () => {
  it("is the reverse of how it ended, with a new team after the rest", async () => {
    const { ana, ben, league, base } = await made();
    await draftOf(ana.put(`${base}/draft`, {}));
    const none = await ana.put(`${base}/draft/order`, { by: "last_season" });
    expect(none.status).toBe(409);
    expect((await errorOf(none)).message).toBe(
      "There is no last season to go by: this league has none, or no week of it was played.",
    );
    expect((await ana.delete(`${base}/draft`)).status).toBe(200);

    // Nobody scores, so every game is level: the table goes by name, and
    // the final between Ana and Ben goes to Ana as the better seed.
    const scheduled = await ana.post(`${base}/schedule`, {
      firstWeek: "2026-11-30",
      weeks: 2,
      playoffTeams: 2,
    });
    expect(scheduled.status).toBe(201);
    at("2026-12-21T17:00:00Z");
    const next = await nextSeason(ana, league.id);
    const dee = await signedUp("Dee");
    const joined = await dee.post(`/api/v1/invites/${next.league.inviteCode}/join`, {
      teamName: "Team Dee",
    });
    expect(joined.status).toBe(201);

    await draftOf(ana.put(`${next.base}/draft`, {}));
    expect((await ben.put(`${next.base}/draft/order`, { by: "last_season" })).status).toBe(403);
    const ordered = await draftOf(ana.put(`${next.base}/draft/order`, { by: "last_season" }));
    expect(ordered.teams.map((entry) => entry.team.name)).toEqual([
      "Team Cat",
      "Team Ben",
      "Team Ana",
      "Team Dee",
    ]);

    // The league's history has both seasons, asked of either.
    for (const from of [base, next.base]) {
      const history = (await (await ana.get(`${from}/history`)).json()) as LeagueHistory;
      expect(history.seasons.map((one) => [one.season, one.over, one.teams.length])).toEqual([
        [2028, false, 0],
        [2027, true, 3],
      ]);
      expect(
        history.seasons[1]?.teams.map((row) => `${row.place} ${row.team.name} ${row.champion}`),
      ).toEqual(["1 Team Ana true", "2 Team Ben false", "3 Team Cat false"]);
      expect(
        history.owners.map((row) => `${row.owner.name} ${row.seasons} ${row.championships}`).sort(),
      ).toEqual(["Ana 1 1", "Ben 1 0", "Cat 1 0"]);
      expect(history.owners[0]?.owner.name).toBe("Ana");
      expect(history.bestWeek).toBeNull();
    }
    // Dee was not in the first season, and can read of it all the same.
    expect((await dee.get(`${next.base}/history`)).status).toBe(200);
    expect((await dee.get(`${base}/history`)).status).toBe(404);
  });
});
