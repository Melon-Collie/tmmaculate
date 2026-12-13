import { type AddressInfo, createServer, type Server } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { loadEnv } from "../env.ts";
import { chooseMailer, createOutbox, createSmtpMailer, type EmailMessage } from "./index.ts";
import {
  claimsSettledEmail,
  commentEmail,
  onTheClockEmail,
  passwordResetEmail,
  roughly,
  tradeNewsEmail,
  tradeOfferEmail,
  verificationEmail,
} from "./messages.ts";

const MESSAGE: EmailMessage = {
  to: "ana@example.com",
  subject: "A test message",
  text: "Plain words.",
  html: "<p>Plain words.</p>",
};

interface Received {
  from: string;
  to: string[];
  data: string;
}

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

/**
 * A mail server that speaks just enough SMTP to accept a message, with no
 * encryption on offer. `auth` makes it ask for a password.
 */
async function fakeSmtpServer({ auth = false } = {}) {
  const received: Received[] = [];
  const credentials: string[] = [];
  const server = createServer((socket) => {
    let buffer = "";
    let readingData = false;
    let current: Received = { from: "", to: [], data: "" };
    socket.on("error", () => {});
    socket.write("220 fake ESMTP\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        if (readingData) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end === -1) return;
          received.push({ ...current, data: buffer.slice(0, end) });
          buffer = buffer.slice(end + 5);
          current = { from: "", to: [], data: "" };
          readingData = false;
          socket.write("250 Accepted\r\n");
          continue;
        }
        const end = buffer.indexOf("\r\n");
        if (end === -1) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const command = line.toUpperCase();
        if (command.startsWith("EHLO")) {
          socket.write(`250-fake\r\n${auth ? "250-AUTH PLAIN\r\n" : ""}250 SIZE 1000000\r\n`);
        } else if (command.startsWith("AUTH PLAIN ")) {
          credentials.push(Buffer.from(line.slice(11), "base64").toString("utf8"));
          socket.write("235 Welcome\r\n");
        } else if (command.startsWith("MAIL FROM:")) {
          current.from = line.slice(10).replace(/[<>]/g, "").trim();
          socket.write("250 OK\r\n");
        } else if (command.startsWith("RCPT TO:")) {
          current.to.push(line.slice(8).replace(/[<>]/g, "").trim());
          socket.write("250 OK\r\n");
        } else if (command === "DATA") {
          readingData = true;
          socket.write("354 Go ahead\r\n");
        } else if (command === "QUIT") {
          socket.end("221 Bye\r\n");
        } else {
          // Includes STARTTLS: this server has no encryption to offer.
          socket.write("502 Command not implemented\r\n");
        }
      }
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, received, credentials };
}

describe("sending through SMTP", () => {
  it("delivers a message from the configured sender", async () => {
    const server = await fakeSmtpServer();
    const mailer = createSmtpMailer({
      host: "127.0.0.1",
      port: server.port,
      security: "none",
      from: "tmmaculate <no-reply@fantasy.example>",
    });

    await mailer.check?.();
    await mailer.send(MESSAGE);

    expect(server.received).toHaveLength(1);
    const [mail] = server.received;
    expect(mail?.from).toBe("no-reply@fantasy.example");
    expect(mail?.to).toEqual(["ana@example.com"]);
    expect(mail?.data).toContain("From: tmmaculate <no-reply@fantasy.example>");
    expect(mail?.data).toContain("Subject: A test message");
    expect(mail?.data).toContain("Plain words.");
    expect(mail?.data).toContain("<p>Plain words.</p>");
  });

  it("signs in when given a user and password", async () => {
    const server = await fakeSmtpServer({ auth: true });
    const mailer = createSmtpMailer({
      host: "127.0.0.1",
      port: server.port,
      security: "none",
      user: "mailer",
      password: "s3cret",
      from: "no-reply@fantasy.example",
    });

    await mailer.send(MESSAGE);

    expect(server.credentials).toEqual(["\0mailer\0s3cret"]);
    expect(server.received).toHaveLength(1);
  });

  it("refuses a server that will not encrypt, before sending the password", async () => {
    const server = await fakeSmtpServer({ auth: true });
    const mailer = createSmtpMailer({
      host: "127.0.0.1",
      port: server.port,
      security: "starttls",
      user: "mailer",
      password: "s3cret",
      from: "no-reply@fantasy.example",
    });

    await expect(mailer.send(MESSAGE)).rejects.toThrow();
    await expect(mailer.check?.()).rejects.toThrow();
    expect(server.credentials).toEqual([]);
    expect(server.received).toEqual([]);
  });
});

describe("the outbox", () => {
  it("returns at once and sends in the background", async () => {
    const delivered: EmailMessage[] = [];
    let release = () => {};
    const outbox = createOutbox({
      description: "test",
      send: (message) =>
        new Promise<void>((resolve) => {
          release = () => {
            delivered.push(message);
            resolve();
          };
        }),
    });

    outbox.queue(MESSAGE);
    expect(delivered).toEqual([]);
    release();
    await outbox.idle();
    expect(delivered).toEqual([MESSAGE]);
  });

  it("logs a failure instead of passing it on", async () => {
    const errors: string[] = [];
    const outbox = createOutbox(
      {
        description: "test",
        send: () => Promise.reject(new Error("connection refused")),
      },
      { logError: (line) => errors.push(line) },
    );

    outbox.queue(MESSAGE);
    await outbox.idle();
    expect(errors).toEqual([
      'Email: could not send "A test message" to ana@example.com: connection refused',
    ]);
  });

  it("stops after five emails to one address in an hour", async () => {
    const delivered: string[] = [];
    const errors: string[] = [];
    let now = 0;
    const outbox = createOutbox(
      { description: "test", send: async ({ to }) => void delivered.push(to) },
      { now: () => now, logError: (line) => errors.push(line) },
    );

    for (let i = 0; i < 7; i++) outbox.queue(MESSAGE);
    // Capital letters do not make it a different inbox, and others are unaffected.
    outbox.queue({ ...MESSAGE, to: "ANA@example.com" });
    outbox.queue({ ...MESSAGE, to: "ben@example.com" });
    await outbox.idle();
    expect(delivered.filter((to) => to === "ana@example.com")).toHaveLength(5);
    expect(delivered).not.toContain("ANA@example.com");
    expect(delivered).toContain("ben@example.com");
    expect(errors).toHaveLength(3);

    now = 61 * 60 * 1000;
    outbox.queue(MESSAGE);
    await outbox.idle();
    expect(delivered.filter((to) => to === "ana@example.com")).toHaveLength(6);
  });
});

describe("the emails", () => {
  const LINK = "https://fantasy.example/verify-email?token=abc.def&x=1";

  it("carry the link as text and as a working HTML link", () => {
    for (const email of [verificationEmail(LINK), passwordResetEmail(LINK)]) {
      expect(email.text).toContain(`\n${LINK}\n`);
      expect(email.html).toContain(
        'href="https://fantasy.example/verify-email?token=abc.def&amp;x=1"',
      );
      expect(email.text).toContain("fantasy.example");
    }
  });

  it("say how long the link works", () => {
    expect(verificationEmail(LINK).text).toContain("24 hours");
    expect(passwordResetEmail(LINK).text).toContain("one hour");
  });
});

describe("the emails about a league", () => {
  const settings = "https://fantasy.example.com/account";

  it("say how long a pick has, roughly", () => {
    expect(roughly(600)).toBe("about 10 minutes");
    expect(roughly(45)).toBe("about 1 minute");
    expect(roughly(59 * 60)).toBe("about 59 minutes");
    expect(roughly(3600)).toBe("about 1 hour");
    expect(roughly(8 * 3600)).toBe("about 8 hours");
    const email = onTheClockEmail("https://fantasy.example.com/leagues/7/draft", 3600, settings);
    expect(email.subject).toBe("You are on the clock");
    expect(email.text).toContain(
      "It is your pick in a draft at fantasy.example.com. You have about 1 hour; after that a player is picked for you.",
    );
    expect(email.html).toContain('<a href="https://fantasy.example.com/leagues/7/draft">');
  });

  it("say where to turn them off", () => {
    const email = tradeOfferEmail("https://fantasy.example.com/leagues/7/trades", settings);
    expect(email.text).toContain("https://fantasy.example.com/leagues/7/trades");
    expect(email.text).toContain(`To stop these emails, open ${settings}`);
  });

  it("name the players a waiver run gave a team and the ones it did not", () => {
    const link = "https://fantasy.example.com/leagues/7/waivers";
    expect(
      claimsSettledEmail(link, ["Ace Guard", "Cy Center"], ["Bo Forward"], settings).text,
    ).toContain("Your team got Ace Guard and Cy Center. It did not get Bo Forward.");
    const none = claimsSettledEmail(link, [], ["Bo <b>Forward</b>"], settings);
    expect(none.text).toContain(
      "in a league at fantasy.example.com. It did not get Bo <b>Forward</b>.",
    );
    expect(none.html).toContain("Bo &lt;b&gt;Forward&lt;/b&gt;");
  });

  it("say what became of a trade, and that a post was answered", () => {
    const trades = "https://fantasy.example.com/leagues/7/trades";
    const gone = tradeNewsEmail(trades, "completed", settings);
    expect(gone.subject).toBe("A trade went through");
    expect(gone.text).toContain(
      "There is news of a trade your team is in, in a league at fantasy.example.com. The trade has gone through, and the players and picks have moved:",
    );
    expect(tradeNewsEmail(trades, "declined", settings).subject).toBe("A trade offer was declined");
    expect(tradeNewsEmail(trades, "vetoed", settings).text).toContain("voted the trade down");
    const feed = "https://fantasy.example.com/leagues/7/feed";
    expect(commentEmail(feed, "reply", settings).subject).toBe("Someone answered your comment");
    expect(commentEmail(feed, "mention", settings).text).toContain(
      "Someone named you in what they wrote in a league at fantasy.example.com:",
    );
    const comment = commentEmail(feed, "comment", settings);
    expect(comment.subject).toBe("Someone commented on your post");
    expect(comment.html).toContain('<a href="https://fantasy.example.com/leagues/7/feed">');
    expect(comment.text).toContain(`To stop these emails, open ${settings}`);
  });
});

describe("choosing how to send", () => {
  const BASE = { DATABASE_URL: "postgres://u:p@localhost:5432/db" };

  it("uses SMTP when a host is set", () => {
    const env = loadEnv({ ...BASE, SMTP_HOST: "smtp.example.com", EMAIL_FROM: "a@example.com" });
    expect(env.SMTP_PORT).toBe(587);
    expect(env.SMTP_SECURITY).toBe("starttls");
    expect(chooseMailer(env)?.description).toBe("sending through smtp.example.com:587");
  });

  it("encrypts from the start on port 465, unless told otherwise", () => {
    const smtp = { ...BASE, SMTP_HOST: "smtp.example.com", EMAIL_FROM: "a@example.com" };
    expect(loadEnv({ ...smtp, SMTP_PORT: "465" }).SMTP_SECURITY).toBe("tls");
    expect(loadEnv({ ...smtp, SMTP_PORT: "1025", SMTP_SECURITY: "none" }).SMTP_SECURITY).toBe(
      "none",
    );
  });

  it("has no email in production without a host, and prints emails in development", () => {
    expect(chooseMailer(loadEnv({ ...BASE, NODE_ENV: "production" }))).toBeNull();
    expect(chooseMailer(loadEnv(BASE))?.description).toContain("not sent");
  });

  it("treats a blank setting as one that is not set", () => {
    const env = loadEnv({ ...BASE, NODE_ENV: "production", SMTP_HOST: "", EMAIL_FROM: "" });
    expect(env.SMTP_HOST).toBeUndefined();
    expect(chooseMailer(env)).toBeNull();
  });

  it("needs a sender with a host, and a user and password together", () => {
    expect(() => loadEnv({ ...BASE, SMTP_HOST: "smtp.example.com" })).toThrow(/EMAIL_FROM/);
    expect(() =>
      loadEnv({
        ...BASE,
        SMTP_HOST: "smtp.example.com",
        EMAIL_FROM: "a@example.com",
        SMTP_USER: "mailer",
      }),
    ).toThrow(/SMTP_PASSWORD/);
    expect(() =>
      loadEnv({ ...BASE, SMTP_HOST: "smtp.example.com", EMAIL_FROM: "not an address" }),
    ).toThrow(/EMAIL_FROM/);
    expect(
      loadEnv({
        ...BASE,
        SMTP_HOST: "smtp.example.com",
        EMAIL_FROM: "tmmaculate <no-reply@example.com>",
      }).EMAIL_FROM,
    ).toBe("tmmaculate <no-reply@example.com>");
  });
});
