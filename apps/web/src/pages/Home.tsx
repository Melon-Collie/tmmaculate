import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../api.ts";
import { useMe } from "../session.ts";
import { ErrorNote, Loading } from "../ui.tsx";

function Welcome() {
  return (
    <>
      <h1>tmmaculate</h1>
      <p>
        Open source fantasy basketball. No ads, no gambling, a real public API, and scoring rules
        you set yourself.
      </p>
      <p className="actions">
        <Link className="button primary" to="/sign-up">
          Create an account
        </Link>
        <Link className="button" to="/sign-in">
          Sign in
        </Link>
      </p>
    </>
  );
}

function MyLeagues() {
  const leagues = useQuery({ queryKey: ["leagues"], queryFn: api.leagues });

  return (
    <>
      <h1>Your leagues</h1>
      <ErrorNote error={leagues.error} />
      {leagues.isPending ? <Loading /> : null}
      {leagues.data?.length === 0 ? (
        <p>You are not in a league yet. Create one, or open an invite link a friend sent you.</p>
      ) : null}
      <ul className="cards">
        {leagues.data?.map((league) => (
          <li key={league.id}>
            <Link to={`/leagues/${league.id}`}>
              <strong>{league.name}</strong>
              <span className="muted">
                {league.myTeam.name} · {league.teamCount} of {league.maxTeams} teams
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
    </>
  );
}

export function Home() {
  const me = useMe();
  if (me.isPending) return <Loading />;
  if (me.error) return <ErrorNote error={me.error} />;
  return me.data ? <MyLeagues /> : <Welcome />;
}
