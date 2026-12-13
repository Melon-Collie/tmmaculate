// Sending the notices that wait (see notices.ts). A notice is taken with a
// row lock that other workers skip, and marked done in the transaction that
// holds it, so each is sent once however many processes share the database.
// One that was handed to the mail server just as the process died is sent
// again: an email twice, rarely, rather than not at all.
import { and, asc, eq, gt, isNull, lt, lte } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { emailSettings, type NoticeData, notices, users } from "../db/schema.ts";
import type { EmailMessage, Mailer } from "../email/mailer.ts";
import {
  claimsSettledEmail,
  commentEmail,
  onTheClockEmail,
  tradeNewsEmail,
  tradeOfferEmail,
} from "../email/messages.ts";

type NoticeRow = typeof notices.$inferSelect;
type Settings = typeof emailSettings.$inferSelect;

/** Why a notice ended: "sent", or the reason it was not. */
export type Outcome =
  | "sent"
  /** The news was old by the time it could be told. */
  | "expired"
  /** The person has turned this kind of email off. */
  | "off"
  /** The address has not been confirmed, so it may not be theirs. */
  | "unverified"
  /** They have had enough email from us for now. */
  | "throttled"
  /** The mail server refused it every time. */
  | "failed"
  /** This installation has no mail server. */
  | "no_email";

const MINUTE = 60 * 1000;
/** How long to wait after each failure before trying again. Then it is given up. */
const RETRY_AFTER = [1, 5, 15, 60].map((minutes) => minutes * MINUTE);
/** One league sends one person the same kind of news this often at most. */
const SAME_NEWS_EVERY = 15 * MINUTE;
/** The most notices one person is sent in an hour, over all their leagues. */
export const MAX_AN_HOUR = 10;
/** How long a notice is kept after it is done, to count against those limits and to look into. */
const KEPT_FOR = 30 * 24 * 60 * MINUTE;

const wanted = (kind: NoticeRow["kind"], settings: Settings | null): boolean => {
  if (!settings) return true;
  return {
    on_the_clock: settings.onTheClock,
    trade_offer: settings.tradeOffer,
    claims_settled: settings.claimsSettled,
    trade_news: settings.tradeNews,
    comment: settings.comments,
  }[kind];
};

/** The email a notice is, with links into the app at `appUrl`. */
export function emailOf(
  notice: Pick<NoticeRow, "kind" | "leagueId" | "data">,
  appUrl: string,
): Omit<EmailMessage, "to"> {
  const league = `${appUrl}/leagues/${notice.leagueId}`;
  const settings = `${appUrl}/account`;
  const data: NoticeData = notice.data;
  switch (notice.kind) {
    case "on_the_clock":
      return onTheClockEmail(`${league}/draft`, "seconds" in data ? data.seconds : 0, settings);
    case "trade_offer":
      return tradeOfferEmail(`${league}/trades`, settings);
    case "claims_settled":
      return claimsSettledEmail(
        `${league}/waivers`,
        "won" in data ? data.won : [],
        "lost" in data ? data.lost : [],
        settings,
      );
    case "trade_news":
      return tradeNewsEmail(`${league}/trades`, "what" in data ? data.what : "completed", settings);
    case "comment":
      return commentEmail(`${league}/feed`, "about" in data ? data.about : "comment", settings);
  }
}

export interface DeliveryOptions {
  db: Db;
  /** Null on an installation without a mail server: notices are then dropped. */
  mailer: Mailer | null;
  /** The address people open the app at, for the links. */
  appUrl: string;
  now?: () => Date;
  logError?: (line: string) => void;
}

export type Delivery = ReturnType<typeof createDelivery>;

export function createDelivery({
  db,
  mailer,
  appUrl,
  now = () => new Date(),
  logError = console.error,
}: DeliveryOptions) {
  /** Deals with the next notice that waits. False when none does. */
  function deliverOne(): Promise<boolean> {
    return db.transaction(async (tx) => {
      const at = now();
      const [next] = await tx
        .select({
          notice: notices,
          email: users.email,
          verified: users.emailVerified,
          settings: emailSettings,
        })
        .from(notices)
        .innerJoin(users, eq(users.id, notices.userId))
        .leftJoin(emailSettings, eq(emailSettings.userId, notices.userId))
        .where(and(isNull(notices.doneAt), lte(notices.nextTryAt, at)))
        .orderBy(asc(notices.id))
        .limit(1)
        .for("update", { of: notices, skipLocked: true });
      if (!next) return false;
      const { notice, email, verified, settings } = next;

      const finish = (outcome: Outcome) =>
        tx.update(notices).set({ doneAt: at, outcome }).where(eq(notices.id, notice.id));

      /** Why it is not sent, or null when it should be. */
      const whyNot = async (): Promise<Outcome | null> => {
        if (!mailer) return "no_email";
        if (notice.expiresAt <= at) return "expired";
        if (!verified) return "unverified";
        if (!wanted(notice.kind, settings)) return "off";
        const lately = await tx
          .select({ kind: notices.kind, leagueId: notices.leagueId, doneAt: notices.doneAt })
          .from(notices)
          .where(
            and(
              eq(notices.userId, notice.userId),
              eq(notices.outcome, "sent"),
              gt(notices.doneAt, new Date(at.getTime() - 60 * MINUTE)),
            ),
          );
        if (lately.length >= MAX_AN_HOUR) return "throttled";
        const same = lately.some(
          (sent) =>
            sent.kind === notice.kind &&
            sent.leagueId === notice.leagueId &&
            sent.doneAt !== null &&
            sent.doneAt.getTime() > at.getTime() - SAME_NEWS_EVERY,
        );
        return same ? "throttled" : null;
      };

      const reason = await whyNot();
      if (reason || !mailer) {
        await finish(reason ?? "no_email");
        return true;
      }
      try {
        await mailer.send({ to: email, ...emailOf(notice, appUrl) });
        await finish("sent");
      } catch (error) {
        const wait = RETRY_AFTER[notice.attempts];
        const why = error instanceof Error ? error.message : String(error);
        logError(
          `Email: could not send notice ${notice.id} (${notice.kind}): ${why}. ${
            wait === undefined ? "Giving up." : `Trying again in ${wait / MINUTE} minutes.`
          }`,
        );
        if (wait === undefined) await finish("failed");
        else {
          await tx
            .update(notices)
            .set({ attempts: notice.attempts + 1, nextTryAt: new Date(at.getTime() + wait) })
            .where(eq(notices.id, notice.id));
        }
      }
      return true;
    });
  }

  return {
    /** Deals with every notice that waits and is due a try. Answers how many. */
    async deliverDue(): Promise<number> {
      let dealt = 0;
      while (await deliverOne()) dealt += 1;
      return dealt;
    },

    /** Forgets the notices that were done long ago. */
    async prune(): Promise<void> {
      await db.delete(notices).where(lt(notices.doneAt, new Date(now().getTime() - KEPT_FOR)));
    },
  };
}
