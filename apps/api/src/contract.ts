// The shapes of this API's request and response bodies, as plain types with
// no runtime code. The web app imports them (`@tmmaculate/api/contract`), so
// a change here that the web app does not follow fails its typecheck.
//
// The zod schemas in routes/ are what validate requests and produce the
// OpenAPI document; the route handlers are typed against both, which keeps
// the two in step.
import type { ScoringRules } from "@tmmaculate/scoring";

export type { ScoringRules };

export type ErrorCode =
  | "invalid_request"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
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
}

export interface LeagueTeam {
  id: number;
  name: string;
  owner: { id: string; name: string };
  /** How many players are on its roster. */
  playerCount: number;
}

export interface League {
  id: number;
  name: string;
  sport: "nba";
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
  teams: LeagueTeam[];
}

export interface LeagueSummary {
  id: number;
  name: string;
  sport: "nba";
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
  lineupSlots?: LineupSlots | undefined;
  scoringRules?: ScoringRules | undefined;
}

export interface LeagueChanges {
  name?: string | undefined;
  maxTeams?: number | undefined;
  rosterSize?: number | undefined;
  lineupSlots?: LineupSlots | undefined;
  scoringRules?: ScoringRules | undefined;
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
export interface LeaguePlayer {
  id: number;
  name: string;
  /** Null when the data source gives no position we know. */
  position: Position | null;
  /** His NBA team's abbreviation, such as "DEN". Null when he has no team. */
  nbaTeam: string | null;
  /** Null when he is not on the injury report. */
  injury: InjuryStatus | null;
  /** The team in this league that has him, or null for a free agent. */
  fantasyTeam: { id: number; name: string } | null;
  /** Regular season games he has played this season. */
  gamesPlayed: number;
  /** His fantasy points in those games, under this league's scoring rules. */
  fantasyPoints: number;
  /** The same per game played, to one decimal place. Null before his first game. */
  fantasyPointsPerGame: number | null;
}

export interface LeaguePlayerList {
  players: LeaguePlayer[];
  /** How many players match, of which `players` is one page. */
  total: number;
}

/** One team in a league and the players on it. */
export interface TeamRoster {
  id: number;
  leagueId: number;
  name: string;
  owner: { id: string; name: string };
  /** The most players the league lets a team hold. */
  rosterSize: number;
  /** Best first, by fantasy points this season. */
  players: LeaguePlayer[];
}

/** An add or a drop, as the league's history shows it. */
export interface RosterMove {
  id: number;
  kind: "add" | "drop";
  /** The team's name when the move was made. */
  teamName: string;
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
  position: Position | null;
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

export interface MatchupSide {
  team: { id: number; name: string };
  /** The team's lineup points for the week. Null until the week begins. */
  score: number | null;
}

/** Two teams playing each other for a week. */
export interface Matchup {
  id: number;
  home: MatchupSide;
  away: MatchupSide;
}

export interface ScheduleWeek {
  /** 1 for the season's first week. */
  number: number;
  /** The Monday, `YYYY-MM-DD`. */
  start: string;
  /** The Sunday. */
  end: string;
  state: WeekState;
  matchups: Matchup[];
  /** Teams with no opponent this week. */
  byes: { id: number; name: string }[];
}

export interface LeagueSchedule {
  /** Empty until the commissioner makes the schedule. */
  weeks: ScheduleWeek[];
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
}

/** One side of a matchup with the games that count for it. */
export interface MatchupLineup {
  team: { id: number; name: string; owner: { id: string; name: string } };
  total: number;
  /** Every slot in order, filled or not. */
  slots: { slot: LineupSlot; lock: LineupLock | null }[];
}

export interface MatchupDetail {
  id: number;
  leagueId: number;
  /** Which week of the season it is, from 1. */
  number: number;
  week: { start: string; end: string; closesAt: string };
  state: WeekState;
  home: MatchupLineup;
  away: MatchupLineup;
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
}

/** The table after the weeks that have closed. */
export interface LeagueStandings {
  /** Scheduled weeks that have closed. */
  weeksPlayed: number;
  /** Scheduled weeks in all; 0 when there is no schedule. */
  weeks: number;
  /** Best first: by wins with a tie as half a win, then by points scored. */
  teams: Standing[];
}
