// What counts as an emoji for a reaction. Any one emoji will do, so this
// does not go by a list: a list would turn away the ones that are newer than
// it is.

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// A picture, a flag (two regional indicators), or a keycap such as 1️⃣.
const PICTURE = /\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[0-9#*]️?⃣/u;
// The two marks an emoji is written with: "show as a picture" and the keycap.
const EMOJI_MARKS = /[️⃣]/g;
const OTHER_MARKS = /\p{M}/u;

/** The longest emoji there is, a family or a flag of a region, is well under this. */
const MAX_LENGTH = 40;

/**
 * Whether the text is exactly one emoji: one character as a person sees it,
 * with a picture in it and no accents piled on top.
 */
export function isEmoji(text: string): boolean {
  if (text.length === 0 || text.length > MAX_LENGTH) return false;
  if ([...graphemes.segment(text)].length !== 1) return false;
  return PICTURE.test(text) && !OTHER_MARKS.test(text.replace(EMOJI_MARKS, ""));
}
