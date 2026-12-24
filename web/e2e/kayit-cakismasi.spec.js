// İki pencerede aynı müşteri kartı ve depoya kasadan nakit ödeme (gerçek ekran)
const { test, expect, girisYap, menudenTikla } = require('./yardimcilar');

async function ac(context, eczam, rota) {
  const p = await context.newPage();
  await p.goto(`${eczam.base}/#${rota}`);
  await expect(p.locator('#nav a.active')).toHaveAttribute('href', '#' + rota);
  return p;
}

test('eski müşteri formu uyarılır, yazılan korunur, ikinci kayıtta ikisi de kalır', async ({ context, eczam }) => {
  const v = eczam.veritabani;
  const id = Number(v.prepare("INSERT INTO musteriler (ad_soyad, telefon, veresiye_limiti) VALUES ('Deneme Çakışma', '05550000001', 500)").run().lastInsertRowid);
  await girisYap(context.request, eczam);
  const formlar = [];
  for (let i = 0; i < 2; i++) {
    const p = await ac(context, eczam, 'musteriler');
    await p.locator('#musteri-ara').fill('Deneme Çakışma');
    await menudenTikla(p.locator(`button[data-action="duzenle"][data-id="${id}"]`));
    formlar.push([p, p.locator('#musteri-form')]);
  }
  const [[, a], [b, bForm]] = formlar;
  await a.locator('[name=veresiye_limiti]').fill('750');
  await a.getByRole('button', { name: 'Kaydet' }).click();
  await expect(a).toHaveCount(0);

  await bForm.locator('[name=adres]').fill('Deneme Sokak 5');
  await bForm.getByRole('button', { name: 'Kaydet' }).click();
  const uyari = b.getByRole('alertdialog', { name: 'Kayıt başka yerde değişti' });
  await expect(uyari).toContainText('Veresiye limiti: 500 → 750');
  await uyari.getByRole('button', { name: 'Tamam' }).click();
  await expect(bForm.locator('[name=adres]')).toHaveValue('Deneme Sokak 5');
  await expect(bForm.locator('[name=veresiye_limiti]')).toHaveValue('750');
  await bForm.getByRole('button', { name: 'Kaydet' }).click();
  await expect(bForm).toHaveCount(0);
  expect({ ...v.prepare('SELECT veresiye_limiti, adres FROM musteriler WHERE id = ?').get(id) }).toEqual({ veresiye_limiti: 750, adres: 'Deneme Sokak 5' });
});

test('nakit depo ödemesinde "Kasadan ödendi" işaretli gelir ve kasa çıkışı yazılır', async ({ context, eczam }) => {
  const v = eczam.veritabani;
  const id = Number(v.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Deneme Kasa Deposu')").run().lastInsertRowid);
  await girisYap(context.request, eczam);
  const p = await ac(context, eczam, 'tedarikciler');
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator(`button[data-action="cari"][data-id="${id}"]`).click();
  const form = p.locator('#cari-form');
  const kutu = form.getByRole('checkbox', { name: 'Kasadan ödendi' });
  await expect(form.locator('[name=tutar]')).toBeVisible();
  await expect(kutu).toBeHidden();
  await form.locator('[name=odeme_sekli]').selectOption('nakit');
  await expect(kutu).toBeChecked();
  await expect(form.locator('#cari-kasadan-not')).toContainText('iki kez düşer');
  const bugun = await form.locator('[name=belge_tarihi]').inputValue();
  await form.locator('[name=belge_tarihi]').fill('2026-01-05');
  await expect(kutu).toBeDisabled();
  await expect(kutu).not.toBeChecked();
  await form.locator('[name=belge_tarihi]').fill(bugun);
  await expect(kutu).toBeChecked();
  await form.locator('[name=tutar]').fill('80');
  const yanit = p.waitForResponse((r) => r.url().endsWith(`/api/tedarikciler/${id}/hareketler`) && r.request().method() === 'POST');
  await form.getByRole('button', { name: 'Kaydet' }).click();
  await p.getByRole('button', { name: 'Avans olarak kaydet' }).click();
  expect((await yanit).status()).toBe(201);
  expect({ ...v.prepare('SELECT tip, tutar FROM kasa_hareketleri WHERE tedarikci_hareket_id IS NOT NULL').get() }).toEqual({ tip: 'cikis', tutar: 80 });
});
