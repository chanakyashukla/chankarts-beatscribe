/**
 * connect-live-backend.mjs — connect BeatScribe to an already-provisioned backend.
 *
 * Provision the backend through the repository Blueprint first. This script
 * deliberately does NOT create Render services through the generic service API,
 * because that path can omit the required compute plan and persistent disk.
 *
 * It:
 *   1. waits for /api/health to return successfully
 *   2. runs the full remote acceptance journey (Demucs + approval gate + ADTOF + edit + PDF)
 *   3. builds the frontend with VITE_API_BASE_URL pointed at the verified service
 *   4. publishes to chankarts-site/beatscribe/ and pushes (Cloudflare Pages deploys)
 *   5. verifies the live page loads a JS bundle containing the configured API origin
 *
 * Usage:
 *   node scripts/connect-live-backend.mjs
 *   node scripts/connect-live-backend.mjs https://your-service.onrender.com
 *
 * Required before running:
 *   - Render Blueprint applied using render.yaml
 *   - Backend build complete and /api/health healthy
 *   - Local .venv with backend test dependencies
 *   - Sibling chankarts-site checkout configured with Git push access
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const siteDir = resolve(process.env.CHANKARTS_SITE_DIR ?? join(repoRoot, '..', 'chankarts-site'));
const target = (process.argv[2] || 'https://beatscribe-api.onrender.com').replace(/\/+$/, '');

function run(cmd, args, cwd = repoRoot, env = {}) {
  console.log(`\n▸ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getHealth(url) {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(10000) });
    const body = await res.text();
    return { ok: res.ok, status: res.status, body: body.slice(0, 300) };
  } catch (err) {
    return { ok: false, status: 0, body: String(err).slice(0, 300) };
  }
}

if (!existsSync(join(siteDir, ".git"))) {
  console.error(`✖ ChankArts site Git checkout not found at ${siteDir}. Set CHANKARTS_SITE_DIR to its path.`);
  process.exit(1);
}

// ---- 1. wait for health -----------------------------------------------------
console.log(`▸ Waiting for ${target}/api/health`);
let ready = false;
for (let i = 0; i < 60; i++) {
  const h = await getHealth(target);
  if (h.ok) {
    console.log(`  ✔ backend healthy: ${h.body}`);
    ready = true;
    break;
  }
  console.log(`  [${i + 1}/60] status=${h.status} ${h.body}`);
  if (i < 59) await sleep(15000);
}
if (!ready) {
  console.error(`✖ Backend not healthy at ${target}; no frontend changes were published.`);
  process.exit(1);
}

// ---- 2. acceptance journey against the live backend -------------------------
console.log('\n▸ Running the acceptance journey against the deployed backend');
const python = join(repoRoot, '.venv', 'bin', 'python');
if (!existsSync(python)) {
  console.error('✖ .venv/bin/python not found — refusing to publish without remote acceptance verification.');
  process.exit(1);
}
run(python, ['backend/scripts/acceptance_run.py'], repoRoot, {
  BEATSCRIBE_API_BASE: target,
  ...(process.env.BEATSCRIBE_API_KEY ? { BEATSCRIBE_API_KEY: process.env.BEATSCRIBE_API_KEY } : {}),
});

// ---- 3. build frontend pointed at verified backend --------------------------
console.log('\n▸ Building frontend with the verified VITE_API_BASE_URL');
run('npm', ['run', 'build'], join(repoRoot, 'frontend'), { VITE_API_BASE_URL: `${target}/api` });

// ---- 4. publish + deploy ----------------------------------------------------
console.log('\n▸ Publishing to chankarts-site');
run('node', ['scripts/publish-to-chankarts-site.mjs', '--skip-backend-tests'], repoRoot, {
  VITE_API_BASE_URL: `${target}/api`,
});
run('git', ['add', 'beatscribe'], siteDir);
run('git', ['commit', '-m', 'Connect BeatScribe frontend to verified processing backend'], siteDir);
run('git', ['push'], siteDir);

// ---- 5. verify live frontend points to the backend --------------------------
console.log('\n▸ Verifying live BeatScribe frontend');
await sleep(30000);
const liveUrl = 'https://chankarts.com/beatscribe/';
const page = await fetch(liveUrl, { signal: AbortSignal.timeout(15000) });
if (!page.ok) {
  throw new Error(`Live BeatScribe page returned HTTP ${page.status}`);
}
const html = await page.text();
const jsPath = html.match(/<script[^>]+src=["\']([^"\']+\.js)["\']/i)?.[1];
if (!jsPath) {
  throw new Error('Could not locate the production JavaScript bundle in the live HTML.');
}
const jsUrl = new URL(jsPath, liveUrl).toString();
const jsResponse = await fetch(jsUrl, { signal: AbortSignal.timeout(15000) });
if (!jsResponse.ok) {
  throw new Error(`Production JavaScript bundle returned HTTP ${jsResponse.status}`);
}
const js = await jsResponse.text();
const apiHost = new URL(target).host;
if (!js.includes(apiHost)) {
  throw new Error(`Live JavaScript bundle does not contain configured backend host ${apiHost}.`);
}
const finalHealth = await getHealth(target);
if (!finalHealth.ok) {
  throw new Error(`Backend health check failed after frontend publication: ${finalHealth.body}`);
}
console.log(`✔ Live frontend bundle points to ${target}/api`);
console.log(`✔ Backend health: ${finalHealth.body}`);
console.log(`✔ Live URL: ${liveUrl}`);
console.log("Note: perform a browser UI check after Cloudflare finishes propagating the new bundle.");
