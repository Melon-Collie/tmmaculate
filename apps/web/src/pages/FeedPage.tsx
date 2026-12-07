import { Link, useParams } from "react-router";
import { Feed } from "../feed.tsx";
import { LoadFailed, Loading } from "../ui.tsx";
import { useLeague } from "./LeaguePage.tsx";

/** Everything in a league's feed, a page at a time. */
export function FeedPage() {
  const leagueId = Number(useParams().leagueId);
  const league = useLeague(leagueId);
  if (league.error) return <LoadFailed error={league.error} />;
  if (!league.data) return <Loading />;
  return (
    <>
      <p className="back">
        <Link to={`/leagues/${leagueId}`}>← {league.data.name}</Link>
      </p>
      <h1>League feed</h1>
      <p className="muted">
        What happens in the league, and what its teams have to say about it.
        {league.data.endedAt ? " This season is over, so its feed can only be read." : ""}
      </p>
      <Feed leagueId={leagueId} />
    </>
  );
}
