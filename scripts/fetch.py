#!/usr/bin/env python3
"""Seismografen: henter nye artikler og siteringer fra OpenAlex og omtaler fra
Bluesky, regner ut «utslag» og skriver site/data/latest.json.

Kun standardbiblioteket. Valgfrie miljøvariabler:
  OPENALEX_API_KEY            gratis nøkkel fra openalex.org (anbefalt)
  BSKY_HANDLE, BSKY_APP_PASSWORD   app-passord for Bluesky-søk
"""
import json, os, sys, time, datetime as dt, urllib.request, urllib.parse, urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "site", "data")
STATE = os.path.join(ROOT, "state")
os.makedirs(DATA, exist_ok=True); os.makedirs(STATE, exist_ok=True)

TODAY = dt.date.today()
WINDOW_DAYS = 548          # artikler med i trending: siste 18 mnd
NEW_DAYS = 21              # «siste utgivelser»
MENTION_DAYS = 120         # artikler vi søker etter omtaler for
HISTORY_KEEP = 70          # dager med historikk vi tar vare på
UA = "Seismografen/1.0 (journal overview; non-commercial)"
OA_KEY = os.environ.get("OPENALEX_API_KEY", "").strip()


def get(url, headers=None, tries=4):
    h = {"User-Agent": UA, "Accept": "application/json"}
    h.update(headers or {})
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and i < tries - 1:
                time.sleep(2 ** i * 2); continue
            raise
        except urllib.error.URLError:
            if i < tries - 1:
                time.sleep(2 ** i * 2); continue
            raise


def oa(path, **params):
    if OA_KEY:
        params["api_key"] = OA_KEY
    return get("https://api.openalex.org/" + path + "?" + urllib.parse.urlencode(params))


def load(name, default):
    p = os.path.join(STATE, name)
    return json.load(open(p, encoding="utf-8")) if os.path.exists(p) else default


def save(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


def norm(s):
    return "".join(c for c in s.lower() if c.isalnum())


# ---------- 1. Finn OpenAlex-ID for tidsskriftene ----------
def resolve_sources(journals):
    cache = load("sources.json", {})
    for j in journals:
        if j["abbr"] in cache:
            continue
        res = oa("sources", search=j["name"], filter="type:journal", per_page=10)["results"]
        exact = [s for s in res if norm(s["display_name"]) == norm(j["name"])]
        pick = (exact or res or [None])[0]
        if not pick:
            print("FANT IKKE tidsskrift:", j["name"], file=sys.stderr); continue
        cache[j["abbr"]] = {"id": pick["id"].rsplit("/", 1)[-1], "display_name": pick["display_name"],
                            "issn_l": pick.get("issn_l"), "homepage": pick.get("homepage_url")}
        print(f"  {j['abbr']:7} -> {pick['display_name']} ({cache[j['abbr']]['id']})")
    save(os.path.join(STATE, "sources.json"), cache)
    return cache


def fetch_impact(sources):
    ids = [v["id"] for v in sources.values()]
    out = {}
    for i in range(0, len(ids), 50):
        r = oa("sources", filter="openalex_id:" + "|".join(ids[i:i + 50]), select="id,summary_stats", per_page=50)
        for s in r["results"]:
            out[s["id"].rsplit("/", 1)[-1]] = (s.get("summary_stats") or {}).get("2yr_mean_citedness")
    return out


# ---------- 2. Hent artikler ----------
SELECT = "id,doi,title,publication_date,created_date,authorships,cited_by_count,biblio,type,primary_location"


def fetch_works(source_id):
    since = (TODAY - dt.timedelta(days=WINDOW_DAYS)).isoformat()
    out, page = [], 1
    while page <= 25:
        r = oa("works", filter=f"primary_location.source.id:{source_id},from_publication_date:{since}",
               select=SELECT, per_page=200, page=page)
        out += r["results"]
        if len(r["results"]) < 200:
            break
        page += 1
    return out


SKIP_TITLES = ("issue information", "front matter", "back matter", "editorial board", "erratum",
               "corrigendum", "table of contents", "index to volume", "masthead", "cover", "books received")


def is_article(w):
    t = (w.get("title") or "").strip().lower()
    if not t or any(t.startswith(s) for s in SKIP_TITLES):
        return False
    return w.get("type") in ("article", "review", "letter", None)


def authors(w, n=3):
    names = [a["author"]["display_name"] for a in w.get("authorships", []) if a.get("author")]
    if not names:
        return ""
    return ", ".join(names[:n]) + (" m.fl." if len(names) > n else "")


# ---------- 3. Omtaler på Bluesky ----------
class Bluesky:
    def __init__(self):
        self.base, self.hdr, self.ok = "https://public.api.bsky.app", {}, True
        h, p = os.environ.get("BSKY_HANDLE"), os.environ.get("BSKY_APP_PASSWORD")
        if h and p:
            try:
                req = urllib.request.Request("https://bsky.social/xrpc/com.atproto.server.createSession",
                                             data=json.dumps({"identifier": h, "password": p}).encode(),
                                             headers={"Content-Type": "application/json", "User-Agent": UA})
                tok = json.load(urllib.request.urlopen(req, timeout=30))["accessJwt"]
                self.base, self.hdr = "https://bsky.social", {"Authorization": "Bearer " + tok}
            except Exception as e:
                print("Bluesky-innlogging feilet:", e, file=sys.stderr)

    def count(self, doi, since):
        if not self.ok:
            return None
        q = urllib.parse.urlencode({"q": doi, "since": since + "T00:00:00Z", "limit": 100})
        try:
            r = get(f"{self.base}/xrpc/app.bsky.feed.searchPosts?{q}", self.hdr, tries=2)
            return len(r.get("posts", []))
        except urllib.error.HTTPError as e:
            print(f"Bluesky-søk utilgjengelig ({e.code}); hopper over omtaler.", file=sys.stderr)
            self.ok = False
            return None


# ---------- 4. Utslag ----------
def value_at(hist, days_ago):
    """Siste kjente verdi på eller før en gitt dag (hist = [[dato, verdi], ...])."""
    cut = (TODAY - dt.timedelta(days=days_ago)).isoformat()
    older = [v for d, v in hist if d <= cut]
    return older[-1] if older else (hist[0][1] if hist else 0)


def daily_series(hist, days=21):
    m = dict((d, v) for d, v in hist)
    vals, last = [], (hist[0][1] if hist else 0)
    for i in range(days, -1, -1):
        d = (TODAY - dt.timedelta(days=i)).isoformat()
        cur = m.get(d, last)
        vals.append(max(0, cur - last)); last = cur
    return vals[1:]


def main():
    journals = json.load(open(os.path.join(ROOT, "journals.json"), encoding="utf-8"))
    print("Tidsskrifter:")
    sources = resolve_sources(journals)
    try:
        impact = fetch_impact(sources)
    except Exception as e:
        print("Klarte ikke å hente siteringstall:", e, file=sys.stderr); impact = {}
    cites_hist = load("citations.json", {})
    ment_hist = load("mentions.json", {})
    seen_first = load("first_seen.json", {})
    today = TODAY.isoformat()
    meta = load("meta.json", {})
    first_run = meta.setdefault("first_run", today)
    works = []
    for j in journals:
        s = sources.get(j["abbr"])
        if not s:
            continue
        try:
            ws = [w for w in fetch_works(s["id"]) if is_article(w)]
        except Exception as e:
            print("Feil ved henting:", j["abbr"], e, file=sys.stderr); continue
        print(f"  {j['abbr']:7} {len(ws)} artikler")
        for w in ws:
            wid = w["id"].rsplit("/", 1)[-1]
            seen_first.setdefault(wid, today)
            h = cites_hist.setdefault(wid, [])
            if not h or h[-1][0] != today:
                h.append([today, w.get("cited_by_count") or 0])
            b = w.get("biblio") or {}
            works.append({"id": wid, "abbr": j["abbr"], "group": j["group"],
                          "title": w["title"], "authors": authors(w),
                          "doi": (w.get("doi") or "").replace("https://doi.org/", ""),
                          "url": w.get("doi") or (w.get("primary_location") or {}).get("landing_page_url") or w["id"],
                          "date": w.get("publication_date"), "first_seen": seen_first[wid],
                          "volume": b.get("volume"), "issue": b.get("issue"),
                          "cites": w.get("cited_by_count") or 0})

    # Omtaler
    bsky = Bluesky()
    since7 = (TODAY - dt.timedelta(days=7)).isoformat()
    recent = sorted([w for w in works if w["doi"] and w["date"] and
                     w["date"] >= (TODAY - dt.timedelta(days=MENTION_DAYS)).isoformat()],
                    key=lambda w: w["date"], reverse=True)[:600]
    for w in recent:
        n = bsky.count(w["doi"], since7)
        if n is None:
            break
        h = ment_hist.setdefault(w["id"], [])
        if not h or h[-1][0] != today:
            h.append([today, n])
        time.sleep(0.25)

    # Utslag
    for w in works:
        ch = cites_hist.get(w["id"], [])
        mh = ment_hist.get(w["id"], [])
        d_c30 = w["cites"] - value_at(ch, 30)
        if len(ch) < 2:                       # første kjøringer: bruk siteringstakt som anslag
            age_d = max(1, (TODAY - dt.date.fromisoformat(w["date"])).days) if w["date"] else 365
            d_c30 = round(w["cites"] * min(1, 30 / age_d))
        m7 = mh[-1][1] if mh else 0
        age_w = max(0, (TODAY - dt.date.fromisoformat(w["date"])).days / 7) if w["date"] else 52
        w["d_cites30"], w["mentions7"] = d_c30, m7
        w["score"] = round((3 * d_c30 + m7) / (age_w + 2) ** 0.8, 3)
        w["age_weeks"] = round(age_w)
        c_series = daily_series(ch)
        w["spark"] = [c * 3 + (mh[-1][1] if mh and i == len(c_series) - 1 else 0) for i, c in enumerate(c_series)]

    trending = sorted([w for w in works if w["score"] > 0], key=lambda w: w["score"], reverse=True)[:10]

    # Siste utgivelser, gruppert per tidsskrift og nummer
    cut_new = (TODAY - dt.timedelta(days=NEW_DAYS)).isoformat()
    fresh = [w for w in works if (w["date"] or "") >= cut_new or
             (w["first_seen"] > first_run and w["first_seen"] >= cut_new and (w["date"] or "") >= cut_new[:4])]
    groups = {}
    for w in fresh:
        key = (w["abbr"], w["volume"] or "", w["issue"] or "") if w["issue"] else (w["abbr"], "online", "")
        groups.setdefault(key, []).append(w)
    issues = []
    for (abbr, vol, iss), ws in groups.items():
        ws.sort(key=lambda w: (w["date"] or ""), reverse=True)
        issues.append({"abbr": abbr, "kind": (f"Vol. {vol} ({iss})" if iss else "Online first"),
                       "date": max(w["date"] or "" for w in ws), "group": ws[0]["group"],
                       "articles": [{k: w[k] for k in ("id", "title", "authors", "url", "d_cites30", "mentions7", "date")} for w in ws]})
    issues.sort(key=lambda i: i["date"], reverse=True)

    # Siste nummer per tidsskrift (for klikk i hylla)
    journal_latest = {}
    for j in journals:
        ws = [w for w in works if w["abbr"] == j["abbr"] and w["date"]]
        if not ws:
            continue
        numbered = [w for w in ws if w["issue"]]
        if numbered:
            top = max(numbered, key=lambda w: (w["date"], w["volume"] or "", w["issue"] or ""))
            iss = [w for w in numbered if (w["volume"], w["issue"]) == (top["volume"], top["issue"])]
            kind = f"Vol. {top['volume']} ({top['issue']})"
        else:
            iss, kind = [], ""
        online = sorted([w for w in ws if not w["issue"]], key=lambda w: w["date"], reverse=True)[:10]
        pick = lambda ws: [{k: w[k] for k in ("id", "title", "authors", "url", "d_cites30", "mentions7", "date")}
                           for w in sorted(ws, key=lambda w: w["date"], reverse=True)]
        journal_latest[j["abbr"]] = {"issue_kind": kind, "issue_date": max((w["date"] for w in iss), default=None),
                                     "issue": pick(iss), "online": pick(online)}

    latest_by_j = {}
    for w in works:
        if (w["date"] or "") > latest_by_j.get(w["abbr"], ""):
            latest_by_j[w["abbr"]] = w["date"]

    out = {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes"),
        "mentions_source": "Bluesky" if bsky.ok else None,
        "journals": sorted([dict(j, latest=latest_by_j.get(j["abbr"]), openalex=sources.get(j["abbr"], {}).get("id"),
                                 homepage=sources.get(j["abbr"], {}).get("homepage"),
                                 impact=impact.get(sources.get(j["abbr"], {}).get("id")))
                            for j in journals], key=lambda j: -(j["impact"] or 0)),
        "journal_latest": journal_latest,
        "trending": [{k: w[k] for k in ("id", "abbr", "group", "title", "authors", "url", "date", "d_cites30",
                                        "mentions7", "age_weeks", "score", "spark")} for w in trending],
        "issues": issues,
    }
    save(os.path.join(DATA, "latest.json"), out)
    save(os.path.join(DATA, "search.json"), [[w["abbr"], w["title"], w["authors"], w["url"], w["date"], w["id"]] for w in
                                             sorted(works, key=lambda w: w["date"] or "", reverse=True)])

    # Rydd historikk
    keep = (TODAY - dt.timedelta(days=HISTORY_KEEP)).isoformat()
    live = {w["id"] for w in works}
    for hist in (cites_hist, ment_hist):
        for k in list(hist):
            if k not in live:
                del hist[k]; continue
            old = [x for x in hist[k] if x[0] < keep]
            hist[k] = old[-1:] + [x for x in hist[k] if x[0] >= keep]
    seen_first = {k: v for k, v in seen_first.items() if k in live}
    save(os.path.join(STATE, "citations.json"), cites_hist)
    save(os.path.join(STATE, "mentions.json"), ment_hist)
    save(os.path.join(STATE, "first_seen.json"), seen_first)
    save(os.path.join(STATE, "meta.json"), meta)
    print(f"Ferdig: {len(works)} artikler, {len(trending)} i trending, {len(issues)} utgivelser.")


if __name__ == "__main__":
    main()
