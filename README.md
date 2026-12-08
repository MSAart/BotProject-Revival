# Brainrot Purchase Logger Bot

Backend webhook WhatsApp Cloud API berbasis Next.js untuk mencatat pembelian item Brainrot ke Supabase.

## Menjalankan

1. Salin `.env.example` menjadi `.env.local`, lalu isi kredensial Supabase dan Meta WhatsApp Cloud API. Jangan commit file yang berisi secret.
2. Jalankan SQL migration `202612080001_create_purchase_log.sql` dan `202612080002_add_transaction_evidence.sql` di Supabase SQL Editor.
3. Jalankan `npm install` lalu `npm run dev`.
4. Atur callback URL Meta ke `https://<host>/api/whatsapp/webhook`, gunakan nilai `WHATSAPP_VERIFY_TOKEN`, lalu aktifkan subscription webhook `messages`.

Webhook memverifikasi signature Meta sebelum memproses pesan. Pesan pembelian yang berhasil diurai disimpan beserta seluruh item dalam satu operasi database, dan ID pesan WhatsApp mencegah pencatatan ganda saat webhook dikirim ulang.

## Format pesan

```text
Transaksi ke 51
List Item:
1. Dragon Ceneloni | Ilahi | 2 Trait | 1.2 b/s | 160.000
2. Strawberry Elephant | Galaxy | 3 Trait | 850 M/s | 250K
```

Baris `Pembeli (Nama Kontak)` bersifat opsional. Nama pembeli disimpan dari nama profil WhatsApp yang disertakan Meta; jika nama tidak tersedia, bot menyimpan nomor pengirim. Nama profil belum tentu sama dengan nama kontak lokal yang tersimpan di ponsel. Urutan kolom item wajib `Nama Brainrot | Mutasi | Trait | Income | Harga Beli`. Income dinormalisasi ke nilai per detik dan harga ke bilangan dasar; `K`, `M`, `B`, dan `T` didukung. Titik/koma ribuan tanpa suffix harga dibaca sebagai pemisah ribuan.

## Bukti transaksi

Kirim foto dengan caption berisi format transaksi untuk mencatat transaksi dan bukti sekaligus. Baris nomor transaksi menerima format `Transaksi ke 51`, `Transaksi Beli#50`, `Transaksi Beli 50`, atau `Transaksi Beli Ke 50`. Bot juga menerima foto sebagai balasan (`Reply`) ke pesan transaksi yang sudah dicatat. Bot mengunduh foto dari WhatsApp, membatasi ukuran input 10 MB, memutar sesuai orientasi, mengecilkan sisi terpanjang hingga 1600 px, mengubahnya ke WebP, lalu menyimpan hasilnya di bucket privat Supabase Storage. Foto tanpa caption hanya disimpan jika membalas pesan transaksi yang dikenal. Bucket dan tabel metadata dibuat oleh migration bukti transaksi.

Kirim `RIWAYAT` dari nomor WhatsApp yang sama untuk melihat lima transaksi terakhir dari nomor tersebut.

## Pengujian

Jalankan `npm test` untuk menguji parser pesan transaksi.