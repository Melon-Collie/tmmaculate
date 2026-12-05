import { z } from "zod";
import { PROVIDER_IDS } from "./providers/index.ts";

const EnvSchema = z.object({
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
   * Where NBA data comes from. "none" (the default) fetches nothing: no
   * provider is contacted unless the operator chooses one.
   */
  STATS_PROVIDER: z.enum(["none", ...PROVIDER_IDS]).default("none"),
  /** How often to refresh games that are in progress. */
  LIVE_POLL_SECONDS: z.coerce.number().int().min(10).max(3600).default(30),
});

export type Env = Omit<z.infer<typeof EnvSchema>, "APP_URL"> & { APP_URL: string };

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  // Origins never end in a slash, and both settings are compared with them.
  const origin = (url: string) => new URL(url).origin;
  return {
    ...parsed.data,
    APP_URL: origin(parsed.data.APP_URL ?? `http://localhost:${parsed.data.PORT}`),
    TRUSTED_ORIGINS: parsed.data.TRUSTED_ORIGINS.map(origin),
  };
}
