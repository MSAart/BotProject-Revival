const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeFonnteMessage } = require('../src/normalize-fonnte-message');

test('normalizes a direct Fonnte text message', () => {
  assert.deepEqual(normalizeFonnteMessage({
    sender: '628123456789',
    name: 'Rani',
    message: 'Transaksi Beli#50',
    inboxid: 123,
  }), {
    id: '123',
    chatId: '628123456789',
    senderPhone: '628123456789',
    groupId: null,
    contactName: 'Rani',
    inboxId: '123',
    body: 'Transaksi Beli#50',
    bodySource: 'message',
    type: 'text',
    mediaUrl: '',
    extension: '',
  });
});

test('normalizes a Fonnte group message with an attached image caption', () => {
  const message = normalizeFonnteMessage({
    sender: '120363012345@g.us',
    member: '628123456789',
    name: 'Rani',
    message: 'Transaksi Beli#50\nList Item\n1. Brainrot | Ilahi | 1 Trait | 20 M/s | 10K',
    url: 'https://files.fonnte.com/evidence.jpg',
    extension: 'jpg',
    inboxid: 456,
  });

  assert.equal(message.chatId, '120363012345@g.us');
  assert.equal(message.groupId, '120363012345@g.us');
  assert.equal(message.senderPhone, '628123456789');
  assert.equal(message.contactName, 'Rani');
  assert.equal(message.type, 'image');
  assert.equal(message.body.startsWith('Transaksi Beli#50'), true);
  assert.equal(message.mediaUrl, 'https://files.fonnte.com/evidence.jpg');
});

test('identifies Fonnte non-text events with no downloadable attachment', () => {
  const message = normalizeFonnteMessage({
    sender: '62895602373156',
    name: 'MUHAMMAD SYARIF HIDAYAT',
    message: 'non-text message',
    pesan: 'non-text message',
    text: 'non-button message',
    type: 'text',
    url: '',
    extension: '',
    filename: '',
    inboxid: 264614215,
    msgid: '3A8E19CE176EC33A1695',
  });

  assert.equal(message.id, '3A8E19CE176EC33A1695');
  assert.equal(message.type, 'attachment_unavailable');
  assert.equal(message.contactName, 'MUHAMMAD SYARIF HIDAYAT');
  assert.equal(message.mediaUrl, '');
});

test('normalizes the exact Fonnte text-only transaction field names', () => {
  const message = normalizeFonnteMessage({
    sender: '62895602373156',
    name: 'MUHAMMAD SYARIF HIDAYAT',
    message: 'Transaksi ke 53\nList Item:\n1.⁠ ⁠Dragon Ceneloni | none | 1 Trait | 875m/s | 155.000',
    inboxid: 264613916,
    msgid: '3A50EE8C69801FBCF82D',
    type: 'text',
  });

  assert.equal(message.id, '3A50EE8C69801FBCF82D');
  assert.equal(message.type, 'text');
  assert.equal(message.body.startsWith('Transaksi ke 53'), true);
});

test('reads an image caption from the separate Fonnte caption field', () => {
  const message = normalizeFonnteMessage({
    sender: '628123456789',
    url: 'https://files.fonnte.com/evidence.jpg',
    extension: 'jpg',
    caption: 'Transaksi ke 52\nList Item\n1. Brainrot | Gold | 1 Trait | 937.5m/s | 155.000',
  });

  assert.equal(message.type, 'image');
  assert.equal(message.body.startsWith('Transaksi ke 52'), true);
});

test('treats a transaction caption without an attachment URL as text-only input', () => {
  const message = normalizeFonnteMessage({
    sender: '628123456789',
    message: 'Transaksi ke 52\nList Item:\n1. Brainrot | Gold | 1 Trait | 937.5m/s | 155.000',
    url: '',
    extension: '',
    inboxid: 789,
    msgid: 'image-caption-52',
  });

  assert.equal(message.type, 'text');
  assert.equal(message.bodySource, 'message');
  assert.equal(message.body.startsWith('Transaksi ke 52'), true);
});

test('prefers the transaction caption when Fonnte sends separate media text fields', () => {
  const message = normalizeFonnteMessage({
    sender: '628123456789',
    message: '📷',
    data: {
      caption: 'Transaksi ke 52\nList Item\n1. Brainrot | Gold | 1 Trait | 937.5m/s | 155.000',
    },
    url: 'https://files.fonnte.com/evidence.jpg',
    extension: 'jpg',
  });

  assert.equal(message.bodySource, 'data.caption');
  assert.equal(message.body.startsWith('Transaksi ke 52'), true);
});

test('ignores unsupported file types and empty events', () => {
  assert.equal(normalizeFonnteMessage({ sender: '628123456789', url: 'https://files.fonnte.com/file.pdf', extension: 'pdf' }), null);
  assert.equal(normalizeFonnteMessage({ sender: '628123456789', message: '' }), null);
  assert.equal(normalizeFonnteMessage({ message: 'hello' }), null);
});