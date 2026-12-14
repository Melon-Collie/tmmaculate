// Trades: the real app and Postgres, a small made-up NBA, and a clock the
// tests move by hand.
import type { StatLine } from "@tmmaculate/scoring";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import type {
  Draft,
  League,
  LeagueDraft,
  LeaguePicks,
  LeagueTrades,
  NewTrade,
  RosterMove,
  TeamRoster,
  Trade,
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
const tradesOf = async (user: Browser, base: string) =>
  (await (await user.get(`${base}/trades`)).json()) as LeagueTrades;
const picksOf = async (user: Browser, base: string) =>
  ((await (await user.get(`${base}/picks`)).json()) as LeaguePicks).seasons;
const movesOf = async (user: Browser, base: string) =>
  ((await (await user.get(`${base}/moves`)).json()) as { moves: RosterMove[] }).moves.map((move) =>
    move.kind === "trade"
      ? `${move.player.name}: ${move.fromTeamName} to ${move.teamName}`
      : `${move.player.name}: ${move.kind} ${move.teamName}`,
  );
/** The trade a request answers with, which must have worked. */
const tradeOf = async (res: Response | Promise<Response>, status = 200): Promise<Trade> => {
  const answer = await res;
  const body = (await answer.json()) as Trade;
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body;
};
const draftOf = async (res: Response | Promise<Response>): Promise<Draft> => {
  const answer = await res;
  const body = (await answer.json()) as LeagueDraft;
  expect(answer.status, JSON.stringify(body)).toBe(200);
  if (!body.draft) throw new Error("the league has no draft");
  return body.draft;
};
/** "Team Ana gives Ace Guard" and so on: what a trade moves. */
const terms = (trade: Trade) =>
  [trade.from, trade.to].map((side) =>
    [
      side.team.name,
      "gives",
      [
        ...side.players.map((player) => player.name),
        ...side.picks.map(
          (pick) => `${pick.season} round ${pick.round} (${pick.originalTeam.name})`,
        ),
      ].join(", "),
      ...(side.drops.length > 0
        ? ["and drops", side.drops.map((player) => player.name).join(", ")]
        : []),
    ].join(" "),
  );

const PEOPLE = ["Ana", "Ben", "Cat", "Dee", "Eli"] as const;

/**
 * A league of Ana (the commissioner) and as many of Ben, Cat, Dee and Eli as
 * there are rosters given. Rosters hold three players and a lineup is a
 * guard, a forward and a center. Each team starts with the players named.
 */
async function made(settings: Record<string, unknown> = {}, rosters: Name[][] = [[], [], []]) {
  const users: Browser[] = [];
  let league: League | undefined;
  for (const [index, name] of PEOPLE.slice(0, rosters.length).entries()) {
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
  const [ana, ben, cat, dee, eli] = users as [Browser, Browser, Browser, Browser, Browser];
  const base = `/api/v1/leagues/${league.id}`;
  const teamIds = league.teams.map((team) => team.id);
  const [anaTeam, benTeam, catTeam] = teamIds as [number, number, number];
  for (const [index, names] of rosters.entries()) {
    for (const name of names) {
      const added = await ana.post(`${base}/teams/${teamIds[index]}/players`, {
        playerId: idOf[name],
      });
      expect(added.status).toBe(201);
    }
  }
  /** Ana offers Ben her players for his. */
  const offer = (give: Name[], get: Name[], more: Partial<NewTrade> = {}) =>
    ana.post(`${base}/trades`, {
      toTeamId: benTeam,
      give: { playerIds: give.map((name) => idOf[name]) },
      get: { playerIds: get.map((name) => idOf[name]) },
      ...more,
    });
  return { ana, ben, cat, dee, eli, league, base, teamIds, anaTeam, benTeam, catTeam, offer };
}

describe("offering a trade", () => {
  it("moves the players when the other team accepts", async () => {
    const { ana, ben, cat, base, anaTeam, benTeam, offer } = await made({}, [
      ["Ace Guard", "Di Guard"],
      ["Bo Forward"],
      [],
    ]);
    const offered = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    expect(offered).toMatchObject({
      status: "proposed",
      review: null,
      proposedAt: "2026-11-29T20:00:00.000Z",
      acceptedAt: null,
      closedAt: null,
      vetoes: null,
      can: { accept: false, decline: false, withdraw: true, decide: false, veto: false },
    });
    expect(terms(offered)).toEqual(["Team Ana gives Ace Guard", "Team Ben gives Bo Forward"]);
    expect(offered.from.players).toEqual([
      { id: idOf["Ace Guard"], name: "Ace Guard", positions: ["G"], nbaTeam: "BOS" },
    ]);

    // An offer is between its two teams.
    const forBen = await tradesOf(ben, base);
    expect(forBen).toMatchObject({ myTeamId: benTeam, tradeReview: "none", closed: null });
    expect(forBen.trades.map((trade) => [trade.id, trade.can.accept, trade.can.withdraw])).toEqual([
      [offered.id, true, false],
    ]);
    expect((await tradesOf(cat, base)).trades).toEqual([]);
    expect(await messageOf(await cat.post(`${base}/trades/${offered.id}/accept`, {}), 404)).toBe(
      "No such trade.",
    );
    expect(await messageOf(await ana.post(`${base}/trades/${offered.id}/accept`, {}), 403)).toBe(
      "Only the team it was offered to can accept a trade.",
    );

    at("2026-11-29T21:00:00Z");
    const done = await tradeOf(ben.post(`${base}/trades/${offered.id}/accept`, {}));
    expect(done).toMatchObject({
      status: "completed",
      review: "none",
      acceptedAt: "2026-11-29T21:00:00.000Z",
      closedAt: "2026-11-29T21:00:00.000Z",
      reviewEndsAt: null,
      can: { accept: false, decline: false, withdraw: false, decide: false, veto: false },
    });
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Bo Forward", "Di Guard"]);
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard"]);
    expect((await movesOf(cat, base)).slice(0, 2).sort()).toEqual([
      "Ace Guard: Team Ana to Team Ben",
      "Bo Forward: Team Ben to Team Ana",
    ]);

    // Once agreed, it is the league's to see.
    expect((await tradesOf(cat, base)).trades.map((trade) => trade.status)).toEqual(["completed"]);
    expect(await messageOf(await ben.post(`${base}/trades/${offered.id}/accept`, {}), 409)).toBe(
      "This trade has already gone through.",
    );
  });

  it("needs both teams to give something they have", async () => {
    const { ana, base, anaTeam, benTeam, catTeam, offer } = await made({}, [
      ["Ace Guard"],
      ["Bo Forward"],
      ["Cy Center"],
    ]);
    expect(await messageOf(await offer(["Ace Guard"], []), 409)).toBe(
      "Both teams have to give something: a player or a draft pick.",
    );
    expect(await messageOf(await offer(["Cy Center"], ["Bo Forward"]), 409)).toBe(
      "Cy Center is not on Team Ana.",
    );
    expect(await messageOf(await offer(["Ace Guard"], ["Jo Center"]), 409)).toBe(
      "Jo Center is not on Team Ben.",
    );
    const give = { playerIds: [idOf["Ace Guard"]] };
    const get = { playerIds: [idOf["Bo Forward"]] };
    expect(
      await messageOf(await ana.post(`${base}/trades`, { toTeamId: anaTeam, give, get }), 409),
    ).toBe("A trade needs two teams.");
    expect(
      await messageOf(await ana.post(`${base}/trades`, { toTeamId: 9999, give, get }), 404),
    ).toBe("No such team in this league.");
    expect((await ana.post(`${base}/trades`, { toTeamId: benTeam, give })).status).toBe(400);
    expect(
      await messageOf(
        await ana.post(`${base}/trades`, {
          toTeamId: catTeam,
          give,
          get: { picks: [{ season: 2029, round: 1, originalTeamId: catTeam }] },
        }),
        409,
      ),
    ).toBe("Picks can be traded as far ahead as the 2027-28 draft, and no further.");
    expect((await tradesOf(ana, base)).trades).toEqual([]);
  });

  it("can be declined by the one team and withdrawn by the other", async () => {
    const { ana, ben, cat, base, offer } = await made({}, [["Ace Guard"], ["Bo Forward"], []]);
    const first = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    expect(await messageOf(await ana.post(`${base}/trades/${first.id}/decline`), 403)).toBe(
      "Only the team it was offered to can decline a trade.",
    );
    expect(await messageOf(await ben.delete(`${base}/trades/${first.id}`), 403)).toBe(
      "Only the team that offered a trade can withdraw it.",
    );
    expect(await messageOf(await cat.delete(`${base}/trades/${first.id}`), 404)).toBe(
      "No such trade.",
    );
    expect(await tradeOf(ben.post(`${base}/trades/${first.id}/decline`))).toMatchObject({
      status: "declined",
      closedAt: "2026-11-29T20:00:00.000Z",
    });
    expect(await messageOf(await ana.delete(`${base}/trades/${first.id}`), 409)).toBe(
      "This trade was declined.",
    );

    const second = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    expect(await tradeOf(ana.delete(`${base}/trades/${second.id}`))).toMatchObject({
      status: "withdrawn",
    });
    expect(await messageOf(await ben.post(`${base}/trades/${second.id}/accept`, {}), 409)).toBe(
      "This trade was withdrawn.",
    );
    // The two teams still see how their offers ended; nobody else does.
    expect((await tradesOf(ben, base)).trades.map((trade) => trade.status)).toEqual([
      "withdrawn",
      "declined",
    ]);
    expect((await tradesOf(cat, base)).trades).toEqual([]);
  });

  it("makes a team that would be too full say whom it drops", async () => {
    const { ana, ben, cat, base, anaTeam, benTeam, catTeam, offer } = await made({}, [
      ["Ace Guard", "Di Guard", "Gus Guard"],
      ["Bo Forward", "Ed Forward", "Hal Forward"],
      [],
    ]);
    // Two for one would leave Ana with four.
    expect(await messageOf(await offer(["Ace Guard"], ["Bo Forward", "Ed Forward"]), 409)).toBe(
      "Team Ana would have 4 players and the league allows 3. It has to drop 1 more.",
    );
    expect(
      await messageOf(
        await offer(["Ace Guard"], ["Bo Forward", "Ed Forward"], {
          dropPlayerIds: [idOf["Ace Guard"]],
        }),
        409,
      ),
    ).toBe("A player cannot be both traded and dropped.");
    const fine = await tradeOf(
      offer(["Ace Guard"], ["Bo Forward", "Ed Forward"], { dropPlayerIds: [idOf["Gus Guard"]] }),
      201,
    );
    expect(terms(fine)).toEqual([
      "Team Ana gives Ace Guard and drops Gus Guard",
      "Team Ben gives Bo Forward, Ed Forward",
    ]);
    await tradeOf(ana.delete(`${base}/trades/${fine.id}`));

    // The other way round it is Ben who has to make room, when he accepts.
    const two = await tradeOf(offer(["Ace Guard", "Di Guard"], ["Bo Forward"]), 201);
    expect(await messageOf(await ben.post(`${base}/trades/${two.id}/accept`, {}), 409)).toBe(
      "Team Ben would have 4 players and the league allows 3. It has to drop 1 more.",
    );
    expect(
      await messageOf(
        await ben.post(`${base}/trades/${two.id}/accept`, { dropPlayerIds: [idOf["Cy Center"]] }),
        409,
      ),
    ).toBe("Cy Center is not on Team Ben.");
    const done = await tradeOf(
      ben.post(`${base}/trades/${two.id}/accept`, { dropPlayerIds: [idOf["Hal Forward"]] }),
    );
    expect(done.status).toBe("completed");
    expect(terms(done)).toEqual([
      "Team Ana gives Ace Guard, Di Guard",
      "Team Ben gives Bo Forward and drops Hal Forward",
    ]);
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Bo Forward", "Gus Guard"]);
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard", "Di Guard", "Ed Forward"]);
    expect((await movesOf(ana, base)).slice(0, 4).sort()).toEqual([
      "Ace Guard: Team Ana to Team Ben",
      "Bo Forward: Team Ben to Team Ana",
      "Di Guard: Team Ana to Team Ben",
      "Hal Forward: drop Team Ben",
    ]);
    // Hal is on waivers, like anyone a team lets go.
    expect(
      await messageOf(
        await cat.post(`${base}/teams/${catTeam}/players`, { playerId: idOf["Hal Forward"] }),
        409,
      ),
    ).toBe("Hal Forward is on waivers. Put in a claim for him.");
  });

  it("ends as void when a team no longer has what it offered", async () => {
    const { ana, ben, cat, base, anaTeam, catTeam, offer } = await made({}, [
      ["Ace Guard", "Di Guard"],
      ["Bo Forward"],
      ["Cy Center"],
    ]);
    const dropped = await tradeOf(offer(["Di Guard"], ["Bo Forward"]), 201);
    expect((await ana.delete(`${base}/teams/${anaTeam}/players/${idOf["Di Guard"]}`)).status).toBe(
      200,
    );
    expect((await tradesOf(ben, base)).trades[0]).toMatchObject({
      id: dropped.id,
      status: "void",
      reason: "Di Guard is not on Team Ana.",
      can: { accept: false },
    });
    expect(await messageOf(await ben.post(`${base}/trades/${dropped.id}/accept`, {}), 409)).toBe(
      "This trade can no longer be carried out.",
    );

    // Ace is offered to two teams; the first to accept gets him.
    const toBen = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    const toCat = await tradeOf(
      ana.post(`${base}/trades`, {
        toTeamId: catTeam,
        give: { playerIds: [idOf["Ace Guard"]] },
        get: { playerIds: [idOf["Cy Center"]] },
      }),
      201,
    );
    expect((await tradeOf(cat.post(`${base}/trades/${toCat.id}/accept`, {}))).status).toBe(
      "completed",
    );
    expect((await tradesOf(ben, base)).trades.find((trade) => trade.id === toBen.id)).toMatchObject(
      { status: "void", reason: "Ace Guard is not on Team Ana." },
    );
  });
});

describe("a counter-offer", () => {
  it("declines the offer it answers and goes back the other way", async () => {
    const { ana, ben, cat, base, anaTeam, benTeam, catTeam, offer } = await made({}, [
      ["Ace Guard", "Di Guard"],
      ["Bo Forward", "Ed Forward"],
      ["Cy Center"],
    ]);
    const first = await tradeOf(offer(["Di Guard"], ["Bo Forward"]), 201);
    expect(first.counterTo).toBeNull();
    const counter = (user: Browser, toTeamId: number, give: Name[], get: Name[], id: number) =>
      user.post(`${base}/trades`, {
        toTeamId,
        give: { playerIds: give.map((name) => idOf[name]) },
        get: { playerIds: get.map((name) => idOf[name]) },
        counterTo: id,
      });

    // It answers an offer made to your own team, by the team it goes to.
    expect(
      await messageOf(await counter(cat, anaTeam, ["Cy Center"], ["Di Guard"], first.id), 404),
    ).toBe("No such trade.");
    expect(
      await messageOf(await counter(ana, benTeam, ["Ace Guard"], ["Bo Forward"], first.id), 409),
    ).toBe("A counter-offer goes to the team that made your team the offer.");
    expect(
      await messageOf(await counter(ben, catTeam, ["Bo Forward"], ["Cy Center"], first.id), 409),
    ).toBe("A counter-offer goes to the team that made your team the offer.");
    // One that cannot be made leaves the offer as it was.
    expect((await counter(ben, anaTeam, ["Cy Center"], ["Ace Guard"], first.id)).status).toBe(409);
    expect((await tradesOf(ben, base)).trades.map((trade) => trade.status)).toEqual(["proposed"]);

    at("2026-11-29T21:00:00Z");
    const second = await tradeOf(
      counter(ben, anaTeam, ["Bo Forward"], ["Ace Guard"], first.id),
      201,
    );
    expect(second).toMatchObject({ status: "proposed", counterTo: first.id });
    expect(terms(second)).toEqual(["Team Ben gives Bo Forward", "Team Ana gives Ace Guard"]);
    expect(
      (await tradesOf(ana, base)).trades.map((trade) => [trade.id, trade.status, trade.can.accept]),
    ).toEqual([
      [second.id, "proposed", true],
      [first.id, "declined", false],
    ]);
    expect(await noticesOf(db)).toContain(`Ana: trade_offer trade:${second.id}`);
    // The offer it answered is over.
    expect(
      await messageOf(await counter(ben, anaTeam, ["Ed Forward"], ["Ace Guard"], first.id), 409),
    ).toBe("This trade was declined.");

    expect((await tradeOf(ana.post(`${base}/trades/${second.id}/accept`, {}))).status).toBe(
      "completed",
    );
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Bo Forward", "Di Guard"]);
  });
});

describe("a trade deadline", () => {
  it("closes offers and acceptances after its day, Eastern", async () => {
    const { ana, ben, base, anaTeam, offer } = await made({ tradeDeadline: "2026-12-01" }, [
      ["Ace Guard", "Di Guard"],
      ["Bo Forward", "Ed Forward"],
      [],
    ]);
    expect((await ana.patch(base, { tradeDeadline: "next week" })).status).toBe(400);
    expect(await tradesOf(ben, base)).toMatchObject({ tradeDeadline: "2026-12-01", closed: null });
    const first = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    const second = await tradeOf(offer(["Di Guard"], ["Ed Forward"]), 201);

    // Tuesday, a minute before midnight Eastern.
    at("2026-12-02T04:59:00Z");
    expect((await tradeOf(ben.post(`${base}/trades/${first.id}/accept`, {}))).status).toBe(
      "completed",
    );
    at("2026-12-02T05:00:00Z");
    const late = "The league's trade deadline has passed.";
    expect(await messageOf(await ben.post(`${base}/trades/${second.id}/accept`, {}), 409)).toBe(
      late,
    );
    expect(await messageOf(await offer(["Bo Forward"], ["Ace Guard"]), 409)).toBe(late);
    expect((await tradesOf(ben, base)).closed).toBe(late);
    // An offer left open can still be put away.
    expect((await tradeOf(ben.post(`${base}/trades/${second.id}/decline`, {}))).status).toBe(
      "declined",
    );

    // Only the commissioner moves it, and taking it away opens trades again.
    expect((await ben.patch(base, { tradeDeadline: null })).status).toBe(403);
    const opened = await ana.patch(base, { tradeDeadline: null });
    expect(await opened.json()).toMatchObject({ tradeDeadline: null });
    expect((await tradesOf(ben, base)).closed).toBeNull();
    expect((await offer(["Bo Forward"], ["Ace Guard"])).status).toBe(201);
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Bo Forward", "Di Guard"]);
  });

  it("lets a trade agreed on before it through its review", async () => {
    const { ana, ben, base, anaTeam, offer } = await made(
      { tradeDeadline: "2026-11-29", tradeReview: "league", tradeReviewHours: 24 },
      [["Ace Guard"], ["Bo Forward"], [], []],
    );
    const trade = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    expect((await tradeOf(ben.post(`${base}/trades/${trade.id}/accept`, {}))).status).toBe(
      "accepted",
    );
    at("2026-12-01T20:00:00Z");
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Bo Forward"]);
  });

  it("does not go along to the next season, and the run hour does", async () => {
    const { ana, base } = await made({ tradeDeadline: "2026-12-01", waiverHour: 21 });
    at("2027-07-10T16:00:00Z");
    const res = await ana.post(`${base}/next-season`);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ season: 2028, tradeDeadline: null, waiverHour: 21 });
  });
});

describe("a commissioner who reviews trades", () => {
  it("lets an agreed trade through, or stops it", async () => {
    const { ana, ben, cat, league, base, anaTeam, benTeam, catTeam, offer } = await made(
      { tradeReview: "commissioner" },
      [["Ace Guard", "Di Guard"], ["Bo Forward"], ["Cy Center"]],
    );
    expect(league).toMatchObject({ tradeReview: "commissioner", tradeReviewHours: 24 });
    const first = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    const waiting = await tradeOf(ben.post(`${base}/trades/${first.id}/accept`, {}));
    expect(waiting).toMatchObject({
      status: "accepted",
      review: "commissioner",
      reviewEndsAt: null,
      closedAt: null,
      vetoes: null,
      can: { decide: false, veto: false },
    });
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Ace Guard", "Di Guard"]);
    // The whole league sees it, and only the commissioner decides.
    const forCat = (await tradesOf(cat, base)).trades;
    expect(forCat.map((trade) => [trade.status, trade.can.decide])).toEqual([["accepted", false]]);
    expect((await tradesOf(ana, base)).trades[0]?.can.decide).toBe(true);
    expect(await messageOf(await ben.post(`${base}/trades/${first.id}/approve`), 403)).toBe(
      "Only the commissioner can do that.",
    );
    expect(
      await messageOf(await cat.put(`${base}/trades/${first.id}/veto`, { veto: true }), 409),
    ).toBe("This trade is not up for a vote.");

    // What is promised cannot go anywhere else in the meantime.
    expect(
      await messageOf(
        await ana.delete(`${base}/teams/${anaTeam}/players/${idOf["Ace Guard"]}`),
        409,
      ),
    ).toBe("That player is in a trade that is agreed and has not gone through yet.");
    const other = await tradeOf(
      ana.post(`${base}/trades`, {
        toTeamId: catTeam,
        give: { playerIds: [idOf["Ace Guard"]] },
        get: { playerIds: [idOf["Cy Center"]] },
      }),
      201,
    );
    expect(await messageOf(await cat.post(`${base}/trades/${other.id}/accept`, {}), 409)).toBe(
      "Ace Guard is in another trade that is agreed and has not gone through yet.",
    );

    at("2026-11-30T09:00:00Z");
    expect(await tradeOf(ana.post(`${base}/trades/${first.id}/approve`))).toMatchObject({
      status: "completed",
      closedAt: "2026-11-30T09:00:00.000Z",
    });
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard"]);
    expect(await messageOf(await ana.post(`${base}/trades/${first.id}/reject`), 409)).toBe(
      "This trade has already gone through.",
    );
    // The offer to Cat had Ace in it too.
    expect((await tradesOf(cat, base)).trades.find((trade) => trade.id === other.id)).toMatchObject(
      { status: "void" },
    );

    const second = await tradeOf(offer(["Di Guard"], ["Ace Guard"]), 201);
    expect(await messageOf(await ana.post(`${base}/trades/${second.id}/reject`), 409)).toBe(
      "This trade is not waiting for the commissioner.",
    );
    await tradeOf(ben.post(`${base}/trades/${second.id}/accept`, {}));
    expect(await tradeOf(ana.post(`${base}/trades/${second.id}/reject`))).toMatchObject({
      status: "rejected",
    });
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard"]);
    // Cat sees those two, and her own offer that came to nothing.
    expect((await tradesOf(cat, base)).trades.map((trade) => trade.status)).toEqual([
      "rejected",
      "void",
      "completed",
    ]);
    expect((await tradesOf(ben, base)).trades.map((trade) => trade.status)).toEqual([
      "rejected",
      "completed",
    ]);
  });

  it("finds a trade void that can no longer be carried out", async () => {
    const { ana, ben, base, benTeam, offer } = await made({ tradeReview: "commissioner" }, [
      ["Ace Guard", "Di Guard"],
      ["Bo Forward", "Ed Forward"],
      [],
    ]);
    const trade = await tradeOf(offer(["Ace Guard", "Di Guard"], ["Bo Forward"]), 201);
    await tradeOf(ben.post(`${base}/trades/${trade.id}/accept`, {}));
    // Ben fills the spot the trade needed.
    expect(
      (await ben.post(`${base}/teams/${benTeam}/players`, { playerId: idOf["Cy Center"] })).status,
    ).toBe(201);
    expect(await tradeOf(ana.post(`${base}/trades/${trade.id}/approve`))).toMatchObject({
      status: "void",
      reason: "Team Ben would have 4 players and the league allows 3. It has to drop 1 more.",
    });
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Bo Forward", "Cy Center", "Ed Forward"]);
  });
});

describe("a league that votes on trades", () => {
  const five: Name[][] = [["Ace Guard"], ["Bo Forward"], [], [], []];

  it("stops a trade when enough of the other teams are against it", async () => {
    const { ana, ben, cat, dee, base, anaTeam, offer } = await made(
      { tradeReview: "league" },
      five,
    );
    const trade = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    const waiting = await tradeOf(ben.post(`${base}/trades/${trade.id}/accept`, {}));
    expect(waiting).toMatchObject({
      status: "accepted",
      review: "league",
      reviewEndsAt: "2026-11-30T20:00:00.000Z",
      vetoes: { count: 0, needed: 2, mine: false },
      can: { veto: false, decide: false },
    });
    expect(
      await messageOf(await ben.put(`${base}/trades/${trade.id}/veto`, { veto: true }), 403),
    ).toBe("The teams in a trade do not vote on it.");
    expect(await messageOf(await ana.post(`${base}/trades/${trade.id}/approve`), 409)).toBe(
      "This trade is not waiting for the commissioner.",
    );

    expect((await tradesOf(cat, base)).trades[0]?.can.veto).toBe(true);
    const one = await tradeOf(cat.put(`${base}/trades/${trade.id}/veto`, { veto: true }));
    expect(one).toMatchObject({ status: "accepted", vetoes: { count: 1, needed: 2, mine: true } });
    // Voting twice is still one vote, and a vote can be taken back.
    await tradeOf(cat.put(`${base}/trades/${trade.id}/veto`, { veto: true }));
    expect((await tradesOf(dee, base)).trades[0]?.vetoes).toEqual({
      count: 1,
      needed: 2,
      mine: false,
    });
    expect(
      (await tradeOf(cat.put(`${base}/trades/${trade.id}/veto`, { veto: false }))).vetoes?.count,
    ).toBe(0);

    await tradeOf(cat.put(`${base}/trades/${trade.id}/veto`, { veto: true }));
    at("2026-11-30T08:00:00Z");
    expect(await tradeOf(dee.put(`${base}/trades/${trade.id}/veto`, { veto: true }))).toMatchObject(
      {
        status: "vetoed",
        closedAt: "2026-11-30T08:00:00.000Z",
        vetoes: { count: 2, needed: 2, mine: true },
        can: { veto: false },
      },
    );
    at("2026-12-02T08:00:00Z");
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Ace Guard"]);
    expect(
      await messageOf(await cat.put(`${base}/trades/${trade.id}/veto`, { veto: false }), 409),
    ).toBe("The league voted this trade down.");
  });

  it("carries a trade out when its time is up, as of then", async () => {
    const { ana, ben, cat, base, anaTeam, benTeam, offer } = await made(
      { tradeReview: "league", tradeReviewHours: 48 },
      five,
    );
    const trade = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    await tradeOf(ben.post(`${base}/trades/${trade.id}/accept`, {}));
    await tradeOf(cat.put(`${base}/trades/${trade.id}/veto`, { veto: true }));

    at("2026-12-01T19:59:00Z");
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Ace Guard"]);
    // Nothing ran at the moment itself; the next request does it. A week
    // closed in between, at noon on Monday the 7th.
    at("2026-12-08T10:00:00Z");
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Bo Forward"]);
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard"]);
    const [done] = (await tradesOf(cat, base)).trades;
    expect(done).toMatchObject({
      status: "completed",
      closedAt: "2026-12-01T20:00:00.000Z",
      vetoes: { count: 1, needed: 2, mine: true },
    });
    const moves = (await (await ana.get(`${base}/moves`)).json()) as { moves: RosterMove[] };
    expect(moves.moves.slice(0, 2).map((move) => [move.kind, move.at])).toEqual([
      ["trade", "2026-12-01T20:00:00.000Z"],
      ["trade", "2026-12-01T20:00:00.000Z"],
    ]);
    expect(
      await messageOf(await cat.put(`${base}/trades/${trade.id}/veto`, { veto: true }), 409),
    ).toBe("This trade has already gone through.");
  });

  it("keeps the review a trade was accepted under when the setting changes", async () => {
    const { ana, ben, cat, base, league, anaTeam, catTeam, offer } = await made(
      { tradeReview: "league" },
      five,
    );
    const trade = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    await tradeOf(ben.post(`${base}/trades/${trade.id}/accept`, {}));
    expect((await ben.patch(base, { tradeReview: "none" })).status).toBe(403);
    expect((await ana.patch(base, { tradeReviewHours: 0 })).status).toBe(400);
    expect((await ana.patch(base, { tradeReviewHours: 169 })).status).toBe(400);
    const changed = (await (
      await ana.patch(base, { tradeReview: "none", tradeReviewHours: 12 })
    ).json()) as League;
    expect(changed).toMatchObject({ id: league.id, tradeReview: "none", tradeReviewHours: 12 });
    expect((await tradesOf(ana, base)).trades[0]).toMatchObject({
      status: "accepted",
      review: "league",
      reviewEndsAt: "2026-11-30T20:00:00.000Z",
    });
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Ace Guard"]);

    // The next one goes through at once.
    const next = await tradeOf(
      ana.post(`${base}/trades`, {
        toTeamId: catTeam,
        give: { picks: [{ season: 2028, round: 1, originalTeamId: anaTeam }] },
        get: { picks: [{ season: 2028, round: 2, originalTeamId: catTeam }] },
      }),
      201,
    );
    expect(await tradeOf(cat.post(`${base}/trades/${next.id}/accept`, {}))).toMatchObject({
      status: "completed",
      review: "none",
    });
  });

  it("has nobody to ask in a league of two", async () => {
    const { ana, ben, base, benTeam, offer } = await made({ tradeReview: "league" }, [
      ["Ace Guard"],
      ["Bo Forward"],
    ]);
    const trade = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    expect(await tradeOf(ben.post(`${base}/trades/${trade.id}/accept`, {}))).toMatchObject({
      status: "completed",
      review: "none",
    });
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard"]);
  });
});

describe("trading draft picks", () => {
  const pick = (season: number, round: number, originalTeamId: number) => ({
    season,
    round,
    originalTeamId,
  });
  /** "2028 round 1: Team Ana's is Team Ben's" for every pick that has changed hands. */
  const traded = (seasons: LeaguePicks["seasons"]) =>
    seasons.flatMap((season) =>
      season.picks
        .filter((one) => one.owner.id !== one.originalTeam.id)
        .map(
          (one) =>
            `${season.season} round ${one.round}: ${one.originalTeam.name}'s is ${one.owner.name}'s`,
        ),
    );

  it("changes who owns a pick of this season's draft and the next", async () => {
    const { ana, ben, cat, base, anaTeam, benTeam, catTeam } = await made({}, [
      ["Ace Guard"],
      [],
      [],
    ]);
    const before = await picksOf(cat, base);
    expect(before.map((season) => [season.season, season.rounds, season.picks.length])).toEqual([
      [2027, 3, 9],
      [2028, 3, 9],
    ]);
    expect(traded(before)).toEqual([]);

    // A player for a pick, and a pick for a pick.
    const first = await tradeOf(
      ana.post(`${base}/trades`, {
        toTeamId: benTeam,
        give: { playerIds: [idOf["Ace Guard"]], picks: [pick(2028, 3, anaTeam)] },
        get: { picks: [pick(2027, 1, benTeam), pick(2028, 1, benTeam)] },
      }),
      201,
    );
    expect(terms(first)).toEqual([
      "Team Ana gives Ace Guard, 2028 round 3 (Team Ana)",
      "Team Ben gives 2027 round 1 (Team Ben), 2028 round 1 (Team Ben)",
    ]);
    expect((await tradeOf(ben.post(`${base}/trades/${first.id}/accept`, {}))).status).toBe(
      "completed",
    );
    expect(traded(await picksOf(cat, base))).toEqual([
      "2027 round 1: Team Ben's is Team Ana's",
      "2028 round 1: Team Ben's is Team Ana's",
      "2028 round 3: Team Ana's is Team Ben's",
    ]);
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard"]);

    // A pick is traded by whoever has it now, under the name of the team it started with.
    expect(
      await messageOf(
        await ben.post(`${base}/trades`, {
          toTeamId: catTeam,
          give: { picks: [pick(2028, 1, benTeam)] },
          get: { picks: [pick(2028, 2, catTeam)] },
        }),
        409,
      ),
    ).toBe("Team Ben does not have the 2027-28 round 1 pick.");
    expect(
      await messageOf(
        await ana.post(`${base}/trades`, {
          toTeamId: catTeam,
          give: { picks: [pick(2028, 4, anaTeam)] },
          get: { picks: [pick(2028, 2, catTeam)] },
        }),
        409,
      ),
    ).toBe("The 2027-28 draft has no round 4.");
    const on = await tradeOf(
      ana.post(`${base}/trades`, {
        toTeamId: catTeam,
        give: { picks: [pick(2028, 1, benTeam)] },
        get: { picks: [pick(2028, 2, catTeam)] },
      }),
      201,
    );
    await tradeOf(cat.post(`${base}/trades/${on.id}/accept`, {}));
    // And a pick that goes home is its own team's again.
    const home = await tradeOf(
      ana.post(`${base}/trades`, {
        toTeamId: benTeam,
        give: { picks: [pick(2027, 1, benTeam)] },
        get: { picks: [pick(2028, 3, anaTeam)] },
      }),
      201,
    );
    await tradeOf(ben.post(`${base}/trades/${home.id}/accept`, {}));
    expect(traded(await picksOf(ana, base))).toEqual([
      "2028 round 1: Team Ben's is Team Cat's",
      "2028 round 2: Team Cat's is Team Ana's",
    ]);
  });

  it("has the team that owns a pick make it in the draft", async () => {
    const { ana, ben, cat, base, teamIds, anaTeam, benTeam, catTeam } = await made();
    // Ana's first-round pick for Ben's third.
    const swap = await tradeOf(
      ana.post(`${base}/trades`, {
        toTeamId: benTeam,
        give: { picks: [pick(2027, 1, anaTeam)] },
        get: { picks: [pick(2027, 3, benTeam)] },
      }),
      201,
    );
    await tradeOf(ben.post(`${base}/trades/${swap.id}/accept`, {}));

    await draftOf(ana.put(`${base}/draft`, { order: "linear" }));
    const setup = await draftOf(ana.put(`${base}/draft/order`, { teamIds }));
    const slot = (turn: Draft["upcoming"][number]) =>
      `${turn.pick} ${turn.team.name}${turn.from ? ` (from ${turn.from.name})` : ""}`;
    expect(setup.upcoming.map(slot)).toEqual([
      "1 Team Ben (from Team Ana)",
      "2 Team Ben",
      "3 Team Cat",
      "4 Team Ana",
      "5 Team Ben",
      "6 Team Cat",
      "7 Team Ana",
      "8 Team Ana (from Team Ben)",
      "9 Team Cat",
    ]);
    // Ben has room for three players: his own third pick would be a fourth,
    // but that one is Ana's now.
    expect(setup.totalPicks).toBe(9);
    // While the draft is being set up its picks can still be traded.
    expect((await picksOf(ana, base)).map((season) => season.season)).toEqual([2027, 2028]);
    const pending = await tradeOf(
      cat.post(`${base}/trades`, {
        toTeamId: anaTeam,
        give: { picks: [pick(2027, 2, catTeam)] },
        get: { picks: [pick(2027, 2, anaTeam)] },
      }),
      201,
    );

    const started = await draftOf(ana.post(`${base}/draft/start`));
    expect(started.onTheClock).toMatchObject({
      pick: 1,
      team: { id: benTeam },
      from: { id: anaTeam },
    });
    // The draft has its picks to itself from here on.
    expect(
      (await tradesOf(cat, base)).trades.find((trade) => trade.id === pending.id),
    ).toMatchObject({ status: "void", reason: "The league's draft started." });
    expect((await tradesOf(cat, base)).closed).toBe(
      "Trades are closed while the league's draft is under way.",
    );
    expect(
      await messageOf(
        await cat.post(`${base}/trades`, {
          toTeamId: anaTeam,
          give: { picks: [pick(2028, 2, catTeam)] },
          get: { picks: [pick(2028, 2, anaTeam)] },
        }),
        409,
      ),
    ).toBe("Trades are closed while the league's draft is under way.");
    expect((await picksOf(ana, base)).map((season) => season.season)).toEqual([2028]);

    const take = (user: Browser, number: number, name: Name) =>
      user.post(`${base}/draft/picks`, { playerId: idOf[name], pick: number });
    expect(await messageOf(await take(cat, 1, "Ace Guard"), 403)).toBe("It is Team Ben's pick.");
    await draftOf(take(ben, 1, "Ace Guard"));
    await draftOf(take(ben, 2, "Bo Forward"));
    await draftOf(take(cat, 3, "Cy Center"));
    await draftOf(take(ana, 4, "Di Guard"));
    await draftOf(take(ben, 5, "Ed Forward"));
    await draftOf(take(cat, 6, "Flo Center"));
    await draftOf(take(ana, 7, "Gus Guard"));
    const late = await draftOf(take(ana, 8, "Hal Forward"));
    expect(late.onTheClock).toMatchObject({ pick: 9, team: { id: catTeam }, from: null });
    const done = await draftOf(take(cat, 9, "Ike Guard"));
    expect(done.status).toBe("done");
    expect(done.picks.map((one) => `${slot(one)}: ${one.player.name}`)).toEqual([
      "1 Team Ben (from Team Ana): Ace Guard",
      "2 Team Ben: Bo Forward",
      "3 Team Cat: Cy Center",
      "4 Team Ana: Di Guard",
      "5 Team Ben: Ed Forward",
      "6 Team Cat: Flo Center",
      "7 Team Ana: Gus Guard",
      "8 Team Ana (from Team Ben): Hal Forward",
      "9 Team Cat: Ike Guard",
    ]);
    expect(await rosterOf(ana, base, benTeam)).toEqual(["Ace Guard", "Bo Forward", "Ed Forward"]);
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Di Guard", "Gus Guard", "Hal Forward"]);
    // After the draft, players can be traded and only next season's picks.
    expect((await tradesOf(cat, base)).closed).toBeNull();
    expect((await picksOf(ana, base)).map((season) => season.season)).toEqual([2028]);
  });

  it("still moves players while a draft is being set up, without their keeper mark", async () => {
    const { ana, ben, base, anaTeam, benTeam, offer } = await made({ keepers: 1 }, [
      ["Ace Guard", "Di Guard"],
      ["Bo Forward"],
      [],
    ]);
    expect(
      (await ana.put(`${base}/teams/${anaTeam}/keepers`, { playerIds: [idOf["Ace Guard"]] }))
        .status,
    ).toBe(200);
    await draftOf(ana.put(`${base}/draft`, {}));
    const trade = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    expect((await tradeOf(ben.post(`${base}/trades/${trade.id}/accept`, {}))).status).toBe(
      "completed",
    );
    const roster = (await (await ben.get(`${base}/teams/${benTeam}`)).json()) as TeamRoster;
    expect(roster.players.map((player) => [player.name, player.keeper])).toEqual([
      ["Ace Guard", false],
    ]);
    // Ana marked nobody else, so she keeps her best: one of the two she has now.
    const started = await draftOf(ana.post(`${base}/draft/start`));
    expect(started.teams.map((team) => team.keepers.map((player) => player.name))).toContainEqual([
      "Bo Forward",
    ]);
  });

  it("takes picks traded for next season along when it starts", async () => {
    const { ana, ben, cat, base, league, anaTeam, benTeam, catTeam } = await made({}, [
      ["Ace Guard"],
      ["Bo Forward"],
      [],
    ]);
    const swap = await tradeOf(
      ana.post(`${base}/trades`, {
        toTeamId: benTeam,
        give: { picks: [pick(2028, 1, anaTeam), pick(2027, 2, anaTeam)] },
        get: { picks: [pick(2028, 3, benTeam)] },
      }),
      201,
    );
    await tradeOf(ben.post(`${base}/trades/${swap.id}/accept`, {}));
    const open = await tradeOf(
      cat.post(`${base}/trades`, {
        toTeamId: anaTeam,
        give: { picks: [pick(2028, 2, catTeam)] },
        get: { playerIds: [idOf["Ace Guard"]] },
      }),
      201,
    );

    at("2027-07-10T16:00:00Z");
    const res = await ana.post(`${base}/next-season`);
    expect(res.status).toBe(201);
    const next = (await res.json()) as League;
    expect(next).toMatchObject({ season: 2028, tradeReview: "none", tradeReviewHours: 24 });
    const nextBase = `/api/v1/leagues/${next.id}`;
    const seasons = await picksOf(ben, nextBase);
    expect(seasons.map((season) => season.season)).toEqual([2028, 2029]);
    // The new season's teams have ids of their own; the picks follow them.
    expect(traded(seasons)).toEqual([
      "2028 round 1: Team Ana's is Team Ben's",
      "2028 round 3: Team Ben's is Team Ana's",
    ]);
    const owners = seasons[0]?.picks.filter((one) => one.owner.id !== one.originalTeam.id);
    expect(owners?.map((one) => one.owner.id).sort()).toEqual(
      [next.teams[0]?.id, next.teams[1]?.id].sort(),
    );

    // The old season is history: what was open in it is off, and nothing new starts.
    expect((await tradesOf(cat, base)).trades.find((trade) => trade.id === open.id)).toMatchObject({
      status: "void",
      reason: "The season ended before it went through.",
      can: { withdraw: false },
    });
    expect((await tradesOf(cat, base)).closed).toBe("This season is over.");
    expect(await picksOf(cat, base)).toEqual([]);
    expect(
      await messageOf(
        await ana.post(`${base}/trades`, {
          toTeamId: benTeam,
          give: { playerIds: [idOf["Ace Guard"]] },
          get: { playerIds: [idOf["Bo Forward"]] },
        }),
        409,
      ),
    ).toBe(
      "This season is over and can no longer change. The league continues in its next season.",
    );
    expect(league.season).toBe(2027);
  });

  it("ends an offer with the pick of a team that leaves", async () => {
    const { ana, ben, cat, base, anaTeam, benTeam, catTeam } = await made();
    const first = await tradeOf(
      cat.post(`${base}/trades`, {
        toTeamId: anaTeam,
        give: { picks: [pick(2028, 1, catTeam)] },
        get: { picks: [pick(2028, 2, anaTeam)] },
      }),
      201,
    );
    await tradeOf(ana.post(`${base}/trades/${first.id}/accept`, {}));
    const offer = await tradeOf(
      ana.post(`${base}/trades`, {
        toTeamId: benTeam,
        give: { picks: [pick(2028, 1, catTeam)] },
        get: { picks: [pick(2028, 3, benTeam)] },
      }),
      201,
    );
    expect((await cat.delete(`${base}/teams/${catTeam}`)).status).toBe(204);
    expect((await tradesOf(ben, base)).trades.find((trade) => trade.id === offer.id)).toMatchObject(
      {
        status: "void",
        reason: "A team whose pick was in it has left the league.",
      },
    );
    expect(traded(await picksOf(ana, base))).toEqual([]);
  });
});

describe("word of a trade", () => {
  /** "Ana: completed" for news of a trade, "Ben: trade_offer" for an offer. */
  const short = (line: string) => {
    const [to = "", kind = ""] = line.split(" ");
    if (kind !== "trade_news") return `${to} ${kind}`;
    return `${to} ${(JSON.parse(line.slice(line.indexOf("{"))) as { what: string }).what}`;
  };

  it("goes to the owner of the team an offer is made to", async () => {
    const { ana, ben, base, offer } = await made({}, [["Ace Guard"], ["Bo Forward"], []]);
    const trade = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    expect(await noticesOf(db)).toEqual([`Ben: trade_offer trade:${trade.id}`]);
    // Saying no is news for the team that asked, and taking an offer back for nobody.
    await tradeOf(ben.post(`${base}/trades/${trade.id}/decline`));
    expect((await noticesOf(db)).map(short)).toEqual(["Ben: trade_offer", "Ana: declined"]);
    const second = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    await tradeOf(ana.delete(`${base}/trades/${second.id}`));
    expect(await noticesOf(db)).toHaveLength(3);
  });

  it("tells the team that asked when a trade goes through at once", async () => {
    const { ben, base, offer } = await made({}, [["Ace Guard"], ["Bo Forward"], []]);
    const trade = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    await tradeOf(ben.post(`${base}/trades/${trade.id}/accept`, {}));
    expect((await noticesOf(db)).map(short)).toEqual(["Ben: trade_offer", "Ana: completed"]);
  });

  it("tells both teams how a review ended, and the one that asked that it began", async () => {
    const { ana, ben, base, offer } = await made({ tradeReview: "commissioner" }, [
      ["Ace Guard", "Di Guard"],
      ["Bo Forward", "Ed Forward"],
      [],
    ]);
    const first = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    await tradeOf(ben.post(`${base}/trades/${first.id}/accept`, {}));
    await tradeOf(ana.post(`${base}/trades/${first.id}/reject`));
    const second = await tradeOf(offer(["Di Guard"], ["Ed Forward"]), 201);
    await tradeOf(ben.post(`${base}/trades/${second.id}/accept`, {}));
    await tradeOf(ana.post(`${base}/trades/${second.id}/approve`));
    expect((await noticesOf(db)).map(short)).toEqual([
      "Ben: trade_offer",
      "Ana: accepted",
      "Ana: rejected",
      "Ben: rejected",
      "Ben: trade_offer",
      "Ana: accepted",
      "Ana: completed",
      "Ben: completed",
    ]);
  });

  it("says nothing more of an offer that is answered with another", async () => {
    const { ben, base, anaTeam, offer } = await made({}, [["Ace Guard"], ["Bo Forward"], []]);
    const trade = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    const counter = await ben.post(`${base}/trades`, {
      toTeamId: anaTeam,
      give: { playerIds: [idOf["Bo Forward"]] },
      get: { playerIds: [idOf["Ace Guard"]] },
      counterTo: trade.id,
    });
    expect(counter.status).toBe(201);
    expect((await noticesOf(db)).map(short)).toEqual(["Ben: trade_offer", "Ana: trade_offer"]);
  });

  it("a trade the league let through is carried out with nobody there", async () => {
    const { ana, ben, base, anaTeam, offer } = await made({ tradeReview: "league" }, [
      ["Ace Guard"],
      ["Bo Forward"],
      [],
      [],
      [],
    ]);
    const trade = await tradeOf(offer(["Ace Guard"], ["Bo Forward"]), 201);
    await tradeOf(ben.post(`${base}/trades/${trade.id}/accept`, {}));
    expect(await settleDueLeagues(db, now())).toBe(0);

    at("2026-11-30T20:00:00Z");
    expect(await settleDueLeagues(db, now())).toBe(1);
    const [row] = await db.execute(sql`select status from trades where id = ${trade.id}`);
    expect(row?.status).toBe("completed");
    expect(await rosterOf(ana, base, anaTeam)).toEqual(["Bo Forward"]);
  });
});
