// Live updates: the real app and Postgres. What each kind of change tells
// whom, heard on the same channel the server listens on, and the stream a
// page holds open.
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import type { League, Trade } from "./contract.ts";
import { createDb } from "./db/client.ts";
import { players, teams } from "./db/schema.ts";
import { loadEnv } from "./env.ts";
import { createDraftService } from "./leagues/draft.ts";
import { createFeedService } from "./leagues/feed.ts";
import { createLineupService } from "./leagues/lineups.ts";
import { createMatchupService } from "./leagues/matchups.ts";
import { createRosterService } from "./leagues/rosters.ts";
import { createLeagueService } from "./leagues/service.ts";
import { createTradeService } from "./leagues/trades.ts";
import { createWaiverService } from "./leagues/waivers.ts";
import { createHub, createLiveService, feedHub, LIVE_CHANNEL } from "./live/index.ts";
import { leagueChanged, parseSignal, type Signal } from "./live/signal.ts";
import { createEmailSettingsService } from "./notices/settings.ts";
import { MIGRATIONS_DIR } from "./paths.ts";
import { reading, TEST_ORIGIN, testBrowser } from "./testing.ts";
import { createTokenService } from "./tokens.ts";

const database = createDb(loadEnv().DATABASE_URL);
const { db } = database;

const START = "2026-11-29T20:00:00Z";
let clock = new Date(START);
const now = () => clock;
const later = (seconds: number) => {
  clock = new Date(clock.getTime() + seconds * 1000);
};

const hub = createHub();
/** Every NOTIFY payload heard since the last look. */
const heard: string[] = [];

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
  live: createLiveService(db, hub),
});

const POOL = [
  "Ace Guard",
  "Bo Forward",
  "Cy Center",
  "Di Guard",
  "Ed Forward",
  "Flo Center",
] as const;
type Name = (typeof POOL)[number];
let idOf: Record<Name, number>;

beforeAll(async () => {
  await database.migrate(MIGRATIONS_DIR);
  await database.listen(LIVE_CHANNEL, (payload) => {
    heard.push(payload);
    hub.receive(payload);
  });
});
afterAll(async () => {
  hub.close();
  await database.close();
});
beforeEach(async () => {
  clock = new Date(START);
  await db.execute(sql`truncate users, leagues, teams, players, games restart identity cascade`);
  const [bos] = await db
    .insert(teams)
    .values({ abbreviation: "BOS", location: "Boston", name: "Celtics" })
    .returning({ id: teams.id });
  const people = await db
    .insert(players)
    .values(POOL.map((fullName) => ({ fullName, position: "G", teamId: bos?.id ?? 0 })))
    .returning({ id: players.id, name: players.fullName });
  idOf = Object.fromEntries(people.map((row) => [row.name, row.id])) as Record<Name, number>;
});

let marks = 0;
/**
 * The signals sent since the last call. Postgres delivers them in the order
 * they were committed, so once a marker sent now has arrived, so has
 * everything before it.
 */
async function signals(): Promise<Signal[]> {
  const mark = `mark-${++marks}`;
  await db.execute(sql`select pg_notify(${LIVE_CHANNEL}, ${mark})`);
  await expect.poll(() => heard.includes(mark)).toBe(true);
  return heard
    .splice(0, heard.indexOf(mark) + 1)
    .map(parseSignal)
    .filter((signal) => signal !== null);
}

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

/** A league of Ana (the commissioner), Ben and Cat, and no signals left over from making it. */
async function made(settings: Record<string, unknown> = {}) {
  const users: Browser[] = [];
  let league: League | undefined;
  for (const [index, name] of ["Ana", "Ben", "Cat"].entries()) {
    const user = await signedUp(name);
    users.push(user);
    const res =
      index === 0
        ? await user.post("/api/v1/leagues", {
            name: "Friday Night Hoops",
            teamName: "Team Ana",
            rosterSize: 3,
            lineupSlots: { G: 1, F: 1, C: 1, UTIL: 0 },
            waivers: "none",
            ...settings,
          })
        : await user.post(`/api/v1/invites/${league?.inviteCode}/join`, {
            teamName: `Team ${name}`,
          });
    expect(res.status, await res.clone().text()).toBe(201);
    league = (await res.json()) as League;
  }
  if (!league) throw new Error("no league");
  const [ana, ben, cat] = users as [Browser, Browser, Browser];
  const [anaTeam, benTeam, catTeam] = league.teams.map((team) => team.id) as [
    number,
    number,
    number,
  ];
  await signals();
  const base = `/api/v1/leagues/${league.id}`;
  const add = (user: Browser, teamId: number, name: Name) =>
    user.post(`${base}/teams/${teamId}/players`, { playerId: idOf[name] });
  return { ana, ben, cat, id: league.id, league, base, anaTeam, benTeam, catTeam, add };
}

const ok = async (res: Response | Promise<Response>, status = 200) => {
  const answer = await res;
  expect(answer.status, await answer.clone().text()).toBe(status);
  return answer;
};

describe("what a change tells", () => {
  it("tells the league when it is done, and tells nobody when it is refused or only read", async () => {
    const { ana, ben, base, id, anaTeam, benTeam, add } = await made();

    await ok(add(ana, anaTeam, "Ace Guard"), 201);
    expect(await signals()).toEqual([{ league: id }]);

    // Someone else has him: refused, so the transaction and its signal are gone.
    await ok(add(ben, benTeam, "Ace Guard"), 409);
    expect(await signals()).toEqual([]);

    for (const path of ["", "/feed", "/players", "/draft", "/trades", "/waivers"]) {
      await ok(ben.get(`${base}${path}`));
    }
    await ok(ben.get(`${base}/teams/${anaTeam}`));
    expect(await signals()).toEqual([]);
  });

  it("tells the league that someone has joined", async () => {
    const { league, id } = await made();
    const dee = await signedUp("Dee");

    await ok(dee.post(`/api/v1/invites/${league.inviteCode}/join`, { teamName: "Team Dee" }), 201);

    expect(await signals()).toEqual([{ league: id }]);
  });

  it("says that only the feed changed when a member writes or reacts in it", async () => {
    const { ben, cat, base, id } = await made();
    const feed = { league: id, feed: true };

    const post = (await (
      await ok(ben.post(`${base}/feed/posts`, { body: "Hello" }), 201)
    ).json()) as {
      id: number;
    };
    expect(await signals()).toEqual([feed]);

    await ok(cat.post(`${base}/feed/items/${post.id}/comments`, { body: "Hi" }), 201);
    expect(await signals()).toEqual([feed]);
    await ok(
      cat.put(`${base}/feed/items/${post.id}/reactions/${encodeURIComponent("🔥")}`, undefined),
    );
    expect(await signals()).toEqual([feed]);
    await ok(cat.delete(`${base}/feed/items/${post.id}/reactions/${encodeURIComponent("🔥")}`));
    expect(await signals()).toEqual([feed]);

    await ok(cat.post(`${base}/feed/items/${post.id + 100}/comments`, { body: "Hi" }), 404);
    expect(await signals()).toEqual([]);

    await ok(ben.delete(`${base}/feed/items/${post.id}`), 204);
    expect(await signals()).toEqual([feed]);
  });

  it("keeps an offer between its two teams until both have agreed", async () => {
    const { ana, ben, base, id, anaTeam, benTeam, add } = await made({ tradeReview: "none" });
    await ok(add(ana, anaTeam, "Ace Guard"), 201);
    await ok(add(ben, benTeam, "Bo Forward"), 201);
    await signals();
    const offer = async () => {
      const res = await ok(
        ana.post(`${base}/trades`, {
          toTeamId: benTeam,
          give: { playerIds: [idOf["Ace Guard"]] },
          get: { playerIds: [idOf["Bo Forward"]] },
        }),
        201,
      );
      return (await res.json()) as Trade;
    };
    const theTwo = { league: id, teams: [anaTeam, benTeam] };

    const first = await offer();
    expect(await signals()).toEqual([theTwo]);
    await ok(ben.post(`${base}/trades/${first.id}/decline`));
    expect(await signals()).toEqual([theTwo]);

    const second = await offer();
    await ok(ana.delete(`${base}/trades/${second.id}`));
    expect(await signals()).toEqual([theTwo, theTwo]);

    const third = await offer();
    await signals();
    await ok(ben.post(`${base}/trades/${third.id}/accept`, {}));
    expect(await signals()).toEqual([{ league: id }]);
  });

  it("keeps a waiver claim to the team that made it", async () => {
    const { ben, base, id, benTeam } = await made({ waivers: "faab", freeAgents: "claims" });

    const claimed = await ok(
      ben.post(`${base}/waivers/claims`, { playerId: idOf["Ace Guard"], bid: 5 }),
      201,
    );
    expect(await signals()).toEqual([{ league: id, teams: [benTeam] }]);

    const { claims } = (await claimed.json()) as { claims: { id: number }[] };
    await ok(ben.delete(`${base}/waivers/claims/${claims[0]?.id}`));
    expect(await signals()).toEqual([{ league: id, teams: [benTeam] }]);
  });

  it("keeps a draft queue to its team, and tells the league of what was due on the way", async () => {
    const { ana, ben, base, id, league, benTeam } = await made();
    const teamIds = league.teams.map((team) => team.id);
    await ok(ana.put(`${base}/draft`, { rounds: 2, pickSeconds: 30 }));
    await ok(ana.put(`${base}/draft/order`, { teamIds }));
    await ok(ana.post(`${base}/draft/start`));
    expect(await signals()).toEqual([{ league: id }, { league: id }, { league: id }]);
    const queue = (names: Name[]) =>
      ben.put(`${base}/teams/${benTeam}/draft/queue`, {
        playerIds: names.map((name) => idOf[name]),
      });
    const onlyBen = { league: id, teams: [benTeam] };

    await ok(queue(["Bo Forward"]));
    expect(await signals()).toEqual([onlyBen]);

    // Ana's time runs out. Whatever touches the league next makes her pick,
    // and that is everyone's business even when the thing itself is not.
    later(31);
    await ok(queue(["Cy Center", "Bo Forward"]));
    const told = await signals();
    expect(told).toHaveLength(2);
    expect(told).toEqual(expect.arrayContaining([onlyBen, { league: id }]));
  });

  it("tells the league when reading it found something due, once", async () => {
    const { ana, cat, base, id, league } = await made();
    await ok(ana.put(`${base}/draft`, { rounds: 2, pickSeconds: 30 }));
    await ok(ana.put(`${base}/draft/order`, { teamIds: league.teams.map((team) => team.id) }));
    await ok(ana.post(`${base}/draft/start`));
    await signals();

    later(31);
    await ok(cat.get(`${base}/draft`));
    expect(await signals()).toEqual([{ league: id }]);

    await ok(cat.get(`${base}/draft`));
    expect(await signals()).toEqual([]);
  });
});

describe("feeding a hub from the database", () => {
  it("finds that signals arrive, and passes them on", async () => {
    const other = createDb(loadEnv().DATABASE_URL);
    const mine = createHub();
    const told: string[] = [];
    try {
      expect(await feedHub(other, mine)).toBe(true);
      mine.add({
        userId: "u",
        leagueId: 5,
        teamId: 1,
        tell: (what) => told.push(what),
        end: () => {},
      });

      // Sent on another connection, as another server on the same database would.
      await leagueChanged(db, 5);

      await expect.poll(() => told).toEqual(["league"]);
    } finally {
      mine.close();
      await other.close();
    }
  });

  it("says so when nothing comes back", async () => {
    const deaf = { db, listen: async () => {} };
    expect(await feedHub(deaf, createHub(), 50)).toBe(false);
  });
});

describe("the stream", () => {
  const watching = async (user: Browser, base: string) => {
    // Not through `ok`, which reads a response to its end.
    const res = await user.get(`${base}/events`);
    expect(res.status).toBe(200);
    const stream = reading(res);
    expect(await stream.next()).toEqual(["ready", "{}"]);
    return stream;
  };
  const LEAGUE = ["change", '{"what":"league"}'];
  const FEED = ["change", '{"what":"feed"}'];

  it("tells a member's page of changes others make, as they are made", async () => {
    const { ana, ben, cat, base, anaTeam, add } = await made();
    const stream = await watching(ben, base);

    await ok(add(ana, anaTeam, "Ace Guard"), 201);
    expect(await stream.next()).toEqual(LEAGUE);

    await ok(cat.post(`${base}/feed/posts`, { body: "Hello" }), 201);
    expect(await stream.next()).toEqual(FEED);
    await stream.close();
  });

  it("does not tell a page of what its team may not know", async () => {
    const { ana, ben, cat, base, anaTeam, benTeam, add } = await made();
    await ok(add(ana, anaTeam, "Ace Guard"), 201);
    await ok(add(ben, benTeam, "Bo Forward"), 201);
    const bens = await watching(ben, base);
    const cats = await watching(cat, base);

    await ok(
      ana.post(`${base}/trades`, {
        toTeamId: benTeam,
        give: { playerIds: [idOf["Ace Guard"]] },
        get: { playerIds: [idOf["Bo Forward"]] },
      }),
      201,
    );
    await ok(ana.post(`${base}/feed/posts`, { body: "Anyone trading?" }), 201);

    // Ben hears of the offer and then of the post; Cat only of the post.
    expect(await bens.next()).toEqual(LEAGUE);
    expect(await bens.next()).toEqual(FEED);
    expect(await cats.next()).toEqual(FEED);
    await bens.close();
    await cats.close();
  });

  it("is only for the league's members", async () => {
    const { base } = await made();
    const dee = await signedUp("Dee");

    await ok(dee.get(`${base}/events`), 404);
    await ok(testBrowser(app).get(`${base}/events`), 401);
    expect(hub.size).toBe(0);
  });
});
