'use strict';

const http = require('node:http');

const ports = {
  twenty: Number(process.env.MOCK_TWENTY_PORT || 3202),
  apify: Number(process.env.MOCK_APIFY_PORT || 3201),
  bodacc: Number(process.env.MOCK_BODACC_PORT || 3203),
};

const FIELD_NAMES = new Set([
  'id', 'name', 'sirenVotria', 'codeNafVotria', 'communeVotria', 'codePostalVotria',
  'departementVotria', 'siretVotria', 'adresseEtablissementVotria', 'adresseSiegeVotria',
  'statutCommercial', 'statutVerificationVotria', 'notesVotria', 'dateProchaineAction',
  'prochaineAction', 'interlocuteur', 'fonctionInterlocuteur', 'siteVotriaBrut',
  'telephoneVotriaBrut', 'emailVotriaBrut', 'sourceSiteVotria', 'sourceTelephoneVotria',
  'sourceEmailVotria', 'controleIdentiteVotria', 'sourceIdentiteVotria',
]);

const state = {
  twenty: { companies: [], created: [], fail: false },
  apify: { runs: [], datasets: new Map(), counter: 0 },
  bodacc: { blockedSiren: '' },
};

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (error) { reject(error); }
    });
    req.on('error', reject);
  });
}

function resetTwenty() {
  state.twenty.companies = [];
  state.twenty.created = [];
  state.twenty.fail = false;
}

function resetApify() {
  state.apify.runs = [];
  state.apify.datasets = new Map();
  state.apify.counter = 0;
}

function resetBodacc() {
  state.bodacc.blockedSiren = '';
}

const twentyServer = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/__state') {
      return sendJson(res, 200, {
        companies: state.twenty.companies,
        created: state.twenty.created,
        fail: state.twenty.fail,
      });
    }
    if (req.method === 'POST' && url.pathname === '/__reset') {
      resetTwenty();
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/__fail') {
      state.twenty.fail = url.searchParams.get('on') === '1';
      return sendJson(res, 200, { fail: state.twenty.fail });
    }
    if (req.method === 'GET' && url.pathname === '/rest/companies') {
      const fields = (url.searchParams.get('fields') || '').split(',').filter(Boolean);
      const unknown = fields.filter(field => !FIELD_NAMES.has(field));
      if (unknown.length) {
        return sendJson(res, 400, {
          messages: [`Unknown or unreadable fields: ${unknown.join(', ')}`],
        });
      }
      return sendJson(res, 200, {
        data: {
          companies: state.twenty.companies.map(company => ({
            id: company.id,
            name: company.name,
            sirenVotria: company.sirenVotria,
          })),
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      });
    }
    if (req.method === 'POST' && url.pathname === '/rest/companies') {
      if (state.twenty.fail) return sendJson(res, 500, { message: 'Mock Twenty indisponible' });
      const body = await readBody(req);
      if (state.twenty.companies.some(company => company.sirenVotria === body.sirenVotria)) {
        return sendJson(res, 400, { messages: ['Duplicate SIREN'] });
      }
      const id = `twenty-${state.twenty.companies.length + 1}-${Math.random().toString(16).slice(2, 8)}`;
      state.twenty.companies.push({
        id,
        name: body.name || '',
        sirenVotria: body.sirenVotria || '',
      });
      state.twenty.created.push(body);
      return sendJson(res, 200, { data: { createCompany: { id } } });
    }
    if (req.method === 'POST' && url.pathname === '/metadata') {
      const body = await readBody(req);
      const query = String(body.query || '');
      if (query.includes('objects(')) {
        return sendJson(res, 200, {
          data: { objects: { edges: [{ node: { id: 'company-object', nameSingular: 'company' } }] } },
        });
      }
      if (query.includes('fields(')) {
        const nodes = [...FIELD_NAMES]
          .filter(field => !['id', 'name', 'sirenVotria'].includes(field))
          .map(name => ({
            name,
            options: name === 'statutCommercial' ? [{ value: 'A_CONTACTER' }] : [],
          }));
        return sendJson(res, 200, {
          data: { fields: { edges: nodes.map(node => ({ node })) } },
        });
      }
      return sendJson(res, 400, { message: 'Requete metadata inconnue' });
    }
    return sendJson(res, 404, { message: 'Introuvable' });
  } catch (error) {
    return sendJson(res, 500, { message: error.message });
  }
});

const apifyServer = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/__state') {
      return sendJson(res, 200, {
        runs: state.apify.runs,
        datasets: [...state.apify.datasets.entries()],
      });
    }
    if (req.method === 'POST' && url.pathname === '/__reset') {
      resetApify();
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/v2/users/me') {
      return sendJson(res, 200, { data: { id: 'mock-user' } });
    }
    if (req.method === 'POST' && url.pathname.startsWith('/v2/actors/') && url.pathname.endsWith('/runs')) {
      const input = await readBody(req);
      const queries = String(input.queries || '').split('\n').map(query => query.trim()).filter(Boolean);
      const rows = queries.map(query => {
        const match = query.match(/\b\d{9}\b/);
        const siren = match ? match[0] : '';
        return {
          searchQuery: query,
          organicResults: [
            { url: 'https://example.test/autre-123456789', title: 'Sans rapport', description: 'Autre societe' },
            {
              url: `https://example.test/fiche/${siren}`,
              title: `Fiche ${siren}`,
              description: `Preuve SIREN ${siren}`,
            },
          ],
        };
      });
      state.apify.counter += 1;
      const datasetId = `dataset-${state.apify.counter}`;
      const runId = `run-${state.apify.counter}`;
      state.apify.datasets.set(datasetId, rows);
      state.apify.runs.push({ id: runId, datasetId, queries, input });
      return sendJson(res, 201, {
        data: { id: runId, defaultDatasetId: datasetId, status: 'READY' },
      });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/v2/actor-runs/')) {
      return sendJson(res, 200, { data: { status: 'SUCCEEDED' } });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/v2/datasets/') && url.pathname.endsWith('/items')) {
      const datasetId = url.pathname.split('/')[3];
      return sendJson(res, 200, state.apify.datasets.get(datasetId) || []);
    }
    return sendJson(res, 404, { message: 'Introuvable' });
  } catch (error) {
    return sendJson(res, 500, { message: error.message });
  }
});

const bodaccServer = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/__state') {
      return sendJson(res, 200, { blockedSiren: state.bodacc.blockedSiren });
    }
    if (req.method === 'POST' && url.pathname === '/__reset') {
      resetBodacc();
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/__block') {
      state.bodacc.blockedSiren = url.searchParams.get('siren') || '';
      return sendJson(res, 200, { blockedSiren: state.bodacc.blockedSiren });
    }
    if (req.method === 'GET' && url.pathname.endsWith('/records')) {
      const where = url.searchParams.get('where') || '';
      if (state.bodacc.blockedSiren && where.includes(state.bodacc.blockedSiren)) {
        return sendJson(res, 200, {
          total_count: 1,
          results: [{
            id: 'bodacc-1',
            registre: state.bodacc.blockedSiren,
            familleavis: 'collective',
            dateparution: '2024-01-01',
            url_complete: 'https://example.test/bodacc/1',
            jugement: JSON.stringify({
              nature: "Jugement d'ouverture d'une procedure de liquidation judiciaire",
              date: '2024-01-01',
            }),
          }],
        });
      }
      return sendJson(res, 200, { total_count: 0, results: [] });
    }
    return sendJson(res, 404, { message: 'Introuvable' });
  } catch (error) {
    return sendJson(res, 500, { message: error.message });
  }
});

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
}

function closeAll() {
  return Promise.all([twentyServer, apifyServer, bodaccServer].map(server =>
    new Promise(resolve => server.close(resolve))));
}

(async () => {
  await listen(twentyServer, ports.twenty);
  await listen(apifyServer, ports.apify);
  await listen(bodaccServer, ports.bodacc);
  console.log(`MOCKS_READY ${JSON.stringify(ports)}`);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

process.on('SIGINT', () => { closeAll().finally(() => process.exit(0)); });
process.on('SIGTERM', () => { closeAll().finally(() => process.exit(0)); });
