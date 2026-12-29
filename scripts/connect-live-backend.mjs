/**
 * connect-live-backend.mjs — point https://chankarts.com/beatscribe/ at a live backend.
 *
 * Run this once the Render service exists. It:
 *   1. waits for the backend health check to pass
 *   2. runs the full acceptance journey against it (real Demucs + ADTOF + gate + PDF)
 *   3. builds the frontend with VITE_API_BASE_URL pointed at it
 *   4. publishes to chankarts-site/beatscribe/ and pushes (Cloudflare Pages deploys)
 *   5. verifies the live site no longer reports "Backend not running"
 *
 * Usage:
 *   node scripts/connect-live-backend.mjs                       # auto-detect Render URL
 *   node scripts/connect-live-backend.mjs https://my-backend.com # explicit URL
 *   RENDER_API_KEY=rnd_... node scripts/connect-live-backend.mjs  # also create the service
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const siteDir = resolve(process.env.CHANKARTS_SITE_DIR ?? join(repoRoot, '..', 'chankarts-site'));

const guess = 'https://beatscribe-api.onrender.com';
const backend = (process.argv[2] || guess).replace(/\/+$/, '');
const apiKey = (process.env.RENDER_API_KEY || '').trim();

function run(cmd, args, cwd = repoRoot, env = {}) {
  console.log(`\n▸ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function health(url) {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(10000) });
    const body = await res.text();
    return { ok: res.ok, status: res.status, body: body.slice(0, 120) };
  } catch (err) {
    return { ok: false, status: 0, body: String(err).slice(0, 120) };
  }
}

// ---- 0. optional: create the Render service via API -------------------------
if (apiKey) {
  console.log('▸ Render API key present — creating the web service…');
  const create = await fetch('https://api.render.com/v1/services', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'web_service',
      name: 'beatscribe-api',
      repo: 'https://github.com/chanakyashukla/chankarts-beatscribe',
      branch: 'main',
      rootDir: '.',
      autoDeploy: true,
      buildCommand: 'pip install -r requirements.txt',
      startCommand: 'uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port $PORT',
      healthCheckPath: '/api/health',
      envVars: [
        { key: 'PYTHON_VERSION', value: '3.12.0' },
        { key: 'PYTHONUNBUFFERED', value: '1' },
        { key: 'CHANKARTS_STORAGE_DIR', value: '/opt/render/project/storage' },
        { key: 'TORCH_HOME', value: '/opt/render/project/storage/.cache/torch' },
        { key: 'HF_HOME', value: '/opt/render/project/storage/.cache/huggingface' },
        { key: 'CHANKARTS_SEPARATION_DEVICE', value: 'cpu' },
        { key: 'CHANKARTS_TRANSCRIPTION_DEVICE', value: 'cpu' },
      ],
    }),
  });
  const created = await create.json();
  if (!create.ok) {
    console.error('\n✖ Render service creation failed:', JSON.stringify(created));
    console.error('  You can still create it in the dashboard: New → Blueprint → this repo.');
    process.exit(1);
  }
  const svc = created.service || created;
  const url = svc.serviceDetails?.url ? `https://${svc.serviceDetails.url}` : backend;
  console.log(`  created: ${url}`);
  process.env.DETECTED_URL = url;
}

const target = process.env.DETECTED_URL || backend;

// ---- 1. wait for health -----------------------------------------------------
console.log(`\n▸ Waiting for ${target}/api/health (first build takes several minutes)`);
let ready = false;
for (let i = 0; i < 60; i++) {
  const h = await health(target);
  if (h.ok) {
    console.log(`  ✔ backend healthy: ${h.body}`);
    ready = true;
    break;
  }
  console.log(`  [${i + 1}/60] status=${h.status} ${h.body}`);
  await sleep(15000);
}
if (!ready) {
  console.error(`\n✖ Backend not healthy after 15 minutes at ${target}.`);
  process.exit(1);
}

// ---- 2. acceptance journey against the live backend -------------------------
console.log('\n▸ Running the acceptance journey against the deployed backend');
const python = join(repoRoot, '.venv', 'bin', 'python');
if (!existsSync(python)) {
  console.error('✖ .venv/bin/python not found — cannot verify against the live backend.');
  process.exit(1);
}
run(python, ['backend/scripts/acceptance_run.py'], repoRoot, { BEATSCRIBE_API_BASE: target });

// ---- 3. build the frontend pointed at the backend ---------------------------
console.log('\n▸ Building the frontend with VITE_API_BASE_URL set');
run('npm', ['run', 'build'], join(repoRoot, 'frontend'), { VITE_API_BASE_URL: `${target}/api` });

// ---- 4. publish + deploy ----------------------------------------------------
console.log('\n▸ Publishing to chankarts-site');
run('node', ['scripts/publish-to-chankarts-site.mjs', '--skip-backend-tests'], repoRoot, {
  VITE_API_BASE_URL: `${target}/api`,
});

run('git', ['add', 'beatscribe'], siteDir);
run('git', ['commit', '-m', 'Point BeatScribe at the live processing backend'], siteDir);
run('git', ['push'], siteDir);

// ---- 5. verify the live site ------------------------------------------------
console.log('\n▸ Verifying https://chankarts.com/beatscribe/');
await sleep(60000);
const html = await (await fetch('https://chankarts.com/beatscribe/')).text();
const banner = html.includes('processing backend not connected');
console.log(banner ? '  ✖ still showing the "no backend" notice' : '  ✔ "no backend" notice gone');
console.log(`\n✔ Done. Backend: ${target}`);
