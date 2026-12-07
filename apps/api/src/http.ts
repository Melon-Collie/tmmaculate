// What every route shares: the error shape and the request context.
import type { HttpBindings } from "@hono/node-server";
import { z } from "@hono/zod-openapi";
import type { SessionUser } from "./auth.ts";
import type { ErrorBody, ErrorCode } from "./contract.ts";

export type AppEnv = {
  /** Filled in when served by Node's HTTP server. In tests there is no `env` at all. */
  Bindings: Partial<HttpBindings>;
  Variables: {
    /** Set by `requireUser` on routes that need someone signed in. */
    user: SessionUser;
    /** Whose API token the request carries, when it carries one instead of a session. */
    tokenUser?: SessionUser;
  };
};

/** Every non-2xx response from the API has this shape. */
export const ErrorSchema = z
  .object({
    error: z.object({
      code: z.enum([
        "invalid_request",
        "unauthenticated",
        "forbidden",
        "not_found",
        "conflict",
        "rate_limited",
        "internal_error",
      ]),
      /** Written for people; safe to show as is. */
      message: z.string(),
      /** Present for `invalid_request`: one entry per failed field. */
      issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    }),
  })
  .openapi("Error");

export type ApiError = ErrorBody;

export const STATUS_OF = {
  invalid_request: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  internal_error: 500,
} as const satisfies Record<ErrorCode, number>;

export function errorBody(code: ErrorCode, message: string): ApiError {
  return { error: { code, message } };
}

/** An error response for a route definition. */
export function errorResponse(description: string) {
  return { description, content: { "application/json": { schema: ErrorSchema } } };
}
