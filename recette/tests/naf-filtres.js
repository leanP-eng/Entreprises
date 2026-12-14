'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {
  ARTIFACTS, loadPlaywright, newPage, startEnvironment, stopChild,
} = require('./harness');
const { baseSet, company, geoSet, many } = require('./fixtures');
const {
  addNaf, installSearchMock, loadApp, resetApp, runSearch,
} = require('./ui-helpers');

async function main() {
  const env = await startEnvironment();
  const chromium = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const { context, page } = await newPage(browser);
  const search = installSearchMock(page);
  try {
    await loadApp(page);

    await addNaf(page, '62.01Z');
    assert.match(await page.locator('#nafSelected').textContent(), /62\.01Z/);
    await addNaf(page, 'Programmation informatique');
    assert.equal(await page.locator('#nafSelected .chip').count(), 1);
    await page.locator('#nafInput').fill('boulangerie');
    await page.waitForSelector('#nafSuggestions .naf-option');
    const suggestions = await page.locator('#nafSuggestions .naf-option').count();
    assert.ok(suggestions > 0);
    await page.locator('#nafSuggestions .naf-option').first().click();
    assert.equal(await page.locator('#nafSelected .chip').count(), 2);
    search.results = baseSet();
    await runSearch(page, { q: 'test', expectRows: 3 });
    const nafUrl = new URL(search.urls[search.urls.length - 1]);
    assert.ok(nafUrl.searchParams.get('activite_principale').includes('62.01Z'));
    await page.locator('#btnReset').click();
    assert.equal(await page.locator('#nafSelected .chip').count(), 0);
    assert.equal(await page.locator('input[data-key="q"]').inputValue(), '');
    await page.locator('#nafInput').fill('99.99Z');
    await page.locator('#nafInput').press('Enter');
    await page.waitForFunction(() => /Code NAF inconnu/.test(document.getElementById('nafSuggestions').textContent));

    await resetApp(page);
    search.results = geoSet();
    await runSearch(page, { q: 'test', department: '31', expectRows: 2 });
    const geoText = await page.locator('#resultsBody').textContent();
    assert.match(geoText, /ALPHA 31/);
    assert.match(geoText, /GAMMA SIEGE 75 LOCAL 31/);
    assert.doesNotMatch(geoText, /BETA 83 SEULEMENT/);
    assert.match(await page.locator('#messages').textContent(), /1 résultat\(s\) écarté\(s\)/);
    const geoUrl = new URL(search.urls[search.urls.length - 1]);
    assert.equal(geoUrl.searchParams.get('departement'), '31');

    await resetApp(page);
    search.results = baseSet();
    await runSearch(page, { q: 'test', etat: 'A', nature: '5710', expectRows: 3 });
    const adminUrl = new URL(search.urls[search.urls.length - 1]);
    assert.equal(adminUrl.searchParams.get('etat_administratif'), 'A');
    assert.equal(adminUrl.searchParams.get('nature_juridique'), '5710');

    await resetApp(page);
    search.results = many(45);
    await runSearch(page, { q: 'test', maxResults: 25, expectRows: 20 });
    assert.equal((await page.locator('#stampCount').textContent()).trim(), '25');
    assert.match(await page.locator('#messages').textContent(), /Limite de 25 résultats atteinte/);
    assert.match(await page.locator('#pgLabel').textContent(), /page 1\/2/);

    await resetApp(page);
    search.results = many(45);
    await runSearch(page, { q: 'test', maxResults: 1000, expectRows: 20 });
    assert.match(await page.locator('#pgLabel').textContent(), /page 1\/3/);
    await page.locator('#pgNext').click();
    await page.waitForFunction(() => /page 2\/3/.test(document.getElementById('pgLabel').textContent));
    assert.equal(await page.locator('#resultsBody tr').count(), 20);
    await page.locator('#pgNext').click();
    await page.waitForFunction(() => /page 3\/3/.test(document.getElementById('pgLabel').textContent));
    assert.equal(await page.locator('#resultsBody tr').count(), 5);
    await page.locator('#resultSelectPageBox').check();
    assert.equal(await page.locator('#resultDeleteSelected').isEnabled(), true);
    await page.locator('#resultSelectAll').click();
    assert.equal(await page.locator('#resultDeleteSelected').isEnabled(), true);
    await page.locator('#resultSelectNone').click();
    assert.equal(await page.locator('#resultDeleteSelected').isDisabled(), true);

    await resetApp(page);
    search.results = baseSet();
    await runSearch(page, { q: 'test', expectRows: 3 });
    search.results = [baseSet()[1], company({ siren: '444444444', nom_complet: 'DELTA' })];
    await runSearch(page, { q: 'test', append: true, expectRows: 4 });
    search.results = [
      company({ siren: '555555555', nom_complet: 'EPSILON' }),
      company({ siren: '666666666', nom_complet: 'ZETA' }),
    ];
    await runSearch(page, { q: 'test', append: false, expectRows: 2 });
    const finalText = await page.locator('#resultsBody').textContent();
    assert.match(finalText, /EPSILON/);
    assert.match(finalText, /ZETA/);
    assert.doesNotMatch(finalText, /ALPHA/);

    await page.screenshot({ path: path.join(ARTIFACTS, 'naf-filtres.png'), fullPage: true });
    console.log('OK: NAF code/libelle/suggestions/invalide, filtres geo/admin/juridique, pagination/limite, cumul/remplacement, reset');
  } finally {
    await context.close();
    await browser.close();
    await stopChild(env.app);
    await stopChild(env.mocks);
  }
}

main().catch(error => {
  console.error('ECHEC: NAF et filtres');
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
