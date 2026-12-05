# Enterprise and official-rights NBA data providers (Sportradar, SportsDataIO, Genius Sports, Stats Perform), state as of 5 December 2026

Reading notes for the report writer:

- All pages were accessed on 2026-12-05 unless another date is given. "Verified" means I opened the provider's own page. "Snippet only" means the text came from a search-result summary and the page itself was not opened (or returned HTTP 403).
- Page contents were extracted by an automated reader. Quoted clause numbers and wording from the Sportradar terms should be re-read in the original before anyone relies on them legally.
- Reddit could not be searched from this environment (the domain is blocked to the search tool), so first-hand developer price reports are thin. That is a real gap, not evidence that no such reports exist.
- Nothing here is legal advice.

## 1. Who holds official NBA data distribution rights, through which season, and does a non-betting fantasy app legally need official data?

### Takeaway
Sportradar is the NBA's exclusive worldwide data provider under a deal that started with the 2023-24 season and runs through 2030-31; Genius Sports held non-exclusive US betting-data rights from 2018 and I could not confirm that those survive today. "Official data" is a betting-market and commercial-licensing concept: US case law treats game scores and statistics as uncopyrightable facts, so the practical constraint on a fantasy app is the contract terms of whichever data source it uses, not a legal duty to buy official data.

### Cited Findings

Rights holders and dates:

- The NBA and Sportradar announced a "multiyear partnership agreement" on 17 November 2021. It "begins with the 2023-24 NBA season", keeps Sportradar as "the exclusive provider of NBA data worldwide", names it the "authorized global distributor of official NBA and WNBA betting data", adds "expanded distribution rights regarding the use of player tracking data", and "provides the NBA with an equity stake in Sportradar". The release gives no end date and no value. Verified. — [NBA.com release, 17 Nov 2021](https://www.nba.com/news/nba-sportradar-announce-landmark-long-term-global-partnership)
- Sportico (17 Nov 2021, republished by Yahoo Sports) reported the deal as eight years, starting 2023-24, worth "more than $1 billion" in cash and equity according to an unnamed source, with the NBA receiving 3% of Sportradar phased in over the term. It described the rights as "the exclusive rights to distribute NBA data to sportsbooks in the U.S. and abroad", covering NBA, WNBA and G League. Reported, single anonymous source for the value. — [Sportico via Yahoo Sports](https://sports.yahoo.com/nba-grabs-3-data-giant-125318714.html)
- A Sportradar release on its FanDuel agreement states that Sportradar's NBA partnership makes it "the exclusive worldwide provider of NBA, WNBA and NBA G League Data beginning with the 2023-24 season and running through the 2030-31 season". Snippet only; the page was not opened, but it is Sportradar's own site and matches the eight-year term Sportico reported. — [Sportradar content hub](https://sportradar.com/content-hub/news/industry-leaders-sportradar-and-fanduel-sign-long-term-agreement-for-official-nba-data-through-2030-31-season/)
- Sportradar's NBA API documentation states: "Sportradar is the Official Data Provider of NBA statistics." Verified. — [Sportradar NBA API overview](https://developer.sportradar.com/basketball/reference/nba-overview)
- Genius Sports: the NBA's first US betting-data partnerships (November 2018) gave Sportradar and Genius Sports non-exclusive rights to distribute official NBA betting data to licensed US sportsbooks; the NBA extended both in late October 2020 on a multi-year, non-exclusive basis with undisclosed financial terms. Snippet only. — [NBA PR, 2018](https://pr.nba.com/nba-betting-data-partnerships-sportradar-genius); [NBA PR, 2020 extension](https://pr.nba.com/nba-sportradar-genius-sports-group-partnerships)
- Genius Sports has NBA relationships that are not data-distribution rights: a March 2023 expansion of its Second Spectrum partnership for NBA League Pass analytics, and a December 2025 content and advertising platform launch with FanDuel Sports Network across NBA and WNBA broadcasts. Snippet only. — [Business Wire, 9 Mar 2023](https://www.businesswire.com/news/home/20230309005413/en/NBA-and-Genius-Sports-Second-Spectrum-Expand-Partnership-to-Deepen-NBA-League-Pass-Innovations-With-Enhanced-Basketball-Analytics-and-Develop-New-Next-Gen-Platform/); [Business Wire, 2 Dec 2025](https://www.businesswire.com/news/home/20251202921123/en/)

Whether an app legally needs official data:

- In NBA v. Motorola (2d Cir. 1997, 105 F.3d 841), the court held that Motorola and STATS did not misappropriate NBA property by transmitting real-time scores and statistics gathered from broadcasts, that game statistics are uncopyrightable facts, and that the underlying games are not copyrightable works. — [Justia, 105 F.3d 841](https://law.justia.com/cases/federal/appellate-courts/F3/105/841/598844/); [Wikipedia summary](https://en.wikipedia.org/wiki/National_Basketball_Ass%27n_v._Motorola,_Inc.)
- A secondary legal primer says C.B.C. Distribution and Marketing v. MLB Advanced Media (2007) reinforced this by finding that statistics used in fantasy baseball games were protected by First Amendment principles. Snippet only, secondary summary; I did not confirm the holding from the opinion. — [Nieman Lab, June 2009](https://www.niemanlab.org/2009/06/a-legal-primer-no-consistent-winner-in-the-turf-wars-between-sports-leagues-and-news-organizations/)
- Counterpoint from the same primer: the Eleventh Circuit sided with the PGA Tour on its real-time scoring system, reasoning that the investment needed to collect the data justified the Tour selling or licensing it. Snippet only. — [Nieman Lab, June 2009](https://www.niemanlab.org/2009/06/a-legal-primer-no-consistent-winner-in-the-turf-wars-between-sports-leagues-and-news-organizations/)

### Inferences
- "Through 2030-31" is consistent across two sources: 2023-24 plus eight seasons ends with 2030-31. No 2025 or 2026 renegotiation or extension surfaced in searches.
- Sportico's "exclusive ... in the U.S. and abroad" wording from 2023-24 implies Genius Sports' non-exclusive US betting-data rights ended after the 2022-23 season. I found no primary source confirming Genius Sports' current status, so treat this as likely, not established.
- For a non-betting fantasy app, "official data" in practice means: collected courtside by the league's scorers, fastest available, licensed with the league's blessing, and priced for sportsbooks and large media. Nothing found suggests a legal requirement for a fantasy app to use it. The binding constraints are (a) the terms of service of whatever source the app does use, and (b) how the data was obtained (the Motorola defendants gathered facts from broadcasts themselves; scraping a site in breach of its terms is a contract question that the case does not settle).
- Every non-official NBA feed is ultimately derived from either the official feed or the NBA's own published stats, so the "official vs unofficial" choice for tmmaculate is mostly about price, latency and licence terms, not accuracy of final box scores.

### Gaps
- No primary source found for the current status of Genius Sports' NBA betting-data rights after 2022-23.
- Not researched: US state "official league data" mandates (these apply to licensed sportsbooks for in-play wagering, not to free fantasy apps, but I have no citation), NBA trademark/logo rules, and player name/likeness rules for a free fantasy game.
- The size and structure of any non-betting "media data" sublicensing by Sportradar (who else may redistribute official NBA data to media and fantasy customers) was not found in public sources.

## 2. Sportradar: NBA API tiers, trial limits, production pricing, real-time and push feeds, box score stats, injuries, developer programmes

### Takeaway
Sportradar offers a free 30-day trial of the NBA API (v8) with real data but only 1,000 requests per rolling 30 days at 1 request per second, restricted by its terms to non-commercial internal evaluation; production access is a sales-negotiated contract with no published price. I found no startup, hobby, open-source or non-commercial production programme.

### Cited Findings

Trial (verified on Sportradar's developer site):

- "Our trials last 30 days." Defaults are "1,000 requests (quota) per rolling 30 days" and "1 QPS (queries per second)". After the trial ends, calls "will no longer return data". Longer or larger trials require contacting sales. — [Sportradar Getting Started: Your Account](https://developer.sportradar.com/getting-started/docs/your-account)
- Trial access "provides the same real-world data as production, with some rare exceptions", and the data "is not throttled or updated at a lesser frequency between trial and production access levels". — [Sportradar Getting Started: Your Account](https://developer.sportradar.com/getting-started/docs/your-account)
- "Production access is reserved for Sportradar customers." Upgrading means changing the `access_level` path segment from `trial` to `production`. — [Sportradar Getting Started: Your Account](https://developer.sportradar.com/getting-started/docs/your-account)
- Conflict: a Sportradar Tennis FAQ says trial keys last 90 days and that each trial key is specific to a single sport. Snippet only; the Getting Started page (30 days) is the more general and more likely current figure. — [Sportradar Tennis FAQ](https://developer.sportradar.com/tennis/v2/docs/faqs)
- A third-party directory (last updated 2 Nov 2026) says trials for push feeds, Live Odds and Probabilities "cannot be self-issued" and go through sales. Third-party, unattributed. — [sportsapis.dev Sportradar review](https://sportsapis.dev/apis/sportradar)

Trial and licence terms (Sportradar terms page, header "Last Updated: November 13, 2026"; verified, but re-read clauses before relying on them):

- Clause 1.14 defines the Free Trial as "non-commercial use of the Service provided by the Company to prospective customers", limited to internal evaluation. Clause 3.1: the trial customer "is not authorized, and agrees not to, use the Products in connection with any commercial use." Clause 3.2(vi) limits trial data to "internal use by Customer for purposes of evaluating whether Customer wants to enter" an agreement. Clause 3.3 lets Sportradar suspend or end a trial "at any time without notice, for any reason or for no reason." — [Sportradar Terms and Conditions](https://developer.sportradar.com/terms-and-conditions)

Production pricing:

- No NBA price is published. Sportradar's docs tie plans to a rolling 30-day request quota and a QPS limit; a FAQ refers to a pricing-page table of monthly requests needed to refresh one feed at various frequencies, which I could not retrieve. Snippet only. — [Sportradar Golf FAQ](https://developer.sportradar.com/golf/v2/docs/faqs)
- Third-party directory: "Pricing is not published", "enterprise pricing with custom contracts", rated at its top price tier (defined as "$1,000+/mo"). — [sportsapis.dev Sportradar review](https://sportsapis.dev/apis/sportradar)
- See section 6 for reported and anecdotal figures.

NBA API v8 feeds, latency and stats (verified):

- Feeds include Game Boxscore, Game Summary, Game Play-by-Play, Injuries, Daily Injuries, Schedule, Daily Schedule, Player Profile, Team Profile, Team Depth Chart, League Hierarchy, Daily Change Log, Daily Transfers, Standings, Seasonal Statistics and others. — [Sportradar NBA API overview](https://developer.sportradar.com/basketball/reference/nba-overview)
- Coverage statements: "Every NBA game – including preseason – updates in real-time, with live event positional data." Scores, clock and team/player data are provided "in near real time". Game stats are validated and moved to `closed` status 60 minutes after a game goes final. Injuries and transactions are updated "all day". — [Sportradar NBA API overview](https://developer.sportradar.com/basketball/reference/nba-overview)
- Game Summary cache/TTL: 60 seconds while a game is `scheduled`, 3 seconds while `inprogress`, 600 seconds once `closed`, 4 hours after seven days from `closed`. Data updates are labelled "Realtime". — [Sportradar NBA Game Summary reference](https://developer.sportradar.com/basketball/reference/nba-game-summary)
- Game Summary player stats include points, field goals, 2-point and 3-point makes/attempts, free throws, offensive/defensive/total rebounds, assists, steals, blocks, turnovers, minutes, plus/minus, fouls, `double_double` and `triple_double` flags, fast-break and second-chance stats, plus advanced metrics (efficiency, offensive/defensive rating, true shooting). Game Boxscore is lighter: team scores by quarter plus each team's leaders in points, rebounds and assists. — [Sportradar NBA Game Summary reference](https://developer.sportradar.com/basketball/reference/nba-game-summary); [Sportradar NBA API overview](https://developer.sportradar.com/basketball/reference/nba-overview)
- Push feeds: "Real-time customers are also offered five delivery Push Feeds to enhance speed." The overview lists Push Game Clock, Push Clock, Push Events, Push Statistics, Push Draft Picks and Push Draft Trades (six names against "five" in the text). — [Sportradar NBA API overview](https://developer.sportradar.com/basketball/reference/nba-overview)
- Third-party directory describes streaming as available from the "Realtime plan plus the push feed add-on (custom price; HTTP push)". Third-party, unattributed. — [sportsapis.dev Sportradar review](https://sportsapis.dev/apis/sportradar)

### Inferences
- A trial key is unusable for a hosted instance on three independent grounds: the terms limit it to internal evaluation, it expires after 30 days, and 1,000 requests per 30 days is about 33 requests a day. One post-game summary per game is roughly 7 games a day (1,230 regular-season games over about 25 weeks), so post-game box scores would just fit the quota, but live scoring would not: polling one in-progress game every 30 seconds for 2.5 hours is 300 requests, nearly a third of the month's quota for a single game.
- Game Summary, not Game Boxscore, is the feed a fantasy app needs: it carries every standard fantasy category (PTS, REB, AST, STL, BLK, TO, 3PM, FG/FT makes and attempts, double-double/triple-double flags).
- Polled REST latency is bounded by the 3-second in-progress cache; push feeds are a paid add-on for existing real-time customers and out of reach for a hobby budget.
- The tiering visible in public materials is: trial, then production plans sized by request quota and QPS (with "Realtime" as a named level), then push as an add-on. Exact tier names and feed bundles for NBA are not public.

### Gaps
- No official NBA price, minimum contract length, or minimum spend is published. Only a sales quote would settle it.
- I found no evidence of a Sportradar startup, academic, open-source or non-commercial production programme; absence of evidence here comes from the developer docs and terms, not from an explicit "we do not offer this" statement.
- The precise names of production tiers (for example whether NBA has distinct delayed vs real-time packages and what each includes) were not found on public pages.
- Exact wording of the injuries feeds (status values, practice reports, update timing beyond "all day") was not opened.

## 3. SportsDataIO: free trial, Discovery Lab, pricing for live NBA box scores, fantasy feeds, terms

### Takeaway
SportsDataIO's free trial returns scrambled (fake) data, and its only self-serve real-data product, Discovery Lab, is next-day delayed, capped at 100 to 1,000 calls per day, and licensed for personal non-commercial use only, with public-facing products explicitly requiring a commercial licence. Live NBA box scores exist only in the sales-negotiated Leagues API, for which no price is published.

### Cited Findings

Access ladder (verified on SportsDataIO's developer pages):

- Free trial: "30-day free trial", "instant access, no credit card required". "Player names, scores, and stats are scrambled — realistic but not real." "Data is not real — cannot be used for analysis or display." "Small daily call limit" (no number given). All endpoints, all 13 sports. No SLA or dedicated support. — [SportsDataIO Developers](https://sportsdata.io/developers); [Getting Started](https://sportsdata.io/developers/getting-started)
- Conflicts on the trial: (a) another SportsDataIO page and a third-party review say the trial key never expires (snippet only for the SportsDataIO page), against "30-day" on the developer pages; (b) the NBA API documentation carries a note on every endpoint that the free trial "only provides access to the UEFA Champions League (Competition ID: 3)", against "all 13 sports". The NBA-docs note may be stale boilerplate; unresolved. — [SportsDataIO APIs page](https://sportsdata.io/apis); [sportsapis.dev review, updated 2 Nov 2026](https://sportsapis.dev/apis/sportsdata-io); [SportsDataIO NBA API documentation](https://sportsdata.io/developers/api-documentation/nba)
- Third-party review: trial scores, stats and odds are shifted by 5 to 20 percent and names are fictional. Third-party. — [sportsapis.dev review](https://sportsapis.dev/apis/sportsdata-io)
- Discovery Lab: "Self-serve access to real sports data at an affordable price point." Data is "Next-day delayed (not live)"; "Data is delayed by one day — not suitable for live applications." Limit "100–1,000 API calls per day depending on tier." Covers NFL, NBA, MLB, NHL, College Football, College Basketball, Golf and NASCAR. "Not licensed for commercial redistribution." Intended for personal projects, hobby apps and personal fantasy tools. No SLA. — [SportsDataIO Developers](https://sportsdata.io/developers); [Getting Started](https://sportsdata.io/developers/getting-started)
- Discovery Lab's own site: aimed at "students, hobbyists and independent developers" as "personal use APIs"; provides "access to last season's data – for free", "no credit card required"; paid packages are Fantasy ("scores, statistics, projections and more"), Odds, and Fantasy + Odds. No prices are shown on the public page. — [Discovery Lab](https://discoverylab.sportsdata.io/)
- Dev Key: scrambled data with "No daily call limits", but "Requires sales approval and a realistic path to a commercial agreement." — [SportsDataIO Developers](https://sportsdata.io/developers)
- Replay: real historical game data replayed on the live feed schedule for testing; "Only available for select sports"; session-based. — [Getting Started](https://sportsdata.io/developers/getting-started)
- Leagues API (production): real-time live data, "Unlimited API calls", 13 sports; "Requires a sales conversation and commercial agreement"; "Pricing based on use case, feeds and leagues required." — [SportsDataIO Developers](https://sportsdata.io/developers)

Pricing:

- No dollar figures appear on SportsDataIO's developer, getting-started or Discovery Lab public pages (checked 2026-12-05). One listing says current-season Discovery Lab prices are shown in the portal after login (snippet only). — [SportsDataIO Developers](https://sportsdata.io/developers); [Discovery Lab](https://discoverylab.sportsdata.io/)
- Third-party figure for Discovery Lab: "free for last season's data, or $99 to $149/month ($599 to $899/year)". The review (updated 2 Nov 2026) does not say where the figure comes from. An earlier search summary matched this to Fantasy at $99/month or $599/year and Fantasy + Odds at $149/month or $899/year. Unverified against a primary source. — [sportsapis.dev review](https://sportsapis.dev/apis/sportsdata-io)
- A 2026 comparison blog describes Discovery Lab as "$99/mo per league (personal use, next-day delayed data)". Snippet only; I did not confirm which of the surfaced pages carries the figure, and "per league" conflicts with nothing I could verify either way. — [candidate source: playcallerapp.com NBA API guide](https://playcallerapp.com/blog/nba-api-for-developers)
- A page on a pages.dev domain presents what it calls a March 2026 internal strategy review mentioning a proposed $29 entry price and current pricing of about $50 to $75 per month. Provenance unknown and marked confidential; do not rely on it. — [discovery-lab.pages.dev](https://discovery-lab.pages.dev/comparison)

NBA feeds (verified, NBA API documentation; only the first 100,000 characters of a 158,000-character page were read):

- Recommended call intervals: Box Scores Delta by Date 3 seconds; Box Score [Live & Final] 1 minute; Player Game Stats by Date [Live & Final] 5 minutes; Games by Date [Live & Final] 5 seconds; Play By Play Delta 3 seconds; Schedules 5 minutes. "Due to stat corrections, box scores are subject to change after the game is Final." — [SportsDataIO NBA API documentation](https://sportsdata.io/developers/api-documentation/nba)
- Injuries are delivered through Player Details endpoints: Player Details by Injured (1-minute interval), by Team (10 minutes), by Active (1 hour). Starting Lineups by Date returns "projected and confirmed starting lineups" (3-minute interval). — [SportsDataIO NBA API documentation](https://sportsdata.io/developers/api-documentation/nba)
- Third-party: the API caches content for at least 3 seconds; the docs state no per-minute limit and no 429 response. Third-party. — [sportsapis.dev review](https://sportsapis.dev/apis/sportsdata-io)

Licence terms (verified, SportsDataIO help centre and terms of service):

- "Personal, non-commercial projects do not need a commercial license; see the Discovery Lab product." "Discovery Lab is licensed for personal, non-commercial use only; public-facing, revenue-generating, or business-operated products require a commercial license." — [SportsDataIO Help: Data Rights and Licensing](https://sportsdata.io/help/data-rights-and-licensing-questions)
- Under a commercial licence: displaying raw data to users is allowed "within your license scope", but "Redistributing or reselling the feed itself as a standalone data product is not permitted." Storing is allowed: "Commercial licenses permit ingesting, caching, and storing API responses on your own infrastructure for the operation of your licensed product", with "no forced refresh intervals or caching restrictions". Attribution "is a standard requirement of commercial licenses." Licences "are quoted per client based on leagues and competitions required, feeds require[d], and the use case." — [SportsDataIO Help: Data Rights and Licensing](https://sportsdata.io/help/data-rights-and-licensing-questions)
- Terms of service section 15.8 grants purchasers a "non-transferable, non-sublicensable right and license"; the copyright notice says no content may be "copied, distributed, republished, uploaded, posted or transmitted in any way" except as the terms allow. The page has no last-updated date beyond a 2026 copyright footer and contains no Discovery Lab-specific or API-key clauses. — [SportsDataIO Terms of Service](https://sportsdata.io/terms-of-service)

### Inferences
- Discovery Lab cannot power tmmaculate's public hosted instance. The licence wording lists "public-facing" separately from "revenue-generating", so being free and ad-free does not help. It also cannot do live scoring at all because of the one-day delay.
- Discovery Lab could plausibly fit a private self-hosted league (one person's own key, friends-only instance, next-day scoring), but "personal use" for an instance several people log into is a grey area I could not resolve from the public text.
- The scrambled trial is useful only for building and testing an adapter against SportsDataIO's schema. Its data may not be displayed.
- Live NBA box scores from SportsDataIO therefore require the Leagues API under a commercial agreement, where the 3-second delta endpoints would support live fantasy scoring technically.
- SportsDataIO is not an NBA official data partner per anything found; its NBA feed is an independent product. Its help centre does not address the official/unofficial question.

### Gaps
- No primary-source price for Discovery Lab's paid packages or for the NBA Leagues API. Portal prices are behind a login I did not create.
- Whether Discovery Lab's paid packages include NBA injuries and projections specifically is not stated on the public page (it says "scores, statistics, projections and more").
- Whether SportsDataIO applies separate licensing to injury data was not found in the portion of the NBA docs that was read.
- No Discovery Lab-specific terms document was found; the personal-use restriction comes from the help centre FAQ.

## 4. Genius Sports and Stats Perform: anything for individual developers?

### Takeaway
Neither offers a self-serve, free or individual tier that I could find: Stats Perform says its products are "designed for organisations rather than individual use", and Genius Sports' developer portal documents APIs for existing customers with no public sign-up. Both are enterprise-contract only for practical purposes, and neither is the current exclusive NBA data distributor.

### Cited Findings
- Stats Perform's pricing FAQ: "As our solutions and services are designed for organisations rather than individual use, please contact our expert sales team for a customised quote optimised for your specific needs." It says products and pricing are tailored to "large and small enterprise-level clients" and that it works with startups and smaller organisations. Snippet only; the page returned HTTP 403 to direct fetch on 2026-12-05. — [Stats Perform FAQ: Pricing and Licensing](https://www.statsperform.com/faqs/stats-perform-faqs-pricing-licensing/)
- Stats Perform lists "NBA & Global Basketball" among Live Player Stats coverage. Snippet only. — [Stats Perform Live Player Stats](https://www.statsperform.com/products/live-player-stats/)
- A third-party API directory describes Opta access as partner-gated through Stats Perform sales. Third-party, snippet only. — [apis.io Stats Perform entry](https://apis.io/providers/opta-stats-perform/)
- A competitor (Sportmonks) characterises Opta as sitting behind enterprise contracts and procurement while advertising its own self-serve plans from €29/month. Competitor marketing, snippet only, and about football rather than NBA. — [Sportmonks "Opta alternative"](https://www.sportmonks.com/football-api/alternatives/opta/)
- Genius Sports' developer portal documents a Data Warehouse/Statistics Engine REST API ("matches, players, statistics etc. both past and future"), a Streaming API ("near/real-time ... event by event data as well as aggregated statistics for matches in progress"), LiveStats in-arena feeds, and Fixtures/Matching APIs. Test environments are labelled "(customer testing)" and "(internal use only)". The page describes no self-serve sign-up, no free tier, no key-issuance process, and does not mention the NBA. Verified. — [Genius Sports developer portal](https://developer.geniussports.com/)

### Inferences
- Genius Sports' public developer documentation appears to serve leagues and federations that run Genius' own LiveStats scoring software and their downstream customers, not NBA data consumers. I found no route for an individual to obtain NBA box scores from Genius Sports.
- Stats Perform sells NBA coverage to media and betting customers, but as a sales-quoted enterprise product. A solo, zero-revenue project is outside the audience its own FAQ describes.
- For tmmaculate these two can be recorded as "not available at hobby scale" without further investigation.

### Gaps
- No published prices, minimum contract values or licence terms for NBA data from either company.
- Stats Perform's own pages could not be opened directly (HTTP 403), so its quotes rest on search snippets.
- I found no explicit statement from Genius Sports that individuals are refused; the conclusion rests on the absence of any sign-up path.

## 5. Do the terms allow an open source bring-your-own-key model, public display, caching, and redistribution through tmmaculate's own public API?

### Takeaway
A bring-your-own-key design is not prohibited as such, since each self-hoster would be the licensee of their own key, but every provider's terms that I could read block the specific things tmmaculate needs: trial and personal tiers exclude public or production use, and paid licences are scoped to display on the customer's own named properties, with redistribution of the feed as a data product (which a public stats API resembles) forbidden. None of the terms mention open source.

### Cited Findings

Sportradar (terms "Last Updated: November 13, 2026"; verified, re-read before relying):

- Licence purpose, clause 2.1: use is "for the sole purposes of displaying Data and Content provided through each such Product." Clause 2.3: the customer "agrees not to use the Service in connection with any website, mobile application or other online service" beyond the specified Properties. Clause 2.2(vii): no exploitation of Data or Content "other than display on the Properties authorized for the Products." — [Sportradar Terms and Conditions](https://developer.sportradar.com/terms-and-conditions)
- Clause 2.2(i): the customer may not "make the Service available to any other third party" or run it as a service bureau, and may not "copy, modify or make derivative works of the Products." Clause 2.2(iv): may not "use the Service to develop a competitive product offering." Exception for "authorized third parties, such as Personnel or developers, who are contractually bound" to the terms. — [Sportradar Terms and Conditions](https://developer.sportradar.com/terms-and-conditions)
- Keys: clause 2.1.2, "Customer is responsible for all activities occurring under an API key or product credentials issued to Customer." — [Sportradar Terms and Conditions](https://developer.sportradar.com/terms-and-conditions)
- Storage and deletion: the Service definition (1.21) contemplates delivery "for storage on customer servers"; there is no separate caching clause. On termination (7.4) the customer must begin destroying all data within 30 days and certify compliance within 90 days. — [Sportradar Terms and Conditions](https://developer.sportradar.com/terms-and-conditions)
- Attribution: clause 2.12 requires a "powered by Sportradar" logo on the Properties; 2.9.1 requires a third-party trademark disclaimer in the customer's terms of use. — [Sportradar Terms and Conditions](https://developer.sportradar.com/terms-and-conditions)
- Sportradar's documentation says its APIs are "not intended to be called directly from a client application" (as quoted by a third-party review). — [sportsapis.dev Sportradar review](https://sportsapis.dev/apis/sportradar)
- The terms do not address open source software. — [Sportradar Terms and Conditions](https://developer.sportradar.com/terms-and-conditions)

SportsDataIO (verified):

- Discovery Lab is "licensed for personal, non-commercial use only; public-facing, revenue-generating, or business-operated products require a commercial license", and is "Not licensed for commercial redistribution." — [SportsDataIO Help: Data Rights and Licensing](https://sportsdata.io/help/data-rights-and-licensing-questions); [SportsDataIO Developers](https://sportsdata.io/developers)
- Commercial licences allow public display "within your license scope", allow caching and storage with no forced refresh interval, require attribution, and forbid "Redistributing or reselling the feed itself as a standalone data product". Licences are "non-transferable, non-sublicensable". — [SportsDataIO Help: Data Rights and Licensing](https://sportsdata.io/help/data-rights-and-licensing-questions); [SportsDataIO Terms of Service](https://sportsdata.io/terms-of-service)
- Scrambled trial data "cannot be used for analysis or display." — [SportsDataIO Developers](https://sportsdata.io/developers)

### Inferences
- Bring-your-own-key: shipping AGPL code that contains a Sportradar or SportsDataIO adapter, with no key and no data in the repository, does not itself touch either licence. Each self-hoster must hold their own agreement and comply with it. The catch is that no key a hobbyist can actually obtain permits a public deployment: Sportradar trial keys are evaluation-only for 30 days, and Discovery Lab keys are personal-use, next-day data.
- The repository must not include provider data (seed files, fixtures recorded from real responses, cached dumps). Sportradar's deletion-on-termination clause and SportsDataIO's no-redistribution wording both point that way. SportsDataIO's scrambled trial output is the safer source for test fixtures, though its "cannot be used for ... display" wording should be checked before committing even that.
- tmmaculate's public API returning player stats is the highest-risk feature under both providers' terms. Sportradar limits use to display on authorised properties and bars making the service available to third parties; SportsDataIO bars redistributing the feed as a standalone data product. An endpoint returning raw box score lines to anonymous callers looks like redistribution; an endpoint returning derived fantasy points for a league's own members looks more like the licensed product's normal operation. Where that line sits would be set in the individual contract, not in public terms.
- Caching is less of a problem than expected: both providers contemplate storing data on the customer's own servers for the life of the licence. The obligations arrive at termination (Sportradar) and at the redistribution boundary (both).
- Genius Sports and Stats Perform publish no terms that an individual could accept, so the question does not arise for them.

### Gaps
- No provider's public terms address open source, self-hosting, or multi-tenant "each operator brings a key" architectures explicitly. A written answer from sales would be the only definitive source.
- Whether a Sportradar or SportsDataIO commercial contract can be scoped to include a public read API is unknown; it would be a negotiated term.
- Production-agreement text for SportsDataIO's Leagues API is not public; the help-centre FAQ summarises it.
- Sportradar's definition of "Properties" (how many sites or apps one licence covers, and whether a self-hosted fork counts as a new property) was not extracted.

## 6. Realistic reported price ranges when official pricing is "contact sales"

### Takeaway
No current first-hand quote for NBA data from any of the four providers was found; the only first-hand figure is a 2016 Hacker News comment of roughly $3,000 a month for Sportradar, and the rest are unattributed competitor or directory estimates ranging from about $500 to over $10,000 a month. The only number at hobby scale is SportsDataIO Discovery Lab at a third-party-reported $99 to $149 a month, for delayed personal-use data.

### Cited Findings
- First-hand, dated: a Hacker News commenter who was a Sportradar customer wrote in June 2016 that licensing cost roughly $3k a month and called the service too expensive, with occasional data errors. Sport and feed scope not specified in the snippet; ten years old. Snippet only. — [Hacker News item 11837102](https://news.ycombinator.com/item?id=11837102)
- A commenter in an older Hacker News football-data thread put a major provider at around $25k a year; the thread does not clearly say which provider. Snippet only. — [Hacker News item 7778239](https://news.ycombinator.com/item?id=7778239)
- Competitor claim: Sportradar "requires enterprise contracts starting at $10,000+/month". Competitor marketing, no source given, snippet only. — [SharpAPI "Sportradar alternative"](https://sharpapi.io/compare/sportradar-alternative)
- Competitor or blog claim: Sportradar in the range €1,300 to €4,990+ per month on annual contracts with minimum commitments. Snippet only; I did not confirm which surfaced page carries it. — [candidate source: OddsPapi blog on enterprise feed pricing](https://oddspapi.io/blog/?p=3926)
- 2026 blog guides: Sportradar "typically $500-5,000+/mo" and "commonly reported from about $5,000+ per month", with one guide describing "a sales conversation, a contract, and a budget starting in the low thousands per month". Snippets only; attribution among the surfaced pages not confirmed. — [candidate sources: SharpAPI sports data API comparison](https://sharpapi.io/compare/sports-data-apis); [Moneyline "12 Best Sports Data APIs in 2026"](https://www.moneylineapp.com/blog/best-sports-apis); [PlayCaller NBA API guide](https://playcallerapp.com/blog/nba-api-for-developers)
- Directory rating: Sportradar at the top tier of a scale whose top band is "$1,000+/mo"; SportsDataIO one band lower. Directory's own research, updated 2 Nov 2026. — [sportsapis.dev Sportradar](https://sportsapis.dev/apis/sportradar); [sportsapis.dev SportsDataIO](https://sportsapis.dev/apis/sportsdata-io)
- G2 and Datarade list Sportradar pricing as contact-for-quote. Snippet only. — [G2 Sportradar pricing](https://www.g2.com/products/sport-radar/pricing); [Datarade Sportradar profile](https://datarade.ai/data-providers/sportradar/profile)
- SportsDataIO Discovery Lab: $99 to $149 a month, or $599 to $899 a year, per a third-party review that does not cite its source. — [sportsapis.dev SportsDataIO](https://sportsapis.dev/apis/sportsdata-io)
- A Vendr marketplace page for SportsDataIO exists and may hold buyer-reported contract values; not opened. — [Vendr: SportsDataIO](https://www.vendr.com/marketplace/sportsdataio)

### Inferences
- The estimates disagree by more than an order of magnitude and mostly come from parties selling a cheaper alternative, so the defensible statement is only that Sportradar production access for NBA is priced in the thousands of dollars a month, not that any specific figure is right. That is two to three orders of magnitude above a hobby budget.
- SportsDataIO's live NBA Leagues API has no reported figure at all in what I found. Given that its delayed personal tier is reported around $100 to $150 a month, the live commercial product is presumably well above that, but that is a guess with no source.
- The realistic conclusion for tmmaculate is that none of the four enterprise providers can supply live NBA box scores to a free public instance at hobby cost, and the official-rights route (Sportradar) is closed on both price and licence scope. The enterprise providers are best treated as optional adapters that a well-funded self-hoster could plug in with their own contract.

### Gaps
- Reddit was not searchable from this environment, so developer threads on r/sportsanalytics, r/fantasyfootball and similar could not be checked. This is the most likely place for recent first-hand quotes.
- No 2024 to 2026 first-hand quote for Sportradar NBA, SportsDataIO NBA Leagues API, Genius Sports or Stats Perform was found.
- Several figures above are from search snippets where I could not confirm which page carried the number; they are marked "candidate source" and should not be quoted as attributed facts.
- The Vendr page for SportsDataIO was not opened and might contain buyer-reported contract ranges.
