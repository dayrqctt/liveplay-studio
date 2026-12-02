# LivePlay Studio

LivePlay Studio mengubah komentar, like, dan gift menjadi aksi dalam gim. Dashboard lokal mengelola event, aturan, dan sesi gim. **Signal Catch** adalah gim contoh untuk mencoba alur itu dari awal sampai akhir.

## Mulai di komputer sendiri

Siapkan **Node.js 26.13.1**, **npm 11**, dan **Git**. Jalankan perintah berikut di Ubuntu atau WSL.

```sh
git clone https://github.com/dayrqctt/liveplay-studio.git
cd liveplay-studio
npm ci
cp .env.example .env
openssl rand -base64 48
```

Buka `.env` dan isi `API_TOKEN=` dengan hasil perintah terakhir. Simpan token secara privat. Biarkan integrasi TikTok nonaktif untuk percobaan pertama.

```sh
npm run dev
```

| Halaman | Kegunaan |
| --- | --- |
| [Dashboard](http://127.0.0.1:8787/studio) | Masukkan `API_TOKEN` untuk melihat event, mengatur trigger dan sesi, atau menjalankan simulator. |
| [Signal Catch](http://127.0.0.1:8787/studio/signal-catch) | Klik **Start round** untuk bermain sendiri. Pilih jalur dengan tombol kiri, bawah, atau kanan. |
| [Kesiapan backend](http://127.0.0.1:8787/ready) | Status `ready` menandakan SQLite dapat diakses. |

Alamat di atas berlaku di komputer yang menjalankan aplikasi. Untuk VPS, ikuti panduan [deployment privat](docs/DEPLOYMENT.md).

## Uji interaksi penonton dengan simulator

1. Saat aplikasi berjalan, buka terminal kedua di folder proyek. Jalankan `node --env-file=.env scripts/setup-signal-catch.mjs`.
2. Buka Signal Catch, masukkan ID sesi dan kredensial gim dari terminal, lalu pilih **Connect audience**. Setelah muncul **Audience connected**, klik **Start round**.
3. Di dashboard, buka **Simulator**, isi Stream ID dengan `signal-catch-demo`, lalu pilih **Run simulated events** saat ronde masih aktif. Like menambah skor dan gift menyiapkan bonus.

Jangan bagikan hasil dari terminal karena perintah setup menampilkan kredensial gim. [Panduan Signal Catch](docs/SIGNAL_CATCH.md)

## Hubungkan TikTok LIVE

Integrasi LIVE bersifat opsional. Jalur **Euler Hosted WebSocket** membutuhkan API key yang disimpan di server. Pada sesi yang tersambung, komentar `left`, `center`, atau `right` dapat memilih jalur jatuhan berikutnya di Signal Catch. Alur ini sudah diuji dengan data simulasi dan provider tiruan. **Penerimaan event dari siaran TikTok LIVE sungguhan masih perlu diverifikasi.** [Konfigurasi dan pemecahan masalah](docs/TIKTOK_INTEGRATION.md)

## Periksa perubahan

```sh
npm run typecheck
npm run lint
npm run build
npm test
```

Tes memakai database uji dan tidak memerlukan API key. [Panduan pengembangan](docs/DEVELOPMENT.md)

## Dokumentasi

| Topik | Panduan |
| --- | --- |
| Desain sistem dan jalur event | [Arsitektur](docs/ARCHITECTURE.md) · [Event Engine](docs/EVENT_ENGINE.md) · [Action Outbox](docs/ACTION_OUTBOX.md) |
| Integrasi API dan gim | [Referensi API](docs/API.md) · [Game SDK](docs/GAME_SDK.md) · [Simulator](docs/SIMULATOR.md) |
| Operasi dan keamanan | [Deployment, backup, dan pemulihan](docs/DEPLOYMENT.md) · [Keamanan](docs/SECURITY.md) |
| Status proyek | [Project state](docs/PROJECT_STATE.md) · [Roadmap](docs/ROADMAP.md) |
