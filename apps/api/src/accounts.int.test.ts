// Accounts and leagues end to end: the real app, Better Auth and Postgres,
// driven over HTTP the way a browser would.
import { DEFAULT_NBA_RULES } from "@tmmaculate/scoring";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createAuth, resolveAuthSecret } from "./auth.ts";
import type { ApiToken, League, LeagueFeed, Me, NewApiToken, TokenAccess } from "./contract.ts";
import { createDb } from "./db/client.ts";
import { fantasyTeams, instanceSecrets, leagues, users } from "./db/schema.ts";
import type { EmailMessage } from "./email/mailer.ts";
import { loadEnv } from "./env.ts";
import type { ApiError } from "./http.ts";
import { createDraftService } from "./leagues/draft.ts";
import { createFeedService } from "./leagues/feed.ts";
import { createLineupService } from "./leagues/lineups.ts";
import { createMatchupService } from "./leagues/matchups.ts";
import { createRosterService } from "./leagues/rosters.ts";
import { seasonAt } from "./leagues/seasons.ts";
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

const DEV_ORIGIN = "http://localhost:5173";

/** Every email the app sent since the test began. */
const sent: EmailMessage[] = [];

const auth = createAuth({
  db,
  secret: "a-secret-for-tests-that-is-long-enough",
  appUrl: TEST_ORIGIN,
  trustedOrigins: [DEV_ORIGIN],
  sendEmail: (message) => sent.push(message),
});
const deps = {
  pingDb: database.ping,
  authHandler: auth.handler,
  getUser: auth.getUser,
  trustedOrigins: [TEST_ORIGIN, DEV_ORIGIN],
  emailEnabled: true,
  leagues: createLeagueService(db),
  rosters: createRosterService(db),
  lineups: createLineupService(db),
  matchups: createMatchupService(db),
  draft: createDraftService(db),
  trades: createTradeService(db),
  waivers: createWaiverService(db),
  feed: createFeedService(db),
  tokens: createTokenService(db),
  emails: createEmailSettingsService(db),
  live: createLiveService(db),
};
const app = createApp(deps);

/** The same app as an installation with no mail server would run it. */
const authWithoutEmail = createAuth({
  db,
  secret: "a-secret-for-tests-that-is-long-enough",
  appUrl: TEST_ORIGIN,
  trustedOrigins: [],
});
const appWithoutEmail = createApp({
  pingDb: database.ping,
  authHandler: authWithoutEmail.handler,
  getUser: authWithoutEmail.getUser,
  trustedOrigins: [TEST_ORIGIN],
  emailEnabled: false,
  leagues: createLeagueService(db),
  rosters: createRosterService(db),
  lineups: createLineupService(db),
  matchups: createMatchupService(db),
  draft: createDraftService(db),
  trades: createTradeService(db),
  waivers: createWaiverService(db),
  feed: createFeedService(db),
  tokens: createTokenService(db),
  emails: createEmailSettingsService(db),
  live: createLiveService(db),
});

/** The same app as an installation that only takes invited people would run it. */
const authByInvite = createAuth({
  db,
  secret: "a-secret-for-tests-that-is-long-enough",
  appUrl: TEST_ORIGIN,
  trustedOrigins: [],
  signups: "invite",
});
const appByInvite = createApp({
  pingDb: database.ping,
  authHandler: authByInvite.handler,
  getUser: authByInvite.getUser,
  trustedOrigins: [TEST_ORIGIN],
  emailEnabled: false,
  signUpNeedsInvite: authByInvite.needsInvite,
  leagues: createLeagueService(db),
  rosters: createRosterService(db),
  lineups: createLineupService(db),
  matchups: createMatchupService(db),
  draft: createDraftService(db),
  trades: createTradeService(db),
  waivers: createWaiverService(db),
  feed: createFeedService(db),
  tokens: createTokenService(db),
  emails: createEmailSettingsService(db),
  live: createLiveService(db),
});

beforeAll(() => database.migrate(MIGRATIONS_DIR));
afterAll(() => database.close());
beforeEach(async () => {
  sent.length = 0;
  await db.execute(sql`truncate users, leagues, instance_secrets restart identity cascade`);
});

const browser = (target = app) => testBrowser(target);
type Browser = ReturnType<typeof testBrowser>;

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
  return (await res.json()) as League;
}

async function joined(name: string, league: League, teamName = `${name}'s team`) {
  const user = await signedUp(name);
  const res = await user.post(`/api/v1/invites/${league.inviteCode}/join`, { teamName });
  expect(res.status).toBe(201);
  const after = (await res.json()) as League;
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
      emailVerified: false,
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

/** The address of the link in an email, split into the page and its token. */
function linkIn(message: EmailMessage | undefined) {
  const link = message?.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error("the email has no link");
  const url = new URL(link);
  return { origin: url.origin, page: url.pathname, token: url.searchParams.get("token") ?? "" };
}

const meOf = async (user: Browser) => (await (await user.get("/api/v1/me")).json()) as Me;

describe("confirming an email address", () => {
  it("emails a link at sign-up, and opening it confirms the address", async () => {
    const ana = await signedUp("Ana");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("ana@example.com");
    expect(sent[0]?.subject).toBe("Confirm your email for tmmaculate");
    const link = linkIn(sent[0]);
    expect(link.origin).toBe(TEST_ORIGIN);
    expect(link.page).toBe("/verify-email");
    expect((await meOf(ana)).emailVerified).toBe(false);

    // The page the link opens makes this request; it needs no session.
    const verify = await browser().get(`/api/auth/verify-email?token=${link.token}`);
    expect(verify.status).toBe(200);
    expect((await meOf(ana)).emailVerified).toBe(true);
  });

  it("does not hold a new account back until then", async () => {
    const ana = await signedUp("Ana");
    await leagueOf(ana);
    expect((await ana.get("/api/v1/leagues")).status).toBe(200);
  });

  it("refuses a link that was altered", async () => {
    const ana = await signedUp("Ana");
    const { token } = linkIn(sent[0]);
    const altered = `${token.slice(0, -2)}${token.endsWith("AA") ? "BB" : "AA"}`;
    expect((await ana.get(`/api/auth/verify-email?token=${altered}`)).status).toBe(401);
    expect((await meOf(ana)).emailVerified).toBe(false);
  });

  it("sends the link again on request, until the address is confirmed", async () => {
    const ana = await signedUp("Ana");
    const again = await ana.post("/api/auth/send-verification-email", {
      email: "ana@example.com",
    });
    expect(again.status).toBe(200);
    expect(sent).toHaveLength(2);

    await ana.get(`/api/auth/verify-email?token=${linkIn(sent[1]).token}`);
    const afterwards = await ana.post("/api/auth/send-verification-email", {
      email: "ana@example.com",
    });
    expect(afterwards.status).toBe(400);
    expect(sent).toHaveLength(2);
  });

  it("only sends it to your own address", async () => {
    const ana = await signedUp("Ana");
    await signedUp("Ben");
    sent.length = 0;
    const res = await ana.post("/api/auth/send-verification-email", {
      email: "ben@example.com",
    });
    expect(res.status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("links back to the dev server when that is where the person signed up", async () => {
    const res = await browser().postFrom(DEV_ORIGIN, "/api/auth/sign-up/email", {
      name: "Ana",
      email: "ana@example.com",
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(linkIn(sent[0]).origin).toBe(DEV_ORIGIN);
  });
});

describe("resetting a forgotten password", () => {
  const NEW_PASSWORD = "a brand new password";

  async function requestReset(email: string) {
    const res = await browser().post("/api/auth/request-password-reset", { email });
    return { status: res.status, body: await res.json() };
  }

  it("emails a link that lets the person choose a new password", async () => {
    await signedUp("Ana");
    sent.length = 0;

    expect((await requestReset("ana@example.com")).status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("ana@example.com");
    expect(sent[0]?.subject).toBe("Reset your tmmaculate password");
    const link = linkIn(sent[0]);
    expect(link.origin).toBe(TEST_ORIGIN);
    expect(link.page).toBe("/reset-password");

    const reset = await browser().post("/api/auth/reset-password", {
      token: link.token,
      newPassword: NEW_PASSWORD,
    });
    expect(reset.status).toBe(200);

    const signIn = (password: string) =>
      browser().post("/api/auth/sign-in/email", { email: "ana@example.com", password });
    expect((await signIn(PASSWORD)).status).toBe(401);
    expect((await signIn(NEW_PASSWORD)).status).toBe(200);
  });

  it("answers the same whether or not the address has an account", async () => {
    await signedUp("Ana");
    sent.length = 0;

    const known = await requestReset("ana@example.com");
    const unknown = await requestReset("nobody@example.com");
    expect(unknown).toEqual(known);
    expect(sent.map((message) => message.to)).toEqual(["ana@example.com"]);
  });

  it("signs the account out everywhere", async () => {
    const ana = await signedUp("Ana");
    await requestReset("ana@example.com");
    await browser().post("/api/auth/reset-password", {
      token: linkIn(sent.at(-1)).token,
      newPassword: NEW_PASSWORD,
    });
    expect((await ana.get("/api/v1/me")).status).toBe(401);
  });

  it("works once per link, and not with a made-up one", async () => {
    await signedUp("Ana");
    await requestReset("ana@example.com");
    const { token } = linkIn(sent.at(-1));
    const reset = (newPassword: string, withToken = token) =>
      browser().post("/api/auth/reset-password", { token: withToken, newPassword });

    expect((await reset(NEW_PASSWORD, "made-up-token")).status).toBe(400);
    expect((await reset("short")).status).toBe(400);
    expect((await reset(NEW_PASSWORD)).status).toBe(200);
    expect((await reset("yet another password")).status).toBe(400);

    const signIn = await browser().post("/api/auth/sign-in/email", {
      email: "ana@example.com",
      password: "yet another password",
    });
    expect(signIn.status).toBe(401);
  });

  it("counts as confirming the address, since the link went to its inbox", async () => {
    await signedUp("Ana");
    await requestReset("ana@example.com");
    await browser().post("/api/auth/reset-password", {
      token: linkIn(sent.at(-1)).token,
      newPassword: NEW_PASSWORD,
    });

    const ana = browser();
    await ana.post("/api/auth/sign-in/email", { email: "ana@example.com", password: NEW_PASSWORD });
    expect((await meOf(ana)).emailVerified).toBe(true);
  });

  it("is refused from another site's page", async () => {
    await signedUp("Ana");
    sent.length = 0;
    const res = await browser().postFrom("https://evil.example", "/api/auth/reset-password", {
      token: "anything",
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(403);
  });
});

describe("changing your display name", () => {
  const rename = (user: Browser, name: unknown) => user.post("/api/auth/update-user", { name });

  it("shows the new name to you and to the people in your leagues", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const ben = await joined("Ben", league);

    expect((await rename(ana, "Ana Lima")).status).toBe(200);

    expect((await meOf(ana)).name).toBe("Ana Lima");
    const seen = (await (await ben.get(`/api/v1/leagues/${league.id}`)).json()) as League;
    expect(seen.teams[0]?.owner.name).toBe("Ana Lima");
    const invite = await browser().get(`/api/v1/invites/${league.inviteCode}`);
    expect(((await invite.json()) as { commissionerName: string }).commissionerName).toBe(
      "Ana Lima",
    );
  });

  it("tidies spaces, and refuses a name that is blank or too long", async () => {
    const ana = await signedUp("Ana");

    expect((await rename(ana, "  Ana   Lima ")).status).toBe(200);
    expect((await meOf(ana)).name).toBe("Ana Lima");

    expect((await rename(ana, "   ")).status).toBe(400);
    expect((await rename(ana, "x".repeat(61))).status).toBe(400);
    expect((await rename(ana, "x".repeat(60))).status).toBe(200);
    expect((await rename(browser(), "Nobody")).status).toBe(401);
  });

  it("holds sign-up to the same rule", async () => {
    const signUp = (name: string) =>
      browser().post("/api/auth/sign-up/email", {
        name,
        email: "ana@example.com",
        password: PASSWORD,
      });
    expect((await signUp("   ")).status).toBe(400);
    expect((await signUp("x".repeat(61))).status).toBe(400);

    const ana = browser();
    await ana.post("/api/auth/sign-up/email", {
      name: " Ana ",
      email: "ana@example.com",
      password: PASSWORD,
    });
    expect((await meOf(ana)).name).toBe("Ana");
  });

  it("is refused from another site's page", async () => {
    const ana = await signedUp("Ana");
    const res = await ana.postFrom("https://evil.example", "/api/auth/update-user", {
      name: "Hacked",
    });
    expect(res.status).toBe(403);
    expect((await meOf(ana)).name).toBe("Ana");
  });
});

describe("changing your password while signed in", () => {
  const NEW_PASSWORD = "a brand new password";
  const change = (user: Browser, currentPassword: string, newPassword: string) =>
    user.post("/api/auth/change-password", {
      currentPassword,
      newPassword,
      revokeOtherSessions: true,
    });
  const signIn = async (password: string) => {
    const user = browser();
    const res = await user.post("/api/auth/sign-in/email", {
      email: "ana@example.com",
      password,
    });
    return { user, status: res.status };
  };

  it("needs the current password, and replaces it", async () => {
    const ana = await signedUp("Ana");

    expect((await change(ana, "not my password", NEW_PASSWORD)).status).toBe(400);
    expect((await change(ana, PASSWORD, "short")).status).toBe(400);
    expect((await signIn(PASSWORD)).status).toBe(200);

    expect((await change(ana, PASSWORD, NEW_PASSWORD)).status).toBe(200);
    expect((await signIn(PASSWORD)).status).toBe(401);
    expect((await signIn(NEW_PASSWORD)).status).toBe(200);
  });

  it("keeps this browser signed in and signs out the others", async () => {
    const ana = await signedUp("Ana");
    const { user: phone } = await signIn(PASSWORD);
    expect((await phone.get("/api/v1/me")).status).toBe(200);

    expect((await change(ana, PASSWORD, NEW_PASSWORD)).status).toBe(200);

    expect((await ana.get("/api/v1/me")).status).toBe(200);
    expect((await phone.get("/api/v1/me")).status).toBe(401);
  });

  it("is only for someone signed in, on this site", async () => {
    expect((await change(browser(), PASSWORD, NEW_PASSWORD)).status).toBe(401);

    const ana = await signedUp("Ana");
    const res = await ana.postFrom("https://evil.example", "/api/auth/change-password", {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(403);
    expect((await signIn(PASSWORD)).status).toBe(200);
  });
});

describe("changing your email address", () => {
  const change = (user: Browser, newEmail: string, password = PASSWORD) =>
    user.post("/api/auth/change-email", { newEmail, password });
  const emailOf = async (user: Browser) =>
    ((await (await user.get("/api/v1/me")).json()) as { email: string; emailVerified: boolean })
      .email;

  it("needs the password, and someone signed in", async () => {
    const ana = await signedUp("Ana");
    const wrong = await change(ana, "new@example.com", "not my password");
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({ code: "INVALID_PASSWORD" });
    expect((await ana.post("/api/auth/change-email", { newEmail: "new@example.com" })).status).toBe(
      400,
    );
    expect((await change(browser(), "new@example.com")).status).toBe(401);
    expect(await emailOf(ana)).toBe("ana@example.com");
  });

  it("changes a confirmed address when the link sent to the new one is opened", async () => {
    const ana = await signedUp("Ana");
    await ana.get(`/api/auth/verify-email?token=${linkIn(sent.at(-1)).token}`);
    sent.length = 0;

    expect((await change(ana, "new@example.com")).status).toBe(200);
    expect(sent.map((email) => email.to)).toEqual(["new@example.com"]);
    // Nothing has changed until the new inbox is shown to be hers.
    expect(await emailOf(ana)).toBe("ana@example.com");

    expect(
      (await ana.get(`/api/auth/verify-email?token=${linkIn(sent.at(-1)).token}`)).status,
    ).toBe(200);
    expect(await (await ana.get("/api/v1/me")).json()).toMatchObject({
      email: "new@example.com",
      emailVerified: true,
    });
    // She signs in with the new address from now on.
    const again = browser();
    expect(
      (
        await again.post("/api/auth/sign-in/email", {
          email: "new@example.com",
          password: PASSWORD,
        })
      ).status,
    ).toBe(200);
  });

  it("changes an address nobody confirmed at once, and asks to confirm the new one", async () => {
    const ana = await signedUp("Ana");
    sent.length = 0;
    expect((await change(ana, "new@example.com")).status).toBe(200);
    expect(await emailOf(ana)).toBe("new@example.com");
    expect(sent.map((email) => email.to)).toEqual(["new@example.com"]);
  });

  it("does not take an address another account has, and does not say so", async () => {
    const ana = await signedUp("Ana");
    await signedUp("Ben");
    sent.length = 0;
    expect((await change(ana, "ben@example.com")).status).toBe(200);
    expect(sent).toEqual([]);
    expect(await emailOf(ana)).toBe("ana@example.com");
  });
});

describe("an installation with no mail server", () => {
  it("says so, sends nothing, and cannot reset passwords", async () => {
    const instance = async (target: typeof app) =>
      (await target.request("/api/v1/instance")).json();
    expect(await instance(appWithoutEmail)).toEqual({ emailEnabled: false, signUp: "open" });
    expect(await instance(app)).toEqual({ emailEnabled: true, signUp: "open" });

    const ana = browser(appWithoutEmail);
    const signUp = await ana.post("/api/auth/sign-up/email", {
      name: "Ana",
      email: "ana@example.com",
      password: PASSWORD,
    });
    expect(signUp.status).toBe(200);
    expect((await ana.get("/api/v1/me")).status).toBe(200);

    const reset = await ana.post("/api/auth/request-password-reset", {
      email: "ana@example.com",
    });
    expect(reset.status).toBe(400);
    const resend = await ana.post("/api/auth/send-verification-email", {
      email: "ana@example.com",
    });
    expect(resend.status).toBe(400);
    expect(sent).toHaveLength(0);
  });
});

describe("an installation where sign-up is by invitation", () => {
  const instance = async () =>
    (await (await appByInvite.request("/api/v1/instance")).json()) as { signUp: string };
  /** Signs up as someone who came from an invite link with this code, or from nowhere. */
  const signUp = (name: string, inviteCode?: string) =>
    appByInvite.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        origin: TEST_ORIGIN,
        "content-type": "application/json",
        ...(inviteCode === undefined ? {} : { "x-invite-code": inviteCode }),
      },
      body: JSON.stringify({
        name,
        email: `${name.toLowerCase()}@example.com`,
        password: PASSWORD,
      }),
    });
  const accounts = () => db.$count(users);

  it("lets the first person in, or nobody could ever start", async () => {
    expect(await instance()).toEqual({ emailEnabled: false, signUp: "open" });

    expect((await signUp("Ana")).status).toBe(200);

    expect(await instance()).toEqual({ emailEnabled: false, signUp: "invite" });
  });

  it("turns away everyone after that who has no invite that works", async () => {
    const ana = browser(appByInvite);
    await ana.post("/api/auth/sign-up/email", {
      name: "Ana",
      email: "ana@example.com",
      password: PASSWORD,
    });
    const league = await leagueOf({ ...ana, id: "" });

    const refused = await signUp("Ben");
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
      code: "INVITE_REQUIRED",
      message: expect.stringContaining("by invitation"),
    });
    expect((await signUp("Ben", "not-a-real-code")).status).toBe(403);
    expect((await signUp("Ben", "")).status).toBe(403);
    expect(await accounts()).toBe(1);

    // The link to a season that is over invites nobody.
    await db.update(leagues).set({ endedAt: new Date() }).where(eq(leagues.id, league.id));
    expect((await signUp("Ben", league.inviteCode)).status).toBe(403);
    expect(await accounts()).toBe(1);
  });

  it("lets in someone who signs up from a league's invite link", async () => {
    const ana = browser(appByInvite);
    await ana.post("/api/auth/sign-up/email", {
      name: "Ana",
      email: "ana@example.com",
      password: PASSWORD,
    });
    const league = await leagueOf({ ...ana, id: "" });

    expect((await signUp("Ben", league.inviteCode)).status).toBe(200);

    expect(await accounts()).toBe(2);
  });

  it("lets in someone who signs up from a link that hands them a team", async () => {
    const ana = browser(appByInvite);
    await ana.post("/api/auth/sign-up/email", {
      name: "Ana",
      email: "ana@example.com",
      password: PASSWORD,
    });
    const league = await leagueOf({ ...ana, id: "" });
    expect((await signUp("Ben", league.inviteCode)).status).toBe(200);
    const [team] = await db
      .update(fantasyTeams)
      .set({ handoverCode: "take-this-team" })
      .where(eq(fantasyTeams.leagueId, league.id))
      .returning({ id: fantasyTeams.id });
    expect(team).toBeDefined();

    expect((await signUp("Cy", "take-this-team")).status).toBe(200);
  });

  it("still holds a name to the rule before it looks at the invite", async () => {
    await signUp("Ana");
    const res = await signUp("x".repeat(61));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_NAME" });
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
          season: seasonAt(new Date()),
          ended: false,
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
    const scoringRules = {
      weights: { points: 1, blocks: 4.5 },
      bonuses: [
        {
          name: "5x5",
          points: 10,
          required: 5,
          conditions: ["points", "rebounds", "assists", "steals", "blocks"].map((stat) => ({
            stat,
            atLeast: 5,
          })),
        },
      ],
    };
    const league = await leagueOf(ana, { maxTeams: 4, scoringRules });
    expect(league).toMatchObject({ maxTeams: 4, scoringRules });
  });

  it("refuses names that are blank and rules it does not understand", async () => {
    const ana = await signedUp("Ana");
    const blank = await ana.post("/api/v1/leagues", { name: "   ", teamName: "Bricklayers" });
    expect(blank.status).toBe(400);

    const badRules = await ana.post("/api/v1/leagues", {
      name: "League",
      teamName: "Team",
      scoringRules: { weights: { dunks: 2 }, bonuses: [] },
    });
    expect(badRules.status).toBe(400);

    // A bonus that asks for more conditions than it has could never be earned.
    const badBonus = await ana.post("/api/v1/leagues", {
      name: "League",
      teamName: "Team",
      scoringRules: {
        weights: { points: 1 },
        bonuses: [
          {
            name: "Impossible",
            points: 5,
            required: 2,
            conditions: [{ stat: "points", atLeast: 40 }],
          },
        ],
      },
    });
    expect(badBonus.status).toBe(400);
    expect(((await badBonus.json()) as ApiError).error.issues).toEqual([
      {
        path: "scoringRules.bonuses.0.required",
        message: "A bonus cannot require more conditions than it has.",
      },
    ]);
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

    const after = (await (await ben.get(`/api/v1/leagues/${league.id}`)).json()) as League;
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
      scoringRules: {
        weights: { points: 1, turnovers: -2 },
        bonuses: [
          {
            name: "40-point game",
            points: 2.5,
            required: 1,
            conditions: [{ stat: "points", atLeast: 40 }],
          },
        ],
      },
    });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({
      name: "Saturday Morning Hoops",
      maxTeams: 12,
      scoringRules: {
        weights: { points: 1, turnovers: -2 },
        bonuses: [
          {
            name: "40-point game",
            points: 2.5,
            required: 1,
            conditions: [{ stat: "points", atLeast: 40 }],
          },
        ],
      },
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
    const { inviteCode } = (await res.json()) as League;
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

    const byOwner = (await (await ben.patch(bensTeam, { name: "Swish" })).json()) as League;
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
    const after = (await (await ana.get(`/api/v1/leagues/${league.id}`)).json()) as League;
    expect(after.teams.map((t) => t.owner.name)).toEqual(["Ana"]);
  });

  it("hands the league to another member, who then runs it", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const ben = await joined("Ben", league);
    const cy = await signedUp("Cy");
    const path = `/api/v1/leagues/${league.id}`;

    expect((await ben.put(`${path}/commissioner`, { userId: ben.id })).status).toBe(403);
    // Someone with no team in the league cannot run it.
    expect(await errorCode(await ana.put(`${path}/commissioner`, { userId: cy.id }))).toBe(
      "conflict",
    );

    const handed = await ana.put(`${path}/commissioner`, { userId: ben.id });
    expect(handed.status).toBe(200);
    expect(((await handed.json()) as League).commissionerId).toBe(ben.id);
    // Ana is a member like any other now, and Ben has the settings.
    expect((await ana.patch(path, { name: "Mine again" })).status).toBe(403);
    expect((await ben.patch(path, { name: "Ben's league" })).status).toBe(200);
    // So she can leave, which a commissioner cannot.
    expect((await ana.delete(`${path}/teams/${league.teams[0]?.id}`)).status).toBe(204);
  });

  it("hands a team to a new owner by a link that works once", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const ben = await joined("Ben", league, "Airballs");
    const cy = await signedUp("Cy");
    const dee = await signedUp("Dee");
    const path = `/api/v1/leagues/${league.id}`;
    const handover = `${path}/teams/${ben.teamId}/handover`;
    const codeOf = (body: League) =>
      body.teams.find((team) => team.id === ben.teamId)?.handoverCode ?? null;

    expect((await ben.post(handover)).status).toBe(403);
    // Her own team goes with the league, not by a link.
    expect(await errorCode(await ana.post(`${path}/teams/${league.teams[0]?.id}/handover`))).toBe(
      "conflict",
    );

    const first = codeOf((await (await ana.post(handover)).json()) as League);
    const code = codeOf((await (await ana.post(handover)).json()) as League);
    expect(code).not.toBeNull();
    expect(code).not.toBe(first);
    // Only the commissioner sees it.
    expect(codeOf((await (await ben.get(path)).json()) as League)).toBeNull();
    // A new link replaced the first.
    expect((await cy.get(`/api/v1/handovers/${first}`)).status).toBe(404);

    expect(await (await app.request(`/api/v1/handovers/${code}`)).json()).toEqual({
      leagueId: league.id,
      leagueName: "Friday Night Hoops",
      team: { id: ben.teamId, name: "Airballs" },
      ownerName: "Ben",
      isMember: false,
    });
    // Someone who has a team in the league cannot take a second.
    expect(await errorCode(await ana.post(`/api/v1/handovers/${code}/accept`))).toBe("conflict");

    const taken = await cy.post(`/api/v1/handovers/${code}/accept`);
    expect(taken.status).toBe(200);
    const after = (await taken.json()) as League;
    expect(after.teams.map((team) => [team.name, team.owner.name])).toEqual([
      ["Bricklayers", "Ana"],
      ["Airballs", "Cy"],
    ]);
    // The team is the same team; Ben is out, and the link is spent.
    expect(after.teams[1]?.id).toBe(ben.teamId);
    expect((await ben.get(path)).status).toBe(404);
    expect((await dee.post(`/api/v1/handovers/${code}/accept`)).status).toBe(404);

    // A link that was taken back leads nowhere.
    const again = codeOf((await (await ana.post(handover)).json()) as League);
    expect(codeOf((await (await ana.delete(handover)).json()) as League)).toBeNull();
    expect((await dee.post(`/api/v1/handovers/${again}/accept`)).status).toBe(404);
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

describe("API tokens", () => {
  /** A script: no cookies and no Origin, only the token. */
  const script = (token: string) => {
    const request = (method: string, path: string, body?: unknown) =>
      app.request(path, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    return {
      get: (path: string) => request("GET", path),
      post: (path: string, body?: unknown) => request("POST", path, body),
      delete: (path: string) => request("DELETE", path),
    };
  };
  const made = async (user: Browser, name: string, access: TokenAccess) => {
    const res = await user.post("/api/v1/me/tokens", { name, access });
    expect(res.status).toBe(201);
    return (await res.json()) as NewApiToken;
  };
  const listed = async (user: Browser) =>
    (await (await user.get("/api/v1/me/tokens")).json()) as ApiToken[];

  it("are made on an account, shown once, and sign a script in as their owner", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const made1 = await made(ana, "Discord bot", "read");
    expect(made1.token).toMatch(/^tmm_[\w-]{43}$/);
    expect(made1).toMatchObject({
      name: "Discord bot",
      access: "read",
      ending: made1.token.slice(-4),
      lastUsedAt: null,
    });
    // The list never has the token itself.
    const { token: _, ...kept } = made1;
    expect(await listed(ana)).toEqual([kept]);

    const bot = script(made1.token);
    const me = await bot.get("/api/v1/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ id: ana.id, name: "Ana" });
    const mine = (await (await bot.get("/api/v1/leagues")).json()) as {
      leagues: { id: number }[];
    };
    expect(mine.leagues.map((one) => one.id)).toEqual([league.id]);
    // Using it is written down.
    expect((await listed(ana))[0]?.lastUsedAt).not.toBeNull();
  });

  it("change nothing when they were made to read, and anything their owner can otherwise", async () => {
    const ana = await signedUp("Ana");
    const league = await leagueOf(ana);
    const reader = script((await made(ana, "Reader", "read")).token);
    const writer = script((await made(ana, "Writer", "write")).token);
    const base = `/api/v1/leagues/${league.id}`;

    const refused = await reader.post(`${base}/feed/posts`, { body: "Hello" });
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toBe(
      "This API token can only read. Make one that can also write on your account page.",
    );
    expect((await reader.get(`${base}/feed`)).status).toBe(200);

    expect((await writer.post(`${base}/feed/posts`, { body: "Hello" })).status).toBe(201);
    const feed = (await (await reader.get(`${base}/feed`)).json()) as LeagueFeed;
    expect(feed.items.map((item) => (item.kind === "post" ? item.post.author.name : ""))).toEqual([
      "Ana",
    ]);
  });

  it("are refused when wrong or revoked, whatever cookies come along", async () => {
    const ana = await signedUp("Ana");
    const ben = await signedUp("Ben");
    const token = await made(ana, "Bot", "write");
    const bot = script(token.token);

    const wrong = await script("tmm_not-a-token").get("/api/v1/me");
    expect(wrong.status).toBe(401);
    expect(await errorCode(wrong)).toBe("unauthenticated");
    expect((await script("something-else").get("/api/v1/me")).status).toBe(401);

    // Only its owner can revoke it.
    expect((await ben.delete(`/api/v1/me/tokens/${token.id}`)).status).toBe(404);
    expect(await listed(ben)).toEqual([]);
    expect((await bot.get("/api/v1/me")).status).toBe(200);
    expect((await ana.delete(`/api/v1/me/tokens/${token.id}`)).status).toBe(204);
    expect((await bot.get("/api/v1/me")).status).toBe(401);
    expect(await listed(ana)).toEqual([]);
  });

  it("cannot make or revoke tokens, and an account keeps ten", async () => {
    const ana = await signedUp("Ana");
    const first = await made(ana, "Bot", "write");
    const bot = script(first.token);
    for (const res of [
      await bot.get("/api/v1/me/tokens"),
      await bot.post("/api/v1/me/tokens", { name: "Another", access: "write" }),
      await bot.delete(`/api/v1/me/tokens/${first.id}`),
    ]) {
      expect(res.status).toBe(403);
    }
    expect(await listed(ana)).toHaveLength(1);

    for (let count = 2; count <= 10; count++) await made(ana, `Bot ${count}`, "read");
    const tooMany = await ana.post("/api/v1/me/tokens", { name: "One more", access: "read" });
    expect(tooMany.status).toBe(409);
    expect((await ana.post("/api/v1/me/tokens", { name: " ", access: "read" })).status).toBe(400);
    expect((await ana.post("/api/v1/me/tokens", { name: "Bot", access: "all" })).status).toBe(400);
  });

  it("can be made for one league, and then reach nothing outside it", async () => {
    const ana = await signedUp("Ana");
    const ben = await signedUp("Ben");
    const league = await leagueOf(ana);
    const other = await leagueOf(ana, { name: "Another" });
    const later = await leagueOf(ana, { name: "Next year" });
    const bens = await leagueOf(ben);
    const path = (id: number) => `/api/v1/leagues/${id}`;

    // Only for a league its owner is in.
    const refused = await ana.post("/api/v1/me/tokens", {
      name: "Bot",
      access: "write",
      leagueId: bens.id,
    });
    expect(refused.status).toBe(404);

    const res = await ana.post("/api/v1/me/tokens", {
      name: "Bot",
      access: "write",
      leagueId: league.id,
    });
    expect(res.status).toBe(201);
    const token = (await res.json()) as NewApiToken;
    expect(token.league).toEqual({ id: league.id, name: "Friday Night Hoops" });
    expect(await listed(ana)).toMatchObject([{ league: { id: league.id } }]);
    expect((await made(ana, "Everywhere", "read")).league).toBeNull();

    const bot = script(token.token);
    expect((await bot.get(path(league.id))).status).toBe(200);
    expect((await bot.get(`${path(league.id)}/feed`)).status).toBe(200);
    expect((await bot.post(`${path(league.id)}/feed/posts`, { body: "Hello" })).status).toBe(201);
    expect((await bot.get("/api/v1/me")).status).toBe(200);
    for (const outside of [
      await bot.get(path(other.id)),
      await bot.get(`${path(other.id)}/feed`),
      await bot.get("/api/v1/leagues"),
      await bot.post("/api/v1/leagues", { name: "Mine", teamName: "Bots" }),
      await bot.get("/api/v1/me/emails"),
    ]) {
      expect(outside.status).toBe(403);
      expect(await errorCode(outside)).toBe("forbidden");
    }

    // The league's other seasons are the same league.
    expect((await bot.get(path(later.id))).status).toBe(403);
    await db.execute(
      sql`update leagues set previous_league_id = ${league.id} where id = ${later.id}`,
    );
    expect((await bot.get(path(later.id))).status).toBe(200);

    // It goes with the league.
    expect((await ana.delete(path(later.id))).status).toBe(204);
    expect((await ana.delete(path(league.id))).status).toBe(204);
    expect((await bot.get("/api/v1/me")).status).toBe(401);
  });

  it("go when the account does, and are slowed down after 120 requests in a minute", async () => {
    let clock = new Date("2026-12-07T12:00:00Z");
    const timed = createApp({
      ...deps,
      tokens: createTokenService(db, () => clock),
      emails: createEmailSettingsService(db),
    });
    const ana = await signedUp("Ana");
    const token = await made(ana, "Bot", "read");
    const ask = () =>
      timed.request("/api/v1/me", { headers: { authorization: `Bearer ${token.token}` } });
    for (let count = 1; count <= 120; count++) expect((await ask()).status).toBe(200);
    const slowed = await ask();
    expect(slowed.status).toBe(429);
    expect(await errorCode(slowed)).toBe("rate_limited");
    expect(slowed.headers.get("retry-after")).toBe("60");
    // The next minute is a new one.
    clock = new Date("2026-12-07T12:01:00Z");
    expect((await ask()).status).toBe(200);

    await db.execute(sql`delete from users where id = ${ana.id}`);
    expect((await ask()).status).toBe(401);
  });
});
