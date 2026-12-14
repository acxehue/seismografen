# Seismografen

Oversikt over nye artikler i 30 sentrale tidsskrifter i statsvitenskap og internasjonal politikk, med en «trending»-seksjon basert på nye siteringer og omtaler.

- **Nettside:** https://seismografen.andreashv.com
- **Data:** OpenAlex (artikler, siteringer). Omtaler fra Bluesky hvis app-passord er lagt inn.
- **Oppdatering:** GitHub Actions kjører `scripts/fetch.py` kl. 06 og 18 (norsk tid) og publiserer `site/` til GitHub Pages.
- **Tidsskriftliste:** `journals.json`. Legg til eller fjern et tidsskrift der.

## Hemmeligheter (Settings → Secrets and variables → Actions)

| Navn | Hva |
|---|---|
| `OPENALEX_API_KEY` | Gratis nøkkel fra openalex.org. Kreves for full henting. |
| `BSKY_HANDLE` | Bluesky-brukernavn (valgfritt, for omtaler) |
| `BSKY_APP_PASSWORD` | App-passord fra Bluesky (valgfritt) |

## Utslag

`utslag = (3 · nye siteringer siste 30 dager + omtaler siste 7 dager) / (alder i uker + 2)^0,8`, for artikler fra de siste 18 månedene.
