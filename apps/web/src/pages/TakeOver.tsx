import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router";
import { api } from "../api.ts";
import { useMe } from "../session.ts";
import { ErrorNote, LoadFailed, Loading } from "../ui.tsx";

/** Where a link that hands a team over lands. Shows the team before asking anyone to sign in. */
export function TakeOver() {
  const { handoverCode = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useMe();
  const handover = useQuery({
    // Whether you are already a member depends on who is signed in.
    queryKey: ["handover", handoverCode, me.data?.id ?? null],
    queryFn: () => api.handover(handoverCode),
    enabled: !me.isPending,
    retry: false,
  });
  const take = useMutation({
    mutationFn: () => api.acceptHandover(handoverCode),
    onSuccess: async (league) => {
      queryClient.setQueryData(["league", league.id], league);
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      navigate(`/leagues/${league.id}`);
    },
  });

  if (handover.error) {
    return (
      <LoadFailed error={handover.error}>
        <p>Ask the league's commissioner for a new one.</p>
      </LoadFailed>
    );
  }
  if (!handover.data) return <Loading />;

  const { leagueId, leagueName, team, ownerName, isMember } = handover.data;
  const next = encodeURIComponent(`/take-over/${handoverCode}`);

  return (
    <>
      <h1>Take over {team.name}</h1>
      <p>
        The commissioner of {leagueName} is handing you this team, which is {ownerName}'s now. You
        get it as it stands: its players, its record and its draft picks.
      </p>

      {isMember ? (
        <p>
          You already have a team in this league, and nobody has two.{" "}
          <Link to={`/leagues/${leagueId}`}>Go to the league</Link>
        </p>
      ) : me.data ? (
        <>
          <ErrorNote error={take.error} />
          <button
            className="button primary"
            type="button"
            disabled={take.isPending}
            onClick={() => take.mutate()}
          >
            Take the team
          </button>
        </>
      ) : (
        <>
          <p>To take it, sign in or create an account. It takes a minute.</p>
          <p className="actions">
            <Link className="button primary" to={`/sign-up?next=${next}`}>
              Create an account
            </Link>
            <Link className="button" to={`/sign-in?next=${next}`}>
              Sign in
            </Link>
          </p>
        </>
      )}
    </>
  );
}
