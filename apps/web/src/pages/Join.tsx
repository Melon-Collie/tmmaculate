import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api } from "../api.ts";
import { useMe } from "../session.ts";
import { ErrorNote, Field, LoadFailed, Loading } from "../ui.tsx";

/** Where an invite link lands. Shows the league before asking anyone to sign in. */
export function Join() {
  const { inviteCode = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useMe();
  const invite = useQuery({
    // Whether you are already a member depends on who is signed in.
    queryKey: ["invite", inviteCode, me.data?.id ?? null],
    queryFn: () => api.invite(inviteCode),
    enabled: !me.isPending,
    retry: false,
  });
  const [teamName, setTeamName] = useState("");

  const join = useMutation({
    mutationFn: () => api.join(inviteCode, teamName),
    onSuccess: async (league) => {
      queryClient.setQueryData(["league", league.id], league);
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      navigate(`/leagues/${league.id}`);
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    join.mutate();
  }

  if (invite.error) {
    return (
      <LoadFailed error={invite.error}>
        <p>Ask whoever sent you the link for a new one.</p>
      </LoadFailed>
    );
  }
  if (!invite.data) return <Loading />;

  const league = invite.data;
  const full = league.teamCount >= league.maxTeams;
  const next = encodeURIComponent(`/join/${inviteCode}`);

  return (
    <>
      <h1>Join {league.name}</h1>
      <p>
        {league.commissionerName} runs this fantasy basketball league. It has {league.teamCount} of{" "}
        {league.maxTeams} teams.
      </p>

      {league.isMember ? (
        <p>
          You already have a team in this league.{" "}
          <Link to={`/leagues/${league.leagueId}`}>Go to the league</Link>
        </p>
      ) : full ? (
        <p>The league is full, so you can't join it right now.</p>
      ) : me.data ? (
        <form onSubmit={onSubmit}>
          <Field
            label="Your team's name"
            value={teamName}
            onChange={(event) => setTeamName(event.target.value)}
            maxLength={40}
            required
          />
          <ErrorNote error={join.error} />
          <button className="button primary" type="submit" disabled={join.isPending}>
            Join league
          </button>
        </form>
      ) : (
        <>
          <p>To join, sign in or create an account. It takes a minute.</p>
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
