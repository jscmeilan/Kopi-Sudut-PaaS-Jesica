# Kopi Sudut v14 — situs pelanggan + admin yang terhubung

## Cara menjalankan
1. Pasang Node.js 16 atau lebih baru (https://nodejs.org). Tidak perlu `npm install`.
2. Di folder ini jalankan:  `node server.js`
3. Buka:
   - Pelanggan: http://localhost:3000
   - Admin:     http://localhost:3000/admin   (login awal: `admin` / `admin123`)

Ganti login admin dan port saat menjalankan:

    ADMIN_USER=owner ADMIN_PASS=rahasiaku PORT=8080 node server.js

(Windows PowerShell: `$env:ADMIN_PASS="rahasiaku"; node server.js`)

Wajib buka lewat alamat server di atas, jangan klik dua kali file HTML-nya, karena
datanya diambil dari server.

## Cara kerja
- Pelanggan pesan di situs → pesanan langsung tersimpan di database `data/db.json`
  (dibuat otomatis saat server pertama jalan).
- Admin hanya melihat pesanan yang dikirim pelanggan (tidak ada data contoh).
  Pesanan baru muncul otomatis (cek tiap 3 detik), ada bunyi bip, lencana jumlah,
  dan jumlahnya tampil di judul tab.
- Tiap pesanan punya tombol status: Menunggu, Diproses, Siap Diambil, Selesai.
  Klik pada baris tabel atau di panel detail.
- Admin bisa mengedit pesanan: nama, WhatsApp, metode, pembayaran, catatan, status,
  serta item (ubah jumlah/harga/opsi, hapus, tambah dari menu). Total dihitung ulang.
  Pesanan juga bisa dihapus.
- Di situs pelanggan: progres tampil di layar setelah memesan, ada pill progres
  melayang selama pesanan belum selesai, dan tombol **Riwayat** di navigasi berisi
  progres + detail tiap pesanan. Tampilan ikut berubah otomatis (cek tiap 4 detik)
  dan muncul notifikasi saat status jadi "Siap Diambil".
- Riwayat dikenali lewat perangkat/browser yang dipakai memesan (kode pesanan
  disimpan di browser pelanggan).
- Produk, kategori, ketersediaan ("Habis"), harga, foto, dan pengaturan usaha
  (jam buka, rekening, QRIS, WhatsApp) diatur di admin dan langsung dipakai situs pelanggan.

## Catatan
- Backup: cukup salin `data/db.json`.
- Untuk dipakai publik di internet, jalankan di belakang HTTPS (mis. Nginx/Caddy
  atau layanan hosting Node.js) dan ganti password admin.
- Foto produk: lihat `foto/BACA-SAYA.txt`, atau unggah langsung dari admin.
