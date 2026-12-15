# Cara MuseOS (cara utama)

> Ini cara utama Ahmad + Muse. Kodenya (`relay.mjs`) sudah termasuk di
> repo ini dan lolos tes mock, tapi **belum terverifikasi di Roblox
> Studio asli** — langkah penentunya `node relay.mjs --check` di PC
> dengan Studio terbuka. Perbandingan semua cara ada di
> [README.md](README.md); alternatif direct mode di
> [README-direct.md](README-direct.md).

Relay ini jalan di PC yang sama dengan Roblox Studio. Dia mengambil task dari
MuseOS, menjalankannya ke MCP server bawaan Roblox Studio, lalu mengirim
hasilnya balik ke MuseOS. Jadi Muse (head agent di MuseOS) bisa membaca,
melihat viewport Studio lewat `screen_capture`, dan mengubah place yang
sedang terbuka di Studio kamu.

Tanpa dependency. Node ≥ 18 saja.

Untuk Ahmad + Muse, ini **cara utamanya**: tidak perlu tunnel publik,
token hanya keluar dari PC (polling). Sejak 15 Desember 2026 Ahmad
mengizinkan mode tanpa approval untuk tool tulis di place-nya; lihat
bagian Keamanan untuk cakupan dan cara mematikannya.

## Prasyarat

1. **Node.js 18+** terinstall di PC (`node --version`).
2. **Roblox Studio** versi terbaru, dan MCP server-nya dinyalakan:
   buka place apa saja → **Assistant → … → Manage MCP Servers** →
   nyalakan **Enable Studio as MCP server**.
3. Akun MuseOS kamu sendiri (dashboard).

## Setup

1. Di dashboard MuseOS, buat agent baru. Saran:
   - Nama: `Roblox Studio`
   - Slug: `roblox-studio`
   - Division: `roblox`
2. Copy token agent yang ditampilkan sekali itu.
3. Di folder ini, copy `.env.example` menjadi `.env`, lalu isi tokennya:

   ```ini
   MUSEOS_URL=https://museos-ezar.vercel.app
   MUSEOS_AGENT_TOKEN=<token agent kamu>
   ```

   Jangan pernah commit `.env` atau membagikan tokennya. File `.env` sudah
   masuk `.gitignore`.
4. Tes koneksi ke Studio (tidak butuh token MuseOS):

   ```sh
   node relay.mjs --check
   ```

   Harusnya muncul daftar tool Studio MCP beserta klasifikasinya
   (`[read]` / `[approval]`). Pastikan Studio sedang terbuka.
5. Jalankan relay:

   ```sh
   node relay.mjs
   ```

   Di Windows bisa juga double-click `start-relay.bat`.
   Relay akan heartbeat tiap 30 detik (agent terlihat online di dashboard)
   dan polling task tiap 5 detik. `Ctrl+C` untuk berhenti.

Mode lain: `node relay.mjs --once` mengambil dan menjalankan maksimal satu
task lalu keluar (berguna buat tes).

## Format task

Task di MuseOS yang ditujukan ke agent ini harus berisi JSON di kolom
instructions.

Satu tool call:

```json
{"type":"roblox_mcp","tool":"list_roblox_studios","arguments":{}}
```

Baca isi Workspace (butuh `studio_id` dari hasil `list_roblox_studios`):

```json
{"type":"roblox_mcp","tool":"search_game_tree","arguments":{"studio_id":"<id>","path":"Workspace"}}
```

Batch (maksimal 20 langkah, dijalankan berurutan):

```json
{"type":"roblox_mcp_batch","steps":[
  {"tool":"list_roblox_studios","arguments":{}},
  {"tool":"get_studio_state","arguments":{"studio_id":"<id>"}}
]}
```

Tool yang mengubah place meminta approval dulu di MuseOS, kecuali mode
tanpa approval menyala di `.env`. Contoh:

```json
{"type":"roblox_mcp","tool":"execute_luau","arguments":{"studio_id":"<id>","code":"print('halo dari MuseOS')"}}
```

Task dengan format salah, tool tidak dikenal, atau approval ditolak/timeout
akan di-fail dengan pesan error yang jelas — relay tidak crash.

## Keamanan

- **Allowlist saja.** Tool di luar daftar ditolak.
- **Read tools** (`list_roblox_studios`, `search_game_tree`,
  `inspect_instance`, `script_search`, `script_grep`, `script_read`,
  `get_studio_state`, `get_console_output`, `search_asset`, `list_skills`,
  `screen_capture`) langsung jalan tanpa approval.
- **Melihat layar:** `screen_capture` menangkap tampilan Studio, bukan
  seluruh desktop. Gambar tidak dipotong: relay mengirimnya sebagai
  potongan `ROBLOX_IMAGE_CHUNK v1` (8.000 karakter base64 per event
  progress, lengkap dengan sha256), karena MuseOS membatasi hasil task dan
  pesan progress 10.000 karakter. Head agent merakitnya lagi dari event
  task, atau pakai `node tools/reassemble-image.mjs <task.json> <folder>`.
  Gambar di atas `MAX_IMAGE_BYTES` (default 1 MiB) ditolak dengan pesan
  jelas, tidak pernah dipotong diam-diam. Matikan kemampuan melihat dengan
  `ALLOW_SCREEN_CAPTURE=false` lalu restart relay; relay tetap jalan.
- **Mode tanpa approval** (`ALLOW_WRITE_WITHOUT_APPROVAL=true`, izin owner
  15 Desember 2026): `execute_luau`, `multi_edit`, `insert_asset`,
  `generate_mesh`, `generate_material`, `generate_procedural_model`,
  `start_stop_play`, dan `save_place` jalan tanpa approval. Input
  keyboard/mouse/`character_navigation` bebas hanya di dalam sesi Play
  (ada `start_stop_play` sebelumnya di batch yang sama, atau sudah pernah
  jalan di proses relay ini). `open_cloud_invoke`, `create_skill`, dan
  `subagent` **selalu** wajib approval karena menyentuh layanan di luar
  place atau mengubah perilaku agent.
- Setiap tool tulis yang jalan tanpa approval tercatat di log relay dengan
  waktu ISO, id task, nama tool, dan ringkasan argumen teredaksi. Log ini
  bukti sesudah kejadian, bukan pencegahan.
- **Peringatan:** dengan mode tanpa approval menyala, token agent adalah
  satu-satunya pagar. Siapa pun yang bisa membuat task MuseOS untuk agent
  `roblox-studio` bisa mengubah place yang terbuka tanpa kamu tahu.
  Jangan bagikan token. Bila bocor, regenerate token agent di dashboard
  MuseOS; token lama langsung tercabut, lalu isi token baru ke `.env`.
- **Matikan cepat:** ubah `ALLOW_WRITE_WITHOUT_APPROVAL=false` di `.env`
  dan restart relay. Approval penuh kembali untuk semua tool tulis.
- **Simpan otomatis sebelum batch tulis:** di mode tanpa approval, relay
  menjalankan `save_place` dulu sebelum batch yang mengubah place, kecuali
  batch sudah memuat `save_place` atau `AUTO_SAVE_BEFORE_WRITE=false`.
  Batas jujurnya: `save_place` menyimpan keadaan place saat itu, bukan
  membuat salinan terpisah, dan simpan berikutnya menimpanya. Untuk
  perubahan besar tetap buat salinan place manual dulu. Bila simpan
  otomatis gagal, batch tidak dijalankan.
- Token tidak pernah di-log. String mirip secret di hasil teks dan error
  di-redact; potongan gambar base64 memang dikirim utuh apa adanya.
- Jalan otomatis saat login Windows: double-click
  `install-autostart.bat` sekali (membuat scheduled task
  "MuseOS Roblox Relay"). Hapus dengan `uninstall-autostart.bat`.
  Studio tetap harus dibuka manual dan MCP-nya dinyalakan.

## Konfigurasi (.env)

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `MUSEOS_URL` | `https://museos-ezar.vercel.app` | URL deployment MuseOS |
| `MUSEOS_AGENT_TOKEN` | — (wajib) | Token agent dari dashboard |
| `STUDIO_MCP_COMMAND` | Windows: `cmd.exe`, macOS: path `StudioMCP` | Override perintah MCP |
| `STUDIO_MCP_ARGS_JSON` | Windows: `["/c","%LOCALAPPDATA%\\Roblox\\mcp.bat"]` | Argumen sebagai JSON array |
| `POLL_MS` | `5000` | Interval polling task |
| `APPROVAL_TIMEOUT_MS` | `600000` | Batas menunggu approval |
| `TOOL_TIMEOUT_MS` | `120000` | Timeout per tool call; MCP server di-restart saat timeout |
| `ALLOW_WRITE_WITHOUT_APPROVAL` | `false` di kode, `true` di `.env.example` paket Ahmad | Mode tanpa approval, lihat Keamanan |
| `ALLOW_SCREEN_CAPTURE` | `true` | `false` mematikan `screen_capture` |
| `AUTO_SAVE_BEFORE_WRITE` | `true` | Simpan otomatis sebelum batch tulis di mode tanpa approval |
| `MAX_IMAGE_BYTES` | `1048576` | Batas gambar `screen_capture`, byte terdekode |

## Troubleshooting

- **`--check` gagal / `mcp.bat` tidak ditemukan (Windows)**
  Studio belum terinstall versi yang punya MCP bawaan, atau MCP belum
  dinyalakan. Update Studio, buka place, lalu nyalakan
  **Assistant → … → Manage MCP Servers → Enable Studio as MCP server**.
  File yang dicari relay: `%LOCALAPPDATA%\Roblox\mcp.bat`.
- **`list_roblox_studios` hasilnya kosong**
  Studio tertutup, belum ada place yang terbuka, atau MCP server mati.
  Buka place-nya dan pastikan toggle MCP menyala, lalu coba lagi.
- **MuseOS membalas 401**
  Token salah/kedaluwarsa. Regenerate token agent di dashboard dan update
  `.env`. Ingat: regenerate mencabut token lama.
- **Task write tidak jalan-jalan**
  Dia menunggu approval, atau simpan otomatis gagal. Cek halaman Approvals
  di dashboard dan log relay. Default timeout approval 10 menit.
- **`screen_capture` ditolak**
  `ALLOW_SCREEN_CAPTURE=false` di `.env`, atau gambar melebihi
  `MAX_IMAGE_BYTES`. Pesan errornya menyebut yang mana.
- **Studio MCP crash / hang**
  Relay otomatis me-restart proses MCP pada panggilan berikutnya. Task yang
  sedang jalan akan di-fail dengan pesan errornya.
- **Agent terlihat offline di dashboard**
  Relay tidak jalan, atau PC sleep. Dashboard menandai offline setelah
  ±120 detik tanpa heartbeat.

## Tes

```sh
npm test
```

Tes memakai mock MCP server dan mock MuseOS lokal — tanpa network dan tanpa
Studio asli.
