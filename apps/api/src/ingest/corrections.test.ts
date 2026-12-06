import { describe, expect, it } from "vitest";
import { toPositions } from "../leagues/positions.ts";
import { nameKey } from "./corrections.ts";
import { POSITION_CORRECTIONS } from "./positionlist.ts";

describe("a name's key", () => {
  it("is the same however the name is spelled", () => {
    expect(nameKey("P.J. Washington")).toBe("pj washington");
    expect(nameKey("PJ  Washington ")).toBe("pj washington");
    expect(nameKey("Bogoljub Marković")).toBe("bogoljub markovic");
    expect(nameKey("Nae'Qwan Tomlin")).toBe("naeqwan tomlin");
    expect(nameKey("Wendell Carter Jr.")).toBe(nameKey("wendell carter jr"));
    expect(nameKey("Trayce Jackson-Davis")).toBe("trayce jacksondavis");
  });

  it("tells different players apart", () => {
    expect(nameKey("Jaylin Williams")).not.toBe(nameKey("Jalen Williams"));
    expect(nameKey("Larry Nance Jr.")).not.toBe(nameKey("Larry Nance"));
  });
});

describe("the list of corrected positions", () => {
  const entries = Object.entries(POSITION_CORRECTIONS);

  it("gives every player one or two positions we know, written our way", () => {
    for (const [name, label] of entries) {
      const positions = toPositions(label);
      expect(positions.length, name).toBeGreaterThan(0);
      // "F-C", never "PF/C": the label says exactly what it is read as.
      expect(positions.join("-"), name).toBe(label);
    }
  });

  it("names nobody twice", () => {
    const keys = entries.map(([name]) => nameKey(name));
    expect(keys.filter((key, index) => keys.indexOf(key) !== index)).toEqual([]);
    expect(keys.every((key) => key.includes(" "))).toBe(true);
  });
});
