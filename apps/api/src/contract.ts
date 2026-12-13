// The shapes of this API's request and response bodies, as plain types with
// no runtime code. The web app imports them (`@tmmaculate/api/contract`), so
// a change here that the web app does not follow fails its typecheck.
//
// The zod schemas in routes/ are what validate requests and produce the
// OpenAPI document; the route handlers are typed against both, which keeps
// the two in step.
import type { ScoringRules, StatLine } from "@tmmaculate/scoring";

export type { ScoringRules, StatLine };

export type ErrorCode =
  | "invalid_request"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "internal_error";

/** The body of every non-2xx response. */
export interface ErrorBody {
  error: {
    code: ErrorCode;
    /** Written for people; safe to show as is. */
    message: string;
    /** Present for `invalid_request`: one entry per failed field. */
    issues?: { path: string; message: string }[] | undefined;
  };
}

/** "read": the token makes no changes. "write": it does whatever its owner can. */
export type TokenAccess = "read" | "write";

/**
 * An API token: how a script signs in as the person who made it, by sending
 * `Authorization: Bearer <token>`.
 */
export interface ApiToken {
  id: number;
  /** What its owner calls it. */
  name: string;
  access: TokenAccess;
  /**
   * The one league it is good for, through all its seasons, or null for a
   * token that is its owner in every league.
   */
  league: { id: number; name: string } | null;
  /** The token's last four characters, to tell one from another. */
  ending: string;
  createdAt: string;
  /** Kept to within a few minutes. Null until it is first used. */
  lastUsedAt: string | null;
}

/** A token as the request that made it answers: the only time the token itself is given. */
export interface NewApiToken extends ApiToken {
  token: string;
}

/**
 * The emails a person gets about their leagues. All are on until turned
 * off. They go only to an address that has been confirmed.
 */
export interface EmailChoices {
  /** When it is their pick in a draft that gives ten minutes or more for one. */
  onTheClock: boolean;
  /** When another team offers theirs a trade. */
  tradeOffer: boolean;
  /** When a waiver run settles claims of theirs. */
  claimsSettled: boolean;
  /** When a trade of theirs is answered, goes through or is stopped. */
  tradeNews: boolean;
  /** When someone comments on a post of theirs. */
  comments: boolean;
}

/** The signed-in person. */
export interface Me {
  id: string;
  name: string;
  email: string;
  /** Whether they have opened the link sent to that address. */
  emailVerified: boolean;
}

/** What this installation offers. Needs no sign-in. */
export interface Instance {
  /**
   * Whether it can send email. If not, addresses are not verified and a
   * forgotten password cannot be reset.
   */
  emailEnabled: boolean;
  /**
   * Who can make an account. "open": anyone. "invite": only someone who
   * signs up from a league's invite link.
   */
  signUp: "open" | "invite";
}

export interface LeagueTeam {
  id: number;
  name: string;
  owner: { id: string; name: string };
  /** How many players are on its roster. */
  playerCount: number;
  /**
   * The code of the link that hands the team to whoever opens it, while the
   * commissioner has one out. Null otherwise, and always for anyone else.
   */
  handoverCode: string | null;
}

/** What a link that hands a team over leads to. */
export interface Handover {
  leagueId: number;
  leagueName: string;
  team: { id: number; name: string };
  /** Who has the team now. */
  ownerName: string;
  /** Whether the person asking already has a team in the league. */
  isMember: boolean;
}

/** One season of a league. Every season is a league of its own, linked to the one before. */
export interface LeagueSeason {
  leagueId: number;
  /** The NBA season by the year it ends in: 2027 is 2026-27. */
  season: number;
}

export interface League {
  id: number;
  name: string;
  sport: "nba";
  /** The NBA season the league plays, by the year it ends in: 2027 is 2026-27. */
  season: number;
  /**
   * When the next season was started from this league, which made it
   * history: nothing in it can change any more. Null for a league in play.
   */
  endedAt: string | null;
  /**
   * This league's seasons that the person asking has a team in, earliest
   * first, this one included.
   */
  seasons: LeagueSeason[];
  /** How many players a team may keep going into a draft. 0 for a fresh draft. */
  keepers: number;
  /** What separates teams with the same record in the standings. */
  tiebreaker: Tiebreaker;
  /** Who has to let a trade two teams agreed on through. */
  tradeReview: TradeReview;
  /** How long the league has to vote a trade down, when `tradeReview` is "league". */
  tradeReviewHours: number;
  /**
   * The last day (YYYY-MM-DD, US Eastern) a trade can be offered or accepted.
   * Null when there is no deadline.
   */
  tradeDeadline: string | null;
  /** How players nobody has are shared out when more than one team wants them. */
  waivers: WaiverType;
  /** How a player who is not on waivers is picked up. */
  freeAgents: FreeAgentRule;
  /** How many days a dropped player, and everyone a draft leaves over, stays on waivers. */
  waiverDays: number;
  /** The hour of the day, 0 to 23 US Eastern, at which claims are settled. */
  waiverHour: number;
  /** What each team has to bid with over the season, when `waivers` is "faab". */
  faabBudget: number;
  maxTeams: number;
  /** The most players one team can hold. */
  rosterSize: number;
  lineupSlots: LineupSlots;
  scoringRules: ScoringRules;
  commissionerId: string;
  /** Anyone who has this can join while there is room. */
  inviteCode: string;
  createdAt: string;
  /** Once there is a schedule, teams can no longer join or leave. */
  hasSchedule: boolean;
  /**
   * Where the league's draft stands, or null when it has none. Until it is
   * "done", players reach rosters only through it.
   */
  draftStatus: DraftStatus | null;
  teams: LeagueTeam[];
}

export interface LeagueSummary {
  id: number;
  name: string;
  sport: "nba";
  season: number;
  /** True for a past season: the league has moved on to its next one. */
  ended: boolean;
  maxTeams: number;
  teamCount: number;
  commissionerId: string;
  myTeam: { id: number; name: string };
}

export interface Invite {
  leagueId: number;
  name: string;
  sport: "nba";
  maxTeams: number;
  teamCount: number;
  commissionerName: string;
  /** Whether the person asking already has a team in the league. */
  isMember: boolean;
}

export interface NewLeague {
  name: string;
  /** The creator's own team. */
  teamName: string;
  maxTeams?: number | undefined;
  rosterSize?: number | undefined;
  /** At most the roster size. Defaults to 0. */
  keepers?: number | undefined;
  /** Defaults to "points". */
  tiebreaker?: Tiebreaker | undefined;
  /** Defaults to "none". */
  tradeReview?: TradeReview | undefined;
  /** 1 to 168. Defaults to 24. */
  tradeReviewHours?: number | undefined;
  /** A day, YYYY-MM-DD. Defaults to none. */
  tradeDeadline?: string | null | undefined;
  /** Defaults to "rolling". */
  waivers?: WaiverType | undefined;
  /** Defaults to "open". */
  freeAgents?: FreeAgentRule | undefined;
  /** 0 to 7. Defaults to 2. */
  waiverDays?: number | undefined;
  /** 0 to 23, US Eastern. Defaults to 8. */
  waiverHour?: number | undefined;
  /** 0 to 10000. Defaults to 100. */
  faabBudget?: number | undefined;
  lineupSlots?: LineupSlots | undefined;
  scoringRules?: ScoringRules | undefined;
}

export interface LeagueChanges {
  name?: string | undefined;
  maxTeams?: number | undefined;
  rosterSize?: number | undefined;
  keepers?: number | undefined;
  lineupSlots?: LineupSlots | undefined;
  scoringRules?: ScoringRules | undefined;
  tradeReview?: TradeReview | undefined;
  tradeReviewHours?: number | undefined;
  /** The standings follow at once; playoff seeds already made stay. */
  tiebreaker?: Tiebreaker | undefined;
  /** Null takes the deadline away. */
  tradeDeadline?: string | null | undefined;
  /** Turning waivers off ends the claims that are waiting. */
  waivers?: WaiverType | undefined;
  freeAgents?: FreeAgentRule | undefined;
  waiverDays?: number | undefined;
  /** Claims that are waiting are settled at the new hour. */
  waiverHour?: number | undefined;
  faabBudget?: number | undefined;
}

export type Position = "G" | "F" | "C";

/** A place in a lineup. "UTIL" takes a player of any position. */
export type LineupSlot = Position | "UTIL";

/** How many of each slot a team's lineup has. */
export type LineupSlots = Record<LineupSlot, number>;

export type InjuryStatus =
  | "out"
  | "doubtful"
  | "questionable"
  | "probable"
  | "day_to_day"
  | "suspended"
  | "other";

/** An NBA player as one league sees him. */
/**
 * What the draft ranks a player by: his fantasy points per game over this
 * regular season and the two before it, where a game counts three times,
 * twice or once by how recent its season is.
 */
export interface PlayerProjection {
  pointsPerGame: number;
  /** How many games of his own that is worked out from. None, for a rookie yet to play. */
  games: number;
  /**
   * Set for a rookie: his place in the NBA draft, counted from the first
   * pick. What rookies picked around there scored a game in the last two
   * seasons then counts as ten games of his, next to the ones he has played.
   * Null for everyone else, and for a rookie nobody drafted.
   */
  draftPick: number | null;
}

export interface LeaguePlayer {
  id: number;
  name: string;
  /**
   * Every position he can be played at, the one his data source names first
   * first: a wing listed "G-F" has both. Empty when it gives none we know.
   */
  positions: Position[];
  /** His NBA team's abbreviation, such as "DEN". Null when he has no team. */
  nbaTeam: string | null;
  /** Null when he is not on the injury report. */
  injury: InjuryStatus | null;
  /** The team in this league that has him, or null for a free agent. */
  fantasyTeam: { id: number; name: string } | null;
  /**
   * Before a draft, his team has marked him to keep through it; afterwards,
   * he was kept. Always false for a free agent.
   */
  keeper: boolean;
  /** Regular season games he has played this season. */
  gamesPlayed: number;
  /** His fantasy points in those games, under this league's scoring rules. */
  fantasyPoints: number;
  /** The same per game played, to one decimal place. Null before his first game. */
  fantasyPointsPerGame: number | null;
  /**
   * Null when he played in none of the three seasons and is not a rookie
   * with a place in the NBA draft, and in every list but
   * the ones the draft uses: players sorted by "draft", and draft queues.
   */
  projection: PlayerProjection | null;
  /**
   * When a claim for him would be settled, for a player who can only be had
   * by one: he is on waivers, or the league gives out all its free agents by
   * claim. Null for a free agent the first team to add him gets, for a
   * player on a team, and in lists that are not about who is free.
   */
  claimRunsAt: string | null;
}

export interface LeaguePlayerList {
  players: LeaguePlayer[];
  /** How many players match, of which `players` is one page. */
  total: number;
}

/** How far an NBA game has got. */
export type GameStatus = "scheduled" | "live" | "final" | "postponed" | "cancelled";

/**
 * What kind of NBA game it is. Only "regular" games count toward a player's
 * season totals. The cup final is apart because the NBA does not count it
 * as a regular season game.
 */
export type GameStage = "preseason" | "regular" | "cup_final" | "play_in" | "playoffs";

/** An NBA game from one player's side: a game his team has yet to play. */
export interface PlayerGame {
  id: number;
  /** The game day, `YYYY-MM-DD`, US Eastern. */
  day: string;
  startsAt: string;
  /** The other team's abbreviation. */
  opponent: string;
  /** Whether the player's team is at home. */
  home: boolean;
  stage: GameStage;
  status: GameStatus;
}

/** A game the player was in the box score of, and what he did in it. */
export interface PlayerGameLine extends PlayerGame {
  /** The score of the team he played for. Null when the game has none. */
  teamScore: number | null;
  opponentScore: number | null;
  /** False when he was listed for the game and did not play. */
  played: boolean;
  /** Null when the data source does not say. */
  minutes: number | null;
  /** His counting stats. A category that is left out is 0. */
  stats: StatLine;
  /** What the game is worth under this league's scoring rules. 0 when he did not play. */
  fantasyPoints: number;
}

/** One of a player's regular seasons, added up. */
export interface PlayerSeason {
  /** The year the season ends in: 2027 for 2026-27. */
  season: number;
  gamesPlayed: number;
  /** Minutes in the games played. */
  minutes: number;
  /** His stats in those games, summed. */
  totals: StatLine;
  /** Under this league's scoring rules. */
  fantasyPoints: number;
  /** To one decimal place. Null when he played no game. */
  fantasyPointsPerGame: number | null;
}

/** Everything about one NBA player, as a league sees him. */
export interface PlayerDetail {
  /** As in the league's list of players, with `projection` and `claimRunsAt` filled in. */
  player: LeaguePlayer;
  /** The positions he has in a league whose commissioner has not changed them. */
  defaultPositions: Position[];
  /** True when the league's commissioner gave him his positions in place of those. */
  positionsSet: boolean;
  jersey: string | null;
  /** What the injury report says about him. Null when he is not on it. */
  injury: {
    status: InjuryStatus;
    /** The data source's own note. */
    comment: string | null;
    /** The day he is expected back, `YYYY-MM-DD`, when the source gives one. */
    expectedReturn: string | null;
  } | null;
  /** The regular seasons he was in a box score of, newest first. */
  seasons: PlayerSeason[];
  /** The season `games` is of: the one asked for, or the latest there is. Null with no NBA games at all. */
  season: number | null;
  /** That season's games he was in the box score of, of every kind, newest first. */
  games: PlayerGameLine[];
  /** His NBA team's next games, soonest first. Empty when he has no team. */
  upcoming: PlayerGame[];
}

/** One team in a league and the players on it. */
export interface TeamRoster {
  id: number;
  leagueId: number;
  name: string;
  owner: { id: string; name: string };
  /** The most players the league lets a team hold. */
  rosterSize: number;
  /** How many players the league lets a team keep going into a draft. */
  keepers: number;
  /**
   * Whether keepers can be chosen now: the league has them and its draft has
   * not started. A team that chooses none keeps its best players.
   */
  keepersOpen: boolean;
  /** Best first, by fantasy points this season. */
  players: LeaguePlayer[];
}

/** An add, a drop, a claim won or a player traded, as the league's history shows it. */
export interface RosterMove {
  id: number;
  kind: "add" | "drop" | "trade" | "claim";
  /** For a claim won with a bid: what the team paid. Null otherwise. */
  bid: number | null;
  /** The team's name when the move was made. For a trade, the team he went to. */
  teamName: string;
  /** For a trade: the team he came from. Null otherwise. */
  fromTeamName: string | null;
  player: { id: number; name: string };
  /** True when the commissioner made the move for someone else's team. */
  byCommissioner: boolean;
  at: string;
}

/** A fantasy week: the game days from a Monday to the Sunday after it, US Eastern. */
export interface LineupWeek {
  /** The Monday, `YYYY-MM-DD`. A week is named by it. */
  start: string;
  /** The Sunday. */
  end: string;
  /** When nothing more can be locked: noon Eastern on the Monday after. */
  closesAt: string;
  closed: boolean;
  /** The week before, or null before the league existed. */
  previous: string | null;
  /** The week after, or null when this is the current week. */
  next: string | null;
}

export interface LineupPlayer {
  id: number;
  name: string;
  positions: Position[];
  nbaTeam: string | null;
}

/** An NBA game from one player's side. */
export interface LineupGame {
  id: number;
  /** The game day, `YYYY-MM-DD`, US Eastern. */
  day: string;
  startsAt: string;
  /** The other team's abbreviation. */
  opponent: string;
  /** Whether the player's team is at home. */
  home: boolean;
}

/** A game while it is being played, from one player's side. */
export interface GameInPlay {
  game: LineupGame;
  /**
   * The period being played, from 1; 5 and up are overtimes. Null when the
   * data source has not said yet that the game has begun.
   */
  period: number | null;
  /** The period's clock as the data source words it: "7:42", "Q3 7:42", "Half". */
  clock: string | null;
  /** His team's points and the other team's. Null until the data source has a score. */
  score: { own: number; opponent: number } | null;
  /**
   * Whether the game will be the team's to lock. Not when he joined the team
   * after it tipped off.
   */
  counts: boolean;
}

/** A game that counts toward the team's week. */
export interface LineupLock {
  player: LineupPlayer;
  game: LineupGame;
  fantasyPoints: number;
  /** True when the week's close put it here, not a person. */
  auto: boolean;
}

/**
 * A player on the team whose game has not been locked this week.
 *
 * - "lockable": his latest game is over and can be locked until `lockUntil`.
 * - "live": his team is playing now.
 * - "sat": his latest game is over and he did not play in it.
 * - "waiting": nothing to lock yet, or he joined the team after his latest game began.
 */
export interface LineupCandidate {
  player: LineupPlayer & { injury: InjuryStatus | null };
  state: "lockable" | "live" | "sat" | "waiting";
  /** The game that can be locked, and what it is worth. Only when "lockable". */
  game: (LineupGame & { fantasyPoints: number }) | null;
  /**
   * His team's game while it is being played, whether or not he has been in
   * it: the score and the clock. Only when "live".
   */
  inPlay: GameInPlay | null;
  /**
   * The game he is playing in, once he has been on the floor: his line and
   * what it is worth so far, and what it is heading for if he plays the rest
   * of it the way he usually does. Only when "live", and then only for a game
   * that will be the team's to lock.
   */
  live: {
    game: LineupGame;
    fantasyPoints: number;
    projected: number;
    /** The minutes he has played. Null when the data source does not say. */
    minutes: number | null;
    stats: StatLine;
  } | null;
  /** When the chance to lock `game` ends: his next tip-off, or the week's close. */
  lockUntil: string | null;
  /** The empty slots he fits. */
  openSlots: LineupSlot[];
  /** His team's next game, this week or later. */
  nextGame: LineupGame | null;
}

/** One team's lineup for one week. */
export interface TeamLineup {
  team: { id: number; leagueId: number; name: string; owner: { id: string; name: string } };
  /** Whether the person asking may lock games for this team. */
  canEdit: boolean;
  week: LineupWeek;
  /** Every slot in order, filled or not. */
  slots: { slot: LineupSlot; lock: LineupLock | null }[];
  /** The fantasy points of the locked games. */
  total: number;
  /** The rest of the roster. Empty once the week has closed. */
  candidates: LineupCandidate[];
}

/** Every team's week so far, best first. */
export interface LeagueScores {
  week: LineupWeek;
  teams: {
    id: number;
    name: string;
    owner: { id: string; name: string };
    total: number;
    /** Slots filled, of `slots`. */
    locked: number;
    slots: number;
  }[];
}

/**
 * Where a scheduled week stands: not begun, being played, or closed with its
 * scores frozen.
 */
export type WeekState = "upcoming" | "open" | "final";

/**
 * "regular" is a regular season week. "playoff" is a bracket game, which
 * knocks its loser out. "third_place" is the semifinal losers' game.
 */
export type MatchupKind = "regular" | "playoff" | "third_place";

/**
 * How a playoff matchup with equal scores was decided: by the best single
 * game, or by the better seed when that was equal too.
 */
export type Tiebreak = "best_game" | "seed";

export interface MatchupSide {
  team: { id: number; name: string };
  /** The team's lineup points for the week. Null until the week begins. */
  score: number | null;
  /** Its playoff seed. Null in the regular season. */
  seed: number | null;
}

/** Two teams playing each other for a week. */
export interface Matchup {
  id: number;
  kind: MatchupKind;
  home: MatchupSide;
  away: MatchupSide;
  /** Null until the week has closed. Only a regular season matchup can be a tie. */
  winner: "home" | "away" | "tie" | null;
  /** Set when a playoff matchup ended level. */
  tiebreak: Tiebreak | null;
}

export interface ScheduleWeek {
  /** 1 for the season's first week. */
  number: number;
  /** The Monday, `YYYY-MM-DD`. */
  start: string;
  /** The Sunday. */
  end: string;
  state: WeekState;
  /** Which playoff round this week is, of how many. Null in the regular season. */
  playoff: { round: number; rounds: number } | null;
  /** Empty for a playoff round whose teams are not known yet. */
  matchups: Matchup[];
  /** Teams with no opponent this week: a bye, in the regular season or the playoffs. */
  byes: { id: number; name: string }[];
}

export interface Playoffs {
  /** How many teams make them. */
  teams: number;
  rounds: number;
  /** Whether each round is drawn again, best seed left against worst. */
  reseed: boolean;
  /** Empty until the regular season has ended. */
  seeds: { seed: number; team: { id: number; name: string } }[];
  /** Null until the final has closed. */
  champion: { id: number; name: string } | null;
}

export interface LeagueSchedule {
  /** Empty until the commissioner makes the schedule. Playoff weeks come last. */
  weeks: ScheduleWeek[];
  /** Null when there is no schedule, or the season has no playoffs. */
  playoffs: Playoffs | null;
  /** The week that is open now: the earliest a new schedule can start. */
  currentWeek: string;
  /** Whether the person asking is the commissioner, who makes and discards it. */
  canEdit: boolean;
  /** False when there is none, or once its first week has closed. */
  canDiscard: boolean;
}

export interface NewSchedule {
  /** The Monday of the season's first week. */
  firstWeek: string;
  /** How many weeks the regular season lasts. */
  weeks: number;
  /** How many teams make the playoffs, which follow at a week a round. Left out or 0 for none. */
  playoffTeams?: number | undefined;
  /** Draw each playoff round again, best seed left against worst. Otherwise the bracket is fixed. */
  reseed?: boolean | undefined;
}

/** One side of a matchup with the games that count for it. */
export interface MatchupLineup {
  team: { id: number; name: string; owner: { id: string; name: string } };
  /** Its playoff seed. Null in the regular season. */
  seed: number | null;
  total: number;
  /** Its best single game, which decides a playoff matchup with equal scores. */
  bestGame: number;
  /** Every slot in order, filled or not. */
  slots: { slot: LineupSlot; lock: LineupLock | null }[];
}

export interface MatchupDetail {
  id: number;
  leagueId: number;
  kind: MatchupKind;
  /** Which week of the season it is, from 1. */
  number: number;
  /** Which playoff round it is, of how many. Null in the regular season. */
  playoff: { round: number; rounds: number } | null;
  week: { start: string; end: string; closesAt: string };
  state: WeekState;
  home: MatchupLineup;
  away: MatchupLineup;
  /** Null until the week has closed. Only a regular season matchup can be a tie. */
  winner: "home" | "away" | "tie" | null;
  tiebreak: Tiebreak | null;
}

/**
 * How the open week is likely to end. The rest of it is played out many
 * times over: every game to come is drawn from what the player's recent
 * games were worth, and each team locks its games the way a careful manager
 * would, bench included.
 */
export interface WeekForecast {
  /** The Monday of the week it is about, the open one. */
  week: string;
  /** Every team of the league. Empty for a league that has ended. */
  teams: {
    team: { id: number; name: string };
    /** What it has locked so far. */
    score: number;
    /** The score it finishes on, on average. */
    projected: number;
  }[];
  /** The week's matchups, with each side's chance of winning from 0 to 1. The two add up to 1. */
  matchups: { id: number; home: number; away: number }[];
}

/**
 * How the forecast has done in a league's season: what it said of each
 * matchup when the week began, against how the week ended.
 */
export interface ForecastRecord {
  /** The closed matchups whose forecast was written down when their week began. */
  matchups: number;
  /** Of those, the ones with a favorite and a winner, and how many the favorite won. */
  favorites: { matchups: number; won: number };
  /**
   * The same by how sure the forecast was of its favorite: a chance from
   * `from` up to `to` (0.5 to 1). Bands with no matchups are left out.
   */
  bands: { from: number; to: number; matchups: number; won: number }[];
  /** How far a team's score ended from the one forecast, on average. Null with no matchups. */
  scoreError: number | null;
}

export interface Standing {
  /** 1 for the top team. Teams level on everything share a rank. */
  rank: number;
  team: { id: number; name: string; owner: { id: string; name: string } };
  wins: number;
  losses: number;
  ties: number;
  /** Its own points in the weeks it had a matchup. */
  pointsFor: number;
  /** Its opponents' points in those weeks. */
  pointsAgainst: number;
  /**
   * The points it left on the table in those weeks: the most it could have
   * scored (see `WrapUpTeam.possible`) less what it did. Null when none of
   * them has that written down.
   */
  pointsLeft: number | null;
}

/** The regular season table after the weeks that have closed. */
export interface LeagueStandings {
  /** Regular season weeks that have closed. */
  weeksPlayed: number;
  /** Regular season weeks in all; 0 when there is no schedule. */
  weeks: number;
  /** How many teams make the playoffs; 0 when there are none. */
  playoffTeams: number;
  /** Best first: by wins with a tie as half a win, then by points scored. */
  teams: Standing[];
}

/** How one team ended a season. */
export interface SeasonFinish {
  /** 1 for the team that finished first: the playoffs decide, then the table. */
  place: number;
  /** Whether it won the final. */
  champion: boolean;
  team: { id: number; name: string; owner: { id: string; name: string } };
  /** Its regular season. */
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
}

/** What one person has done over every season of a league. */
export interface OwnerRecord {
  owner: { id: string; name: string };
  /** The seasons they had a team in that had a week played. */
  seasons: number;
  championships: number;
  /** Regular season games, added up. */
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
}

/** A league over all of its seasons. */
export interface LeagueHistory {
  /** The newest first, the one being played included. */
  seasons: {
    leagueId: number;
    season: number;
    /** Whether the next season has started, so that this one can no longer change. */
    over: boolean;
    /** From first to last. Empty when no week of it has closed. */
    teams: SeasonFinish[];
  }[];
  /** Most titles first, then most games won. */
  owners: OwnerRecord[];
  /** The most a team has scored in one week. Null when nobody has scored. */
  bestWeek: {
    season: number;
    /** The Monday the week started on. */
    week: string;
    team: { id: number; name: string; owner: { id: string; name: string } };
    points: number;
  } | null;
}

/**
 * "setup": the commissioner is still arranging it. "active": a team is on
 * the clock. "paused": the clock is stopped. "done": every pick is made.
 */
export type DraftStatus = "setup" | "active" | "paused" | "done";

/** "snake" turns around after every round; "linear" keeps the same order. */
export type DraftOrder = "snake" | "linear";

export interface DraftTeam {
  team: { id: number; name: string; owner: { id: string; name: string } };
  /** Its place in the first round, from 1. */
  position: number;
  /** Its picks are made for it the moment it is up. */
  autopick: boolean;
  /**
   * The players it keeps. Before the draft starts, the ones it has marked so
   * far; a team that has marked none will keep its best, up to the limit.
   */
  keepers: { id: number; name: string; positions: Position[]; nbaTeam: string | null }[];
  /** How many players it has, keepers and picks together. */
  playerCount: number;
}

export interface DraftPick {
  /** Counted through the whole draft, from 1. */
  pick: number;
  round: number;
  team: { id: number; name: string };
  /** The team the pick started out with, when it was traded. Null otherwise. */
  from: { id: number; name: string } | null;
  player: { id: number; name: string; positions: Position[]; nbaTeam: string | null };
  /** Made for the team: its time ran out, or it has auto-pick on. */
  auto: boolean;
  /** Made by the commissioner for someone else's team. */
  byCommissioner: boolean;
  at: string;
}

/** A pick still to come. */
export interface DraftTurn {
  pick: number;
  round: number;
  /** The team that makes it. */
  team: { id: number; name: string };
  /** The team the pick started out with, when it was traded. Null otherwise. */
  from: { id: number; name: string } | null;
}

export interface DraftClock extends DraftTurn {
  /** When the pick is made automatically. Null while the draft is paused. */
  deadline: string | null;
  /** Time left for the pick, as of this response. */
  secondsLeft: number;
}

export interface Draft {
  status: DraftStatus;
  order: DraftOrder;
  rounds: number;
  /** How long a team has for one pick. */
  pickSeconds: number;
  /** In the order they pick in the first round. */
  teams: DraftTeam[];
  /**
   * How many picks the draft has in all. A team stops picking when its
   * roster is full, so each player it keeps costs it its last pick.
   */
  totalPicks: number;
  /** The picks made so far, first to latest. */
  picks: DraftPick[];
  /** Whose pick it is. Null before the draft starts and after it ends. */
  onTheClock: DraftClock | null;
  /**
   * Every pick after that one, soonest first. A pick that is neither here
   * nor in `picks` is not made at all: its team's roster is full by then.
   */
  upcoming: DraftTurn[];
  startedAt: string | null;
  finishedAt: string | null;
}

export interface LeagueDraft {
  /** Null when the league has no draft. */
  draft: Draft | null;
  /** True for the commissioner, who sets the draft up and runs it. */
  canEdit: boolean;
  myTeamId: number;
  /** The most rounds a draft can have: one per roster spot. */
  rosterSize: number;
  /** How many players a team may keep through the draft. 0 for a draft from empty rosters. */
  keepers: number;
  /**
   * Players on rosters now. With no keepers a draft can only be set up over
   * empty rosters; with keepers, each team is cut down to the ones it keeps
   * when the draft starts.
   */
  rosteredPlayers: number;
}

export interface DraftSettings {
  /** Defaults to the roster size. */
  rounds?: number | undefined;
  /** 30 seconds to 24 hours. Defaults to 90 seconds. */
  pickSeconds?: number | undefined;
  order?: DraftOrder | undefined;
  /**
   * Releases every player on a roster first. Needed when rosters are not
   * empty and the league has no keepers.
   */
  clearRosters?: boolean | undefined;
}

/** A team's private wish list for the draft, most wanted first. */
export interface DraftQueue {
  teamId: number;
  players: LeaguePlayer[];
}

/**
 * Who has to let a trade through once two teams have agreed on it. "none":
 * nobody, it happens at once. "commissioner": the commissioner approves or
 * rejects it. "league": it waits a while, and goes through unless enough of
 * the other teams vote against it.
 */
export type TradeReview = "none" | "commissioner" | "league";

/**
 * What separates teams with the same share of games won. "points": the
 * points they scored. "head_to_head": first their games against each other,
 * then points.
 */
export type Tiebreaker = "points" | "head_to_head";

/**
 * "proposed": waiting for the other team. "accepted": agreed, and waiting
 * for the commissioner or for the league's time to vote it down.
 * "completed": the players and picks have moved. The rest ended without
 * that: "declined" by the other team, "withdrawn" by the one that proposed
 * it, "rejected" by the commissioner, "vetoed" by the league, or "void"
 * because it could no longer be carried out.
 */
export type TradeStatus =
  | "proposed"
  | "accepted"
  | "completed"
  | "declined"
  | "withdrawn"
  | "rejected"
  | "vetoed"
  | "void";

/**
 * A draft pick: a round of one season's draft, named by the team it started
 * out with, whose place in the order it keeps.
 */
export interface PickRef {
  /** The season by the year it ends in: 2027 is 2026-27. */
  season: number;
  round: number;
  originalTeamId: number;
}

export interface TradePlayer {
  id: number;
  name: string;
  positions: Position[];
  nbaTeam: string | null;
}

export interface TradePick {
  season: number;
  round: number;
  /** The team it started out with. */
  originalTeam: { id: number; name: string };
}

/** One team's half of a trade. */
export interface TradeSide {
  team: { id: number; name: string };
  /** The players it gives the other team. */
  players: TradePlayer[];
  /** The draft picks it gives the other team. */
  picks: TradePick[];
  /** The players it releases to make room for what it gets. */
  drops: TradePlayer[];
}

export interface Trade {
  id: number;
  status: TradeStatus;
  /** The team that proposed it. */
  from: TradeSide;
  to: TradeSide;
  /** How it is reviewed, as the league had it when it was accepted. Null before that. */
  review: TradeReview | null;
  proposedAt: string;
  acceptedAt: string | null;
  /**
   * For a trade the league reviews: when it goes through unless it is voted
   * down first.
   */
  reviewEndsAt: string | null;
  /** When it was completed or ended some other way. */
  closedAt: string | null;
  /** Why it is void. */
  reason: string | null;
  /** The offer this one answers, for a counter-offer. Null otherwise. */
  counterTo: number | null;
  /** For a trade the league reviews: the votes against it. */
  vetoes: {
    count: number;
    /** How many stop the trade. */
    needed: number;
    /** Whether the person asking has voted against it. */
    mine: boolean;
  } | null;
  /** What the person asking may do with it now. */
  can: {
    accept: boolean;
    decline: boolean;
    withdraw: boolean;
    /** Approve or reject it, as the commissioner. */
    decide: boolean;
    /** Vote against it, or take that vote back. */
    veto: boolean;
  };
}

export interface LeagueTrades {
  /** The ones still open first, then the latest that ended. */
  trades: Trade[];
  myTeamId: number;
  tradeReview: TradeReview;
  tradeReviewHours: number;
  /** The last day a trade can be offered or accepted. Null for none. */
  tradeDeadline: string | null;
  /** Null when trades can be proposed; otherwise why not. */
  closed: string | null;
}

/** What one team puts into a trade. */
export interface TradeOffer {
  playerIds?: number[] | undefined;
  picks?: PickRef[] | undefined;
}

export interface NewTrade {
  /** The team the offer goes to. */
  toTeamId: number;
  /** What your team gives. */
  give: TradeOffer;
  /** What you ask for. */
  get: TradeOffer;
  /** Players of yours to release when the trade goes through, to make room. */
  dropPlayerIds?: number[] | undefined;
  /**
   * An offer `toTeamId` made your team, which this one answers: it is
   * declined as this one is made.
   */
  counterTo?: number | undefined;
}

/** Who owns the draft picks that can be traded now. */
export interface LeaguePicks {
  seasons: {
    season: number;
    /** How many rounds the draft has, as far as is known: a roster's worth until it is set up. */
    rounds: number;
    picks: {
      round: number;
      originalTeam: { id: number; name: string };
      owner: { id: number; name: string };
    }[];
  }[];
}

/**
 * How players nobody has are shared out. "none": they are not; the first
 * team to add a player gets him. "rolling": by a priority order, and a team
 * that wins a claim goes to the back of it. "faab": by blind bids out of a
 * budget for the season, the highest winning.
 */
export type WaiverType = "none" | "rolling" | "faab";

/**
 * How a player who is not on waivers is picked up. "open": at once, by the
 * first team to add him. "claims": by a claim, settled with the rest at the
 * next daily run.
 */
export type FreeAgentRule = "open" | "claims";

/**
 * "pending": waiting for its run. "won": the team got the player. "lost":
 * it did not, and `reason` says why. "cancelled": the team took it back.
 */
export type ClaimStatus = "pending" | "won" | "lost" | "cancelled";

/** A team's claim for a player. Only the team itself sees its claims. */
export interface WaiverClaim {
  id: number;
  player: TradePlayer;
  /** The player the team releases if it gets this one. */
  drop: TradePlayer | null;
  /** What the team offers. Null in a league that does not settle waivers by bids. */
  bid: number | null;
  status: ClaimStatus;
  /** Why it lost. */
  reason: string | null;
  /**
   * For a pending claim: the daily run that settles it. Nothing happens at
   * that moment on its own; the next request to the league settles it as of
   * then. Null once it is settled.
   */
  runsAt: string | null;
  createdAt: string;
  processedAt: string | null;
}

export interface WaiverTeam {
  team: { id: number; name: string };
  /** Its place in the waiver order, 1 being served first. */
  priority: number;
  /** What it has left to bid with. Null in a league that does not use bids. */
  faabLeft: number | null;
}

/** A league's waivers as one of its teams sees them. */
export interface LeagueWaivers {
  type: WaiverType;
  freeAgents: FreeAgentRule;
  waiverDays: number;
  /** The hour of the day, US Eastern, at which claims are settled. */
  waiverHour: number;
  faabBudget: number;
  /** The next daily run. Null when the league has no waivers. */
  nextRunAt: string | null;
  myTeamId: number;
  /** Null when claims can be made; otherwise why not. */
  closed: string | null;
  /** Every team, in the waiver order. */
  teams: WaiverTeam[];
  /** Your team's pending claims, the one it wants most first. */
  claims: WaiverClaim[];
  /** Your team's latest claims that were settled, newest first. */
  results: WaiverClaim[];
}

export interface NewClaim {
  playerId: number;
  /** A player on your team to release if you get him. Needed when your roster is full. */
  dropPlayerId?: number | null | undefined;
  /** 0 or more, at most what your team has left. Only in a league that settles waivers by bids. */
  bid?: number | undefined;
}

export interface ClaimChanges {
  /** Null to drop nobody. */
  dropPlayerId?: number | null | undefined;
  bid?: number | undefined;
}

/** Someone who wrote in a league's feed. */
export interface FeedAuthor {
  id: string;
  name: string;
  /** Their team in the league. Null when they no longer have one. */
  team: { id: number; name: string } | null;
}

/** A member named in a post or a comment: "@" and their name. */
export interface FeedMention {
  /** Where in the body the mention is, the "@" included: from `start` up to `end`. */
  start: number;
  end: number;
  id: string;
  name: string;
}

/** One emoji on a feed item or a comment, and who put it there. */
export interface FeedReaction {
  emoji: string;
  count: number;
  /** Whether the person asking is one of them. */
  mine: boolean;
  /** The people who reacted with it, the first to do so first. */
  names: string[];
}

export interface FeedComment {
  id: number;
  author: FeedAuthor;
  body: string;
  /** The members the body names, in the order they stand in it. */
  mentions: FeedMention[];
  /** The comment this one answers, and who wrote that. Null when it answers none, or that one is gone. */
  replyTo: { id: number; author: { id: string; name: string } } | null;
  at: string;
  /** When its author last changed what it says, if ever. */
  editedAt: string | null;
  reactions: FeedReaction[];
  /** Whether the person asking may remove it: they wrote it, or they are the commissioner. */
  canRemove: boolean;
  /** Whether the person asking may change what it says: only whoever wrote it. */
  canEdit: boolean;
}

/** Something a member wrote for the whole league. */
export interface FeedPost {
  author: FeedAuthor;
  body: string;
  /** The members the body names, in the order they stand in it. */
  mentions: FeedMention[];
  /** When its author last changed what it says, if ever. */
  editedAt: string | null;
  /** Whether the person asking may remove it: they wrote it, or they are the commissioner. */
  canRemove: boolean;
  /** Whether the person asking may change what it says: only whoever wrote it. */
  canEdit: boolean;
}

/** A team adding, dropping or claiming a player. */
export interface FeedMove {
  kind: "add" | "drop" | "claim";
  /** The team, as it was called then. Its id is null once it has left the league. */
  team: { id: number | null; name: string };
  player: { id: number; name: string };
  /** For a claim that named one: the player released to make room. */
  dropped: { id: number; name: string } | null;
  /** For a claim won with a bid: what the team paid. */
  bid: number | null;
  /** True when the commissioner made the move for someone else's team. */
  byCommissioner: boolean;
}

/** A trade two teams agreed on. An offer nobody has accepted is not in the feed. */
export interface FeedTrade {
  id: number;
  /**
   * "accepted" while it waits for its review. "void" means it could not be
   * carried out in the end; why is for its two teams only.
   */
  status: "accepted" | "completed" | "rejected" | "vetoed" | "void";
  /** The team that proposed it. */
  from: TradeSide;
  to: TradeSide;
  review: TradeReview | null;
  /** For a trade the league reviews: when it goes through unless it is voted down first. */
  reviewEndsAt: string | null;
}

/** The result of a matchup whose week has closed. */
export interface FeedMatchup extends Matchup {
  /** The week it was played in. */
  week: {
    /** 1 for the season's first week. */
    number: number;
    /** The Monday, `YYYY-MM-DD`. */
    start: string;
    /** Which playoff round the week is, of how many. Null in the regular season. */
    playoff: { round: number; rounds: number } | null;
  };
}

/** A round of the draft, as far as it has been picked. */
export interface FeedDraftRound {
  round: number;
  /** How many rounds the draft has. */
  rounds: number;
  picks: {
    /** Counted through the whole draft, from 1. */
    pick: number;
    team: { id: number; name: string };
    player: { id: number; name: string };
    /** Made for the team: its time ran out, or it has auto-pick on. */
    auto: boolean;
  }[];
}

/** One team's week in a wrap-up. */
export interface WrapUpTeam {
  team: { id: number; name: string };
  /** What its lineup scored. */
  score: number;
  /**
   * The most it could have scored: the best lineup there was among the games
   * its players had that week, picked with the week already over.
   */
  possible: number;
  /**
   * The player in that best lineup the team got the least of what he had.
   * Null when its lineup was the best there was.
   */
  missed: {
    player: { id: number; name: string };
    /** His best game of the week. */
    points: number;
    /** The game of his the team did lock. Null when it locked none. */
    locked: number | null;
  } | null;
}

/**
 * How a week went for the whole league, written when it closes. The four
 * teams it names are ids from `teams`; each is null when there was nobody to
 * tell apart.
 */
export interface FeedWrapUp {
  week: {
    /** 1 for the season's first week. Null in a league with no schedule. */
    number: number | null;
    /** The Monday, `YYYY-MM-DD`. */
    start: string;
    /** Which playoff round the week is, of how many. Null in the regular season. */
    playoff: { round: number; rounds: number } | null;
  };
  /** Every team, the highest score first. */
  teams: WrapUpTeam[];
  /** The highest score of the week, and the lowest. */
  best: number | null;
  worst: number | null;
  /** The team that left the fewest of its possible points unused, and the one that left the most. */
  bestManaged: number | null;
  worstManaged: number | null;
  /** The best game anyone had in a lineup that week. Null when no lineup had one worth anything. */
  topGame: {
    player: { id: number; name: string };
    /** The team that had it in its lineup. */
    team: { id: number; name: string };
    points: number;
  } | null;
  /** The matchup decided by the fewest points. Null in a week with fewer than two. */
  closest: {
    id: number;
    home: { team: { id: number; name: string }; score: number };
    away: { team: { id: number; name: string }; score: number };
    /** A playoff matchup level on points still has a winner, by its tiebreaks. */
    winner: "home" | "away" | "tie";
  } | null;
}

export type FeedKind = "post" | "move" | "trade" | "matchup" | "draft_round" | "wrap_up";

/**
 * One entry in a league's feed: something that happened, or something a
 * member wrote. Everyone in the league can comment on it and react to it.
 */
export type FeedItem = {
  id: number;
  /** When it happened. A trade moves up when it ends, and a draft round with every pick. */
  at: string;
  reactions: FeedReaction[];
  /** How many comments it has in all. */
  commentCount: number;
  /** Oldest first. In the feed only the latest few; the item on its own has them all. */
  comments: FeedComment[];
} & (
  | { kind: "post"; post: FeedPost }
  | { kind: "move"; move: FeedMove }
  | { kind: "trade"; trade: FeedTrade }
  | { kind: "matchup"; matchup: FeedMatchup }
  | { kind: "draft_round"; draftRound: FeedDraftRound }
  | { kind: "wrap_up"; wrapUp: FeedWrapUp }
);

export interface LeagueFeed {
  /** Newest first. */
  items: FeedItem[];
  /** What to ask for as `before` to get the items after these. Null when there are no more. */
  nextBefore: string | null;
  /** Whether the person asking can post, comment and react. False once the season is over. */
  canWrite: boolean;
}
