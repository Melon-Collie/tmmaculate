import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api, type Me } from "./api.ts";

const ME = ["me"] as const;

/** The signed-in person: `undefined` while finding out, `null` when nobody is. */
export function useMe() {
  return useQuery({
    queryKey: ME,
    queryFn: async (): Promise<Me | null> => {
      try {
        return await api.me();
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

const INSTANCE = ["instance"] as const;

/** Whether this installation can send email. False until known. */
export function useEmailEnabled(): boolean {
  const instance = useQuery({ queryKey: INSTANCE, queryFn: api.instance, staleTime: Infinity });
  return instance.data?.emailEnabled ?? false;
}

/**
 * Whether making an account here takes a league's invite link. False until
 * known, so nobody is turned away by a page that is still loading.
 */
export function useSignUpByInvite(): boolean {
  const instance = useQuery({ queryKey: INSTANCE, queryFn: api.instance, staleTime: Infinity });
  return instance.data?.signUp === "invite";
}

/**
 * The code of the link a `next` path leads back to, if it is one that
 * invites: a league's invite link, or one that hands a team over.
 */
export function inviteCodeOf(next: string): string | undefined {
  return /^\/(?:join|take-over)\/([^/?#]+)/.exec(next)?.[1];
}

/** Call after signing in, up or out, so that nothing from before is shown. */
export function useSessionChanged() {
  const queryClient = useQueryClient();
  return async () => {
    const kept: unknown[] = [ME[0], INSTANCE[0]];
    queryClient.removeQueries({ predicate: (query) => !kept.includes(query.queryKey[0]) });
    await queryClient.invalidateQueries({ queryKey: ME });
  };
}

/**
 * Where to go after signing in: the `next` the page was opened with, if it is
 * a path inside this app. Anything else (another site, "//host") is ignored.
 */
export function safeNext(next: string | null): string {
  return next?.startsWith("/") && !next.startsWith("//") ? next : "/";
}
