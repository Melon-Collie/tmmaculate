import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Bonus, ScoringRules } from "@tmmaculate/scoring";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.tsx";
import type {
  ApiToken,
  Draft,
  DraftPick,
  FeedComment,
  FeedItem,
  Invite,
  League,
  LeagueDraft,
  LeagueFeed,
  LeagueHistory,
  LeaguePlayer,
  LeagueSchedule,
  LeagueScores,
  LeagueStandings,
  LeagueSummary,
  LeagueTrades,
  LeagueWaivers,
  LineupCandidate,
  LineupWeek,
  Matchup,
  MatchupDetail,
  Me,
  PlayerDetail,
  TeamLineup,
  TeamRoster,
  Trade,
  WaiverClaim,
  WeekForecast,
} from "./api.ts";
import { describeTipoff } from "./lineups.ts";
import { formatChance, headline } from "./matchups.tsx";
import { clockText } from "./pages/DraftPage.tsx";
import { ordinal, projectedFrom } from "./players.tsx";
import { describeClock } from "./playing.tsx";
import { describeTrigger } from "./scoring.tsx";
import { safeNext } from "./session.ts";

const ANA: Me = { id: "u-ana", name: "Ana", email: "ana@example.com", emailVerified: true };
const BEN: Me = { id: "u-ben", name: "Ben", email: "ben@example.com", emailVerified: true };
const NEW_ANA: Me = { ...ANA, emailVerified: false };

const LEAGUE: League = {
  id: 7,
  name: "Friday Night Hoops",
  sport: "nba",
  season: 2027,
  endedAt: null,
  seasons: [{ leagueId: 7, season: 2027 }],
  keepers: 0,
  tiebreaker: "points",
  tradeReview: "none",
  tradeReviewHours: 24,
  tradeDeadline: null,
  waivers: "none",
  freeAgents: "open",
  waiverDays: 2,
  waiverHour: 8,
  faabBudget: 100,
  maxTeams: 10,
  rosterSize: 2,
  lineupSlots: { G: 1, F: 0, C: 1, UTIL: 0 },
  scoringRules: {
    weights: { points: 1, rebounds: 1.2, turnovers: -1 },
    bonuses: [
      {
        name: "40-point game",
        points: 2,
        required: 1,
        conditions: [{ stat: "points", atLeast: 40 }],
      },
    ],
  },
  commissionerId: ANA.id,
  inviteCode: "pZ3kq0Vt8sXw",
  createdAt: "2026-12-05T12:00:00.000Z",
  hasSchedule: false,
  draftStatus: null,
  teams: [
    {
      id: 1,
      name: "Bricklayers",
      owner: { id: ANA.id, name: "Ana" },
      playerCount: 1,
      handoverCode: null,
    },
    {
      id: 2,
      name: "Airballs",
      owner: { id: BEN.id, name: "Ben" },
      playerCount: 0,
      handoverCode: null,
    },
  ],
};

const THIS_WEEK: LineupWeek = {
  start: "2026-11-30",
  end: "2026-12-06",
  closesAt: "2026-12-07T17:00:00.000Z",
  closed: false,
  previous: "2026-11-23",
  next: null,
};

const SCORES: LeagueScores = {
  week: THIS_WEEK,
  teams: [
    { id: 2, name: "Airballs", owner: { id: BEN.id, name: "Ben" }, total: 25, locked: 1, slots: 2 },
    {
      id: 1,
      name: "Bricklayers",
      owner: { id: ANA.id, name: "Ana" },
      total: 0,
      locked: 0,
      slots: 2,
    },
  ],
};

const NO_SCHEDULE: LeagueSchedule = {
  weeks: [],
  playoffs: null,
  currentWeek: "2026-11-30",
  canEdit: true,
  canDiscard: false,
};

const NO_TRADES: Omit<LeagueTrades, "myTeamId"> = {
  trades: [],
  tradeReview: "none",
  tradeReviewHours: 24,
  tradeDeadline: null,
  closed: null,
};

const SUMMARY: LeagueSummary = {
  id: 7,
  name: "Friday Night Hoops",
  sport: "nba",
  season: 2027,
  ended: false,
  maxTeams: 10,
  teamCount: 2,
  commissionerId: ANA.id,
  myTeam: { id: 1, name: "Bricklayers" },
};

const INVITE: Invite = {
  leagueId: 7,
  name: "Friday Night Hoops",
  sport: "nba",
  maxTeams: 10,
  teamCount: 2,
  commissionerName: "Ana",
  isMember: false,
};

const feedOf = (items: FeedItem[], more: Partial<LeagueFeed> = {}): LeagueFeed => ({
  items,
  nextBefore: null,
  canWrite: true,
  ...more,
});
/** What every feed item has besides its subject: here, nothing under it yet. */
const QUIET = { reactions: [], commentCount: 0, comments: [] };
const ADDED: FeedItem = {
  ...QUIET,
  id: 1,
  at: "2026-12-04T18:00:00.000Z",
  kind: "move",
  move: {
    kind: "add",
    team: { id: 1, name: "Bricklayers" },
    player: { id: 11, name: "Sam Fixture" },
    dropped: null,
    bid: null,
    byCommissioner: false,
  },
};
const DROPPED: FeedItem = {
  ...QUIET,
  id: 2,
  at: "2026-12-05T18:00:00.000Z",
  kind: "move",
  move: {
    kind: "drop",
    team: { id: 2, name: "Airballs" },
    player: { id: 13, name: "Kit Unreal" },
    dropped: null,
    bid: null,
    byCommissioner: true,
  },
};
const POSTED: FeedItem = {
  ...QUIET,
  id: 3,
  at: "2026-12-05T19:00:00.000Z",
  kind: "post",
  post: {
    author: { id: BEN.id, name: "Ben", team: { id: 2, name: "Airballs" } },
    body: "Who wants my bench?",
    mentions: [],
    editedAt: null,
    canRemove: false,
    canEdit: false,
  },
};
const commentBy = (
  id: number,
  me: Me,
  body: string,
  more: Partial<FeedComment> = {},
): FeedComment => ({
  id,
  author: { id: me.id, name: me.name, team: null },
  body,
  mentions: [],
  replyTo: null,
  at: "2026-12-05T20:00:00.000Z",
  editedAt: null,
  reactions: [],
  canRemove: false,
  canEdit: false,
  ...more,
});

const unauthenticated = () =>
  Response.json(
    { error: { code: "unauthenticated", message: "Sign in to do that." } },
    { status: 401 },
  );

type Answer = (body: unknown, headers: Record<string, string>) => Response | Promise<Response>;

/** Shows the address bar, so a test can check where the app has gone. */
function Where() {
  const { pathname, search } = useLocation();
  return <span data-testid="address">{pathname + search}</span>;
}
const address = () => screen.getByTestId("address").textContent;

const noEmail = { "GET /api/v1/instance": () => Response.json({ emailEnabled: false }) };
const authError = (code: string, message: string, status = 400) =>
  Response.json({ code, message }, { status });

/**
 * Opens the app at `path` against a fake API: `answers` maps "METHOD /url" to
 * a response. Returns the requests made that had a body. The installation can
 * send email unless an answer says otherwise.
 */
function open(path: string, given: Record<string, Answer>) {
  const answers: Record<string, Answer> = {
    "GET /api/v1/instance": () => Response.json({ emailEnabled: true }),
    "GET /api/v1/me/tokens": () => Response.json([]),
    "GET /api/v1/leagues": () => Response.json({ leagues: [] }),
    "GET /api/v1/me/emails": () =>
      Response.json({ onTheClock: true, tradeOffer: true, claimsSettled: true }),
    "GET /api/v1/leagues/7/scores": () => Response.json(SCORES),
    "GET /api/v1/leagues/7/schedule": () => Response.json(NO_SCHEDULE),
    ...given,
  };
  const sent: { request: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const request = `${init.method ?? "GET"} ${url}`;
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    if (body !== undefined) sent.push({ request, body });
    // Every league page asks for its trades and its feed, and a week being played for its
    // forecast; most tests are not about them.
    const answer =
      answers[request] ??
      (/^GET \/api\/v1\/leagues\/\d+\/trades$/.test(request)
        ? () => Response.json({ ...NO_TRADES, myTeamId: 1 })
        : /^GET \/api\/v1\/leagues\/\d+\/feed$/.test(request)
          ? () => Response.json(feedOf([]))
          : /^GET \/api\/v1\/leagues\/\d+\/forecast\/record$/.test(request)
            ? () =>
                Response.json({
                  matchups: 0,
                  favorites: { matchups: 0, won: 0 },
                  bands: [],
                  scoreError: null,
                })
            : /^GET \/api\/v1\/leagues\/\d+\/forecast$/.test(request)
              ? () => Response.json({ week: "", teams: [], matchups: [] })
              : undefined);
    if (!answer) throw new Error(`The test has no answer for ${request}`);
    return answer(body, (init.headers ?? {}) as Record<string, string>);
  });

  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <App />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { sent, user: userEvent.setup() };
}

/** Turns commissioner mode on, by the button the page on screen offers for it. */
const actAsCommissioner = async (user: ReturnType<typeof userEvent.setup>, label: string) =>
  user.click(await screen.findByRole("button", { name: label }));

afterEach(() => {
  cleanup();
  // Commissioner mode is kept for the tab.
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  FakeStream.made.length = 0;
});

/**
 * What a browser's EventSource is to the app, with the server's side in the
 * test's hands. The tests' browser has none, so only a test that puts this
 * in its place gets live updates.
 */
class FakeStream {
  static readonly CLOSED = 2;
  /** Every stream opened in the test, oldest first. */
  static made: FakeStream[] = [];
  static get open() {
    return FakeStream.made.filter((stream) => !stream.closed);
  }
  /** The one stream that is open now. */
  static get only() {
    const open = FakeStream.open;
    if (open.length !== 1) throw new Error(`${open.length} streams are open`);
    return open[0] as FakeStream;
  }

  readyState = 0;
  closed = false;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, ((event: { data: string }) => void)[]>();

  constructor(readonly url: string) {
    FakeStream.made.push(this);
  }
  addEventListener(type: string, listener: (event: { data: string }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
    this.readyState = FakeStream.CLOSED;
  }
  /** The server sends an event. */
  say(type: string, data = "{}") {
    act(() => {
      for (const listener of this.listeners.get(type) ?? []) listener({ data });
    });
  }
  change(what: string) {
    this.say("change", JSON.stringify({ what }));
  }
  /** The connection breaks: for good if `gone`, otherwise the browser is trying again. */
  fail(gone: boolean) {
    this.readyState = gone ? FakeStream.CLOSED : 0;
    act(() => this.onerror?.());
  }
}
const live = () => vi.stubGlobal("EventSource", FakeStream);

describe("the start page", () => {
  it("offers to sign in or create an account when nobody is signed in", async () => {
    open("/", { "GET /api/v1/me": unauthenticated });
    const signUp = await screen.findByRole("link", { name: "Create an account" });
    expect(signUp.getAttribute("href")).toBe("/sign-up");
    expect(screen.getByRole("link", { name: "Sign in" })).toBeDefined();
    // The masthead has the name; the page's own title says what the app is for.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "No ads. No gambling. Your league, your rules.",
    );
  });

  it("lists your leagues when you are signed in", async () => {
    open("/", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues": () => Response.json({ leagues: [SUMMARY] }),
    });
    const league = await screen.findByRole("link", { name: /Friday Night Hoops/ });
    expect(league.getAttribute("href")).toBe("/leagues/7");
    expect(league.textContent).toContain("Bricklayers · 2 of 10 teams");
    expect(screen.getByRole("link", { name: "Create a league" })).toBeDefined();
  });

  it("says what to do when you are in no league yet", async () => {
    open("/", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues": () => Response.json({ leagues: [] }),
    });
    expect(await screen.findByText(/You are not in a league yet/)).toBeDefined();
  });
});

describe("signing in", () => {
  it("sends you to sign in for a page that needs it, then brings you back", async () => {
    let signedIn = false;
    const { sent, user } = open("/leagues/new", {
      "GET /api/v1/me": () => (signedIn ? Response.json(ANA) : unauthenticated()),
      "POST /api/auth/sign-in/email": () => {
        signedIn = true;
        return Response.json({ ok: true });
      },
    });

    await screen.findByRole("heading", { name: "Sign in" });
    await user.type(screen.getByLabelText("Email"), "ana@example.com");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { name: "Create a league" })).toBeDefined();
    expect(sent).toEqual([
      {
        request: "POST /api/auth/sign-in/email",
        body: { email: "ana@example.com", password: "correct horse battery" },
      },
    ]);
    expect(screen.getByRole("button", { name: "Sign out" })).toBeDefined();
  });

  it("shows why signing in failed and lets you try again", async () => {
    const { user } = open("/sign-in", {
      "GET /api/v1/me": unauthenticated,
      "POST /api/auth/sign-in/email": () =>
        Response.json({ code: "INVALID", message: "Invalid email or password" }, { status: 401 }),
    });

    await user.type(await screen.findByLabelText("Email"), "ana@example.com");
    await user.type(screen.getByLabelText("Password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Invalid email or password");
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeDefined();
  });

  it("creates an account with a name, email and password", async () => {
    let signedIn = false;
    const { sent, user } = open("/sign-up", {
      "GET /api/v1/me": () => (signedIn ? Response.json(ANA) : unauthenticated()),
      "GET /api/v1/leagues": () => Response.json({ leagues: [] }),
      "POST /api/auth/sign-up/email": () => {
        signedIn = true;
        return Response.json({ ok: true });
      },
    });

    await user.type(await screen.findByLabelText("Your name"), "Ana");
    await user.type(screen.getByLabelText("Email"), "ana@example.com");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByRole("heading", { name: "Your leagues" })).toBeDefined();
    expect(sent[0]?.body).toEqual({
      name: "Ana",
      email: "ana@example.com",
      password: "correct horse battery",
    });
  });

  it("only ever returns to a page inside the app", () => {
    expect(safeNext("/join/abc")).toBe("/join/abc");
    expect(safeNext(null)).toBe("/");
    expect(safeNext("https://evil.example")).toBe("/");
    expect(safeNext("//evil.example")).toBe("/");
  });
});

describe("an installation where sign-up is by invitation", () => {
  const byInvite = {
    "GET /api/v1/me": unauthenticated,
    "GET /api/v1/instance": () => Response.json({ emailEnabled: true, signUp: "invite" }),
  };

  it("offers the start page's visitor only to sign in, and says why", async () => {
    open("/", byInvite);

    expect(await screen.findByText(/New accounts are by invitation here/)).toBeDefined();
    expect(screen.getByRole("link", { name: "Sign in" })).toBeDefined();
    expect(screen.queryByRole("link", { name: "Create an account" })).toBeNull();
  });

  it("has no form for someone who did not come from an invite link", async () => {
    open("/sign-up", byInvite);

    expect(await screen.findByText(/Open the invite link a league sent you/)).toBeDefined();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in");
  });

  it("signs up someone who came from an invite link, with the link's code", async () => {
    let signedIn = false;
    let invite: string | undefined;
    const { user } = open("/sign-up?next=%2Fjoin%2FpZ3kq0Vt8sXw", {
      ...byInvite,
      "GET /api/v1/me": () => (signedIn ? Response.json(BEN) : unauthenticated()),
      "POST /api/auth/sign-up/email": (_body, headers) => {
        invite = headers["x-invite-code"];
        signedIn = true;
        return Response.json({ ok: true });
      },
      "GET /api/v1/invites/pZ3kq0Vt8sXw": () =>
        Response.json({
          leagueName: "Friday Night Hoops",
          sport: "nba",
          maxTeams: 10,
          teamCount: 1,
          commissionerName: "Ana",
          isMember: false,
        }),
    });

    await user.type(await screen.findByLabelText("Your name"), "Ben");
    await user.type(screen.getByLabelText("Email"), "ben@example.com");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() => expect(invite).toBe("pZ3kq0Vt8sXw"));
    // And on to the invite it came from.
    expect(await screen.findByRole("button", { name: "Join league" })).toBeDefined();
  });

  it("sends no code from an open installation's plain sign-up", async () => {
    let headers: Record<string, string> | undefined;
    const { user } = open("/sign-up", {
      "GET /api/v1/me": unauthenticated,
      "POST /api/auth/sign-up/email": (_body, sent) => {
        headers = sent;
        return Response.json({ code: "X", message: "Stop here" }, { status: 400 });
      },
    });

    await user.type(await screen.findByLabelText("Your name"), "Ben");
    await user.type(screen.getByLabelText("Email"), "ben@example.com");
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    await screen.findByRole("alert");
    expect(headers).toEqual({ "content-type": "application/json" });
  });
});

describe("an invite link", () => {
  it("shows the league and asks a signed-out visitor to sign in, keeping the link", async () => {
    open("/join/pZ3kq0Vt8sXw", {
      "GET /api/v1/me": unauthenticated,
      "GET /api/v1/invites/pZ3kq0Vt8sXw": () => Response.json(INVITE),
    });

    expect(await screen.findByRole("heading", { name: "Join Friday Night Hoops" })).toBeDefined();
    expect(screen.getByText(/Ana runs this fantasy basketball league/)).toBeDefined();
    const signUp = screen.getByRole("link", { name: "Create an account" });
    expect(signUp.getAttribute("href")).toBe("/sign-up?next=%2Fjoin%2FpZ3kq0Vt8sXw");
  });

  it("hands a team to whoever opens its link, once they are signed in", async () => {
    const offer = {
      leagueId: 7,
      leagueName: "Friday Night Hoops",
      team: { id: 2, name: "Airballs" },
      ownerName: "Ben",
      isMember: false,
    };
    open("/take-over/h4nd0v3r", {
      "GET /api/v1/me": unauthenticated,
      "GET /api/v1/handovers/h4nd0v3r": () => Response.json(offer),
    });
    expect(await screen.findByRole("heading", { name: "Take over Airballs" })).toBeDefined();
    expect(screen.getByText(/which is Ben's now/)).toBeDefined();
    // Signing up from here carries the code, where accounts are by invitation.
    expect(screen.getByRole("link", { name: "Create an account" }).getAttribute("href")).toBe(
      "/sign-up?next=%2Ftake-over%2Fh4nd0v3r",
    );
    cleanup();

    const cy: Me = { id: "u-cy", name: "Cy", email: "cy@example.com", emailVerified: true };
    const taken: League = {
      ...LEAGUE,
      teams: LEAGUE.teams.map((team) =>
        team.id === 2 ? { ...team, owner: { id: cy.id, name: "Cy" } } : team,
      ),
    };
    let accepted = 0;
    const { user } = open("/take-over/h4nd0v3r", {
      "GET /api/v1/me": () => Response.json(cy),
      "GET /api/v1/handovers/h4nd0v3r": () => Response.json(offer),
      "POST /api/v1/handovers/h4nd0v3r/accept": () => {
        accepted += 1;
        return Response.json(taken);
      },
      "GET /api/v1/leagues/7": () => Response.json(taken),
    });
    await user.click(await screen.findByRole("button", { name: "Take the team" }));
    await waitFor(() => expect(address()).toBe("/leagues/7"));
    expect(accepted).toBe(1);
  });

  it("lets a signed-in visitor name a team and join", async () => {
    const joined: League = {
      ...LEAGUE,
      teams: [
        ...LEAGUE.teams,
        {
          id: 3,
          name: "Latecomers",
          owner: { id: "u-cy", name: "Cy" },
          playerCount: 0,
          handoverCode: null,
        },
      ],
    };
    const { sent, user } = open("/join/pZ3kq0Vt8sXw", {
      "GET /api/v1/me": () =>
        Response.json({ id: "u-cy", name: "Cy", email: "cy@example.com", emailVerified: true }),
      "GET /api/v1/invites/pZ3kq0Vt8sXw": () => Response.json(INVITE),
      "POST /api/v1/invites/pZ3kq0Vt8sXw/join": () => Response.json(joined, { status: 201 }),
      "GET /api/v1/leagues/7": () => Response.json(joined),
      "GET /api/v1/leagues": () => Response.json({ leagues: [] }),
    });

    await user.type(await screen.findByLabelText("Your team's name"), "Latecomers");
    await user.click(screen.getByRole("button", { name: "Join league" }));

    expect(await screen.findByRole("heading", { name: "Friday Night Hoops" })).toBeDefined();
    expect(sent[0]?.body).toEqual({ teamName: "Latecomers" });
    expect(screen.getByText("Latecomers")).toBeDefined();
  });

  it("says so when the league is full or the link is dead", async () => {
    open("/join/pZ3kq0Vt8sXw", {
      "GET /api/v1/me": () => Response.json(BEN),
      "GET /api/v1/invites/pZ3kq0Vt8sXw": () => Response.json({ ...INVITE, teamCount: 10 }),
    });
    expect(await screen.findByText(/The league is full/)).toBeDefined();
    cleanup();

    open("/join/old", {
      "GET /api/v1/me": () => Response.json(BEN),
      "GET /api/v1/invites/old": () =>
        Response.json(
          { error: { code: "not_found", message: "This invite link is no longer valid." } },
          { status: 404 },
        ),
    });
    expect(await screen.findByText("This invite link is no longer valid.")).toBeDefined();
  });
});

describe("a league's page", () => {
  const answers = (me: Me) => ({
    "GET /api/v1/me": () => Response.json(me),
    "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
  });

  it("shows teams, the invite link and the scoring", async () => {
    open("/leagues/7", answers(ANA));

    expect(await screen.findByRole("heading", { name: "Friday Night Hoops" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Airballs" })).toBeDefined();
    const link = screen.getByLabelText("Invite link") as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/join/pZ3kq0Vt8sXw`);
    const scoring = within(screen.getByRole("table"));
    expect(scoring.getByRole("rowheader", { name: "Rebounds" })).toBeDefined();
    expect(scoring.getByText("1.2")).toBeDefined();
    const bonus = within(screen.getByText("40-point game").closest("li") as HTMLElement);
    expect(bonus.getByText("40+ points")).toBeDefined();
    expect(bonus.getByText("+2")).toBeDefined();
  });

  it("has the invite link under the teams while there is room, and aside once the league is full", async () => {
    const comesBefore = (first: HTMLElement, second: HTMLElement) =>
      Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    open("/leagues/7", answers(ANA));
    const invite = await screen.findByRole("heading", { name: "Invite people" });
    expect(comesBefore(invite, screen.getByRole("heading", { name: "League feed" }))).toBe(true);
    cleanup();

    open("/leagues/7", {
      ...answers(ANA),
      "GET /api/v1/leagues/7": () => Response.json({ ...LEAGUE, maxTeams: LEAGUE.teams.length }),
    });
    const aside = await screen.findByRole("heading", { name: "Invite people" });
    expect(comesBefore(screen.getByRole("heading", { name: "League feed" }), aside)).toBe(true);
  });

  it("gives the commissioner settings and the power to remove teams", async () => {
    const { user } = open("/leagues/7", answers(ANA));
    await screen.findByRole("heading", { name: "Friday Night Hoops" });

    expect(screen.getByRole("link", { name: "League settings" })).toBeDefined();
    // Removing someone's team is not offered until she says she is acting as commissioner.
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    await actAsCommissioner(user, "Turn on commissioner mode");
    expect(screen.getByRole("button", { name: "Remove" })).toBeDefined();
    expect(screen.getByRole("status").textContent).toContain("Commissioner mode is on.");
    await user.click(screen.getByRole("button", { name: "Leave commissioner mode" }));
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.getByRole("button", { name: "Turn on commissioner mode" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Make a new link" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Leave league" })).toBeNull();
  });

  it("gives everyone else a way to rename their team and to leave", async () => {
    const renamed: League = {
      ...LEAGUE,
      teams: [
        LEAGUE.teams[0] as League["teams"][number],
        { ...LEAGUE.teams[1], name: "Swish" } as League["teams"][number],
      ],
    };
    const { sent, user } = open("/leagues/7", {
      ...answers(BEN),
      "PATCH /api/v1/leagues/7/teams/2": () => Response.json(renamed),
    });
    await screen.findByRole("heading", { name: "Friday Night Hoops" });

    expect(screen.queryByRole("link", { name: "League settings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.getByRole("button", { name: "Leave league" })).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Rename" }));
    const name = screen.getByLabelText("Team name");
    await user.clear(name);
    await user.type(name, "Swish");
    await user.click(screen.getByRole("button", { name: "Save name" }));

    expect(await screen.findByText("Swish")).toBeDefined();
    expect(sent).toEqual([{ request: "PATCH /api/v1/leagues/7/teams/2", body: { name: "Swish" } }]);
  });
});

describe("league settings", () => {
  it("hands the league to another member, and a team to a new owner by a link", async () => {
    let league: League = LEAGUE;
    vi.stubGlobal("confirm", () => true);
    const { sent, user } = open("/leagues/7/settings", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": () => Response.json(league),
      "POST /api/v1/leagues/7/teams/2/handover": () => {
        league = {
          ...LEAGUE,
          teams: LEAGUE.teams.map((team) =>
            team.id === 2 ? { ...team, handoverCode: "h4nd0v3r" } : team,
          ),
        };
        return Response.json(league);
      },
      "DELETE /api/v1/leagues/7/teams/2/handover": () => {
        league = LEAGUE;
        return Response.json(league);
      },
      "PUT /api/v1/leagues/7/commissioner": () => {
        league = { ...LEAGUE, commissionerId: BEN.id };
        return Response.json(league);
      },
    });

    // Her own team is not one to hand on.
    const teams = await screen.findByRole("list", { name: "Teams to hand over" });
    expect(within(teams).getAllByRole("listitem")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Make a link for Airballs" }));
    const link = (await screen.findByLabelText("Link for Airballs")) as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/take-over/h4nd0v3r`);
    await user.click(screen.getByRole("button", { name: "Take back the link for Airballs" }));
    await waitFor(() => expect(screen.queryByLabelText("Link for Airballs")).toBeNull());

    const hand = screen.getByRole("button", { name: "Hand the league over" });
    expect((hand as HTMLButtonElement).disabled).toBe(true);
    await user.selectOptions(screen.getByLabelText("New commissioner"), "Ben (Airballs)");
    await user.click(hand);
    // The settings are Ben's now, so she is back on the league's page.
    await waitFor(() => expect(address()).toBe("/leagues/7"));
    expect(sent.at(-1)).toEqual({
      request: "PUT /api/v1/leagues/7/commissioner",
      body: { userId: BEN.id },
    });
  });

  it("saves the name, size and scoring, leaving out categories made blank", async () => {
    const { sent, user } = open("/leagues/7/settings", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
      "PATCH /api/v1/leagues/7": () => Response.json(LEAGUE),
    });

    const turnovers = await screen.findByLabelText("Turnovers");
    await user.clear(turnovers);
    await user.type(screen.getByLabelText("Blocks"), "3.5");
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    expect(sent).toEqual([
      {
        request: "PATCH /api/v1/leagues/7",
        body: {
          name: "Friday Night Hoops",
          maxTeams: 10,
          rosterSize: 2,
          keepers: 0,
          tiebreaker: "points",
          tradeReview: "none",
          tradeDeadline: null,
          waivers: "none",
          lineupSlots: { G: 1, F: 0, C: 1, UTIL: 0 },
          scoringRules: {
            weights: { points: 1, rebounds: 1.2, blocks: 3.5 },
            bonuses: LEAGUE.scoringRules.bonuses,
          },
        },
      },
    ]);
  });

  const settings = () =>
    open("/leagues/7/settings", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
      "PATCH /api/v1/leagues/7": () => Response.json(LEAGUE),
    });
  const card = async (name: string) => within(await screen.findByRole("group", { name }));
  const savedBonuses = (sent: { body?: unknown }[]) =>
    (sent[0] as { body: { scoringRules: ScoringRules } }).body.scoringRules.bonuses;

  it("adds ready-made bonuses, which can then be changed", async () => {
    const { sent, user } = settings();

    await user.click(await screen.findByRole("button", { name: "Double-double" }));
    // Once added, a ready-made bonus is no longer offered.
    expect(screen.queryByRole("button", { name: "Double-double" })).toBeNull();
    const double = await card("Double-double");
    expect(double.getByText(/Earned with 10\+ in any 2 of points, rebounds/)).toBeDefined();
    const worth = double.getByLabelText("Fantasy points");
    await user.clear(worth);
    await user.type(worth, "2.5");

    await user.click(screen.getByRole("button", { name: "5x5" }));
    expect((await card("5x5")).getByLabelText(/How many of these/)).toHaveProperty("value", "5");

    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByRole("heading", { name: "Friday Night Hoops" });

    const five = ["points", "rebounds", "assists", "steals", "blocks"];
    expect(savedBonuses(sent)).toEqual([
      ...LEAGUE.scoringRules.bonuses,
      {
        name: "Double-double",
        points: 2.5,
        required: 2,
        conditions: five.map((stat) => ({ stat, atLeast: 10 })),
      },
      {
        name: "5x5",
        points: 10,
        required: 5,
        conditions: five.map((stat) => ({ stat, atLeast: 5 })),
      },
    ]);
  });

  it("builds a bonus from scratch: stats, how many of each, and how many must be reached", async () => {
    const { sent, user } = settings();

    await user.click(await screen.findByRole("button", { name: "Your own" }));
    const fresh = await card("New bonus");
    await user.type(fresh.getByLabelText("Name"), "Stat stuffer");
    const mine = await card("Stat stuffer");
    await user.type(mine.getByLabelText("Fantasy points"), "4");
    await user.type(mine.getByLabelText("At least how many points"), "20");

    // A second and a third stat. Until told otherwise a game needs all of them.
    await user.click(mine.getByRole("button", { name: "Add a stat" }));
    const rebounds = mine.getByLabelText("At least how many rebounds");
    await user.clear(rebounds);
    await user.type(rebounds, "10");
    await user.click(mine.getByRole("button", { name: "Add a stat" }));
    await user.selectOptions(mine.getByLabelText("Stat 3"), "blocks");
    const blocks = mine.getByLabelText("At least how many blocks");
    await user.clear(blocks);
    await user.type(blocks, "3");
    const required = mine.getByLabelText(/How many of these/);
    expect(required).toHaveProperty("value", "3");
    expect(mine.getByText("Earned with 20+ points, 10+ rebounds and 3+ blocks.")).toBeDefined();

    await user.selectOptions(required, "2");
    expect(
      mine.getByText("Earned with any 2 of 20+ points, 10+ rebounds, 3+ blocks."),
    ).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    expect(savedBonuses(sent)[1]).toEqual({
      name: "Stat stuffer",
      points: 4,
      required: 2,
      conditions: [
        { stat: "points", atLeast: 20 },
        { stat: "rebounds", atLeast: 10 },
        { stat: "blocks", atLeast: 3 },
      ],
    });
  });

  it("builds a bonus for staying under a mark, alone or with one to reach", async () => {
    const { sent, user } = settings();

    await user.click(await screen.findByRole("button", { name: "Your own" }));
    await user.type((await card("New bonus")).getByLabelText("Name"), "Careful");
    const mine = await card("Careful");
    await user.type(mine.getByLabelText("Fantasy points"), "2");
    await user.selectOptions(mine.getByLabelText("Stat 1"), "turnovers");
    await user.selectOptions(mine.getByLabelText("At least or at most, for stat 1"), "atMost");
    await user.type(mine.getByLabelText("At most how many turnovers"), "1");
    expect(mine.getByText("Earned with 1 or fewer turnovers.")).toBeDefined();

    // The ready-made one: enough free throws, and none of them missed.
    await user.click(screen.getByRole("button", { name: "Perfect at the line" }));
    const perfect = await card("Perfect at the line");
    expect(
      perfect.getByText("Earned with 5+ free throws attempted and no free throws missed."),
    ).toBeDefined();
    expect(perfect.getByLabelText("At most how many free throws missed")).toHaveProperty(
      "value",
      "0",
    );

    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    expect(savedBonuses(sent).slice(1)).toEqual([
      {
        name: "Careful",
        points: 2,
        required: 1,
        conditions: [{ stat: "turnovers", atMost: 1 }],
      },
      {
        name: "Perfect at the line",
        points: 1,
        required: 2,
        conditions: [
          { stat: "freeThrowsAttempted", atLeast: 5 },
          { stat: "freeThrowsMissed", atMost: 0 },
        ],
      },
    ]);
  });

  it("lets a bonus allow none of a stat, and says so when the number is missing", async () => {
    const { sent, user } = settings();
    const save = () => user.click(screen.getByRole("button", { name: "Save settings" }));

    await user.click(await screen.findByRole("button", { name: "Your own" }));
    await user.type((await card("New bonus")).getByLabelText("Name"), "Clean");
    const mine = await card("Clean");
    await user.type(mine.getByLabelText("Fantasy points"), "1");
    await user.selectOptions(mine.getByLabelText("Stat 1"), "personalFouls");
    await user.selectOptions(mine.getByLabelText("At least or at most, for stat 1"), "atMost");
    await save();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "In “Clean”, say how many personal fouls are allowed: a whole number, 0 for none.",
    );
    expect(sent).toEqual([]);

    await user.type(mine.getByLabelText("At most how many personal fouls"), "0");
    expect(mine.getByText("Earned with no personal fouls.")).toBeDefined();
    await save();
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    expect(savedBonuses(sent)[1]?.conditions).toEqual([{ stat: "personalFouls", atMost: 0 }]);
  });

  it("scores free throws missed like any other category", async () => {
    const { sent, user } = settings();
    await user.type(await screen.findByLabelText("Free throws missed"), "-0.5");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    const { weights } = (sent[0] as { body: { scoringRules: ScoringRules } }).body.scoringRules;
    expect(weights.freeThrowsMissed).toBe(-0.5);
  });

  it("removes stats and whole bonuses", async () => {
    const { sent, user } = settings();

    await user.click(await screen.findByRole("button", { name: "Triple-double" }));
    const triple = await card("Triple-double");
    await user.click(triple.getByRole("button", { name: "Remove steals from Triple-double" }));
    await user.click(triple.getByRole("button", { name: "Remove blocks from Triple-double" }));
    // Three of the three that are left: it has become "all".
    expect(
      triple.getByText("Earned with 10+ in each of points, rebounds and assists."),
    ).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Remove 40-point game" }));

    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    expect(savedBonuses(sent)).toEqual([
      {
        name: "Triple-double",
        points: 3,
        required: 3,
        conditions: ["points", "rebounds", "assists"].map((stat) => ({ stat, atLeast: 10 })),
      },
    ]);
  });

  it("says what is missing instead of saving a half-made bonus", async () => {
    const { sent, user } = settings();
    const save = () => user.click(screen.getByRole("button", { name: "Save settings" }));
    const alert = async () => (await screen.findByRole("alert")).textContent;

    await user.click(await screen.findByRole("button", { name: "Your own" }));
    await save();
    expect(await alert()).toBe("Give every bonus a name.");

    const fresh = await card("New bonus");
    await user.type(fresh.getByLabelText("Name"), "40-POINT GAME");
    await save();
    expect(await alert()).toContain("Two bonuses are called");

    const mine = await card("40-POINT GAME");
    await user.type(mine.getByLabelText("Name"), " again");
    await save();
    expect(await alert()).toContain("Say how many fantasy points “40-POINT GAME again” is worth");

    const again = await card("40-POINT GAME again");
    await user.type(again.getByLabelText("Fantasy points"), "1.5");
    await save();
    expect(await alert()).toBe(
      "In “40-POINT GAME again”, say how many points it takes: a whole number of 1 or more.",
    );
    expect(sent).toEqual([]);

    await user.type(again.getByLabelText("At least how many points"), "50");
    await save();
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    expect(savedBonuses(sent)).toHaveLength(2);
  });

  it("is not shown to someone who is not the commissioner", async () => {
    open("/leagues/7/settings", {
      "GET /api/v1/me": () => Response.json(BEN),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
    });
    expect(await screen.findByRole("button", { name: "Leave league" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Save settings" })).toBeNull();
  });
});

describe("confirming your email", () => {
  it("reminds an account that has not, and sends the link again on request", async () => {
    const { sent, user } = open("/", {
      "GET /api/v1/me": () => Response.json(NEW_ANA),
      "GET /api/v1/leagues": () => Response.json({ leagues: [] }),
      "POST /api/auth/send-verification-email": () => Response.json({ status: true }),
    });

    const banner = within(await screen.findByRole("complementary", { name: "Confirm your email" }));
    expect(banner.getByText(/We sent a link to ana@example.com/)).toBeDefined();
    await user.click(banner.getByRole("button", { name: "Send the link again" }));

    expect((await banner.findByRole("status")).textContent).toContain("Sent.");
    expect(sent).toEqual([
      { request: "POST /api/auth/send-verification-email", body: { email: "ana@example.com" } },
    ]);
  });

  it("does not remind a confirmed account, or anyone when the server sends no email", async () => {
    open("/", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues": () => Response.json({ leagues: [] }),
    });
    await screen.findByRole("heading", { name: "Your leagues" });
    expect(screen.queryByRole("complementary")).toBeNull();
    cleanup();

    open("/", {
      ...noEmail,
      "GET /api/v1/me": () => Response.json(NEW_ANA),
      "GET /api/v1/leagues": () => Response.json({ leagues: [] }),
    });
    await screen.findByRole("heading", { name: "Your leagues" });
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("confirms the address when the emailed link is opened", async () => {
    let verified = false;
    open("/verify-email?token=abc.def", {
      "GET /api/v1/me": () => Response.json(verified ? ANA : NEW_ANA),
      "GET /api/auth/verify-email?token=abc.def": () => {
        verified = true;
        return Response.json({ status: true });
      },
    });

    expect(await screen.findByRole("heading", { name: "Email confirmed" })).toBeDefined();
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.getByRole("link", { name: "Continue" }).getAttribute("href")).toBe("/");
  });

  it("offers a new link when the one opened is too old", async () => {
    const expired = () => authError("TOKEN_EXPIRED", "Token expired", 401);
    open("/verify-email?token=old", {
      "GET /api/v1/me": () => Response.json(NEW_ANA),
      "GET /api/auth/verify-email?token=old": expired,
    });
    expect(await screen.findByRole("heading", { name: "That link didn't work" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Send the link again" })).toBeDefined();
    cleanup();

    open("/verify-email?token=old", {
      "GET /api/v1/me": unauthenticated,
      "GET /api/auth/verify-email?token=old": expired,
    });
    await screen.findByRole("heading", { name: "That link didn't work" });
    expect(screen.getByRole("link", { name: "Sign in" })).toBeDefined();
  });
});

describe("a forgotten password", () => {
  it("is offered on the sign-in page only when the server can send email", async () => {
    open("/sign-in", { "GET /api/v1/me": unauthenticated });
    const forgot = await screen.findByRole("link", { name: "Forgot your password?" });
    expect(forgot.getAttribute("href")).toBe("/forgot-password");
    cleanup();

    open("/sign-in", { ...noEmail, "GET /api/v1/me": unauthenticated });
    await screen.findByRole("heading", { name: "Sign in" });
    expect(screen.queryByRole("link", { name: "Forgot your password?" })).toBeNull();
  });

  it("asks for the address and says a link is on its way", async () => {
    const { sent, user } = open("/forgot-password", {
      "GET /api/v1/me": unauthenticated,
      "POST /api/auth/request-password-reset": () => Response.json({ status: true }),
    });

    await user.type(await screen.findByLabelText("Email"), "ana@example.com");
    await user.click(await screen.findByRole("button", { name: "Send the link" }));

    expect((await screen.findByRole("status")).textContent).toContain(
      "If ana@example.com has an account here",
    );
    expect(sent).toEqual([
      { request: "POST /api/auth/request-password-reset", body: { email: "ana@example.com" } },
    ]);
  });

  it("explains itself when the server cannot send email", async () => {
    open("/forgot-password", { ...noEmail, "GET /api/v1/me": unauthenticated });
    expect(await screen.findByText(/not set up to send email/)).toBeDefined();
    expect(
      (screen.getByRole("button", { name: "Send the link" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("takes a new password from the emailed link, then asks you to sign in with it", async () => {
    const { sent, user } = open("/reset-password?token=tok123", {
      "GET /api/v1/me": unauthenticated,
      "POST /api/auth/reset-password": () => Response.json({ status: true }),
    });

    await user.type(await screen.findByLabelText("New password"), "a brand new password");
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect((await screen.findByRole("status")).textContent).toBe(
      "Your password is changed. Sign in with the new one.",
    );
    expect(address()).toBe("/sign-in");
    expect(sent).toEqual([
      {
        request: "POST /api/auth/reset-password",
        body: { token: "tok123", newPassword: "a brand new password" },
      },
    ]);
  });

  it("offers a new link when the one opened was used or is too old", async () => {
    const { user } = open("/reset-password?token=used", {
      "GET /api/v1/me": unauthenticated,
      "POST /api/auth/reset-password": () => authError("INVALID_TOKEN", "Invalid token"),
    });

    await user.type(await screen.findByLabelText("New password"), "a brand new password");
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect(await screen.findByRole("heading", { name: "That link didn't work" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Send a new link" }).getAttribute("href")).toBe(
      "/forgot-password",
    );
    cleanup();

    open("/reset-password", { "GET /api/v1/me": unauthenticated });
    expect(await screen.findByRole("heading", { name: "That link didn't work" })).toBeDefined();
  });
});

describe("your account", () => {
  it("is reached from your name in the header", async () => {
    open("/", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues": () => Response.json({ leagues: [] }),
    });
    const link = await screen.findByRole("link", { name: "Ana, your account" });
    expect(link.getAttribute("href")).toBe("/account");
  });

  it("changes the display name and shows the new one", async () => {
    let name = "Ana";
    const { sent, user } = open("/account", {
      "GET /api/v1/me": () => Response.json({ ...ANA, name }),
      "POST /api/auth/update-user": (body) => {
        name = (body as { name: string }).name;
        return Response.json({ status: true });
      },
    });

    const field = await screen.findByLabelText("Display name");
    expect((field as HTMLInputElement).value).toBe("Ana");
    await user.clear(field);
    await user.type(field, " Ana Lima ");
    await user.click(screen.getByRole("button", { name: "Save name" }));

    expect((await screen.findByRole("status")).textContent).toBe("Saved.");
    expect(sent).toEqual([{ request: "POST /api/auth/update-user", body: { name: "Ana Lima" } }]);
    expect(await screen.findByRole("link", { name: "Ana Lima, your account" })).toBeDefined();
  });

  it("changes the password, given the current one", async () => {
    const { sent, user } = open("/account", {
      "GET /api/v1/me": () => Response.json(ANA),
      "POST /api/auth/change-password": () => Response.json({ token: null, user: {} }),
    });

    await user.type(await screen.findByLabelText("Current password"), "correct horse battery");
    await user.type(screen.getByLabelText("New password"), "a brand new password");
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect((await screen.findByRole("status")).textContent).toContain("Your password is changed.");
    expect(sent).toEqual([
      {
        request: "POST /api/auth/change-password",
        body: {
          currentPassword: "correct horse battery",
          newPassword: "a brand new password",
          revokeOtherSessions: true,
        },
      },
    ]);
    expect((screen.getByLabelText("Current password") as HTMLInputElement).value).toBe("");
  });

  it("says so when the current password is wrong", async () => {
    const { user } = open("/account", {
      "GET /api/v1/me": () => Response.json(ANA),
      "POST /api/auth/change-password": () => authError("INVALID_PASSWORD", "Invalid password"),
    });

    await user.type(await screen.findByLabelText("Current password"), "not my password");
    await user.type(screen.getByLabelText("New password"), "a brand new password");
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "That is not your current password.",
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("needs you to be signed in", async () => {
    open("/account", { "GET /api/v1/me": unauthenticated });
    await screen.findByRole("heading", { name: "Sign in" });
    expect(address()).toBe("/sign-in?next=%2Faccount");
  });

  it("makes an API token, shows it once, and revokes one", async () => {
    const kept: ApiToken = {
      id: 1,
      name: "Standings script",
      access: "read",
      league: null,
      ending: "x7Qa",
      createdAt: "2026-12-01T12:00:00.000Z",
      lastUsedAt: "2026-12-06T12:00:00.000Z",
    };
    const fresh: ApiToken = {
      id: 2,
      name: "Discord bot",
      access: "write",
      league: { id: 7, name: "Sunday League" },
      ending: "9fZk",
      createdAt: "2026-12-07T12:00:00.000Z",
      lastUsedAt: null,
    };
    let tokens = [kept];
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { sent, user } = open("/account", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/me/tokens": () => Response.json(tokens),
      "GET /api/v1/leagues": () => Response.json({ leagues: [SUMMARY] }),
      "POST /api/v1/me/tokens": () => {
        tokens = [kept, fresh];
        return Response.json({ ...fresh, token: "tmm_made-up-token-9fZk" }, { status: 201 });
      },
      "DELETE /api/v1/me/tokens/1": () => {
        tokens = [fresh];
        return new Response(null, { status: 204 });
      },
    });

    const list = await screen.findByRole("list", { name: "Your API tokens" });
    expect(within(list).getAllByRole("listitem")[0]?.textContent).toContain(
      "Standings scriptRead only · every league · ends in x7Qa · made Dec 1, 2026 · last used Dec 6, 2026",
    );
    expect(screen.queryByText(/^tmm_/)).toBeNull();

    await user.type(screen.getByLabelText(/Name for a new token/), "Discord bot");
    await user.selectOptions(screen.getByLabelText("What it can do"), "write");
    await user.selectOptions(await screen.findByLabelText("Where it works"), "7");
    await user.click(screen.getByRole("button", { name: "Make a token" }));

    expect(await screen.findByText("tmm_made-up-token-9fZk")).toBeDefined();
    expect(screen.getByRole("status").textContent).toContain("it is not shown again");
    expect(sent).toEqual([
      {
        request: "POST /api/v1/me/tokens",
        body: { name: "Discord bot", access: "write", leagueId: 7 },
      },
    ]);
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    expect(within(list).getAllByRole("listitem")[1]?.textContent).toContain(
      "Discord botRead and write · Sunday League only · ends in 9fZk · made Dec 7, 2026 · never used",
    );

    await user.click(screen.getByRole("button", { name: "Revoke Standings script" }));
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(1));
    // The new token stays on the page until it is left.
    expect(screen.getByText("tmm_made-up-token-9fZk")).toBeDefined();
  });

  it("changes the email at once for an address nobody confirmed, and by a link otherwise", async () => {
    let me: Me = NEW_ANA;
    const first = open("/account", {
      "GET /api/v1/me": () => Response.json(me),
      "POST /api/auth/change-email": () => {
        me = { ...NEW_ANA, email: "new@example.com" };
        return Response.json({ status: true });
      },
    });
    await first.user.type(await screen.findByLabelText(/New email address/), "New@example.com");
    await first.user.type(screen.getByLabelText("Your password"), "correct horse");
    await first.user.click(screen.getByRole("button", { name: "Change email" }));
    expect(await screen.findByText("Your email is now new@example.com.")).toBeDefined();
    expect(first.sent).toEqual([
      {
        request: "POST /api/auth/change-email",
        body: { newEmail: "New@example.com", password: "correct horse" },
      },
    ]);
    cleanup();

    // Ana's address is confirmed, so hers waits for the link.
    const { user } = open("/account", {
      "GET /api/v1/me": () => Response.json(ANA),
      "POST /api/auth/change-email": (body) =>
        (body as { password: string }).password === "wrong"
          ? authError("INVALID_PASSWORD", "Invalid password")
          : Response.json({ status: true }),
    });
    await user.type(await screen.findByLabelText(/New email address/), "new@example.com");
    await user.type(screen.getByLabelText("Your password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Change email" }));
    expect((await screen.findByRole("alert")).textContent).toBe("That is not your password.");
    await user.clear(screen.getByLabelText("Your password"));
    await user.type(screen.getByLabelText("Your password"), "correct horse");
    await user.click(screen.getByRole("button", { name: "Change email" }));
    expect(
      await screen.findByText(/We sent a link to new@example.com\. Your email changes when/),
    ).toBeDefined();
  });

  it("chooses which emails about your leagues you get", async () => {
    let choices = { onTheClock: true, tradeOffer: false, claimsSettled: true };
    const { sent, user } = open("/account", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/me/emails": () => Response.json(choices),
      "PUT /api/v1/me/emails": () => {
        choices = { ...choices, tradeOffer: true };
        return Response.json(choices);
      },
    });
    const offers = (await screen.findByLabelText(
      "When another team offers mine a trade",
    )) as HTMLInputElement;
    expect(offers.checked).toBe(false);
    expect(
      (screen.getByLabelText("When my waiver claims are settled") as HTMLInputElement).checked,
    ).toBe(true);
    // Ana has confirmed her address, so nothing stands in the way.
    expect(screen.queryByText(/once you have confirmed your address/)).toBeNull();

    await user.click(offers);
    await waitFor(() => expect(offers.checked).toBe(true));
    expect(sent).toEqual([{ request: "PUT /api/v1/me/emails", body: { tradeOffer: true } }]);
  });

  it("says the emails wait for a confirmed address, and hides them where none are sent", async () => {
    open("/account", { "GET /api/v1/me": () => Response.json(NEW_ANA) });
    expect(await screen.findByText(/once you have confirmed your address/)).toBeDefined();
    cleanup();

    open("/account", { ...noEmail, "GET /api/v1/me": () => Response.json(NEW_ANA) });
    await screen.findByRole("heading", { name: "API tokens" });
    expect(screen.queryByRole("heading", { name: "Emails" })).toBeNull();
  });
});

const player = (id: number, name: string, extra: Partial<LeaguePlayer> = {}): LeaguePlayer => ({
  id,
  name,
  positions: ["G"],
  nbaTeam: "BOS",
  injury: null,
  fantasyTeam: null,
  keeper: false,
  gamesPlayed: 2,
  fantasyPoints: 50,
  fantasyPointsPerGame: 25,
  projection: null,
  claimRunsAt: null,
  ...extra,
});
const SAM = player(11, "Sam Fixture");
const RORY = player(12, "Rory Mock", {
  positions: ["C"],
  nbaTeam: "DET",
  injury: "day_to_day",
  gamesPlayed: 0,
  fantasyPoints: 0,
  fantasyPointsPerGame: null,
});
const KIT = player(13, "Kit Unreal", { fantasyTeam: { id: 2, name: "Airballs" } });

const FREE_AGENTS =
  "GET /api/v1/leagues/7/players?availability=available&sort=points&limit=50&offset=0";

describe("the players page", () => {
  it("lists free agents with what they are worth in this league", async () => {
    open("/leagues/7/players", {
      "GET /api/v1/me": () => Response.json(BEN),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
      [FREE_AGENTS]: () => Response.json({ players: [SAM, RORY], total: 2 }),
    });

    const rows = await screen.findAllByRole("listitem");
    expect(rows[0]?.textContent).toContain("Sam Fixture");
    expect(rows[0]?.textContent).toContain("BOS · G");
    expect(rows[0]?.textContent).toContain("25.0 a game · 50.0 pts");
    expect(rows[1]?.textContent).toContain("DET · C · Day-to-day");
    expect(rows[1]?.textContent).toContain("No games yet");
    expect(screen.getByText(/Adding to/).textContent).toContain(
      "Airballs, which has 0 of 2 players.",
    );
  });

  it("shows both positions of a player who has two, and none for one who has none", async () => {
    open("/leagues/7/players", {
      "GET /api/v1/me": () => Response.json(BEN),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
      [FREE_AGENTS]: () =>
        Response.json({
          players: [
            { ...RORY, positions: ["F", "C"] },
            { ...SAM, positions: [] },
          ],
          total: 2,
        }),
    });

    const rows = await screen.findAllByRole("listitem");
    expect(rows[0]?.textContent).toContain("DET · F/C · Day-to-day");
    expect(rows[1]?.textContent).toContain("Sam FixtureBOS25.0 a game");
  });

  it("adds a free agent to your team", async () => {
    let added = false;
    const league = (): League => ({
      ...LEAGUE,
      teams: LEAGUE.teams.map((team) =>
        team.id === 2 && added ? { ...team, playerCount: 1, handoverCode: null } : team,
      ),
    });
    const { sent, user } = open("/leagues/7/players", {
      "GET /api/v1/me": () => Response.json(BEN),
      "GET /api/v1/leagues/7": () => Response.json(league()),
      [FREE_AGENTS]: () =>
        Response.json(added ? { players: [RORY], total: 1 } : { players: [SAM, RORY], total: 2 }),
      "POST /api/v1/leagues/7/teams/2/players": () => {
        added = true;
        return Response.json({}, { status: 201 });
      },
    });

    await user.click(await screen.findByRole("button", { name: "Add Sam Fixture" }));

    expect(sent).toEqual([
      { request: "POST /api/v1/leagues/7/teams/2/players", body: { playerId: 11 } },
    ]);
    await screen.findByText(/which has 1 of 2 players/);
    expect(screen.queryByRole("button", { name: "Add Sam Fixture" })).toBeNull();
  });

  it("says who already has a player, and why you cannot add when your roster is full", async () => {
    const everyone = "GET /api/v1/leagues/7/players?availability=all&sort=points&limit=50&offset=0";
    const full: League = {
      ...LEAGUE,
      teams: LEAGUE.teams.map((team) => ({ ...team, playerCount: 2, handoverCode: null })),
    };
    const { user } = open("/leagues/7/players", {
      "GET /api/v1/me": () => Response.json(BEN),
      "GET /api/v1/leagues/7": () => Response.json(full),
      [FREE_AGENTS]: () => Response.json({ players: [SAM], total: 1 }),
      [everyone]: () => Response.json({ players: [SAM, KIT], total: 2 }),
    });

    const addSam = await screen.findByRole("button", { name: "Add Sam Fixture" });
    expect((addSam as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Drop one to make room/)).toBeDefined();

    await user.selectOptions(screen.getByLabelText("Show"), "Everyone");
    const kit = (await screen.findByText("Kit Unreal")).closest("li");
    expect(kit?.textContent).toContain("Airballs");
    expect(within(kit as HTMLElement).queryByRole("button")).toBeNull();
  });

  it("searches, filters and shows more", async () => {
    const asked: string[] = [];
    const page = (players: LeaguePlayer[], total: number) => (): Response =>
      Response.json({ players, total });
    const { user } = open("/leagues/7/players", {
      "GET /api/v1/me": () => Response.json(BEN),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
      [FREE_AGENTS]: page([SAM], 51),
      "GET /api/v1/leagues/7/players?availability=available&sort=points&limit=50&offset=50": () => {
        asked.push("second page");
        return Response.json({ players: [RORY], total: 51 });
      },
      "GET /api/v1/leagues/7/players?availability=available&sort=points&limit=50&offset=0&position=C":
        page([RORY], 1),
      "GET /api/v1/leagues/7/players?availability=available&sort=points&limit=50&offset=0&search=zz&position=C":
        page([], 0),
    });

    await user.click(await screen.findByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Rory Mock")).toBeDefined();
    expect(asked).toEqual(["second page"]);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();

    await user.selectOptions(screen.getByLabelText("Position"), "Centers");
    await waitFor(() => expect(screen.queryByText("Sam Fixture")).toBeNull());

    await user.type(screen.getByLabelText("Search by name"), "zz");
    expect(await screen.findByText("No players match.")).toBeDefined();
  });

  it("lets the commissioner choose which team to add to", async () => {
    const { sent, user } = open("/leagues/7/players", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
      [FREE_AGENTS]: () => Response.json({ players: [SAM], total: 1 }),
      "POST /api/v1/leagues/7/teams/2/players": () => Response.json({}, { status: 201 }),
    });

    // Until she asks, the list adds to her own team like anyone's.
    expect(await screen.findByRole("link", { name: "Bricklayers" })).toBeDefined();
    expect(screen.queryByLabelText("Team to add players to")).toBeNull();
    await actAsCommissioner(user, "Add players to any team");
    const teamChoice = await screen.findByLabelText("Team to add players to");
    expect((teamChoice as HTMLSelectElement).value).toBe("1");
    await user.selectOptions(teamChoice, "Airballs");
    expect(address()).toBe("/leagues/7/players?team=2");
    await user.click(screen.getByRole("button", { name: "Add Sam Fixture" }));

    expect(sent[0]).toEqual({
      request: "POST /api/v1/leagues/7/teams/2/players",
      body: { playerId: 11 },
    });
  });
});

describe("a player's page", () => {
  const game = (id: number, day: string, more: Partial<PlayerDetail["games"][number]> = {}) => ({
    id,
    day,
    startsAt: `${day}T23:30:00.000Z`,
    opponent: "DET",
    home: true,
    stage: "regular" as const,
    status: "final" as const,
    teamScore: 101,
    opponentScore: 99,
    played: true,
    minutes: 34,
    stats: {
      points: 30,
      rebounds: 5,
      assists: 7,
      steals: 2,
      threePointersMade: 4,
      fieldGoalsMade: 11,
      fieldGoalsAttempted: 20,
      freeThrowsMade: 4,
      freeThrowsAttempted: 5,
    },
    fantasyPoints: 36,
    ...more,
  });
  const detail = (changes: Partial<PlayerDetail> = {}): PlayerDetail => ({
    player: { ...SAM, projection: { pointsPerGame: 43.5, games: 3, draftPick: null } },
    defaultPositions: ["G"],
    positionsSet: false,
    jersey: "7",
    injury: null,
    seasons: [
      {
        season: 2027,
        gamesPlayed: 2,
        minutes: 65,
        totals: { points: 50, rebounds: 9 },
        fantasyPoints: 50,
        fantasyPointsPerGame: 25,
      },
      {
        season: 2026,
        gamesPlayed: 1,
        minutes: 30,
        totals: { points: 99 },
        fantasyPoints: 99,
        fantasyPointsPerGame: 99,
      },
    ],
    season: 2027,
    games: [
      game(31, "2027-04-20", { stage: "playoffs", home: false, teamScore: 90, opponentScore: 95 }),
      game(30, "2026-11-02", { played: false, minutes: 0, stats: {}, fantasyPoints: 0 }),
      game(29, "2026-10-25"),
    ],
    upcoming: [
      {
        id: 40,
        day: "2026-12-07",
        startsAt: "2026-12-08T00:30:00.000Z",
        opponent: "NYK",
        home: false,
        stage: "regular",
        status: "scheduled",
      },
    ],
    ...changes,
  });
  const answers = (page: () => PlayerDetail) => ({
    "GET /api/v1/me": () => Response.json(BEN),
    "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
    "GET /api/v1/leagues/7/players/11": () => Response.json(page()),
  });
  const cells = (row: HTMLElement | undefined) =>
    within(row as HTMLElement)
      .getAllByRole("cell")
      .map((cell) => cell.textContent);

  it("says what a rookie's projection goes by", async () => {
    const rookie = (games: number) =>
      detail({
        player: {
          ...SAM,
          gamesPlayed: games,
          projection: { pointsPerGame: 30, games, draftPick: 2 },
        },
      });
    open(
      "/leagues/7/players/11",
      answers(() => rookie(0)),
    );
    expect(
      await screen.findByText(
        /Projected 30\.0 a game: what players picked around 2nd in the NBA draft scored as rookies\./,
      ),
    ).toBeDefined();
    cleanup();

    open(
      "/leagues/7/players/11",
      answers(() => rookie(2)),
    );
    expect(
      await screen.findByText(
        /Projected 30\.0 a game: his games so far, and what players picked around 2nd in the NBA draft scored as rookies\./,
      ),
    ).toBeDefined();
  });

  it("shows who he is, what is next, his games and his seasons", async () => {
    open("/leagues/7/players/11", answers(detail));

    expect(await screen.findByRole("heading", { name: "Sam Fixture" })).toBeDefined();
    expect(screen.getByText("BOS · G · #7")).toBeDefined();
    expect(
      screen.getByText(
        "25.0 fantasy points a game this season, 50.0 in 2 games. Projected 43.5 a game.",
      ),
    ).toBeDefined();

    const next = within(screen.getByRole("table", { name: "Next games" })).getAllByRole("row");
    expect(next).toHaveLength(1);
    expect(next[0]?.textContent).toContain("Mon, Dec 7");
    expect(next[0]?.textContent).toContain("@ NYK");

    const games = within(screen.getByRole("table", { name: "Games" })).getAllByRole("row");
    // The heading row, then the newest game first.
    expect(games).toHaveLength(4);
    expect(within(games[1] as HTMLElement).getByRole("rowheader").textContent).toBe("Apr 20");
    expect(cells(games[1]).slice(0, 2)).toEqual(["@ DET · Playoffs", "L 90-95"]);
    expect(cells(games[2])).toEqual(["vs DET", "W 101-99", "Did not play"]);
    expect(cells(games[3])).toEqual([
      "vs DET",
      "W 101-99",
      "36.0",
      "34",
      "30",
      "5",
      "7",
      "2",
      // Nothing was said about blocks or turnovers, which is none.
      "0",
      "0",
      "4",
      "11-20",
      "4-5",
    ]);

    const seasons = within(screen.getByRole("table", { name: "Seasons" })).getAllByRole("row");
    expect(within(seasons[1] as HTMLElement).getByRole("rowheader").textContent).toBe("2026-27");
    // His fantasy points a game and in all, then averages over his two games.
    expect(cells(seasons[1]).slice(0, 6)).toEqual(["2", "25.0", "50.0", "32.5", "25.0", "4.5"]);
    expect(within(seasons[2] as HTMLElement).getByRole("rowheader").textContent).toBe("2025-26");
  });

  it("lists another season's games when one is chosen", async () => {
    const { user } = open("/leagues/7/players/11", {
      ...answers(detail),
      "GET /api/v1/leagues/7/players/11?season=2026": () =>
        Response.json(detail({ season: 2026, games: [game(20, "2025-11-02")] })),
    });

    await user.selectOptions(await screen.findByLabelText("Season"), "2025-26");

    await waitFor(() =>
      expect(
        within(screen.getByRole("table", { name: "Games" })).getAllByRole("rowheader"),
      ).toHaveLength(1),
    );
    expect((screen.getByLabelText("Season") as HTMLSelectElement).value).toBe("2026");
  });

  it("says who has him, or how to get him", async () => {
    open(
      "/leagues/7/players/11",
      answers(() => detail({ player: KIT })),
    );
    expect((await screen.findByRole("link", { name: "Airballs" })).getAttribute("href")).toBe(
      "/leagues/7/teams/2",
    );
    cleanup();

    // A free agent is added from his own page, to the viewer's team.
    let taken = false;
    const { sent, user } = open("/leagues/7/players/11", {
      ...answers(() => detail(taken ? { player: { ...SAM, fantasyTeam: KIT.fantasyTeam } } : {})),
      "POST /api/v1/leagues/7/teams/2/players": () => {
        taken = true;
        return Response.json({}, { status: 201 });
      },
    });
    expect(await screen.findByText(/^Free agent/)).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Add him to Airballs" }));
    expect(await screen.findByRole("link", { name: "Airballs" })).toBeDefined();
    expect(sent).toEqual([
      { request: "POST /api/v1/leagues/7/teams/2/players", body: { playerId: 11 } },
    ]);
    expect(screen.queryByRole("button", { name: /Add him/ })).toBeNull();
    cleanup();

    // With a full roster the button waits, and says what is in the way.
    open("/leagues/7/players/11", {
      ...answers(detail),
      "GET /api/v1/leagues/7": () =>
        Response.json({
          ...LEAGUE,
          teams: LEAGUE.teams.map((team) => ({ ...team, playerCount: 2, handoverCode: null })),
        }),
    });
    const add = await screen.findByRole("button", { name: "Add him to Airballs" });
    expect(add).toHaveProperty("disabled", true);
    expect(screen.getByRole("link", { name: "Drop one to make room" }).getAttribute("href")).toBe(
      "/leagues/7/teams/2",
    );
    cleanup();

    // Nobody is added while the league drafts, or once the season is over.
    open("/leagues/7/players/11", {
      ...answers(detail),
      "GET /api/v1/leagues/7": () => Response.json({ ...LEAGUE, draftStatus: "active" }),
    });
    expect(await screen.findByText(/^Free agent/)).toBeDefined();
    expect(screen.queryByRole("button", { name: /Add him/ })).toBeNull();
  });

  it("sends a commissioner with no team of their own to the players list", async () => {
    const { user } = open("/leagues/7/players/11", {
      ...answers(detail),
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": () =>
        Response.json({ ...LEAGUE, teams: LEAGUE.teams.filter((team) => team.id !== 1) }),
      "GET /api/v1/leagues/7/players?availability=available&sort=points&limit=50&offset=0&search=Sam+Fixture":
        () => Response.json({ players: [SAM], total: 1 }),
    });
    await actAsCommissioner(user, "Add players to any team");
    // The list of players opens with him searched for.
    await user.click(
      await screen.findByRole("link", { name: "Add him to a team from the players list" }),
    );
    expect((await screen.findByLabelText("Search by name")).getAttribute("value")).toBe(
      "Sam Fixture",
    );
  });

  it("shows what the injury report says, and a player with no team or games", async () => {
    open(
      "/leagues/7/players/11",
      answers(() =>
        detail({
          player: { ...RORY, nbaTeam: null },
          jersey: null,
          injury: { status: "day_to_day", comment: "Sore knee.", expectedReturn: "2026-12-10" },
          seasons: [],
          games: [],
          upcoming: [],
        }),
      ),
    );

    expect(await screen.findByText("Day-to-day")).toBeDefined();
    expect(screen.getByText(/expected back Dec 10/)).toBeDefined();
    expect(screen.getByText(/Sore knee\./)).toBeDefined();
    expect(screen.getByText("No games yet this season.")).toBeDefined();
    expect(screen.getByText("He is on no NBA team.")).toBeDefined();
    expect(screen.getByText("No games in 2026-27.")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Seasons" })).toBeNull();
  });

  it("says so when there is no such player", async () => {
    open("/leagues/7/players/11", {
      ...answers(detail),
      "GET /api/v1/leagues/7/players/11": () =>
        Response.json(
          { error: { code: "not_found", message: "No such player." } },
          { status: 404 },
        ),
    });
    expect(await screen.findByRole("heading", { name: "Not found" })).toBeDefined();
    expect(screen.getByText("No such player.")).toBeDefined();
  });

  it("lets the commissioner say which positions he has in the league", async () => {
    let page = detail();
    const { sent, user } = open("/leagues/7/players/11", {
      ...answers(() => page),
      "GET /api/v1/me": () => Response.json(ANA),
      "PUT /api/v1/leagues/7/players/11/positions": (body) => {
        const { positions } = body as { positions: ("G" | "F" | "C")[] | null };
        page = detail({
          player: { ...SAM, positions: positions ?? ["G"] },
          positionsSet: positions !== null,
        });
        return Response.json(page);
      },
    });

    await user.click(await screen.findByRole("button", { name: "Change his positions" }));
    const form = within(screen.getByRole("group", { name: "Positions in this league" }));
    expect((form.getByLabelText("Guard") as HTMLInputElement).checked).toBe(true);
    // Nobody is left without a position.
    await user.click(form.getByLabelText("Guard"));
    expect((form.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(form.getByLabelText("Center"));
    await user.click(form.getByLabelText("Forward"));
    await user.click(form.getByRole("button", { name: "Save" }));

    expect(sent).toEqual([
      { request: "PUT /api/v1/leagues/7/players/11/positions", body: { positions: ["F", "C"] } },
    ]);
    expect(await screen.findByText("BOS · F/C · #7")).toBeDefined();
    expect(
      screen.getByText("His positions here were set by the commissioner. Otherwise he would be G."),
    ).toBeDefined();
    expect(screen.queryByRole("group", { name: "Positions in this league" })).toBeNull();

    // And back to what he is without it.
    await user.click(screen.getByRole("button", { name: "Change his positions" }));
    await user.click(screen.getByRole("button", { name: "Go back to G" }));
    expect(sent[1]).toEqual({
      request: "PUT /api/v1/leagues/7/players/11/positions",
      body: { positions: null },
    });
    expect(await screen.findByText("BOS · G · #7")).toBeDefined();
    expect(screen.queryByText(/set by the commissioner/)).toBeNull();
  });

  it("shows everyone else the positions the commissioner set, with nothing to change", async () => {
    open(
      "/leagues/7/players/11",
      answers(() => detail({ player: { ...SAM, positions: ["C"] }, positionsSet: true })),
    );
    expect(await screen.findByText("BOS · C · #7")).toBeDefined();
    expect(screen.getByText(/set by the commissioner\. Otherwise he would be G\./)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Change his positions" })).toBeNull();

    // Nor can the commissioner change a season that is over.
    cleanup();
    open("/leagues/7/players/11", {
      ...answers(detail),
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": () =>
        Response.json({ ...LEAGUE, endedAt: "2027-07-10T16:00:00.000Z" }),
    });
    expect(await screen.findByRole("heading", { name: "Sam Fixture" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Change his positions" })).toBeNull();
  });

  it("is where a player's name leads from a list", async () => {
    const { user } = open("/leagues/7/players", {
      ...answers(detail),
      [FREE_AGENTS]: () => Response.json({ players: [SAM, RORY], total: 2 }),
    });

    await user.click(await screen.findByRole("link", { name: "Sam Fixture" }));

    expect(address()).toBe("/leagues/7/players/11");
    expect(await screen.findByRole("heading", { name: "Sam Fixture" })).toBeDefined();
    await user.click(screen.getByRole("link", { name: "← Players" }));
    expect(address()).toBe("/leagues/7/players");
  });

  it("loads again when the server says the stats changed", async () => {
    live();
    let points = 36;
    open(
      "/leagues/7/players/11",
      answers(() =>
        detail({ games: [game(29, "2026-10-25", { status: "live", fantasyPoints: points })] }),
      ),
    );
    expect(await screen.findByText("36.0")).toBeDefined();
    expect(screen.getByText("Live 101-99")).toBeDefined();

    points = 41.5;
    FakeStream.only.change("stats");
    expect(await screen.findByText("41.5")).toBeDefined();
  });
});

describe("a team's page", () => {
  const roster = (players: LeaguePlayer[]): TeamRoster => ({
    id: 2,
    leagueId: 7,
    name: "Airballs",
    owner: { id: BEN.id, name: "Ben" },
    rosterSize: 2,
    keepers: 0,
    keepersOpen: false,
    players,
  });
  const answers = (me: Me, players: LeaguePlayer[]) => ({
    "GET /api/v1/me": () => Response.json(me),
    "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
    "GET /api/v1/leagues/7/teams/2": () => Response.json(roster(players)),
  });

  it("shows the roster, and lets its owner drop a player", async () => {
    vi.stubGlobal("confirm", () => true);
    let players = [SAM, KIT];
    const { user } = open("/leagues/7/teams/2", {
      ...answers(BEN, players),
      "GET /api/v1/leagues/7/teams/2": () => Response.json(roster(players)),
      "DELETE /api/v1/leagues/7/teams/2/players/11": () => {
        players = [KIT];
        return Response.json(roster(players));
      },
    });

    expect(await screen.findByRole("heading", { name: "Airballs" })).toBeDefined();
    expect(screen.getByText("Your team · 2 of 2 players")).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Drop Sam Fixture" }));

    expect(await screen.findByText("Your team · 1 of 2 players")).toBeDefined();
    expect(screen.queryByText("Sam Fixture")).toBeNull();
    expect(screen.getByRole("link", { name: "Add players" }).getAttribute("href")).toBe(
      "/leagues/7/players?team=2",
    );
  });

  it("is read-only for another member, and editable for the commissioner", async () => {
    const cy: Me = { id: "u-cy", name: "Cy", email: "cy@example.com", emailVerified: true };
    open("/leagues/7/teams/2", answers(cy, [SAM]));
    expect(await screen.findByText("Ben · 1 of 2 players")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Drop Sam Fixture" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Add players" })).toBeNull();
    cleanup();

    // The commissioner sees what the member saw, until she asks for more.
    const { user } = open("/leagues/7/teams/2", answers(ANA, [SAM]));
    expect(await screen.findByText("Ben · 1 of 2 players")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Drop Sam Fixture" })).toBeNull();
    await actAsCommissioner(user, "Manage this team");
    expect(await screen.findByRole("button", { name: "Drop Sam Fixture" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Manage this team" })).toBeNull();
  });

  it("says so when the team has nobody yet", async () => {
    open("/leagues/7/teams/2", answers(BEN, []));
    expect(await screen.findByText("You have no players yet.")).toBeDefined();
  });
});

describe("rosters on the league page", () => {
  it("links each team to its roster and shows the latest moves in its feed", async () => {
    open("/leagues/7", {
      "GET /api/v1/me": () => Response.json(BEN),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([DROPPED, ADDED])),
    });

    const team = await screen.findByRole("link", { name: "Bricklayers" });
    expect(team.getAttribute("href")).toBe("/leagues/7/teams/1");
    expect(team.closest("li")?.textContent).toContain("1 player");
    expect(screen.getByRole("link", { name: "Players" }).getAttribute("href")).toBe(
      "/leagues/7/players",
    );

    const feed = within(await screen.findByRole("list", { name: "League feed" }));
    const latest = feed.getByRole("listitem", { name: "Airballs's move for Kit Unreal" });
    const earlier = feed.getByRole("listitem", { name: "Bricklayers's move for Sam Fixture" });
    expect(latest.textContent).toContain("Airballs dropped Kit Unreal · by the commissioner");
    expect(earlier.textContent).toContain("Bricklayers added Sam Fixture");
    expect(earlier.textContent).not.toContain("commissioner");
    expect(within(latest).getByRole("link", { name: "Airballs" }).getAttribute("href")).toBe(
      "/leagues/7/teams/2",
    );
    // Both fit on the league page, so nothing leads to more of them.
    expect(screen.queryByRole("link", { name: "The whole feed" })).toBeNull();
  });
});

describe("this week on the league page", () => {
  it("lists each team's score so far, leading to its lineup", async () => {
    const { user } = open("/leagues/7", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
      "GET /api/v1/leagues/7/teams/2/lineup": () => Response.json(lineupOf()),
    });

    const scores = within(await screen.findByRole("list", { name: "This week's scores" }));
    expect(screen.getByRole("heading", { name: /This week.*Nov 30 – Dec 6/ })).toBeDefined();
    const rows = scores.getAllByRole("listitem").map((row) => row.textContent);
    expect(rows).toEqual(["Airballs 1 of 2 locked25.0", "Bricklayers 0 of 2 locked0.0"]);

    await user.click(scores.getByRole("link", { name: /Airballs/ }));
    expect(address()).toBe("/leagues/7/teams/2/lineup");
  });
});

const GAME = {
  id: 31,
  day: "2026-11-30",
  startsAt: "2026-12-01T00:00:00.000Z",
  opponent: "BOS",
  home: false,
};
const RORY_C = { id: 3, name: "Rory Mock", positions: ["C" as const], nbaTeam: "DET" };
const KIT_G = { id: 4, name: "Kit Unreal", positions: ["G" as const], nbaTeam: "DET" };

/** Ana's lineup on the Tuesday: nothing locked, Rory's Monday game ready, Kit yet to play. */
const lineupOf = (changes: Partial<TeamLineup> = {}): TeamLineup => ({
  team: { id: 1, leagueId: 7, name: "Bricklayers", owner: { id: ANA.id, name: "Ana" } },
  canEdit: true,
  week: THIS_WEEK,
  slots: [
    { slot: "G", lock: null },
    { slot: "C", lock: null },
  ],
  total: 0,
  candidates: [
    {
      player: { ...RORY_C, injury: null },
      state: "lockable",
      game: { ...GAME, fantasyPoints: 32 },
      inPlay: null,
      live: null,
      lockUntil: "2026-12-06T00:00:00.000Z",
      openSlots: ["C"],
      nextGame: { ...GAME, id: 33, day: "2026-12-05", startsAt: "2026-12-06T00:00:00.000Z" },
    },
    {
      player: { ...KIT_G, injury: "questionable" },
      state: "waiting",
      game: null,
      inPlay: null,
      live: null,
      lockUntil: null,
      openSlots: [],
      nextGame: {
        id: 33,
        day: "2026-12-05",
        startsAt: "2026-12-06T00:00:00.000Z",
        opponent: "BOS",
        home: true,
      },
    },
  ],
  ...changes,
});

const LOCKED: TeamLineup = lineupOf({
  slots: [
    { slot: "G", lock: null },
    { slot: "C", lock: { player: RORY_C, game: GAME, fantasyPoints: 32, auto: false } },
  ],
  total: 32,
  candidates: lineupOf().candidates.slice(1),
});

describe("a team's lineup", () => {
  const answers = (me: Me, lineup: TeamLineup) => ({
    "GET /api/v1/me": () => Response.json(me),
    "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
    "GET /api/v1/leagues/7/teams/1/lineup": () => Response.json(lineup),
  });

  it("shows the slots, the games that can be locked and who is still to play", async () => {
    open("/leagues/7/teams/1/lineup", answers(ANA, lineupOf()));

    expect(await screen.findByRole("heading", { name: "Bricklayers lineup" })).toBeDefined();
    expect(screen.getByText(/Your team · Week of Nov 30 – Dec 6/)).toBeDefined();
    expect(screen.getByText("0.0 points")).toBeDefined();
    expect(screen.getByText(/0 of 2 slots filled · closes/)).toBeDefined();

    const slots = within(screen.getByRole("list", { name: "Lineup" })).getAllByRole("listitem");
    expect(slots.map((slot) => slot.textContent)).toEqual(["GEmpty", "CEmpty"]);

    const rory = within(screen.getByText("Rory Mock").closest("li") as HTMLElement);
    expect(rory.getByText("32.0 points")).toBeDefined();
    expect(rory.getByText(/Mon @ BOS/)).toBeDefined();
    expect(rory.getByText(/^Lock by /)).toBeDefined();
    expect(rory.getByRole("button", { name: "Lock Rory Mock at C" })).toBeDefined();

    const kit = within(screen.getByText("Kit Unreal").closest("li") as HTMLElement);
    expect(kit.getByText("Questionable")).toBeDefined();
    expect(kit.getByText(/^Next: Sat vs BOS, /)).toBeDefined();
    expect(kit.queryByRole("button")).toBeNull();
    expect(screen.getByRole("link", { name: "← Week before" }).getAttribute("href")).toBe(
      "/leagues/7/teams/1/lineup?week=2026-11-23",
    );
  });

  it("follows a game being played: its score and clock, the player's line, and what it is heading for", async () => {
    const [rory, kit] = lineupOf().candidates as [LineupCandidate, LineupCandidate];
    const inPlay = {
      game: GAME,
      period: 2,
      clock: "9:07",
      score: { own: 38, opponent: 25 },
      counts: true,
    };
    const playing: LineupCandidate = {
      ...kit,
      state: "live",
      inPlay,
      live: {
        game: GAME,
        minutes: 12,
        stats: { points: 14, rebounds: 6, steals: 1 },
        fantasyPoints: 18,
        projected: 29.5,
      },
    };
    // Rory's team is playing too, but he has not come on.
    const benched: LineupCandidate = {
      ...rory,
      state: "live",
      game: null,
      lockUntil: null,
      inPlay,
    };
    open("/leagues/7/teams/1/lineup", answers(ANA, lineupOf({ candidates: [playing, benched] })));

    const list = within(await screen.findByRole("list", { name: "Playing now" }));
    const row = within(list.getByText("Kit Unreal").closest("li") as HTMLElement);
    expect(row.getByText("Mon @ BOS · DET 38, BOS 25 · Q2 9:07")).toBeDefined();
    expect(row.getByText("18.0")).toBeDefined();
    expect(row.getByText("so far")).toBeDefined();
    expect(row.getByText("Heading for 29.5")).toBeDefined();
    const line = (row.getByTitle("points").closest(".statline") as HTMLElement).children;
    expect([...line].map((part) => part.textContent)).toEqual([
      "12 MIN",
      "14 PTS",
      "6 REB",
      "0 AST",
      "1 STL",
      "0 BLK",
      "0 TO",
      "Heading for 29.5",
    ]);
    const other = within(list.getByText("Rory Mock").closest("li") as HTMLElement);
    expect(other.getByText("Mon @ BOS · DET 38, BOS 25 · Q2 9:07")).toBeDefined();
    expect(other.getByText("Has not been in the game")).toBeDefined();
    expect(other.queryByText("so far")).toBeNull();
    // A game still being played cannot be locked, and its players are in no other list.
    expect(screen.getByText("No game can be locked right now.")).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Rest of the roster" })).toBeNull();
  });

  it("asks again by itself while a game is on and nothing is pushed to the page", async () => {
    const [, kit] = lineupOf().candidates as [LineupCandidate, LineupCandidate];
    const playing = (fantasyPoints: number): LineupCandidate => ({
      ...kit,
      state: "live",
      inPlay: {
        game: GAME,
        period: 2,
        clock: "9:07",
        score: { own: 38, opponent: 25 },
        counts: true,
      },
      live: { game: GAME, minutes: 12, stats: { points: 14 }, fantasyPoints, projected: 29.5 },
    });
    let points = 18;
    let asked = 0;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // This browser holds no stream (the test put none in).
    open("/leagues/7/teams/1/lineup", {
      ...answers(ANA, lineupOf()),
      "GET /api/v1/leagues/7/teams/1/lineup": () => {
        asked++;
        return Response.json(lineupOf({ candidates: [playing(points)] }));
      },
    });
    const list = within(await screen.findByRole("list", { name: "Playing now" }));
    expect(list.getByText("18.0")).toBeDefined();
    expect(asked).toBe(1);

    points = 21.5;
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    expect(await list.findByText("21.5")).toBeDefined();
    expect(asked).toBe(2);
  });

  it("does not ask by itself when no game is on, or when changes are pushed to it", async () => {
    const [, kit] = lineupOf().candidates as [LineupCandidate, LineupCandidate];
    const playing: LineupCandidate = {
      ...kit,
      state: "live",
      inPlay: {
        game: GAME,
        period: 2,
        clock: "9:07",
        score: { own: 38, opponent: 25 },
        counts: true,
      },
    };
    let on = false;
    let asked = 0;
    live();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open("/leagues/7/teams/1/lineup", {
      ...answers(ANA, lineupOf()),
      "GET /api/v1/leagues/7/teams/1/lineup": () => {
        asked++;
        return Response.json(on ? lineupOf({ candidates: [playing] }) : lineupOf());
      },
    });
    await screen.findByRole("heading", { name: "Games to lock" });
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    expect(asked).toBe(1);

    // A game starts, and the page is told: from here the stream is what it follows by.
    on = true;
    FakeStream.only.say("ready");
    FakeStream.only.change("stats");
    await screen.findByRole("list", { name: "Playing now" });
    expect(asked).toBe(2);
    FakeStream.only.say("ping");
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    expect(asked).toBe(2);
  });

  it("says why a player whose game is on has nothing to show", async () => {
    const [rory, kit] = lineupOf().candidates as [LineupCandidate, LineupCandidate];
    const on = { game: GAME, period: 1, clock: "Q1 4:00", score: { own: 20, opponent: 18 } };
    // Kit was picked up after the tip-off, and of Rory's game nothing has come in.
    const late: LineupCandidate = { ...kit, state: "live", inPlay: { ...on, counts: false } };
    const early: LineupCandidate = {
      ...rory,
      state: "live",
      game: null,
      lockUntil: null,
      inPlay: { game: GAME, period: null, clock: null, score: null, counts: true },
    };
    open("/leagues/7/teams/1/lineup", answers(ANA, lineupOf({ candidates: [late, early] })));

    const list = within(await screen.findByRole("list", { name: "Playing now" }));
    const kitRow = within(list.getByText("Kit Unreal").closest("li") as HTMLElement);
    // A clock that names its period is said as it is.
    expect(kitRow.getByText("Mon @ BOS · DET 20, BOS 18 · Q1 4:00")).toBeDefined();
    expect(
      kitRow.getByText("Joined the team after the tip-off, so this game does not count"),
    ).toBeDefined();
    const roryRow = within(list.getByText("Rory Mock").closest("li") as HTMLElement);
    expect(roryRow.getByText(/^Mon @ BOS · tip-off \d{1,2}:\d{2} [AP]M$/)).toBeDefined();
    expect(roryRow.getByText("No numbers from the game yet")).toBeDefined();
  });

  it("locks a game into the slot you pick, after asking", async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    let lineup = lineupOf();
    const { sent, user } = open("/leagues/7/teams/1/lineup", {
      ...answers(ANA, lineup),
      "GET /api/v1/leagues/7/teams/1/lineup": () => Response.json(lineup),
      "POST /api/v1/leagues/7/teams/1/lineup/locks": () => {
        lineup = LOCKED;
        return Response.json(LOCKED, { status: 201 });
      },
    });

    await user.click(await screen.findByRole("button", { name: "Lock Rory Mock at C" }));

    expect(confirm).toHaveBeenCalledWith(
      "Lock Rory Mock's 32.0 points at C? This can't be undone, and he can't be used again this week.",
    );
    expect(await screen.findByText(/1 of 2 slots filled/)).toBeDefined();
    expect(screen.getByText("32.0 points")).toBeDefined();
    const slots = within(screen.getByRole("list", { name: "Lineup" })).getAllByRole("listitem");
    expect(slots.map((slot) => slot.textContent)).toEqual(["GEmpty", "CRory MockMon @ BOS32.0"]);
    expect(screen.getByText("No game can be locked right now.")).toBeDefined();
    expect(sent).toEqual([
      {
        request: "POST /api/v1/leagues/7/teams/1/lineup/locks",
        body: { playerId: 3, gameId: 31, slot: "C" },
      },
    ]);
  });

  it("does nothing when you decide against it, and says why a lock was refused", async () => {
    let agree = false;
    vi.stubGlobal("confirm", () => agree);
    const { sent, user } = open("/leagues/7/teams/1/lineup", {
      ...answers(ANA, lineupOf()),
      "POST /api/v1/leagues/7/teams/1/lineup/locks": () =>
        Response.json(
          {
            error: {
              code: "conflict",
              message:
                "Rory Mock has played again since. Look at his latest game before locking it.",
            },
          },
          { status: 409 },
        ),
    });

    await user.click(await screen.findByRole("button", { name: "Lock Rory Mock at C" }));
    expect(sent).toEqual([]);

    agree = true;
    await user.click(screen.getByRole("button", { name: "Lock Rory Mock at C" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Rory Mock has played again since. Look at his latest game before locking it.",
    );
  });

  it("can be read but not changed by the rest of the league", async () => {
    open("/leagues/7/teams/1/lineup", answers(BEN, lineupOf({ canEdit: false })));

    expect(await screen.findByText(/Ana · Week of/)).toBeDefined();
    expect(screen.getByText("32.0 points")).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Lock / })).toBeNull();
  });

  it("says when a player has no slot left to go in", async () => {
    const [rory, kit] = lineupOf().candidates;
    if (!rory || !kit) throw new Error("fixture changed");
    open(
      "/leagues/7/teams/1/lineup",
      answers(ANA, lineupOf({ candidates: [{ ...rory, openSlots: [] }, kit] })),
    );
    expect(await screen.findByText("No empty slot fits him.")).toBeDefined();
  });

  it("shows a closed week as final, with what the close filled in", async () => {
    const closed = lineupOf({
      week: {
        ...THIS_WEEK,
        start: "2026-11-23",
        end: "2026-11-29",
        closed: true,
        previous: null,
        next: "2026-11-30",
      },
      slots: [
        { slot: "G", lock: null },
        { slot: "C", lock: { player: RORY_C, game: GAME, fantasyPoints: 9, auto: true } },
      ],
      total: 9,
      candidates: [],
    });
    open("/leagues/7/teams/1/lineup?week=2026-11-23", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
      "GET /api/v1/leagues/7/teams/1/lineup?week=2026-11-23": () => Response.json(closed),
    });

    expect(await screen.findByText("9.0 points")).toBeDefined();
    expect(screen.getByText("· final")).toBeDefined();
    expect(screen.getByText(/filled at the close/)).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Games to lock" })).toBeNull();
    expect(screen.getByRole("link", { name: "Week after →" }).getAttribute("href")).toBe(
      "/leagues/7/teams/1/lineup?week=2026-11-30",
    );
    expect(screen.queryByRole("link", { name: "← Week before" })).toBeNull();
  });
});

const side = (id: number, name: string, score: number | null, seed: number | null = null) => ({
  team: { id, name },
  score,
  seed,
});
type Side = ReturnType<typeof side>;
/** A matchup as a week of the schedule lists it. The winner is worked out unless given. */
const game = (id: number, home: Side, away: Side, changes: Partial<Matchup> = {}): Matchup => ({
  id,
  kind: "regular",
  home,
  away,
  winner: null,
  tiebreak: null,
  ...changes,
});

/** Three weeks of Bricklayers against Airballs: one played, one open, one to come. */
const SCHEDULE: LeagueSchedule = {
  weeks: [
    {
      number: 1,
      start: "2026-11-23",
      end: "2026-11-29",
      state: "final",
      playoff: null,
      matchups: [
        game(51, side(1, "Bricklayers", 41.5), side(2, "Airballs", 38), { winner: "home" }),
      ],
      byes: [],
    },
    {
      number: 2,
      start: "2026-11-30",
      end: "2026-12-06",
      state: "open",
      playoff: null,
      matchups: [game(52, side(2, "Airballs", 25), side(1, "Bricklayers", 0))],
      byes: [{ id: 3, name: "Cherry Pickers" }],
    },
    {
      number: 3,
      start: "2026-12-07",
      end: "2026-12-13",
      state: "upcoming",
      playoff: null,
      matchups: [game(53, side(1, "Bricklayers", null), side(2, "Airballs", null))],
      byes: [],
    },
  ],
  playoffs: null,
  currentWeek: "2026-11-30",
  canEdit: true,
  canDiscard: false,
};

const STANDINGS: LeagueStandings = {
  weeksPlayed: 1,
  weeks: 3,
  playoffTeams: 0,
  teams: [
    {
      rank: 1,
      team: { id: 1, name: "Bricklayers", owner: { id: ANA.id, name: "Ana" } },
      wins: 1,
      losses: 0,
      ties: 0,
      pointsFor: 41.5,
      pointsAgainst: 38,
      pointsLeft: null,
    },
    {
      rank: 2,
      team: { id: 2, name: "Airballs", owner: { id: BEN.id, name: "Ben" } },
      wins: 0,
      losses: 1,
      ties: 0,
      pointsFor: 38,
      pointsAgainst: 41.5,
      pointsLeft: null,
    },
  ],
};

/** The open week of `SCHEDULE` as the forecast sees it: Bricklayers behind, but likelier to win. */
const FORECAST: WeekForecast = {
  week: "2026-11-30",
  teams: [
    { team: { id: 1, name: "Bricklayers" }, score: 0, projected: 61.4 },
    { team: { id: 2, name: "Airballs" }, score: 25, projected: 58.2 },
  ],
  matchups: [{ id: 52, home: 0.44, away: 0.56 }],
};

describe("a league with a schedule", () => {
  const answers = (me: Me) => ({
    "GET /api/v1/me": () => Response.json(me),
    "GET /api/v1/leagues/7": () => Response.json({ ...LEAGUE, hasSchedule: true }),
    "GET /api/v1/leagues/7/schedule": () => Response.json(SCHEDULE),
    "GET /api/v1/leagues/7/standings": () => Response.json(STANDINGS),
  });

  it("adds the points each team left on the table to the standings once a week has them", async () => {
    const [first, second] = STANDINGS.teams;
    if (!first || !second) throw new Error("no standings");
    open("/leagues/7", {
      ...answers(ANA),
      "GET /api/v1/leagues/7/matchups/52": () => Response.json(MATCHUP),
      "GET /api/v1/leagues/7/standings": () =>
        Response.json({
          ...STANDINGS,
          teams: [
            { ...first, pointsLeft: 12.5 },
            { ...second, pointsLeft: null },
          ],
        }),
    });
    const table = within(await screen.findByRole("table", { name: "Standings" }));
    expect(table.getAllByRole("row").map((row) => row.textContent)).toEqual([
      "#TeamW-L-TPFPALeft",
      "1Bricklayers1-0-041.538.012.5",
      "2Airballs0-1-038.041.5",
    ]);
    expect(table.getByTitle(/Points left on the table/).textContent).toBe("Left");
    // A phone cannot hold a pointer over the heading, so the page says it too.
    expect(
      screen.getByText(
        "PF and PA are points for and against. Left is what a team's best lineups would have added.",
      ),
    ).toBeDefined();
  });

  it("shows the standings, and leads with your own matchup as a headline", async () => {
    const { user } = open("/leagues/7", {
      ...answers(ANA),
      "GET /api/v1/leagues/7/matchups/52": () => Response.json(MATCHUP),
    });

    const table = within(await screen.findByRole("table", { name: "Standings" }));
    expect(screen.getByRole("heading", { name: /Standings.*after 1 of 3 weeks/ })).toBeDefined();
    const rows = table.getAllByRole("row").map((row) => row.textContent);
    expect(rows).toEqual(["#TeamW-L-TPFPA", "1Bricklayers1-0-041.538.0", "2Airballs0-1-038.041.5"]);

    // The league's name is still the page's title, set small above the headline.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Friday Night Hoops");
    expect(screen.getByText("Week 2 · Nov 30 – Dec 6")).toBeDefined();
    expect(
      screen.getByRole("heading", { name: "Bricklayers down 25.0 with two to lock" }),
    ).toBeDefined();
    // Her own side comes first, with how much of each lineup is locked.
    const band = screen.getByRole("link", { name: "Your matchup: Airballs 25.0, Bricklayers 0.0" });
    expect(band.textContent).toBe("Bricklayers0.00 of 2 lockedAirballs25.01 of 2 locked");
    expect(band.querySelector(".ahead")?.textContent).toContain("Airballs");
    expect(screen.getByRole("heading", { name: "Around the league" })).toBeDefined();
    expect(screen.getByText("Bye: Cherry Pickers")).toBeDefined();
    await user.click(band);
    expect(address()).toBe("/leagues/7/matchups/52");
  });

  it("says how likely each side is to win the week being played", async () => {
    open("/leagues/7", {
      ...answers(ANA),
      "GET /api/v1/leagues/7/forecast": () => Response.json(FORECAST),
    });

    // Her own chance, in the band and in its name, with what each side is on course for.
    const band = await screen.findByRole("link", {
      name: "Your matchup: Airballs 25.0, Bricklayers 0.0. Your chance of winning: 56%",
    });
    expect(band.textContent).toBe(
      "Bricklayers0.056% to winProjected 61.40 of 2 lockedAirballs25.044% to winProjected 58.21 of 2 locked",
    );
    // The bar under them is cut where the chances are, her side being the likelier.
    const bar = band.querySelector(".bar") as HTMLElement;
    expect(bar.className).toBe("bar first");
    expect(bar.style.getPropertyValue("--share")).toBe("56%");
    cleanup();

    // The schedule gives the chances for the week being played and no other.
    open("/leagues/7/schedule", {
      ...answers(ANA),
      "GET /api/v1/leagues/7/forecast": () => Response.json(FORECAST),
    });
    const playing = await screen.findByRole("link", {
      name: "Airballs 25.0, Bricklayers 0.0. Chances: 44% and 56%",
    });
    expect(playing.textContent).toBe("Airballs44%25.0Bricklayers56%0.0");
    expect(screen.getByRole("link", { name: "Bricklayers 41.5, Airballs 38.0" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Bricklayers vs Airballs" })).toBeDefined();
  });

  it("lists every matchup of the week for a team that sits it out", async () => {
    const cy: Me = { id: "u-cy", name: "Cy", email: "cy@example.com", emailVerified: true };
    const { user } = open("/leagues/7", {
      ...answers(cy),
      "GET /api/v1/leagues/7": () =>
        Response.json({
          ...LEAGUE,
          hasSchedule: true,
          teams: [
            ...LEAGUE.teams,
            {
              id: 3,
              name: "Cherry Pickers",
              owner: { id: cy.id, name: "Cy" },
              playerCount: 0,
              handoverCode: null,
            },
          ],
        }),
      "GET /api/v1/leagues/7/matchups/52": () => Response.json(MATCHUP),
    });

    expect(await screen.findByRole("heading", { name: /Week 2.*Nov 30 – Dec 6/ })).toBeDefined();
    expect(screen.getByRole("heading", { level: 1 }).className).toBe("");
    expect(screen.queryByRole("link", { name: /^Your matchup/ })).toBeNull();
    const matchups = within(screen.getByRole("list", { name: "This week's matchups" }));
    expect(screen.getByText("Bye: Cherry Pickers")).toBeDefined();
    await user.click(matchups.getByRole("link", { name: "Airballs 25.0, Bricklayers 0.0" }));
    expect(address()).toBe("/leagues/7/matchups/52");
  });

  it("shows your lineup as it stands, with the way to lock a game", async () => {
    open("/leagues/7", {
      ...answers(ANA),
      "GET /api/v1/leagues/7/teams/1/lineup": () =>
        Response.json({
          team: { id: 1, leagueId: 7, name: "Bricklayers", owner: { id: ANA.id, name: "Ana" } },
          canEdit: true,
          week: THIS_WEEK,
          slots: [
            { slot: "G", lock: { player: KIT_G, game: GAME, fantasyPoints: 25, auto: false } },
            { slot: "C", lock: null },
          ],
          total: 25,
          candidates: [],
        } satisfies TeamLineup),
    });

    const lineup = within(await screen.findByRole("list", { name: "Your lineup" }));
    expect(lineup.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "GKit UnrealMon @ BOS25.0",
      "CEmpty",
    ]);
    expect(screen.getByRole("heading", { name: /Your lineup.*1 of 2 locked/ })).toBeDefined();
    expect(screen.getByRole("link", { name: "Lock a game" }).getAttribute("href")).toBe(
      "/leagues/7/teams/1/lineup",
    );
  });

  it("follows the games of your players that are on, under your lineup", async () => {
    open("/leagues/7", {
      ...answers(ANA),
      "GET /api/v1/leagues/7/teams/1/lineup": () =>
        Response.json({
          team: { id: 1, leagueId: 7, name: "Bricklayers", owner: { id: ANA.id, name: "Ana" } },
          canEdit: true,
          week: THIS_WEEK,
          slots: [{ slot: "C", lock: null }],
          total: 0,
          candidates: [
            {
              player: { ...RORY_C, injury: null },
              state: "live",
              game: null,
              inPlay: {
                game: GAME,
                period: 3,
                clock: "Q3 5:00",
                score: { own: 70, opponent: 66 },
                counts: true,
              },
              live: {
                game: GAME,
                minutes: 24,
                stats: { points: 16, rebounds: 9 },
                fantasyPoints: 26.8,
                projected: 38,
              },
              lockUntil: null,
              openSlots: [],
              nextGame: null,
            },
          ],
        } satisfies TeamLineup),
    });

    const playing = within(await screen.findByRole("list", { name: "Playing now" }));
    expect(screen.getByRole("heading", { name: "Playing now" })).toBeDefined();
    expect(playing.getByText("Mon @ BOS · DET 70, BOS 66 · Q3 5:00")).toBeDefined();
    expect(playing.getByText("26.8")).toBeDefined();
    expect(playing.getByText("Heading for 38.0")).toBeDefined();
  });

  it("no longer offers to invite, remove or leave", async () => {
    open("/leagues/7", answers(ANA));
    await screen.findByRole("link", { name: /^Your matchup/ });
    expect(screen.queryByLabelText("Invite link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    cleanup();

    open("/leagues/7", answers(BEN));
    await screen.findByRole("link", { name: /^Your matchup/ });
    expect(screen.queryByRole("button", { name: "Leave league" })).toBeNull();
    expect(screen.getByRole("button", { name: "Rename" })).toBeDefined();
  });

  it("says on the schedule page how the forecast has done, once a week it forecast has closed", async () => {
    open("/leagues/7/schedule", {
      ...answers(BEN),
      "GET /api/v1/leagues/7/forecast/record": () =>
        Response.json({
          matchups: 9,
          favorites: { matchups: 8, won: 6 },
          bands: [
            { from: 0.5, to: 0.6, matchups: 5, won: 3 },
            { from: 0.9, to: 1, matchups: 3, won: 3 },
          ],
          scoreError: 21.4,
        }),
    });

    const section = within(
      (await screen.findByRole("heading", { name: "How the forecast has done" }))
        .parentElement as HTMLElement,
    );
    expect(section.getByText(/its favorite has won 6 of 8\./)).toBeDefined();
    expect(section.getByText(/has ended 21\.4 from the one forecast/)).toBeDefined();
    const rows = within(section.getByRole("table", { name: "The forecast's favorites" }))
      .getAllByRole("row")
      .map((row) => row.textContent);
    expect(rows).toEqual(["Chance it gaveMatchupsFavorite won", "50% to 60%53", "90% to 100%33"]);
  });

  it("lists every week on the schedule page, with results and what is to come", async () => {
    open("/leagues/7/schedule", answers(BEN));

    expect(
      await screen.findByRole("heading", { name: /Week 1.*Nov 23 – Nov 29.*final/ }),
    ).toBeDefined();
    expect(screen.getByRole("heading", { name: /Week 2.*this week/ })).toBeDefined();
    const played = within(screen.getByRole("list", { name: "Week 1" }));
    const result = played.getByRole("link", { name: "Bricklayers 41.5, Airballs 38.0" });
    expect(within(result).getByText("Bricklayers").className).toBe("winner");
    expect(within(result).getByText("Airballs").className).toBe("");
    const coming = within(screen.getByRole("list", { name: "Week 3" }));
    expect(coming.getByRole("link", { name: "Bricklayers vs Airballs" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Discard the schedule" })).toBeNull();
  });

  it("lets the commissioner discard it until the first week closes", async () => {
    let discarded = false;
    vi.stubGlobal("confirm", () => true);
    const { user } = open("/leagues/7/schedule", {
      ...answers(ANA),
      "GET /api/v1/leagues/7/schedule": () =>
        Response.json(discarded ? NO_SCHEDULE : { ...SCHEDULE, canDiscard: true }),
      "DELETE /api/v1/leagues/7/schedule": () => {
        discarded = true;
        return new Response(null, { status: 204 });
      },
    });

    await user.click(await screen.findByRole("button", { name: "Discard the schedule" }));
    expect(await screen.findByRole("button", { name: "Make the schedule" })).toBeDefined();
  });
});

describe("a league without a schedule", () => {
  const answers = (me: Me) => ({
    "GET /api/v1/me": () => Response.json(me),
    "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
  });

  it("points the commissioner to making one, and tells everyone else to wait", async () => {
    const { user } = open("/leagues/7", answers(ANA));
    await screen.findByRole("list", { name: "This week's scores" });
    expect(screen.queryByRole("heading", { name: /Standings/ })).toBeNull();
    await user.click(screen.getByRole("link", { name: "Make the schedule" }));
    expect(address()).toBe("/leagues/7/schedule");
    cleanup();

    open("/leagues/7", {
      ...answers(BEN),
      "GET /api/v1/leagues/7/schedule": () => Response.json({ ...NO_SCHEDULE, canEdit: false }),
    });
    expect(
      await screen.findByText("The commissioner has not made the schedule yet."),
    ).toBeDefined();
    expect(screen.queryByRole("link", { name: "Make the schedule" })).toBeNull();
  });

  it("is made by the commissioner: a first week and a number of weeks", async () => {
    let asked = "";
    vi.stubGlobal("confirm", (question: string) => {
      asked = question;
      return true;
    });
    let made = false;
    const { sent, user } = open("/leagues/7/schedule", {
      ...answers(ANA),
      "GET /api/v1/leagues/7/schedule": () => Response.json(made ? SCHEDULE : NO_SCHEDULE),
      "POST /api/v1/leagues/7/schedule": () => {
        made = true;
        return Response.json(SCHEDULE, { status: 201 });
      },
    });

    const first = (await screen.findByLabelText("First week")) as HTMLSelectElement;
    expect([...first.options].slice(0, 2).map((option) => option.text)).toEqual([
      "This week (Nov 30 – Dec 6)",
      "Dec 7 – Dec 13",
    ]);
    // Two teams play each other every week; two rounds is the default.
    const weeks = screen.getByLabelText("Number of weeks") as HTMLInputElement;
    expect(weeks.value).toBe("2");
    expect(
      screen.getByText("With 2 teams, everyone plays everyone else once every 1 week."),
    ).toBeDefined();

    await user.selectOptions(first, "2026-12-07");
    await user.clear(weeks);
    await user.type(weeks, "12");
    await user.click(screen.getByRole("button", { name: "Make the schedule" }));

    expect(await screen.findByRole("heading", { name: /Week 1/ })).toBeDefined();
    expect(asked).toBe(
      "Make a 12-week schedule for these 2 teams? Nobody can join or leave the league while it has one.",
    );
    expect(sent).toEqual([
      {
        request: "POST /api/v1/leagues/7/schedule",
        body: { firstWeek: "2026-12-07", weeks: 12, playoffTeams: 0, reseed: false },
      },
    ]);
  });

  it("says why a schedule could not be made, and waits for a second team", async () => {
    vi.stubGlobal("confirm", () => true);
    const { user } = open("/leagues/7/schedule", {
      ...answers(ANA),
      "POST /api/v1/leagues/7/schedule": () =>
        Response.json(
          { error: { code: "conflict", message: "This league already has a schedule." } },
          { status: 409 },
        ),
    });
    await user.click(await screen.findByRole("button", { name: "Make the schedule" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This league already has a schedule.",
    );
    cleanup();

    open("/leagues/7/schedule", {
      ...answers(ANA),
      "GET /api/v1/leagues/7": () => Response.json({ ...LEAGUE, teams: LEAGUE.teams.slice(0, 1) }),
    });
    expect(
      await screen.findByText("A schedule needs at least two teams. Invite someone first."),
    ).toBeDefined();
  });
});

const MATCHUP: MatchupDetail = {
  id: 52,
  leagueId: 7,
  kind: "regular",
  number: 2,
  playoff: null,
  week: { start: "2026-11-30", end: "2026-12-06", closesAt: "2026-12-07T17:00:00.000Z" },
  state: "open",
  winner: null,
  tiebreak: null,
  home: {
    team: { id: 2, name: "Airballs", owner: { id: BEN.id, name: "Ben" } },
    seed: null,
    total: 25,
    bestGame: 25,
    slots: [
      { slot: "G", lock: { player: KIT_G, game: GAME, fantasyPoints: 25, auto: false } },
      { slot: "C", lock: null },
    ],
  },
  away: {
    team: { id: 1, name: "Bricklayers", owner: { id: ANA.id, name: "Ana" } },
    seed: null,
    total: 0,
    bestGame: 0,
    slots: [
      { slot: "G", lock: null },
      { slot: "C", lock: null },
    ],
  },
};

describe("a matchup", () => {
  const answers = (matchup: MatchupDetail) => ({
    "GET /api/v1/me": () => Response.json(ANA),
    "GET /api/v1/leagues/7/matchups/52": () => Response.json(matchup),
  });

  it("shows both lineups and who is ahead while the week is open", async () => {
    open("/leagues/7/matchups/52", answers(MATCHUP));

    expect(await screen.findByRole("heading", { name: "Airballs vs Bricklayers" })).toBeDefined();
    expect(screen.getByText(/^Week 2 · Nov 30 – Dec 6 · closes /)).toBeDefined();
    expect(screen.getByText("Airballs leads by 25.0.")).toBeDefined();
    const theirs = within(screen.getByRole("list", { name: "Airballs lineup" }));
    expect(theirs.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "GKit UnrealMon @ BOS25.0",
      "CEmpty",
    ]);
    const mine = within(screen.getByRole("list", { name: "Bricklayers lineup" }));
    expect(mine.getAllByText("Empty")).toHaveLength(2);
    // The scores between the two rules, the leader marked, and the week day by day.
    const band = screen.getByText("Ben · 1 of 2 locked").closest(".scoreband") as HTMLElement;
    expect(band.textContent).toBe(
      "Airballs25.0Ben · 1 of 2 lockedBricklayers0.0Ana · 0 of 2 locked",
    );
    expect(band.querySelector(".ahead")?.textContent).toContain("Airballs");
    const byDay = within(screen.getByRole("table", { name: "Points by day" }));
    expect(byDay.getAllByRole("row").map((row) => row.textContent)).toEqual([
      "TeamMonTueWedThuFriSatSunTotal",
      "Airballs25.025.0",
      "Bricklayers0.0",
    ]);
    expect(
      screen.getByRole("link", { name: "Bricklayers: the whole week" }).getAttribute("href"),
    ).toBe("/leagues/7/teams/1/lineup?week=2026-11-30");
    expect(screen.getByRole("link", { name: "← Schedule" }).getAttribute("href")).toBe(
      "/leagues/7/schedule",
    );
  });

  it("gives each side's chance while the week is open, and says where it comes from", async () => {
    open("/leagues/7/matchups/52", {
      ...answers(MATCHUP),
      "GET /api/v1/leagues/7/forecast": () => Response.json(FORECAST),
    });
    const chance = await screen.findByText(/44%/);
    expect((chance.closest(".scoreband") as HTMLElement).textContent).toBe(
      "Airballs25.044% to winProjected 58.2Ben · 1 of 2 lockedBricklayers0.056% to winProjected 61.4Ana · 0 of 2 locked",
    );
    expect(screen.getByText(/playing the rest of the week out 2,000 times/)).toBeDefined();
    cleanup();

    // A forecast about another week says nothing about this one.
    open("/leagues/7/matchups/52", {
      ...answers(MATCHUP),
      "GET /api/v1/leagues/7/forecast": () => Response.json({ ...FORECAST, week: "2026-12-07" }),
    });
    await screen.findByText("Ben · 1 of 2 locked");
    expect(screen.queryByText(/to win/)).toBeNull();
    cleanup();

    // A week that is over has a result and no chances, and none are asked for.
    open("/leagues/7/matchups/52", {
      ...answers({ ...MATCHUP, state: "final", winner: "home" }),
      "GET /api/v1/leagues/7/forecast": () => {
        throw new Error("asked for a forecast of a finished week");
      },
    });
    await screen.findByText("Final: Airballs won by 25.0.");
    expect(screen.queryByText(/to win/)).toBeNull();
  });

  it("says who won once the week is final, or that it was a tie", async () => {
    const final: MatchupDetail = { ...MATCHUP, state: "final", winner: "home" };
    open("/leagues/7/matchups/52", answers(final));
    expect(await screen.findByText("Final: Airballs won by 25.0.")).toBeDefined();
    cleanup();

    open(
      "/leagues/7/matchups/52",
      answers({ ...final, home: { ...final.home, total: 0 }, winner: "tie" }),
    );
    expect(await screen.findByText("Final: a tie.")).toBeDefined();
    cleanup();

    open("/leagues/7/matchups/52", answers({ ...MATCHUP, state: "upcoming" }));
    expect(await screen.findByText("Not started yet.")).toBeDefined();
  });
});

/**
 * A season of one week and playoffs for four of the league's five teams: the
 * semifinals are being played and the final is still to be drawn.
 */
const PLAYOFFS: LeagueSchedule = {
  weeks: [
    SCHEDULE.weeks[0] as LeagueSchedule["weeks"][number],
    {
      number: 2,
      start: "2026-11-30",
      end: "2026-12-06",
      state: "open",
      playoff: { round: 1, rounds: 2 },
      matchups: [
        game(61, side(1, "Bricklayers", 30, 1), side(4, "Dunkers", 12.5, 4), { kind: "playoff" }),
        game(62, side(2, "Airballs", 0, 2), side(3, "Cherry Pickers", 0, 3), { kind: "playoff" }),
      ],
      byes: [],
    },
    {
      number: 3,
      start: "2026-12-07",
      end: "2026-12-13",
      state: "upcoming",
      playoff: { round: 2, rounds: 2 },
      matchups: [],
      byes: [],
    },
  ],
  playoffs: {
    teams: 4,
    rounds: 2,
    reseed: false,
    seeds: [
      { seed: 1, team: { id: 1, name: "Bricklayers" } },
      { seed: 2, team: { id: 2, name: "Airballs" } },
      { seed: 3, team: { id: 3, name: "Cherry Pickers" } },
      { seed: 4, team: { id: 4, name: "Dunkers" } },
    ],
    champion: null,
  },
  currentWeek: "2026-11-30",
  canEdit: true,
  canDiscard: false,
};

/** The same season once it is over: Airballs beat Dunkers in a level final. */
const PLAYED: LeagueSchedule = {
  ...PLAYOFFS,
  weeks: [
    PLAYOFFS.weeks[0] as LeagueSchedule["weeks"][number],
    { ...(PLAYOFFS.weeks[1] as LeagueSchedule["weeks"][number]), state: "final" },
    {
      ...(PLAYOFFS.weeks[2] as LeagueSchedule["weeks"][number]),
      state: "final",
      matchups: [
        game(71, side(2, "Airballs", 40, 2), side(4, "Dunkers", 40, 4), {
          kind: "playoff",
          winner: "home",
          tiebreak: "best_game",
        }),
        game(72, side(1, "Bricklayers", 20, 1), side(3, "Cherry Pickers", 35, 3), {
          kind: "third_place",
          winner: "away",
        }),
      ],
    },
  ],
  playoffs: {
    ...(PLAYOFFS.playoffs as NonNullable<LeagueSchedule["playoffs"]>),
    champion: { id: 2, name: "Airballs" },
  },
};

describe("playoffs", () => {
  const answers = (schedule: LeagueSchedule) => ({
    "GET /api/v1/me": () => Response.json(ANA),
    "GET /api/v1/leagues/7": () => Response.json({ ...LEAGUE, hasSchedule: true }),
    "GET /api/v1/leagues/7/schedule": () => Response.json(schedule),
    "GET /api/v1/leagues/7/standings": () => Response.json({ ...STANDINGS, playoffTeams: 1 }),
  });

  it("follow the regular season on the schedule, round by round, with seeds", async () => {
    open("/leagues/7/schedule", answers(PLAYOFFS));

    expect(
      await screen.findByRole("heading", { name: /Semifinals.*Nov 30 – Dec 6.*this week/ }),
    ).toBeDefined();
    expect(screen.getByRole("heading", { name: /Week 1.*final/ })).toBeDefined();
    expect(screen.getByText(/The top 4 teams make the playoffs\.$/)).toBeDefined();
    const semis = within(screen.getByRole("list", { name: "Semifinals" }));
    expect(semis.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "1Bricklayers30.04Dunkers12.5",
      "2Airballs0.03Cherry Pickers0.0",
    ]);
    // The final has a heading but nobody in it yet.
    expect(screen.getByRole("heading", { name: /^Final.*Dec 7 – Dec 13/ })).toBeDefined();
    expect(screen.getByText("Drawn when the round before it ends.")).toBeDefined();
    expect(screen.queryByText(/Champion/)).toBeNull();
  });

  it("end with a champion and a game for third", async () => {
    open("/leagues/7/schedule", answers(PLAYED));

    expect(await screen.findByText("Champion: Airballs")).toBeDefined();
    const final = within(screen.getByRole("list", { name: "Final" }));
    const decider = final.getByRole("link", { name: "Airballs 40.0, Dunkers 40.0" });
    // Level on points, so the score alone does not say who won.
    expect(within(decider).getByText("Airballs").className).toBe("winner");
    const third = final.getByRole("link", {
      name: "Third place: Bricklayers 20.0, Cherry Pickers 35.0",
    });
    expect(within(third).getByText("Third place")).toBeDefined();
    expect(within(third).getByText("Cherry Pickers").className).toBe("winner");
  });

  it("show on the league page: the cut in the standings, the round, the champion", async () => {
    open("/leagues/7", answers(PLAYOFFS));
    const table = within(await screen.findByRole("table", { name: "Standings" }));
    expect(table.getAllByRole("row").map((row) => row.className)).toEqual(["", "cut", ""]);
    expect(screen.getByText("The top 1 make the playoffs.")).toBeDefined();
    expect(screen.getByText("Semifinals · Nov 30 – Dec 6")).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Your matchup: Bricklayers 30.0, Dunkers 12.5" }),
    ).toBeDefined();
    cleanup();

    open("/leagues/7", answers(PLAYED));
    expect(await screen.findByText("Champion: Airballs")).toBeDefined();
  });

  it("are set up with the schedule: how many teams, and how later rounds are drawn", async () => {
    let asked = "";
    vi.stubGlobal("confirm", (question: string) => {
      asked = question;
      return true;
    });
    const six: League = {
      ...LEAGUE,
      teams: Array.from({ length: 6 }, (_, index) => ({
        id: index + 1,
        name: `Team ${index + 1}`,
        owner: { id: index === 0 ? ANA.id : `u-${index}`, name: `Owner ${index + 1}` },
        playerCount: 0,
        handoverCode: null,
      })),
    };
    let made = false;
    const { sent, user } = open("/leagues/7/schedule", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": () => Response.json(six),
      "GET /api/v1/leagues/7/schedule": () => Response.json(made ? PLAYOFFS : NO_SCHEDULE),
      "POST /api/v1/leagues/7/schedule": () => {
        made = true;
        return Response.json(PLAYOFFS, { status: 201 });
      },
    });

    // Four of six is the usual field, and with four there is one way to draw it.
    const playoffs = (await screen.findByLabelText("Playoffs")) as HTMLSelectElement;
    expect(playoffs.value).toBe("4");
    expect([...playoffs.options].map((option) => option.text)).toEqual([
      "No playoffs",
      "Top 2 teams",
      "Top 3 teams",
      "Top 4 teams",
      "Top 5 teams",
      "All 6 teams",
    ]);
    expect(screen.getByText(/^The playoffs take 2 more weeks, a round each\./)).toBeDefined();
    expect(screen.queryByLabelText("After each playoff round")).toBeNull();

    await user.selectOptions(playoffs, "6");
    expect(
      screen.getByText(/take 3 more weeks.*the top seeds sit out the first round/),
    ).toBeDefined();
    await user.selectOptions(screen.getByLabelText("After each playoff round"), "reseed");
    await user.click(screen.getByRole("button", { name: "Make the schedule" }));

    expect(await screen.findByRole("heading", { name: /Semifinals/ })).toBeDefined();
    expect(asked).toBe(
      "Make a 10-week schedule for these 6 teams, then playoffs for 6 over 3 more? Nobody can join or leave the league while it has one.",
    );
    expect(sent).toEqual([
      {
        request: "POST /api/v1/leagues/7/schedule",
        body: { firstWeek: "2026-11-30", weeks: 10, playoffTeams: 6, reseed: true },
      },
    ]);
  });

  it("say on a matchup's page which round it is and how a level game was decided", async () => {
    const final: MatchupDetail = {
      ...MATCHUP,
      id: 71,
      kind: "playoff",
      number: 3,
      playoff: { round: 2, rounds: 2 },
      state: "final",
      home: { ...MATCHUP.home, seed: 2, total: 40, bestGame: 25 },
      away: { ...MATCHUP.away, seed: 4, total: 40, bestGame: 30 },
      winner: "away",
      tiebreak: "best_game",
    };
    const at = (matchup: MatchupDetail) => ({
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7/matchups/71": () => Response.json(matchup),
    });
    open("/leagues/7/matchups/71", at(final));
    expect(
      await screen.findByText(
        "Final: level at 40.0. Bricklayers wins on the best single game, 30.0 to 25.0.",
      ),
    ).toBeDefined();
    expect(screen.getByText(/^Final · Nov 30 – Dec 6$/)).toBeDefined();
    expect(screen.getByRole("heading", { name: /^2Airballs/ })).toBeDefined();
    cleanup();

    open(
      "/leagues/7/matchups/71",
      at({ ...final, kind: "third_place", winner: "home", tiebreak: "seed" }),
    );
    expect(
      await screen.findByText(
        "Final: level at 40.0, and on the best single game. Airballs wins as the better seed.",
      ),
    ).toBeDefined();
    expect(screen.getByText(/^Third place · /)).toBeDefined();
  });
});

describe("the draft", () => {
  const AIRBALLS = { id: 2, name: "Airballs" };
  const BRICKLAYERS = { id: 1, name: "Bricklayers" };
  const TURNS = [
    { pick: 1, round: 1, team: AIRBALLS, from: null },
    { pick: 2, round: 1, team: BRICKLAYERS, from: null },
    { pick: 3, round: 2, team: BRICKLAYERS, from: null },
    { pick: 4, round: 2, team: AIRBALLS, from: null },
  ] as const;
  const draftOf = (changes: Partial<Draft> = {}): Draft => ({
    status: "setup",
    order: "snake",
    rounds: 2,
    pickSeconds: 90,
    teams: [
      {
        team: { ...AIRBALLS, owner: { id: BEN.id, name: "Ben" } },
        position: 1,
        autopick: false,
        keepers: [],
        playerCount: 0,
      },
      {
        team: { ...BRICKLAYERS, owner: { id: ANA.id, name: "Ana" } },
        position: 2,
        autopick: false,
        keepers: [],
        playerCount: 0,
      },
    ],
    totalPicks: 4,
    picks: [],
    onTheClock: null,
    upcoming: [...TURNS],
    startedAt: null,
    finishedAt: null,
    ...changes,
  });
  const pickOf = (turn: (typeof TURNS)[number], who: LeaguePlayer, extra = {}): DraftPick => ({
    ...turn,
    player: { id: who.id, name: who.name, positions: who.positions, nbaTeam: who.nbaTeam },
    auto: false,
    byCommissioner: false,
    at: "2026-12-05T20:00:00.000Z",
    ...extra,
  });
  /** A draft with this many picks made, the next team on the clock. */
  const under = (made: DraftPick[], changes: Partial<Draft> = {}): Draft => {
    const next = TURNS[made.length];
    return draftOf({
      status: "active",
      picks: made,
      onTheClock: next ? { ...next, deadline: "2026-12-05T20:01:30.000Z", secondsLeft: 75 } : null,
      upcoming: TURNS.slice(made.length + 1),
      startedAt: "2026-12-05T20:00:00.000Z",
      ...changes,
    });
  };
  const stateOf = (
    me: Me,
    draft: Draft | null,
    changes: Partial<LeagueDraft> = {},
  ): LeagueDraft => ({
    draft,
    canEdit: me.id === ANA.id,
    myTeamId: me.id === ANA.id ? 1 : 2,
    rosterSize: 2,
    keepers: 0,
    rosteredPlayers: 0,
    ...changes,
  });
  const TO_DRAFT =
    "GET /api/v1/leagues/7/players?availability=available&sort=draft&limit=50&offset=0";
  /** A fake API whose draft is whatever `current()` says at the time. */
  const answers = (me: Me, current: () => Draft | null, changes: Partial<LeagueDraft> = {}) => ({
    "GET /api/v1/me": () => Response.json(me),
    "GET /api/v1/leagues/7": () =>
      Response.json({ ...LEAGUE, draftStatus: current()?.status ?? null }),
    "GET /api/v1/leagues/7/draft": () => Response.json(stateOf(me, current(), changes)),
    [TO_DRAFT]: () => Response.json({ players: [SAM, RORY], total: 2 }),
    [`GET /api/v1/leagues/7/teams/${me.id === ANA.id ? 1 : 2}/draft/queue`]: () =>
      Response.json({ teamId: me.id === ANA.id ? 1 : 2, players: [] }),
  });

  it("is reached from the league page, by the commissioner before it exists", async () => {
    open(
      "/leagues/7",
      answers(ANA, () => null),
    );
    const link = await screen.findByRole("link", { name: "Draft" });
    expect(link.getAttribute("href")).toBe("/leagues/7/draft");
    cleanup();

    open(
      "/leagues/7",
      answers(BEN, () => null),
    );
    await screen.findByRole("link", { name: "Players" });
    expect(screen.queryByRole("link", { name: "Draft" })).toBeNull();
    cleanup();

    open(
      "/leagues/7",
      answers(BEN, () => under([])),
    );
    expect((await screen.findByRole("status")).textContent).toContain("The draft is under way.");
    expect(screen.getByRole("link", { name: "Go to the draft" }).getAttribute("href")).toBe(
      "/leagues/7/draft",
    );
  });

  it("is set up by the commissioner; everyone else waits", async () => {
    let draft: Draft | null = null;
    const { sent, user } = open("/leagues/7/draft", {
      ...answers(ANA, () => draft),
      "PUT /api/v1/leagues/7/draft": (body) => {
        draft = draftOf(body as Partial<Draft>);
        return Response.json(stateOf(ANA, draft));
      },
    });

    const rounds = await screen.findByLabelText("Rounds");
    expect((rounds as HTMLInputElement).value).toBe("2");
    await user.selectOptions(screen.getByLabelText("Time for each pick"), "1 hour");
    // The list has the names alone; what the one chosen means is under the field.
    const orderChoice = screen.getByLabelText("Order");
    const meaning = () =>
      document.getElementById(orderChoice.getAttribute("aria-describedby") ?? "")?.textContent;
    expect(
      within(orderChoice)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Snake", "Linear"]);
    expect(meaning()).toBe("The order turns around after every round.");
    await user.selectOptions(orderChoice, "linear");
    expect(meaning()).toBe("The same order every round.");
    await user.click(screen.getByRole("button", { name: "Set up the draft" }));

    expect(sent).toEqual([
      {
        request: "PUT /api/v1/leagues/7/draft",
        body: { rounds: 2, pickSeconds: 3600, order: "linear" },
      },
    ]);
    expect(await screen.findByText("2 rounds · 1 hour a pick · linear")).toBeDefined();
    const order = within(screen.getByRole("list", { name: "Draft order" }));
    expect(order.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      expect.stringContaining("1. Airballs"),
      expect.stringContaining("2. Bricklayers"),
    ]);
    cleanup();

    open(
      "/leagues/7/draft",
      answers(BEN, () => null),
    );
    expect(await screen.findByText("The commissioner has not set up a draft.")).toBeDefined();
  });

  it("asks before releasing the players already on rosters", async () => {
    const asked: string[] = [];
    let agree = false;
    vi.stubGlobal("confirm", (question: string) => {
      asked.push(question);
      return agree;
    });
    const { sent, user } = open("/leagues/7/draft", {
      ...answers(ANA, () => null, { rosteredPlayers: 3 }),
      "PUT /api/v1/leagues/7/draft": () => Response.json(stateOf(ANA, draftOf())),
    });

    await user.click(await screen.findByRole("button", { name: "Set up the draft" }));
    expect(asked[0]).toContain("The 3 players now on rosters will be released");
    expect(sent).toEqual([]);

    agree = true;
    await user.click(screen.getByRole("button", { name: "Set up the draft" }));
    expect(sent[0]?.body).toEqual({
      rounds: 2,
      pickSeconds: 90,
      order: "snake",
      clearRosters: true,
    });
  });

  it("lets the commissioner arrange the order and start", async () => {
    vi.stubGlobal("confirm", () => true);
    let draft = draftOf();
    const { sent, user } = open("/leagues/7/draft", {
      ...answers(ANA, () => draft),
      "PUT /api/v1/leagues/7/draft/order": (body) => {
        const { teamIds } = body as { teamIds?: number[] };
        if (teamIds) {
          draft = draftOf({
            teams: teamIds.map((id, index) => {
              const entry = draft.teams.find((one) => one.team.id === id);
              if (!entry) throw new Error("no such team");
              return { ...entry, position: index + 1 };
            }),
          });
        }
        return Response.json(stateOf(ANA, draft));
      },
      "PUT /api/v1/leagues/7/teams/2/draft/autopick": (body) => {
        draft = draftOf({
          teams: draft.teams.map((entry) =>
            entry.team.id === 2 ? { ...entry, autopick: (body as { on: boolean }).on } : entry,
          ),
        });
        return Response.json(stateOf(ANA, draft));
      },
      "POST /api/v1/leagues/7/draft/start": () => {
        draft = under([], { teams: draft.teams });
        return Response.json(stateOf(ANA, draft));
      },
    });

    await user.click(await screen.findByRole("button", { name: "Move Bricklayers up" }));
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "Draft order" }).textContent).toMatch(
        /1\. Bricklayers.*2\. Airballs/,
      ),
    );
    // A league in its first season has no finish to order by.
    expect(screen.queryByRole("button", { name: "Order by last season's finish" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Draw the order again" }));
    expect(screen.queryByRole("button", { name: "Auto-pick for Airballs" })).toBeNull();
    await actAsCommissioner(user, "Pick and set auto-pick for other teams");
    await user.click(screen.getByRole("button", { name: "Auto-pick for Airballs" }));
    expect(
      (await screen.findByRole("button", { name: "Auto-pick for Airballs" })).textContent,
    ).toBe("Auto-pick: on");
    await user.click(screen.getByRole("button", { name: "Start the draft" }));

    expect(sent).toEqual([
      { request: "PUT /api/v1/leagues/7/draft/order", body: { teamIds: [1, 2] } },
      { request: "PUT /api/v1/leagues/7/draft/order", body: {} },
      { request: "PUT /api/v1/leagues/7/teams/2/draft/autopick", body: { on: true } },
    ]);
    expect((await screen.findByRole("timer")).textContent).toBe("1:15");
    expect(screen.queryByRole("button", { name: "Start the draft" })).toBeNull();
    expect(screen.getByRole("button", { name: "Pause" })).toBeDefined();
  });

  it("lets the team on the clock draft a player, and anyone queue one", async () => {
    let draft = under([]);
    let queue: LeaguePlayer[] = [];
    const { sent, user } = open("/leagues/7/draft", {
      ...answers(BEN, () => draft),
      [TO_DRAFT]: () =>
        Response.json(
          draft.picks.length === 0
            ? {
                players: [
                  { ...SAM, projection: { pointsPerGame: 31.81, games: 73, draftPick: null } },
                  // A rookie yet to play: ranked by where he went in the NBA draft.
                  { ...RORY, projection: { pointsPerGame: 22.4, games: 0, draftPick: 3 } },
                ],
                total: 2,
              }
            : { players: [RORY], total: 1 },
        ),
      "GET /api/v1/leagues/7/teams/2/draft/queue": () =>
        Response.json({ teamId: 2, players: queue }),
      "PUT /api/v1/leagues/7/teams/2/draft/queue": (body) => {
        queue = (body as { playerIds: number[] }).playerIds.map((id) =>
          id === RORY.id ? RORY : SAM,
        );
        return Response.json({ teamId: 2, players: queue });
      },
      "POST /api/v1/leagues/7/draft/picks": () => {
        draft = under([pickOf(TURNS[0], SAM)]);
        queue = queue.filter((one) => one.id !== SAM.id);
        return Response.json(stateOf(BEN, draft));
      },
    });

    expect((await screen.findByRole("status")).textContent).toBe("Your pick");
    expect(screen.getByText("Round 1 of 2 · pick 1 of 4")).toBeDefined();
    const board = await screen.findByRole("list", { name: "Players to draft" });
    expect(within(board).getAllByRole("listitem")[0]?.textContent).toContain(
      "Projected 31.8 a game · from 73 games25.0 a game · 50.0 pts",
    );
    expect(within(board).getAllByRole("listitem")[1]?.textContent).toContain(
      "Projected 22.4 a game · rookie, going by the 3rd pick of the NBA draft",
    );
    expect(screen.getByText("Then Bricklayers, Bricklayers, Airballs")).toBeDefined();

    await user.click(await screen.findByRole("button", { name: "Queue Rory Mock" }));
    const queued = await screen.findByRole("list", { name: "Your queue" });
    expect(queued.textContent).toContain("Rory Mock");
    expect(
      (screen.getByRole("button", { name: "Rory Mock is queued" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    await user.click(screen.getByRole("button", { name: "Draft Sam Fixture" }));
    expect(sent).toEqual([
      { request: "PUT /api/v1/leagues/7/teams/2/draft/queue", body: { playerIds: [12] } },
      { request: "POST /api/v1/leagues/7/draft/picks", body: { playerId: 11, pick: 1 } },
    ]);

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Bricklayers is on the clock"),
    );
    expect(screen.getByRole("list", { name: "Latest picks" }).textContent).toContain(
      "1.1 · Airballs Sam Fixture · G · BOS",
    );
    // It is someone else's pick now: Ben can still queue, not draft.
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Draft / })).toBeNull());
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Take Rory Mock off your queue" }));
    expect(await screen.findByText(/Nobody queued/)).toBeDefined();
    expect(sent.at(-1)?.body).toEqual({ playerIds: [] });
  });

  it("shows a pick the moment it is made, and takes it back if the server refuses it", async () => {
    let draft = under([]);
    let answer: (response: Response) => void = () => {};
    let queue = [SAM, RORY];
    const { user } = open("/leagues/7/draft", {
      ...answers(BEN, () => draft),
      // The list and the queue are slow to catch up: they still have Sam after he is taken.
      "GET /api/v1/leagues/7/teams/2/draft/queue": () =>
        Response.json({ teamId: 2, players: queue }),
      "POST /api/v1/leagues/7/draft/picks": () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    const players = () => screen.getByRole("list", { name: "Players to draft" }).textContent;

    await user.click(await screen.findByRole("button", { name: "Draft Sam Fixture" }));
    // Before the server has said anything: Sam is gone and the next team is up.
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Bricklayers is on the clock"),
    );
    expect(players()).not.toContain("Sam Fixture");
    expect(players()).toContain("Rory Mock");
    expect(screen.getByRole("list", { name: "Your queue" }).textContent).not.toContain(
      "Sam Fixture",
    );
    expect(screen.getByRole("list", { name: "Latest picks" }).textContent).toContain(
      "1.1 · Airballs Sam Fixture · G · BOS",
    );
    expect(screen.getByRole("timer").textContent).toBe("1:30");
    expect(screen.queryByRole("button", { name: /^Draft / })).toBeNull();

    answer(
      Response.json(
        { error: { code: "conflict", message: "Sam Fixture has already been drafted." } },
        { status: 409 },
      ),
    );
    expect(await screen.findByText("Sam Fixture has already been drafted.")).toBeDefined();
    expect(screen.getByRole("status").textContent).toBe("Your pick");
    expect(players()).toContain("Sam Fixture");
    expect(screen.queryByRole("list", { name: "Latest picks" })).toBeNull();

    // The second time it goes through, and the server's answer is what stays.
    await user.click(screen.getByRole("button", { name: "Draft Sam Fixture" }));
    await waitFor(() => expect(players()).not.toContain("Sam Fixture"));
    draft = under([pickOf(TURNS[0], SAM), pickOf(TURNS[1], RORY, { auto: true })]);
    queue = [];
    answer(Response.json(stateOf(BEN, draft)));
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "Latest picks" }).textContent).toContain(
        "1.2 · Bricklayers Rory Mock · C · DET · auto-pick",
      ),
    );
    expect(screen.getByRole("status").textContent).toBe("Bricklayers is on the clock");
  });

  it("has a board of every pick, a column a team and a row a round", async () => {
    // Bricklayers have Airballs' pick in the second round, and keep a player: no pick of their own there.
    const draft = under([pickOf(TURNS[0], SAM)], {
      upcoming: [{ pick: 4, round: 2, team: BRICKLAYERS, from: AIRBALLS }],
      totalPicks: 3,
    });
    const { user } = open("/leagues/7/draft", {
      ...answers(ANA, () => draft),
      [`${TO_DRAFT}&search=ror`]: () => Response.json({ players: [RORY], total: 1 }),
    });

    const views = within(await screen.findByRole("navigation", { name: "Views of the draft" }));
    expect(
      views.getByRole("link", { name: "Queue and players" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.queryByRole("table", { name: "Draft board" })).toBeNull();
    await screen.findByRole("list", { name: "Players to draft" });
    await user.click(screen.getByRole("searchbox", { name: "Search by name" }));
    await user.paste("ror");

    await user.click(views.getByRole("link", { name: "Board" }));
    expect(address()).toBe("/leagues/7/draft?view=board");
    const board = within(screen.getByRole("table", { name: "Draft board" }));
    expect(board.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "AirballsBen",
      "BricklayersYou",
    ]);
    expect(board.getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
      "1.1Sam FixtureG · BOS",
      "1.2Your pick",
      // A snake: the second round runs the other way.
      "2.2to Bricklayers",
      "2.1No pick",
    ]);
    expect(board.getAllByRole("cell").map((cell) => cell.className)).toEqual([
      "made",
      "on-clock mine",
      "to-come mine",
      "passed",
    ]);
    expect(board.getByRole("link", { name: "Sam Fixture" }).getAttribute("href")).toBe(
      "/leagues/7/players/11",
    );
    expect(screen.getByText(/A team whose roster is full has no pick/)).toBeDefined();
    expect(screen.getByRole("list", { name: "Picks" }).textContent).toContain("Sam Fixture");
    // The players are only out of sight: what was typed is still there on the way back.
    expect(screen.queryByRole("list", { name: "Players to draft" })).toBeNull();
    await user.click(views.getByRole("link", { name: "Queue and players" }));
    expect(
      (screen.getByRole("searchbox", { name: "Search by name" }) as HTMLInputElement).value,
    ).toBe("ror");
    expect(screen.queryByRole("table", { name: "Draft board" })).toBeNull();
  });

  it("lets the commissioner pick for a team, pause, take a pick back and resume", async () => {
    const asked: string[] = [];
    vi.stubGlobal("confirm", (question: string) => {
      asked.push(question);
      return true;
    });
    let draft = under([]);
    const answer = (next: () => Draft) => () => {
      draft = next();
      return Response.json(stateOf(ANA, draft));
    };
    const { sent, user } = open("/leagues/7/draft", {
      ...answers(ANA, () => draft),
      "POST /api/v1/leagues/7/draft/picks": answer(() =>
        under([pickOf(TURNS[0], SAM, { byCommissioner: true })]),
      ),
      "POST /api/v1/leagues/7/draft/pause": answer(() =>
        under(draft.picks, {
          status: "paused",
          onTheClock: { ...TURNS[1], deadline: null, secondsLeft: 40 },
        }),
      ),
      "DELETE /api/v1/leagues/7/draft/picks/last": answer(() =>
        under([], {
          status: "paused",
          onTheClock: { ...TURNS[0], deadline: null, secondsLeft: 90 },
        }),
      ),
      "POST /api/v1/leagues/7/draft/resume": answer(() => under([])),
    });

    expect((await screen.findByRole("status")).textContent).toBe("Airballs is on the clock");
    // It is not her pick, so there is nothing to press by mistake.
    await screen.findByRole("link", { name: "Sam Fixture" });
    expect(screen.queryByRole("button", { name: "Draft Sam Fixture for Airballs" })).toBeNull();
    await actAsCommissioner(user, "Pick and set auto-pick for other teams");
    await user.click(await screen.findByRole("button", { name: "Draft Sam Fixture for Airballs" }));
    expect(asked).toEqual(["Draft Sam Fixture for Airballs?"]);
    expect(sent[0]?.body).toEqual({ playerId: 11, pick: 1 });
    expect((await screen.findByRole("list", { name: "Latest picks" })).textContent).toContain(
      "by the commissioner",
    );

    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(await screen.findByText("left · the draft is paused")).toBeDefined();
    expect(screen.getByRole("timer").textContent).toBe("0:40");
    // Nobody drafts while it is paused.
    expect(screen.queryByRole("button", { name: /^Draft Rory/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Take back the last pick" }));
    expect(asked[1]).toBe("Take back pick 1, Sam Fixture to Airballs?");
    await waitFor(() => expect(screen.queryByRole("list", { name: "Latest picks" })).toBeNull());
    expect(screen.getByRole("timer").textContent).toBe("1:30");
    expect(screen.getByRole("button", { name: "Call the draft off" })).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Resume" }));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeDefined();
  });

  it("has a switch by your queue for picking automatically", async () => {
    let draft = draftOf();
    const { sent, user } = open("/leagues/7/draft", {
      ...answers(BEN, () => draft),
      "PUT /api/v1/leagues/7/teams/2/draft/autopick": (body) => {
        draft = draftOf({
          teams: draft.teams.map((entry) =>
            entry.team.id === 2 ? { ...entry, autopick: (body as { on: boolean }).on } : entry,
          ),
        });
        return Response.json(stateOf(BEN, draft));
      },
    });

    const toggle = await screen.findByRole("button", { name: "Auto-pick for your team" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await user.click(toggle);
    expect(sent).toEqual([
      { request: "PUT /api/v1/leagues/7/teams/2/draft/autopick", body: { on: true } },
    ]);
    await waitFor(() => expect(toggle.getAttribute("aria-pressed")).toBe("true"));
    expect(screen.getByRole("list", { name: "Draft order" }).textContent).toContain(
      "You · auto-pick",
    );
    // Only the commissioner arranges the order or switches it for others.
    expect(screen.queryByRole("button", { name: "Move Bricklayers up" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Auto-pick for Bricklayers" })).toBeNull();
    expect(screen.getByText("The draft is set up. The commissioner starts it.")).toBeDefined();
  });

  it("shows how it went once it is over", async () => {
    const done = under(
      [
        pickOf(TURNS[0], SAM),
        pickOf(TURNS[1], RORY, { auto: true }),
        pickOf(TURNS[2], KIT),
        pickOf(TURNS[3], player(14, "Lee Benchwarmer", { positions: [], nbaTeam: null })),
      ],
      { status: "done", finishedAt: "2026-12-05T20:05:00.000Z" },
    );
    open(
      "/leagues/7/draft",
      answers(BEN, () => done),
    );

    expect(await screen.findByText("The draft is over.")).toBeDefined();
    const picks = within(screen.getByRole("list", { name: "Picks" })).getAllByRole("listitem");
    expect(picks.map((item) => item.textContent)).toEqual([
      "1.1 · Airballs Sam Fixture · G · BOS",
      "1.2 · Bricklayers Rory Mock · C · DET · auto-pick",
      "2.1 · Bricklayers Kit Unreal · G · BOS",
      "2.2 · Airballs Lee Benchwarmer",
    ]);
    expect(screen.queryByRole("timer")).toBeNull();
    expect(screen.queryByRole("list", { name: "Players to draft" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Your queue" })).toBeNull();
    // The board is all there is to see: nothing to switch to.
    expect(screen.queryByRole("navigation", { name: "Views of the draft" })).toBeNull();
    const cells = within(screen.getByRole("table", { name: "Draft board" })).getAllByRole("cell");
    expect(cells.map((cell) => cell.textContent)).toEqual([
      "1.1Sam FixtureG · BOS",
      "1.2Rory MockC · DET",
      "2.2Lee Benchwarmer",
      "2.1Kit UnrealG · BOS",
    ]);
    cleanup();

    open(
      "/leagues/7",
      answers(BEN, () => done),
    );
    expect(await screen.findByRole("link", { name: "Draft results" })).toBeDefined();
  });

  it("closes adding and dropping everywhere else until it is over", async () => {
    const drafting = () => under([]);
    open("/leagues/7/players", {
      ...answers(BEN, drafting),
      [FREE_AGENTS]: () => Response.json({ players: [SAM], total: 1 }),
    });
    expect(await screen.findByText(/players can only be drafted/)).toBeDefined();
    await screen.findByText("Sam Fixture");
    expect(screen.queryByRole("button", { name: "Add Sam Fixture" })).toBeNull();
    expect(screen.queryByText(/Adding to/)).toBeNull();
    cleanup();

    open("/leagues/7/teams/2", {
      ...answers(BEN, drafting),
      "GET /api/v1/leagues/7/teams/2": () =>
        Response.json({
          id: 2,
          leagueId: 7,
          name: "Airballs",
          owner: { id: BEN.id, name: "Ben" },
          rosterSize: 2,
          keepers: 0,
          keepersOpen: false,
          players: [SAM],
        } satisfies TeamRoster),
    });
    await screen.findByText("Sam Fixture");
    expect(screen.queryByRole("button", { name: "Drop Sam Fixture" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Add players" })).toBeNull();
  });

  it("writes the time left as a clock", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 43, 60].map(ordinal)).toEqual(
      "1st 2nd 3rd 4th 11th 12th 13th 21st 22nd 43rd 60th".split(" "),
    );
    expect(projectedFrom({ pointsPerGame: 20, games: 1, draftPick: null })).toBe("from 1 game");
    expect(projectedFrom({ pointsPerGame: 20, games: 0, draftPick: 21 })).toBe(
      "rookie, going by the 21st pick of the NBA draft",
    );
    expect(projectedFrom({ pointsPerGame: 20, games: 6, draftPick: 11 })).toBe(
      "rookie, from 6 games and the 11th pick of the NBA draft",
    );
    expect([0, 9, 75, 600, 3600, 86399].map(clockText)).toEqual([
      "0:00",
      "0:09",
      "1:15",
      "10:00",
      "1:00:00",
      "23:59:59",
    ]);
  });

  it("stops asking every two seconds once changes are pushed to it, and asks as the clock runs out", async () => {
    live();
    let asked = 0;
    let made: DraftPick[] = [];
    const given = answers(BEN, () =>
      under(made, {
        onTheClock: {
          ...TURNS[made.length],
          deadline: "2026-12-05T20:01:30.000Z",
          secondsLeft: 20,
        } as Draft["onTheClock"],
      }),
    );
    open("/leagues/7/draft", {
      ...given,
      "GET /api/v1/leagues/7/draft": () => {
        asked++;
        return given["GET /api/v1/leagues/7/draft"]();
      },
    });
    await screen.findByText(/0:20|0:19/);
    FakeStream.only.say("ready");
    const before = asked;
    vi.useFakeTimers();

    // Not pushed to, it would have asked five times by now.
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(asked).toBe(before);

    // A pick is pushed: it asks at once.
    made = [pickOf(TURNS[0], SAM)];
    FakeStream.only.change("league");
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(asked).toBe(before + 1);

    // The next team's 20 seconds run out, which nobody pushes: it asks then.
    await act(() => vi.advanceTimersByTimeAsync(19_000));
    expect(asked).toBe(before + 1);
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(asked).toBe(before + 2);
  });
});

describe("describing a bonus", () => {
  const of = (
    required: number,
    ...conditions: [ScoringRules["bonuses"][number]["conditions"][number]["stat"], number][]
  ) =>
    describeTrigger({
      required,
      conditions: conditions.map(([stat, atLeast]) => ({ stat, atLeast })),
    });

  it("puts each kind of trigger in words", () => {
    expect(of(1, ["points", 40])).toBe("40+ points");
    expect(of(2, ["points", 20], ["rebounds", 10])).toBe("20+ points and 10+ rebounds");
    expect(of(2, ["points", 10], ["rebounds", 10], ["assists", 10])).toBe(
      "10+ in any 2 of points, rebounds and assists",
    );
    expect(of(2, ["steals", 5], ["blocks", 5])).toBe("5+ in each of steals and blocks");
    expect(of(1, ["points", 30], ["threePointersMade", 6])).toBe(
      "Any 1 of 30+ points, 6+ three-pointers made",
    );
  });

  it("puts staying under a mark in words too", () => {
    const under = (required: number, ...conditions: Bonus["conditions"]) =>
      describeTrigger({ required, conditions });
    expect(under(1, { stat: "freeThrowsMissed", atMost: 0 })).toBe("no free throws missed");
    expect(under(1, { stat: "turnovers", atMost: 1 })).toBe("1 or fewer turnovers");
    expect(under(2, { stat: "points", atLeast: 20 }, { stat: "turnovers", atMost: 2 })).toBe(
      "20+ points and 2 or fewer turnovers",
    );
    // The same number on both sides is not "in each of".
    expect(under(2, { stat: "assists", atLeast: 5 }, { stat: "turnovers", atMost: 5 })).toBe(
      "5+ assists and 5 or fewer turnovers",
    );
    expect(under(1, { stat: "turnovers", atMost: 0 }, { stat: "personalFouls", atMost: 0 })).toBe(
      "Any 1 of no turnovers, no personal fouls",
    );
  });
});

describe("seasons", () => {
  const LAST: League = {
    ...LEAGUE,
    id: 5,
    season: 2026,
    endedAt: "2026-07-10T16:00:00.000Z",
    seasons: [
      { leagueId: 5, season: 2026 },
      { leagueId: 7, season: 2027 },
    ],
  };
  const THIS: League = { ...LEAGUE, seasons: LAST.seasons };

  it("lists past seasons apart from the leagues in play", async () => {
    open("/", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues": () =>
        Response.json({
          leagues: [SUMMARY, { ...SUMMARY, id: 5, season: 2026, ended: true }],
        }),
    });
    const current = await screen.findByRole("link", { name: /Friday Night Hoops.*2026-27/ });
    expect(current.getAttribute("href")).toBe("/leagues/7");
    const past = within(screen.getByRole("list", { name: "Past seasons" })).getByRole("link");
    expect(past.getAttribute("href")).toBe("/leagues/5");
    expect(past.textContent).toContain("2025-26 · Bricklayers");
  });

  it("names a league's season and links to its others", async () => {
    open("/leagues/7", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": () => Response.json(THIS),
    });
    expect(await screen.findByText(/2026-27 season/)).toBeDefined();
    expect(screen.getByRole("link", { name: "2025-26" }).getAttribute("href")).toBe("/leagues/5");
    expect(screen.queryByText("This season is over.")).toBeNull();
  });

  it("shows a season that is over as it ended, with nothing to change", async () => {
    open("/leagues/5", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/5": () => Response.json(LAST),
    });
    expect(await screen.findByText("This season is over.")).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Go to the 2026-27 season" }).getAttribute("href"),
    ).toBe("/leagues/7");
    expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Invite people" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Draft" })).toBeNull();
  });

  it("lets the commissioner start the next season, and goes to it", async () => {
    vi.stubGlobal("confirm", () => true);
    const NEXT: League = {
      ...LEAGUE,
      id: 9,
      season: 2028,
      seasons: [
        { leagueId: 7, season: 2027 },
        { leagueId: 9, season: 2028 },
      ],
    };
    let started = 0;
    const { user } = open("/leagues/7/settings", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues": () => Response.json({ leagues: [] }),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
      "POST /api/v1/leagues/7/next-season": () => {
        started += 1;
        return Response.json(NEXT, { status: 201 });
      },
      "GET /api/v1/leagues/9": () => Response.json(NEXT),
      "GET /api/v1/leagues/9/scores": () => Response.json(SCORES),
      "GET /api/v1/leagues/9/schedule": () => Response.json(NO_SCHEDULE),
    });
    await user.click(await screen.findByRole("button", { name: "Start the 2027-28 season" }));
    expect(await screen.findByText(/2027-28 season/)).toBeDefined();
    expect(address()).toBe("/leagues/9");
    expect(started).toBe(1);
  });

  it("says why when the next season cannot start yet", async () => {
    vi.stubGlobal("confirm", () => true);
    const { user } = open("/leagues/7/settings", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
      "POST /api/v1/leagues/7/next-season": () =>
        Response.json(
          {
            error: { code: "conflict", message: "This season's schedule still has weeks to play." },
          },
          { status: 409 },
        ),
    });
    await user.click(await screen.findByRole("button", { name: "Start the 2027-28 season" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This season's schedule still has weeks to play.",
    );
  });

  it("offers only deleting in the settings of a season that is over", async () => {
    open("/leagues/5/settings", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/5": () => Response.json(LAST),
    });
    expect(await screen.findByRole("button", { name: "Delete season" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Save settings" })).toBeNull();
  });
});

describe("keepers", () => {
  const KEEPER_LEAGUE: League = { ...LEAGUE, keepers: 1 };
  const SAM_ON_TEAM = player(11, "Sam Fixture", { fantasyTeam: { id: 2, name: "Airballs" } });
  const KIT_ON_TEAM = player(13, "Kit Unreal", { fantasyTeam: { id: 2, name: "Airballs" } });
  const roster = (kept: number[]): TeamRoster => ({
    id: 2,
    leagueId: 7,
    name: "Airballs",
    owner: { id: BEN.id, name: "Ben" },
    rosterSize: 2,
    keepers: 1,
    keepersOpen: true,
    players: [SAM_ON_TEAM, KIT_ON_TEAM].map((one) => ({ ...one, keeper: kept.includes(one.id) })),
  });

  it("are chosen on a team's page, up to the league's limit", async () => {
    let kept: number[] = [];
    const { sent, user } = open("/leagues/7/teams/2", {
      "GET /api/v1/me": () => Response.json(BEN),
      "GET /api/v1/leagues/7": () => Response.json(KEEPER_LEAGUE),
      "GET /api/v1/leagues/7/teams/2": () => Response.json(roster(kept)),
      "PUT /api/v1/leagues/7/teams/2/keepers": (body) => {
        kept = (body as { playerIds: number[] }).playerIds;
        return Response.json(roster(kept));
      },
    });
    expect(await screen.findByRole("heading", { name: /Keepers.*0 of 1 chosen/ })).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Keep Sam Fixture" }));

    expect(await screen.findByRole("heading", { name: /Keepers.*1 of 1 chosen/ })).toBeDefined();
    expect(sent).toEqual([
      { request: "PUT /api/v1/leagues/7/teams/2/keepers", body: { playerIds: [11] } },
    ]);
    const sam = screen.getByRole("button", { name: "Keep Sam Fixture" });
    expect(sam.getAttribute("aria-pressed")).toBe("true");
    expect(sam.textContent).toBe("Keeping");
    // The limit is reached, so nobody else can be marked until Sam is not.
    expect(screen.getByRole("button", { name: "Keep Kit Unreal" })).toHaveProperty(
      "disabled",
      true,
    );
    await user.click(sam);
    await screen.findByRole("heading", { name: /Keepers.*0 of 1 chosen/ });
    expect(sent[1]?.body).toEqual({ playerIds: [] });
  });

  it("cannot be chosen by another member, or once the draft has started", async () => {
    const cy: Me = { id: "u-cy", name: "Cy", email: "cy@example.com", emailVerified: true };
    open("/leagues/7/teams/2", {
      "GET /api/v1/me": () => Response.json(cy),
      "GET /api/v1/leagues/7": () => Response.json(KEEPER_LEAGUE),
      "GET /api/v1/leagues/7/teams/2": () => Response.json(roster([11])),
    });
    await screen.findByRole("heading", { name: /Keepers/ });
    expect(screen.queryByRole("button", { name: "Keep Sam Fixture" })).toBeNull();
    cleanup();

    open("/leagues/7/teams/2", {
      "GET /api/v1/me": () => Response.json(BEN),
      "GET /api/v1/leagues/7": () => Response.json({ ...KEEPER_LEAGUE, draftStatus: "done" }),
      "GET /api/v1/leagues/7/teams/2": () => Response.json({ ...roster([11]), keepersOpen: false }),
    });
    // Who was kept still shows.
    expect((await screen.findByText(/BOS · G · Keeper/)).textContent).toContain("Keeper");
    expect(screen.queryByRole("heading", { name: /Keepers/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Keep Sam Fixture" })).toBeNull();
  });
});

describe("trades", () => {
  const SAM_T = { id: 11, name: "Sam Fixture", positions: ["G" as const], nbaTeam: "BOS" };
  const KIT_T = { id: 13, name: "Kit Unreal", positions: ["G" as const], nbaTeam: "BOS" };
  const RORY_T = { id: 12, name: "Rory Mock", positions: ["C" as const], nbaTeam: "DET" };
  const NOTHING = { accept: false, decline: false, withdraw: false, decide: false, veto: false };
  /** Ben's Airballs offer Kit and a pick for Ana's Sam. */
  const tradeOf = (changes: Partial<Trade> = {}): Trade => ({
    id: 5,
    status: "proposed",
    from: {
      team: { id: 2, name: "Airballs" },
      players: [KIT_T],
      picks: [{ season: 2028, round: 1, originalTeam: { id: 2, name: "Airballs" } }],
      drops: [],
    },
    to: { team: { id: 1, name: "Bricklayers" }, players: [SAM_T], picks: [], drops: [] },
    review: null,
    proposedAt: "2026-12-05T18:00:00.000Z",
    acceptedAt: null,
    reviewEndsAt: null,
    closedAt: null,
    reason: null,
    counterTo: null,
    vetoes: null,
    can: NOTHING,
    ...changes,
  });
  const listOf = (trades: Trade[], changes: Partial<LeagueTrades> = {}): LeagueTrades => ({
    ...NO_TRADES,
    myTeamId: 1,
    trades,
    ...changes,
  });
  const rosterOf = (id: number, name: string, players: LeaguePlayer[]): TeamRoster => ({
    id,
    leagueId: 7,
    name,
    owner: id === 1 ? { id: ANA.id, name: "Ana" } : { id: BEN.id, name: "Ben" },
    rosterSize: 2,
    keepers: 0,
    keepersOpen: false,
    players,
  });
  const answers = (me: Me, trades: () => LeagueTrades, league: League = LEAGUE) => ({
    "GET /api/v1/me": () => Response.json(me),
    "GET /api/v1/leagues/7": () => Response.json(league),
    "GET /api/v1/leagues/7/trades": () => Response.json(trades()),
  });

  it("are a link on the league page that counts the ones waiting for you", async () => {
    const offer = tradeOf({ can: { ...NOTHING, accept: true, decline: true } });
    open(
      "/leagues/7",
      answers(ANA, () => listOf([offer, tradeOf({ id: 6, status: "completed" })])),
    );
    const link = await screen.findByRole("link", { name: "Trades (1)" });
    expect(link.getAttribute("href")).toBe("/leagues/7/trades");
    cleanup();

    open(
      "/leagues/7",
      answers(ANA, () => listOf([])),
    );
    expect(await screen.findByRole("link", { name: "Trades" })).toBeDefined();
  });

  it("show an offer with what each team gives, to accept or decline", async () => {
    vi.stubGlobal("confirm", () => true);
    let trade = tradeOf({ can: { ...NOTHING, accept: true, decline: true } });
    const { sent, user } = open("/leagues/7/trades", {
      ...answers(ANA, () => listOf([trade])),
      "POST /api/v1/leagues/7/trades/5/accept": () => {
        trade = tradeOf({ status: "completed", review: "none", closedAt: "2026-12-05T19:00:00Z" });
        return Response.json(trade);
      },
    });
    expect(
      await screen.findByText("A trade goes through as soon as both teams agree.", {
        exact: false,
      }),
    ).toBeDefined();
    const open1 = within(await screen.findByRole("list", { name: "Open trades" }));
    expect(open1.getByText("Offered to you")).toBeDefined();
    expect(open1.getByRole("heading", { name: "Airballs gives" })).toBeDefined();
    expect(open1.getByText("2027-28 round 1 pick")).toBeDefined();
    expect(open1.getByRole("heading", { name: "Bricklayers gives" })).toBeDefined();
    expect(open1.getByText("Sam Fixture")).toBeDefined();
    expect(screen.getByRole("link", { name: "Propose a trade" }).getAttribute("href")).toBe(
      "/leagues/7/trades/new",
    );

    await user.click(open1.getByRole("button", { name: "Accept" }));
    const earlier = within(await screen.findByRole("list", { name: "Earlier trades" }));
    expect(earlier.getByText(/^Done Dec 5/)).toBeDefined();
    expect(sent).toEqual([
      { request: "POST /api/v1/leagues/7/trades/5/accept", body: { dropPlayerIds: [] } },
    ]);
    expect(screen.getByText("No trades are waiting for anyone.")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });

  it("ask whom to drop when accepting would overfill the roster", async () => {
    // Rosters hold two and Ana has two; the offer is two players for one.
    const league: League = {
      ...LEAGUE,
      teams: LEAGUE.teams.map((team) => ({ ...team, playerCount: 2, handoverCode: null })),
    };
    const offer = tradeOf({
      from: { team: { id: 2, name: "Airballs" }, players: [KIT_T, RORY_T], picks: [], drops: [] },
      can: { ...NOTHING, accept: true, decline: true },
    });
    const dee = player(14, "Dee Sample", { fantasyTeam: { id: 1, name: "Bricklayers" } });
    const { sent, user } = open("/leagues/7/trades", {
      ...answers(ANA, () => listOf([offer]), league),
      "GET /api/v1/leagues/7/teams/1": () =>
        Response.json(
          rosterOf(1, "Bricklayers", [
            player(11, "Sam Fixture", { fantasyTeam: { id: 1, name: "Bricklayers" } }),
            dee,
          ]),
        ),
      "POST /api/v1/leagues/7/trades/5/accept": () =>
        Response.json(tradeOf({ status: "completed" })),
    });
    await user.click(await screen.findByRole("button", { name: "Accept" }));
    expect(
      await screen.findByText(
        /you would have 3 players, and the league allows 2\. Choose 1 player/,
      ),
    ).toBeDefined();
    // Sam leaves in the trade, so he is not one to drop.
    expect(screen.queryByRole("checkbox", { name: "Drop Sam Fixture" })).toBeNull();
    const go = screen.getByRole("button", { name: "Accept and drop" });
    expect(go).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("checkbox", { name: "Drop Dee Sample" }));
    await user.click(go);
    await waitFor(() =>
      expect(sent).toEqual([
        { request: "POST /api/v1/leagues/7/trades/5/accept", body: { dropPlayerIds: [14] } },
      ]),
    );
  });

  it("let the other teams vote against one the league reviews", async () => {
    const cy: Me = { id: "u-cy", name: "Cy", email: "cy@example.com", emailVerified: true };
    let trade = tradeOf({
      status: "accepted",
      review: "league",
      acceptedAt: "2026-12-05T18:00:00.000Z",
      reviewEndsAt: "2026-12-06T18:00:00.000Z",
      vetoes: { count: 0, needed: 2, mine: false },
      can: { ...NOTHING, veto: true },
    });
    const { sent, user } = open("/leagues/7/trades", {
      ...answers(cy, () => listOf([trade], { myTeamId: 3, tradeReview: "league" })),
      "PUT /api/v1/leagues/7/trades/5/veto": (body) => {
        const { veto } = body as { veto: boolean };
        trade = { ...trade, vetoes: { count: veto ? 1 : 0, needed: 2, mine: veto } };
        return Response.json(trade);
      },
    });
    expect(
      await screen.findByText(
        /a trade waits 1 day and goes through unless enough of the other teams/,
      ),
    ).toBeDefined();
    expect(
      screen.getByText(/^Agreed · goes through Dec 6.*unless the league votes it down$/),
    ).toBeDefined();
    expect(screen.getByText("0 votes against · 2 stop it")).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Vote against" }));
    expect(await screen.findByText("1 vote against · 2 stop it · you voted against")).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Take back your vote" }));
    await screen.findByRole("button", { name: "Vote against" });
    expect(sent.map((one) => one.body)).toEqual([{ veto: true }, { veto: false }]);
  });

  it("let the commissioner approve or reject one that waits for them", async () => {
    vi.stubGlobal("confirm", () => true);
    let trade = tradeOf({
      status: "accepted",
      review: "commissioner",
      can: { ...NOTHING, decide: true },
    });
    let approved = 0;
    const { user } = open("/leagues/7/trades", {
      ...answers(ANA, () => listOf([trade], { tradeReview: "commissioner" })),
      "POST /api/v1/leagues/7/trades/5/approve": () => {
        approved += 1;
        trade = tradeOf({
          status: "void",
          review: "commissioner",
          closedAt: "2026-12-05T19:00:00Z",
          reason: "Kit Unreal is not on Airballs.",
        });
        return Response.json(trade);
      },
    });
    expect(await screen.findByText("Agreed · waiting for the commissioner")).toBeDefined();
    expect(screen.getByRole("button", { name: "Reject" })).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    // It could no longer be carried out, and the page says why.
    expect(await screen.findByText(/^Called off Dec 5/)).toBeDefined();
    expect(screen.getByText("Kit Unreal is not on Airballs.")).toBeDefined();
    expect(approved).toBe(1);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("are put together from both teams' players and picks", async () => {
    const mine = rosterOf(1, "Bricklayers", [
      player(11, "Sam Fixture", { fantasyTeam: { id: 1, name: "Bricklayers" } }),
      player(14, "Dee Sample", { fantasyTeam: { id: 1, name: "Bricklayers" } }),
    ]);
    const theirs = rosterOf(2, "Airballs", [
      player(13, "Kit Unreal", { fantasyTeam: { id: 2, name: "Airballs" } }),
      player(12, "Rory Mock", { fantasyTeam: { id: 2, name: "Airballs" } }),
    ]);
    const bricklayers = { id: 1, name: "Bricklayers" };
    const airballs = { id: 2, name: "Airballs" };
    const { sent, user } = open("/leagues/7/trades/new?with=2", {
      ...answers(ANA, () => listOf([])),
      "GET /api/v1/leagues/7/teams/1": () => Response.json(mine),
      "GET /api/v1/leagues/7/teams/2": () => Response.json(theirs),
      "GET /api/v1/leagues/7/picks": () =>
        Response.json({
          seasons: [
            {
              season: 2028,
              rounds: 1,
              picks: [
                { round: 1, originalTeam: bricklayers, owner: airballs },
                { round: 1, originalTeam: airballs, owner: airballs },
              ],
            },
          ],
        }),
      "POST /api/v1/leagues/7/trades": () => Response.json(tradeOf(), { status: 201 }),
    });
    const give = within(await screen.findByRole("group", { name: "You give" }));
    const get = within(screen.getByRole("group", { name: "Airballs gives" }));
    const send = screen.getByRole("button", { name: "Send the offer" });
    expect(send).toHaveProperty("disabled", true);
    expect(
      screen.getByText("Both teams have to give something: a player or a draft pick."),
    ).toBeDefined();
    // Ana has no picks to give: hers is with Airballs already.
    expect(give.queryByText(/Draft picks/)).toBeNull();

    await user.click(give.getByRole("checkbox", { name: /Sam Fixture/ }));
    await user.click(get.getByText(/Draft picks/));
    await user.click(get.getByRole("checkbox", { name: "2027-28 round 1 pick (Bricklayers's)" }));
    await user.click(get.getByRole("checkbox", { name: /Kit Unreal/ }));
    await user.click(get.getByRole("checkbox", { name: /Rory Mock/ }));
    // One out and two in makes three, and rosters hold two.
    const room = within(screen.getByRole("group", { name: "Make room" }));
    expect(room.getByText(/you would have 3 players, and the league allows 2/)).toBeDefined();
    expect(room.getByRole("checkbox", { name: "Drop Dee Sample" })).toBeDefined();
    expect(room.queryByRole("checkbox", { name: "Drop Sam Fixture" })).toBeNull();
    expect(send).toHaveProperty("disabled", true);
    await user.click(get.getByRole("checkbox", { name: /Rory Mock/ }));
    expect(screen.queryByRole("group", { name: "Make room" })).toBeNull();
    expect(send).toHaveProperty("disabled", false);

    await user.click(send);
    await waitFor(() => expect(address()).toBe("/leagues/7/trades"));
    expect(sent).toEqual([
      {
        request: "POST /api/v1/leagues/7/trades",
        body: {
          toTeamId: 2,
          give: { playerIds: [11], picks: [] },
          get: { playerIds: [13], picks: [{ season: 2028, round: 1, originalTeamId: 1 }] },
          dropPlayerIds: [],
        },
      },
    ]);
  });

  it("are closed while the draft is under way", async () => {
    const closed = "Trades are closed while the league's draft is under way.";
    open(
      "/leagues/7/trades",
      answers(ANA, () => listOf([], { closed })),
    );
    expect(await screen.findByText(closed)).toBeDefined();
    expect(screen.queryByRole("link", { name: "Propose a trade" })).toBeNull();
    cleanup();

    open(
      "/leagues/7/trades/new",
      answers(ANA, () => listOf([], { closed })),
    );
    expect(await screen.findByText(closed)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Send the offer" })).toBeNull();
  });

  it("can be proposed from another team's page", async () => {
    open("/leagues/7/teams/2", {
      ...answers(ANA, () => listOf([])),
      "GET /api/v1/leagues/7/teams/2": () => Response.json(rosterOf(2, "Airballs", [KIT])),
    });
    const link = await screen.findByRole("link", { name: "Propose a trade" });
    expect(link.getAttribute("href")).toBe("/leagues/7/trades/new?with=2");
    cleanup();

    open("/leagues/7/teams/2", {
      ...answers(BEN, () => listOf([], { myTeamId: 2 })),
      "GET /api/v1/leagues/7/teams/2": () => Response.json(rosterOf(2, "Airballs", [KIT])),
    });
    await screen.findByRole("heading", { name: "Airballs" });
    expect(screen.queryByRole("link", { name: "Propose a trade" })).toBeNull();
  });

  it("show in the league's feed from the moment two teams agree", async () => {
    const side = (id: number, name: string, given: string) => ({
      team: { id, name },
      players: [{ id: id + 10, name: given, positions: ["G" as const], nbaTeam: "BOS" }],
      picks: [],
      drops: [],
    });
    const agreed: FeedItem = {
      ...QUIET,
      id: 4,
      at: "2026-12-05T18:00:00.000Z",
      kind: "trade",
      trade: {
        id: 3,
        status: "accepted",
        from: side(1, "Bricklayers", "Sam Fixture"),
        to: side(2, "Airballs", "Kit Unreal"),
        review: "commissioner",
        reviewEndsAt: null,
      },
    };
    const item = () =>
      screen.findByRole("listitem", { name: "the trade between Bricklayers and Airballs" });
    open("/leagues/7", {
      ...answers(ANA, () => listOf([])),
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([agreed])),
    });
    const waiting = await item();
    expect(waiting.textContent).toContain("Bricklayers and Airballs agreed on a trade");
    expect(waiting.textContent).toContain("Bricklayers gives");
    expect(waiting.textContent).toContain("Sam Fixture · G · BOS");
    expect(waiting.textContent).toContain("It waits for the commissioner.");
    expect(
      within(waiting).getByRole("link", { name: "The league's trades" }).getAttribute("href"),
    ).toBe("/leagues/7/trades");
    cleanup();

    const endings = [
      ["completed", "Bricklayers and Airballs made a trade"],
      ["rejected", "The commissioner stopped a trade between Bricklayers and Airballs"],
      ["vetoed", "The league voted down a trade between Bricklayers and Airballs"],
      ["void", "A trade between Bricklayers and Airballs fell through"],
    ] as const;
    for (const [status, words] of endings) {
      open("/leagues/7", {
        ...answers(ANA, () => listOf([])),
        "GET /api/v1/leagues/7/feed": () =>
          Response.json(feedOf([{ ...agreed, trade: { ...agreed.trade, status } }])),
      });
      const ended = await item();
      expect(ended.textContent).toContain(words);
      expect(ended.textContent).not.toContain("It waits");
      cleanup();
    }
  });

  it("answer an offer with another, which starts as the one made", async () => {
    const offer = tradeOf({ can: { ...NOTHING, accept: true, decline: true } });
    const mine = rosterOf(1, "Bricklayers", [
      player(11, "Sam Fixture", { fantasyTeam: { id: 1, name: "Bricklayers" } }),
    ]);
    const theirs = rosterOf(2, "Airballs", [
      player(13, "Kit Unreal", { fantasyTeam: { id: 2, name: "Airballs" } }),
      player(12, "Rory Mock", { fantasyTeam: { id: 2, name: "Airballs" } }),
    ]);
    const airballs = { id: 2, name: "Airballs" };
    const { sent, user } = open("/leagues/7/trades", {
      ...answers(ANA, () => listOf([offer])),
      "GET /api/v1/leagues/7/teams/1": () => Response.json(mine),
      "GET /api/v1/leagues/7/teams/2": () => Response.json(theirs),
      "GET /api/v1/leagues/7/picks": () =>
        Response.json({
          seasons: [
            {
              season: 2028,
              rounds: 1,
              picks: [{ round: 1, originalTeam: airballs, owner: airballs }],
            },
          ],
        }),
      "POST /api/v1/leagues/7/trades": () =>
        Response.json(tradeOf({ id: 6, counterTo: 5 }), { status: 201 }),
    });
    await user.click(await screen.findByRole("link", { name: "Counter" }));
    expect(await screen.findByRole("heading", { name: "Make a counter-offer" })).toBeDefined();
    expect(screen.queryByRole("combobox", { name: "Trade with" })).toBeNull();
    const give = within(await screen.findByRole("group", { name: "You give" }));
    const get = within(screen.getByRole("group", { name: "Airballs gives" }));
    // What they offered is ticked already.
    expect(give.getByRole("checkbox", { name: /Sam Fixture/ })).toHaveProperty("checked", true);
    expect(get.getByRole("checkbox", { name: /Kit Unreal/ })).toHaveProperty("checked", true);
    expect(get.getByRole("checkbox", { name: /Rory Mock/ })).toHaveProperty("checked", false);
    expect(screen.getByText(/Sending it declines the offer they made you\./)).toBeDefined();

    // Ana would rather have Rory than Kit.
    await user.click(get.getByRole("checkbox", { name: /Kit Unreal/ }));
    await user.click(get.getByRole("checkbox", { name: /Rory Mock/ }));
    await user.click(screen.getByRole("button", { name: "Send the counter-offer" }));
    await waitFor(() => expect(address()).toBe("/leagues/7/trades"));
    expect(sent).toEqual([
      {
        request: "POST /api/v1/leagues/7/trades",
        body: {
          toTeamId: 2,
          give: { playerIds: [11], picks: [] },
          get: { playerIds: [12], picks: [{ season: 2028, round: 1, originalTeamId: 2 }] },
          dropPlayerIds: [],
          counterTo: 5,
        },
      },
    ]);
    cleanup();

    // The team that got it sees what it is.
    open(
      "/leagues/7/trades",
      answers(ANA, () =>
        listOf([
          tradeOf({ id: 6, counterTo: 4, can: { ...NOTHING, accept: true, decline: true } }),
        ]),
      ),
    );
    expect(await screen.findByText("A counter-offer to you")).toBeDefined();
  });

  it("lets the commissioner choose what breaks a tie in the standings", async () => {
    const { sent, user } = open("/leagues/7/settings", {
      ...answers(ANA, () => listOf([])),
      "PATCH /api/v1/leagues/7": () => Response.json({ ...LEAGUE, tiebreaker: "head_to_head" }),
    });
    const choice = await screen.findByRole("combobox", { name: "Standings tiebreaker" });
    expect((choice as HTMLSelectElement).value).toBe("points");
    await user.selectOptions(choice, "head_to_head");
    expect(screen.getByText(/did better in their own games is ahead/)).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(address()).toBe("/leagues/7"));
    expect(sent[0]?.body).toMatchObject({ tiebreaker: "head_to_head" });
  });

  it("have their review set by the commissioner", async () => {
    const { sent, user } = open("/leagues/7/settings", {
      ...answers(ANA, () => listOf([])),
      "PATCH /api/v1/leagues/7": () =>
        Response.json({ ...LEAGUE, tradeReview: "league", tradeReviewHours: 48 }),
    });
    const review = await screen.findByRole("combobox", { name: "Who reviews trades" });
    expect((review as HTMLSelectElement).value).toBe("none");
    expect(screen.queryByRole("spinbutton", { name: "Hours to vote on a trade" })).toBeNull();
    await user.selectOptions(review, "league");
    const hours = screen.getByRole("spinbutton", { name: "Hours to vote on a trade" });
    await user.clear(hours);
    await user.type(hours, "48");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(address()).toBe("/leagues/7"));
    expect(sent[0]?.body).toMatchObject({ tradeReview: "league", tradeReviewHours: 48 });
  });

  it("have a deadline the commissioner sets, which the trades page tells", async () => {
    const { sent, user } = open("/leagues/7/settings", {
      ...answers(ANA, () => listOf([])),
      "PATCH /api/v1/leagues/7": () => Response.json({ ...LEAGUE, tradeDeadline: "2027-02-11" }),
    });
    const deadline = await screen.findByLabelText("Trade deadline");
    expect((deadline as HTMLInputElement).value).toBe("");
    await user.type(deadline, "2027-02-11");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(address()).toBe("/leagues/7"));
    expect(sent[0]?.body).toMatchObject({ tradeDeadline: "2027-02-11" });
    cleanup();

    open("/leagues/7/trades", {
      ...answers(ANA, () => listOf([])),
      "GET /api/v1/leagues/7/trades": () =>
        Response.json({ ...NO_TRADES, myTeamId: 1, tradeDeadline: "2027-02-11" }),
    });
    expect(
      await screen.findByText(/The last day to trade is Thu, Feb 11, Eastern time\./),
    ).toBeTruthy();
  });
});

describe("waivers", () => {
  const SAM_W = { id: 11, name: "Sam Fixture", positions: ["G" as const], nbaTeam: "BOS" };
  const RORY_W = { id: 12, name: "Rory Mock", positions: ["C" as const], nbaTeam: "DET" };
  const KIT_W = { id: 13, name: "Kit Unreal", positions: ["G" as const], nbaTeam: "BOS" };
  /** Wednesday's run, 8 in the morning Eastern. */
  const RUN = "2026-12-09T13:00:00.000Z";
  const BIDS: League = { ...LEAGUE, waivers: "faab", faabBudget: 50 };
  const ORDER: League = { ...LEAGUE, waivers: "rolling" };
  const claimOf = (id: number, player: WaiverClaim["player"], more: Partial<WaiverClaim> = {}) =>
    ({
      id,
      player,
      drop: null,
      bid: 0,
      status: "pending",
      reason: null,
      runsAt: RUN,
      createdAt: "2026-12-07T18:00:00.000Z",
      processedAt: null,
      ...more,
    }) satisfies WaiverClaim;
  /** Ben's Airballs are second in the order and have $30 of their $50 left. */
  const waiversOf = (changes: Partial<LeagueWaivers> = {}): LeagueWaivers => ({
    type: "faab",
    freeAgents: "open",
    waiverDays: 2,
    waiverHour: 8,
    faabBudget: 50,
    nextRunAt: "2026-12-08T13:00:00.000Z",
    myTeamId: 2,
    closed: null,
    teams: [
      { team: { id: 1, name: "Bricklayers" }, priority: 1, faabLeft: 50 },
      { team: { id: 2, name: "Airballs" }, priority: 2, faabLeft: 30 },
    ],
    claims: [],
    results: [],
    ...changes,
  });
  const rosterOf = (players: LeaguePlayer[]): TeamRoster => ({
    id: 2,
    leagueId: 7,
    name: "Airballs",
    owner: { id: BEN.id, name: "Ben" },
    rosterSize: 2,
    keepers: 0,
    keepersOpen: false,
    players,
  });
  const answers = (me: Me, league: League, waivers: () => LeagueWaivers) => ({
    "GET /api/v1/me": () => Response.json(me),
    "GET /api/v1/leagues/7": () => Response.json(league),
    "GET /api/v1/leagues/7/waivers": () => Response.json(waivers()),
  });
  const ON_WAIVERS = player(11, "Sam Fixture", { claimRunsAt: RUN });

  it("are a link on the league page that counts your claims, in a league that has them", async () => {
    open("/leagues/7", {
      ...answers(BEN, BIDS, () => waiversOf({ claims: [claimOf(3, SAM_W)] })),
      "GET /api/v1/leagues/7/feed": () =>
        Response.json(
          feedOf([
            {
              ...QUIET,
              id: 4,
              at: "2026-12-05T13:00:00.000Z",
              kind: "move",
              move: {
                kind: "claim",
                team: { id: 1, name: "Bricklayers" },
                player: { id: 12, name: "Rory Mock" },
                dropped: { id: 13, name: "Kit Unreal" },
                bid: 12,
                byCommissioner: false,
              },
            },
          ]),
        ),
    });
    const link = await screen.findByRole("link", { name: "Waivers (1)" });
    expect(link.getAttribute("href")).toBe("/leagues/7/waivers");
    const claimed = await screen.findByRole("listitem", {
      name: "Bricklayers's move for Rory Mock",
    });
    expect(claimed.textContent).toContain(
      "Bricklayers claimed Rory Mock for $12 and dropped Kit Unreal",
    );
    cleanup();

    open(
      "/leagues/7",
      answers(BEN, LEAGUE, () => waiversOf()),
    );
    await screen.findByRole("link", { name: "Trades" });
    expect(screen.queryByRole("link", { name: /Waivers/ })).toBeNull();
  });

  it("take a claim from the player's own page", async () => {
    let claims: WaiverClaim[] = [];
    const { sent, user } = open("/leagues/7/players/11", {
      ...answers(BEN, BIDS, () => waiversOf({ claims })),
      "GET /api/v1/leagues/7/players/11": () =>
        Response.json({
          player: ON_WAIVERS,
          defaultPositions: ["G"],
          positionsSet: false,
          jersey: null,
          injury: null,
          seasons: [],
          season: null,
          games: [],
          upcoming: [],
        }),
      "GET /api/v1/leagues/7/teams/2": () => Response.json(rosterOf([KIT])),
      "POST /api/v1/leagues/7/waivers/claims": () => {
        claims = [claimOf(3, SAM_W, { bid: 4 })];
        return Response.json(waiversOf({ claims }), { status: 201 });
      },
    });
    expect(await screen.findByText(/^On waivers: claims for him are settled /)).toBeDefined();
    await user.click(await screen.findByRole("button", { name: "Claim him for Airballs" }));
    const form = within(await screen.findByRole("form", { name: "Claim Sam Fixture" }));
    const bid = form.getByRole("spinbutton", { name: "Your bid, in dollars" });
    await user.clear(bid);
    await user.type(bid, "4");
    await user.click(form.getByRole("button", { name: "Put in the claim" }));

    const link = await screen.findByRole("link", { name: "Your claims" });
    expect(link.getAttribute("href")).toBe("/leagues/7/waivers");
    expect(sent).toEqual([
      {
        request: "POST /api/v1/leagues/7/waivers/claims",
        body: { playerId: 11, dropPlayerId: null, bid: 4 },
      },
    ]);
    expect(screen.queryByRole("button", { name: /Claim him/ })).toBeNull();
  });

  it("make a player who is on them one to claim, with a bid and someone to drop", async () => {
    let claims: WaiverClaim[] = [];
    const full: League = {
      ...BIDS,
      teams: BIDS.teams.map((team) => ({ ...team, playerCount: 2, handoverCode: null })),
    };
    const { sent, user } = open("/leagues/7/players", {
      ...answers(BEN, full, () => waiversOf({ claims })),
      [FREE_AGENTS]: () => Response.json({ players: [ON_WAIVERS, RORY], total: 2 }),
      "GET /api/v1/leagues/7/teams/2": () =>
        Response.json(rosterOf([KIT, player(14, "Lee Benchwarmer")])),
      "POST /api/v1/leagues/7/waivers/claims": () => {
        claims = [claimOf(3, SAM_W, { bid: 7, drop: KIT_W })];
        return Response.json(waiversOf({ claims }), { status: 201 });
      },
    });

    const sam = (await screen.findByText("Sam Fixture")).closest("li") as HTMLElement;
    expect(sam.textContent).toContain("On waivers");
    expect(within(sam).queryByRole("button", { name: "Add Sam Fixture" })).toBeNull();
    // Rory is a plain free agent: he can be added, were the roster not full.
    expect(screen.getByRole("button", { name: "Add Rory Mock" })).toBeDefined();

    await user.click(within(sam).getByRole("button", { name: "Claim Sam Fixture" }));
    const form = within(await screen.findByRole("form", { name: "Claim Sam Fixture" }));
    expect(form.getByText(/You have \$30 left/)).toBeDefined();
    const bid = form.getByRole("spinbutton", { name: "Your bid, in dollars" });
    await user.clear(bid);
    await user.type(bid, "7");
    await user.selectOptions(
      form.getByRole("combobox", { name: "Drop if you get him (your roster is full)" }),
      "Kit Unreal",
    );
    await user.click(form.getByRole("button", { name: "Put in the claim" }));

    await waitFor(() =>
      expect(sent).toEqual([
        {
          request: "POST /api/v1/leagues/7/waivers/claims",
          body: { playerId: 11, dropPlayerId: 13, bid: 7 },
        },
      ]),
    );
    const claimed = await within(sam).findByRole("link", { name: "Claim in" });
    expect(claimed.getAttribute("href")).toBe("/leagues/7/waivers");
    expect(screen.queryByRole("form", { name: "Claim Sam Fixture" })).toBeNull();
  });

  it("ask for no bid in a league that goes by its waiver order", async () => {
    const { sent, user } = open("/leagues/7/players", {
      ...answers(BEN, ORDER, () =>
        waiversOf({
          type: "rolling",
          teams: waiversOf().teams.map((row) => ({ ...row, faabLeft: null })),
        }),
      ),
      [FREE_AGENTS]: () => Response.json({ players: [ON_WAIVERS], total: 1 }),
      "GET /api/v1/leagues/7/teams/2": () => Response.json(rosterOf([])),
      "POST /api/v1/leagues/7/waivers/claims": () =>
        Response.json(waiversOf({ type: "rolling" }), { status: 201 }),
    });
    await user.click(await screen.findByRole("button", { name: "Claim Sam Fixture" }));
    const form = within(await screen.findByRole("form", { name: "Claim Sam Fixture" }));
    expect(form.queryByRole("spinbutton")).toBeNull();
    await user.click(form.getByRole("button", { name: "Put in the claim" }));
    await waitFor(() => expect(sent[0]?.body).toEqual({ playerId: 11, dropPlayerId: null }));
  });

  it("do not stop the commissioner putting a player on someone else's team", async () => {
    const { sent, user } = open("/leagues/7/players?team=2", {
      ...answers(ANA, ORDER, () => waiversOf({ type: "rolling", myTeamId: 1 })),
      [FREE_AGENTS]: () => Response.json({ players: [ON_WAIVERS], total: 1 }),
      "POST /api/v1/leagues/7/teams/2/players": () => Response.json({}, { status: 201 }),
    });
    await actAsCommissioner(user, "Add players to any team");
    await user.click(await screen.findByRole("button", { name: "Add Sam Fixture" }));
    expect(sent[0]?.request).toBe("POST /api/v1/leagues/7/teams/2/players");
    // For her own team she claims like everyone else.
    await user.selectOptions(screen.getByLabelText("Team to add players to"), "Bricklayers");
    expect(await screen.findByRole("button", { name: "Claim Sam Fixture" })).toBeDefined();
  });

  it("show the order, what each team has left, and your claims to reorder, change or cancel", async () => {
    let waivers = waiversOf({
      claims: [claimOf(3, SAM_W, { bid: 7, drop: KIT_W }), claimOf(4, RORY_W, { bid: 7 })],
      results: [
        claimOf(1, KIT_W, {
          status: "lost",
          bid: 4,
          runsAt: null,
          reason: "Bricklayers bid $9.",
          processedAt: "2026-12-05T13:00:00.000Z",
        }),
        claimOf(2, RORY_W, {
          status: "won",
          bid: 20,
          runsAt: null,
          processedAt: "2026-12-04T13:00:00.000Z",
        }),
      ],
    });
    const { sent, user } = open("/leagues/7/waivers", {
      ...answers(BEN, BIDS, () => waivers),
      "GET /api/v1/leagues/7/teams/2": () => Response.json(rosterOf([KIT])),
      "PUT /api/v1/leagues/7/waivers/claims/order": () => {
        waivers = { ...waivers, claims: [...waivers.claims].reverse() };
        return Response.json(waivers);
      },
      "PATCH /api/v1/leagues/7/waivers/claims/4": () => {
        waivers = {
          ...waivers,
          claims: waivers.claims.map((one) => (one.id === 4 ? { ...one, bid: 15 } : one)),
        };
        return Response.json(waivers);
      },
      "DELETE /api/v1/leagues/7/waivers/claims/3": () => {
        waivers = { ...waivers, claims: waivers.claims.filter((one) => one.id !== 3) };
        return Response.json(waivers);
      },
    });

    expect(await screen.findByText(/The highest bid gets the player and pays it/)).toBeDefined();
    expect(screen.getByText(/is on waivers for 2 days/)).toBeDefined();
    const order = within(screen.getByRole("region", { name: "Waiver order" }));
    expect(order.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Bricklayers · $50 left",
      "Airballs (you) · $30 left",
    ]);
    const mine = () =>
      within(screen.getByRole("region", { name: "Your claims" }))
        .getAllByRole("listitem")
        .map((row) => row.querySelector("strong")?.textContent);
    expect(mine()).toEqual(["1. Sam Fixture", "2. Rory Mock"]);
    expect(screen.getByText(/Bid \$7 · Drops Kit Unreal · Settled/)).toBeDefined();
    const settled = within(screen.getByRole("region", { name: "Your settled claims" }));
    expect(settled.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Kit Unreal lost: Bricklayers bid $9.Dec 5",
      "Rory Mock won for $20Dec 4",
    ]);

    await user.click(screen.getByRole("button", { name: "Move the claim for Sam Fixture down" }));
    await waitFor(() => expect(mine()).toEqual(["1. Rory Mock", "2. Sam Fixture"]));

    await user.click(screen.getByRole("button", { name: "Change the claim for Rory Mock" }));
    const form = within(
      await screen.findByRole("form", { name: "Change the claim for Rory Mock" }),
    );
    const bid = form.getByRole("spinbutton", { name: "Your bid, in dollars" });
    await user.clear(bid);
    await user.type(bid, "15");
    await form.findByRole("combobox", { name: "Drop if you get him" });
    await user.click(form.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Bid \$15 · Settled/)).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Cancel the claim for Sam Fixture" }));
    await waitFor(() => expect(mine()).toEqual(["1. Rory Mock"]));
    expect(sent).toEqual([
      { request: "PUT /api/v1/leagues/7/waivers/claims/order", body: { claimIds: [4, 3] } },
      {
        request: "PATCH /api/v1/leagues/7/waivers/claims/4",
        body: { dropPlayerId: null, bid: 15 },
      },
    ]);
  });

  it("let the commissioner move a team in the order and set its budget, in commissioner mode", async () => {
    let waivers = waiversOf({ myTeamId: 1 });
    const swapped = () =>
      waiversOf({
        myTeamId: 1,
        teams: [
          { team: { id: 2, name: "Airballs" }, priority: 1, faabLeft: 30 },
          { team: { id: 1, name: "Bricklayers" }, priority: 2, faabLeft: 50 },
        ],
      });
    const { sent, user } = open("/leagues/7/waivers", {
      ...answers(ANA, BIDS, () => waivers),
      "PUT /api/v1/leagues/7/waivers/order": () => {
        waivers = swapped();
        return Response.json(waivers);
      },
      "PUT /api/v1/leagues/7/waivers/teams/2/budget": () => Response.json(waivers),
    });
    const order = within(await screen.findByRole("region", { name: "Waiver order" }));
    expect(order.queryByRole("button", { name: "Move Airballs up" })).toBeNull();
    await actAsCommissioner(user, "Change the order or a budget");
    expect(order.getByRole("button", { name: "Move Bricklayers up" })).toHaveProperty(
      "disabled",
      true,
    );
    await user.click(order.getByRole("button", { name: "Move Airballs up" }));
    await waitFor(() =>
      expect(order.getAllByRole("listitem")[0]?.textContent).toContain("Airballs"),
    );
    const left = order.getByRole("spinbutton", { name: "Dollars Airballs has left" });
    await user.clear(left);
    await user.type(left, "45");
    await user.click(order.getAllByRole("button", { name: "Set" })[0] as HTMLElement);
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toEqual([
      { request: "PUT /api/v1/leagues/7/waivers/order", body: { teamIds: [2, 1] } },
      { request: "PUT /api/v1/leagues/7/waivers/teams/2/budget", body: { faabLeft: 45 } },
    ]);
    cleanup();

    // Someone who is not the commissioner is offered nothing.
    open(
      "/leagues/7/waivers",
      answers(BEN, BIDS, () => waiversOf()),
    );
    await screen.findByRole("region", { name: "Waiver order" });
    expect(screen.queryByRole("button", { name: "Change the order or a budget" })).toBeNull();
  });

  it("say so when the league has none, or when claims are closed", async () => {
    open(
      "/leagues/7/waivers",
      answers(BEN, LEAGUE, () =>
        waiversOf({
          type: "none",
          nextRunAt: null,
          closed: "This league has no waivers: the first team to add a free agent gets him.",
        }),
      ),
    );
    expect(
      await screen.findByText(
        "This league has no waivers: the first team to add a free agent gets him.",
      ),
    ).toBeDefined();
    expect(screen.queryByRole("region", { name: "Waiver order" })).toBeNull();
    cleanup();

    open(
      "/leagues/7/waivers",
      answers(BEN, ORDER, () =>
        waiversOf({
          type: "rolling",
          closed: "The league's rosters are closed until its draft is over.",
        }),
      ),
    );
    expect((await screen.findByRole("status")).textContent).toBe(
      "The league's rosters are closed until its draft is over.",
    );
    expect(screen.getByText(/You have no claims waiting/)).toBeDefined();
  });

  it("are set up by the commissioner", async () => {
    const { sent, user } = open("/leagues/7/settings", {
      ...answers(ANA, LEAGUE, () => waiversOf()),
      "PATCH /api/v1/leagues/7": () => Response.json(BIDS),
    });
    const kind = await screen.findByRole("combobox", { name: "Waivers" });
    expect((kind as HTMLSelectElement).value).toBe("none");
    expect(screen.queryByRole("spinbutton", { name: "Days on waivers" })).toBeNull();

    await user.selectOptions(kind, "rolling");
    expect(screen.getByRole("spinbutton", { name: "Days on waivers" })).toBeDefined();
    expect(
      screen.queryByRole("spinbutton", { name: "Bidding budget per team, in dollars" }),
    ).toBeNull();

    await user.selectOptions(kind, "faab");
    const days = screen.getByRole("spinbutton", { name: "Days on waivers" });
    await user.clear(days);
    await user.type(days, "3");
    const hour = screen.getByRole("spinbutton", { name: "Hour claims are settled" });
    expect(screen.getByText(/Now 8 in the morning\./)).toBeDefined();
    await user.clear(hour);
    await user.type(hour, "21");
    expect(screen.getByText(/Now 9 at night\./)).toBeDefined();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Other free agents are picked up" }),
      "claims",
    );
    const budget = screen.getByRole("spinbutton", { name: "Bidding budget per team, in dollars" });
    await user.clear(budget);
    await user.type(budget, "50");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(address()).toBe("/leagues/7"));
    expect(sent[0]?.body).toMatchObject({
      waivers: "faab",
      freeAgents: "claims",
      waiverDays: 3,
      waiverHour: 21,
      faabBudget: 50,
    });
  });
});

describe("the API guide", () => {
  it("is open to anyone, and gives its examples with this site's own address", async () => {
    open("/guide", { "GET /api/v1/me": unauthenticated });
    expect(await screen.findByRole("heading", { level: 1, name: "API guide" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Signing in" })).toBeDefined();
    expect(
      screen.getByText(
        `curl -N -H "Authorization: Bearer $TMM_TOKEN" ${window.location.origin}/api/v1/leagues/1/events`,
      ),
    ).toBeDefined();
    expect(screen.getAllByRole("link", { name: "reference" })[0]?.getAttribute("href")).toBe(
      "/reference",
    );
  });
});

describe("the API reference", () => {
  const DOCUMENT = {
    paths: {
      "/api/v1/leagues": {
        get: {
          tags: ["leagues"],
          summary: "Your leagues",
          security: [{ token: [] }],
          responses: {
            200: {
              description: "The leagues you have a team in.",
              content: {
                "application/json": {
                  schema: { type: "array", items: { $ref: "#/components/schemas/LeagueSummary" } },
                },
              },
            },
          },
        },
        post: {
          tags: ["leagues"],
          summary: "Make a league",
          security: [{ token: [] }],
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["name"],
                  properties: {
                    name: { type: "string" },
                    waivers: { enum: ["none", "rolling"] },
                    keepers: { type: ["integer", "null"] },
                    review: {
                      allOf: [{ $ref: "#/components/schemas/Review" }, { nullable: true }],
                    },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "The league." } },
        },
      },
      "/api/v1/health": {
        get: { tags: ["server"], summary: "Whether the server is up", responses: {} },
      },
    },
    components: {
      schemas: {
        LeagueSummary: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "integer" } },
        },
      },
    },
  };

  it("lists what the server offers, by section, and can be searched", async () => {
    const { user } = open("/reference", {
      "GET /api/v1/me": unauthenticated,
      "GET /api/openapi.json": () => Response.json(DOCUMENT),
    });
    expect(await screen.findByRole("heading", { level: 1, name: "API reference" })).toBeDefined();
    const leagues = within(screen.getByRole("region", { name: "leagues" }));
    expect(leagues.getByText("GET /api/v1/leagues")).toBeDefined();
    expect(leagues.getByText("LeagueSummary[]")).toBeDefined();
    expect(leagues.getByText(/name: string;/).textContent).toBe(
      '{\n  name: string;\n  waivers?: "none" | "rolling";\n  keepers?: number | null;\n  review?: Review | null;\n}',
    );
    expect(leagues.getAllByText("Needs a token, or a signed-in browser.")).toHaveLength(2);
    expect(
      within(screen.getByRole("region", { name: "server" })).getByText("Open to anyone."),
    ).toBeDefined();
    expect(screen.getByRole("region", { name: "Shapes" })).toBeDefined();

    await user.type(screen.getByRole("searchbox", { name: "Find an endpoint" }), "health");
    expect(screen.queryByRole("region", { name: "leagues" })).toBeNull();
    expect(screen.getByText("GET /api/v1/health")).toBeDefined();
    expect(screen.queryByRole("region", { name: "Shapes" })).toBeNull();
  });
});

describe("a league's history", () => {
  const owned = (id: number, name: string, owner: string) => ({
    id,
    name,
    owner: { id: `u${id}`, name: owner },
  });
  const HISTORY: LeagueHistory = {
    seasons: [
      { leagueId: 7, season: 2027, over: false, teams: [] },
      {
        leagueId: 3,
        season: 2026,
        over: true,
        teams: [
          {
            place: 1,
            champion: true,
            team: owned(31, "Airballs", "Ben"),
            wins: 5,
            losses: 2,
            ties: 0,
            pointsFor: 812.5,
          },
          {
            place: 2,
            champion: false,
            team: owned(32, "Bricklayers", "Ana"),
            wins: 6,
            losses: 1,
            ties: 0,
            pointsFor: 790,
          },
        ],
      },
    ],
    owners: [
      {
        owner: { id: "u31", name: "Ben" },
        seasons: 1,
        championships: 1,
        wins: 5,
        losses: 2,
        ties: 0,
        pointsFor: 812.5,
      },
      {
        owner: { id: "u32", name: "Ana" },
        seasons: 1,
        championships: 0,
        wins: 6,
        losses: 1,
        ties: 0,
        pointsFor: 790,
      },
    ],
    bestWeek: {
      season: 2026,
      week: "2025-12-01",
      team: owned(31, "Airballs", "Ben"),
      points: 201.5,
    },
  };

  it("names each season's champion and adds up what everyone has done", async () => {
    const { user } = open("/leagues/7", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
      "GET /api/v1/leagues/7/history": () => Response.json(HISTORY),
    });
    await user.click(await screen.findByRole("link", { name: "History" }));
    expect(await screen.findByRole("heading", { level: 1, name: "History" })).toBeDefined();
    const all = within(screen.getByRole("table", { name: "All time" }));
    expect(all.getAllByRole("row").map((row) => row.textContent)).toEqual([
      "OwnerSeasonsTitlesW-L-TPF",
      "Ben115-2-0812.5",
      "Ana106-1-0790.0",
    ]);
    expect(screen.getByText(/The most anyone has scored in a week is/).textContent).toContain(
      "201.5, by Airballs (Ben) in the week of Dec 1 – Dec 7, 2025-26.",
    );
    const last = within(screen.getByRole("region", { name: "2025-26 season" }));
    expect(last.getByText("Champion: Airballs")).toBeDefined();
    // Ana had no team in that season's league as far as the app knows, so it is not a link.
    expect(last.queryByRole("link", { name: "2025-26 season" })).toBeNull();
    const now = within(screen.getByRole("region", { name: "2026-27 season" }));
    expect(now.getByText("No week of it has been played.")).toBeDefined();
    expect(now.getByRole("link", { name: "2026-27 season" }).getAttribute("href")).toBe(
      "/leagues/7",
    );
  });
});

describe("the league feed", () => {
  const base = {
    "GET /api/v1/me": () => Response.json(ANA),
    "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
  };
  const fire = encodeURIComponent("🔥");

  it("tells of matchups and draft rounds in words, and of the champion", async () => {
    const side = (id: number, name: string, score: number, seed: number | null) => ({
      team: { id, name },
      score,
      seed,
    });
    const week3: FeedItem = {
      ...QUIET,
      id: 10,
      at: "2026-12-07T17:00:00.000Z",
      kind: "matchup",
      matchup: {
        id: 31,
        kind: "regular",
        home: side(1, "Bricklayers", 20.5, null),
        away: side(2, "Airballs", 30, null),
        winner: "away",
        tiebreak: null,
        week: { number: 3, start: "2026-11-30", playoff: null },
      },
    };
    const tied: FeedItem = {
      ...week3,
      id: 11,
      matchup: { ...week3.matchup, id: 32, away: side(2, "Airballs", 20.5, null), winner: "tie" },
    };
    const final: FeedItem = {
      ...week3,
      id: 12,
      matchup: {
        id: 33,
        kind: "playoff",
        home: side(1, "Bricklayers", 40, 1),
        away: side(2, "Airballs", 40, 2),
        winner: "home",
        tiebreak: "best_game",
        week: { number: 4, start: "2026-12-07", playoff: { round: 2, rounds: 2 } },
      },
    };
    const round: FeedItem = {
      ...QUIET,
      id: 13,
      at: "2026-12-01T17:00:00.000Z",
      kind: "draft_round",
      draftRound: {
        round: 2,
        rounds: 13,
        picks: [
          {
            pick: 3,
            team: { id: 2, name: "Airballs" },
            player: { id: 13, name: "Kit Unreal" },
            auto: false,
          },
          {
            pick: 4,
            team: { id: 1, name: "Bricklayers" },
            player: { id: 12, name: "Rory Mock" },
            auto: true,
          },
        ],
      },
    };
    open("/leagues/7/feed", {
      ...base,
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([final, tied, week3, round])),
    });

    expect(await screen.findByRole("heading", { name: "League feed" })).toBeDefined();
    const [last, level, lost, drafted] = await screen
      .findByRole("list", { name: "League feed" })
      .then((list) => [...list.children] as HTMLElement[]);
    expect(lost?.textContent).toContain("Week 3 · Airballs beat Bricklayers, 30.0 to 20.5");
    expect(
      within(lost as HTMLElement)
        .getByRole("link", { name: "Airballs beat Bricklayers, 30.0 to 20.5" })
        .getAttribute("href"),
    ).toBe("/leagues/7/matchups/31");
    expect(lost?.textContent).not.toContain("Champion");
    expect(level?.textContent).toContain("Bricklayers and Airballs tied, 20.5 each");
    expect(last?.textContent).toContain("Final · Bricklayers beat Airballs, 40.0 to 40.0");
    expect(last?.textContent).toContain("it went to the team with the best single game");
    expect(last?.textContent).toContain("Champion: Bricklayers");

    expect(drafted?.textContent).toContain("Draft, round 2 of 13");
    const picks = within(drafted as HTMLElement).getAllByRole("listitem");
    expect(picks.map((pick) => pick.textContent)).toEqual([
      "Airballs: Kit Unreal",
      "Bricklayers: Rory Mock · auto",
    ]);
    expect(picks[0]?.getAttribute("value")).toBe("3");
  });

  it("wraps a week up: the best and the worst week, and who managed well and who badly", async () => {
    const wrapUp: FeedItem = {
      ...QUIET,
      id: 14,
      at: "2026-12-07T17:00:00.000Z",
      kind: "wrap_up",
      wrapUp: {
        week: { number: 3, start: "2026-11-30", playoff: null },
        teams: [
          {
            team: { id: 1, name: "Bricklayers" },
            score: 105,
            possible: 155,
            missed: { player: { id: 12, name: "Rory Mock" }, points: 90, locked: 40 },
          },
          { team: { id: 3, name: "Cherry Pickers" }, score: 55, possible: 55, missed: null },
          {
            team: { id: 2, name: "Airballs" },
            score: 45,
            possible: 53,
            missed: { player: { id: 13, name: "Kit Unreal" }, points: 28, locked: null },
          },
        ],
        best: 1,
        worst: 2,
        bestManaged: 3,
        worstManaged: 1,
        topGame: {
          player: { id: 12, name: "Rory Mock" },
          team: { id: 1, name: "Bricklayers" },
          points: 40,
        },
        closest: {
          id: 31,
          home: { team: { id: 3, name: "Cherry Pickers" }, score: 55 },
          away: { team: { id: 1, name: "Bricklayers" }, score: 105 },
          winner: "away",
        },
      },
    };
    // A week with no schedule, in which the scores were level and one team sat a game out.
    const level: FeedItem = {
      ...wrapUp,
      id: 15,
      wrapUp: {
        ...wrapUp.wrapUp,
        week: { number: null, start: "2026-11-23", playoff: null },
        best: null,
        worst: null,
        bestManaged: 1,
        worstManaged: 2,
        topGame: null,
        closest: null,
      },
    };
    open("/leagues/7/feed", {
      ...base,
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([wrapUp, level])),
    });

    const item = await screen.findByRole("listitem", { name: "the wrap-up of Week 3" });
    expect(item.textContent).toContain("Week 3 · The wrap-up");
    const lines = () =>
      [...(item.querySelector("dl")?.children ?? [])].map((line) => [
        line.querySelector("dt")?.textContent,
        line.querySelector("dd")?.textContent,
      ]);
    expect(lines()).toEqual([
      ["Best week", "Bricklayers scored 105.0, the most in the league."],
      ["Worst week", "Airballs scored 45.0, the fewest."],
      ["Closest matchup", "Bricklayers beat Cherry Pickers by 50.0, 105.0 to 55.0."],
      ["Game of the week", "Rory Mock scored 40.0 for Bricklayers."],
      ["Best managed", "Cherry Pickers left nothing on the table: all 55.0 it could have scored."],
      [
        "Worst managed",
        "Bricklayers left 50.0 points on the table: 105.0 of a possible 155.0. Rory Mock was locked at 40.0 and had a game worth 90.0 the same week.",
      ],
    ]);
    expect(within(item).getByRole("link", { name: "Cherry Pickers" }).getAttribute("href")).toBe(
      "/leagues/7/teams/3",
    );
    expect(within(item).getAllByRole("link", { name: "Rory Mock" })[0]?.getAttribute("href")).toBe(
      "/leagues/7/players/12",
    );
    expect(
      within(item)
        .getByRole("link", { name: "Bricklayers beat Cherry Pickers by 50.0, 105.0 to 55.0" })
        .getAttribute("href"),
    ).toBe("/leagues/7/matchups/31");

    const other = screen.getByRole("listitem", { name: "the wrap-up of the week of Nov 23" });
    expect(other.textContent).toContain("The week of Nov 23 · The wrap-up");
    expect([...other.querySelectorAll("dt")].map((label) => label.textContent)).toEqual([
      "Best managed",
      "Worst managed",
    ]);
    expect(other.textContent).toContain(
      "Kit Unreal had a game worth 28.0 that never made the lineup.",
    );
  });

  it("takes a post and puts it on top", async () => {
    const mine: FeedItem = {
      ...POSTED,
      id: 9,
      post: {
        author: { id: ANA.id, name: "Ana", team: null },
        body: "Trade me",
        mentions: [],
        editedAt: null,
        canRemove: true,
        canEdit: true,
      },
    };
    const { sent, user } = open("/leagues/7", {
      ...base,
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([POSTED])),
      "POST /api/v1/leagues/7/feed/posts": () => Response.json(mine, { status: 201 }),
    });
    const box = await screen.findByRole("textbox", { name: "Write to the league" });
    const post = screen.getByRole("button", { name: "Post" });
    expect(post).toHaveProperty("disabled", true);
    await user.type(box, "Trade me");
    await user.click(post);

    await screen.findByRole("listitem", { name: "the post by Ana" });
    expect(sent).toEqual([
      { request: "POST /api/v1/leagues/7/feed/posts", body: { body: "Trade me" } },
    ]);
    const items = [...screen.getByRole("list", { name: "League feed" }).children];
    expect(items.map((item) => item.getAttribute("aria-label"))).toEqual([
      "the post by Ana",
      "the post by Ben",
    ]);
    expect(box).toHaveProperty("value", "");
  });

  it("removes a post for whoever may, once they are sure", async () => {
    const mine: FeedItem = { ...POSTED, post: { ...POSTED.post, canRemove: true } };
    let removed = 0;
    const { user } = open("/leagues/7", {
      ...base,
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([mine, ADDED])),
      "DELETE /api/v1/leagues/7/feed/items/3": () => {
        removed += 1;
        return new Response(null, { status: 204 });
      },
    });
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    await screen.findByText("Ben");
    expect(screen.queryByRole("button", { name: "Remove the post by Ben" })).toBeNull();
    await actAsCommissioner(user, "Turn on commissioner mode");
    const remove = await screen.findByRole("button", { name: "Remove the post by Ben" });
    await user.click(remove);
    expect(removed).toBe(0);
    confirm.mockReturnValue(true);
    await user.click(remove);
    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: "the post by Ben" })).toBeNull(),
    );
    expect(removed).toBe(1);
    // What happened in the league has no such button.
    const feed = within(screen.getByRole("list", { name: "League feed" }));
    expect(feed.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("shows an item's latest comments, fetches the rest when asked, and takes a new one", async () => {
    const all = [1, 2, 3, 4, 5].map((id) => commentBy(id, id % 2 ? BEN : ANA, `Comment ${id}`));
    const inFeed: FeedItem = { ...POSTED, commentCount: 5, comments: all.slice(-3) };
    const whole: FeedItem = { ...POSTED, commentCount: 5, comments: all };
    const added: FeedItem = {
      ...POSTED,
      commentCount: 6,
      comments: [...all, commentBy(6, ANA, "Me too", { canRemove: true })],
    };
    let fetched = 0;
    const { sent, user } = open("/leagues/7", {
      ...base,
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([inFeed])),
      "GET /api/v1/leagues/7/feed/items/3": () => {
        fetched += 1;
        return Response.json(whole);
      },
      "POST /api/v1/leagues/7/feed/items/3/comments": () => Response.json(added, { status: 201 }),
    });
    const comments = () =>
      within(screen.getByRole("list", { name: "Comments on the post by Ben" }))
        .getAllByRole("listitem")
        .map((item) => item.querySelector(".said")?.textContent);
    await screen.findByText("Comment 5");
    expect(comments()).toEqual(["Comment 3", "Comment 4", "Comment 5"]);
    expect(fetched).toBe(0);

    await user.click(screen.getByRole("button", { name: "Show all 5 comments" }));
    await screen.findByText("Comment 1");
    expect(comments()).toHaveLength(5);
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();

    const box = screen.getByRole("textbox", { name: "Comment on the post by Ben" });
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toHaveProperty("disabled", true);
    await user.type(box, "Me too{Enter}");
    await screen.findByText("Me too");
    expect(sent).toEqual([
      { request: "POST /api/v1/leagues/7/feed/items/3/comments", body: { body: "Me too" } },
    ]);
    expect(comments()).toHaveLength(6);
    expect(box).toHaveProperty("value", "");
    // Only her own comment is hers to remove.
    expect(screen.getAllByRole("button", { name: /^Remove the comment/ })).toHaveLength(1);
  });

  it("lets whoever wrote a post or a comment change it, and says it was changed", async () => {
    const hers = commentBy(1, ANA, "Regret this", { canRemove: true, canEdit: true });
    const mine: FeedItem = {
      ...POSTED,
      post: {
        author: { id: ANA.id, name: "Ana", team: null },
        body: "Trade me",
        mentions: [],
        editedAt: null,
        canRemove: true,
        canEdit: true,
      },
      commentCount: 2,
      comments: [hers, commentBy(2, BEN, "No")],
    };
    const edited = "2026-12-05T21:00:00.000Z";
    const { sent, user } = open("/leagues/7", {
      ...base,
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([mine])),
      "PATCH /api/v1/leagues/7/feed/items/3": () =>
        Response.json({
          ...mine,
          post: { ...mine.post, body: "Trade with me", editedAt: edited },
        }),
      "PATCH /api/v1/leagues/7/feed/comments/1": () =>
        Response.json({
          ...mine,
          comments: [{ ...hers, body: "Stand by this", editedAt: edited }, mine.comments[1]],
        }),
    });

    // Only her own words have the button.
    await user.click(await screen.findByRole("button", { name: "Edit your post" }));
    expect(screen.getAllByRole("button", { name: /^Edit your/ })).toHaveLength(1);
    const box = screen.getByRole("textbox", { name: "Change your post" });
    expect(box).toHaveProperty("value", "Trade me");
    await user.clear(box);
    await user.type(box, "Trade with me");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Trade with me")).toBeDefined();
    expect(screen.getByText("(edited)")).toBeDefined();
    expect(sent[0]?.body).toEqual({ body: "Trade with me" });

    // Saving a comment as it was asks the server nothing.
    await user.click(screen.getByRole("button", { name: "Edit your comment" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("textbox", { name: "Change your comment" })).toBeNull();
    expect(sent).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Edit your comment" }));
    const comment = screen.getByRole("textbox", { name: "Change your comment" });
    await user.clear(comment);
    await user.type(comment, "Stand by this");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Stand by this")).toBeDefined();
    expect(sent[1]?.body).toEqual({ body: "Stand by this" });
  });

  it("answers a comment, and shows who a comment answers and who is mentioned", async () => {
    const his = commentBy(1, BEN, "Anyone?");
    const inFeed: FeedItem = { ...POSTED, commentCount: 1, comments: [his] };
    const body = "Yes @Ben, me";
    const hers = commentBy(2, ANA, body, {
      replyTo: { id: 1, author: { id: BEN.id, name: "Ben" } },
      mentions: [{ start: 4, end: 8, id: BEN.id, name: "Ben" }],
    });
    const { sent, user } = open("/leagues/7", {
      ...base,
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([inFeed])),
      "POST /api/v1/leagues/7/feed/items/3/comments": () =>
        Response.json({ ...inFeed, commentCount: 2, comments: [his, hers] }, { status: 201 }),
    });

    await user.click(await screen.findByRole("button", { name: "Reply to the comment by Ben" }));
    expect(screen.getByText(/Replying to Ben/)).toBeDefined();
    // Changing her mind makes it a plain comment again.
    await user.click(screen.getByRole("button", { name: "Stop replying" }));
    expect(screen.queryByText(/Replying to Ben/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reply to the comment by Ben" }));

    await user.type(screen.getByRole("textbox", { name: "Comment on the post by Ben" }), body);
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect((await screen.findByText("@Ben")).className).toBe("mention");
    expect(sent[0]?.body).toEqual({ body, replyTo: 1 });
    expect(screen.getByText(/to Ben ·/)).toBeDefined();
    expect(screen.queryByText(/Replying to Ben/)).toBeNull();
  });

  it("removes a comment for whoever may", async () => {
    const hers = commentBy(1, ANA, "Regret this", { canRemove: true });
    const inFeed: FeedItem = { ...POSTED, commentCount: 1, comments: [hers] };
    const { user } = open("/leagues/7", {
      ...base,
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([inFeed])),
      "DELETE /api/v1/leagues/7/feed/comments/1": () => Response.json(POSTED),
    });
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );
    await user.click(await screen.findByRole("button", { name: "Remove the comment by Ana" }));
    await waitFor(() => expect(screen.queryByText("Regret this")).toBeNull());
    expect(screen.getByRole("listitem", { name: "the post by Ben" })).toBeDefined();
  });

  it("reacts with a tap, with any emoji typed, and takes a reaction back", async () => {
    const calls: string[] = [];
    const reacted = (emoji: string, mine: boolean): FeedItem => ({
      ...POSTED,
      reactions: [
        { emoji: "👍", count: 2, mine: false, names: ["Ben", "Cat"] },
        ...(mine ? [{ emoji, count: 1, mine: true, names: ["Ana"] }] : []),
      ],
    });
    const answer = (emoji: string, mine: boolean) => () => {
      calls.push(`${mine ? "PUT" : "DELETE"} ${emoji}`);
      return Response.json(reacted(emoji, mine));
    };
    const path = (emoji: string) =>
      `/api/v1/leagues/7/feed/items/3/reactions/${encodeURIComponent(emoji)}`;
    const { user } = open("/leagues/7", {
      ...base,
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([reacted("", false)])),
      [`PUT ${path("🔥")}`]: answer("🔥", true),
      [`DELETE ${path("🔥")}`]: answer("🔥", false),
      [`PUT ${path("🦄")}`]: answer("🦄", true),
    });

    // What others put there says who did.
    const thumbs = await screen.findByRole("button", { name: "👍 2: Ben, Cat" });
    expect(thumbs.getAttribute("aria-pressed")).toBe("false");

    // One tap away.
    await user.click(screen.getByRole("button", { name: "React" }));
    await user.click(screen.getByRole("button", { name: "React with 🔥" }));
    const mine = await screen.findByRole("button", { name: "🔥 1: Ana" });
    expect(mine.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: "React with 🔥" })).toBeNull();

    // Tapping her own takes it back.
    await user.click(mine);
    await waitFor(() => expect(screen.queryByRole("button", { name: "🔥 1: Ana" })).toBeNull());

    // Any emoji at all: the first one typed is the one that counts.
    await user.click(screen.getByRole("button", { name: "React" }));
    const add = screen.getByRole("button", { name: "Add" });
    expect(add).toHaveProperty("disabled", true);
    await user.type(screen.getByRole("textbox", { name: "Any other emoji" }), " 🦄🦄 ");
    await user.click(add);
    expect(await screen.findByRole("button", { name: "🦄 1: Ana" })).toBeDefined();
    expect(calls).toEqual(["PUT 🔥", "DELETE 🔥", "PUT 🦄"]);
  });

  it("reacts to a comment too", async () => {
    const said = commentBy(4, BEN, "Bold");
    const inFeed: FeedItem = { ...POSTED, commentCount: 1, comments: [said] };
    const after: FeedItem = {
      ...inFeed,
      comments: [{ ...said, reactions: [{ emoji: "🔥", count: 1, mine: true, names: ["Ana"] }] }],
    };
    const { user } = open("/leagues/7", {
      ...base,
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([inFeed])),
      [`PUT /api/v1/leagues/7/feed/comments/4/reactions/${fire}`]: () => Response.json(after),
    });
    const comment = within(
      await screen.findByRole("list", { name: "Comments on the post by Ben" }),
    );
    await user.click(comment.getByRole("button", { name: "React" }));
    await user.click(comment.getByRole("button", { name: "React with 🔥" }));
    expect(await comment.findByRole("button", { name: "🔥 1: Ana" })).toBeDefined();
  });

  it("says why when a reaction is refused", async () => {
    const { user } = open("/leagues/7", {
      ...base,
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([POSTED])),
      [`PUT /api/v1/leagues/7/feed/items/3/reactions/${fire}`]: () =>
        Response.json(
          {
            error: {
              code: "conflict",
              message: "This already has 20 different reactions. Pick one of those.",
            },
          },
          { status: 409 },
        ),
    });
    await user.click(await screen.findByRole("button", { name: "React" }));
    await user.click(screen.getByRole("button", { name: "React with 🔥" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "This already has 20 different reactions. Pick one of those.",
    );
  });

  it("can only be read once the season is over", async () => {
    const ended: League = { ...LEAGUE, endedAt: "2027-06-01T12:00:00.000Z" };
    const old: FeedItem = {
      ...POSTED,
      reactions: [{ emoji: "👏", count: 1, mine: true, names: ["Ana"] }],
      commentCount: 1,
      comments: [commentBy(1, ANA, "Good season")],
    };
    open("/leagues/7/feed", {
      ...base,
      "GET /api/v1/leagues/7": () => Response.json(ended),
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([old], { canWrite: false })),
    });
    expect(await screen.findByText("Good season")).toBeDefined();
    expect(screen.getByText(/This season is over, so its feed can only be read/)).toBeDefined();
    expect(screen.getByRole("button", { name: "👏 1: Ana" })).toHaveProperty("disabled", true);
    expect(screen.queryByRole("button", { name: "React" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("shows its top on the league page and the rest, a page at a time, on its own", async () => {
    const posts = (from: number, count: number): FeedItem[] =>
      Array.from({ length: count }, (_, index) => ({
        ...POSTED,
        id: from - index,
        post: { ...POSTED.post, body: `Post ${from - index}` },
      }));
    const { user } = open("/leagues/7", {
      ...base,
      "GET /api/v1/leagues/7/feed": () =>
        Response.json(feedOf(posts(8, 6), { nextBefore: "1796500000000-3" })),
      "GET /api/v1/leagues/7/feed?before=1796500000000-3": () => Response.json(feedOf(posts(2, 2))),
    });
    const bodies = () =>
      [...screen.getByRole("list", { name: "League feed" }).children].map(
        (item) => item.querySelector(".said")?.textContent,
      );
    await screen.findByText("Post 8");
    expect(bodies()).toEqual(["Post 8", "Post 7", "Post 6", "Post 5", "Post 4"]);

    await user.click(screen.getByRole("link", { name: "The whole feed" }));
    expect(address()).toBe("/leagues/7/feed");
    await screen.findByText("Post 3");
    expect(bodies()).toHaveLength(6);
    await user.click(screen.getByRole("button", { name: "Show older" }));
    await screen.findByText("Post 1");
    expect(bodies()).toHaveLength(8);
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
    expect(screen.getByRole("link", { name: "← Friday Night Hoops" }).getAttribute("href")).toBe(
      "/leagues/7",
    );
  });

  it("opens the box for the first comment when asked", async () => {
    const after: FeedItem = { ...ADDED, commentCount: 1, comments: [commentBy(1, ANA, "Nice")] };
    const { user } = open("/leagues/7", {
      ...base,
      "GET /api/v1/leagues/7/feed": () => Response.json(feedOf([ADDED])),
      "POST /api/v1/leagues/7/feed/items/1/comments": () => Response.json(after, { status: 201 }),
    });
    const name = "Comment on Bricklayers's move for Sam Fixture";
    await user.click(await screen.findByRole("button", { name: "Comment" }));
    const box = screen.getByRole("textbox", { name });
    expect(document.activeElement).toBe(box);
    expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
    await user.type(box, "Nice{Enter}");
    expect(await screen.findByText("Nice")).toBeDefined();
    // With a comment there, the box stays for the next one.
    expect(screen.getByRole("textbox", { name })).toHaveProperty("value", "");
  });

  it("says so when nothing has happened yet", async () => {
    open("/leagues/7", base);
    expect(await screen.findByText(/Nothing has happened here yet/)).toBeDefined();
  });
});

describe("live updates", () => {
  /** A fake API that counts what is asked of it, and a league whose name the test can change. */
  function counting() {
    const asked: Record<string, number> = {};
    const state = { name: "Friday Night Hoops", feed: feedOf([]) as LeagueFeed };
    const count = (what: string, answer: () => Response) => () => {
      asked[what] = (asked[what] ?? 0) + 1;
      return answer();
    };
    const answers = {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/7": count("league", () =>
        Response.json({ ...LEAGUE, name: state.name }),
      ),
      "GET /api/v1/leagues/7/feed": count("feed", () => Response.json(state.feed)),
      "GET /api/v1/leagues/7/scores": count("scores", () => Response.json(SCORES)),
    };
    return { asked, state, answers };
  }
  const hide = (hidden: boolean) => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(hidden ? "hidden" : "visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
  };
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("holds a stream open on the league while one of its pages is shown", async () => {
    live();
    const { answers } = counting();
    const { user } = open("/leagues/7/feed", answers);
    await screen.findByRole("heading", { name: "League feed" });
    const stream = FakeStream.only;
    expect(stream.url).toBe("/api/v1/leagues/7/events");

    // Another page of the same league keeps the same stream.
    await user.click(screen.getByRole("link", { name: /Friday Night Hoops/ }));
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    expect(FakeStream.only).toBe(stream);

    await user.click(screen.getByRole("link", { name: "tmmaculate" }));
    await waitFor(() => expect(FakeStream.open).toHaveLength(0));
  });

  it("shows what changed in the league without being asked to", async () => {
    live();
    const { asked, state, answers } = counting();
    open("/leagues/7", answers);
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    FakeStream.only.say("ready");

    state.name = "Saturday Morning Hoops";
    FakeStream.only.change("league");

    expect(await screen.findByRole("heading", { name: "Saturday Morning Hoops" })).toBeDefined();
    await waitFor(() => expect(asked).toMatchObject({ league: 2, feed: 2, scores: 2 }));
  });

  it("loads only the feed when only the feed changed", async () => {
    live();
    const { asked, state, answers } = counting();
    open("/leagues/7", answers);
    await screen.findByText(/Nothing has happened here yet/);
    FakeStream.only.say("ready");

    state.feed = feedOf([POSTED]);
    FakeStream.only.change("feed");

    expect(await screen.findByRole("listitem", { name: "the post by Ben" })).toBeDefined();
    expect(asked).toMatchObject({ league: 1, feed: 2, scores: 1 });
  });

  it("loads everything but the feed when scores moved", async () => {
    live();
    const { asked, answers } = counting();
    open("/leagues/7", answers);
    await screen.findByText(/Nothing has happened here yet/);
    FakeStream.only.say("ready");

    FakeStream.only.change("stats");

    await waitFor(() => expect(asked).toMatchObject({ league: 2, scores: 2 }));
    expect(asked.feed).toBe(1);
  });

  it("ignores an event it does not know", async () => {
    live();
    const { asked, answers } = counting();
    open("/leagues/7", answers);
    await screen.findByText(/Nothing has happened here yet/);

    FakeStream.only.change("something new");
    FakeStream.only.say("change", "not json");
    FakeStream.only.say("ping");
    await new Promise((done) => setTimeout(done, 50));

    expect(asked).toMatchObject({ league: 1, feed: 1, scores: 1 });
  });

  it("lets go of the stream while the page is hidden", async () => {
    live();
    const { answers } = counting();
    open("/leagues/7", answers);
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    const first = FakeStream.only;

    hide(true);
    expect(first.closed).toBe(true);
    expect(FakeStream.open).toHaveLength(0);

    hide(false);
    expect(FakeStream.only).not.toBe(first);
  });

  it("loads everything again once it is back from being hidden", async () => {
    live();
    const { asked, state, answers } = counting();
    open("/leagues/7", answers);
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    FakeStream.only.say("ready");

    hide(true);
    state.name = "Saturday Morning Hoops";
    hide(false);
    expect(asked.league).toBe(1);
    FakeStream.only.say("ready");

    expect(await screen.findByRole("heading", { name: "Saturday Morning Hoops" })).toBeDefined();
  });

  it("does not trust a stream that slept with the page", async () => {
    live();
    const { state, answers } = counting();
    open("/leagues/7", answers);
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    const first = FakeStream.only;
    first.say("ready");
    vi.useFakeTimers();

    // A touch on a page that is awake changes nothing.
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(FakeStream.only).toBe(first);

    // The phone puts the page away without a word: ten minutes go by on the
    // clock and none for the page's timers, and the connection is long dead.
    vi.setSystemTime(Date.now() + 10 * 60_000);
    state.name = "Saturday Morning Hoops";
    act(() => {
      window.dispatchEvent(new Event("pageshow"));
    });
    expect(first.closed).toBe(true);
    const second = FakeStream.only;
    second.say("ready");
    vi.useRealTimers();

    expect(await screen.findByRole("heading", { name: "Saturday Morning Hoops" })).toBeDefined();
  });

  it("loads everything again once a stream that broke is back", async () => {
    live();
    const { asked, state, answers } = counting();
    open("/leagues/7", answers);
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    FakeStream.only.say("ready");
    expect(asked.league).toBe(1);

    // The browser is trying again by itself; what was said meanwhile is lost.
    FakeStream.only.fail(false);
    state.name = "Saturday Morning Hoops";
    FakeStream.only.say("ready");

    expect(await screen.findByRole("heading", { name: "Saturday Morning Hoops" })).toBeDefined();
  });

  it("tries again by itself, slower each time, when the server will not have the stream", async () => {
    live();
    const { answers } = counting();
    open("/leagues/7", answers);
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    vi.useFakeTimers();

    const first = FakeStream.only;
    first.fail(true);
    expect(FakeStream.open).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(4_900));
    expect(FakeStream.open).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(200));
    const second = FakeStream.only;
    expect(second).not.toBe(first);

    second.fail(true);
    await act(() => vi.advanceTimersByTimeAsync(14_000));
    expect(FakeStream.open).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(1_100));
    expect(FakeStream.open).toHaveLength(1);
  });

  it("opens a new stream when one has said nothing for too long", async () => {
    live();
    const { asked, answers } = counting();
    open("/leagues/7", answers);
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    const first = FakeStream.only;
    first.say("ready");
    vi.useFakeTimers();

    // Pings keep it.
    await act(() => vi.advanceTimersByTimeAsync(40_000));
    first.say("ping");
    await act(() => vi.advanceTimersByTimeAsync(40_000));
    expect(FakeStream.only).toBe(first);

    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(first.closed).toBe(true);
    const second = FakeStream.only;
    second.say("ready");
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(asked.league).toBe(2);
  });
});

describe("a league's tabs", () => {
  const answers = (league: League, more: Record<string, Answer> = {}) => ({
    "GET /api/v1/me": () => Response.json(BEN),
    "GET /api/v1/leagues/7": () => Response.json(league),
    ...more,
  });
  const tabs = async () =>
    within(await screen.findByRole("navigation", { name: "This league" }))
      .getAllByRole("link")
      .map((tab) => [tab.textContent, tab.getAttribute("href"), tab.getAttribute("aria-current")]);

  it("lead to its sections from every page, and mark the one being read", async () => {
    const { user } = open("/leagues/7", answers(LEAGUE));
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    expect(await tabs()).toEqual([
      ["League", "/leagues/7", "page"],
      ["Lineup", "/leagues/7/teams/2/lineup", null],
      ["Players", "/leagues/7/players", null],
      ["Feed", "/leagues/7/feed", null],
      ["Schedule", "/leagues/7/schedule", null],
      ["Trades", "/leagues/7/trades", null],
    ]);

    await user.click(screen.getByRole("link", { name: "Schedule" }));
    await screen.findByRole("heading", { name: "Schedule" });
    expect((await tabs()).filter(([, , current]) => current).map(([name]) => name)).toEqual([
      "Schedule",
    ]);
  });

  it("add waivers and the draft where the league has them", async () => {
    open(
      "/leagues/7",
      answers(
        { ...LEAGUE, waivers: "rolling", draftStatus: "done" },
        // The tabs only count the claims; the tests of waivers have the whole answer.
        { "GET /api/v1/leagues/7/waivers": () => Response.json({ claims: [] }) },
      ),
    );
    await screen.findByRole("link", { name: "Waivers" });
    expect((await tabs()).map(([name]) => name)).toEqual([
      "League",
      "Lineup",
      "Players",
      "Feed",
      "Schedule",
      "Trades",
      "Waivers",
      "Draft results",
    ]);
  });

  it("are left out for a league that is not there, and on pages of no league", async () => {
    open("/leagues/9", {
      "GET /api/v1/me": () => Response.json(ANA),
      "GET /api/v1/leagues/9": () =>
        Response.json(
          { error: { code: "not_found", message: "No such league." } },
          { status: 404 },
        ),
    });
    await screen.findByRole("heading", { name: "Not found" });
    expect(screen.queryByRole("navigation", { name: "This league" })).toBeNull();
    // With no tabs, the page itself has the way on.
    expect(screen.getByRole("link", { name: "Go to your leagues" }).getAttribute("href")).toBe("/");
    cleanup();

    open("/account", { "GET /api/v1/me": () => Response.json(ANA) });
    await screen.findByRole("heading", { name: "Your account" });
    expect(screen.queryByRole("navigation", { name: "This league" })).toBeNull();
  });
});

describe("what is around every page", () => {
  const answers = {
    "GET /api/v1/me": () => Response.json(ANA),
    "GET /api/v1/leagues/7": () => Response.json(LEAGUE),
  };

  it("puts the page's heading in the browser's title, and the league it is in", async () => {
    open("/account", answers);
    await screen.findByRole("heading", { name: "Your account" });
    await waitFor(() => expect(document.title).toBe("Your account · tmmaculate"));
    cleanup();

    open("/leagues/7/feed", answers);
    await screen.findByRole("heading", { name: "League feed" });
    await waitFor(() =>
      expect(document.title).toBe("League feed · Friday Night Hoops · tmmaculate"),
    );
    cleanup();

    // The league's own page, and one named after it, say its name once.
    open("/leagues/7", answers);
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    await waitFor(() => expect(document.title).toBe("Friday Night Hoops · tmmaculate"));
    cleanup();

    open("/leagues/7/settings", answers);
    await screen.findByRole("heading", { name: "Friday Night Hoops settings" });
    await waitFor(() => expect(document.title).toBe("Friday Night Hoops settings · tmmaculate"));
  });

  it("follows the page as the reader moves from one to another", async () => {
    const { user } = open("/leagues/7", answers);
    await screen.findByRole("heading", { name: "Friday Night Hoops" });
    await user.click(screen.getByRole("link", { name: "Feed" }));
    await screen.findByRole("heading", { name: "League feed" });
    await waitFor(() =>
      expect(document.title).toBe("League feed · Friday Night Hoops · tmmaculate"),
    );
  });

  it("says at the foot where the code and the API are", async () => {
    open("/", answers);
    await screen.findByRole("heading", { name: "Your leagues" });
    const foot = within(screen.getByRole("contentinfo"));
    expect(foot.getByRole("link", { name: "Source" }).getAttribute("href")).toBe(
      "https://github.com/Melon-Collie/tmmaculate",
    );
    expect(foot.getByRole("link", { name: "API" }).getAttribute("href")).toBe("/reference");
  });
});

describe("a game's clock", () => {
  it("names the period of a bare time, and leaves alone a clock that says it", () => {
    expect(describeClock(2, "9:07")).toBe("Q2 9:07");
    expect(describeClock(4, "42.1")).toBe("Q4 42.1");
    expect(describeClock(5, "3:10")).toBe("OT 3:10");
    expect(describeClock(6, "3:10")).toBe("2OT 3:10");
    expect(describeClock(2, "Q2 9:07")).toBe("Q2 9:07");
    expect(describeClock(2, "Half")).toBe("Half");
    expect(describeClock(3, null)).toBe("Q3");
    expect(describeClock(null, null)).toBe("");
  });
});

describe("when a game starts", () => {
  it("leaves the day out when it is the game's own day where the reader is", () => {
    // Noon in London is the same day almost everywhere.
    expect(describeTipoff({ day: "2026-12-05", startsAt: "2026-12-05T12:00:00Z" })).toMatch(
      /^\d{1,2}:00 [AP]M$/,
    );
  });

  it("says the day when it is another one there", () => {
    expect(describeTipoff({ day: "2026-12-05", startsAt: "2026-12-06T12:00:00Z" })).toMatch(
      /^Sun \d{1,2}:00 [AP]M$/,
    );
  });
});

describe("a matchup's headline", () => {
  const us = (score: number, open: number) => ({ name: "Bricklayers", score, open });
  const them = (score: number) => ({ name: "Airballs", score });

  it("says who is up and by how much, from your side, and how many slots you have left", () => {
    expect(headline(us(293, 2), them(271.8))).toBe("Bricklayers up 21.2 with two to lock");
    expect(headline(us(20, 1), them(45.5))).toBe("Bricklayers down 25.5 with one to lock");
    expect(headline(us(300, 0), them(250))).toBe("Bricklayers up 50.0 with every slot locked");
    expect(headline(us(40, 12), them(40))).toBe(
      "Bricklayers and Airballs level at 40.0 with 12 to lock",
    );
    expect(headline(us(0, 7), them(0))).toBe("Bricklayers vs Airballs");
  });
});

describe("a chance of winning", () => {
  it("is a whole percentage that only calls a certain thing certain", () => {
    expect(formatChance(0.555)).toBe("56%");
    expect(formatChance(0.5)).toBe("50%");
    expect(formatChance(0.994)).toBe("99%");
    expect(formatChance(0.999)).toBe(">99%");
    expect(formatChance(1)).toBe("100%");
    expect(formatChance(0.004)).toBe("<1%");
    expect(formatChance(0)).toBe("0%");
  });
});

describe("light and dark", () => {
  /** The two tags of index.html that color the browser's own bars. */
  const bars = () =>
    [...document.head.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map(
      (bar) => bar.content,
    );
  afterEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    for (const bar of document.head.querySelectorAll('meta[name="theme-color"]')) bar.remove();
  });

  it("follows the device until you choose one, and remembers the choice on this device", async () => {
    for (const [scheme, paper] of [
      ["light", "#f2f2ef"],
      ["dark", "#151513"],
    ]) {
      const bar = document.createElement("meta");
      Object.assign(bar, { name: "theme-color", media: `(prefers-color-scheme: ${scheme})` });
      bar.content = paper as string;
      document.head.append(bar);
    }
    const { user } = open("/account", { "GET /api/v1/me": () => Response.json(ANA) });
    const choice = (name: string) => screen.getByRole("radio", { name }) as HTMLInputElement;

    await screen.findByRole("heading", { name: "Appearance" });
    expect(choice("Match this device").checked).toBe(true);
    expect(document.documentElement.dataset.theme).toBeUndefined();

    await user.click(choice("Dark, the late edition"));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem("tmmaculate:theme")).toBe("dark");
    expect(choice("Dark, the late edition").checked).toBe(true);
    // The browser's bars go dark with the page, whatever the device says.
    expect(bars()).toEqual(["#151513", "#151513"]);

    await user.click(choice("Match this device"));
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(bars()).toEqual(["#f2f2ef", "#151513"]);
    expect(window.localStorage.getItem("tmmaculate:theme")).toBeNull();
  });
});
