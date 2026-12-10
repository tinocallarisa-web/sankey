# Ficha de tcviz.com — Sankey Diagram by TCViz

Entrada para `src/data.jsx` del repo tcviz-web. Es también la fuente de `tools/gen_infographic.py` (infografías y
capturas de la ficha de AppSource): se corrige aquí, no en la imagen. Todo lo que dice sale del código de la 1.0
(capabilities.json, src/visual.ts, src/model.ts, src/migration.ts) y de docs/support.html.

Pendiente al publicar: `pending: false`, `appSource`, `youtube` (solo `https://www.youtube.com/watch?v=…`), `updated`,
imágenes con su `?v=`. Precio decidido por Tino el 07-12-2026: 1,99 USD/mes · 19 USD/año (plan `sankey-pro`), con prueba
gratuita (se marca en Partner Center y no se promete aquí).

```js
  {
    id: "sankey", pending: true,
    docs: "https://tinocallarisa-web.github.io/sankey/support.html",
    certified: false,
    screenshot: "/logos/screenshots/sankey.png?v=1",
    infographic: "/logos/screenshots/sankey-infographic.png?v=1",
    appSource: "",
    youtube: "https://www.youtube.com/watch?v=SHV4abeKqK0",
    guide: "/guides/sankey.html",
    name: "Sankey Diagram by TCViz",
    icon: "/logos/icons/sankey.png",
    tagline: "Sankey diagram for Power BI that adds up: flows with cycles, stages or customer migration, with budget comparison in Pro.",
    seoTitle: "Sankey Diagram for Power BI: Flows, Stages, Customer Migration, Budget vs Actual | tcviz",
    seoDescription: "A Power BI Sankey diagram with proportional widths, readable labels and a layout that stays put when you filter. Pairs with cycles, 2 to 10 stages or customer migration. Budget comparison, what explains the change and small multiples in Pro.",
    category: "Flow",
    price: 1.99,
    version: "1.0.0.0",
    updated: "",
    downloads: 0,
    rating: 0,
    tags: ["Sankey", "Flow", "Customer migration", "Budget vs actual"],
    summary: "A Sankey diagram should answer where it goes and whether it adds up. Sankey Diagram by TCViz draws the flows of your model with proportional widths, a layout that stays put when you filter and labels you can read at report size. It takes the data you already have: a flow table with cycles, two to ten fields in a row, or the monthly segment of each customer, with New and Lost. Cycles are drawn as returns, small nodes can be grouped without changing any total, and a status line counts zeros, negatives and unbalanced nodes instead of hiding them. Pro adds the comparison with budget or prior period on every flow, the flows that explain the change, grouping by field, small multiples, a dot per customer in migration mode and six style templates.",
    features: [
      { id: "F01", name: "Three data shapes", desc: "Source and Target with cycles, 2 to 10 stages, or Entity, Period and State for customer migration with New and Lost.", free: true, pro: true },
      { id: "F02", name: "A layout you can trust", desc: "Widths on one scale, nodes that stay put when you filter, cycles and loops drawn as returns.", free: true, pro: true },
      { id: "F03", name: "Readable at report size", desc: "Names on two lines, leader lines when labels collide, black or white text depending on the ribbon.", free: true, pro: true },
      { id: "F04", name: "Odd data, said", desc: "The status line counts zeros, negatives, nodes where inflow ≠ outflow and rows with a single stage.", free: true, pro: true },
      { id: "F05", name: "Group and fold", desc: "Small nodes into \"Other\" by % or top N, branches folded with ‹; totals never change.", free: true, pro: true },
      { id: "F06", name: "Trace the paths", desc: "Hover a node to trace every path; color flows by first or last stage; flow bundling; arrows.", free: true, pro: true },
      { id: "F07", name: "Native interactions", desc: "Cross-filtering, highlight, bookmarks, report page tooltips, keyboard, high contrast, on-object formatting.", free: true, pro: true },
      { id: "F08", name: "Conditional formatting (fx)", desc: "fx on node and flow colors; dynamic format strings; 44 languages with right to left.", free: true, pro: true },
      { id: "F09", name: "Budget or prior period", desc: "A mark on every flow with the comparison width, and the change in labels and tooltips.", free: false, pro: true },
      { id: "F10", name: "What explains the change", desc: "The flows that moved the total most, as a bridge that adds up, with Copy summary.", free: false, pro: true },
      { id: "F11", name: "Group by field and small multiples", desc: "Regions folded into zones; one diagram per value with the same order and colors.", free: false, pro: true },
      { id: "F12", name: "Dot flow and collection styles", desc: "One dot per customer in migration mode; Boardroom, Ledger, Editorial, Signal, Aurora and Terrace.", free: false, pro: true }
    ],
    dataRoles: [
      { role: "Value", kind: "Measure", required: true, desc: "The size of each flow." },
      { role: "Source / Target", kind: "Grouping", required: false, desc: "Pairs mode: where each flow starts and ends; cycles allowed." },
      { role: "Stages", kind: "Grouping", required: false, desc: "Stages mode: 2 to 10 fields, one column of nodes each." },
      { role: "Entity / Period / State", kind: "Grouping", required: false, desc: "Migration mode: first state against last, per entity." },
      { role: "Node group (Pro)", kind: "Grouping", required: false, desc: "A field that contains a stage, to fold its nodes into it." },
      { role: "Small multiples (Pro)", kind: "Grouping", required: false, desc: "One diagram per value, up to 36." },
      { role: "Comparison (Pro)", kind: "Measure", required: false, desc: "Budget or prior period for every flow." },
      { role: "Tooltips", kind: "Measure", required: false, desc: "Up to 10 extra values in the tooltip." }
    ],
    quickStart: [
      "Install Sankey Diagram by TCViz from Microsoft AppSource",
      "Drag the origin into Source, the destination into Target and a measure into Value",
      "Or drag two to ten fields into Stages, in reading order",
      "Or the customer into Entity, the date into Period and the segment into State, with Count of the customer in Value"
    ],
    freemium: {
      free: "A complete Sankey that does not cap your nodes: pairs with cycles, 2 to 10 stages and customer migration; proportional layout that stays put; returns and loops; node order and custom drag; grouping of small nodes and folding of branches; flow colors by stage, bundling and arrows; labels that fit at report size; data warnings in the status line; conditional formatting (fx); Report theme and Classic; cross-filtering, highlight, keyboard, high contrast, setup guide and 44 languages.",
      pro: [
        "Comparison with budget or prior period",
        "What explains the change, with Copy summary",
        "Group nodes by field",
        "Small multiples",
        "Dot flow in migration mode",
        "Six collection styles"
      ]
    },
    formattingPane: [
      { group: "Style template", items: "Report theme, Classic; Boardroom, Ledger, Editorial, Signal, Aurora, Terrace (Pro); setup guide; copy or paste format" },
      { group: "Sorting", items: "Node order by data model, name, value, minimize crossings or custom drag; Lock layout; empty stage values" },
      { group: "Node clustering", items: "Small nodes by % or top N; by field (Pro); group label; remember expanded" },
      { group: "Nodes", items: "Color with fx or per node, width, spacing, shape" },
      { group: "Flows", items: "Color by source, target or stage, fx, opacity, curvature, minimum width, arrows, bundling, dot flow (Pro)" },
      { group: "Comparison (Pro)", items: "Mark on ribbons, change in labels, mark color, what explains the change" },
      { group: "Labels", items: "Node and flow labels, content, stage headers, font, bold, color, display units" },
      { group: "Status line, Small multiples", items: "Status line; columns, spacing, scale, titles, panel background and border" },
      { group: "Accessibility", items: "High contrast, focus color and width, minimum text size" },
      { group: "Background", items: "Color or transparent" }
    ]
  },
```
