// Manual smoke test against the real ESPN API. The automated tests only use
// fixtures, so run this when the adapter's output looks wrong:
//
//   pnpm --filter @tmmaculate/api probe              (today, US Eastern)
//   pnpm --filter @tmmaculate/api probe 2026-12-04
//
// It makes one request for teams, one for the day's games, and one per game
// that has started.
import { DEFAULT_NBA_RULES, scoreStatLine } from "@tmmaculate/scoring";
import { createEspnProvider } from "../src/providers/espn.ts";

const TOP_N = 5;

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
const day = process.argv[2] ?? today;

const provider = createEspnProvider();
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
