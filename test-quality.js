const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const core = require('./nix3s-core');

function establishment(overrides = {}) {
  return {
    siret: '11111111100001',
    code_postal: '31000',
    libelle_commune: 'TOULOUSE',
    etat_administratif: 'A',
    est_siege: false,
    adresse: '1 RUE DE TEST 31000 TOULOUSE',
    ...overrides,
  };
}

function result(overrides = {}) {
  return {
    siren: '111111111',
    nom_complet: 'ENTREPRISE TEST',
    siege: establishment({ siret: '11111111100001', code_postal: '31000', est_siege: true }),
    matching_etablissements: [],
    ...overrides,
  };
}

function procedure(overrides = {}) {
  return {
    id: 'P1',
    familleavis: 'collective',
    dateparution: '2020-01-01',
    url_complete: 'https://example.test/bodacc/P1',
    jugement: JSON.stringify({
      nature: "Jugement d'ouverture d'une procédure de liquidation judiciaire",
      date: '2020-01-01',
      famille: "Jugement d'ouverture",
    }),
    ...overrides,
  };
}

function testGeography() {
  const same = result();
  assert.equal(core.filterResultsByGeography([same], { departement: '31' }).length, 1);

  const local = result({
    siege: establishment({
      siret: '22222222200001', code_postal: '83000', libelle_commune: 'TOULON', est_siege: true,
    }),
    matching_etablissements: [establishment({
      siret: '22222222200002', code_postal: '31150', libelle_commune: 'LESPINASSE',
    })],
  });
  const localFiltered = core.filterResultsByGeography([local], { departement: '31' });
  assert.equal(localFiltered.length, 1);
  const localDisplay = core.localDisplay(localFiltered[0]);
  assert.equal(localDisplay.siret, '22222222200002');
  assert.equal(localDisplay.commune, 'LESPINASSE');
  assert.equal(localDisplay.department, '31');
  const hq = core.headquartersDisplay(localFiltered[0]);
  assert.equal(hq.department, '83');
  assert.equal(hq.commune, 'TOULON');

  const closed = result({
    siege: establishment({
      siret: '33333333300001', code_postal: '83000', libelle_commune: 'TOULON', est_siege: true,
    }),
    matching_etablissements: [establishment({
      siret: '33333333300002', code_postal: '31150', libelle_commune: 'LESPINASSE',
      etat_administratif: 'F',
    })],
  });
  assert.equal(core.filterResultsByGeography([closed], { departement: '31' }).length, 0);

  const noLocal = result({
    siege: establishment({
      siret: '44444444400001', code_postal: '83000', libelle_commune: 'TOULON', est_siege: true,
    }),
    matching_etablissements: [],
  });
  assert.equal(core.filterResultsByGeography([noLocal], { departement: '31' }).length, 0);
}

function testProcedures() {
  const ongoing = core.classifyBodacc([
    procedure({ dateparution: '2014-02-19', jugement: JSON.stringify({
      nature: "Jugement d'ouverture d'une procédure de redressement judiciaire",
      date: '2014-02-03',
    }) }),
    procedure({ id: 'P2', dateparution: '2015-03-12', url_complete: 'https://example.test/bodacc/P2',
      jugement: JSON.stringify({
        nature: 'Jugement de conversion en liquidation judiciaire', date: '2015-03-12',
      }) }),
    procedure({ id: 'P3', dateparution: '2018-10-28', url_complete: 'https://example.test/bodacc/P3',
      jugement: JSON.stringify({
        nature: "Dépôt de l'état des créances", date: '2018-10-16',
      }) }),
  ], { checkedAt: '2026-10-29T00:00:00.000Z', queryUrl: 'https://example.test/bodacc' });
  assert.equal(ongoing.status, 'ONGOING');
  assert.equal(ongoing.procedure, 'Liquidation judiciaire');
  assert.equal(ongoing.prospectable, false);
  assert.match(ongoing.message, /Difficulté financière documentée/);
  assert.match(ongoing.sourceUrl, /P3/);
  assert.equal(ongoing.sourceDate, '2018-10-16');

  const closed = core.classifyBodacc([
    procedure({ dateparution: '2010-01-01' }),
    procedure({ id: 'P2', dateparution: '2012-01-01', jugement: JSON.stringify({
      nature: 'Jugement de clôture de la procédure de liquidation judiciaire', date: '2012-01-01',
    }) }),
  ], { checkedAt: '2026-10-29T00:00:00.000Z', queryUrl: 'https://example.test/bodacc' });
  assert.equal(closed.status, 'NONE');
  assert.equal(closed.prospectable, true);
  assert.match(closed.message, /ancienne clôturée/);

  const insufficient = core.classifyBodacc([
    procedure({ jugement: JSON.stringify({ nature: 'Dépôt de l\'état des créances', date: '2020-01-01' }) }),
  ], { checkedAt: '2026-10-29T00:00:00.000Z', queryUrl: 'https://example.test/bodacc' });
  assert.equal(insufficient.status, 'UNKNOWN');
  assert.equal(insufficient.prospectable, false);
  assert.equal(core.unknownCheck('réseau', '111111111', 'https://example.test', 'now').status, 'UNKNOWN');
}

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function testServerAdd() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nix3s-quality-'));
  fs.writeFileSync(path.join(tmp, 'companies.json'), '[]');
  const port = await freePort();
  const mockPort = await freePort();
  const mock = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const where = url.searchParams.get('where') || '';
    if (where.includes('333333333')) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'mock unavailable' }));
      return;
    }
    const records = [];
    if (where.includes('222222222')) {
      records.push(...[
        procedure({ id: 'A1', dateparution: '2014-02-19', registre: ['222222222'],
          jugement: JSON.stringify({ nature: "Jugement d'ouverture d'une procédure de liquidation judiciaire", date: '2014-02-03' }) }),
        procedure({ id: 'A2', dateparution: '2018-10-28', registre: ['222222222'],
          jugement: JSON.stringify({ nature: 'Dépôt de l\'état des créances', date: '2018-10-16' }) }),
      ]);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ total_count: records.length, results: records }));
  });
  await new Promise(resolve => mock.listen(mockPort, '127.0.0.1', resolve));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: {
      ...process.env,
      PORT: String(port),
      NIX_DATA_DIR: tmp,
      BODACC_API_BASE: `http://127.0.0.1:${mockPort}`,
      BODACC_TIMEOUT_MS: '3000',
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
    let response = await call('/api/companies', 'POST', { companies: [
      { siren: '111111111', name: 'SANS PROCÉDURE', local_commune: 'TOULOUSE',
        local_postal: '31000', local_department: '31', siret: '11111111100001' },
      { siren: '222222222', name: 'LIQUIDATION EN COURS', local_commune: 'LESPINASSE',
        local_postal: '31150', local_department: '31', siret: '22222222200002' },
    ] });
    assert.equal(response.status, 200);
    assert.equal(response.body.added, 1);
    assert.equal(response.body.blocked.length, 1);
    assert.equal(response.body.blocked[0].siren, '222222222');
    assert.match(response.body.blocked[0].procedure.message, /Difficulté financière documentée/);

    response = await call('/api/companies', 'POST', { companies: [
      { siren: '333333333', name: 'À VÉRIFIER', local_commune: 'TOULOUSE',
        local_postal: '31000', local_department: '31', siret: '33333333300001' },
    ] });
    assert.equal(response.status, 200);
    assert.equal(response.body.added, 0);
    assert.equal(response.body.unverified.length, 1);
    assert.equal(response.body.unverified[0].procedure.status, 'UNKNOWN');

    const list = await call('/api/companies');
    assert.equal(list.body.companies.length, 1);
    assert.equal(list.body.companies[0].siren, '111111111');
    assert.equal(list.body.companies[0].local_department, '31');
    assert.equal(list.body.companies[0].prospectable, true);
  } finally {
    child.kill();
    await new Promise(resolve => mock.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

(async () => {
  testGeography();
  testProcedures();
  await testServerAdd();
  console.log('OK: géographie locale, siège séparé, procédure en cours/clôturée/inconnue, ajout serveur.');
})().catch(error => { console.error(error); process.exitCode = 1; });
