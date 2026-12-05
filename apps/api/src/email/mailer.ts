// Sending email. A Mailer delivers one message; the Outbox in front of it is
// what the rest of the app uses, and never makes its caller wait or fail.
import { createTransport } from "nodemailer";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  /** What happens to mail, for the startup log: "sending through …". */
  readonly description: string;
  send(message: EmailMessage): Promise<void>;
  /** Rejects when the mail server cannot be reached or refuses our sign-in. */
  check?(): Promise<void>;
}

/**
 * How the connection is encrypted: "tls" from the first byte (port 465),
 * "starttls" upgraded after connecting (port 587), or "none". "starttls"
 * refuses to continue if the server does not offer the upgrade, so a
 * password is never sent in the clear.
 */
export type SmtpSecurity = "tls" | "starttls" | "none";

export interface SmtpOptions {
  host: string;
  port: number;
  security: SmtpSecurity;
  user?: string | undefined;
  password?: string | undefined;
  /** The sender, as `name <address>` or a bare address. */
  from: string;
}

export function createSmtpMailer(options: SmtpOptions): Mailer {
  const { host, port, security, user, password, from } = options;
  const transport = createTransport({
    host,
    port,
    secure: security === "tls",
    requireTLS: security === "starttls",
    ignoreTLS: security === "none",
    ...(user ? { auth: { user, pass: password ?? "" } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    description: `sending through ${host}:${port}`,
    async send({ to, subject, text, html }) {
      await transport.sendMail({ from, to, subject, text, html });
    },
    async check() {
      await transport.verify();
    },
  };
}

/** For development: prints each email to the server's log instead of sending it. */
export function createLogMailer(log: (line: string) => void = console.log): Mailer {
  return {
    description: "printed to this log, not sent (set SMTP_HOST to send for real)",
    async send({ to, subject, text }) {
      log(`\n----- Email to ${to}: ${subject}\n${text}\n-----\n`);
    },
  };
}

export interface Outbox {
  /**
   * Sends in the background and returns at once. How long the mail server
   * takes, and whether it worked, must not show in the response to a request
   * such as "reset my password", or it would tell who has an account.
   */
  queue(message: EmailMessage): void;
  /** Resolves once everything queued so far has been sent or has failed. */
  idle(): Promise<void>;
}

export interface OutboxOptions {
  /**
   * The most emails one address gets in an hour; more are dropped. Stops this
   * server from being used to flood somebody's inbox. Kept in memory, so a
   * restart starts the count again.
   */
  maxPerRecipientPerHour?: number;
  now?: () => number;
  logError?: (line: string) => void;
}

const HOUR_MS = 60 * 60 * 1000;

export function createOutbox(
  mailer: Mailer,
  { maxPerRecipientPerHour = 5, now = Date.now, logError = console.error }: OutboxOptions = {},
): Outbox {
  const sentAt = new Map<string, number[]>();
  const pending = new Set<Promise<void>>();

  function allowed(recipient: string): boolean {
    const cutoff = now() - HOUR_MS;
    // Forget addresses that have had nothing for an hour, so the map stays small.
    if (sentAt.size > 1000) {
      for (const [address, times] of sentAt) {
        if (times.every((time) => time <= cutoff)) sentAt.delete(address);
      }
    }
    const recent = (sentAt.get(recipient) ?? []).filter((time) => time > cutoff);
    if (recent.length >= maxPerRecipientPerHour) {
      sentAt.set(recipient, recent);
      return false;
    }
    sentAt.set(recipient, [...recent, now()]);
    return true;
  }

  return {
    queue(message) {
      if (!allowed(message.to.toLowerCase())) {
        logError(
          `Email: not sending "${message.subject}" to ${message.to}; it already got ${maxPerRecipientPerHour} emails in the last hour`,
        );
        return;
      }
      const sending = mailer
        .send(message)
        .catch((error: unknown) => {
          const reason = error instanceof Error ? error.message : String(error);
          logError(`Email: could not send "${message.subject}" to ${message.to}: ${reason}`);
        })
        .finally(() => pending.delete(sending));
      pending.add(sending);
    },
    async idle() {
      while (pending.size > 0) await Promise.all(pending);
    },
  };
}
