// Real Google sign-in (OAuth "code" flow): the browser opens Google's own sign-in popup and gets a one-time
// code; here the server swaps that code with Google for an ID token and checks it, so the Google account id
// (Google_ID) always comes from Google itself, never from the browser.
// Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (from Google Cloud Console → Credentials → OAuth client ID,
// type Web application, with http://localhost:5173 as an authorised JavaScript origin), e.g. in a .env file.

const clientId = () => process.env.GOOGLE_CLIENT_ID || '';
const clientSecret = () => process.env.GOOGLE_CLIENT_SECRET || '';

// what the browser needs to open the popup (null when Google sign-in isn't set up yet)
export const googleClientId = () => clientId() || null;

// the message when Google sign-in isn't set up
export const GOOGLE_OFF = 'Google sign-in isn’t set up yet · add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the .env file';

// swap the popup's one-time code for the Google account it belongs to: { googleId, email, name } or an error message
export async function googleAccount(code: unknown): Promise<{ googleId: string; email: string; name: string } | { error: string }> {
  if (!clientId() || !clientSecret()) return { error: GOOGLE_OFF };
  if (typeof code !== 'string' || !code) return { error: 'Google sign-in was cancelled. Try again.' };

  // the code → tokens (the popup flow uses the special redirect "postmessage")
  const tokens = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: clientId(), client_secret: clientSecret(), redirect_uri: 'postmessage', grant_type: 'authorization_code' }),
  }).then(r => r.json()).catch(() => ({}));
  if (!tokens.id_token) return { error: 'Google didn’t accept that sign-in. Try again.' };

  // Google checks the ID token for us: it must be for this app and have a verified email
  const info = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tokens.id_token))
    .then(r => r.json()).catch(() => ({}));
  if (info.aud !== clientId() || !info.sub) return { error: 'Google didn’t accept that sign-in. Try again.' };
  if (info.email_verified !== 'true' && info.email_verified !== true) return { error: 'That Google account’s email isn’t verified yet.' };
  return { googleId: String(info.sub), email: String(info.email).toLowerCase(), name: String(info.name ?? '').trim() };
}
