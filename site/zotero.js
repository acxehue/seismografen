/* Seismografen → Zotero. Nøkkelen lagres bare i denne nettleseren (localStorage). */
(() => {
  const API = 'https://api.zotero.org';
  const K = { key: 'seismografen:zoteroKey', uid: 'seismografen:zoteroUid', last: 'seismografen:zoteroLast', saved: 'seismografen:zoteroSaved' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const saved = new Set(JSON.parse(localStorage.getItem(K.saved) || '[]'));
  let collections = null, pendingId = null, pendingBtn = null;

  const dlg = document.createElement('dialog');
  dlg.className = 'zdlg';
  document.body.appendChild(dlg);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  const creds = () => ({ key: localStorage.getItem(K.key), uid: localStorage.getItem(K.uid) });
  const hdr = (key) => ({ 'Zotero-API-Key': key, 'Zotero-API-Version': '3' });

  function settings(msg) {
    const { key } = creds();
    dlg.innerHTML = `<form method="dialog" class="zform" id="zset">
      <h2>Koble til Zotero</h2>
      ${msg ? `<p class="zerr">${esc(msg)}</p>` : ''}
      <p>Lag en API-nøkkel på <a href="https://www.zotero.org/settings/keys/new" target="_blank" rel="noopener">zotero.org/settings/keys/new</a>. Kryss av for <b>Allow library access</b> og <b>Allow write access</b>, og lim inn nøkkelen her. Den lagres bare i denne nettleseren.</p>
      <label>API-nøkkel<input name="key" autocomplete="off" spellcheck="false" value="${esc(key || '')}" required></label>
      <div class="zrow"><button type="submit" class="zprim">Lagre</button>${key ? '<button type="button" id="zforget">Glem nøkkelen</button>' : ''}<button type="button" id="zcancel">Avbryt</button></div>
    </form>`;
    dlg.querySelector('#zcancel').onclick = () => dlg.close();
    const f = dlg.querySelector('#zforget');
    if (f) f.onclick = () => { localStorage.removeItem(K.key); localStorage.removeItem(K.uid); collections = null; dlg.close(); };
    dlg.querySelector('#zset').onsubmit = async (e) => {
      e.preventDefault();
      const k = e.target.key.value.trim();
      try {
        const r = await fetch(`${API}/keys/${encodeURIComponent(k)}`, { headers: { 'Zotero-API-Version': '3' } });
        if (!r.ok) throw new Error('Zotero kjente ikke igjen nøkkelen.');
        const info = await r.json();
        if (!info.access?.user?.write) throw new Error('Nøkkelen mangler skrivetilgang. Lag en ny med «Allow write access».');
        localStorage.setItem(K.key, k); localStorage.setItem(K.uid, String(info.userID)); collections = null;
        if (pendingId) choose(pendingId, pendingBtn); else dlg.close();
      } catch (err) { settings(err.message); }
    };
    if (!dlg.open) dlg.showModal();
  }

  async function loadCollections() {
    if (collections) return collections;
    const { key, uid } = creds();
    let all = [], start = 0;
    for (;;) {
      const r = await fetch(`${API}/users/${uid}/collections?limit=100&start=${start}`, { headers: hdr(key) });
      if (r.status === 403) throw Object.assign(new Error('auth'), { auth: true });
      if (!r.ok) throw new Error('Klarte ikke å hente samlingene fra Zotero.');
      const page = await r.json();
      all = all.concat(page.map((c) => ({ key: c.key, name: c.data.name, parent: c.data.parentCollection || null })));
      if (page.length < 100) break;
      start += 100;
    }
    const byKey = Object.fromEntries(all.map((c) => [c.key, c]));
    const path = (c) => (c.parent && byKey[c.parent] ? path(byKey[c.parent]) + ' › ' : '') + c.name;
    collections = all.map((c) => ({ key: c.key, path: path(c) })).sort((a, b) => a.path.localeCompare(b.path, 'nb'));
    return collections;
  }

  async function choose(id, btn) {
    pendingId = id; pendingBtn = btn;
    const { key } = creds();
    if (!key) return settings();
    dlg.innerHTML = '<div class="zform"><h2>Send til Zotero</h2><p class="meta">Henter samlinger …</p></div>';
    if (!dlg.open) dlg.showModal();
    let cols;
    try { cols = await loadCollections(); } catch (e) { return settings(e.auth ? 'Nøkkelen virker ikke lenger. Lag en ny.' : e.message); }
    const last = localStorage.getItem(K.last) || '';
    const opt = (c) => `<li><button type="button" class="zcol ${c.key === last ? 'last' : ''}" data-col="${esc(c.key)}">${esc(c.path)}${c.key === last ? ' <span class="meta">(sist brukt)</span>' : ''}</button></li>`;
    const lastCol = cols.find((c) => c.key === last);
    dlg.innerHTML = `<div class="zform">
      <h2>Send til Zotero</h2>
      <p class="meta" id="ztitle"></p>
      <label>Finn samling<input id="zq" type="search" autocomplete="off" placeholder="Skriv for å filtrere"></label>
      <ul class="zlist" id="zlist">
        ${lastCol ? opt(lastCol) : ''}
        <li><button type="button" class="zcol" data-col="">Uten samling (bare i biblioteket)</button></li>
        ${cols.filter((c) => c.key !== last).map(opt).join('')}
      </ul>
      <div class="zrow"><button type="button" id="zcancel">Avbryt</button><button type="button" id="zsettings" class="zlink">Zotero-innstillinger</button></div>
    </div>`;
    const t = btn && btn.closest('li, article')?.querySelector('a');
    if (t) dlg.querySelector('#ztitle').textContent = t.textContent;
    dlg.querySelector('#zcancel').onclick = () => dlg.close();
    dlg.querySelector('#zsettings').onclick = () => settings();
    dlg.querySelector('#zq').oninput = (e) => {
      const q = e.target.value.toLowerCase();
      dlg.querySelectorAll('#zlist li').forEach((li) => { li.hidden = q && !li.textContent.toLowerCase().includes(q); });
    };
    dlg.querySelectorAll('.zcol').forEach((b) => b.onclick = () => send(id, b.dataset.col, btn));
    dlg.querySelector('#zq').focus();
  }

  async function buildItem(id, col) {
    const w = await fetch(`https://api.openalex.org/works/${id}?select=title,authorships,publication_date,doi,biblio,primary_location,abstract_inverted_index,language`).then((r) => r.json());
    const words = [];
    if (w.abstract_inverted_index) for (const [t, pos] of Object.entries(w.abstract_inverted_index)) for (const p of pos) words[p] = t;
    const b = w.biblio || {}, src = (w.primary_location || {}).source || {};
    const creators = (w.authorships || []).map((a) => {
      const n = (a.author?.display_name || a.raw_author_name || '').trim().split(/\s+/);
      return n.length > 1 ? { creatorType: 'author', firstName: n.slice(0, -1).join(' '), lastName: n[n.length - 1] } : { creatorType: 'author', name: n[0] || '' };
    });
    return {
      itemType: 'journalArticle', title: w.title || '', creators,
      abstractNote: words.filter(Boolean).join(' '),
      publicationTitle: src.display_name || '', ISSN: src.issn_l || '',
      volume: b.volume || '', issue: b.issue || '',
      pages: b.first_page ? (b.last_page && b.last_page !== b.first_page ? `${b.first_page}-${b.last_page}` : b.first_page) : '',
      date: w.publication_date || '', DOI: (w.doi || '').replace('https://doi.org/', ''),
      url: (w.primary_location || {}).landing_page_url || w.doi || '', language: w.language || '',
      accessDate: new Date().toISOString().slice(0, 10),
      extra: `OpenAlex: ${id}`, collections: col ? [col] : [], tags: [{ tag: 'Seismografen', type: 1 }],
    };
  }

  async function send(id, col, btn) {
    const { key, uid } = creds();
    dlg.innerHTML = '<div class="zform"><h2>Send til Zotero</h2><p class="meta">Lagrer …</p></div>';
    try {
      const item = await buildItem(id, col);
      const r = await fetch(`${API}/users/${uid}/items`, {
        method: 'POST',
        headers: { ...hdr(key), 'Content-Type': 'application/json', 'Zotero-Write-Token': (crypto.randomUUID?.() || String(Math.random())).replace(/-/g, '').slice(0, 32) },
        body: JSON.stringify([item]),
      });
      const res = await r.json().catch(() => ({}));
      if (!r.ok || (res.failed && Object.keys(res.failed).length)) throw new Error((res.failed && Object.values(res.failed)[0]?.message) || `Zotero svarte ${r.status}.`);
      localStorage.setItem(K.last, col || '');
      saved.add(id); localStorage.setItem(K.saved, JSON.stringify([...saved]));
      mark();
      const where = col ? (collections.find((c) => c.key === col) || {}).path : 'biblioteket';
      dlg.innerHTML = `<div class="zform"><h2>Lagret i Zotero</h2><p>«${esc(item.title)}» ligger nå i <b>${esc(where)}</b>.</p><div class="zrow"><button type="button" class="zprim" id="zok">OK</button></div></div>`;
      dlg.querySelector('#zok').onclick = () => dlg.close();
      dlg.querySelector('#zok').focus();
      pendingId = null;
    } catch (e) {
      dlg.innerHTML = `<div class="zform"><h2>Det gikk ikke</h2><p class="zerr">${esc(e.message)}</p><div class="zrow"><button type="button" id="zcancel">Lukk</button></div></div>`;
      dlg.querySelector('#zcancel').onclick = () => dlg.close();
    }
  }

  function mark() {
    document.querySelectorAll('.zbtn').forEach((b) => {
      const on = saved.has(b.dataset.zid);
      b.classList.toggle('done', on);
      b.setAttribute('aria-label', on ? 'Lagret i Zotero. Send på nytt' : 'Send til Zotero');
      b.title = on ? 'Lagret i Zotero' : 'Send til Zotero';
    });
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('.zbtn'); if (b) { e.preventDefault(); choose(b.dataset.zid, b); }
    if (e.target.closest('#zsettings-open')) settings();
  });
  new MutationObserver(mark).observe(document.body, { childList: true, subtree: true });
  window.SeismoZotero = { mark };
})();
