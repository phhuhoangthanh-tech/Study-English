import path from 'node:path';
import { openDatabase, seedDatabase } from './db.js';
import { createPushSender } from './push.js';
import { runReminderCheck } from './reminder-worker.js';
import type { ReminderSlot } from '../shared/types.js';

const dbPath = process.env.DB_PATH ?? path.resolve(process.cwd(), 'data/echostep.sqlite');
const dryRun = (process.env.REMINDER_DRY_RUN ?? 'true').toLowerCase() !== 'false';
const forceSlotArg = process.argv.find((a) => a.startsWith('--slot='))?.split('=')[1];
const forceSlot =
  forceSlotArg === '20:30' || forceSlotArg === '22:00' || forceSlotArg === '00:00'
    ? (forceSlotArg as ReminderSlot)
    : undefined;
const mockNowArg = process.argv.find((a) => a.startsWith('--now='))?.split('=')[1];
const now = mockNowArg && !Number.isNaN(Date.parse(mockNowArg)) ? new Date(mockNowArg) : new Date();

const { db, close } = openDatabase(dbPath);
seedDatabase(db, now);

const pushSender = createPushSender({
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY ?? '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY ?? '',
  vapidSubject: process.env.VAPID_SUBJECT ?? '',
  dryRun,
});

const report = await runReminderCheck({ db, pushSender, now, forceSlot, dryRunOverride: dryRun });
console.log(JSON.stringify(report, null, 2));
close();
