// Alis faturasi: onaydan once kontrol listesi (toplam, KDV, mukerrer numara, kataloga baglanmayan urun, fiyat degisimi)
// ve stoga alinmis faturanin artik duzenlenememesi.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-kontrol-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu;
let eczaci;
let kasiyer;
let parol;
let vitamin;
test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  parol = (await eczaci.get('/api/ilaclar')).data.find((i) => i.ad.startsWith('Parol'));
  // Barkodu faturadakiyle tutmayan, ama adi benzeyen bir katalog urunu
  const r = db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('SUPRADYN ENERJİ 30 TABLET', '8690000000011', 200, 300)").run();
  vitamin = Number(r.lastInsertRowid);
});
test.after(() => sunucu.kapat());

async function elleFatura(baslik, kalemler) {
  const r = await eczaci.post('/api/faturalar/elle', {});
  assert.equal(r.status, 201);
  const d = await eczaci.put(`/api/faturalar/${r.data.id}`, { ...baslik, kalemler });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  return r.data.id;
}
const madde = (liste, kod) => liste.maddeler.find((m) => m.kod === kod);

test('mukerrer kontrolu: ayni numarada 51 farkli VKN kaydindan sonra gelen ayni VKN adayini bulur', async () => {
  const satir = [{ urun_adi: 'X', miktar: 1, tutar: 1, kdv_orani: 0, kdv_tutari: 0 }];
  const ekle = db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tedarikci_vkn) VALUES (1, 'elle', 'okundu', 'LIM-51', ?)");
  for (let i = 1; i <= 51; i++) {
    ekle.run(String(1000000000 + i));
  }
  const adayId = await elleFatura(
    { tedarikci_ad: 'Hedef Depo', tedarikci_vkn: '9999999999', fatura_no: 'LIM-51', tarih: '2026-12-02' },
    satir
  );
  const id = await elleFatura(
    { tedarikci_ad: 'Hedef Depo', tedarikci_vkn: '9999999999', fatura_no: 'LIM-51', tarih: '2026-12-08' },
    satir
  );

  const res = await eczaci.get(`/api/faturalar/${id}/kontrol`);
  assert.equal(res.status, 200);
  const mukerrer = madde(res.data, 'mukerrer');
  assert.equal(mukerrer.sorun, true);
  assert.equal(mukerrer.detay.length, 1);
  assert.match(mukerrer.detay[0], new RegExp(`#${adayId}\\b`));
});

test('tedarikçisi bilinmeyen aynı numaralı fatura kesin eşleşme gibi gösterilmez', async () => {
  const ekle = db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no) VALUES (1, 'elle', 'okundu', 'DENEME-TEDARIKCISIZ')");
  const fatura = Number(ekle.run().lastInsertRowid);
  ekle.run();
  const { status, data } = await eczaci.get(`/api/faturalar/${fatura}/kontrol`);
  assert.equal(status, 200);
  const sonuc = madde(data, 'mukerrer');
  assert.equal(sonuc.sorun, false);
  assert.deepEqual(sonuc.detay, []);
  assert.equal(sonuc.bilgi, 'Tedarikçi bilgisi boş; aynı fatura numarası denetlenemedi.');
});

test('mükerrer denetiminde farklı VKN aynı adı paylaşsa da eşleşmez, eksik VKN’de ad kullanılır', async () => {
  const no = 'DPT-KONTROL-AD';
  const ekle = db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tedarikci_ad, tedarikci_vkn) VALUES (1, 'elle', 'okundu', ?, ?, ?)");
  const farkli = Number(ekle.run(no, 'İzmir Depo', '1234567891').lastInsertRowid);
  const adsizVkn = Number(ekle.run(no, '  İZMİR   DEPO  ', null).lastInsertRowid);
  const fatura = Number(ekle.run(no, 'İzmir Depo', '1234567890').lastInsertRowid);
  const { status, data } = await eczaci.get(`/api/faturalar/${fatura}/kontrol`);
  assert.equal(status, 200);
  const uyari = madde(data, 'mukerrer');
  assert.equal(uyari.sorun, true);
  assert.equal(uyari.detay.length, 1);
  assert.match(uyari.detay[0], new RegExp(`#${adsizVkn}\\b`));
  assert.doesNotMatch(uyari.detay[0], new RegExp(`#${farkli}\\b`));
});

test('sorunsuz fatura: butun maddeler temiz, isaretsiz onaylanir ve onaylayan kaydedilir', async () => {
  const id = await elleFatura(
    { tedarikci_ad: 'Temiz Depo', tedarikci_vkn: '1234567890', fatura_no: 'TMZ-1', tarih: '2026-12-08', kdv_haric: 141, kdv: 14.1, toplam: 155.1 },
    // Katalogdaki alis fiyati KDV dahil birim maliyettir (15,50): 14,10 + %10 KDV = 15,51
    [{ urun_adi: 'PAROL 500 MG', barkod: parol.barkod, miktar: 10, birim_fiyat: 14.1, kdv_orani: 10, kdv_tutari: 14.1, tutar: 141 }]
  );
  const k = (await eczaci.get(`/api/faturalar/${id}/kontrol`)).data;
  assert.deepEqual(k.maddeler.map((m) => m.kod), ['toplam', 'kdv', 'mukerrer', 'katalog', 'fiyat']);
  assert.deepEqual(k.maddeler.filter((m) => m.sorun).map((m) => m.kod), [], JSON.stringify(k.maddeler));
  const o = await eczaci.put(`/api/faturalar/${id}`, { onayla: true });
  assert.equal(o.status, 200, JSON.stringify(o.data));
  const f = (await eczaci.get(`/api/faturalar/${id}`)).data;
  assert.equal(f.durum, 'onaylandi');
  assert.ok(f.onay_kontrol && f.onay_kontrol.kullanici, 'onaylayan yazilir');
  assert.deepEqual(f.onay_kontrol.isaretlenen, []);
});

test('onay kontrolü bir kuruş farkı gösterir, mevcut yuvarlama payında onayı engellemez', async () => {
  const id = await elleFatura({ tedarikci_ad: 'Deneme Depo', fatura_no: 'KURUS-ONAY', kdv_haric: 141, kdv: 14.1, toplam: 155.11 }, [
    { urun_adi: 'PAROL 500 MG', barkod: parol.barkod, miktar: 10, birim_fiyat: 14.1, kdv_orani: 10, kdv_tutari: 14.1, tutar: 141 }
  ]);
  const liste = await eczaci.get(`/api/faturalar/${id}/kontrol`);
  assert.equal(liste.status, 200);
  const toplam = madde(liste.data, 'toplam');
  assert.equal(toplam.sorun, false);
  assert.match(toplam.detay.join(' '), /Genel toplam:.*fark -0,01/);
  assert.equal((await eczaci.put(`/api/faturalar/${id}`, { onayla: true })).status, 200);
});

test('sorunlu fatura: her sorun listede cikar; isaretlenmeden onaylanmaz', async () => {
  await elleFatura({ tedarikci_ad: 'Hata Deposu', tedarikci_vkn: '5555555555', fatura_no: 'HD-77', tarih: '2026-12-01', kdv_haric: 10, kdv: 1, toplam: 11 }, [
    { urun_adi: 'ESKI SATIR', miktar: 1, birim_fiyat: 10, kdv_orani: 10, kdv_tutari: 1, tutar: 10 }
  ]);
  // Baska tedarikcide ayni numara mukerrer sayilmaz
  await elleFatura({ tedarikci_ad: 'Başka Depo', tedarikci_vkn: '6666666666', fatura_no: 'HD-77', tarih: '2026-12-01' }, [{ urun_adi: 'X', miktar: 1, tutar: 1, kdv_orani: 0, kdv_tutari: 0 }]);
  const id = await elleFatura(
    { tedarikci_ad: 'Hata Deposu', tedarikci_vkn: '5555555555', fatura_no: 'hd-77', tarih: '2026-12-05', kdv_haric: 500, kdv: 50, toplam: 550 },
    [
      // Parol: katalogda alis 15.5; burada 20 -> fiyat degisimi
      { urun_adi: 'PAROL 500 MG', barkod: parol.barkod, miktar: 10, birim_fiyat: 20, kdv_orani: 10, kdv_tutari: 20, tutar: 200 },
      // KDV %18 artik yok; barkod katalogda yok, ada gore Supradyn onerilmeli
      { urun_adi: 'Supradyn Enerji 30 Tb', barkod: '8699999999999', miktar: 1, birim_fiyat: 100, kdv_orani: 18, kdv_tutari: 18, tutar: 100 }
    ]
  );
  const k = (await eczaci.get(`/api/faturalar/${id}/kontrol`)).data;
  assert.ok(madde(k, 'toplam').sorun, 'satirlar 300, fatura 500');
  assert.match(madde(k, 'toplam').detay.join(' '), /KDV hariç: satırların toplamı 300,00, faturada 500,00/);
  assert.ok(madde(k, 'kdv').sorun);
  assert.match(madde(k, 'kdv').detay.join(' '), /KDV %18 olağan değil/);
  assert.ok(madde(k, 'mukerrer').sorun, 'ayni VKN, buyuk/kucuk harf farkli ayni numara');
  assert.equal(madde(k, 'mukerrer').detay.length, 1, 'baska tedarikcinin faturasi sayilmaz');
  const katalog = madde(k, 'katalog');
  assert.ok(katalog.sorun);
  assert.equal(katalog.satirlar.length, 1);
  assert.equal(katalog.satirlar[0].sira, 2);
  assert.equal(katalog.satirlar[0].oneriler[0].id, vitamin, 'Turkce harfli ada gore katalog onerisi');
  assert.ok(madde(k, 'fiyat').sorun);
  assert.match(madde(k, 'fiyat').detay[0], /alış 15,50 TL → 22,00 TL/);

  // Isaretsiz onay: 409, sorunlu maddeler doner, fatura degismez
  const ret = await eczaci.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: ['toplam', 'kdv'] });
  assert.equal(ret.status, 409);
  assert.deepEqual(ret.data.eksik, ['mukerrer', 'katalog', 'fiyat']);
  assert.ok(Array.isArray(ret.data.maddeler));
  assert.notEqual((await eczaci.get(`/api/faturalar/${id}`)).data.durum, 'onaylandi');
  // Isaretsiz onayda duzenlemeler de kaydedilmez (tek islem)
  const ret2 = await eczaci.put(`/api/faturalar/${id}`, { notlar: 'kaydedilmemeli', onayla: true });
  assert.equal(ret2.status, 409);
  assert.equal((await eczaci.get(`/api/faturalar/${id}`)).data.notlar, null);

  assert.equal((await eczaci.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: 'toplam' })).status, 400);
  assert.equal((await eczaci.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: [{ a: 1 }] })).status, 400);

  const ok = await eczaci.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: ['toplam', 'kdv', 'mukerrer', 'katalog', 'fiyat'] });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const f = (await eczaci.get(`/api/faturalar/${id}`)).data;
  assert.equal(f.durum, 'onaylandi');
  assert.deepEqual(f.onay_kontrol.isaretlenen, ['toplam', 'kdv', 'mukerrer', 'katalog', 'fiyat']);
  // Onayli faturayi onaysiz kaydetmek isaretleri siler
  assert.equal((await eczaci.put(`/api/faturalar/${id}`, { notlar: 'not' })).status, 200);
  assert.equal((await eczaci.get(`/api/faturalar/${id}`)).data.onay_kontrol, null);
});

test('kataloga baglanmayan satir tek tikla baglanir; kaydedince baglanti korunur', async () => {
  const id = await elleFatura({ tedarikci_ad: 'Bağlantı Deposu', fatura_no: 'BG-1', tarih: '2026-12-06', kdv_haric: 100, kdv: 10, toplam: 110 }, [
    { urun_adi: 'Supradyn Enerji', barkod: '8698888888888', miktar: 1, birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 10, tutar: 100 },
    { urun_adi: 'PAROL', barkod: parol.barkod, miktar: 0, tutar: 0, kdv_orani: 10, kdv_tutari: 0 }
  ]);
  const yol = `/api/faturalar/${id}/kalem/1/ilac`;
  assert.equal((await kasiyer.put(yol, { ilac_id: vitamin })).status, 403);
  assert.equal((await eczaci.put(yol, { ilac_id: 'abc' })).status, 400);
  assert.equal((await eczaci.put(yol, { ilac_id: 999999 })).status, 404);
  assert.equal((await eczaci.put(`/api/faturalar/${id}/kalem/9/ilac`, { ilac_id: vitamin })).status, 404);
  assert.equal((await eczaci.put(`/api/faturalar/${id}/kalem/2/ilac`, { ilac_id: vitamin })).status, 409, 'barkodu katalogla eslesen satir baska urune baglanmaz');
  assert.equal((await eczaci.put(yol, { ilac_id: vitamin })).status, 200);
  let f = (await eczaci.get(`/api/faturalar/${id}`)).data;
  assert.equal(f.kalemler[0].ilac_id, vitamin);
  assert.equal(f.kalemler[0].katalog_alis, 200, 'fiyat karsilastirmasi bagli urunle yapilir');
  assert.equal(madde((await eczaci.get(`/api/faturalar/${id}/kontrol`)).data, 'katalog').sorun, false);

  // Ekran kaydederken satirlari ilac_id ile geri gonderir: baglanti kaybolmaz
  const kalemler = f.kalemler.map((k) => ({ urun_adi: k.urun_adi, barkod: k.barkod, miktar: k.miktar, birim_fiyat: k.birim_fiyat, kdv_orani: k.kdv_orani, kdv_tutari: k.kdv_tutari, tutar: k.tutar, ilac_id: k.ilac_id }));
  assert.equal((await eczaci.put(`/api/faturalar/${id}`, { kalemler: [{ urun_adi: '' }, ...kalemler] })).status, 200);
  f = (await eczaci.get(`/api/faturalar/${id}`)).data;
  assert.equal(f.kalemler[0].ilac_id, vitamin, 'adi bos satir atilinca siralar kaymaz');
  // Var olmayan urun numarasi baglanti kurmaz
  kalemler[0].ilac_id = 999999;
  assert.equal((await eczaci.put(`/api/faturalar/${id}`, { kalemler })).status, 200);
  assert.equal((await eczaci.get(`/api/faturalar/${id}`)).data.kalemler[0].ilac_id, null);
});

test('stoga alinmis fatura duzenlenemez, satiri baglanamaz', async () => {
  const id = await elleFatura({ tedarikci_ad: 'Stok Deposu', fatura_no: 'ST-1', tarih: '2026-12-07', kdv_haric: 15.5, kdv: 1.55, toplam: 17.05 }, [
    { urun_adi: 'PAROL', barkod: parol.barkod, miktar: 1, birim_fiyat: 15.5, kdv_orani: 10, kdv_tutari: 1.55, tutar: 15.5 },
    { urun_adi: 'Bilinmeyen', miktar: 1, birim_fiyat: 1, kdv_orani: 10, kdv_tutari: 0.1, tutar: 1 }
  ]);
  const kontrol = (await eczaci.get(`/api/faturalar/${id}/kontrol`)).data;
  const onay = await eczaci.put(`/api/faturalar/${id}`, {
    onayla: true, kontrol_onay: kontrol.maddeler.filter((m) => m.sorun).map((m) => m.kod)
  });
  assert.equal(onay.status, 200, JSON.stringify(onay.data));
  const depo = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Stok Deposu')").run().lastInsertRowid);
  const mk = await eczaci.post('/api/mal-kabul', { tedarikci_id: depo, fatura_no: 'ST-1', fatura_tarihi: '2026-12-07', fatura_id: id, kalemler: [{ ilac_id: parol.id, adet: 1, alis_fiyati: 17.05 }] });
  assert.equal(mk.status, 201, JSON.stringify(mk.data));
  const d = await eczaci.put(`/api/faturalar/${id}`, { kalemler: [{ urun_adi: 'PAROL', barkod: parol.barkod, miktar: 50, tutar: 775 }] });
  assert.equal(d.status, 409);
  assert.match(d.data.error, /stoğa alındı/);
  assert.equal((await eczaci.get(`/api/faturalar/${id}`)).data.kalemler[0].miktar, 1, 'satirlar degismedi');
  assert.equal((await eczaci.put(`/api/faturalar/${id}/kalem/2/ilac`, { ilac_id: vitamin })).status, 409);
});

test('miadi gecmis SKT iceren fatura kontrol listesinde uyari uretir ve isaretlenmeden onaylanmaz', async () => {
  const id = await elleFatura(
    { tedarikci_ad: 'SKT Deposu', tedarikci_vkn: '2223334445', fatura_no: 'SKT-GECMIS-1', tarih: '2026-12-08', kdv_haric: 14.1, kdv: 1.41, toplam: 15.51 },
    [{ urun_adi: 'PAROL', barkod: parol.barkod, miktar: 1, birim_fiyat: 14.1, kdv_orani: 10, kdv_tutari: 1.41, tutar: 14.1, skt: '2020-01-01' }]
  );
  const k = await eczaci.get(`/api/faturalar/${id}/kontrol`);
  assert.equal(k.status, 200);
  const sktMadde = madde(k.data, 'skt');
  assert.ok(sktMadde, 'skt kontrol maddesi eklenmeli');
  assert.equal(sktMadde.sorun, true);
  assert.match(sktMadde.detay[0], /2020-01-01/);

  // skt isaretlenmeden onay 409 doner
  const red = await eczaci.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: [] });
  assert.equal(red.status, 409);
  assert.ok(red.data.eksik.includes('skt'));

  // skt isaretlenince onay gecer
  const sorunluKodlar = k.data.maddeler.filter((m) => m.sorun).map((m) => m.kod);
  const ok = await eczaci.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: sorunluKodlar });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
});

test('eksi toplamlı alış faturası kritik uyarı verir', async () => {
  const kalem = { urun_adi: 'Eksi satır', miktar: 1, birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 10, tutar: 100 };
  const kurallar = async (id) => madde((await eczaci.get(`/api/faturalar/${id}/kontrol`)).data, 'toplam');
  const eksi = await kurallar(await elleFatura({ fatura_no: 'EKSI-1', toplam: -110 }, [kalem]));
  assert.equal(eksi.seviye, 'kritik');
  assert.match(JSON.stringify(eksi), /genel toplamı eksi/);
  const arti = await kurallar(await elleFatura({ fatura_no: 'EKSI-2', toplam: 110 }, [kalem]));
  assert.doesNotMatch(JSON.stringify(arti), /genel toplamı eksi/);
});
