import type { TeamLineup } from "./api.ts";
import { describeGame, formatPoints, SLOT_LABELS } from "./lineups.ts";
import { PlayerName } from "./players.tsx";

/** A lineup's slots in order, each with the game locked into it or "Empty". */
export function SlotList({ slots, label }: { slots: TeamLineup["slots"]; label: string }) {
  return (
    <ol className="cards slots" aria-label={label}>
      {slots.map(({ slot, lock }, index) => (
        // Slots have no identity but their place in the list.
        // biome-ignore lint/suspicious/noArrayIndexKey: the order never changes
        <li key={index}>
          <div className="row">
            <span className="slot-name">{SLOT_LABELS[slot]}</span>
            {lock ? (
              <>
                <div>
                  <strong>
                    <PlayerName player={lock.player} />
                  </strong>
                  <span className="muted">
                    {describeGame(lock.game)}
                    {lock.auto ? " · filled at the close" : ""}
                  </span>
                </div>
                <span className="slot-points">{formatPoints(lock.fantasyPoints)}</span>
              </>
            ) : (
              <div>
                <span className="muted">Empty</span>
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
