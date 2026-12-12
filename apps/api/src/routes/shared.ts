// Pieces every group of routes uses: path parameters, response helpers and
// the check that someone is signed in.
import { z } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import type { SessionUser } from "../auth.ts";
import { type AppEnv, errorBody, errorResponse } from "../http.ts";
import { isDay } from "../leagues/weeks.ts";

export type GetUser = (headers: Headers) => Promise<SessionUser | null>;

/** Refuses a request nobody is signed in for, and hands the user to the handler. */
export const createRequireUser = (getUser: GetUser) =>
  createMiddleware<AppEnv>(async (c, next) => {
    // An API token has been looked up already, before any route.
    const user = c.get("tokenUser") ?? (await getUser(c.req.raw.headers));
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

/** Marks a route as needing the session cookie or an API token in the OpenAPI document. */
export const signedIn = [{ session: [] }, { token: [] }];
/** Marks a route as needing the session cookie: a token will not do. */
export const signedInHere = [{ session: [] }];
export const unauthenticated = errorResponse("Nobody is signed in.");
export const invalid = errorResponse("The request failed validation.");
export const noLeague = errorResponse("No such league, or you do not have a team in it.");

export const TradeReviewSchema = z.enum(["none", "commissioner", "league"]).openapi("TradeReview", {
  description:
    'Who has to let a trade through once two teams have agreed on it. "none": nobody, it happens at once. "commissioner": the commissioner approves or rejects it. "league": it waits, and goes through unless enough of the other teams vote against it.',
});
export const TiebreakerSchema = z.enum(["points", "head_to_head"]).openapi("Tiebreaker", {
  description:
    'What separates teams with the same share of games won in the standings. "points": the points they scored. "head_to_head": first their games against each other, then points.',
});
export const WaiverTypeSchema = z.enum(["none", "rolling", "faab"]).openapi("WaiverType", {
  description:
    'How players nobody has are shared out. "none": they are not; the first team to add a player gets him. "rolling": by a priority order, and a team that wins a claim goes to the back of it. "faab": by blind bids out of a budget for the season, the highest winning and the priority order deciding between equal bids.',
});
export const FreeAgentRuleSchema = z.enum(["open", "claims"]).openapi("FreeAgentRule", {
  description:
    'How a player who is not on waivers is picked up. "open": at once, by the first team to add him. "claims": by a claim, settled with the rest at the next daily run.',
});
export const WaiverDays = z.number().int().min(0).max(7).openapi({ example: 2 });
export const WaiverHour = z.number().int().min(0).max(23).openapi({ example: 8 });
export const TradeDeadline = z
  .string()
  .refine(isDay, "Not a day.")
  .openapi({ example: "2027-02-11", format: "date" });
export const FaabBudget = z.number().int().min(0).max(10000).openapi({ example: 100 });
export const TradeReviewHours = z.number().int().min(1).max(168).openapi({ example: 24 });
