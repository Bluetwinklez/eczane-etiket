// Yalnız sağlayıcının bildirdiği kullanım; belge içeriği ve anahtar tutulmaz.
const { db, ayarOku, ayarYaz } = require('./db');
const ALANLAR = ['giris', 'cikis', 'onbellek_okuma', 'onbellek_yazma'];
const token = (n) => Number.isSafeInteger(n) && n >= 0 ? n : null;
function saglayiciKullanimi(yanit, saglayici) {
  const u = yanit?.usage;
  const openai = saglayici === 'openai';
  const okuma = token(openai ? u?.prompt_tokens_details?.cached_tokens : u?.cache_read_input_tokens);
  const toplamGiris = token(openai ? u?.prompt_tokens : u?.input_tokens);
  return {
    saglayici, model: typeof yanit?.model === 'string' ? yanit.model.slice(0, 120) : null,
    giris: openai && toplamGiris !== null && okuma !== null ? Math.max(0, toplamGiris - okuma) : toplamGiris,
    cikis: token(openai ? u?.completion_tokens : u?.output_tokens),
    onbellek_okuma: okuma, onbellek_yazma: token(u?.cache_creation_input_tokens)
  };
}
function kaydet(faturaId, subeId, kullanim, basarili) {
  if (!kullanim) return;
  // Yanıt beklenirken belge silinse de ücretlenebilen kullanım aylık toplamda kalır.
  const belgeId = db.prepare('SELECT id FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId)?.id ?? null;
  db.prepare(`INSERT INTO fatura_yz_kullanimi
    (fatura_id, sube_id, saglayici, model, giris, cikis, onbellek_okuma, onbellek_yazma, basarili)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(belgeId, subeId, kullanim.saglayici,
    kullanim.model, ...ALANLAR.map((a) => token(kullanim[a])), basarili ? 1 : 0);
}
const fiyatAnahtari = (subeId) => `fatura_yz_fiyatlari:${subeId}`;
function fiyatlar(subeId) {
  try { return JSON.parse(ayarOku(fiyatAnahtari(subeId)) || '{}'); } catch { return {}; }
}
function fiyatYaz(subeId, b) {
  if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some((k) => !['model', ...ALANLAR].includes(k))
    || typeof b.model !== 'string' || !/^[a-zA-Z0-9._:+/-]{1,120}$/.test(b.model)
    || ALANLAR.some((a) => typeof b[a] !== 'string' || (b[a] !== '' && !/^\d{1,6}(?:[.,]\d{1,12})?$/.test(b[a])))) {
    throw Object.assign(new Error('Model ve token başına TL fiyatlarını kontrol edin.'), { status: 400 });
  }
  const yeni = fiyatlar(subeId);
  Object.defineProperty(yeni, b.model, { value: Object.fromEntries(ALANLAR.map((a) => [a, b[a].replace(',', '.')])), enumerable: true, configurable: true, writable: true });
  ayarYaz(fiyatAnahtari(subeId), JSON.stringify(yeni));
}
const olcek = 1_000_000_000_000n;
const fiyatBirim = (s) => {
  const [tam, kesir = ''] = s.split('.');
  return BigInt(tam) * olcek + BigInt(kesir.padEnd(12, '0'));
};
function ozetle(satirlar, fiyat) {
  let tutar = 0n;
  let hesaplanabilir = satirlar.length > 0;
  const toplam = { cagri: satirlar.length, basarisiz: 0, basarisiz_tokenlu: 0, giris: 0, cikis: 0, eksik_kullanim: 0 };
  for (const r of satirlar) {
    if (!r.basarili) toplam.basarisiz++;
    if (!r.basarili && ALANLAR.some((a) => r[a] > 0)) toplam.basarisiz_tokenlu++;
    if (r.giris === null || r.cikis === null) { toplam.eksik_kullanim++; hesaplanabilir = false; }
    toplam.giris += (r.giris || 0) + (r.onbellek_okuma || 0) + (r.onbellek_yazma || 0);
    toplam.cikis += r.cikis || 0;
    for (const a of ALANLAR) {
      if ((a === 'giris' || a === 'cikis' || r[a] > 0) && !fiyat[r.model]?.[a]) hesaplanabilir = false;
      if (r[a] > 0 && fiyat[r.model]?.[a]) tutar += BigInt(r[a]) * fiyatBirim(fiyat[r.model][a]);
    }
  }
  return { ...toplam, maliyet_kurus: hesaplanabilir ? ((tutar * 100n + olcek / 2n) / olcek).toString() : null };
}
function belge(faturaId, subeId) {
  const satirlar = db.prepare('SELECT * FROM fatura_yz_kullanimi WHERE fatura_id = ? AND sube_id = ? ORDER BY id').all(faturaId, subeId);
  return { satirlar, ...ozetle(satirlar, fiyatlar(subeId)) };
}
function aylik(subeId) {
  const ay = require('./zaman').yerelGun().slice(0, 7);
  const satirlar = db.prepare(`SELECT * FROM fatura_yz_kullanimi WHERE sube_id = ? AND substr(datetime(olusturma, '+3 hours'), 1, 7) = ? ORDER BY id`).all(subeId, ay);
  const fiyat = fiyatlar(subeId);
  return { ay, ...ozetle(satirlar, fiyat), fiyatlar: fiyat };
}
module.exports = { saglayiciKullanimi, kaydet, fiyatYaz, fiyatlar, ozetle, belge, aylik };
