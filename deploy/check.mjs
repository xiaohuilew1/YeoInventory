// Quick post-deploy check of the public HTTPS site. It creates no business data (it only starts a registration session).
// Usage: node deploy/check.mjs https://<cloudfront-domain>     (deploy.ps1 runs this for you after every deployment)
const base = (process.argv[2] || '').replace(/\/$/, '');
if (!/^https:\/\//.test(base)) {
  console.error('Usage: node deploy/check.mjs https://<cloudfront-domain>');
  process.exit(2);
}

let failed = 0;
const report = (name, pass, detail = '') => {
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
  if (!pass) failed++;
};
const post = (path, body, cookie) => fetch(base + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
  body: JSON.stringify(body),
});

try {
  const plain = await fetch(base.replace('https:', 'http:') + '/', { redirect: 'manual' });
  report('http redirects to https', plain.status === 301 || plain.status === 302, `HTTP ${plain.status}`);

  const page = await fetch(base + '/');
  report('home page is served', page.status === 200 && (await page.text()).includes('Yeo Inventory'), `HTTP ${page.status}`);

  const api = await fetch(base + '/api/auth/google/config');
  report('API answers through CloudFront', api.status === 200, `HTTP ${api.status}`);

  // the session cookie is Secure: it is only issued when the server sees the request as https (CloudFront shim on the server)
  const pass = 'Dep10y!Check#1';
  const reg = await post('/api/auth/register', { rgName: 'Deploy Check', rgEmail: 'deploy.check@example.com', rgPass: pass, rgPass2: pass });
  const cookie = (reg.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).find(c => c.startsWith('connect.sid='));
  const sent = reg.status === 200 ? await reg.json() : {};
  report('session cookie is issued', reg.status === 200 && !!cookie, `HTTP ${reg.status}`);

  // the passcode is kept in the session: without SMTP settings the reply carries it (devCode) and it is accepted;
  // with SMTP it was emailed, so a wrong code must be refused as wrong (not as expired, which would mean a lost session)
  const code = await post('/api/auth/register/code', { code: sent.devCode ?? '000000' }, cookie);
  const answer = code.status === 200 ? {} : await code.json().catch(() => ({}));
  const survived = code.status === 200 || (!sent.devCode && code.status === 400 && !/expired/i.test(answer.error ?? ''));
  report('session survives the next request (MySQL session store)', survived, `HTTP ${code.status}`);
} catch (err) {
  report('request failed', false, err.message);
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
