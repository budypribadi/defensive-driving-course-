# BIB CAMP — 3D Driving Simulator (Double Cabin 4x4)

Game simulator mengemudi 3D WebGL berbasis map **BIB CAMP** (`278.64 m × 427.68 m`) dengan unit **Double Cabin Putih 4x4**, **54 segmen jaringan jalan aspal hitam terhubung ke seluruh 17 zona**, dan **12 Aspek Rendering PBR & HDR Sinematik** (100% *self-contained*, tanpa dependensi CDN eksternal — langsung siap deploy ke GitHub Pages).

## Cara Deploy ke GitHub Pages

1. Ekstrak file `bib-camp-3d-driving-simulator.zip`.
2. Buat repositori baru di GitHub (misalnya `bib-camp-3d-driving-simulator`), lalu unggah seluruh isi folder hasil ekstrak (atau push via Git):
   ```bash
   git init
   git add .
   git commit -m "Initial release: BIB CAMP 3D Driving Simulator"
   git branch -M main
   git remote add origin https://github.com/<username>/bib-camp-3d-driving-simulator.git
   git push -u origin main
   ```
3. Buka **Settings → Pages → Build and deployment**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` / `/ (root)` → klik **Save**.
4. Dalam ±1 menit, game langsung bisa dimainkan di `https://<username>.github.io/bib-camp-3d-driving-simulator/`.

## Menjalankan Secara Lokal

```bash
python3 -m http.server 8080
```
Lalu buka `http://localhost:8080` di browser.

## Kontrol Mengemudi & HUD

| Kontrol | Keyboard | Layar Sentuh / Mouse |
| :--- | :--- | :--- |
| **Gas** | `W` atau `↑` | Tahan pedal **Gas** (kanan bawah) |
| **Rem** | `S`, `↓`, atau `Spasi` | Tahan pedal **Rem** (kanan bawah) |
| **Setir Kiri / Kanan** | `A` / `D` atau `←` / `→` | Putar **Setir** (kiri bawah) |
| **Ganti Gigi (`D` / `R`)** | `Shift` atau `R` | Klik tuas **Gigi D/R** (kanan tengah) |
| **Mode Kecepatan (`1x`/`2x`/`3x`)** | — | Klik tombol **1x / 2x / 3x** (kiri tengah) |
| **Ganti Sudut Kamera (3 Mode)** | `C` | Klik tombol **📷** (kiri atas) |
| **Suara / Jeda / Ulangi** | `P` (Jeda) | Klik **🔊 / ❚❚ / ↻** |
| **Panel Grafis 12 Aspek & Free Orbit** | — | Klik **⚙ Grafis & Mode** (kiri atas) |

## Misi Patroli BIB CAMP (Start → 4 Pos → Gerbang Keluar)

- **Start:** Gerbang Masuk Utama **BIB CAMP** (`Z05 Parkiran Plaza`).
- **Pos 1:** `MAIN OFFICE`, `OFFICE LEGEND`, `CANTEEN`, & `MABES`.
- **Pos 2:** Terowongan *Drive-Through* **`WASH PAD`** (melintasi 3 gantry semprot kuning).
- **Pos 3:** Ring Road **`CAMP POOL`** & **`CAMP 14–16`**.
- **Pos 4:** Komplek **`CAMP BOSS / 2 / 18 / 3`**, **`CAMP 1–GM2`**, **`Laundry–CAMP 9`**, & **`Kebun Karet`**.
- **Finish:** Kembali keluar melalui **Gerbang Utama BIB CAMP** dengan target **Zero Incident (`0 / 3 Hit`)**.

## Struktur Modul

- `index.html` — Entry point game (CSS mandiri, tanpa CDN eksternal)
- `double_cabin_gameplay_kit.js` — Modul gameplay unit Double Cabin Putih 4x4, fisika, HUD, & audio Web Audio API
- `graphics/threeWebGLBridge.js` — Bridge kompatibel `THREE.*` ke renderer PBR/HDR WebGL 1.0
- `graphics/roadNetwork.js` — 54 segmen jalan aspal hitam terhubung ke seluruh 17 zona (`Z01`–`Z17`)
- `graphics/renderPreset12Aspek.js` — Preset kualitas `Low / Medium / High / Ultra` & audit 12 aspek PBR/HDR
- `graphics/proceduralTextures.js`, `terrainDisplacement.js`, `surfaceShaders.js` — Fase 1 (Procedural Noise, Normal, Roughness, Displacement/POM)
- `graphics/waterGlassPipeline.js` — Fase 2 (Refraction IOR 1.333/1.50 + Beer-Lambert, Water Caustics, 0.5x Planar Reflection + Fresnel)
- `graphics/lightingAtmosphere.js`, `skyAtmosphere.js` — Fase 3 (2048² Soft Shadows, SSS, Volumetric Height Fog + 0.5x God Rays, Sky Dome)
- `graphics/postProcessPipeline.js` — Fase 4 (Selective HDR Emissive Bloom + Single-Pass ACES Tone Mapping)
- `graphics/sceneViewerApp.js` — Builder map BIB CAMP, kolider ketat, & loop render utama
