/**
 * publish-to-chankarts-site.mjs — repeatable BeatScribe → ChankArts website release.
 *
 * Source of truth : this repository (chanakyashukla/chankarts-beatscribe)
 * Publication     : chanakyashukla/chankarts-site → /beatscribe/ (served at
 *                   https://chankarts.com/beatscribe/ by the site's Cloudflare Pages)
 *
 * Usage:
 *   node scripts/publish-to-chankarts-site.mjs
 *   node scripts/publish-to-chankarts-site.mjs --skip-backend-tests
 *   CHANKARTS_SITE_DIR=/path/to/chankarts-site node scripts/publish-to-chankarts-site.mjs
 *
 * This script:
 *   1. runs frontend type checks
 *   2. runs the frontend test suite when one is defined (reports it explicitly when it is not)
 *   3. runs the backend unit tests when a Python environment is available
 *   4. runs the production frontend build
 *   5. validates the build output (index, assets, metadata, manifest)
 *   6. copies the static build into the website repository's `beatscribe/` folder
 *   7. excludes development fixtures, previews, reports, source maps and local-only assets
 *   8. validates canonical / Open Graph metadata
 *   9. validates asset paths resolve under /beatscribe/
 *  10. checks the required "Back to ChankArts" links
 *  11. verifies the build never references a localhost API endpoint
 *  12. fails loudly whenever any required check fails
 *
 * It never touches anything in the website repository except the `beatscribe/` directory, and
 * never modifies the Python backend or removes files from the source repository.
 * Commit and push the website repository to deploy.
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const appDir = join(repoRoot, 'frontend');

const skipBackendTests = process.argv.includes('--skip-backend-tests');
const skipFrontendTests = process.argv.includes('--skip-frontend-tests');

const siteDir = resolve(process.env.CHANKARTS_SITE_DIR ?? join(repoRoot, '..', 'chankarts-site'));
const publishDir = join(siteDir, 'beatscribe');

const CANONICAL = 'https://chankarts.com/beatscribe/';

/**
 * Development-only / local-only content that must never reach the production directory:
 * previews, QA reports, test output, source maps, model weights and virtual environments.
 */
const EXCLUDED_PATTERNS = [
  /\.map$/i,
  /(^|\/)qa-output(\/|$)/i,
  /(^|\/)mobile-preview/i,
  /qa-report/i,
  /\.pyc$/i,
  /(^|\/)\.venv(\/|$)/i,
  /(^|\/)node_modules(\/|$)/i,
  /\.pth$/i,
  /\.safetensors$/i,
];

function run(command, label, cwd = appDir) {
  // Array form: `execFileSync` never re-parses the command through a shell, so paths
  // containing spaces (for example ".../Default Project/...") cannot break the invocation.
  const display = command.join(' ');
  console.log(`\n▸ ${label}\n  $ ${display}`);
  execFileSync(command[0], command.slice(1), { cwd, stdio: 'inherit' });
}

function fail(message) {
  console.error(`\n✖ VALIDATION FAILED: ${message}`);
  process.exit(1);
}

function listFiles(dir, prefix = '') {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory()
      ? listFiles(full, `${prefix}${entry}/`)
      : [`${prefix}${entry}`];
  });
}

function hasScript(name) {
  try {
    const pkg = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'));
    return Boolean(pkg.scripts && pkg.scripts[name]);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- 1. verify inputs
if (!existsSync(appDir)) fail(`Frontend directory not found at ${appDir}.`);
if (!existsSync(join(siteDir, 'index.html'))) {
  fail(
    `Website repository not found at ${siteDir}. Clone it first:\n` +
      '  gh repo clone chanakyashukla/chankarts-site',
  );
}

// ---------------------------------------------------------------- 2. frontend checks
run(['npm', 'run', 'typecheck'], 'TypeScript check');

if (hasScript('test') && !skipFrontendTests) {
  run(['npm', 'test'], 'Frontend test suite');
} else if (!skipFrontendTests) {
  // Not a silent skip: the absence of a suite is reported loudly.
  console.log('\n▸ Frontend test suite\n  ⚠ NOTICE: no `test` script is defined in frontend/package.json.');
  console.log('    No frontend tests were run. Add a test script to make this a required check.');
}

// ---------------------------------------------------------------- 3. backend tests
const venvPython = join(repoRoot, '.venv', 'bin', 'python');
const backendDir = join(repoRoot, 'backend');
if (skipBackendTests) {
  console.log('\n▸ Backend tests\n  ⚠ SKIPPED on request (--skip-backend-tests).');
} else if (existsSync(venvPython) && existsSync(backendDir)) {
  run([venvPython, '-m', 'pytest', '-q'], 'Backend unit + workflow tests', backendDir);
} else {
  fail(
    'Backend test environment not found (expected .venv/bin/python). ' +
      'Create it with `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`, ' +
      'or pass --skip-backend-tests to publish without running them.',
  );
}

// ---------------------------------------------------------------- 4. production build
run(['npm', 'run', 'build'], 'Production frontend build (no backend configured — honest preview)');

const distDir = join(appDir, 'dist');
if (!existsSync(join(distDir, 'index.html'))) fail('Build produced no dist/index.html.');

// ---------------------------------------------------------------- 5. publish
console.log(`\n▸ Publishing dist/ → ${publishDir}`);
rmSync(publishDir, { recursive: true, force: true });
mkdirSync(publishDir, { recursive: true });
cpSync(distDir, publishDir, { recursive: true });

const allFiles = listFiles(publishDir);
for (const file of allFiles) {
  if (EXCLUDED_PATTERNS.some((pattern) => pattern.test(file))) {
    rmSync(join(publishDir, file), { force: true });
  }
}

// ---------------------------------------------------------------- 6. validate output
console.log('\n▸ Validating published output');
const files = listFiles(publishDir);

const required = ['index.html', 'favicon.svg', 'manifest.webmanifest'];
for (const file of required) {
  if (!files.includes(file)) fail(`missing required file: ${file}`);
}
if (!files.some((f) => /^assets\/.*\.js$/.test(f))) fail('no JavaScript bundle in assets/.');
if (!files.some((f) => /^assets\/.*\.css$/.test(f))) fail('no stylesheet in assets/.');
for (const file of files) {
  if (EXCLUDED_PATTERNS.some((pattern) => pattern.test(file))) {
    fail(`development-only file leaked into production: ${file}`);
  }
}

const html = readFileSync(join(publishDir, 'index.html'), 'utf8');

// 8. canonical + social metadata
if (!html.includes(`<link rel="canonical" href="${CANONICAL}"`)) {
  fail(`index.html is missing the canonical URL ${CANONICAL}`);
}
if (!html.includes('property="og:url" content="https://chankarts.com/beatscribe/"')) {
  fail('index.html is missing the Open Graph url metadata.');
}
if (!html.includes('property="og:title"')) fail('index.html is missing Open Graph title metadata.');
if (!html.includes('name="twitter:card"')) fail('index.html is missing Twitter card metadata.');
if (!/<title>BeatScribe/.test(html)) {
  fail('index.html title must begin with "BeatScribe".');
}

// 9. asset paths must stay relative so they resolve under /beatscribe/
if (/(?:src|href)="\/(?!\/)/.test(html)) {
  fail('index.html contains root-absolute asset paths — they must stay relative for /beatscribe/.');
}
const referenced = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
for (const ref of referenced) {
  if (/^https?:\/\//.test(ref) || ref.startsWith('data:')) continue;
  const clean = ref.replace(/^\.\//, '').split('?')[0].split('#')[0];
  if (clean && !files.includes(clean)) {
    fail(`index.html references "${ref}" which is not present in the published output.`);
  }
}

// 10. required back-to-ChankArts link
const bundle = files
  .filter((f) => /^assets\/.*\.js$/.test(f))
  .map((f) => readFileSync(join(publishDir, f), 'utf8'))
  .join('\n');
if (!bundle.includes('https://chankarts.com/')) {
  fail('the application bundle contains no "Back to ChankArts" link to https://chankarts.com/.');
}
if (!/Back to ChankArts/.test(bundle)) {
  fail('the application bundle is missing the visible "Back to ChankArts" control.');
}

// 11. never ship a localhost API endpoint
for (const [name, text] of [['index.html', html], ['bundle', bundle]]) {
  if (/localhost:8000|127\.0\.0\.1:8000/.test(text)) {
    fail(`${name} references a localhost API endpoint — production must not ship development URLs.`);
  }
}

// manifest sanity
const manifest = readFileSync(join(publishDir, 'manifest.webmanifest'), 'utf8');
if (!manifest.includes('"start_url": "./"')) {
  fail('manifest.webmanifest start_url must remain relative ("./").');
}

const totalSize = files.reduce((sum, f) => sum + statSync(join(publishDir, f)).size, 0);

// Deployment marker for auditing what was published when.
writeFileSync(
  join(publishDir, 'deploy-info.json'),
  `${JSON.stringify(
    {
      product: 'BeatScribe — Drum Transcription & Notation',
      publishedAt: new Date().toISOString(),
      sourceRepository: 'https://github.com/chanakyashukla/chankarts-beatscribe',
      productionUrl: CANONICAL,
      fileCount: files.length + 1,
      totalSizeBytes: totalSize,
      backendDeployed: false,
      note: 'Static frontend only. Audio separation and transcription require the BeatScribe Python backend.',
    },
    null,
    2,
  )}\n`,
);

console.log(`  files: ${files.length + 1}  (${(totalSize / 1024).toFixed(1)} KB)`);
for (const file of [...files, 'deploy-info.json'].sort()) console.log(`    ${file}`);

console.log(`
✔ Published BeatScribe to ${publishDir}

Next steps (deployment):
  1. cd ${siteDir}
  2. git add beatscribe && git commit -m "Update BeatScribe production build" && git push
  3. The site's Cloudflare Pages integration deploys https://chankarts.com/beatscribe/ automatically.

Note: this build is the static interface. It does not claim to process audio — the BeatScribe
Python backend is required for separation and transcription and is not deployed here.
`);
