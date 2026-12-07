// A league's sections, as the row of tabs under the masthead.
import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router";
import { api } from "./api.ts";
import { useLeague } from "./pages/LeaguePage.tsx";
import { useMe } from "./session.ts";

/**
 * The place in the masthead where a league's tabs go. The tabs are drawn
 * from inside the league's pages (`LeagueLive`), so that they ask for the
 * league in the same breath as the page under them and the two share one
 * request, and are carried up to here.
 */
export const TabsSlot = createContext<HTMLElement | null>(null);

/** How many trades wait for the viewer: to accept, to decide as commissioner, or to vote on. */
function useTradesWaiting(leagueId: number): number {
  const trades = useQuery({
    queryKey: ["league", leagueId, "trades"],
    queryFn: () => api.trades(leagueId),
    retry: false,
  });
  return (
    trades.data?.trades.filter(
      (trade) => trade.can.accept || trade.can.decide || (trade.can.veto && !trade.vetoes?.mine),
    ).length ?? 0
  );
}

/** How many claims the viewer has waiting. Not asked of a league without waivers. */
function useClaimsWaiting(leagueId: number, enabled: boolean): number {
  const waivers = useQuery({
    queryKey: ["league", leagueId, "waivers"],
    queryFn: () => api.waivers(leagueId),
    enabled,
    retry: false,
  });
  return waivers.data?.claims.length ?? 0;
}

const counted = (name: string, count: number) => (count > 0 ? `${name} (${count})` : name);

/**
 * The tabs of one league. Nothing for a league that could not be loaded:
 * the page under it says why.
 */
export function LeagueTabs({ leagueId }: { leagueId: number }) {
  const slot = useContext(TabsSlot);
  const me = useMe().data;
  const league = useLeague(leagueId);
  const { pathname } = useLocation();
  const hasWaivers = league.data !== undefined && league.data.waivers !== "none";
  const trades = useTradesWaiting(leagueId);
  const claims = useClaimsWaiting(leagueId, hasWaivers);
  const row = useRef<HTMLElement>(null);

  // On a phone the row is wider than the screen; the section being read is brought into it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: again whenever the page or the tabs change
  useEffect(() => {
    row.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [pathname, league.data]);

  if (league.error || !slot) return null;
  const base = `/leagues/${leagueId}`;
  const under = (...paths: string[]) =>
    paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));

  const tabs: { name: string; to: string; current: boolean }[] = [];
  if (league.data) {
    const { draftStatus, commissionerId, endedAt, teams } = league.data;
    const mine = teams.find((team) => team.owner.id === me?.id);
    const lineup = mine ? `${base}/teams/${mine.id}/lineup` : null;
    tabs.push({
      name: "League",
      to: base,
      current: pathname === base || under(`${base}/settings`),
    });
    if (lineup) tabs.push({ name: "Lineup", to: lineup, current: pathname === lineup });
    tabs.push(
      { name: "Players", to: `${base}/players`, current: under(`${base}/players`) },
      { name: "Feed", to: `${base}/feed`, current: under(`${base}/feed`) },
      {
        name: "Schedule",
        to: `${base}/schedule`,
        current: under(`${base}/schedule`, `${base}/matchups`),
      },
      { name: counted("Trades", trades), to: `${base}/trades`, current: under(`${base}/trades`) },
    );
    if (hasWaivers) {
      tabs.push({
        name: counted("Waivers", claims),
        to: `${base}/waivers`,
        current: under(`${base}/waivers`),
      });
    }
    if (draftStatus !== null || (commissionerId === me?.id && endedAt === null)) {
      tabs.push({
        name: draftStatus === "done" ? "Draft results" : "Draft",
        to: `${base}/draft`,
        current: under(`${base}/draft`),
      });
    }
  }

  return createPortal(
    // Empty while the league loads, so the page under it does not jump when the tabs arrive.
    <nav className="tabs" aria-label="This league" ref={row}>
      {tabs.map((tab) => (
        <Link key={tab.to} to={tab.to} aria-current={tab.current ? "page" : undefined}>
          {tab.name}
        </Link>
      ))}
    </nav>,
    slot,
  );
}
