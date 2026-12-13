// Finding the people a post or a comment names: "@" and then a member's
// name, as the league knows it. Nothing is stored; the text is read again
// each time, so someone who joins or changes their name is found from then.
//
// This imports nothing, so anything can call it.

export interface Mention {
  /** Where in the text the mention is, the "@" included: from `start` up to `end`. */
  start: number;
  end: number;
  /** Who is meant. */
  id: string;
  name: string;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The mentions in a text, in the order they stand in it. Letter case does
 * not matter. A name that is the start of a longer word is not a mention,
 * and of two members' names that both fit, the longer one is meant.
 */
export function mentionsIn(
  body: string,
  people: readonly { id: string; name: string }[],
): Mention[] {
  const found: Mention[] = [];
  const longestFirst = people
    .filter((person) => person.name.trim() !== "")
    .toSorted((a, b) => b.name.length - a.name.length);
  for (const person of longestFirst) {
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}_@])@${escaped(person.name.trim())}(?![\\p{L}\\p{N}_])`,
      "giu",
    );
    for (const match of body.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (found.some((other) => start < other.end && other.start < end)) continue;
      found.push({ start, end, id: person.id, name: person.name });
    }
  }
  return found.toSorted((a, b) => a.start - b.start);
}
