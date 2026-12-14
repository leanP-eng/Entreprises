'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {
  ARTIFACTS, api, blockBodacc, loadPlaywright, mockState, newPage, setTwentyFail,
  startEnvironment, stopChild,
} = require('./harness');
const { baseSet } = require('./fixtures');
const {
  addSelectionToList, installSearchMock, listCompanies, loadApp, runSearch, selectList, selectResults,
  transferSelection,
} = require('./ui-helpers');

function seededCompany(siren, name, procedure, prospectable) {
  return {
    siren,
    name,
    naf: '62.01Z',
    commune: 'TOULOUSE',
    postal: '31000',
    local_commune: 'TOULOUSE',
    local_postal: '31000',
    local_department: '31',
    local_address: `1 RUE ${name} 31000 TOULOUSE`,
    siret: `${siren}00001`,
    headquarters: {
      siret: `${siren}00001`,
      commune: 'TOULOUSE',
      postal: '31000',
      department: '31',
      address: `1 RUE ${name} 31000 TOULOUSE`,
    },
    enrichment: { status: 'Non recherché' },
    candidates: [],
    procedure,
    prospectable,
  };
}

function clearProcedure() {
  return {
    status: 'NONE',
    procedure: '',
    label: 'Aucune procédure collective en cours identifiée',
    message: 'Aucune procédure collective en cours identifiée',
    prospectable: true,
    sourceUrl: 'https://example.test/bodacc/none',
    sourceDate: '',
    checkedAt: new Date().toISOString(),
    evidence: [],
  };
}

function ongoingProcedure() {
  return {
    status: 'ONGOING',
    procedure: 'Liquidation judiciaire',
    label: 'Liquidation judiciaire',
    message: 'Difficulté financière documentée : Liquidation judiciaire',
    prospectable: false,
    sourceUrl: 'https://example.test/bodacc/blocked',
    sourceDate: '2024-01-01',
    checkedAt: new Date().toISOString(),
    evidence: [],
  };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
  let env = await startEnvironment();
  const chromium = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const { context, page } = await newPage(browser);
  page.on('dialog', dialog => dialog.accept());
  const search = installSearchMock(page);
  try {
    await loadApp(page);
    search.results = baseSet();
    await runSearch(page, { q: 'test', expectRows: 3 });
    await blockBodacc('333333333');
    await page.locator('#resultSelectNone').click();
    await selectResults(page, ['333333333']);
    await addSelectionToList(page);
    await page.waitForFunction(() => /ajoutée\(s\)/.test(document.getElementById('nixNotice').textContent));
    assert.match(await page.locator('#nixProcedureWarnings').textContent(), /Difficulté financière documentée/);
    assert.equal((await listCompanies()).length, 0);

    await blockBodacc('');
    await page.locator('#resultSelectNone').click();
    await selectResults(page, ['111111111', '222222222']);
    await addSelectionToList(page);
    await page.waitForFunction(() => /^2 sociétés/.test(document.getElementById('nixSummary').textContent));

    await setTwentyFail(true);
    await selectList(page, ['111111111']);
    await transferSelection(page);
    await page.waitForFunction(() => /1 erreur\(s\)/.test(document.getElementById('nixNotice').textContent));
    assert.match(await page.locator('#nixTwentyResult').textContent(), /Erreur/);
    assert.equal((await mockState('twenty')).created.length, 0);
    assert.equal((await listCompanies()).length, 2);
    assert.equal((await listCompanies()).find(item => item.siren === '111111111').twenty, undefined);
    await setTwentyFail(false);

    assert.equal((await api('/api/twenty/transfer', 'POST', { sirens: [] })).status, 400);
    assert.equal((await api('/api/twenty/transfer', 'POST', {
      sirens: Array.from({ length: 101 }, (_, index) => String(900000000 + index)),
    })).status, 400);
    assert.equal((await api('/api/twenty/transfer', 'POST', { sirens: ['999999999'] })).status, 400);

    await stopChild(env.app);
    await stopChild(env.mocks);
    await sleep(300);
    env = await startEnvironment({
      companies: [seededCompany('777777777', 'SOCIETE BLOQUEE', ongoingProcedure(), false)],
    });
    await loadApp(page);
    await page.waitForFunction(() => /^1 sociétés/.test(document.getElementById('nixSummary').textContent));
    await selectList(page, ['777777777']);
    await transferSelection(page);
    await page.waitForFunction(() => /1 bloquée\(s\)/.test(document.getElementById('nixNotice').textContent));
    assert.match(await page.locator('#nixTwentyResult').textContent(), /Bloquée/);
    assert.equal((await mockState('twenty')).created.length, 0);
    assert.equal((await listCompanies())[0].twenty, undefined);

    await stopChild(env.app);
    await stopChild(env.mocks);
    await sleep(300);
    env = await startEnvironment({
      companies: [seededCompany('888888888', 'SOCIETE NORMALE', clearProcedure(), true)],
      twentyBase: 'http://127.0.0.1:3299',
    });
    await loadApp(page);
    await page.waitForFunction(() => /^1 sociétés/.test(document.getElementById('nixSummary').textContent));
    await selectList(page, ['888888888']);
    await transferSelection(page);
    await page.waitForFunction(() => /Transfert Twenty non effectué/.test(document.getElementById('nixNotice').textContent));
    assert.match(await page.locator('#nixTwentyResult').textContent(), /Transfert Twenty impossible/);

    await stopChild(env.app);
    await stopChild(env.mocks);
    await sleep(300);
    env = await startEnvironment({
      companies: [seededCompany('888888888', 'SOCIETE NORMALE', clearProcedure(), true)],
      twentyToken: '',
    });
    await loadApp(page);
    await page.waitForFunction(() => /^1 sociétés/.test(document.getElementById('nixSummary').textContent));
    await selectList(page, ['888888888']);
    assert.equal(await page.locator('#nixSendTwenty').isDisabled(), true);
    assert.equal((await api('/api/twenty/transfer', 'POST', { sirens: ['888888888'] })).status, 503);

    await page.screenshot({ path: path.join(ARTIFACTS, 'twenty-erreurs.png'), fullPage: true });
    console.log('OK: blocage procedure, erreur Twenty, limites 0/101/absente, transfert bloque, connexion refusee, cle absente');
  } finally {
    await context.close();
    await browser.close();
    await stopChild(env.app);
    await stopChild(env.mocks);
  }
}

main().catch(error => {
  console.error('ECHEC: cas erreurs Twenty');
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
