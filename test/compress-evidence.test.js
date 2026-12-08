const test = require('node:test');
const assert = require('node:assert/strict');
const { compressEvidenceImage } = require('../src/compress-evidence');

test('compresses transaction evidence to WebP and limits image dimensions', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="1000"><rect width="2000" height="1000" fill="white"/><text x="80" y="500" font-size="80">Receipt evidence</text></svg>');
  const compressed = await compressEvidenceImage(svg);
  const metadata = await require('sharp')(compressed).metadata();

  assert.equal(metadata.format, 'webp');
  assert.equal(metadata.width, 1600);
  assert.equal(metadata.height, 800);
});