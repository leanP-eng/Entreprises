(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Nix3sCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ACTIVE = 'A';
  const COLLECTIVE = 'collective';
  const CLOSURE_RE = /\bcl[oô]ture\b|fin de proc[eé]dure|radiation/i;
  const LIQUIDATION_RE = /liquidation/i;
  const REDRESSEMENT_RE = /redressement/i;
  const OPENING_RE = /ouverture|conversion|plan de cession|plan de continuation/i;

  function text(value) {
    return value == null ? '' : String(value).trim();
  }

  function normalizedDigits(value) {
    return text(value).replace(/\D/g, '');
  }

  function normalizeSiren(value) {
    const siren = normalizedDigits(value);
    return /^\d{9}$/.test(siren) ? siren : '';
  }

  function normalizeSiret(value) {
    const siret = normalizedDigits(value);
    return /^\d{14}$/.test(siret) ? siret : '';
  }

  function normalizeDepartment(value) {
    const dep = text(value).toUpperCase();
    return /^(?:\d{2,3}|2[AB])$/.test(dep) ? dep : '';
  }

  function departmentsFromValue(value) {
    const values = Array.isArray(value) ? value : text(value).split(/[,\s;]+/);
    const out = [];
    for (const item of values) {
      const dep = normalizeDepartment(item);
      if (dep && !out.includes(dep)) out.push(dep);
    }
    return out;
  }

  function establishmentDepartment(etab) {
    const raw = text(etab && (etab.departement || etab.department));
    if (raw) return normalizeDepartment(raw);
    const insee = text(etab && etab.commune).toUpperCase();
    if (/^2[AB]/.test(insee)) return insee.slice(0, 2);
    const postal = normalizedDigits(etab && (etab.code_postal || etab.postal_code || etab.postal));
    if (/^97[1-6]/.test(postal)) return postal.slice(0, 3);
    if (/^\d{5}/.test(postal)) return postal.slice(0, 2);
    return '';
  }

  function isActiveEstablishment(etab) {
    return text(etab && etab.etat_administratif).toUpperCase() === ACTIVE;
  }

  function establishmentAddress(etab) {
    if (!etab) return '';
    if (text(etab.geo_adresse)) return text(etab.geo_adresse);
    if (text(etab.adresse)) return text(etab.adresse);
    return [
      etab.numero_voie, etab.type_voie, etab.libelle_voie,
      etab.complement_adresse,
    ].map(text).filter(Boolean).join(' ');
  }

  function establishmentCommune(etab) {
    return text(etab && (etab.libelle_commune || etab.commune));
  }

  function establishmentPostal(etab) {
    return text(etab && (etab.code_postal || etab.postal_code || etab.postal));
  }

  function dedupeEstablishments(values) {
    const seen = new Set();
    return (values || []).filter(value => {
      if (!value) return false;
      const key = normalizeSiret(value.siret) || [
        establishmentAddress(value), establishmentCommune(value), establishmentPostal(value),
      ].join('|');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function candidatesFor(ent) {
    return dedupeEstablishments([
      ent && ent.siege,
      ...((ent && ent.matching_etablissements) || []),
    ]);
  }

  function localEstablishment(ent, filters) {
    const departments = departmentsFromValue(
      filters && (filters.departement || filters.department),
    );
    const headquarters = ent && ent.siege ? ent.siege : null;
    const active = candidatesFor(ent).filter(isActiveEstablishment);
    if (departments.length) {
      const local = active.filter(etab =>
        departments.includes(establishmentDepartment(etab)),
      );
      if (!local.length) {
        return { local: null, headquarters, localActive: false, departments };
      }
      const chosen = local.find(etab => !etab.est_siege) || local[0];
      return { local: chosen, headquarters, localActive: true, departments };
    }
    const chosen = active.find(etab => etab === headquarters) || active[0] || null;
    return { local: chosen, headquarters, localActive: !!chosen, departments };
  }

  function filterResultsByGeography(results, filters) {
    return (results || []).flatMap(ent => {
      const placement = localEstablishment(ent, filters);
      if (placement.departments.length && !placement.localActive) return [];
      return [{ ...ent, _local: placement.local, _headquarters: placement.headquarters }];
    });
  }

  function localDisplay(ent) {
    const local = ent && (ent._local || (ent && ent.local_establishment));
    if (!local) return null;
    return {
      siret: normalizeSiret(local.siret),
      commune: establishmentCommune(local),
      postal: establishmentPostal(local),
      department: establishmentDepartment(local),
      address: establishmentAddress(local),
      active: isActiveEstablishment(local),
      isHeadquarters: !!local.est_siege,
    };
  }

  function headquartersDisplay(ent) {
    const hq = ent && (ent._headquarters || ent.headquarters || ent.siege);
    if (!hq) return null;
    return {
      siret: normalizeSiret(hq.siret),
      commune: establishmentCommune(hq),
      postal: establishmentPostal(hq),
      department: establishmentDepartment(hq),
      address: establishmentAddress(hq),
    };
  }

  function parseJudgment(record) {
    if (!record) return {};
    const raw = record.jugement;
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try { return JSON.parse(raw); } catch { return {}; }
  }

  function recordDate(record) {
    const judgment = parseJudgment(record);
    return text(judgment.date || record.dateparution || record.parution);
  }

  function isCollective(record) {
    return text(record && record.familleavis).toLowerCase() === COLLECTIVE;
  }

  function sortRecords(records) {
    return [...records].sort((a, b) => {
      const pa = text(a.dateparution);
      const pb = text(b.dateparution);
      if (pa && pb && pa !== pb) return pa.localeCompare(pb);
      const da = recordDate(a);
      const db = recordDate(b);
      if (da !== db) return da.localeCompare(db);
      return text(a.id).localeCompare(text(b.id));
    });
  }

  function procedureLabelFromText(value) {
    if (LIQUIDATION_RE.test(value)) return 'Liquidation judiciaire';
    if (REDRESSEMENT_RE.test(value)) return 'Redressement judiciaire';
    return 'Procédure collective en cours';
  }

  function sourceFor(record, fallbackUrl) {
    const url = text(record && (record.url_complete || record.url));
    return url || text(fallbackUrl);
  }

  function classifyBodacc(records, options) {
    const opts = options || {};
    const checkedAt = text(opts.checkedAt) || new Date().toISOString();
    const fallbackUrl = text(opts.queryUrl);
    const rows = sortRecords((Array.isArray(records) ? records : []).filter(isCollective));
    if (!rows.length) {
      return {
        status: 'NONE',
        procedure: '',
        label: 'Aucune procédure collective en cours identifiée',
        message: 'Aucune procédure collective en cours identifiée',
        prospectable: true,
        sourceUrl: fallbackUrl,
        sourceDate: '',
        checkedAt,
        evidence: [],
      };
    }

    let activeType = '';
    let activeSince = '';
    let closedAt = '';
    let last = null;
    for (const record of rows) {
      const judgment = parseJudgment(record);
      const nature = text(judgment.nature || record.typeavis_lib || '');
      const details = [
        nature,
        text(judgment.famille),
        text(judgment.complementJugement),
        text(record.commercant),
      ].join(' ');
      if (CLOSURE_RE.test(nature)) {
        activeType = '';
        activeSince = '';
        closedAt = recordDate(record);
      } else if (OPENING_RE.test(nature) || LIQUIDATION_RE.test(details) || REDRESSEMENT_RE.test(details)) {
        const label = procedureLabelFromText(details);
        if (label !== 'Procédure collective en cours' || !activeType) {
          activeType = label;
          activeSince = recordDate(record);
        }
      }
      last = record;
    }

    const lastJudgment = parseJudgment(last);
    const sourceUrl = sourceFor(last, fallbackUrl);
    const sourceDate = recordDate(last);

    if (activeType) {
      return {
        status: 'ONGOING',
        procedure: activeType,
        label: activeType,
        message: `Difficulté financière documentée : ${activeType}`,
        prospectable: false,
        sourceUrl,
        sourceDate,
        activeSince,
        checkedAt,
        evidence: [{ nature: text(lastJudgment.nature), date: sourceDate, url: sourceUrl }],
      };
    }

    if (closedAt) {
      return {
        status: 'NONE',
        procedure: '',
        label: 'Procédure collective clôturée',
        message: 'Aucune procédure collective en cours identifiée (procédure ancienne clôturée)',
        prospectable: true,
        sourceUrl,
        sourceDate,
        closedAt,
        checkedAt,
        evidence: [{ nature: text(lastJudgment.nature), date: sourceDate, url: sourceUrl }],
      };
    }

    return {
      status: 'UNKNOWN',
      procedure: '',
      label: 'À vérifier',
      message: 'Procédure collective : À vérifier',
      prospectable: false,
      sourceUrl,
      sourceDate,
      checkedAt,
      evidence: [{ nature: text(lastJudgment.nature), date: sourceDate, url: sourceUrl }],
    };
  }

  function bodaccQueryUrl(siren, base) {
    const clean = normalizeSiren(siren);
    const root = text(base) || 'https://bodacc-datadila.opendatasoft.com';
    return `${root.replace(/\/$/, '')}/api/explore/v2.1/catalog/datasets/annonces-commerciales/records?where=${encodeURIComponent(`registre="${clean}"`)}`;
  }

  function unknownCheck(reason, siren, base, checkedAt) {
    return {
      status: 'UNKNOWN',
      procedure: '',
      label: 'À vérifier',
      message: 'Procédure collective : À vérifier',
      prospectable: false,
      sourceUrl: bodaccQueryUrl(siren, base),
      sourceDate: '',
      checkedAt: text(checkedAt) || new Date().toISOString(),
      reason: text(reason) || 'Vérification BODACC indisponible',
      evidence: [],
    };
  }

  return {
    ACTIVE,
    normalizeSiren,
    normalizeSiret,
    normalizeDepartment,
    departmentsFromValue,
    establishmentDepartment,
    isActiveEstablishment,
    establishmentAddress,
    establishmentCommune,
    establishmentPostal,
    localEstablishment,
    filterResultsByGeography,
    localDisplay,
    headquartersDisplay,
    parseJudgment,
    classifyBodacc,
    bodaccQueryUrl,
    unknownCheck,
  };
});
