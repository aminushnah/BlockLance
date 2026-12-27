import nodemailer from "nodemailer";
import { env } from "./config.js";

const transport = env.SMTP_URL ? nodemailer.createTransport(env.SMTP_URL) : null;

export async function sendMail(to: string, subject: string, text: string) {
  if (!transport) return console.log(`[email not sent: SMTP_URL is empty] to ${to}: ${subject}\n${text}`);
  await transport.sendMail({ from: env.MAIL_FROM, to, subject, text });
}
