# Instruksi PC labkom: relay bisa melihat dan tanpa approval

Versi relay 0.2.0, dibuat 15 Desember 2026 atas izin Ahmad.

## Ambil dan pasang

1. Ekstrak ZIP ini ke folder relay yang lama, timpa file lama.
   File `.env` lamamu tidak ikut di ZIP dan tidak tertimpa.
2. Buka `.env`, pastikan tiga baris ini ada (tambah bila belum ada):

   ```ini
   ALLOW_WRITE_WITHOUT_APPROVAL=true
   ALLOW_SCREEN_CAPTURE=true
   AUTO_SAVE_BEFORE_WRITE=true
   ```

   Token `MUSEOS_AGENT_TOKEN` tetap yang lama, jangan diganti.
3. Buka Roblox Studio, buka place PROYEK SMPN, nyalakan
   Assistant, titik tiga, Manage MCP Servers, Enable Studio as MCP server.
4. Di folder relay, jalankan:

   ```bat
   node relay.mjs --check
   ```

   Harus muncul `screen_capture [read]` dan baris
   `Mode: screen_capture read, no approval; write without approval ON`.
5. Jalankan relay: double-click `start-relay.bat`.
   Baris awal harus menyebut write tools run WITHOUT approval dan
   screen_capture read.
6. Opsional, jalan otomatis tiap login Windows: double-click
   `install-autostart.bat` sekali. Hapus dengan `uninstall-autostart.bat`.
   Studio tetap dibuka manual.

## Uji satu tangkapan

Minta Muse di chat: "cek roblox, tangkap layar Studio".
Muse membuat task screen_capture, relay mengirim gambar sebagai potongan
ROBLOX_IMAGE_CHUNK, Muse merakitnya dan melihat viewport Studio.
Tidak ada approval yang perlu kamu klik untuk ini maupun tool tulis biasa.

Yang tetap meminta approvalmu: open_cloud_invoke, create_skill, subagent.

## Matikan cepat

- Kembali ke approval penuh: ubah `ALLOW_WRITE_WITHOUT_APPROVAL=false`
  di `.env`, restart relay (Ctrl+C lalu start-relay.bat lagi).
- Matikan kemampuan melihat saja: `ALLOW_SCREEN_CAPTURE=false`,
  restart relay. Relay tetap jalan untuk tool lain.
- Token bocor: regenerate token agent roblox-studio di dashboard MuseOS,
  token lama langsung mati, isi token baru ke `.env`, restart relay.

## Catatan jujur

- Dengan mode tanpa approval, token agent adalah satu-satunya pagar.
  Jangan bagikan token atau file .env.
- Sebelum batch yang mengubah place, relay menjalankan save_place otomatis.
  Itu menyimpan keadaan saat itu, bukan salinan terpisah. Untuk perubahan
  besar, buat salinan place manual dulu.
- Setiap tool tulis tanpa approval tercatat di jendela relay dengan waktu
  dan nama tool.
