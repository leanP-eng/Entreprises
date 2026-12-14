(() => {
  const $ = id => document.getElementById(id);
  const selected = new Set();
  let companies = [];
  let page = 1;
  const PAGE_SIZE = 20;
  let config = { apifyReady: false };
  let connection = { status: 'missing' };
  const canEnrich = () => config.apifyReady && connection.status === 'connected' && selected.size >= 1 && selected.size <= 10;
  const runCap = () => config.maxRunUsd;
  let reviewing = '';
  let twentyBusy = false;
  const escape = v => String(v ?? '').replace(/[&<>"']/g, c =>
    ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
  const link = (url, label) => url ? `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(label)}</a>` : '';
  const notice = message => { $('nixNotice').textContent = message; };
  const localFields = c => ({
    siret: c.siret || '',
    commune: c.local_commune || c.commune || '',
    postal: c.local_postal || c.postal || '',
    department: c.local_department || '',
    address: c.local_address || ''
  });
  const headquartersFields = c => c.headquarters || {};
  const procedureHtml = c => {
    const p = c.procedure;
    if (!p) return '<span class="proc-legacy">Non vérifiée</span>';
    const source = p.sourceUrl
      ? `<small>${link(p.sourceUrl, 'Source BODACC')}${p.sourceDate ? ` — ${escape(p.sourceDate)}` : ''}${p.checkedAt ? ` — contrôle ${escape(p.checkedAt.slice(0, 10))}` : ''}</small>`
      : '';
    if (p.status === 'ONGOING') {
      return `<span class="proc-blocked-inline">${escape(p.message || `Difficulté financière documentée : ${p.procedure || 'procédure collective'}`)}</span>${source}`;
    }
    if (p.status === 'UNKNOWN') return `<span class="proc-unknown-inline">À vérifier</span>${source}`;
    return `<span class="proc-clear">Aucune procédure en cours identifiée</span>${source}`;
  };
  function showProcedureWarnings(result) {
    const box = $('nixProcedureWarnings');
    if (!box) return;
    const blocked = result?.blocked || [];
    const unverified = result?.unverified || [];
    box.innerHTML = [
      ...blocked.map(item => `<div class="proc-blocked">${escape(item.procedure?.message || `Difficulté financière documentée : ${item.procedure?.procedure || 'procédure collective'}`)} — ${escape(item.name || item.siren)}. ${link(item.procedure?.sourceUrl, 'Source BODACC')}${item.procedure?.sourceDate ? ` — ${escape(item.procedure.sourceDate)}` : ''}</div>`),
      ...unverified.map(item => `<div class="proc-unknown">Procédure collective : À vérifier — ${escape(item.name || item.siren)}. ${link(item.procedure?.sourceUrl, 'Source BODACC')}</div>`)
    ].join('');
  }

  async function api(path, options = {}) {
    const response = await fetch(path, { credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, ...options });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `Erreur HTTP ${response.status}`);
    return body;
  }
  async function load() {
    try {
      [config, { companies }] = await Promise.all([api('/api/config'), api('/api/companies')]);
      window.nixEnrichment = Object.fromEntries(companies.map(c => [c.siren, c.enrichment || {}]));
      connection = { status: config.apifyReady ? 'checking' : 'missing' };
      render();
      if (config.apifyReady) await refreshConnection();
    } catch (e) { notice(`Liste indisponible : ${e.message}. Ouvrez l’application depuis le serveur NIX3S.`); }
  }
  function renderConnection() {
    const messages = {
      missing: 'Aucune clé Apify enregistrée sur ce PC.',
      checking: 'Clé enregistrée sur ce PC · vérification de la connexion…',
      connected: 'Clé enregistrée sur ce PC · connexion Apify vérifiée.',
      invalid: 'Clé enregistrée sur ce PC · clé refusée par Apify.',
      blocked: 'Clé enregistrée sur ce PC · connexion Apify bloquée depuis ce lancement.',
      unreachable: 'Clé enregistrée sur ce PC · Apify ne répond pas.',
      error: 'Clé enregistrée sur ce PC · Apify a refusé le contrôle de connexion.'
    };
    $('nixApifyConnection').textContent = messages[connection.status] || messages.error;
    $('nixCheckApify').disabled = !config.apifyReady || connection.status === 'checking';
    $('nixEnrich').disabled = !canEnrich();
  }
  async function refreshConnection() {
    connection = { status: 'checking' };
    renderConnection();
    try { connection = await api('/api/apify-connection'); }
    catch { connection = { status: 'unreachable' }; }
    renderConnection();
  }
  function render() {
    for (const siren of [...selected]) {
      if (!companies.some(c => c.siren === siren)) selected.delete(siren);
    }
    const totalPages = Math.max(1, Math.ceil(companies.length / PAGE_SIZE));
    if (page > totalPages) page = totalPages;
    if (page < 1) page = 1;
    const start = (page - 1) * PAGE_SIZE;
    const visible = companies.slice(start, start + PAGE_SIZE);
    const counts = { 'Confirmé': 0, 'À vérifier': 0, 'Introuvable': 0 };
    companies.forEach(c => { if (counts[c.enrichment?.status] !== undefined) counts[c.enrichment.status]++; });
    $('nixSummary').textContent = `${companies.length} sociétés · ${counts['Confirmé']} confirmées · ${counts['À vérifier']} à vérifier · ${counts['Introuvable']} introuvable(s)`;
    $('nixBody').innerHTML = visible.map(c => {
      const e = c.enrichment || {};
      const local = localFields(c);
      const hq = headquartersFields(c);
      const sources = [e.identitySource, e.siteSource, e.phoneSource, e.emailSource]
        .filter((v, i, a) => v && a.indexOf(v) === i);
      return `<tr><td><input type="checkbox" data-select="${escape(c.siren)}" aria-label="Sélectionner ${escape(c.name)}" ${selected.has(c.siren) ? 'checked' : ''}></td>
        <td class="siren">${escape(c.siren)}</td><td>${escape(c.name)}</td>
        <td><div class="local-etab"><span class="siret">${escape(local.siret || 'SIRET inconnu')}</span><br>${escape(local.address || 'adresse non renseignée')}<br>${escape(local.postal)} ${escape(local.commune)}${local.department ? ` (${escape(local.department)})` : ''}</div></td>
        <td><div class="siege-etab">${escape(hq.siret || 'SIRET inconnu')}<br>${escape(hq.address || 'adresse non renseignée')}<br>${escape(hq.postal || '')} ${escape(hq.commune || '')}${hq.department ? ` (${escape(hq.department)})` : ''}</div></td>
        <td><span class="nix-status">${escape(e.status || 'Non recherché')}</span>${c.candidates?.length ? `<small>${c.candidates.length} résultat(s) lié(s) au SIREN</small>` : ''}${c.searchedAt && !c.candidates?.length ? '<small>Aucun résultat lié au SIREN</small>' : ''}${e.verifiedAt ? `<small>${escape(e.verifiedAt)}</small>` : ''}</td>
        <td>${procedureHtml(c)}</td>
        <td>${c.twenty?.id || c.twentyId ? '<span class="twenty-present">Présente</span>' : '-'}</td>
        <td>${link(e.site, e.site ? 'Site' : '')}</td><td>${escape(e.phone)}</td><td>${e.email ? link('mailto:' + e.email, e.email) : ''}</td>
        <td>${sources.map((s, i) => link(s, `Source ${i + 1}`)).join(' · ')}</td>
        <td><button class="ghost small" data-review="${escape(c.siren)}">Vérifier</button> <button class="ghost small" data-delete="${escape(c.siren)}">Supprimer</button></td></tr>`;
    }).join('');
    $('nixPgLabel').textContent = `page ${page}/${totalPages} · ${companies.length} société(s)`;
    $('nixPgPrev').disabled = page <= 1;
    $('nixPgNext').disabled = page >= totalPages;
    updateTransferUi();
    $('nixTwentyState').textContent = config.twentyReady ? 'Clé API Twenty enregistrée côté serveur.' : 'Aucune clé API Twenty enregistrée.';
    $('nixTwentySettings').open = !config.twentyReady;
    $('nixTwentySummary').textContent = config.twentyReady ? 'Twenty CRM connecté - modifier' : 'Connecter Twenty CRM';
    $('nixApifyState').textContent = config.apifyReady
      ? 'Clé enregistrée. Aucun appel Apify n’est lancé avant votre clic sur « Enrichir ».'
      : 'Aucune clé enregistrée : l’enrichissement Apify est désactivé.';
    $('nixApifySettings').open = !config.apifyReady;
    $('nixApifySummary').textContent = config.apifyReady ? 'Clé Apify enregistrée — modifier' : 'Ajouter une clé Apify';
    renderConnection();
    if (!config.apifyReady) notice('Ajoutez votre clé Apify une seule fois ci-dessus pour activer l’enrichissement.');
  }
  function updateTransferUi() {
    const count = selected.size;
    $('nixTransferCount').textContent = `${count} sélectionnée(s)`;
    $('nixSendTwenty').disabled = count === 0 || count > 100 || twentyBusy || !config.twentyReady;
    $('nixSendTwenty').title = !config.twentyReady ? 'Clé API Twenty à configurer' : count > 100 ? 'Sélection limitée à 100 pour Twenty' : '';
    $('nixEnrich').disabled = !canEnrich();
    $('nixEnrich').textContent = `Enrichir ${count || ''} sélectionnée(s)`;
    $('nixDeleteSelected').disabled = count === 0;
    $('nixClear').disabled = companies.length === 0;
    const pageSirens = companies.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(c => c.siren);
    const onPage = pageSirens.filter(s => selected.has(s)).length;
    const box = $('nixSelectPage');
    if (box) {
      box.checked = pageSirens.length > 0 && onPage === pageSirens.length;
      box.indeterminate = onPage > 0 && onPage < pageSirens.length;
    }
  }
  function twentyResultsHtml(result) {
    const labels = { created: 'Créée', already_present: 'Déjà présente', blocked: 'Bloquée', error: 'Erreur' };
    return (result.results || []).map(item => {
      const label = labels[item.status] || item.status;
      const cls = item.status === 'created' ? 'twenty-created' : item.status === 'already_present' ? 'twenty-present' : item.status === 'blocked' ? 'proc-blocked' : 'proc-unknown';
      return `<div class="${cls}"><strong>${escape(item.name || item.siren)}</strong> — ${escape(label)}${item.message ? ` : ${escape(item.message)}` : ''}${item.twentyId ? ` <small>Twenty ID ${escape(item.twentyId)}</small>` : ''}</div>`;
    }).join('');
  }
  $('nixApifyForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const token = form.elements.token.value.trim();
    try {
      await api('/api/apify-settings', { method: 'POST', body: JSON.stringify({ token }) });
      form.reset();
      await load();
      notice('Clé conservée sur ce PC. Son champ reste vide pour ne pas l’afficher. L’état de connexion est indiqué au-dessus.');
    } catch (e) { $('nixApifyState').textContent = e.message; }
  });
  $('nixCheckApify').addEventListener('click', refreshConnection);
  $('nixBody').addEventListener('change', event => {
    const siren = event.target.dataset.select;
    if (!siren) return;
    if (event.target.checked) selected.add(siren); else selected.delete(siren);
    updateTransferUi();
    if (selected.size > 10) notice(`${selected.size} entreprise(s) sélectionnée(s). L'enrichissement Apify est limité à 10 ; réduisez la sélection pour l'activer.`);
    else if (selected.size && connection.status === 'connected') notice(`${selected.size} entreprise(s) sélectionnée(s). Vous pouvez lancer Apify.`);
    else if (selected.size) notice(`${selected.size} entreprise(s) sélectionnée(s). Vérifiez l'état de connexion Apify ci-dessus.`);
    else notice('Sélectionnez une ou plusieurs entreprises pour lancer Apify.');
  });
  $('nixBody').addEventListener('click', event => {
    const del = event.target.closest('[data-delete]')?.dataset.delete;
    if (del) { deleteCompanies([del]); return; }
    const siren = event.target.closest('[data-review]')?.dataset.review;
    if (siren) openReview(siren);
  });
  async function deleteCompanies(sirens) {
    if (!sirens.length) return;
    try {
      const r = await api('/api/companies', { method: 'DELETE', body: JSON.stringify({ sirens }) });
      sirens.forEach(s => selected.delete(s));
      if ((page - 1) * PAGE_SIZE >= r.total) page = Math.max(1, Math.ceil(r.total / PAGE_SIZE));
      await load();
      notice(`${r.removed} entreprise(s) supprimée(s). ${r.total} restante(s).`);
    } catch (e) { notice(`Suppression non effectuée : ${e.message}`); }
  }
  async function clearCompanies() {
    if (!companies.length) return;
    if (!confirm(`Vider complètement « Ma liste » ?\n\n${companies.length} entreprise(s) seront supprimées définitivement de cette liste.`)) return;
    try {
      const r = await api('/api/companies', { method: 'DELETE', body: JSON.stringify({ all: true }) });
      selected.clear();
      page = 1;
      await load();
      notice(`Ma liste vidée : ${r.removed} entreprise(s) supprimée(s).`);
    } catch (e) { notice(`Vidage non effectué : ${e.message}`); }
  }
  $('nixDeleteSelected').addEventListener('click', () => {
    if (!selected.size) return;
    if (!confirm(`Supprimer ${selected.size} entreprise(s) de « Ma liste » ?`)) return;
    deleteCompanies([...selected]);
  });
  $('nixClear').addEventListener('click', clearCompanies);
  $('nixSelectAll').addEventListener('click', () => { companies.forEach(c => selected.add(c.siren)); render(); });
  $('nixSelectNone').addEventListener('click', () => { selected.clear(); render(); });
  $('nixSelectPage').addEventListener('change', event => {
    const rows = companies.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    if (event.target.checked) rows.forEach(c => selected.add(c.siren)); else rows.forEach(c => selected.delete(c.siren));
    render();
  });
  $('nixPgPrev').addEventListener('click', () => { if (page > 1) { page--; render(); } });
  $('nixPgNext').addEventListener('click', () => { const tp = Math.max(1, Math.ceil(companies.length / PAGE_SIZE)); if (page < tp) { page++; render(); } });
  function openReview(siren) {
    const c = companies.find(x => x.siren === siren);
    if (!c) return;
    reviewing = siren;
    $('nixReviewTitle').textContent = c.name;
    $('nixReviewSub').textContent = `SIREN ${c.siren} · ${c.commune}`;
    const e = c.enrichment || {};
    const form = $('nixReviewForm');
    for (const el of form.elements) if (el.name) el.value = e[el.name] || (el.name === 'status' ? 'À vérifier' : '');
    $('nixCandidates').innerHTML = c.candidates?.length
      ? `<h3>Résultats liés au SIREN du ${escape(c.searchedAt?.slice(0, 10))}</h3><p>Ces résultats ne constituent pas une preuve de coordonnées.</p><ul>${c.candidates.map(x =>
        `<li>${link(x.url, x.title || x.url)}<div>${escape(x.description)}</div></li>`).join('')}</ul>`
      : c.searchedAt ? '<p>La recherche Apify a été effectuée. Aucun résultat ne mentionne ce SIREN ; aucune coordonnée n’a été attribuée.</p>' : '<p>Aucune recherche Apify enregistrée pour cette société.</p>';
    $('nixReviewError').textContent = '';
    $('nixReview').style.display = 'flex';
  }
  $('nixClose').addEventListener('click', () => $('nixReview').style.display = 'none');
  $('nixReviewForm').addEventListener('submit', async event => {
    event.preventDefault();
    const enrichment = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      await api('/api/review', { method: 'POST', body: JSON.stringify({ siren: reviewing, enrichment }) });
      $('nixReview').style.display = 'none';
      await load();
      notice(`Vérification enregistrée pour le SIREN ${reviewing}.`);
    } catch (e) { $('nixReviewError').textContent = e.message; }
  });
  $('btnSaveList').addEventListener('click', async () => {
    if (!allResults.length) { notice('Lancez d\'abord une recherche.'); return; }
    const source = resultSelected.size
      ? allResults.filter(ent => resultSelected.has(ent.siren))
      : allResults;
    if (!source.length) { notice('Aucune entreprise sélectionnée dans les résultats.'); return; }
    const rows = source.map(ent => {
      const local = Nix3sCore.localDisplay(ent) || {};
      const hq = Nix3sCore.headquartersDisplay(ent) || {};
      return {
        siren: ent.siren,
        name: ent.nom_complet || ent.nom_raison_sociale || '',
        commune: local.commune || communeOf(siegeOf(ent)),
        postal: local.postal || codePostalOf(siegeOf(ent)),
        naf: ent.activite_principale || '',
        siret: local.siret || '',
        local_commune: local.commune || '',
        local_postal: local.postal || '',
        local_department: local.department || '',
        local_address: local.address || '',
        headquarters_siret: hq.siret || '',
        headquarters_commune: hq.commune || '',
        headquarters_postal: hq.postal || '',
        headquarters_department: hq.department || '',
        headquarters_address: hq.address || '',
      };
    });
    try {
      const r = await api('/api/companies', { method: 'POST', body: JSON.stringify({ companies: rows }) });
      showProcedureWarnings(r);
      await load();
      notice(`${r.added} entreprise(s) ajoutée(s) à votre liste. ${r.blocked?.length ? `${r.blocked.length} exclue(s) pour procédure collective en cours.` : ''}${r.unverified?.length ? ` ${r.unverified.length} non ajoutée(s), procédure à vérifier.` : ''}`);
    } catch (e) { notice(e.message); }
  });
  $('nixEnrich').addEventListener('click', async () => {
    if (!canEnrich()) return;
    const count = selected.size;
    const cap = runCap();
    const estimate = (count * 0.0045 + 0.00005).toFixed(3);
    if (!confirm(`Lancer Apify pour ${count} entreprise(s) ? Plafond autorisé : ${cap.toFixed(2)} $ pour ce run (minimum imposé par Apify). Coût estimé au tarif actuel : environ ${estimate} $. Les résultats devront être vérifiés avant confirmation.`)) return;
    const button = $('nixEnrich'); button.disabled = true;
    notice('Recherche Apify en cours…');
    try {
      await api('/api/enrich', { method: 'POST', body: JSON.stringify({ sirens: [...selected] }) });
      selected.clear(); await load(); notice('Recherche terminée. Consultez le statut de chaque entreprise : seules les pages liées au SIREN sont retenues.');
    } catch (e) { notice(`Recherche non enregistrée : ${e.message}`); button.disabled = false; }
  });
  $('nixTwentyForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const token = form.elements.token.value.trim();
    try {
      await api('/api/twenty-settings', { method: 'POST', body: JSON.stringify({ token }) });
      form.reset();
      await load();
      notice('Cl\u00e9 API Twenty conserv\u00e9e c\u00f4t\u00e9 serveur. Vous pouvez envoyer uniquement les entreprises coch\u00e9es.');
    } catch (e) { $('nixTwentyState').textContent = e.message; }
  });
  $('nixSendTwenty').addEventListener('click', async () => {
    if (!selected.size || twentyBusy) return;
    const chosen = companies.filter(company => selected.has(company.siren));
    const names = chosen.map(company => `${company.name} (${company.siren})`);
    if (!confirm(`Envoyer ${names.length} entreprise(s) s\u00e9lectionn\u00e9e(s) vers Twenty ?\n\n${names.join('\n')}\n\nSeules ces entreprises seront cr\u00e9\u00e9es ou reconnues.`)) return;
    twentyBusy = true;
    updateTransferUi();
    notice('Transfert Twenty en cours pour la s\u00e9lection.');
    try {
      const result = await api('/api/twenty/transfer', { method: 'POST', body: JSON.stringify({ sirens: [...selected] }) });
      $('nixTwentyResult').innerHTML = twentyResultsHtml(result);
      selected.clear();
      await load();
      const counts = result.counts || {};
      notice(`Twenty : ${counts.created || 0} cr\u00e9\u00e9e(s), ${counts.already_present || 0} d\u00e9j\u00e0 pr\u00e9sente(s), ${counts.blocked || 0} bloqu\u00e9e(s), ${counts.error || 0} erreur(s).`);
    } catch (e) {
      $('nixTwentyResult').innerHTML = `<div class=\"proc-unknown\">${escape(e.message)}</div>`;
      notice(`Transfert Twenty non effectu\u00e9 : ${e.message}`);
    } finally {
      twentyBusy = false;
      updateTransferUi();
    }
  });
  function csvCell(v) {
    let s = String(v ?? '');
    if (/^[=+@-]/.test(s)) s = '\t' + s;
    return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  $('nixExport').addEventListener('click', () => {
    const fields = ['siren','name','commune','naf','status','site','phone','email','identitySource',
      'siteSource','phoneSource','emailSource','verifiedAt','notes',
      'siret','local_commune','local_postal','local_department','local_address',
      'headquarters_siret','headquarters_commune','headquarters_postal',
      'headquarters_department','headquarters_address',
      'procedure_status','procedure_label','procedure_source','procedure_source_date','procedure_checked_at','twenty_id','twenty_status','twenty_synced_at'];
    const lines = [fields.join(';'), ...companies.map(c => fields.map(f => {
      if (f.startsWith('procedure_')) return csvCell(c.procedure?.[f.slice(10)] || '');
      if (f === 'twenty_id') return csvCell(c.twenty?.id || c.twentyId || '');
      if (f === 'twenty_status') return csvCell(c.twenty?.status || '');
      if (f === 'twenty_synced_at') return csvCell(c.twenty?.syncedAt || '');
      if (f.startsWith('headquarters_')) return csvCell(c.headquarters?.[f.slice(13)] || '');
      return csvCell(c[f] ?? c.enrichment?.[f]);
    }).join(';'))];
    const url = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `nix3s_liste_${new Date().toISOString().slice(0,10)}.csv`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  load();
})();
