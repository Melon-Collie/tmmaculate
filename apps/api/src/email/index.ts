import { createLogMailer, createSmtpMailer, type Mailer, type SmtpSecurity } from "./mailer.ts";

export * from "./mailer.ts";

export interface EmailSettings {
  SMTP_HOST?: string | undefined;
  SMTP_PORT: number;
  SMTP_SECURITY: SmtpSecurity;
  SMTP_USER?: string | undefined;
  SMTP_PASSWORD?: string | undefined;
  EMAIL_FROM?: string | undefined;
  NODE_ENV?: string | undefined;
}

/**
 * The mailer the settings ask for: SMTP when a host is set. Without one,
 * development prints emails to the log so the links in them can be followed,
 * and production has no email at all (null).
 */
export function chooseMailer(settings: EmailSettings): Mailer | null {
  if (settings.SMTP_HOST) {
    if (!settings.EMAIL_FROM) throw new Error("EMAIL_FROM is required when SMTP_HOST is set");
    return createSmtpMailer({
      host: settings.SMTP_HOST,
      port: settings.SMTP_PORT,
      security: settings.SMTP_SECURITY,
      user: settings.SMTP_USER,
      password: settings.SMTP_PASSWORD,
      from: settings.EMAIL_FROM,
    });
  }
  return settings.NODE_ENV === "production" ? null : createLogMailer();
}
