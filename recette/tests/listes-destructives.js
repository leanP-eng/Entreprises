'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {
  ARTIFACTS, loadPlaywright, newPage, startEnvironment, stopChild,
} = require('./harness');
const { baseSet } = require('./fixtures');
const {
  addSelectionToList, installSearchMock, listCompanies, loadApp, runSearch, selectList, selectResults,
} = require('./ui-helpers');

function waitListCount(page, count) {
  return page.waitForFunction(expected => {
    const summary = document.getElementById('nixSummary');
    return summary && new RegExp(`^${expected} sociétés`).test(summary.textContent);
  }, count);
}

function waitResultRows(page, count) {
  return page.waitForFunction(expected => {
    if (expected === 0) return document.getElementById('results-section').style.display === 'none';
    return document.querySelectorAll('#resultsBody tr').length === expected;
  }, count);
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
    await selectResults(page, ['111111111', '222222222']);
    await addSelectionToList(page);
    await waitListCount(page, 2);
    assert.equal((await listCompanies()).length, 2);
    assert.equal(await page.locator('#nixTransferCount').textContent(), '0 sélectionnée(s)');

    await page.locator('#resultSelectNone').click();
    await selectResults(page, ['333333333']);
    assert.equal(await page.locator('#resultDeleteSelected').isEnabled(), true);
    await page.locator('#resultDeleteSelected').click();
    await waitResultRows(page, 2);
    await waitListCount(page, 2);

    await page.locator('button[data-res-delete="111111111"]').click();
    await waitResultRows(page, 1);
    await waitListCount(page, 2);

    await page.locator('#resultClear').click();
    await waitResultRows(page, 0);
    await waitListCount(page, 2);
    assert.equal(await page.locator('#resultClear').isDisabled(), true);

    await page.locator('#nixSelectPage').check();
    assert.equal(await page.locator('#nixTransferCount').textContent(), '2 sélectionnée(s)');
    assert.equal(await page.locator('#nixDeleteSelected').isEnabled(), true);
    await page.locator('#nixSelectPage').uncheck();
    assert.equal(await page.locator('#nixTransferCount').textContent(), '0 sélectionnée(s)');
    await page.locator('#nixSelectAll').click();
    assert.equal(await page.locator('#nixTransferCount').textContent(), '2 sélectionnée(s)');
    await page.locator('#nixSelectNone').click();
    assert.equal(await page.locator('#nixTransferCount').textContent(), '0 sélectionnée(s)');

    await selectList(page, ['111111111']);
    await page.locator('#nixDeleteSelected').click();
    await waitListCount(page, 1);
    assert.deepEqual((await listCompanies()).map(item => item.siren), ['222222222']);

    await page.locator('button[data-delete="222222222"]').click();
    await waitListCount(page, 0);
    assert.equal(await page.locator('#nixClear').isDisabled(), true);

    search.results = baseSet();
    await runSearch(page, { q: 'test', expectRows: 3 });
    await selectResults(page, ['111111111', '222222222']);
    await addSelectionToList(page);
    await waitListCount(page, 2);
    await page.locator('#nixClear').click();
    await waitListCount(page, 0);
    assert.equal((await listCompanies()).length, 0);
    assert.equal(await page.locator('#resultsBody tr').count(), 3);

    await page.locator('#resultSelectNone').click();
    await selectResults(page, ['111111111']);
    await addSelectionToList(page);
    await waitListCount(page, 1);
    await addSelectionToList(page);
    await page.waitForFunction(() => /0 entreprise\(s\) ajoutée\(s\)/.test(document.getElementById('nixNotice').textContent));
    await waitListCount(page, 1);
    assert.deepEqual((await listCompanies()).map(item => item.siren), ['111111111']);

    await page.reload();
    await loadApp(page);
    await waitListCount(page, 1);
    assert.match(await page.locator('#nixBody').textContent(), /ALPHA/);

    await page.locator('button[data-delete="111111111"]').click();
    await waitListCount(page, 0);

    await page.screenshot({ path: path.join(ARTIFACTS, 'listes-destructives.png'), fullPage: true });
    console.log('OK: selections, suppressions individuelles/groupees, vidages independants, dedup SIREN, persistance');
  } finally {
    await context.close();
    await browser.close();
    await stopChild(env.app);
    await stopChild(env.mocks);
  }
}

main().catch(error => {
  console.error('ECHEC: listes destructives');
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
