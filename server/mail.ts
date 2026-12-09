// Emails: the 6 digit passcode for registering, signing in and resetting a password.
// Sent through any SMTP server set in .env (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM), for example
// a Gmail account with an app password (smtp.gmail.com, port 465). Without SMTP settings nothing can be emailed, so
// the passcode is written to the server log and shown on the screen instead (fine for a demo, never for real use).
import nodemailer, { type Transporter } from 'nodemailer';

const host = () => process.env.SMTP_HOST || '';
export const mailReady = () => !!(host() && process.env.SMTP_USER && process.env.SMTP_PASS);

let transport: Transporter | null = null;
function mailer() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT) || 465;
    transport = nodemailer.createTransport({
      host: host(), port, secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    });
  }
  return transport;
}

const PURPOSE = {
  register: { subject: 'Confirm your email', line: 'Use this code to confirm your email and finish registering your company.' },
  signin: { subject: 'Your sign-in code', line: 'Use this code to finish signing in.' },
  reset: { subject: 'Reset your password', line: 'Use this code to choose a new password.' },
};
export type Purpose = keyof typeof PURPOSE;

// send a passcode. Returns { sent: true }, or { sent: false, devCode } when there is no mail server to send it with
// (the screen then shows the code), or { sent: false, error } when the mail server refused it
export async function sendCode(to: string, code: string, purpose: Purpose): Promise<{ sent: true } | { sent: false; devCode?: string; error?: string }> {
  const p = PURPOSE[purpose];
  if (!mailReady()) {
    console.log(`[mail] no SMTP settings · ${p.subject} code for ${to}: ${code}`);
    return { sent: false, devCode: code };
  }
  try {
    await mailer().sendMail({
      from: process.env.MAIL_FROM || `Yeo Inventory <${process.env.SMTP_USER}>`,
      to, subject: `${p.subject} · ${code}`,
      text: `${p.line}\n\n${code}\n\nThe code works for 5 minutes. If you didn't ask for it, you can ignore this email.\n\nYeo Inventory`,
      html: `<p style="font:15px system-ui,sans-serif">${p.line}</p>
<p style="font:700 28px system-ui,sans-serif;letter-spacing:6px">${code}</p>
<p style="font:13px system-ui,sans-serif;color:#666">The code works for 5 minutes. If you didn't ask for it, you can ignore this email.</p>
<p style="font:13px system-ui,sans-serif;color:#666">Yeo Inventory</p>`,
    });
    return { sent: true };
  } catch (err: any) {
    console.error('[mail] sending failed:', err.message);
    return { sent: false, error: 'We couldn’t send the email just now. Try Send a new code in a moment.' };
  }
}
