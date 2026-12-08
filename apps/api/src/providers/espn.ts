import type { NbaStatKey, StatLine } from "@tmmaculate/scoring";
import { z } from "zod";
import { createGetJson, type GetJson } from "./http.ts";
import {
  type GameStage,
  type GameStatus,
  type InjuryStatus,
  type ProviderBoxScore,
  ProviderError,
  type ProviderGame,
  type ProviderInjury,
  type ProviderPlayer,
  type ProviderPlayerLine,
  type ProviderSeason,
  type ProviderTeam,
  type StatsProvider,
} from "./types.ts";

// ESPN's site API is undocumented and unofficial. It needs no key, but ESPN
// can change or block it without notice and its terms of use do not permit
// automated access. See docs/architecture.md before relying on it.
const BASE_URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";

// The schemas below describe only the fields this adapter reads. Anything else
// in ESPN's (large) responses is ignored, so additions on their side are
// harmless and a removal or rename fails loudly as "invalid_response".

const StatusSchema = z.object({
  type: z.object({ name: z.string(), state: z.string() }),
  period: z.number().optional(),
  displayClock: z.string().optional(),
});

const TeamsSchema = z.object({
  sports: z
    .array(
      z.object({
        leagues: z
          .array(
            z.object({
              teams: z.array(
                z.object({
                  team: z.object({
                    id: z.string(),
                    abbreviation: z.string(),
                    location: z.string(),
                    name: z.string(),
                  }),
                }),
              ),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
});

const RosterSchema = z.object({
  athletes: z.array(
    z.object({
      id: z.string(),
      fullName: z.string(),
      jersey: z.string().optional(),
      position: z.object({ abbreviation: z.string().optional() }).optional(),
      dateOfBirth: z.string().optional(),
    }),
  ),
});

const CompetitorSchema = z.object({
  homeAway: z.enum(["home", "away"]),
  team: z.object({ id: z.string() }),
  score: z.string().optional(),
});

const ScoreboardSchema = z.object({
  leagues: z
    .array(
      z.object({
        season: z.object({ year: z.number().int(), startDate: z.string(), endDate: z.string() }),
      }),
    )
    .min(1),
  events: z.array(
    z.object({
      id: z.string(),
      date: z.string(),
      season: z.object({ year: z.number().int(), type: z.number() }),
      status: StatusSchema,
      competitions: z
        .array(
          z.object({
            type: z.object({ abbreviation: z.string().optional() }).optional(),
            competitors: z.array(CompetitorSchema),
          }),
        )
        .min(1),
    }),
  ),
});

const SummarySchema = z.object({
  header: z.object({
    competitions: z.array(z.object({ status: StatusSchema })).min(1),
  }),
  boxscore: z.object({
    // Absent until shortly before tip-off.
    players: z
      .array(
        z.object({
          team: z.object({ id: z.string() }),
          statistics: z.array(
            z.object({
              keys: z.array(z.string()),
              athletes: z.array(
                z.object({
                  // A player ESPN has since dropped keeps his row and loses his id.
                  athlete: z.object({
                    id: z.string().optional(),
                    displayName: z.string().optional(),
                  }),
                  starter: z.boolean().optional(),
                  didNotPlay: z.boolean().optional(),
                  stats: z.array(z.string()),
                }),
              ),
            }),
          ),
        }),
      )
      .optional(),
  }),
});

const InjuriesSchema = z.object({
  injuries: z.array(
    z.object({
      // The team.
      id: z.string(),
      injuries: z.array(
        z.object({
          status: z.string(),
          date: z.string().optional(),
          shortComment: z.string().optional(),
          type: z.object({ name: z.string().optional() }).optional(),
          details: z.object({ returnDate: z.string().optional() }).optional(),
          athlete: z.object({
            displayName: z.string(),
            links: z.array(z.object({ href: z.string().optional() })).optional(),
          }),
        }),
      ),
    }),
  ),
});

function parse<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ProviderError(
      "invalid_response",
      `ESPN ${what} response has an unexpected shape:\n${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}

/** A non-negative whole number, or a thrown "invalid_response". */
function count(text: string | undefined, what: string): number {
  if (text === undefined || !/^\d+$/.test(text)) {
    throw new ProviderError("invalid_response", `ESPN ${what} is not a count: "${text}"`);
  }
  return Number(text);
}

function toGameStatus(status: z.infer<typeof StatusSchema>): GameStatus {
  const { name, state } = status.type;
  if (name === "STATUS_POSTPONED") return "postponed";
  if (name === "STATUS_CANCELED") return "cancelled";
  if (state === "pre") return "scheduled";
  if (state === "in") return "live";
  if (state === "post") return "final";
  throw new ProviderError("invalid_response", `ESPN game status is unknown: ${name} (${state})`);
}

/** ESPN's season type numbers. 4 is the off-season, which has no games. */
const STAGES: Record<number, GameStage> = {
  1: "preseason",
  2: "regular",
  3: "playoffs",
  5: "play_in",
};

/** ESPN files the cup final under the regular season; only this marks it. */
const CUP_FINAL = "CC";
const ALL_STAR = "ALLSTAR";

function toGameStage(seasonType: number, competitionType: string | undefined, gameRef: string) {
  const stage = STAGES[seasonType];
  if (!stage) {
    throw new ProviderError(
      "invalid_response",
      `ESPN game ${gameRef} has an unknown season type: ${seasonType}`,
    );
  }
  return stage === "regular" && competitionType === CUP_FINAL ? "cup_final" : stage;
}

const easternDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });

function scoreboardUrl(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new TypeError(`Expected a day as YYYY-MM-DD, got "${day}"`);
  }
  return `${BASE_URL}/scoreboard?dates=${day.replaceAll("-", "")}`;
}

function toIsoUtc(text: string, what: string): string {
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    throw new ProviderError("invalid_response", `ESPN ${what} is not a date: "${text}"`);
  }
  return date.toISOString();
}

/** ESPN's abbreviations that differ from the standard NBA tricodes. */
const STANDARD_ABBREVIATIONS: Record<string, string> = {
  GS: "GSW",
  NO: "NOP",
  NY: "NYK",
  SA: "SAS",
  UTAH: "UTA",
  WSH: "WAS",
};

/** ESPN stat keys that hold a single count. */
const SINGLE_STATS: Record<string, NbaStatKey> = {
  points: "points",
  rebounds: "rebounds",
  offensiveRebounds: "offensiveRebounds",
  defensiveRebounds: "defensiveRebounds",
  assists: "assists",
  steals: "steals",
  blocks: "blocks",
  turnovers: "turnovers",
  fouls: "personalFouls",
};

/** ESPN stat keys that hold "made-attempted". */
const MADE_ATTEMPTED_STATS: Record<string, [made: NbaStatKey, attempted: NbaStatKey]> = {
  "fieldGoalsMade-fieldGoalsAttempted": ["fieldGoalsMade", "fieldGoalsAttempted"],
  "threePointFieldGoalsMade-threePointFieldGoalsAttempted": [
    "threePointersMade",
    "threePointersAttempted",
  ],
  "freeThrowsMade-freeThrowsAttempted": ["freeThrowsMade", "freeThrowsAttempted"],
};

const REQUIRED_STAT_KEYS = [...Object.keys(SINGLE_STATS), ...Object.keys(MADE_ATTEMPTED_STATS)];

/**
 * Turns one player's row into a stat line. ESPN sends the column order in
 * `keys` and each row as strings in that order, so columns are read by key,
 * never by position.
 */
function toStatLine(keys: string[], values: string[], player: string) {
  if (values.length !== keys.length) {
    throw new ProviderError(
      "invalid_response",
      `ESPN box score row for ${player} has ${values.length} values for ${keys.length} columns`,
    );
  }
  const stats: StatLine = {};
  let minutes: number | null = null;

  keys.forEach((key, i) => {
    const value = values[i];
    const single = SINGLE_STATS[key];
    const pair = MADE_ATTEMPTED_STATS[key];
    if (single) {
      stats[single] = count(value, `${key} for ${player}`);
    } else if (pair) {
      const [made, attempted] = (value ?? "").split("-");
      stats[pair[0]] = count(made, `${key} (made) for ${player}`);
      stats[pair[1]] = count(attempted, `${key} (attempted) for ${player}`);
    } else if (key === "minutes") {
      minutes = value !== undefined && /^\d+$/.test(value) ? Number(value) : null;
    }
  });

  return { stats, minutes };
}

const INJURY_STATUSES: Record<string, InjuryStatus> = {
  INJURY_STATUS_OUT: "out",
  INJURY_STATUS_DOUBTFUL: "doubtful",
  INJURY_STATUS_QUESTIONABLE: "questionable",
  INJURY_STATUS_PROBABLE: "probable",
  INJURY_STATUS_DAYTODAY: "day_to_day",
  INJURY_STATUS_SUSPENSION: "suspended",
};

/** The injuries feed has no athlete id field; it is only in the player-page link. */
function playerRefFromLinks(links: { href?: string | undefined }[] | undefined): string | null {
  for (const link of links ?? []) {
    const match = link.href?.match(/\/player\/_\/id\/(\d+)/);
    if (match?.[1]) return match[1];
  }
  return null;
}

export function createEspnProvider({
  getJson = createGetJson(),
}: {
  getJson?: GetJson;
} = {}): StatsProvider {
  return {
    id: "espn",

    async getTeams(): Promise<ProviderTeam[]> {
      const body = parse(TeamsSchema, await getJson(`${BASE_URL}/teams`), "teams");
      return body.sports.flatMap((sport) =>
        sport.leagues.flatMap((league) =>
          league.teams.map(({ team }) => ({
            ref: team.id,
            abbreviation: STANDARD_ABBREVIATIONS[team.abbreviation] ?? team.abbreviation,
            location: team.location,
            name: team.name,
          })),
        ),
      );
    },

    async getRoster(teamRef): Promise<ProviderPlayer[]> {
      const url = `${BASE_URL}/teams/${encodeURIComponent(teamRef)}/roster`;
      const body = parse(RosterSchema, await getJson(url), "roster");
      return body.athletes.map((athlete) => ({
        ref: athlete.id,
        fullName: athlete.fullName,
        teamRef,
        position: athlete.position?.abbreviation ?? null,
        jersey: athlete.jersey ?? null,
        birthDate: athlete.dateOfBirth?.slice(0, 10) ?? null,
        // A roster here says how long a player has been in the league, not where he was picked.
        draft: null,
      }));
    },

    async getSeason(day): Promise<ProviderSeason> {
      // Every scoreboard response describes the season its day falls in.
      const body = parse(ScoreboardSchema, await getJson(scoreboardUrl(day)), "scoreboard");
      const season = body.leagues[0]?.season;
      if (!season) throw new ProviderError("invalid_response", "ESPN scoreboard has no season");
      const toDay = (text: string, what: string) =>
        easternDay.format(new Date(toIsoUtc(text, `season ${what}`)));
      return {
        year: season.year,
        startDay: toDay(season.startDate, "start"),
        endDay: toDay(season.endDate, "end"),
      };
    },

    async getGames(day): Promise<ProviderGame[]> {
      const body = parse(ScoreboardSchema, await getJson(scoreboardUrl(day)), "scoreboard");

      return body.events.flatMap((event) => {
        const competition = event.competitions[0];
        const competitors = competition?.competitors ?? [];
        // All-Star games are between made-up teams and count for nothing.
        if (competition?.type?.abbreviation === ALL_STAR) return [];
        // Playoff and cup games are listed before their teams are decided,
        // with placeholder teams whose ids are negative. Leave those out; the
        // game appears once ESPN fills the teams in.
        if (competitors.some((c) => !/^\d+$/.test(c.team.id))) return [];

        const home = competitors.find((c) => c.homeAway === "home");
        const away = competitors.find((c) => c.homeAway === "away");
        if (!home || !away) {
          throw new ProviderError(
            "invalid_response",
            `ESPN game ${event.id} does not have one home and one away team`,
          );
        }
        const status = toGameStatus(event.status);
        const started = status === "live" || status === "final";
        return {
          ref: event.id,
          season: event.season.year,
          stage: toGameStage(event.season.type, competition?.type?.abbreviation, event.id),
          startsAt: toIsoUtc(event.date, `start time of game ${event.id}`),
          status,
          homeTeamRef: home.team.id,
          awayTeamRef: away.team.id,
          homeScore: started ? count(home.score, `home score of game ${event.id}`) : null,
          awayScore: started ? count(away.score, `away score of game ${event.id}`) : null,
          period: status === "live" ? (event.status.period ?? null) : null,
          clock: status === "live" ? (event.status.displayClock ?? null) : null,
        } satisfies ProviderGame;
      });
    },

    async getBoxScore(gameRef): Promise<ProviderBoxScore> {
      const url = `${BASE_URL}/summary?event=${encodeURIComponent(gameRef)}`;
      const body = parse(SummarySchema, await getJson(url), "game summary");
      const competition = body.header.competitions[0];
      if (!competition) {
        throw new ProviderError("invalid_response", `ESPN game ${gameRef} has no competition`);
      }
      const status = toGameStatus(competition.status);

      const players: ProviderPlayerLine[] = [];
      for (const team of body.boxscore.players ?? []) {
        for (const table of team.statistics) {
          const missing = REQUIRED_STAT_KEYS.filter((key) => !table.keys.includes(key));
          if (missing.length > 0) {
            throw new ProviderError(
              "invalid_response",
              `ESPN box score for game ${gameRef} is missing columns: ${missing.join(", ")}`,
            );
          }
          for (const row of table.athletes) {
            const { id, displayName: name } = row.athlete;
            // Without an id the row belongs to nobody we know, and nobody can
            // have him on a team: ESPN no longer lists him as a player at all.
            if (id === undefined || name === undefined) continue;
            // Players who have not entered the game have an empty row.
            const played = row.stats.length > 0;
            const { stats, minutes } = played
              ? toStatLine(table.keys, row.stats, name)
              : { stats: {}, minutes: null };
            players.push({
              playerRef: id,
              playerName: name,
              teamRef: team.team.id,
              starter: row.starter ?? false,
              didNotPlay: row.didNotPlay ?? !played,
              minutes,
              stats,
            });
          }
        }
      }

      return { gameRef, status, players };
    },

    async getInjuries(): Promise<ProviderInjury[]> {
      const body = parse(InjuriesSchema, await getJson(`${BASE_URL}/injuries`), "injuries");
      return body.injuries.flatMap((team) =>
        team.injuries.map((injury) => ({
          playerRef: playerRefFromLinks(injury.athlete.links),
          playerName: injury.athlete.displayName,
          teamRef: team.id,
          status: INJURY_STATUSES[injury.type?.name ?? ""] ?? "other",
          rawStatus: injury.status,
          comment: injury.shortComment ?? null,
          updatedAt: injury.date ? toIsoUtc(injury.date, "injury date") : null,
          expectedReturn: injury.details?.returnDate ?? null,
        })),
      );
    },
  };
}
