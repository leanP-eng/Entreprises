// Serveur local minimal pour la liste NIX3S et le jeton Apify. Node.js 20+.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const CORE = require('./nix3s-core');
const TWENTY = require('./twenty-client');

const PORT = Number(process.env.PORT || 3000);
const HOST = '127.0.0.1';
const APIFY_API_BASE = process.env.APIFY_API_BASE || 'https://api.apify.com';
const BODACC_API_BASE = process.env.BODACC_API_BASE || 'https://bodacc-datadila.opendatasoft.com';
const BODACC_TIMEOUT_MS = Number(process.env.BODACC_TIMEOUT_MS || 12000);
const BODACC_BATCH_SIZE = 20;
const TWENTY_API_BASE = (process.env.TWENTY_API_BASE || 'http://127.0.0.1:3002').replace(/\/$/, '');
const ACTOR_ID = 'nFJndFXA5zjCTuudP';
const DATA_DIR = path.resolve(process.env.NIX_DATA_DIR || path.join(__dirname, 'data'));
const TWENTY_SETTINGS = path.join(DATA_DIR, 'twenty-settings.json');
const STORE = path.join(DATA_DIR, 'companies.json');
const SETTINGS = path.join(DATA_DIR, 'apify-settings.json');
fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(STORE)) {
  const seed = path.join(__dirname, 'data', 'seed.json');
  if (fs.existsSync(seed)) fs.copyFileSync(seed, STORE);
  else fs.writeFileSync(STORE, '[]', { mode: 0o600 });
}
let companies = JSON.parse(fs.readFileSync(STORE, 'utf8'));
let savedSettings = fs.existsSync(SETTINGS) ? JSON.parse(fs.readFileSync(SETTINGS, 'utf8')) : {};
let twentySettings = fs.existsSync(TWENTY_SETTINGS) ? JSON.parse(fs.readFileSync(TWENTY_SETTINGS, 'utf8')) : {};
const apifyToken = () => process.env.APIFY_TOKEN || savedSettings.token || '';
const twentyToken = () => process.env.TWENTY_API_KEY || twentySettings.token || '';
const APIFY_MIN_RUN_CAP_USD = 0.5;
const apifyMaxRunUsd = () => APIFY_MIN_RUN_CAP_USD;
let saveChain = Promise.resolve();
let apifyBusy = false;

function save() {
  const snapshot = JSON.stringify(companies, null, 2);
  saveChain = saveChain.then(async () => {
    const tmp = STORE + '.tmp';
    await fs.promises.writeFile(tmp, snapshot, { encoding: 'utf8', mode: 0o600 });
    await fs.promises.rename(tmp, STORE);
  });
  return saveChain;
}
function send(res, code, body, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', chunk => {
      s += chunk;
      if (s.length > 300000) { reject(new Error('Requête trop volumineuse.')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(JSON.parse(s || '{}')); } catch { reject(new Error('JSON invalide.')); }
    });
    req.on('error', reject);
  });
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  return !origin || new URL(origin).host === req.headers.host;
}
function string(v, max = 500) { return String(v || '').trim().slice(0, max); }
function safeUrl(v) {
  const s = string(v, 1000);
  if (!s) return '';
  try { const u = new URL(s); return ['https:', 'http:'].includes(u.protocol) ? u.href : ''; }
  catch { return ''; }
}
function validSiren(s) { return /^\d{9}$/.test(s); }
function find(s) { return companies.find(c => c.siren === s); }

function companyFromRaw(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const siren = CORE.normalizeSiren(raw.siren);
  if (!siren) return null;
  const local = raw.local || {};
  const headquarters = raw.headquarters || {};
  const localSiret = CORE.normalizeSiret(raw.siret || local.siret);
  const headquartersSiret = CORE.normalizeSiret(
    raw.headquarters_siret || headquarters.siret,
  );
  const localPostal = string(raw.local_postal || local.postal || raw.postal, 10);
  const localDepartment = CORE.normalizeDepartment(
    raw.local_department || local.department || local.departement ||
    CORE.establishmentDepartment({ code_postal: localPostal }),
  );
  return {
    siren,
    name: string(raw.name, 200),
    commune: string(raw.local_commune || local.commune || raw.commune, 100),
    naf: string(raw.naf, 20),
    postal: localPostal,
    siret: localSiret && localSiret.startsWith(siren) ? localSiret : '',
    local_commune: string(raw.local_commune || local.commune || raw.commune, 100),
    local_postal: localPostal,
    local_department: localDepartment,
    local_address: string(raw.local_address || local.address, 300),
    headquarters: {
      siret: headquartersSiret && headquartersSiret.startsWith(siren) ? headquartersSiret : '',
      commune: string(raw.headquarters_commune || headquarters.commune, 100),
      postal: string(raw.headquarters_postal || headquarters.postal, 10),
      department: CORE.normalizeDepartment(
        raw.headquarters_department || headquarters.department || headquarters.departement,
      ),
      address: string(raw.headquarters_address || headquarters.address, 300),
    },
    enrichment: { status: 'Non recherché' },
    candidates: [],
  };
}

function bodaccBatchUrl(sirens) {
  const values = sirens.map(s => `"${s}"`).join(',');
  const where = `registre in (${values}) and familleavis="collective"`;
  const params = new URLSearchParams({
    where,
    limit: '100',
    order_by: 'dateparution asc',
  });
  return `${BODACC_API_BASE.replace(/\/$/, '')}/api/explore/v2.1/catalog/datasets/annonces-commerciales/records?${params}`;
}

function bodaccSingleUrl(siren) {
  const where = `registre="${siren}" and familleavis="collective"`;
  const params = new URLSearchParams({
    where,
    limit: '100',
    order_by: 'dateparution asc',
  });
  return `${BODACC_API_BASE.replace(/\/$/, '')}/api/explore/v2.1/catalog/datasets/annonces-commerciales/records?${params}`;
}

async function fetchBodacc(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(BODACC_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`BODACC HTTP ${response.status}`);
  const payload = await response.json();
  if (!payload || !Array.isArray(payload.results)) {
    throw new Error('Réponse BODACC inattendue');
  }
  return payload;
}

function recordsForSiren(records, siren) {
  return (records || []).filter(record => {
    const registres = Array.isArray(record.registre) ? record.registre : [record.registre];
    return registres.some(value => CORE.normalizeSiren(value) === siren);
  });
}

async function checkProcedures(sirens) {
  const unique = [...new Set((sirens || []).map(CORE.normalizeSiren).filter(Boolean))];
  const checkedAt = new Date().toISOString();
  const out = {};
  for (let offset = 0; offset < unique.length; offset += BODACC_BATCH_SIZE) {
    const batch = unique.slice(offset, offset + BODACC_BATCH_SIZE);
    let payload;
    try {
      payload = await fetchBodacc(bodaccBatchUrl(batch));
    } catch (error) {
      for (const siren of batch) {
        out[siren] = CORE.unknownCheck(
          `Vérification BODACC impossible : ${error.message}`,
          siren,
          BODACC_API_BASE,
          checkedAt,
        );
      }
      continue;
    }
    const allRecords = payload.results;
    for (const siren of batch) {
      let records = recordsForSiren(allRecords, siren);
      if (Number(payload.total_count || 0) > allRecords.length) {
        try {
          const single = await fetchBodacc(bodaccSingleUrl(siren));
          records = recordsForSiren(single.results, siren);
        } catch (error) {
          out[siren] = CORE.unknownCheck(
            `Vérification BODACC impossible : ${error.message}`,
            siren,
            BODACC_API_BASE,
            checkedAt,
          );
          continue;
        }
      }
      out[siren] = CORE.classifyBodacc(records, {
        siren,
        checkedAt,
        queryUrl: CORE.bodaccQueryUrl(siren, BODACC_API_BASE),
      });
    }
  }
  return out;
}
async function ensureTransferProcedures(companiesToCheck) {
  const missing = companiesToCheck.filter(company => {
    if (company.prospectable === false) return false;
    const status = company.procedure?.status;
    return !status || status === 'UNKNOWN';
  });
  if (!missing.length) return;
  const checks = await checkProcedures(missing.map(company => company.siren));
  for (const company of missing) {
    const check = checks[company.siren];
    if (!check) continue;
    company.procedure = check;
    company.prospectable = check.status === 'NONE';
  }
}

function publicCompany(c) { return c; }
function staticFile(res, file, type) {
  const p = path.join(__dirname, file);
  fs.readFile(p, (err, bytes) => {
    if (err) return send(res, 404, { error: 'Fichier introuvable.' });
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
    res.end(bytes);
  });
}
function queryFor(c) {
  return `${c.name.replace(/\([^)]*\)/g, '').trim()} ${c.commune} ${c.siren}`.split(/\s+/).slice(0, 30).join(' ');
}
function resultQuery(item) {
  const q = item.searchQuery || item.query || item.input?.query;
  return string(typeof q === 'string' ? q : q?.term || q?.query || '', 300);
}
function candidatesFor(item) {
  return (Array.isArray(item.organicResults) ? item.organicResults : [])
    .slice(0, 10).map(r => ({ url: safeUrl(r.url || r.link),
      title: string(r.title, 200), description: string(r.description || r.snippet, 500) }))
    .filter(r => r.url);
}
function matchesSiren(result, siren) {
  const evidence = `${result.url} ${result.title} ${result.description}`;
  return new RegExp(`(?<!\\d)${siren}(?:\\d{5})?(?!\\d)`).test(evidence);
}
async function apifyConnection() {
  if (!apifyToken()) return { status: 'missing' };
  try {
    const response = await fetch(`${APIFY_API_BASE}/v2/users/me`, {
      headers: { Authorization: `Bearer ${apifyToken()}` },
      signal: AbortSignal.timeout(10000)
    });
    if (response.ok) return { status: 'connected' };
    if (response.status === 401) return { status: 'invalid' };
    return { status: 'error', httpStatus: response.status };
  } catch (error) {
    const causes = error.cause?.errors || [error.cause];
    return { status: causes.some(cause => cause?.code === 'EACCES') ? 'blocked' : 'unreachable' };
  }
}
async function enrich(selected) {
  const queryMap = new Map(selected.map(c => [queryFor(c), c]));
  const cap = apifyMaxRunUsd();
  const params = new URLSearchParams({ maxTotalChargeUsd: String(cap), timeout: '120' });
  const input = { queries: [...queryMap.keys()].join('\n'), maxPagesPerQuery: 1,
    countryCode: 'fr', languageCode: 'fr', searchLanguage: 'fr',
    maximumLeadsEnrichmentRecords: 0, focusOnPaidAds: false,
    aiOverview: { scrapeFullAiOverview: false }, aiModeSearch: { enableAiMode: false },
    websiteContentScraper: { enable: false } };
  let response;
  try {
    response = await fetch(`${APIFY_API_BASE}/v2/actors/${ACTOR_ID}/runs?${params}`, {
      method: 'POST', headers: { Authorization: `Bearer ${apifyToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input), signal: AbortSignal.timeout(20000)
    });
  } catch (error) {
    const causes = error.cause?.errors || [error.cause];
    if (causes.some(cause => cause?.code === 'EACCES'))
      throw new Error('Connexion à Apify bloquée par la session qui a démarré le serveur. Démarrez NIX3S avec le raccourci Windows fourni, puis réessayez. Aucun résultat n’a été enregistré.');
    throw new Error(`Démarrage Apify impossible : ${error.cause?.code || error.message}. Vérifiez les exécutions dans Apify avant de réessayer.`);
  }
  if (!response.ok) {
    let detail = '';
    try { detail = String((await response.json()).error?.message || '').slice(0, 300); } catch {}
    throw new Error(`Apify a refusé le démarrage (HTTP ${response.status})${detail ? ` : ${detail}` : ''}.`);
  }
  const started = (await response.json()).data;
  if (!started?.id || !started?.defaultDatasetId) throw new Error('Apify n’a pas renvoyé de numéro d’exécution.');
  const runId = started.id;
  let status = started.status;
  const deadline = Date.now() + 150000;
  while (!['SUCCEEDED', 'FAILED', 'TIMED-OUT', 'ABORTED'].includes(status) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 2000));
    try {
      const check = await fetch(`${APIFY_API_BASE}/v2/actor-runs/${runId}`, {
        headers: { Authorization: `Bearer ${apifyToken()}` }, signal: AbortSignal.timeout(10000)
      });
      if (!check.ok) throw new Error(`HTTP ${check.status}`);
      status = (await check.json()).data?.status;
    } catch (error) {
      throw new Error(`Suivi Apify interrompu (${error.cause?.code || error.message}). Exécution ${runId} : vérifiez son état dans Apify avant de réessayer.`);
    }
  }
  if (status !== 'SUCCEEDED')
    throw new Error(`Exécution Apify ${runId} : ${status || 'délai dépassé'}. Vérifiez son état dans Apify avant de réessayer.`);
  let items;
  try {
    const dataset = await fetch(`${APIFY_API_BASE}/v2/datasets/${started.defaultDatasetId}/items?format=json`, {
      headers: { Authorization: `Bearer ${apifyToken()}` }, signal: AbortSignal.timeout(20000)
    });
    if (!dataset.ok) throw new Error(`HTTP ${dataset.status}`);
    items = await dataset.json();
  } catch (error) {
    throw new Error(`Résultats Apify indisponibles (${error.cause?.code || error.message}). Exécution ${runId} : vérifiez son état dans Apify avant de réessayer.`);
  }
  if (!Array.isArray(items)) throw new Error('Format de résultat Apify inattendu.');
  const grouped = new Map();
  for (const item of items) {
    const q = resultQuery(item);
    if (!queryMap.has(q)) throw new Error('Une requête du résultat Apify ne correspond à aucun SIREN demandé.');
    grouped.set(q, [...(grouped.get(q) || []), ...candidatesFor(item)]);
  }
  if (grouped.size !== queryMap.size)
    throw new Error('Résultat Apify incomplet : aucun statut n’a été modifié.');
  const searchedAt = new Date().toISOString();
  for (const [q, c] of queryMap) {
    // Un résultat Google portant sur une autre société ne doit pas devenir une piste.
    const candidates = (grouped.get(q) || []).filter(r => matchesSiren(r, c.siren)).slice(0, 10);
    c.candidates = candidates;
    c.searchedAt = searchedAt;
    c.enrichment.sourceRun = runId;
    // Les coordonnées déjà contrôlées ne sont jamais écrasées par un résultat Google.
    if (c.enrichment.status === 'Non recherché' || c.enrichment.status === 'Introuvable') {
      c.enrichment.status = candidates.length ? 'À vérifier' : 'Introuvable';
    }
  }
  await save();
  return { searchedAt, companies: selected.map(publicCompany) };
}

const server = http.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if ((req.method === 'POST' || req.method === 'DELETE') && !sameOrigin(req)) return send(res, 403, { error: 'Origine refusée.' });
    if (pathname === '/api/companies' && req.method === 'GET') return send(res, 200, { companies });
    if (pathname === '/api/companies' && req.method === 'DELETE') {
      const body = await readBody(req);
      let removed = 0;
      if (body && body.all === true) {
        removed = companies.length;
        companies = [];
      } else {
        const sirens = Array.isArray(body && body.sirens)
          ? [...new Set(body.sirens.map(value => string(value, 9)).filter(validSiren))]
          : [];
        if (!sirens.length) return send(res, 400, { error: 'Aucun SIREN sélectionné.' });
        const set = new Set(sirens);
        const before = companies.length;
        companies = companies.filter(company => !set.has(company.siren));
        removed = before - companies.length;
      }
      await save();
      return send(res, 200, { removed, total: companies.length });
    }
    if (pathname === '/api/config' && req.method === 'GET') return send(res, 200,
      { apifyReady: !!apifyToken() && apifyMaxRunUsd() >= APIFY_MIN_RUN_CAP_USD,
        maxRunUsd: apifyMaxRunUsd(), tokenSource: process.env.APIFY_TOKEN ? 'environment' : (savedSettings.token ? 'local' : ''),
        twentyReady: !!twentyToken(), twentyApiBase: TWENTY_API_BASE });
    if (pathname === '/api/twenty/config' && req.method === 'GET') return send(res, 200,
      { ready: !!twentyToken(), apiBase: TWENTY_API_BASE });
    if (pathname === '/api/apify-connection' && req.method === 'GET')
      return send(res, 200, await apifyConnection());
    if (pathname === '/api/apify-settings' && req.method === 'POST') {
      const body = await readBody(req);
      const token = string(body.token, 300);
      if (token.length < 10 || /\s/.test(token))
        return send(res, 400, { error: 'Clé Apify invalide.' });
      const tmp = SETTINGS + '.tmp';
      await fs.promises.writeFile(tmp, JSON.stringify({ token }), { encoding: 'utf8', mode: 0o600 });
      await fs.promises.rename(tmp, SETTINGS);
      savedSettings = { token };
      return send(res, 200, { apifyReady: true });
    }
    if (pathname === '/api/twenty-settings' && req.method === 'POST') {
      const body = await readBody(req);
      const token = string(body.token, 500);
      if (token.length < 20 || /\s/.test(token))
        return send(res, 400, { error: 'Clé API Twenty invalide.' });
      const tmp = TWENTY_SETTINGS + '.tmp';
      await fs.promises.writeFile(tmp, JSON.stringify({ token }), { encoding: 'utf8', mode: 0o600 });
      await fs.promises.rename(tmp, TWENTY_SETTINGS);
      twentySettings = { token };
      return send(res, 200, { ready: true });
    }
    if (pathname === '/api/companies' && req.method === 'POST') {
      const body = await readBody(req);
      if (!Array.isArray(body.companies) || body.companies.length > 1000)
        return send(res, 400, { error: 'Liste invalide (1 à 1000 entreprises).' });
      const seen = new Set();
      const incoming = body.companies
        .map(companyFromRaw)
        .filter(c => c && !find(c.siren) && !seen.has(c.siren) && seen.add(c.siren));
      const checks = await checkProcedures(incoming.map(c => c.siren));
      let added = 0;
      const blocked = [];
      const unverified = [];
      for (const company of incoming) {
        const check = checks[company.siren] || CORE.unknownCheck(
          'Vérification BODACC absente', company.siren, BODACC_API_BASE,
        );
        company.procedure = check;
        company.prospectable = check.status === 'NONE';
        if (check.status === 'ONGOING') {
          blocked.push({ siren: company.siren, name: company.name, procedure: check });
          continue;
        }
        if (check.status !== 'NONE') {
          unverified.push({ siren: company.siren, name: company.name, procedure: check });
          continue;
        }
        companies.push(company);
        added++;
      }
      if (added) await save();
      return send(res, 200, {
        added,
        blocked,
        unverified,
        total: companies.length,
      });
    }
    if (pathname === '/api/twenty/transfer' && req.method === 'POST') {
      if (!twentyToken()) {
        return send(res, 503, {
          error: 'Clé API Twenty absente. Renseignez-la dans la configuration serveur avant le transfert.',
        });
      }
      const body = await readBody(req);
      const sirens = Array.isArray(body.sirens)
        ? [...new Set(body.sirens.map(value => string(value, 9)).filter(validSiren))]
        : [];
      if (!sirens.length || sirens.length > 100) {
        return send(res, 400, { error: 'Sélectionnez entre 1 et 100 entreprises.' });
      }
      const selected = sirens.map(siren => find(siren));
      if (selected.some(company => !company)) {
        return send(res, 400, { error: 'Une entreprise sélectionnée est absente de votre liste.' });
      }
      try {
        await ensureTransferProcedures(selected);
        const result = await TWENTY.transferCompanies({
          companies,
          sirens,
          token: twentyToken(),
          base: TWENTY_API_BASE,
        });
        await save();
        return send(res, 200, {
          ...result,
          total: companies.length,
        });
      } catch (error) {
        await save();
        return send(res, error.status === 422 ? 422 : 502, {
          error: `Transfert Twenty impossible : ${error.message}`,
          fields: error.fields || undefined,
        });
      }
    }
    if (pathname === '/api/review' && req.method === 'POST') {
      const body = await readBody(req);
      const c = find(string(body.siren, 9));
      if (!c) return send(res, 404, { error: 'SIREN absent de la liste.' });
      const v = body.enrichment || {};
      const status = string(v.status, 30);
      if (!['Confirmé', 'À vérifier', 'Introuvable'].includes(status))
        return send(res, 400, { error: 'Statut invalide.' });
      const review = { status, site: safeUrl(v.site), phone: string(v.phone, 40),
        email: string(v.email, 200), identitySource: safeUrl(v.identitySource),
        siteSource: safeUrl(v.siteSource), phoneSource: safeUrl(v.phoneSource),
        emailSource: safeUrl(v.emailSource), notes: string(v.notes, 1000),
        identityCheck: string(v.identityCheck, 300), verifiedAt: new Date().toISOString().slice(0, 10),
        sourceRun: string(c.enrichment.sourceRun, 50) };
      if (status === 'Confirmé' && (!review.identityCheck || !review.identitySource ||
          (review.site && !review.siteSource) || (review.phone && !review.phoneSource) ||
          (review.email && !review.emailSource)))
        return send(res, 400, { error: 'Pour confirmer : vérifiez l’identité SIREN et indiquez une URL source pour chaque coordonnée.' });
      if (status === 'Introuvable' && (review.site || review.phone || review.email))
        return send(res, 400, { error: 'Introuvable ne peut pas contenir de coordonnées.' });
      c.enrichment = review;
      await save();
      return send(res, 200, { company: c });
    }
    if (pathname === '/api/enrich' && req.method === 'POST') {
      if (!apifyToken() || apifyMaxRunUsd() < APIFY_MIN_RUN_CAP_USD)
        return send(res, 503, { error: 'Apify n’est pas configuré côté serveur.' });
      if (apifyBusy) return send(res, 409, { error: 'Une recherche Apify est déjà en cours.' });
      const body = await readBody(req);
      const sirens = body.sirens;
      if (!Array.isArray(sirens) || sirens.length < 1 || sirens.length > 10 || new Set(sirens).size !== sirens.length)
        return send(res, 400, { error: 'Sélectionnez de 1 à 10 SIREN distincts.' });
      const selected = sirens.map(s => find(string(s, 9)));
      if (selected.some(c => !c)) return send(res, 400, { error: 'Un SIREN ne figure pas dans la liste.' });
      apifyBusy = true;
      try { return send(res, 200, await enrich(selected)); }
      finally { apifyBusy = false; }
    }
    const files = { '/': ['registre-entreprises.html', 'text/html; charset=utf-8'],
      '/registre-entreprises.html': ['registre-entreprises.html', 'text/html; charset=utf-8'],
      '/nix3s-core.js': ['nix3s-core.js', 'text/javascript; charset=utf-8'],
      '/enrichment-ui.js': ['enrichment-ui.js', 'text/javascript; charset=utf-8'],
      '/enrichment-ui.css': ['enrichment-ui.css', 'text/css; charset=utf-8'] };
    if (req.method === 'GET' && files[pathname]) return staticFile(res, ...files[pathname]);
    return send(res, 404, { error: 'Introuvable.' });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: err.message || 'Erreur serveur.' });
  }
});
server.listen(PORT, HOST, () => console.log(`NIX3S disponible sur http://${HOST}:${PORT}`));
