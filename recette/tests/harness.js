'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const APP_DIR = process.env.VOTRIA_APP_DIR
  ? path.resolve(ROOT, process.env.VOTRIA_APP_DIR)
  : path.resolve(ROOT, '..');
const DATA_DIR = path.join(ROOT, 'runtime', 'data');
const ARTIFACTS = path.join(ROOT, 'artifacts');
const PORTS = { app: 3100, twenty: 3202, apify: 3201, bodacc: 3203 };
const PLAYWRIGHT_MODULE = process.env.PLAYWRIGHT_MODULE || 'playwright';

function assertIsolated() {
  assert.ok(path.resolve(DATA_DIR).startsWith(path.resolve(ROOT) + path.sep),
    'Le repertoire de donnees doit rester dans la recette isolee.');
  assert.ok(!path.resolve(DATA_DIR).toLowerCase().includes('\\entreprises\\data'),
    'Acces aux donnees de production interdit.');
  assert.notEqual(PORTS.app, 3000, 'Le port de production est interdit.');
}

function prepareData(companies = []) {
  fs.rmSync(path.join(ROOT, 'runtime'), { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, 'companies.json'), JSON.stringify(companies, null, 2), 'utf8');
}

function startProcess(name, command, args, options) {
  const logPath = path.join(ARTIFACTS, `${name}.log`);
  const out = fs.createWriteStream(logPath, { flags: 'a' });
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(out);
  child.stderr.pipe(out);
  child.on('exit', code => {
    if (code !== 0 && code !== null) out.write(`\nEXIT ${code}\n`);
  });
  return { child, logPath };
}

function waitForOutput(child, marker, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error(`Delai depasse en attendant ${marker}`)), timeoutMs);
    const onData = chunk => {
      buffer += chunk.toString();
      if (buffer.includes(marker)) {
        clearTimeout(timer);
        child.stdout.off('data', onData);
        resolve(buffer);
      }
    };
    child.stdout.on('data', onData);
    child.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`Processus termine (${code}) avant ${marker}`));
    });
  });
}

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw lastError || new Error(`HTTP indisponible: ${url}`);
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise(resolve => {
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 3000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    try { child.kill(); } catch { clearTimeout(timer); resolve(); }
  });
}

async function startEnvironment(options = {}) {
  assertIsolated();
  prepareData(options.companies || []);
  const mocks = startProcess('mocks', process.execPath, [path.join(ROOT, 'mocks', 'mocks.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      MOCK_TWENTY_PORT: String(PORTS.twenty),
      MOCK_APIFY_PORT: String(PORTS.apify),
      MOCK_BODACC_PORT: String(PORTS.bodacc),
    },
  });
  await waitForOutput(mocks.child, 'MOCKS_READY', 10000);
  const app = startProcess('app', process.execPath, [path.join(APP_DIR, 'server.js')], {
    cwd: APP_DIR,
    env: {
      ...process.env,
      PORT: String(PORTS.app),
      NIX_DATA_DIR: DATA_DIR,
      APIFY_API_BASE: `http://127.0.0.1:${PORTS.apify}`,
      BODACC_API_BASE: `http://127.0.0.1:${PORTS.bodacc}`,
      BODACC_TIMEOUT_MS: '3000',
      TWENTY_API_BASE: options.twentyBase || `http://127.0.0.1:${PORTS.twenty}`,
      TWENTY_VERIFY_OPTIONS: '1',
      APIFY_TOKEN: 'test-apify-token-000',
      TWENTY_API_KEY: options.twentyToken === undefined
        ? 'test-twenty-key-000000000000000000'
        : options.twentyToken,
    },
  });
  try {
    await waitForHttp(`http://127.0.0.1:${PORTS.app}/api/config`);
  } catch (error) {
    await stopChild(app.child);
    await stopChild(mocks.child);
    throw error;
  }
  return { mocks: mocks.child, app: app.child };
}

async function api(pathname, method = 'GET', body) {
  const response = await fetch(`http://127.0.0.1:${PORTS.app}${pathname}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: response.status, body: data };
}

async function mockState(name) {
  const response = await fetch(`http://127.0.0.1:${PORTS[name]}/__state`);
  return response.json();
}

async function resetAll() {
  await api('/api/companies', 'DELETE', { all: true });
  for (const name of ['twenty', 'apify', 'bodacc']) {
    await fetch(`http://127.0.0.1:${PORTS[name]}/__reset`, { method: 'POST' });
  }
}

async function setTwentyFail(on) {
  await fetch(`http://127.0.0.1:${PORTS.twenty}/__fail?on=${on ? '1' : '0'}`, { method: 'POST' });
}

async function blockBodacc(siren) {
  await fetch(`http://127.0.0.1:${PORTS.bodacc}/__block?siren=${encodeURIComponent(siren)}`, { method: 'POST' });
}

async function loadPlaywright() {
  const module = await import(require('node:url').pathToFileURL(
    require.resolve(PLAYWRIGHT_MODULE, { paths: [ROOT] }),
  ).href);
  return module.chromium || module.default.chromium;
}

async function newPage(browser) {
  const context = await browser.newContext({
    locale: 'fr-FR',
    acceptDownloads: true,
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  return { context, page };
}

function baseUrl() {
  return `http://127.0.0.1:${PORTS.app}/`;
}

module.exports = {
  ARTIFACTS,
  DATA_DIR,
  PORTS,
  ROOT,
  api,
  baseUrl,
  blockBodacc,
  loadPlaywright,
  mockState,
  newPage,
  resetAll,
  setTwentyFail,
  startEnvironment,
  stopChild,
};
