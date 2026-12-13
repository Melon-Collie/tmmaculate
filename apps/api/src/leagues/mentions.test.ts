import { describe, expect, it } from "vitest";
import { mentionsIn } from "./mentions.ts";

const ANA = { id: "a", name: "Ana" };
const ANA_MARIA = { id: "am", name: "Ana Maria" };
const BEN = { id: "b", name: "Ben O'Neil (jr.)" };

const who = (body: string, people = [ANA, ANA_MARIA, BEN]) =>
  mentionsIn(body, people).map((one) => `${one.id}:${body.slice(one.start, one.end)}`);

describe("mentionsIn", () => {
  it("finds a member's name after an @, whatever its case", () => {
    expect(who("Nice week @ana, and @Ben O'Neil (jr.)!")).toEqual([
      "a:@ana",
      "b:@Ben O'Neil (jr.)",
    ]);
    expect(who("@ANA")).toEqual(["a:@ANA"]);
  });

  it("means the longer of two names that both fit", () => {
    expect(who("@Ana Maria and @Ana")).toEqual(["am:@Ana Maria", "a:@Ana"]);
  });

  it("leaves alone a name inside a longer word, an address, and a name with no @", () => {
    expect(who("@Anabel wrote to ana@example.com about Ana and @@Ana")).toEqual([]);
    expect(who("@Ana's team")).toEqual(["a:@Ana"]);
  });

  it("finds the same person twice, and nobody when nobody has a name", () => {
    expect(who("@Ana @Ana")).toEqual(["a:@Ana", "a:@Ana"]);
    expect(who("@ hello", [{ id: "x", name: " " }])).toEqual([]);
  });
});
