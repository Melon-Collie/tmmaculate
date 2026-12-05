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
  scoringRules: ScoringRules;
  commissionerId: string;
  /** Anyone who has this can join while there is room. */
  inviteCode: string;
  createdAt: string;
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
  scoringRules?: ScoringRules | undefined;
}

export interface LeagueChanges {
  name?: string | undefined;
  maxTeams?: number | undefined;
  rosterSize?: number | undefined;
  scoringRules?: ScoringRules | undefined;
}

export type Position = "G" | "F" | "C";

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
