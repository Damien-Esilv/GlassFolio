<!--
Title: the title of the branch's single squashed commit, e.g.
feat(epic-34): new asset classes (TGLA-275, TGLA-276)
Promotion: merge: promote develop into main (vX.Y.Z)
Merge with "Create a merge commit" only.
-->

## Summary

<!-- What changes for the user, in a few lines. -->

## Tasks

<!-- One line per Notion task or bug; notion-sync reads them. -->
Closes TGLA-

## Type

- [ ] Feature (`feat/…` → `develop`)
- [ ] Fix (`fix/…` → `develop`)
- [ ] Chore, docs or CI (`chore/…` → `develop`)
- [ ] Promotion (`release/…` → `main`), changelog and roadmap updated
- [ ] Resync (`main` → `develop`)

## Checks

- [ ] The branch holds one squashed commit, rebased on its base branch
- [ ] The 6 local gates pass: `check:types`, `lint`, `check:i18n`, `check:standards`, `test:security`, `test`
- [ ] UI text in EN and FR, no hard-coded colours
- [ ] New or changed AI tools registered, `npm run mcp:catalog` run
- [ ] Tested on `dev-app.glassfolio.dev` / `dev-showcase.glassfolio.dev` (promotion only)

## Screenshots

<!-- Before / after, for any visible change. Redact personal figures. -->

## Notes for review

<!-- Risks, follow-ups, anything left out on purpose. -->
