'use strict';

const { api, baseUrl, resetAll } = require('./harness');

function installSearchMock(page) {
  const state = { results: [], urls: [] };
  page.route('https://recherche-entreprises.api.gouv.fr/**', route => {
    const requestUrl = route.request().url();
    state.urls.push(requestUrl);
    const url = new URL(requestUrl);
    const pageNumber = Number(url.searchParams.get('page') || '1');
    const perPage = Number(url.searchParams.get('per_page') || '25');
    const start = (pageNumber - 1) * perPage;
    const results = state.results.slice(start, start + perPage);
    const totalPages = Math.max(1, Math.ceil(state.results.length / perPage));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        results,
        total_pages: totalPages,
        total_results: state.results.length,
      }),
    });
  });
  return state;
}

async function loadApp(page) {
  await page.goto(baseUrl());
  await page.waitForFunction(() => {
    const summary = document.getElementById('nixSummary');
    return summary && !/Chargement/.test(summary.textContent);
  });
}

async function resetApp(page) {
  await resetAll();
  await loadApp(page);
}

async function addNaf(page, value) {
  await page.locator('#nafInput').fill(value);
  await page.locator('#nafInput').press('Enter');
}

async function runSearch(page, options = {}) {
  if (options.q !== undefined && options.q !== null) {
    await page.locator('input[data-key="q"]').fill(String(options.q));
  }
  if (options.department !== undefined) {
    await page.locator('input[data-key="departement"]').fill(String(options.department));
  }
  if (options.nature !== undefined) {
    await page.locator('input[data-key="nature_juridique"]').fill(String(options.nature));
  }
  if (options.etat !== undefined) {
    await page.locator('select[data-key="etat_administratif"]').selectOption(String(options.etat));
  }
  if (options.maxResults !== undefined) {
    await page.locator('#maxResults').fill(String(options.maxResults));
  }
  if (options.append !== undefined) {
    const box = page.locator('#appendResults');
    if (options.append) await box.check(); else await box.uncheck();
  }
  if (options.naf !== undefined) {
    await addNaf(page, options.naf);
  }
  await page.locator('#btnSearch').click();
  await page.waitForFunction(() => !document.getElementById('btnSearch').disabled);
  if (options.expectRows !== undefined) {
    await page.waitForFunction(expected => {
      const rows = document.querySelectorAll('#resultsBody tr').length;
      const section = document.getElementById('results-section');
      return expected === 0 ? section.style.display === 'none' : rows === expected;
    }, options.expectRows);
  }
}

async function listCompanies() {
  return (await api('/api/companies')).body.companies;
}

async function selectResults(page, sirens) {
  for (const siren of sirens) {
    await page.locator(`input[data-res-select="${siren}"]`).check();
  }
}

async function selectList(page, sirens) {
  for (const siren of sirens) {
    await page.locator(`input[data-select="${siren}"]`).check();
  }
}

async function addSelectionToList(page) {
  await page.getByRole('button', { name: 'Ajouter à ma liste' }).click();
  await page.waitForFunction(() => /ajoutée\(s\) à votre liste/.test(document.getElementById('nixNotice').textContent));
}

async function transferSelection(page) {
  await page.getByRole('button', { name: 'Envoyer vers Twenty' }).click();
  await page.waitForFunction(() => /Twenty :|Transfert Twenty non effectué/.test(document.getElementById('nixNotice').textContent));
}

function rowFor(page, siren) {
  return page.locator(`#nixBody tr:has-text("${siren}")`);
}

function resultRowFor(page, siren) {
  return page.locator(`#resultsBody tr:has-text("${siren}")`);
}

module.exports = {
  addNaf,
  addSelectionToList,
  installSearchMock,
  listCompanies,
  loadApp,
  resetApp,
  resultRowFor,
  rowFor,
  runSearch,
  selectList,
  selectResults,
  transferSelection,
};
