// The draft end to end: the real app and Postgres, a small made-up NBA, and a
// clock the tests move by hand.
import type { StatLine } from "@tmmaculate/scoring";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import type {
  Draft,
  DraftQueue,
  League,
  LeagueDraft,
  LeaguePlayer,
  LeaguePlayerList,
  TeamRoster,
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

/** A Sunday afternoon; every draft here starts at this moment. */
const START = new Date("2026-11-29T20:00:00Z");
let clock = START;
const now = () => clock;
/** Moves the clock to this many seconds after the start. */
const at = (seconds: number) => {
  clock = new Date(START.getTime() + seconds * 1000);
};
const stamp = (seconds: number) => new Date(START.getTime() + seconds * 1000).toISOString();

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

/**
 * Ten made-up players, best first: what each scored in both games played so
 * far. The last has not played.
 */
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
  ["Jo Rookie", "G", null],
] as const;
type Name = (typeof POOL)[number][0];
let idOf: Record<Name, number>;
let nbaTeams: [number, number];

/** A finished game in some season, with what these players scored in it. */
async function gameIn(
  season: number,
  day: string,
  scored: Partial<Record<Name, number>>,
  stage: "regular" | "playoffs" = "regular",
) {
  const [bos, det] = nbaTeams;
  const [game] = await db
    .insert(games)
    .values({
      season,
      stage,
      gameDay: day,
      startsAt: new Date(`${day}T23:00:00Z`),
      status: "final",
      homeTeamId: bos,
      awayTeamId: det,
    })
    .returning({ id: games.id });
  if (!game) throw new Error("game missing");
  await db.insert(playerGameStats).values(
    (Object.entries(scored) as [Name, number][]).map(([name, points]) => ({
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
  nbaTeams = [bos, det];

  const people = await db
    .insert(players)
    .values(
      POOL.map(([fullName, position], index) => ({
        fullName,
        position,
        teamId: index % 2 === 0 ? bos : det,
      })),
    )
    .returning({ id: players.id, name: players.fullName });
  idOf = Object.fromEntries(people.map((row) => [row.name, row.id])) as Record<Name, number>;

  for (const day of ["2026-11-24", "2026-11-26"]) {
    const [game] = await db
      .insert(games)
      .values({
        season: 2027,
        stage: "regular",
        gameDay: day,
        startsAt: new Date(`${day}T23:00:00Z`),
        status: "final",
        homeTeamId: bos,
        awayTeamId: det,
      })
      .returning({ id: games.id });
    if (!game) throw new Error("game missing");
    await db.insert(playerGameStats).values(
      POOL.flatMap(([name, , points], index) =>
        points === null
          ? []
          : [
              {
                gameId: game.id,
                playerId: idOf[name],
                teamId: index % 2 === 0 ? bos : det,
                starter: true,
                didNotPlay: false,
                minutes: 30,
                stats: { points } satisfies StatLine,
                isFinal: true,
                sourceProvider: "test",
              },
            ],
      ),
    );
  }
}

beforeAll(() => database.migrate(MIGRATIONS_DIR));
afterAll(() => database.close());
beforeEach(async () => {
  clock = START;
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

/**
 * A league of Ana (the commissioner), Ben and Cat, or fewer. Rosters hold
 * three players and a lineup is a guard, a forward and a center.
 */
async function leagueOf(size = 3) {
  const ana = await signedUp("Ana");
  const users: Browser[] = [ana];
  const created = await ana.post("/api/v1/leagues", {
    name: "Friday Night Hoops",
    teamName: "Team Ana",
    rosterSize: 3,
    lineupSlots: { G: 1, F: 1, C: 1, UTIL: 0 },
    // Waivers after a draft have tests of their own.
    waivers: "none",
  });
  expect(created.status).toBe(201);
  let league = (await created.json()) as League;
  for (const name of ["Ben", "Cat"].slice(0, size - 1)) {
    const user = await signedUp(name);
    const joined = await user.post(`/api/v1/invites/${league.inviteCode}/join`, {
      teamName: `Team ${name}`,
    });
    expect(joined.status).toBe(201);
    league = (await joined.json()) as League;
    users.push(user);
  }
  const base = `/api/v1/leagues/${league.id}`;
  const teamIds = league.teams.map((team) => team.id);
  const [, ben, cat] = users as [Browser, Browser, Browser];
  return { ana, ben, cat, users, league, base, teamIds };
}

const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string; message: string } }).error;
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
const rosterOf = async (user: Browser, base: string, teamId: number) =>
  ((await (await user.get(`${base}/teams/${teamId}`)).json()) as TeamRoster).players.map(
    (player) => player.name,
  );

/** A draft set up with the teams in the order they joined, and started. */
async function started(settings: object = {}, size = 3) {
  const made = await leagueOf(size);
  const { ana, base, teamIds } = made;
  await draftOf(ana.put(`${base}/draft`, settings));
  await draftOf(ana.put(`${base}/draft/order`, { teamIds }));
  const draft = await draftOf(ana.post(`${base}/draft/start`));
  const pick = (user: Browser, name: Name, number: number) =>
    user.post(`${base}/draft/picks`, { playerId: idOf[name], pick: number });
  return { ...made, draft, pick };
}

describe("setting a draft up", () => {
  it("starts with the usual settings and a drawn order, and is the commissioner's to change", async () => {
    const { ana, ben, base, league, teamIds } = await leagueOf();
    expect(await (await ana.get(`${base}/draft`)).json()).toEqual({
      draft: null,
      canEdit: true,
      myTeamId: teamIds[0],
      rosterSize: 3,
      keepers: 0,
      rosteredPlayers: 0,
    });
    expect(league.draftStatus).toBeNull();

    const refused = await ben.put(`${base}/draft`, {});
    expect(refused.status).toBe(403);

    const draft = await draftOf(ana.put(`${base}/draft`, {}));
    expect(draft).toMatchObject({
      status: "setup",
      order: "snake",
      rounds: 3,
      pickSeconds: 90,
      totalPicks: 9,
      picks: [],
      onTheClock: null,
      startedAt: null,
    });
    expect(draft.teams.map((entry) => entry.team.id).sort()).toEqual(teamIds);
    expect(draft.teams.map((entry) => entry.position)).toEqual([1, 2, 3]);
    expect(((await (await ben.get(base)).json()) as League).draftStatus).toBe("setup");

    const changed = await draftOf(
      ana.put(`${base}/draft`, { rounds: 2, pickSeconds: 3600, order: "linear" }),
    );
    expect(changed).toMatchObject({ rounds: 2, pickSeconds: 3600, order: "linear", totalPicks: 6 });
    // The order drawn the first time is kept.
    expect(changed.teams).toEqual(draft.teams);
  });

  it("refuses settings that do not fit", async () => {
    const { ana, base } = await leagueOf();
    const tooLong = await ana.put(`${base}/draft`, { rounds: 4 });
    expect(tooLong.status).toBe(409);
    expect((await errorOf(tooLong)).message).toBe(
      "A draft of 4 rounds does not fit a roster of 3.",
    );
    expect((await ana.put(`${base}/draft`, { pickSeconds: 29 })).status).toBe(400);
    expect((await ana.put(`${base}/draft`, { pickSeconds: 86401 })).status).toBe(400);
    expect((await ana.put(`${base}/draft`, { order: "auction" })).status).toBe(400);
    expect((await ana.post(`${base}/draft/start`)).status).toBe(404);
  });

  it("needs empty rosters, and empties them when told to", async () => {
    const { ana, ben, base, teamIds } = await leagueOf();
    await ben.post(`${base}/teams/${teamIds[1]}/players`, { playerId: idOf["Ace Guard"] });
    await ana.post(`${base}/teams/${teamIds[0]}/players`, { playerId: idOf["Bo Forward"] });

    const refused = await ana.put(`${base}/draft`, {});
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).message).toBe(
      "The league's rosters hold 2 players. A draft starts from empty rosters, so release them first.",
    );
    expect(await rosterOf(ben, base, teamIds[1] as number)).toEqual(["Ace Guard"]);

    await draftOf(ana.put(`${base}/draft`, { clearRosters: true }));
    expect(await rosterOf(ben, base, teamIds[1] as number)).toEqual([]);
    expect(((await (await ana.get(`${base}/draft`)).json()) as LeagueDraft).rosteredPlayers).toBe(
      0,
    );
  });

  it("closes adds and drops from then on", async () => {
    const { ana, ben, base, teamIds } = await leagueOf();
    await draftOf(ana.put(`${base}/draft`, {}));
    const add = await ben.post(`${base}/teams/${teamIds[1]}/players`, {
      playerId: idOf["Ace Guard"],
    });
    expect(add.status).toBe(409);
    expect((await errorOf(add)).message).toBe(
      "The league's rosters are closed until its draft is over.",
    );

    // Removing the draft opens them again.
    const removed = (await (await ana.delete(`${base}/draft`)).json()) as LeagueDraft;
    expect(removed.draft).toBeNull();
    expect(
      (await ben.post(`${base}/teams/${teamIds[1]}/players`, { playerId: idOf["Ace Guard"] }))
        .status,
    ).toBe(201);
  });

  it("lets the commissioner set the order or draw it again", async () => {
    const { ana, ben, base, teamIds } = await leagueOf();
    const [a, b, c] = teamIds as [number, number, number];
    await draftOf(ana.put(`${base}/draft`, {}));

    const set = await draftOf(ana.put(`${base}/draft/order`, { teamIds: [c, a, b] }));
    expect(set.teams.map((entry) => entry.team.id)).toEqual([c, a, b]);
    expect(set.upcoming.map((turn) => `${turn.pick} r${turn.round} ${turn.team.name}`)).toEqual([
      "1 r1 Team Cat",
      "2 r1 Team Ana",
      "3 r1 Team Ben",
      "4 r2 Team Ben",
      "5 r2 Team Ana",
      "6 r2 Team Cat",
      "7 r3 Team Cat",
      "8 r3 Team Ana",
      "9 r3 Team Ben",
    ]);

    for (const wrong of [
      [a, b],
      [a, b, b],
      [a, b, c, 999],
    ]) {
      const refused = await ana.put(`${base}/draft/order`, { teamIds: wrong });
      expect(refused.status).toBe(409);
    }
    expect((await ben.put(`${base}/draft/order`, { teamIds: [a, b, c] })).status).toBe(403);

    const drawn = await draftOf(ana.put(`${base}/draft/order`, {}));
    expect(drawn.teams.map((entry) => entry.team.id).sort()).toEqual([a, b, c]);
  });

  it("puts a team that joins at the end of the order and forgets one that leaves", async () => {
    const { ana, ben, base, league, teamIds } = await leagueOf(2);
    const [a, b] = teamIds as [number, number];
    await draftOf(ana.put(`${base}/draft`, {}));
    await draftOf(ana.put(`${base}/draft/order`, { teamIds: [b, a] }));

    const cat = await signedUp("Cat");
    const joined = await cat.post(`/api/v1/invites/${league.inviteCode}/join`, {
      teamName: "Team Cat",
    });
    expect(joined.status).toBe(201);
    const names = async () =>
      (await draftOf(ana.get(`${base}/draft`))).teams.map((entry) => entry.team.name);
    expect(await names()).toEqual(["Team Ben", "Team Ana", "Team Cat"]);

    expect((await ben.delete(`${base}/teams/${b}`)).status).toBe(204);
    expect(await names()).toEqual(["Team Ana", "Team Cat"]);
    expect((await draftOf(ana.get(`${base}/draft`))).totalPicks).toBe(6);
  });

  it("cannot start with one team, or with more picks than players", async () => {
    const alone = await leagueOf(1);
    await draftOf(alone.ana.put(`${alone.base}/draft`, {}));
    const refused = await alone.ana.post(`${alone.base}/draft/start`);
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).message).toBe("A draft needs at least two teams.");
  });

  it("keeps the roster size from shrinking below its rounds", async () => {
    const { ana, base } = await leagueOf();
    await draftOf(ana.put(`${base}/draft`, {}));
    const refused = await ana.patch(base, {
      rosterSize: 2,
      lineupSlots: { G: 1, F: 1, C: 0, UTIL: 0 },
    });
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).message).toBe(
      "The draft has 3 rounds, which a roster of 2 cannot hold.",
    );
  });
});

describe("picking", () => {
  it("goes round the teams and back in a snake draft", async () => {
    const { ana, ben, cat, base, teamIds, draft, pick } = await started();
    expect(draft).toMatchObject({
      status: "active",
      startedAt: stamp(0),
      onTheClock: {
        pick: 1,
        round: 1,
        team: { id: teamIds[0], name: "Team Ana" },
        deadline: stamp(90),
        secondsLeft: 90,
      },
    });
    expect(draft.upcoming.map((turn) => turn.team.name)).toEqual([
      "Team Ben",
      "Team Cat",
      "Team Cat",
      "Team Ben",
      "Team Ana",
      // Every pick still to come, to the last one.
      "Team Ana",
      "Team Ben",
      "Team Cat",
    ]);

    at(10);
    const notYet = await pick(ben, "Ace Guard", 1);
    expect(notYet.status).toBe(403);
    expect((await errorOf(notYet)).message).toBe("It is Team Ana's pick.");

    const first = await draftOf(pick(ana, "Ace Guard", 1));
    expect(first.picks).toEqual([
      {
        pick: 1,
        round: 1,
        team: { id: teamIds[0], name: "Team Ana" },
        from: null,
        player: { id: idOf["Ace Guard"], name: "Ace Guard", positions: ["G"], nbaTeam: "BOS" },
        auto: false,
        byCommissioner: false,
        at: stamp(10),
      },
    ]);
    expect(first.onTheClock).toMatchObject({ pick: 2, team: { name: "Team Ben" } });
    expect(first.onTheClock?.deadline).toBe(stamp(100));

    const taken = await pick(ben, "Ace Guard", 2);
    expect(taken.status).toBe(409);
    expect((await errorOf(taken)).message).toBe("Ace Guard has already gone to Team Ana.");
    const stale = await pick(ben, "Bo Forward", 1);
    expect(stale.status).toBe(409);
    expect((await errorOf(stale)).message).toBe("Pick 1 has already been made. Pick 2 is up now.");
    expect((await ben.post(`${base}/draft/picks`, { playerId: 9999, pick: 2 })).status).toBe(404);

    await draftOf(pick(ben, "Bo Forward", 2));
    // The commissioner picks for Cat.
    const third = await draftOf(pick(ana, "Cy Center", 3));
    expect(third.picks[2]).toMatchObject({ team: { name: "Team Cat" }, byCommissioner: true });

    await draftOf(pick(cat, "Di Guard", 4));
    await draftOf(pick(ben, "Ed Forward", 5));
    await draftOf(pick(ana, "Flo Center", 6));
    await draftOf(pick(ana, "Gus Guard", 7));
    await draftOf(pick(ben, "Hal Forward", 8));
    at(20);
    const done = await draftOf(pick(cat, "Ike Guard", 9));
    expect(done).toMatchObject({
      status: "done",
      onTheClock: null,
      upcoming: [],
      finishedAt: stamp(20),
    });
    expect(board(done)).toEqual([
      "1 Team Ana: Ace Guard",
      "2 Team Ben: Bo Forward",
      "3 Team Cat: Cy Center",
      "4 Team Cat: Di Guard",
      "5 Team Ben: Ed Forward",
      "6 Team Ana: Flo Center",
      "7 Team Ana: Gus Guard",
      "8 Team Ben: Hal Forward",
      "9 Team Cat: Ike Guard",
    ]);
    expect(done.picks.map((made) => made.round)).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3]);

    expect(await rosterOf(ana, base, teamIds[0] as number)).toEqual([
      "Ace Guard",
      "Flo Center",
      "Gus Guard",
    ]);
    const over = await pick(ana, "Jo Rookie", 10);
    expect(over.status).toBe(409);
    expect((await errorOf(over)).message).toBe("The draft is over.");

    // Rosters are open again: Cat swaps a player.
    const dropped = await cat.delete(`${base}/teams/${teamIds[2]}/players/${idOf["Ike Guard"]}`);
    expect(dropped.status).toBe(200);
    const added = await cat.post(`${base}/teams/${teamIds[2]}/players`, {
      playerId: idOf["Jo Rookie"],
    });
    expect(added.status).toBe(201);
  });

  it("keeps the same order every round in a linear draft", async () => {
    const { ana, ben, cat, pick } = await started({ order: "linear", rounds: 2 });
    const order = [ana, ben, cat, ana, ben, cat];
    let draft: Draft | undefined;
    for (const [index, user] of order.entries()) {
      draft = await draftOf(pick(user, POOL[index]?.[0] as Name, index + 1));
    }
    expect(draft?.status).toBe("done");
    expect(draft?.picks.map((made) => made.team.name)).toEqual([
      "Team Ana",
      "Team Ben",
      "Team Cat",
      "Team Ana",
      "Team Ben",
      "Team Cat",
    ]);
  });
});

describe("a pick nobody makes in time", () => {
  it("is made for the team as of its deadline, however late anyone looks", async () => {
    const { ana, base } = await started();
    at(89);
    expect((await draftOf(ana.get(`${base}/draft`))).picks).toEqual([]);

    // Four and a half picks' worth of time later.
    at(405);
    const draft = await draftOf(ana.get(`${base}/draft`));
    expect(board(draft)).toEqual([
      "1 Team Ana: Ace Guard",
      "2 Team Ben: Bo Forward",
      "3 Team Cat: Cy Center",
      // Cat has a center, so the best guard or forward left.
      "4 Team Cat: Di Guard",
    ]);
    expect(draft.picks.map((pick) => pick.at)).toEqual([90, 180, 270, 360].map(stamp));
    expect(draft.picks.every((pick) => pick.auto && !pick.byCommissioner)).toBe(true);
    expect(draft.onTheClock).toMatchObject({
      pick: 5,
      team: { name: "Team Ben" },
      deadline: stamp(450),
      secondsLeft: 45,
    });
  });

  it("fills the lineup first, and finishes the draft on its own", async () => {
    const { ana, base, teamIds } = await started();
    at(3600);
    const draft = await draftOf(ana.get(`${base}/draft`));
    expect(draft).toMatchObject({ status: "done", finishedAt: stamp(810) });
    expect(board(draft).slice(4)).toEqual([
      // Ben has a forward: the best guard or center left is a center.
      "5 Team Ben: Flo Center",
      "6 Team Ana: Ed Forward",
      // No center is left for Ana, so the best player left.
      "7 Team Ana: Gus Guard",
      "8 Team Ben: Ike Guard",
      "9 Team Cat: Hal Forward",
    ]);
    expect(await rosterOf(ana, base, teamIds[1] as number)).toEqual([
      "Bo Forward",
      "Flo Center",
      "Ike Guard",
    ]);
  });

  it("is made when any other part of the league is read", async () => {
    const { ben, base, teamIds } = await started();
    at(100);
    expect(await rosterOf(ben, base, teamIds[0] as number)).toEqual(["Ace Guard"]);
  });

  it("keeps the hand-made pick that beat the clock and refuses the one that lost", async () => {
    const { ana, ben, pick } = await started();
    at(90);
    const late = await pick(ana, "Ike Guard", 1);
    expect(late.status).toBe(409);
    expect((await errorOf(late)).message).toBe("Pick 1 has already been made. Pick 2 is up now.");
    at(179);
    const draft = await draftOf(pick(ben, "Ike Guard", 2));
    expect(board(draft)).toEqual(["1 Team Ana: Ace Guard", "2 Team Ben: Ike Guard"]);
    expect(draft.onTheClock?.deadline).toBe(stamp(269));
  });
});

describe("draft queues", () => {
  it("are private, hold free players in order, and lose players as they are drafted", async () => {
    const { ana, ben, cat, base, teamIds, pick } = await started();
    const [a, b, c] = teamIds as [number, number, number];
    const queue = async (res: Response | Promise<Response>) => {
      const answer = await res;
      expect(answer.status).toBe(200);
      return ((await answer.json()) as DraftQueue).players.map((player) => player.name);
    };
    const put = (user: Browser, teamId: number, names: Name[]) =>
      user.put(`${base}/teams/${teamId}/draft/queue`, {
        playerIds: names.map((name) => idOf[name]),
      });

    expect(await queue(ben.get(`${base}/teams/${b}/draft/queue`))).toEqual([]);
    expect(await queue(put(ben, b, ["Hal Forward", "Ike Guard", "Hal Forward"]))).toEqual([
      "Hal Forward",
      "Ike Guard",
    ]);
    expect(await queue(put(cat, c, ["Ike Guard", "Hal Forward", "Jo Rookie"]))).toEqual([
      "Ike Guard",
      "Hal Forward",
      "Jo Rookie",
    ]);

    // Not even the commissioner sees or changes someone else's.
    expect((await ana.get(`${base}/teams/${b}/draft/queue`)).status).toBe(403);
    expect((await put(ana, b, ["Ace Guard"])).status).toBe(403);
    expect((await put(ben, b, ["Ace Guard"].concat("Nobody") as Name[])).status).toBe(400);
    expect((await ben.get(`${base}/teams/999/draft/queue`)).status).toBe(404);

    await draftOf(pick(ana, "Ace Guard", 1));
    // A player on a roster cannot be queued.
    expect(await queue(put(ana, a, ["Ace Guard", "Cy Center"]))).toEqual(["Cy Center"]);

    // Ben's time runs out: his list decides, not the best player left.
    at(100);
    const draft = await draftOf(ben.get(`${base}/draft`));
    expect(board(draft)).toEqual(["1 Team Ana: Ace Guard", "2 Team Ben: Hal Forward"]);
    expect(draft.picks[1]?.auto).toBe(true);
    expect(await queue(ben.get(`${base}/teams/${b}/draft/queue`))).toEqual(["Ike Guard"]);
    expect(await queue(cat.get(`${base}/teams/${c}/draft/queue`))).toEqual([
      "Ike Guard",
      "Jo Rookie",
    ]);
  });
});

describe("auto-pick", () => {
  it("picks the moment the team is up", async () => {
    const { ana, ben, cat, base, teamIds, pick } = await leagueOf().then(async (made) => {
      await draftOf(made.ana.put(`${made.base}/draft`, {}));
      await draftOf(made.ana.put(`${made.base}/draft/order`, { teamIds: made.teamIds }));
      const pick = (user: Browser, name: Name, number: number) =>
        user.post(`${made.base}/draft/picks`, { playerId: idOf[name], pick: number });
      return { ...made, pick };
    });
    const [, b, c] = teamIds as [number, number, number];
    const autopick = (user: Browser, teamId: number, on: boolean) =>
      user.put(`${base}/teams/${teamId}/draft/autopick`, { on });

    expect((await autopick(cat, b, true)).status).toBe(403);
    const set = await draftOf(autopick(ben, b, true));
    expect(set.teams.map((entry) => entry.autopick)).toEqual([false, true, false]);

    await draftOf(ana.post(`${base}/draft/start`));
    at(10);
    const afterAna = await draftOf(pick(ana, "Ace Guard", 1));
    expect(board(afterAna)).toEqual(["1 Team Ana: Ace Guard", "2 Team Ben: Bo Forward"]);
    expect(afterAna.picks[1]).toMatchObject({ auto: true, at: stamp(10) });
    expect(afterAna.onTheClock).toMatchObject({ team: { name: "Team Cat" }, deadline: stamp(100) });

    // Cat turns it on while on the clock: her two picks and Ben's follow at once.
    at(20);
    const afterCat = await draftOf(autopick(cat, c, true));
    expect(board(afterCat).slice(2)).toEqual([
      "3 Team Cat: Cy Center",
      "4 Team Cat: Di Guard",
      "5 Team Ben: Flo Center",
    ]);
    expect(afterCat.picks.slice(2).map((made) => made.at)).toEqual([20, 20, 20].map(stamp));
    expect(afterCat.onTheClock).toMatchObject({ team: { name: "Team Ana" }, deadline: stamp(110) });

    // The commissioner can turn it off for her.
    const off = await draftOf(autopick(ana, c, false));
    expect(off.teams.map((entry) => entry.autopick)).toEqual([false, true, false]);
  });

  it("drafts a whole league at once when every team has it on", async () => {
    const { ana, base, teamIds } = await leagueOf();
    await draftOf(ana.put(`${base}/draft`, {}));
    for (const teamId of teamIds) {
      await draftOf(ana.put(`${base}/teams/${teamId}/draft/autopick`, { on: true }));
    }
    const draft = await draftOf(ana.post(`${base}/draft/start`));
    expect(draft).toMatchObject({ status: "done", startedAt: stamp(0), finishedAt: stamp(0) });
    expect(draft.picks).toHaveLength(9);
    expect(((await (await ana.get(base)).json()) as League).draftStatus).toBe("done");
    const late = await ana.put(`${base}/teams/${teamIds[0]}/draft/autopick`, { on: false });
    expect(late.status).toBe(409);
  });
});

describe("pausing", () => {
  it("stops the clock and starts it again with the time that was left", async () => {
    const { ana, ben, base, pick } = await started();
    expect((await ben.post(`${base}/draft/pause`)).status).toBe(403);
    at(30);
    const paused = await draftOf(ana.post(`${base}/draft/pause`));
    expect(paused).toMatchObject({
      status: "paused",
      onTheClock: { pick: 1, team: { name: "Team Ana" }, deadline: null, secondsLeft: 60 },
    });

    at(5000);
    expect((await draftOf(ben.get(`${base}/draft`))).picks).toEqual([]);
    const refused = await pick(ana, "Ace Guard", 1);
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).message).toBe("The draft is paused.");
    expect((await ana.post(`${base}/draft/pause`)).status).toBe(409);

    const resumed = await draftOf(ana.post(`${base}/draft/resume`));
    expect(resumed).toMatchObject({
      status: "active",
      onTheClock: { pick: 1, deadline: stamp(5060), secondsLeft: 60 },
    });
    expect((await ana.post(`${base}/draft/resume`)).status).toBe(409);
  });

  it("lets the commissioner take the latest pick back", async () => {
    const { ana, ben, base, teamIds, pick } = await started();
    await draftOf(ana.put(`${base}/teams/${teamIds[1]}/draft/autopick`, { on: true }));
    at(10);
    await draftOf(pick(ana, "Ace Guard", 1));

    const running = await ana.delete(`${base}/draft/picks/last`);
    expect(running.status).toBe(409);
    expect((await errorOf(running)).message).toBe("Pause the draft before taking a pick back.");

    at(40);
    await draftOf(ana.post(`${base}/draft/pause`));
    expect((await ben.delete(`${base}/draft/picks/last`)).status).toBe(403);
    const undone = await draftOf(ana.delete(`${base}/draft/picks/last`));
    expect(board(undone)).toEqual(["1 Team Ana: Ace Guard"]);
    // Ben is up again with his full time, and picks for himself this time.
    expect(undone.onTheClock).toMatchObject({
      pick: 2,
      team: { name: "Team Ben" },
      secondsLeft: 90,
    });
    expect(undone.teams.map((entry) => entry.autopick)).toEqual([false, false, false]);
    expect(await rosterOf(ben, base, teamIds[1] as number)).toEqual([]);

    await draftOf(ana.delete(`${base}/draft/picks/last`));
    const nothing = await ana.delete(`${base}/draft/picks/last`);
    expect(nothing.status).toBe(409);
    expect((await errorOf(nothing)).message).toBe("No pick has been made yet.");

    at(50);
    const resumed = await draftOf(ana.post(`${base}/draft/resume`));
    expect(resumed.onTheClock).toMatchObject({ pick: 1, deadline: stamp(140) });
    expect((await draftOf(pick(ana, "Bo Forward", 1))).picks).toHaveLength(1);
  });

  it("is how a draft under way is called off, which frees its players", async () => {
    const { ana, ben, base, teamIds, pick } = await started();
    await draftOf(pick(ana, "Ace Guard", 1));
    const running = await ana.delete(`${base}/draft`);
    expect(running.status).toBe(409);
    expect((await errorOf(running)).message).toBe("Pause the draft before removing it.");

    await draftOf(ana.post(`${base}/draft/pause`));
    expect((await ben.delete(`${base}/draft`)).status).toBe(403);
    const removed = (await (await ana.delete(`${base}/draft`)).json()) as LeagueDraft;
    expect(removed).toMatchObject({ draft: null, rosteredPlayers: 0 });
    expect(await rosterOf(ana, base, teamIds[0] as number)).toEqual([]);
    expect((await ana.delete(`${base}/draft`)).status).toBe(404);
  });

  it("leaves the rosters alone when a finished draft's record is removed", async () => {
    const { ana, base, teamIds } = await started();
    at(3600);
    expect((await draftOf(ana.get(`${base}/draft`))).status).toBe("done");
    const removed = (await (await ana.delete(`${base}/draft`)).json()) as LeagueDraft;
    expect(removed).toMatchObject({ draft: null, rosteredPlayers: 9 });
    expect(await rosterOf(ana, base, teamIds[0] as number)).toHaveLength(3);
    // Another draft would have to start from empty rosters again.
    expect((await ana.put(`${base}/draft`, {})).status).toBe(409);
  });
});

describe("ranking players for the draft", () => {
  const top = async (user: Browser, base: string) =>
    (
      (await (await user.get(`${base}/players?sort=draft&limit=4`)).json()) as LeaguePlayerList
    ).players.map((player) => [player.name, player.projection]);

  /** Ike was far better last season; Ace far worse two seasons ago. */
  async function history() {
    for (const day of ["2025-11-04", "2025-11-06", "2025-11-08", "2025-11-10"]) {
      await gameIn(2026, day, { "Ike Guard": 60 });
    }
    await gameIn(2025, "2024-11-05", { "Ace Guard": 10 });
    await gameIn(2025, "2024-11-07", { "Ace Guard": 10 });
    // Neither of these counts: a playoff game, and a season too long ago.
    await gameIn(2026, "2026-05-01", { "Jo Rookie": 99, "Cy Center": 99 }, "playoffs");
    await gameIn(2024, "2023-11-07", { "Jo Rookie": 99, "Cy Center": 99 });
  }

  it("goes by this season and the two before, a game counting 3, 2 or 1", async () => {
    const { ana, base } = await started();
    expect(await top(ana, base)).toEqual([
      ["Ace Guard", { pointsPerGame: 40, games: 2, draftPick: null }],
      ["Bo Forward", { pointsPerGame: 35, games: 2, draftPick: null }],
      ["Cy Center", { pointsPerGame: 30, games: 2, draftPick: null }],
      ["Di Guard", { pointsPerGame: 28, games: 2, draftPick: null }],
    ]);

    await history();
    expect(await top(ana, base)).toEqual([
      // (3 x 30 + 2 x 240) / (3 x 2 + 2 x 4)
      ["Ike Guard", { pointsPerGame: 40.71, games: 6, draftPick: null }],
      ["Bo Forward", { pointsPerGame: 35, games: 2, draftPick: null }],
      // (3 x 80 + 1 x 20) / (3 x 2 + 1 x 2)
      ["Ace Guard", { pointsPerGame: 32.5, games: 4, draftPick: null }],
      ["Cy Center", { pointsPerGame: 30, games: 2, draftPick: null }],
    ]);

    // Lists the draft does not use leave it out, and show this season alone.
    const plain = (await (await ana.get(`${base}/players?limit=1`)).json()) as LeaguePlayerList;
    expect(plain.players[0]).toMatchObject({
      name: "Ace Guard",
      fantasyPointsPerGame: 40,
      projection: null,
    });

    // And it is what an automatic pick goes by.
    at(100);
    expect(board(await draftOf(ana.get(`${base}/draft`)))).toEqual(["1 Team Ana: Ike Guard"]);
  });

  it("applies the league's own rules to every season, bonuses included", async () => {
    const { ana, base } = await leagueOf();
    await history();
    const changed = await ana.patch(base, {
      scoringRules: {
        weights: { points: 2 },
        bonuses: [
          {
            name: "50-point game",
            points: 10,
            required: 1,
            conditions: [{ stat: "points", atLeast: 50 }],
          },
        ],
      },
    });
    expect(changed.status).toBe(200);
    // Ike's four games of 60 last season are 130 each now, his two of 15 this
    // season 30 each: (3 x 60 + 2 x 520) / 14.
    expect((await top(ana, base))[0]).toEqual([
      "Ike Guard",
      { pointsPerGame: 87.14, games: 6, draftPick: null },
    ]);
  });

  it("has last season to go by before a new one has a game", async () => {
    const { ana, base } = await leagueOf();
    // The schedule of the next season is in, with nothing played.
    const [bos, det] = nbaTeams;
    await db.insert(games).values({
      season: 2028,
      stage: "regular",
      gameDay: "2027-10-20",
      startsAt: new Date("2027-10-20T23:00:00Z"),
      status: "scheduled",
      homeTeamId: bos,
      awayTeamId: det,
    });
    const ranked = await top(ana, base);
    expect(ranked.map(([name]) => name)).toEqual([
      "Ace Guard",
      "Bo Forward",
      "Cy Center",
      "Di Guard",
    ]);
    expect(ranked[0]?.[1]).toEqual({ pointsPerGame: 40, games: 2, draftPick: null });
    // The players page shows the new season, in which nobody has played.
    const plain = (await (await ana.get(`${base}/players?limit=1`)).json()) as LeaguePlayerList;
    expect(plain.players[0]).toMatchObject({ gamesPlayed: 0, fantasyPointsPerGame: null });
  });
});

describe("ranking a rookie for the draft", () => {
  /**
   * The rookies of the last two seasons: six a year, picked 1st, 2nd, 4th,
   * 8th, 16th and 32nd, who scored 36 a game and four less with every
   * doubling of the pick, over five games each.
   */
  async function rookieClasses() {
    const [bos] = nbaTeams;
    const picks = [1, 2, 4, 8, 16, 32];
    for (const draftYear of [2024, 2025]) {
      const rookies = await db
        .insert(players)
        .values(
          picks.map((pick) => ({
            fullName: `Pick ${pick} of ${draftYear}`,
            position: "F",
            draftYear,
            draftPick: pick,
          })),
        )
        .returning({ id: players.id, pick: players.draftPick });
      for (const day of ["11-03", "11-05", "11-07", "11-09", "11-11"]) {
        const [game] = await db
          .insert(games)
          .values({
            season: draftYear + 1,
            stage: "regular",
            gameDay: `${draftYear}-${day}`,
            startsAt: new Date(`${draftYear}-${day}T23:00:00Z`),
            status: "final",
            homeTeamId: bos,
            awayTeamId: nbaTeams[1],
          })
          .returning({ id: games.id });
        if (!game) throw new Error("game missing");
        await db.insert(playerGameStats).values(
          rookies.map((rookie) => ({
            gameId: game.id,
            playerId: rookie.id,
            teamId: bos,
            starter: true,
            didNotPlay: false,
            minutes: 30,
            stats: { points: 36 - 4 * Math.log2(rookie.pick ?? 1) } satisfies StatLine,
            isFinal: true,
            sourceProvider: "test",
          })),
        );
      }
    }
  }
  const drafted = (name: Name, draftYear: number, draftPick: number) =>
    db.update(players).set({ draftYear, draftPick }).where(eq(players.id, idOf[name]));
  /** The players of the pool in the order the draft ranks them, among everyone. */
  const ranked = async (user: Browser, base: string) =>
    (
      (await (await user.get(`${base}/players?sort=draft&limit=100`)).json()) as LeaguePlayerList
    ).players.filter((player) => player.name in idOf);

  it("goes by where he was picked, until he has games of his own", async () => {
    const { ana, base } = await leagueOf();
    await rookieClasses();
    // Jo went second this summer and has yet to play.
    await drafted("Jo Rookie", 2026, 2);

    const before = await ranked(ana, base);
    expect(before.slice(0, 4).map((player) => player.name)).toEqual([
      "Ace Guard",
      "Bo Forward",
      // What second picks scored as rookies: 32 a game.
      "Jo Rookie",
      "Cy Center",
    ]);
    expect(before[2]?.projection).toEqual({ pointsPerGame: 32, games: 0, draftPick: 2 });
    expect(before[2]).toMatchObject({ gamesPlayed: 0, fantasyPointsPerGame: null });
    // His own page has the same number.
    const page = (await (await ana.get(`${base}/players/${idOf["Jo Rookie"]}`)).json()) as {
      player: LeaguePlayer;
    };
    expect(page.player.projection).toEqual({ pointsPerGame: 32, games: 0, draftPick: 2 });

    // One big night counts as one game next to the ten his pick stands in for.
    await gameIn(2027, "2026-11-28", { "Jo Rookie": 76 });
    const after = await ranked(ana, base);
    expect(after[1]).toMatchObject({
      name: "Jo Rookie",
      projection: { pointsPerGame: 36, games: 1, draftPick: 2 },
    });
  });

  it("leaves alone a player who is past his first season, and one nobody drafted", async () => {
    const { ana, base } = await leagueOf();
    await rookieClasses();
    // Ike was picked first three drafts ago: he is ranked on his games, like anyone.
    await drafted("Ike Guard", 2024, 1);
    // Di was picked in 2025 and played last season.
    await drafted("Di Guard", 2025, 1);
    await gameIn(2026, "2025-12-01", { "Di Guard": 28 });
    const players = await ranked(ana, base);
    const projectionOf = (name: Name) => players.find((player) => player.name === name)?.projection;
    expect(projectionOf("Ike Guard")).toEqual({ pointsPerGame: 15, games: 2, draftPick: null });
    expect(projectionOf("Di Guard")).toEqual({ pointsPerGame: 28, games: 3, draftPick: null });
    expect(projectionOf("Jo Rookie")).toBeNull();
    expect(players.at(-1)?.name).toBe("Jo Rookie");
  });

  it("counts a first season sat out as no season at all", async () => {
    const { ana, base } = await leagueOf();
    await rookieClasses();
    // Picked fourth in 2025, hurt all of last season, and yet to play.
    await drafted("Jo Rookie", 2025, 4);
    const players = await ranked(ana, base);
    expect(players.find((player) => player.name === "Jo Rookie")?.projection).toEqual({
      pointsPerGame: 28,
      games: 0,
      draftPick: 4,
    });
  });

  it("has nothing to rank a rookie by without rookie seasons to go on", async () => {
    const { ana, base } = await leagueOf();
    await drafted("Jo Rookie", 2026, 1);
    const players = await ranked(ana, base);
    expect(players.at(-1)).toMatchObject({ name: "Jo Rookie", projection: null });
  });
});

describe("the league while it drafts", () => {
  it("takes no new teams and lets none leave", async () => {
    const { ana, ben, base, league, teamIds } = await started();
    const dee = await signedUp("Dee");
    const joined = await dee.post(`/api/v1/invites/${league.inviteCode}/join`, {
      teamName: "Team Dee",
    });
    expect(joined.status).toBe(409);
    expect((await errorOf(joined)).message).toBe(
      "This league's draft is under way, so no teams can join until it ends.",
    );
    const left = await ben.delete(`${base}/teams/${teamIds[1]}`);
    expect(left.status).toBe(409);
    expect((await errorOf(left)).message).toBe(
      "The league's draft is under way, so teams cannot leave until it ends.",
    );
    expect((await ana.put(`${base}/draft`, { rounds: 2 })).status).toBe(409);
    expect((await ana.put(`${base}/draft/order`, {})).status).toBe(409);
  });

  it("forgets a finished draft when one of its teams leaves", async () => {
    const { ana, ben, base, teamIds } = await started();
    at(3600);
    expect((await draftOf(ana.get(`${base}/draft`))).status).toBe("done");
    expect((await ben.delete(`${base}/teams/${teamIds[1]}`)).status).toBe(204);
    const after = (await (await ana.get(`${base}/draft`)).json()) as LeagueDraft;
    expect(after).toMatchObject({ draft: null, rosteredPlayers: 6 });
    expect(await rosterOf(ana, base, teamIds[0] as number)).toHaveLength(3);
  });

  it("lists players in the order an automatic pick goes by", async () => {
    const { ana, base, pick } = await started();
    await draftOf(pick(ana, "Bo Forward", 1));
    const list = (await (
      await ana.get(`${base}/players?sort=draft&availability=available&limit=4`)
    ).json()) as LeaguePlayerList;
    expect(list.players.map((player) => player.name)).toEqual([
      "Ace Guard",
      "Cy Center",
      "Di Guard",
      "Ed Forward",
    ]);
    expect(list.total).toBe(9);
  });
});

describe("word that it is your pick", () => {
  it("goes to the owner of the team on the clock in a slow draft, once a pick", async () => {
    const { ana, ben, base, league, pick } = await started({ pickSeconds: 3600 });
    // Ana started the draft and is up first: she is here and needs no telling.
    expect(await noticesOf(db)).toEqual([]);

    clock = new Date("2026-11-29T20:10:00Z");
    expect((await pick(ana, "Ace Guard", 1)).status).toBe(200);
    const forBen = `Ben: on_the_clock clock:${league.id}:2 {"seconds":3600}`;
    expect(await noticesOf(db)).toEqual([forBen]);

    // Pausing and starting again is still the same pick.
    await draftOf(ana.post(`${base}/draft/pause`));
    await draftOf(ana.post(`${base}/draft/resume`));
    await draftOf(ben.get(`${base}/draft`));
    expect(await noticesOf(db)).toEqual([forBen]);
  });

  it("is not sent in a draft played with everyone in the room", async () => {
    const { ana, pick } = await started({ pickSeconds: 599 });
    expect((await pick(ana, "Ace Guard", 1)).status).toBe(200);
    expect(await noticesOf(db)).toEqual([]);
  });

  it("is not sent to someone whose own request put them on the clock", async () => {
    // Two teams in a snake: Ben has picks 2 and 3.
    const { ana, ben, pick } = await started({ pickSeconds: 3600 }, 2);
    expect((await pick(ana, "Ace Guard", 1)).status).toBe(200);
    expect((await pick(ben, "Bo Forward", 2)).status).toBe(200);
    expect((await noticesOf(db)).map((line) => line.split(" ")[2])).toEqual(["clock:1:2"]);
  });

  it("goes out when a pick is made for a team with nobody there", async () => {
    const { ana, base, league, pick } = await started({ pickSeconds: 3600 });
    expect((await pick(ana, "Ace Guard", 1)).status).toBe(200);
    // An hour on Ben has not picked, and nobody has opened the league.
    clock = new Date("2026-11-29T21:30:00Z");
    expect(await settleDueLeagues(db, clock)).toBe(1);
    expect(await noticesOf(db)).toEqual([
      `Ben: on_the_clock clock:${league.id}:2 {"seconds":3600}`,
      // Cat has what is left of the hour that began when Ben's ran out.
      `Cat: on_the_clock clock:${league.id}:3 {"seconds":1800}`,
    ]);
    expect(board(await draftOf(ana.get(`${base}/draft`)))).toEqual([
      "1 Team Ana: Ace Guard",
      "2 Team Ben: Bo Forward",
    ]);
    // Nothing more is due, so the next sweep passes the league by.
    expect(await settleDueLeagues(db, clock)).toBe(0);
  });
});
