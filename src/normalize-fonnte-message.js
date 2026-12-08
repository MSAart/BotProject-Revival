const { createHash } = require('node:crypto');

const NON_TEXT_PLACEHOLDERS = new Set(['non-text message', 'non-button message']);

function normalizeFonnteMessage(payload) {
  if (!payload || typeof payload !== 'object') return null;

  const sender = String(payload.sender || payload.pengirim || '').trim();
  const member = String(payload.member || '').trim();
  if (!sender) return null;

  const groupId = String(payload.group_id || payload.groupId || '').trim()
    || (sender.endsWith('@g.us') ? sender : member ? sender : '');
  const chatId = groupId || sender;
  const senderPhone = member || sender;
  const textCandidates = [
    ['caption', payload.caption],
    ['image.caption', payload.image?.caption],
    ['media.caption', payload.media?.caption],
    ['message', payload.message],
    ['pesan', payload.pesan],
    ['text', payload.text],
    ['text.body', payload.text?.body],
    ['body', payload.body],
    ['data.message', payload.data?.message],
    ['data.pesan', payload.data?.pesan],
    ['data.caption', payload.data?.caption],
  ].filter(([, value]) => (
    typeof value === 'string'
    && value.trim()
    && !NON_TEXT_PLACEHOLDERS.has(value.trim().toLowerCase())
  ));
  const transactionCandidate = textCandidates.find(([, value]) => /transaksi/i.test(value) && /list\s+item/i.test(value));
  const [bodySource = '', body = ''] = transactionCandidate || textCandidates[0] || [];
  if (!body.trim()) return null;

  const inboxId = payload.inboxid === undefined || payload.inboxid === null
    ? ''
    : String(payload.inboxid);
  const stableId = payload.msgid || payload.id || inboxId || createHash('sha256')
    .update(JSON.stringify({ sender, member, body, timestamp: payload.timestamp || '' }))
    .digest('hex');

  return {
    id: String(stableId),
    chatId,
    senderPhone,
    groupId: groupId || null,
    contactName: String(payload.name || payload.pushname || '').trim(),
    inboxId,
    body,
    bodySource,
    type: 'text',
  };
}

module.exports = { normalizeFonnteMessage };