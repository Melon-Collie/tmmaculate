import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../api.ts";
import { seasonName } from "../seasons.ts";
import { useMe, useSignUpByInvite } from "../session.ts";
import { ErrorNote, Loading } from "../ui.tsx";

function Welcome() {
  const byInvite = useSignUpByInvite();
  return (
    <>
      <p className="kicker">Open source fantasy basketball</p>
      <h1>No ads. No gambling. Your league, your rules.</h1>
      <p>
        Draft, set a lineup and play your friends every week, with scoring rules you set yourself
        and a real public API.
      </p>
      <p className="actions">
        {byInvite ? null : (
          <Link className="button primary" to="/sign-up">
            Create an account
          </Link>
        )}
        <Link className={byInvite ? "button primary" : "button"} to="/sign-in">
          Sign in
        </Link>
      </p>
      {byInvite ? (
        <p>New accounts are by invitation here. If a league invited you, open its link to join.</p>
      ) : null}
    </>
  );
}

function MyLeagues() {
  const leagues = useQuery({ queryKey: ["leagues"], queryFn: api.leagues });
  const current = leagues.data?.filter((league) => !league.ended);
  const past = leagues.data?.filter((league) => league.ended) ?? [];

  return (
    <>
      <h1>Your leagues</h1>
      <ErrorNote error={leagues.error} />
      {leagues.isPending ? <Loading /> : null}
      {current?.length === 0 ? (
        <p>
          {past.length === 0
            ? "You are not in a league yet. Create one, or open an invite link a friend sent you."
            : "You are not in a league this season. Create one, or open an invite link a friend sent you."}
        </p>
      ) : null}
      <ul className="cards">
        {current?.map((league) => (
          <li key={league.id}>
            <Link to={`/leagues/${league.id}`}>
              <strong>{league.name}</strong>
              <span className="muted">
                {seasonName(league.season)} · {league.myTeam.name} · {league.teamCount} of{" "}
                {league.maxTeams} teams
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="actions">
        <Link className="button primary" to="/leagues/new">
          Create a league
        </Link>
      </p>
      {past.length > 0 ? (
        <section>
          <h2>Past seasons</h2>
          <ul className="cards" aria-label="Past seasons">
            {past.map((league) => (
              <li key={league.id}>
                <Link to={`/leagues/${league.id}`}>
                  <strong>{league.name}</strong>
                  <span className="muted">
                    {seasonName(league.season)} · {league.myTeam.name}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

export function Home() {
  const me = useMe();
  if (me.isPending) return <Loading />;
  if (me.error) return <ErrorNote error={me.error} />;
  return me.data ? <MyLeagues /> : <Welcome />;
}
