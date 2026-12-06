// Manual smoke test against a provider's real API. The automated tests only
// use fixtures, so run this when an adapter's output looks wrong:
//
//   pnpm --filter @tmmaculate/api probe                          (ESPN, today in US Eastern)
//   pnpm --filter @tmmaculate/api probe 2026-12-04
//   pnpm --filter @tmmaculate/api probe balldontlie 2026-12-04   (needs BALLDONTLIE_API_KEY)
//
// It makes one request for teams, one for the day's games, and one per game
// that has started.
import { DEFAULT_NBA_RULES, scoreStatLine } from "@tmmaculate/scoring";
import { createProvider, isProviderId } from "../src/providers/index.ts";

const TOP_N = 5;

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const args = process.argv.slice(2);
const providerId = isProviderId(args[0]) ? args.shift() : undefined;
const day = args[0] ?? today;

const provider = createProvider(isProviderId(providerId) ? providerId : "espn", {
  BALLDONTLIE_API_KEY: process.env.BALLDONTLIE_API_KEY,
  BALLDONTLIE_REQUESTS_PER_MINUTE: Number(process.env.BALLDONTLIE_REQUESTS_PER_MINUTE) || 60,
});
const teams = new Map((await provider.getTeams()).map((team) => [team.ref, team.abbreviation]));
const abbr = (ref: string) => teams.get(ref) ?? `?${ref}`;

const games = await provider.getGames(day);
console.log(`${games.length} game(s) on ${day} from ${provider.id}\n`);

for (const game of games) {
  const score = game.homeScore === null ? "" : `  ${game.awayScore}-${game.homeScore}`;
  const clock = game.status === "live" ? `  P${game.period} ${game.clock}` : "";
  console.log(
    `${abbr(game.awayTeamRef)} @ ${abbr(game.homeTeamRef)}  ${game.status}${score}${clock}`,
  );
  if (game.status !== "live" && game.status !== "final") continue;

  const box = await provider.getBoxScore(game.ref);
  const scored = box.players
    .filter((player) => !player.didNotPlay)
    .map((player) => ({ ...player, fantasy: scoreStatLine(player.stats, DEFAULT_NBA_RULES) }))
    .sort((a, b) => b.fantasy - a.fantasy);

  for (const p of scored.slice(0, TOP_N)) {
    const s = p.stats;
    console.log(
      `  ${p.fantasy.toFixed(1).padStart(5)}  ${p.playerName.padEnd(24)} ${abbr(p.teamRef)}  ` +
        `${s.points} pts, ${s.rebounds} reb, ${s.assists} ast, ${s.steals} stl, ${s.blocks} blk, ${s.turnovers} to`,
    );
  }
  console.log(`  (${scored.length} played, ${box.players.length - scored.length} did not)\n`);
}
