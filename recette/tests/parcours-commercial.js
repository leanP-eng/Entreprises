'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {
  ARTIFACTS, api, loadPlaywright, mockState, newPage, startEnvironment, stopChild,
} = require('./harness');
const { baseSet } = require('./fixtures');
const {
  addSelectionToList, installSearchMock, listCompanies, loadApp, selectList, selectResults,
  transferSelection, runSearch,
} = require('./ui-helpers');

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
    await selectResults(page, ['222222222']);
    await addSelectionToList(page);

    let companies = await listCompanies();
    assert.deepEqual(companies.map(item => item.siren), ['222222222']);
    assert.match(await page.locator('#nixSummary').textContent(), /^1 sociétés/);
    assert.equal(await page.locator('#nixTransferCount').textContent(), '0 sélectionnée(s)');

    await page.waitForFunction(() => /connexion Apify vérifiée/.test(document.getElementById('nixApifyConnection').textContent));
    await selectList(page, ['222222222']);
    assert.equal(await page.locator('#nixTransferCount').textContent(), '1 sélectionnée(s)');
    assert.equal(await page.locator('#nixSendTwenty').isEnabled(), true);
    assert.equal(await page.locator('#nixEnrich').isEnabled(), true);

    await page.locator('#nixEnrich').click();
    await page.waitForFunction(() => /Recherche terminée/.test(document.getElementById('nixNotice').textContent), null, { timeout: 30000 });
    await page.waitForFunction(() => /À vérifier/.test(document.querySelector('#nixBody').textContent));
    assert.match(await page.locator('#nixBody').textContent(), /1 résultat\(s\) lié\(s\) au SIREN/);

    await page.locator('button[data-review="222222222"]').click();
    await page.locator('#nixReview').waitFor({ state: 'visible' });
    assert.ok(await page.locator('#nixCandidates a[href="https://example.test/fiche/222222222"]').count() >= 1);
    await page.locator('#nixReviewForm select[name="status"]').selectOption({ label: 'Confirmé' });
    await page.locator('#nixReviewForm button[type="submit"]').click();
    await page.waitForFunction(() => document.getElementById('nixReviewError').textContent.length > 0);
    assert.match(await page.locator('#nixReviewError').textContent(), /vérifiez|URL source/i);

    await page.locator('#nixReviewForm select[name="status"]').selectOption({ label: 'Confirmé' });
    await page.locator('#nixReviewForm input[name="site"]').fill('https://beta.example');
    await page.locator('#nixReviewForm input[name="siteSource"]').fill('https://example.test/fiche/222222222');
    await page.locator('#nixReviewForm input[name="phone"]').fill('05 00 00 00 00');
    await page.locator('#nixReviewForm input[name="phoneSource"]').fill('https://example.test/fiche/222222222');
    await page.locator('#nixReviewForm input[name="email"]').fill('contact@beta.example');
    await page.locator('#nixReviewForm input[name="emailSource"]').fill('https://example.test/fiche/222222222');
    await page.locator('#nixReviewForm input[name="identitySource"]').fill('https://example.test/fiche/222222222');
    await page.locator('#nixReviewForm input[name="identityCheck"]').fill('SIREN 222222222, BETA, TOULOUSE vérifiés');
    await page.locator('#nixReviewForm textarea[name="notes"]').fill('Recette commerciale isolée');
    await page.locator('#nixReviewForm button[type="submit"]').click();
    await page.waitForFunction(() => document.getElementById('nixReview').style.display === 'none');
    await page.waitForFunction(() => /Confirmé/.test(document.querySelector('#nixBody').textContent));

    companies = await listCompanies();
    assert.equal(companies[0].enrichment.status, 'Confirmé');

    await selectList(page, ['222222222']);
    assert.equal(await page.locator('#nixTransferCount').textContent(), '1 sélectionnée(s)');
    await transferSelection(page);
    await page.waitForFunction(() => /Twenty : 1 créée/.test(document.getElementById('nixNotice').textContent));
    assert.match(await page.locator('#nixTwentyResult').textContent(), /Créée/);
    assert.equal(await page.locator('#nixTransferCount').textContent(), '0 sélectionnée(s)');
    assert.equal(await page.locator('#nixSendTwenty').isDisabled(), true);

    const twenty = await mockState('twenty');
    assert.equal(twenty.created.length, 1);
    const payload = twenty.created[0];
    assert.equal(payload.sirenVotria, '222222222');
    assert.equal(payload.name, 'BETA');
    assert.equal(payload.statutCommercial, 'A_CONTACTER');
    assert.equal(payload.statutVerificationVotria, 'CONFIRME');
    assert.equal(payload.siteVotriaBrut, 'https://beta.example/');
    assert.equal(payload.telephoneVotriaBrut, '05 00 00 00 00');
    assert.equal(payload.emailVotriaBrut, 'contact@beta.example');
    assert.equal(payload.sourceSiteVotria, 'https://example.test/fiche/222222222');
    assert.equal(payload.controleIdentiteVotria, 'SIREN 222222222, BETA, TOULOUSE vérifiés');
    assert.match(await page.locator('#nixBody').textContent(), /Présente/);

    companies = await listCompanies();
    assert.ok(companies[0].twenty?.id);
    assert.equal(companies[0].twenty.status, 'created');

    await page.reload();
    await page.waitForFunction(() => {
      const summary = document.getElementById('nixSummary');
      return summary && !/Chargement/.test(summary.textContent);
    });
    assert.match(await page.locator('#nixBody').textContent(), /Présente/);

    await selectList(page, ['222222222']);
    await transferSelection(page);
    await page.waitForFunction(() => /Twenty : 0 créée\(s\), 1 déjà présente/.test(document.getElementById('nixNotice').textContent));
    assert.match(await page.locator('#nixTwentyResult').textContent(), /Déjà présente/);
    const twentyAfter = await mockState('twenty');
    assert.equal(twentyAfter.created.length, 1);
    assert.equal((await api('/api/companies')).body.companies.length, 1);

    await page.screenshot({ path: path.join(ARTIFACTS, 'parcours-commercial.png'), fullPage: true });
    console.log('OK: recherche -> selection -> ajout selectionne -> Ma liste -> enrichissement -> revue -> Twenty -> statut -> doublon');
  } finally {
    await context.close();
    await browser.close();
    await stopChild(env.app);
    await stopChild(env.mocks);
  }
}

main().catch(error => {
  console.error('ECHEC: parcours commercial');
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
