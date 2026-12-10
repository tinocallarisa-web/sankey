# Sankey Diagram by TCViz — Tips & Hints (1.0.0.0)

A Sankey diagram that shows how much goes from where to where, and whether it adds up. Pro adds the comparison with a
budget or the prior period and what explains the change. This page is the short version of everything worth knowing.
Full documentation, with search: <https://tinocallarisa-web.github.io/sankey/support.html>

## Quick start

There is no mode switch: the visual follows the wells you fill.

1. Pairs: the origin in Source, the destination in Target, a measure in Value. A node can be both, so cycles work.
2. Stages: two to ten fields in Stages, in reading order (channel, region, product), and a measure in Value.
3. Migration: the customer in Entity, the date in Period, the segment in State, and Count of the customer in Value.

The most common surprise: a well does not accept the field you drop. The wells of the other modes are locked: remove
the Source and Target fields before using Stages, and the other way round.

## Field wells

| Well | Limit | What it does |
|---|---|---|
| Value | 1 measure | The size of each flow. |
| Source, Target | 1 field each | Pairs mode. Where each flow starts and ends. |
| Stages | 2 to 10 fields | Stages mode. One column of nodes per field. |
| Entity, Period, State | 1 field each | Migration mode. First state against last state of each entity. |
| Node group (Pro) | 1 field | A field that contains a stage (Zone contains Region): folds its nodes into it. |
| Small multiples (Pro) | 1 field | One diagram per value, up to 36, on a shared scale. |
| Comparison (Pro) | 1 measure | Budget or prior period for the same rows. |
| Tooltips | up to 10 | Extra values in the tooltip; report page tooltips work too. |

Rows: 30,000 at a time; the visual asks for up to 10 more blocks (25 in migration mode), and the status line says when
Power BI has more.

## Reading it

- The width of a node or a ribbon is its value, on one scale for the whole diagram.
- A ribbon that runs back under the diagram is a return: it closes a cycle or goes from a node to itself.
- The status line under the diagram counts what is not drawn as it comes: zeros, negatives, nodes where inflow ≠ outflow,
  rows with a single stage, grouped nodes and collapsed branches.
- "Other (+3)" is three small nodes grouped together; "From Retail (4)" is a folded branch. Totals do not change.
- In migration mode, the left column is the first period of the filter and the right column the last one. New and Lost
  are the customers who arrived or left in between.

## Format pane

- Style template — Report theme and Classic (free), or Boardroom, Ledger, Editorial, Signal, Aurora, Terrace (Pro).
  Setup guide, and Copy or paste format to reuse the look in another Sankey.
- Sorting — node order by data model, name, value, minimize crossings or custom drag; Lock layout; what to do with an
  empty stage value.
- Node clustering — group small nodes by % of the stage or top N; By field (Pro); remember what is expanded.
- Nodes — color with conditional formatting (fx) or one color per node, width, spacing, shape.
- Flows — color by source, target, first or last stage; conditional formatting (fx); opacity, curvature, minimum width,
  arrows, flow bundling; Dot flow in migration mode (Pro).
- Comparison (Pro), Labels, Status line, Small multiples, Accessibility, Background.
- Format on the canvas: in format mode, click the nodes, flows, labels or background.

## Pro

- Comparison: a thin mark at the end of each ribbon has the width of the budget or prior period. Taller than the ribbon:
  the flow went down. Labels add the change, "+10 %" or "new".
- What explains the change: a panel that goes from the comparison total to the current one through the flows that moved
  it most, plus "Other flows". Copy summary puts it on the clipboard as text.
- Group nodes by field: Node group = Zone, Group nodes = By field, and the regions fold into their zone.
- Small multiples: one diagram per value, same order and colors, shared scale by default.
- Dot flow (migration): one dot per customer inside its ribbon; hover a dot for its name. Up to 5,000 customers.

## Interaction

- Click a node or a flow to filter the page by its rows; Ctrl+click adds; click again to clear. In migration mode the
  filter takes whole customers. Above 1,000 rows the selection stays in the visual and the status line says so.
- Hover a node or a flow to trace its paths. Click "+" on "Other" to open it, "‹" next to a node to fold what follows.
- Custom order: drag a node up or down while editing; readers see that order.
- Keyboard: Tab into the diagram, arrows between nodes and stages, + and − on grouped nodes, Enter selects, Esc clears,
  Shift+F10 opens the Power BI menu.

## Good to know

- Minimize crossings reorders the nodes every time you filter. For a slide, choose Data model, Name or Value, or turn on
  Lock layout.
- A thin ribbon with a dashed outline is drawn wider than its value: Flows → Minimum ribbon width. Set it to 0 for true
  widths.
- A node without a label: its name does not fit even on two lines. Hover it, or give the visual more width.
- Migration with a date in Period: the headers are shortened to the year or the month, depending on the dates.
- Dot flow turns off above 5,000 customers; filter them (a slicer on Customer) to see the dots.

## Free and Pro

Free is a complete Sankey: the three modes, the layout, returns and loops, node clustering and folding, flow bundling,
labels, conditional formatting (fx), Report theme and Classic, filtering, highlight, keyboard, high contrast and 44
languages. While editing without a licence, Pro features are drawn working on your own data under a Pro preview watermark;
reading view shows the free result.

## Privacy

No network requests and no privileges: everything is computed inside your report.

Questions: <https://github.com/tinocallarisa-web/sankey/discussions> · support@tcviz.com
