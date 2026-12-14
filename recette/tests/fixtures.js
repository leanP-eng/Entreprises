'use strict';

function establishment(siren, index, overrides = {}) {
  return {
    siret: `${siren}${String(index).padStart(5, '0')}`,
    code_postal: '31000',
    libelle_commune: 'TOULOUSE',
    commune: 'TOULOUSE',
    departement: '31',
    etat_administratif: 'A',
    est_siege: false,
    adresse: `${index} RUE DE TEST 31000 TOULOUSE`,
    ...overrides,
  };
}

function company(overrides = {}) {
  const siren = overrides.siren || '111111111';
  const name = overrides.nom_complet || overrides.nom_raison_sociale || `ENTREPRISE ${siren}`;
  const commune = overrides.commune || 'TOULOUSE';
  const department = overrides.departement || '31';
  const postal = overrides.postal || '31000';
  return {
    siren,
    nom_complet: name,
    nom_raison_sociale: name,
    sigle: '',
    activite_principale: overrides.activite_principale || '62.01Z',
    categorie_entreprise: 'PME',
    nature_juridique: '5710',
    etat_administratif: 'A',
    tranche_effectif_salarie: '12',
    nombre_etablissements: overrides.nombre_etablissements || 1,
    siege: {
      siret: `${siren}00001`,
      code_postal: postal,
      libelle_commune: commune,
      commune,
      departement: department,
      etat_administratif: 'A',
      est_siege: true,
      adresse: `1 RUE ${name} ${postal} ${commune}`,
    },
    matching_etablissements: overrides.matching_etablissements || [],
    dirigeants: [],
    finances: {},
    ...overrides,
  };
}

function baseSet() {
  return [
    company({ siren: '111111111', nom_complet: 'ALPHA' }),
    company({ siren: '222222222', nom_complet: 'BETA' }),
    company({ siren: '333333333', nom_complet: 'GAMMA' }),
  ];
}

function geoSet() {
  return [
    company({ siren: '111111111', nom_complet: 'ALPHA 31' }),
    company({
      siren: '222222222',
      nom_complet: 'BETA 83 SEULEMENT',
      commune: 'TOULON',
      departement: '83',
      postal: '83000',
    }),
    company({
      siren: '333333333',
      nom_complet: 'GAMMA SIEGE 75 LOCAL 31',
      commune: 'PARIS',
      departement: '75',
      postal: '75001',
      nombre_etablissements: 2,
      matching_etablissements: [
        establishment('333333333', 2, { libelle_commune: 'LESPINASSE', commune: 'LESPINASSE', code_postal: '31150' }),
      ],
    }),
  ];
}

function withEstablishments() {
  return [
    company({
      siren: '111111111',
      nom_complet: 'ALPHA ETABLISSEMENTS',
      nombre_etablissements: 2,
      matching_etablissements: [
        establishment('111111111', 2),
        establishment('111111111', 3, { etat_administratif: 'F', libelle_commune: 'TOULON', commune: 'TOULON', code_postal: '83000', departement: '83' }),
      ],
    }),
  ];
}

function many(count) {
  return Array.from({ length: count }, (_, index) => {
    const siren = String(100000000 + index + 1);
    return company({ siren, nom_complet: `SOCIETE ${String(index + 1).padStart(2, '0')}` });
  });
}

module.exports = { baseSet, company, establishment, geoSet, many, withEstablishments };
