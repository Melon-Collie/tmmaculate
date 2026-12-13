// Drizzle table definitions. After changing this file, run `pnpm db:generate`
// and commit the SQL it writes to ../../drizzle.
//
// Column names are written in camelCase here and stored in snake_case (see the
// `casing` option in client.ts and drizzle.config.ts).
import type { ScoringRules, StatLine } from "@tmmaculate/scoring";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { LineupSlots } from "../contract.ts";

const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();

export const teams = pgTable("teams", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  /** Standard tricode, e.g. "GSW". */
  abbreviation: text().notNull(),
  /** "Golden State" */
  location: text().notNull(),
  /** "Warriors". Unique, and how teams are matched across providers. */
  name: text().notNull().unique(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const players = pgTable(
  "players",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    fullName: text().notNull(),
    /** Current team; null for a free agent. */
    teamId: integer().references(() => teams.id),
    /** The provider's position label ("G", "PF", "F-C"), as it gave it. */
    position: text(),
    /**
     * Our own label for him where the provider's is wrong, from the list in
     * `ingest/positionlist.ts`. Read positions through `leagues/eligibility.ts`.
     */
    correctedPosition: text(),
    jersey: text(),
    birthDate: date(),
    /**
     * The NBA draft he was picked in, by its year, and his place in it counted
     * from the first pick. Both null for a player nobody drafted, and where
     * the data source does not say. A rookie is ranked by these (`project`).
     */
    draftYear: integer(),
    draftPick: integer(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.teamId)],
);

export const gameStatus = pgEnum("game_status", [
  "scheduled",
  "live",
  "final",
  "postponed",
  "cancelled",
]);

/** The cup final is apart from "regular" because it does not count as a regular season game. */
export const gameStage = pgEnum("game_stage", [
  "preseason",
  "regular",
  "cup_final",
  "play_in",
  "playoffs",
]);

export const games = pgTable(
  "games",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    /** The year the season ends in: 2027 for 2026-27. */
    season: integer().notNull(),
    stage: gameStage().notNull(),
    /** The league game day in US Eastern time, which is what a "day" of fantasy scoring means. */
    gameDay: date().notNull(),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    status: gameStatus().notNull(),
    homeTeamId: integer()
      .notNull()
      .references(() => teams.id),
    awayTeamId: integer()
      .notNull()
      .references(() => teams.id),
    homeScore: integer(),
    awayScore: integer(),
    period: integer(),
    clock: text(),
    /** When this game's box score was last fetched successfully, changed or not. */
    boxScoreSyncedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.gameDay), index().on(t.season, t.stage)],
);

// Provider ids never appear on the tables above. Each provider's id for a
// team, player or game is mapped to ours here, so adding or switching a
// provider means adding rows, not rewriting ids.

export const teamExternalIds = pgTable(
  "team_external_ids",
  {
    provider: text().notNull(),
    externalId: text().notNull(),
    teamId: integer()
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.externalId] }),
    unique("team_external_ids_provider_team_unique").on(t.provider, t.teamId),
  ],
);

export const playerExternalIds = pgTable(
  "player_external_ids",
  {
    provider: text().notNull(),
    externalId: text().notNull(),
    playerId: integer()
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.externalId] }),
    unique("player_external_ids_provider_player_unique").on(t.provider, t.playerId),
  ],
);

export const gameExternalIds = pgTable(
  "game_external_ids",
  {
    provider: text().notNull(),
    externalId: text().notNull(),
    gameId: integer()
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.externalId] }),
    unique("game_external_ids_provider_game_unique").on(t.provider, t.gameId),
  ],
);

/** One player's line in one game: the current truth, overwritten as it changes. */
export const playerGameStats = pgTable(
  "player_game_stats",
  {
    gameId: integer()
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    playerId: integer()
      .notNull()
      .references(() => players.id),
    /** The team the player played for in this game, which may not be their current team. */
    teamId: integer()
      .notNull()
      .references(() => teams.id),
    starter: boolean().notNull(),
    didNotPlay: boolean().notNull(),
    minutes: integer(),
    stats: jsonb().$type<StatLine>().notNull(),
    /** Whether this line was last written from a finished game's box score. */
    isFinal: boolean().notNull(),
    sourceProvider: text().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.playerId] }), index().on(t.playerId)],
);

/** What a stat line looked like, for the correction log. */
export interface StatLineSnapshot {
  teamId: number;
  starter: boolean;
  didNotPlay: boolean;
  minutes: number | null;
  stats: StatLine;
}

/**
 * Append-only log of changes to a stat line after its game was final. Changes
 * while a game is live are ordinary updates and are not logged.
 */
export const statCorrections = pgTable(
  "stat_corrections",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    gameId: integer()
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    playerId: integer()
      .notNull()
      .references(() => players.id),
    previous: jsonb().$type<StatLineSnapshot>().notNull(),
    current: jsonb().$type<StatLineSnapshot>().notNull(),
    sourceProvider: text().notNull(),
    recordedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.gameId), index().on(t.playerId)],
);

export const injuryStatus = pgEnum("injury_status", [
  "out",
  "doubtful",
  "questionable",
  "probable",
  "day_to_day",
  "suspended",
  "other",
]);

/**
 * Who is on the injury report right now: one row per listed player, removed
 * when the provider stops listing them. No history is kept.
 */
export const playerInjuries = pgTable("player_injuries", {
  playerId: integer()
    .primaryKey()
    .references(() => players.id, { onDelete: "cascade" }),
  status: injuryStatus().notNull(),
  /** The provider's own wording, e.g. "Day-To-Day". */
  rawStatus: text().notNull(),
  comment: text(),
  /** The provider's estimate, when it gives one. */
  expectedReturn: date(),
  /** When the provider last changed its report on this player. */
  reportedAt: timestamp({ withTimezone: true }),
  sourceProvider: text().notNull(),
  updatedAt: updatedAt(),
});

/**
 * How much of a season's full schedule has been loaded from a provider, so
 * the load can run a few days at a time and survive restarts.
 */
export const seasonSchedules = pgTable(
  "season_schedules",
  {
    provider: text().notNull(),
    /** The year the season ends in. */
    season: integer().notNull(),
    /** Every day up to and including this one has been loaded. */
    loadedThrough: date().notNull(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.season] })],
);

/** When each scheduled job last succeeded, so a restart does not rerun them all. */
export const jobRuns = pgTable("job_runs", {
  name: text().primaryKey(),
  lastSuccessAt: timestamp({ withTimezone: true }).notNull(),
});

// Accounts. These four tables are read and written by Better Auth (see
// ../auth.ts) and their columns are the ones it requires; add to them only
// through its `additionalFields` option. Ids are random strings it generates.

export const users = pgTable("users", {
  id: text().primaryKey(),
  /** Display name, shown to other people in the user's leagues. */
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const tokenAccess = pgEnum("token_access", ["read", "write"]);

/**
 * A person's API tokens: how their scripts sign in as them. The token itself
 * is shown once, when it is made, and never kept.
 */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** What its owner calls it. */
    name: text().notNull(),
    /** The SHA-256 of the token, in hex. */
    hash: text().notNull().unique(),
    /** The token's last four characters, to tell one from another. */
    ending: text().notNull(),
    /** "read" makes no changes; "write" does whatever its owner can. */
    access: tokenAccess().notNull(),
    /**
     * The one league it is good for, in every season of it, or null for a
     * token that is its owner everywhere. Any season's row may stand here.
     */
    leagueId: integer().references((): AnyPgColumn => leagues.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    /** Written every few minutes at most, not with every request. */
    lastUsedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.userId)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    token: text().notNull().unique(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ipAddress: text(),
    userAgent: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId)],
);

/** One way of signing in to a user. For email and password, it holds the password hash. */
export const accounts = pgTable(
  "accounts",
  {
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: text().notNull(),
    providerId: text().notNull(),
    password: text(),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId)],
);

export const verifications = pgTable(
  "verifications",
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.identifier)],
);

/** Secrets this instance generated for itself, so that self-hosting needs no setup. */
export const instanceSecrets = pgTable("instance_secrets", {
  name: text().primaryKey(),
  value: text().notNull(),
  createdAt: createdAt(),
});

export const sport = pgEnum("sport", ["nba"]);

/**
 * Who has to let an accepted trade through: nobody, the commissioner, or the
 * rest of the league, which can vote it down.
 */
export const tradeReview = pgEnum("trade_review", ["none", "commissioner", "league"]);
export const tiebreaker = pgEnum("tiebreaker", ["points", "head_to_head"]);

/**
 * How players nobody has are shared out when more than one team wants them:
 * not at all (first come, first served), by a priority order that the winner
 * goes to the back of, or by blind bids out of a season's budget.
 */
export const waiverType = pgEnum("waiver_type", ["none", "rolling", "faab"]);

/**
 * How a player who is not on waivers is picked up: at once by whoever gets
 * there first, or by a claim like everyone else.
 */
export const freeAgentRule = pgEnum("free_agent_rule", ["open", "claims"]);

export const leagues = pgTable("leagues", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  name: text().notNull(),
  sport: sport().notNull(),
  /** How many teams the league has room for. */
  maxTeams: integer().notNull(),
  /** The most players one team can hold. */
  rosterSize: integer().notNull().default(13),
  /** How many players of each kind count toward a team's score each week. */
  lineupSlots: jsonb().$type<LineupSlots>().notNull().default({ G: 2, F: 2, C: 1, UTIL: 2 }),
  scoringRules: jsonb().$type<ScoringRules>().notNull(),
  commissionerId: text()
    .notNull()
    .references(() => users.id),
  /** Anyone who has this can join while there is room. Changing it turns old links off. */
  inviteCode: text().notNull().unique(),
  /** The NBA season the league plays, by the year it ends in: 2027 is 2026-27. */
  season: integer().notNull(),
  /**
   * The league this one continues: the same league, a season earlier. Each
   * season is a league of its own, with its own teams, schedule and draft.
   */
  previousLeagueId: integer()
    .unique()
    .references((): AnyPgColumn => leagues.id, { onDelete: "set null" }),
  /**
   * When the next season was started from this league. From then on it is
   * history: nothing in it changes and its weeks no longer close.
   */
  endedAt: timestamp({ withTimezone: true }),
  /** How many players a team may keep going into a draft. 0 for a fresh draft every time. */
  keepers: integer().notNull().default(0),
  /** What separates teams with the same record in the standings, before points. */
  tiebreaker: tiebreaker().notNull().default("points"),
  tradeReview: tradeReview().notNull().default("none"),
  /** How long the league has to vote an accepted trade down, when it reviews them. */
  tradeReviewHours: integer().notNull().default(24),
  /**
   * The last day, US Eastern, on which a trade can be offered or accepted.
   * Null for no deadline. It belongs to this season: the next starts without.
   */
  tradeDeadline: date(),
  waivers: waiverType().notNull().default("none"),
  freeAgents: freeAgentRule().notNull().default("open"),
  /** How long a dropped player, and everyone left over by a draft, stays on waivers. */
  waiverDays: integer().notNull().default(2),
  /** The hour of the day, US Eastern, at which claims are settled. */
  waiverHour: integer().notNull().default(8),
  /** What each team has to bid with over a season, when waivers go by bids. */
  faabBudget: integer().notNull().default(100),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A user's team in a league. ("teams" are the NBA's.) */
export const fantasyTeams = pgTable(
  "fantasy_teams",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    ownerId: text()
      .notNull()
      .references(() => users.id),
    name: text().notNull(),
    /** The same team in the league's season before, if it was in it. */
    previousTeamId: integer().references((): AnyPgColumn => fantasyTeams.id, {
      onDelete: "set null",
    }),
    /**
     * The team's place in the waiver order: lower is served first, and the
     * team id decides between equals. Not always 1, 2, 3.
     */
    waiverPriority: integer().notNull().default(0),
    /** How much of the league's bidding budget the team has spent this season. */
    faabSpent: integer().notNull().default(0),
    /**
     * Set while the commissioner is handing the team to someone new: whoever
     * opens the link with this code, and has no team in the league, takes it.
     */
    handoverCode: text().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("fantasy_teams_league_owner_unique").on(t.leagueId, t.ownerId),
    // Lets a roster row point at a team and its league together, so a player
    // can never sit on a team under another league's id.
    unique("fantasy_teams_id_league_unique").on(t.id, t.leagueId),
    uniqueIndex("fantasy_teams_league_name_unique").on(t.leagueId, sql`lower(${t.name})`),
    index().on(t.ownerId),
  ],
);

/**
 * Which fantasy team has which NBA player. A player is on at most one team
 * per league, which the primary key enforces whatever the code above it does.
 * A team that leaves the league takes its rows with it, freeing its players.
 */
export const rosterPlayers = pgTable(
  "roster_players",
  {
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    teamId: integer().notNull(),
    playerId: integer()
      .notNull()
      .references(() => players.id),
    acquiredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /**
     * Before a draft: the team wants to keep him through it. After it starts:
     * he was kept. Moving to another team clears it.
     */
    keeper: boolean().notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.leagueId, t.playerId] }),
    foreignKey({
      name: "roster_players_team_fk",
      columns: [t.teamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
    index().on(t.teamId),
  ],
);

/**
 * The positions a league's commissioner has given a player in place of the
 * data source's. No row means the league goes by the source.
 */
export const leaguePlayerPositions = pgTable(
  "league_player_positions",
  {
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    playerId: integer()
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    /** Written the way a data source writes one: "C", or "F-C" for two. */
    label: text().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.leagueId, t.playerId] })],
);

export const rosterMoveKind = pgEnum("roster_move_kind", ["add", "drop", "trade", "claim"]);

/**
 * Append-only history of adds and drops in a league, for everyone in it to
 * see. It outlives the team: the team's name is kept as it was at the time.
 */
export const rosterMoves = pgTable(
  "roster_moves",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    teamId: integer().references(() => fantasyTeams.id, { onDelete: "set null" }),
    teamName: text().notNull(),
    /** For a trade: the team the player came from, as it was called then. */
    fromTeamName: text(),
    playerId: integer()
      .notNull()
      .references(() => players.id),
    kind: rosterMoveKind().notNull(),
    /** For a claim won with a bid: what it cost. */
    bid: integer(),
    /**
     * The feed item that tells of this move. A claim and the drop that made
     * room for it share one. A move that is part of a trade has none: the
     * trade's own item covers it.
     */
    feedItemId: integer().references((): AnyPgColumn => feedItems.id, { onDelete: "set null" }),
    /** Who made the move: the team's owner, or the commissioner on their behalf. */
    actorId: text()
      .notNull()
      .references(() => users.id),
    byCommissioner: boolean().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.leagueId, t.id), index().on(t.feedItemId)],
);

export const lineupSlot = pgEnum("lineup_slot", ["G", "F", "C", "UTIL"]);

/**
 * One game that counts toward a team's score for a week: a player, the game
 * and the lineup slot it fills. A manager locks it in after the game, or the
 * week's close fills an empty slot (`auto`). Rows are never changed.
 */
export const lineupLocks = pgTable(
  "lineup_locks",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    teamId: integer().notNull(),
    /** The Monday the fantasy week starts on. */
    week: date().notNull(),
    slot: lineupSlot().notNull(),
    playerId: integer()
      .notNull()
      .references(() => players.id),
    gameId: integer()
      .notNull()
      .references(() => games.id),
    /** Filled in when the week closed, not chosen by anyone. */
    auto: boolean().notNull().default(false),
    /**
     * What the game was worth when the week closed, in hundredths of a
     * fantasy point. Null while the week is open; from then on it is the
     * score, whatever happens to the stat line or the league's rules.
     */
    points: integer(),
    actorId: text().references(() => users.id),
    byCommissioner: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    // A player counts once a week for a team.
    unique("lineup_locks_team_week_player_unique").on(t.teamId, t.week, t.playerId),
    foreignKey({
      name: "lineup_locks_team_fk",
      columns: [t.teamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
    index().on(t.leagueId, t.week),
  ],
);

/** The weeks a league has closed: empty slots were filled and nothing more can be locked. */
export const leagueWeeks = pgTable(
  "league_weeks",
  {
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    week: date().notNull(),
    closedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.leagueId, t.week] })],
);

/**
 * How well a team was managed in a week, written down when the week closes:
 * rosters change afterwards, and with them what could have been.
 */
export const teamWeeks = pgTable(
  "team_weeks",
  {
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    teamId: integer().notNull(),
    week: date().notNull(),
    /**
     * The most the team could have scored, in hundredths of a fantasy point:
     * the best lineup there was among the games its players had that week.
     * Never less than what it did score.
     */
    possible: integer().notNull(),
    /**
     * The player in that best lineup the team got the least of what he had:
     * his best game, and the game of his the team did lock, if any. Null
     * when the team's lineup was the best there was.
     */
    missedPlayerId: integer().references(() => players.id),
    missedPoints: integer(),
    missedLocked: integer(),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.week] }),
    foreignKey({
      name: "team_weeks_team_fk",
      columns: [t.teamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
    index().on(t.leagueId, t.week),
  ],
);

/**
 * A league's season: the weeks its teams play each other, and the playoffs
 * after them. There is a row from the moment the commissioner makes the
 * schedule; while there is one, teams can neither join nor leave.
 */
export const schedules = pgTable("schedules", {
  leagueId: integer()
    .primaryKey()
    .references(() => leagues.id, { onDelete: "cascade" }),
  /** The Monday of the first week. */
  firstWeek: date().notNull(),
  /** Weeks in the regular season. The playoff rounds follow, a week each. */
  weeks: integer().notNull(),
  /** How many teams make the playoffs. 0 for a season without them. */
  playoffTeams: integer().notNull().default(0),
  /** Whether each playoff round is drawn again, best seed left against worst. */
  reseed: boolean().notNull().default(false),
  createdAt: createdAt(),
});

export const matchupKind = pgEnum("matchup_kind", ["regular", "playoff", "third_place"]);

/**
 * Two teams playing each other for a week. A team with no row in a week the
 * league plays has a bye. The result is the two teams' frozen lineup points
 * once the week has closed.
 *
 * Regular season rows are all made with the schedule. A playoff round's rows
 * are made when the week before it closes, which is when its teams are known.
 */
export const matchups = pgTable(
  "matchups",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    /** The Monday the fantasy week starts on. */
    week: date().notNull(),
    kind: matchupKind().notNull().default("regular"),
    /** The playoff round, from 1. Null in the regular season. */
    round: integer(),
    /** "Home" only decides which side a team is listed on. In the playoffs it is the better seed. */
    homeTeamId: integer().notNull(),
    awayTeamId: integer().notNull(),
    /** Playoff seeds. Null in the regular season. */
    homeSeed: integer(),
    awaySeed: integer(),
    /**
     * What the forecast said when the week began, before a game of it was
     * played: the home side's chance of winning in thousandths, and the
     * score each side was on course for in hundredths of a point. Null when
     * nothing was written down then (`rememberForecast`).
     */
    forecastHome: integer(),
    forecastHomePoints: integer(),
    forecastAwayPoints: integer(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("matchups_league_week_home_unique").on(t.leagueId, t.week, t.homeTeamId),
    unique("matchups_league_week_away_unique").on(t.leagueId, t.week, t.awayTeamId),
    foreignKey({
      name: "matchups_home_team_fk",
      columns: [t.homeTeamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
    foreignKey({
      name: "matchups_away_team_fk",
      columns: [t.awayTeamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
  ],
);

/**
 * Where each playoff team finished the regular season. Written once, when
 * the last regular season week closes.
 */
export const playoffSeeds = pgTable(
  "playoff_seeds",
  {
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    /** 1 for the top team. */
    seed: integer().notNull(),
    teamId: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.leagueId, t.seed] }),
    unique("playoff_seeds_team_unique").on(t.teamId),
    foreignKey({
      name: "playoff_seeds_team_fk",
      columns: [t.teamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
  ],
);

export const draftStatus = pgEnum("draft_status", ["setup", "active", "paused", "done"]);
export const draftOrder = pgEnum("draft_order", ["snake", "linear"]);

/**
 * A league's draft: at most one at a time. While it is being set up or is
 * under way, players reach rosters only through it.
 */
export const drafts = pgTable("drafts", {
  leagueId: integer()
    .primaryKey()
    .references(() => leagues.id, { onDelete: "cascade" }),
  status: draftStatus().notNull().default("setup"),
  /** "snake" turns around after every round; "linear" keeps the same order. */
  order: draftOrder().notNull().default("snake"),
  rounds: integer().notNull(),
  /** How long a team has for one pick. */
  pickSeconds: integer().notNull(),
  /**
   * When the pick being waited for is made automatically. Set while the
   * draft is active; nothing happens at that moment, the next request to
   * touch the draft makes the pick as of then.
   */
  deadline: timestamp({ withTimezone: true }),
  /** While paused: how much of the current pick's time was left. */
  pausedSecondsLeft: integer(),
  startedAt: timestamp({ withTimezone: true }),
  finishedAt: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
});

/** The order teams pick in during the first round, and who has auto-pick on. */
export const draftTeams = pgTable(
  "draft_teams",
  {
    leagueId: integer()
      .notNull()
      .references(() => drafts.leagueId, { onDelete: "cascade" }),
    teamId: integer().notNull(),
    /** Lower picks earlier. Not always 1, 2, 3: a team that left leaves a gap. */
    position: integer().notNull(),
    /** Pick for this team the moment it is up, without waiting. */
    autopick: boolean().notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.leagueId, t.teamId] }),
    foreignKey({
      name: "draft_teams_team_fk",
      columns: [t.teamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
  ],
);

/** A pick that has been made. `pick` counts through the whole draft from 1. */
export const draftPicks = pgTable(
  "draft_picks",
  {
    leagueId: integer()
      .notNull()
      .references(() => drafts.leagueId, { onDelete: "cascade" }),
    pick: integer().notNull(),
    teamId: integer().notNull(),
    playerId: integer()
      .notNull()
      .references(() => players.id),
    /** Made because the time ran out or the team had auto-pick on. */
    auto: boolean().notNull().default(false),
    /** Who chose. Null for an automatic pick. */
    actorId: text().references(() => users.id),
    byCommissioner: boolean().notNull().default(false),
    pickedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.leagueId, t.pick] }),
    unique("draft_picks_player_unique").on(t.leagueId, t.playerId),
    foreignKey({
      name: "draft_picks_team_fk",
      columns: [t.teamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
  ],
);

/**
 * A team's private wish list. An automatic pick takes the first player on it
 * who is still free.
 */
export const draftQueue = pgTable(
  "draft_queue",
  {
    leagueId: integer().notNull(),
    teamId: integer().notNull(),
    playerId: integer()
      .notNull()
      .references(() => players.id),
    /** Lower is wanted more. */
    rank: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.playerId] }),
    foreignKey({
      name: "draft_queue_team_fk",
      columns: [t.teamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
  ],
);

/**
 * Draft picks that have changed hands. A pick is a round of a season's draft
 * that started out as some team's; with no row here it is still that team's.
 *
 * `season` is this league's own for the draft it has not held yet, or a later
 * one. Rows for a later season move to that season's league when it starts.
 */
export const draftPickOwners = pgTable(
  "draft_pick_owners",
  {
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    season: integer().notNull(),
    round: integer().notNull(),
    /** Whose pick it was to begin with: its place in the order is this team's. */
    originalTeamId: integer().notNull(),
    ownerTeamId: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.leagueId, t.season, t.round, t.originalTeamId] }),
    foreignKey({
      name: "draft_pick_owners_original_fk",
      columns: [t.originalTeamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
    // If its owner leaves, the pick goes back to the team it started with.
    foreignKey({
      name: "draft_pick_owners_owner_fk",
      columns: [t.ownerTeamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
  ],
);

/**
 * Where a trade stands. "proposed": waiting for the other team. "accepted":
 * agreed, and waiting for the commissioner or for the league's time to vote
 * it down. "completed": the players and picks have moved. The rest are ways
 * it ended without that: the other team said no ("declined"), the proposer
 * took it back ("withdrawn"), the commissioner said no ("rejected"), the
 * league voted it down ("vetoed"), or it could no longer be carried out
 * ("void").
 */
export const tradeStatus = pgEnum("trade_status", [
  "proposed",
  "accepted",
  "completed",
  "declined",
  "withdrawn",
  "rejected",
  "vetoed",
  "void",
]);

/** A trade between two teams of a league. What each gives is in `trade_items`. */
export const trades = pgTable(
  "trades",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    /** The team that proposed it. */
    fromTeamId: integer().notNull(),
    toTeamId: integer().notNull(),
    status: tradeStatus().notNull().default("proposed"),
    /** How it is reviewed, as the league had it when the trade was accepted. */
    review: tradeReview(),
    proposedBy: text()
      .notNull()
      .references(() => users.id),
    acceptedBy: text().references(() => users.id),
    acceptedAt: timestamp({ withTimezone: true }),
    /**
     * When a trade the league reviews goes through if it has not been voted
     * down. Nothing happens at that moment; the next request to the league
     * carries it out as of then.
     */
    reviewEndsAt: timestamp({ withTimezone: true }),
    /** When it was completed or ended some other way. */
    closedAt: timestamp({ withTimezone: true }),
    /** Why it is void, for the two teams to read. */
    reason: text(),
    /** The offer this one was made in answer to, which it declined. */
    counterTo: integer().references((): AnyPgColumn => trades.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "trades_from_team_fk",
      columns: [t.fromTeamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
    foreignKey({
      name: "trades_to_team_fk",
      columns: [t.toTeamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
    index().on(t.leagueId, t.status),
  ],
);

export const tradeItemKind = pgEnum("trade_item_kind", ["player", "pick", "drop"]);

/**
 * One thing in a trade: a player or a draft pick a team gives the other, or
 * a player it drops to make room for what it gets.
 */
export const tradeItems = pgTable(
  "trade_items",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    tradeId: integer()
      .notNull()
      .references(() => trades.id, { onDelete: "cascade" }),
    /** The team that gives it up. */
    teamId: integer()
      .notNull()
      .references(() => fantasyTeams.id, { onDelete: "cascade" }),
    kind: tradeItemKind().notNull(),
    /** For a player or a drop. */
    playerId: integer().references(() => players.id),
    /** For a pick: which draft, which round, and whose pick it was to begin with. */
    season: integer(),
    round: integer(),
    originalTeamId: integer().references(() => fantasyTeams.id, { onDelete: "cascade" }),
  },
  (t) => [index().on(t.tradeId)],
);

/** A team's vote against a trade the league is reviewing. */
export const tradeVetoes = pgTable(
  "trade_vetoes",
  {
    tradeId: integer()
      .notNull()
      .references(() => trades.id, { onDelete: "cascade" }),
    teamId: integer()
      .notNull()
      .references(() => fantasyTeams.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.tradeId, t.teamId] })],
);

/**
 * The players who are on waivers in a league, and until when. A player is
 * put here when a team drops him and taken off when a team gets him. The
 * players a draft leaves over are on waivers too, without a row each: that
 * is worked out from when the draft ended.
 */
export const waiverPlayers = pgTable(
  "waiver_players",
  {
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    playerId: integer()
      .notNull()
      .references(() => players.id),
    /** The daily run that settles the claims for him. After it he is a free agent. */
    clearsAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.leagueId, t.playerId] })],
);

export const claimStatus = pgEnum("claim_status", ["pending", "won", "lost", "cancelled"]);

/**
 * A team's request for a player nobody has, settled at a daily run. Claims
 * are the team's own business until then, and the ones that lose stay so.
 */
export const waiverClaims = pgTable(
  "waiver_claims",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    teamId: integer().notNull(),
    playerId: integer()
      .notNull()
      .references(() => players.id),
    /** The player the team releases if it gets this one. */
    dropPlayerId: integer().references(() => players.id),
    /** What the team offers, in a league that settles waivers by bids. */
    bid: integer().notNull().default(0),
    /** The team's own order of preference among its claims: lower first. */
    rank: integer().notNull(),
    status: claimStatus().notNull().default("pending"),
    /** Why it lost, in words for the team. */
    reason: text(),
    createdBy: text()
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    processedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "waiver_claims_team_fk",
      columns: [t.teamId, t.leagueId],
      foreignColumns: [fantasyTeams.id, fantasyTeams.leagueId],
    }).onDelete("cascade"),
    index().on(t.leagueId, t.status),
    index().on(t.teamId, t.status),
  ],
);

export const feedKind = pgEnum("feed_kind", [
  "post",
  "move",
  "trade",
  "matchup",
  "draft_round",
  "wrap_up",
]);

/**
 * The league's feed: what happened in it and what its members wrote, for
 * everyone in it to read, comment on and react to.
 *
 * An item says little itself. What it is about is in the rows it points at:
 * a post has its text here, a move has `roster_moves` rows pointing back at
 * it, and the rest name a trade, a matchup, a round of the draft or a week.
 */
export const feedItems = pgTable(
  "feed_items",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    kind: feedKind().notNull(),
    /**
     * When it happened, which is what the feed is ordered by. A trade moves
     * up when it ends and a draft round with every pick. Kept to the
     * millisecond: the feed's paging compares it with a time that went
     * through JSON.
     */
    at: timestamp({ withTimezone: true, precision: 3 }).notNull(),
    /** For a post: who wrote it, and what. */
    authorId: text().references(() => users.id),
    body: text(),
    /** For a post: when its author last changed what it says. */
    editedAt: timestamp({ withTimezone: true }),
    /** For a trade, from the moment two teams agree on it. */
    tradeId: integer().references(() => trades.id, { onDelete: "cascade" }),
    /** For a matchup's result, once its week has closed. */
    matchupId: integer().references(() => matchups.id, { onDelete: "cascade" }),
    /** For a round of the draft: the draft (it has its league's id) and the round, from 1. */
    draftId: integer().references(() => drafts.leagueId, { onDelete: "cascade" }),
    round: integer(),
    /** For a week's wrap-up: the Monday the week started on. */
    week: date(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.leagueId, t.at, t.id),
    unique("feed_items_trade_unique").on(t.tradeId),
    unique("feed_items_matchup_unique").on(t.matchupId),
    unique("feed_items_draft_round_unique").on(t.draftId, t.round),
    unique("feed_items_week_unique").on(t.leagueId, t.week),
  ],
);

/** What someone in the league wrote under a feed item. */
export const feedComments = pgTable(
  "feed_comments",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    itemId: integer()
      .notNull()
      .references(() => feedItems.id, { onDelete: "cascade" }),
    authorId: text()
      .notNull()
      .references(() => users.id),
    body: text().notNull(),
    /** The comment under the same item that this one answers, while that one is there. */
    replyToId: integer().references((): AnyPgColumn => feedComments.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
    /** When its author last changed what it says. */
    editedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.itemId, t.id)],
);

/**
 * An emoji someone put on a feed item or on a comment. A person can put
 * several different ones on the same thing, each once.
 */
export const feedReactions = pgTable(
  "feed_reactions",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    /** The item reacted to, or the item the comment is under. */
    itemId: integer()
      .notNull()
      .references(() => feedItems.id, { onDelete: "cascade" }),
    /** Set when the reaction is to a comment. */
    commentId: integer().references(() => feedComments.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => users.id),
    emoji: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.itemId),
    uniqueIndex("feed_reactions_item_unique")
      .on(t.itemId, t.userId, t.emoji)
      .where(sql`${t.commentId} is null`),
    uniqueIndex("feed_reactions_comment_unique").on(t.commentId, t.userId, t.emoji),
  ],
);

// Telling people what happened while they were away (see ../notices/).

export const noticeKind = pgEnum("notice_kind", [
  "on_the_clock",
  "trade_offer",
  "claims_settled",
  "trade_news",
  "comment",
]);

/** What a notice says beyond its kind. Nothing in it is something a user typed. */
export type NoticeData =
  /** How long the team has to pick. */
  | { seconds: number }
  /** The players a team's claims got, and the ones they did not, by name. */
  | { won: string[]; lost: string[] }
  /** What became of a trade: the state it is in now. */
  | { what: TradeNews }
  /** For a comment: that it answers one of theirs, or that something written names them. */
  | { about: "reply" | "mention" }
  | Record<string, never>;

/** The turns of a trade its teams are told of. */
export type TradeNews = "accepted" | "completed" | "declined" | "rejected" | "vetoed" | "void";

/**
 * Something to tell one person about one league, by email. It is written in
 * the transaction that makes the thing happen, so it exists exactly when the
 * thing did, and is sent afterwards (`notices/delivery.ts`).
 */
export const notices = pgTable(
  "notices",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    kind: noticeKind().notNull(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    leagueId: integer()
      .notNull()
      .references(() => leagues.id, { onDelete: "cascade" }),
    /** What it is about. The same thing is told once, however often it is noticed. */
    key: text().notNull().unique(),
    data: jsonb().$type<NoticeData>().notNull().default({}),
    /** After this it is no longer worth telling. */
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
    /** How many times sending it has failed. */
    attempts: integer().notNull().default(0),
    /** When to try next. */
    nextTryAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** When it was sent or given up on. Null while it waits. */
    doneAt: timestamp({ withTimezone: true }),
    /** "sent", or why it was not: "expired", "off", "unverified", "throttled", "failed", "no_email". */
    outcome: text(),
  },
  (t) => [
    index("notices_waiting").on(t.nextTryAt).where(sql`${t.doneAt} is null`),
    index().on(t.userId, t.doneAt),
  ],
);

/**
 * Which emails a person has turned off. No row means all of them are on.
 * Kept apart from `users`, which is Better Auth's.
 */
export const emailSettings = pgTable("email_settings", {
  userId: text()
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  onTheClock: boolean().notNull().default(true),
  tradeOffer: boolean().notNull().default(true),
  claimsSettled: boolean().notNull().default(true),
  tradeNews: boolean().notNull().default(true),
  comments: boolean().notNull().default(true),
  updatedAt: updatedAt(),
});
