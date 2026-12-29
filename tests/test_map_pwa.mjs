import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const page = await fs.readFile(path.join(root, 'mapa/index.html'), 'utf8');
const manifestText = await fs.readFile(path.join(root, 'mapa/manifest.webmanifest'), 'utf8');
const manifest = JSON.parse(manifestText);
const install = await fs.readFile(path.join(root, 'mapa/install.js'), 'utf8');
const worker = await fs.readFile(path.join(root, 'mapa/service-worker.js'), 'utf8');
const translations = await fs.readFile(path.join(root, 'mapa/i18n.js'), 'utf8');

assert.match(page, /rel="manifest" href="\.\/manifest\.webmanifest"/);
assert.match(page, /rel="apple-touch-icon".*map-icon-180\.png/);
assert.match(page, /id="install-map"/);
assert.match(page, /id="install-help"/);
assert.match(page, /<option value="es">Castellano<\/option>/);
assert.doesNotMatch(page, /<option value="es">Español<\/option>/);
assert.equal(manifest.start_url, './');
assert.equal(manifest.scope, './');
assert.equal(manifest.display, 'standalone');
assert.equal(manifest.short_name, 'Mapa Sóller');
for (const [file, size] of [
  ['map-icon-180.png', 180], ['map-icon-192.png', 192], ['map-icon-512.png', 512]
]) {
  const image = await fs.readFile(path.join(root, 'mapa', file));
  assert.equal(image.readUInt32BE(16), size, file + ' width');
  assert.equal(image.readUInt32BE(20), size, file + ' height');
}
assert.match(install, /beforeinstallprompt/);
assert.match(install, /navigator\.standalone/);
assert.match(install, /navigator\.serviceWorker\.register\('\.\/service-worker\.js', \{scope: '\.\/'/);
assert.match(install, /installIos/);
assert.match(install, /installAndroid/);
assert.match(worker, /MAP_SCOPE\.pathname/);
assert.match(worker, /request\.method !== 'GET'/);
assert.match(translations, /installIosHint:'Safari · Compartir → Afegeix a la pantalla d’inici'/);
for (const language of ['ca', 'es', 'en', 'de', 'fr']) {
  assert.ok(translations.includes('\n  ' + language + ': {'), language);
}
console.log('PASS: el mapa tiene manifest, iconos propios, apertura directa, ayuda de instalación y cinco idiomas.');
