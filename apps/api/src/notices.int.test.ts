// Sending notices: the real Postgres, a mailer that keeps what it is given,
// and a clock the tests move by hand.
import { DEFAULT_NBA_RULES } from "@tmmaculate/scoring";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb } from "./db/client.ts";
import { leagues, notices, users } from "./db/schema.ts";
import type { EmailMessage, Mailer } from "./email/mailer.ts";
import { loadEnv } from "./env.ts";
import { settleDueLeagues } from "./leagues/sweep.ts";
import { createDelivery, MAX_AN_HOUR } from "./notices/delivery.ts";
import { claimsSettled, onTheClock, tradeOffered } from "./notices/notices.ts";
import { createEmailSettingsService } from "./notices/settings.ts";
import { MIGRATIONS_DIR } from "./paths.ts";

const database = createDb(loadEnv().DATABASE_URL);
const { db } = database;

const START = "2026-11-29T20:00:00Z";
let clock = new Date(START);
const now = () => clock;
const later = (minutes: number) => {
  clock = new Date(clock.getTime() + minutes * 60_000);
};

const BEN = "ben";
let leagueId: number;
let sent: EmailMessage[];
let refuse: boolean;
const mailer: Mailer = {
  description: "kept by the test",
  async send(message) {
    if (refuse) throw new Error("the mail server is down");
    sent.push(message);
  },
};
const errors: string[] = [];
const delivery = createDelivery({
  db,
  mailer,
  appUrl: "https://fantasy.example.com",
  now,
  logError: (line) => errors.push(line),
});

const outcomes = async () =>
  (await db.select().from(notices).orderBy(notices.id)).map((row) => row.outcome);

/** An offer made to Ben now. Each is a trade of its own. */
let trades = 0;
const offer = (league = leagueId) =>
  db.transaction((tx) =>
    tradeOffered(tx, { leagueId: league, userId: BEN, tradeId: ++trades, at: now() }),
  );

async function anotherLeague(count: number): Promise<number> {
  const [league] = await db
    .insert(leagues)
    .values({
      name: `League ${count}`,
      sport: "nba",
      maxTeams: 4,
      scoringRules: DEFAULT_NBA_RULES,
      commissionerId: "ana",
      inviteCode: `code-${count}`,
      season: 2027,
    })
    .returning({ id: leagues.id });
  if (!league) throw new Error("league missing");
  return league.id;
}

beforeAll(() => database.migrate(MIGRATIONS_DIR));
afterAll(() => database.close());
beforeEach(async () => {
  clock = new Date(START);
  sent = [];
  refuse = false;
  errors.length = 0;
  trades = 0;
  await db.execute(sql`truncate users, leagues restart identity cascade`);
  await db.insert(users).values([
    { id: "ana", name: "Ana", email: "ana@example.com", emailVerified: true },
    { id: BEN, name: "Ben", email: "ben@example.com", emailVerified: true },
  ]);
  const [league] = await db
    .insert(leagues)
    .values({
      name: "Friday Night Hoops",
      sport: "nba",
      maxTeams: 4,
      scoringRules: DEFAULT_NBA_RULES,
      commissionerId: "ana",
      inviteCode: "invite-code",
      season: 2027,
      createdAt: clock,
    })
    .returning({ id: leagues.id });
  if (!league) throw new Error("league missing");
  leagueId = league.id;
});

describe("sending notices", () => {
  it("emails each one once, with links into the league", async () => {
    await offer();
    await db.transaction(async (tx) => {
      await onTheClock(tx, {
        leagueId,
        userId: BEN,
        pick: 4,
        deadline: new Date(clock.getTime() + 2 * 3600_000),
        at: clock,
      });
      await claimsSettled(tx, {
        leagueId,
        userId: BEN,
        teamId: 2,
        run: clock,
        won: ["Ace Guard"],
        lost: [],
      });
    });
    expect(await delivery.deliverDue()).toBe(3);
    expect(sent.map((email) => [email.to, email.subject])).toEqual([
      ["ben@example.com", "You have a trade offer"],
      ["ben@example.com", "You are on the clock"],
      ["ben@example.com", "Your waiver claims were settled"],
    ]);
    expect(sent[0]?.text).toContain(`https://fantasy.example.com/leagues/${leagueId}/trades`);
    expect(sent[1]?.text).toContain(`https://fantasy.example.com/leagues/${leagueId}/draft`);
    expect(sent[1]?.text).toContain("You have about 2 hours");
    expect(sent[2]?.text).toContain("Your team got Ace Guard.");
    expect(sent[2]?.text).toContain("open https://fantasy.example.com/account");

    expect(await delivery.deliverDue()).toBe(0);
    expect(sent).toHaveLength(3);
    expect(await outcomes()).toEqual(["sent", "sent", "sent"]);
  });

  it("writes the same news down once", async () => {
    const pick = { leagueId, userId: BEN, pick: 4, deadline: new Date("2026-11-30T20:00:00Z") };
    await db.transaction((tx) => onTheClock(tx, { ...pick, at: clock }));
    later(5);
    await db.transaction((tx) => onTheClock(tx, { ...pick, at: clock }));
    expect(await outcomes()).toEqual([null]);
  });

  it("does not write to an address nobody confirmed, or about what was turned off", async () => {
    await db.update(users).set({ emailVerified: false }).where(eq(users.id, BEN));
    await offer();
    expect(await delivery.deliverDue()).toBe(1);

    await db.update(users).set({ emailVerified: true }).where(eq(users.id, BEN));
    const settings = createEmailSettingsService(db, now);
    expect(await settings.get({ id: BEN })).toEqual({
      onTheClock: true,
      tradeOffer: true,
      claimsSettled: true,
      tradeNews: true,
      comments: true,
    });
    expect(await settings.set({ id: BEN }, { tradeOffer: false })).toEqual({
      onTheClock: true,
      tradeOffer: false,
      claimsSettled: true,
      tradeNews: true,
      comments: true,
    });
    later(60);
    await offer();
    await delivery.deliverDue();
    expect(await settings.set({ id: BEN }, { tradeOffer: true, onTheClock: false })).toEqual({
      onTheClock: false,
      tradeOffer: true,
      claimsSettled: true,
      tradeNews: true,
      comments: true,
    });
    later(60);
    await offer();
    await delivery.deliverDue();

    expect(await outcomes()).toEqual(["unverified", "off", "sent"]);
    expect(sent).toHaveLength(1);
  });

  it("does not send news that is old", async () => {
    await db.transaction(async (tx) => {
      // A pick whose time ran out before the email could go.
      await onTheClock(tx, { leagueId, userId: BEN, pick: 1, deadline: clock, at: clock });
      // A run settled long after it was due, for a league nobody had opened.
      await claimsSettled(tx, {
        leagueId,
        userId: BEN,
        teamId: 2,
        run: new Date("2026-11-20T13:00:00Z"),
        won: [],
        lost: ["Ace Guard"],
      });
    });
    await delivery.deliverDue();
    expect(await outcomes()).toEqual(["expired", "expired"]);
    expect(sent).toEqual([]);
  });

  it("holds back the same kind of news from one league for a quarter of an hour", async () => {
    await offer();
    await delivery.deliverDue();
    later(14);
    await offer();
    await delivery.deliverDue();
    later(2);
    await offer();
    await delivery.deliverDue();
    expect(await outcomes()).toEqual(["sent", "throttled", "sent"]);
  });

  it(`sends one person ${MAX_AN_HOUR} in an hour at most`, async () => {
    // News from many leagues, so none is held back for being the same.
    for (let count = 0; count <= MAX_AN_HOUR; count++) await offer(await anotherLeague(count));
    await delivery.deliverDue();
    expect(sent).toHaveLength(MAX_AN_HOUR);
    expect((await outcomes()).at(-1)).toBe("throttled");
  });

  it("tries again when the mail server refuses, and gives up in the end", async () => {
    await offer();
    refuse = true;
    expect(await delivery.deliverDue()).toBe(1);
    expect(errors).toEqual([
      "Email: could not send notice 1 (trade_offer): the mail server is down. Trying again in 1 minutes.",
    ]);
    // Not before its time.
    expect(await delivery.deliverDue()).toBe(0);
    later(1);
    refuse = false;
    expect(await delivery.deliverDue()).toBe(1);
    expect(sent).toHaveLength(1);
    expect(await outcomes()).toEqual(["sent"]);

    later(30);
    await offer();
    refuse = true;
    for (const wait of [1, 5, 15, 60, 0]) {
      expect(await delivery.deliverDue()).toBe(1);
      later(wait);
    }
    expect(await outcomes()).toEqual(["sent", "failed"]);
    expect(errors.at(-1)).toContain("Giving up.");
  });

  it("drops them on an installation with no mail server", async () => {
    await offer();
    const silent = createDelivery({ db, mailer: null, appUrl: "https://fantasy.example.com", now });
    expect(await silent.deliverDue()).toBe(1);
    expect(await outcomes()).toEqual(["no_email"]);
  });

  it("is safe with two workers at once", async () => {
    for (let count = 0; count < 6; count++) await offer(await anotherLeague(count));
    const dealt = await Promise.all([delivery.deliverDue(), delivery.deliverDue()]);
    expect(dealt[0] + dealt[1]).toBe(6);
    expect(sent).toHaveLength(6);
    expect(await outcomes()).toEqual(Array(6).fill("sent"));
  });

  it("forgets the ones done a month ago", async () => {
    await offer();
    await delivery.deliverDue();
    later(29 * 24 * 60);
    await delivery.prune();
    expect(await outcomes()).toEqual(["sent"]);
    later(2 * 24 * 60);
    await delivery.prune();
    expect(await outcomes()).toEqual([]);
  });
});

describe("the sweep", () => {
  it("closes a week nobody came to see closed, once", async () => {
    // The league was made on a Sunday; its week closes at noon on Monday.
    expect(await settleDueLeagues(db, new Date("2026-11-30T16:59:00Z"))).toBe(0);
    expect(await settleDueLeagues(db, new Date("2026-11-30T17:00:00Z"))).toBe(1);
    const weeks = await db.execute(sql`select week from league_weeks`);
    expect(weeks.map((row) => row.week)).toEqual(["2026-11-23"]);
    expect(await settleDueLeagues(db, new Date("2026-11-30T17:01:00Z"))).toBe(0);
  });

  it("leaves a league whose season is over alone", async () => {
    await db.update(leagues).set({ endedAt: clock }).where(eq(leagues.id, leagueId));
    expect(await settleDueLeagues(db, new Date("2026-12-20T17:00:00Z"))).toBe(0);
  });
});
