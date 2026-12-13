const { createHash } = require('node:crypto');
const { readFileSync, readdirSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const manifest = require('./manifest.json');

const sha256 = input => createHash('sha256').update(input).digest('hex');

function verifiedFile(file, expectedHash) {
  const content = readFileSync(path.join(__dirname, file));
  if (sha256(content) !== expectedHash) throw new Error(`Unexpected font fixture digest for ${file}`);
  return content;
}

const emittedDir = process.argv[2];
if (emittedDir) {
  const emittedHashes = new Set(readdirSync(emittedDir).filter(file => file.endsWith('.woff2'))
    .map(file => sha256(readFileSync(path.join(emittedDir, file)))));
  for (const asset of manifest.assets) {
    if (!emittedHashes.has(asset.sha256)) throw new Error(`Missing emitted font ${asset.name}`);
  }
} else {
  const next = require('/app/apps/web/node_modules/next/package.json');
  if (next.version !== manifest.nextVersion) throw new Error('Review the font fixtures for this Next.js version.');
  for (const asset of manifest.assets) verifiedFile(asset.file, asset.sha256);
  for (const license of manifest.licenses) verifiedFile(license.file, license.sha256);
  const responses = Object.fromEntries(manifest.fonts.map(font => [font.url,
    verifiedFile(font.cssFile, font.cssSha256).toString().replaceAll('__FONT_ORIGIN__/fonts', path.join(__dirname, 'assets'))]));
  writeFileSync(path.join(__dirname, 'responses.cjs'), `module.exports = ${JSON.stringify(responses)};\n`);
}
