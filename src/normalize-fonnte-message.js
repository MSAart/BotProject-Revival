const { createHash } = require('node:crypto');

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);

function normalizeFonnteMessage(payload) {
  if (!payload || typeof payload !== 'object') return null;

  const sender = String(payload.sender || '').trim();
  const member = String(payload.member || '').trim();
  if (!sender) return null;

  const groupId = String(payload.group_id || payload.groupId || '').trim()
    || (sender.endsWith('@g.us') ? sender : member ? sender : '');
  const chatId = groupId || sender;
  const senderPhone = member || sender;
  const mediaUrl = typeof payload.url === 'string' ? payload.url.trim() : '';
  const caption = [payload.caption, payload.image?.caption, payload.media?.caption]
    .find((value) => typeof value === 'string' && value.trim());
  const body = caption
    || (typeof payload.message === 'string' ? payload.message : '')
    || (typeof payload.text === 'string' ? payload.text : '');
  const extension = String(payload.extension || payload.filename?.split('.').pop() || '')
    .replace(/^\./, '')
    .toLowerCase();

  if (mediaUrl && !IMAGE_EXTENSIONS.has(extension)) return null;
  if (!body.trim() && !mediaUrl) return null;

  const inboxId = payload.inboxid === undefined || payload.inboxid === null
    ? ''
    : String(payload.inboxid);
  const stableId = payload.id || inboxId || createHash('sha256')
    .update(JSON.stringify({ sender, member, body, mediaUrl, timestamp: payload.timestamp || '' }))
    .digest('hex');

  return {
    id: String(stableId),
    chatId,
    senderPhone,
    groupId: groupId || null,
    contactName: String(payload.name || '').trim(),
    inboxId,
    body,
    type: mediaUrl ? 'image' : 'text',
    mediaUrl,
    extension,
  };
}

module.exports = { normalizeFonnteMessage };