import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.tsx";
import type { Invite, League, LeagueSummary, Me } from "./api.ts";
import { safeNext } from "./session.ts";

const ANA: Me = { id: "u-ana", name: "Ana", email: "ana@example.com", emailVerified: true };
const BEN: Me = { id: "u-ben", name: "Ben", email: "ben@example.com", emailVerified: true };
const NEW_ANA: Me = { ...ANA, emailVerified: false };

const LEAGUE: League = {
  id: 7,
  name: "Friday Night Hoops",
  sport: "nba",
  maxTeams: 10,
  scoringRules: { points: 1, rebounds: 1.2, turnovers: -1 },
  commissionerId: ANA.id,
  inviteCode: "pZ3kq0Vt8sXw",
  createdAt: "2026-12-05T12:00:00.000Z",
  teams: [
    { id: 1, name: "Bricklayers", owner: { id: ANA.id, name: "Ana" } },
    { id: 2, name: "Airballs", owner: { id: BEN.id, name: "Ben" } },
  ],
};

const SUMMARY: LeagueSummary = {
  id: 7,
  name: "Friday Night Hoops",
  sport: "nba",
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

const unauthenticated = () =>
  Response.json(
    { error: { code: "unauthenticated", message: "Sign in to do that." } },
    { status: 401 },
  );

type Answer = (body: unknown) => Response;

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
    ...given,
  };
  const sent: { request: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const request = `${init.method ?? "GET"} ${url}`;
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    if (body !== undefined) sent.push({ request, body });
    const answer = answers[request];
    if (!answer) throw new Error(`The test has no answer for ${request}`);
    return answer(body);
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the start page", () => {
  it("offers to sign in or create an account when nobody is signed in", async () => {
    open("/", { "GET /api/v1/me": unauthenticated });
    const signUp = await screen.findByRole("link", { name: "Create an account" });
    expect(signUp.getAttribute("href")).toBe("/sign-up");
    expect(screen.getByRole("link", { name: "Sign in" })).toBeDefined();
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

  it("lets a signed-in visitor name a team and join", async () => {
    const joined: League = {
      ...LEAGUE,
      teams: [...LEAGUE.teams, { id: 3, name: "Latecomers", owner: { id: "u-cy", name: "Cy" } }],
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
    expect(screen.getByText("Airballs")).toBeDefined();
    const link = screen.getByLabelText("Invite link") as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/join/pZ3kq0Vt8sXw`);
    const scoring = within(screen.getByRole("table"));
    expect(scoring.getByRole("rowheader", { name: "Rebounds" })).toBeDefined();
    expect(scoring.getByText("1.2")).toBeDefined();
  });

  it("gives the commissioner settings and the power to remove teams", async () => {
    open("/leagues/7", answers(ANA));
    await screen.findByRole("heading", { name: "Friday Night Hoops" });

    expect(screen.getByRole("link", { name: "League settings" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Remove" })).toBeDefined();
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
          scoringRules: { points: 1, rebounds: 1.2, blocks: 3.5 },
        },
      },
    ]);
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
});
