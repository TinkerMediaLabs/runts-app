// Dev test for car listening (specs section 87): sends made-up car ticks for a made-up user to the car-progress address.
// Timestamps are invented (no waiting), so a 6 minute listen takes a second. Run from the repo root:
//   npx tsx scripts/carTickTest.ts            (dev sandbox "mylaptop")
// The pass secret is read from the sandbox secret store and is never printed. Test rows are written for user "car-test-ann".
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { signPass } from '../amplify/functions/car-progress/pass';

const IDENTIFIER = process.env.SANDBOX_ID ?? 'mylaptop';
const USER = 'car-test-ann';
const STORY_1 = 'a46599ae-1976-4d7e-8322-1617c2cf0e58';
const STORY_2 = 'a7b41308-4274-4fa8-813b-33acb6513de9';

function secret(): string {
  if (process.env.CAR_PASS_SECRET) return process.env.CAR_PASS_SECRET;
  const out = execSync(`npx ampx sandbox secret get CAR_PASS_SECRET --identifier ${IDENTIFIER}`, { encoding: 'utf8' });
  const m = /value:\s*(\S+)/i.exec(out);
  if (!m) throw new Error('Could not read the secret from the sandbox (unexpected output format).');
  return m[1];
}

async function main() {
  const url: string = JSON.parse(readFileSync('amplify_outputs.dev.json', 'utf8')).custom.carProgressUrl;
  const key = secret();
  console.log(`secret read (${key.length} characters, not shown)`);
  const { pass } = signPass({ userId: USER, owner: `${USER}::tester` }, key, Date.now());
  const base = Date.now() - 3 * 3600_000;
  const post = async (storyId: string, tSec: number, pos: number) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pass}` },
      body: JSON.stringify({ mediaId: `continue:${storyId}`, position: pos, duration: 3600, timestamp: base + tSec * 1000 }),
    });
    if (res.status !== 204) throw new Error(`tick at ${tSec}s: HTTP ${res.status}`);
  };

  // Story 1: steady listening, a tick every 15 s for 6 minutes (first tick credits nothing): expect 360 s.
  for (let t = 0; t <= 360; t += 15) await post(STORY_1, t, 100 + t);
  console.log('story 1: 25 ticks sent (expect 360 s)');

  // Story 2: one minute, a 20 minute pause, then 15 s and a short last tick of 5 s: expect 60 + 15 + 5 = 80 s, one sitting.
  for (let t = 0; t <= 60; t += 15) await post(STORY_2, t, 100 + t);
  await post(STORY_2, 60 + 1200 + 15, 175);
  await post(STORY_2, 60 + 1200 + 20, 180);
  console.log('story 2: 7 ticks sent (expect 80 s)');
}
main().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
