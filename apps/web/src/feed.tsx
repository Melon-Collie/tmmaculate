// The league's feed: what happened in the league and what its members wrote,
// each with comments and emoji reactions under it. The league page shows the
// top of it and the feed page all of it.
import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { Link } from "react-router";
import {
  api,
  type FeedComment,
  type FeedItem,
  type FeedMention,
  type FeedReaction,
  type LeagueFeed,
  type ReactionTarget,
} from "./api.ts";
import { useActing } from "./commissioner.tsx";
import { formatPoints, monthDay } from "./lineups.ts";
import { weekName } from "./matchups.tsx";
import { PlayerName } from "./players.tsx";
import { useMe } from "./session.ts";
import { TradeSides } from "./trades.tsx";
import { ErrorNote, Loading } from "./ui.tsx";

/** How many comments an item shows until it is asked for all of them. */
const COMMENTS_SHOWN = 3;
export const MAX_POST_LENGTH = 2000;
export const MAX_COMMENT_LENGTH = 1000;

/** The reactions that are one tap away. Any other emoji can be typed. */
const QUICK_EMOJI = ["👍", "😂", "🔥", "😮", "😢", "🏀"];

const moment = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** The first character of what was typed, as a person counts characters. */
const firstCharacter = (text: string) => [...graphemes.segment(text.trim())][0]?.segment ?? "";

const feedKey = (leagueId: number) => ["league", leagueId, "feed"] as const;
const itemKey = (leagueId: number, itemId: number) =>
  ["league", leagueId, "feed-item", itemId] as const;

export function useFeed(leagueId: number) {
  return useInfiniteQuery({
    queryKey: feedKey(leagueId),
    queryFn: ({ pageParam }) => api.feed(leagueId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
  });
}

/** Changes the feed as it is held here, without asking the server for it again. */
function useFeedChange(leagueId: number) {
  const queryClient = useQueryClient();
  const inPages = (change: (items: FeedItem[], page: number) => FeedItem[]) =>
    queryClient.setQueryData<InfiniteData<LeagueFeed>>(
      feedKey(leagueId),
      (feed) =>
        feed && {
          ...feed,
          pages: feed.pages.map((page, index) => ({ ...page, items: change(page.items, index) })),
        },
    );
  return {
    /** An item as a change to it answered: it comes whole, with every comment. */
    changed(item: FeedItem) {
      queryClient.setQueryData(itemKey(leagueId, item.id), item);
      inPages((items) => items.map((one) => (one.id === item.id ? item : one)));
    },
    added(item: FeedItem) {
      inPages((items, page) => (page === 0 ? [item, ...items] : items));
    },
    removed(itemId: number) {
      inPages((items) => items.filter((one) => one.id !== itemId));
    },
  };
}

function Reactions({
  leagueId,
  target,
  reactions,
  canWrite,
  children,
}: {
  leagueId: number;
  target: ReactionTarget;
  reactions: FeedReaction[];
  canWrite: boolean;
  /** What else goes on the same line. */
  children?: ReactNode;
}) {
  const { changed } = useFeedChange(leagueId);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const react = useMutation({
    mutationFn: ({ emoji, on }: { emoji: string; on: boolean }) =>
      api.react(leagueId, target, emoji, on),
    onSuccess: (item) => {
      changed(item);
      setOpen(false);
      setTyped("");
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const emoji = firstCharacter(typed);
    if (emoji) react.mutate({ emoji, on: true });
  }

  return (
    <>
      <div className="reactions">
        {reactions.map((reaction) => (
          <button
            key={reaction.emoji}
            type="button"
            className="reaction"
            aria-pressed={reaction.mine}
            aria-label={`${reaction.emoji} ${reaction.count}: ${reaction.names.join(", ")}`}
            title={reaction.names.join(", ")}
            disabled={!canWrite || react.isPending}
            onClick={() => react.mutate({ emoji: reaction.emoji, on: !reaction.mine })}
          >
            {reaction.emoji} {reaction.count}
          </button>
        ))}
        {canWrite ? (
          <button
            type="button"
            className="reaction"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? "Close" : "React"}
          </button>
        ) : null}
        {children}
      </div>
      {open ? (
        <form className="emoji-tray" onSubmit={onSubmit}>
          {QUICK_EMOJI.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="reaction"
              aria-label={`React with ${emoji}`}
              disabled={react.isPending}
              onClick={() => react.mutate({ emoji, on: true })}
            >
              {emoji}
            </button>
          ))}
          <input
            aria-label="Any other emoji"
            className="emoji-input"
            placeholder="Any emoji"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
          <button
            className="reaction"
            type="submit"
            disabled={!firstCharacter(typed) || react.isPending}
          >
            Add
          </button>
        </form>
      ) : null}
      <ErrorNote error={react.error} />
    </>
  );
}

/**
 * The box someone changes their own words in, in place of the words. It
 * starts with what they wrote, and saving it unchanged just closes it.
 */
function EditForm({
  leagueId,
  label,
  body,
  maxLength,
  rows,
  save,
  onDone,
}: {
  leagueId: number;
  label: string;
  body: string;
  maxLength: number;
  rows: number;
  save: (body: string) => Promise<FeedItem>;
  onDone: () => void;
}) {
  const { changed } = useFeedChange(leagueId);
  const [draft, setDraft] = useState(body);
  const edit = useMutation({
    mutationFn: () => save(draft),
    onSuccess: (updated) => {
      changed(updated);
      onDone();
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (draft === body) onDone();
    else if (draft.trim()) edit.mutate();
  }

  return (
    <form className="edit-form" onSubmit={onSubmit}>
      <textarea
        aria-label={label}
        rows={rows}
        // biome-ignore lint/a11y/noAutofocus: the box opens because the person asked to write in it.
        autoFocus
        value={draft}
        maxLength={maxLength}
        onChange={(event) => setDraft(event.target.value)}
      />
      <ErrorNote error={edit.error} />
      <div className="actions">
        <button className="button primary" type="submit" disabled={!draft.trim() || edit.isPending}>
          Save
        </button>
        <button className="button" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** What someone wrote, with the members it names standing out. */
function Said({ body, mentions }: { body: string; mentions: readonly FeedMention[] }) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const mention of mentions) {
    parts.push(body.slice(at, mention.start));
    parts.push(
      <strong className="mention" key={mention.start}>
        {body.slice(mention.start, mention.end)}
      </strong>,
    );
    at = mention.end;
  }
  parts.push(body.slice(at));
  return <>{parts}</>;
}

/** A small word after something that was changed since it was written. */
function Edited({ at }: { at: string | null }) {
  return at ? (
    <span className="muted" title={`Changed ${moment.format(new Date(at))}`}>
      {" "}
      (edited)
    </span>
  ) : null;
}

function Comment({
  leagueId,
  comment,
  canWrite,
  onReply,
}: {
  leagueId: number;
  comment: FeedComment;
  canWrite: boolean;
  /** Asks to answer this comment in the box under the item. */
  onReply: () => void;
}) {
  const { changed } = useFeedChange(leagueId);
  // What someone else wrote is the commissioner's to remove only in commissioner mode.
  const me = useMe().data;
  const acting = useActing(leagueId);
  const [editing, setEditing] = useState(false);
  const remove = useMutation({
    mutationFn: () => api.removeComment(leagueId, comment.id),
    onSuccess: changed,
  });
  return (
    <li>
      <p className="byline">
        <strong>{comment.author.name}</strong>{" "}
        <span className="muted">
          {comment.author.team ? `${comment.author.team.name} · ` : ""}
          {comment.replyTo ? `to ${comment.replyTo.author.name} · ` : ""}
          <time dateTime={comment.at}>{moment.format(new Date(comment.at))}</time>
        </span>
      </p>
      {editing ? (
        <EditForm
          leagueId={leagueId}
          label="Change your comment"
          body={comment.body}
          maxLength={MAX_COMMENT_LENGTH}
          rows={2}
          save={(body) => api.editComment(leagueId, comment.id, body)}
          onDone={() => setEditing(false)}
        />
      ) : (
        <p className="said">
          <Said body={comment.body} mentions={comment.mentions} />
          <Edited at={comment.editedAt} />
        </p>
      )}
      <Reactions
        leagueId={leagueId}
        target={{ commentId: comment.id }}
        reactions={comment.reactions}
        canWrite={canWrite}
      >
        {canWrite ? (
          <button
            type="button"
            className="reaction"
            aria-label={`Reply to the comment by ${comment.author.name}`}
            onClick={onReply}
          >
            Reply
          </button>
        ) : null}
        {comment.canEdit && !editing ? (
          <button
            type="button"
            className="reaction"
            aria-label="Edit your comment"
            onClick={() => setEditing(true)}
          >
            Edit
          </button>
        ) : null}
        {comment.canRemove && (comment.author.id === me?.id || acting) ? (
          <button
            type="button"
            className="reaction danger"
            aria-label={`Remove the comment by ${comment.author.name}`}
            disabled={remove.isPending}
            onClick={() => {
              if (window.confirm("Remove this comment?")) remove.mutate();
            }}
          >
            Remove
          </button>
        ) : null}
      </Reactions>
      <ErrorNote error={remove.error} />
    </li>
  );
}

const TRADE_HEADLINES = {
  accepted: (teams: string) => `${teams} agreed on a trade`,
  completed: (teams: string) => `${teams} made a trade`,
  rejected: (teams: string) => `The commissioner stopped a trade between ${teams}`,
  vetoed: (teams: string) => `The league voted down a trade between ${teams}`,
  void: (teams: string) => `A trade between ${teams} fell through`,
} as const;

const MOVE_VERBS = { add: "added", drop: "dropped", claim: "claimed" } as const;

type WrapUp = Extract<FeedItem, { kind: "wrap_up" }>["wrapUp"];

/** "Week 3", "Semifinals", or the week by its Monday in a league with no schedule. */
const wrappedWeek = ({ number, start, playoff }: WrapUp["week"]) =>
  number === null ? `The week of ${monthDay(start)}` : weekName({ number, playoff });

/**
 * A week's wrap-up: who had the best week and the worst, and who managed
 * their team well and who badly. A line is left out when nobody stood out.
 */
function WrapUpLines({ leagueId, wrapUp }: { leagueId: number; wrapUp: WrapUp }) {
  const of = (id: number | null) => wrapUp.teams.find(({ team }) => team.id === id);
  const link = ({ team }: WrapUp["teams"][number]) => (
    <Link to={`/leagues/${leagueId}/teams/${team.id}`}>{team.name}</Link>
  );
  const [best, worst] = [of(wrapUp.best), of(wrapUp.worst)];
  const [tidiest, loosest] = [of(wrapUp.bestManaged), of(wrapUp.worstManaged)];
  /** "left 8.5 points on the table: 285.5 of a possible 294.0" */
  const unused = ({ score, possible }: WrapUp["teams"][number]) =>
    possible > score
      ? `left ${formatPoints(possible - score)} points on the table: ${formatPoints(score)} of a possible ${formatPoints(possible)}`
      : `left nothing on the table: all ${formatPoints(possible)} it could have scored`;
  const missed = loosest?.missed;
  const { topGame, closest } = wrapUp;
  const [won, lost] =
    closest?.winner === "away" ? [closest.away, closest.home] : [closest?.home, closest?.away];
  return (
    <dl className="wrap-up">
      {best ? (
        <div>
          <dt>Best week</dt>
          <dd>
            {link(best)} scored {formatPoints(best.score)}, the most in the league.
          </dd>
        </div>
      ) : null}
      {worst ? (
        <div>
          <dt>Worst week</dt>
          <dd>
            {link(worst)} scored {formatPoints(worst.score)}, the fewest.
          </dd>
        </div>
      ) : null}
      {closest && won && lost ? (
        <div>
          <dt>Closest matchup</dt>
          <dd>
            <Link to={`/leagues/${leagueId}/matchups/${closest.id}`}>
              {won.score !== lost.score
                ? `${won.team.name} beat ${lost.team.name} by ${formatPoints(won.score - lost.score)}, ${formatPoints(won.score)} to ${formatPoints(lost.score)}`
                : closest.winner === "tie"
                  ? `${won.team.name} and ${lost.team.name} tied, ${formatPoints(won.score)} each`
                  : `${won.team.name} and ${lost.team.name} were level at ${formatPoints(won.score)}, and ${won.team.name} went through`}
            </Link>
            .
          </dd>
        </div>
      ) : null}
      {topGame ? (
        <div>
          <dt>Game of the week</dt>
          <dd>
            <PlayerName player={topGame.player} /> scored {formatPoints(topGame.points)} for{" "}
            {topGame.team.name}.
          </dd>
        </div>
      ) : null}
      {tidiest ? (
        <div>
          <dt>Best managed</dt>
          <dd>
            {link(tidiest)} {unused(tidiest)}.
          </dd>
        </div>
      ) : null}
      {loosest ? (
        <div>
          <dt>Worst managed</dt>
          <dd>
            {link(loosest)} {unused(loosest)}.
            {missed ? (
              <>
                {" "}
                <PlayerName player={missed.player} />
                {missed.locked === null
                  ? ` had a game worth ${formatPoints(missed.points)} that never made the lineup.`
                  : ` was locked at ${formatPoints(missed.locked)} and had a game worth ${formatPoints(missed.points)} the same week.`}
              </>
            ) : null}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

/** What the item is about: the post itself, or what happened in words. */
function Subject({
  leagueId,
  item,
  editing,
  onEdited,
}: {
  leagueId: number;
  item: FeedItem;
  editing: boolean;
  onEdited: () => void;
}) {
  const league = `/leagues/${leagueId}`;
  switch (item.kind) {
    case "post":
      return (
        <>
          <p className="byline">
            <strong>{item.post.author.name}</strong>{" "}
            <span className="muted">{item.post.author.team?.name}</span>
          </p>
          {editing ? (
            <EditForm
              leagueId={leagueId}
              label="Change your post"
              body={item.post.body}
              maxLength={MAX_POST_LENGTH}
              rows={3}
              save={(body) => api.editPost(leagueId, item.id, body)}
              onDone={onEdited}
            />
          ) : (
            <p className="said">
              <Said body={item.post.body} mentions={item.post.mentions} />
              <Edited at={item.post.editedAt} />
            </p>
          )}
        </>
      );
    case "move": {
      const { team, kind, player, dropped, bid, byCommissioner } = item.move;
      return (
        <p className="headline">
          {team.id === null ? (
            <strong>{team.name}</strong>
          ) : (
            <Link to={`${league}/teams/${team.id}`}>{team.name}</Link>
          )}{" "}
          {MOVE_VERBS[kind]}{" "}
          <strong>
            <PlayerName player={player} />
          </strong>
          {bid === null ? "" : ` for $${bid}`}
          {dropped ? (
            <>
              {" and dropped "}
              <strong>
                <PlayerName player={dropped} />
              </strong>
            </>
          ) : null}
          {byCommissioner ? <span className="muted"> · by the commissioner</span> : null}
        </p>
      );
    }
    case "trade": {
      const { status, from, to, review, reviewEndsAt } = item.trade;
      const waiting =
        status !== "accepted"
          ? null
          : review === "league" && reviewEndsAt
            ? `It goes through ${moment.format(new Date(reviewEndsAt))} unless the league votes it down.`
            : "It waits for the commissioner.";
      return (
        <>
          <p className="headline">
            {TRADE_HEADLINES[status](`${from.team.name} and ${to.team.name}`)}
          </p>
          <TradeSides from={from} to={to} />
          <p className="muted">
            {waiting ? `${waiting} ` : ""}
            <Link to={`${league}/trades`}>The league's trades</Link>
          </p>
        </>
      );
    }
    case "matchup": {
      const { id, kind, home, away, winner, tiebreak, week } = item.matchup;
      const [won, lost] = winner === "away" ? [away, home] : [home, away];
      const score = (side: typeof home) => formatPoints(side.score ?? 0);
      const final = kind === "playoff" && week.playoff?.round === week.playoff?.rounds;
      return (
        <>
          <p className="headline">
            <span className="muted">
              {kind === "third_place" ? "Third place" : weekName(week)}
              {" · "}
            </span>
            <Link to={`${league}/matchups/${id}`}>
              {winner === "tie"
                ? `${home.team.name} and ${away.team.name} tied, ${score(home)} each`
                : `${won.team.name} beat ${lost.team.name}, ${score(won)} to ${score(lost)}`}
            </Link>
          </p>
          {tiebreak ? (
            <p className="muted">
              {tiebreak === "best_game"
                ? "Level on points: it went to the team with the best single game."
                : "Level on points and on best game: it went to the better seed."}
            </p>
          ) : null}
          {final && winner !== "tie" ? (
            <p>
              <strong>Champion: {won.team.name}</strong>
            </p>
          ) : null}
        </>
      );
    }
    case "draft_round": {
      const { round, rounds, picks } = item.draftRound;
      return (
        <>
          <p className="headline">
            <Link to={`${league}/draft`}>
              Draft, round {round} of {rounds}
            </Link>
          </p>
          <ol className="feed-picks">
            {picks.map((pick) => (
              <li key={pick.pick} value={pick.pick}>
                {pick.team.name}: <strong>{pick.player.name}</strong>
                {pick.auto ? <span className="muted"> · auto</span> : null}
              </li>
            ))}
          </ol>
        </>
      );
    }
    case "wrap_up":
      return (
        <>
          <p className="headline">
            <span className="muted">{wrappedWeek(item.wrapUp.week)} · </span>
            <strong>The wrap-up</strong>
          </p>
          <WrapUpLines leagueId={leagueId} wrapUp={item.wrapUp} />
        </>
      );
  }
}

/** What an item is called where a control has to say what it belongs to. */
function nameOf(item: FeedItem): string {
  switch (item.kind) {
    case "post":
      return `the post by ${item.post.author.name}`;
    case "move":
      return `${item.move.team.name}'s move for ${item.move.player.name}`;
    case "trade":
      return `the trade between ${item.trade.from.team.name} and ${item.trade.to.team.name}`;
    case "matchup":
      return `${item.matchup.home.team.name} against ${item.matchup.away.team.name}`;
    case "draft_round":
      return `round ${item.draftRound.round} of the draft`;
    case "wrap_up":
      return `the wrap-up of ${wrappedWeek(item.wrapUp.week).replace(/^The /, "the ")}`;
  }
}

function FeedEntry({
  leagueId,
  item,
  canWrite,
}: {
  leagueId: number;
  item: FeedItem;
  canWrite: boolean;
}) {
  const { changed, removed } = useFeedChange(leagueId);
  const me = useMe().data;
  const acting = useActing(leagueId);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  // The comment the one being written answers, if it answers one.
  const [replyingTo, setReplyingTo] = useState<FeedComment | null>(null);
  const box = useRef<HTMLInputElement>(null);
  // The box to comment in is there once someone has commented, or asks for it.
  const [writing, setWriting] = useState(false);
  // The feed has an item's latest comments; all of them are asked for when wanted.
  const whole = useQuery({
    queryKey: itemKey(leagueId, item.id),
    queryFn: () => api.feedItem(leagueId, item.id),
    enabled: expanded,
    staleTime: 10_000,
  });
  const shown = expanded && whole.data ? whole.data : item;
  const comments = expanded ? shown.comments : shown.comments.slice(-COMMENTS_SHOWN);
  const more = shown.commentCount - comments.length;

  const comment = useMutation({
    mutationFn: () => api.writeComment(leagueId, item.id, draft, replyingTo?.id),
    onSuccess: (updated) => {
      changed(updated);
      setDraft("");
      setReplyingTo(null);
      setExpanded(true);
    },
  });
  const removePost = useMutation({
    mutationFn: () => api.removePost(leagueId, item.id),
    onSuccess: () => removed(item.id),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (draft.trim()) comment.mutate();
  }

  return (
    <li aria-label={nameOf(item)}>
      <Subject
        leagueId={leagueId}
        item={shown}
        editing={editing}
        onEdited={() => setEditing(false)}
      />
      <Reactions
        leagueId={leagueId}
        target={{ itemId: item.id }}
        reactions={shown.reactions}
        canWrite={canWrite}
      >
        {canWrite && !writing && shown.commentCount === 0 ? (
          <button type="button" className="reaction" onClick={() => setWriting(true)}>
            Comment
          </button>
        ) : null}
        <time className="muted" dateTime={shown.at}>
          {moment.format(new Date(shown.at))}
        </time>
        {shown.kind === "post" && shown.post.canEdit && !editing ? (
          <button
            type="button"
            className="reaction"
            aria-label="Edit your post"
            onClick={() => setEditing(true)}
          >
            Edit
          </button>
        ) : null}
        {shown.kind === "post" &&
        shown.post.canRemove &&
        (shown.post.author.id === me?.id || acting) ? (
          <button
            type="button"
            className="reaction danger"
            aria-label={`Remove ${nameOf(shown)}`}
            disabled={removePost.isPending}
            onClick={() => {
              if (window.confirm("Remove this post, and everything written under it?")) {
                removePost.mutate();
              }
            }}
          >
            Remove
          </button>
        ) : null}
      </Reactions>
      <ErrorNote error={removePost.error} />

      {more > 0 ? (
        <button type="button" className="reaction" onClick={() => setExpanded(true)}>
          {whole.isFetching ? "Loading…" : `Show all ${shown.commentCount} comments`}
        </button>
      ) : null}
      <ErrorNote error={whole.error} />
      {comments.length > 0 ? (
        <ul className="comments" aria-label={`Comments on ${nameOf(item)}`}>
          {comments.map((one) => (
            <Comment
              key={one.id}
              leagueId={leagueId}
              comment={one}
              canWrite={canWrite}
              onReply={() => {
                setReplyingTo(one);
                box.current?.focus();
              }}
            />
          ))}
        </ul>
      ) : null}
      {canWrite && replyingTo ? (
        <p className="muted replying">
          Replying to {replyingTo.author.name}{" "}
          <button type="button" className="reaction" onClick={() => setReplyingTo(null)}>
            Stop replying
          </button>
        </p>
      ) : null}
      {canWrite && (writing || shown.commentCount > 0) ? (
        <form className="comment-form" onSubmit={onSubmit}>
          <input
            ref={box}
            aria-label={`Comment on ${nameOf(item)}`}
            placeholder={replyingTo ? "Write a reply" : "Write a comment, @name to tell someone"}
            // biome-ignore lint/a11y/noAutofocus: the box opens because the person asked to write in it.
            autoFocus={writing && shown.commentCount === 0}
            value={draft}
            maxLength={MAX_COMMENT_LENGTH}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button className="button" type="submit" disabled={!draft.trim() || comment.isPending}>
            Send
          </button>
        </form>
      ) : null}
      <ErrorNote error={comment.error} />
    </li>
  );
}

function PostForm({ leagueId }: { leagueId: number }) {
  const { added } = useFeedChange(leagueId);
  const [body, setBody] = useState("");
  const post = useMutation({
    mutationFn: () => api.writePost(leagueId, body),
    onSuccess: (item) => {
      added(item);
      setBody("");
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (body.trim()) post.mutate();
  }

  return (
    <form className="post-form" onSubmit={onSubmit}>
      <textarea
        aria-label="Write to the league"
        placeholder="Write something for the league, @name to tell someone"
        rows={2}
        value={body}
        maxLength={MAX_POST_LENGTH}
        onChange={(event) => setBody(event.target.value)}
      />
      <ErrorNote error={post.error} />
      <button className="button primary" type="submit" disabled={!body.trim() || post.isPending}>
        Post
      </button>
    </form>
  );
}

/**
 * The league's feed, newest first, with the box to write in it. With `top`
 * only that many items are shown, and a link leads to the rest.
 */
export function Feed({ leagueId, top }: { leagueId: number; top?: number }) {
  const feed = useFeed(leagueId);
  if (feed.error) return <ErrorNote error={feed.error} />;
  if (!feed.data) return <Loading />;
  const canWrite = feed.data.pages[0]?.canWrite ?? false;
  const all = feed.data.pages.flatMap((page) => page.items);
  const items = top === undefined ? all : all.slice(0, top);

  return (
    <>
      {canWrite ? <PostForm leagueId={leagueId} /> : null}
      {items.length === 0 ? (
        <p className="muted">
          Nothing has happened here yet.
          {canWrite ? " Be the first to write something." : ""}
        </p>
      ) : (
        <ul className="cards feed" aria-label="League feed">
          {items.map((item) => (
            <FeedEntry key={item.id} leagueId={leagueId} item={item} canWrite={canWrite} />
          ))}
        </ul>
      )}
      {top !== undefined ? (
        all.length > top || feed.hasNextPage ? (
          <p className="actions">
            <Link className="button" to={`/leagues/${leagueId}/feed`}>
              The whole feed
            </Link>
          </p>
        ) : null
      ) : feed.hasNextPage ? (
        <p className="actions">
          <button
            className="button"
            type="button"
            disabled={feed.isFetchingNextPage}
            onClick={() => feed.fetchNextPage()}
          >
            {feed.isFetchingNextPage ? "Loading…" : "Show older"}
          </button>
        </p>
      ) : null}
    </>
  );
}
