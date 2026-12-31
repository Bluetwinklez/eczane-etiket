// Satırdaki ad barkodun ürünüyle açıkça çelişiyorsa fatura kendiliğinden stoğa girmez; bir kez onaylanan ad yeniden sorulmaz.
// Bütün ad, numara ve tutarlar uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ad-barkod-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { adCeliskisi } = require('../server/faturaEslesme');

const TABLET = 'DENEME 500 MG 20 TABLET';
// [satırdaki ad, barkodun ürünü]
const UYAR = [
  [TABLET, TABLET],
  ['DNM TB 500MG 20', 'DENEME TABLET 500 MG 20 TB'],
  ['DNM 500 TB 20', TABLET],
  ['DNM 500 TB', TABLET],
  ['DENEM 500MG FTB', TABLET],
  ["DENEME 500 MG 20'LI", TABLET],
  ['DENEME 500 MG 2X10 TB', TABLET],
  ['DENEME', TABLET],
  ['1 DENEME FORT 500 MG TB 20 TB', 'DENEME FORTE 500 MG 20 FILM KAPLI TABLET'],
  ['DENENE 5OO MG 20 TABIET', TABLET],
  ['DEN0ME S00 MG 2O TB', TABLET],
  ['DE NEME 500 MG 20 TB', TABLET],
  ['ÖRNKSN 1G 10 TB', 'ÖRNEKSİN 1000 MG 10 TABLET'],
  ['ORNEKSIN BID 1000 MG 14 TB', 'ÖRNEKSİN BID 875/125 MG 14 FİLM TABLET'],
  ['ORNEKSIN 400/57 MG 100 ML SUSP', 'ÖRNEKSİN 400 MG/57 MG 100 ML SÜSPANSİYON'],
  ['ORNEKSIN 250 SRP 100ML', 'ÖRNEKSİN 250 MG/5 ML 100 ML SÜSPANSİYON'],
  ['ORNEKSIN 250MG SUSP', 'ÖRNEKSİN 250 MG/5 ML ORAL SÜSPANSİYON İÇİN TOZ'],
  ['ORNEKSIN EFF TB 600 MG 10', 'ÖRNEKSİN 600 MG 10 EFERVESAN TABLET'],
  ['MODELON 5/160/12.5 28', 'MODELON 5 MG/160 MG/12,5 MG 28 FİLM KAPLI TABLET'],
  ['MODELON KRM 30 GR', 'MODELON %0,1 KREM 30 G'],
  ['MODELON 30 G', 'MODELON 10 MG/G KREM 30 G'],
  ['MODELON KREM 30G TB', 'MODELON KREM 30 G'],
  ['MODELON GOZ DAML 5ML', 'MODELON %0,3 GÖZ DAMLASI 5 ML'],
  ['MODELON AMP 5X2ML', 'MODELON 2 ML 5 AMPUL'],
  ['MODELON IM/IV 1 G FLK', 'MODELON 1000 MG IM/IV ENJEKSİYONLUK TOZ İÇEREN FLAKON'],
  ["DENEME 500 MG 20 TB 12'Lİ KOLİ", TABLET],
  ['DENEME D3 50.000 IU AMP', 'DENEME D3 50000 IU 1 AMPUL'],
  ['DENEME SARGI BZ 10CM', 'DENEME SARGI BEZİ 10 CM X 5 M'],
  ['MODELON INH 100MCG 200 DOZ', 'MODELON 100 MCG/DOZ İNHALER 200 DOZ'],
  ['DENEME 15MG/5ML 120ML PED.SR', 'DENEME 15 MG/5 ML 120 ML PEDİATRİK ŞURUP'],
  ['DENEME 125 MG/5 ML PEDIATRIK SUSP 100 ML', 'DENEME 125MG/5ML PEDİYATRİK SÜSPANSİYON 100ML'],
  ['DENEME 100U/ML KALEM 3 ML', 'DENEME 100 IU/ML KALEM 3 ML'],
  ['DENEME 250/50 DISK 60 DOZ', 'DENEME 250/50 MCG DISKUS 60 DOZ'],
  ['DENEME 160/4,5 MCG 120 DOZ', 'DENEME 160/4.5 MCG İNHALER 120 DOZ'],
  ['DENEME 250 MG/5 ML 5 ML AMP', 'DENEME 250MG/5ML 5 AMPUL'],
  ['DENEME 1 BEBEK MAMASI 400 G', 'DENEME 1 MAMA 400 G'],
  ['ABC DENEME SAMPUAN 200ML', 'DENEME ŞAMPUAN 200 ML']
];
const CELISIR = [
  // Başka ürün
  ['DENEME 500 MG 20 TABLET', 'MODELON 500 MG 20 TABLET', 'ad'],
  ['DENEME 100/25MCG 120 DOZ INH', 'DENEME 250/25 MCG 120 DOZ İNHALER', 'doz'],
  ['DENEME 100 U/ML INSULIN KALEMI 3 ML', 'DENEME 200 U/ML İNSÜLİN KALEMİ 3 ML', 'doz'],
  ['DENEME 250 MG/5 ML COZELTI 10 ML', 'DENEME 250 MG/5 ML ÇÖZELTİ 5 ML', 'ambalaj'],
  ['DENEME 1 DEVAM SUTU 800 G', 'DENEME 2 DEVAM SÜTÜ 800 G', 'ambalaj'],
  ['DENEME 3 BEDEN 32 AD BEB.BEZI', 'DENEME BEBEK BEZİ 4 BEDEN 32 ADET', 'ambalaj'],
  ['MDL TB 500 MG 20', TABLET, 'ad'],
  ['NOVATEST GOZ DAMLASI 5 ML', 'MODELON GÖZ DAMLASI 5 ML', 'ad'],
  ['DENEME TABLET 500 MG 20 TB', 'DENEME SARGI BEZİ 10 CM', 'form'],
  ['DENEME 500 MG', 'DENEME SARGI BEZİ 10 CM', 'form'],
  // Başka doz
  ['DENEME TABLET 250 MG', 'DENEME TABLET 500 MG', 'doz'],
  ['DNM 250MG TB 20', TABLET, 'doz'],
  ['ORNEKSIN 80/12,5 MG 28 TB', 'ÖRNEKSİN 160 MG/12,5 MG 28 TABLET', 'doz'],
  ['ORNEKSIN 125 MG/5 ML SUSP', 'ÖRNEKSİN 250 MG/5 ML SÜSPANSİYON', 'doz'],
  ['MODELON KREM %0,05 30 G', 'MODELON %0,1 KREM 30 G', 'doz'],
  ['DENEME D3 1000 IU', 'DENEME D3 5000 IU', 'doz'],
  ['MODELON 5/160 28 FTB', 'MODELON 5 MG/320 MG 28 TABLET', 'doz'],
  // Başka form
  ['DENEME 500 MG KAPSUL', TABLET, 'form'],
  ['MODELON KREM 30 G', 'MODELON JEL 30 G', 'form'],
  ['DENEME SURUP 100 ML', 'DENEME 20 TABLET', 'form'],
  // Başka ambalaj
  ['DENEME 500 MG 30 TB', TABLET, 'ambalaj'],
  ['DENEME 500 TB 30', TABLET, 'ambalaj'],
  ['MODELON INH 100 MCG 120 DOZ', 'MODELON İNHALER 100 MCG 60 DOZ', 'ambalaj'],
  ['MODELON KREM 15 G', 'MODELON KREM 30 G', 'ambalaj'],
  ['ORNEKSIN SURUP 50 ML', 'ÖRNEKSİN ŞURUP 100 ML', 'ambalaj']
];
test('kısaltma ve okuma hatası çelişki sayılmaz', () => {
  for (const [satir, urun] of UYAR) assert.deepEqual(adCeliskisi(satir, urun), [], `${satir} / ${urun}`);
  for (const [satir, urun] of UYAR) assert.deepEqual(adCeliskisi(urun, satir), [], `${urun} / ${satir}`);
});
test('başka ürün, doz, form ve ambalaj çelişkidir', () => {
  for (const [satir, urun, neden] of CELISIR) {
    assert.ok(adCeliskisi(satir, urun).includes(neden), `${satir} / ${urun}: ${adCeliskisi(satir, urun)}`);
    assert.ok(adCeliskisi(urun, satir).includes(neden), `${urun} / ${satir}`);
  }
});

// Ayrı hazırlanmış ikinci tablo: kuralın yazıldığı örneklerden bağımsız yazımlar
const UYAR_2 = [
  ['ZORVEN 500 MG 20 TB (D)', 'ZORVEN 500 MG 20 TABLET'],
  ['KALDOR 850 MG 100 FTB', 'KALDOR 850 MG 100 FİLM KAPLI TABLET'],
  ['MERKİL 1 GR 1 FLK (K)', 'MERKİL 1 G 1 FLAKON'],
  ['TAVLON 100 MG/2 ML 5 AMP', 'TAVLON 100MG/2ML 5 AMPUL'],
  ['RONDEM 120 ML SUR', 'RONDEM 120ML ŞURUP'],
  ['VELKRA 250MG/5ML 100ML SUSP', 'VELKRA 250 MG/5 ML 100 ML SÜSPANSİYON'],
  ['SORMİL %0,5 30 GR POM', 'SORMİL %0.5 30 G POMAD'],
  ['PELTAR %2 20GR KRM', 'PELTAR %2 20 G KREM'],
  ['FANDOR %0,3 5 ML GOZ DML', 'FANDOR %0.3 5 ML GÖZ DAMLASI'],
  ['GULVEN 5O0 MG 30 TB', 'GULVEN 500 MG 30 TABLET'],
  ['K0RTİM 20 MG 14 KAPS', 'KORTİM 20 MG 14 KAPSÜL'],
  ['NELD1R 10 MG 28 F1LM TB', 'NELDİR 10 MG 28 FİLM TABLET'],
  ['TORPAK l00 MG 30 KPS', 'TORPAK 100 MG 30 KAPSÜL'],
  ['5ELKRA 40 MG 28 TB', 'SELKRA 40 MG 28 TABLET'],
  ['DILVEN S00 MG 20 TB', 'DİLVEN 500 MG 20 TABLET'],
  ['SOLGUR 50 MG 30 CIG.TB', 'ŞÖLGÜR 50 MG 30 ÇİĞNEME TABLETİ'],
  ['MELTİVONAT 500/125 MG 14 F', 'MELTİVONAT 500/125 MG 14 FİLM TABLET'],
  ['BOVRAKFORTE PLÜS 20 FİLM K', 'BOVRAKFORTE PLÜS 20 FİLM KAPLI TABLET'],
  ['POLKEN 30 TB 100 MG', 'POLKEN 100 MG 30 TABLET'],
  ['HARVOK 20MG 28FTB', 'HARVOK FİLM TABLET 20 MG 28 ADET'],
  ['ZEMKRA 75 MG 56 KPS (2-8C)', 'ZEMKRA 75 MG 56 KAPSÜL'],
  ['VORNİK 40 MG 1 FLK (SOG.ZIN.)', 'VORNİK 40 MG 1 FLAKON'],
  ['VEDRON 1000 MG 14 FTB', 'VEDRON 1 G 14 FİLM TABLET'],
  ['GORDEN 0,5 GR 16 KPS', 'GORDEN 500 MG 16 KAPSÜL'],
  ['RALTİM 50 MCG 100 TB', 'RALTİM 50 MİKROGRAM 100 TABLET'],
  ['KILMOD500MG10TB', 'KİLMOD 500 MG 10 TABLET'],
  ['TARLOK 10 MG 28 AD.TB', 'TARLOK 10 MG 28 TABLET'],
  ['FİRBEN 500 MG 20\'Lİ TB', 'FİRBEN 500 MG 20 TABLET'],
  ['DONKRA 150 MG 2X10 TB', 'DONKRA 150 MG 20 TABLET'],
  ['NORKEL-D 40/12.5 MG 28 FTB.', 'NORKEL D 40/12,5 MG 28 FİLM TABLET'],
  ['VARKİM 150 MG 30 SR KPS', 'VARKİM 150 MG 30 UZATILMIŞ SALIMLI KAPSÜL'],
  ['KERVOT 2,0 MG/5,0 ML 100 ML SOL', 'KERVOT 2 MG/5 ML 100 ML SOLÜSYON'],
  ['TURVOK IM/IV 1 G 1 FLK', 'TURVOK 1 G 1 ENJEKSİYONLUK FLAKON IV/IM'],
  ['ZERMAL 25O MG/5 ML 100 ML 5UR (A)', 'ZERMAL 250 MG/5 ML 100 ML ŞURUP'],
  ['PELMİR 1 GR 1 FLK+ÇÖZ', 'PELMİR 1000 MG 1 ENJEKSİYONLUK ÇÖZELTİ HAZIRLAMAK İÇİN TOZ VE ÇÖZÜCÜ FLAKON']
];
const CELISIR_2 = [
  ['DOVRAX 500 MG 20 TB', 'DOVRAN 500 MG 20 TABLET'],
  ['SETKOR PLUS 50/12,5 MG 28 FTB', 'SETKOR 50 MG 28 FİLM TABLET'],
  ['BALVEX D 1000 MG 30 TB', 'BALVEX 1000 MG 30 TABLET'],
  ['KROLAN PED 100 ML SUR', 'KROLAN 100 ML ŞURUP'],
  ['NİRTEM 20 MG 28 FTB', 'TULVAR 20 MG 28 FİLM TABLET'],
  ['MORDEL SR 100 MG 30 TB', 'MORDEL 100 MG 30 TABLET'],
  ['FENKRA 0,5 MG 30 TB', 'FENKRA 5 MG 30 TABLET'],
  ['GERVON 50 MCG 50 TB', 'GERVON 50 MG 50 TABLET'],
  ['PİLVAR 1 GR 14 FTB', 'PİLVAR 100 MG 14 FİLM TABLET'],
  ['HORTEK 875/125 MG 14 FTB', 'HORTEK 500/125 MG 14 FİLM TABLET'],
  ['ZALMOR %0,05 30 GR KRM', 'ZALMOR %0,5 30 G KREM'],
  ['KEVRAN 250 MG/5 ML 100 ML SUSP', 'KEVRAN 120 MG/5 ML 100 ML SÜSPANSİYON'],
  ['DORVEL 30 MG 20 TB', 'DORVEL 20 MG 30 TABLET'],
  ['TURMAN %2 30 GR KRM', 'TURMAN %2 30 G POMAD'],
  ['BENVOR 600 MG 20 EFER.TB', 'BENVOR 600 MG 20 TABLET'],
  ['SARLİN 40 MG 28 KPS', 'SARLİN 40 MG 28 TABLET'],
  ['VERLOM %0,3 5 ML KULAK DML', 'VERLOM %0,3 5 ML GÖZ DAMLASI'],
  ['KALZOR 1 G 1 AMP', 'KALZOR 1 G 1 FLAKON'],
  ['TİRDON %1 50 GR JEL', 'TİRDON %1 50 G KREM'],
  ['LERZAK 500 MG 30 TB', 'LERZAK 500 MG 20 TABLET'],
  ['POMVEL 40 MG 2X14 FTB', 'POMVEL 40 MG 14 FİLM TABLET'],
  ['RİZLON 150 ML SUR', 'RİZLON 100 ML ŞURUP'],
  ['ŞENKOT %0,1 15 GR KRM', 'ŞENKOT %0,1 30 G KREM'],
  ['DİMRAT 50 MG/2 ML 5 AMP', 'DİMRAT 50 MG/2 ML 10 AMPUL'],
  ['YORTEN 20 MG 100 TB', 'YORTEN 20 MG 10 TABLET']
];
test('ikinci tablo: sıradan yazımlar geçer, başka ürün bekler', () => {
  for (const [satir, urun] of UYAR_2) assert.deepEqual(adCeliskisi(satir, urun), [], `${satir} / ${urun}`);
  for (const [satir, urun] of CELISIR_2) assert.notDeepEqual(adCeliskisi(satir, urun), [], `${satir} / ${urun}`);
});
test('depo eki düşürebilir ama uydurmaz: ek yalnız kartta varsa sorulmaz, yalnız satırda varsa sorulur', () => {
  for (const [uzun, kisa] of [['MODELON SR 100 MG 30 TB', 'MODELON 100 MG 30 TABLET'], ['MODELON 20MG 30 UZATILMIS SAL.TB', 'MODELON 20 MG 30 FİLM TABLET'], ['MODELON FORT 100 MG', 'MODELON 100 MG TABLET'], ['MODELON 600 MG 20 EFF TB', 'MODELON 600 MG 20 TABLET']]) {
    assert.notDeepEqual(adCeliskisi(uzun, kisa), [], uzun);
    assert.deepEqual(adCeliskisi(kisa, uzun), [], uzun);
  }
  assert.deepEqual(adCeliskisi('MODELON RET 100 MG 30 TB', 'MODELON 100 MG 30 UZATILMIŞ SALIMLI TABLET'), []);
  assert.deepEqual(adCeliskisi('MODELON FORTE 100 MG', 'MODELON PLUS 100 MG'), ['ad']);
});

let s, e, no = 0;
const yol = '/api/faturalar';
test.before(async () => {
  s = await sunucuBaslat();
  e = await girisliIstemci(s.base, 'eczaci');
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('DENEME ECZA DEPOSU', '1234567890'), ('BASKA ECZA DEPOSU', '1234567891')").run();
});
test.after(async () => { await s.kapat(); fs.rmSync(GECICI, { recursive: true, force: true }); });
const ekle = (ad, barkod) => Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 0, 90)').run(ad, barkod).lastInsertRowid);
const stok = (id) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id)?.stok || 0;
// 10 kutu × 50,00 = 500,00; %10 KDV 50,00; toplam 550,00
function belge(ad, barkod, { depo = 'DENEME ECZA DEPOSU', vkn = '1234567890', otomatik = true } = {}) {
  no += 1;
  const jpg = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(300, no), Buffer.from([255, 217])]);
  return { otomatik_stok: otomatik, okuma: 'yerel', sayfalar: ['data:image/jpeg;base64,' + jpg.toString('base64')], ocr_metin: `${depo}
VKN: ${vkn}
Fatura No: ADB20260000000${String(no).padStart(2, '0')}
Fatura Tarihi: ${String(no).padStart(2, '0')}.11.2026
1 ${ad} ${barkod} 10 KUTU 50,00 %0 %10 50,00 500,00 LOT: TEST-1 SKT: 2029-06-30
Ara Toplam: 500,00 TL
Hesaplanan KDV: 50,00 TL
Genel Toplam: 550,00 TL` };
}
const BARKOD = '8691234567890';

test('çelişen fatura bekler; kullanıcı bir kez onaylayınca aynı depo + barkod + ad yeniden sorulmaz', async () => {
  const id = ekle('DENEME SARGI BEZİ 10 CM', BARKOD);
  const ad = 'DENEME TABLET';
  const r = await e.post(yol, belge(ad, BARKOD));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.match(r.data.stok_bekleme_nedeni, /1\. satırdaki ad \(DENEME TABLET\) ile barkodun ürünü \(DENEME SARGI BEZİ 10 CM\) farklı görünüyor\. Doğruysa işaretleyin\./);
  assert.equal(stok(id), 0);
  assert.equal((await e.get(`${yol}/${r.data.id}`)).data.stok_bekleme_kisa, 'ad ve barkod farklı');
  const k = (await e.get(`${yol}/${r.data.id}/kontrol`)).data;
  assert.deepEqual(k.maddeler.filter((m) => m.sorun).map((m) => m.kod), ['ad_barkod']);
  // Toplu onay işaretsiz gönderir: onaylanmaz, hatırlanmaz
  const govde = { onayla: true, otomatik_stok: true, revizyon: r.data.revizyon };
  const toplu = await e.put(`${yol}/${r.data.id}`, { ...govde, kontrol_onay: [] });
  assert.equal(toplu.status, 409);
  assert.deepEqual(toplu.data.eksik, ['ad_barkod']);
  assert.equal(stok(id), 0);
  const onay = await e.put(`${yol}/${r.data.id}`, { ...govde, kontrol_onay: ['ad_barkod'] });
  assert.equal(onay.data.stok_adedi, 10, JSON.stringify(onay.data));
  assert.equal(stok(id), 10);

  const ikinci = await e.post(yol, belge(ad, BARKOD));
  assert.equal(ikinci.data.stok_adedi, 10, JSON.stringify(ikinci.data));
  assert.equal(stok(id), 20);
  // Başka ad ve başka depo yeniden sorulur
  assert.match((await e.post(yol, belge('MODELON KAPSUL', BARKOD))).data.stok_bekleme_nedeni, /farklı görünüyor/);
  assert.match((await e.post(yol, belge(ad, BARKOD, { depo: 'BASKA ECZA DEPOSU', vkn: '1234567891' }))).data.stok_bekleme_nedeni, /farklı görünüyor/);
  assert.equal(stok(id), 20);

  // Hafıza ekranında barkod ve ad ayrı görünür; oradan silinince yeniden sorulur
  const hafiza = (await e.get(`${yol}/eslesme-hafizasi`)).data.kayitlar.filter((h) => h.ilac_id === id);
  assert.deepEqual(hafiza.map((h) => [h.anahtar.tur, h.anahtar.deger, h.ornek_ad]), [['barkod', BARKOD, ad]]);
  assert.equal((await e.del(`${yol}/eslesme-hafizasi/${hafiza[0].id}`)).status, 200);
  assert.match((await e.post(yol, belge(ad, BARKOD))).data.stok_bekleme_nedeni, /farklı görünüyor/);
});

test('Mal Kabul yolu: onayda işaretlenen ad, stok ekrandan alınsa da hatırlanır', async () => {
  const barkod = '8691234567883';
  const id = ekle('MODELON JEL', barkod);
  const r = await e.post(yol, belge('MODELON KREM', barkod, { otomatik: false }));
  assert.equal((await e.put(`${yol}/${r.data.id}`, { onayla: true, revizyon: r.data.revizyon, kontrol_onay: ['ad_barkod'] })).status, 200);
  const onizleme = (await e.get(`${yol}/${r.data.id}/mal-kabul-onizleme`)).data;
  const mk = await e.post('/api/mal-kabul', { fatura_id: r.data.id, kalemler: onizleme.satirlar.map((x) => ({ fatura_kalem_id: x.fatura_kalem_id, ilac_id: x.ilac_id, adet: x.adet, mf: x.mf, alis_fiyati: 55 })) });
  assert.equal(mk.status, 201, JSON.stringify(mk.data));
  assert.equal(stok(id), 10);
  assert.equal((await e.post(yol, belge('MODELON KREM', barkod))).data.stok_adedi, 10);
});

test('sıradan faturada yeni madde çıkmaz', async () => {
  const barkod = '8691234567876';
  ekle('NOVATEST KREM', barkod);
  const r = await e.post(yol, belge('NVT KRM', barkod, { otomatik: false }));
  const k = (await e.get(`${yol}/${r.data.id}/kontrol`)).data;
  assert.ok(!k.maddeler.some((m) => m.kod === 'ad_barkod'));
});
