'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {
  ARTIFACTS, loadPlaywright, newPage, startEnvironment, stopChild,
} = require('./harness');
const { baseSet } = require('./fixtures');
const { installSearchMock, loadApp, resetApp, runSearch } = require('./ui-helpers');

async function main() {
  const env = await startEnvironment();
  const chromium = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const { context, page } = await newPage(browser);
  const search = installSearchMock(page);
  try {
    await loadApp(page);
    search.results = baseSet();
    await page.locator('.chip[data-key="region"][data-val="84"]').click();
    await page.locator('.chip[data-key="categorie_entreprise"][data-val="PME"]').click();
    await page.locator('input[data-key="tranche_effectif_salarie"][data-val="12"]').check();
    await page.locator('input[data-key="section_activite_principale"][data-val="G"]').check();
    await page.locator('.tab-btn[data-tab="financier"]').click();
    await page.locator('input[data-key="ca_minimum"]').fill('100000');
    await page.locator('input[data-key="resultat_net_min"]').fill('1000');
    await page.locator('input[data-key="effectif_min"]').fill('10');
    await page.locator('.tab-btn[data-tab="personnes"]').click();
    await page.locator('input[data-key="nom_personne"]').fill('DUPONT');
    await page.locator('input[data-key="prenoms_personne"]').fill('JEAN');
    await page.locator('.tab-btn[data-tab="qualifications"]').click();
    await page.locator('select[data-key="est_bio"]').selectOption('true');
    await page.locator('input[data-key="id_rge"]').fill('RGE123');
    await runSearch(page, { expectRows: 3 });
    const url = new URL(search.urls[search.urls.length - 1]);
    assert.equal(url.searchParams.get('ca_min'), '100000');
    assert.equal(url.searchParams.get('resultat_net_min'), '1000');
    assert.equal(url.searchParams.get('effectif_min'), '10');
    assert.equal(url.searchParams.get('est_bio'), 'true');
    assert.equal(url.searchParams.get('id_rge'), 'RGE123');
    assert.equal(url.searchParams.get('nom_personne'), 'DUPONT');
    assert.equal(url.searchParams.get('prenoms_personne'), 'JEAN');
    assert.equal(url.searchParams.get('region'), '84');
    assert.equal(url.searchParams.get('categorie_entreprise'), 'PME');
    assert.equal(url.searchParams.get('tranche_effectif_salarie'), '12');
    assert.equal(url.searchParams.get('section_activite_principale'), 'G');

    await page.locator('#resultSelectPage').click();
    assert.equal(await page.locator('#resultDeleteSelected').isEnabled(), true);
    await page.locator('#resultSelectNone').click();
    assert.equal(await page.locator('#resultDeleteSelected').isDisabled(), true);

    await page.locator('#btnReset').click();
    assert.equal(await page.locator('input[data-key="ca_minimum"]').inputValue(), '');
    assert.equal(await page.locator('input[data-key="nom_personne"]').inputValue(), '');
    assert.equal(await page.locator('.chip[data-key="region"].on').count(), 0);
    assert.equal(await page.locator('input[data-key="tranche_effectif_salarie"][data-val="12"]').isChecked(), false);
    assert.equal(await page.locator('input[data-key="section_activite_principale"][data-val="G"]').isChecked(), false);

    await resetApp(page);
    search.results = baseSet();
    await runSearch(page, { q: 'test', expectRows: 3 });
    const cleanUrl = new URL(search.urls[search.urls.length - 1]);
    assert.equal(cleanUrl.searchParams.get('ca_min'), null);
    assert.equal(cleanUrl.searchParams.get('nom_personne'), null);
    assert.equal(cleanUrl.searchParams.get('region'), null);

    await page.screenshot({ path: path.join(ARTIFACTS, 'filtres-complets.png'), fullPage: true });
    console.log('OK: filtres financiers, qualifications, dirigeants, region, categorie, effectif, section, reset et selection de page');
  } finally {
    await context.close();
    await browser.close();
    await stopChild(env.app);
    await stopChild(env.mocks);
  }
}

main().catch(error => {
  console.error('ECHEC: filtres complets');
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
