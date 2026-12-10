# Mode Direct: Muse → Roblox Studio (tanpa MuseOS)

> Ini cara yang tersedia sekarang. Cara utama yang direncanakan untuk
> Ahmad + Muse adalah **MuseOS relay** ([README-museos.md](README-museos.md)):
> tanpa tunnel publik dan approval write tool di dashboard MuseOS.
> Lihat [README.md](README.md) untuk perbandingan semua cara.

Relay kecil di PC Studio, bind **127.0.0.1 saja**, endpoint MCP `POST /mcp`
dengan `Authorization: Bearer <DIRECT_API_KEY>`. Tunnel yang membuka ke
internet — pilih salah satu, kode relay-nya sama:

- **Cloudflare Tunnel** (disarankan kalau domain sudah di Cloudflare):
  subdomain stabil mis. `roblox.smartbin.biz.id` → `http://127.0.0.1:8766`
- **ngrok** static domain gratis → `ngrok http --url=<domain-kamu> 8766`

## Setup di PC

1. Studio: buka place → Assistant → … → Manage MCP Servers → nyalakan
   **Enable Studio as MCP server**. Cek dulu: `node relay.mjs --check`
2. Di folder ini, copy `.env.example` jadi `.env`, lalu tambah:
   ```ini
   DIRECT_API_KEY=<hasil: node direct.mjs --gen-key>
   DIRECT_PORT=8766
   DIRECT_ALLOW_WRITE=false
   ```
   Jangan commit `.env`, jangan kirim key-nya di chat biasa — kasih ke Muse
   lewat secure entry saat connect custom connector.
3. Jalankan `node direct.mjs` (atau double-click `start-direct.bat`).
4. Jalankan tunnel pilihanmu ke port 8766.
5. Di Muse, connect custom MCP connector ke `https://<host-tunnel>/mcp`
   dengan Bearer key di atas. Muse lalu bisa panggil tool Studio langsung
   dari chat.

## Keamanan (default aman)

- Read tools saja yang muncul & bisa dipanggil. Write tools
  (`execute_luau`, `multi_edit`, `save_place`, playtest, input, dll) dan
  `screen_capture` **ditolak server** selama `DIRECT_ALLOW_WRITE=false`.
- Mau Muse bisa edit? Set `DIRECT_ALLOW_WRITE=true` + restart relay, dan
  Muse tetap wajib minta approval kamu di chat sebelum tool write.
  Matikan lagi setelah selesai. Siapa pun yang pegang key + tunnel hidup
  bisa menjalankan Luau di place yang terbuka saat write aktif.
- Tool di luar allowlist selalu ditolak. Key < 24 karakter ditolak.
- Relay mati / PC sleep / tunnel mati = Muse tidak bisa connect. Itu normal.

Tes: `npm test` (mock MCP, tanpa Studio asli).
