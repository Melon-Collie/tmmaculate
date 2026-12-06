import { describe, expect, it } from "vitest";
import { isEmoji } from "./emoji.ts";

describe("isEmoji", () => {
  it.each([
    ["a face", "😀"],
    ["a heart written with the picture mark", "❤️"],
    ["a thumb with a skin tone", "👍🏽"],
    ["a family joined from four people", "👨‍👩‍👧‍👦"],
    ["a flag", "🇨🇦"],
    ["a flag of a region", "🏴󠁧󠁢󠁳󠁣󠁴󠁿"],
    ["a keycap", "1️⃣"],
    ["a basketball", "🏀"],
  ])("takes %s", (_, text) => {
    expect(isEmoji(text)).toBe(true);
  });

  it.each([
    ["nothing", ""],
    ["a letter", "a"],
    ["a digit", "1"],
    ["a word", "lol"],
    ["two emoji", "😀😀"],
    ["an emoji and a letter", "😀a"],
    ["a space", " "],
    ["half a flag", "🇨"],
    ["an emoji with accents piled on it", "😀́́́"],
    ["a letter with the picture mark", "a️"],
  ])("refuses %s", (_, text) => {
    expect(isEmoji(text)).toBe(false);
  });
});
