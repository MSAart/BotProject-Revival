import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { compressEvidenceImage } from '../../../../src/compress-evidence.js';
import { parsePurchaseMessage } from '../../../../src/parse-purchase-message.js';

export const runtime = 'nodejs';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function verifySignature(rawBody, signature, appSecret) {
  if (!signature?.startsWith('sha256=')) return false;
  const provided = signature.slice(7);
  if (!/^[a-f\d]{64}$/i.test(provided)) return false;

  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const actual = Buffer.from(provided, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function getSupabase() {
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) throw new Error('Konfigurasi Supabase belum lengkap.');

  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function sendWhatsAppMessage(phoneNumberId, recipient, message) {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!accessToken) throw new Error('WHATSAPP_ACCESS_TOKEN belum dikonfigurasi.');

  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v23.0';
  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: recipient,
      type: 'text',
      text: { body: message },
    }),
  });

  if (!response.ok) {
    throw new Error(`WhatsApp API menolak pesan dengan status ${response.status}.`);
  }
}

async function reply(phoneNumberId, recipient, message) {
  try {
    await sendWhatsAppMessage(phoneNumberId, recipient, message);
  } catch (error) {
    console.error('Gagal mengirim balasan WhatsApp:', error.message);
  }
}

async function getCompressedWhatsAppImage(mediaId) {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  if (!accessToken) throw new Error('WHATSAPP_ACCESS_TOKEN belum dikonfigurasi.');

  const apiVersion = process.env.WHATSAPP_API_VERSION || 'v23.0';
  const mediaResponse = await fetch(`https://graph.facebook.com/${apiVersion}/${mediaId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!mediaResponse.ok) throw new Error(`Gagal mengambil metadata gambar (${mediaResponse.status}).`);

  const media = await mediaResponse.json();
  if (!ALLOWED_IMAGE_TYPES.has(media.mime_type)) throw new Error('Format gambar tidak didukung.');
  if (Number(media.file_size) > MAX_IMAGE_BYTES) throw new Error('Ukuran gambar melebihi batas 10 MB.');

  const mediaUrl = new URL(media.url);
  if (mediaUrl.protocol !== 'https:') throw new Error('URL media tidak aman.');

  const imageResponse = await fetch(mediaUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!imageResponse.ok) throw new Error(`Gagal mengunduh gambar (${imageResponse.status}).`);

  const contentLength = Number(imageResponse.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) {
    throw new Error('Ukuran gambar melebihi batas 10 MB.');
  }

  const original = Buffer.from(await imageResponse.arrayBuffer());
  if (original.length > MAX_IMAGE_BYTES) throw new Error('Ukuran gambar melebihi batas 10 MB.');

  return {
    buffer: await compressEvidenceImage(original),
    originalMimeType: media.mime_type,
  };
}

function extractIncomingMessages(payload) {
  const incoming = [];
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const contacts = new Map((value.contacts || []).map((contact) => [
        contact.wa_id,
        contact.profile?.name || '',
      ]));

      for (const message of value.messages || []) {
        if (!message.id || !message.from) continue;
        if (message.type === 'text' && !message.text?.body) continue;
        if (message.type === 'image' && !message.image?.id) continue;
        if (message.type !== 'text' && message.type !== 'image') continue;

        incoming.push({
          id: message.id,
          from: message.from,
          type: message.type,
          body: message.text?.body || message.image?.caption || '',
          mediaId: message.image?.id,
          contextId: message.context?.id,
          phoneNumberId: value.metadata?.phone_number_id,
          contactName: contacts.get(message.from) || '',
        });
      }
    }
  }
  return incoming;
}

function formatHistory(transactions) {
  if (!transactions.length) return 'Belum ada riwayat transaksi untuk nomor ini.';

  const lines = ['5 transaksi terakhir:'];
  for (const transaction of transactions) {
    const date = new Date(transaction.created_at).toLocaleDateString('id-ID');
    lines.push(`\nTransaksi ke ${transaction.transaction_number} | ${date} | ${transaction.buyer_name}`);
    for (const item of transaction.purchase_items || []) {
      const income = Number(item.income_per_second).toLocaleString('id-ID');
      const price = Number(item.purchase_price).toLocaleString('id-ID');
      lines.push(`${item.name} | ${item.mutation} | ${item.trait} | ${income}/s | ${price}`);
    }
  }

  return lines.join('\n').slice(0, 4000);
}

async function saveEvidence(supabase, message, transaction) {
  const { buffer, originalMimeType } = await getCompressedWhatsAppImage(message.mediaId);
  const imageHash = createHash('sha256').update(message.id).digest('hex');
  const storagePath = `${transaction.id}/${imageHash}.webp`;
  const { error: uploadError } = await supabase.storage
    .from('purchase-evidence')
    .upload(storagePath, buffer, {
      contentType: 'image/webp',
      cacheControl: '31536000',
      upsert: true,
    });

  if (uploadError) throw new Error(`Gagal menyimpan gambar: ${uploadError.message}`);

  const { error: recordError } = await supabase
    .from('purchase_transaction_evidence')
    .upsert({
      transaction_id: transaction.id,
      whatsapp_message_id: message.id,
      storage_path: storagePath,
      original_mime_type: originalMimeType,
      compressed_size_bytes: buffer.length,
    }, { onConflict: 'whatsapp_message_id' });

  if (recordError) throw new Error(`Gagal mencatat bukti gambar: ${recordError.message}`);
  return buffer.length;
}

async function handleMessage(supabase, message) {
  if (!message.phoneNumberId) return;

  if (message.type === 'image') {
    if (message.body.trim()) {
      let parsedTransaction;
      try {
        parsedTransaction = parsePurchaseMessage(message.body);
      } catch (error) {
        await reply(message.phoneNumberId, message.from, `Caption transaksi belum terbaca: ${error.message}`);
        return;
      }

      const { data, error } = await supabase.rpc('record_purchase_transaction', {
        p_whatsapp_message_id: message.id,
        p_sender_phone: message.from,
        p_buyer_name: message.contactName?.trim() || message.from,
        p_transaction_number: parsedTransaction.transaction_number,
        p_raw_message: message.body,
        p_items: parsedTransaction.items,
      });

      if (error) {
        console.error('Gagal menyimpan transaksi dari caption foto:', error.message);
        await reply(message.phoneNumberId, message.from, 'Transaksi belum berhasil disimpan. Coba kirim ulang nanti.');
        return;
      }

      const result = Array.isArray(data) ? data[0] : data;
      if (!result?.id) {
        console.error('Supabase tidak mengembalikan ID transaksi untuk caption foto.');
        await reply(message.phoneNumberId, message.from, 'Transaksi belum berhasil disimpan. Coba kirim ulang nanti.');
        return;
      }

      const transaction = {
        id: result.id,
        transaction_number: parsedTransaction.transaction_number,
      };

      try {
        const compressedSize = await saveEvidence(supabase, message, transaction);
        const sizeKb = Math.max(1, Math.round(compressedSize / 1024));
        const savedStatus = result.duplicate ? 'sudah tercatat' : 'berhasil dicatat';
        await reply(
          message.phoneNumberId,
          message.from,
          `Transaksi ke ${transaction.transaction_number} ${savedStatus} dengan ${parsedTransaction.items.length} item. Bukti tersimpan (${sizeKb} KB setelah kompresi).`,
        );
      } catch (error) {
        console.error('Gagal menyimpan bukti transaksi:', error.message);
        await reply(
          message.phoneNumberId,
          message.from,
          `Transaksi ke ${transaction.transaction_number} sudah dicatat, tetapi foto belum tersimpan. Balas foto ini dengan foto bukti untuk mencoba lagi.`,
        );
      }
      return;
    }

    if (!message.contextId) {
      await reply(message.phoneNumberId, message.from, 'Tambahkan caption transaksi pada foto, atau balas (Reply) pesan transaksi dengan foto bukti.');
      return;
    }

    const { data: transaction, error: lookupError } = await supabase
      .from('purchase_transactions')
      .select('id, transaction_number')
      .eq('whatsapp_message_id', message.contextId)
      .eq('sender_phone', message.from)
      .maybeSingle();

    if (lookupError || !transaction) {
      if (lookupError) console.error('Gagal mencari transaksi untuk bukti gambar:', lookupError.message);
      await reply(message.phoneNumberId, message.from, 'Transaksi tidak ditemukan. Balas pesan transaksi yang sudah berhasil dicatat dengan foto bukti.');
      return;
    }

    try {
      const compressedSize = await saveEvidence(supabase, message, transaction);
      const sizeKb = Math.max(1, Math.round(compressedSize / 1024));
      await reply(message.phoneNumberId, message.from, `Bukti gambar untuk transaksi ke ${transaction.transaction_number} tersimpan (${sizeKb} KB setelah kompresi).`);
    } catch (error) {
      console.error('Gagal menyimpan bukti transaksi:', error.message);
      await reply(message.phoneNumberId, message.from, 'Bukti gambar belum berhasil disimpan. Coba lagi atau hubungi admin.');
    }
    return;
  }

  if (/^riwayat$/i.test(message.body.trim())) {
    const { data, error } = await supabase
      .from('purchase_transactions')
      .select('buyer_name, transaction_number, created_at, purchase_items(name, mutation, trait, income_per_second, purchase_price)')
      .eq('sender_phone', message.from)
      .order('created_at', { ascending: false })
      .limit(5);

    if (error) {
      console.error('Gagal membaca riwayat transaksi:', error.message);
      await reply(message.phoneNumberId, message.from, 'Riwayat belum dapat dibaca. Coba lagi nanti.');
      return;
    }

    await reply(message.phoneNumberId, message.from, formatHistory(data || []));
    return;
  }

  let transaction;
  try {
    transaction = parsePurchaseMessage(message.body);
  } catch (error) {
    await reply(message.phoneNumberId, message.from, `Format transaksi belum terbaca: ${error.message}`);
    return;
  }

  const { data, error } = await supabase.rpc('record_purchase_transaction', {
    p_whatsapp_message_id: message.id,
    p_sender_phone: message.from,
    p_buyer_name: message.contactName?.trim() || message.from,
    p_transaction_number: transaction.transaction_number,
    p_raw_message: message.body,
    p_items: transaction.items,
  });

  if (error) {
    console.error('Gagal menyimpan transaksi:', error.message);
    await reply(message.phoneNumberId, message.from, 'Transaksi belum berhasil disimpan. Coba kirim ulang nanti.');
    return;
  }

  const result = Array.isArray(data) ? data[0] : data;
  const confirmation = result?.duplicate
    ? `Transaksi ke ${transaction.transaction_number} sudah pernah dicatat.`
    : `Transaksi ke ${transaction.transaction_number} berhasil dicatat. ${transaction.items.length} item tersimpan.`;
  await reply(message.phoneNumberId, message.from, confirmation);
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  const isValid = searchParams.get('hub.mode') === 'subscribe'
    && Boolean(verifyToken)
    && searchParams.get('hub.verify_token') === verifyToken;

  return isValid
    ? new Response(searchParams.get('hub.challenge') || '', { status: 200 })
    : new Response('Verification failed', { status: 403 });
}

export async function POST(request) {
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  if (!appSecret) return new Response('Webhook is not configured', { status: 503 });

  const rawBody = await request.text();
  if (!verifySignature(rawBody, request.headers.get('x-hub-signature-256'), appSecret)) {
    return new Response('Invalid signature', { status: 401 });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  let supabase;
  try {
    supabase = getSupabase();
  } catch (error) {
    console.error(error.message);
    return new Response('Webhook is not configured', { status: 503 });
  }

  await Promise.all(extractIncomingMessages(payload).map((message) => handleMessage(supabase, message)));
  return Response.json({ received: true });
}