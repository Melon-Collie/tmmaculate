import type { StatLine } from "@tmmaculate/scoring";

/**
 * A source of NBA data. Each provider (ESPN, balldontlie, ...) implements this
 * and nothing else in the app talks to a provider directly.
 *
 * Every `ref` is the provider's own identifier, meaningful only together with
 * the provider's `id`. Refs never leave the ingestion layer: the rest of the
 * app and the public API use tmmaculate's own ids.
 *
 * Methods reject with a `ProviderError`. They never retry; callers decide
 * whether and when to try again.
 */
export interface StatsProvider {
  readonly id: string;

  getTeams(): Promise<ProviderTeam[]>;

  /** The season that `day` (`YYYY-MM-DD`) falls in, or the latest one if between seasons. */
  getSeason(day: string): Promise<ProviderSeason>;

  /** Players currently on a team. */
  getRoster(teamRef: string): Promise<ProviderPlayer[]>;

  /**
   * Games on one league game day, as `YYYY-MM-DD` in US Eastern time (a 10pm
   * Pacific tip-off belongs to that same day, not the next one). Games whose
   * teams are not decided yet are left out, and so are All-Star games.
   */
  getGames(day: string): Promise<ProviderGame[]>;

  /**
   * Every player's stat line for one game. Works for scheduled games (no
   * players yet), games in progress and finished games.
   */
  getBoxScore(gameRef: string): Promise<ProviderBoxScore>;

  /** League-wide injury list. Optional: not every provider has one. */
  getInjuries?(): Promise<ProviderInjury[]>;
}

export interface ProviderTeam {
  ref: string;
  /** "BOS" */
  abbreviation: string;
  /** "Boston" */
  location: string;
  /** "Celtics" */
  name: string;
}

export interface ProviderPlayer {
  ref: string;
  fullName: string;
  teamRef: string;
  /** The provider's own position label, e.g. "G" or "PF". Not normalized. */
  position: string | null;
  jersey: string | null;
  /** `YYYY-MM-DD`. Used to tell apart players who share a name. */
  birthDate: string | null;
  /**
   * The NBA draft he was picked in and his place in it, counted from the
   * first pick. Null for a player nobody drafted, and from a provider that
   * does not say: what is already known about him is kept then.
   */
  draft: { year: number; pick: number } | null;
}

export interface ProviderSeason {
  /** The year the season ends in: 2027 for 2026-27. */
  year: number;
  /** First and last day that can have a game, preseason and playoffs included. */
  startDay: string;
  endDay: string;
}

/**
 * Which part of the season a game belongs to. The cup final is separate
 * because it is the one cup game that does not count as a regular season game.
 */
export type GameStage = "preseason" | "regular" | "cup_final" | "play_in" | "playoffs";

export type GameStatus = "scheduled" | "live" | "final" | "postponed" | "cancelled";

export interface ProviderGame {
  ref: string;
  /** The year the season ends in: 2027 for 2026-27. */
  season: number;
  stage: GameStage;
  /** Scheduled tip-off, ISO 8601 in UTC. */
  startsAt: string;
  status: GameStatus;
  homeTeamRef: string;
  awayTeamRef: string;
  /** Null until the game has started. */
  homeScore: number | null;
  awayScore: number | null;
  /** Current period while live (5 and up are overtimes); null otherwise. */
  period: number | null;
  /** Time left in the period as the provider displays it, e.g. "7:42". */
  clock: string | null;
}

export interface ProviderBoxScore {
  gameRef: string;
  status: GameStatus;
  players: ProviderPlayerLine[];
}

export interface ProviderPlayerLine {
  playerRef: string;
  playerName: string;
  teamRef: string;
  starter: boolean;
  /** True when the provider lists the player but they did not enter the game. */
  didNotPlay: boolean;
  /** Whole minutes played; null when the provider does not say. */
  minutes: number | null;
  /** Empty when the player has not played. */
  stats: StatLine;
}

export type InjuryStatus =
  | "out"
  | "doubtful"
  | "questionable"
  | "probable"
  | "day_to_day"
  | "suspended"
  | "other";

export interface ProviderInjury {
  /** Null when the provider does not identify the player beyond their name. */
  playerRef: string | null;
  playerName: string;
  teamRef: string;
  status: InjuryStatus;
  /** The provider's own wording for the status, e.g. "Day-To-Day". */
  rawStatus: string;
  comment: string | null;
  /** ISO 8601 in UTC. */
  updatedAt: string | null;
  /** `YYYY-MM-DD`, when the provider gives an estimate. */
  expectedReturn: string | null;
}

export type ProviderErrorKind =
  /** The provider refused us (401, 403, 429, or a block page). Back off for a long time. */
  | "blocked"
  /** Network failure, timeout or a 5xx. Worth retrying after a short wait. */
  | "unavailable"
  /** The thing asked for does not exist. */
  | "not_found"
  /** The response did not have the shape we expect; the provider probably changed it. */
  | "invalid_response";

export class ProviderError extends Error {
  override readonly name = "ProviderError";

  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}
