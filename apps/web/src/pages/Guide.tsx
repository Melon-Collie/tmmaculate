// The API guide: how to do things with the API, in the order someone
// writing a first script meets them. What each endpoint takes and gives is
// in the reference (Reference.tsx); this is the part a list cannot say.
import { Link } from "react-router";

function Code({ children }: { children: string }) {
  return <pre className="schema">{children}</pre>;
}

/** A whole script, to show the pieces together. `origin` is this site. */
const script = (origin: string) => `const API = "${origin}/api/v1";
const headers = { Authorization: \`Bearer \${process.env.TMM_TOKEN}\` };

async function get(path) {
  const res = await fetch(API + path, { headers });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error.message);
  return body;
}

const { leagues } = await get("/leagues");
for (const league of leagues.filter((one) => !one.ended)) {
  const { teams } = await get(\`/leagues/\${league.id}/standings\`);
  console.log(league.name);
  for (const row of teams) {
    console.log(\`  \${row.rank}. \${row.team.name} \${row.wins}-\${row.losses}-\${row.ties}\`);
  }
}`;

export function Guide() {
  const origin = window.location.origin;
  const api = `${origin}/api/v1`;
  const auth = '-H "Authorization: Bearer $TMM_TOKEN"';
  const json = '-H "Content-Type: application/json"';

  return (
    <>
      <h1>API guide</h1>
      <p>
        The app itself is a client of this API and does nothing a script of yours cannot. This page
        walks through the things a script usually wants. What every endpoint takes and gives is in
        the <Link to="/reference">reference</Link>.
      </p>

      <section>
        <h2>Signing in</h2>
        <p>
          Make a token on <Link to="/account">your account page</Link>. It is shown once; keep it
          somewhere a script can read it, such as an environment variable, and send it with every
          request. Whatever sends it is you.
        </p>
        <Code>{`export TMM_TOKEN=tmm_...\ncurl ${auth} ${api}/me`}</Code>
        <p>A token is made with two choices:</p>
        <ul>
          <li>
            <strong>Read only, or read and write.</strong> A read-only token is refused every
            request but a <code>GET</code>. Use one unless the script has to change something.
          </li>
          <li>
            <strong>Every league, or one.</strong> A token for one league reaches{" "}
            <code>/leagues/&#123;id&#125;</code> and everything under it, in any of that league's
            seasons, and <code>GET /me</code>. Everything else answers 403, the list of your leagues
            included. It is the one to give a bot that posts in a league's feed.
          </li>
        </ul>
        <p>
          One token may make 120 requests a minute. Past that the answer is 429 with a{" "}
          <code>Retry-After</code> header that says how many seconds to wait. A token cannot make or
          revoke tokens; that takes a signed-in browser, so one that leaks cannot replace itself.
        </p>
      </section>

      <section>
        <h2>What an answer looks like</h2>
        <p>
          Everything is JSON. A request that sends something sends JSON too, with{" "}
          <code>Content-Type: application/json</code>. An answer that is not a success always has
          this shape, and its message is fit to show a person:
        </p>
        <Code>{'{ "error": { "code": "conflict", "message": "..." } }'}</Code>
        <ul>
          <li>
            <strong>400</strong>: the request is not in the shape the reference gives.
          </li>
          <li>
            <strong>401</strong>: no token, or one that has been revoked.
          </li>
          <li>
            <strong>403</strong>: you are who you say, and may not do this: a read-only token
            writing, a one-league token outside its league, or something only the commissioner does.
          </li>
          <li>
            <strong>404</strong>: no such thing. A league you are not in is a 404 as well, so the
            API never says whether it exists.
          </li>
          <li>
            <strong>409</strong>: the request is fine and the league's rules say no: the roster is
            full, the game can no longer be locked, the season is over.
          </li>
          <li>
            <strong>429</strong>: too fast. Wait as long as <code>Retry-After</code> says.
          </li>
        </ul>
      </section>

      <section>
        <h2>Things worth knowing first</h2>
        <ul>
          <li>
            <strong>A week is named by its Monday</strong>, as <code>2026-12-07</code>. It runs to
            Sunday in Eastern time and closes at noon Eastern the Monday after. Where an endpoint
            takes a <code>week</code>, leaving it out means the one being played.
          </li>
          <li>
            <strong>Nothing has to be triggered.</strong> Weeks close, draft picks are made and
            waiver claims are settled when they are due. Whatever you read is up to date at the
            moment you read it.
          </li>
          <li>
            <strong>Every season is a league of its own</strong>, with its own id. Your leagues come
            with <code>ended</code>, which is true for a past season. A past season can be read and
            not changed.
          </li>
          <li>
            <strong>Ids are numbers</strong>, except a person's, which is a string. A player's id is
            the same in every league.
          </li>
          <li>
            <strong>The commissioner's powers are the commissioner's token's too.</strong> In the
            app they are put away behind a switch; the API has no such switch, so a script with the
            commissioner's read-and-write token can change any team.
          </li>
        </ul>
      </section>

      <section>
        <h2>Finding your league and your team</h2>
        <p>
          Almost every path starts with a league's id, and many with a team's. Both are in the list
          of your leagues:
        </p>
        <Code>{`curl ${auth} ${api}/leagues`}</Code>
        <p>
          Each league there has its <code>id</code> and <code>myTeam.id</code>. The league on its
          own, <code>GET /leagues/1</code>, has every team with its owner, and the league's
          settings. With a one-league token you already know the id: it is in the address of the
          league's page in the app.
        </p>
      </section>

      <section>
        <h2>Standings, the schedule and this week</h2>
        <Code>
          {`curl ${auth} ${api}/leagues/1/standings\ncurl ${auth} ${api}/leagues/1/schedule\ncurl ${auth} ${api}/leagues/1/scores`}
        </Code>
        <p>
          The schedule has every week with its matchups, each with an <code>id</code>;{" "}
          <code>GET /leagues/1/matchups/&#123;id&#125;</code> is one of them with both lineups.{" "}
          <code>/scores</code> is every team's total for a week, which is what a league without a
          schedule has instead. While a week is being played, <code>/forecast</code> gives each
          team's likely final score and each side's chance in its matchup, and{" "}
          <code>/forecast/record</code> says how those forecasts have held up.
        </p>
      </section>

      <section>
        <h2>Your lineup</h2>
        <p>
          A lineup is not set ahead of time. After a player's game you may lock that game into a
          slot, until his next game tips off; a lock cannot be undone. The lineup says which games
          can be locked right now:
        </p>
        <Code>{`curl ${auth} ${api}/leagues/1/teams/2/lineup`}</Code>
        <p>
          In it, <code>slots</code> is the lineup so far and <code>candidates</code> the rest of the
          roster. A candidate whose <code>state</code> is <code>"lockable"</code> has a{" "}
          <code>game</code> with its id and what it is worth, <code>lockUntil</code> for when the
          chance ends, and <code>openSlots</code> for where he fits. To lock it:
        </p>
        <Code>
          {`curl -X POST ${auth} ${json} \\\n  -d '{"playerId": 15, "gameId": 4021, "slot": "G"}' \\\n  ${api}/leagues/1/teams/2/lineup/locks`}
        </Code>
        <p>
          The <code>gameId</code> is there so that a script acting on an old answer does not lock a
          different game than it meant to: if he has played again since, the answer is 409.
        </p>
      </section>

      <section>
        <h2>Players, adds, drops and claims</h2>
        <Code>
          {`curl ${auth} "${api}/leagues/1/players?search=jok&availability=available"\ncurl ${auth} ${api}/leagues/1/teams/2`}
        </Code>
        <p>
          The player list is paged with <code>limit</code> (100 at most) and <code>offset</code>,
          and says how many match in all. Each player comes with the team in this league that has
          him, if any, and with <code>claimRunsAt</code> when he can only be had by a claim. A free
          agent is added and a player dropped like this:
        </p>
        <Code>
          {`curl -X POST ${auth} ${json} -d '{"playerId": 15}' \\\n  ${api}/leagues/1/teams/2/players\ncurl -X DELETE ${auth} ${api}/leagues/1/teams/2/players/15`}
        </Code>
        <p>
          A player on waivers cannot be added; he is claimed, and the claim is settled at the
          league's next run. <code>GET /leagues/1/waivers</code> has when that is, the teams in the
          waiver order, and your own pending claims.
        </p>
        <Code>
          {`curl -X POST ${auth} ${json} \\\n  -d '{"playerId": 15, "dropPlayerId": 31, "bid": 4}' \\\n  ${api}/leagues/1/waivers/claims`}
        </Code>
        <p>
          <code>dropPlayerId</code> is needed when the roster is full, and <code>bid</code> counts
          only in a league that settles waivers by bids. Trades work the same way: read{" "}
          <code>/leagues/1/trades</code>, offer with a <code>POST</code> there, and answer one with{" "}
          <code>/accept</code> or <code>/decline</code>.
        </p>
      </section>

      <section>
        <h2>The feed: a bot that reads and writes</h2>
        <p>
          The feed is what happened in the league and what its members wrote, newest first. It comes
          in pages: an answer's <code>nextBefore</code> is what to send as <code>before</code> for
          the page after it, and is null at the end.
        </p>
        <Code>
          {`curl ${auth} "${api}/leagues/1/feed?limit=50"\ncurl ${auth} "${api}/leagues/1/feed?limit=50&before=1765130400000-812"`}
        </Code>
        <p>
          Each item has a <code>kind</code> (a post, a move, a trade, a matchup's result, a round of
          the draft, a week's wrap-up) and a field of the same sort with the details. In the feed an
          item has only its latest three comments; <code>GET /feed/items/&#123;id&#125;</code> has
          them all. Writing:
        </p>
        <Code>
          {`curl -X POST ${auth} ${json} \\\n  -d '{"body": "Waivers run in an hour, @Ana."}' \\\n  ${api}/leagues/1/feed/posts\ncurl -X POST ${auth} ${json} \\\n  -d '{"body": "Noted.", "replyTo": 77}' \\\n  ${api}/leagues/1/feed/items/812/comments\ncurl -X PUT ${auth} ${api}/leagues/1/feed/items/812/reactions/%F0%9F%94%A5`}
        </Code>
        <p>
          "@" and a member's name is a mention: it comes back in <code>mentions</code> with where it
          stands in the text, and that member is told by email if they want such emails.{" "}
          <code>replyTo</code> is a comment under the same item. A reaction is any one emoji,
          percent-encoded in the path as above. Only whoever wrote a post or a comment can change
          it, with a <code>PATCH</code>.
        </p>
      </section>

      <section>
        <h2>Hearing of changes instead of asking again and again</h2>
        <p>
          <code>GET /leagues/1/events</code> is a stream of server-sent events that says when
          something in the league changed. It says where to look and never what happened; you then
          read what you need as usual.
        </p>
        <Code>{`curl -N ${auth} ${api}/leagues/1/events`}</Code>
        <Code>
          {
            'event: ready\ndata: {}\n\nevent: change\ndata: {"what":"feed"}\n\nevent: ping\ndata: {}'
          }
        </Code>
        <ul>
          <li>
            <code>{'{"what": "league"}'}</code>: anything in the league may have changed.
          </li>
          <li>
            <code>{'{"what": "feed"}'}</code>: only posts, comments or reactions did.
          </li>
          <li>
            <code>{'{"what": "stats"}'}</code>: NBA games or stat lines changed, which moves live
            scores.
          </li>
        </ul>
        <p>
          A stream ends after fifteen minutes and is meant to be opened again. What happened while
          none was open is not kept, so read everything once after reopening. A change only some
          teams may know of, such as an offer or a claim, is told to those teams only.
        </p>
      </section>

      <section>
        <h2>A whole script</h2>
        <p>
          This prints the standings of every league you are in. It runs as it is with Node 18 or
          later, saved as <code>standings.mjs</code>:
        </p>
        <Code>{script(origin)}</Code>
        <Code>{"TMM_TOKEN=tmm_... node standings.mjs"}</Code>
      </section>

      <section>
        <h2>What may change</h2>
        <p>
          The API has no version 1.0 yet. Until it does, a field can be added at any time and one
          can be renamed or removed when the app needs it. A script that reads only the fields it
          uses, and does not mind new ones, will break least. The full list of what there is right
          now is the <Link to="/reference">reference</Link>, and the same as an OpenAPI document at{" "}
          <a href="/api/openapi.json">/api/openapi.json</a>.
        </p>
      </section>
    </>
  );
}
