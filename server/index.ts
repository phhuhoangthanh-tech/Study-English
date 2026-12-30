import fs from 'node:fs';
import path from 'node:path';
import { createEchoStepServer } from './app.js';
import { openDatabase, seedDatabase } from './db.js';
import { createPushSender } from './push.js';
import { runReminderCheck } from './reminder-worker.js';

function loadDotEnv(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadDotEnv(path.resolve(process.cwd(), '.env'));

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '127.0.0.1';
const DB_PATH = process.env.DB_PATH ?? './data/echostep.sqlite';
const DRY_RUN = (process.env.REMINDER_DRY_RUN ?? 'true').toLowerCase() !== 'false';
const POLL_SECONDS = Math.max(0, Number(process.env.REMINDER_POLL_SECONDS ?? 60));
const ALLOW_MOCK_CLOCK = (process.env.ALLOW_MOCK_CLOCK ?? 'false').toLowerCase() === 'true';

const { db, close } = openDatabase(DB_PATH);
const seeded = seedDatabase(db);
console.log(`[EchoStep] SQLite ready at ${DB_PATH} (seeded ${seeded.lessonsSeeded} lessons).`);

const pushSender = createPushSender({
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY ?? '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY ?? '',
  vapidSubject: process.env.VAPID_SUBJECT ?? '',
  dryRun: DRY_RUN,
});

const staticDir = path.resolve(process.cwd(), 'dist');
const server = createEchoStepServer({
  db,
  pushSender,
  internalReminderToken: process.env.INTERNAL_REMINDER_TOKEN,
  staticDir: fs.existsSync(staticDir) ? staticDir : undefined,
  allowMockClock: ALLOW_MOCK_CLOCK,
  pollIntervalSeconds: POLL_SECONDS,
});

// Independent server-side reminder scheduler (works even when all browser tabs are closed)
let timer: NodeJS.Timeout | null = null;
if (POLL_SECONDS > 0) {
  const tick = async () => {
    try {
      const report = await runReminderCheck({ db, pushSender, now: new Date() });
      const active = report.results.filter((r) => r.status !== 'skipped');
      if (active.length > 0) {
        console.log(
          `[EchoStep Reminder] ${report.checkedAtUtc} dryRun=${report.dryRun} processed=${active.length}`
        );
      }
    } catch (err) {
      console.error('[EchoStep Reminder Error]', err instanceof Error ? err.message : 'unknown');
    }
  };
  timer = setInterval(tick, POLL_SECONDS * 1000);
  timer.unref();
}

server.listen(PORT, HOST, () => {
  console.log(`[EchoStep] Server listening on http://${HOST}:${PORT}`);
  console.log(
    `[EchoStep] Reminder scheduler: ${POLL_SECONDS > 0 ? `active (${POLL_SECONDS}s)` : 'external-only'} | push=${
      pushSender.configured ? 'configured' : 'not_configured'
    } | dryRun=${DRY_RUN}`
  );
});

const shutdown = () => {
  if (timer) clearInterval(timer);
  server.close(() => {
    close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
