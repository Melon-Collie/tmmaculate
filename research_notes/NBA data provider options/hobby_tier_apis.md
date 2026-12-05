# Hobby-tier, self-serve NBA data APIs (state as of 2026-12-05)

Scope: balldontlie (BDL), MySportsFeeds (MSF), API-Sports (API-NBA / API-Basketball, direct and via RapidAPI), Sportmonks, TheSportsDB, Tank01, Highlightly, SportsBlaze, API Ninjas, Rolling Insights DataFeeds, Goalserve, EntitySport.

How to read these notes:
- Every price and limit was checked on 2026-12-05 unless another date is given.
- "Provider page" means I read the provider's own page in this session. "Third party" means a directory, a competitor blog or a search-engine summary; treat those as unverified.
- Pages I could not open: all api-sports.io and api-football.com pages (HTTP 403 bot wall), RapidAPI pricing tabs (JavaScript only), and the MySportsFeeds API docs (login wall). Facts about those come from third parties and are flagged.
- No Reddit or Hacker News threads surfaced in my searches, so community sentiment is a gap throughout.

## 1. Pricing tiers, free tier contents, and the tier needed for box scores, live box scores and injuries

### Takeaway
Only balldontlie, API-Sports and Tank01 publish self-serve prices at or near the $30/month budget for NBA per-player data. Balldontlie covers post-game stats plus injuries at $9.99/month, but its live box scores need the $39.99 tier. API-Sports ($15) and Tank01 ($25) appear to cover live at budget, though their limits and endpoint lists are third-party or unverified. Sportmonks has no basketball product, and Rolling Insights, Goalserve and EntitySport are priced far above a hobby budget.

### Cited Findings

Summary table (prices per month, NBA only; "?" means not confirmed from the provider):

| Provider | Free tier | Paid tiers | Post-game box scores | Live box scores | Injuries |
|---|---|---|---|---|---|
| balldontlie | $0, 5 req/min, teams/players/games only | ALL-STAR $9.99; GOAT $39.99; All-Access $299.99 | ALL-STAR (per-game player stats) | GOAT | ALL-STAR |
| MySportsFeeds | 14-day trial; "or even FREE" for personal use is claimed, with no published terms | Personal from CAD $5; Commercial from CAD $29 (both CORE, non-live) | DETAILS add-on, price not published | Live access level, price not published | Offered; add-on not confirmed |
| API-Sports API-NBA | 100 req/day | Pro $15; Ultra $25; Mega $35 | ? (third party says paid plans ungate everything) | ? Pro $15 (third party: 15 s updates) | ? none found |
| TheSportsDB | $0, 30 req/min, key "123" | Premium $9; Business $20 | NBA per-player box scores not confirmed | Scores only, 2-minute livescore, from $9 | Not offered as far as I found |
| Tank01 (RapidAPI) | 1,000 req/month | Pro $10; Ultra $25; Mega $100 | Any tier | Any tier; Ultra needed for volume | Not on provider page |
| Highlightly | 100 req/day incl. box scores, lineups | From $5.99 or $7.99 (sources conflict) to $44.99 | Free | Tier not stated | Not mentioned |
| SportsBlaze | Keyless cache feeds, free | Keyed API, no published price | Free | ? (third party: 1 s updates) | Not listed |
| API Ninjas | 3,000 calls/month | Developer $39; Business $99; Professional $199 | No box score endpoint | No | No |
| Rolling Insights | 30-day trial | Pre Game $99; Post Game $349; Live $599 | $349 | $599 | $99 |
| Goalserve | 30-day trial | ? (third party: from $250) | ? | ? | ? |
| EntitySport | none found | NBA $500 | $500 | $500 | ? |
| Sportmonks | n/a | No basketball API | n/a | n/a | n/a |

balldontlie
- Tiers are Free $0 (5 req/min), All-Star $9.99/month per league (60 req/min), GOAT $39.99/month per league (600 req/min) and All-Access $299.99/month (600 req/min, 20+ leagues). Annual billing saves 20%; paid tiers have a 7-day trial — [balldontlie.io](https://www.balldontlie.io/)
- Free includes Teams, Players and Games only. ALL-STAR adds Game Player Stats, Active Players and Player Injuries. GOAT adds Box Scores (including live), Lineups, Projected Lineups, Plays, Season Averages, Advanced Stats, Standings, Leaders, Odds, Props, DFS, Contracts and Shot Charts — [BDL NBA docs](https://docs.balldontlie.io/)
- Trial keys are capped at 5 req/min — [BDL NBA docs](https://docs.balldontlie.io/)
- The trial needs a payment method and is a trial of the GOAT tier; paid tiers do not carry across sports (third party, checked November 2026) — [sportsapis.dev review](https://sportsapis.dev/apis/balldontlie)
- A competitor blog lists All-Access at $499.99 — [Highlightly blog](https://highlightly.net/blogs/best-nba-apis-in-2026); contradicted by the provider's own page at $299.99 — [balldontlie.io](https://www.balldontlie.io/)

MySportsFeeds
- All prices are in Canadian dollars. NBA Commercial starts at $29/month and NBA Personal starts at $5/month, both "for CORE feeds and Non-Live access" — [MSF pricing](https://www.mysportsfeeds.com/feed-pricing/)
- Personal pricing is by qualification: "If you're researching for your own use, betting, etc. You may Qualify! (Contact us to start your free trial)" — [MSF pricing](https://www.mysportsfeeds.com/feed-pricing/)
- Add-ons: CORE (schedules, scores, venues), STATS (gamelogs, stat totals), DETAILS (boxscores, lineups, play-by-play), DFS, ODDS, PROJECTIONS, EXTRAS. Add-on pricing "varies along with your choice of access level and multi-month terms" and is not published — [MSF pricing](https://www.mysportsfeeds.com/feed-pricing/)
- Access levels run "from Non-Live through Near-Realtime"; no price per level is published — [MSF pricing](https://www.mysportsfeeds.com/feed-pricing/)
- A subscription covers the two most recent seasons. Older seasons and add-ons are one-time purchases of $19 to $69 each — [MSF pricing](https://www.mysportsfeeds.com/feed-pricing/)
- The data-feeds page says "if your usage is strictly personal/private, access is extremely affordable or even FREE", advertises a "14-day automatic FREE trial", and lists Injuries among NBA feeds — [MSF data feeds](https://www.mysportsfeeds.com/data-feeds/)

API-Sports (API-NBA)
- Direct plans: Free 100 req/day; Pro $15 with 7,500 req/day; Ultra $25 with 75,000 req/day; Mega $35 with 150,000 req/day. This is a search-engine summary of the provider page, which I could not open — [api-sports.io NBA](https://api-sports.io/sports/nba)
- The RapidAPI listing shows the same prices with lower quotas: Basic $0 100/day, Pro 5,000/day, Ultra 20,000/day, Mega 50,000/day (search summary; pricing tab not readable) — [RapidAPI API-NBA pricing](https://rapidapi.com/api-sports/api/api-nba/pricing)
- Plans are prepaid with no auto-renewal and no overage charges; requests stop at the daily limit; paid plans ungate all features (competitor blog) — [Highlightly blog](https://highlightly.net/blogs/best-nba-apis-in-2026)
- API-NBA is NBA only; NCAAB and international basketball need a separate subscription (competitor blog) — [Highlightly blog](https://highlightly.net/blogs/best-nba-apis-in-2026)

TheSportsDB
- Free $0 at 30 req/min; Single Developer (Premium) $9/month at 100 req/min; Small Business $20/month at 120 req/min. Both paid tiers include a "2-min livescore" for Soccer, NFL, NBA, MLB and NHL — [TheSportsDB pricing](https://www.thesportsdb.com/pricing)
- "The Premium API includes all methods in V1 with larger limits as well as some extra stuff like livescores and video highlight links" and the V2 API is premium only — [TheSportsDB docs](https://www.thesportsdb.com/documentation)

Tank01 (NBA product is "Tank01 Fantasy Stats" on RapidAPI)
- Each plan covers one league. Basic is free with a hard cap of 1,000 hits/month and no credit card. Pro is $10/month for 1,000 req/day, Ultra $25/month for 15,000 req/day, Mega $100/month for 500,000 req/day, each with $0.01 per extra request. The page lists these as general tiers and does not separately confirm the NBA product's prices — [tank01.com](https://www.tank01.com/)
- Subscriptions and documentation are handled through RapidAPI — [tank01.com](https://www.tank01.com/); [RapidAPI listing](https://rapidapi.com/tank01/api/tank01-fantasy-stats)

Highlightly (NBA & NCAAB API)
- Free Basic tier is 100 req/day on every sport API; paid plans "start at $5.99/month"; annual billing is up to 40% off; sold direct or through RapidAPI — [highlightly.net](https://highlightly.net/)
- Its own blog says the free tier covers scores, matches, standings, player stats, box scores and lineups, paid tiers start at $7.99/month, and the top tier is $44.99/month for 65,000 daily requests — [Highlightly blog](https://highlightly.net/blogs/best-nba-apis-in-2026); the $7.99 figure is contradicted by the home page's $5.99 — [highlightly.net](https://highlightly.net/)

SportsBlaze
- The keyed API takes the key as a `?key=` URL parameter and has NFL, NBA, MLB, NHL and WNBA sections — [SportsBlaze docs](https://docs.sportsblaze.com/)
- Third party: cache feeds at cache.sportsblaze.com are free and need no key; the keyed API has no published price; there are no paid tiers listed (checked October–November 2026) — [sportsapis.dev review](https://sportsapis.dev/apis/sportsblaze)

API Ninjas
- NBA endpoints are games, standings, teams and players only. The page lists no box score, player stats or injury endpoint. Live score, quarter and clock need a paid plan — [API Ninjas NBA](https://api-ninjas.com/api/nba)
- Free $0 with 3,000 calls/month and 100 calls/hour; Developer $39; Business $99; Professional $199 — [API Ninjas pricing](https://api-ninjas.com/pricing)

Rolling Insights DataFeeds
- Per sport, USD: Pre Game $99/month (schedules, profiles, season stats, depth charts, injuries); Post Game $349/month (adds final box scores, play-by-play); Live $599/month (adds live box scores). All nine sports Live is $1,499/month. Annual is ten months' price — [Rolling Insights price plans](https://rolling-insights.com/datafeeds/price-plans/)
- A 30-day trial key gives every endpoint with no credit card, limited to the latest two seasons. No hobby or non-commercial plan is listed. The Breakaway Accelerator gives startups 70% off — [Rolling Insights price plans](https://rolling-insights.com/datafeeds/price-plans/)

Goalserve
- "We provide free 30 days trial full access to our data" and monthly, half-yearly and yearly plans — [Goalserve NBA prices](https://www.goalserve.com/sport-data-feeds/nba-api/prices)
- A search snippet says live NBA/NCAA boxscore plans start from $250 for one month; I could not confirm the figure on the page — [Goalserve NBA prices](https://www.goalserve.com/sport-data-feeds/nba-api/prices)

EntitySport
- NBA plan: all matches of the active season, all API access, 2,000,000 calls/month, JSON pull, $500/month or $5,000/year — [EntitySport pricing](https://www.entitysport.com/pricing/)

Sportmonks
- The home page offers Football, Cricket and Formula 1 APIs only; no basketball or NBA product is listed — [sportmonks.com](https://www.sportmonks.com/)
- The old basketball product URL returns HTTP 404 — [sportmonks.com/basketball-api](https://www.sportmonks.com/basketball-api/)

### Inferences
- Balldontlie annual billing would be about $7.99/month for ALL-STAR and about $31.99/month for GOAT (my arithmetic from the 20% discount; the page does not print annual prices). GOAT stays just above the $30 ceiling either way.
- A balldontlie-only plan splits cleanly by project phase: Free for players/teams/schedule during development, $9.99 for post-game stats and injuries, $39.99 only when live scoring ships.
- MySportsFeeds' $5 CAD headline does not cover box scores (DETAILS add-on) or live data, so its real cost for this app is unknown without contacting them.
- API Ninjas and TheSportsDB do not meet the box-score requirement as documented and can be dropped from a shortlist. Rolling Insights, Goalserve and EntitySport are out on price.

### Gaps
- MySportsFeeds prices for the DETAILS/STATS add-ons and for each live access level are not published; they require an account or an email.
- API-Sports prices and quotas were not read from the provider's own pages (403). The direct and RapidAPI quotas differ, and I could not determine which is current.
- Whether API-Sports' free plan is restricted to older seasons (as its football free plan has been) is unconfirmed.
- Highlightly's intermediate tiers, and which tier carries live data, are not published on the pages I read.
- SportsBlaze's keyed-API price is unpublished.

## 2. Rate limits and whether they support polling ~15 live games every 30–60 seconds

### Takeaway
Polling 15 games one request per game needs 15–30 req/min and roughly 2,250–4,500 requests per full slate (my arithmetic, assuming 2.5-hour games). Balldontlie GOAT (600 req/min, no daily cap), API-Sports Pro and above, and Tank01 Ultra clear that; free tiers everywhere and Tank01 Pro do not.

### Cited Findings
- Balldontlie: 5 req/min Free, 60 ALL-STAR, 600 GOAT — [BDL NBA docs](https://docs.balldontlie.io/)
- Balldontlie docs state no daily or monthly cap; a 429 means rate limited; list endpoints use cursor pagination with `per_page` up to 100 (third party, checked November 2026) — [sportsapis.dev review](https://sportsapis.dev/apis/balldontlie)
- Balldontlie's live box score endpoint "returns today's games", so one request covers the whole slate — [BDL NBA docs](https://docs.balldontlie.io/)
- MySportsFeeds does not meter request counts. It returns 304 until the subscription's update interval elapses: "if you're subscribed to get updates every 5 minutes, you'll continue to see 304 responses" and "you can make as many requests as you want to" — [MSF FAQ](https://www.mysportsfeeds.com/faq/)
- API-Sports direct: 100, 7,500, 75,000 and 150,000 req/day by plan (search summary) — [api-sports.io NBA](https://api-sports.io/sports/nba)
- API-Sports per-minute limits are 10/min on Free and 300/min on Pro, per the search summary of an API-Sports blog guide I could not open — [API-NBA beginner's guide](https://www.api-football.com/news/post/how-to-get-started-with-api-nba-the-complete-beginners-guide)
- TheSportsDB: 30/min Free, 100/min Premium, 120/min Business; a 429 locks requests for a minute — [TheSportsDB docs](https://www.thesportsdb.com/documentation)
- Tank01: 1,000/month Basic; 1,000/day Pro; 15,000/day Ultra; 500,000/day Mega — [tank01.com](https://www.tank01.com/)
- Highlightly: 100 req/day free; 65,000 req/day on the $44.99 tier; no per-minute limits published — [Highlightly blog](https://highlightly.net/blogs/best-nba-apis-in-2026)
- API Ninjas: free plan 3,000 calls/month, 100 calls/hour — [API Ninjas pricing](https://api-ninjas.com/pricing)
- Rolling Insights advertises "No rate limits, no surprises" with no numeric caps — [Rolling Insights price plans](https://rolling-insights.com/datafeeds/price-plans/)
- SportsBlaze publishes no rate limits (third party) — [sportsapis.dev review](https://sportsapis.dev/apis/sportsblaze)

### Inferences
Fit against the 15-game, 30–60 second target (my arithmetic):

| Provider / tier | Limit | Verdict |
|---|---|---|
| balldontlie Free | 5 req/min | Fails for per-game polling; live endpoint not included anyway |
| balldontlie ALL-STAR | 60 req/min | Rate is enough, but the live box score endpoint is GOAT only |
| balldontlie GOAT | 600 req/min | Passes with wide margin; 1–2 req/min if the all-games endpoint is used |
| API-Sports Free | 100 req/day | Fails |
| API-Sports Pro (direct) | 7,500 req/day | Passes at 60 s (about 2,250) and at 30 s (about 4,500) |
| API-Sports Pro (RapidAPI) | 5,000 req/day | Passes at 60 s; marginal at 30 s |
| Tank01 Pro | 1,000 req/day | Fails even for a 7-game night at 60 s (about 1,050) |
| Tank01 Ultra | 15,000 req/day | Passes |
| TheSportsDB Premium | 100 req/min | Rate passes, but data is scores only at 2-minute cadence |
| Highlightly Free | 100 req/day | Fails |
| MySportsFeeds | interval-gated | Depends on the purchased live interval, not on request count |

- A self-hosted app should poll once centrally and fan out to its own users, so the limits above are per instance, not per end user.
- On daily-quota providers (API-Sports, Tank01), schedule, roster and injury refreshes share the same quota, so real headroom is lower than the live-only arithmetic.

### Gaps
- Whether API-Sports and Tank01 offer a single "all live games with player stats" request, which would cut request counts by an order of magnitude, was not verified.
- MySportsFeeds' v2 API throttling rules sit behind the docs login.

## 3. Live data: true in-game data, delay, polling versus push

### Takeaway
Every hobby-priced option is REST polling for live data, and none publishes a measured latency. Balldontlie has live box scores on GOAT and sells webhooks, apparently only on the $299.99 All-Access plan; the 15-second figure for API-NBA comes from a competitor's blog.

### Cited Findings
- Balldontlie's live box score endpoint is described as updated in real time, with no refresh interval stated — [BDL NBA docs](https://docs.balldontlie.io/)
- Balldontlie publishes OpenAPI specs for a Webhooks product — [balldontlie.io](https://www.balldontlie.io/)
- All-Access includes 500K webhook deliveries a month (third party) — [sportsapis.dev review](https://sportsapis.dev/apis/balldontlie); webhooks are listed under All-Access only (competitor blog) — [Highlightly blog](https://highlightly.net/blogs/best-nba-apis-in-2026)
- Balldontlie projected lineups stop updating at tip-off — [BDL NBA docs](https://docs.balldontlie.io/)
- MySportsFeeds: "For live games, we're making changes pretty much every few seconds", but delivery is limited by the subscription's frequency — [MSF FAQ](https://www.mysportsfeeds.com/faq/)
- MySportsFeeds push delivery is not available: "stay tuned for our revised PUSH delivery engine" — [MSF data feeds](https://www.mysportsfeeds.com/data-feeds/)
- API-NBA "updates every 15 seconds during games" (competitor blog, not the provider) — [Highlightly blog](https://highlightly.net/blogs/best-nba-apis-in-2026)
- TheSportsDB livescore is a 2-minute feed on paid tiers, served by V2 `livescore/{sport}`, `livescore/{idLeague}` and `livescore/all` — [TheSportsDB pricing](https://www.thesportsdb.com/pricing); [TheSportsDB docs](https://www.thesportsdb.com/documentation)
- Tank01 says games and box scores are "updated immediately as they happen", and that box scores can return live fantasy points under custom league settings. It gives no latency figure — [tank01.com](https://www.tank01.com/)
- Highlightly says live scores are "updated in near real-time" — [highlightly.net](https://highlightly.net/)
- SportsBlaze keyed docs say box scores and schedules update every second; no WebSocket stream (third party) — [sportsapis.dev review](https://sportsapis.dev/apis/sportsblaze)
- API Ninjas free plan shows game status in progress but the score only after the game ends — [API Ninjas NBA](https://api-ninjas.com/api/nba)
- Rolling Insights live data "usually lands within 30 to 60 seconds" (third party) — [sportsapis.dev review](https://sportsapis.dev/apis/rolling-insights)
- Goalserve says its scores API updates "every 2-4 seconds in realtime for most of sports" — [Goalserve NBA prices](https://www.goalserve.com/sport-data-feeds/nba-api/prices)

### Inferences
- "At least every minute" live scoring is plausible on balldontlie GOAT, API-Sports Pro, Tank01 Ultra and possibly SportsBlaze, but none of those claims is a measured, provider-guaranteed latency. A short live test during a game night is needed before committing.
- TheSportsDB's 2-minute score feed misses the stated one-minute target and carries no player lines.

### Gaps
- No provider-published latency number exists for balldontlie, API-Sports or Tank01.
- Whether balldontlie's ALL-STAR "Game Player Stats" endpoint updates during games (which would give live data at $9.99) was not confirmed.
- Balldontlie webhook pricing and events were not read from a provider page.

## 4. Coverage: stat categories, history, IDs and positions, schedule, injuries, starting lineups

### Takeaway
Balldontlie is the only option whose full stat list, history depth, injuries and lineups I could confirm from provider documentation, and it covers every category the app needs. Coverage details for API-Sports, Tank01 and MySportsFeeds are partly or wholly unverified.

### Cited Findings
- Balldontlie stat fields: `min`, `fgm`, `fga`, `fg_pct`, `fg3m`, `fg3a`, `fg3_pct`, `ftm`, `fta`, `ft_pct`, `oreb`, `dreb`, `reb`, `ast`, `stl`, `blk`, `turnover`, `pf`, `pts`, `plus_minus`. `min` is a string whose precision varies — [BDL NBA docs](https://docs.balldontlie.io/)
- Balldontlie data runs from 1946 to the present. Season averages start in 1996, V2 advanced stats in 2015, tracking stats in 2018–19, quarter scores in 2023, play-by-play in the 2025 season — [BDL NBA docs](https://docs.balldontlie.io/)
- Balldontlie injuries return `status`, `return_date`, a free-text `description` and a nested player object; filters are `team_ids[]` and `player_ids[]` — [BDL NBA docs](https://docs.balldontlie.io/)
- Balldontlie projected lineups give five starters per team in PG, SG, SF, PF, C order with status `expected` or `confirmed`; actual starters and bench are in a separate Lineups endpoint. Both are GOAT tier — [BDL NBA docs](https://docs.balldontlie.io/)
- MySportsFeeds lists NBA schedules, scores, boxscores, standings, play-by-play, lineups, injuries, DFS and odds, in JSON, XML or CSV — [MSF data feeds](https://www.mysportsfeeds.com/data-feeds/)
- MySportsFeeds initial stat sets are "based on the most common ones used in fantasy sports" — [MSF FAQ](https://www.mysportsfeeds.com/faq/)
- API-NBA has "more than a decade of history" (competitor blog) — [Highlightly blog](https://highlightly.net/blogs/best-nba-apis-in-2026)
- API-Sports published a 2026–27 season guide, so the product is being maintained for the current season (title and search summary only) — [API-Sports 2026–27 guide](https://www.api-football.com/news/post/2026-2027-nba-season-guide-to-using-data-with-api-sports)
- TheSportsDB's free tier covers player and event search and season lists, with most queries limited — [TheSportsDB pricing](https://www.thesportsdb.com/pricing)
- Tank01 lists box scores with fantasy points, schedules, rosters, standings, projections, odds and props, and news updated multiple times an hour. Its site does not mention injuries — [tank01.com](https://www.tank01.com/)
- Highlightly's NBA & NCAAB API lists scores, highlights, players, lineups, stats, events and momentum — [highlightly.net](https://highlightly.net/)
- SportsBlaze offers boxscores by date, players, teams, schedule, seasons and standings; its cache lists eight NBA seasons from 2018–19 (third party, checked November 2026) — [sportsapis.dev review](https://sportsapis.dev/apis/sportsblaze)
- API Ninjas free tier is current season only; three prior seasons need Developer; all seasons need Business — [API Ninjas NBA](https://api-ninjas.com/api/nba)
- Rolling Insights covers schedules, live and final box scores, play-by-play, depth charts and injuries, with history to 2018 and no standings endpoint (third party) — [sportsapis.dev review](https://sportsapis.dev/apis/rolling-insights)

### Inferences
- Balldontlie's field list covers all eleven categories the app named (points, rebounds, assists, steals, blocks, turnovers, 3PM, FGM/FGA, FTM/FTA, minutes, plus/minus).
- The string-typed, variable-precision `min` field in balldontlie needs normalising before it is used in scoring.
- From my prior knowledge, not verified this session: API-NBA v2 player statistics include points, rebounds (off/def/total), assists, steals, blocks, turnovers, FGM/FGA, FTM/FTA, 3PM/3PA, minutes and plus/minus, and API-NBA has no injuries endpoint. Confirm against the docs before relying on either point.
- From my prior knowledge, not verified this session: Tank01's NBA API has an injury-list endpoint and per-game box score endpoints.

### Gaps
- API-NBA and API-Basketball field lists, season range, positions and lineup support could not be read (403).
- Which MySportsFeeds add-on carries injuries and lineups, and its exact NBA stat fields including plus/minus, are behind the docs login.
- Whether TheSportsDB has per-player NBA box score lines at all is unconfirmed; I found only livescores and generic player statistics lookups.
- Tank01, Highlightly and SportsBlaze per-player field lists were not read.
- Whether balldontlie exposes player positions on the Free tier was not checked field by field.

## 5. Terms of service: non-commercial and open source use, caching, public display, re-serving, attribution, bring-your-own-key, fantasy and competition clauses

### Takeaway
Balldontlie's terms (last updated 2026-10-20) are the most permissive and explicit: caching, public display, fantasy use and competing products are allowed with no attribution, but keys cannot be shared and the data cannot be re-served as a substitute sports-data API. API-Sports' terms reportedly grant no publishing licence and flag fantasy platforms as possibly needing extra rights, and MySportsFeeds publishes no data-licence terms at all.

### Cited Findings

balldontlie (terms last updated October 20, 2026)
- Permitted use: "You may use Data you lawfully obtain for any lawful personal or commercial purpose, subject to these Terms." — [BDL terms](https://www.balldontlie.io/terms)
- Caching and display: "This includes copying, caching, storing, archiving, modifying, combining, analyzing, publishing, displaying, distributing, sublicensing" — [BDL terms](https://www.balldontlie.io/terms)
- Fantasy: "Permitted uses include free or paid apps ... media and livestreams, analytics, fantasy sports, games" — [BDL terms](https://www.balldontlie.io/terms)
- Re-serving: "You may not use Data to build or operate a sports-data API or equivalent data feed that serves as a substitute for the BALLDONTLIE API" — [BDL terms](https://www.balldontlie.io/terms)
- That restriction "applies whether you charge for access or provide it for free" — [BDL terms](https://www.balldontlie.io/terms)
- Own backend is fine: "including backend APIs that support those products, provided those APIs are not offered to third parties as a substitute" — [BDL terms](https://www.balldontlie.io/terms)
- Keys: "API keys and account credentials may not be shared, sold, transferred, or distributed to third parties" — [BDL terms](https://www.balldontlie.io/terms)
- Attribution: "No attribution, case-by-case review, written confirmation, separate commercial license from us, or additional permission from us is required" — [BDL terms](https://www.balldontlie.io/terms)
- Competition: "Products and services that compete with BALLDONTLIE are permitted, except for the substitute sports-data APIs and feeds" — [BDL terms](https://www.balldontlie.io/terms)
- Retention: "These Terms impose no fixed retention or deletion deadline for lawfully obtained Data." — [BDL terms](https://www.balldontlie.io/terms)
- Third-party rights: the permission "applies only to rights we can grant and is not legal clearance from any third party" — [BDL terms](https://www.balldontlie.io/terms)
- Termination: "We may suspend or terminate your access to the Services at our sole discretion, without prior notice" — [BDL terms](https://www.balldontlie.io/terms)

MySportsFeeds
- The only published terms are website terms of use; they contain no clause on API data licensing, caching, redistribution or non-commercial use — [MSF terms](https://www.mysportsfeeds.com/terms-use/)
- Website-content clauses: "Our status (and that of any identified contributors) as the authors of content on our site must always be acknowledged." — [MSF terms](https://www.mysportsfeeds.com/terms-use/)
- "You agree not to use our site for any purposes directly in competition with us." — [MSF terms](https://www.mysportsfeeds.com/terms-use/)
- Credentials: "you must treat such information as confidential. You must not disclose it to any third party." — [MSF terms](https://www.mysportsfeeds.com/terms-use/)
- Personal pricing is framed as "researching for your own use, betting, etc." and "strictly personal/private" usage — [MSF pricing](https://www.mysportsfeeds.com/feed-pricing/); [MSF data feeds](https://www.mysportsfeeds.com/data-feeds/)

API-Sports (paraphrased from a search-engine summary; I could not open the page, so these are not verbatim quotes)
- Data is obtained from partners, and reselling it to third parties is prohibited — [API-Sports terms](https://api-sports.io/terms)
- The terms grant no licence to publish the data in apps or websites; users must obtain any needed authorisations themselves — [API-Sports terms](https://api-sports.io/terms)
- Fantasy sports platforms, betting platforms, broadcasting and mass media distribution "may require additional licenses from rights holders" — [API-Sports terms](https://api-sports.io/terms)

TheSportsDB
- Free key: "You may use the free API to look up data and artwork while developing and testing your projects." — [TheSportsDB terms](https://www.thesportsdb.com/docs_terms_of_use.php)
- Commercial: "Commercial apps and services that use TheSportsDB API data require a Small Business subscription." — [TheSportsDB terms](https://www.thesportsdb.com/docs_terms_of_use.php)
- Caching: "You may import data from our official API endpoints and store it locally." — [TheSportsDB terms](https://www.thesportsdb.com/docs_terms_of_use.php)
- Reselling: "You cannot resell our API in any way without specific permission." — [TheSportsDB terms](https://www.thesportsdb.com/docs_terms_of_use.php)
- Attribution: "We do not require attribution for TheSportsDB API data, but we appreciate a credit to TheSportsDB." — [TheSportsDB terms](https://www.thesportsdb.com/docs_terms_of_use.php)
- Third parties: "You are responsible for ensuring that any third parties you give access to the API comply." — [TheSportsDB terms](https://www.thesportsdb.com/docs_terms_of_use.php)

API Ninjas
- Free plan: no commercial use, no data caching or storing, attribution required. Developer ($39): commercial use allowed, caching not allowed. Business ($99) and above: caching allowed — [API Ninjas pricing](https://api-ninjas.com/pricing)

Rolling Insights
- "The terms allow internal and commercial use of the data" (third party) — [sportsapis.dev review](https://sportsapis.dev/apis/rolling-insights)

### Inferences
- Bring-your-own-key fits balldontlie's terms: each self-hoster registers an account and uses a personal key, so no key is shared. Shipping one project key inside the open source repository or sharing the hosted instance's key would breach the sharing clause.
- A tmmaculate public API that mainly re-exposes raw balldontlie stats to third-party applications risks the "substitute sports-data API" clause even though it is free. An API that serves the app's own front end, or exposes fantasy-derived data such as league scores, sits on the permitted side of the wording. This is my reading, not legal advice.
- AGPL-3.0 obliges source disclosure, not data disclosure, so none of the terms read conflict with the licence itself as long as no provider data is committed to the repository.
- TheSportsDB's free key is worded for development and testing, so a public hosted instance would likely need the $9 tier even though it is non-commercial; the terms do not say so explicitly.
- API-Sports' reported fantasy clause shifts rights clearance to the developer. That is a notable risk for a public fantasy app compared with balldontlie's explicit fantasy permission.
- MySportsFeeds' "strictly personal/private" wording suggests a public hosted instance would not qualify for personal pricing; each self-hoster's private instance might. This needs written confirmation from MSF.

### Gaps
- Verbatim API-Sports terms, including anything on caching, account sharing and attribution, could not be read.
- MySportsFeeds has no public API licence; attribution, caching and qualification rules for personal use are unknown from public pages.
- Tank01 publishes no terms on its site; RapidAPI's marketplace terms would govern and were not read.
- Highlightly and SportsBlaze terms were not read.
- No provider's terms mention open source or self-hosting explicitly.

## 6. Data provenance and history of outages, shutdowns, pricing changes and reliability complaints

### Takeaway
No hobby-tier provider claims an official NBA licence. Balldontlie says it aggregates third-party sources and disclaims official status, MySportsFeeds is crowd-sourced with in-house staff, and API-Sports reportedly sources from partners. I found little dated evidence on outages or pricing history, so reliability remains largely unverified.

### Cited Findings
- Balldontlie: "Data is aggregated and compiled from multiple third-party sources", and it does "not guarantee its origin, official status, accuracy, completeness" — [BDL terms](https://www.balldontlie.io/terms)
- Balldontlie odds and props come from major US sportsbooks — [balldontlie.io](https://www.balldontlie.io/)
- Balldontlie now requires an API key; older aggregator pages that describe it as keyless are stale, and unauthenticated calls return HTTP 401 (third party, checked November 2026) — [sportsapis.dev review](https://sportsapis.dev/apis/balldontlie)
- Balldontlie has expanded from the NBA to 20+ leagues and added StoryStats, Webhooks, BDL Lab and an MCP server; the docs name no status page (third party) — [sportsapis.dev review](https://sportsapis.dev/apis/balldontlie)
- MySportsFeeds: "MySportsFeeds is its own data source. We use a crowd-sourced model, backed by our own data entry staff." — [MSF FAQ](https://www.mysportsfeeds.com/faq/)
- MySportsFeeds states it is "an unofficial and independent source of information not affiliated with" the NBA; operated by Be A Contender Software Services Inc., copyright 2012–2026 — [MSF data feeds](https://www.mysportsfeeds.com/data-feeds/)
- MySportsFeeds' FAQ still asks "How can you offer this for free?" and answers "Our costs are covered by our commercial subscribers" — [MSF FAQ](https://www.mysportsfeeds.com/faq/); the current pricing page instead lists personal use from CAD $5/month — [MSF pricing](https://www.mysportsfeeds.com/feed-pricing/)
- The MySportsFeeds FAQ refers to fixes planned "prior to the Fall of 2016", so parts of its public documentation are a decade old — [MSF FAQ](https://www.mysportsfeeds.com/faq/)
- API-Sports data is obtained from partners (search summary of terms) — [API-Sports terms](https://api-sports.io/terms)
- TheSportsDB on its own history: "The site originally had all methods available to use under the free API with no limits, but sadly it became too popular and was abused." — [TheSportsDB docs](https://www.thesportsdb.com/documentation)
- TheSportsDB artwork is user-created and Creative Commons licensed; the terms do not describe the data source — [TheSportsDB terms](https://www.thesportsdb.com/docs_terms_of_use.php)
- Tank01's site does not name its data sources — [tank01.com](https://www.tank01.com/)
- Goalserve says its data comes from "live stadium / TV reporting, statistic data collection and data exchange with other providers" — [Goalserve NBA prices](https://www.goalserve.com/sport-data-feeds/nba-api/prices)
- Sportradar is described as holding the official NBA partnership, at an estimated $500–$1,000+/month (competitor blog estimate) — [Highlightly blog](https://highlightly.net/blogs/best-nba-apis-in-2026)
- SportsBlaze's keyless cache carries no uptime or capacity commitment: "you are operating without a contract" (third party) — [sportsapis.dev review](https://sportsapis.dev/apis/sportsblaze)
- Sportmonks' former basketball page now returns 404 and the home page lists no basketball product — [sportmonks.com](https://www.sportmonks.com/)

### Inferences
- Because every hobby provider is unofficial, any of them can change coverage, price or terms abruptly. An adapter layer with a second provider is the practical mitigation.
- Balldontlie's terms were revised less than seven weeks before this check, and they reserve termination without notice; the current permissive wording should be archived with a date.
- MySportsFeeds' crowd-sourced, staff-entered model means stat corrections and live timeliness depend on its staff coverage, which I could not assess.
- From my prior knowledge, not verified this session: balldontlie was a fully free, keyless NBA API until about 2024, when it relaunched with mandatory keys and paid tiers; MySportsFeeds used Patreon for non-commercial access some years ago. Neither current site mentions this history.

### Gaps
- No dated outage reports, status pages or uptime figures were found for any provider.
- No Reddit, Hacker News or GitHub-issue discussion surfaced, so reliability complaints are unassessed.
- The date and details of balldontlie's move from free to paid were not confirmed from a primary source.
- Whether Sportmonks ever shipped, or discontinued, a basketball API is not documented on its site.
- Tank01's and SportsBlaze's underlying sources are undisclosed.

## 7. SDKs, OpenAPI specs and documentation quality

### Takeaway
Balldontlie has the strongest developer tooling of the hobby options: a public OpenAPI file, an MCP server, and reportedly official TypeScript and Python SDKs. TheSportsDB also publishes OpenAPI and Postman assets, while MySportsFeeds' docs are login-gated and Tank01's live only on RapidAPI.

### Cited Findings
- Balldontlie publishes a full NBA OpenAPI spec at `https://www.balldontlie.io/openapi/nba.yml` and a Google Sheets integration with 150+ functions — [BDL NBA docs](https://docs.balldontlie.io/)
- Balldontlie has OpenAPI specs for the Data API, Webhooks and Lab, and a native MCP server at mcp.balldontlie.io — [balldontlie.io](https://www.balldontlie.io/)
- The balldontlie NBA docs page itself lists no SDK packages, only cURL, JavaScript and Python examples — [BDL NBA docs](https://docs.balldontlie.io/); third parties report official TypeScript and Python SDKs — [sportsapis.dev review](https://sportsapis.dev/apis/balldontlie); [Highlightly blog](https://highlightly.net/blogs/best-nba-apis-in-2026)
- Balldontlie's key goes in an `Authorization` header as the bare key; support is community on Free and email on paid plans, plus a Discord (third party) — [sportsapis.dev review](https://sportsapis.dev/apis/balldontlie)
- The balldontlie NBA docs are one long page of about 159,000 characters covering every endpoint — [BDL NBA docs](https://docs.balldontlie.io/)
- MySportsFeeds' API documentation requires sign-in — [MSF API docs](https://www.mysportsfeeds.com/data-feeds/api-docs/)
- TheSportsDB provides Readme.io docs, Swagger/OpenAPI specs for v1 and v2, a Postman collection, MCP packages, and lists third-party client libraries — [TheSportsDB docs](https://www.thesportsdb.com/documentation)
- TheSportsDB v1 puts the key in the URL, "visible to anyone who wants to poke around your web requests"; v2 uses a header and is premium only — [TheSportsDB docs](https://www.thesportsdb.com/documentation)
- Tank01 documentation is hosted on RapidAPI with examples in 19 languages; support is by email and a monitored discussion board — [tank01.com](https://www.tank01.com/)
- Highlightly has no SDKs, REST only (its own blog) — [Highlightly blog](https://highlightly.net/blogs/best-nba-apis-in-2026)
- API-Sports offers a widget builder for embedding scores and standings (competitor blog) — [Highlightly blog](https://highlightly.net/blogs/best-nba-apis-in-2026)
- SportsBlaze has a small docs site with per-league sections — [SportsBlaze docs](https://docs.sportsblaze.com/)
- Rolling Insights offers REST, GraphQL for NFL and MLB, and a hosted MCP server (third party) — [sportsapis.dev review](https://sportsapis.dev/apis/rolling-insights)

### Inferences
- A published OpenAPI file makes it straightforward to generate a typed balldontlie client for the app's provider adapter, without depending on the vendor SDK.
- Providers reached through RapidAPI (Tank01, optionally API-Sports and Highlightly) add a second account and key system for every self-hoster, which complicates bring-your-own-key setup.
- API-Sports' bot wall blocked every automated read of its site in this session; that says nothing about API reliability but did prevent verification.

### Gaps
- Whether API-Sports publishes an OpenAPI spec or official SDKs was not confirmed.
- The existence and maintenance status of balldontlie's official SDK repositories were not checked on GitHub.
- MySportsFeeds' official client libraries, if still maintained, were not checked.
