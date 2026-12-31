(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const months = ['jan.', 'feb.', 'mars', 'apr.', 'mai', 'juni', 'juli', 'aug.', 'sep.', 'okt.', 'nov.', 'des.'];
  const fmtDate = (iso) => { if (!iso) return ''; const d = new Date(iso + 'T12:00:00'); return `${d.getDate()}. ${months[d.getMonth()]}`; };
  const LAST = 'seismografen:lastVisit';
  const lastVisit = localStorage.getItem(LAST) || '';
  let data = null, group = 'alle', shown = 12, search = null, sortBy = 'impact', journal = null;

  const absBtn = (id) => id ? `<button type="button" class="absbtn" aria-expanded="false" aria-label="Vis sammendrag" data-id="${esc(id)}"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></button>` : '';
  const zBtn = (id) => id ? `<button type="button" class="zbtn" data-zid="${esc(id)}" aria-label="Send til Zotero" title="Send til Zotero"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5h7l-7 7h7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg></button>` : '';
  const absBox = (id) => id ? `<div class="abstext" id="abs-${esc(id)}" hidden></div>` : '';
  const absCache = {};
  async function toggleAbstract(btn) {
    const id = btn.dataset.id, box = document.getElementById('abs-' + id);
    const open = btn.getAttribute('aria-expanded') === 'true';
    btn.setAttribute('aria-expanded', String(!open)); btn.setAttribute('aria-label', open ? 'Vis sammendrag' : 'Skjul sammendrag');
    box.hidden = open;
    if (open || absCache[id]) { if (!open) box.textContent = absCache[id]; return; }
    box.textContent = 'Henter sammendrag …';
    try {
      const r = await fetch(`https://api.openalex.org/works/${id}?select=abstract_inverted_index`).then((x) => x.json());
      const inv = r.abstract_inverted_index, words = [];
      if (inv) for (const [w, pos] of Object.entries(inv)) for (const p of pos) words[p] = w;
      absCache[id] = words.length ? words.filter(Boolean).join(' ') : 'Forlaget har ikke gjort sammendraget tilgjengelig i OpenAlex. Følg lenken i tittelen for å lese det hos tidsskriftet.';
    } catch (e) { absCache[id] = 'Klarte ikke å hente sammendraget akkurat nå.'; }
    box.textContent = absCache[id];
  }

  function spark(vals) {
    const v = vals && vals.length > 1 ? vals : [0, 0];
    const max = Math.max(1, ...v), step = 240 / (v.length - 1);
    return v.map((x, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)} ${(28 - (x / max) * 26 * (i % 2 ? 1 : -1)).toFixed(1)}`).join(' ');
  }
  const keep = (g) => group === 'alle' || g === group;
  const jname = (abbr) => (data.journals.find((j) => j.abbr === abbr) || {}).name || abbr;
  const impactOf = (abbr) => (data.journals.find((j) => j.abbr === abbr) || {}).impact || 0;
  const fmtIF = (v) => v ? v.toFixed(1).replace('.', ',') : '–';
  const jlink = (abbr, cls) => `<button type="button" class="jlink ${cls}" data-j="${esc(abbr)}" title="${esc(jname(abbr))} · 2-årig snittsitering ${fmtIF(impactOf(abbr))} · vis siste nummer">${esc(abbr)}</button>`;
  const jgroup = (abbr) => (data.journals.find((j) => j.abbr === abbr) || {}).group;

  function renderTrending() {
    const items = data.trending.filter((t) => keep(t.group)).slice(0, 5);
    $('#trending').innerHTML = items.length ? items.map((t, i) => `
      <article class="tcard">
        <div class="top"><span class="rank">${String(i + 1).padStart(2, '0')}</span>${jlink(t.abbr, 'badge')}</div>
        <svg viewBox="0 0 240 56" role="img" aria-label="Utslagskurve siste tre uker"><line x1="0" y1="28" x2="240" y2="28" stroke="#B9BEB6" stroke-dasharray="2 3"/><path d="${spark(t.spark)}" fill="none" stroke="#C43A12" stroke-width="2" stroke-linejoin="round"/></svg>
        <h3 class="th"><a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.title)}</a>${absBtn(t.id)}${zBtn(t.id)}</h3>${absBox(t.id)}
        <div class="auth">${esc(t.authors)}</div>
        <div class="stats"><span>+${t.d_cites30} siteringer</span>${data.mentions_source ? `<span>${t.mentions7} omtaler</span>` : ''}<span class="dim">${t.age_weeks} uker</span></div>
      </article>`).join('') : '<p class="meta" style="padding:16px 0">Ingen utslag i denne gruppen ennå.</p>';
  }

  function articleRow(a) {
    const sig = a.d_cites30 > 0 ? `▲ ${a.d_cites30}` : 'ny';
    return `<li><span class="t"><span class="th"><a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.title)}</a>${absBtn(a.id)}${zBtn(a.id)}</span><span class="auth">${esc(a.authors)}</span>${absBox(a.id)}</span><span class="sig ${a.d_cites30 > 0 ? '' : 'dim'}">${sig}</span></li>`;
  }

  function issueBlock(i, n, idp) {
    const first = i.articles.slice(0, 6), rest = i.articles.slice(6);
    return `<article class="issue">
        <div class="id">${jlink(i.abbr, 'ab')}<span class="sm">${esc(i.kind)}</span><span class="sm">${fmtDate(i.date)}</span><span class="sm" title="2-årig snittsitering (OpenAlex)">IF ${fmtIF(impactOf(i.abbr))}</span></div>
        <div style="display:flex;flex-direction:column;gap:4px;min-width:0">
          <div class="jn">${esc(i.title || jname(i.abbr))}</div>
          <ol>${first.map(articleRow).join('')}</ol>
          ${rest.length ? `<ol hidden id="${idp}${n}">${rest.map(articleRow).join('')}</ol><button type="button" class="showall" data-rest="${idp}${n}">Vis alle ${i.articles.length} artikler</button>` : ''}
        </div></article>`;
  }

  function renderIssues() {
    if (journal) return renderJournal();
    $('#jhead').hidden = true; $('#sortbar').hidden = false;
    let iss = data.issues.filter((i) => keep(i.group));
    if (sortBy === 'impact') iss = iss.slice().sort((a, b) => impactOf(b.abbr) - impactOf(a.abbr) || (b.date > a.date ? 1 : -1));
    $('#icount').textContent = `${iss.length} nye numre og «online first»-samlinger siste tre uker`;
    $('#issues').innerHTML = iss.slice(0, shown).map((i, n) => issueBlock(i, n, 'rest')).join('');
    $('#more').hidden = iss.length <= shown;
    document.querySelectorAll('#sortbar button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sort === sortBy)));
  }

  function renderJournal() {
    const j = data.journals.find((x) => x.abbr === journal), L = (data.journal_latest || {})[journal] || {};
    $('#sortbar').hidden = true; $('#more').hidden = true; $('#jhead').hidden = false;
    $('#icount').textContent = '';
    $('#jhead').innerHTML = `<button type="button" class="back" id="back">← Alle utgivelser</button>
      <h3>${esc(j.name)}</h3>
      <p class="meta">2-årig snittsitering ${fmtIF(j.impact)} (OpenAlex) · nr. ${data.journals.indexOf(j) + 1} av 30${j.homepage ? ` · <a href="${esc(j.homepage)}" target="_blank" rel="noopener">tidsskriftets nettside</a>` : ''}</p>`;
    const blocks = [];
    if (L.issue && L.issue.length) blocks.push(issueBlock({ abbr: journal, kind: L.issue_kind, date: L.issue_date, title: 'Siste nummer', articles: L.issue }, 0, 'jrest'));
    if (L.online && L.online.length) blocks.push(issueBlock({ abbr: journal, kind: 'Online first', date: L.online[0].date, title: 'Siste «online first»', articles: L.online }, 1, 'jrest'));
    $('#issues').innerHTML = blocks.join('') || '<p class="meta" style="padding:16px 0">Ingen artikler funnet de siste 18 månedene.</p>';
  }

  function openJournal(abbr) {
    journal = abbr; renderIssues(); renderShelf();
    document.querySelector('.main').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderShelf() {
    $('#shelf').innerHTML = data.journals.filter((j) => keep(j.group)).map((j, n) => {
      const fresh = j.latest && j.latest > (lastVisit || '0');
      return `<li><button type="button" class="srow ${journal === j.abbr ? 'cur' : ''}" data-j="${esc(j.abbr)}" title="Vis siste nummer av ${esc(j.name)}"><span class="dot ${fresh ? 'on' : ''}"></span><span class="ab">${esc(j.abbr)}</span><span class="nm">${esc(j.name)}</span><span class="if">${fmtIF(j.impact)}</span></button></li>`;
    }).join('');
  }

  async function runSearch(q) {
    q = q.trim().toLowerCase();
    if (q.length < 3) { $('#results').hidden = true; return; }
    if (!search) search = await fetch('data/search.json').then((r) => r.json());
    const terms = q.split(/\s+/);
    const hits = search.filter((r) => keep(jgroup(r[0])) && terms.every((t) => (r[1] + ' ' + r[2]).toLowerCase().includes(t))).slice(0, 50);
    $('#results').hidden = false;
    $('#rcount').textContent = `${hits.length === 50 ? '50+' : hits.length} treff`;
    $('#rlist').innerHTML = hits.map((r) => `<li><span class="t"><span class="th"><a href="${esc(r[3])}" target="_blank" rel="noopener">${esc(r[1])}</a>${absBtn(r[5])}${zBtn(r[5])}</span><span class="auth">${esc(r[2])}</span>${absBox(r[5])}</span><span class="sig dim">${jlink(r[0], 'inl')} · ${fmtDate(r[4])}</span></li>`).join('');
  }

  function renderAll() { renderTrending(); renderIssues(); renderShelf(); if ($('#q').value) runSearch($('#q').value); }

  document.querySelectorAll('.chips button').forEach((b) => b.addEventListener('click', () => {
    group = b.dataset.g; shown = 12; journal = null;
    document.querySelectorAll('.chips button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    renderAll();
  }));
  $('#more').addEventListener('click', () => { shown += 12; renderIssues(); });
  $('#issues').addEventListener('click', (e) => {
    const b = e.target.closest('.showall'); if (!b) return;
    document.getElementById(b.dataset.rest).hidden = false; b.remove();
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.absbtn'); if (b) return toggleAbstract(b);
    const jl = e.target.closest('[data-j]'); if (jl) return openJournal(jl.dataset.j);
    if (e.target.closest('#back')) { journal = null; renderIssues(); renderShelf(); }
    const sb = e.target.closest('#sortbar button'); if (sb) { sortBy = sb.dataset.sort; shown = 12; renderIssues(); }
  });
  let timer; $('#q').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => runSearch(e.target.value), 200); });

  fetch('data/latest.json', { cache: 'no-cache' }).then((r) => r.json()).then((d) => {
    data = d;
    const g = new Date(d.generated_at);
    $('#updated').textContent = `Sist oppdatert ${g.toLocaleString('nb-NO', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
    if (d.mentions_source) $('#msrc').textContent = ` · ${d.mentions_source} (omtaler)`;
    renderAll();
    localStorage.setItem(LAST, new Date().toISOString().slice(0, 10));
  }).catch(() => { $('#updated').textContent = 'Klarte ikke å laste data'; });
})();
