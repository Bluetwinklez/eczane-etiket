// Dövizli fatura kendi parasıyla yazılır; ödenmemiş listesinin toplamı kalan borçların toplamıdır (para birimleri ayrı).
process.env.ECZANEM_DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../server/db');
const OSS = require('../server/odemeSekliServis');
const { tutarsizAlanlar } = require('../server/faturaOku');
const { arsivAra } = require('../server/faturaArsiv');
const { listeSatiri } = require('../public/mobil/fatura-islemleri');

const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
const fatura = (no, toplam, para, hareket = null) => ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, para_birimi, toplam, tedarikci_hareket_id)
  VALUES (1, 'elle', 'okundu', 'Kalan Deposu', ?, '2026-12-10', ?, ?, ?)`, no, para, toplam, hareket);

test('kalan: 622,00 faturaya 200,00 ödenince 422,00; döviz ve borca işlenmemiş belge ayrı toplanır', () => {
  const ted = ekle("INSERT INTO tedarikciler (firma_adi) VALUES ('Kalan Deposu')");
  const borc = ekle("INSERT INTO tedarikci_hareketleri (sube_id, tedarikci_id, tip, tutar, belge_no, belge_tarihi) VALUES (1, ?, 'fatura', 622, 'KLN-1', '2026-12-10')", ted);
  ekle(`INSERT INTO tedarikci_hareketleri (sube_id, tedarikci_id, tip, tutar, tahsis_verisi) VALUES (1, ?, 'odeme', 200, ?)`, ted,
    JSON.stringify([{ fatura_hareket_id: borc, tutar_kurus: 20000 }]));
  const islenen = fatura('KLN-1', 622, 'TRY', borc);
  const bekleyen = fatura('KLN-2', 300, 'TRY');
  const avro = fatura('KLN-3', 622, 'EUR');

  const m = OSS.odemeDurumuKalanlari(1, 'odenmemis_vadeli');
  assert.deepEqual([islenen, bekleyen, avro].map((id) => [m.get(id).kalan_kurus, m.get(id).para_birimi, m.get(id).borca_islendi]),
    [[42200n, 'TRY', true], [30000n, 'TRY', false], [62200n, 'EUR', false]]);
  const o = OSS.kalanOzeti(m, [islenen, bekleyen, avro]);
  const kisa = (l) => l.map((t) => [t.para_birimi, t.tutar]);
  // TL: 422 + 300 = 722; avro 622 ayrı kalır (1344 değil)
  assert.deepEqual(kisa(o.toplamlar), [['TRY', 722], ['EUR', 622]]);
  assert.deepEqual(kisa(o.islenen), [['TRY', 422]]);
  assert.deepEqual(kisa(o.islenmeyen), [['TRY', 300], ['EUR', 622]]);
});

test('arşiv grubunda para birimleri toplanmaz', () => {
  const r = arsivAra({ subeId: 1, user: { id: 1, rol: 'admin', sube_id: 1 }, query: { gorunum: 'tedarikci', tedarikci: 'Kalan Deposu' } });
  const g = r.gruplar.find((x) => x.etiket === 'Kalan Deposu');
  // TL: 622 + 300 = 922; avro 622
  assert.equal(g.toplam, 922);
  assert.deepEqual(g.toplamlar, [{ para_birimi: 'TRY', toplam: 922 }, { para_birimi: 'EUR', toplam: 622 }]);
});

test('dövizli belgenin uyarısı ve telefon satırı TL yazmaz', () => {
  const [u] = tutarsizAlanlar({ baslik: { para_birimi: 'EUR', kdv_haric: 100, kdv: 10, toplam: 120 } });
  assert.match(u.mesaj, /110,00 EUR.*120,00 EUR/);
  assert.doesNotMatch(u.mesaj, /TL/);
  const [tl] = tutarsizAlanlar({ baslik: { para_birimi: 'TRY', kdv_haric: 100, kdv: 10, toplam: 120 } });
  assert.match(tl.mesaj, /110,00 TL.*120,00 TL/);
  const html = listeSatiri({ id: 1, durum: 'okundu', toplam: 622, para_birimi: 'EUR', kalem_sayisi: 2 }, {
    esc: String, tl: (n) => `${n} TL`, para: (n, kod) => `${n} ${kod}`, tarih: String, sayfaUrl: () => '', odemeRozeti: () => ''
  });
  assert.match(html, /622 EUR/);
  assert.doesNotMatch(html, /622 TL/);
});

test('panel: onay bekleyen 622,00 TL ile 622,00 EUR toplanmaz', () => {
  const { kartlariKur } = require('../public/js/views/faturaPanel');
  const panel = kartlariKur({ ayOzet: { onay_bekleyen: 2, kesinlesmis_alis: { para_birimleri: [], onaysiz: [{ toplam: 622, para_birimi: 'TRY' }, { toplam: 622, para_birimi: 'EUR' }] } }, bugun: '2026-12-31', admin: false });
  const yazi = JSON.stringify(panel).replace(/ /g, ' ');
  assert.doesNotMatch(yazi, /1\.244/);
  assert.match(yazi, /622,00.*\+.*622,00.* net alışa dahil değil/);
});
