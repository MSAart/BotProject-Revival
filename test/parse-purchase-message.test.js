const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePurchaseMessage } = require('../src/parse-purchase-message');

const sampleMessage = `Pembeli (Nama Kontak)
Transaksi ke 51
List Item:
1. Dragon Ceneloni | Ilahi | 2 Trait | 1.2 b/s | 160.000
2. Strawberry Elephant | Galaxy | 3 Trait | 850 M/s | 250K`;

test('parses transaction details and normalizes income and price', () => {
  assert.deepEqual(parsePurchaseMessage(sampleMessage), {
    buyer_name: 'Nama Kontak',
    transaction_number: 51,
    items: [
      {
        name: 'Dragon Ceneloni',
        mutation: 'Ilahi',
        trait: '2 Trait',
        income_per_second: 1_200_000_000,
        purchase_price: 160_000,
      },
      {
        name: 'Strawberry Elephant',
        mutation: 'Galaxy',
        trait: '3 Trait',
        income_per_second: 850_000_000,
        purchase_price: 250_000,
      },
    ],
  });
});

test('parses transactions without a buyer header', () => {
  const message = 'Transaksi ke 52\nList Item:\n1. Brainrot | Ilahi | 1 Trait | 20 M/s | 10K';

  assert.deepEqual(parsePurchaseMessage(message), {
    buyer_name: '',
    transaction_number: 52,
    items: [
      {
        name: 'Brainrot',
        mutation: 'Ilahi',
        trait: '1 Trait',
        income_per_second: 20_000_000,
        purchase_price: 10_000,
      },
    ],
  });
});

test('accepts supported transaction purchase heading variants', () => {
  for (const heading of [
    'Transaksi Beli#50',
    'Transaksi Beli 50',
    'Transaksi Beli ke 50',
    'transaksi ke 50',
    'T Transaksi Beli ke 50',
  ]) {
    const message = `${heading}\nList Item:\n1. Brainrot | Ilahi | 1 Trait | 20 M/s | 10K`;
    assert.equal(parsePurchaseMessage(message).transaction_number, 50, heading);
  }
});

test('accepts formatted transaction headings with invisible characters or image prefixes', () => {
  for (const heading of [
    '*Transaksi ke 52*',
    '> Transaksi ke 52',
    '📷 Transaksi ke 52',
    'Transaksi\u200B ke 52',
    'Transaksi\u00A0ke 52',
    '📷 Caption: Transaksi ke 52',
    'Transaksi\nke 52',
  ]) {
    const message = `${heading}\nList Item\n1. Brainrot | Ilahi | 1 Trait | 20 M/s | 10K`;
    assert.equal(parsePurchaseMessage(message).transaction_number, 52, heading);
  }
});

test('accepts list item headers with or without a colon', () => {
  for (const header of ['List Item:', 'List Item']) {
    const message = `Transaksi Beli#50\n${header}\n1. Brainrot | Ilahi | 1 Trait | 20 M/s | 10K`;
    assert.equal(parsePurchaseMessage(message).items.length, 1, header);
  }
});

test('rejects item rows that do not contain exactly five fields', () => {
  assert.throws(
    () => parsePurchaseMessage('Pembeli (Rani)\nTransaksi ke 1\nList Item:\n1. Brainrot | Ilahi | 1 Trait | 20 M/s'),
    /tidak sesuai format/,
  );
});

test('rejects a transaction without item rows', () => {
  assert.throws(
    () => parsePurchaseMessage('Pembeli (Rani)\nTransaksi ke 1\nList Item:'),
    /Tidak ada item transaksi/,
  );
});

test('rejects transaction numbers outside the database integer range', () => {
  assert.throws(
    () => parsePurchaseMessage('Pembeli (Rani)\nTransaksi ke 2147483648\nList Item:\n1. Brainrot | Ilahi | 1 Trait | 20 M/s | 10K'),
    /Nomor transaksi tidak valid/,
  );
});
