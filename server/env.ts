// Settings such as the database connection, the session secret and the Google sign-in keys can live in a
// .env file next to package.json (see .env.example). This file is imported before anything else, so every
// module can read process.env as soon as it loads.
try { process.loadEnvFile('.env'); } catch { /* no .env file: every setting keeps its default */ }

// Every date and time the system saves, compares or shows is Malaysia time. On this computer that is the
// computer's own clock; a host's clock is usually UTC, so when hosted (NODE_ENV=production) and TZ is not set,
// Malaysia time is used. Setting TZ again here makes Node pick up a TZ that came from the .env file.
if (process.env.TZ === '') delete process.env.TZ; // an empty TZ= line would otherwise mean UTC
if (!process.env.TZ && process.env.NODE_ENV === 'production') process.env.TZ = 'Asia/Kuala_Lumpur';
if (process.env.TZ) process.env.TZ = process.env.TZ;
