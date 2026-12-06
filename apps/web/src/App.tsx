import { useMutation } from "@tanstack/react-query";
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from "react-router";
import { api } from "./api.ts";
import { LeagueLive } from "./live.tsx";
import { Account } from "./pages/Account.tsx";
import { DraftPage } from "./pages/DraftPage.tsx";
import { FeedPage } from "./pages/FeedPage.tsx";
import { ForgotPassword } from "./pages/ForgotPassword.tsx";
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
import { ResetPassword } from "./pages/ResetPassword.tsx";
import { SchedulePage } from "./pages/SchedulePage.tsx";
import { SignIn } from "./pages/SignIn.tsx";
import { TeamPage } from "./pages/TeamPage.tsx";
import { TradesPage } from "./pages/TradesPage.tsx";
import { VerifyEmail } from "./pages/VerifyEmail.tsx";
import { WaiversPage } from "./pages/WaiversPage.tsx";
import { useEmailEnabled, useMe, useSessionChanged } from "./session.ts";
import { ErrorNote, Loading } from "./ui.tsx";
import { VerifyBanner } from "./verification.tsx";

function Layout() {
  const me = useMe().data;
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
      <header>
        <Link to="/" className="brand">
          tmmaculate
        </Link>
        {me ? (
          <nav>
            <Link to="/account" className="account-link" aria-label={`${me.name}, your account`}>
              {me.name}
            </Link>
            <button
              className="button"
              type="button"
              disabled={signOut.isPending}
              onClick={() => signOut.mutate()}
            >
              Sign out
            </button>
          </nav>
        ) : null}
      </header>
      <main>
        {me && !me.emailVerified && emailEnabled && !confirming ? <VerifyBanner me={me} /> : null}
        <Outlet />
      </main>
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
        <Route element={<SignedIn />}>
          <Route path="account" element={<Account />} />
          <Route path="leagues/new" element={<NewLeague />} />
          <Route path="leagues/:leagueId" element={<LeagueLive />}>
            <Route index element={<LeaguePage />} />
            <Route path="settings" element={<LeagueSettings />} />
            <Route path="players" element={<Players />} />
            <Route path="players/:playerId" element={<PlayerPage />} />
            <Route path="schedule" element={<SchedulePage />} />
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
