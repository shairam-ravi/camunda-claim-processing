# UI redesign pack

| File | What it is |
|---|---|
| `UI-SPEC.md` | The specification: principles, shell, components, every screen, states, data, accessibility, build order. |
| `tokens.css` | Design tokens (colours, type, spacing, radius, sizes) as CSS variables. |
| `reference/*.html` | Static mockups exported from the design canvas. Open in a browser for the look; sample data only. |

Reference screens: `requests.html`, `triage.html`, `verify-claim.html`, `approve-outcome.html`, `notifications-panel.html`.

## Prompt to start in Claude Code (plan mode)

> Read docs/ui/UI-SPEC.md, docs/ui/tokens.css and open the mockups in docs/ui/reference/. Compare them with the current frontend and the API client. First list: (1) any data in UI-SPEC section 7 that the API does not return yet, (2) your slice plan following section 9. Don't change the backend and don't write code until I approve the plan. Then implement one slice at a time, test-first, one commit per slice, and stop after each slice for my review.
