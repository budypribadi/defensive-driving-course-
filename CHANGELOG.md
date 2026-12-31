# Changelog — Visual Upgrade v2

Perubahan visual dibanding build sebelumnya. Semua perubahan ada di `graphics/`; gameplay, kontrol, dan map tidak diubah.

## Procedural geometry
- **Pohon tropis** (`sceneViewerApp.js` → `addFoliageCluster`): tiap rumpun kanopi sekarang 128 segitiga (sebelumnya 32), dengan displacement berbasis hash 3D sehingga bentuknya tidak bulat sempurna dan tidak ada celah antar-vertex.
- **Pohon tropis, sprig daun**: 3–4 rumpun kecil di sekeliling kanopi, memberi siluet yang tidak membulat seperti bola.
- **Gedung, unit AC atap**: aturan grid, jumlah unit mengikuti panjang atap (`floor(width / 9)`), setiap unit kedua diberi cerobong. Ketinggian mengikuti kemiringan atap gable sehingga tidak melayang.
- Konstanta `FOLIAGE_SUBDIV` (default `2`) untuk mengatur detail pohon. Set ke `1` di perangkat low-end; jumlah segitiga foliage turun sekitar 4 kali lipat.

## Procedural texture & weathering
- **Material baru `wall_brick`**: pola running bond dengan nat, variasi warna per batu (hash), dan nat yang lebih kasar. Diterapkan ke dua gedung di Z08 MABES. Shader mendeteksi batu dari dominasi merah pada warna vertex, jadi tidak perlu jalur shader baru.
- **Pelapukan** dinding (noda hujan, kotoran di bagian bawah) sekarang juga berlaku untuk dinding bata, karena memakai cabang shader dinding yang sama.

## Shadow
- **Grain bayangan**: rotasi sampling PCF sekarang memakai Interleaved Gradient Noise, bukan hash per-piksel. Penyebaran noise lebih halus.

## Belum diubah (dan kenapa)
- **Instancing**: dunia statis digabung ke satu mesh per material untuk mengurangi draw call. Instancing sungguhan (satu aset digambar ribuan kali dengan transform berbeda) memerlukan jalur draw baru di bridge, jadi belum dikerjakan. Pohon sudah tergabung, dan biaya utamanya ada di jumlah segitiga, bukan draw call.
- **Artefak garis biru-putih di bawah bodi mobil**: penyebabnya belum dipastikan (kandidat: efek air/caustic, refleksi planar, atau shadow acne). Perlu dicek dengan tombol Graybox dan Before/After.
- **Kalibrasi bayangan** (bias, normal bias, radius): tidak diubah, karena nilai ini harus diuji di layar.
- **PBR**: sudah ada (roughness, metalness, normal map triplanar). Tidak ditambah di versi ini.

## Cara uji
1. `node --check graphics/*.js` untuk sintaks.
2. Jalankan `python3 -m http.server 8080`, buka browser, lalu cek telemetri **TRIS** di panel Grafis. Bandingkan dengan build sebelumnya.
3. Kalau FPS turun, ubah `FOLIAGE_SUBDIV` ke `1` di `sceneViewerApp.js`.
