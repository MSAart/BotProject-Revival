import { createHmac, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { parsePurchaseMessage } from '../../../../src/parse-purchase-message.js';

export const runtime = 'nodejs';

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
        if (message.type !== 'text' || !message.text?.body || !message.id || !message.from) continue;
        incoming.push({
          id: message.id,
          from: message.from,
          body: message.text.body,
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

async function handleMessage(supabase, message) {
  if (!message.phoneNumberId) return;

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
    p_buyer_name: transaction.buyer_name || message.contactName || message.from,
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