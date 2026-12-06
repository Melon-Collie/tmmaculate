import {
  type Bonus,
  type BonusCondition,
  MAX_BONUS_CONDITIONS,
  MAX_BONUS_NAME_LENGTH,
  MAX_BONUSES,
  NBA_SCORING_KEYS,
  type NbaScoringKey,
  type ScoringRules,
} from "@tmmaculate/scoring";
import { useId } from "react";

export const STAT_LABELS: Record<NbaScoringKey, string> = {
  points: "Points",
  rebounds: "Rebounds",
  offensiveRebounds: "Offensive rebounds",
  defensiveRebounds: "Defensive rebounds",
  assists: "Assists",
  steals: "Steals",
  blocks: "Blocks",
  turnovers: "Turnovers",
  personalFouls: "Personal fouls",
  threePointersMade: "Three-pointers made",
  threePointersAttempted: "Three-pointers attempted",
  fieldGoalsMade: "Field goals made",
  fieldGoalsAttempted: "Field goals attempted",
  freeThrowsMade: "Free throws made",
  freeThrowsAttempted: "Free throws attempted",
  freeThrowsMissed: "Free throws missed",
};

const lower = (stat: NbaScoringKey) => STAT_LABELS[stat].toLowerCase();

/** "a, b and c" */
function listed(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** One test in words: "40+ points", "no free throws missed", "1 or fewer turnovers". */
function describeCondition(condition: BonusCondition): string {
  if (!("atMost" in condition)) return `${condition.atLeast}+ ${lower(condition.stat)}`;
  if (condition.atMost === 0) return `no ${lower(condition.stat)}`;
  return `${condition.atMost} or fewer ${lower(condition.stat)}`;
}

/**
 * What a game has to do to earn a bonus, in words: "40+ points",
 * "10+ in any 2 of points, rebounds and assists", "20+ points and 10+ rebounds",
 * "5+ free throws attempted and no free throws missed".
 */
export function describeTrigger({ conditions, required }: Pick<Bonus, "conditions" | "required">) {
  const [first] = conditions;
  if (!first) return "";
  if (conditions.length === 1) return describeCondition(first);

  const all = required >= conditions.length;
  const mark = "atLeast" in first ? first.atLeast : null;
  if (mark !== null && conditions.every((c) => "atLeast" in c && c.atLeast === mark)) {
    const stats = listed(conditions.map((condition) => lower(condition.stat)));
    return `${mark}+ in ${all ? "each" : `any ${required}`} of ${stats}`;
  }
  const each = conditions.map(describeCondition);
  return all ? listed(each) : `Any ${required} of ${each.join(", ")}`;
}

const signed = (points: number) => (points > 0 ? `+${points}` : String(points));

const scored = (rules: ScoringRules) =>
  NBA_SCORING_KEYS.filter((key) => rules.weights[key] !== undefined && rules.weights[key] !== 0);

/** The categories a league scores and what each is worth, then its bonuses. */
export function ScoringTable({ rules }: { rules: ScoringRules }) {
  return (
    <>
      <table>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Points each</th>
          </tr>
        </thead>
        <tbody>
          {scored(rules).map((key) => (
            <tr key={key}>
              <th scope="row">{STAT_LABELS[key]}</th>
              <td>{rules.weights[key]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rules.bonuses.length > 0 ? (
        <>
          <h3>Bonuses</h3>
          <ul className="bonus-list">
            {rules.bonuses.map((bonus) => (
              <li key={bonus.name}>
                <span>
                  <strong>{bonus.name}</strong>{" "}
                  <span className="muted">{describeTrigger(bonus)}</span>
                </span>
                <span className="bonus-points">{signed(bonus.points)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}

type ConditionKind = "atLeast" | "atMost";

interface ConditionDraft {
  id: number;
  stat: NbaScoringKey;
  /** Whether the game needs this many or more, or this many or fewer. */
  kind: ConditionKind;
  amount: string;
}

/** The fewest a test of each kind can ask for: "at most 0" is "none". */
const LEAST: Record<ConditionKind, number> = { atLeast: 1, atMost: 0 };
const MOST = 999;

const isCount = (condition: Pick<ConditionDraft, "kind" | "amount">) => {
  const amount = Number(condition.amount);
  return /^\d+$/.test(condition.amount.trim()) && amount >= LEAST[condition.kind] && amount <= MOST;
};

const conditionOf = ({ stat, kind, amount }: Omit<ConditionDraft, "id">): BonusCondition =>
  kind === "atMost" ? { stat, atMost: Number(amount) } : { stat, atLeast: Number(amount) };

const draftOfCondition = (condition: BonusCondition): Omit<ConditionDraft, "id"> =>
  "atMost" in condition
    ? { stat: condition.stat, kind: "atMost", amount: String(condition.atMost) }
    : { stat: condition.stat, kind: "atLeast", amount: String(condition.atLeast) };

/** What the person has typed. Numbers stay text until the form is saved. */
export interface BonusDraft {
  /** Only to tell the cards apart on screen. */
  id: number;
  name: string;
  points: string;
  conditions: ConditionDraft[];
  required: number;
}

export interface ScoringDraft {
  /** Blank means "not scored". */
  weights: Record<NbaScoringKey, string>;
  bonuses: BonusDraft[];
}

let nextId = 1;
const newId = () => nextId++;

export function draftOf(rules: ScoringRules): ScoringDraft {
  const weights = {} as Record<NbaScoringKey, string>;
  for (const key of NBA_SCORING_KEYS) weights[key] = rules.weights[key]?.toString() ?? "";
  return {
    weights,
    bonuses: rules.bonuses.map((bonus) => ({
      id: newId(),
      name: bonus.name,
      points: String(bonus.points),
      conditions: bonus.conditions.map((c) => ({ id: newId(), ...draftOfCondition(c) })),
      required: bonus.required,
    })),
  };
}

/** The rules a draft describes. Blank and zero categories are left out. */
export function rulesOf(draft: ScoringDraft): ScoringRules {
  const weights: ScoringRules["weights"] = {};
  for (const key of NBA_SCORING_KEYS) {
    const value = Number(draft.weights[key]);
    if (draft.weights[key].trim() !== "" && Number.isFinite(value) && value !== 0) {
      weights[key] = value;
    }
  }
  return {
    weights,
    bonuses: draft.bonuses.map((bonus) => ({
      name: bonus.name.trim(),
      points: Number(bonus.points),
      conditions: bonus.conditions.map(conditionOf),
      required: Math.min(bonus.required, bonus.conditions.length),
    })),
  };
}

/** A number with at most two decimal places, which is all the scoring math keeps. */
const isAmount = (text: string) => /^-?\d+(\.\d{1,2})?$/.test(text.trim());

/** Why a draft cannot be saved yet, in words for the person, or null when it can. */
export function problemIn(draft: ScoringDraft): string | null {
  for (const key of NBA_SCORING_KEYS) {
    const text = draft.weights[key];
    if (text.trim() !== "" && !isAmount(text)) {
      return `${STAT_LABELS[key]}: use a number with at most two decimal places.`;
    }
  }
  const seen = new Set<string>();
  for (const bonus of draft.bonuses) {
    const name = bonus.name.trim();
    if (name === "") return "Give every bonus a name.";
    if (seen.has(name.toLowerCase())) {
      return `Two bonuses are called “${name}”. Give each its own name.`;
    }
    seen.add(name.toLowerCase());
    const points = Number(bonus.points);
    if (!isAmount(bonus.points) || points === 0 || Math.abs(points) > 1000) {
      return `Say how many fantasy points “${name}” is worth: a number other than 0, with at most two decimal places.`;
    }
    for (const condition of bonus.conditions) {
      if (isCount(condition)) continue;
      return condition.kind === "atMost"
        ? `In “${name}”, say how many ${lower(condition.stat)} are allowed: a whole number, 0 for none.`
        : `In “${name}”, say how many ${lower(condition.stat)} it takes: a whole number of 1 or more.`;
    }
  }
  return null;
}

const BIG_FIVE: NbaScoringKey[] = ["points", "rebounds", "assists", "steals", "blocks"];
const atLeast = (stat: NbaScoringKey, amount: number | "") => ({
  stat,
  kind: "atLeast" as const,
  amount: String(amount),
});
const inAny = (required: number, mark: number) => ({
  required,
  conditions: BIG_FIVE.map((stat) => atLeast(stat, mark)),
});

interface Preset extends Omit<BonusDraft, "id" | "conditions"> {
  conditions: Omit<ConditionDraft, "id">[];
}

/** Bonuses most leagues want, ready to add and then change. */
const PRESETS: Preset[] = [
  { name: "Double-double", points: "2", ...inAny(2, 10) },
  { name: "Triple-double", points: "3", ...inAny(3, 10) },
  {
    name: "40-point game",
    points: "2",
    required: 1,
    conditions: [atLeast("points", 40)],
  },
  { name: "5x5", points: "10", ...inAny(5, 5) },
  {
    name: "Perfect at the line",
    points: "1",
    required: 2,
    conditions: [
      atLeast("freeThrowsAttempted", 5),
      { stat: "freeThrowsMissed", kind: "atMost", amount: "0" },
    ],
  },
];

const BLANK: Preset = {
  name: "",
  points: "",
  required: 1,
  conditions: [atLeast("points", "")],
};

function BonusCard({
  bonus,
  onChange,
  onRemove,
}: {
  bonus: BonusDraft;
  onChange: (bonus: BonusDraft) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const title = bonus.name.trim() || "New bonus";
  const count = bonus.conditions.length;
  const used = new Set(bonus.conditions.map((condition) => condition.stat));
  const unused = NBA_SCORING_KEYS.filter((key) => !used.has(key));

  const setCondition = (index: number, change: Partial<ConditionDraft>) =>
    onChange({
      ...bonus,
      conditions: bonus.conditions.map((c, i) => (i === index ? { ...c, ...change } : c)),
    });

  function addCondition() {
    const [stat] = unused;
    if (!stat) return;
    onChange({
      ...bonus,
      conditions: [
        ...bonus.conditions,
        {
          id: newId(),
          stat,
          kind: bonus.conditions[0]?.kind ?? "atLeast",
          amount: bonus.conditions[0]?.amount ?? "",
        },
      ],
      // A bonus that needed all of its conditions still needs all of them.
      required: bonus.required >= count ? count + 1 : bonus.required,
    });
  }

  function removeCondition(index: number) {
    onChange({
      ...bonus,
      conditions: bonus.conditions.filter((_, i) => i !== index),
      required: bonus.required >= count ? count - 1 : Math.min(bonus.required, count - 1),
    });
  }

  const ready = bonus.conditions.every(isCount);

  return (
    <fieldset className="bonus">
      <legend>{title}</legend>
      <div className="bonus-head">
        <div className="field">
          <label htmlFor={`${id}-name`}>Name</label>
          <input
            id={`${id}-name`}
            value={bonus.name}
            maxLength={MAX_BONUS_NAME_LENGTH}
            onChange={(event) => onChange({ ...bonus, name: event.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}-points`}>Fantasy points</label>
          <input
            id={`${id}-points`}
            type="number"
            step="0.01"
            inputMode="decimal"
            value={bonus.points}
            onChange={(event) => onChange({ ...bonus, points: event.target.value })}
          />
        </div>
      </div>

      <p className="bonus-label" id={`${id}-when`}>
        A game earns it with
      </p>
      <ul className="conditions" aria-labelledby={`${id}-when`}>
        {bonus.conditions.map((condition, index) => (
          <li key={condition.id}>
            <select
              className="kind"
              aria-label={`At least or at most, for stat ${index + 1}`}
              value={condition.kind}
              onChange={(event) =>
                setCondition(index, { kind: event.target.value as ConditionKind })
              }
            >
              <option value="atLeast">at least</option>
              <option value="atMost">at most</option>
            </select>
            <input
              type="number"
              min={LEAST[condition.kind]}
              max={MOST}
              step={1}
              inputMode="numeric"
              aria-label={`${condition.kind === "atMost" ? "At most" : "At least"} how many ${lower(condition.stat)}`}
              value={condition.amount}
              onChange={(event) => setCondition(index, { amount: event.target.value })}
            />
            <select
              className="stat"
              aria-label={`Stat ${index + 1}`}
              value={condition.stat}
              onChange={(event) =>
                setCondition(index, { stat: event.target.value as NbaScoringKey })
              }
            >
              {[condition.stat, ...unused]
                .sort((a, b) => NBA_SCORING_KEYS.indexOf(a) - NBA_SCORING_KEYS.indexOf(b))
                .map((key) => (
                  <option key={key} value={key}>
                    {lower(key)}
                  </option>
                ))}
            </select>
            {count > 1 ? (
              <button
                className="button"
                type="button"
                aria-label={`Remove ${lower(condition.stat)} from ${title}`}
                onClick={() => removeCondition(index)}
              >
                ✕
              </button>
            ) : null}
          </li>
        ))}
      </ul>

      {count > 1 ? (
        <div className="field">
          <label htmlFor={`${id}-required`}>How many of these a game must meet</label>
          <select
            id={`${id}-required`}
            value={Math.min(bonus.required, count)}
            onChange={(event) => onChange({ ...bonus, required: Number(event.target.value) })}
          >
            <option value={count}>All {count}</option>
            {Array.from({ length: count - 1 }, (_, i) => count - 1 - i).map((n) => (
              <option key={n} value={n}>
                Any {n}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {ready ? (
        <p className="muted bonus-summary">
          Earned with {describeTrigger(rulesOfBonus(bonus)).replace(/^Any/, "any")}.
        </p>
      ) : null}

      <p className="actions">
        {unused.length > 0 && count < MAX_BONUS_CONDITIONS ? (
          <button className="button" type="button" onClick={addCondition}>
            Add a stat
          </button>
        ) : null}
        <button
          className="button danger"
          type="button"
          aria-label={`Remove ${title}`}
          onClick={onRemove}
        >
          Remove bonus
        </button>
      </p>
    </fieldset>
  );
}

const rulesOfBonus = (bonus: BonusDraft) => ({
  required: Math.min(bonus.required, bonus.conditions.length),
  conditions: bonus.conditions.map(conditionOf),
});

function BonusEditor({
  bonuses,
  onChange,
}: {
  bonuses: BonusDraft[];
  onChange: (bonuses: BonusDraft[]) => void;
}) {
  const names = new Set(bonuses.map((bonus) => bonus.name.trim().toLowerCase()));
  const add = (bonus: Preset) =>
    onChange([
      ...bonuses,
      { ...bonus, id: newId(), conditions: bonus.conditions.map((c) => ({ ...c, id: newId() })) },
    ]);

  return (
    <fieldset className="scoring bonuses">
      <legend>Bonuses</legend>
      <p className="muted">
        Extra points for a game that reaches a mark, or stays under one. A game collects every bonus
        it earns, so a triple-double also gets the double-double bonus.
      </p>
      <p className="muted">
        Anyone who plays at all stays under a mark, so pair “at most” with something that takes some
        doing: at least 5 free throws attempted and at most 0 missed. A player who sits a game out
        earns nothing.
      </p>
      {bonuses.map((bonus) => (
        <BonusCard
          key={bonus.id}
          bonus={bonus}
          onChange={(changed) =>
            onChange(bonuses.map((other) => (other.id === bonus.id ? changed : other)))
          }
          onRemove={() => onChange(bonuses.filter((other) => other.id !== bonus.id))}
        />
      ))}
      {bonuses.length < MAX_BONUSES ? (
        <fieldset className="add-bonus">
          <legend>Add a bonus</legend>
          {PRESETS.filter((preset) => !names.has(preset.name.toLowerCase())).map((preset) => (
            <button key={preset.name} className="button" type="button" onClick={() => add(preset)}>
              {preset.name}
            </button>
          ))}
          <button className="button" type="button" onClick={() => add(BLANK)}>
            Your own
          </button>
        </fieldset>
      ) : (
        <p className="muted">A league can have {MAX_BONUSES} bonuses.</p>
      )}
    </fieldset>
  );
}

export function ScoringEditor({
  draft,
  onChange,
}: {
  draft: ScoringDraft;
  onChange: (draft: ScoringDraft) => void;
}) {
  return (
    <>
      <fieldset className="scoring weights">
        <legend>Points for each</legend>
        <p className="muted">
          Leave a category blank to not score it. Use negative numbers to take points away.
          “Rebounds” counts every rebound, so only also score offensive or defensive ones if you
          want them to be worth extra.
        </p>
        {NBA_SCORING_KEYS.map((key) => (
          <label key={key}>
            <span>{STAT_LABELS[key]}</span>
            <input
              type="number"
              step="0.01"
              inputMode="decimal"
              value={draft.weights[key]}
              onChange={(event) =>
                onChange({ ...draft, weights: { ...draft.weights, [key]: event.target.value } })
              }
            />
          </label>
        ))}
      </fieldset>
      <BonusEditor
        bonuses={draft.bonuses}
        onChange={(bonuses) => onChange({ ...draft, bonuses })}
      />
    </>
  );
}
