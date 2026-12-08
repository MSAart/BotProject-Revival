const sharp = require('sharp');

const MAX_DIMENSION = 1600;

async function compressEvidenceImage(imageBuffer) {
  return sharp(imageBuffer, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({
      width: MAX_DIMENSION,
      height: MAX_DIMENSION,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: 76, effort: 4 })
    .toBuffer();
}

module.exports = { compressEvidenceImage };