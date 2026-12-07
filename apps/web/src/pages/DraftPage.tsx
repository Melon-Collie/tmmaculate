import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import {
  api,
  type Draft,
  type DraftClock,
  type LeagueDraft,
  type LeaguePlayer,
  PLAYER_PAGE_SIZE,
  type Position,
} from "../api.ts";
import { useIsLive } from "../live.tsx";
import { PlayerName, PlayerRow, positionLabel } from "../players.tsx";
import { Choice, ErrorNote, Field, LoadFailed, Loading } from "../ui.tsx";
import { useLeague } from "./LeaguePage.tsx";

/**
 * How often the page asks again while nothing is pushed to it (see
 * `useIsLive`): then this is how picks arrive.
 */
const REFRESH = { setup: 10_000, active: 2_000, paused: 10_000, done: false } as const;

/**
 * With changes pushed to it, the page only asks by itself for what nobody
 * can push: the pick the server makes when the clock runs out, which it
 * makes when next asked. So it asks as the clock runs out, again shortly
 * after if the pick was not made yet, and now and then in case a push was
 * lost.
 */
const LIVE_REFRESH = { whenDue: 500, again: 2_000, atLeastEvery: 30_000 } as const;

/** The times for a pick the form offers, in seconds. */
const PICK_TIMES: Record<string, string> = {
  30: "30 seconds",
  60: "1 minute",
  90: "90 seconds",
  120: "2 minutes",
  300: "5 minutes",
  3600: "1 hour",
  14400: "4 hours",
  28800: "8 hours",
  86400: "24 hours",
};
const pickTime = (seconds: number) => PICK_TIMES[seconds] ?? `${seconds} seconds`;

const ORDERS = {
  snake: "Snake: the order turns around after every round",
  linear: "Linear: the same order every round",
};

const two = (value: number) => String(value).padStart(2, "0");

/** "1:05", or "2:00:00" from an hour up. */
export function clockText(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = `${two(seconds % 60)}`;
  return hours > 0 ? `${hours}:${two(minutes)}:${rest}` : `${minutes}:${rest}`;
}

export function useDraft(leagueId: number) {
  const live = useIsLive();
  return useQuery({
    queryKey: ["league", leagueId, "draft"],
    queryFn: () => api.draft(leagueId),
    retry: false,
    refetchInterval: (query) => {
      const draft = query.state.data?.draft;
      if (!live) return draft ? REFRESH[draft.status] : REFRESH.setup;
      if (draft?.status !== "active" || !draft.onTheClock?.deadline) return false;
      const due =
        draft.onTheClock.secondsLeft * 1000 -
        (Date.now() - query.state.dataUpdatedAt) +
        LIVE_REFRESH.whenDue;
      return Math.min(Math.max(due, LIVE_REFRESH.again), LIVE_REFRESH.atLeastEvery);
    },
  });
}

/**
 * Every change to the draft answers with the draft as it is afterwards. This
 * shows that at once, then reloads whatever else of the league it touched.
 */
function useChange(leagueId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (work: () => Promise<LeagueDraft>) => work(),
    onSuccess: (state) => queryClient.setQueryData(["league", leagueId, "draft"], state),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["league", leagueId] }),
  });
}
type Change = ReturnType<typeof useChange>;

/** The time a pick has left, counted down between answers from the server. */
function useSecondsLeft(clock: DraftClock | null, answeredAt: number): number {
  const [now, setNow] = useState(() => Date.now());
  const running = clock !== null && clock.deadline !== null;
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (!clock) return 0;
  if (!running) return clock.secondsLeft;
  return Math.max(0, clock.secondsLeft - Math.max(0, Math.round((now - answeredAt) / 1000)));
}

/** The commissioner's settings, for a new draft or one that has not started. */
function Settings({
  leagueId,
  state,
  change,
}: {
  leagueId: number;
  state: LeagueDraft;
  change: Change;
}) {
  const { draft, rosterSize, rosteredPlayers, keepers } = state;
  const [fromEmpty, setFromEmpty] = useState(false);
  const [rounds, setRounds] = useState(String(draft?.rounds ?? rosterSize));
  const [pickSeconds, setPickSeconds] = useState(String(draft?.pickSeconds ?? 90));
  const [order, setOrder] = useState(draft?.order ?? "snake");
  const times = { ...PICK_TIMES, [pickSeconds]: pickTime(Number(pickSeconds)) };

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const clear = rosteredPlayers > 0 && (keepers === 0 || fromEmpty);
    const question = `Set up a draft? The ${rosteredPlayers} ${rosteredPlayers === 1 ? "player" : "players"} now on rosters will be released, and until the draft is over nobody can add or drop players.`;
    if (clear && !window.confirm(question)) return;
    const settings = { rounds: Number(rounds), pickSeconds: Number(pickSeconds), order };
    change.mutate(() =>
      api.setUpDraft(leagueId, clear ? { ...settings, clearRosters: true } : settings),
    );
  }

  return (
    <form onSubmit={onSubmit}>
      <Field
        label="Rounds"
        type="number"
        min={1}
        max={rosterSize}
        step={1}
        required
        value={rounds}
        onChange={(event) => setRounds(event.target.value)}
        hint={`Each team picks once a round. Rosters hold ${rosterSize} players.`}
      />
      <Choice
        label="Time for each pick"
        value={pickSeconds}
        options={times}
        onChange={setPickSeconds}
      />
      <Choice label="Order" value={order} options={ORDERS} onChange={setOrder} />
      {keepers > 0 && rosteredPlayers > 0 ? (
        <label className="check">
          <input
            type="checkbox"
            checked={fromEmpty}
            onChange={(event) => setFromEmpty(event.target.checked)}
          />
          <span>Release every player now and draft from empty rosters, with no keepers</span>
        </label>
      ) : null}
      {keepers > 0 ? (
        <p className="muted">
          When the draft starts, each team keeps up to {keepers}{" "}
          {keepers === 1 ? "player" : "players"}: the ones marked on its team page, or its best when
          it marked none. Everyone else is released and can be drafted. A team stops picking when
          its roster is full, so each keeper costs its last pick.
        </p>
      ) : null}
      {draft ? null : (
        <p className="muted">
          {keepers > 0 ? "" : "A draft starts from empty rosters. "}From when you set it up until
          its last pick, players can only be drafted, not added or dropped. The order is drawn at
          random and you can change it before you start.
        </p>
      )}
      <p className="actions">
        <button className="button primary" type="submit" disabled={change.isPending}>
          {draft ? "Save settings" : "Set up the draft"}
        </button>
      </p>
    </form>
  );
}

/** Who picks when in the first round, and who has auto-pick on. */
function Order({
  leagueId,
  state,
  change,
}: {
  leagueId: number;
  state: LeagueDraft & { draft: Draft };
  change: Change;
}) {
  const { draft, canEdit, myTeamId, keepers: limit } = state;
  const arranging = canEdit && draft.status === "setup";
  /** "Keeps Ace Guard, Di Guard", or what happens when a team has not chosen. */
  const keeping = (entry: Draft["teams"][number]) => {
    const names = entry.keepers.map((player) => player.name).join(", ");
    if (draft.status !== "setup") return names ? `Kept ${names}` : null;
    if (limit === 0 || entry.playerCount === 0) return null;
    return names
      ? `Keeps ${names}`
      : `No keepers chosen: keeps its best ${Math.min(limit, entry.playerCount)}`;
  };
  const ids = draft.teams.map((entry) => entry.team.id);
  const move = (index: number, by: number) => {
    const next = [...ids];
    const [moved] = next.splice(index, 1);
    if (moved === undefined) return;
    next.splice(index + by, 0, moved);
    change.mutate(() => api.setDraftOrder(leagueId, next));
  };

  return (
    <section>
      <h2>Order</h2>
      <ol className="cards" aria-label="Draft order">
        {draft.teams.map((entry, index) => {
          const { team, autopick } = entry;
          const keeps = keeping(entry);
          return (
            <li key={team.id}>
              <div className="row">
                <div>
                  <strong>
                    {index + 1}. {team.name}
                  </strong>
                  <span className="muted">
                    {team.id === myTeamId ? "You" : team.owner.name}
                    {autopick ? " · auto-pick" : ""}
                  </span>
                </div>
                <span className="actions">
                  {arranging ? (
                    <>
                      <button
                        className="button"
                        type="button"
                        aria-label={`Move ${team.name} up`}
                        disabled={index === 0 || change.isPending}
                        onClick={() => move(index, -1)}
                      >
                        ↑
                      </button>
                      <button
                        className="button"
                        type="button"
                        aria-label={`Move ${team.name} down`}
                        disabled={index === ids.length - 1 || change.isPending}
                        onClick={() => move(index, 1)}
                      >
                        ↓
                      </button>
                    </>
                  ) : null}
                  {/* Everyone's own switch is by their queue; these are the commissioner's for the rest. */}
                  {draft.status !== "done" && canEdit && team.id !== myTeamId ? (
                    <button
                      className="button"
                      type="button"
                      aria-pressed={autopick}
                      aria-label={`Auto-pick for ${team.name}`}
                      disabled={change.isPending}
                      onClick={() =>
                        change.mutate(() => api.setAutopick(leagueId, team.id, !autopick))
                      }
                    >
                      Auto-pick: {autopick ? "on" : "off"}
                    </button>
                  ) : null}
                </span>
              </div>
              {keeps ? <p className="muted keeps">{keeps}</p> : null}
            </li>
          );
        })}
      </ol>
      <p className="muted">
        {draft.order === "snake"
          ? "A snake draft: the order turns around after every round."
          : "A linear draft: the same order every round."}
        {draft.status === "done"
          ? ""
          : " With auto-pick on, a team's picks are made the moment it is up."}
      </p>
      {arranging ? (
        <p className="actions">
          <button
            className="button"
            type="button"
            disabled={change.isPending}
            onClick={() => change.mutate(() => api.setDraftOrder(leagueId))}
          >
            Draw the order again
          </button>
        </p>
      ) : null}
    </section>
  );
}

/** Whose pick it is and how long they have. */
function Clock({
  state,
  answeredAt,
}: {
  state: LeagueDraft & { draft: Draft };
  answeredAt: number;
}) {
  const { draft, myTeamId } = state;
  const clock = draft.onTheClock;
  const left = useSecondsLeft(clock, answeredAt);
  if (!clock) return null;
  const mine = clock.team.id === myTeamId;
  const next = draft.upcoming.slice(0, 5).map((turn) => turn.team.name);
  const traded = clock.from ? ` with ${clock.from.name}'s pick` : "";
  return (
    <section className={mine ? "clock mine" : "clock"}>
      <p className="muted">
        Round {clock.round} of {draft.rounds} · pick {clock.pick} of {draft.totalPicks}
      </p>
      <p className="week-total" role="status">
        <strong>{mine ? "Your pick" : `${clock.team.name} is on the clock`}</strong>
        {traded ? <span className="muted">{traded}</span> : null}
      </p>
      <p>
        <span className="time" role="timer" aria-label="Time left">
          {clockText(left)}
        </span>{" "}
        <span className="muted">
          {draft.status === "paused"
            ? "left · the draft is paused"
            : left === 0
              ? "· picking for them…"
              : "left"}
        </span>
      </p>
      {next.length > 0 ? <p className="muted">Then {next.join(", ")}</p> : null}
    </section>
  );
}

/** What only the commissioner can do to a draft that exists. */
function Controls({ leagueId, draft, change }: { leagueId: number; draft: Draft; change: Change }) {
  const run = (work: () => Promise<LeagueDraft>, question?: string) => {
    if (!question || window.confirm(question)) change.mutate(work);
  };
  const last = draft.picks.at(-1);
  return (
    <section>
      <p className="actions">
        {draft.status === "setup" ? (
          <button
            className="button primary"
            type="button"
            disabled={change.isPending || draft.teams.length < 2}
            onClick={() =>
              run(
                () => api.runDraft(leagueId, "start"),
                `Start the draft now? ${draft.teams[0]?.team.name} picks first and has ${pickTime(draft.pickSeconds)}.`,
              )
            }
          >
            Start the draft
          </button>
        ) : null}
        {draft.status === "active" ? (
          <button
            className="button"
            type="button"
            disabled={change.isPending}
            onClick={() => run(() => api.runDraft(leagueId, "pause"))}
          >
            Pause
          </button>
        ) : null}
        {draft.status === "paused" ? (
          <>
            <button
              className="button primary"
              type="button"
              disabled={change.isPending}
              onClick={() => run(() => api.runDraft(leagueId, "resume"))}
            >
              Resume
            </button>
            {last ? (
              <button
                className="button"
                type="button"
                disabled={change.isPending}
                onClick={() =>
                  run(
                    () => api.undoDraftPick(leagueId),
                    `Take back pick ${last.pick}, ${last.player.name} to ${last.team.name}?`,
                  )
                }
              >
                Take back the last pick
              </button>
            ) : null}
          </>
        ) : null}
        {draft.status !== "active" ? (
          <button
            className="button danger"
            type="button"
            disabled={change.isPending}
            onClick={() =>
              run(
                () => api.removeDraft(leagueId),
                draft.status === "paused"
                  ? "Call the draft off? Every player drafted so far becomes a free agent again."
                  : draft.status === "done"
                    ? "Remove the record of this draft? The rosters it made stay as they are."
                    : "Remove the draft?",
              )
            }
          >
            {draft.status === "paused"
              ? "Call the draft off"
              : draft.status === "done"
                ? "Remove the draft's record"
                : "Remove the draft"}
          </button>
        ) : null}
      </p>
      {draft.status === "setup" && draft.teams.length < 2 ? (
        <p className="muted">A draft needs at least two teams.</p>
      ) : null}
    </section>
  );
}

function useQueue(leagueId: number, teamId: number, picks: number) {
  const queryClient = useQueryClient();
  // A drafted player leaves every queue, so the queue is read again after each pick.
  const key = ["league", leagueId, "draft", "queue", teamId, picks];
  const queue = useQuery({
    queryKey: key,
    queryFn: () => api.draftQueue(leagueId, teamId),
    placeholderData: keepPreviousData,
  });
  const save = useMutation({
    mutationFn: (playerIds: number[]) => api.setDraftQueue(leagueId, teamId, playerIds),
    onSuccess: (saved) => queryClient.setQueryData(key, saved),
  });
  return { players: queue.data?.players ?? [], save };
}
type Queue = ReturnType<typeof useQueue>;

/** The viewer's own wish list. */
function QueueList({
  leagueId,
  state,
  change,
  queue,
}: {
  leagueId: number;
  state: LeagueDraft & { draft: Draft };
  change: Change;
  queue: Queue;
}) {
  const { draft, myTeamId } = state;
  const autopick = draft.teams.find((entry) => entry.team.id === myTeamId)?.autopick ?? false;
  const ids = queue.players.map((player) => player.id);
  const move = (index: number, by: number) => {
    const next = [...ids];
    const [moved] = next.splice(index, 1);
    if (moved === undefined) return;
    next.splice(index + by, 0, moved);
    queue.save.mutate(next);
  };
  return (
    <section>
      <h2>Your queue</h2>
      <p className="muted">
        Only you see it. If your time runs out, or you have auto-pick on, you get the first player
        here who is still free, and the best player left when there is none.
      </p>
      <p className="actions">
        <button
          className="button"
          type="button"
          aria-pressed={autopick}
          aria-label="Auto-pick for your team"
          disabled={change.isPending}
          onClick={() => change.mutate(() => api.setAutopick(leagueId, myTeamId, !autopick))}
        >
          Auto-pick: {autopick ? "on" : "off"}
        </button>
      </p>
      <ErrorNote error={queue.save.error} />
      {queue.players.length === 0 ? (
        <p>Nobody queued. Use “Queue” next to a player below.</p>
      ) : (
        <ol className="cards" aria-label="Your queue">
          {queue.players.map((player, index) => (
            <PlayerRow key={player.id} player={player}>
              <span className="actions">
                <button
                  className="button"
                  type="button"
                  aria-label={`Move ${player.name} up`}
                  disabled={index === 0 || queue.save.isPending}
                  onClick={() => move(index, -1)}
                >
                  ↑
                </button>
                <button
                  className="button"
                  type="button"
                  aria-label={`Move ${player.name} down`}
                  disabled={index === ids.length - 1 || queue.save.isPending}
                  onClick={() => move(index, 1)}
                >
                  ↓
                </button>
                <button
                  className="button danger"
                  type="button"
                  aria-label={`Take ${player.name} off your queue`}
                  disabled={queue.save.isPending}
                  onClick={() => queue.save.mutate(ids.filter((id) => id !== player.id))}
                >
                  ✕
                </button>
              </span>
            </PlayerRow>
          ))}
        </ol>
      )}
    </section>
  );
}

/** The players still free, best first, to draft or to queue. */
function Available({
  leagueId,
  state,
  change,
  queue,
}: {
  leagueId: number;
  state: LeagueDraft & { draft: Draft };
  change: Change;
  queue: Queue;
}) {
  const { draft, canEdit, myTeamId } = state;
  const [search, setSearch] = useState("");
  const [position, setPosition] = useState<Position | "">("");
  const filters = { search, position, availability: "available", sort: "draft" } as const;
  const list = useInfiniteQuery({
    // Read again after every pick: the player taken is no longer free.
    queryKey: ["league", leagueId, "players", filters, draft.picks.length],
    queryFn: ({ pageParam }) => api.players(leagueId, filters, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.length * PLAYER_PAGE_SIZE;
      return loaded < last.total ? loaded : undefined;
    },
    placeholderData: keepPreviousData,
  });
  const players = list.data?.pages.flatMap((page) => page.players) ?? [];

  const clock = draft.status === "active" ? draft.onTheClock : null;
  const mine = clock?.team.id === myTeamId;
  const canDraft = clock !== null && (mine || canEdit);
  const queued = new Set(queue.players.map((player) => player.id));
  const drafting = (player: LeaguePlayer) => {
    if (!clock) return;
    const question = `Draft ${player.name} for ${clock.team.name}?`;
    if (!mine && !window.confirm(question)) return;
    change.mutate(() => api.draftPlayer(leagueId, player.id, clock.pick));
  };

  return (
    <section>
      <h2>Players</h2>
      <p className="muted">
        Best first, by projected points a game under this league's scoring: this season and the two
        before it, with a game counting three times, twice or once by how recent its season is. The
        second line is this season alone.
      </p>
      <div className="filters">
        <Field
          label="Search by name"
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Choice
          label="Position"
          value={position}
          options={{ "": "All", G: "Guards", F: "Forwards", C: "Centers" }}
          onChange={setPosition}
        />
      </div>
      <ErrorNote error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : players.length === 0 ? (
        <p>No players match.</p>
      ) : (
        <>
          <ul className="cards" aria-label="Players to draft">
            {players.map((player) => (
              <PlayerRow key={player.id} player={player}>
                <span className="actions">
                  {canDraft ? (
                    <button
                      className="button primary"
                      type="button"
                      aria-label={
                        mine
                          ? `Draft ${player.name}`
                          : `Draft ${player.name} for ${clock.team.name}`
                      }
                      disabled={change.isPending}
                      onClick={() => drafting(player)}
                    >
                      Draft
                    </button>
                  ) : null}
                  <button
                    className="button"
                    type="button"
                    aria-label={
                      queued.has(player.id) ? `${player.name} is queued` : `Queue ${player.name}`
                    }
                    disabled={queued.has(player.id) || queue.save.isPending}
                    onClick={() =>
                      queue.save.mutate([...queue.players.map((one) => one.id), player.id])
                    }
                  >
                    {queued.has(player.id) ? "Queued" : "Queue"}
                  </button>
                </span>
              </PlayerRow>
            ))}
          </ul>
          {list.hasNextPage ? (
            <p className="actions">
              <button
                className="button"
                type="button"
                disabled={list.isFetchingNextPage}
                onClick={() => list.fetchNextPage()}
              >
                Show more
              </button>
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

/** Every pick made: latest first while the draft runs, in order once it is over. */
function Picks({ draft }: { draft: Draft }) {
  if (draft.picks.length === 0) return null;
  const picks = draft.status === "done" ? draft.picks : [...draft.picks].reverse();
  return (
    <section>
      <h2>
        Picks{" "}
        <span className="muted">
          ({draft.picks.length} of {draft.totalPicks})
        </span>
      </h2>
      <ol className="moves" aria-label="Picks">
        {picks.map((pick) => (
          <li key={pick.pick}>
            <span className="muted">
              {pick.round}.{pick.pick - (pick.round - 1) * draft.teams.length} · {pick.team.name}
              {pick.from ? ` (from ${pick.from.name})` : ""}
            </span>{" "}
            <strong>
              <PlayerName player={pick.player} />
            </strong>
            <span className="muted">
              {[positionLabel(pick.player), pick.player.nbaTeam]
                .filter(Boolean)
                .map((fact) => ` · ${fact}`)
                .join("")}
              {pick.auto ? " · auto-pick" : pick.byCommissioner ? " · by the commissioner" : ""}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What everyone sees of a draft that exists, around the parts that depend on its state. */
function Room({
  leagueId,
  state,
  change,
  answeredAt,
  ended,
}: {
  leagueId: number;
  state: LeagueDraft & { draft: Draft };
  change: Change;
  answeredAt: number;
  ended: boolean;
}) {
  const { draft, canEdit, myTeamId } = state;
  const queue = useQueue(leagueId, myTeamId, draft.picks.length);
  const open = draft.status !== "done";
  return (
    <>
      <p className="muted">
        {draft.rounds} {draft.rounds === 1 ? "round" : "rounds"} · {pickTime(draft.pickSeconds)} a
        pick · {draft.order}
      </p>
      {draft.status === "setup" ? (
        <p>
          {canEdit
            ? "The draft is set up. Start it when everyone is here."
            : "The draft is set up. The commissioner starts it."}
        </p>
      ) : null}
      {draft.status === "done" ? (
        <p className="week-total">
          <strong>The draft is over.</strong>
          {ended ? "" : " Players can be added and dropped again."}
        </p>
      ) : null}
      <Clock state={state} answeredAt={answeredAt} />
      <ErrorNote error={change.error} />
      {canEdit ? <Controls leagueId={leagueId} draft={draft} change={change} /> : null}
      {canEdit && draft.status === "setup" ? (
        <section>
          <h2>Settings</h2>
          <Settings leagueId={leagueId} state={state} change={change} />
        </section>
      ) : null}
      {draft.status === "setup" ? (
        <Order leagueId={leagueId} state={state} change={change} />
      ) : null}
      {open ? <QueueList leagueId={leagueId} state={state} change={change} queue={queue} /> : null}
      {open ? <Available leagueId={leagueId} state={state} change={change} queue={queue} /> : null}
      <Picks draft={draft} />
      {draft.status !== "setup" ? (
        <Order leagueId={leagueId} state={state} change={change} />
      ) : null}
    </>
  );
}

/** The league's draft: setting it up, the draft itself, and how it went. */
export function DraftPage() {
  const leagueId = Number(useParams().leagueId);
  const league = useLeague(leagueId);
  const draft = useDraft(leagueId);
  const change = useChange(leagueId);

  const error = league.error ?? draft.error;
  if (error) return <LoadFailed error={error} />;
  if (!league.data || !draft.data) return <Loading />;
  const state = draft.data;

  return (
    <>
      <p className="back">
        <Link to={`/leagues/${leagueId}`}>← {league.data.name}</Link>
      </p>
      <h1>Draft</h1>
      {state.draft ? (
        <Room
          leagueId={leagueId}
          state={{ ...state, draft: state.draft }}
          change={change}
          answeredAt={draft.dataUpdatedAt}
          ended={league.data.endedAt !== null}
        />
      ) : state.canEdit ? (
        <>
          <ErrorNote error={change.error} />
          <Settings leagueId={leagueId} state={state} change={change} />
        </>
      ) : (
        <p>
          {league.data.endedAt
            ? "This season had no draft."
            : "The commissioner has not set up a draft."}
        </p>
      )}
    </>
  );
}
