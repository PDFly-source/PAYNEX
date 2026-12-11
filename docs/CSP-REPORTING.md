# CSP reporting endpoint (report-only observation window)

Status: **implemented, not enforced.** The full policy still ships as
`Content-Security-Policy-Report-Only`. Switching any directive to enforcement is a separate,
owner-approved change that requires reading real reports first. See
`docs/F3-ADMIN-SESSIONS-AND-CSP-ROLLOUT.md` for the rollout plan.

## What exists

| Piece | Detail |
| --- | --- |
| Endpoint | `POST /api/csp-report` (also `/api/csp-report/`) |
| Accepts | the legacy `{"csp-report": {…}}` body and the Reporting API array `[{"type":"csp-violation","body":{…}}]` |
| Advertised by | `Content-Security-Policy-Report-Only` (`report-uri /api/csp-report`, `report-to csp`) plus `Reporting-Endpoints: csp="/api/csp-report"` |
| Storage | `csp_reports` (migration `0036_csp_reports.sql`) |
| Retention | 14 days, pruned by the scheduled run (`pruneCspReports`), bounded to 1–90 days |
| Rate limit | 60 reports per minute per hashed client address, reusing the `rate_limits` table |

## What is stored

| Column | Source | Transformation |
| --- | --- | --- |
| `disposition` | `disposition` | only `report` / `enforce`, otherwise `unknown` |
| `effective_directive` | `effective-directive` or `violated-directive` | lowercase, `^[a-z][a-z0-9-]{0,40}$`, otherwise `unknown` |
| `blocked_origin` | `blocked-uri` | reduced to `scheme://host`, or to the bare scheme for `data:`/`blob:`/`filesystem:`, or a token such as `inline`/`eval`/`self` |
| `document_path` | `document-uri` | **path only**; query string and fragment are discarded |
| `source_file` | `source-file` | path only |
| `line_number` | `line-number` | integer, 0–10,000,000, otherwise `NULL` |
| `sample_sha256` | `sample` | first 16 hex characters of SHA-256; the sample itself is never stored |
| `received_at` | server clock | Unix seconds |

Every string also passes through `cleanText`, which removes control characters and strips
`<`, `>`, `"`, `'`, backtick and backslash. A stored value therefore cannot be interpreted as
markup by any reader, and a future dashboard that renders these rows must still use
`textContent`, never `innerHTML`.

## What is never stored

- The raw payload, or any part of it beyond the columns above.
- URL query strings and fragments (they routinely carry tokens).
- Cookies, `Authorization` headers, referrers or user agents.
- IP addresses. The client address is hashed with SHA-256 and used only as a rate-limit key;
  the hash is not written to `csp_reports`.
- The `sample` text, which can contain fragments of page content.

## Behaviour under failure

| Situation | Response | Storage |
| --- | --- | --- |
| Valid report | `204`, no body | row written |
| Body over 8 KiB, by `Content-Length` or by measured length | `413` | none |
| Empty body, invalid JSON, or no usable report fields | `400` | none |
| Rate limit exceeded | `429` with `Retry-After: 60` | none |
| Rate-limit lookup fails | `204` | **none** (fails closed on storage) |
| Insert fails | `204` | none (never breaks a page) |
| Non-POST method | `405` with `Allow: POST` | none |

A report endpoint must never break the page that reports a violation, so every failure is a
small status and an empty body.

## Reading the data

Aggregate only, so the endpoint cannot become a surveillance log:

```sql
SELECT effective_directive, disposition, COUNT(*) AS reports, MAX(received_at) AS last_seen
  FROM csp_reports GROUP BY effective_directive, disposition ORDER BY reports DESC;
```

Then, per directive, look at `document_path` and `blocked_origin` to decide what has to change
before enforcement: inline handlers (`onclick=`) and inline `<style>` blocks are the expected
first findings.

## Before enforcing anything

1. Collect for at least one full week across `/`, `/admin`, `/v2-payments`, the merchant
   workspace and `/checkout`.
2. Remove inline handlers and inline `<style>` blocks so `'unsafe-inline'` can be dropped.
3. Enforce one directive group at a time, keeping the previous header as report-only for one
   release.
4. Keep `frame-ancestors 'none'` enforced; it cannot break a page's own scripts.

None of that is authorised by this document.
