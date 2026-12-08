const { createHash } = require('node:crypto');

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);

function normalizeFonnteMessage(payload) {
  if (!payload || typeof payload !== 'object') return null;

  const sender = String(payload.sender || payload.pengirim || '').trim();
  const member = String(payload.member || '').trim();
  if (!sender) return null;

  const groupId = String(payload.group_id || payload.groupId || '').trim()
    || (sender.endsWith('@g.us') ? sender : member ? sender : '');
  const chatId = groupId || sender;
  const senderPhone = member || sender;
  const mediaUrl = String(payload.url || payload.data?.url || payload.file?.url || '').trim();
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
  ].filter(([, value]) => typeof value === 'string' && value.trim());
  const transactionCandidate = textCandidates.find(([, value]) => /transaksi/i.test(value) && /list\s+item/i.test(value));
  const [bodySource = '', body = ''] = transactionCandidate || textCandidates[0] || [];
  const extension = String(payload.extension || payload.filename?.split('.').pop() || '')
    .replace(/^\./, '')
    .toLowerCase();

  const messageType = String(payload.type || '').toLowerCase();
  const isMissingAttachment = !mediaUrl && (
    /^(?:non-text|non-text message)$/i.test(body.trim())
    || ['image', 'photo', 'media'].includes(messageType)
  );
  if (mediaUrl && !IMAGE_EXTENSIONS.has(extension)) return null;
  if (!body.trim() && !mediaUrl && !isMissingAttachment) return null;

  const inboxId = payload.inboxid === undefined || payload.inboxid === null
    ? ''
    : String(payload.inboxid);
  const stableId = payload.msgid || payload.id || inboxId || createHash('sha256')
    .update(JSON.stringify({ sender, member, body, mediaUrl, timestamp: payload.timestamp || '' }))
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
    type: mediaUrl ? 'image' : isMissingAttachment ? 'attachment_unavailable' : 'text',
    mediaUrl,
    extension,
  };
}

module.exports = { normalizeFonnteMessage };