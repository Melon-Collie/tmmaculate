import { z } from "zod";
import { PROVIDER_IDS } from "./providers/index.ts";

const EnvSchema = z
  .object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    /** Directory holding the built web app. When set, the API serves it too. */
    STATIC_DIR: z.string().min(1).optional(),
    /**
     * The address people open the app at, e.g. "https://fantasy.example.com".
     * Sign-in only works from this address. Defaults to http://localhost:PORT.
     */
    APP_URL: z.url({ protocol: /^https?$/ }).optional(),
    /** More addresses sign-in works from, comma-separated. For a dev server. */
    TRUSTED_ORIGINS: z
      .string()
      .default("")
      .transform((list) =>
        list
          .split(",")
          .map((origin) => origin.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.url({ protocol: /^https?$/ }))),
    /**
     * Addresses (or CIDR ranges) of the reverse proxies in front of the app,
     * comma-separated. Set it when there is one, so that sign-in attempts are
     * rate limited per visitor and not for everyone at once.
     */
    TRUSTED_PROXIES: z
      .string()
      .default("")
      .transform((list) =>
        list
          .split(",")
          .map((address) => address.trim())
          .filter(Boolean),
      ),
    /**
     * Signs session cookies. Optional: without it the app generates one on its
     * first start and keeps it in the database.
     */
    AUTH_SECRET: z.string().min(32).optional(),
    /**
     * Who can make an account. "open" (the default): anyone. "invite": only
     * someone with a league's invite link, and the first person to sign up
     * on a new installation.
     */
    SIGNUPS: z.enum(["open", "invite"]).default("open"),
    /**
     * Where NBA data comes from. "none" (the default) fetches nothing: no
     * provider is contacted unless the operator chooses one.
     */
    STATS_PROVIDER: z.enum(["none", ...PROVIDER_IDS]).default("none"),
    /** The operator's own key, for STATS_PROVIDER=balldontlie. */
    BALLDONTLIE_API_KEY: z.string().min(1).optional(),
    /** What that key's plan allows: 5 on the free plan, 60 on ALL-STAR, 600 on GOAT. */
    BALLDONTLIE_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).max(6000).default(60),
    /**
     * How many seasons before the current one to load as well. The draft
     * ranks players on this season and the two before it.
     */
    HISTORY_SEASONS: z.coerce.number().int().min(0).max(5).default(2),
    /** How often to refresh games that are in progress. */
    LIVE_POLL_SECONDS: z.coerce.number().int().min(10).max(3600).default(30),
    /**
     * The mail server to send through. Without it, addresses are not verified
     * and passwords cannot be reset (in development, emails are printed to the
     * log instead).
     */
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    /**
     * "tls", "starttls" or "none". Defaults to "tls" on port 465 and to
     * "starttls" on any other, which refuses a server that will not encrypt.
     */
    SMTP_SECURITY: z.enum(["tls", "starttls", "none"]).optional(),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    /** Who emails come from: "tmmaculate <no-reply@example.com>" or a bare address. */
    EMAIL_FROM: z
      .string()
      .regex(/^(?:[^<>@]*<[^\s<>@]+@[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+)$/, {
        error:
          'Must be an email address, or a name and an address like "tmmaculate <no-reply@example.com>"',
      })
      .optional(),
    NODE_ENV: z.string().optional(),
  })
  .refine((env) => env.STATS_PROVIDER !== "balldontlie" || env.BALLDONTLIE_API_KEY, {
    path: ["BALLDONTLIE_API_KEY"],
    error: "Required when STATS_PROVIDER is balldontlie: your key from balldontlie.io",
  })
  .refine((env) => !env.SMTP_HOST || env.EMAIL_FROM, {
    path: ["EMAIL_FROM"],
    error: "Required when SMTP_HOST is set: the address emails come from",
  })
  .refine((env) => Boolean(env.SMTP_USER) === Boolean(env.SMTP_PASSWORD), {
    path: ["SMTP_PASSWORD"],
    error: "Set SMTP_USER and SMTP_PASSWORD together, or neither",
  });

type Parsed = z.infer<typeof EnvSchema>;

export type Env = Omit<Parsed, "APP_URL" | "SMTP_SECURITY"> & {
  APP_URL: string;
  SMTP_SECURITY: NonNullable<Parsed["SMTP_SECURITY"]>;
};

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // A variable set to nothing (as compose does for one the operator left out)
  // means the same as one that is not set.
  const set = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ""));
  const parsed = EnvSchema.safeParse(set);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  // Origins never end in a slash, and both settings are compared with them.
  const origin = (url: string) => new URL(url).origin;
  return {
    ...parsed.data,
    APP_URL: origin(parsed.data.APP_URL ?? `http://localhost:${parsed.data.PORT}`),
    TRUSTED_ORIGINS: parsed.data.TRUSTED_ORIGINS.map(origin),
    SMTP_SECURITY:
      parsed.data.SMTP_SECURITY ?? (parsed.data.SMTP_PORT === 465 ? "tls" : "starttls"),
  };
}
