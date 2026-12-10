# AppSource Listing — Sankey Diagram by TCViz 1.0.0.0

Copy ready to paste into Partner Center, English only. **Editing this file does not change the offer**: every field
is pasted by hand in Partner Center. The description is pasted as HTML: `python C:\tcviz\utillaje\ficha_html.py .`
writes `docs/APPSOURCE-DESCRIPTION.html`.

Limits: *Search results summary* 100 characters, *Description* 5,000 characters including the HTML tags (cut silently),
*Certification notes* 2,500 counted with CRLF and **cleared on every resubmission**.

Rules for this listing: no comparison with other marketplace visuals; no superlatives that cannot be proven. "Dynamic
format strings" and "conditional formatting (fx)" written as such (both declared in capabilities.json, checked
10-12-2026). Never mention the organisation licence (policy 100.4). Languages: say they are machine-assisted.

---

## Offer name

```
Sankey Diagram by TCViz
```

## Search results summary (max 100)

```
Sankey diagram that adds up: flows, stages or customer migration. Budget comparison in Pro.
```

## Keywords (3)

```
sankey diagram
customer migration
budget vs actual
```

- `sankey diagram` — the name of the type; Power BI has no native one, so whoever needs it searches for it here.
- `customer migration` — a problem word: someone who has to show which customers moved between segments, and the mode
  that does it without reshaping the table.
- `budget vs actual` — what Pro adds: a mark on every flow and the flows that explain the change.

No search-volume data behind this choice (10-12-2026).

## Description

```
A Sankey diagram is supposed to answer two questions at a glance: where does it go, and does it add up. Too often it answers neither. Names are cut, the nodes jump every time someone filters, a cycle in the data disappears, and a negative value is quietly dropped, so the totals no longer match the report.

Sankey Diagram by TCViz draws the flows of your Power BI model with widths you can trust and labels you can read at report size. It works with the data you already have: a table of flows, two to ten fields in a row, or the monthly segment of each customer.

BEST FOR

• Logistics and operations: plants to warehouses to channels, returns included
• Sales reviews: channel to region to product family, against budget
• Customer reviews: who moved between segments this year, who arrived and who left
• Any breakdown you want to read from the big picture to the detail

READ THE FLOWS

• Three data shapes, chosen by the fields you fill: Source and Target (cycles allowed), Stages (2 to 10 fields), or Entity, Period and State for customer migration with New and Lost
• Widths proportional to the value, on one scale; a layout that stays put when you filter
• Cycles and loops drawn as returns under the diagram, never hidden
• A status line that counts zeros, negatives and nodes where inflow and outflow differ
• Group small nodes into "Other" and fold branches without changing any total
• Hover a node to trace every path through it; color flows by their first or last stage

PRO

• Comparison with budget or prior period: a mark on every flow and the change in the labels
• What explains the change: the flows that moved the total most, as a bridge that adds up, with Copy summary for your email
• Group nodes by field, such as regions into zones
• Small multiples: one diagram per value, same order and colors, shared scale
• Dot flow in migration mode: one dot per customer inside its flow, with its name on hover
• Six collection style templates

FREE AND PRO

The free version is a complete Sankey and does not cap your nodes: the three data shapes, the layout, grouping and folding, labels and the data warnings are all in it. Pro adds the comparison and what explains it. Turn on a Pro capability while editing without a licence and it is drawn working, on your own data, under a "Pro preview" watermark that names it; reading view shows the free result.

WORKS LIKE A NATIVE VISUAL

• Click a node or a flow to filter the page; highlight from other visuals; bookmarks; report page tooltips
• Conditional formatting (fx) on node and flow colors: rules that color each node by its result
• The number format of the measure, dynamic format strings included, so labels match the rest of your report
• Power BI context menu, format on the canvas, a setup guide, and copy or paste format between visuals
• Format pane and texts in the 44 languages of Power BI, right to left for Arabic and Hebrew (machine-assisted translations)

ACCESSIBILITY

Keyboard navigation between nodes and stages, high contrast that follows Windows, text that scales with the visual and never goes below a minimum size, and an Accessibility card for focus color and width.

PRIVACY

The visual makes no network requests and declares no privileges, so Power BI does not let it send anything anywhere. Everything is computed inside your report.

GETTING STARTED

You need a measure and the fields that describe the flow; for Pro comparison, also a budget or prior period measure.

1. Flows: origin in Source, destination in Target, a measure in Value.
2. Or stages: two to ten fields in Stages, in reading order.
3. Or migration: customer in Entity, date in Period, segment in State, and Count of the customer in Value.

Documentation, FAQ and sample data: https://tinocallarisa-web.github.io/sankey/support.html
Questions: https://github.com/tinocallarisa-web/sankey/discussions
Support: support@tcviz.com
```

## Plan

| Field | Value |
|---|---|
| Plan ID | **`sankey-pro`** (exactly this: the code checks it) |
| Plan name | Sankey Diagram Pro |
| Price | 1.99 USD per user per month, 19 USD per user per year (Tino, 07-12-2026; round local prices with `utillaje/redondear_precios.py`) |
| Trial | Yes, free trial, as the other 1.99 plans |
| Plan description | ⭐ Comparison with budget or prior period on every flow, with what explains the change. ✅ Group nodes by field, small multiples, dot flow for customer migration and six style templates. ✅ Includes everything in the free version. |

## Offer setup

| Field | Value |
|---|---|
| Offer ID | `sankey-tcviz` (the code expects `tino_callarisa.sankey-tcviz.<plan>`; it can never be changed) |
| Offer alias | `sankey-diagram-by-tcviz` |
| Categories (max 2) | Flow; Part-to-whole (check the names offered in the console) |
| Industries (max 2) | Retail; Manufacturing |
| Video | — (none yet; only `https://www.youtube.com/watch?v=<id>` when there is one) |
| Support / documentation | https://tinocallarisa-web.github.io/sankey/support.html |
| Privacy | https://tinocallarisa-web.github.io/sankey/privacy.html |
| Terms (EULA) | https://tinocallarisa-web.github.io/sankey/terms.html |
| Logo | `assets/logo_300x300.png` |
| Images (Partner Center takes 5, in this order) | `assets/Screenshot_1.png` … `Screenshot_5.png` (1366x768) |
| Infographics | `assets/infographic.png`, `assets/infographic-pro.png`: for the website, not for Partner Center |
| Certification notes | `docs/CERTIFICATION-NOTES-SHORT.txt` |
| Sample .pbix | to be built by Tino in Desktop with the production package and `Sankey_Dataset.xlsx` (pages Pairs, Stages, Migration, Tips & Hints) |
