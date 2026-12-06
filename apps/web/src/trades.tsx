// How trades and draft picks are worded, wherever they appear.
import type { TradePick, TradeReview } from "./api.ts";
import { seasonName } from "./seasons.ts";

/** "2027-28 round 1 pick", with whose it was when that is not who has it. */
export function pickLabel(pick: TradePick, holderId: number): string {
  const whose = pick.originalTeam.id === holderId ? "" : ` (${pick.originalTeam.name}'s)`;
  return `${seasonName(pick.season)} round ${pick.round} pick${whose}`;
}

export const REVIEW_OPTIONS: Record<TradeReview, string> = {
  none: "Nobody: a trade happens when both teams agree",
  commissioner: "The commissioner approves each trade",
  league: "The league can vote a trade down",
};

/** What happens to a trade two teams have agreed on, as one sentence. */
export function reviewRule(review: TradeReview, hours: number): string {
  if (review === "commissioner") {
    return "Once both teams agree, a trade waits for the commissioner to approve it.";
  }
  if (review === "league") {
    const time = hours % 24 === 0 ? plural(hours / 24, "day") : plural(hours, "hour");
    return `Once both teams agree, a trade waits ${time} and goes through unless enough of the other teams vote against it.`;
  }
  return "A trade goes through as soon as both teams agree.";
}

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
