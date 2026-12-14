# -*- coding: utf-8 -*-
"""Páginas publicadas (docs/) de Sankey Diagram by TCViz (adaptado de Gantt/tools/gen_docs.py).

Estilo, cabecera y buscador: los de Word Cloud (certificado), como Gantt y Treemap. El contenido describe lo que hace el
código (capabilities.json, stringResources/en-US, src/visual.ts, src/model.ts, src/layout.ts, src/grouping.ts,
src/migration.ts, src/explain.ts, 10-12-2026); si cambia una función, cambiarla aquí y regenerar:
    python tools/gen_docs.py
Para OKviz: "conditional formatting (fx)" y "dynamic format strings" van escritos tal cual.
VIDEO = "" omite la sección del vídeo. Datos de ejemplo: Sankey_Dataset.xlsx del repo.
"""
import io, json, os, re, html

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WC = r"C:\tcviz\dev\WordCloud\docs"
NAME = "Sankey Diagram by TCViz"
BASE = "https://tinocallarisa-web.github.io/sankey/"
REPO = "https://github.com/tinocallarisa-web/sankey"
VERSION = json.load(io.open(os.path.join(ROOT, "pbiviz.json"), encoding="utf-8"))["visual"]["version"]
SHOWN = "1.0" if VERSION.startswith("0.") else ".".join(VERSION.split(".")[:2])
FECHA = "14 December 2026"
VIDEO = "https://www.youtube.com/watch?v=SHV4abeKqK0"

# El registro de cambios es CHANGELOG.md: [(cabecera, [líneas])]
_partes = re.split(r"^## ", io.open(os.path.join(ROOT, "CHANGELOG.md"), encoding="utf-8").read(), flags=re.M)[1:]
CHANGES = [(p.partition("\n")[0].strip(), [l[2:].strip() for l in p.splitlines() if l.startswith("- ")]) for p in _partes]

plantilla = io.open(os.path.join(WC, "privacy.html"), encoding="utf-8").read()
HEAD = plantilla[:plantilla.index("<body>")]
HEADER = plantilla[plantilla.index("<header>"):plantilla.index("</header>") + len("</header>")]
sup = io.open(os.path.join(WC, "support.html"), encoding="utf-8").read()
SCRIPT = sup[sup.rindex("<script"):sup.rindex("</script>") + len("</script>")]


def page(title, sub, body, nav="", search=False):
    head = HEAD.replace("Privacy Policy – Word Cloud by TCViz", f"{title} – {NAME}")
    hdr = HEADER.replace("Word Cloud by TCViz", NAME).replace(">Privacy Policy<", f">{html.escape(sub)}<")
    sb = ""
    if search:
        sb = '''<div class="searchbar">
  <div class="searchbox">
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
         stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <input id="docsearch" type="search" placeholder="Search the documentation — try &quot;stages&quot;, &quot;migration&quot;, &quot;group small nodes&quot;…"
           autocomplete="off" aria-label="Search the documentation">
    <button id="searchclear" type="button" aria-label="Clear search" hidden>&times;</button>
  </div>
  <div id="searchstatus" class="search-status" role="status" aria-live="polite"></div>
</div>
'''
    foot = f'''<footer>
  <div style="margin-bottom:10px;">
    <a href="{BASE}support.html">Documentation</a>
    <a href="{BASE}privacy.html">Privacy Policy</a>
    <a href="{BASE}terms.html">Terms of Use</a>
    <a href="{BASE}changelog.html">Changelog</a>
    <a href="{REPO}/discussions" target="_blank">Discussions</a>
    <a href="{REPO}" target="_blank">GitHub</a>
    <a href="https://tcviz.com" target="_blank">tcviz.com</a>
  </div>
  <p>© 2026 TCViz · {NAME} · <a href="mailto:support@tcviz.com">support@tcviz.com</a></p>
</footer>
'''
    return (head + "<body>\n" + hdr + "\n" + nav + sb + body + foot + (SCRIPT if search else "") + "\n</body>\n</html>\n")


# ── Datos comunes (contrastados con capabilities.json, stringResources/en-US y src/, 10-12-2026) ──────────────────

FIELDS = [
    ("Value", "Measure", "Yes", "The size of each flow. With Count of the entity in migration mode, each entity counts 1."),
    ("Source", "Grouping", "Pairs mode: with Target", "Where each flow starts. One field."),
    ("Target", "Grouping", "Pairs mode: with Source", "Where each flow ends. One field. A target can also be a source: cycles are allowed."),
    ("Stages", "Grouping", "Stages mode: 2 to 10 fields", "One column of nodes per field, left to right: channel → region → product. Locked while Source or Target has a field."),
    ("Entity", "Grouping", "Migration mode", "The customer, product or account that moves between states. One field."),
    ("Period", "Grouping", "Migration mode", "The date or period of each state. Dates and numbers are ordered by value, text in natural order (P2 before P10)."),
    ("State", "Grouping", "Migration mode", "The state of the entity in each period: segment, tier, status."),
    ("Node group (Pro)", "Grouping", "No, 1 field", "A field whose values contain a stage (Region inside Zone): with Group nodes → By field, nodes are folded into it."),
    ("Small multiples (Pro)", "Grouping", "No, 1 field", "One diagram per value, up to 36 panels, on a shared scale."),
    ("Comparison (Pro)", "Measure", "No, 1 measure", "Budget or prior period for the same rows: a mark on every ribbon, the change in the labels and \"What explains the change\"."),
    ("Tooltips", "Measure", "No, up to 10", "Extra values in the tooltip of a node or flow drawn from a single row."),
]

FREE_PRO = [
    ("Three data shapes: pairs (Source + Target, cycles allowed), stages (2 to 10 fields) and migration (Entity + Period + State, first state against last)", "✓", "✓"),
    ("Own layout: proportional, stable when you filter; returns and loops drawn as returns, never hidden; status line that counts zeros, negatives, unbalanced nodes and rows read", "✓", "✓"),
    ("Node order by data model, name, value, minimize crossings or custom (drag); Lock layout; options for empty stage values", "✓", "✓"),
    ("Node clustering: group small nodes by % or top N into \"Other\", expand with \"+\"; collapse downstream branches with \"‹\"; remember expanded and collapsed", "✓", "✓"),
    ("Flows colored by source, target, neutral, first stage or last stage; flow bundling for flows that skip stages; directional arrows; minimum ribbon width", "✓", "✓"),
    ("Node and flow labels with value and %, stage headers, display units, text that scales with the visual; conditional formatting (fx) on node and flow color; dynamic format strings", "✓", "✓"),
    ("Highlight, cross-filter, bookmarks, context menu, report page tooltips, keyboard navigation, high contrast, on-object formatting, copy or paste format, setup guide, 44 languages with right-to-left", "✓", "✓"),
    ("Report theme and Classic styles", "✓", "✓"),
    ("Six collection style templates: Boardroom, Ledger, Editorial, Signal, Aurora, Terrace", "—", "✓"),
    ("Comparison against budget or prior period: a mark on every ribbon, the change in labels and tooltips, \"What explains the change\" and \"Copy summary\"", "—", "✓"),
    ("Group nodes by field (Node group)", "—", "✓"),
    ("Small multiples: one diagram per value, same order and colors, shared or own scale", "—", "✓"),
    ("Dot flow in migration mode: one dot per entity, with its name on hover", "—", "✓"),
]

FORMAT = [
    ("Style template", [
        "<strong>Template</strong>: Report theme (free, default), Classic (free) or Boardroom, Ledger, Editorial, Signal, Aurora, Terrace (Pro). A style sets the node colors, the text and the background.",
        "<strong>Setup guide</strong>: the three-step guide shown while editing.",
        "<strong>Copy or paste format</strong>: while editing, a panel shows the format of this visual as text; copy it and paste it into another Sankey Diagram by TCViz, in the same report or another one, then Apply. The look travels; the Sorting and Node clustering cards, per-node colors, fx rules, display units and accessibility settings do not.",
    ]),
    ("Sorting", [
        "<strong>Node order</strong>: Data model (default: the order of the rows), Name, Value, Minimize crossings (reorders when you filter) or Custom (drag nodes up or down).",
        "<strong>Lock layout</strong>: keeps the current order of the nodes when filters change.",
        "<strong>Skip stages: empty stage value</strong> (stages mode): Show as (Blank), Skip the stage, or End the path.",
    ]),
    ("Node clustering", [
        "<strong>Group nodes</strong>: Off (default), Small nodes or By field (Pro, needs Node group).",
        "<strong>Small: below % of the stage</strong> (0–50) and <strong>Keep the top N per stage (0 = all)</strong>.",
        "<strong>Group label (empty = automatic)</strong>: the name of the grouped node; automatic is \"Other (+n)\".",
        "<strong>Remember expanded and collapsed</strong>: the groups and branches the author opens or folds while editing are kept in the report.",
    ]),
    ("Nodes", [
        "<strong>Color (fx)</strong>: conditional formatting (fx) by rules or by a field, and a <strong>Node color</strong> for each node (up to 40 listed).",
        "<strong>Width (0 = automatic)</strong> (2–40 px), <strong>Space between nodes (0 = automatic)</strong> (1–60 px), <strong>Shape</strong>: Bar, Rounded or Capsule.",
    ]),
    ("Flows", [
        "<strong>Color flows by</strong>: Auto (source), Source, Target, Neutral, First stage (follow each origin) or Last stage (where each path ends). The last two draw bands inside each ribbon.",
        "<strong>Color (fx)</strong>: conditional formatting (fx) on the flow color.",
        "<strong>Opacity %</strong> (default 38) and <strong>Curvature %</strong>.",
        "<strong>Minimum ribbon width (px, 0 = off)</strong>: thin flows are drawn wider with a dashed outline, and the status line counts them. The scale does not change.",
        "<strong>Directional arrows</strong>: Auto (returns and loops), Always or Off.",
        "<strong>Flow bundling</strong>: Off (default) or Skipped stages — flows that skip one or more columns travel together in one bundle and open on arrival.",
        "<strong>Dot flow (Pro): one dot per entity</strong> and <strong>Dot size (px, 0 = automatic)</strong>: shown only in migration mode. See <a href=\"#migration\">Migration</a>.",
    ]),
    ("Comparison (Pro)", [
        "<strong>Comparison mark on ribbons</strong>, <strong>Change in labels</strong> (Percent, Value or Off), <strong>Mark color (empty = automatic)</strong>.",
        "<strong>What explains the change</strong> and <strong>Flows in the explanation</strong> (1–10, default 5).",
    ]),
    ("Labels", [
        "<strong>Node labels</strong> and <strong>Node label content</strong>: Name, value and % of stage; Name and value; or Name.",
        "<strong>Flow labels</strong> and <strong>Flow label content</strong>: Value, or Value and % of source.",
        "<strong>Stage headers</strong>: the name and total of each column.",
        "<strong>Font</strong> (family, size and bold values), <strong>Bold node names</strong>, <strong>Bold stage headers</strong>, <strong>Text color (empty = automatic)</strong>, <strong>Display units</strong> (Auto, None, Thousands, Millions, Billions).",
        "A node name that does not fit is split into two lines, never cut with \"…\". Labels that would collide move apart with a leader line; only labels that still do not fit are dropped, and the tooltip keeps them.",
    ]),
    ("Status line", [
        "<strong>Show</strong>: the line under the diagram that counts what is not drawn as it comes: zeros, negatives, nodes where inflow ≠ outflow, rows with a single stage, grouped nodes, collapsed branches, rows read.",
    ]),
    ("Small multiples", [
        "<strong>Columns (0 = automatic)</strong>, <strong>Space between panels</strong>, <strong>Scale</strong>: Shared (same width = same value, default) or Each panel its own.",
        "<strong>Title font</strong>, <strong>Title size</strong>, <strong>Title color (empty = automatic)</strong>, <strong>Bold title</strong>, <strong>Title alignment</strong>, <strong>Panel background</strong>, <strong>Panel border</strong>, <strong>Panel border color</strong>.",
    ]),
    ("Accessibility", [
        "<strong>High contrast</strong>: Automatic (Windows setting) or On; <strong>Keyboard focus color</strong>; <strong>Keyboard focus width</strong>; <strong>Minimum text size</strong>.",
    ]),
    ("Background", [
        "<strong>Color (empty = style)</strong> and <strong>Transparent (no background)</strong>. Both take precedence over the background of a style template.",
    ]),
]

FAQ = [
    ("Which mode am I in?",
     "<p>There is no switch: the mode follows the wells you fill. Source and Target → pairs. Stages with 2 to 10 fields → stages. Entity, Period "
     "and State → migration. When a combination is incomplete, the visual says what is missing (\"Add a field to Target as well\") instead "
     "of drawing something wrong.</p>"),
    ("Why can't I drop a field into Stages?",
     "<p>Stages is locked while Source or Target has a field, and the migration wells are locked while either of the other modes is in use. "
     "Power BI does not say why; remove the fields of the other mode first.</p>"),
    ("Why does a flow go back to the left under the diagram?",
     "<p>It closes a cycle (A → B → A) or goes from a node to itself. Those flows are drawn as <strong>returns</strong>: they leave the node on "
     "the right, run in a lane below (or above) the diagram and enter the target on the left, with their full width. An A → A flow is "
     "counted once in the node's tooltip (\"Loop (counted once)\"). Nothing is hidden to make the diagram look tidy.</p>"),
    ("Why do some nodes say inflow ≠ outflow?",
     "<p>A node in the middle receives more than it sends on, or the other way round — rows that stop at that stage, for example. The status "
     "line counts those nodes and the tooltip shows \"No outflow\" or \"No inflow\" with the amount. The visual does not invent a balancing "
     "flow.</p>"),
    ("What happens with zeros and negative values?",
     "<p>A flow cannot have a negative width. Rows with 0 are not drawn and rows with negative values are left out; the status line counts "
     "both (\"Zeros not drawn: 2\", \"Negatives excluded: 1\"), so the totals you see never disagree with the model in silence.</p>"),
    ("Why did a thin flow get wider?",
     "<p><strong>Flows → Minimum ribbon width</strong> is on: flows thinner than that are drawn at that width with a dashed outline, and the "
     "status line says how many. The scale of the other flows does not change. Set it to 0 to draw every flow at its true width.</p>"),
    ("Why did the nodes change order when I filtered?",
     "<p><strong>Node order → Minimize crossings</strong> reorders the nodes every time the data changes. Use Data model (default), Name or "
     "Value for a fixed order, or turn on <strong>Lock layout</strong> to keep the order you see now. With <strong>Custom</strong> you drag "
     "nodes up or down while editing, and readers see that order.</p>"),
    ("How do I group the small nodes?",
     "<p><strong>Node clustering → Group nodes → Small nodes</strong> folds the nodes below a % of their stage (or outside the top N) into one "
     "\"Other (+n)\" node. Click its \"+\" to expand it, and \"−\" to group again. In stages mode, the \"‹\" next to a node folds everything "
     "downstream of it into \"From X (n)\". The total of every stage stays the same. With <strong>Remember expanded and collapsed</strong> "
     "on, what the author opens while editing is kept in the report.</p>"),
    ("How does migration mode work?",
     "<p>Put the customer (or product, account) in <strong>Entity</strong>, the date in <strong>Period</strong> and the segment in "
     "<strong>State</strong>, and <strong>Count</strong> of the entity in Value. For each entity the visual takes its state in the first period "
     "of the filtered range and in the last one: the left column is where they were, the right column where they are now. Entities that appear "
     "later come from <strong>New</strong>; those that are gone by the last period go to <strong>Lost</strong>. Each entity counts once on each "
     "side, so both columns add up to the same total.</p>"),
    ("What is Dot flow?",
     "<p>Pro, in migration mode: <strong>Flows → Dot flow</strong> draws every entity as a dot inside its ribbon, so you can see the customers "
     "behind each movement. Hover a dot for its name, its flow and its value; its path through the ribbon is marked. A dot keeps its place when "
     "you filter. Above 5,000 entities Dot flow turns off and the status line says so — filter the entities to see the dots.</p>"),
    ("How do I compare with a budget or the prior period?",
     "<p>Pro: add a measure to <strong>Comparison</strong>. Every ribbon gets a thin mark at its end with the width the comparison would have on "
     "the same scale — a mark taller than the ribbon means the flow went down. Labels add the change (\"+10 %\", \"new\") and the tooltip shows "
     "both values. Flows that exist only in the comparison cannot be drawn; the status line counts them.</p>"),
    ("What is \"What explains the change\"?",
     "<p>Pro, with a Comparison measure: a panel on the right that goes from the comparison total to the current total through the flows that "
     "moved it most (5 by default), and \"Other flows\" for the rest, so the bridge always adds up. In stages mode a flow is a full path "
     "(Retail → Barcelona → Water). Hover a pairs flow in the panel to highlight its ribbon. <strong>Copy summary</strong> copies the panel as "
     "text, ready for an email.</p>"),
    ("What is the \"Pro preview\" watermark?",
     "<p>While you edit a report without a licence, the Pro features you turn on (a style template, Comparison, Node group by field, Small "
     "multiples, Dot flow) are drawn working under a watermark, and Power BI shows its licence notice naming them. With small multiples, the "
     "preview shows the first 4 panels. Reading view shows the free diagram and the status line names what was not applied.</p>"),
    ("Clicking a node selects it only in the visual. Why?",
     "<p>Power BI selections are limited here to 1,000 rows, so the page is never filtered by part of a node. Above that, the selection is "
     "marked in the visual only and the status line says so. Use a slicer for large selections.</p>"),
    ("How are colors assigned?",
     "<p>Each node takes its color from its name, from the report theme or the style, so a node keeps its color when you filter or reorder. "
     "Neighbouring columns avoid repeating a color. Change any node in <strong>Nodes → Node color</strong> or use conditional formatting (fx).</p>"),
    ("How are numbers formatted?",
     "<p>With the format of the Value measure from the model, <strong>dynamic format strings</strong> included, in the report's language. "
     "<strong>Labels → Display units</strong> shortens them (Auto, Thousands, Millions, Billions).</p>"),
    ("How many rows can it use?",
     "<p>Power BI sends 30,000 rows at a time and the visual asks for more: up to about 330,000 rows, and about 780,000 in migration mode (\"Loading rows…\" "
     "while they arrive). When Power BI has more rows than that, the status line says \"Rows read (Power BI has more)\". "
     "With more than 200 different values in a column, the visual keeps the 50 largest of each stage and groups the rest into "
     "\"Other\" (the status line counts them; a group of more than 200 nodes is not expanded). If the flows still do not fit "
     "(more than 5,000 flows or 1,000 nodes), it says so instead of drawing: group nodes, use fewer fields or filter.</p>"),
    ("Can I drill down?",
     "<p>Not in this version: add the fields you need to Stages instead, and fold branches with \"‹\" or group small nodes.</p>"),
    ("Is my data sent anywhere?",
     "<p>No. The visual makes no network requests and stores nothing outside your report.</p>"),
    ("How do I get Pro?",
     "<p>On the visual's Microsoft AppSource page, choose <strong>Buy now</strong> (not Install free). Licences are per user and managed by "
     "Microsoft; restart Power BI Desktop after the licence is assigned. See <a href=\"https://tcviz.com/licensing.html\">tcviz.com/licensing</a>.</p>"),
]

TIPS = [
    "Pick the mode by the question: <strong>pairs</strong> for a flow table with cycles (plants → warehouses → channels), <strong>stages</strong> for a breakdown left to right (channel → region → product), <strong>migration</strong> for who moved where between two dates.",
    "In stages mode, put the field with the fewest values first: the diagram reads from the big picture to the detail.",
    "Read the status line: zeros, negatives, unbalanced nodes and rows with a single stage are counted there, never hidden.",
    "Too many thin nodes? <strong>Node clustering → Small nodes</strong> folds them into \"Other\" without changing any total; readers can open it with \"+\".",
    "For a slide, choose a fixed <strong>Node order</strong> (Data model, Name or Value) or turn on <strong>Lock layout</strong>, so the nodes do not move when someone filters.",
    "In migration mode use <strong>Count</strong> of the entity in Value, and a slicer on Period: the two columns are always the first and the last period of the range.",
    "Hover a node to trace every path through it; hover a flow to see its share of the source and of the target.",
    "Use <strong>Color flows by → First stage</strong> to follow each origin to the end, or <strong>Last stage</strong> to see where each path finishes.",
    "Size the visual as it will be in the report before choosing text sizes: labels, headers and figures scale with it.",
]

TROUBLE = [
    ("The status line is only an \"ⓘ\" icon", "In a small visual (under 420 × 260 px) the status line shrinks to an icon: hover it, or use a screen reader, for the full text."),
    ("\"What explains the change\" does not appear", "It needs Comparison (Pro), the option on, and room: at least 600 × 180 px and not the small size."),
    ("The visual shows the start screen", "Add the node fields — Source and Target, Stages, or Entity + Period + State — and a measure to Value."),
    ("\"Add a field to Target as well\" (or Source)", "Pairs mode needs both Source and Target."),
    ("\"Add a second field to Stages\"", "Stages mode needs at least two fields: one column of nodes per field."),
    ("\"Migration mode needs Entity, Period and State\"", "Fill the three wells; Value can be Count of the entity."),
    ("A well does not accept the field", "The wells of the other modes are locked: remove the Source/Target or Stages fields first."),
    ("\"No positive values to draw with the current filters\"", "Every row is zero or negative for the current filters."),
    ("A node or flow without a label", "Its name did not fit even on two lines: hover it, or make the visual wider or the text smaller."),
    ("Dot flow is on but there are no dots", "Dot flow is Pro and works in migration mode only, up to 5,000 entities; the status line says why it is off."),
    ("Small multiples show only 4 panels", "That is the Pro preview while editing without a licence. With Pro, up to 36 panels."),
    ("Clicks do not filter", "The report author has turned interactions off, or the visual is in format mode."),
]


def table(headers, rows):
    th = "".join(f"<th>{html.escape(h)}</th>" for h in headers)
    trs = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows)
    return f"<table><thead><tr>{th}</tr></thead><tbody>{trs}</tbody></table>"


def support():
    nav = '''<nav>
  <a href="#overview" class="active">Overview</a>
  <a href="#start">Getting started</a>
  <a href="#fields">Field Wells</a>
  <a href="#modes">Modes</a>
  <a href="#format">Format Pane</a>
  <a href="#freepro">Free and Pro</a>
  <a href="#comparison">Comparison</a>
  <a href="#migration">Migration</a>
  <a href="#tips">Tips &amp; Hints</a>
  <a href="#faq">FAQ</a>
  <a href="#accessibility">Accessibility</a>
  <a href="changelog.html">Changelog</a>
  <a href="#contact">Contact</a>
</nav>
'''
    video = (f'<div class="video-wrap"><iframe src="https://www.youtube.com/embed/{VIDEO.split("v=")[-1]}" title="{NAME} video" '
             f'allowfullscreen></iframe></div>') if VIDEO else ""
    faq = "".join(f'<details><summary>{html.escape(q)}</summary><div class="faq-body">{a}</div></details>' for q, a in FAQ)
    fmt = "".join(f'<h3>{html.escape(c)}</h3><ul>{"".join(f"<li>{x}</li>" for x in items)}</ul>' for c, items in FORMAT)
    tips = "".join(f"<li>{x}</li>" for x in TIPS)
    body = f'''<div class="wrap">

<div class="verpill">Visual v{SHOWN} &nbsp;·&nbsp; docs updated {FECHA} &nbsp;·&nbsp; <a href="changelog.html">what's new</a></div>

<h2 id="overview">Overview</h2>
<p class="lead">A Sankey diagram for Power BI that answers how much goes from where to where, and whether it adds up. Three data
shapes — a flow table with cycles, two to ten stages, or the migration of entities between states — drawn with widths proportional to
the value, a layout that stays put when you filter, and labels that stay readable at report size. What is not drawn (zeros, negatives,
unbalanced nodes) is counted in a status line, never hidden. <strong>Pro</strong> adds the comparison against a budget or prior period
with \"What explains the change\", grouping by field, small multiples, dot flow and six style templates.</p>
{video}
<h2 id="start">Getting started</h2>
<div class="card">
<ol style="padding-left:20px;font-size:14px;color:var(--t2)">
<li>Add <strong>{html.escape(NAME)}</strong> to the page. With no fields it shows a start screen with the three ways to start.</li>
<li>No data at hand? Download the <a href="{REPO}/raw/main/Sankey_Dataset.xlsx">sample data</a>: flows, sales and customer segments of a fictitious beverage distributor, one sheet per mode.</li>
<li>Pairs: drag the origin to <strong>Source</strong>, the destination to <strong>Target</strong> and a measure to <strong>Value</strong>.</li>
<li>Or stages: drag two to ten fields to <strong>Stages</strong>, in reading order, and a measure to <strong>Value</strong>.</li>
<li>Or migration: the customer to <strong>Entity</strong>, the date to <strong>Period</strong>, the segment to <strong>State</strong>, and Count of the customer to <strong>Value</strong>.</li>
<li>While you edit, a setup guide in the corner shows which data shape is in use and lets you pick a style. Close it with ✕; reopen it in Format → Style template → Setup guide.</li>
</ol>
</div>

<h2 id="fields">Field Wells</h2>
{table(["Field", "Kind", "Required", "What it does"], [(f"<strong>{a}</strong>", b, c, d) for a, b, c, d in FIELDS])}

<h2 id="modes">The three modes</h2>
<div class="card">
<ul>
<li><strong>Pairs</strong> (Source + Target): each row is a flow from one node to another. A node can be both a source and a target, so
the columns are worked out from the flows: each node goes in the column of its longest path from the left. Cycles and A → A flows are drawn as returns below the diagram.
A flow that skips a column passes through it without a node.</li>
<li><strong>Stages</strong> (2 to 10 fields): each row is a path through one column per field. The same name in two stages is two nodes.
Hovering a node or a flow traces the exact part of every ribbon that belongs to the same rows. An empty value can be shown as (Blank),
skipped, or end the path (Sorting → Skip stages).</li>
<li><strong>Migration</strong> (Entity + Period + State): first state against last state per entity, with New and Lost. See <a href="#migration">Migration</a>.</li>
</ul>
</div>

<h2 id="format">Format Pane</h2>
<div class="card">
{fmt}
</div>
<p>Format on the canvas: in format mode, click the nodes, the flows, the labels or the background to format them where they are.</p>

<h2 id="freepro">Free and Pro</h2>
{table(["Capability", "Free", "Pro"], FREE_PRO)}
<p>Without a licence, Pro features you turn on while editing are drawn working under a \"Pro preview\" watermark that names them.
Reading view shows the free diagram. Pro is sold per user on Microsoft AppSource.</p>

<h2 id="comparison">Comparison and What explains the change (Pro)</h2>
<div class="card">
<ul>
<li>Add a budget or prior-period measure to <strong>Comparison</strong>. It is read for the same rows as Value.</li>
<li>Every ribbon gets a thin mark where it arrives, with the width the comparison would have on the same scale: taller than the ribbon = the flow went down, shorter = it went up. No mark = a new flow.</li>
<li>Labels add the change (Percent or Value), the tooltip adds the comparison and the change in value and %. Flows that exist only in the comparison are counted in the status line.</li>
<li><strong>What explains the change</strong>: a panel on the right, from 600 × 180 px and not in the small size, with the comparison total, the current total and the flows that moved it most (1 to 10), plus \"Other flows\" so the bridge adds up. <strong>Copy summary</strong> copies it as text.</li>
</ul>
</div>

<h2 id="migration">Migration and Dot flow</h2>
<div class="card">
<ul>
<li>For each entity, its state in the first period of the filtered range (left) and in the last one (right). Use a slicer on Period to choose the two dates.</li>
<li>Entities that appear after the first period come from <strong>New</strong>; those missing in the last period go to <strong>Lost</strong>. Both columns add up to the number of entities (with Count in Value).</li>
<li>An entity with two different states in the same period: the first row is used, and the status line counts it.</li>
<li>Clicking a node or a flow selects every row of its entities, so other visuals are filtered by whole entities, not by one month.</li>
<li>Column headers show the first and last period; with dates, the visual shortens them to the year, the month and year, or a short date, depending on the periods.</li>
<li><strong>Dot flow</strong> (Pro, Flows card): one dot per entity inside its ribbon; hover a dot for the entity, its flow and value. Up to 5,000 entities; not drawn with small multiples. The status line says when it is off.</li>
</ul>
</div>

<h2 id="tips">Tips &amp; Hints</h2>
<div class="card"><ul>{tips}</ul></div>

<h2 id="faq">FAQ</h2>
{faq}

<h2 id="trouble">Troubleshooting</h2>
{table(["What you see", "What to do"], TROUBLE)}

<h2 id="interaction">Selection and interaction</h2>
<div class="card">
<ul>
<li>Click a node or a flow to filter the rest of the page by its rows; Ctrl/Cmd + click adds; click again to clear. Node labels respond like their node.</li>
<li>Hover a node or a flow to trace its paths: the rest is dimmed and the part of each ribbon that belongs to it is drawn darker.</li>
<li>Highlight: when another visual filters this one, the highlighted part of every node and ribbon is drawn solid and the rest dimmed.</li>
<li>Bookmarks restore the selection. Right-click opens the Power BI context menu. Report page tooltips are supported.</li>
<li>When the report author turns interactions off, clicks do not filter.</li>
</ul>
</div>

<h2 id="accessibility">Accessibility</h2>
<div class="card">
<ul>
<li>Keyboard: Tab into the diagram; ↑/↓ move between nodes of a stage, ←/→ between stages, Home/End jump, + / − expand or group a clustered node, Enter or Space selects, Ctrl+Enter adds to the selection, Esc clears, Shift+F10 or the context-menu key opens the menu. The focused node shows its tooltip and is announced.</li>
<li>Nodes are exposed to screen readers with their stage, name, value and share.</li>
<li>High contrast: Automatic follows the Windows contrast theme, or force it On in the Accessibility card.</li>
<li>Text on ribbons switches between black and white depending on what is underneath. Text scales with the size of the visual, never below the Minimum text size.</li>
</ul>
</div>

<h2 id="languages">Languages</h2>
<p>The visual's own texts and the format pane follow the report's language in the 44 languages of Power BI, with Arabic and Hebrew
laid out right to left. Translations are machine-assisted: if a text reads wrong in your language, please tell us.</p>

<h2 id="contact">Support &amp; contact</h2>
<div class="contact-box"><div class="icon">✉</div><div>
<h3>Questions, bugs, ideas</h3>
<p>Write to <a href="mailto:support@tcviz.com">support@tcviz.com</a> — a person reads and replies — or open a thread in
<a href="{REPO}/discussions" target="_blank">GitHub Discussions</a>. Bugs: <a href="{REPO}/issues" target="_blank">GitHub Issues</a>.</p>
</div></div>

</div>
'''
    return page("Documentation", "Documentation", body, nav=nav, search=True)


def privacy():
    body = f'''<div class="wrap prose">
<h1>Privacy Policy</h1>
<p><strong>Last updated:</strong> {FECHA} (version {SHOWN})</p>
<h2>1. Overview</h2>
<p>{NAME} is a Power BI custom visual developed by TCViz (Tino Callarisa). This policy describes how data is handled when you use it.</p>
<h2>2. Data collection</h2>
<p>The visual <strong>does not collect, transmit or store any data</strong>. Every calculation — the layout, the grouping of nodes, the
migration of entities, the comparison and its explanation — happens inside Power BI, on the data of your report. There is no telemetry.</p>
<h2>3. No network access</h2>
<p>The visual declares <strong>no network privileges</strong> (<code>"privileges": []</code>), so Power BI does not let it make any web request.
It uses only the Power BI visual APIs.</p>
<p>The <em>Setup guide</em> link on the start screen asks Power BI to open this documentation in your browser, only when you click it (Power BI
Desktop asks first). The visual sends nothing. <em>Copy summary</em> copies text to your clipboard only when you click it.</p>
<h2>4. Cookies and storage</h2>
<p>No cookies and no browser storage. Formatting settings, the custom node order and, if the author turns it on, the expanded and collapsed
groups are saved in your report by Power BI, like the settings of any visual.</p>
<h2>5. Licensing</h2>
<p>To know whether you have a Pro licence, the visual asks Microsoft's licensing API in Power BI (<code>IVisualLicenseManager</code>). TCViz receives
no data from this check. See the <a href="https://privacy.microsoft.com/privacystatement">Microsoft Privacy Statement</a>.</p>
<h2>6. Third parties</h2>
<p>No analytics, tracking or advertising.</p>
<h2>7. Contact</h2>
<p><a href="mailto:support@tcviz.com">support@tcviz.com</a></p>
</div>
'''
    return page("Privacy Policy", "Privacy Policy", body)


def terms():
    free = "; ".join(r[0][0].lower() + r[0][1:] for r in FREE_PRO if r[1] == "✓")
    pro = "; ".join(r[0][0].lower() + r[0][1:] for r in FREE_PRO if r[1] == "—")
    body = f'''<div class="wrap prose">
<h1>Terms of Use</h1>
<p><strong>Effective date:</strong> {FECHA} &nbsp;·&nbsp; applies to version {SHOWN} and later</p>
<h2>1. Acceptance</h2>
<p>By installing or using {NAME} ("the Visual"), you agree to these Terms of Use. If you do not agree, do not install or use the Visual.</p>
<h2>2. License grant</h2>
<p>TCViz grants you a non-exclusive, non-transferable, revocable license to use the Visual within Microsoft Power BI, subject to these Terms
and any applicable Microsoft AppSource subscription terms.</p>
<p><strong>Free tier:</strong> available to all users at no cost. Includes: {html.escape(free)}.</p>
<p><strong>Pro tier:</strong> available through a Microsoft AppSource subscription, licensed per user. Adds: {html.escape(pro)}.
Without an active licence, Pro features are shown in edit mode only, as a preview marked with a watermark; reading view shows the free result.</p>
<h2>3. Restrictions</h2>
<ul>
<li>Do not reverse-engineer, decompile or disassemble the Visual, except where applicable law permits it.</li>
<li>Do not redistribute, resell, sublicense or transfer the Visual.</li>
<li>Do not remove or alter proprietary notices, branding or watermarks.</li>
<li>Do not use the Visual in breach of applicable laws.</li>
</ul>
<h2>4. Intellectual property</h2>
<p>The Visual, including its source code, design and documentation, is the intellectual property of TCViz. The source code is published on
GitHub for transparency and review; publication does not grant a licence to copy it or to build competing products.</p>
<h2>5. Disclaimer of warranties</h2>
<p>The Visual is provided "as is", without warranty of any kind, express or implied, including merchantability, fitness for a particular
purpose and non-infringement. TCViz does not warrant that the Visual will be error-free or uninterrupted.</p>
<h2>6. Limitation of liability</h2>
<p>To the maximum extent permitted by law, TCViz shall not be liable for any indirect, incidental, special, consequential or punitive damages
arising from the use of, or inability to use, the Visual.</p>
<h2>7. Updates</h2>
<p>TCViz may update the Visual and these Terms. Updated Terms are posted at this address with a new date; continued use means acceptance.</p>
<h2>8. Governing law</h2>
<p>These Terms are governed by the laws of Spain. Any dispute shall be resolved in the courts of Barcelona, Spain.</p>
<h2>9. Contact</h2>
<p><a href="mailto:support@tcviz.com">support@tcviz.com</a></p>
</div>
'''
    return page("Terms of Use", "Terms of Use", body)


def changelog():
    bloques = []
    for cab, items in CHANGES:
        lis = "".join(f"<li>{html.escape(x)}</li>" for x in items)
        bloques.append(f'<div class="card"><h3>{html.escape(cab)}</h3><ul>{lis}</ul></div>')
    body = f'<div class="wrap prose"><h1>Changelog</h1><p>{NAME} · current version {SHOWN}</p>{"".join(bloques)}</div>\n'
    return page("Changelog", "Changelog", body)


def main():
    os.makedirs(os.path.join(ROOT, "docs"), exist_ok=True)
    for nombre, f in (("support.html", support), ("privacy.html", privacy), ("terms.html", terms), ("changelog.html", changelog)):
        io.open(os.path.join(ROOT, "docs", nombre), "w", encoding="utf-8", newline="\n").write(f())
    io.open(os.path.join(ROOT, "docs", "index.html"), "w", encoding="utf-8", newline="\n").write(
        f'<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=support.html"><title>{NAME}</title><a href="support.html">Documentation</a>\n')
    print("docs:", sorted(os.listdir(os.path.join(ROOT, "docs"))))


if __name__ == "__main__":
    main()
