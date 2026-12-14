import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useParams } from "react-router";
import {
  api,
  type League,
  type LeaguePlayer,
  type PlayerDetail,
  type PlayerGame,
  type PlayerGameLine,
  type PlayerSeason,
  type Position,
  type StatLine,
} from "../api.ts";
import { ActAsCommissioner, useActing } from "../commissioner.tsx";
import { describeDay, describeTime, formatPoints, monthDay } from "../lineups.ts";
import { INJURY_LABELS, ordinal, positionLabel } from "../players.tsx";
import { seasonName } from "../seasons.ts";
import { useMe } from "../session.ts";
import { Choice, ErrorNote, LoadFailed, Loading } from "../ui.tsx";
import { ClaimForm, runTime } from "../waivers.tsx";
import { useLeague } from "./LeaguePage.tsx";

/** The stats with a column of their own, in the order a box score has them. */
const COLUMNS: { key: keyof StatLine; short: string; long: string }[] = [
  { key: "points", short: "PTS", long: "Points" },
  { key: "rebounds", short: "REB", long: "Rebounds" },
  { key: "assists", short: "AST", long: "Assists" },
  { key: "steals", short: "STL", long: "Steals" },
  { key: "blocks", short: "BLK", long: "Blocks" },
  { key: "turnovers", short: "TO", long: "Turnovers" },
  { key: "threePointersMade", short: "3PM", long: "Three-pointers made" },
];

const STAGES: Record<PlayerGame["stage"], string> = {
  preseason: "Preseason",
  regular: "",
  cup_final: "Cup final",
  play_in: "Play-in",
  playoffs: "Playoffs",
};

/** "vs DET" or "@ BOS", and what kind of game when it is not an ordinary one. */
const versus = (game: PlayerGame) =>
  `${game.home ? "vs" : "@"} ${game.opponent}${STAGES[game.stage] ? ` · ${STAGES[game.stage]}` : ""}`;

/** "W 101-99", "Live 50-48", or nothing for a game without a score. */
function result(game: PlayerGameLine): string {
  if (game.teamScore === null || game.opponentScore === null) {
    return game.status === "live" ? "Live" : "";
  }
  const score = `${game.teamScore}-${game.opponentScore}`;
  if (game.status === "live") return `Live ${score}`;
  if (game.status !== "final" || game.teamScore === game.opponentScore) return score;
  return `${game.teamScore > game.opponentScore ? "W" : "L"} ${score}`;
}

const made = (stats: StatLine, makes: keyof StatLine, tries: keyof StatLine) =>
  `${stats[makes] ?? 0}-${stats[tries] ?? 0}`;

const Heading = ({ short, long }: { short: string; long: string }) => (
  <th scope="col">
    <abbr title={long}>{short}</abbr>
  </th>
);

const average = (total: number, line: PlayerSeason) => formatPoints(total / line.gamesPlayed);

/** The few averages under a player's name. */
const AVERAGES: { short: string; long: string; of: (line: PlayerSeason) => string }[] = [
  { short: "GP", long: "Games played", of: (line) => String(line.gamesPlayed) },
  {
    short: "FPTS",
    long: "Fantasy points",
    of: (line) =>
      line.fantasyPointsPerGame === null ? "" : formatPoints(line.fantasyPointsPerGame),
  },
  { short: "MIN", long: "Minutes", of: (line) => average(line.minutes, line) },
  { short: "PTS", long: "Points", of: (line) => average(line.totals.points ?? 0, line) },
  { short: "REB", long: "Rebounds", of: (line) => average(line.totals.rebounds ?? 0, line) },
  { short: "AST", long: "Assists", of: (line) => average(line.totals.assists ?? 0, line) },
];

const POSITION_NAMES: Record<Position, string> = { G: "Guard", F: "Forward", C: "Center" };
const POSITIONS = Object.keys(POSITION_NAMES) as Position[];

/**
 * Where the commissioner says which positions a player has in the league,
 * for when the data source has him wrong.
 */
function PositionsForm({
  leagueId,
  detail,
  onDone,
}: {
  leagueId: number;
  detail: PlayerDetail;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const { player, defaultPositions, positionsSet } = detail;
  const [chosen, setChosen] = useState<Position[]>(player.positions);
  const save = useMutation({
    mutationFn: (positions: Position[] | null) => api.setPositions(leagueId, player.id, positions),
    onSuccess: async () => {
      // Lineups, lists and trades all show a player's positions.
      await queryClient.invalidateQueries({ queryKey: ["league", leagueId] });
      onDone();
    },
  });
  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        save.mutate(chosen);
      }}
    >
      <fieldset className="positions">
        <legend>Positions in this league</legend>
        <p className="muted">
          He fits the lineup slots of the positions marked, in this league only. Games already
          locked stay where they are.
        </p>
        {POSITIONS.map((position) => (
          <label className="check" key={position}>
            <input
              type="checkbox"
              checked={chosen.includes(position)}
              onChange={(event) =>
                setChosen(
                  POSITIONS.filter((one) =>
                    one === position ? event.target.checked : chosen.includes(one),
                  ),
                )
              }
            />
            <span>{POSITION_NAMES[position]}</span>
          </label>
        ))}
        <ErrorNote error={save.error} />
        <p className="actions">
          <button
            className="button primary"
            type="submit"
            disabled={save.isPending || chosen.length === 0}
          >
            Save
          </button>
          {positionsSet ? (
            <button
              className="button"
              type="button"
              disabled={save.isPending}
              onClick={() => save.mutate(null)}
            >
              Go back to {defaultPositions.length > 0 ? defaultPositions.join("/") : "none"}
            </button>
          ) : null}
          <button className="button" type="button" onClick={onDone}>
            Cancel
          </button>
        </p>
      </fieldset>
    </form>
  );
}

/**
 * One NBA player: who has him in this league, what his team plays next, his
 * games one by one and his seasons added up.
 */
/**
 * Getting a free agent onto the viewer's own team, from his page: adding
 * him, or putting in a claim where the league wants one. The commissioner
 * fills other teams from the players list.
 */
function GetHim({
  league,
  team,
  player,
}: {
  league: League;
  team: League["teams"][number];
  player: LeaguePlayer;
}) {
  const queryClient = useQueryClient();
  const [claiming, setClaiming] = useState(false);
  const runsAt = player.claimRunsAt;
  const waivers = useQuery({
    queryKey: ["league", league.id, "waivers"],
    queryFn: () => api.waivers(league.id),
    enabled: runsAt !== null,
  });
  const add = useMutation({
    mutationFn: () => api.addPlayer(league.id, team.id, player.id),
    // Whether it worked or someone else got there first, he is not where he was.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["league", league.id] }),
  });
  const full = team.playerCount >= league.rosterSize;

  if (runsAt === null) {
    return (
      <>
        <p className="actions">
          <button
            className="button primary"
            type="button"
            disabled={full || add.isPending}
            onClick={() => add.mutate()}
          >
            Add him to {team.name}
          </button>
        </p>
        {full ? (
          <p className="muted">
            Your roster is full, with {team.playerCount} of {league.rosterSize} players.{" "}
            <Link to={`/leagues/${league.id}/teams/${team.id}`}>Drop one to make room</Link>
          </p>
        ) : null}
        <ErrorNote error={add.error} />
      </>
    );
  }
  if (waivers.error) return <ErrorNote error={waivers.error} />;
  if (!waivers.data) return null;
  if (waivers.data.claims.some((claim) => claim.player.id === player.id)) {
    return (
      <p>
        Your claim for him is in. <Link to={`/leagues/${league.id}/waivers`}>Your claims</Link>
      </p>
    );
  }
  if (!claiming) {
    return (
      <p className="actions">
        <button className="button primary" type="button" onClick={() => setClaiming(true)}>
          Claim him for {team.name}
        </button>
      </p>
    );
  }
  return (
    <ClaimForm
      league={league}
      teamId={team.id}
      player={player}
      runsAt={runsAt}
      faabLeft={waivers.data.teams.find((row) => row.team.id === team.id)?.faabLeft ?? null}
      onDone={() => setClaiming(false)}
    />
  );
}

export function PlayerPage() {
  const leagueId = Number(useParams().leagueId);
  const playerId = Number(useParams().playerId);
  const league = useLeague(leagueId);
  const me = useMe().data;
  const acting = useActing(leagueId);
  const [editing, setEditing] = useState(false);
  // The season whose games are listed. The latest one until another is chosen.
  const [season, setSeason] = useState<number>();
  const detail = useQuery({
    queryKey: ["league", leagueId, "player", playerId, season ?? "latest"],
    queryFn: () => api.player(leagueId, playerId, season),
    placeholderData: keepPreviousData,
    retry: false,
  });

  const error = league.error ?? detail.error;
  if (error) {
    return (
      <LoadFailed error={error}>
        <p>
          <Link to={`/leagues/${leagueId}/players`}>All players</Link>
        </p>
      </LoadFailed>
    );
  }
  if (!league.data || !detail.data) return <Loading />;

  const { player, jersey, injury, seasons, games, upcoming } = detail.data;
  const shown = detail.data.season;
  const facts = [
    player.nbaTeam ?? "No NBA team",
    positionLabel(player),
    jersey ? `#${jersey}` : null,
    player.keeper ? "Keeper" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  // Every season he has games in, and the one on screen even if he has none in it.
  const choices = [...new Set([...seasons.map((line) => line.season), ...(shown ? [shown] : [])])]
    .sort((a, b) => b - a)
    .map((year) => [String(year), seasonName(year)] as const);
  const perGame = (total: number, gamesPlayed: number) => formatPoints(total / gamesPlayed);
  // His newest season, for the row of averages under his name.
  const latest = seasons[0];
  const canSetPositions = league.data.commissionerId === me?.id && league.data.endedAt === null;
  // Until a draft is over, it is the only way onto a roster.
  const { draftStatus } = league.data;
  const canGet = league.data.endedAt === null && (draftStatus === null || draftStatus === "done");
  const mine = league.data.teams.find((team) => team.owner.id === me?.id);
  // A commissioner with no team of their own fills the others' from the list.
  const canFill = canGet && league.data.commissionerId === me?.id && acting;

  return (
    <>
      <p className="back">
        <Link to={`/leagues/${leagueId}/players`}>← Players</Link>
      </p>
      <p className="kicker">{facts}</p>
      <h1>{player.name}</h1>
      {detail.data.positionsSet ? (
        <p className="muted">
          His positions here were set by the commissioner. Otherwise he would{" "}
          {detail.data.defaultPositions.length > 0
            ? `be ${detail.data.defaultPositions.join("/")}`
            : "have none"}
          .
        </p>
      ) : null}

      <p>
        {player.fantasyTeam ? (
          <>
            On{" "}
            <Link to={`/leagues/${leagueId}/teams/${player.fantasyTeam.id}`}>
              {player.fantasyTeam.name}
            </Link>
          </>
        ) : (
          <>
            {player.claimRunsAt === null
              ? "Free agent"
              : `${league.data.freeAgents === "claims" ? "By claim" : "On waivers"}: claims for him are settled ${runTime(player.claimRunsAt)}`}
            {canFill && !mine ? (
              <>
                {" · "}
                <Link to={`/leagues/${leagueId}/players?search=${encodeURIComponent(player.name)}`}>
                  Add him to a team from the players list
                </Link>
              </>
            ) : null}
          </>
        )}
      </p>
      {canGet && !player.fantasyTeam && !mine ? (
        <ActAsCommissioner leagueId={leagueId} label="Add players to any team" />
      ) : null}
      {mine && canGet && !player.fantasyTeam ? (
        <GetHim league={league.data} team={mine} player={player} />
      ) : null}
      {injury ? (
        <p>
          <span className="injury">{INJURY_LABELS[injury.status]}</span>
          {injury.expectedReturn ? ` · expected back ${monthDay(injury.expectedReturn)}` : ""}
          {injury.comment ? <span className="muted"> · {injury.comment}</span> : null}
        </p>
      ) : null}
      <p>
        {player.fantasyPointsPerGame === null
          ? "No games yet this season."
          : `${formatPoints(player.fantasyPointsPerGame)} fantasy points a game this season, ${formatPoints(player.fantasyPoints)} in ${player.gamesPlayed} ${player.gamesPlayed === 1 ? "game" : "games"}.`}
        {player.projection
          ? ` Projected ${formatPoints(player.projection.pointsPerGame)} a game${
              player.projection.draftPick === null
                ? ""
                : `: ${player.projection.games === 0 ? "" : "his games so far, and "}what players picked around ${ordinal(player.projection.draftPick)} in the NBA draft scored as rookies`
            }.`
          : ""}
      </p>
      {latest && latest.gamesPlayed > 0 ? (
        <>
          <dl className="agate" aria-label={`His ${seasonName(latest.season)} averages`}>
            {AVERAGES.map((average) => (
              <div key={average.short}>
                <dt>
                  <abbr title={average.long}>{average.short}</abbr>
                </dt>
                <dd>{average.of(latest)}</dd>
              </div>
            ))}
          </dl>
          <p className="fine">
            A game, {seasonName(latest.season)} regular season. Fantasy points under this league's
            scoring.
          </p>
        </>
      ) : null}
      {canSetPositions ? (
        editing ? (
          <PositionsForm
            leagueId={leagueId}
            detail={detail.data}
            onDone={() => setEditing(false)}
          />
        ) : (
          <p className="actions">
            <button className="button" type="button" onClick={() => setEditing(true)}>
              Change his positions
            </button>
          </p>
        )
      ) : null}

      <section aria-labelledby="next-heading">
        <h2 id="next-heading">Next games</h2>
        {upcoming.length === 0 ? (
          <p className="muted">
            {player.nbaTeam ? "No games on the schedule." : "He is on no NBA team."}
          </p>
        ) : (
          <table className="fixtures" aria-labelledby="next-heading">
            <tbody>
              {upcoming.map((game) => (
                <tr key={game.id}>
                  <th scope="row">{describeDay(game.day)}</th>
                  <td>{versus(game)}</td>
                  <td>{describeTime(game.startsAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-labelledby="games-heading">
        <h2 id="games-heading">Games</h2>
        {choices.length > 1 && shown !== null ? (
          <Choice
            label="Season"
            value={String(shown)}
            options={Object.fromEntries(choices)}
            onChange={(year) => setSeason(Number(year))}
          />
        ) : null}
        {games.length === 0 ? (
          <p className="muted">
            {shown === null ? "No games yet." : `No games in ${seasonName(shown)}.`}
          </p>
        ) : (
          <div className="wide">
            <table className="numbers" aria-labelledby="games-heading">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Game</th>
                  <th scope="col">Result</th>
                  <Heading short="FPTS" long="Fantasy points in this league" />
                  <Heading short="MIN" long="Minutes" />
                  {COLUMNS.map((column) => (
                    <Heading key={column.key} short={column.short} long={column.long} />
                  ))}
                  <Heading short="FG" long="Field goals made and attempted" />
                  <Heading short="FT" long="Free throws made and attempted" />
                </tr>
              </thead>
              <tbody>
                {games.map((game) => (
                  <tr key={game.id}>
                    <th scope="row">{monthDay(game.day)}</th>
                    <td>{versus(game)}</td>
                    <td>{result(game)}</td>
                    {game.played ? (
                      <>
                        <td>
                          <strong>{formatPoints(game.fantasyPoints)}</strong>
                        </td>
                        <td>{game.minutes ?? ""}</td>
                        {COLUMNS.map((column) => (
                          <td key={column.key}>{game.stats[column.key] ?? 0}</td>
                        ))}
                        <td>{made(game.stats, "fieldGoalsMade", "fieldGoalsAttempted")}</td>
                        <td>{made(game.stats, "freeThrowsMade", "freeThrowsAttempted")}</td>
                      </>
                    ) : (
                      <td className="muted" colSpan={COLUMNS.length + 4}>
                        Did not play
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {seasons.length > 0 ? (
        <section aria-labelledby="seasons-heading">
          <h2 id="seasons-heading">Seasons</h2>
          <div className="wide">
            <table className="numbers" aria-labelledby="seasons-heading">
              <thead>
                <tr>
                  <th scope="col">Season</th>
                  <Heading short="GP" long="Games played" />
                  <Heading short="FPTS" long="Fantasy points a game in this league" />
                  <Heading short="Total" long="Fantasy points over the season" />
                  <Heading short="MIN" long="Minutes" />
                  {COLUMNS.map((column) => (
                    <Heading key={column.key} short={column.short} long={column.long} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {seasons.map((line) => (
                  <tr key={line.season}>
                    <th scope="row">{seasonName(line.season)}</th>
                    <td>{line.gamesPlayed}</td>
                    <td>
                      <strong>
                        {line.fantasyPointsPerGame === null
                          ? ""
                          : formatPoints(line.fantasyPointsPerGame)}
                      </strong>
                    </td>
                    <td>{formatPoints(line.fantasyPoints)}</td>
                    <td>{perGame(line.minutes, line.gamesPlayed)}</td>
                    {COLUMNS.map((column) => (
                      <td key={column.key}>
                        {perGame(line.totals[column.key] ?? 0, line.gamesPlayed)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted">
            Regular season games only, and averages over the games he played. Fantasy points are
            under this league's scoring rules.
          </p>
        </section>
      ) : null}
    </>
  );
}
