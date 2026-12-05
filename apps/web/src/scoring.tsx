import { NBA_STAT_KEYS, type NbaStatKey, type ScoringRules } from "@tmmaculate/scoring";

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

const scored = (rules: ScoringRules) =>
  NBA_STAT_KEYS.filter((key) => rules[key] !== undefined && rules[key] !== 0);

/** The categories a league scores, and what each is worth. */
export function ScoringTable({ rules }: { rules: ScoringRules }) {
  return (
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
            <td>{rules[key]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** What the person has typed for each category; blank means "not scored". */
export type ScoringDraft = Record<NbaStatKey, string>;

export function draftOf(rules: ScoringRules): ScoringDraft {
  const draft = {} as ScoringDraft;
  for (const key of NBA_STAT_KEYS) draft[key] = rules[key]?.toString() ?? "";
  return draft;
}

/** The rules a draft describes. Blank and zero categories are left out. */
export function rulesOf(draft: ScoringDraft): ScoringRules {
  const rules: ScoringRules = {};
  for (const key of NBA_STAT_KEYS) {
    const value = Number(draft[key]);
    if (draft[key].trim() !== "" && Number.isFinite(value) && value !== 0) rules[key] = value;
  }
  return rules;
}

export function ScoringEditor({
  draft,
  onChange,
}: {
  draft: ScoringDraft;
  onChange: (draft: ScoringDraft) => void;
}) {
  return (
    <fieldset className="scoring">
      <legend>Points for each</legend>
      <p className="muted">
        Leave a category blank to not score it. Use negative numbers to take points away. “Rebounds”
        counts every rebound, so only also score offensive or defensive ones if you want them to be
        worth extra.
      </p>
      {NBA_STAT_KEYS.map((key) => (
        <label key={key}>
          <span>{STAT_LABELS[key]}</span>
          <input
            type="number"
            step="0.01"
            inputMode="decimal"
            value={draft[key]}
            onChange={(event) => onChange({ ...draft, [key]: event.target.value })}
          />
        </label>
      ))}
    </fieldset>
  );
}
