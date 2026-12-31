/* global document, NodeFilter, location -- page.evaluate içindeki kod tarayıcıda çalışır */
// İngilizce görünümde sayı içeren program yazıları da İngilizcedir ("1 satış", saat grafiği etiketleri, birimli sayılar).
// Kullanıcı verisi ve ürün adları olduğu gibi kalır.
const { test, expect, girisYap } = require('./yardimcilar');

const TURKCE = 'satış|satışa|adet|ürün|ürünü|fatura|faturası|reçete|reçetesi|kalem|gün|günde|gündür|kayıt|kutu|bekliyor|bekleyen|hatalı|incele|saat|saatlik|önce|stok|satmayan|satır|sayfa|toplam|toplamı|seçildi|seçili|gecikti|ay|depo|kritik|dönem|ilaç|hasta|görev|iade|yaklaşan|gösteriliyor|bugün|hafta|yıl|olası|önerilen|bağlı|sermaye|süresi|parti|fiş|emanet|nöbet|sipariş|müşteri|vade|belge|grubu|hatırlatma|rapor|kontrol|karekod|son';

// Program yazısı: metin düğümleri ve okunan nitelikler. Tablo hücresindeki veri (web-dil.js veriMi kuralı) sayılmaz.
function topla(desen) {
  const re = new RegExp(`(?<![\\p{L}])(${desen})(?![\\p{L}])`, 'iu');
  const bulunan = [];
  const veri = (el) => el.closest('textarea, script, style, [data-veri]') || (el.closest('td') && !el.closest('button, a, summary, .badge, label'));
  const bak = (metin, el) => {
    const m = metin.trim().replace(/\s+/g, ' ');
    if (/\d/.test(m) && re.test(m) && !veri(el)) bulunan.push(m);
  };
  const yuru = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = yuru.nextNode(); n; n = yuru.nextNode()) if (n.parentElement.getClientRects().length) bak(n.nodeValue, n.parentElement);
  for (const el of document.querySelectorAll('[aria-label], [title], [data-et]')) {
    for (const ad of ['aria-label', 'title', 'data-et']) if (el.hasAttribute(ad)) bak(el.getAttribute(ad), el);
  }
  return bulunan;
}

test.use({ reducedMotion: 'reduce' });

test('İngilizce görünümde sayılı program yazıları Türkçe kalmaz; ürün adları değişmez', async ({ page, eczam }) => {
  test.setTimeout(120000);
  await girisYap(page.request, eczam);
  const vt = eczam.veritabani;
  const bugun = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
  const urun = 'Deneme 5 Adet Kutu';
  const ilac = Number(vt.prepare("INSERT INTO ilaclar (ad, barkod, kritik_stok, satis_fiyati) VALUES (?, '9900100000999', 5, 10)").run(urun).lastInsertRowid);
  vt.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 1)').run(ilac);
  const satis = Number(vt.prepare("INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, odeme_tipi, recete_no) VALUES (1, 20, 20, 'sgk', 'ING1')").run().lastInsertRowid);
  vt.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, ?, 2, 10, 1, 20)').run(satis, ilac, urun);
  vt.prepare('INSERT INTO medula_receteler (sube_id, recete_no, alim_tarihi, toplam, odenecek, satis_id) VALUES (1, ?, ?, 20, 18, ?)').run('ING1', bugun, satis);
  vt.prepare("INSERT INTO sgk_faturalari (sube_id, donem, grup, odenecek_kurus, durum, teslim_tarihi, beklenen_tarih, recete_sayisi) VALUES (1, ?, 'A', 9000, 'teslim', ?, '2026-01-01', 3)").run(bugun.slice(0, 7), bugun);
  await page.addInitScript(() => globalThis.localStorage.setItem('eczam:web:dil', 'en'));
  await page.goto(eczam.base);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  const bulunan = [];
  const ekranlar = ['anasayfa', 'satis', 'ilaclar', 'faturalar', 'sgk-mali', `sgk-mali?sekme=dokum&donem=${bugun.slice(0, 7)}`, 'sgk-mali?sekme=takvim', 'kamu-baglanti'];
  for (const ekran of ekranlar) {
    await page.evaluate((k) => { location.hash = '#' + k; }, ekran);
    await page.waitForLoadState('networkidle');
    await expect.poll(() => page.locator('#content').evaluate((e) => e.innerText.length)).toBeGreaterThan(50);
    await page.evaluate(() => new Promise((coz) => { setTimeout(coz, 400); }));
    // Ürün adı kullanıcı verisidir: çıkarıldıktan sonra kalan program yazısı denetlenir
    for (const m of await page.evaluate(topla, TURKCE)) if (m !== urun && m !== `${urun}: product actions`) bulunan.push(`${ekran}: ${m}`);
    if (ekran === 'ilaclar') await expect(page.locator('#content')).toContainText(urun);
  }
  expect([...new Set(bulunan)], [...new Set(bulunan)].join('\n')).toEqual([]);
  await page.evaluate(() => { location.hash = '#anasayfa'; });
  await expect(page.locator('#content')).toContainText(urun);
  await expect(page.locator('#content')).toContainText('1 sale');
});
