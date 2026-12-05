# Reference photographs

One CC0 photograph per plant (`reference/<id>.jpg`, at most 1280 px on the longest side), used only for judging by eye: `scripts/review-sheets.mjs` and `scripts/reference-sheet.mjs` show them beside the generated plant. Nothing under `packages/`, `apps/` or `plants/` may read them, and the gate checks that.

The pictures themselves are **not in git** (`reference/*.jpg` is ignored). What is tracked is `SOURCES.json`: for each photo its Wikimedia Commons file title and page, author, licence, the width fetched, and the SHA-256 and size of the file as first fetched.

**Licence rule: CC0 only.** The gate fails if an entry in `SOURCES.json` is not CC0, or if a photo sits in this folder without an entry.

## Fetching

```
npm run references                      # every photo missing on disk
npm run references -- --only maple,oak  # just these
npm run references -- --dry-run         # list what would be fetched
npm run references -- --force           # fetch again even if present
```

Run it once on a fresh clone before judging. It asks Wikimedia Commons for the 1280-px rendition, one request at a time with a pause, and sends a generic User-Agent. Commons may render a thumbnail slightly differently from the first fetch, so the checksum can differ; the script then accepts the file if it is a JPEG of the same proportions, and says so.

To add a photograph: put a CC0 entry in `SOURCES.json` (title, page, author, licence `CC0`, `sha256`), then fetch it.
