import { createHash, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { compressEvidenceImage } from '../../../../src/compress-evidence.js';
import { normalizeFonnteMessage } from '../../../../src/normalize-fonnte-message.js';
import { parsePurchaseMessage } from '../../../../src/parse-purchase-message.js';

export const runtime = 'nodejs';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function getSupabase() {
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) throw new Error('Konfigurasi Supabase belum lengkap.');

  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function sendFonnteMessage(target, inboxId, message) {
  const token = process.env.FONNTE_TOKEN;
  if (!token) throw new Error('FONNTE_TOKEN belum dikonfigurasi.');

  const payload = { target, message };
  if (inboxId) payload.inboxid = Number(inboxId) || inboxId;

  const response = await fetch('https://api.fonnte.com/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: token,
    },
    body: JSON.stringify(payload),
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.status === false || result.Status === false) {
    throw new Error(`Fonnte menolak pesan (${response.status}): ${result.reason || result.detail || 'respons tidak berhasil'}`);
  }
}

async function reply(message, text) {
  try {
    await sendFonnteMessage(message.chatId, message.inboxId, text);
  } catch (error) {
    console.error('Gagal mengirim balasan Fonnte:', error.message);
  }
}

async function getCompressedFonnteImage(mediaUrlValue, extension) {
  const mediaUrl = new URL(mediaUrlValue);
  if (mediaUrl.protocol !== 'https:') throw new Error('URL media tidak aman.');

  const imageResponse = await fetch(mediaUrl, { signal: AbortSignal.timeout(15_000) });
  if (!imageResponse.ok) throw new Error(`Gagal mengunduh gambar (${imageResponse.status}).`);

  const contentLength = Number(imageResponse.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) {
    throw new Error('Ukuran gambar melebihi batas 10 MB.');
  }

  const original = Buffer.from(await imageResponse.arrayBuffer());
  if (original.length > MAX_IMAGE_BYTES) throw new Error('Ukuran gambar melebihi batas 10 MB.');

  const extensionMimeTypes = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };
  const originalMimeType = extensionMimeTypes[String(extension || '').replace(/^\./, '').toLowerCase()]
    || imageResponse.headers.get('content-type')?.split(';')[0];
  if (!ALLOWED_IMAGE_TYPES.has(originalMimeType)) throw new Error('Format gambar tidak didukung.');

  return {
    buffer: await compressEvidenceImage(original),
    originalMimeType,
  };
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
  const { buffer, originalMimeType } = await getCompressedFonnteImage(message.mediaUrl, message.extension);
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
  if (!message.chatId) return;

  if (message.type === 'attachment_unavailable') {
    console.warn('Fonnte mengirim notifikasi media tanpa URL file:', {
      source: message.bodySource,
      inboxId: message.inboxId,
      extension: message.extension,
    });
    await reply(message, 'Fonnte mengirim notifikasi foto tetapi tidak menyertakan file. Aktifkan fitur penerimaan attachment/webhook media pada device atau paket Fonnte, lalu kirim ulang foto dengan caption transaksi.');
    return;
  }

  if (message.type === 'image') {
    if (message.body.trim()) {
      let parsedTransaction;
      try {
        parsedTransaction = parsePurchaseMessage(message.body);
      } catch (error) {
        console.error('Caption bukti tidak dapat diparse:', {
          source: message.bodySource,
          length: message.body.length,
        });
        await reply(message, `Caption transaksi belum terbaca: ${error.message}`);
        return;
      }

      const { data, error } = await supabase.rpc('record_purchase_transaction', {
        p_whatsapp_message_id: message.id,
        p_sender_phone: message.senderPhone,
        p_buyer_name: message.contactName || message.senderPhone,
        p_transaction_number: parsedTransaction.transaction_number,
        p_raw_message: message.body,
        p_items: parsedTransaction.items,
        p_group_id: message.groupId,
      });

      if (error) {
        console.error('Gagal menyimpan transaksi dari caption foto:', error.message);
        await reply(message, 'Transaksi belum berhasil disimpan. Coba kirim ulang nanti.');
        return;
      }

      const result = Array.isArray(data) ? data[0] : data;
      if (!result?.id) {
        console.error('Supabase tidak mengembalikan ID transaksi untuk caption foto.');
        await reply(message, 'Transaksi belum berhasil disimpan. Coba kirim ulang nanti.');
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
          message,
          `Transaksi ke ${transaction.transaction_number} ${savedStatus} dengan ${parsedTransaction.items.length} item. Bukti tersimpan (${sizeKb} KB setelah kompresi).`,
        );
      } catch (error) {
        console.error('Gagal menyimpan bukti transaksi:', error.message);
        await reply(
          message,
          `Transaksi ke ${transaction.transaction_number} sudah dicatat, tetapi foto belum tersimpan. Balas foto ini dengan foto bukti untuk mencoba lagi.`,
        );
      }
      return;
    }

    await reply(message, 'Sertakan caption transaksi pada foto agar bukti dapat ditautkan ke transaksinya.');
    return;
  }

  if (/^riwayat$/i.test(message.body.trim())) {
    let historyQuery = supabase
      .from('purchase_transactions')
      .select('buyer_name, transaction_number, created_at, purchase_items(name, mutation, trait, income_per_second, purchase_price)')
      .order('created_at', { ascending: false })
      .limit(5);

    historyQuery = message.groupId
      ? historyQuery.eq('group_id', message.groupId)
      : historyQuery.eq('sender_phone', message.senderPhone).is('group_id', null);
    const { data, error } = await historyQuery;

    if (error) {
      console.error('Gagal membaca riwayat transaksi:', error.message);
      await reply(message, 'Riwayat belum dapat dibaca. Coba lagi nanti.');
      return;
    }

    await reply(message, formatHistory(data || []));
    return;
  }

  let transaction;
  try {
    transaction = parsePurchaseMessage(message.body);
  } catch (error) {
    await reply(message, `Format transaksi belum terbaca: ${error.message}`);
    return;
  }

  const { data, error } = await supabase.rpc('record_purchase_transaction', {
    p_whatsapp_message_id: message.id,
    p_sender_phone: message.senderPhone,
    p_buyer_name: message.contactName || message.senderPhone,
    p_transaction_number: transaction.transaction_number,
    p_raw_message: message.body,
    p_items: transaction.items,
    p_group_id: message.groupId,
  });

  if (error) {
    console.error('Gagal menyimpan transaksi:', error.message);
    await reply(message, 'Transaksi belum berhasil disimpan. Coba kirim ulang nanti.');
    return;
  }

  const result = Array.isArray(data) ? data[0] : data;
  const confirmation = result?.duplicate
    ? `Transaksi ke ${transaction.transaction_number} sudah pernah dicatat.`
    : `Transaksi ke ${transaction.transaction_number} berhasil dicatat. ${transaction.items.length} item tersimpan.`;
  await reply(message, confirmation);
}

export async function GET() {
  return new Response('Fonnte webhook aktif', { status: 200 });
}

export async function POST(request) {
  const webhookSecret = process.env.FONNTE_WEBHOOK_SECRET;
  if (!webhookSecret) return new Response('Webhook is not configured', { status: 503 });
  const providedSecret = new URL(request.url).searchParams.get('secret') || '';
  const expectedSecretBuffer = Buffer.from(webhookSecret);
  const providedSecretBuffer = Buffer.from(providedSecret);
  if (
    providedSecretBuffer.length !== expectedSecretBuffer.length
    || !timingSafeEqual(providedSecretBuffer, expectedSecretBuffer)
  ) {
    return new Response('Invalid webhook secret', { status: 401 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  let message;
  try {
    message = normalizeFonnteMessage(payload);
  } catch (error) {
    console.error('Payload webhook Fonnte tidak valid:', error.message);
    return Response.json({ received: true, ignored: true });
  }
  if (!message) return Response.json({ received: true, ignored: true });

  let supabase;
  try {
    supabase = getSupabase();
  } catch (error) {
    console.error(error.message);
    return new Response('Webhook is not configured', { status: 503 });
  }

  try {
    await handleMessage(supabase, message);
  } catch (error) {
    console.error('Gagal memproses webhook Fonnte:', error.message);
  }
  return Response.json({ received: true });
}