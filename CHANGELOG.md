# Changelog — Sankey Diagram by TCViz

## 1.0.0.1 — 14 December 2026
- Large data stays responsive: with more than 200 different values in a column, the 50 largest of each stage are drawn and the rest are grouped into "Other", with the total kept and the status line counting them. A group of more than 200 nodes is not expanded.
- When the flows still do not fit (more than 5,000 flows or 1,000 nodes, for example pairs where every node is both source and target), the visual says so and suggests grouping, fewer fields or a filter, instead of drawing.
- Node colors are chosen much faster with thousands of nodes.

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
