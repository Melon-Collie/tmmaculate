// Every call the web app makes to the API. Body types come from the API's own
// contract, so a change there that this file does not follow fails typecheck.
import type {
  ApiToken,
  ClaimChanges,
  Draft,
  DraftClock,
  DraftPick,
  DraftQueue,
  DraftSettings,
  DraftStatus,
  DraftTurn,
  EmailChoices,
  ErrorBody,
  ErrorCode,
  FeedComment,
  FeedItem,
  FeedMention,
  FeedReaction,
  ForecastRecord,
  FreeAgentRule,
  GameInPlay,
  Handover,
  Instance,
  Invite,
  League,
  LeagueChanges,
  LeagueDraft,
  LeagueFeed,
  LeagueHistory,
  LeaguePicks,
  LeaguePlayer,
  LeaguePlayerList,
  LeagueSchedule,
  LeagueScores,
  LeagueStandings,
  LeagueSummary,
  LeagueTrades,
  LeagueWaivers,
  LineupCandidate,
  LineupGame,
  LineupLock,
  LineupSlot,
  LineupSlots,
  LineupWeek,
  Matchup,
  MatchupDetail,
  MatchupLineup,
  Me,
  NewApiToken,
  NewClaim,
  NewLeague,
  NewSchedule,
  NewTrade,
  PickRef,
  PlayerDetail,
  PlayerGame,
  PlayerGameLine,
  PlayerSeason,
  Playoffs,
  Position,
  ScheduleWeek,
  Standing,
  StatLine,
  TeamLineup,
  TeamRoster,
  Tiebreaker,
  TokenAccess,
  Trade,
  TradePick,
  TradeReview,
  TradeSide,
  WaiverClaim,
  WaiverTeam,
  WaiverType,
  WeekForecast,
  WeekState,
} from "@tmmaculate/api/contract";

export type {
  ApiToken,
  ClaimChanges,
  Draft,
  DraftClock,
  DraftPick,
  DraftQueue,
  DraftSettings,
  DraftStatus,
  DraftTurn,
  EmailChoices,
  FeedComment,
  FeedItem,
  FeedMention,
  FeedReaction,
  ForecastRecord,
  FreeAgentRule,
  GameInPlay,
  Handover,
  Instance,
  Invite,
  League,
  LeagueChanges,
  LeagueDraft,
  LeagueFeed,
  LeagueHistory,
  LeaguePicks,
  LeaguePlayer,
  LeaguePlayerList,
  LeagueSchedule,
  LeagueScores,
  LeagueStandings,
  LeagueSummary,
  LeagueTrades,
  LeagueWaivers,
  LineupCandidate,
  LineupGame,
  LineupLock,
  LineupSlot,
  LineupSlots,
  LineupWeek,
  Matchup,
  MatchupDetail,
  MatchupLineup,
  Me,
  NewApiToken,
  NewClaim,
  NewLeague,
  NewSchedule,
  NewTrade,
  PickRef,
  PlayerDetail,
  PlayerGame,
  PlayerGameLine,
  PlayerSeason,
  Playoffs,
  Position,
  ScheduleWeek,
  Standing,
  StatLine,
  TeamLineup,
  TeamRoster,
  Tiebreaker,
  TokenAccess,
  Trade,
  TradePick,
  TradeReview,
  TradeSide,
  WaiverClaim,
  WaiverTeam,
  WaiverType,
  WeekForecast,
  WeekState,
};

/** Which players to list. Left-out fields mean "any". */
export interface PlayerFilters {
  search: string;
  position: Position | "";
  availability: "available" | "all";
  /** "draft": the order an automatic draft pick goes by. */
  sort: "points" | "average" | "draft" | "name";
}

export const PLAYER_PAGE_SIZE = 50;

/** What a reaction is put on: an item of the feed, or a comment under one. */
/**
 * What the server says changed in a league. "league": anything in it may
 * have. "feed": only what members wrote in its feed. "stats": NBA games or
 * stat lines, which moves scores.
 */
export type LiveEvent = "league" | "feed" | "stats";
const LIVE_EVENTS: readonly string[] = ["league", "feed", "stats"];

export interface LiveHandlers {
  /** The server has said the stream is open. */
  onReady(): void;
  onChange(what: LiveEvent): void;
  /** Something arrived, if only a ping: the stream is alive. */
  onHeard(): void;
  /**
   * The stream broke. The browser opens it again by itself, unless `gone`:
   * then the server refused it or could not be reached, and it stays shut.
   */
  onDown(gone: boolean): void;
}

export type ReactionTarget = { itemId: number } | { commentId: number };

/** A JSON schema as far as the reference page reads one. */
export interface OpenApiSchema {
  $ref?: string;
  type?: string | string[];
  nullable?: boolean;
  description?: string;
  enum?: unknown[];
  items?: OpenApiSchema;
  properties?: Record<string, OpenApiSchema>;
  required?: string[];
  additionalProperties?: boolean | OpenApiSchema;
  anyOf?: OpenApiSchema[];
  oneOf?: OpenApiSchema[];
  allOf?: OpenApiSchema[];
}

interface OpenApiContent {
  content?: Record<string, { schema?: OpenApiSchema }>;
}

interface OpenApiOperation {
  tags?: string[];
  summary?: string;
  description?: string;
  security?: unknown[];
  parameters?: {
    name: string;
    in: string;
    required?: boolean;
    description?: string;
    schema?: OpenApiSchema;
  }[];
  requestBody?: OpenApiContent;
  responses?: Record<string, OpenApiContent & { description?: string }>;
}

/** The server's description of its own API, as far as the reference page reads it. */
export interface OpenApiDocument {
  paths: Record<
    string,
    Partial<Record<"get" | "post" | "put" | "patch" | "delete", OpenApiOperation>>
  >;
  components?: { schemas?: Record<string, OpenApiSchema> };
}

/** A request that did not succeed. `message` is fit to show to the person. */
export class ApiError extends Error {
  override readonly name = "ApiError";

  constructor(
    /** HTTP status, or 0 when the server could not be reached at all. */
    readonly status: number,
    readonly code: ErrorCode | "unreachable",
    message: string,
    /** The auth library's own code for the failure, such as "INVALID_TOKEN". */
    readonly authCode?: string,
  ) {
    super(message);
  }
}

async function send(
  method: string,
  url: string,
  body?: unknown,
  extra: Record<string, string> = {},
): Promise<Response> {
  const headers = {
    ...(body === undefined ? {} : { "content-type": "application/json" }),
    ...extra,
  };
  try {
    return await fetch(url, {
      method,
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, "unreachable", "Can't reach the server. Check your connection.");
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await send(method, `/api/v1${path}`, body);
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = (data as ErrorBody | null)?.error;
    throw new ApiError(
      res.status,
      error?.code ?? "internal_error",
      error?.message ?? "Something went wrong. Try again.",
    );
  }
  return data as T;
}

/**
 * Accounts are served by the auth library under /api/auth, with its own
 * error shape: `{ code, message }`.
 */
async function authRequest(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
): Promise<void> {
  const res = await send(method, `/api/auth${path}`, body, headers);
  if (res.ok) return;
  const data = (await res.json().catch(() => null)) as { code?: string; message?: string } | null;
  const message =
    res.status === 429
      ? "Too many tries. Wait a little, then try again."
      : (data?.message ?? "Something went wrong. Try again.");
  throw new ApiError(
    res.status,
    res.status === 401 ? "unauthenticated" : "invalid_request",
    message,
    data?.code,
  );
}

export const api = {
  /** `inviteCode` is the code of the invite link the person came from, if any. */
  signUp: (input: { name: string; email: string; password: string }, inviteCode?: string) =>
    authRequest(
      "POST",
      "/sign-up/email",
      input,
      inviteCode ? { "x-invite-code": inviteCode } : undefined,
    ),
  signIn: (input: { email: string; password: string }) =>
    authRequest("POST", "/sign-in/email", input),
  signOut: () => authRequest("POST", "/sign-out", {}),

  /** Emails the confirmation link again. For the signed-in person's own address. */
  sendVerificationEmail: (email: string) =>
    authRequest("POST", "/send-verification-email", { email }),
  /** Confirms the address a link was sent to. `token` comes from that link. */
  verifyEmail: (token: string) =>
    authRequest("GET", `/verify-email?token=${encodeURIComponent(token)}`),
  /** Emails a reset link if the address has an account. Succeeds either way. */
  requestPasswordReset: (email: string) =>
    authRequest("POST", "/request-password-reset", { email }),
  /** Sets a new password. `token` comes from the reset link. */
  resetPassword: (token: string, newPassword: string) =>
    authRequest("POST", "/reset-password", { token, newPassword }),

  /** Changes the display name other people see. */
  updateName: (name: string) => authRequest("POST", "/update-user", { name }),
  /** Needs the current password. Signs the account out everywhere but here. */
  /** Asks to change the address the account signs in with. The password is checked first. */
  changeEmail: (newEmail: string, password: string) =>
    authRequest("POST", "/change-email", { newEmail, password }),
  changePassword: (currentPassword: string, newPassword: string) =>
    authRequest("POST", "/change-password", {
      currentPassword,
      newPassword,
      revokeOtherSessions: true,
    }),

  instance: () => request<Instance>("GET", "/instance"),
  /** The API's description of itself, which is not under /api/v1. */
  openapi: async (): Promise<OpenApiDocument> => {
    const res = await send("GET", "/api/openapi.json");
    if (!res.ok) throw new ApiError(res.status, "internal_error", "Could not load the reference.");
    return (await res.json()) as OpenApiDocument;
  },

  me: () => request<Me>("GET", "/me"),
  tokens: () => request<ApiToken[]>("GET", "/me/tokens"),
  /** `leagueId` makes a token good for that league only; null for every league. */
  createToken: (name: string, access: TokenAccess, leagueId: number | null) =>
    request<NewApiToken>("POST", "/me/tokens", { name, access, leagueId }),
  revokeToken: (tokenId: number) => request<void>("DELETE", `/me/tokens/${tokenId}`),
  emailChoices: () => request<EmailChoices>("GET", "/me/emails"),
  setEmailChoices: (changes: Partial<EmailChoices>) =>
    request<EmailChoices>("PUT", "/me/emails", changes),

  leagues: async () => (await request<{ leagues: LeagueSummary[] }>("GET", "/leagues")).leagues,
  league: (id: number) => request<League>("GET", `/leagues/${id}`),
  createLeague: (input: NewLeague) => request<League>("POST", "/leagues", input),
  updateLeague: (id: number, changes: LeagueChanges) =>
    request<League>("PATCH", `/leagues/${id}`, changes),
  deleteLeague: (id: number) => request<void>("DELETE", `/leagues/${id}`),
  resetInviteCode: (id: number) => request<League>("POST", `/leagues/${id}/invite-code`),
  /** Answers with the new season's league. */
  startNextSeason: (id: number) => request<League>("POST", `/leagues/${id}/next-season`),
  renameTeam: (leagueId: number, teamId: number, name: string) =>
    request<League>("PATCH", `/leagues/${leagueId}/teams/${teamId}`, { name }),
  removeTeam: (leagueId: number, teamId: number) =>
    request<void>("DELETE", `/leagues/${leagueId}/teams/${teamId}`),

  /** One page of the NBA's players as the league sees them, starting at `offset`. */
  players: (leagueId: number, filters: PlayerFilters, offset: number) => {
    const query = new URLSearchParams({
      availability: filters.availability,
      sort: filters.sort,
      limit: String(PLAYER_PAGE_SIZE),
      offset: String(offset),
    });
    if (filters.search.trim()) query.set("search", filters.search.trim());
    if (filters.position) query.set("position", filters.position);
    return request<LeaguePlayerList>("GET", `/leagues/${leagueId}/players?${query}`);
  },
  /** One player: his seasons, the games of one (the latest unless `season` says) and what is next. */
  player: (leagueId: number, playerId: number, season?: number) =>
    request<PlayerDetail>(
      "GET",
      `/leagues/${leagueId}/players/${playerId}${season === undefined ? "" : `?season=${season}`}`,
    ),
  /** Gives a player his positions in the league, or with `null` goes back to the data source's. */
  setPositions: (leagueId: number, playerId: number, positions: Position[] | null) =>
    request<PlayerDetail>("PUT", `/leagues/${leagueId}/players/${playerId}/positions`, {
      positions,
    }),
  team: (leagueId: number, teamId: number) =>
    request<TeamRoster>("GET", `/leagues/${leagueId}/teams/${teamId}`),
  addPlayer: (leagueId: number, teamId: number, playerId: number) =>
    request<TeamRoster>("POST", `/leagues/${leagueId}/teams/${teamId}/players`, { playerId }),
  dropPlayer: (leagueId: number, teamId: number, playerId: number) =>
    request<TeamRoster>("DELETE", `/leagues/${leagueId}/teams/${teamId}/players/${playerId}`),
  setKeepers: (leagueId: number, teamId: number, playerIds: number[]) =>
    request<TeamRoster>("PUT", `/leagues/${leagueId}/teams/${teamId}/keepers`, { playerIds }),

  /** A team's lineup for a week, named by its Monday. Without one, the current week. */
  lineup: (leagueId: number, teamId: number, week?: string) =>
    request<TeamLineup>(
      "GET",
      `/leagues/${leagueId}/teams/${teamId}/lineup${week ? `?week=${week}` : ""}`,
    ),
  /** Locks a player's latest game into a slot of this week's lineup. It cannot be undone. */
  lockGame: (
    leagueId: number,
    teamId: number,
    lock: { playerId: number; gameId: number; slot: LineupSlot },
  ) => request<TeamLineup>("POST", `/leagues/${leagueId}/teams/${teamId}/lineup/locks`, lock),
  /** Every team's total for the current week. */
  scores: (leagueId: number) => request<LeagueScores>("GET", `/leagues/${leagueId}/scores`),

  /** The season's weeks and matchups. `weeks` is empty until the schedule is made. */
  schedule: (leagueId: number) => request<LeagueSchedule>("GET", `/leagues/${leagueId}/schedule`),
  createSchedule: (leagueId: number, input: NewSchedule) =>
    request<LeagueSchedule>("POST", `/leagues/${leagueId}/schedule`, input),
  discardSchedule: (leagueId: number) => request<void>("DELETE", `/leagues/${leagueId}/schedule`),
  matchup: (leagueId: number, matchupId: number) =>
    request<MatchupDetail>("GET", `/leagues/${leagueId}/matchups/${matchupId}`),
  /** How the open week is likely to end: expected scores and each matchup's chances. */
  forecast: (leagueId: number) => request<WeekForecast>("GET", `/leagues/${leagueId}/forecast`),
  forecastRecord: (leagueId: number) =>
    request<ForecastRecord>("GET", `/leagues/${leagueId}/forecast/record`),
  standings: (leagueId: number) =>
    request<LeagueStandings>("GET", `/leagues/${leagueId}/standings`),
  /** How every season of the league ended, and what its people have done in them. */
  history: (leagueId: number) => request<LeagueHistory>("GET", `/leagues/${leagueId}/history`),

  draft: (leagueId: number) => request<LeagueDraft>("GET", `/leagues/${leagueId}/draft`),
  /** Sets the draft up, or changes its settings before it starts. */
  setUpDraft: (leagueId: number, settings: DraftSettings) =>
    request<LeagueDraft>("PUT", `/leagues/${leagueId}/draft`, settings),
  removeDraft: (leagueId: number) => request<LeagueDraft>("DELETE", `/leagues/${leagueId}/draft`),
  /** The first round's order. Without one, a new order is drawn. */
  setDraftOrder: (leagueId: number, teamIds?: number[]) =>
    request<LeagueDraft>("PUT", `/leagues/${leagueId}/draft/order`, { teamIds }),
  /** The reverse of how last season ended: whoever finished last picks first. */
  orderDraftByLastSeason: (leagueId: number) =>
    request<LeagueDraft>("PUT", `/leagues/${leagueId}/draft/order`, { by: "last_season" }),
  runDraft: (leagueId: number, action: "start" | "pause" | "resume") =>
    request<LeagueDraft>("POST", `/leagues/${leagueId}/draft/${action}`),
  /** Drafts a player with the pick that is up, which the caller names so a late click cannot spend a later one. */
  draftPlayer: (leagueId: number, playerId: number, pick: number) =>
    request<LeagueDraft>("POST", `/leagues/${leagueId}/draft/picks`, { playerId, pick }),
  undoDraftPick: (leagueId: number) =>
    request<LeagueDraft>("DELETE", `/leagues/${leagueId}/draft/picks/last`),
  setAutopick: (leagueId: number, teamId: number, on: boolean) =>
    request<LeagueDraft>("PUT", `/leagues/${leagueId}/teams/${teamId}/draft/autopick`, { on }),
  draftQueue: (leagueId: number, teamId: number) =>
    request<DraftQueue>("GET", `/leagues/${leagueId}/teams/${teamId}/draft/queue`),
  setDraftQueue: (leagueId: number, teamId: number, playerIds: number[]) =>
    request<DraftQueue>("PUT", `/leagues/${leagueId}/teams/${teamId}/draft/queue`, { playerIds }),

  /** The trades the viewer may see: their own team's offers and every agreed trade. */
  trades: (leagueId: number) => request<LeagueTrades>("GET", `/leagues/${leagueId}/trades`),
  /** Who owns each draft pick that can be traded now. */
  picks: async (leagueId: number) =>
    (await request<LeaguePicks>("GET", `/leagues/${leagueId}/picks`)).seasons,
  proposeTrade: (leagueId: number, trade: NewTrade) =>
    request<Trade>("POST", `/leagues/${leagueId}/trades`, trade),
  acceptTrade: (leagueId: number, tradeId: number, dropPlayerIds: number[]) =>
    request<Trade>("POST", `/leagues/${leagueId}/trades/${tradeId}/accept`, { dropPlayerIds }),
  declineTrade: (leagueId: number, tradeId: number) =>
    request<Trade>("POST", `/leagues/${leagueId}/trades/${tradeId}/decline`),
  withdrawTrade: (leagueId: number, tradeId: number) =>
    request<Trade>("DELETE", `/leagues/${leagueId}/trades/${tradeId}`),
  /** The commissioner's answer to a trade that waits for it. */
  decideTrade: (leagueId: number, tradeId: number, answer: "approve" | "reject") =>
    request<Trade>("POST", `/leagues/${leagueId}/trades/${tradeId}/${answer}`),
  /** Votes against a trade the league reviews, or takes the vote back. */
  vetoTrade: (leagueId: number, tradeId: number, veto: boolean) =>
    request<Trade>("PUT", `/leagues/${leagueId}/trades/${tradeId}/veto`, { veto }),

  /** The waiver order and budgets, and the viewer's own claims. */
  waivers: (leagueId: number) => request<LeagueWaivers>("GET", `/leagues/${leagueId}/waivers`),
  claimPlayer: (leagueId: number, claim: NewClaim) =>
    request<LeagueWaivers>("POST", `/leagues/${leagueId}/waivers/claims`, claim),
  changeClaim: (leagueId: number, claimId: number, changes: ClaimChanges) =>
    request<LeagueWaivers>("PATCH", `/leagues/${leagueId}/waivers/claims/${claimId}`, changes),
  cancelClaim: (leagueId: number, claimId: number) =>
    request<LeagueWaivers>("DELETE", `/leagues/${leagueId}/waivers/claims/${claimId}`),
  /** Puts the viewer's pending claims in this order, the one wanted most first. */
  orderClaims: (leagueId: number, claimIds: number[]) =>
    request<LeagueWaivers>("PUT", `/leagues/${leagueId}/waivers/claims/order`, { claimIds }),
  /** The commissioner's: the league's teams in the order they are served. */
  setWaiverOrder: (leagueId: number, teamIds: number[]) =>
    request<LeagueWaivers>("PUT", `/leagues/${leagueId}/waivers/order`, { teamIds }),
  /** The commissioner's: what a team has left to bid with. */
  setWaiverBudget: (leagueId: number, teamId: number, faabLeft: number) =>
    request<LeagueWaivers>("PUT", `/leagues/${leagueId}/waivers/teams/${teamId}/budget`, {
      faabLeft,
    }),

  /**
   * Holds a stream open on which the server says when the league changed.
   * Returns how to close it, or null in a browser that cannot hold one.
   */
  watchLeague(leagueId: number, handlers: LiveHandlers): (() => void) | null {
    if (typeof EventSource === "undefined") return null;
    const source = new EventSource(`/api/v1/leagues/${leagueId}/events`);
    source.addEventListener("ready", () => {
      handlers.onHeard();
      handlers.onReady();
    });
    source.addEventListener("ping", () => handlers.onHeard());
    source.addEventListener("change", (event) => {
      handlers.onHeard();
      let what: unknown;
      try {
        what = (JSON.parse(event.data) as { what?: unknown }).what;
      } catch {
        return;
      }
      if (typeof what === "string" && LIVE_EVENTS.includes(what)) {
        handlers.onChange(what as LiveEvent);
      }
    });
    source.onerror = () => handlers.onDown(source.readyState === EventSource.CLOSED);
    return () => source.close();
  },

  /** A page of the league's feed, newest first. `before` is the page before's `nextBefore`. */
  feed: (leagueId: number, before?: string) =>
    request<LeagueFeed>(
      "GET",
      `/leagues/${leagueId}/feed${before ? `?before=${encodeURIComponent(before)}` : ""}`,
    ),
  /** One item with all of its comments. So do the calls below answer. */
  feedItem: (leagueId: number, itemId: number) =>
    request<FeedItem>("GET", `/leagues/${leagueId}/feed/items/${itemId}`),
  writePost: (leagueId: number, body: string) =>
    request<FeedItem>("POST", `/leagues/${leagueId}/feed/posts`, { body }),
  editPost: (leagueId: number, itemId: number, body: string) =>
    request<FeedItem>("PATCH", `/leagues/${leagueId}/feed/items/${itemId}`, { body }),
  editComment: (leagueId: number, commentId: number, body: string) =>
    request<FeedItem>("PATCH", `/leagues/${leagueId}/feed/comments/${commentId}`, { body }),
  removePost: (leagueId: number, itemId: number) =>
    request<void>("DELETE", `/leagues/${leagueId}/feed/items/${itemId}`),
  /** `replyTo` is the comment under the same item that this one answers. */
  writeComment: (leagueId: number, itemId: number, body: string, replyTo?: number) =>
    request<FeedItem>("POST", `/leagues/${leagueId}/feed/items/${itemId}/comments`, {
      body,
      ...(replyTo === undefined ? {} : { replyTo }),
    }),
  removeComment: (leagueId: number, commentId: number) =>
    request<FeedItem>("DELETE", `/leagues/${leagueId}/feed/comments/${commentId}`),
  /** Puts an emoji on an item or a comment, or takes the viewer's own off again. */
  react: (leagueId: number, target: ReactionTarget, emoji: string, on: boolean) =>
    request<FeedItem>(
      on ? "PUT" : "DELETE",
      `/leagues/${leagueId}/feed/${
        "commentId" in target ? `comments/${target.commentId}` : `items/${target.itemId}`
      }/reactions/${encodeURIComponent(emoji)}`,
    ),

  setCommissioner: (leagueId: number, userId: string) =>
    request<League>("PUT", `/leagues/${leagueId}/commissioner`, { userId }),
  /** Puts out the link that hands a team over, or with `on` false takes it back. */
  offerTeam: (leagueId: number, teamId: number, on: boolean) =>
    request<League>(on ? "POST" : "DELETE", `/leagues/${leagueId}/teams/${teamId}/handover`),
  handover: (code: string) => request<Handover>("GET", `/handovers/${encodeURIComponent(code)}`),
  acceptHandover: (code: string) =>
    request<League>("POST", `/handovers/${encodeURIComponent(code)}/accept`),
  invite: (code: string) => request<Invite>("GET", `/invites/${encodeURIComponent(code)}`),
  join: (code: string, teamName: string) =>
    request<League>("POST", `/invites/${encodeURIComponent(code)}/join`, { teamName }),
};
