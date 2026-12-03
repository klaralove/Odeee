# Security Summary

**Reviewed Files**: 14 (`server.ts`, `api/index.ts`, `src/server/createApp.ts`, `src/core/apiClient.ts`, `src/core/serverUrlExtractor.ts`, `src/core/storage.ts`, `src/core/types.ts`, `src/core/fileParser.ts`, `src/components/SidePanelApp.tsx`, `src/components/ExtensionGuideModal.tsx`, `src/extension/manifest.json`, `vite.config.ts`, `scripts/build-extension.ts`, `.gitignore`, `.env.example`)
**Issues Resolved**: 2

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Git Ignore Coverage | `.gitignore` | 1–14 | `.gitignore` excluded `.env*` while keeping `.env.example`, but did not exclude `.vercel` (which can store pulled local env files), `extension/`, `server.js`, or `*.pem`/`*.key` files. | Medium | Fixed | Added `.vercel`, `extension/`, `server.js`, `*.pem`, `*.key`, `.env`, and `.env.*` (keeping `!.env.example`). |
| Upstream Error Redaction | `src/server/createApp.ts` | 79–101, 198 | Upstream error text from external AI or voice APIs was forwarded directly in error JSON without stripping accidental key or bearer token substrings. | Low | Fixed | Added `redactSensitiveText()` to scrub any `Bearer` tokens, Google key prefixes, or configured secret values before returning error responses. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Client Bundles | `vite.config.ts`, `scripts/build-extension.ts`, `src/core/apiClient.ts` | `GEMINI_API_KEY` and `FISH_AUDIO_API_KEY` are never referenced in frontend code, `VITE_*` variables, or Vite/esbuild `define` replacements. |
| Server-Side Secret Execution | `src/server/createApp.ts`, `api/index.ts`, `server.ts` | All Gemini and Fish Audio API requests happen exclusively on the server (`process.env.GEMINI_API_KEY` and `process.env.FISH_AUDIO_API_KEY`) behind `/api/*` routes. |
| Environment Template | `.env.example` | Contains only empty placeholder variable names (`GEMINI_API_KEY=`, `FISH_AUDIO_API_KEY=`, `FISH_AUDIO_VOICE_ID=`, `FISH_AUDIO_MODEL=s2.1-pro`) with no real secrets. |
| Course URL Validation | `src/core/serverUrlExtractor.ts` | Restricts course extraction to `http:`/`https:` public hosts, resolves DNS before connecting, blocks loopback and private network addresses, and enforces redirect, timeout, and size caps. |
| Cross-Origin Access | `src/server/createApp.ts` | Restricts cross-origin requests to localhost, the configured app/Vercel host, and Chrome/Edge extension origins rather than using a wildcard origin. |
| Public Endpoint Usage (Advisory) | `src/server/createApp.ts` | API keys remain hidden on the server, though `/api/*` routes do not require user sign-in yet—if you share your public Vercel URL with others, they could spend your API credits unless you add a sign-in or passcode gate. |

## PoC Verification

### Local Deploy Directory Exclusion (`.gitignore`)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Git Ignore Exclusions for Local Deployment & Build Outputs |
| Impact | Medium |
| Affected File | `.gitignore:1-14` |
| Test Scenario | Running local Vercel CLI linking (`vercel link` / `vercel env pull`) or `npm run build` before committing to GitHub. |

#### How It Was Fixed
Updated `.gitignore` so `.vercel`, `.env`, `.env.*` (except `.env.example`), `extension/`, `server.js`, `*.pem`, and `*.key` are ignored by Git.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Local Vercel CLI creates `.vercel/` or `.env.local` in workspace root | Sensitive local files sit outside tracked source |
| 2 | Git evaluates `.gitignore` rules at lines 6, 12–14 | `.vercel`, `.env`, and `.env.*` match ignore rules while `!.env.example` remains tracked |
| 3 | `git status` / `git add .` runs before pushing | **Handled Safely** — local secrets and `.vercel` state cannot be staged or committed |

#### Conclusion
**Fix Verified** - Local environment files, `.vercel` metadata, and build outputs are excluded from Git tracking while `.env.example` stays safe to commit.

### Upstream Error Secret Redaction (`src/server/createApp.ts`)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Potential Secret Echo in Upstream Error Responses |
| Impact | Low |
| Affected File | `src/server/createApp.ts:79-101, 198` |
| Test Scenario | Upstream voice or AI provider returns an error message echoing `Authorization: Bearer <secret>` or an API key string. |

#### How It Was Fixed
Added `redactSensitiveText()` and routed both `extractGeminiError()` and `synthesizeWithFishAudio()` error detail formatting through it before building JSON error payloads.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Upstream API rejects a request with an error body containing a token or key | Raw error string enters `extractGeminiError()` or `synthesizeWithFishAudio()` |
| 2 | `redactSensitiveText()` runs at `src/server/createApp.ts:79-89` | Regex patterns and exact `process.env` secret checks replace any secret value with `[REDACTED_KEY]` |
| 3 | Express sends JSON error response to client | **Handled Safely** — no credential text is returned to the browser |

#### Conclusion
**Fix Verified** - Server-side error handlers scrub sensitive token/key patterns before responding to client requests.
