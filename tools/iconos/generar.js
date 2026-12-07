/**
 * Icono de Sankey Diagram by TCViz (sistema Nord de test_visuales/iconos/icons.js):
 * teja #ECEFF4, trazo #2E3440 de 12, estructura #5E81AC / #88C0D0 / blanco, #A3BE8C una sola vez (el dato).
 *
 *   node tools/iconos/generar.js
 * Escribe: assets/icon.png (20x20, el del paquete), assets/logo_300x300.png (Partner Center),
 * tools/iconos/sankey.png (300x300, para web/logos/icons/ cuando se publique la ficha web)
 * y tools/iconos/landing-96.png (la pantalla de inicio usa un PNG de 96 px en src/landingIcon.ts).
 * sharp vive en el repo de la web; aquí solo se reutiliza (no se escribe nada en C:\tcviz\web).
 */
const fs = require("fs");
const path = require("path");
const sharp = require(path.join("C:", "tcviz", "web", "node_modules", "sharp"));

const AQUI = __dirname;
const ROOT = path.dirname(path.dirname(AQUI));
const svg = fs.readFileSync(path.join(AQUI, "sankey.svg"));

(async () => {
  const salidas = [
    [20, path.join(ROOT, "assets", "icon.png")],
    [300, path.join(ROOT, "assets", "logo_300x300.png")],
    [300, path.join(AQUI, "sankey.png")],
    [96, path.join(AQUI, "landing-96.png")],
  ];
  for (const [size, dest] of salidas) {
    // Fondo blanco: AppSource no trata la transparencia de forma fiable.
    const png = await sharp(svg, { density: 300 }).resize(size, size).flatten({ background: "#FFFFFF" }).png().toBuffer();
    fs.writeFileSync(dest, png);
    console.log(size + "x" + size + " -> " + path.relative(ROOT, dest));
  }
})().catch(e => { console.error(e); process.exit(1); });
