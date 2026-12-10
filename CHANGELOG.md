# Changelog — Sankey Diagram by TCViz

## 1.0 — 10 December 2026
- First release.
- Three data shapes: pairs (Source + Target, cycles allowed), stages (2 to 10 fields) and migration (Entity + Period + State, first state against last, with New and Lost).
- Own layout, proportional and stable when you filter; returns and loops drawn below the diagram; flows that skip a stage pass through it.
- Status line that counts zeros, negatives, nodes where inflow ≠ outflow, rows with a single stage and rows read.
- Node order by data model, name, value, minimize crossings or custom drag; Lock layout.
- Node clustering: group small nodes by % or top N, expand with "+", collapse downstream branches.
- Flows colored by source, target, first or last stage; flow bundling; arrows; minimum ribbon width.
- Labels that stay readable at report size: two-line names, leader lines, black or white text on ribbons.
- Conditional formatting (fx) on nodes and flows; dynamic format strings; display units.
- Highlight, cross-filter, bookmarks, keyboard navigation, high contrast, on-object formatting, copy or paste format, setup guide.
- 44 languages, with right-to-left layout for Arabic and Hebrew.
- Pro: six collection style templates, comparison against budget or prior period with "What explains the change" and "Copy summary", group nodes by field, small multiples, and dot flow in migration mode.
