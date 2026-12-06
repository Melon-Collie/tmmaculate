// The positions a player has in one league: what its commissioner gave him,
// or else what the data source says. Every query that reads a position for a
// league joins this in, so the two are never read apart.
import { and, eq, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { leaguePlayerPositions, players } from "../db/schema.ts";

/**
 * The condition to left-join `leaguePlayerPositions` on, in a query that has
 * `players` in it. `leagueId` is the league's id or a column that holds it.
 */
export const ownPositions = (leagueId: number | AnyPgColumn) =>
  and(eq(leaguePlayerPositions.playerId, players.id), eq(leaguePlayerPositions.leagueId, leagueId));

/** The label to read positions from (`toPositions`) in a query joined that way. */
export const positionLabel = sql<
  string | null
>`coalesce(${leaguePlayerPositions.label}, ${players.position})`;
