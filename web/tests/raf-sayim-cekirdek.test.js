const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../public/mobil/raf-sayim-cekirdek.js');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

const GS = '\x1d';
const kod = (seri, gtin = '08699504010012', skt = '291231') => `01${gtin}21${seri}${GS}17${skt}${GS}10P1`;
let sayac = 0;
const kimlik = () => `okuma-${String(++sayac).padStart(6, '0')}`;
const taslakYap = (sayimId = 7) => C.yeniTaslak({ sahip: '3:1', sayimId, bolumAdi: 'Raf B2', kimlik: 'bolum-000001' });

test('tekilleştirme: aynı GTIN+seri bir kez sayılır; GS biçimi ve AI sırası fark etmez', () => {
  const t = taslakYap();
  const ekle = (ham, simdi = 1000) => C.okumaEkle(t, ham, { simdi, kimlik, bugun: '2026-12-17' });
  assert.equal(ekle(kod('A1')).durum, 'yeni');
  assert.equal(ekle(kod('A1')).durum, 'zaten');
  assert.equal(ekle(`]d2010869950401001210P1${GS}17291231${GS}21A1`).durum, 'zaten', 'farklı sıra ve sembol ön eki');
  assert.equal(ekle('(01)08699504010012(21)A1(17)291231(10)P1').durum, 'zaten');
  assert.equal(ekle(kod('A1', '08699504010029')).durum, 'yeni', 'aynı seri başka GTIN');
  assert.equal(ekle(kod('A2', '08699504010012', '200101')).okuma.skt_durumu, 'gecmis');
  assert.equal(ekle('0108699504010012XYZ').durum, 'bozuk');
  assert.equal(ekle('https://ornek.test/qr').durum, 'tanimsiz');
  assert.equal(ekle('  ').durum, 'bos');
  assert.equal(t.okumalar.length, 3);
  assert.deepEqual(C.ozet(t), { kutu: 3, seri_yok: 0, bekleyen: 3, katalogda_yok: 0, skt_gecmis: 1, skt_yakin: 0, baska_cihazda: 0 });
});

test('seri numarasız barkod: kamerada dururken tekrar sayılmaz, çıkıp geri gelince ya da elle girilince sayılır', () => {
  const t = taslakYap();
  const ekle = (simdi, elle = false) => C.okumaEkle(t, '8699504010029', { simdi, kimlik, elle }).durum;
  assert.equal(ekle(0), 'yeni');
  assert.equal(ekle(500), 'bekle');
  assert.equal(ekle(1900), 'bekle', 'her görülüş süreyi uzatır');
  assert.equal(ekle(3901), 'yeni', 'kameradan çıkıp geri geldi');
  assert.equal(ekle(3950, true), 'yeni', 'elle giriş beklemeye takılmaz');
  assert.equal(C.ozet(t).seri_yok, 3);
  assert.ok(t.okumalar.every((o) => o.seri_yok && o.gtin === '8699504010029'));
});

// Sunucunun tekilleştirme kuralını taklit eden sahte uç: (GTIN, seri) ve okuma kimliği
function sahteSunucu() {
  const seriler = new Map();
  const okumalar = new Set();
  const sayilan = { n: 0 };
  return {
    sayilan,
    async gonder(govde) {
      const sonuclar = govde.okumalar.map((o) => {
        const seri = require('../public/mobil/gs1.js').karekodCoz(o.ham)?.seri_no;
        if (seri) {
          if (seriler.has(seri)) return { id: o.id, durum: 'zaten', ayni_okuma: seriler.get(seri) === o.id, ilac_adi: 'Deneme Urun 1' };
          seriler.set(seri, o.id);
        } else {
          if (okumalar.has(o.id)) return { id: o.id, durum: 'zaten', ayni_okuma: true, ilac_adi: 'Deneme Urun 1' };
          okumalar.add(o.id);
        }
        sayilan.n++;
        return { id: o.id, durum: 'eklendi', ilac_adi: 'Deneme Urun 1' };
      });
      return { bolum: { id: 1, durum: govde.bolum.durum }, sonuclar };
    }
  };
}

test('çevrimdışı taslak: ağ yokken okumalar telefonda kalır, bağlantı gelince bir kez gönderilir', async () => {
  const depo = C.bellekDepo();
  const t = taslakYap();
  for (const s of ['K1', 'K2', 'K3']) C.okumaEkle(t, kod(s), { kimlik });
  C.okumaEkle(t, '8699504010029', { kimlik });
  await depo.yaz(t);
  const cevrimdisi = Object.assign(new Error('Sunucuya ulaşılamıyor'), { cevrimdisi: true });
  await assert.rejects(C.esitle(t, { gonder: async () => { throw cevrimdisi; }, kaydet: depo.yaz }), /ulaşılamıyor/);
  // Uygulama kapanıp açıldı: taslak depodan okunur
  const geri = await depo.oku(t.anahtar);
  assert.equal(C.ozet(geri).bekleyen, 4);
  const sunucu = sahteSunucu();
  let istek = 0;
  // İlk istek sunucuda işlendi ama yanıt yolda kayboldu
  const kayipli = async (govde) => {
    istek++;
    const yanit = await sunucu.gonder(govde);
    if (istek === 1) throw Object.assign(new Error('Sunucuya ulaşılamıyor'), { cevrimdisi: true });
    return yanit;
  };
  await assert.rejects(C.esitle(geri, { gonder: kayipli, kaydet: depo.yaz }));
  assert.equal(C.ozet(geri).bekleyen, 4, 'yanıt gelmediği için hâlâ bekliyor');
  assert.equal(await C.esitle(geri, { gonder: kayipli, kaydet: depo.yaz }), 4);
  assert.equal(sunucu.sayilan.n, 4, 'yeniden gönderim sayacı artırmadı');
  assert.equal(C.ozet(geri).bekleyen, 0);
  assert.equal(C.ozet(geri).kutu, 4, 'ayni_okuma yanıtı bizim okumamız sayılır');
  assert.equal(geri.okumalar[0].sonuc.ilac_adi, 'Deneme Urun 1');
  // Gönderilen bir daha gönderilmez; yalnız bölüm durumu değişince boş paket gider
  assert.equal(await C.esitle(geri, { gonder: kayipli, kaydet: depo.yaz }), 0);
  assert.equal(istek, 2);
  geri.bolum.durum = 'bitti';
  await C.esitle(geri, { gonder: kayipli, kaydet: depo.yaz });
  assert.equal(istek, 3);
  assert.equal((await depo.oku(t.anahtar)).bolum.gonderilen_durum, 'bitti');
});

test('başka telefonda sayılmış kutu yerel sayaçtan düşer; kapanmış sayım taslağı kilitler', async () => {
  const t = taslakYap();
  C.okumaEkle(t, kod('Z1'), { kimlik });
  await C.esitle(t, { gonder: async (g) => ({ sonuclar: g.okumalar.map((o) => ({ id: o.id, durum: 'zaten', ayni_okuma: false })) }), kaydet: async () => {} });
  assert.deepEqual([C.ozet(t).kutu, C.ozet(t).baska_cihazda], [0, 1]);
  C.okumaEkle(t, kod('Z2'), { kimlik });
  const kapali = Object.assign(new Error('Sayım kapanmış'), { durum: 409, kod: 'SAYIM_KAPALI' });
  await assert.rejects(C.esitle(t, { gonder: async () => { throw kapali; }, kaydet: async () => {} }));
  assert.equal(t.kapali, true);
  assert.equal(await C.esitle(t, { gonder: async () => assert.fail('gönderilmemeli'), kaydet: async () => {} }), 0);
});

test('localStorage deposu: dolu depolama hatası saklanmış gibi gösterilmez', async () => {
  // localStorage gibi: kayıtlar nesnenin kendi alanları, yöntemler sayılmaz
  const ls = {};
  Object.defineProperties(ls, {
    getItem: { value: (k) => (Object.hasOwn(ls, k) ? ls[k] : null) },
    setItem: { value: (k, v) => { ls[k] = String(v); } },
    removeItem: { value: (k) => { delete ls[k]; } }
  });
  ls['eczanem:dil'] = 'tr';
  const depo = C.yerelDepo(ls);
  const t = taslakYap();
  C.okumaEkle(t, kod('L1'), { kimlik });
  await depo.yaz(t);
  assert.equal((await depo.hepsi()).length, 1);
  assert.equal((await depo.oku(t.anahtar)).okumalar[0].seri_no, 'L1');
  const dolu = C.yerelDepo({ setItem() { throw new Error('QuotaExceededError'); } });
  await assert.rejects(dolu.yaz(t), /Quota/);
  await depo.temizle();
  assert.equal((await depo.hepsi()).length, 0);
  assert.equal(ls['eczanem:dil'], 'tr', 'başka kayıtlara dokunulmaz');
});

test('gerçek sunucuyla: taslak paketler hâlinde gider, kayıp yanıttan sonra yeniden gönderim stoğu iki kez saymaz', async () => {
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;
    const t = C.yeniTaslak({ sahip: '2:1', sayimId: sayim.id, bolumAdi: 'Raf C1' });
    for (let i = 0; i < 5; i++) C.okumaEkle(t, kod('G' + i));
    let kayip = true;
    const gonder = async (govde) => {
      const r = await eczaci.post(`/api/raf-sayim/${sayim.id}/okumalar`, govde);
      if (r.status !== 200) throw Object.assign(new Error(r.data.error), { durum: r.status, kod: r.data.kod });
      if (kayip) { kayip = false; throw Object.assign(new Error('Sunucuya ulaşılamıyor'), { cevrimdisi: true }); }
      return r.data;
    };
    await assert.rejects(C.esitle(t, { gonder, kaydet: async () => {}, paket: 2 }));
    assert.equal(await C.esitle(t, { gonder, kaydet: async () => {}, paket: 2 }), 5);
    const sonuc = (await eczaci.get(`/api/raf-sayim/${sayim.id}/sonuc`)).data;
    assert.equal(sonuc.satirlar.find((x) => x.id === 1).sayilan, 5);
    assert.equal(sonuc.bolumler[0].okunan, 5);
    assert.equal(C.ozet(t).kutu, 5);
    await eczaci.post(`/api/sayimlar/${sayim.id}/iptal`, {});
  } finally {
    await s.kapat();
  }
});
