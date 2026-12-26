// Kurulu programda yanıtsız kalan gündelik sorular: anahtar yokken masaüstü ve telefon yolunda doğru RAKAMI vermeli.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
for (const ad of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY']) delete process.env[ad];
process.env.ECZAM_AI_ANAHTAR_DOSYASI = join(tmpdir(), `eczam-gunluk-bos-${process.pid}`);
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let sunucu;
let c;
before(async () => {
  sunucu = await sunucuBaslat();
  c = await girisliIstemci(sunucu.base, 'admin');
  app.locals.asistanIstemcisi = new Proxy({}, { get() { throw new Error('Sağlayıcı çağrılmamalı'); } });
  const sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  // Rakamlar yalnız bu dosyanın verisinden gelsin.
  db.exec("UPDATE ilac_stok SET stok = 0; UPDATE ilaclar SET kritik_stok = -1; UPDATE ilaclar SET ad = 'Tohum ' || id; DELETE FROM ilac_partileri; UPDATE satislar SET tarih = '2001-01-01 10:00:00'");
  const ilac = (ad, fiyat, stok, kritik, raf) => {
    const id = db.prepare('INSERT INTO ilaclar(ad, satis_fiyati, kritik_stok, raf_konumu) VALUES (?, ?, ?, ?)').run(ad, fiyat, kritik, raf).lastInsertRowid;
    db.prepare('INSERT INTO ilac_stok(ilac_id, sube_id, stok) VALUES (?, ?, ?)').run(id, sube, stok);
    return id;
  };
  const aspirin = ilac('Aspirin Sentetik 100 mg', 37.25, 80, 5, 'A1');
  const parol = ilac('Parol Sentetik 500 mg', 41.5, 3, 5, 'B7');
  db.prepare('INSERT INTO ilac_partileri(ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, ?, ?, ?, 17, 17)').run(aspirin, sube, 'S1', yerelGun(12));
  const satis = (gun, odeme, ilacId, ad, adet, tutar) => {
    const id = db.prepare('INSERT INTO satislar(sube_id, odeme_tipi, toplam_tutar, tarih) VALUES (?, ?, ?, ?)').run(sube, odeme, tutar, `${yerelGun(gun)} 09:00:00`).lastInsertRowid;
    db.prepare('INSERT INTO satis_kalemleri(satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, ?, ?, ?)').run(id, ilacId, ad, adet, tutar / adet, tutar);
  };
  satis(0, 'nakit', aspirin, 'Aspirin Sentetik 100 mg', 2, 74.5);
  satis(0, 'kredi_karti', parol, 'Parol Sentetik 500 mg', 1, 41.5);
  satis(-1, 'nakit', parol, 'Parol Sentetik 500 mg', 5, 207.5);
  const haftaGunu = (new Date(yerelGun() + 'T00:00:00Z').getUTCDay() + 6) % 7;
  // Geçen haftanın pazartesisi; dün geçen haftaya düşerse (bugün pazartesi) yine en çok satan budur.
  satis(-haftaGunu - 7, 'nakit', aspirin, 'Aspirin Sentetik 100 mg', 9, 335.25);
  const firma = (ad) => db.prepare('INSERT INTO tedarikciler(firma_adi) VALUES (?)').run(ad).lastInsertRowid;
  const fatura = (t, no, tutar, vade) => db.prepare(`INSERT INTO tedarikci_hareketleri(tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, vade_tarihi, tarih)
    VALUES (?, ?, 'fatura', ?, ?, ?, ?, ?)`).run(t, sube, tutar, no, yerelGun(-40), yerelGun(vade), `${yerelGun(-40)} 09:00:00`);
  const selcuk = firma('Selçuk Sentetik Deposu');
  fatura(selcuk, 'SNT-1', 1250.5, -3);
  fatura(selcuk, 'SNT-2', 300, 5);
  fatura(firma('Başka Sentetik Depo'), 'SNT-3', 999, 60);
});
after(() => { delete app.locals.asistanIstemcisi; return sunucu.kapat(); });

const metinYap = (d) => JSON.stringify(d);
async function ikiYol(soru, k = c) {
  const mesajlar = [{ rol: 'kullanici', metin: soru }];
  app.locals.apiSinirlayici.sifirla();
  const masa = await k.post('/api/asistan', { pencere: true, mesajlar });
  const tel = await k.post('/api/asistan', { mobilYerel: true, mesajlar });
  for (const r of [masa, tel]) {
    assert.equal(r.status, 200, soru);
    assert.equal(r.data.kaynak, 'yerel', soru);
  }
  return [masa.data, tel.data];
}

// [soru, yanıtta bulunması gerekenler, bulunmaması gerekenler]
const SORULAR = [
  ['bugün ne kadar sattık', [/Satış sayısı: 2/, /Ciro: 116/], [/323/]],
  ['bugun kac satis oldu', [/Satış sayısı: 2/, /Ciro: 116/]],
  ['dun ciro', [/Dün/, /Satış sayısı: 1/, /Ciro: 207,5/], [/Ciro: 116/]],
  ['aspirin kaç tane var', [/80 adet/, /A1/]],
  ['asprin kac tane var', [/Aspirin Sentetik 100 mg/]],
  ['parol fiyati', [/41,50 TL/]],
  ['parol nerde', [/B7/]],
  ['miadı yaklaşan ilaçlar', [/Aspirin Sentetik 100 mg/, /17/, new RegExp(yerelGun(12).split('-').reverse().join('\\.'))], [/Parol/]],
  ['miadi yaklasan ilaclar', [/Aspirin Sentetik 100 mg/, /17/]],
  ['hangi faturaların vadesi geldi', [/SNT-1/, /1\.?250[.,]5/], [/SNT-2/, /SNT-3/]],
  ['vadesi gecmis faturalar', [/SNT-1/], [/SNT-2/, /SNT-3/]],
  ['vadesi yaklasan faturalar', [/SNT-2/, /300/], [/SNT-1/, /SNT-3/]],
  ['odenmemis faturalar', [/SNT-1/, /SNT-2/, /SNT-3/]],
  ['selcuga ne kadar borcum var', [/Selçuk Sentetik Deposu/, /1\.?550[.,]5/], [/Başka Sentetik/, /999/, /2\.?549/]],
  ["Selçuk'a borcum ne kadar", [/1\.?550[.,]5/], [/999/]],
  ['depolara borcum ne kadar', [/2\.?549[.,]5/, /Başka Sentetik Depo/]],
  ['kasada ne var', [/Kasadaki toplam parayı burada göremiyorum/, /nakit 74,50 TL/, /kredi kartı 41,50 TL/]],
  ['eksik ilaclar', [/Parol Sentetik 500 mg/, /3/, /5/], [/Aspirin/]],
  ['gecen hafta en cok ne satildi', [/Geçen hafta/, /Aspirin Sentetik 100 mg/, /9/, /335,25/]],
];
for (const [soru, var_, yok = []] of SORULAR) {
  test(`“${soru}” doğru rakamla yanıtlanır`, async () => {
    for (const d of await ikiYol(soru)) {
      const metin = metinYap(d);
      for (const k of var_) assert.match(metin, k);
      for (const k of yok) assert.doesNotMatch(metin, k);
      // Telefonda süzgeç ve rapor numarası dökümü çıkmaz.
      if (!d.kart) assert.doesNotMatch(d.yanit, /Filtreler:|AAR-/);
    }
  });
}

test('kapsam dışı sorular tek cümleyle söylenir ve en yakın seçenek sunulur', async () => {
  // Telefonda kişi başına 10 dakikada 20 soru sınırı var; ayrı kullanıcı kullanılır.
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  for (const [soru, cumle] of [['kim borclu', /Kişi bilgisi bu bilgisayarda kaldı|Veresiye borcu olan müşteri yok/], ['raf nerde', /Hangi ürün için/]]) {
    for (const d of await ikiYol(soru, eczaci)) assert.match(d.yanit, cumle, soru);
  }
  assert.equal((await ikiYol('kim borclu', eczaci))[0].sayfa, 'veresiye');
  for (const soru of ['?', 'merhaba', 'yardim']) {
    for (const d of await ikiYol(soru, eczaci)) assert.ok(d.secenekler.length >= 2, soru);
  }
  for (const d of await ikiYol('satılmayan ürünler', eczaci)) assert.equal(d.sayfa, 'stok-analizi');
});
