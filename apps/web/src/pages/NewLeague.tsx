import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../api.ts";
import { ErrorNote, Field } from "../ui.tsx";

export function NewLeague() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [teamName, setTeamName] = useState("");
  const [maxTeams, setMaxTeams] = useState("10");

  const create = useMutation({
    mutationFn: () => api.createLeague({ name, teamName, maxTeams: Number(maxTeams) }),
    onSuccess: async (league) => {
      queryClient.setQueryData(["league", league.id], league);
      await queryClient.invalidateQueries({ queryKey: ["leagues"] });
      navigate(`/leagues/${league.id}`);
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }

  return (
    <>
      <h1>Create a league</h1>
      <form onSubmit={onSubmit}>
        <Field
          label="League name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={60}
          required
        />
        <Field
          label="Your team's name"
          value={teamName}
          onChange={(event) => setTeamName(event.target.value)}
          maxLength={40}
          required
        />
        <Field
          label="Number of teams"
          type="number"
          min={2}
          max={30}
          value={maxTeams}
          onChange={(event) => setMaxTeams(event.target.value)}
          required
        />
        <p className="muted">
          The league starts with standard points scoring. You can change the scoring, the name and
          the size at any time in its settings.
        </p>
        <ErrorNote error={create.error} />
        <button className="button primary" type="submit" disabled={create.isPending}>
          Create league
        </button>
      </form>
    </>
  );
}
