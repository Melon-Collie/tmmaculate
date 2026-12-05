# Unofficial and free NBA data sources (NBA.com endpoints, ESPN hidden API, Basketball Reference, community data files) — state as of 5 Dec 2026

Conventions used below:
- **[V]** = verified on a primary page (terms page, repo README/changelog, policy page) fetched 5 Dec 2026.
- **[A]** = anecdote (issue comment, PR description, forum post); dated where possible.
- **[T]** = my own single test request on 5 Dec 2026 from this research sandbox (a cloud/datacentre host, egress through a proxy, plain `curl`, one request per host). One data point only.
- Quotes are kept short. Terms pages were read through a summarising fetcher, so wording should be re-checked against the live page before being relied on legally.

---

## 1. NBA endpoints: what exists, what the live box score contains, freshness, headers, cloud-IP blocking, 2025-2026 breakages, injury report

### Takeaway
Both NBA hosts are now hostile to server-side use: `stats.nba.com` silently drops cloud/datacentre IPs (long-standing, still true), and `cdn.nba.com` (the live JSON files), which was open until spring 2026, has returned Akamai `403 Access Denied` to many clients since May 2026, with header workarounds (Referer, browser User-Agent) that work for some hosts and not others. The live box score JSON has every standard fantasy category and updates roughly every 10-30 s, but it cannot be treated as a dependable unattended source from a cloud host.

### Cited Findings

**Endpoint inventory**
- [V] nba_api groups NBA.com access into three families: `stats` (stats.nba.com: player/team stats, box scores, play-by-play), `live` (in-game feeds from cdn.nba.com) and `static` (player/team reference data shipped inside the package). Live endpoints are `ScoreBoard`, `BoxScore(game_id)`, `PlayByPlay(game_id)` and `Odds`. — [nba_api on PyPI, v1.12.0, 24 Oct 2026](https://pypi.org/project/nba-api/)
- [V] Live box score URL pattern: `https://cdn.nba.com/static/json/liveData/boxscore/boxscore_{game_id}.json` (10-digit game id). — [nba_api live boxscore docs](https://github.com/swar/nba_api/blob/master/docs/nba_api/live/endpoints/boxscore.md)
- [A] Other cdn.nba.com files in use by projects in 2026: `liveData/scoreboard/todaysScoreboard_00.json`, `liveData/playbyplay/playbyplay_{gameId}.json` (includes shot x/y and substitutions), `staticData/scheduleLeagueV2_1.json` (full season schedule), `staticData/playerIndex.json` (player index). History reaches back to at least 2019-20. — [fantasyscout issue #139, 29 Oct 2026](https://github.com/rodelBeronilla/fantasyscout/issues/139); [nba_api issue #665](https://github.com/swar/nba_api/issues/665)
- [V] stats.nba.com endpoints wrapped by nba_api and their 2025-26 churn: `ScoreboardV3`, `BoxScoreSummaryV3` added Nov 2025; `PlayByPlayV2` now "returns empty JSON" (use `PlayByPlayV3`); `ScoreboardV2` returns empty line scores for 2025-26 games; `BoxScoreTraditionalV2` deprecated; `BoxScorePlayerTrackV2` removed (HTTP 500); `PlayerFantasyProfile` removed; `ScheduleLeagueV2` exported since v1.10.0. — [nba_api CHANGELOG](https://github.com/swar/nba_api/blob/master/CHANGELOG.MD)
- [V] nba_api README: "NBA.com does not announce new, changed, or removed endpoints." — [nba_api README](https://github.com/swar/nba_api/blob/master/README.md)
- [V] hoopR 3.1.0 moved `nba_schedule()` off the stats.nba.com `scheduleleaguev2` endpoint (it returned "Connection was reset", verified by the maintainers 16 May 2026) to a public CDN JSON file. — [hoopR NEWS](https://ftp.fau.de/cran/web/packages/hoopR/news/news.html). Note: nba_api still ships `ScheduleLeagueV2`, so the two projects disagree on whether that stats endpoint is alive.

**Live box score content (cdn.nba.com `boxscore_{id}.json`)**
- [V] Player `statistics` fields: assists, blocks, blocksReceived, fieldGoalsAttempted/Made/Percentage, foulsOffensive, foulsDrawn, foulsPersonal, foulsTechnical, freeThrowsAttempted/Made/Percentage, minus, minutes, minutesCalculated, plus, plusMinusPoints, points, pointsFastBreak, pointsInThePaint, pointsSecondChance, reboundsDefensive/Offensive/Total, steals, threePointersAttempted/Made/Percentage, turnovers, twoPointersAttempted/Made/Percentage. — [nba_api live boxscore docs](https://github.com/swar/nba_api/blob/master/docs/nba_api/live/endpoints/boxscore.md)
- [V] Player non-stat fields: status, notPlayingReason, notPlayingDescription, order, personId, jerseyNum, starter, oncourt, played, name, nameI, firstName, familyName (position appears in sample JSON). Game-level: gameId, gameTimeUTC, gameEt, gameStatus, gameStatusText, period, gameClock, regulationPeriods, attendance, arena, officials, homeTeam, awayTeam. — [same](https://github.com/swar/nba_api/blob/master/docs/nba_api/live/endpoints/boxscore.md)
- [V] Team `statistics` adds benchPoints, biggestLead, pointsFromTurnovers, leadChanges, timesTied, team rebounds/turnovers and similar. — [same](https://github.com/swar/nba_api/blob/master/docs/nba_api/live/endpoints/boxscore.md)

**Freshness during games**
- [A] Measured 9-11 Nov 2026 by a fantasy data pipeline: box score files "changed on nearly every 10 s read", stat lines were about 30 s old in their pipeline, each file took 0.3-0.9 s to fetch; the scoreboard file (`todaysScoreboard`) changed far less often ("median gap between changes was 600 s"), so clock/status/score should be read from the box score, not the scoreboard. — [court-vision/data-platform PR #51, merged 11 Nov 2026](https://github.com/court-vision/data-platform/pull/51)
- [A] nba_api issue (Feb 2026): `gameStatus and gameStatusText not updating (scoreboardV3)` — a matching complaint about scoreboard staleness on the stats host. — [nba_api issue list, #631](https://github.com/swar/nba_api/issues)
- No official statement of update cadence or delay exists for cdn.nba.com (searched; none found). The only vendor-published cadence found was for a different (paid) provider. — [Sportradar update frequencies](https://developer.sportradar.com/basketball/docs/nba-ig-update-frequencies)

**Headers**
- [V] nba_api v1.10.2 (30 Sep 2025): stats headers changed to a Chrome 140 User-Agent plus `Sec-Ch-Ua`, `Sec-Ch-Ua-Mobile`, `Sec-Fetch-Dest`; the old `x-nba-stats-origin` and `x-nba-stats-token` headers were dropped. v1.11.4 (20 Feb 2026): User-Agent updated again "to fix broken requests". — [nba_api CHANGELOG](https://github.com/swar/nba_api/blob/master/CHANGELOG.MD)
- [V] nba_api v1.11.6 (22 Oct 2026): cdn.nba.com "returned `403 Access Denied` for the default headers"; the live client now sends a current Firefox User-Agent and `Referer: https://www.nba.com/`. — [nba_api CHANGELOG](https://github.com/swar/nba_api/blob/master/CHANGELOG.MD)
- [A] Users on stats.nba.com in Feb-Mar 2026 report browser-like headers (Chrome UA, nba.com Origin and Referer) help, but multi-request scripts still time out for some; no threshold identified; 10 s sleeps did not help one user. — [nba_api issue #633](https://github.com/swar/nba_api/issues/633)

**Cloud/datacentre IP blocking: stats.nba.com**
- [V] nba_api README (Oct 2026): "`stats.nba.com` throttles rapid requests and does not respond to many cloud-hosting IP ranges (AWS, GCP, Azure, Colab, and others)." Suggested remedies: sleep between calls, raise timeout, route through a proxy or set `NBA_API_PROXY`. — [nba_api on PyPI](https://pypi.org/project/nba-api/)
- [V] hoopR 3.1.0 NEWS states stats.nba.com and stats.wnba.com are "blocking datacenter/cloud IPs". — [hoopR NEWS](https://ftp.fau.de/cran/web/packages/hoopR/news/news.html)
- [A] Older PHP client README: blocking "seems to occur on many cloud hosting providers such as Amazon AWS, Digital Ocean, and Heroku" (pre-2026, not re-verified). — [jasonroman/nba-api](https://github.com/jasonroman/nba-api)
- [A] Author of a TypeScript NBA client (HN, approx. Mar 2026): "stats.nba.com sits behind Akamai bot protection that rejects requests based on TLS fingerprints"; Node/Bun built-in fetch is blocked; AWS, GCP, Azure connections are dropped. — [Hacker News, gek0z, "Show HN: NBA-API-ts"](https://news.ycombinator.com/threads?id=gek0z)
- [A] GitHub-hosted Actions runners cannot reach the stats API (project ADR). — [fantasyscout issue #139](https://github.com/rodelBeronilla/fantasyscout/issues/139)
- [T] 5 Dec 2026: one request to `https://stats.nba.com/stats/scoreboardv3?GameDate=2026-12-04&LeagueID=00` with Chrome UA, Referer and Origin from this cloud sandbox timed out after 25 s with 0 bytes received (the classic silent-drop behaviour). — [endpoint tested](https://stats.nba.com/stats/scoreboardv3?GameDate=2026-12-04&LeagueID=00)
- Fly.io and Hetzner specifically: no source found naming them; see Gaps.

**Cloud/datacentre IP blocking: cdn.nba.com (changed in 2026)**
- [A] ~Mar 2026: live endpoints on cdn.nba.com have "no protection, so those work from anywhere". — [Hacker News, gek0z](https://news.ycombinator.com/threads?id=gek0z). Contradicted from May 2026 onward by the items below.
- [A] 12 May 2026: "looks like all cdn.nba endpoints are responding with 403"; workaround posted 13 May: add `Referer: https://www.nba.com/`. — [nba_api issue #670](https://github.com/swar/nba_api/issues/670)
- [A] 4-22 May 2026: `scheduleLeagueV2_1.json`, "used for years", "just stopped working today"; "Getting Access Denied" across VPNs and devices; still worked from a home server with DevTools-copied headers; browser-like UA/Referer/Origin fixed it for another user. 21 Jul 2026: a Discord-bot author reports the header fix "Doesnt seem to work anymore". — [nba_api issue #665](https://github.com/swar/nba_api/issues/665)
- [A] 27 May 2026: 403 is an HTML "Access Denied" page from the CDN WAF; "Referer alone is sufficient to get through the CDN currently"; commenter warns NBA "frequently update[s] their anti-scraping measures". — [nba_api issue #678](https://github.com/swar/nba_api/issues/678)
- [A] 29 Oct 2026: a probe from a GitHub-hosted runner sending browser-like headers got 403 for box score and schedule; the author's home machine also got 403 after a burst of requests; conclusion: "The CDN is behind Akamai bot management, so it is not a dependable unattended source". Issue closed "not planned" on 22 Nov 2026. — [fantasyscout issue #139](https://github.com/rodelBeronilla/fantasyscout/issues/139)
- [A] 20 Nov 2026: cdn.nba.com liveData returned "403 Access Denied from the dev machine". — [nodesbio/cue issue #31](https://github.com/nodesbio/cue/issues/31)
- [A] Counter-example: a production fantasy pipeline was polling cdn.nba.com box scores every ~10 s in Nov 2026 (hosting not stated), so it does work from some hosts. — [court-vision PR #51](https://github.com/court-vision/data-platform/pull/51)
- [T] 5 Dec 2026: one request to `todaysScoreboard_00.json` with Chrome UA + `Referer: https://www.nba.com/` + `Origin` from this cloud sandbox returned HTTP 403, `text/html`, Akamai "Access Denied" body, in 0.19 s. — [endpoint tested](https://cdn.nba.com/static/json/liveData/scoreboard/todaysScoreboard_00.json)

**Other 2025-2026 breakages**
- [A] ~7-10 Oct 2026: every `stats.nba.com/stats/*` call returned HTTP 200 `text/html` from `Server: AkamaiNetStorage` ("We are unable to process your request at the moment") for about three days, at a few requests per day, from multiple IPs; cdn.nba.com still worked for that reporter. Resolved without explanation. — [nba_api issue #696](https://github.com/swar/nba_api/issues/696)
- [A] 12-20 Feb 2026: widespread stats.nba.com read timeouts on second and later requests; partially fixed by nba_api 1.11.4 header change; one user reported "only stats API is failing. Live endpoints are alive". — [nba_api issue #633](https://github.com/swar/nba_api/issues/633)
- [A] Still-open reports late 2026: "NBA Stats API requests consistently timing out across multiple endpoints (nba_api 1.9.0 and 1.11.6)" (22 Oct 2026); "NBA Api timeout" (12 Mar 2026, 11 comments). — [nba_api issue list](https://github.com/swar/nba_api/issues)

**Injury report**
- [V] The NBA publishes the official injury report on nba.com as timestamped PDFs, e.g. `https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-03-01_11_30AM.pdf`; the page says reports are updated continually through the day. File names in 2025-26 moved from hourly (`_05PM`) to 15-minute granularity (`_10_15PM`, `_08_45PM`). Rows list team, player, status (Out, Questionable, Doubtful, Probable, Available) and reason; some teams show "not yet submitted". — [NBA injury report page](https://www.nba.com/players/injury-report); [sample PDF](https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-03-01_11_30AM.pdf); [older hourly sample](https://ak-static.cms.nba.com/referee/injury/Injury-Report_2025-12-05_05PM.pdf)
- [V] Parsers: `nbainjuries` (PyPI, MIT, Python 3.10+, needs a Java runtime because it uses tabula-py; asks users to respect NBA Terms of Use). `nba-injury-report-pdf-to-df` uses pdfplumber, built for the January 2025 layout and warns a format change will break it. — [nbainjuries](https://pypi.org/project/nbainjuries/); [nba-injury-report-pdf-to-df](https://pypi.org/project/nba-injury-report-pdf-to-df/)
- [V] nba_api has no injury endpoint (README and changelog 1.10-1.12 contain none). — [nba_api README](https://github.com/swar/nba_api/blob/master/README.md)
- [V] The live box score itself carries per-game availability (`status`, `notPlayingReason`, `notPlayingDescription`). — [nba_api live boxscore docs](https://github.com/swar/nba_api/blob/master/docs/nba_api/live/endpoints/boxscore.md)

### Inferences
- cdn.nba.com changed posture around 4-12 May 2026 (during the playoffs) from open to Akamai-protected. Since then access looks reputation-based (IP/ASN plus header and probably TLS fingerprint), not a simple header check: the same header set works for some users and fails for others, a burst can flip a home IP to 403, and both a GitHub runner and this sandbox were refused with full browser-like headers.
- For a public hosted instance on Fly.io or a VPS, stats.nba.com should be assumed unreachable without a residential proxy, and cdn.nba.com should be assumed unreliable. Self-hosters on home connections are much more likely to succeed, which makes these endpoints plausible only as an optional, off-by-default adapter.
- If the cdn box score is reachable it is sufficient for live fantasy scoring (all nine standard categories plus on-court and DNP flags); poll the per-game box score rather than the scoreboard file.
- The PDF injury report is on a different host (`ak-static.cms.nba.com`); it was fetchable by search crawlers in 2026, which suggests lighter protection, but that was not tested from a cloud IP.

### Gaps
- No source names Fly.io or Hetzner explicitly for either host; the evidence is for AWS, GCP, Azure, Colab, DigitalOcean, Heroku, GitHub-hosted runners and Cloudflare-adjacent hosts.
- No authoritative measurement of cdn.nba.com lag behind real game time; only the "changes every ~10 s / ~30 s old" pipeline observation.
- Whether cdn.nba.com blocking is by ASN, TLS fingerprint, request rate or geography is unconfirmed; no NBA statement exists.
- Could not read the hidden tail of the nba_api issue threads through the GitHub API (repo access not enabled in this session); summaries come from rendered issue pages.
- A JSON form of the injury report (if any) was not found; one PyPI package (`nba-injury-report`) claims to use "the NBA's public API" for injury reports from 2021-22 onward, but the endpoint could not be confirmed. — [nba-injury-report on PyPI](https://pypi.org/project/nba-injury-report/)

---

## 2. NBA.com Terms of Use: automated access, statistics, fantasy

### Takeaway
The NBA.com Terms of Use (last updated 13 July 2026) expressly forbid using "NBA Statistics" in any fantasy game, in any live or near-live product, or in any regularly updated statistics database without consent, and require prominent NBA.com attribution. A fantasy app fed from NBA.com endpoints is squarely inside the prohibited uses, whether or not it earns revenue.

### Cited Findings
All from [NBA.com Terms of Use](https://www.nba.com/termsofuse) (also served at [nba.com/terms](https://www.nba.com/terms)), Section 9 "NBA Statistics", page dated 13 July 2026 [V]:
- Attribution: "any use, display, or publication of the NBA Statistics shall include a prominent attribution to NBA.com".
- Purpose limit: use only for "legitimate news reporting or private, non-commercial purposes".
- No use with "any sponsorship or commercial identification".
- No use "in connection with any gambling activity (including legal gambling activity)".
- Fantasy: no use "in connection with any fantasy game or other commercial product or service".
- Live: no use with "any product or service that presents a live, near-live" or other real-time or archived play-by-play account of a game (clause vi).
- Database: no use with "any website, product, or service that features a database" of comprehensive, regularly updated statistics without the Operator's express prior consent (clause vii).
- General content clause (Section 1): "No Basketball Content from the Services may be reproduced, republished, uploaded, posted, modified, reused" without written permission.
- Automated access: a keyword search of the terms found no clause using "robot", "spider", "scrape", "crawl", "data mining" or "artificial intelligence"; the only "automated" hit concerns text messaging. Governing law is New York (Section 19); disputes go to arbitration (Section 17).
- [V] NBA.com/Stats FAQ separately says stats are not available for download for academic or personal use (search-result summary of the FAQ; not re-fetched). — [NBA.com/Stats FAQ](https://www.nba.com/stats/help/faq)
- [V] nba_api's own README: "Data retrieved with this package comes from NBA.com and is subject to the NBA.com Terms of Use" and the project is "not affiliated with, endorsed by, or sponsored by the NBA." — [nba_api README](https://github.com/swar/nba_api/blob/master/README.md)
- [A] A 2026 fantasy data project summarised its reading of the terms as: "credit the source, and keep the raw tables private". — [fantasyscout issue #139](https://github.com/rodelBeronilla/fantasyscout/issues/139)
- Legal background (US case law, not terms): the Second Circuit held in 1997 that transmitting real-time NBA scores and statistics gathered from broadcasts was not misappropriation, and scores are facts not protected by copyright. — [NBA v. Motorola, 105 F.3d 841](https://law.justia.com/cases/federal/appellate-courts/F3/105/841/598844/); [Wikipedia summary](https://en.wikipedia.org/wiki/National_Basketball_Ass%27n_v._Motorola,_Inc.)
- The Eighth Circuit held in 2007 (505 F.3d 818) that a fantasy operator's First Amendment interest in using player names and statistics outweighed publicity rights, so no licence was needed; the Supreme Court denied certiorari in June 2008. — [Harvard JOLT Digest](https://jolt.law.harvard.edu/digest/major-league-baseball-advanced-media-v-cbc-distribution-and-marketing); [Loeb & Loeb summary](https://www.loeb.com/en/insights/publications/2007/10/cbc-distribution--marketing-inc-v-major-league-b__)

### Inferences
- The clause wording is "any fantasy game *or other* commercial product or service". One could argue a zero-revenue, ad-free fantasy game is not "commercial", but the sentence names fantasy games without that qualifier, and clauses (vi) live/near-live and (vii) regularly updated database independently catch a live-scoring fantasy app. Reading the terms as permitting tmmaculate would be strained.
- The case law protects the facts (anyone may publish box-score numbers they gather lawfully); it does not excuse breaching a site's terms or circumventing its bot protection when taking those facts from NBA.com's servers. In Motorola the data came from watching broadcasts, not from the league's feed.
- The absence of an explicit anti-bot clause does not help much, because the use restrictions attach to the statistics themselves and the technical blocking shows the NBA's intent.
- For an AGPL project, shipping an NBA.com adapter that each self-hoster enables on their own responsibility is a different risk profile from the project's public instance pulling the data itself; the terms bind whoever makes the requests.

### Gaps
- Terms text was read through a summarising fetcher limited to short quotes; clause numbering (i-vii) and exact wording should be confirmed on the live page before publication.
- No NBA developer programme, free tier, or non-commercial licence was found in this research; official licensed distribution (e.g. via Sportradar/Genius) belongs to the paid-provider research strand.
- This is not legal advice; enforceability of browsewrap terms against a server-side client that never views the page was not researched.

---

## 3. ESPN hidden API: endpoints, freshness, blocking, stability, terms

### Takeaway
ESPN's undocumented JSON API covers everything tmmaculate needs (scoreboard, per-game summary with box score and play-by-play, teams, rosters, athletes, injuries), needs no key or special headers, and answered from a cloud IP on 5 Dec 2026 with a 4-second cache. But since August 2026 ESPN's Akamai WAF has been intermittently 403-ing server and cloud egress on one host or another, and Disney's terms prohibit automated access outright.

### Cited Findings

**Endpoints**
- [V] Community-documented NBA paths under `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/`: `/scoreboard`, `/news`, `/teams`, `/teams/:team`. — [akeaswaran gist, last active 30 Nov 2026](https://gist.github.com/akeaswaran/b48b02f1c94f873c6655e7129910fc3b)
- [V] Same schema across sports (swap `football/nfl` for `basketball/nba`): `/summary?event={id}`, `/teams/{team}/roster`, `/teams/{team}/schedule`, `/injuries`, `/news`; standings at `site.api.espn.com/apis/v2/sports/{sport}/{league}/standings`; athlete detail at `site.web.api.espn.com/apis/common/v3/sports/{sport}/{league}/athletes/{id}`; core API at `sports.core.api.espn.com/v2/sports/{sport}/leagues/{league}/...`. — [cors.dev ESPN API guide, checks dated 18 Oct 2026](https://cors.dev/guides/espn-api); [nntrn gist, last active 8 Nov 2026](https://gist.github.com/nntrn/ee26cb2a0716de0947a0a4e9a157bc1c)
- [A] NBA game summary example: `https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba/summary?region=us&lang=en&contentorigin=espn&event={id}` (box score and play-by-play); NBA injuries: `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries` (team filter by abbreviation); the core-API injuries variant returns player links without names. — [search summary of community gists; see akeaswaran gist comments](https://gist.github.com/akeaswaran/b48b02f1c94f873c6655e7129910fc3b); [Zuplo guide, Oct 2024](https://zuplo.com/blog/2024/10/01/espn-hidden-api-guide)
- [V] hoopR wraps these as `espn_nba_*` functions (scoreboard, pbp, team box, player box, betting, standings) and publishes the results as nightly-style data files. — [hoopR README](https://github.com/sportsdataverse/hoopR)
- [A] ESPN's box score reports a "didNotPlay" reason that one fantasy project uses for DNP status. — [fantasyscout issue #139](https://github.com/rodelBeronilla/fantasyscout/issues/139)

**Freshness**
- [T] 5 Dec 2026: `site.api.espn.com/.../basketball/nba/scoreboard` returned HTTP 200 JSON (51 KB, 0.31 s) from this cloud sandbox with only a browser User-Agent; response headers `cache-control: max-age=4` and `access-control-allow-origin: *`; season object showed 2026-27. — [endpoint tested](https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard)
- [V] "the scoreboard is cached for 1 to 8 seconds (`Cache-Control` max-age)". — [cors.dev guide](https://cors.dev/guides/espn-api)
- [A] Measured 20 Nov 2026 on live NBA games: core plays endpoint lagged "7-35s on live action, median 16s" behind each play's `wallclock` stamp; the site `summary` endpoint lagged 19-49 s (medians 24-28 s); `cdn.espn.com/core/nba/playbyplay` was ruled out (`max-age=189`, 36 plays behind); ~200 s of polling three endpoints every 3 s produced no errors. Small sample; reference clock semantics unverified. — [nodesbio/cue issue #31](https://github.com/nodesbio/cue/issues/31)

**Rate limiting and blocking**
- [V] "ESPN publishes no docs or rate limits for these endpoints" and "nothing guarantees they stay the same". — [cors.dev guide](https://cors.dev/guides/espn-api)
- [A] 5-7 Aug 2026: users began getting "You don't have permission to access" 403s on `site.api.espn.com` (e.g. from Google Sheets); switching host to `site.web.api.espn.com` fixed it for several; one needed 2-3 minutes between requests; 15 Sep: `.web` "made no difference" for another. — [akeaswaran gist comments](https://gist.github.com/akeaswaran/b48b02f1c94f873c6655e7129910fc3b)
- [A] 19 Sep 2026: every request to `site.api.espn.com` returned 403 "Access Denied" (Akamai/edgesuite) "regardless of User-Agent"; diagnosis: "Egress IP reputation-flagged by Akamai (VPN/hosting address)"; `site.web.api.espn.com` returned 200 for the same path. — [niraj-envision/touch-bar issue #9](https://github.com/niraj-envision/touch-bar/issues/9)
- [A] 20 Oct 2026: ESPN's WAF "refuses per-athlete stats requests from Cloudflare egress" (403 x28) while "the same URL and headers return 200 from a residential IP"; mitigation was a 30-minute backoff and falling back to requests from the user's device. — [tiffanyrieth/nwslapp-proxy PR #157](https://github.com/tiffanyrieth/nwslapp-proxy/pull/157)
- [A] Other Oct 2026 reports (search summaries of PR titles, not individually read): from ~14 Oct ESPN answered 403 to Cloudflare Workers on `sports.core.api.espn.com` and `site.web.api.espn.com` while `site.api.espn.com` still answered; another project found the reverse; projects added browser-side fetch fallbacks because the endpoints send CORS `*`. — [blazewalker59/sportsline PR #17](https://github.com/blazewalker59/sportsline/pull/17); [jacobhl3ca/nospoilerscores PR #430](https://github.com/jacobhl3ca/nospoilerscores/pull/430); [zohnner/zohn-sports-stats PR #17](https://github.com/zohnner/zohn-sports-stats/pull/17)
- [V] cors.dev's own proxy (on Cloudflare) is refused: "ESPN's CDN refuses requests from cors.dev's servers on Cloudflare". — [cors.dev guide](https://cors.dev/guides/espn-api)

**Stability history**
- [V] ESPN had an official public developer API (launched 2012) and closed it in 2014: no new keys, existing public keys stopped working 8 Dec 2014; ESPN's stated reason was that it did not justify the cost. — [App Developer Magazine](https://appdevelopermagazine.com/the-world-wide-leader-in-sports-leaves-developers-in-a-world-of-hurt-as-espn-closes-public-api/); [CMSWire](https://www.cmswire.com/cms/customer-experience/espn-slam-dunks-its-public-api-026291.php); [TechCrunch 2012 launch](https://techcrunch.com/2012/03/05/espn-developer-center-and-apis)
- [A] Sep 2026 behaviour changes: date-range scoreboard queries began returning HTTP 400 ("Failed to get events endpoint"); single dates, `dates=YYYYMM`, and `limit=` (e.g. `limit=300` to get all 155 NBA events in a month; default caps at 100) still work. — [akeaswaran gist comments](https://gist.github.com/akeaswaran/b48b02f1c94f873c6655e7129910fc3b)
- [V] hoopR 3.1.0: ESPN's `summary` payload "now frequently ships an empty `pickcenter` array" (odds), ESPN changed `dates=` handling, and wrappers now catch transient ESPN HTTP errors. — [hoopR NEWS](https://ftp.fau.de/cran/web/packages/hoopR/news/news.html)
- [A] Gist commenters report ESPN support does not correct data errors in the hidden API when emailed (Aug 2026). — [akeaswaran gist comments](https://gist.github.com/akeaswaran/b48b02f1c94f873c6655e7129910fc3b)

**Terms**
- [V] Disney Terms of Use (dated 24 May 2024 on the page; covers products "branded Disney, ABC, ESPN, Marvel, Pixar, Lucasfilm, FX"): licence is "for your personal, noncommercial use only" (2.A). — [Disney Terms of Use](https://disneytermsofuse.com/english/)
- [V] Section 2.B prohibits to "access, monitor, copy or extract the Disney Products using a robot, spider, script, or other automated means", including for "creating or developing any AI Tool, data mining or web scraping". — [Disney Terms of Use](https://disneytermsofuse.com/english/)
- A search summary indicates the Disney+/ESPN/Hulu Subscriber Agreement was updated 5 Feb 2026; not fetched, and it governs streaming subscriptions rather than espn.com data. — [Subscriber Agreement](https://www.disneyplus.com/welcome/subscriber-agreement)

### Inferences
- ESPN is technically the most usable of the three unofficial sources from a cloud host today: no key, no header games, 1-10 s cache, live lag in the 15-50 s range, good enough for live fantasy scoring.
- The August-October 2026 pattern (403s by egress network, moving between `site.api`, `site.web.api` and `sports.core.api`) suggests ESPN is actively tightening against server-side consumers. Any integration needs host fallback, long backoff on 403/429 ("never poll a blocked upstream") and an expectation of outages. Cloudflare egress is the worst affected; other clouds are hit by IP reputation.
- Because the endpoints send `Access-Control-Allow-Origin: *`, a browser-side fetch from each user's device is technically possible and is what several projects fell back to; that changes who makes the request but not the terms position.
- Disney's terms are stricter than the NBA's on automation (explicit robot/script ban) but say nothing fantasy-specific. Use by tmmaculate's server would breach 2.B as written.

### Gaps
- No ESPN statement on rate limits or on the hidden API exists; all blocking evidence is anecdotal.
- ESPN NBA box score stat field list was not enumerated from a primary document (hoopR's `espn_nba_player_box` schema would be the place to confirm).
- A widely cited repo of ESPN endpoint docs (`pseudo-r/Public-ESPN-API`) returned 404 on 5 Dec 2026; reason unknown (renamed, private, or removed).
- Yahoo and CBS undocumented endpoints were not researched in depth: nothing in the 2025-2026 sources surveyed pointed to them as NBA stat sources for open source projects.

---

## 4. Basketball Reference / Sports Reference: data use, bot policy, API or licensing

### Takeaway
Sports Reference permits only slow, incidental scraping (under 20 requests per minute, with session "jail" for violators), explicitly prohibits bots without written permission and building tools, sites or competing services from scraped data, and offers no API. It is unusable for live or daily fantasy feeds and unsuitable even as an optional source for an app.

### Cited Findings
- [V] "Currently we will block users sending requests to" FBref and Stathead "more often than ten requests in a minute" and to other sites (Basketball Reference included) "more often than twenty requests in a minute", "regardless of bot type and construction and pages accessed". — [Sports Reference bot-traffic page, published 26 Oct 2022, updated 29 May 2024](https://www.sports-reference.com/bot-traffic.html)
- [V] Penalty: "If you violate this rule your session will be in jail for up to a day." — [bot-traffic page](https://www.sports-reference.com/bot-traffic.html). The 429 error page instead says "in jail for an hour" (and mentions "thirty pages in less than a minute" as a trigger); that page carries a 2000-2023 copyright footer and may be stale. — [Sports Reference 429 page](https://www.sports-reference.com/429.html)
- [V] No API: "we can not provide the data available as a download on our site"; an API "would mitigate some issues, but it's not our business model"; most data comes from "third parties who sell the data to us". — [429 page](https://www.sports-reference.com/429.html); [bot-traffic page](https://www.sports-reference.com/bot-traffic.html)
- [V] Data Use page (points to Clause 5 of the Site Terms of Use): prohibits using site content to create a data store that "competes with or constitutes a material substitute" for SR's services, or a competing service; prohibits bots/scrapers without express written permission; prohibits "training, fine-tuning, prompting, or instructing artificial intelligence models"; says not to build websites or tools based on scraped SR data without permission; notes some datasets' licences "completely preclude redistribution". — [SR and Data Use](https://www.sports-reference.com/data_use.html)
- [V] The same page acknowledges facts cannot be copyrighted and may be reused under copyright law. — [SR and Data Use](https://www.sports-reference.com/data_use.html)
- [V] Custom data: SR will not fulfil custom data requests below a minimum of $5,000 per request (via feedback form). Suggested paid sources are Sports Info Solutions, Sports Direct Inc. (Gracenote) and Spotrac; free sources listed are baseball/hockey only (Lahman, Retrosheet, Hockey Summary Project). Sportradar is not mentioned. — [SR and Data Use](https://www.sports-reference.com/data_use.html)
- [V] Stathead is SR's paid query subscription, promoted from the 429 page; it is a web tool, not an API, and has the tighter 10 requests/minute bot limit. — [429 page](https://www.sports-reference.com/429.html); [bot-traffic page](https://www.sports-reference.com/bot-traffic.html)
- [V] `basketball_reference_scraper` README: SR added a rate limiter blocking more than 20 requests per minute, and older scrapers relied on a widgets subdomain no longer used. — [basketball_reference_scraper](https://github.com/vishaalagartha/basketball_reference_scraper)
- [V] hoopR 3.1.0 notes a sibling stats site (RealGM) now sits behind a Cloudflare challenge that "returns HTTP 403 to every libcurl-based client", forcing headless Chrome. — [hoopR NEWS](https://ftp.fau.de/cran/web/packages/hoopR/news/news.html)

### Inferences
- At 20 requests/minute with one HTML page per game, Basketball Reference could physically serve nightly box scores for a slate (about 15 pages), but it has no live data, the app-building prohibition is explicit, and the hosted instance's IP could be jailed for a day by a single bug. It adds nothing ESPN or NBA.com endpoints do not already provide.
- SR's licensing constraint is upstream (their data is bought from vendors), so permission for redistribution is unlikely at any hobby-scale price; $5,000 per one-off request confirms this is not a path for a no-revenue project.

### Gaps
- The full Site Terms of Use Clause 5 text was not fetched separately; the Data Use page's summary of it is what is quoted.
- Whether SR blocks cloud ASNs outright (beyond rate jail) was not established.
- The Data Use page showed no explicit revision date.

---

## 5. Cease-and-desist letters or blocking aimed at open source projects and apps

### Takeaway
No documented cease-and-desist from the NBA, ESPN or Sports Reference against an open source stats or fantasy project was found; enforcement in practice is technical (Akamai bot management, IP reputation blocking, rate jail), plus ESPN's 2014 withdrawal of its public API. Absence of evidence here is weak evidence: such letters are often private.

### Cited Findings
- Searches for NBA/ESPN/Sports Reference cease-and-desist actions against stats.nba.com clients, ESPN hidden-API apps, or Basketball Reference scrapers returned no such case; results were only access restrictions and rate limits. — [nba_api repo (active, MIT, 130+ endpoints)](https://github.com/swar/nba_api); [SR 429 page](https://www.sports-reference.com/429.html)
- [V] nba_api remains published and actively released (v1.12.0 on 24 Oct 2026, seven releases Nov 2025 to Oct 2026), which is inconsistent with the NBA having forced takedown of the best-known client. — [nba_api on PyPI](https://pypi.org/project/nba-api/)
- [A] Early sign of NBA restricting data technically rather than legally: SportVU movement endpoints were closed off ("parts of NBA stats API closed off?"), pre-2026. — [bttmly/nba-movement issue #1](https://github.com/bttmly/nba-movement/issues/1)
- [V] ESPN closed its official public API in 2014, cutting off third-party developers by policy rather than letters. — [App Developer Magazine](https://appdevelopermagazine.com/the-world-wide-leader-in-sports-leaves-developers-in-a-world-of-hurt-as-espn-closes-public-api/); [API Evangelist commentary, Aug 2014](https://apievangelist.com/2014/08/08/public-apis-are-tough-when-you-are-in-a-tightly-controlled-industry/)
- [A] One gist commenter (17 Sep 2026) speculated ESPN's 2026 tightening is a reaction to "All of the slop apps hitting their API". — [akeaswaran gist comments](https://gist.github.com/akeaswaran/b48b02f1c94f873c6655e7129910fc3b)
- [V] Litigation history in this area has been league/player bodies versus commercial operators, and the operators won on the use of facts: NBA v. Motorola (1997) and C.B.C. v. MLB Advanced Media (2007). — [Justia: NBA v. Motorola](https://law.justia.com/cases/federal/appellate-courts/F3/105/841/598844/); [Harvard JOLT Digest: CBC](https://jolt.law.harvard.edu/digest/major-league-baseball-advanced-media-v-cbc-distribution-and-marketing)

### Inferences
- The realistic risk for tmmaculate is operational (the feed stops, the hosted instance's IP is blocked, mid-game) rather than a lawsuit, but a public hosted fantasy product is exactly the use the NBA terms single out, so it is more exposed than a library or a private analytics script.
- Using proxies or TLS impersonation to defeat Akamai moves from "ignoring terms" to "circumventing access controls", which raises the legal and reputational stakes for a project that wants to be a clean public instance.

### Gaps
- No reliable source confirming or ruling out private takedown letters to small apps; no DMCA notices against NBA data repos were searched for in GitHub's DMCA repository.
- No fantasy-specific enforcement case involving these three sources was found.

---

## 6. How popular open source projects handle blocking, proxies and terms

### Takeaway
The libraries do not solve blocking; they document it and hand the problem to the user: rotate browser-like headers when NBA changes its checks, expose a proxy setting, and disclaim affiliation while pointing at the NBA terms. Projects that need unattended cloud runs either use proxies, run from non-cloud machines, or switch to ESPN.

### Cited Findings
- [V] **nba_api (Python, MIT)**: README states stats.nba.com "does not respond to many cloud-hosting IP ranges"; remedies are sleep, longer timeout, `proxy=` (single or random from a list) or `NBA_API_PROXY`. v1.12.0 added `NBA_API_REQUIRE_PROXY=1` (raise if no proxy set) and masks proxy credentials in errors. — [nba_api on PyPI](https://pypi.org/project/nba-api/); [CHANGELOG](https://github.com/swar/nba_api/blob/master/CHANGELOG.MD)
- [V] nba_api header churn as the maintenance model: UA/header updates in v1.10.2 (Sep 2025), v1.11.4 (Feb 2026), v1.11.6 (Oct 2026, live client Referer + Firefox UA). The live-client 403 was reported 12 May 2026 but the fix shipped in a release only on 22 Oct 2026 (five months). — [CHANGELOG](https://github.com/swar/nba_api/blob/master/CHANGELOG.MD); [issue #670](https://github.com/swar/nba_api/issues/670)
- [V] nba_api v1.12.0 docs now include a list of endpoints stats.nba.com "fails on or no longer serves". — [CHANGELOG](https://github.com/swar/nba_api/blob/master/CHANGELOG.MD)
- [A] nba_api issue tracker 2025-26 is dominated by timeouts, empty result sets and silently changed endpoints (about 70 issues opened Jul 2025 to Dec 2026, including "Issue with multiple requests" with 27 comments and "Recommended rate limit" still open). — [nba_api issues](https://github.com/swar/nba_api/issues)
- [V] **hoopR / sportsdataverse (R, MIT)**: notes stats.nba.com "blocking datacenter/cloud IPs"; 3.0.0's move to httr2 "quietly stopped honoring proxies"; 3.1.0 restored `proxy =` and `options(hoopR.proxy = ...)`; three NBA Stats functions are marked defunct because endpoints "answer HTTP 500 or 400 for every parameter set tried". Latest version described is 3.2.0 (3.1.0 published 25 Aug 2026 per rdocumentation). — [hoopR NEWS](https://ftp.fau.de/cran/web/packages/hoopR/news/news.html); [hoopR README](https://github.com/sportsdataverse/hoopR)
- [V] hoopR's README gives no terms for the underlying sources beyond the package's MIT licence. — [hoopR README](https://github.com/sportsdataverse/hoopR)
- [A] **NBA-API-ts (TypeScript)**: author says Node/Bun built-in fetch is rejected by Akamai TLS fingerprinting, so the client accepts a custom fetch implementation (i.e. a TLS-impersonating one). — [Hacker News, gek0z](https://news.ycombinator.com/threads?id=gek0z)
- [A] **jasonroman/nba-api (PHP)**: README warns of blocking on AWS, DigitalOcean, Heroku; works locally (pre-2026). — [jasonroman/nba-api](https://github.com/jasonroman/nba-api)
- [V] **espn-api (cwendt94, Python, MIT)**: wraps ESPN's *Fantasy* API for public or private leagues (football and basketball; others in development); README says nothing about ESPN terms or blocking. It reads ESPN fantasy league data, not a general NBA stats feed. — [cwendt94/espn-api](https://github.com/cwendt94/espn-api)
- [A] **nbastatR (R)**: last published docs date from 2021 with a "Relaunch Coming Soon" note; a documentation rebuild in June 2025; effectively dormant. — [rdocumentation nbastatR](https://rdocumentation.org/packages/nbastatR/versions/0.1.11003); [rdrr.io nbastatR](https://rdrr.io/github/abresler/nbastatR)
- [A] **Application-level patterns in 2026**: backoff windows after a refused batch and "Never poll a blocked upstream"; host fallback between ESPN hosts; pushing fetches to the end user's browser/device; abandoning cdn.nba.com because there is "no working around a bot block". — [nwslapp-proxy PR #157](https://github.com/tiffanyrieth/nwslapp-proxy/pull/157); [touch-bar issue #9](https://github.com/niraj-envision/touch-bar/issues/9); [fantasyscout issue #139](https://github.com/rodelBeronilla/fantasyscout/issues/139)
- [V] nba_api's live client parsed error pages as JSON, so a 403 surfaced as a misleading `JSONDecodeError`; an error-handling fix was proposed (PR #679) but no changelog entry through 1.12.0 confirms it shipped. — [issue #678](https://github.com/swar/nba_api/issues/678); [CHANGELOG](https://github.com/swar/nba_api/blob/master/CHANGELOG.MD)

### Inferences
- No mature TypeScript equivalent of nba_api with a track record emerged from this research; a Node backend would be maintaining its own header set and chasing NBA's changes, with a lag similar to nba_api's (weeks to months of breakage per incident).
- "Bring your own proxy" is the ecosystem's de facto answer for cloud hosts. For a free public instance that means paying for residential proxies to evade a block, which fits neither the budget nor the clean-hands posture.
- Any NBA.com or ESPN adapter must check HTTP status and content-type before parsing, treat HTML bodies as block signals, and degrade gracefully.

### Gaps
- `nba-api-client` (npm) and other Node clients were not individually reviewed; their 2026 maintenance state is unknown.
- sportsdataverse-py and nbastatR issue trackers were not read directly.
- Where sportsdataverse runs its data-refresh jobs (GitHub-hosted vs self-hosted vs proxied) is not stated in NEWS or README, which matters because GitHub-hosted runners are reportedly blocked by stats.nba.com.

---

## 7. Is there an "nflverse for NBA"? Community data files and their freshness

### Takeaway
Yes, roughly: sportsdataverse publishes hoopR NBA data files (ESPN-sourced and NBA-Stats-sourced play-by-play, team box, player box, schedules) as GitHub release assets that were 1-3 days old on 5 Dec 2026. That is good for player/schedule seeding and next-day box scores, not for live scoring, and the files inherit the upstream terms problem.

### Cited Findings
- [V] hoopR `load_*()` functions read release assets on `sportsdataverse-data`; `load_nba_pbp()` covers seasons 2002-2027; ESPN-based loaders read `espn_nba_*` release tags; a separate `load_nba_stats_*()` family reads NBA-Stats-sourced files. — [hoopR README](https://github.com/sportsdataverse/hoopR); [sportsdataverse-data releases](https://github.com/sportsdataverse/sportsdataverse-data/releases)
- [V] Since hoopR 2.1.0 the loaders use sportsdataverse-data release URLs "instead of `hoopR-data` repository URL". — [hoopR NEWS](https://ftp.fau.de/cran/web/packages/hoopR/news/news.html)
- [V] Status snapshot read 5 Dec 2026: producer `hoopR-nba-data` (ESPN) play-by-play, team box, player box and schedules all had latest asset dated 2026-12-02 and status "Fresh"; producer `hoopR-nba-stats-data` (NBA Stats) play-by-play, team box, player box and schedules had latest asset 2026-12-04; draft 2026-11-08; draft combine 2026-10-18. The status page itself is regenerated nightly; no per-dataset cadence is stated. — [sportsdataverse status](https://sportsdataverse.org/status)
- [V] README: status "badges ... are rebuilt nightly from each producer's latest workflow run and newest release files." — [hoopR README](https://github.com/sportsdataverse/hoopR)
- [V] hoopR is MIT-licensed; the README states no licence or terms for the data files themselves. — [hoopR README](https://github.com/sportsdataverse/hoopR)
- [V] **shufinskiy/nba_data** (Apache-2.0): play-by-play and shot data from stats.nba.com (1996-97 on), pbpstats (2000-01 on), data.nba.com (2016-17 on) as `.tar.xz` CSV archives; title covers through 2024-25; last dated update note 26 Feb 2025; motivated by "limits on requests on the NBA website". Historical archive, not a current feed. — [shufinskiy/nba_data](https://github.com/shufinskiy/nba_data)
- [A] **wyattowalsh/nbadb** (Kaggle "basketball" dataset): built on nba_api; README says the database is updated daily via scheduled Kaggle notebooks, with box score coverage including traditional, advanced, hustle and tracking tables. Currency in Dec 2026 not verified. — [wyattowalsh/nbadb](https://github.com/wyattowalsh/nbadb)
- [A] Other Kaggle sets are often stale or irregular: one "daily" play-by-play/box score set said it "should be up to date by the end of 8/2025". — [zachht dataset mirror](https://baselight.app/u/kaggle/dataset/zachht_nba_play_by_play_and_box_scores)
- [V] nba_api's `static` module ships player and team reference lists inside the package (refreshed per release, e.g. v1.11.5 on 21 Oct 2026), usable as an offline player/team seed. — [nba_api on PyPI](https://pypi.org/project/nba-api/); [CHANGELOG](https://github.com/swar/nba_api/blob/master/CHANGELOG.MD)

### Inferences
- sportsdataverse release assets are downloaded from GitHub's CDN, so they sidestep NBA/ESPN blocking entirely and are trivially consumable from Node (parquet/CSV/RDS over HTTPS). Observed lag of 1-3 days makes them a reasonable free source for player index, schedule and backfilled box scores, and a poor one for nightly fantasy scoring that users expect by morning (ESPN-sourced files were three days behind on the day checked).
- The data in those files originates from ESPN and NBA.com, so redistributing it inside a fantasy product carries the same terms questions as section 2 and 3, one step removed; the project also depends on a volunteer pipeline that itself fights the same blocks (hoopR had to move its schedule function to the CDN file and restore proxy support in 2026).
- There is no NBA equivalent with nflverse's breadth for injuries or live data; injuries would still need the NBA PDF or ESPN's injuries endpoint.

### Gaps
- Exact refresh schedule of hoopR-nba-data and hoopR-nba-stats-data (nightly vs every few days) is not documented; only a single-day snapshot of asset dates was observed.
- File formats and exact asset URLs for the NBA releases were not enumerated (the releases page was not paged through).
- Whether sportsdataverse has ever received objections from ESPN or the NBA about republishing is unknown; nothing was found.
- Kaggle dataset licences and their Dec 2026 freshness were not checked on Kaggle itself.
