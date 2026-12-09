// Google's own sign-in popup (Google Identity Services, "code" flow). It gives back a one-time code that the
// API swaps with Google for the account (see server/google.ts); the browser never decides the Google account id.
import { request } from './api';

const NOT_SET_UP = 'Google sign-in isn’t set up yet · add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the .env file';
let script: Promise<void> | null = null;

// load Google's script once
function loadGoogle() {
  script ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = () => resolve();
    s.onerror = () => { script = null; reject(new Error('Couldn’t reach Google. Check the connection and try again.')); };
    document.head.appendChild(s);
  });
  return script;
}

// open the popup; resolves with the one-time code, or fails with a message to show
export async function googleCode(): Promise<string> {
  const r = await request('GET', '/api/auth/google/config');
  const clientId = r.data?.clientId;
  if (!clientId) throw new Error(NOT_SET_UP);
  await loadGoogle();
  return new Promise((resolve, reject) => {
    const client = (window as any).google.accounts.oauth2.initCodeClient({
      client_id: clientId, scope: 'openid email profile', ux_mode: 'popup',
      callback: (reply: any) => (reply.code ? resolve(reply.code) : reject(new Error('Google sign-in was cancelled. Try again.'))),
      error_callback: () => reject(new Error('Google sign-in was cancelled. Try again.')),
    });
    client.requestCode();
  });
}
