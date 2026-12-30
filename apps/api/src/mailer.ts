import { createTransport } from 'nodemailer';
import type { Config } from './config';

export interface Mailer {
  send(message: { to: string; subject: string; text: string }): Promise<void>;
}

/** Sends through any SMTP server. Returns null when none is configured. */
export function createMailer({ SMTP_URL, MAIL_FROM }: Pick<Config, 'SMTP_URL' | 'MAIL_FROM'>): Mailer | null {
  if (!SMTP_URL || !MAIL_FROM) return null;
  const transport = createTransport(SMTP_URL);
  return {
    async send(message) {
      await transport.sendMail({ from: MAIL_FROM, ...message });
    },
  };
}
