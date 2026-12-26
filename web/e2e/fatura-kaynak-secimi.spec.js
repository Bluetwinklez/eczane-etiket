// İade faturasında kaynak alış, kâğıtta yazan numarayla seçilir; bulunamayan ve birden çok eşleşen numara açıkça söylenir.
const { test, expect, girisYap, bolumunuAc } = require('./yardimcilar');

const VKN = '7600000201';
function ekle(db, no, ek = {}) {
  const f = { ad: 'Sentetik Kaynak Depo', vkn: VKN, tur: 'alis', tarih: '2026-05-10', toplam: 100, kaynak: null, ...ek };
  return Number(db.prepare(`INSERT INTO faturalar (sube_id, fatura_no, tedarikci_ad, tedarikci_vkn, belge_tipi, belge_turu, durum, tarih, toplam, kaynak, kaynak_fatura_id)
    VALUES (1, ?, ?, ?, ?, ?, 'bekliyor', ?, ?, 'elle', ?)`).run(no, f.ad, f.vkn, f.tur, f.tur, f.tarih, f.toplam, f.kaynak).lastInsertRowid);
}

test('kaynak fatura numarayla bulunur, birden çok eşleşmede seçtirilir, bulunamayınca kaydedilmez', async ({ page, eczam }) => {
  const db = eczam.veritabani;
  const tek = ekle(db, 'KYE2026000000001');
  ekle(db, 'KYE2026000000002', { ad: 'Sentetik Öteki Depo', vkn: '7600000202' });
  const eski = ekle(db, '7701', { tarih: '2025-01-02' });
  ekle(db, '7701', { tarih: '2026-06-02' });
  const iade = ekle(db, 'IAE2026000000001', { tur: 'iade', tarih: '2026-06-10' });
  const bagli = ekle(db, 'IAE2026000000002', { tur: 'iade', tarih: '2026-06-11', kaynak: tek });
  const kayitli = (id) => db.prepare('SELECT kaynak_fatura_id k FROM faturalar WHERE id = ?').get(id).k;
  await girisYap(page.request, eczam);
  await page.setViewportSize({ width: 1366, height: 900 });
  const ac = async (id) => {
    await page.goto('about:blank');
    await page.goto(`${eczam.base}/#faturalar?fatura=${id}`);
    return bolumunuAc(page.getByLabel('Kaynak alış faturasının numarası'));
  };
  const kaydet = () => page.locator('#fa-form button[type=submit]:not([data-onay])').first().click();
  const durum = page.locator('#fa-kaynak-durum');

  const no = await ac(iade);
  await no.fill('KYE2026000000002');
  await no.blur();
  await expect(durum).toContainText('başka bir tedarikçinin');
  await no.fill('YOK123');
  await kaydet();
  await expect(durum).toContainText('bulunamadı');
  expect(kayitli(iade)).toBeNull();

  await no.fill('7701');
  await no.blur();
  await expect(durum).toContainText('2 fatura');
  await page.getByLabel('Hangi fatura?').selectOption(String(eski));
  await kaydet();
  await expect.poll(() => kayitli(iade)).toBe(eski);

  const no2 = await ac(iade);
  await expect(no2).toHaveValue('7701');
  await no2.fill('kye2026000000001');
  await kaydet();
  await expect.poll(() => kayitli(iade)).toBe(tek);

  // Eski kayıt: iç numarayla bağlı kaynak, alana dokunulmadan korunur ve numarasıyla görünür; alan silinince bağ kalkar
  const no3 = await ac(bagli);
  await expect(no3).toHaveValue('KYE2026000000001');
  await (await bolumunuAc(page.locator('#fa-form [name=notlar]'))).fill('sentetik not');
  await kaydet();
  await expect.poll(() => db.prepare('SELECT notlar n FROM faturalar WHERE id = ?').get(bagli).n).toBe('sentetik not');
  expect(kayitli(bagli)).toBe(tek);
  const no4 = await ac(bagli);
  await no4.fill('');
  await kaydet();
  await expect.poll(() => kayitli(bagli)).toBeNull();
});
