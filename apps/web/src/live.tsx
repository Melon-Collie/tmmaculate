// Live updates. While a league's page is on screen it holds a stream open on
// which the server says that something changed, and whatever the page shows
// is loaded again. The stream says where to look and never what happened,
// so there is nothing here to keep in step with the pages.
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import { Outlet, useParams } from "react-router";
import { api, type LiveEvent } from "./api.ts";
import { CommissionerBar } from "./commissioner.tsx";
import { LeagueTabs } from "./tabs.tsx";

/**
 * The server says something at least every 20 seconds. A stream that has
 * said nothing for this long is taken to be stuck and is opened again.
 */
const QUIET_MS = 50_000;

/** How long to wait before trying again after the server refused a stream or was not there. */
const RETRY_MS = [5_000, 15_000, 60_000];

/**
 * What a window hears when the page may have come back from being put away,
 * besides `visibilitychange`, which not every phone sends every time.
 */
const WAKING = ["pageshow", "focus", "online"] as const;

/** The feed's queries: the third part of their keys. */
const FEED_KEYS: readonly unknown[] = ["feed", "feed-item"];

const LiveContext = createContext(false);

/**
 * Whether changes to the league are being pushed to this page right now. A
 * page that cannot do without them asks the server itself while this is false.
 */
export const useIsLive = () => useContext(LiveContext);

function useLeagueLive(leagueId: number): boolean {
  const queryClient = useQueryClient();
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (!Number.isInteger(leagueId) || leagueId <= 0) return;
    let close: (() => void) | null = null;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    // Set when a stream was lost: whatever was said meanwhile was not heard,
    // so everything is loaded again once the next one is open.
    let behind = false;
    /** When the stream last said anything, by the clock: a timer sleeps with the page. */
    let heardAt = 0;

    const ofLeague = (key: readonly unknown[]) => key[0] === "league" && key[1] === leagueId;
    const load = (which: (key: readonly unknown[]) => boolean) =>
      queryClient.invalidateQueries({ predicate: (query) => which(query.queryKey) });
    const changed = (what: LiveEvent) => {
      if (what === "league") load(ofLeague);
      else if (what === "feed") load((key) => ofLeague(key) && FEED_KEYS.includes(key[2]));
      // Nothing in the feed is scored live.
      else load((key) => ofLeague(key) && !FEED_KEYS.includes(key[2]));
    };

    const shut = () => {
      close?.();
      close = null;
      clearTimeout(quiet);
      clearTimeout(retry);
      setLive(false);
    };
    // Whatever was said while no stream was open was not heard.
    const lose = () => {
      shut();
      behind = true;
    };
    const heard = () => {
      heardAt = Date.now();
      clearTimeout(quiet);
      quiet = setTimeout(() => {
        lose();
        start();
      }, QUIET_MS);
    };
    function start() {
      // A page nobody is looking at holds no stream. Browsers allow only a
      // few connections to one server, and a phone in a pocket needs none.
      if (close || document.visibilityState === "hidden") return;
      close = api.watchLeague(leagueId, {
        onHeard: heard,
        onReady() {
          failures = 0;
          setLive(true);
          if (behind) load(ofLeague);
          behind = false;
        },
        onChange: changed,
        onDown(gone) {
          setLive(false);
          behind = true;
          if (!gone) return;
          shut();
          const wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)];
          failures++;
          retry = setTimeout(start, wait);
        },
      });
      if (close) heard();
    }
    // The page was put away or brought back, or may have been. A phone that
    // puts a page to sleep stops its timers and drops its connections, and
    // does not always say so: the stream can look open and be dead, with the
    // timer that would notice asleep as well. So coming back asks the clock
    // how long the stream has been quiet. The query client loads what is on
    // screen again when the page is shown, but it does that before the new
    // stream is open, so everything is loaded once more when it is.
    const woke = () => {
      if (document.visibilityState === "hidden") return lose();
      if (close && Date.now() - heardAt > QUIET_MS) lose();
      start();
    };

    start();
    document.addEventListener("visibilitychange", woke);
    for (const event of WAKING) window.addEventListener(event, woke);
    return () => {
      document.removeEventListener("visibilitychange", woke);
      for (const event of WAKING) window.removeEventListener(event, woke);
      shut();
    };
  }, [leagueId, queryClient]);

  return live;
}

/** Around every page of one league: its tabs, and keeping what the pages show up to date. */
export function LeagueLive() {
  const leagueId = Number(useParams().leagueId);
  const live = useLeagueLive(leagueId);
  return (
    <LiveContext value={live}>
      <LeagueTabs leagueId={leagueId} />
      <CommissionerBar leagueId={leagueId} />
      <Outlet />
    </LiveContext>
  );
}
