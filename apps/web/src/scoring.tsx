import {
  type Bonus,
  MAX_BONUS_CONDITIONS,
  MAX_BONUS_NAME_LENGTH,
  MAX_BONUSES,
  NBA_STAT_KEYS,
  type NbaStatKey,
  type ScoringRules,
} from "@tmmaculate/scoring";
import { useId } from "react";

export const STAT_LABELS: Record<NbaStatKey, string> = {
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
};

const lower = (stat: NbaStatKey) => STAT_LABELS[stat].toLowerCase();

/** "a, b and c" */
function listed(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * What a game has to do to earn a bonus, in words: "40+ points",
 * "10+ in any 2 of points, rebounds and assists", "20+ points and 10+ rebounds".
 */
export function describeTrigger({ conditions, required }: Pick<Bonus, "conditions" | "required">) {
  const [first] = conditions;
  if (!first) return "";
  if (conditions.length === 1) return `${first.atLeast}+ ${lower(first.stat)}`;

  const all = required >= conditions.length;
  if (conditions.every((condition) => condition.atLeast === first.atLeast)) {
    const stats = listed(conditions.map((condition) => lower(condition.stat)));
    return `${first.atLeast}+ in ${all ? "each" : `any ${required}`} of ${stats}`;
  }
  const each = conditions.map((condition) => `${condition.atLeast}+ ${lower(condition.stat)}`);
  return all ? listed(each) : `Any ${required} of ${each.join(", ")}`;
}

const signed = (points: number) => (points > 0 ? `+${points}` : String(points));

const scored = (rules: ScoringRules) =>
  NBA_STAT_KEYS.filter((key) => rules.weights[key] !== undefined && rules.weights[key] !== 0);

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

interface ConditionDraft {
  id: number;
  stat: NbaStatKey;
  atLeast: string;
}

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
  weights: Record<NbaStatKey, string>;
  bonuses: BonusDraft[];
}

let nextId = 1;
const newId = () => nextId++;

export function draftOf(rules: ScoringRules): ScoringDraft {
  const weights = {} as Record<NbaStatKey, string>;
  for (const key of NBA_STAT_KEYS) weights[key] = rules.weights[key]?.toString() ?? "";
  return {
    weights,
    bonuses: rules.bonuses.map((bonus) => ({
      id: newId(),
      name: bonus.name,
      points: String(bonus.points),
      conditions: bonus.conditions.map((c) => ({
        id: newId(),
        stat: c.stat,
        atLeast: String(c.atLeast),
      })),
      required: bonus.required,
    })),
  };
}

/** The rules a draft describes. Blank and zero categories are left out. */
export function rulesOf(draft: ScoringDraft): ScoringRules {
  const weights: ScoringRules["weights"] = {};
  for (const key of NBA_STAT_KEYS) {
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
      conditions: bonus.conditions.map((c) => ({ stat: c.stat, atLeast: Number(c.atLeast) })),
      required: Math.min(bonus.required, bonus.conditions.length),
    })),
  };
}

/** A number with at most two decimal places, which is all the scoring math keeps. */
const isAmount = (text: string) => /^-?\d+(\.\d{1,2})?$/.test(text.trim());

/** Why a draft cannot be saved yet, in words for the person, or null when it can. */
export function problemIn(draft: ScoringDraft): string | null {
  for (const key of NBA_STAT_KEYS) {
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
      const atLeast = Number(condition.atLeast);
      if (!/^\d+$/.test(condition.atLeast.trim()) || atLeast < 1 || atLeast > 999) {
        return `In “${name}”, say how many ${lower(condition.stat)} it takes: a whole number of 1 or more.`;
      }
    }
  }
  return null;
}

const BIG_FIVE: NbaStatKey[] = ["points", "rebounds", "assists", "steals", "blocks"];
const inAny = (required: number, atLeast: number) => ({
  required,
  conditions: BIG_FIVE.map((stat) => ({ stat, atLeast: String(atLeast) })),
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
    conditions: [{ stat: "points", atLeast: "40" }],
  },
  { name: "5x5", points: "10", ...inAny(5, 5) },
];

const BLANK: Preset = {
  name: "",
  points: "",
  required: 1,
  conditions: [{ stat: "points", atLeast: "" }],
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
  const unused = NBA_STAT_KEYS.filter((key) => !used.has(key));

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
        { id: newId(), stat, atLeast: bonus.conditions[0]?.atLeast ?? "" },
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

  const ready = bonus.conditions.every((c) => /^\d+$/.test(c.atLeast.trim()));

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
            <span className="muted">at least</span>
            <input
              type="number"
              min={1}
              max={999}
              step={1}
              inputMode="numeric"
              aria-label={`At least how many ${lower(condition.stat)}`}
              value={condition.atLeast}
              onChange={(event) => setCondition(index, { atLeast: event.target.value })}
            />
            <select
              aria-label={`Stat ${index + 1}`}
              value={condition.stat}
              onChange={(event) => setCondition(index, { stat: event.target.value as NbaStatKey })}
            >
              {[condition.stat, ...unused]
                .sort((a, b) => NBA_STAT_KEYS.indexOf(a) - NBA_STAT_KEYS.indexOf(b))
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
          <label htmlFor={`${id}-required`}>How many of these a game must reach</label>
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
  conditions: bonus.conditions.map((c) => ({ stat: c.stat, atLeast: Number(c.atLeast) })),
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
        Extra points for a game that reaches a mark. A game collects every bonus it earns, so a
        triple-double also gets the double-double bonus.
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
        {NBA_STAT_KEYS.map((key) => (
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
