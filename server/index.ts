import './env';
import express from 'express';
import fs from 'fs';
import { fileURLToPath } from 'url';
import session from 'express-session';
import MySQLStore from 'express-mysql-session';
import { setupDatabase, settings } from './db';
import auth, { loadPerson } from './auth';
import ingredients from './ingredients';
import menu from './menu';
import orders from './orders';
import suppliers from './suppliers';
import reports, { fileReports } from './reports';
import dashboard from './dashboard';
import staff from './staff';
import profile from './profile';
import { notifications } from './notify';
import { nightly, scheduleNightly } from './nightly';
import { watchFeed } from './intake';

// hosted (NODE_ENV=production): the session cookie must be signed with a real secret, never the built-in one
const production = process.env.NODE_ENV === 'production';
if (production && !process.env.SESSION_SECRET) {
  console.error('SESSION_SECRET is not set. Add it to the host settings (any long random text) and start again.');
  process.exit(1);
}

// make sure the database and tables exist before taking requests
await setupDatabase();

const app = express();

// hosted behind the host's HTTPS proxy: trust its first hop, so the "secure" cookie below is sent over https
if (production) app.set('trust proxy', 1);

// the built pages (npm run build → client/dist) are served by this same server when they exist.
// Any address that isn't /api gets index.html, so refreshing on /ingredients, /login … opens that page.
const pages = fileURLToPath(new URL('../client/dist', import.meta.url));
if (fs.existsSync(pages + '/index.html')) {
  const isApi = (path: string) => path === '/api' || path.startsWith('/api/');
  app.use(express.static(pages, { index: false }));
  app.use((req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || isApi(req.path)) return next();
    res.set('Cache-Control', 'no-cache').sendFile(pages + '/index.html');
  });
}

app.use(express.json());

// requests without a JSON body get an empty one, so routes can always read req.body
app.use((req, res, next) => { req.body ??= {}; next(); });

// remember who is signed in, stored in the MySQL "sessions" table
const SessionStore = MySQLStore(session as any);
app.use(session({
  secret: process.env.SESSION_SECRET || 'yeo-inventory-dev-secret',
  store: new SessionStore({ ...settings, createDatabaseTable: false }),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: { httpOnly: true, sameSite: 'lax', secure: production },
}));

// sign in, register, device enrolment and password reset are open to everyone
app.use('/api/auth', auth);

// every other API route needs a signed-in user; load them (and their company) for the routes
// (a deactivated account is signed out at its next request)
app.use('/api', async (req, res, next) => {
  const person = await loadPerson(req.session.who);
  if (!person) return res.status(401).json({ error: 'Please sign in.' });
  const { id, kind, name, role, company_id } = person;
  res.locals.user = { id, kind, name, role, company_id };
  req.session.seenAt = Date.now();
  next();
});

// one router per module
app.use('/api/ingredients', ingredients);
app.use('/api/menu', menu);
app.use('/api/orders', orders);
app.use('/api/suppliers', suppliers);
app.use('/api/reports', reports);
app.use('/api/dashboard', dashboard);
app.use('/api/staff', staff);
app.use('/api/notifications', notifications);
app.use('/api/profile', profile);

// an /api address that doesn't exist answers with JSON (never a page)
app.use('/api', (req, res) => { res.status(404).json({ error: 'Not found.' }); });

// anything that throws: log it and answer with JSON the page can show
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  // a body that isn't valid JSON is the sender's mistake, not a server error
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'We couldn’t read that request. Refresh the page and try again.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server. Try again.' });
});

// the night's work (alerts, availability, drafts, reports) once now that the API starts, then every night at 12:00 AM
nightly(fileReports);
scheduleNightly(fileReports);

// new orders in the sales feed (order_intake) are taken in every 10 seconds
watchFeed();

// the host gives the port in PORT; on this computer it is 4000 (the Vite dev server passes /api on to it)
const port = Number(process.env.PORT) || 4000;
app.listen(port, '0.0.0.0', () => console.log(`API ready on http://localhost:${port}`));
