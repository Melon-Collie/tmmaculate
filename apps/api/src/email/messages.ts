// The emails the app sends. They hold nothing a user typed (no names), so an
// account cannot be used to put somebody else's words in our email.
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
