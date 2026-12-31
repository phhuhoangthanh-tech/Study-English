/**
 * Isolated End-to-End Smoke & Acceptance Runner (`npm run verify:e2e`).
 * Uses a temporary SQLite database in os.tmpdir() — NEVER touches ./data/echostep.sqlite!
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'echostep-e2e-'));
const tmpDb = path.join(tmpDir, 'e2e.sqlite');
const port = 3189;
const baseUrl = `http://127.0.0.1:${port}`;

const serverEntry = path.resolve(process.cwd(), 'dist-server/server/index.js');
if (!fs.existsSync(serverEntry)) {
  console.error('[verify:e2e] Missing dist-server/server/index.js. Run `npm run build` first.');
  process.exit(1);
}

const child = spawn(process.execPath, [serverEntry], {
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    DB_PATH: tmpDb,
    REMINDER_DRY_RUN: 'true',
    REMINDER_POLL_SECONDS: '0',
    INTERNAL_REMINDER_TOKEN: 'e2e-test-secret-token-987654',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let cookieHeader = '';

async function waitForHealth(retries = 25) {
  for (let i = 0; i < retries; i += 1) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server failed to become healthy within timeout.');
}

async function api(pathname, init = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...(init.headers ?? {}),
    },
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) {
    cookieHeader = setCookie.split(';')[0];
  }
  const data = await res.json();
  return { status: res.status, data };
}

try {
  await waitForHealth();

  // 1. Static HTML check
  const htmlRes = await fetch(`${baseUrl}/`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.ok(html.includes('<div id="root"></div>'), 'Root mount missing in HTML');

  // 2. Legacy V1/V2 84-day regression check
  const dash = await api('/api/dashboard');
  assert.equal(dash.status, 200);
  assert.equal(dash.data.lessons.length, 14, 'Expected 14 V1/V2 lessons');
  assert.equal(dash.data.schedule.length, 84, 'Expected 84-day V1/V2 schedule');

  // 3. V3 Overview, 44 IPA & Sealed Form B check
  const ov = await api('/api/v3/overview');
  assert.equal(ov.status, 200);
  assert.equal(ov.data.authoredCount, 28);
  assert.equal(ov.data.totalManifestSlots, 180);
  assert.equal(ov.data.ipaCount, 44);

  const sealedB = await api('/api/v3/diagnostic/b');
  assert.equal(sealedB.status, 403, 'Form B must remain sealed until D179');

  // 4. Verify every day D001..D028 opens via API with zero answer leakage, and D029 stays locked (404)
  for (let n = 1; n <= 28; n += 1) {
    const dayId = `D${String(n).padStart(3, '0')}`;
    const res = await api(`/api/v3/days/${dayId}`);
    assert.equal(res.status, 200, `Failed opening ${dayId}`);
    assert.equal(res.data.day.id, dayId);
    assert.equal(res.data.day.recognitionItems[0].correctChoiceId, undefined);
    assert.equal(res.data.day.transfer.correctChoiceId, undefined);
  }
  const locked29 = await api('/api/v3/days/D029');
  assert.equal(locked29.status, 404, 'D029 must remain locked in Wave 02');

  console.log(
    JSON.stringify({
      ok: true,
      isolatedDb: tmpDb,
      v1Lessons: 14,
      v1ScheduleDays: 84,
      v3AuthoredDaysVerified: 'D001-D028 (28/180)',
      lockedDayCheck: 'D029 -> 404',
      ipaVerified: 44,
      formBSealedStatus: 403,
    })
  );
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 250));
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
}
