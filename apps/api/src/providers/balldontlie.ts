import type { StatLine } from "@tmmaculate/scoring";
import { z } from "zod";
import type { GetJson } from "./http.ts";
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

// balldontlie (https://www.balldontlie.io) is a paid, documented API whose
// terms allow fantasy apps and keeping the data. Each operator needs a key of
// their own. Players, per-game stats and injuries need its ALL-STAR plan; the
// free plan has teams and games only. Its API is described at
// https://www.balldontlie.io/openapi/nba.yml, which this adapter follows.
const BASE_URL = "https://api.balldontlie.io/nba/v1";

/** The most rows one request can return. */
const PAGE_SIZE = 100;
/** Nothing this adapter asks for is longer than this; more means a cursor that never ends. */
const MAX_PAGES = 30;

// The schemas below describe only the fields this adapter reads. The API's
// description marks nearly every field optional, so what is needed is
// required here, and a response without it fails loudly as "invalid_response".

const TeamSchema = z.object({
  id: z.number().int(),
  // Franchises that no longer exist are listed too, with no conference.
  conference: z.string().nullish(),
  city: z.string().nullish(),
  name: z.string().nullish(),
  abbreviation: z.string().nullish(),
});

const PlayerSchema = z.object({
  id: z.number().int(),
  first_name: z.string(),
  last_name: z.string(),
  position: z.string().nullish(),
  jersey_number: z.string().nullish(),
  draft_year: z.number().int().nullish(),
  /** Counted through the whole draft, not within its round. */
  draft_number: z.number().int().nullish(),
  team: z.object({ id: z.number().int() }).nullish(),
  team_id: z.number().int().nullish(),
});

const GameSchema = z.object({
  id: z.number().int(),
  /** The game's day in US Eastern time. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  /** The year the season starts in. */
  season: z.number().int(),
  status_state: z.string(),
  period: z.number().int().nullish(),
  time: z.string().nullish(),
  datetime: z.string().nullish(),
  postseason: z.boolean().nullish(),
  home_team_score: z.number().int().nullish(),
  visitor_team_score: z.number().int().nullish(),
  home_team: TeamSchema,
  visitor_team: TeamSchema,
  ist_stage: z.string().nullish(),
});

const count = z.number().int().min(0).nullish();

const StatSchema = z.object({
  min: z.string().nullish(),
  fgm: count,
  fga: count,
  fg3m: count,
  fg3a: count,
  ftm: count,
  fta: count,
  oreb: count,
  dreb: count,
  reb: count,
  ast: count,
  stl: count,
  blk: count,
  turnover: count,
  pf: count,
  pts: count,
  player: PlayerSchema.pick({ id: true, first_name: true, last_name: true }),
  team: z.object({ id: z.number().int() }),
  game: z.object({ id: z.number().int(), status_state: z.string() }),
});

const InjurySchema = z.object({
  player: PlayerSchema,
  return_date: z.string().nullish(),
  description: z.string().nullish(),
  status: z.string(),
});

const page = <T>(row: z.ZodType<T>) =>
  z.object({
    data: z.array(row),
    // Absent on the last page, never null.
    meta: z.object({ next_cursor: z.number().int().nullish() }).nullish(),
  });

function parse<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ProviderError(
      "invalid_response",
      `balldontlie ${what} response has an unexpected shape:\n${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function requireDay(day: string): string {
  if (!DAY.test(day)) throw new TypeError(`Expected a day as YYYY-MM-DD, got "${day}"`);
  return day;
}

/** A team that plays in the league today, as opposed to one from its history. */
const isCurrent = (team: z.infer<typeof TeamSchema>) =>
  team.conference === "East" || team.conference === "West";

function toGameStatus(state: string, period: number | null | undefined, what: string): GameStatus {
  switch (state) {
    case "scheduled":
      return "scheduled";
    case "in_progress":
      return "live";
    case "final":
      return "final";
    case "postponed":
    // Stopped, to be finished another day.
    case "suspended":
      return "postponed";
    case "canceled":
    case "abandoned":
      return "cancelled";
    case "delayed":
      // Held up before the start, or in the middle.
      return (period ?? 0) > 0 ? "live" : "scheduled";
    default:
      throw new ProviderError("invalid_response", `balldontlie ${what} has status "${state}"`);
  }
}

/**
 * Whole minutes from "34", "34:12" or nothing. Some records have seconds and
 * some do not, so seconds are rounded away to treat both alike.
 */
function toMinutes(text: string | null | undefined, what: string): number {
  if (text === null || text === undefined || text.trim() === "") return 0;
  const match = text.trim().match(/^(\d+)(?::(\d{1,2}))?$/);
  if (!match) {
    throw new ProviderError("invalid_response", `balldontlie ${what} is not minutes: "${text}"`);
  }
  return Number(match[1]) + (Number(match[2] ?? 0) >= 30 ? 1 : 0);
}

/** Our stat names, by the field each is in. */
const STAT_FIELDS = {
  pts: "points",
  reb: "rebounds",
  oreb: "offensiveRebounds",
  dreb: "defensiveRebounds",
  ast: "assists",
  stl: "steals",
  blk: "blocks",
  turnover: "turnovers",
  pf: "personalFouls",
  fgm: "fieldGoalsMade",
  fga: "fieldGoalsAttempted",
  fg3m: "threePointersMade",
  fg3a: "threePointersAttempted",
  ftm: "freeThrowsMade",
  fta: "freeThrowsAttempted",
} as const satisfies Partial<Record<keyof z.infer<typeof StatSchema>, keyof StatLine>>;

type StatField = keyof typeof STAT_FIELDS;
const STAT_FIELD_NAMES = Object.keys(STAT_FIELDS) as StatField[];

/** A stat is never scored as zero because it was missing: a player who played has them all. */
function toStatLine(row: z.infer<typeof StatSchema>, player: string): StatLine {
  const stats: StatLine = {};
  for (const field of STAT_FIELD_NAMES) {
    const value = row[field];
    if (value === null || value === undefined) {
      throw new ProviderError(
        "invalid_response",
        `balldontlie stat line for ${player} has no "${field}"`,
      );
    }
    stats[STAT_FIELDS[field]] = value;
  }
  return stats;
}

const INJURY_STATUSES: Record<string, InjuryStatus> = {
  out: "out",
  "out for season": "out",
  doubtful: "doubtful",
  questionable: "questionable",
  probable: "probable",
  "day-to-day": "day_to_day",
  "day to day": "day_to_day",
  suspension: "suspended",
  suspended: "suspended",
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A return date comes as "Dec 10", with no year. It is the next such day,
 * allowing for one that has just gone by; anything else is left out.
 */
function toReturnDay(text: string | null | undefined, now: Date): string | null {
  if (!text) return null;
  if (DAY.test(text.slice(0, 10))) return text.slice(0, 10);
  const match = text.trim().match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2})$/);
  const month = match?.[1] ? MONTHS.indexOf(match[1].toLowerCase()) : -1;
  if (!match || month < 0) return null;
  const day = Number(match[2]);
  for (const year of [now.getUTCFullYear(), now.getUTCFullYear() + 1]) {
    const date = new Date(Date.UTC(year, month, day));
    // "Feb 30" would roll over into March.
    if (date.getUTCMonth() !== month) return null;
    if (date.getTime() > now.getTime() - 30 * DAY_MS) return date.toISOString().slice(0, 10);
  }
  return null;
}

/** The play-in is played in April, between the regular season and the playoffs. */
const APRIL = "04";

export function createBalldontlieProvider({
  getJson,
  now = () => new Date(),
}: {
  /** Must send the operator's key in the `Authorization` header. */
  getJson: GetJson;
  now?: () => Date;
}): StatsProvider {
  /** Every row of a list, following the cursor to its end. */
  async function all<T>(
    path: string,
    params: [name: string, value: string | number][],
    row: z.ZodType<T>,
    what: string,
  ): Promise<T[]> {
    const rows: T[] = [];
    let cursor: number | null = null;
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const query = new URLSearchParams();
      for (const [name, value] of params) query.append(name, String(value));
      query.set("per_page", String(PAGE_SIZE));
      if (cursor !== null) query.set("cursor", String(cursor));
      const body = parse(page(row), await getJson(`${BASE_URL}${path}?${query}`), what);
      rows.push(...body.data);
      cursor = body.meta?.next_cursor ?? null;
      // A full last page still comes with a cursor, and the page after it is empty.
      if (cursor === null || body.data.length === 0) return rows;
    }
    throw new ProviderError("invalid_response", `balldontlie ${what} list does not end`);
  }

  function toGame(game: z.infer<typeof GameSchema>, playIn: ReadonlySet<number>): ProviderGame {
    const status = toGameStatus(game.status_state, game.period, `game ${game.id}`);
    const started = status === "live" || status === "final";
    const day = game.date.slice(0, 10);

    let startsAt: string;
    if (game.datetime) {
      const date = new Date(game.datetime);
      if (Number.isNaN(date.getTime())) {
        throw new ProviderError(
          "invalid_response",
          `balldontlie start time of game ${game.id} is not a date: "${game.datetime}"`,
        );
      }
      startsAt = date.toISOString();
    } else {
      // Older games have a day and no time. Early evening in the East keeps
      // the game on its own day in every US time zone.
      startsAt = `${day}T23:00:00.000Z`;
    }

    let stage: GameStage = "regular";
    if (playIn.has(game.id)) stage = "play_in";
    else if (game.postseason) stage = "playoffs";
    // The cup's other games count as regular season games; its final does not.
    else if (game.ist_stage?.trim().toLowerCase() === "championship") stage = "cup_final";

    const score = (value: number | null | undefined, side: string) => {
      if (!started) return null;
      if (value === null || value === undefined) {
        throw new ProviderError(
          "invalid_response",
          `balldontlie game ${game.id} has started and has no ${side} score`,
        );
      }
      return value;
    };

    return {
      ref: String(game.id),
      season: game.season + 1,
      stage,
      startsAt,
      status,
      homeTeamRef: String(game.home_team.id),
      awayTeamRef: String(game.visitor_team.id),
      homeScore: score(game.home_team_score, "home"),
      awayScore: score(game.visitor_team_score, "away"),
      period: status === "live" ? (game.period ?? null) : null,
      clock: status === "live" ? (game.time ?? null) : null,
    };
  }

  return {
    id: "balldontlie",

    async getTeams(): Promise<ProviderTeam[]> {
      const body = parse(
        z.object({ data: z.array(TeamSchema) }),
        await getJson(`${BASE_URL}/teams`),
        "teams",
      );
      return body.data.filter(isCurrent).map((team) => {
        if (!team.abbreviation || !team.city || !team.name) {
          throw new ProviderError(
            "invalid_response",
            `balldontlie team ${team.id} has no name, city or abbreviation`,
          );
        }
        return {
          ref: String(team.id),
          abbreviation: team.abbreviation,
          location: team.city,
          name: team.name,
        };
      });
    },

    async getSeason(day): Promise<ProviderSeason> {
      // There is nothing to ask: a season starts in October and its last
      // game is in June, and the summer belongs to the season that just ended.
      const [year, month] = requireDay(day).split("-").map(Number) as [number, number];
      const endsIn = month >= 10 ? year + 1 : year;
      return { year: endsIn, startDay: `${endsIn - 1}-10-01`, endDay: `${endsIn}-06-30` };
    },

    async getRoster(teamRef): Promise<ProviderPlayer[]> {
      const players = await all(
        "/players/active",
        [["team_ids[]", teamRef]],
        PlayerSchema,
        "active players",
      );
      return players.map((player) => ({
        ref: String(player.id),
        fullName: `${player.first_name} ${player.last_name}`.trim(),
        teamRef,
        position: player.position?.trim() || null,
        jersey: player.jersey_number?.trim() || null,
        birthDate: null,
        draft:
          player.draft_year != null && player.draft_number != null && player.draft_number > 0
            ? { year: player.draft_year, pick: player.draft_number }
            : null,
      }));
    },

    async getGames(day): Promise<ProviderGame[]> {
      requireDay(day);
      // Without a season type this is every game but the preseason's.
      const games = await all("/games", [["dates[]", day]], GameSchema, "games");

      // A game does not say that it is a play-in game, so on the days there
      // can be one, those are asked for by themselves.
      let playIn: ReadonlySet<number> = new Set();
      if (day.slice(5, 7) === APRIL && games.length > 0) {
        const those = await all(
          "/games",
          [
            ["dates[]", day],
            ["season_type", "playin"],
          ],
          GameSchema,
          "play-in games",
        );
        playIn = new Set(those.map((game) => game.id));
      }

      return (
        games
          // All-Star games are between made-up teams and count for nothing.
          .filter((game) => isCurrent(game.home_team) && isCurrent(game.visitor_team))
          .map((game) => toGame(game, playIn))
      );
    },

    async getBoxScore(gameRef): Promise<ProviderBoxScore> {
      const rows = await all("/stats", [["game_ids[]", gameRef]], StatSchema, "player stats");

      let state = rows[0]?.game.status_state;
      // Somebody has a line, so it has begun.
      let period = 1;
      if (state === undefined) {
        // Nobody has a line yet, so the game itself has to say where it stands.
        const body = parse(
          z.object({ data: GameSchema }),
          await getJson(`${BASE_URL}/games/${encodeURIComponent(gameRef)}`),
          "game",
        );
        state = body.data.status_state;
        period = body.data.period ?? 0;
      }
      const status = toGameStatus(state, period, `game ${gameRef}`);

      const players: ProviderPlayerLine[] = rows.map((row) => {
        const playerName = `${row.player.first_name} ${row.player.last_name}`.trim();
        const minutes = toMinutes(row.min, `minutes of ${playerName}`);
        // A line with no minutes is how a player who sat out is listed. The
        // API says nothing about why, and to a fantasy team it is all the same.
        const played = minutes > 0;
        return {
          playerRef: String(row.player.id),
          playerName,
          teamRef: String(row.team.id),
          // Not something balldontlie's stat lines say.
          starter: false,
          didNotPlay: !played,
          minutes: played ? minutes : null,
          stats: played ? toStatLine(row, playerName) : {},
        };
      });

      return { gameRef, status, players };
    },

    async getInjuries(): Promise<ProviderInjury[]> {
      const injuries = await all("/player_injuries", [], InjurySchema, "injuries");
      const today = now();
      return injuries.flatMap((injury) => {
        const teamId = injury.player.team?.id ?? injury.player.team_id;
        // A player without a team is on nobody's roster, here or in a league.
        if (teamId === null || teamId === undefined) return [];
        // The list keeps a player for a while after he is cleared to play.
        if (injury.status.trim().toLowerCase() === "available") return [];
        return {
          playerRef: String(injury.player.id),
          playerName: `${injury.player.first_name} ${injury.player.last_name}`.trim(),
          teamRef: String(teamId),
          status: INJURY_STATUSES[injury.status.trim().toLowerCase()] ?? "other",
          rawStatus: injury.status,
          comment: injury.description?.trim() || null,
          updatedAt: null,
          expectedReturn: toReturnDay(injury.return_date, today),
        };
      });
    },
  };
}
