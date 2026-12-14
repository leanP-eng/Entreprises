'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  ARTIFACTS, api, baseUrl, loadPlaywright, newPage, resetAll, startEnvironment, stopChild,
} = require('./harness');

function company(siren, name, commune, department, postal) {
  return {
    siren,
    nom_complet: name,
    nom_raison_sociale: name,
    activite_principale: '62.01Z',
    categorie_entreprise: 'PME',
    tranche_effectif_salarie: '12',
    nombre_etablissements: 1,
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
    matching_etablissements: [],
    dirigeants: [],
  };
}

const FIXTURES = [
  company('111111111', 'ALPHA', 'TOULOUSE', '31', '31000'),
  company('222222222', 'BETA', 'TOULOUSE', '31', '31000'),
  company('333333333', 'GAMMA', 'TOULOUSE', '31', '31000'),
];

async function main() {
  const env = await startEnvironment();
  const chromium = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const { context, page } = await newPage(browser);
  try {
    await page.goto(baseUrl());
    await page.waitForFunction(() => /0 sociétés/.test(document.getElementById('nixSummary').textContent));
    await page.route('https://recherche-entreprises.api.gouv.fr/**', route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ results: FIXTURES, total_pages: 1, total_results: FIXTURES.length }),
    }));
    await page.locator('input[data-key="q"]').fill('test');
    await page.getByRole('button', { name: 'Lancer la recherche' }).click();
    await page.waitForFunction(() => document.querySelectorAll('#resultsBody tr').length === 3);
    await page.locator('input[data-res-select="222222222"]').check();
    await page.getByRole('button', { name: 'Ajouter à ma liste' }).click();
    await page.waitForFunction(() => /ajoutée\(s\) à votre liste/.test(document.getElementById('nixNotice').textContent));
    const response = await api('/api/companies');
    const sirens = response.body.companies.map(item => item.siren);
    await page.screenshot({ path: path.join(ARTIFACTS, 'add-selected.png'), fullPage: true });
    assert.deepEqual(sirens, ['222222222'], 'Seule l entreprise selectionnee doit etre ajoutee a Ma liste');
  } finally {
    await context.close();
    await browser.close();
    await stopChild(env.app);
    await stopChild(env.mocks);
  }
}

main().then(() => {
  console.log('OK: ajout de la seule entreprise selectionnee');
}).catch(error => {
  console.error('ECHEC: ajout de la seule entreprise selectionnee');
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
