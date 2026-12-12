// Which emails the signed-in person gets about their leagues.
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../http.ts";
import type { EmailSettingsService } from "../notices/settings.ts";
import {
  body,
  createRequireUser,
  type GetUser,
  invalid,
  json,
  signedIn,
  unauthenticated,
} from "./shared.ts";

export interface EmailRouteDeps {
  getUser: GetUser;
  emails: EmailSettingsService;
}

const choices = {
  onTheClock: z.boolean().openapi({
    description:
      "When it is your pick in a draft that gives ten minutes or more for one. Not sent when your own request put you on the clock.",
  }),
  tradeOffer: z.boolean().openapi({ description: "When another team offers yours a trade." }),
  claimsSettled: z.boolean().openapi({
    description: "When a waiver run settles claims of yours: whom you got and whom you did not.",
  }),
  tradeNews: z.boolean().openapi({
    description:
      "When the other team answers an offer of yours, and when a trade your team agreed on goes through or is stopped. Not sent for what you did yourself.",
  }),
  comments: z.boolean().openapi({
    description: "When someone else comments on a post you wrote in a league's feed.",
  }),
};

const EmailChoicesSchema = z.object(choices).openapi("EmailChoices", {
  description:
    "The emails a person gets about their leagues. All are on until turned off. They go only to an address that has been confirmed, and only from an installation that can send email.",
});

export function registerEmailRoutes(app: OpenAPIHono<AppEnv>, { getUser, emails }: EmailRouteDeps) {
  const requireUser = createRequireUser(getUser);

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/emails",
      tags: ["account"],
      summary: "Which emails you get",
      security: signedIn,
      middleware: [requireUser] as const,
      responses: {
        200: { description: "Your choices.", content: json(EmailChoicesSchema) },
        401: unauthenticated,
      },
    }),
    async (c) => c.json(await emails.get(c.get("user")), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/emails",
      tags: ["account"],
      summary: "Choose which emails you get",
      description: "Changes the ones named and leaves the rest as they were.",
      security: signedIn,
      middleware: [requireUser] as const,
      request: { body: body(z.object(choices).partial()) },
      responses: {
        200: { description: "Your choices as they are now.", content: json(EmailChoicesSchema) },
        400: invalid,
        401: unauthenticated,
      },
    }),
    async (c) => c.json(await emails.set(c.get("user"), c.req.valid("json")), 200),
  );
}
