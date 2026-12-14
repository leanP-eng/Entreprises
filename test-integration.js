const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawn } = require('node:child_process');

async function freePort() {
  const s = net.createServer();
  await new Promise(resolve => s.listen(0, '127.0.0.1', resolve));
  const port = s.address().port;
  await new Promise(resolve => s.close(resolve));
  return port;
}
function seedCompanies(count) {
  const statuses = [
    ...Array(5).fill('Confirmé'),
    ...Array(4).fill('À vérifier'),
    'Introuvable',
  ];
  return Array.from({ length: count }, (_, index) => ({
    siren: String(100000000 + index),
    name: `ENTREPRISE TEST ${String(index + 1).padStart(2, '0')}`,
    naf: '62.01Z',
    commune: 'TOULOUSE',
    postal: '31000',
    enrichment: {
      status: statuses[index] || 'Non recherché',
      site: '', phone: '', email: '',
      siteSource: '', phoneSource: '', emailSource: '', identitySource: '',
      verifiedAt: '', notes: '', identityCheck: '', sourceRun: '',
    },
    candidates: [],
  }));
}
async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nix3s-test-'));
  fs.writeFileSync(path.join(tmp, 'companies.json'), JSON.stringify(seedCompanies(49), null, 2));
  const port = await freePort();
  const mockPort = await freePort();
  const calls = [];
  const datasets = new Map();
  const mock = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v2/users/me') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: { id: 'test' } }));
      return;
    }
    if (req.method === 'GET' && req.url.startsWith('/v2/actor-runs/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: { status: 'SUCCEEDED' } }));
      return;
    }
    if (req.method === 'GET' && req.url.startsWith('/v2/datasets/')) {
      const id = req.url.split('/')[3];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(datasets.get(id)));
      return;
    }
    if (req.method !== 'POST' || !req.url.startsWith('/v2/actors/nFJndFXA5zjCTuudP/runs?')) {
      res.writeHead(404); res.end(); return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks).toString());
    calls.push({ url: req.url, input, auth: req.headers.authorization });
    const rows = input.queries.split('\n').reverse().map(q => ({ searchQuery: { term: q },
      organicResults: [
        { url: 'https://example.org/autre-123456789', title: 'Autre société', description: 'Sans rapport' },
        { url: 'https://example.org/mentions', title: q, description: 'Piste à contrôler' }
      ] }));
    const id = `dataset-${calls.length}`;
    datasets.set(id, rows);
    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: { id: `run-${calls.length}`, defaultDatasetId: id, status: 'READY' } }));
  });
  await new Promise(resolve => mock.listen(mockPort, '127.0.0.1', resolve));
  const child = spawn(process.execPath, ['server.js'], { cwd: __dirname,
    env: { ...process.env, PORT: String(port), NIX_DATA_DIR: tmp,
      APIFY_API_BASE: `http://127.0.0.1:${mockPort}`, APIFY_TOKEN: '' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  async function call(endpoint, method = 'GET', body) {
    const r = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
      method, headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  }
  try {
    for (let i = 0; i < 50; i++) {
      try { await fetch(`http://127.0.0.1:${port}/`); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 50)); }
    }
    assert.equal((await call('/api/companies')).status, 200);
    assert.equal((await call('/api/config')).body.apifyReady, false);
    assert.equal((await call('/api/apify-settings', 'POST', { token: 'test-token' })).status, 200);
    assert.equal((await call('/api/config')).body.apifyReady, true);
    assert.equal((await call('/api/apify-connection')).body.status, 'connected');
    let r = await call('/api/companies');
    assert.equal(r.body.companies.length, 49);
    assert.equal(new Set(r.body.companies.map(c => c.siren)).size, 49);
    const counts = Object.groupBy(r.body.companies, c => c.enrichment.status);
    assert.equal(counts['Confirmé'].length, 5);
    assert.equal(counts['À vérifier'].length, 4);
    assert.equal(counts.Introuvable.length, 1);
    const virgin = r.body.companies.find(c => c.enrichment.status === 'Non recherché');
    assert.equal((await call('/api/enrich', 'POST', { sirens: [] })).status, 400);
    assert.equal((await call('/api/enrich', 'POST', { sirens: [virgin.siren, virgin.siren] })).status, 400);
    assert.equal((await call('/api/review', 'POST', { siren: virgin.siren,
      enrichment: { status: 'Confirmé', phone: '05 00 00 00 00' } })).status, 400);
    r = await call('/api/enrich', 'POST', { sirens: [virgin.siren] });
    assert.equal(r.status, 200);
    assert.equal(calls[0].auth, 'Bearer test-token');
    assert.equal(new URL('http://x' + calls[0].url).searchParams.get('maxTotalChargeUsd'), '0.5');
    assert.equal(calls[0].input.maxPagesPerQuery, 1);
    assert.equal(calls[0].input.maximumLeadsEnrichmentRecords, 0);
    const updated = r.body.companies[0];
    assert.equal(updated.siren, virgin.siren);
    assert.equal(updated.enrichment.status, 'À vérifier');
    assert.equal(updated.enrichment.phone, '');
    assert.equal(updated.candidates.length, 1);
    assert.equal(updated.candidates[0].url, 'https://example.org/mentions');
    r = await call('/api/review', 'POST', { siren: virgin.siren,
      enrichment: { status: 'Confirmé', site: 'https://example.org/',
        siteSource: 'https://example.org/mentions', identitySource: 'https://example.org/mentions',
        identityCheck: 'SIREN, nom et commune vérifiés' } });
    assert.equal(r.status, 200);
    const four = (await call('/api/companies')).body.companies.slice(0, 4).map(c => c.siren);
    r = await call('/api/enrich', 'POST', { sirens: four });
    assert.equal(r.status, 200);
    assert.equal(calls[1].input.queries.split('\n').length, 4);
    assert.equal(new URL('http://x' + calls[1].url).searchParams.get('maxTotalChargeUsd'), '0.5');
    const ten = (await call('/api/companies')).body.companies.slice(0, 10).map(c => c.siren);
    r = await call('/api/enrich', 'POST', { sirens: ten });
    assert.equal(r.status, 200);
    assert.equal(calls[2].input.queries.split('\n').length, 10);
    assert.equal(new URL('http://x' + calls[2].url).searchParams.get('maxTotalChargeUsd'), '0.5');
    for (const c of r.body.companies) assert.ok(c.candidates[0].title.includes(c.siren));
    assert.equal((await call('/api/companies')).body.companies.find(c => c.siren === virgin.siren).enrichment.status, 'Confirmé');
    assert.equal(fs.existsSync(path.join(tmp, 'companies.json')), true);
    console.log('OK: 49 sociétés, recette 5/4/1, configuration locale Apify, sélections 1/4/10, plafond, liaison SIREN, persistance.');
  } finally {
    child.kill(); await new Promise(resolve => mock.close(resolve));
    if (path.resolve(tmp).startsWith(path.resolve(os.tmpdir()) + path.sep))
      fs.rmSync(tmp, { recursive: true, force: true });
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
