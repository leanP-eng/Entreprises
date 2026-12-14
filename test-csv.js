const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('registre-entreprises.html', 'utf8');
const start = html.indexOf('function csvEscape(v){');
const end = html.indexOf("document.getElementById('btnExport').addEventListener", start);
assert.ok(start > 0 && end > start);
let output;
class CaptureBlob { constructor(parts) { output = parts.join(''); } }
const elements = {
  maxDirigeants: { value: '0' }, includeRawJson: { checked: false }
};
const context = {
  allResults: [{ siren: '440271344' }],
  window: { nixEnrichment: { '440271344': { site: 'https://example.fr',
    phone: '05 00 00 00 00', email: 'contact@example.fr', status: 'Confirmé' } } },
  selectedColumns: () => ['siren'], EXPORT_BASE_COLUMNS: [['siren','SIREN']],
  EXPORT_ACTIVITY_COLUMNS: [], EXPORT_ADDRESS_COLUMNS: [], EXPORT_FINANCE_COLUMNS: [], EXPORT_QUALIF_COLUMNS: [],
  siegeOf: () => ({}), showMsg: () => { throw Error('Export refused'); },
  Blob: CaptureBlob, URL: { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} },
  document: { getElementById: id => elements[id], querySelectorAll: q => q === '#pane-export [data-col]'
    ? [{ checked: true, dataset: { col: 'siren' } }] : [],
    createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } }
};
vm.runInNewContext(html.slice(start, end) + '\nexportCsv();', context);
assert.match(output, /^\uFEFFSIREN;Site officiel;Téléphone professionnel;E-mail professionnel;/);
assert.match(output, /440271344;https:\/\/example.fr;05 00 00 00 00;contact@example.fr;/);
assert.match(output, /;Confirmé;/);
assert.ok(html.includes('async function runSearch()'));
assert.ok(html.includes('async function openEtablissementsModal'));
console.log('OK: export CSV initial conservé avec colonnes enrichies ; fonctions recherche et établissements présentes.');
