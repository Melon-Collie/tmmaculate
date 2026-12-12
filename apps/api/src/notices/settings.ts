// Which emails a person wants. All of them, until they say otherwise.
import { eq } from "drizzle-orm";
import type { SessionUser } from "../auth.ts";
import type { EmailChoices } from "../contract.ts";
import type { Db } from "../db/client.ts";
import { emailSettings } from "../db/schema.ts";

const ALL_ON: EmailChoices = {
  onTheClock: true,
  tradeOffer: true,
  claimsSettled: true,
  tradeNews: true,
  comments: true,
};

export type EmailSettingsService = ReturnType<typeof createEmailSettingsService>;

export function createEmailSettingsService(db: Db, now: () => Date = () => new Date()) {
  async function get(user: Pick<SessionUser, "id">): Promise<EmailChoices> {
    const [row] = await db.select().from(emailSettings).where(eq(emailSettings.userId, user.id));
    if (!row) return ALL_ON;
    const { onTheClock, tradeOffer, claimsSettled, tradeNews, comments } = row;
    return { onTheClock, tradeOffer, claimsSettled, tradeNews, comments };
  }

  return {
    get,

    /** Changes the ones named and leaves the rest as they were. */
    async set(
      user: Pick<SessionUser, "id">,
      changes: { [Kind in keyof EmailChoices]?: boolean | undefined },
    ): Promise<EmailChoices> {
      const before = await get(user);
      const choices: EmailChoices = {
        onTheClock: changes.onTheClock ?? before.onTheClock,
        tradeOffer: changes.tradeOffer ?? before.tradeOffer,
        claimsSettled: changes.claimsSettled ?? before.claimsSettled,
        tradeNews: changes.tradeNews ?? before.tradeNews,
        comments: changes.comments ?? before.comments,
      };
      const row = { ...choices, updatedAt: now() };
      await db
        .insert(emailSettings)
        .values({ userId: user.id, ...row })
        .onConflictDoUpdate({ target: emailSettings.userId, set: row });
      return choices;
    },
  };
}
