// The league's feed: the real app and Postgres, a small made-up NBA, and a
// clock the tests move by hand.
import type { StatLine } from "@tmmaculate/scoring";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createAuth } from "./auth.ts";
import type {
  FeedItem,
  League,
  LeagueDraft,
  LeagueFeed,
  LeagueSchedule,
  LeagueStandings,
  NewClaim,
  Trade,
} from "./contract.ts";
import { createDb } from "./db/client.ts";
import { feedItems, games, playerGameStats, players, teams } from "./db/schema.ts";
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

/** Ten made-up players, best first: what each scores in every game he plays. */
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
  const played = await db
    .insert(games)
    .values(
      ["2026-11-24", "2026-12-01", "2026-12-08"].map((gameDay) => ({
        season: 2027,
        stage: "regular" as const,
        gameDay,
        startsAt: new Date(`${gameDay}T23:00:00Z`),
        status: "final" as const,
        homeTeamId: bos,
        awayTeamId: det,
      })),
    )
    .returning({ id: games.id });
  await db.insert(playerGameStats).values(
    played.flatMap((game) =>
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
    ),
  );
}

/** The made-up NBA's game of a day, by its id. */
async function gameOn(gameDay: string): Promise<number> {
  const [game] = await db.select({ id: games.id }).from(games).where(eq(games.gameDay, gameDay));
  if (!game) throw new Error(`no game on ${gameDay}`);
  return game.id;
}

/**
 * One more game, in which everyone scores what he always does except the
 * players named.
 */
async function playedOn(gameDay: string, except: Partial<Record<Name, number>>) {
  const [bos, det] = await db.select({ id: teams.id }).from(teams).orderBy(teams.id);
  if (!bos || !det) throw new Error("teams missing");
  const [game] = await db
    .insert(games)
    .values({
      season: 2027,
      stage: "regular",
      gameDay,
      startsAt: new Date(`${gameDay}T23:00:00Z`),
      status: "final",
      homeTeamId: bos.id,
      awayTeamId: det.id,
    })
    .returning({ id: games.id });
  if (!game) throw new Error("game missing");
  await db.insert(playerGameStats).values(
    POOL.map(([name, , points]) => ({
      gameId: game.id,
      playerId: idOf[name],
      teamId: bos.id,
      starter: true,
      didNotPlay: false,
      minutes: 30,
      stats: { points: except[name] ?? points } satisfies StatLine,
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
const feedOf = async (user: Browser, base: string, query = "") =>
  (await (await user.get(`${base}/feed${query}`)).json()) as LeagueFeed;
/** The item a request answers with, which must have worked. */
const itemOf = async (res: Response | Promise<Response>, status = 200): Promise<FeedItem> => {
  const answer = await res;
  const body = (await answer.json()) as FeedItem;
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body;
};
const tradeOf = async (res: Response | Promise<Response>, status = 200): Promise<Trade> => {
  const answer = await res;
  const body = (await answer.json()) as Trade;
  expect(answer.status, JSON.stringify(body)).toBe(status);
  return body;
};
const reactionPath = (base: string, target: string, emoji: string) =>
  `${base}/feed/${target}/reactions/${encodeURIComponent(emoji)}`;
const react = (user: Browser, base: string, target: string, emoji: string) =>
  user.put(reactionPath(base, target, emoji), undefined);
const unreact = (user: Browser, base: string, target: string, emoji: string) =>
  user.delete(reactionPath(base, target, emoji));

/** An item in a line, for comparing a whole feed at once. */
function line(item: FeedItem): string {
  switch (item.kind) {
    case "post":
      return `${item.post.author.name}: ${item.post.body}`;
    case "move": {
      const { team, kind, player, dropped, bid, byCommissioner } = item.move;
      return [
        `${team.name} ${kind} ${player.name}`,
        dropped ? ` for ${dropped.name}` : "",
        bid === null ? "" : ` $${bid}`,
        byCommissioner ? " (commissioner)" : "",
      ].join("");
    }
    case "trade":
      return `trade ${item.trade.from.team.name}/${item.trade.to.team.name}: ${item.trade.status}`;
    case "matchup": {
      const { home, away, winner, week } = item.matchup;
      return `week ${week.number}: ${home.team.name} ${home.score}, ${away.team.name} ${away.score}, ${winner}`;
    }
    case "draft_round":
      return `round ${item.draftRound.round}: ${item.draftRound.picks
        .map((pick) => `${pick.pick} ${pick.team.name} ${pick.player.name}`)
        .join(", ")}`;
    case "wrap_up": {
      const { teams: all, best, worst, bestManaged, worstManaged } = item.wrapUp;
      const name = (id: number | null) => all.find(({ team }) => team.id === id)?.team.name ?? "-";
      return `wrap-up: best ${name(best)}, worst ${name(worst)}, well managed ${name(bestManaged)}, badly ${name(worstManaged)}`;
    }
  }
}
const linesOf = async (user: Browser, base: string) => (await feedOf(user, base)).items.map(line);

const PEOPLE = ["Ana", "Ben", "Cat"] as const;

/**
 * A league of Ana (the commissioner), Ben and Cat, with no waivers unless
 * the settings say otherwise. Rosters hold three players. Each team starts
 * with the players named, which the commissioner puts there.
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
            waivers: "none",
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
  for (const [index, names] of rosters.entries()) {
    for (const name of names) {
      const added = await ana.post(`${base}/teams/${teamIds[index]}/players`, {
        playerId: idOf[name],
      });
      expect(added.status, name).toBe(201);
    }
  }
  const post = (user: Browser, body: string) => user.post(`${base}/feed/posts`, { body });
  const comment = (user: Browser, itemId: number, body: string) =>
    user.post(`${base}/feed/items/${itemId}/comments`, { body });
  return { ana, ben, cat, league, base, teamIds, anaTeam, benTeam, catTeam, post, comment };
}

/** Moves the clock on by a number of seconds. */
const later = (seconds: number) => at(new Date(clock.getTime() + seconds * 1000).toISOString());

describe("posts", () => {
  it("are a member's to write for the whole league, and theirs or the commissioner's to remove", async () => {
    const { ana, ben, cat, base, benTeam, post } = await made();

    const posted = await itemOf(post(ben, "  Who wants my bench?  "), 201);
    expect(posted).toMatchObject({
      kind: "post",
      at: START.replace("Z", ".000Z"),
      post: {
        author: { name: "Ben", team: { id: benTeam, name: "Team Ben" } },
        body: "Who wants my bench?",
        canRemove: true,
      },
      reactions: [],
      commentCount: 0,
      comments: [],
    });

    // Everyone in the league reads it. Only its writer and the commissioner may remove it.
    const forCat = await feedOf(cat, base);
    expect(forCat).toMatchObject({ canWrite: true, nextBefore: null });
    expect(forCat.items).toMatchObject([{ id: posted.id, post: { canRemove: false } }]);
    expect((await feedOf(ana, base)).items).toMatchObject([{ post: { canRemove: true } }]);

    expect((await post(ben, "   ")).status).toBe(400);
    expect((await post(ben, "x".repeat(2001))).status).toBe(400);
    expect((await post(ben, "x".repeat(2000))).status).toBe(201);

    // Someone who is not in the league sees no league at all.
    const dee = await signedUp("Dee");
    expect(await messageOf(await dee.get(`${base}/feed`), 404)).toBe("No such league.");
    expect(await messageOf(await dee.post(`${base}/feed/posts`, { body: "Hi" }), 404)).toBe(
      "No such league.",
    );

    expect(await messageOf(await cat.delete(`${base}/feed/items/${posted.id}`), 403)).toBe(
      "Only whoever wrote a post, or the commissioner, can remove it.",
    );
    expect((await ben.delete(`${base}/feed/items/${posted.id}`)).status).toBe(204);
    expect(await messageOf(await ben.get(`${base}/feed/items/${posted.id}`), 404)).toBe(
      "No such item in this league's feed.",
    );

    const hers = await itemOf(post(cat, "Trade me a center"), 201);
    expect((await ana.delete(`${base}/feed/items/${hers.id}`)).status).toBe(204);
    expect((await feedOf(ana, base)).items).toHaveLength(1);
  });
});

describe("comments", () => {
  it("go under an item: the feed shows the latest three and the item itself all of them", async () => {
    const { ana, ben, cat, base, post, comment } = await made();
    const posted = await itemOf(post(ben, "Draft grades?"), 201);

    const writers = [ana, cat, ben, ana, cat];
    for (const [index, writer] of writers.entries()) {
      later(60);
      const after = await itemOf(comment(writer, posted.id, ` Comment ${index + 1} `), 201);
      // The answer is the whole item, with every comment so far.
      expect(after.comments).toHaveLength(index + 1);
    }
    // Ben hears of what the others wrote under his post, and not of his own.
    expect((await noticesOf(db)).map((line) => line.split(" ").slice(0, 2).join(" "))).toEqual(
      Array(4).fill("Ben: comment"),
    );

    const [inFeed] = (await feedOf(cat, base)).items;
    expect(inFeed?.commentCount).toBe(5);
    expect(inFeed?.comments.map((one) => `${one.author.name}: ${one.body}`)).toEqual([
      "Ben: Comment 3",
      "Ana: Comment 4",
      "Cat: Comment 5",
    ]);
    // The post stays where it was: comments do not move an item up.
    expect(inFeed?.at).toBe(posted.at);

    const whole = await itemOf(cat.get(`${base}/feed/items/${posted.id}`));
    expect(whole.comments.map((one) => one.body)).toEqual([
      "Comment 1",
      "Comment 2",
      "Comment 3",
      "Comment 4",
      "Comment 5",
    ]);
    expect(whole.comments[0]).toMatchObject({
      author: { name: "Ana", team: { name: "Team Ana" } },
      at: "2026-11-29T20:01:00.000Z",
      reactions: [],
    });
    // Cat may remove her own two; the commissioner may remove any.
    expect(whole.comments.map((one) => one.canRemove)).toEqual([false, true, false, false, true]);

    const [first, second, third] = whole.comments.map((one) => one.id) as [number, number, number];
    expect(await messageOf(await cat.delete(`${base}/feed/comments/${third}`), 403)).toBe(
      "Only whoever wrote a comment, or the commissioner, can remove it.",
    );
    expect((await itemOf(cat.delete(`${base}/feed/comments/${second}`))).commentCount).toBe(4);
    expect((await itemOf(ana.delete(`${base}/feed/comments/${third}`))).commentCount).toBe(3);
    expect((await itemOf(ana.delete(`${base}/feed/comments/${first}`))).comments).toMatchObject([
      { body: "Comment 4" },
      { body: "Comment 5" },
    ]);
    expect(await messageOf(await ana.delete(`${base}/feed/comments/${first}`), 404)).toBe(
      "No such comment in this league's feed.",
    );

    expect((await comment(ben, posted.id, " ")).status).toBe(400);
    expect((await comment(ben, posted.id, "x".repeat(1001))).status).toBe(400);
    expect(await messageOf(await comment(ben, 9999, "Hello?"), 404)).toBe(
      "No such item in this league's feed.",
    );
  });

  it("are their writer's alone to change, as posts are, and say when they were", async () => {
    const { ana, ben, cat, base, post, comment } = await made();
    const posted = await itemOf(post(ben, "Who wants my bench?"), 201);
    expect(posted).toMatchObject({ post: { editedAt: null, canEdit: true } });
    later(60);
    const said = await itemOf(comment(cat, posted.id, "Not me"), 201);
    const commentId = said.comments[0]?.id;
    expect(said.comments).toMatchObject([{ editedAt: null, canEdit: true }]);

    // Not even the commissioner puts words in someone's mouth.
    expect(
      await messageOf(await ana.patch(`${base}/feed/items/${posted.id}`, { body: "Mine" }), 403),
    ).toBe("Only whoever wrote a post can change it.");
    expect(
      await messageOf(await ana.patch(`${base}/feed/comments/${commentId}`, { body: "Me" }), 403),
    ).toBe("Only whoever wrote a comment can change it.");
    expect((await ben.patch(`${base}/feed/items/${posted.id}`, { body: "  " })).status).toBe(400);
    expect(
      (await cat.patch(`${base}/feed/comments/${commentId}`, { body: "x".repeat(1001) })).status,
    ).toBe(400);
    expect((await cat.patch(`${base}/feed/comments/9999`, { body: "Hm" })).status).toBe(404);

    // Saying the same thing again changes nothing.
    const same = await itemOf(
      ben.patch(`${base}/feed/items/${posted.id}`, { body: "Who wants my bench?" }),
    );
    expect(same).toMatchObject({ post: { editedAt: null } });

    later(60);
    const changed = await itemOf(
      ben.patch(`${base}/feed/items/${posted.id}`, { body: " Who wants my starters? " }),
    );
    // It stays where it was in the feed.
    expect(changed).toMatchObject({
      at: posted.at,
      post: { body: "Who wants my starters?", editedAt: "2026-11-29T20:02:00.000Z" },
    });
    later(60);
    const answered = await itemOf(
      cat.patch(`${base}/feed/comments/${commentId}`, { body: "Now me" }),
    );
    expect(answered.comments).toMatchObject([
      { body: "Now me", at: "2026-11-29T20:01:00.000Z", editedAt: "2026-11-29T20:03:00.000Z" },
    ]);

    const forAna = (await feedOf(ana, base)).items[0];
    expect(forAna).toMatchObject({
      post: { body: "Who wants my starters?", canEdit: false, canRemove: true },
      comments: [{ body: "Now me", canEdit: false, canRemove: true }],
    });

    // What happened in the league is nobody's to rewrite.
    const moves = await db
      .insert(feedItems)
      .values({ leagueId: Number(base.split("/").at(-1)), kind: "move", at: clock })
      .returning({ id: feedItems.id });
    expect(
      await messageOf(await ben.patch(`${base}/feed/items/${moves[0]?.id}`, { body: "No" }), 409),
    ).toBe("Only a post can be changed.");
  });

  it("can answer another comment and name members, who are each told once", async () => {
    const { ana, ben, cat, base, post, comment } = await made();
    const posted = await itemOf(post(ben, "Thoughts, @ana and @Cat? Not you, @Ben."), 201);
    expect(posted).toMatchObject({
      post: {
        mentions: [
          { start: 10, end: 14, name: "Ana" },
          { start: 19, end: 23, name: "Cat" },
          { start: 34, end: 38, name: "Ben" },
        ],
      },
    });
    const told = async () => (await noticesOf(db)).map((line) => line.replace(/ comment \S+/, ""));
    // Nobody is told that they named themselves.
    expect(await told()).toEqual(['Ana: {"about":"mention"}', 'Cat: {"about":"mention"}']);

    later(60);
    const first = await itemOf(comment(ana, posted.id, "Mine is fine"), 201);
    const firstId = first.comments[0]?.id as number;
    later(60);
    // Cat answers Ana and names Ana and Ben: Ana hears of the answer, Ben of the comment.
    const res = await cat.post(`${base}/feed/items/${posted.id}/comments`, {
      body: "Is it, @Ana? Ask @Ben",
      replyTo: firstId,
    });
    const answered = await itemOf(res, 201);
    expect(answered.comments[1]).toMatchObject({
      replyTo: { id: firstId, author: { name: "Ana" } },
      mentions: [{ name: "Ana" }, { name: "Ben" }],
    });
    expect(answered.comments[0]).toMatchObject({ replyTo: null, mentions: [] });
    expect((await told()).slice(2)).toEqual(["Ben:", 'Ana: {"about":"reply"}', "Ben:"]);

    // Changing a comment tells only those it names now and did not before.
    const secondId = answered.comments[1]?.id;
    later(60);
    await itemOf(cat.patch(`${base}/feed/comments/${secondId}`, { body: "Is it, @Ana?" }));
    await itemOf(ana.patch(`${base}/feed/comments/${firstId}`, { body: "Mine is fine, @cat" }));
    expect((await told()).slice(5)).toEqual(['Cat: {"about":"mention"}']);

    // A comment can only answer one under the same item, and outlives the one it answers.
    const other = await itemOf(post(ana, "Another"), 201);
    const wrong = await ana.post(`${base}/feed/items/${other.id}/comments`, {
      body: "Lost",
      replyTo: firstId,
    });
    expect(await messageOf(wrong, 404)).toBe("No such comment in this league's feed.");
    const after = await itemOf(ana.delete(`${base}/feed/comments/${firstId}`));
    expect(after.comments).toMatchObject([{ id: secondId, replyTo: null }]);
  });

  it("cannot be reached through another league", async () => {
    const { ana, ben, base, post, comment } = await made();
    const posted = await itemOf(post(ben, "Ours"), 201);
    const written = await itemOf(comment(ben, posted.id, "Also ours"), 201);
    const made2 = await ana.post("/api/v1/leagues", { name: "Another", teamName: "Solo" });
    const other = `/api/v1/leagues/${((await made2.json()) as League).id}`;

    expect((await ana.get(`${other}/feed/items/${posted.id}`)).status).toBe(404);
    expect(
      (await ana.post(`${other}/feed/items/${posted.id}/comments`, { body: "Hi" })).status,
    ).toBe(404);
    expect((await ana.delete(`${other}/feed/comments/${written.comments[0]?.id}`)).status).toBe(
      404,
    );
    expect((await react(ana, other, `items/${posted.id}`, "🔥")).status).toBe(404);
    expect((await ana.delete(`${other}/feed/items/${posted.id}`)).status).toBe(404);
    expect((await feedOf(ben, base)).items).toMatchObject([{ commentCount: 1 }]);
  });
});

describe("reactions", () => {
  it("are any emoji, each once a person, on items and on comments", async () => {
    const { ana, ben, cat, base, post, comment } = await made();
    const posted = await itemOf(post(ben, "We won"), 201);
    const item = `items/${posted.id}`;

    expect((await itemOf(react(cat, base, item, "🔥"))).reactions).toEqual([
      { emoji: "🔥", count: 1, mine: true, names: ["Cat"] },
    ]);
    // The same one again changes nothing.
    expect((await itemOf(react(cat, base, item, "🔥"))).reactions).toMatchObject([{ count: 1 }]);
    await itemOf(react(ana, base, item, "🔥"));
    await itemOf(react(ana, base, item, "🏀"));
    expect((await feedOf(ben, base)).items[0]?.reactions).toEqual([
      { emoji: "🔥", count: 2, mine: false, names: ["Cat", "Ana"] },
      { emoji: "🏀", count: 1, mine: false, names: ["Ana"] },
    ]);

    // Taking one's own off, which is no error to do twice.
    expect((await itemOf(unreact(cat, base, item, "🔥"))).reactions).toMatchObject([
      { emoji: "🔥", count: 1, mine: false, names: ["Ana"] },
      { emoji: "🏀" },
    ]);
    expect((await itemOf(unreact(cat, base, item, "🔥"))).reactions).toHaveLength(2);

    // Emoji made of several parts are still one emoji; anything else is refused.
    for (const emoji of ["🇨🇦", "👨‍👩‍👧‍👦", "👍🏽", "1️⃣"]) {
      expect((await react(cat, base, item, emoji)).status, emoji).toBe(200);
    }
    for (const text of ["lol", "😀😀", "a", " "]) {
      expect((await react(cat, base, item, text)).status, text).toBe(400);
    }

    const commented = await itemOf(comment(ana, posted.id, "Barely"), 201);
    const on = `comments/${commented.comments[0]?.id}`;
    const reacted = await itemOf(react(ben, base, on, "😂"));
    expect(reacted.comments[0]?.reactions).toEqual([
      { emoji: "😂", count: 1, mine: true, names: ["Ben"] },
    ]);
    // The item's own reactions are another matter.
    expect(reacted.reactions.map((one) => one.emoji)).toEqual([
      "🔥",
      "🏀",
      "🇨🇦",
      "👨‍👩‍👧‍👦",
      "👍🏽",
      "1️⃣",
    ]);
    expect((await itemOf(unreact(ben, base, on, "😂"))).comments[0]?.reactions).toEqual([]);
    expect((await react(ben, base, "comments/9999", "😂")).status).toBe(404);
    expect((await react(ben, base, "items/9999", "😂")).status).toBe(404);
  });

  it("stop at twenty different emoji on one thing", async () => {
    const { ben, cat, base, post } = await made();
    const posted = await itemOf(post(ben, "Go on then"), 201);
    const item = `items/${posted.id}`;
    const twenty = [..."😀😁😂🤣😃😄😅😆😉😊😋😎😍😘🥰😗😙😚🙂🤗"];
    expect(twenty).toHaveLength(20);
    for (const emoji of twenty) expect((await react(ben, base, item, emoji)).status).toBe(200);

    expect(await messageOf(await react(cat, base, item, "🤩"), 409)).toBe(
      "This already has 20 different reactions. Pick one of those.",
    );
    // One of the twenty is still fine.
    expect((await itemOf(react(cat, base, item, "😀"))).reactions[0]).toMatchObject({ count: 2 });
  });
});

describe("what happens in the league", () => {
  it("has an item for every add and drop, saying when the commissioner made it", async () => {
    const { ana, ben, cat, base, benTeam, catTeam } = await made();
    await ben.post(`${base}/teams/${benTeam}/players`, { playerId: idOf["Ace Guard"] });
    later(60);
    await ana.post(`${base}/teams/${catTeam}/players`, { playerId: idOf["Bo Forward"] });
    later(60);
    await ben.delete(`${base}/teams/${benTeam}/players/${idOf["Ace Guard"]}`);

    const feed = await feedOf(cat, base);
    expect(feed.items.map(line)).toEqual([
      "Team Ben drop Ace Guard",
      "Team Cat add Bo Forward (commissioner)",
      "Team Ben add Ace Guard",
    ]);
    expect(feed.items.map((item) => item.at)).toEqual([
      "2026-11-29T20:02:00.000Z",
      "2026-11-29T20:01:00.000Z",
      "2026-11-29T20:00:00.000Z",
    ]);
    expect(feed.items[2]).toMatchObject({ kind: "move", move: { team: { id: benTeam } } });
  });

  it("tells of a claim that won in one item, with the bid and the player dropped for it", async () => {
    const { ana, ben, cat, base, anaTeam } = await made({ waivers: "faab" }, [
      ["Ace Guard"],
      ["Bo Forward", "Cy Center", "Di Guard"],
      [],
    ]);
    await ana.delete(`${base}/teams/${anaTeam}/players/${idOf["Ace Guard"]}`);
    const claim: NewClaim = { playerId: idOf["Ace Guard"], bid: 7, dropPlayerId: idOf["Di Guard"] };
    expect((await ben.post(`${base}/waivers/claims`, claim)).status).toBe(201);
    // A claim is its team's business until it wins.
    expect((await linesOf(cat, base))[0]).toBe("Team Ana drop Ace Guard");

    // He comes off waivers at the run on the Wednesday; the feed is read later still.
    at("2026-12-02T18:00:00Z");
    const feed = await feedOf(cat, base);
    expect(feed.items.map(line).slice(0, 2)).toEqual([
      "Team Ben claim Ace Guard for Di Guard $7",
      "Team Ana drop Ace Guard",
    ]);
    expect(feed.items[0]?.at).toBe("2026-12-02T13:00:00.000Z");
  });

  it("has a trade from the moment two teams agree, and moves it up when it ends", async () => {
    const { ana, ben, cat, base, benTeam, post, comment } = await made(
      { tradeReview: "commissioner" },
      [["Ace Guard"], ["Bo Forward"], []],
    );
    const offer = () =>
      ana.post(`${base}/trades`, {
        toTeamId: benTeam,
        give: { playerIds: [idOf["Ace Guard"]] },
        get: { playerIds: [idOf["Bo Forward"]] },
      });
    const offered = await tradeOf(offer(), 201);
    // An offer is between its two teams.
    expect(await linesOf(cat, base)).toEqual([
      "Team Ben add Bo Forward (commissioner)",
      "Team Ana add Ace Guard",
    ]);

    later(60);
    await tradeOf(ben.post(`${base}/trades/${offered.id}/accept`, {}));
    const [agreed] = (await feedOf(cat, base)).items;
    expect(agreed).toMatchObject({
      kind: "trade",
      at: "2026-11-29T20:01:00.000Z",
      trade: {
        id: offered.id,
        status: "accepted",
        review: "commissioner",
        from: { team: { name: "Team Ana" }, players: [{ name: "Ace Guard" }] },
        to: { team: { name: "Team Ben" }, players: [{ name: "Bo Forward" }] },
      },
    });
    if (!agreed) throw new Error("no trade in the feed");
    await itemOf(comment(cat, agreed.id, "Collusion!"), 201);
    later(60);
    await itemOf(post(cat, "Unrelated"), 201);
    expect((await linesOf(cat, base)).slice(0, 2)).toEqual([
      "Cat: Unrelated",
      "trade Team Ana/Team Ben: accepted",
    ]);

    // The commissioner lets it through: the same item, with its comment, is news again.
    later(60);
    await tradeOf(ana.post(`${base}/trades/${offered.id}/approve`));
    const feed = await feedOf(cat, base);
    expect(feed.items.map(line)).toEqual([
      "trade Team Ana/Team Ben: completed",
      "Cat: Unrelated",
      "Team Ben add Bo Forward (commissioner)",
      "Team Ana add Ace Guard",
    ]);
    expect(feed.items[0]).toMatchObject({
      id: agreed.id,
      at: "2026-11-29T20:03:00.000Z",
      commentCount: 1,
      comments: [{ body: "Collusion!" }],
    });

    // One that is declined never shows, and one the commissioner stops does.
    later(60);
    const second = await tradeOf(
      ana.post(`${base}/trades`, {
        toTeamId: benTeam,
        give: { playerIds: [idOf["Bo Forward"]] },
        get: { playerIds: [idOf["Ace Guard"]] },
      }),
      201,
    );
    await tradeOf(ben.post(`${base}/trades/${second.id}/decline`));
    expect(await linesOf(cat, base)).toHaveLength(4);
    const third = await tradeOf(
      ana.post(`${base}/trades`, {
        toTeamId: benTeam,
        give: { playerIds: [idOf["Bo Forward"]] },
        get: { playerIds: [idOf["Ace Guard"]] },
      }),
      201,
    );
    await tradeOf(ben.post(`${base}/trades/${third.id}/accept`, {}));
    later(60);
    await tradeOf(ana.post(`${base}/trades/${third.id}/reject`));
    expect((await feedOf(cat, base)).items[0]).toMatchObject({
      at: "2026-11-29T20:05:00.000Z",
      trade: { id: third.id, status: "rejected" },
    });
  });

  it("says that a trade fell through, and leaves why to its teams", async () => {
    const { ana, ben, cat, base, benTeam } = await made({ tradeReview: "commissioner" }, [
      ["Ace Guard", "Ed Forward"],
      ["Bo Forward", "Di Guard"],
      [],
    ]);
    const trade = await tradeOf(
      ana.post(`${base}/trades`, {
        toTeamId: benTeam,
        give: { playerIds: [idOf["Ace Guard"], idOf["Ed Forward"]] },
        get: { playerIds: [idOf["Bo Forward"]] },
      }),
      201,
    );
    await tradeOf(ben.post(`${base}/trades/${trade.id}/accept`, {}));
    // Ben fills his roster, so there is no room left for what he would get.
    later(60);
    await ben.post(`${base}/teams/${benTeam}/players`, { playerId: idOf["Cy Center"] });
    later(60);
    expect(await tradeOf(ana.post(`${base}/trades/${trade.id}/approve`))).toMatchObject({
      status: "void",
    });

    const [fell] = (await feedOf(cat, base)).items;
    expect(fell).toMatchObject({
      kind: "trade",
      at: "2026-11-29T20:02:00.000Z",
      trade: { status: "void" },
    });
    expect(fell && "trade" in fell && "reason" in fell.trade).toBe(false);
  });

  it("has the result of every matchup when its week closes, the final too", async () => {
    const { ana, cat, base } = await made({}, [["Ace Guard"], ["Bo Forward"], ["Cy Center"]]);
    const scheduled = await ana.post(`${base}/schedule`, {
      firstWeek: "2026-11-30",
      weeks: 1,
      playoffTeams: 2,
    });
    expect(scheduled.status).toBe(201);
    const ofKind = async (kind: FeedItem["kind"]) =>
      (await feedOf(cat, base)).items.filter((item) => item.kind === kind);
    // Nothing while the week is being played.
    at("2026-12-07T16:59:00Z");
    expect(await ofKind("matchup")).toEqual([]);

    // Each team's one player played once that week: 40, 35 and 30 points.
    const points: Record<string, number> = { "Team Ana": 40, "Team Ben": 35, "Team Cat": 30 };
    at("2026-12-07T17:00:00Z");
    const first = await ofKind("matchup");
    expect(first).toHaveLength(1);
    const [played] = first;
    if (played?.kind !== "matchup") throw new Error("no matchup in the feed");
    const { home, away } = played.matchup;
    expect(played).toMatchObject({
      at: "2026-12-07T17:00:00.000Z",
      matchup: {
        kind: "regular",
        home: { score: points[home.team.name], seed: null },
        away: { score: points[away.team.name], seed: null },
        winner: (points[home.team.name] ?? 0) > (points[away.team.name] ?? 0) ? "home" : "away",
        tiebreak: null,
        week: { number: 1, start: "2026-11-30", playoff: null },
      },
    });
    // It is the matchup the schedule has, by its id.
    const schedule = (await (await cat.get(`${base}/schedule`)).json()) as LeagueSchedule;
    expect(schedule.weeks[0]?.matchups[0]?.id).toBe(played.matchup.id);

    // The final is a week later, and its item is above the first week's.
    at("2026-12-14T17:00:00Z");
    const [final, earlier] = await ofKind("matchup");
    expect(earlier?.id).toBe(played.id);
    if (final?.kind !== "matchup") throw new Error("no final in the feed");
    const sides = [final.matchup.home, final.matchup.away];
    expect(final).toMatchObject({
      at: "2026-12-14T17:00:00.000Z",
      matchup: {
        kind: "playoff",
        home: { seed: 1 },
        away: { seed: 2 },
        week: { number: 2, start: "2026-12-07", playoff: { round: 1, rounds: 1 } },
      },
    });
    expect(sides.map((side) => side.score)).toEqual(sides.map((side) => points[side.team.name]));
    expect(schedule.playoffs?.champion).toBeNull();
    const champion = ((await (await cat.get(`${base}/schedule`)).json()) as LeagueSchedule).playoffs
      ?.champion;
    expect(champion?.name).toBe(
      (final.matchup.winner === "home" ? final.matchup.home : final.matchup.away).team.name,
    );
  });

  it("wraps a closed week up: the best and the worst week, and who managed well and who badly", async () => {
    const { ana, cat, base, anaTeam, benTeam, catTeam } = await made({}, [
      ["Ace Guard", "Bo Forward", "Cy Center"],
      ["Di Guard", "Gus Guard", "Ed Forward"],
      ["Ike Guard", "Hal Forward", "Flo Center"],
    ]);
    const scheduled = await ana.post(`${base}/schedule`, {
      firstWeek: "2026-11-30",
      weeks: 1,
      playoffTeams: 2,
    });
    expect(scheduled.status).toBe(201);
    const wrapUps = async () =>
      (await feedOf(cat, base)).items.flatMap((item) => (item.kind === "wrap_up" ? item : []));

    // Ana takes her guard's first game of the week, 40 points. He goes on to
    // score 90 in his second; Ben's best guard has 28 and then 5.
    at("2026-12-02T15:00:00Z");
    const locked = await ana.post(`${base}/teams/${anaTeam}/lineup/locks`, {
      playerId: idOf["Ace Guard"],
      gameId: await gameOn("2026-12-01"),
      slot: "G",
    });
    expect(locked.status).toBe(201);
    await playedOn("2026-12-04", { "Ace Guard": 90, "Di Guard": 5 });

    // The week before had no game anyone was on a team for, so nothing to wrap up.
    at("2026-12-07T16:59:00Z");
    expect(await wrapUps()).toEqual([]);

    at("2026-12-07T17:00:00Z");
    const feed = await feedOf(cat, base);
    // It stands above the week's results.
    expect(feed.items.slice(0, 2).map((item) => item.kind)).toEqual(["wrap_up", "matchup"]);
    const [first] = feed.items;
    if (first?.kind !== "wrap_up") throw new Error("no wrap-up in the feed");
    const ace = { id: idOf["Ace Guard"], name: "Ace Guard" };
    const di = { id: idOf["Di Guard"], name: "Di Guard" };
    expect(first).toMatchObject({
      at: "2026-12-07T17:00:00.000Z",
      commentCount: 0,
      wrapUp: {
        week: { number: 1, start: "2026-11-30", playoff: null },
        teams: [
          // The game she locked, with what he had in him the same week.
          {
            team: { id: anaTeam, name: "Team Ana" },
            score: 105,
            possible: 155,
            missed: { player: ace, points: 90, locked: 40 },
          },
          // All three played what they always play: no better lineup than the one filled in.
          { team: { id: catTeam, name: "Team Cat" }, score: 55, possible: 55, missed: null },
          // Nothing locked, so his guards' last games it was: 5 and 20, when one had a 28.
          {
            team: { id: benTeam, name: "Team Ben" },
            score: 45,
            possible: 53,
            missed: { player: di, points: 28, locked: null },
          },
        ],
        best: anaTeam,
        worst: benTeam,
        bestManaged: catTeam,
        worstManaged: anaTeam,
        // The best game in a lineup: the 90 nobody locked is not one.
        topGame: { player: ace, team: { id: anaTeam, name: "Team Ana" }, points: 40 },
        // Three teams play one matchup a week, which is not the closest of anything.
        closest: null,
      },
    });
    // The season's table has what each team left, over the weeks it played in.
    const table = async () =>
      ((await (await cat.get(`${base}/standings`)).json()) as LeagueStandings).teams.map((row) => [
        row.team.name,
        row.pointsLeft,
      ]);
    const [matchup] = feed.items.flatMap((item) => (item.kind === "matchup" ? item.matchup : []));
    const sat = (name: string) =>
      matchup?.home.team.name !== name && matchup?.away.team.name !== name;
    expect((await table()).sort()).toEqual(
      [
        ["Team Ana", sat("Team Ana") ? null : 50],
        ["Team Ben", sat("Team Ben") ? null : 8],
        ["Team Cat", sat("Team Cat") ? null : 0],
      ].sort(),
    );
    // It is an item like any other: it can be commented on.
    const commented = await itemOf(
      cat.post(`${base}/feed/items/${first.id}/comments`, { body: "Robbed." }),
      201,
    );
    expect(commented).toMatchObject({ kind: "wrap_up", commentCount: 1 });

    // The final's week: everyone plays his one game, and nobody could have done better.
    at("2026-12-14T17:00:00Z");
    const [second, earlier] = await wrapUps();
    expect(earlier?.id).toBe(first.id);
    expect(second?.wrapUp).toMatchObject({
      week: { number: 2, start: "2026-12-07", playoff: { round: 1, rounds: 1 } },
      best: anaTeam,
      worst: benTeam,
      bestManaged: null,
      worstManaged: null,
    });
    expect(second?.wrapUp.teams.map((team) => [team.score, team.possible, team.missed])).toEqual([
      [105, 105, null],
      [55, 55, null],
      [53, 53, null],
    ]);
  });

  it("names the closest matchup of a week that had more than one", async () => {
    const { ana, league, base, teamIds } = await made({}, [
      ["Ace Guard"],
      ["Bo Forward"],
      ["Cy Center"],
    ]);
    const dee = await signedUp("Dee");
    const joined = await dee.post(`/api/v1/invites/${league.inviteCode}/join`, {
      teamName: "Team Dee",
    });
    expect(joined.status).toBe(201);
    const deeTeam = ((await joined.json()) as League).teams.find(
      (team) => !teamIds.includes(team.id),
    )?.id;
    const added = await ana.post(`${base}/teams/${deeTeam}/players`, {
      playerId: idOf["Di Guard"],
    });
    expect(added.status).toBe(201);
    const scheduled = await ana.post(`${base}/schedule`, { firstWeek: "2026-11-30", weeks: 3 });
    expect(scheduled.status).toBe(201);

    // The four score 40, 35, 30 and 28, whoever plays whom.
    at("2026-12-07T17:00:00Z");
    const { items } = await feedOf(dee, base);
    const [wrapUp] = items.flatMap((item) => (item.kind === "wrap_up" ? item.wrapUp : []));
    const results = items.flatMap((item) => (item.kind === "matchup" ? item.matchup : []));
    expect(results).toHaveLength(2);
    const margin = (matchup: (typeof results)[number]) =>
      Math.abs((matchup.home.score ?? 0) - (matchup.away.score ?? 0));
    const [tight] = [...results].sort((a, b) => margin(a) - margin(b));
    expect(wrapUp?.closest).toEqual({
      id: tight?.id,
      home: { team: tight?.home.team, score: tight?.home.score },
      away: { team: tight?.away.team, score: tight?.away.score },
      winner: tight?.winner,
    });
    expect(wrapUp?.topGame).toMatchObject({ player: { name: "Ace Guard" }, points: 40 });
  });

  it("counts what a team could have had: the locked game of a player who left, and no game from before one came", async () => {
    const { ana, ben, base, anaTeam } = await made({}, [
      ["Di Guard", "Bo Forward", "Cy Center"],
      ["Gus Guard", "Ed Forward"],
      [],
    ]);
    // Ana locks her guard's 28, lets him go and takes one who had scored 40
    // the night before, and scores 10 for her.
    at("2026-12-02T15:00:00Z");
    const team = `${base}/teams/${anaTeam}`;
    const locked = await ana.post(`${team}/lineup/locks`, {
      playerId: idOf["Di Guard"],
      gameId: await gameOn("2026-12-01"),
      slot: "G",
    });
    expect(locked.status).toBe(201);
    expect((await ana.delete(`${team}/players/${idOf["Di Guard"]}`)).status).toBe(200);
    expect((await ana.post(`${team}/players`, { playerId: idOf["Ace Guard"] })).status).toBe(201);
    await playedOn("2026-12-04", { "Ace Guard": 10 });

    at("2026-12-07T17:00:00Z");
    const [wrapUp] = (await feedOf(ben, base)).items.flatMap((item) =>
      item.kind === "wrap_up" ? item.wrapUp : [],
    );
    // No schedule, so the week has no number. The team with no players was not managed at all.
    expect(wrapUp?.week).toEqual({ number: null, start: "2026-11-30", playoff: null });
    expect(wrapUp?.teams).toEqual([
      { team: { id: anaTeam, name: "Team Ana" }, score: 93, possible: 93, missed: null },
      { team: expect.anything(), score: 45, possible: 45, missed: null },
      { team: expect.anything(), score: 0, possible: 0, missed: null },
    ]);
    expect(wrapUp).toMatchObject({ best: anaTeam, bestManaged: null, worstManaged: null });
  });

  it("has one item for each round of a draft, which fills up and goes if its only pick is taken back", async () => {
    const { ana, ben, cat, base, teamIds, comment } = await made();
    const draftOf = async (res: Response | Promise<Response>) => {
      const answer = await res;
      const body = (await answer.json()) as LeagueDraft;
      expect(answer.status, JSON.stringify(body)).toBe(200);
      return body.draft;
    };
    await draftOf(ana.put(`${base}/draft`, { rounds: 2, pickSeconds: 3600 }));
    await draftOf(ana.put(`${base}/draft/order`, { teamIds }));
    await draftOf(ana.post(`${base}/draft/start`));
    const pick = (user: Browser, name: Name, number: number) =>
      draftOf(user.post(`${base}/draft/picks`, { playerId: idOf[name], pick: number }));

    later(60);
    await pick(ana, "Ace Guard", 1);
    later(60);
    await pick(ben, "Bo Forward", 2);
    const [round1] = (await feedOf(cat, base)).items;
    expect(round1).toMatchObject({
      kind: "draft_round",
      at: "2026-11-29T20:02:00.000Z",
      draftRound: {
        round: 1,
        rounds: 2,
        picks: [
          { pick: 1, team: { name: "Team Ana" }, player: { name: "Ace Guard" }, auto: false },
          { pick: 2, team: { name: "Team Ben" }, player: { name: "Bo Forward" }, auto: false },
        ],
      },
    });
    if (!round1) throw new Error("no round in the feed");
    await itemOf(comment(cat, round1.id, "Reach"), 201);

    // The order turns around: Cat picks third and fourth.
    later(60);
    await pick(cat, "Cy Center", 3);
    later(60);
    await pick(cat, "Di Guard", 4);
    expect(await linesOf(cat, base)).toEqual([
      "round 2: 4 Team Cat Di Guard",
      "round 1: 1 Team Ana Ace Guard, 2 Team Ben Bo Forward, 3 Team Cat Cy Center",
    ]);

    // Taking the fourth pick back empties the second round, so its item goes.
    await draftOf(ana.post(`${base}/draft/pause`));
    await draftOf(ana.delete(`${base}/draft/picks/last`));
    const feed = await feedOf(cat, base);
    expect(feed.items.map(line)).toEqual([
      "round 1: 1 Team Ana Ace Guard, 2 Team Ben Bo Forward, 3 Team Cat Cy Center",
    ]);
    expect(feed.items[0]).toMatchObject({ id: round1.id, commentCount: 1 });
    // Taking the third back leaves the first round its other two.
    await draftOf(ana.delete(`${base}/draft/picks/last`));
    expect(await linesOf(cat, base)).toEqual([
      "round 1: 1 Team Ana Ace Guard, 2 Team Ben Bo Forward",
    ]);

    // Removing the draft takes its rounds out of the feed.
    await draftOf(ana.delete(`${base}/draft`));
    expect(await linesOf(cat, base)).toEqual([]);
  });
});

describe("paging", () => {
  it("gives the feed a page at a time, newest first, without losing or repeating anything", async () => {
    const { ben, cat, base, post } = await made();
    for (let number = 1; number <= 25; number++) {
      // Every third post is written in the same instant as the one before it.
      if (number % 3 !== 0) later(1);
      await itemOf(post(ben, `Post ${number}`), 201);
    }

    const seen: string[] = [];
    let before: string | null = null;
    let pages = 0;
    do {
      const page: LeagueFeed = await feedOf(
        cat,
        base,
        `?limit=10${before ? `&before=${before}` : ""}`,
      );
      seen.push(...page.items.map(line));
      before = page.nextBefore;
      pages += 1;
    } while (before && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(Array.from({ length: 25 }, (_, index) => `Ben: Post ${25 - index}`));

    // Without a limit a page is twenty.
    const whole = await feedOf(cat, base);
    expect(whole.items).toHaveLength(20);
    expect(whole.nextBefore).not.toBeNull();
    expect((await feedOf(cat, base, `?before=${whole.nextBefore}`)).items).toHaveLength(5);

    expect((await cat.get(`${base}/feed?before=yesterday`)).status).toBe(400);
    expect((await cat.get(`${base}/feed?limit=51`)).status).toBe(400);
    expect((await cat.get(`${base}/feed?limit=0`)).status).toBe(400);
  });
});

describe("a season that is over", () => {
  it("keeps its feed to read and takes nothing more", async () => {
    const { ana, ben, cat, league, base, post, comment } = await made({}, [
      ["Ace Guard"],
      ["Bo Forward"],
      ["Cy Center"],
    ]);
    const posted = await itemOf(post(ben, "Good season"), 201);
    const commented = await itemOf(comment(cat, posted.id, "For some"), 201);
    await itemOf(react(cat, base, `items/${posted.id}`, "👏"));
    expect((await ana.post(`${base}/schedule`, { firstWeek: "2026-11-30", weeks: 1 })).status).toBe(
      201,
    );
    at("2026-12-07T17:00:00Z");
    const next = await ana.post(`${base}/next-season`);
    expect(next.status).toBe(201);
    const newBase = `/api/v1/leagues/${((await next.json()) as League).id}`;

    const old = await feedOf(ben, base);
    expect(old.canWrite).toBe(false);
    // Everything was written in the same minute, so the newest of it comes first.
    expect(old.items.map((item) => item.kind)).toEqual([
      "wrap_up",
      "matchup",
      "post",
      "move",
      "move",
      "move",
    ]);
    // Nothing in it can be removed any more, not even by whoever wrote it.
    expect(old.items[2]).toMatchObject({
      post: { canRemove: false, canEdit: false },
      comments: [{ canRemove: false, canEdit: false }],
      reactions: [{ emoji: "👏", count: 1 }],
    });

    const over =
      "This season is over and can no longer change. The league continues in its next season.";
    expect(await messageOf(await post(ben, "One more thing"), 409)).toBe(over);
    expect(await messageOf(await comment(ben, posted.id, "And another"), 409)).toBe(over);
    expect(
      await messageOf(await ben.patch(`${base}/feed/items/${posted.id}`, { body: "Other" }), 409),
    ).toBe(over);
    expect(await messageOf(await react(ben, base, `items/${posted.id}`, "🔥"), 409)).toBe(over);
    expect(await messageOf(await unreact(cat, base, `items/${posted.id}`, "👏"), 409)).toBe(over);
    expect(await messageOf(await ben.delete(`${base}/feed/items/${posted.id}`), 409)).toBe(over);
    expect(
      await messageOf(await cat.delete(`${base}/feed/comments/${commented.comments[0]?.id}`), 409),
    ).toBe(over);
    expect(league.endedAt).toBeNull();

    // The new season starts with an empty feed of its own.
    const fresh = await feedOf(ben, newBase);
    expect(fresh).toEqual({ items: [], nextBefore: null, canWrite: true });
    expect((await ben.post(`${newBase}/feed/posts`, { body: "New year" })).status).toBe(201);
  });
});
