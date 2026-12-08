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