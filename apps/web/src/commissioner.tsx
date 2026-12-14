// Commissioner mode. A commissioner can change any team: its players, its
// lineup, its picks. Left on every page, those controls sit where the
// commissioner's own would be and get pressed by mistake, so they are put
// away until the commissioner says they are acting as one. Until then every
// page is the one any member sees. Running the league itself (settings, the
// schedule, the draft's clock, reviewing trades) is not behind it: those
// have places of their own.
//
// It is kept for the league and for this tab, and ends when the tab does.
import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { api } from "./api.ts";
import { useMe } from "./session.ts";

const keyOf = (leagueId: number) => `tmmaculate:commissioner:${leagueId}`;

const listeners = new Set<() => void>();
/** Where it is kept when the browser has storage turned off. */
const remembered = new Set<number>();

function isOn(leagueId: number): boolean {
  try {
    return window.sessionStorage.getItem(keyOf(leagueId)) === "on";
  } catch {
    return remembered.has(leagueId);
  }
}

export function setActing(leagueId: number, on: boolean) {
  try {
    if (on) window.sessionStorage.setItem(keyOf(leagueId), "on");
    else window.sessionStorage.removeItem(keyOf(leagueId));
  } catch {
    if (on) remembered.add(leagueId);
    else remembered.delete(leagueId);
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Whether commissioner mode is on for the league. Only its commissioner is
 * offered the switch, and the server decides what anyone may do: this only
 * says which controls to show.
 */
export function useActing(leagueId: number): boolean {
  return useSyncExternalStore(subscribe, () => isOn(leagueId));
}

/** Whether the viewer is the commissioner of a league that can still change. */
function useIsCommissioner(leagueId: number): boolean {
  const me = useMe().data;
  // The page has asked for the league already; this only reads what it got.
  const league = useQuery({
    queryKey: ["league", leagueId],
    queryFn: () => api.league(leagueId),
    enabled: false,
  }).data;
  return league !== undefined && league.endedAt === null && league.commissionerId === me?.id;
}

/**
 * The way into commissioner mode, on a page that has something behind it.
 * `label` says what it is for here: "Manage this team". Nothing for anyone
 * else, or once the mode is on (the bar at the top says so then).
 */
export function ActAsCommissioner({ leagueId, label }: { leagueId: number; label: string }) {
  const acting = useActing(leagueId);
  if (!useIsCommissioner(leagueId) || acting) return null;
  return (
    <p className="muted commissioner-offer">
      You are the commissioner.{" "}
      <button className="button" type="button" onClick={() => setActing(leagueId, true)}>
        {label}
      </button>
    </p>
  );
}

/** Across the top of every page of the league while the mode is on, with the way out. */
export function CommissionerBar({ leagueId }: { leagueId: number }) {
  const acting = useActing(leagueId);
  if (!useIsCommissioner(leagueId) || !acting) return null;
  return (
    <div className="banner commissioner-bar" role="status">
      <p>
        Commissioner mode is on. You can change any team's players, lineup and draft picks, and
        remove what others wrote.
      </p>
      <p>
        <button className="button" type="button" onClick={() => setActing(leagueId, false)}>
          Leave commissioner mode
        </button>
      </p>
    </div>
  );
}
