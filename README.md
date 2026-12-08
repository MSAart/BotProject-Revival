# Brainrot Purchase Logger Bot

Backend webhook Fonnte berbasis Next.js untuk mencatat pembelian item Brainrot ke Supabase, termasuk pesan grup.

## Menjalankan

1. Salin `.env.example` menjadi `.env.local`, lalu isi kredensial Supabase dan Fonnte. Jangan commit file yang berisi secret.
2. Jalankan SQL migration `202612080001_create_purchase_log.sql` dan `202612080003_add_fonnte_group_support.sql` di Supabase SQL Editor. Migration evidence lama tidak diperlukan untuk instalasi baru.
3. Jalankan `npm install` lalu `npm run dev`.
4. Di pengaturan device Fonnte, set webhook ke `https://<host>/api/whatsapp/webhook?secret=<FONNTE_WEBHOOK_SECRET>` dan aktifkan Auto Read. Pastikan device Fonnte sudah bergabung ke grup yang ingin dipakai.

Webhook memverifikasi shared secret Fonnte sebelum memproses pesan. Pesan pembelian yang berhasil diurai disimpan beserta seluruh item dalam satu operasi database. Pesan grup disimpan bersama ID grup dan nama/nomor anggota pengirim, sedangkan balasan dikirim kembali ke chat asal melalui inbox ID.

## Format pesan

```text
Transaksi ke 51
List Item:
1. Dragon Ceneloni | Ilahi | 2 Trait | 1.2 b/s | 160.000
2. Strawberry Elephant | Galaxy | 3 Trait | 850 M/s | 250K
```

Baris `Pembeli (Nama Kontak)` bersifat opsional. Nama pembeli diambil dari nama yang Fonnte kirim; jika tidak tersedia, bot menyimpan nomor pengirim. Urutan kolom item wajib `Nama Brainrot | Mutasi | Trait | Income | Harga Beli`. Income dinormalisasi ke nilai per detik dan harga ke bilangan dasar; `K`, `M`, `B`, dan `T` didukung. Titik/koma ribuan tanpa suffix harga dibaca sebagai pemisah ribuan.

Foto atau pesan media tidak disimpan. Jika Fonnte meneruskan caption sebagai teks, transaksi tetap diproses; jika payload hanya berisi placeholder `non-text message` tanpa caption, event itu diabaikan. Evidence yang mungkin sudah tersimpan di Supabase tidak dihapus oleh perubahan ini.

Baris nomor transaksi menerima format `Transaksi ke 51`, `Transaksi Beli#50`, `Transaksi Beli 50`, atau `Transaksi Beli Ke 50`.

Kirim `RIWAYAT` dari nomor WhatsApp yang sama untuk melihat lima transaksi terakhir dari nomor tersebut.

## Pengujian

Jalankan `npm test` untuk menguji parser pesan transaksi.