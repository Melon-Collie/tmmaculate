// Puts our own position labels (`positionlist.ts`) on the players they name.
// The label goes in `players.corrected_position`, beside the data source's,
// so a player taken off the list goes back to what the source says.
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { players } from "../db/schema.ts";
import { POSITION_CORRECTIONS } from "./positionlist.ts";

/**
 * What two spellings of one name share: no capitals, accents or punctuation.
 * "P.J. Washington" and "PJ Washington" are one name; so are "Marković" and
 * "Markovic".
 */
export function nameKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Brings every player's corrected position in line with the list: sets it
 * for a player the list names, and clears it for one it no longer does.
 * Returns how many players changed.
 *
 * Run when the server starts (a new version may carry a new list) and after
 * players are synced (a new player may be on it). It does not close leagues'
 * weeks first, no more than a roster sync that changes the source's label does.
 */
export async function applyCorrections(
  db: Db,
  list: Readonly<Record<string, string>> = POSITION_CORRECTIONS,
): Promise<number> {
  const labels = new Map(Object.entries(list).map(([name, label]) => [nameKey(name), label]));
  const rows = await db
    .select({ id: players.id, name: players.fullName, label: players.correctedPosition })
    .from(players);

  let changed = 0;
  for (const row of rows) {
    const label = labels.get(nameKey(row.name)) ?? null;
    if (label === row.label) continue;
    await db
      .update(players)
      .set({ correctedPosition: label, updatedAt: new Date() })
      .where(eq(players.id, row.id));
    changed++;
  }
  return changed;
}
