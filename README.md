# Roblox Studio Relay

Relay kecil (Node ≥ 18, tanpa dependency) yang jalan di PC yang sama dengan
Roblox Studio, supaya AI agent bisa membaca, melihat viewport Studio, dan mengubah
place yang sedang terbuka lewat MCP server bawaan Roblox Studio.

Studio MCP hanya bicara lokal via stdio, jadi agent di cloud tidak bisa
langsung connect. Repo ini menyediakan jembatannya, dengan beberapa cara.

## Cara-cara konek

| Cara | Status | Kapan dipakai | Approval write tool |
| --- | --- | --- | --- |
| **1. MuseOS relay — cara utama** ([README-museos.md](README-museos.md)) | Kode + dokumentasi tersedia; belum terverifikasi di Studio asli | Muse di cloud mengendalikan Studio lewat task [MuseOS](https://github.com/ezargg64-lgtm/museos), tanpa tunnel publik | Mode tanpa approval bisa dinyalakan owner di `.env`; `open_cloud_invoke`/`create_skill`/`subagent` tetap approval |
| 2. Direct mode ([README-direct.md](README-direct.md)) | Tersedia sekarang | Agent/connector connect langsung ke endpoint HTTPS relay lewat tunnel (Cloudflare Tunnel / ngrok) | Write mati secara default; dinyalakan manual di PC |
| 3. MCP client lokal (Quick connect) | Bawaan Studio | Agent yang jalan di PC yang sama dengan Studio (Codex/Claude/Cursor/dll.) via **Assistant → … → Manage MCP Servers → Quick connect** | Tergantung client-nya |
| 4. Rojo + Git | Di luar repo ini | Edit script sebagai file di repo, sync ke Studio; tanpa akses live ke place | Review commit/PR |

Untuk Ahmad + Muse, **cara utamanya adalah MuseOS relay** (cara 1):
tidak perlu tunnel publik, koneksi hanya keluar dari PC (polling).
Sejak 15 Desember 2026 owner mengizinkan mode tanpa approval untuk tool
tulis di place-nya dan `screen_capture` sebagai tool baca; keduanya bisa
dimatikan cepat di `.env` (lihat README-museos.md). Cara lain di atas
tetap disediakan sebagai alternatif.

## Mulai cepat (cara utama: MuseOS)

1. **Node.js 18+** terinstall di PC (`node --version`).
2. **Roblox Studio** versi terbaru; nyalakan MCP server-nya:
   buka place apa saja → **Assistant → … → Manage MCP Servers** →
   **Enable Studio as MCP server**.
3. Tes koneksi ke Studio:

   ```sh
   node relay.mjs --check
   ```

   Harusnya muncul daftar tool Studio MCP beserta klasifikasinya
   (`[read]` / `[approval]`). Pastikan Studio sedang terbuka.
4. Ikuti [README-museos.md](README-museos.md) untuk cara utama (MuseOS):
   buat agent `roblox-studio` di dashboard, isi token ke `.env`, lalu
   jalankan `start-relay.bat`. Alternatifnya ada di
   [README-direct.md](README-direct.md).

Di Windows ada launcher `start-direct.bat` dan `start-relay.bat`
(double-click).

## Keamanan

- **Allowlist saja.** Tool di luar daftar selalu ditolak.
- **Read tools** (`list_roblox_studios`, `search_game_tree`,
  `inspect_instance`, `script_search`, `script_grep`, `script_read`,
  `get_studio_state`, `get_console_output`, `search_asset`, `list_skills`,
  `screen_capture`) langsung jalan. `screen_capture` bisa dimatikan dengan
  `ALLOW_SCREEN_CAPTURE=false`. Gambar dikirim utuh sebagai potongan
  `ROBLOX_IMAGE_CHUNK` lewat event progress MuseOS, karena MuseOS membatasi
  pesan 10.000 karakter; rakit lagi dengan `tools/reassemble-image.mjs`.
- **Write tools** (`execute_luau`, `multi_edit`, `insert_asset`,
  `generate_*`, `start_stop_play`, `save_place`) wajib approval, kecuali
  owner menyalakan `ALLOW_WRITE_WITHOUT_APPROVAL=true`. Input
  keyboard/mouse/`character_navigation` bebas hanya di dalam sesi Play.
  `open_cloud_invoke`, `create_skill`, dan `subagent` **selalu** wajib
  approval. Setiap tool tulis yang jalan tanpa approval tercatat di log
  dengan waktu dan ringkasan argumen.
- **Peringatan mode tanpa approval:** token agent menjadi satu-satunya
  pagar. Siapa pun yang bisa membuat task MuseOS untuk agent ini bisa
  mengubah place yang terbuka. Cabut token di dashboard bila bocor;
  regenerate mencabut token lama. Matikan cepat: ubah
  `ALLOW_WRITE_WITHOUT_APPROVAL=false` di `.env`, restart relay.
- Token/key tidak pernah di-log; string mirip secret di hasil tool dan
  error di-redact. Jangan commit `.env` (sudah masuk `.gitignore`).
- Simpan/copy place penting sebelum memberi izin perubahan besar.
  MCP client punya akses write ke place yang terbuka.

## Status verifikasi

- `npm test` — 14/14 lolos dengan mock MCP server dan mock MuseOS lokal
  (tanpa network, tanpa Studio asli).
- **Belum terverifikasi** di Roblox Studio asli: toggle MCP, keberadaan
  `mcp.bat`, nama tool/argumen persis (mis. `studio_id`), launcher `.bat`
  di Windows, dan round-trip MuseOS production dengan token asli.
  Langkah pertama di PC asli adalah `node relay.mjs --check`.

## Lisensi

[Apache-2.0](LICENSE)
