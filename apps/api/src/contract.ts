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
}

export interface League {
  id: number;
  name: string;
  sport: "nba";
  maxTeams: number;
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
  scoringRules?: ScoringRules | undefined;
}

export interface LeagueChanges {
  name?: string | undefined;
  maxTeams?: number | undefined;
  scoringRules?: ScoringRules | undefined;
}
