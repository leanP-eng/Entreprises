const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

function company(siren, name, overrides = {}) {
  return {
    siren,
    name,
    naf: '43.32A',
    local_commune: 'TOULOUSE',
    local_postal: '31000',
    local_department: '31',
    local_address: '1 RUE DE TEST 31000 TOULOUSE',
    siret: `${siren}00001`,
    headquarters: {
      siret: `${siren}00002`,
      commune: 'TOULOUSE',
      postal: '31000',
      department: '31',
      address: '2 RUE DU SIEGE 31000 TOULOUSE',
    },
    procedure: { status: 'NONE', procedure: '', prospectable: true },
    prospectable: true,
    enrichment: { status: 'Non recherché' },
    ...overrides,
  };
}

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nix3s-twenty-'));
  const baseCompanies = [
    company('111111111', 'ALPHA'),
    company('222222222', 'BETA'),
    company('333333333', 'GAMMA'),
    company('444444444', 'DELTA'),
    company('555555555', 'BLOCKED', {
      procedure: { status: 'ONGOING', procedure: 'Liquidation judiciaire', prospectable: false },
      prospectable: false,
    }),
    company('666666666', 'UNSELECTED'),
  ];
  fs.writeFileSync(path.join(tmp, 'companies.json'), JSON.stringify(baseCompanies, null, 2));

  const port = await freePort();
  const mockPort = await freePort();
  const created = [];
  const patches = [];
  const mock = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && url.pathname === '/rest/companies') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ data: { companies: [
        { id: 'existing-delta', name: 'DELTA', sirenVotria: '444444444' },
      ], pageInfo: { hasNextPage: false } } }));
      return;
    }
    if (request.method === 'POST' && url.pathname === '/rest/companies') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      created.push(body);
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ data: { createCompany: { id: `new-${body.sirenVotria}` } } }));
      return;
    }
    if (request.method === 'PATCH') {
      patches.push(url.pathname);
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end('{}');
      return;
    }
    response.writeHead(404, { 'Content-Type': 'application/json' });
    response.end('{}');
  });
  await new Promise(resolve => mock.listen(mockPort, '127.0.0.1', resolve));

  const child = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(port),
      NIX_DATA_DIR: tmp,
      TWENTY_API_BASE: `http://127.0.0.1:${mockPort}`,
      TWENTY_API_KEY: 'test-key-not-a-real-secret',
      TWENTY_VERIFY_OPTIONS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  async function call(endpoint, method = 'GET', body) {
    const response = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  try {
    for (let i = 0; i < 60; i++) {
      try { await fetch(`http://127.0.0.1:${port}/`); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 50)); }
    }

    let result = await call('/api/twenty/transfer', 'POST', { sirens: [] });
    assert.equal(result.status, 400);
    assert.equal(created.length, 0);

    result = await call('/api/twenty/transfer', 'POST', { sirens: ['111111111'] });
    assert.equal(result.status, 200);
    assert.equal(result.body.counts.created, 1);
    assert.equal(created[0].sirenVotria, '111111111');
    assert.equal(created[0].statutCommercial, 'A_CONTACTER');
    assert.equal(created[0].name, 'ALPHA');

    result = await call('/api/twenty/transfer', 'POST', { sirens: ['222222222', '333333333'] });
    assert.equal(result.status, 200);
    assert.equal(result.body.counts.created, 2);
    assert.deepEqual(created.slice(1).map(item => item.sirenVotria).sort(), ['222222222', '333333333']);

    result = await call('/api/twenty/transfer', 'POST', { sirens: ['444444444'] });
    assert.equal(result.status, 200);
    assert.equal(result.body.counts.already_present, 1);
    assert.equal(created.length, 3);
    assert.equal(patches.length, 0);

    result = await call('/api/twenty/transfer', 'POST', { sirens: ['555555555'] });
    assert.equal(result.status, 200);
    assert.equal(result.body.counts.blocked, 1);
    assert.equal(created.length, 3);

    assert.equal(created.some(item => item.sirenVotria === '666666666'), false);
    const list = await call('/api/companies');
    const persisted = list.body.companies;
    assert.equal(persisted.find(item => item.siren === '111111111').twenty.id, 'new-111111111');
    assert.equal(persisted.find(item => item.siren === '555555555').twenty, undefined);
    assert.equal(fs.existsSync(path.join(tmp, 'twenty-settings.json')), false);
    console.log('OK: sélection 1/3, aucun transfert sans sélection, doublon, blocage, non sélectionnée, aucune mise à jour Twenty.');
  } finally {
    child.kill();
    await new Promise(resolve => mock.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
