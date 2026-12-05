(() => {
  const $ = (id) => document.getElementById(id);
  const baglanti = location.hash.slice(1);
  const DURUM = {
    bekliyor: 'Eczanenin değerlendirmesi bekleniyor.',
    hazir: 'İstediğiniz ürün eczanede hazır.',
    haber_verildi: 'Eczane ürününüzün geldiğini bildirdi.',
    teslim_edildi: 'İstek teslim edildi olarak işaretlendi.',
    iptal: 'İstek iptal edildi.'
  };
  const mesaj = (metin) => { $('mesaj').textContent = metin; };
  let form;
  let aydinlatma;

  async function istek(yol, veri) {
    const yanit = await fetch('/api/hasta-istek/' + yol, {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(veri)
    });
    const sonuc = await yanit.json();
    if (!yanit.ok) throw new Error(sonuc.error || 'İşlem tamamlanamadı.');
    return sonuc;
  }

  $('istek-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const dugme = e.currentTarget.querySelector('button');
    dugme.disabled = true;
    const veri = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const sonuc = await istek('gonder', { ...veri, aydinlatma: veri.aydinlatma ? aydinlatma : null, form, baglanti });
      $('istek-form').reset();
      $('istek-karti').hidden = true;
      $('takip').value = sonuc.takip;
      $('takip').focus();
      mesaj('İsteğiniz alındı. Durumu daha sonra görmek için takip numaranızı saklayın. Takip numarası 90 gün geçerlidir.');
    } catch (err) {
      mesaj(err.message);
    } finally {
      dugme.disabled = false;
    }
  });

  $('takip-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const dugme = e.currentTarget.querySelector('button');
    dugme.disabled = true;
    try {
      const sonuc = await istek('durum', { takip: $('takip').value.trim() });
      mesaj(DURUM[sonuc.durum] || 'Durum şu anda gösterilemiyor.');
    } catch (err) {
      mesaj(err.message);
    } finally {
      dugme.disabled = false;
    }
  });

  if (baglanti) {
    istek('form', { baglanti }).then((veri) => {
      form = veri.form;
      aydinlatma = veri.aydinlatma;
      $('eczane-adi').textContent = veri.eczane;
      $('veri-sorumlusu').textContent = veri.eczane + ' eczanesidir';
      if (veri.telefon) {
        $('iletisim').textContent = 'Eczane telefonu: ' + veri.telefon;
        $('iletisim').hidden = false;
      }
      $('istek-karti').hidden = false;
    }).catch((err) => mesaj(err.message));
  }
})();
