// The emails the app sends. They hold nothing a user typed (no names of
// people, teams or leagues), so an account cannot be used to put somebody
// else's words in our email. NBA players' names come from the data source.
import type { EmailMessage } from "./mailer.ts";

type Content = Omit<EmailMessage, "to">;

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One call to action: what this is, the link, and what happens otherwise. */
function linkEmail(subject: string, intro: string, action: string, link: string, outro: string) {
  const text = `${intro}\n\n${link}\n\n${outro}\n`;
  const html = [
    "<!doctype html>",
    '<html lang="en"><body style="font-family: system-ui, sans-serif; line-height: 1.5;">',
    `<p>${escapeHtml(intro)}</p>`,
    `<p><a href="${escapeHtml(link)}">${escapeHtml(action)}</a></p>`,
    `<p>If the link does not open, copy this address into your browser:<br>${escapeHtml(link)}</p>`,
    `<p>${escapeHtml(outro)}</p>`,
    "</body></html>",
  ].join("\n");
  return { subject, text, html };
}

/** `link` opens the page that confirms the address. */
export function verificationEmail(link: string): Content {
  const site = new URL(link).host;
  return linkEmail(
    "Confirm your email for tmmaculate",
    `Confirm that this is your email address for tmmaculate at ${site}:`,
    "Confirm my email",
    link,
    "The link works for 24 hours. If you did not create an account there, ignore this email.",
  );
}

/** `link` opens the page where a new password is chosen. */
export function passwordResetEmail(link: string): Content {
  const site = new URL(link).host;
  return linkEmail(
    "Reset your tmmaculate password",
    `Someone asked to reset the password of your tmmaculate account at ${site}. To choose a new one, open:`,
    "Choose a new password",
    link,
    "The link works for one hour, and only once. If this was not you, ignore this email and your password stays as it is.",
  );
}

/** Where each kind of news is turned off, said at the foot of the email. */
const turnOff = (settingsLink: string) =>
  `You get this because you have a team there. To stop these emails, open ${settingsLink}`;

/** "about 8 hours", "about 45 minutes": how long a pick has, roughly. */
export function roughly(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.round(minutes / 60);
  return `about ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

const listed = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

/** `link` opens the draft. `seconds` is how long the team has to pick. */
export function onTheClockEmail(link: string, seconds: number, settingsLink: string): Content {
  const site = new URL(link).host;
  return linkEmail(
    "You are on the clock",
    `It is your pick in a draft at ${site}. You have ${roughly(seconds)}; after that a player is picked for you.`,
    "Make my pick",
    link,
    turnOff(settingsLink),
  );
}

/** `link` opens the league's trades. */
export function tradeOfferEmail(link: string, settingsLink: string): Content {
  const site = new URL(link).host;
  return linkEmail(
    "You have a trade offer",
    `Another team has offered yours a trade in a league at ${site}. It waits for your answer:`,
    "See the offer",
    link,
    turnOff(settingsLink),
  );
}

const TRADE_NEWS = {
  accepted: [
    "A trade was agreed on",
    "The other team accepted. The trade now waits to be reviewed",
  ],
  completed: [
    "A trade went through",
    "The trade has gone through, and the players and picks have moved",
  ],
  declined: ["A trade offer was declined", "The other team declined your team's offer"],
  rejected: ["A trade was rejected", "The commissioner rejected the trade"],
  vetoed: ["A trade was voted down", "The league voted the trade down"],
  void: ["A trade was called off", "The trade could no longer be carried out and was called off"],
} as const;

/** `link` opens the league's trades. `what` is the turn the trade took. */
export function tradeNewsEmail(
  link: string,
  what: keyof typeof TRADE_NEWS,
  settingsLink: string,
): Content {
  const site = new URL(link).host;
  const [subject, news] = TRADE_NEWS[what];
  return linkEmail(
    subject,
    `There is news of a trade your team is in, in a league at ${site}. ${news}:`,
    "See the trade",
    link,
    turnOff(settingsLink),
  );
}

const FEED_NEWS = {
  comment: ["Someone commented on your post", "Someone wrote a comment under a post of yours"],
  reply: ["Someone answered your comment", "Someone answered a comment of yours"],
  mention: ["Someone mentioned you", "Someone named you in what they wrote"],
} as const;

/** `link` opens the league's feed. `about` is why this person is told. */
export function commentEmail(
  link: string,
  about: keyof typeof FEED_NEWS,
  settingsLink: string,
): Content {
  const site = new URL(link).host;
  const [subject, news] = FEED_NEWS[about];
  return linkEmail(
    subject,
    `${news} in a league at ${site}:`,
    "Read it",
    link,
    turnOff(settingsLink),
  );
}

/** `link` opens the league's waivers. `won` and `lost` are NBA players' names. */
export function claimsSettledEmail(
  link: string,
  won: readonly string[],
  lost: readonly string[],
  settingsLink: string,
): Content {
  const site = new URL(link).host;
  const news = [
    won.length > 0 ? `Your team got ${listed.format(won)}.` : "",
    lost.length > 0 ? `It did not get ${listed.format(lost)}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return linkEmail(
    "Your waiver claims were settled",
    `Waiver claims were settled in a league at ${site}. ${news} Why each went as it did is on the page:`,
    "See my claims",
    link,
    turnOff(settingsLink),
  );
}
