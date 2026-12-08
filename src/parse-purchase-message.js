const MAGNITUDES = {
  K: 1e3,
  M: 1e6,
  B: 1e9,
  T: 1e12,
};
const TRANSACTION_NUMBER_PATTERN = /^\s*(?:T\s+)?Transaksi\s+(?:Beli(?:\s*#\s*|\s+(?:Ke\s+)?)|Ke\s+)(\d+)\s*$/i;
const TRANSACTION_NUMBER_SEARCH_PATTERN = /(?:^|[^\p{L}\p{N}_])(?:T\s+)?Transaksi\s+(?:Beli(?:\s*#\s*|\s+(?:Ke\s+)?)|Ke\s+)(\d+)(?!\d)/iu;

function normalizeTransactionLine(line) {
  return line
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/^[\s>*_~`•-]+|[\s*_~`]+$/gu, '')
    .replace(/\u00A0/g, ' ')
    .trim();
}

function parseIncome(value) {
  const match = value.trim().match(/^(\d+(?:[.,]\d+)?)\s*([KMBT])?\s*(?:\/\s*s)?$/i);
  if (!match) {
    throw new Error(`Income tidak valid: ${value}`);
  }

  const amount = Number(match[1].replace(',', '.'));
  const multiplier = MAGNITUDES[(match[2] || '').toUpperCase()] || 1;
  const normalized = amount * multiplier;
  if (!Number.isFinite(normalized) || normalized > Number.MAX_SAFE_INTEGER) {
    throw new Error(`Income di luar batas: ${value}`);
  }

  return normalized;
}

function parsePrice(value) {
  const match = value.trim().match(/^(\d+(?:[.,]\d+)*)\s*([KMBT])?$/i);
  if (!match) {
    throw new Error(`Harga beli tidak valid: ${value}`);
  }

  const amountText = match[1];
  const suffix = (match[2] || '').toUpperCase();
  let amount;

  if (suffix) {
    if (!/^\d+(?:[.,]\d+)?$/.test(amountText)) {
      throw new Error(`Harga beli tidak valid: ${value}`);
    }
    amount = Number(amountText.replace(',', '.'));
  } else if (/^\d+$/.test(amountText)) {
    amount = Number(amountText);
  } else if (/^\d{1,3}(?:[.,]\d{3})+$/.test(amountText)) {
    amount = Number(amountText.replace(/[.,]/g, ''));
  } else {
    throw new Error(`Harga beli tidak valid: ${value}`);
  }

  const normalized = amount * (MAGNITUDES[suffix] || 1);
  if (!Number.isSafeInteger(normalized)) {
    throw new Error(`Harga beli di luar batas atau bukan bilangan bulat: ${value}`);
  }

  return normalized;
}

function parsePurchaseMessage(message) {
  if (typeof message !== 'string' || !message.trim()) {
    throw new Error('Pesan transaksi kosong.');
  }

  const lines = message.replace(/\r/g, '').split('\n');
  const buyerMatch = lines.find((line) => /^\s*Pembeli\s*\((.+)\)\s*$/i.test(line));
  const normalizedLines = lines.map(normalizeTransactionLine);
  const transactionMatch = normalizedLines
    .map((line) => line.match(TRANSACTION_NUMBER_PATTERN))
    .find(Boolean)
    || message.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').match(TRANSACTION_NUMBER_SEARCH_PATTERN);
  const listStart = lines.findIndex((line) => /^\s*List\s+Item\s*:?\s*$/i.test(line));

  if (!transactionMatch) throw new Error('Nomor transaksi tidak ditemukan.');
  if (listStart < 0) throw new Error('Bagian "List Item" tidak ditemukan.');

  const buyerName = buyerMatch
    ? buyerMatch.match(/^\s*Pembeli\s*\((.+)\)\s*$/i)[1].trim()
    : '';
  const transactionNumber = Number(transactionMatch[1]);
  if (!Number.isSafeInteger(transactionNumber) || transactionNumber > 2_147_483_647) {
    throw new Error('Nomor transaksi tidak valid.');
  }
  const items = [];

  for (const line of lines.slice(listStart + 1)) {
    if (!line.trim()) continue;
    const itemMatch = line.match(/^\s*\d+[.)]\s*(.+)\s*$/);
    if (!itemMatch) continue;

    const fields = itemMatch[1].split('|').map((field) => field.trim());
    if (fields.length !== 5 || fields.some((field) => !field)) {
      throw new Error(`Item tidak sesuai format "Nama Brainrot | Mutasi | Trait | Income | Harga Beli": ${line.trim()}`);
    }

    const [name, mutation, trait, incomeText, purchasePriceText] = fields;
    items.push({
      name,
      mutation,
      trait,
      income_per_second: parseIncome(incomeText),
      purchase_price: parsePrice(purchasePriceText),
    });
  }

  if (!items.length) throw new Error('Tidak ada item transaksi yang dapat dibaca.');

  return { buyer_name: buyerName, transaction_number: transactionNumber, items };
}

module.exports = { parsePurchaseMessage };
