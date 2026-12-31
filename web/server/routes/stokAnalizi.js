// Stok Analizi: cok satan / satmayan / bitecek / yavas giden urunler, SKT riski ve Excel.
const express = require('express');
const { stokAnalizi, DONEMLER } = require('../stokAnalizi');
const { xlsxYaz } = require('../xlsxYaz');
const { yerelGun } = require('../zaman');
const { baseDb, dbContext } = require('../db');
const agirIs = require('../agirIs');
const { sayfaIstendi, sayfaSinirlari, tutarliSayfa, sayfaBilgisi, aramaMetni, diziSayfasi, sirala } = require('../sayfalama');
const { sqlTurkceKucuk } = require('../aramaMetni');

const router = express.Router();
const onbellekler = new WeakMap();
const TTL_MS = 60_000;
const ONBELLEK_KAYIT = 8;
const ONBELLEK_BAYT = 256 * 1024;
const YEREL_ANALIZ_ESIKLERI = {
  ilaclar: 64, ilac_partileri: 512, satislar: 1024, satis_kalemleri: 2048,
  iadeler: 1024, iade_kalemleri: 2048, mal_kabulleri: 1024, mal_kabul_kalemleri: 2048
};
// Önbellek isabeti ve tutulan yaklaşık JSON baytı (bellek bütçesi ölçümü).
const olcum = { isabet: 0, iska: 0, tahliye: 0, gecersiz: 0, bayt: 0, kayit: 0 };

function alanSil(alan, anahtar, sayac) {
  const v = alan.sonuclar.get(anahtar);
  if (!v) return;
  alan.sonuclar.delete(anahtar);
  alan.bayt -= v.bayt;
  olcum.bayt -= v.bayt;
  olcum.kayit--;
  olcum[sayac]++;
}

function analizOzeti(subeId, bugun) {
  const { ozet, esikler } = stokAnalizi(subeId, 30, bugun);
  return { ...ozet, skt_ufuk: esikler.skt_ufuk };
}

function onbellekliOzet({ sube_id, rol }) {
  const baglanti = dbContext.getStore() || baseDb;
  const bugun = yerelGun();
  if (baglanti.isTransaction) return analizOzeti(sube_id, bugun);
  // Kendi baglantimizin yazilari ve diger baglantilarin commit'leri ayri sayilir.
  const degisim = baglanti.prepare('SELECT total_changes() AS n').get().n;
  const disDegisim = baglanti.prepare('PRAGMA data_version').get().data_version;
  let alan = onbellekler.get(baglanti);
  if (!alan || alan.degisim !== degisim || alan.disDegisim !== disDegisim) {
    if (alan) for (const k of [...alan.sonuclar.keys()]) alanSil(alan, k, 'gecersiz');
    alan = { degisim, disDegisim, sonuclar: new Map(), bayt: 0 };
    onbellekler.set(baglanti, alan);
  }
  const anahtar = JSON.stringify([sube_id, rol, bugun]);
  const simdi = performance.now();
  for (const [k, v] of alan.sonuclar) {
    if (v.bitis <= simdi) alanSil(alan, k, 'tahliye');
  }
  const kayit = alan.sonuclar.get(anahtar);
  if (kayit) {
    olcum.isabet++;
    return kayit.sonuc;
  }
  olcum.iska++;
  const sonuc = analizOzeti(sube_id, bugun);
  const bayt = Buffer.byteLength(JSON.stringify(sonuc));
  if (bayt > ONBELLEK_BAYT) return sonuc;
  while (alan.sonuclar.size && (alan.sonuclar.size >= ONBELLEK_KAYIT || alan.bayt + bayt > ONBELLEK_BAYT)) {
    alanSil(alan, alan.sonuclar.keys().next().value, 'tahliye');
  }
  alan.sonuclar.set(anahtar, { sonuc, bitis: simdi + TTL_MS, bayt });
  alan.bayt += bayt;
  olcum.bayt += bayt;
  olcum.kayit++;
  return sonuc;
}

function onbellekOlcumu() {
  const toplam = olcum.isabet + olcum.iska;
  return { ...olcum, isabet_orani: toplam ? olcum.isabet / toplam : 0, bayt_siniri: ONBELLEK_BAYT, kayit_siniri: ONBELLEK_KAYIT };
}

function donem(req) {
  if (req.query.gun !== undefined && typeof req.query.gun !== 'string') return null;
  const g = Number(req.query.gun ?? 30);
  return DONEMLER.includes(g) ? g : null;
}

const ETIKET_ADI = {
  cok_satan: 'Çok satan', satmayan: 'Satmayan', bitecek: 'Bitecek', tukendi: 'Tükendi', yavas: 'Yavaş gidiyor',
  skt_riskli: 'SKT riski', miadi_gecmis: 'Miadı geçmiş', yukselen: 'Satışı artıyor', dusen: 'Satışı düşüyor',
  gecen_yil_yuksek: 'Geçen yıl daha çok'
};

const URUN_SIRALARI = { ad: 1, ad_ters: -1, adet: -1, stok: -1, stok_degeri: -1, ciro: -1, yetecek_gun: 1, satilmayan_gun: -1, skt_risk_deger: -1 };

// Paket 12: sayfa, sekme, arama ve sıralama değişimleri aynı analizi kalıcı işçide yeniden kullanır.
// Anahtar veri neslini (her yazıda değişir), şubeyi, dönemi ve yerel günü içerir; 'now' pencereleri
// kaydığı için sonuç en çok ANALIZ_TTL_MS kullanılır. Nesil yoksa (açık işlem, bellek DB) önbellek yok.
const analizOnbellegi = new Map();
const ANALIZ_TTL_MS = 60_000;
const ANALIZ_EN_COK = 4;

function onbellekliAnaliz(subeId, gun, bugun, nesil) {
  if (!nesil) return stokAnalizi(subeId, gun, bugun);
  const simdi = performance.now();
  for (const [k, v] of analizOnbellegi) {
    if (v.nesil !== nesil || v.bitis <= simdi) analizOnbellegi.delete(k);
  }
  const anahtar = JSON.stringify([subeId, gun, bugun]);
  const kayit = analizOnbellegi.get(anahtar);
  if (kayit) return kayit.analiz;
  const analiz = stokAnalizi(subeId, gun, bugun);
  if (analizOnbellegi.size >= ANALIZ_EN_COK) analizOnbellegi.delete(analizOnbellegi.keys().next().value);
  analizOnbellegi.set(anahtar, { nesil, analiz, bitis: simdi + ANALIZ_TTL_MS });
  return analiz;
}

function liste(baglanti, { subeId, gun, bugun, sorgu, nesil }) {
  const analiz = onbellekliAnaliz(subeId, gun, bugun, nesil);
  const meta = { ozet: analiz.ozet, esikler: analiz.esikler, donemler: DONEMLER, etiket_adlari: ETIKET_ADI };
  if (!sorgu) return Buffer.from(JSON.stringify({ ...analiz, ...meta }));

  const { q, sekme, suzgec, sira } = sorgu;
  const eslesir = (r) => !q || `${r.ad} ${r.barkod || r.parti_no || ''}`.toLocaleLowerCase('tr-TR').includes(q);
  let sonuc;
  let sayfa;
  if (sekme === 'grup') {
    const grup = (rows) => {
      const uyan = rows.filter(eslesir);
      if (sira === 'ad' || sira === 'ad_ters') sirala(uyan, 'ad', sira === 'ad' ? 1 : -1);
      return uyan;
    };
    const kategori = grup(analiz.kategoriler);
    const tedarikci = grup(analiz.tedarikciler);
    sayfa = tutarliSayfa(sorgu, () => [kategori.map((r) => r.ad), tedarikci.map((r) => r.ad)]);
    const kategoriler = diziSayfasi(kategori, sayfa);
    const tedarikciler = diziSayfasi(tedarikci, sayfa);
    sonuc = {
      kategoriler: kategoriler.satirlar, tedarikciler: tedarikciler.satirlar,
      toplam: Math.max(kategoriler.toplam, tedarikciler.toplam),
      grup_toplamlari: { kategoriler: kategoriler.toplam, tedarikciler: tedarikciler.toplam }
    };
  } else if (sekme === 'skt') {
    const barkodEslesenler = q ? new Set(baglanti.prepare(`SELECT id FROM ilaclar WHERE instr(${sqlTurkceKucuk('barkod')}, ?) > 0`)
      .all(q).map((r) => r.id)) : null;
    const uyan = analiz.skt.filter((r) => eslesir(r) || barkodEslesenler?.has(r.ilac_id));
    if (sira === 'ad' || sira === 'ad_ters') sirala(uyan, 'ad', sira === 'ad' ? 1 : -1);
    sayfa = tutarliSayfa(sorgu, () => uyan.map((r) => [r.ilac_id, r.parti_no, r.skt]));
    const { satirlar, toplam } = diziSayfasi(uyan, sayfa);
    sonuc = { skt: satirlar, toplam };
  } else {
    const uyan = analiz.urunler.filter((u) => eslesir(u) &&
      (!suzgec || u.etiketler.includes(suzgec) || (suzgec === 'bitecek' && u.etiketler.includes('tukendi'))));
    if (Object.hasOwn(URUN_SIRALARI, sira) && sira !== 'adet') {
      sirala(uyan, sira === 'ad_ters' ? 'ad' : sira, URUN_SIRALARI[sira]);
    }
    sayfa = tutarliSayfa(sorgu, () => uyan.map((u) => u.id));
    const { satirlar, toplam } = diziSayfasi(uyan, sayfa);
    const siparis_idleri = uyan.filter((u) => u.gunluk > 0).slice(0, 500).map((u) => u.id);
    sonuc = { urunler: satirlar, toplam, siparis_idleri };
  }
  return Buffer.from(JSON.stringify({ ...meta, ...sonuc, ...sayfaBilgisi(sayfa) }));
}

// İstemci bağlantıyı kapatırsa sıradaki iş düşer, çalışan işçi sonlandırılır. Yanıt verilmeyecekse undefined.
async function iptalli(res, calistir) {
  const iptal = new AbortController();
  const kapandi = () => { if (!res.writableEnded) iptal.abort(); };
  res.once('close', kapandi);
  try {
    const sonuc = await calistir(iptal.signal);
    return iptal.signal.aborted ? undefined : sonuc;
  } catch (err) {
    if (iptal.signal.aborted && err.code === 'ABORT_ERR') return undefined;
    throw err;
  } finally {
    res.off('close', kapandi);
  }
}

router.get('/', async (req, res) => {
  const gun = donem(req);
  if (!gun) return res.status(400).json({ error: `Dönem ${DONEMLER.join(', ')} günden biri olmalı` });
  const metin = (alan) => typeof req.query[alan] === 'string' ? req.query[alan] : '';
  const sorgu = sayfaIstendi(req.query) ? {
    ...sayfaSinirlari(req.query), surum: typeof req.query.surum === 'string' ? req.query.surum : undefined,
    q: aramaMetni(req.query), sekme: metin('sekme'), suzgec: metin('suzgec'), sira: metin('sirala')
  } : null;
  const baglanti = dbContext.getStore() || baseDb;
  const veri = {
    subeId: req.user.sube_id, gun, bugun: yerelGun(), sorgu, nesil: agirIs.veriNesli()
  };
  // Katalog küçük olsa da uzun bir satış geçmişi analizi ağırlaştırabilir.
  const kucuk = Object.entries(YEREL_ANALIZ_ESIKLERI).every(([tablo, esik]) =>
    !baglanti.prepare(`SELECT 1 FROM ${tablo} LIMIT 1 OFFSET ?`).get(esik));
  const govde = kucuk ? liste(baglanti, veri)
    : await iptalli(res, (signal) => agirIs.calistir('stokAnalizi', veri, { signal }));
  if (govde) res.type('application/json; charset=utf-8').send(govde);
});

// Ana sayfa satiri: son 30 gunun ozeti (bitecek / tukenen, SKT riski, satmayan)
router.get('/ozet', (req, res) => {
  const o = onbellekliOzet(req.user);
  res.json({ gun: 30, bitecek: o.bitecek, skt_riskli: o.skt_riskli, skt_risk_deger: o.skt_risk_deger,
    skt_ufuk: o.skt_ufuk, satmayan: o.satmayan, satmayan_deger: o.satmayan_deger });
});

// Analizden siparis onerisi: secilen urunler (ids) ya da "bitecek / tukendi" olanlar, hedef gun kadar yetecek miktar.
// Siparisler ekranindaki otomatik oneriyle ayni depo secimi (son 180 gunde en ucuza alinan depo) ve yoldaki siparis dusumu.
const HEDEF_GUNLER = [7, 14, 30, 60];
router.get('/siparis-onerisi', (req, res) => {
  const gun = donem(req);
  if (!gun) return res.status(400).json({ error: `Dönem ${DONEMLER.join(', ')} günden biri olmalı` });
  if (req.query.hedef !== undefined && typeof req.query.hedef !== 'string') return res.status(400).json({ error: 'Hedef gün geçersiz' });
  const hedef = Number(req.query.hedef ?? 30);
  if (!HEDEF_GUNLER.includes(hedef)) return res.status(400).json({ error: `Hedef gün ${HEDEF_GUNLER.join(', ')} olmalı` });
  let ids = null;
  if (req.query.ids !== undefined) {
    if (typeof req.query.ids !== 'string') return res.status(400).json({ error: 'Ürün listesi geçersiz' });
    ids = new Set(req.query.ids.split(',').filter(Boolean).slice(0, 500).map(Number));
    if ([...ids].some((x) => !Number.isSafeInteger(x) || x <= 0)) return res.status(400).json({ error: 'Ürün listesi geçersiz' });
  }
  const v = stokAnalizi(req.user.sube_id, gun, yerelGun());
  const secilen = v.urunler
    .filter((u) => (ids ? ids.has(u.id) : u.etiketler.includes('bitecek') || u.etiketler.includes('tukendi')))
    .filter((u) => u.adet > 0)
    .map((u) => ({
      ilac_id: u.id,
      ad: u.ad,
      stok: u.stok,
      yetecek_gun: u.yetecek_gun,
      gunluk_ortalama: u.gunluk,
      // Hedef gun kadar yetecek miktardan eldeki stok dusulur; zaten yetiyorsa siparis edilmez
      // Yuvarlanmis gunluk hiz yerine net satis adedinden (1,67 x 30 = 50,1 → 51 olmasin)
      onerilen_adet: Math.ceil((u.adet * hedef) / gun - 1e-9) - Math.max(0, u.stok)
    }))
    .filter((u) => u.onerilen_adet > 0);
  const { siparisOnerisi } = require('./siparisler');
  res.json({ gun, hedef, hedefler: HEDEF_GUNLER, urun_sayisi: secilen.length, gruplar: siparisOnerisi(req.user.sube_id, hedef, secilen) });
});

const GRUP_GENISLIK = [30, 8, 12, 12, 12, 14, 10, 14, 10, 14];
const grupSatirlari = (ad, liste, gun) => [
  [ad, 'Ürün', `Satış (${gun} gün)`, 'Ciro', 'Brüt kâr', 'Stok değeri (alış)', 'Satmayan ürün', 'Satmayan stok değeri', 'Bitecek / tükenen', 'SKT riski (TL)'],
  ...liste.map((g) => [g.ad, g.urun, g.adet, g.ciro, g.kar, g.stok_degeri, g.satmayan, g.satmayan_deger, g.bitecek, g.skt_risk_deger])
];

function excel(_baglanti, { subeId, gun, bugun, nesil }) {
  const v = onbellekliAnaliz(subeId, gun, bugun, nesil);
  const urun = [[
    'Ürün', 'Barkod', 'Kategori', 'Durum', 'ABC', 'Stok', 'Stok değeri (alış)', `Son ${gun} gün satış`, `Önceki ${gun} gün`, 'Değişim %', 'Geçen yıl aynı dönem', 'Geçen yıla göre %',
    'Ciro', 'Brüt kâr', 'Günlük satış', 'Kaç gün yeter', 'Son satış', 'En yakın SKT', 'SKT riski (adet)', 'SKT riski (TL)'
  ]];
  for (const u of v.urunler) {
    urun.push([u.ad, u.barkod, u.kategori, u.etiketler.map((e) => ETIKET_ADI[e]).join(', '), u.abc, u.stok, u.stok_degeri, u.adet, u.onceki_adet, u.degisim, u.gecen_yil_adet, u.gecen_yil_degisim,
      u.ciro, u.kar, u.gunluk, u.yetecek_gun, u.son_satis, u.en_yakin_skt, u.skt_risk_adet, u.skt_risk_deger]);
  }
  const skt = [['Ürün', 'Parti', 'SKT', 'Kalan gün', 'Miktar', 'Satış hızıyla satılır', 'Riskli adet', 'Riskli tutar (alış)', 'Öneri'],
    ...v.skt.map((p) => [p.ad, p.parti_no, p.skt, p.kalan_gun, p.miktar, p.satilabilir, p.risk, p.risk_deger, p.oneri])];
  const o = v.ozet;
  const ozet = [['Gösterge', 'Değer'], ['Dönem (gün)', gun], ['Ürün', o.urun], ['Stok değeri (alış)', o.stok_degeri], ['Ciro', o.ciro], ['Brüt kâr', o.kar],
    ...(o.maliyeti_eksik ? [['Maliyeti eksik ürün (kâra katılmadı)', o.maliyeti_eksik]] : []),
    ['Geçen yıl aynı dönem satış (adet)', o.gecen_yil_satilan], ['Geçen yıl daha çok satan ürün', o.gecen_yil_yuksek],
    ['Çok satan', o.cok_satan], ['Satmayan', o.satmayan], ['Satmayan stok değeri', o.satmayan_deger], ['Bitecek / tükenen', o.bitecek],
    ['Yavaş giden', o.yavas], ['SKT riskli ürün', o.skt_riskli], ['SKT riskli tutar', o.skt_risk_deger], ['Miadı geçmiş ürün', o.miadi_gecmis],
    ['İlk 10 ürünün ciro payı (%)', o.ilk10_pay], ['Not', 'Tahminler geçmiş satış hızına dayanır; kesin değildir.']];
  return xlsxYaz([
    { ad: 'Özet', satirlar: ozet, genislikler: [30, 18] },
    { ad: 'Ürünler', satirlar: urun, genislikler: [36, 15, 16, 28, 5, 8, 14, 12, 12, 9, 12, 10, 12, 12, 10, 10, 12, 12, 10, 12] },
    { ad: 'SKT', satirlar: skt, genislikler: [36, 14, 12, 9, 8, 12, 10, 14, 60] },
    { ad: 'Kategoriler', satirlar: grupSatirlari('Kategori', v.kategoriler, gun), genislikler: GRUP_GENISLIK },
    { ad: 'Tedarikçiler', satirlar: grupSatirlari('Tedarikçi (son alım)', v.tedarikciler, gun), genislikler: GRUP_GENISLIK }
  ]);
}

router.get('/excel', async (req, res) => {
  const gun = donem(req);
  if (!gun) return res.status(400).json({ error: `Dönem ${DONEMLER.join(', ')} günden biri olmalı` });
  const bugun = yerelGun();
  const govde = await iptalli(res, (signal) => agirIs.calistir('stokExcel', {
    subeId: req.user.sube_id, gun, bugun, nesil: agirIs.veriNesli()
  }, { signal }));
  if (!govde) return;
  res.set('Content-Disposition', `attachment; filename="stok-analizi-${gun}-gun-${bugun}.xlsx"`);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(govde);
});

module.exports = router;
module.exports.agirIsler = { liste, excel };
module.exports.onbellekOlcumu = onbellekOlcumu;
