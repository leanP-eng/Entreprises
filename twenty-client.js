'use strict';

const VERIFIED_STATUS = 'confirme';
const STATUT_COMMERCIAL = 'A_CONTACTER';
const VERIFICATION_VALUES = {
  'non recherche': 'NON_RECHERCHE',
  'a verifier': 'A_VERIFIER',
  confirme: 'CONFIRME',
  introuvable: 'INTROUVABLE',
};

function text(value, max = 500) {
  return String(value ?? '').trim().slice(0, max);
}

function normalizeSiren(value) {
  const siren = text(value).replace(/\D/g, '');
  return /^\d{9}$/.test(siren) ? siren : '';
}

function normalizeStatus(value) {
  return text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function isConfirmed(company) {
  return normalizeStatus(company?.enrichment?.status) === VERIFIED_STATUS;
}

function local(company) {
  return {
    siret: text(company?.siret, 14),
    commune: text(company?.local_commune || company?.commune, 100),
    postal: text(company?.local_postal || company?.postal, 10),
    department: text(company?.local_department, 10),
    address: text(company?.local_address, 300),
  };
}

function headquarters(company) {
  return {
    siret: text(company?.headquarters?.siret, 14),
    commune: text(company?.headquarters?.commune, 100),
    postal: text(company?.headquarters?.postal, 10),
    department: text(company?.headquarters?.department, 10),
    address: text(company?.headquarters?.address, 300),
  };
}

function blockReason(company) {
  if (!normalizeSiren(company?.siren)) return 'SIREN absent ou invalide';
  if (!text(company?.name)) return 'Raison sociale absente';
  if (company?.prospectable === false) return 'Entreprise non prospectable dans VotrIA';
  const procedure = company?.procedure || {};
  if (procedure.status === 'ONGOING') {
    return procedure.message || 'Procédure collective en cours';
  }
  if (procedure.status !== 'NONE') {
    return 'Procédure collective non vérifiée : À vérifier';
  }
  const diffusion = normalizeStatus(company?.statut_diffusion || company?.diffusion);
  if (diffusion && !['o', 'oui', 'true', '1'].includes(diffusion)) {
    return 'Diffusion restreinte dans la source officielle';
  }
  return '';
}

function buildPayload(company, fields = {}) {
  const l = local(company);
  const h = headquarters(company);
  const e = company?.enrichment || {};
  const confirmed = isConfirmed(company);
  const payload = {
    name: text(company?.name, 200),
    sirenVotria: normalizeSiren(company?.siren),
    codeNafVotria: text(company?.naf, 20) || undefined,
    communeVotria: l.commune || undefined,
    codePostalVotria: l.postal || undefined,
    departementVotria: l.department || undefined,
    siretVotria: l.siret || undefined,
    adresseEtablissementVotria: l.address || undefined,
    adresseSiegeVotria: h.address || undefined,
    [fields.statutCommercial || 'statutCommercial']: STATUT_COMMERCIAL,
    statutVerificationVotria: VERIFICATION_VALUES[normalizeStatus(e.status)] || 'NON_RECHERCHE',
    notesVotria: text(e.notes, 4000) || undefined,
  };
  if (confirmed) {
    if (e.site && e.siteSource) payload.siteVotriaBrut = text(e.site, 1000);
    if (e.phone && e.phoneSource) payload.telephoneVotriaBrut = text(e.phone, 40);
    if (e.email && e.emailSource) payload.emailVotriaBrut = text(e.email, 200);
    payload.sourceSiteVotria = text(e.siteSource, 1000) || undefined;
    payload.sourceTelephoneVotria = text(e.phoneSource, 1000) || undefined;
    payload.sourceEmailVotria = text(e.emailSource, 1000) || undefined;
    payload.controleIdentiteVotria = text(e.identityCheck, 1000) || undefined;
    payload.sourceIdentiteVotria = text(e.identitySource, 1000) || undefined;
  }
  if (company?.prochaineAction) payload.prochaineAction = text(company.prochaineAction, 300);
  if (company?.prochaineActionDate) payload[fields.prochaineActionDate || 'dateProchaineAction'] = text(company.prochaineActionDate, 40);
  if (company?.interlocuteur) payload.interlocuteur = text(company.interlocuteur, 200);
  if (company?.fonctionInterlocuteur) payload.fonctionInterlocuteur = text(company.fonctionInterlocuteur, 200);
  return Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined));
}

function extractCompanies(payload) {
  const root = payload?.data ?? payload;
  const data = root?.data ?? root;
  if (Array.isArray(data?.companies)) return data.companies;
  if (Array.isArray(root?.companies)) return root.companies;
  if (Array.isArray(data)) return data;
  return [];
}

function pageInfo(payload) {
  const root = payload?.data ?? payload;
  const data = root?.data ?? root;
  return data?.pageInfo || root?.pageInfo || {};
}

function extractId(payload) {
  const root = payload?.data ?? payload;
  const data = root?.data ?? root;
  return data?.id || data?.createCompany?.id || data?.createOneCompany?.id ||
    root?.id || root?.createCompany?.id || '';
}

function requestHeaders(token) {
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function readJson(response) {
  const body = await response.text();
  let data = null;
  try { data = body ? JSON.parse(body) : null; } catch { data = { raw: body.slice(0, 500) }; }
  if (!response.ok) {
    const messages = Array.isArray(data?.messages) ? data.messages : Array.isArray(data?.error?.messages) ? data.error.messages : [];
    const message = messages.length
      ? messages.join('; ')
      : data?.message || data?.error?.message || data?.error || `HTTP ${response.status}`;
    const error = new Error(String(message).slice(0, 1000));
    error.status = response.status;
    error.body = data;
    error.messages = messages;
    throw error;
  }
  return data;
}

async function listCompanies(base, token, fetchImpl = fetch) {
  const rows = [];
  let cursor = '';
  const seen = new Set();
  for (let page = 0; page < 100; page += 1) {
    const params = new URLSearchParams({
      limit: '200',
      fields: 'id,name,sirenVotria',
    });
    if (cursor) params.set('starting_after', cursor);
    const response = await fetchImpl(`${base}/rest/companies?${params}`, {
      headers: requestHeaders(token),
    });
    const payload = await readJson(response);
    rows.push(...extractCompanies(payload));
    const info = pageInfo(payload);
    if (!info.hasNextPage) break;
    cursor = info.endCursor || '';
    if (!cursor || seen.has(cursor)) throw new Error('Pagination Twenty incohérente');
    seen.add(cursor);
  }
  return rows;
}

const FIELD_ALIASES = {
  statutCommercial: ['statutCommercial', 'statutcommercial'],
  prochaineActionDate: ['prochaineActionDate', 'dateProchaineAction'],
  prochaineAction: ['prochaineAction'],
  siretVotria: ['siretVotria'],
  departementVotria: ['departementVotria'],
  adresseEtablissementVotria: ['adresseEtablissementVotria'],
  adresseSiegeVotria: ['adresseSiegeVotria'],
  interlocuteur: ['interlocuteur'],
  fonctionInterlocuteur: ['fonctionInterlocuteur'],
};
const REQUIRED_TWENTY_FIELDS = Object.keys(FIELD_ALIASES);

async function checkRequiredFields(base, token, fetchImpl = fetch) {
  const missing = [];
  const resolved = {};
  for (const logical of REQUIRED_TWENTY_FIELDS) {
    let found = '';
    for (const candidate of FIELD_ALIASES[logical]) {
      const response = await fetchImpl(
        `${base}/rest/companies?limit=1&fields=id,name,${encodeURIComponent(candidate)}`,
        { headers: requestHeaders(token) },
      );
      if (response.ok) { found = candidate; break; }
      const body = await response.json().catch(() => ({}));
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      if (!messages.some(message => String(message).includes('Unknown or unreadable fields'))) {
        const error = new Error(messages.join('; ') || body?.message || `HTTP ${response.status}`);
        error.status = response.status;
        throw error;
      }
    }
    if (!found) missing.push(logical);
    else resolved[logical] = found;
  }
  if (missing.length) {
    const error = new Error(`Champs Twenty manquants : ${missing.join(', ')}. Créez-les dans le modèle de données Companies.`);
    error.status = 422;
    error.fields = missing;
    throw error;
  }
  return resolved;
}

async function checkStatusOption(base, token, fetchImpl = fetch, statusField = 'statutCommercial') {
  if (process.env.TWENTY_VERIFY_OPTIONS === '0') return;
  const metadata = `${base}/metadata`;
  async function query(queryText) {
    const response = await fetchImpl(metadata, {
      method: 'POST',
      headers: requestHeaders(token),
      body: JSON.stringify({ query: queryText }),
    });
    const data = await readJson(response);
    return data.data;
  }
  const objects = await query('query { objects(paging:{first:200}) { edges { node { id nameSingular } } } }');
  const company = (objects?.objects?.edges || []).map(edge => edge.node).find(node => node.nameSingular === 'company');
  if (!company?.id) throw new Error('Objet Companies introuvable dans Twenty');
  const fields = await query(`query { fields(filter:{objectMetadataId:{eq:"${company.id}"}},paging:{first:200}) { edges { node { name options } } } }`);
  const status = (fields?.fields?.edges || []).map(edge => edge.node).find(node => node.name === statusField);
  if (!status) return;
  const options = Array.isArray(status.options) ? status.options : [];
  if (!options.some(option => option.value === 'A_CONTACTER')) {
    const error = new Error(`Option A_CONTACTER absente du champ ${statusField}. Ajoutez-la dans Twenty CRM.`);
    error.status = 422;
    error.fields = [`${statusField}.options.A_CONTACTER`];
    throw error;
  }
}

async function transferCompanies({
  companies,
  sirens,
  token,
  base = 'http://127.0.0.1:3002',
  fetchImpl = fetch,
  now = () => new Date().toISOString(),
}) {
  if (!token) throw new Error('Clé API Twenty absente');
  const selected = [...new Set((sirens || []).map(normalizeSiren).filter(Boolean))];
  const fields = await checkRequiredFields(base, token, fetchImpl);
  await checkStatusOption(base, token, fetchImpl, fields.statutCommercial);
  const bySiren = new Map((companies || []).map(company => [normalizeSiren(company.siren), company]));
  const target = await listCompanies(base, token, fetchImpl);
  const targetBySiren = new Map();
  for (const record of target) {
    const siren = normalizeSiren(record?.sirenVotria);
    if (siren) targetBySiren.set(siren, record);
  }

  const results = [];
  for (const siren of selected) {
    const company = bySiren.get(siren);
    if (!company) {
      results.push({ siren, name: '', status: 'error', message: 'Entreprise absente de VotrIA' });
      continue;
    }
    const reason = blockReason(company);
    if (reason) {
      results.push({ siren, name: company.name, status: 'blocked', message: reason });
      continue;
    }
    const existing = targetBySiren.get(siren);
    if (existing?.id) {
      results.push({
        siren,
        name: company.name,
        status: 'already_present',
        twentyId: existing.id,
        message: 'Déjà présente dans Twenty',
      });
      continue;
    }
    try {
      const response = await fetchImpl(`${base}/rest/companies`, {
        method: 'POST',
        headers: requestHeaders(token),
        body: JSON.stringify(buildPayload(company, fields)),
      });
      const payload = await readJson(response);
      const twentyId = extractId(payload);
      if (!twentyId) throw new Error('Twenty n’a pas renvoyé d’identifiant');
      results.push({
        siren,
        name: company.name,
        status: 'created',
        twentyId,
        message: 'Fiche créée dans Twenty',
      });
    } catch (error) {
      results.push({
        siren,
        name: company.name,
        status: 'error',
        message: error.message || 'Erreur Twenty',
      });
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }

  const syncedAt = now();
  for (const result of results) {
    if (!['created', 'already_present'].includes(result.status)) continue;
    const company = bySiren.get(result.siren);
    if (!company) continue;
    company.twenty = {
      id: result.twentyId,
      status: result.status,
      syncedAt,
    };
    company.twentyId = result.twentyId;
  }

  const counts = results.reduce((acc, result) => {
    acc[result.status] = (acc[result.status] || 0) + 1;
    return acc;
  }, {});
  return { results, counts };
}

module.exports = {
  checkStatusOption,
  FIELD_ALIASES,
  REQUIRED_TWENTY_FIELDS,
  checkRequiredFields,
  STATUT_COMMERCIAL,
  blockReason,
  buildPayload,
  extractCompanies,
  extractId,
  listCompanies,
  normalizeSiren,
  transferCompanies,
};
