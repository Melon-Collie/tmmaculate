// Every call the web app makes to the API. Body types come from the API's own
// contract, so a change there that this file does not follow fails typecheck.
import type {
  ErrorBody,
  ErrorCode,
  Instance,
  Invite,
  League,
  LeagueChanges,
  LeagueSummary,
  Me,
  NewLeague,
} from "@tmmaculate/api/contract";

export type { Instance, Invite, League, LeagueChanges, LeagueSummary, Me, NewLeague };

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

async function send(method: string, url: string, body?: unknown): Promise<Response> {
  try {
    return await fetch(url, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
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
async function authRequest(method: "GET" | "POST", path: string, body?: unknown): Promise<void> {
  const res = await send(method, `/api/auth${path}`, body);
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
  signUp: (input: { name: string; email: string; password: string }) =>
    authRequest("POST", "/sign-up/email", input),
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
  changePassword: (currentPassword: string, newPassword: string) =>
    authRequest("POST", "/change-password", {
      currentPassword,
      newPassword,
      revokeOtherSessions: true,
    }),

  instance: () => request<Instance>("GET", "/instance"),

  me: () => request<Me>("GET", "/me"),

  leagues: async () => (await request<{ leagues: LeagueSummary[] }>("GET", "/leagues")).leagues,
  league: (id: number) => request<League>("GET", `/leagues/${id}`),
  createLeague: (input: NewLeague) => request<League>("POST", "/leagues", input),
  updateLeague: (id: number, changes: LeagueChanges) =>
    request<League>("PATCH", `/leagues/${id}`, changes),
  deleteLeague: (id: number) => request<void>("DELETE", `/leagues/${id}`),
  resetInviteCode: (id: number) => request<League>("POST", `/leagues/${id}/invite-code`),
  renameTeam: (leagueId: number, teamId: number, name: string) =>
    request<League>("PATCH", `/leagues/${leagueId}/teams/${teamId}`, { name }),
  removeTeam: (leagueId: number, teamId: number) =>
    request<void>("DELETE", `/leagues/${leagueId}/teams/${teamId}`),

  invite: (code: string) => request<Invite>("GET", `/invites/${encodeURIComponent(code)}`),
  join: (code: string, teamName: string) =>
    request<League>("POST", `/invites/${encodeURIComponent(code)}/join`, { teamName }),
};
