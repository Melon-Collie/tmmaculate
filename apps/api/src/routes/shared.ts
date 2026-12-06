// Pieces every group of routes uses: path parameters, response helpers and
// the check that someone is signed in.
import { z } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import type { SessionUser } from "../auth.ts";
import { type AppEnv, errorBody, errorResponse } from "../http.ts";

export type GetUser = (headers: Headers) => Promise<SessionUser | null>;

/** Refuses a request nobody is signed in for, and hands the user to the handler. */
export const createRequireUser = (getUser: GetUser) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const user = await getUser(c.req.raw.headers);
    if (!user) return c.json(errorBody("unauthenticated", "Sign in to do that."), 401);
    c.set("user", user);
    return next();
  });

export const leagueId = z.coerce
  .number()
  .int()
  .positive()
  .openapi({ param: { name: "leagueId", in: "path" }, example: 1 });
export const teamId = z.coerce
  .number()
  .int()
  .positive()
  .openapi({ param: { name: "teamId", in: "path" }, example: 1 });

export const json = <T extends z.ZodType>(schema: T) => ({ "application/json": { schema } });
export const body = <T extends z.ZodType>(schema: T) => ({ required: true, content: json(schema) });

/** Marks a route as needing the session cookie in the OpenAPI document. */
export const signedIn = [{ session: [] }];
export const unauthenticated = errorResponse("Nobody is signed in.");
export const invalid = errorResponse("The request failed validation.");
export const noLeague = errorResponse("No such league, or you do not have a team in it.");

export const TradeReviewSchema = z.enum(["none", "commissioner", "league"]).openapi("TradeReview", {
  description:
    'Who has to let a trade through once two teams have agreed on it. "none": nobody, it happens at once. "commissioner": the commissioner approves or rejects it. "league": it waits, and goes through unless enough of the other teams vote against it.',
});
export const TradeReviewHours = z.number().int().min(1).max(168).openapi({ example: 24 });
