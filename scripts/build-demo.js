const fs = require("node:fs");
const path = require("node:path");

/**
 * Generira web/demo.html iz web/index.html s ukljucenim demo nacinom rada.
 * Demo stranica radi bez lanca i novcanika - za prikaz sucelja.
 *
 *   node scripts/build-demo.js
 */

const webDir = path.join(__dirname, "..", "web");
const source = path.join(webDir, "index.html");
const target = path.join(webDir, "demo.html");

const marker = 'const DEMO = new URLSearchParams(location.search).has("demo");';
const html = fs.readFileSync(source, "utf8");

if (!html.includes(marker)) {
  throw new Error(`U ${source} nije pronadjena linija s DEMO zastavicom.`);
}

fs.writeFileSync(target, html.replace(marker, "const DEMO = true;"));
console.log(`Zapisano ${path.relative(process.cwd(), target)}`);
