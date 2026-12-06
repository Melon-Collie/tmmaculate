// Who may see and change a league. Shared by everything that works inside one.
import { and, eq } from "drizzle-orm";
import type { Db, Tx } from "../db/client.ts";
import { fantasyTeams, leagues } from "../db/schema.ts";
import { leagueChanged } from "../live/signal.ts";

export type LeagueErrorCode = "not_found" | "forbidden" | "conflict";

/** A request the rules do not allow. The message is safe to show to the user. */
export class LeagueError extends Error {
  override readonly name = "LeagueError";

  constructor(
    readonly code: LeagueErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface Viewer {
  id: string;
}

// A league that does not exist and one the viewer is not in look the same
// from outside, so ids cannot be probed for.
export const noSuchLeague = () => new LeagueError("not_found", "No such league.");

/** The league, for someone who has a team in it. Anyone else gets "no such league". */
export async function requireMember(db: Db | Tx, leagueId: number, viewer: Viewer) {
  const [row] = await db
    .select({ league: leagues, myTeamId: fantasyTeams.id })
    .from(fantasyTeams)
    .innerJoin(leagues, eq(leagues.id, fantasyTeams.leagueId))
    .where(and(eq(fantasyTeams.leagueId, leagueId), eq(fantasyTeams.ownerId, viewer.id)));
  if (!row) throw noSuchLeague();
  return { ...row, isCommissioner: row.league.commissionerId === viewer.id };
}

/**
 * The league, locked until the transaction ends so that two changes to its
 * teams or rosters cannot interleave, and only if the viewer has a team in it.
 *
 * Taking the lock is taken to mean a change: when the transaction commits,
 * the pages open on the league are told to load it again. `quietly` leaves
 * that to the caller, for a change the whole league must not notice (see
 * `leagueChanged`); such a caller also uses `closeDueWeeksQuietly`.
 */
export async function lockAsMember(
  tx: Tx,
  leagueId: number,
  viewer: Viewer,
  { evenIfEnded = false, quietly = false } = {},
) {
  const [league] = await tx.select().from(leagues).where(eq(leagues.id, leagueId)).for("update");
  if (!league) throw noSuchLeague();
  const teams = await tx.select().from(fantasyTeams).where(eq(fantasyTeams.leagueId, leagueId));
  if (!teams.some((team) => team.ownerId === viewer.id)) throw noSuchLeague();
  if (league.endedAt && !evenIfEnded) throw seasonOver();
  if (!quietly) await leagueChanged(tx, leagueId);
  return { league, teams, isCommissioner: league.commissionerId === viewer.id };
}

/**
 * A league whose next season has started is history. Every change goes
 * through one of the locks here, so this is the one place that says no.
 */
export const seasonOver = () =>
  new LeagueError(
    "conflict",
    "This season is over and can no longer change. The league continues in its next season.",
  );

export async function lockAsCommissioner(
  tx: Tx,
  leagueId: number,
  viewer: Viewer,
  options: { evenIfEnded?: boolean } = {},
) {
  const locked = await lockAsMember(tx, leagueId, viewer, options);
  if (!locked.isCommissioner) {
    throw new LeagueError("forbidden", "Only the commissioner can do that.");
  }
  return locked;
}

export const noSuchTeam = () => new LeagueError("not_found", "No such team in this league.");

/**
 * Locks the league and checks that the viewer may change this team's players
 * or lineup: it is their own team, or they are the commissioner.
 */
export async function lockTeamForChange(tx: Tx, leagueId: number, teamId: number, viewer: Viewer) {
  const { league, teams, isCommissioner } = await lockAsMember(tx, leagueId, viewer);
  const team = teams.find((candidate) => candidate.id === teamId);
  if (!team) throw noSuchTeam();
  const own = team.ownerId === viewer.id;
  if (!own && !isCommissioner) {
    throw new LeagueError(
      "forbidden",
      "Only its owner or the commissioner can change a team's players.",
    );
  }
  return { league, team, byCommissioner: !own };
}
