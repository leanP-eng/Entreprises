'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  ARTIFACTS, api, loadPlaywright, newPage, startEnvironment, stopChild,
} = require('./harness');
const { baseSet, withEstablishments } = require('./fixtures');
const {
  addSelectionToList, installSearchMock, loadApp, resetApp, runSearch, selectResults,
} = require('./ui-helpers');

async function downloadCsv(page, selector, name) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator(selector).click(),
  ]);
  const target = path.join(ARTIFACTS, `${name}-${Date.now()}.csv`);
  await download.saveAs(target);
  return { path: target, text: fs.readFileSync(target, 'utf8') };
}

async function main() {
  const env = await startEnvironment();
  const chromium = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const { context, page } = await newPage(browser);
  page.on('dialog', dialog => dialog.accept());
  const search = installSearchMock(page);
  try {
    await loadApp(page);
    search.results = baseSet();
    await runSearch(page, { q: 'test', expectRows: 3 });
    const resultsCsv = await downloadCsv(page, '#btnExport', 'resultats');
    assert.ok(resultsCsv.text.startsWith('\uFEFFSIREN;Nom complet;'));
    const resultsLines = resultsCsv.text.split(/\r?\n/).filter(Boolean);
    assert.equal(resultsLines.length, 4);
    assert.match(resultsCsv.text, /111111111/);
    assert.match(resultsCsv.text, /222222222/);
    assert.match(resultsCsv.text, /333333333/);

    await page.locator('#resultsBody details summary').first().click();
    assert.match(await page.locator('#resultsBody details pre').first().textContent(), /111111111/);

    await resetApp(page);
    search.results = withEstablishments();
    await runSearch(page, { q: 'alpha', expectRows: 1 });
    await page.locator('button[data-etab-idx="0"]').click();
    await page.locator('#etabOverlay').waitFor({ state: 'visible' });
    await page.locator('#etabToolbar').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelectorAll('#etabBody .etab-row').length === 2);
    assert.match(await page.locator('#etabSubtitle').textContent(), /2 établissement\(s\) distinct\(s\) retrouvé\(s\)/);
    await page.locator('#etabToolbar [data-etab-filter="ouverts"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#etabBody .etab-row').length === 1);
    await page.locator('#etabToolbar [data-etab-filter="tous"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#etabBody .etab-row').length === 2);
    const etabCsv = await downloadCsv(page, '#etabExportBtn', 'etablissements');
    assert.ok(etabCsv.text.startsWith('\uFEFFsiret;enseigne;adresse;code_postal;commune;'));
    assert.equal(etabCsv.text.split(/\r?\n/).filter(Boolean).length, 3);
    assert.match(etabCsv.text, /11111111100002/);
    await page.locator('#etabClose').click();

    await resetApp(page);
    search.results = baseSet();
    await runSearch(page, { q: 'test', expectRows: 3 });
    await selectResults(page, ['111111111', '222222222']);
    await addSelectionToList(page);
    await page.waitForFunction(() => /^2 sociétés/.test(document.getElementById('nixSummary').textContent));
    assert.match(await page.locator('#nixBody').textContent(), /Aucune procédure en cours identifiée/);
    const listCsv = await downloadCsv(page, '#nixExport', 'ma-liste');
    assert.ok(listCsv.text.startsWith('\uFEFFsiren;name;commune;naf;status;'));
    assert.equal(listCsv.text.split(/\r?\n/).filter(Boolean).length, 3);
    assert.match(listCsv.text, /111111111/);
    assert.match(listCsv.text, /222222222/);
    assert.match(listCsv.text, /Aucune procédure collective en cours identifiée/);

    const review = await api('/api/review', 'POST', {
      siren: '111111111',
      enrichment: {
        status: 'Confirmé',
        site: 'https://alpha.example',
        siteSource: 'https://example.test/fiche/111111111',
        identitySource: 'https://example.test/fiche/111111111',
        identityCheck: 'SIREN 111111111 vérifié',
      },
    });
    assert.equal(review.status, 200);
    await page.reload();
    await loadApp(page);
    const enrichedCsv = await downloadCsv(page, '#nixExport', 'ma-liste-enrichie');
    assert.match(enrichedCsv.text, /https:\/\/alpha\.example/);
    assert.match(enrichedCsv.text, /Confirmé/);

    await page.screenshot({ path: path.join(ARTIFACTS, 'exports-details.png'), fullPage: true });
    console.log('OK: export resultats, export Ma liste, export etablissements, fiche JSON, filtres etablissements, procedure, export enrichi');
  } finally {
    await context.close();
    await browser.close();
    await stopChild(env.app);
    await stopChild(env.mocks);
  }
}

main().catch(error => {
  console.error('ECHEC: exports et details');
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
