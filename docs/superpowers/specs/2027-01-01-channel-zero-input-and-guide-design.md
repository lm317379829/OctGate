# Channel input and user guide design

## Intent
Make the channel concurrency-limit field easy to replace when it displays `0` (the default and “unlimited” value), and give DSH users a clear, accurate guide to installing and using the plugin.

## Goals
- Let users delete the visible `0` and type a replacement without the controlled input restoring `0` or moving the caret.
- Keep the stored/API contract numeric: a non-negative safe integer; `0` means no concurrency limit.
- Improve the Chinese README into an end-to-end usage guide and make plugin metadata descriptions useful, accurate, and localized.
- Use “章鱼” for Chinese-facing brand text; keep package names, CLI commands, provider IDs, URLs, internal identifiers, and English branding intact.

## Non-goals and constraints
- No change to concurrency enforcement, persistence schema/API, provider routing, or defaults.
- No dependency changes; preserve unrelated dirty worktree changes; no reset, checkout, stage, commit, or push.
- Do not add `meta.detail`: DSH’s current plugin-details guidance uses that field for a single-image document, while an undeclared detail falls back to the package README.
- Do not claim unverified behavior in the guide; reconcile existing install/update/security caveats with current source and installed DSH docs.

## Approaches
1. **Selected: controlled text draft plus numeric state.** Keep the raw input string while editing. Blank is a valid transient draft mapped to numeric `0` (“unlimited”); valid digits map to a non-negative safe integer; invalid text remains visible, is marked invalid, and blocks saving. On blur, canonicalize valid values (including an empty draft to `0`). This avoids React replacing the input while preserving the existing numeric contract.
2. Keep `type=number` and select all on focus. Smaller change, but deletion can still be immediately undone by the controlled numeric value and is less dependable on mobile.
3. Put the full guide in a long plugin-manager description or a new detail document. A long summary is hard to scan, and `meta.detail` is the wrong text container under installed DSH guidance; use README for the full guide and concise localized descriptions for the plugin row.

## Scope and documentation shape
- Add a tested parser/draft helper for the channel’s “最大并发请求数” field and integrate it in `web/src/components/modules/channel/Form.tsx`.
- Expand root `README.md` with installation/activation, first channel setup, credentials and model authorization, groups/manual selection/failover, protocols, capabilities/parameters, balance/pricing/logs, image tools, backup/security, and verified limitations. Keep exact UI labels and code identifiers.
- Update `locale/zh.json` and `locale/zh-Hant.json` to use “章鱼聚合网关” and expand their usage-oriented descriptions; keep English title/branding in `locale/en.json` and align `package.json`’s description.

## Verification
Test the draft parser and rendered channel input first, including deleting/retyping `0`, blank-to-unlimited behavior, invalid values, and safe-integer boundaries. Verify localized metadata and README claims against the current implementation; run focused tests, the full Web and Host suites, TypeScript, build/material checks, and inspect the final diff without disturbing unrelated work.