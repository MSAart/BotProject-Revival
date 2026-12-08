import { timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { normalizeFonnteMessage } from '../../../../src/normalize-fonnte-message.js';
import { parsePurchaseMessage } from '../../../../src/parse-purchase-message.js';

export const runtime = 'nodejs';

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

async function handleMessage(supabase, message) {
  if (!message.chatId) return;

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