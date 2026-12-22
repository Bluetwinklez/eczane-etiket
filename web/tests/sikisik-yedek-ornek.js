// Test yardımcısı: MS-XCA "LZ77+Huffman" sıkıştırıcı ve düz .bak'tan MSSQLBAK kabı kuran işlev.
// Kabın düzeni server/sqlYedekSikisik.js'in başında anlatılır; burada bağımsız olarak yazılır.
const PARCA = 65536;

// En çok 15 bitlik Huffman kod boyları
function kodBoylari(sayi) {
  const f = Array.from(sayi);
  for (;;) {
    let dugum = [];
    f.forEach((n, s) => { if (n) dugum.push({ n, s: [s] }); });
    const boy = new Uint8Array(512);
    while (dugum.length > 1) {
      dugum.sort((a, b) => a.n - b.n);
      const [a, b, ...kalan] = dugum;
      const s = [...a.s, ...b.s];
      for (const x of s) boy[x]++;
      dugum = [...kalan, { n: a.n + b.n, s }];
    }
    if (Math.max(...boy) <= 15) return boy;
    f.forEach((n, i) => { if (n) f[i] = (n >> 2) + 1; });
  }
}

function sikistir(veri) {
  const cikti = [];
  for (let bas = 0; bas < veri.length; bas += PARCA) {
    const son = Math.min(veri.length, bas + PARCA);
    // Açgözlü eşleme: son görülen aynı üçlü
    const simgeler = [];
    const gorulen = new Map();
    const anahtar = (i) => veri[i] | (veri[i + 1] << 8) | (veri[i + 2] << 16);
    for (let i = bas; i < son; ) {
      const j = i + 3 <= son ? gorulen.get(anahtar(i)) : undefined;
      let boy = 0;
      if (j !== undefined && i - j < 65535) while (i + boy < son && veri[j + boy] === veri[i + boy]) boy++;
      if (i + 3 <= son) gorulen.set(anahtar(i), i);
      if (boy < 3) { simgeler.push([veri[i++]]); continue; }
      const geri = i - j;
      const l = 31 - Math.clz32(geri);
      simgeler.push([256 + (l << 4) + Math.min(boy - 3, 15), boy - 3, l, geri - (1 << l)]);
      i += boy;
    }
    if (son === veri.length) simgeler.push([256]); // akış sonu
    const sayi = new Array(512).fill(0);
    for (const [s] of simgeler) sayi[s]++;
    if (sayi.filter(Boolean).length < 2) sayi[sayi[0] ? 1 : 0]++; // kod en az iki simge ister
    const boylar = kodBoylari(sayi);
    for (let i = 0; i < 256; i++) cikti.push(boylar[2 * i] | (boylar[2 * i + 1] << 4));
    const kodlar = new Array(512);
    let kod = 0;
    for (let l = 1; l < 16; l++, kod <<= 1) for (let s = 0; s < 512; s++) if (boylar[s] === l) kodlar[s] = kod++;
    let p1 = cikti.length;
    let p2 = p1 + 2;
    cikti.push(0, 0, 0, 0);
    let deger = 0;
    let bos = 16;
    const yaz16 = (p, v) => { cikti[p] = v & 255; cikti[p + 1] = (v >> 8) & 255; };
    const bitYaz = (n, v) => {
      if (n <= bos) { bos -= n; deger = (deger << n) | v; return; }
      n -= bos;
      yaz16(p1, (deger << bos) | (v >> n));
      p1 = p2;
      p2 = cikti.length;
      cikti.push(0, 0);
      deger = v & ((1 << n) - 1);
      bos = 16 - n;
    };
    for (const [s, m, l, geri] of simgeler) {
      bitYaz(boylar[s], kodlar[s]);
      if (m >= 15) {
        if (m - 15 < 255) cikti.push(m - 15);
        else if (m < 65536) cikti.push(255, m & 255, m >> 8);
        else cikti.push(255, 0, 0, m & 255, (m >> 8) & 255, (m >> 16) & 255, m >>> 24);
      }
      if (l) bitYaz(l, geri);
    }
    yaz16(p1, deger << bos);
    yaz16(p2, 0);
  }
  return Buffer.from(cikti);
}

function saglama(b) {
  const t = Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
  let s = 0;
  for (let i = 0; i < t.length; i += 4) s = (((s << 1) | (s >>> 31)) ^ t.readInt32LE(i)) >>> 0;
  return s;
}

const DUZEN = { 1: { ilk: 16, baslik: 8, isaret: 0x81 }, 2: { ilk: 480, baslik: 28, isaret: 0x21 } };
function blokYap(veri, surum, { isaret, sagla = true } = {}) {
  const d = DUZEN[surum];
  const s = sikistir(veri);
  const h = Buffer.alloc(d.baslik, 0xcd); // aradaki alan bellek artığıdır
  h[0] = isaret ?? d.isaret;
  h[1] = veri.length / 512;
  h.writeUInt16LE(s.length, 2);
  h.writeUInt32LE(sagla ? saglama(s) : 1, d.baslik - 4);
  return Buffer.concat([h, s]);
}

// bloklar: açık veri parçaları. Bir dizi içindekiler bitişik yazılır; diziler arasında sınıra kadar artık ve SFMB durur.
function kapYap(yazimlar, { surum = 2, sinir = 4096 } = {}) {
  const d = DUZEN[surum];
  const bas = Buffer.alloc(d.ilk, 0xee);
  bas.write('MSSQLBAK', 0, 'latin1');
  bas.writeUInt32LE(surum, 8);
  const parcalar = [bas];
  let boy = d.ilk;
  const ekle = (b) => { parcalar.push(b); boy += b.length; };
  for (const [i, bloklar] of yazimlar.entries()) {
    for (const b of bloklar) ekle(Buffer.isBuffer(b) ? blokYap(b, surum) : blokYap(b.veri, surum, b));
    const artik = Buffer.alloc((sinir - (boy % sinir)) % sinir);
    // İlk artık geçerli bir blok başlığına benzer; sağlaması tutmadığı için blok sayılmamalıdır
    if (i === 1 && artik.length > 700) { artik[0] = d.isaret; artik[1] = 128; artik.writeUInt16LE(300, 2); }
    ekle(artik);
    const sfmb = Buffer.alloc(sinir);
    sfmb.write('SFMB', 0, 'latin1');
    sfmb.writeUInt16LE(sinir, 8);
    ekle(sfmb);
  }
  return Buffer.concat(parcalar);
}

// Düz yedeği SQL Server'ın böldüğü gibi böler: TAPE, veri bölümüne kadarki başlıklar, 64 KB'lık bloklar.
// Düz akıştaki SFMB blokları gerçek sıkıştırılmış yedekteki gibi dışarıda bırakılır.
const TAM = { tape: [0, 4096], basliklar: [8192, 16384], veri: [16384, 11636736], son: [11640832, 11653120] };
function yedegiSikistir(duz, secenek) {
  const govde = [duz.subarray(...TAM.basliklar)];
  for (let o = TAM.veri[0]; o < TAM.veri[1]; o += PARCA) govde.push(duz.subarray(o, Math.min(TAM.veri[1], o + PARCA)));
  return kapYap([[duz.subarray(...TAM.tape)], govde, [duz.subarray(...TAM.son)]], secenek);
}

module.exports = { sikistir, saglama, blokYap, kapYap, yedegiSikistir };
