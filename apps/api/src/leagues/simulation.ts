// Playing the rest of a week out, to see how it is likely to end. No database
// here.
//
// A team's week ends with one game in each lineup slot, and what that adds up
// to depends on games not yet played and on choices not yet made: after each
// game the manager either locks it or lets it go and waits for the player's
// next one. Nothing short of playing it through says what that is worth, so
// the week is played many times over. Each time, every game to come is drawn
// from what the player's recent games were worth, and the team is managed the
// way a careful manager would (`decide` below).
//
// Two things make a team worth more than its best players' average night,
// and both come out of playing it through rather than being put in by hand:
// a player with three games left can turn two of them down, and a bench
// player's good night can take a slot from a starter's bad one.
import type { LineupSlot, LineupSlots, Position } from "../contract.ts";
import { SLOT_ORDER, slotFits } from "./positions.ts";

/** A game one of the team's players still has to play this week. */
export interface GameToCome {
  /** Its tip-off, in milliseconds. */
  at: number;
  /** How likely he is to play in it, from 0 to 1. */
  plays: number;
  /**
   * What it may be worth, when more is known about it than his history says:
   * a game in progress, which starts from what he has done in it so far.
   * Drawn from in place of `history`.
   */
  outcomes?: readonly number[];
}

export interface SimPlayer {
  positions: readonly Position[];
  /** What his recent games were worth. A game to come is drawn from these. */
  history: readonly number[];
  /**
   * What his latest game is worth, when it is over and could still be locked.
   * Null when there is none, or he has played or tipped off again since.
   */
  waiting: number | null;
  /** In order of tip-off. A game being played right now is still to come. */
  games: readonly GameToCome[];
}

/** One team's week as it stands. Players already locked are not in `players`. */
export interface SimTeam {
  /** The slots still empty. */
  open: LineupSlots;
  /** The points already locked. */
  locked: number;
  players: readonly SimPlayer[];
}

/** A game's result is taken to be known this long after its tip-off. */
const KNOWN_AFTER = 3 * 60 * 60 * 1000;

const BIT: Record<Position, number> = { G: 1, F: 2, C: 4 };
const SLOT_INDEX: Record<LineupSlot, number> = { G: 0, F: 1, C: 2, UTIL: 3 };

/**
 * A stream of numbers from 0 up to 1 that is the same every time for the
 * same seed (mulberry32), so that a forecast does not flicker between two
 * requests that ask the same thing.
 */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * What a player is worth to a manager who holds nothing of his and has his
 * games from `index` on still to come, for every `index`: he takes a game
 * that beats what waiting is worth, and the last one whatever it is, unless
 * it is worth nothing. One entry more than there are games; the last is 0.
 */
export function worthOfWaiting(player: Pick<SimPlayer, "history" | "games">): Float64Array {
  const { history, games } = player;
  const worth = new Float64Array(games.length + 1);
  for (let index = games.length - 1; index >= 0; index--) {
    const game = games[index] as GameToCome;
    const later = worth[index + 1] as number;
    const draws = game.outcomes ?? history;
    if (draws.length === 0) {
      worth[index] = later;
      continue;
    }
    let taken = 0;
    for (const points of draws) taken += Math.max(points, later);
    worth[index] = game.plays * (taken / draws.length) + (1 - game.plays) * later;
  }
  return worth;
}

/**
 * The most a set of players can add up to in the open slots, one each, given
 * what each is worth: the best first, each taken if there is still a slot
 * for him next to those already in (which is the best there is, as in
 * `fillOpenSlots`). `room` has the slots open as [G, F, C, UTIL].
 *
 * Whether there is still a slot is Hall's condition counted over the eight
 * sets of positions: the players who fit nowhere outside a set must not
 * outnumber its slots and the utility ones. `order` and `taken` are scratch.
 */
function best(
  worth: Float64Array,
  masks: Uint8Array,
  order: Int32Array,
  taken: Int32Array,
  room: Int32Array,
): number {
  const count = order.length;
  // The order barely changes from one call to the next, which is what an
  // insertion sort is quick at.
  for (let i = 1; i < count; i++) {
    const moved = order[i] as number;
    const value = worth[moved] as number;
    let j = i - 1;
    while (j >= 0 && (worth[order[j] as number] as number) < value) {
      order[j + 1] = order[j] as number;
      j--;
    }
    order[j + 1] = moved;
  }
  const [g, f, c, util] = room as unknown as [number, number, number, number];
  let left = g + f + c + util;
  if (left === 0) return 0;
  taken.fill(0);
  let total = 0;
  for (let k = 0; k < count; k++) {
    const player = order[k] as number;
    const value = worth[player] as number;
    if (value <= 0) break;
    const mask = masks[player] as number;
    let fits = true;
    for (let set = mask; set < 8; set++) {
      if ((mask & ~set) !== 0) continue;
      const slots = (set & 1 ? g : 0) + (set & 2 ? f : 0) + (set & 4 ? c : 0) + util;
      if ((taken[set] as number) >= slots) {
        fits = false;
        break;
      }
    }
    if (!fits) continue;
    for (let set = mask; set < 8; set++) {
      if ((mask & ~set) === 0) taken[set] = (taken[set] as number) + 1;
    }
    total += value;
    if (--left === 0) break;
  }
  return total;
}

/**
 * Plays the rest of the team's week `runs` times and gives its final score
 * each time.
 *
 * The manager in here decides on a finished game at the last moment the
 * rules allow, the tip-off of the player's next one, knowing every result
 * that is in by then. He locks it when the lineup he can expect with it is
 * at least the one he can expect without: the game's points plus the best
 * the others can do in the slots left, against the best everyone can do
 * with this player waiting for a later game. What a player still waiting is
 * worth is `worthOfWaiting`, as if he had a slot to himself. That is a
 * shortcut and not the best possible play, which nobody can work out; it
 * leaves a little on the table, and the same little for every team.
 *
 * Players are taken to be independent of each other, and a roster to stay
 * as it is for the rest of the week.
 */
export function playOut(team: SimTeam, runs: number, random: () => number): Float64Array {
  const players = team.players;
  const count = players.length;
  const masks = Uint8Array.from(players, (player) =>
    player.positions.reduce((mask, position) => mask | BIT[position], 0),
  );
  const waiting = players.map(worthOfWaiting);
  const slotsOf = players.map((player) =>
    SLOT_ORDER.filter((slot) => slotFits(slot, player.positions)).map((slot) => SLOT_INDEX[slot]),
  );

  // What happens in what order is the same every time; only the results differ.
  const events: { at: number; known: boolean; player: number; game: number }[] = [];
  players.forEach((player, index) => {
    player.games.forEach((game, number) => {
      events.push({ at: game.at, known: false, player: index, game: number });
      events.push({ at: game.at + KNOWN_AFTER, known: true, player: index, game: number });
    });
  });
  // A result that comes in at the moment of a decision is known to it.
  events.sort((a, b) => a.at - b.at || Number(b.known) - Number(a.known));

  const finals = new Float64Array(runs);
  const worth = new Float64Array(count);
  const held = new Float64Array(count);
  const locked = new Uint8Array(count);
  const order = Int32Array.from(players, (_, index) => index);
  const taken = new Int32Array(8);
  const room = new Int32Array(4);

  for (let run = 0; run < runs; run++) {
    let total = team.locked;
    SLOT_ORDER.forEach((slot) => {
      room[SLOT_INDEX[slot]] = team.open[slot];
    });
    for (let index = 0; index < count; index++) {
      const points = (players[index] as SimPlayer).waiting;
      locked[index] = 0;
      held[index] = points ?? Number.NaN;
      worth[index] = Math.max(points ?? 0, (waiting[index] as Float64Array)[0] as number);
    }

    for (const event of events) {
      const index = event.player;
      if (locked[index]) continue;
      const player = players[index] as SimPlayer;
      const later = waiting[index] as Float64Array;

      if (event.known) {
        // The game is over: it is worth a draw from his history, if he played.
        const game = player.games[event.game] as GameToCome;
        const draws = game.outcomes ?? player.history;
        const played = draws.length > 0 && random() < game.plays;
        const points = played ? (draws[Math.floor(random() * draws.length)] as number) : Number.NaN;
        held[index] = points;
        const next = later[event.game + 1] as number;
        worth[index] = played ? Math.max(points, next) : next;
        continue;
      }

      // His next game is about to tip off: lock the one he holds, or let it go.
      const points = held[index] as number;
      if (Number.isNaN(points)) continue;
      const next = later[event.game] as number;
      held[index] = Number.NaN;
      worth[index] = next;
      // Worth less than waiting even with a slot to himself.
      if (points <= 0 || points < next) continue;
      const without = best(worth, masks, order, taken, room);
      worth[index] = 0;
      let lockedInto = -1;
      let withIt = Number.NEGATIVE_INFINITY;
      for (const slot of slotsOf[index] as number[]) {
        if ((room[slot] as number) === 0) continue;
        room[slot] = (room[slot] as number) - 1;
        const sum = points + best(worth, masks, order, taken, room);
        room[slot] = (room[slot] as number) + 1;
        if (sum > withIt) {
          withIt = sum;
          lockedInto = slot;
        }
      }
      if (lockedInto >= 0 && withIt >= without) {
        locked[index] = 1;
        room[lockedInto] = (room[lockedInto] as number) - 1;
        total += points;
      } else {
        worth[index] = next;
      }
    }

    // The week closes: the slots still empty take the best of the last games.
    for (let index = 0; index < count; index++) {
      const points = held[index] as number;
      worth[index] = locked[index] || Number.isNaN(points) ? 0 : points;
    }
    finals[run] = total + best(worth, masks, order, taken, room);
  }
  return finals;
}

/**
 * How likely the first team's score is to be the higher one, from 0 to 1,
 * with level scores counted half to each. Every score of the one is set
 * against every score of the other, which is fair because neither team's
 * week depends on the other's.
 */
export function chanceToBeat(mine: Float64Array, theirs: Float64Array): number {
  if (mine.length === 0 || theirs.length === 0) return 0.5;
  const sorted = Float64Array.from(theirs).sort();
  let wins = 0;
  for (const score of mine) {
    // How many of theirs are lower, and how many no higher.
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((sorted[mid] as number) < score) low = mid + 1;
      else high = mid;
    }
    const below = low;
    high = sorted.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((sorted[mid] as number) <= score) low = mid + 1;
      else high = mid;
    }
    wins += below + (low - below) / 2;
  }
  return wins / (mine.length * sorted.length);
}

export const meanOf = (scores: Float64Array) =>
  scores.length === 0 ? 0 : scores.reduce((sum, score) => sum + score, 0) / scores.length;
