# Cara MuseOS (utama, menyusul didokumentasikan penuh)

> Kodenya (`relay.mjs`) sudah termasuk di repo ini dan lolos tes mock,
> tapi cara ini **belum terverifikasi di Roblox Studio asli** dan
> dokumentasi penuhnya menyusul. Untuk cara yang tersedia sekarang,
> lihat direct mode di [README-direct.md](README-direct.md) dan
> perbandingan semua cara di [README.md](README.md).

Relay ini jalan di PC yang sama dengan Roblox Studio. Dia mengambil task dari
MuseOS, menjalankannya ke MCP server bawaan Roblox Studio, lalu mengirim
hasilnya balik ke MuseOS. Jadi Muse (head agent di MuseOS) bisa membaca dan —
setelah kamu approve — mengubah place yang sedang terbuka di Studio kamu.

Tanpa dependency. Node ≥ 18 saja.

Untuk Ahmad + Muse, ini **cara utama yang direncanakan**: tidak perlu
tunnel publik, token hanya keluar dari PC (polling), dan setiap aksi write
menunggu approval owner di dashboard.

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

Tool yang mengubah place akan meminta approval dulu di MuseOS. Contoh:

```json
{"type":"roblox_mcp","tool":"execute_luau","arguments":{"studio_id":"<id>","code":"print('halo dari MuseOS')"}}
```

Task dengan format salah, tool tidak dikenal, atau approval ditolak/timeout
akan di-fail dengan pesan error yang jelas — relay tidak crash.

## Keamanan

- **Allowlist saja.** Tool di luar daftar ditolak.
- **Read tools** (`list_roblox_studios`, `search_game_tree`,
  `inspect_instance`, `script_search`, `script_grep`, `script_read`,
  `get_studio_state`, `get_console_output`, `search_asset`, `list_skills`)
  langsung jalan.
- **Write/risky tools** (`execute_luau`, `multi_edit`, `insert_asset`,
  `generate_*`, `start_stop_play`, input keyboard/mouse,
  `character_navigation`, `save_place`, `subagent`, `open_cloud_invoke`,
  `create_skill`, dan `screen_capture` demi privasi) **wajib approval** di
  MuseOS sebelum jalan. Batch cukup satu approval untuk semua langkah.
- `ALLOW_WRITE_WITHOUT_APPROVAL=true` di `.env` mematikan approval.
  Jangan pakai kecuali kamu benar-benar paham risikonya: siapa pun yang bisa
  membuat task untuk agent ini bisa menjalankan Luau di Studio kamu.
- Token tidak pernah di-log. String yang mirip token/secret di hasil tool
  dan error di-redact sebelum dikirim ke MuseOS, dan hasil dipotong
  maksimal ±9000 karakter.
- Simpan/copy place penting sebelum memberi approval untuk perubahan besar.
  MCP client punya akses write ke place yang terbuka.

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
| `ALLOW_WRITE_WITHOUT_APPROVAL` | `false` | Lihat bagian Keamanan |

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
  Dia menunggu approval. Cek halaman Approvals di dashboard MuseOS dan
  approve/reject. Default timeout 10 menit.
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
