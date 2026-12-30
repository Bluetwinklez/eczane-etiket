// Para–stok mutabakatı testlerinin ortak ortamı: faturayı üreten, gerçek HTTP yollarından geçiren ve her adımdan sonra
// aynı değişmezleri denetleyen tek yer. Beklenen tutarlar burada ürün kodundan bağımsız, kuruş tamsayısıyla hesaplanır.
//
// Değişmezler (denetle ve adim):
//  1. Fatura toplamı (KDV dahil) = o belge numarasıyla yazılmış, terslenmemiş borç; tek kayıt (parçalı teslimde teslim başına bir).
//     İade ve borç azaltan fiyat farkı eksi sayılır; ödemeler sayılmaz.
//  2. Miktar + mal fazlası = stok artışı = parti toplamı, şube şube.
//  3. Birim maliyet = satırın KDV dahil neti / (ücretli + bedelsiz kutu). KDV hariç aktarmada KDV'siz net kullanılır.
//  4. Adımın beklenen etkisi dışında hiçbir stok, parti, cari bakiye ya da alış fiyatı değişmez (adim bütün veritabanını karşılaştırır).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-mutabakat-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');

const { randomBytes, randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');

const KONTROL = ['toplam', 'kdv', 'mukerrer', 'benzer_fatura', 'katalog', 'fiyat', 'skt', 'mf', 'sablon', 'kampanya'];
const SEKIZ = 100_000_000n;
const YUZ = 100n * SEKIZ;
const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);

// ---- Bağımsız hesap
function sekizle(v) {
  const [tam, kesir = ''] = String(v ?? 0).split('.');
  assert.match(tam + kesir, /^\d+$/, `hesaplanamayan sayı: ${v}`);
  assert.ok(kesir.length <= 8, `en çok sekiz ondalık: ${v}`);
  return BigInt(tam + kesir.padEnd(8, '0'));
}
const bol = (a, b) => (2n * a + b) / (2n * b);
const kurus = (v) => { const n = Math.round(Number(v) * 100); assert.ok(Math.abs(Number(v) * 100 - n) < 1e-4, `kuruştan küçük tutar: ${v}`); return n; };
const tl = (k) => Number(k) / 100;

// s: { u, miktar, mf, fiyat, iskonto, kdv, tutar? } — tutar belgede ayrıca yazıyorsa (3 kutu 10,00) o esas alınır
function satirHesabi(s) {
  const net = s.tutar === undefined ? bol(BigInt(s.miktar) * sekizle(s.fiyat) * (YUZ - sekizle(s.iskonto)), YUZ * 1_000_000n) : sekizle(s.tutar) / 1_000_000n;
  const kdv = bol(net * sekizle(s.kdv), YUZ);
  return { net, kdv, dahil: net + kdv };
}
// Teslim edilen parça: birim alış sekiz ondalık, tutarı kuruş, birim maliyet bedelsiz kutuya da bölünür
function parcaMaliyeti(s, adet, mf, kdvHaric = false) {
  if (!adet && !mf) return { tutar: 0n, birim: 0 };
  const h = satirHesabi(s);
  const tutar = adet ? bol(bol((kdvHaric ? h.net : h.dahil) * 1_000_000n, BigInt(s.miktar)) * BigInt(adet), 1_000_000n) : 0n;
  return { tutar, birim: Number(bol(tutar, BigInt(adet + mf))) };
}

let sira = 0;
function belge(ted, satirlar, ek = {}) {
  sira += 1;
  const h = satirlar.map(satirHesabi);
  const t = (a) => h.reduce((x, s) => x + s[a], 0n);
  return { no: `MTB2026${String(sira).padStart(9, '0')}`, ted, tarih: '2026-12-01', ettn: randomUUID(), satirlar, net: t('net'), kdv: t('kdv'), toplam: t('dahil'), ...ek };
}

// ---- Veritabanının mutabakata giren bütün hâli
const TERSSIZ = `h.ters_hareket_id IS NULL AND h.ters_odeme_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri r WHERE r.ters_hareket_id = h.id OR r.ters_odeme_id = h.id)`;
function anlik() {
  const harita = (sql, anahtar) => {
    const m = {};
    for (const r of db.prepare(sql).all()) if (r.n) m[anahtar(r)] = r.n;
    return m;
  };
  return {
    stok: harita('SELECT ilac_id, sube_id, stok AS n FROM ilac_stok', (r) => `${r.ilac_id}/${r.sube_id}`),
    parti: harita('SELECT ilac_id, sube_id, parti_no, skt, SUM(miktar) AS n FROM ilac_partileri GROUP BY 1, 2, 3, 4', (r) => `${r.ilac_id}/${r.sube_id}/${r.parti_no ?? '-'}/${r.skt ?? '-'}`),
    cari: harita("SELECT tedarikci_id, sube_id, SUM(CASE WHEN tip = 'fatura' THEN 1 ELSE -1 END * CAST(ROUND(tutar * 100) AS INTEGER)) AS n FROM tedarikci_hareketleri GROUP BY 1, 2", (r) => `${r.tedarikci_id}/${r.sube_id}`),
    alis: harita('SELECT id, CAST(ROUND(alis_fiyati * 100) AS INTEGER) AS n FROM ilaclar', (r) => r.id)
  };
}
const ALANLAR = ['stok', 'parti', 'cari', 'alis'];
function fark(once, sonra) {
  const f = {};
  for (const a of ALANLAR) {
    f[a] = {};
    for (const k of new Set([...Object.keys(once[a]), ...Object.keys(sonra[a])])) {
      const [x, y] = [once[a][k] || 0, sonra[a][k] || 0];
      // Stok, parti ve cari için değişim; alış fiyatı için yeni değer
      if (x !== y) f[a][k] = a === 'alis' ? y : y - x;
    }
  }
  return f;
}
const HIC = { stok: {}, parti: {}, cari: {}, alis: {} };

// Faturanın (ya da verilen teslimin) beklenen etkisi. teslim: [[adet, mf], ...] satır sırasıyla; borc: kuruş
function etki(b, { sube = 1, teslim = b.satirlar.map((s) => [s.miktar, s.mf || 0]), borc = Number(b.toplam), alis = false, kdvHaric = false, once = null, onceki = [] } = {}) {
  const e = { stok: {}, parti: {}, cari: borc ? { [`${b.ted}/${sube}`]: borc } : {}, alis: {} };
  const topla = (m, k, n) => { if (n) m[k] = (m[k] || 0) + n; };
  const maliyet = new Map();
  b.satirlar.forEach((s, i) => {
    const [adet, mf] = teslim[i];
    topla(e.stok, `${s.u}/${sube}`, adet + mf);
    topla(e.parti, `${s.u}/${sube}/${s.parti ?? '-'}/${s.skt ?? '-'}`, adet + mf);
    // Alış fiyatı, faturanın o ana kadar gelen bütün parçalarının ortalamasıdır
    const m = maliyet.get(s.u) || { tutar: 0n, kutu: 0 };
    for (const [a, f] of [...onceki.map((t) => t[i]), [adet, mf]]) {
      m.tutar += parcaMaliyeti(s, a, f, kdvHaric).tutar;
      m.kutu += a + f;
    }
    maliyet.set(s.u, m);
  });
  if (alis) {
    for (const [u, m] of maliyet) {
      const yeni = m.kutu ? Number(bol(m.tutar, BigInt(m.kutu))) : 0;
      if (yeni > 0 && yeni !== ((once || anlik()).alis[u] || 0)) e.alis[u] = yeni;
    }
  }
  return e;
}

// ---- Tek denetçi. beklenen: { durum: 'yok' | 'stokta' | 'parcali' | 'cari', borcSayisi, borc, kdvHaric }
const kayitlar = new Map(); // fatura id -> { b, durum, ... }
function denetle(ad, yalniz) {
  const bos = (sql, neden, ...p) => assert.deepEqual(db.prepare(sql).all(...p).map((r) => ({ ...r })), [], `${ad}: ${neden}`);
  bos(`SELECT ilac_id, sube_id, SUM(s) AS stok, SUM(p) AS parti FROM (
    SELECT ilac_id, sube_id, stok AS s, 0 AS p FROM ilac_stok UNION ALL SELECT ilac_id, sube_id, 0, miktar FROM ilac_partileri)
    GROUP BY 1, 2 HAVING SUM(s) <> SUM(p)`, 'stok parti toplamına eşit değil');
  bos('SELECT * FROM ilac_partileri WHERE miktar < 0', 'eksi parti');
  bos('SELECT * FROM ilac_stok WHERE stok < 0', 'eksi stok');
  bos(`SELECT mk.id, mk.fatura_no FROM mal_kabulleri mk JOIN faturalar f ON f.id = mk.fatura_id
    WHERE mk.geri_alma_tarihi IS NULL AND f.toplam > 0 AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri h
      LEFT JOIN mal_kabulleri d ON d.id = h.mal_kabul_id WHERE (h.id = f.tedarikci_hareket_id OR d.fatura_id = f.id) AND h.tip = 'fatura' AND ${TERSSIZ})`,
  'faturanın malı stokta ama borcu yazılmamış');
  for (const [id, k] of kayitlar) {
    if (yalniz && !yalniz.includes(id)) continue;
    const yer = `${ad}: ${k.b.no}`;
    const f = db.prepare('SELECT * FROM faturalar WHERE id = ?').get(id);
    const borclar = db.prepare(`SELECT CASE WHEN h.tip = 'odeme' THEN -h.tutar ELSE h.tutar END AS tutar, h.tedarikci_id, h.sube_id
      FROM tedarikci_hareketleri h WHERE h.belge_no = ? AND (h.tip = 'fatura' OR h.odeme_sekli = 'iade') AND ${TERSSIZ}`).all(k.b.no);
    const toplam = borclar.reduce((t, h) => t + kurus(h.tutar), 0);
    const teslim = db.prepare(`SELECT k.*, fk.sira FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
      LEFT JOIN fatura_kalemleri fk ON fk.id = k.fatura_kalem_id WHERE mk.fatura_id = ? AND mk.geri_alma_tarihi IS NULL ORDER BY k.id`).all(id);
    if (k.durum === 'yok') {
      assert.deepEqual([toplam, borclar.length, teslim.length, f?.mal_kabul_id ?? null], [0, 0, 0, null], `${yer} stokta ve caride iz bırakmamalı`);
      continue;
    }
    assert.equal(toplam, k.borc ?? Number(k.b.toplam), `${yer} fatura toplamı ile tedarikçi borcu`);
    assert.equal(borclar.length, k.borcSayisi ?? 1, `${yer} borç kayıt sayısı`);
    assert.ok(borclar.every((h) => h.tedarikci_id === k.b.ted && h.sube_id === (k.sube ?? 1)), `${yer} borcun tedarikçisi ve şubesi`);
    if (k.durum === 'cari') { assert.equal(teslim.length, 0, `${yer} stoğa girmemeli`); continue; }
    assert.equal(f.mal_kabul_id !== null, k.durum === 'stokta', `${yer} stok bağlantısı`);
    k.b.satirlar.forEach((s, i) => {
      const bunun = teslim.filter((t) => t.sira === i + 1);
      const [adet, mf] = k.teslim?.[i] ?? [s.miktar, s.mf || 0];
      assert.deepEqual([bunun.reduce((t, x) => t + x.adet, 0), bunun.reduce((t, x) => t + x.mf, 0)], [adet, mf], `${yer} ${i + 1}. satır kutu sayısı`);
      for (const t of bunun) {
        assert.equal(t.ilac_id, s.u, `${yer} ${i + 1}. satırın ürünü`);
        const beklenen = k.baglandi ? Number(bol(satirHesabi(s).dahil, BigInt(s.miktar + (s.mf || 0)))) : parcaMaliyeti(s, t.adet, t.mf, k.kdvHaric).birim;
        assert.equal(kurus(t.birim_maliyet), beklenen, `${yer} ${i + 1}. satır birim maliyeti (kuruş)`);
      }
    });
  }
}

// Parçalı teslimin borç payı: teslim edilen ücretli kutuların KDV dahil değeri oranında, birikimli; son parça başlık toplamını tamamlar
function borcPayi(b, teslim) {
  if (b.satirlar.every((s, i) => teslim[i][0] >= s.miktar)) return Number(b.toplam);
  const pay = b.satirlar.reduce((t, s, i) => t + bol(satirHesabi(s).dahil * BigInt(teslim[i][0]), BigInt(s.miktar)), 0n);
  return Number(bol(b.toplam * pay, b.satirlar.reduce((t, s) => t + satirHesabi(s).dahil, 0n)));
}

// Bir adımı çalıştırır; bütün stok, parti, cari ve alış fiyatları tam beklenen kadar değişmiş olmalıdır.
async function adim(ad, is, beklenen = HIC, yalniz) {
  const once = anlik();
  const sonuc = await is();
  assert.deepEqual(fark(once, anlik()), { ...HIC, ...(typeof beklenen === 'function' ? beklenen(once) : beklenen) }, `${ad}: beklenmeyen değişim`);
  denetle(ad, yalniz);
  return sonuc;
}
const kaydet = (id, b, durum, ek = {}) => kayitlar.set(id, { b, durum, ...ek });
const tamam = (r, kod = 200) => { assert.equal(r.status, kod, JSON.stringify(r.data)); return r.data; };

// ---- Kurulum
const ortam = { s: null, a: null };
async function kur() {
  ortam.s = await sunucuBaslat();
  ortam.a = await girisliIstemci(ortam.s.base, 'eczaci');
  return ortam;
}
async function kapat() {
  await ortam.s.kapat();
  fs.rmSync(GECICI, { recursive: true, force: true });
}
let urunNo = 0;
function barkodUret(n) {
  const govde = `869${String(700000000 + n)}`;
  const t = [...govde].reduce((x, r, i) => x + Number(r) * (i % 2 ? 3 : 1), 0);
  return govde + ((10 - (t % 10)) % 10);
}
const barkodlar = new Map();
const urunAdlari = new Map();
function urun(alis = 0) {
  urunNo += 1;
  const [ad, barkod] = [`MUTABAKAT KREM ${String.fromCharCode(65 + (urunNo % 26))}${urunNo}`, barkodUret(urunNo)];
  const id = ekle('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, 900)', ad, barkod, alis);
  barkodlar.set(id, barkod);
  urunAdlari.set(id, ad);
  return id;
}
let tedNo = 0;
function tedarikci(vknli = true) {
  tedNo += 1;
  const [ad, vkn] = [`MUTABAKAT ${tedNo} ECZA DEPOSU`, String(6100000000 + tedNo)];
  return { id: ekle('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)', ad, vknli ? vkn : null), ad, vkn };
}
const kart = (id) => db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(id);
const baslik = (b) => b.baslik || { ad: kart(b.ted).firma_adi, vkn: kart(b.ted).vergi_no };

// ---- Gerçek yollar
const oku = async (id) => tamam(await ortam.a.get(`/api/faturalar/${id}`));
const rev = async (id) => (await oku(id)).revizyon;
const govde = (b) => ({
  tedarikci_ad: baslik(b).ad, tedarikci_vkn: baslik(b).vkn, fatura_no: b.no, tarih: b.tarih, belge_turu: b.tur || 'alis', para_birimi: b.para || 'TRY',
  kdv_haric: tl(b.net), kdv: tl(b.kdv), toplam: tl(b.toplam), ...(b.odeme_sekli ? { odeme_sekli: b.odeme_sekli } : {}),
  kalemler: b.satirlar.map((s) => {
    const h = satirHesabi(s);
    return { urun_adi: urunAdlari.get(s.u), barkod: barkodlar.get(s.u), birim: 'KUTU', miktar: s.miktar, mf: s.mf || 0, birim_fiyat: Number(s.fiyat), iskonto_orani: Number(s.iskonto || 0) || null,
      kdv_orani: Number(s.kdv), kdv_tutari: tl(h.kdv), tutar: tl(h.net), parti_no: s.parti ?? null, skt: s.skt ?? null, ilac_id: s.u, ...(s.kaynak ? { kaynak_kalem_id: s.kaynak } : {}) };
  }), ...b.ek
});
async function elle(b) {
  const { id } = tamam(await ortam.a.post('/api/faturalar/elle', {}), 201);
  tamam(await ortam.a.put(`/api/faturalar/${id}`, { ...govde(b), revizyon: await rev(id) }));
  return id;
}
const onayla = async (id, ek = {}) => ortam.a.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: KONTROL, revizyon: await rev(id), ...ek });

function xmlMetni(b) {
  const p = (n) => `currencyID="${b.para || 'TRY'}">${n}`;
  const iki = (k) => (Number(k) / 100).toFixed(2);
  const satirlar = b.satirlar.map((s, i) => {
    const h = satirHesabi(s);
    const indirim = bol(BigInt(s.miktar) * sekizle(s.fiyat), 1_000_000n) - h.net;
    return `<cac:InvoiceLine><cbc:ID>${i + 1}</cbc:ID>${s.mf ? `<cbc:Note>MF: ${s.mf}</cbc:Note>` : ''}
<cbc:InvoicedQuantity unitCode="NIU">${s.miktar}</cbc:InvoicedQuantity><cbc:LineExtensionAmount ${p(iki(h.net))}</cbc:LineExtensionAmount>
${Number(s.iskonto || 0) ? `<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:MultiplierFactorNumeric>${Number(s.iskonto) / 100}</cbc:MultiplierFactorNumeric><cbc:Amount ${p(iki(indirim))}</cbc:Amount></cac:AllowanceCharge>` : ''}
<cac:TaxTotal><cbc:TaxAmount ${p(iki(h.kdv))}</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount ${p(iki(h.kdv))}</cbc:TaxAmount><cbc:Percent>${s.kdv}</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal>
<cac:Item><cbc:Name>${urunAdlari.get(s.u)}</cbc:Name><cac:StandardItemIdentification><cbc:ID>${barkodlar.get(s.u)}</cbc:ID></cac:StandardItemIdentification>
${s.parti ? `<cac:ItemInstance><cac:LotIdentification><cbc:LotNumberID>${s.parti}</cbc:LotNumberID><cbc:ExpiryDate>${s.skt}</cbc:ExpiryDate></cac:LotIdentification></cac:ItemInstance>` : ''}</cac:Item>
<cac:Price><cbc:PriceAmount ${p(s.fiyat)}</cbc:PriceAmount></cac:Price></cac:InvoiceLine>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
<cbc:ID>${b.no}</cbc:ID><cbc:UUID>${b.ettn}</cbc:UUID><cbc:IssueDate>${b.tarih}</cbc:IssueDate><cbc:InvoiceTypeCode>${b.tur === 'iade' ? 'IADE' : 'SATIS'}</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>${b.para || 'TRY'}</cbc:DocumentCurrencyCode>
<cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">${baslik(b).vkn}</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>${baslik(b).ad}</cbc:Name></cac:PartyName></cac:Party></cac:AccountingSupplierParty>
<cac:TaxTotal><cbc:TaxAmount ${p(iki(b.kdv))}</cbc:TaxAmount></cac:TaxTotal>
<cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount ${p(iki(b.net))}</cbc:TaxExclusiveAmount><cbc:PayableAmount ${p(iki(b.toplam))}</cbc:PayableAmount></cac:LegalMonetaryTotal>
${satirlar}</Invoice>`;
}
async function ham(yol, metin, basliklar = {}) {
  const r = await fetch(ortam.s.base + yol, { method: 'POST', headers: { Cookie: ortam.a.cerez(), 'Content-Type': 'application/xml', ...basliklar }, body: metin });
  return { status: r.status, data: await r.json() };
}
const xml = (b, otomatik) => ham('/api/faturalar/xml', xmlMetni(b), otomatik ? { 'X-Eczam-Otomatik-Stok': '1' } : {});

const trSayi = (n, hane = 2) => Number(n).toLocaleString('tr-TR', { minimumFractionDigits: hane, maximumFractionDigits: 8 });
const trGun = (g) => g.split('-').reverse().join('.');
// Tarayıcının okuduğu metin: satır düzeni fatura-otomatik-stok testindeki gibi
function ocrMetni(b) {
  const satirlar = b.satirlar.map((s, i) => {
    const h = satirHesabi(s);
    return `${i + 1} ${urunAdlari.get(s.u)} ${barkodlar.get(s.u)} ${s.miktar}${s.mf ? `+${s.mf}` : ''} KUTU ${trSayi(s.fiyat)} %${trSayi(s.iskonto || 0, 0)} %${s.kdv} ${trSayi(tl(h.kdv))} ${trSayi(tl(h.net))}${s.parti ? ` LOT: ${s.parti} SKT: ${s.skt}` : ''}`;
  });
  return `${baslik(b).ad}\nVKN: ${baslik(b).vkn}\nFatura No: ${b.no}\nFatura Tarihi: ${trGun(b.tarih)}\n${satirlar.join('\n')}\nAra Toplam: ${trSayi(tl(b.net))} TL\nHesaplanan KDV: ${trSayi(tl(b.kdv))} TL\nGenel Toplam: ${trSayi(tl(b.toplam))} TL`;
}
const foto = (b, otomatik, basliklar) => {
  app.locals.apiSinirlayici.sifirla();
  const jpg = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.from(b.no.padEnd(300, '.')), Buffer.from([255, 217])]);
  return ortam.a.post('/api/faturalar', { otomatik_stok: Boolean(otomatik), okuma: 'yerel', ocr_metin: ocrMetni(b), sayfalar: [`data:image/jpeg;base64,${jpg.toString('base64')}`] }, basliklar);
};

// "Stoğa al" penceresi: gövde, ekranın yaptığı gibi önizlemeden kurulur. teslim: satır başına [adet, mf]
async function stogaAlGovdesi(id, { teslim, kdvHaric = false, ...ek } = {}) {
  const v = tamam(await ortam.a.get(`/api/faturalar/${id}/mal-kabul-onizleme`));
  const kalemler = v.satirlar.map((s, i) => {
    const [adet, mf] = teslim?.[i] ?? [Math.max(0, s.adet - (s.teslim?.adet || 0)), Math.max(0, (s.mf || 0) - (s.teslim?.mf || 0))];
    return { ilac_id: s.ilac_id, fatura_kalem_id: s.fatura_kalem_id, adet, mf, alis_fiyati: (kdvHaric ? s.birim_fiyat_kdv_haric : s.birim_fiyat_kdv_dahil) ?? 0, parti_no: s.parti_no || '', skt: s.skt || '' };
  }).filter((k) => k.adet || k.mf);
  return { fatura_id: id, fatura_no: v.fatura.no, fatura_tarihi: v.fatura.tarih, tedarikci_vkn: v.fatura.tedarikci.vkn, fatura_odenecek: v.fatura.odenecek, tedarikci_id: v.fatura.tedarikci.eslesen?.id ?? null,
    alis_fiyati_guncelle: true, alis_dususu_onay: true, teslim_istek_anahtari: randomBytes(16).toString('hex'), kalemler, ...ek };
}
const stogaAl = async (id, secenek) => ortam.a.post('/api/mal-kabul', await stogaAlGovdesi(id, secenek));
const geriAl = async (id) => ortam.a.post(`/api/faturalar/${id}/stok-girisini-geri-al`, { gerekce: 'mutabakat denemesi', revizyon: await rev(id) });

module.exports = { db, app, ekle, ortam, kur, kapat, KONTROL, urun, urunAdlari, barkodlar, tedarikci, belge, satirHesabi, parcaMaliyeti, borcPayi, anlik, fark, etki, HIC, adim, denetle, kayitlar, kaydet, tamam, kurus, tl,
  oku, rev, govde, elle, onayla, xml, xmlMetni, ham, foto, ocrMetni, stogaAl, stogaAlGovdesi, geriAl };
