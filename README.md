# Sankey Diagram by TCViz

A Power BI custom visual: a Sankey diagram that shows how much goes from where to where — and whether it adds up.

- Three data shapes: a flow table with cycles (Source + Target), two to ten stages, or the migration of customers between
  segments (Entity + Period + State, with New and Lost).
- Widths proportional to the value, a layout that stays put when you filter, returns and loops drawn instead of hidden.
- Labels readable at report size: names on two lines, leader lines, black or white text on ribbons.
- A status line that counts zeros, negatives and unbalanced nodes, instead of hiding them.
- Group small nodes into "Other" and fold branches, without changing any total.
- **Pro:** comparison against budget or prior period with "What explains the change", group nodes by field, small
  multiples, dot flow (one dot per customer) and six collection style templates.

Documentation: https://tinocallarisa-web.github.io/sankey/support.html
Privacy: https://tinocallarisa-web.github.io/sankey/privacy.html ·
Terms: https://tinocallarisa-web.github.io/sankey/terms.html
Sample data: [Sankey_Dataset.xlsx](Sankey_Dataset.xlsx) (flows, sales and customer segments of a fictitious beverage distributor)
Support: support@tcviz.com

## Field wells

| Well | Limit | What it does |
|---|---|---|
| Value | 1 measure | The size of each flow |
| Source, Target | 1 field each | Pairs mode: where each flow starts and ends; cycles allowed |
| Stages | 2 to 10 fields | Stages mode: one column of nodes per field |
| Entity, Period, State | 1 field each | Migration mode: first state against last, per entity |
| Node group (Pro) | 1 field | Folds the nodes of a stage into the field that contains them |
| Small multiples (Pro) | 1 field | One diagram per value, up to 36 |
| Comparison (Pro) | 1 measure | Budget or prior period for every flow |
| Tooltips | up to 10 | Extra values in the tooltip |

Rows: blocks of 30,000, with up to 10 more blocks requested (25 in migration mode).

## Privacy

The visual makes no network requests, declares no privileges and uses no browser storage. Everything is computed inside
the report.
