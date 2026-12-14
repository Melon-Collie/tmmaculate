import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from "react-router";
import { api, type League } from "./api.ts";
import { LeagueLive } from "./live.tsx";
import { Account } from "./pages/Account.tsx";
import { DraftPage } from "./pages/DraftPage.tsx";
import { FeedPage } from "./pages/FeedPage.tsx";
import { ForgotPassword } from "./pages/ForgotPassword.tsx";
import { Guide } from "./pages/Guide.tsx";
import { HistoryPage } from "./pages/HistoryPage.tsx";
import { Home } from "./pages/Home.tsx";
import { Join } from "./pages/Join.tsx";
import { LeaguePage } from "./pages/LeaguePage.tsx";
import { LeagueSettings } from "./pages/LeagueSettings.tsx";
import { LineupPage } from "./pages/LineupPage.tsx";
import { MatchupPage } from "./pages/MatchupPage.tsx";
import { NewLeague } from "./pages/NewLeague.tsx";
import { NewTrade } from "./pages/NewTrade.tsx";
import { PlayerPage } from "./pages/PlayerPage.tsx";
import { Players } from "./pages/Players.tsx";
import { Reference } from "./pages/Reference.tsx";
import { ResetPassword } from "./pages/ResetPassword.tsx";
import { SchedulePage } from "./pages/SchedulePage.tsx";
import { SignIn } from "./pages/SignIn.tsx";
import { TakeOver } from "./pages/TakeOver.tsx";
import { TeamPage } from "./pages/TeamPage.tsx";
import { TradesPage } from "./pages/TradesPage.tsx";
import { VerifyEmail } from "./pages/VerifyEmail.tsx";
import { WaiversPage } from "./pages/WaiversPage.tsx";
import { useEmailEnabled, useMe, useSessionChanged } from "./session.ts";
import { TabsSlot } from "./tabs.tsx";
import { ErrorNote, Loading } from "./ui.tsx";
import { VerifyBanner } from "./verification.tsx";

/** "Monday, Dec 7, 2026", where the reader is. */
const DATELINE = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** Where the code is. Someone running a changed copy for others points this at their own. */
const SOURCE_URL = "https://github.com/Melon-Collie/tmmaculate";

const NAME = "tmmaculate";

/**
 * Keeps the browser's title saying which page this is: its heading, then the
 * league it is in, then us. With several pages open, the titles are all there
 * is to tell them apart by. It is read off the page as drawn, and again
 * whenever that changes, so that no page has to say its name twice.
 */
function useTitle(main: HTMLElement | null) {
  const queryClient = useQueryClient();
  const league = /^\/leagues\/(\d+)/.exec(useLocation().pathname)?.[1];
  useEffect(() => {
    if (!main) return;
    const leagueKey = league ? ["league", Number(league)] : null;
    const write = () => {
      const heading = main.querySelector("h1")?.textContent?.trim() ?? "";
      const leagueName = leagueKey ? queryClient.getQueryData<League>(leagueKey)?.name : undefined;
      // "Hoops settings" has said which league already.
      const parts = [heading, leagueName && !heading.includes(leagueName) ? leagueName : "", NAME];
      const title = parts.filter(Boolean).join(" · ");
      if (document.title !== title) document.title = title;
    };
    write();
    const watch = new MutationObserver(write);
    watch.observe(main, { childList: true, subtree: true, characterData: true });
    // A page can have its heading before the league is there, and the league changes nothing on it.
    const unsubscribe = queryClient.getQueryCache().subscribe(({ query }) => {
      if (leagueKey && query.queryKey.length === 2 && query.queryKey[1] === leagueKey[1]) write();
    });
    return () => {
      watch.disconnect();
      unsubscribe();
      document.title = NAME;
    };
  }, [main, league, queryClient]);
}

function Layout() {
  const me = useMe().data;
  const [tabsSlot, setTabsSlot] = useState<HTMLElement | null>(null);
  const [main, setMain] = useState<HTMLElement | null>(null);
  useTitle(main);
  const navigate = useNavigate();
  const sessionChanged = useSessionChanged();
  const emailEnabled = useEmailEnabled();
  // The page a confirmation link opens says what happened by itself.
  const confirming = useLocation().pathname === "/verify-email";
  const signOut = useMutation({
    mutationFn: api.signOut,
    onSuccess: async () => {
      await sessionChanged();
      navigate("/");
    },
  });

  return (
    <>
      <header className="masthead">
        <Link to="/" className="brand">
          tmmaculate
        </Link>
        <div className="masthead-line">
          <p className="dateline">{DATELINE.format(new Date())}</p>
          {me ? (
            <nav className="account" aria-label="Your account">
              <Link to="/account" aria-label={`${me.name}, your account`}>
                {me.name}
              </Link>
              <button type="button" disabled={signOut.isPending} onClick={() => signOut.mutate()}>
                Sign out
              </button>
            </nav>
          ) : null}
        </div>
        {/* A league's pages put their tabs here. */}
        <div className="tabs-slot" ref={setTabsSlot} />
      </header>
      <main ref={setMain}>
        {me && !me.emailVerified && emailEnabled && !confirming ? <VerifyBanner me={me} /> : null}
        <TabsSlot value={tabsSlot}>
          <Outlet />
        </TabsSlot>
      </main>
      <footer className="colophon">
        <p>
          Open source under the GNU AGPL · <a href={SOURCE_URL}>Source</a> ·{" "}
          <Link to="/reference">API</Link>
        </p>
      </footer>
    </>
  );
}

/** Pages under this need someone signed in; others are sent to sign in and brought back. */
function SignedIn() {
  const me = useMe();
  const location = useLocation();
  if (me.isPending) return <Loading />;
  if (me.error) return <ErrorNote error={me.error} />;
  if (!me.data) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/sign-in?next=${next}`} replace />;
  }
  return <Outlet />;
}

function NotFound() {
  return (
    <>
      <h1>Not found</h1>
      <p>
        There is no page here. <Link to="/">Go to the start</Link>
      </p>
    </>
  );
}

/** Needs a router and a query client around it; see main.tsx. */
export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="sign-in" element={<SignIn />} />
        <Route path="sign-up" element={<SignIn signUp />} />
        <Route path="forgot-password" element={<ForgotPassword />} />
        <Route path="reset-password" element={<ResetPassword />} />
        <Route path="verify-email" element={<VerifyEmail />} />
        <Route path="join/:inviteCode" element={<Join />} />
        <Route path="take-over/:handoverCode" element={<TakeOver />} />
        <Route path="reference" element={<Reference />} />
        <Route path="guide" element={<Guide />} />
        <Route element={<SignedIn />}>
          <Route path="account" element={<Account />} />
          <Route path="leagues/new" element={<NewLeague />} />
          <Route path="leagues/:leagueId" element={<LeagueLive />}>
            <Route index element={<LeaguePage />} />
            <Route path="settings" element={<LeagueSettings />} />
            <Route path="players" element={<Players />} />
            <Route path="players/:playerId" element={<PlayerPage />} />
            <Route path="schedule" element={<SchedulePage />} />
            <Route path="history" element={<HistoryPage />} />
            <Route path="draft" element={<DraftPage />} />
            <Route path="trades" element={<TradesPage />} />
            <Route path="trades/new" element={<NewTrade />} />
            <Route path="waivers" element={<WaiversPage />} />
            <Route path="feed" element={<FeedPage />} />
            <Route path="matchups/:matchupId" element={<MatchupPage />} />
            <Route path="teams/:teamId" element={<TeamPage />} />
            <Route path="teams/:teamId/lineup" element={<LineupPage />} />
          </Route>
        </Route>
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
