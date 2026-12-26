// Reçete Kontrol'ün yardımcıları: tanı arama (aday düğmeleri) ve eczacının düzenlediği yardım tabloları.
// Aday düğmesine basılmadan forma hiçbir şey yazılmaz.
(function () {
  const esc = (s) => UI.esc(s == null ? '' : s);
  const dogrulamaRozeti = (d) => (d ? '<span class="badge ok">Doğrulandı</span>' : '<span class="badge warn">Doğrulanmadı</span>');
  const uyar = (err) => UI.toast(err.message, 'error');

  // ---- Tanı ara ----
  const araHtml = () => `<details id="rk-tani-kutu"><summary>Tanı ara (kısaltma ya da hastalık adı)</summary>
      <p class="form-ipucu">Kâğıtta okuduğunuz kısaltmayı ya da hastalık adını yazın. Program yalnız aday gösterir; doğru olanı siz seçersiniz.</p>
      <label for="rk-tani-ara">Aranacak kısaltma ya da hastalık adı</label>
      <div class="toolbar">
        <input type="search" id="rk-tani-ara" maxlength="50" placeholder="ör. ÜSYE" />
        <button type="button" class="secondary" id="rk-tani-ara-dugme">Ara</button>
      </div>
      <div id="rk-tani-adaylar" aria-live="polite"></div>
    </details>`;

  const adayHtml = (a) => `<div class="toolbar">
      <button type="button" class="secondary" data-tani-sec="${esc(a.icd)}">${esc(a.icd)} · ${esc(a.ad)}</button>
      ${a.kaynak === 'sozluk' ? dogrulamaRozeti(a.dogrulandi) : '<span class="badge muted">EK-4/D listesi</span>'}
      ${a.liste_adi && a.liste_adi !== a.ad ? `<small class="form-ipucu">${esc(a.liste_adi)}</small>` : ''}
      ${a.kaynak === 'sozluk' && a.dayanak ? `<small class="form-ipucu">${esc(a.dayanak)}</small>` : ''}
    </div>`;

  function araBagla(form) {
    const kutu = form.querySelector('#rk-tani-ara');
    const yer = form.querySelector('#rk-tani-adaylar');
    let istek = 0;
    const ara = async () => {
      const bu = ++istek;
      try {
        const d = await Api.get(`/api/recete-kontrol/tani-ara?q=${encodeURIComponent(kutu.value.trim())}`);
        if (bu !== istek || !yer.isConnected) return;
        yer.innerHTML = [
          ...d.uyarilar.map((u) => `<div class="etkilesim hafif">${esc(u)}</div>`),
          ...d.adaylar.map(adayHtml),
          d.adaylar.length ? '<p class="form-ipucu">Seçtiğiniz kod "Reçete tanıları" kutusuna yazılır. Kodu ICD-10 listesinden doğrulayın.</p>' : '<p class="form-ipucu">Aday bulunamadı. Başka bir yazımla deneyin ya da tanıyı hekime sorun.</p>',
          d.fazla ? '<p class="form-ipucu">Çok sonuç var; aramayı daraltın.</p>' : ''
        ].join('');
      } catch (err) {
        if (bu !== istek || !yer.isConnected) return;
        yer.innerHTML = `<div class="etkilesim orta">${esc(err.message)}</div>`;
      }
    };
    form.querySelector('#rk-tani-ara-dugme').addEventListener('click', ara);
    // Arama kutusunda Enter reçeteyi kaydetmez, arar
    kutu.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      ara();
    });
    yer.addEventListener('click', (e) => {
      const d = e.target.closest('[data-tani-sec]');
      if (!d) return;
      const t = form.elements.tanilar;
      const kodlar = t.value.split(/[\s,;]+/).filter(Boolean);
      if (kodlar.some((k) => k.toUpperCase() === d.dataset.taniSec)) return UI.toast(`${d.dataset.taniSec} reçete tanılarında zaten var`);
      t.value = [...kodlar, d.dataset.taniSec].join(', ');
      UI.toast(`${d.dataset.taniSec} reçete tanılarına yazıldı`, 'success');
    });
    // Başka reçeteye geçince önceki aramanın adayları kalmaz
    form.addEventListener('reset', (e) => {
      if (e.target !== form) return;
      istek++;
      yer.innerHTML = '';
      form.querySelector('#rk-tani-kutu').open = false;
    });
  }

  // ---- Düzenlenebilir yardım tabloları ----
  // alanlar: [ad, etiket, { zorunlu, en, uzun, ipucu }]
  const TABLOLAR = [
    {
      ad: 'tani',
      yol: '/api/recete-kontrol/tani-sozlugu',
      baslik: 'Tanı sözlüğü: kısaltma ve ICD-10 kodu',
      aciklama: 'Hazır gelen kayıtlar genel bilgiden yazıldı ve doğrulanmadı. Hekimlerinizin sık kullandığı kısaltmaları ekleyin; kodu ICD-10 listesiyle karşılaştırınca "Doğruladım" diye işaretleyin.',
      bos: 'Tanı sözlüğü boş. Kısaltma ekleyince tanı aramasında aday olarak çıkar.',
      basliklar: ['Kısaltma', 'ICD-10', 'Tanı'],
      hucreler: (k) => [esc(k.kisaltma), esc(k.icd), `${esc(k.aciklama || '—')}${k.dayanak ? `<br><small class="form-ipucu">${esc(k.dayanak)}</small>` : ''}`],
      alanlar: [
        ['kisaltma', 'Kısaltma ya da ad', { zorunlu: true, en: 100, ipucu: 'ör. ÜSYE' }],
        ['aciklama', 'Tanının açık adı', { en: 200 }],
        ['icd', 'Aday ICD-10 kodları', { zorunlu: true, en: 200, ipucu: 'ör. J06.9, J02.9' }],
        ['dayanak', 'Kaynak', { en: 200, ipucu: 'ör. ICD-10 listesi' }]
      ],
      isaretler: []
    },
    {
      ad: 'dikkat',
      yol: '/api/recete-kontrol/dikkat-kurallari',
      baslik: 'Dikkat kuralları: hekime ya da hastaya sorulacaklar',
      aciklama: 'Kuraldaki koşulların hepsi uyunca sonuçta sorunuz görünür. Kural karar vermez. Hazır gelen kurallar genel bilgiden yazıldı ve doğrulanmadı; kısa ürün bilgisiyle karşılaştırıp düzeltin. Profilaksi kurallarında gün sınırı boşsa bir günden uzun kullanımda sorar.',
      bos: 'Dikkat kuralı yok. Eklediğiniz soru, koşula uyan reçetelerin sonucunda görünür.',
      basliklar: ['Kural', 'Soru', 'Ne zaman'],
      hucreler: (k) => [
        `${esc(k.ad)}${k.aktif ? '' : ' <span class="badge muted">Kapalı</span>'}`,
        `${esc(k.soru)}<br><small class="form-ipucu">${k.seviye === 'incele' ? 'İncele' : 'Bilgi'}</small>`,
        [k.icd && `ICD-10: ${esc(k.icd)}`, k.anahtar && esc(k.anahtar), k.atc && `ATC: ${esc(k.atc)}`, k.profilaksi && `Profilaksi notu${k.gun_esigi == null ? '' : `, ${esc(k.gun_esigi)} günden uzun`}`].filter(Boolean).join('<br>')
      ],
      alanlar: [
        ['ad', 'Kural adı', { zorunlu: true, en: 100 }],
        ['soru', 'Hekime ya da hastaya sorulacak soru', { zorunlu: true, uzun: true, en: 500 }],
        ['seviye', 'Sonuçta nasıl görünsün', { secenekler: [['bilgi', 'Bilgi'], ['incele', 'İncele']] }],
        ['icd', 'Tanı ICD-10 ile başlıyorsa', { en: 300, ipucu: 'ör. R04.0, J45' }],
        ['anahtar', 'Etken madde', { en: 500, ipucu: 'ör. ibuprofen, naproksen' }],
        ['atc', 'ATC kodu bununla başlıyorsa', { en: 300, ipucu: 'ör. M01A, N02BA01' }],
        ['gun_esigi', 'Gün sınırı (yalnız profilaksi)', { en: 3, sayi: true }]
      ],
      isaretler: [['profilaksi', 'Yalnız notta profilaksi yazıyorsa sor'], ['aktif', 'Kural açık', true]]
    }
  ];

  const kartlarHtml = () => TABLOLAR.map((t) => `<details class="card" id="rk-${t.ad}-kart"><summary><b>${t.baslik}</b></summary><div data-yardim-ic></div></details>`).join('');

  const alanHtml = (t, [ad, etiket, o]) => {
    const ozellik = `id="rk-${t.ad}-${ad}" name="${ad}"${o.en ? ` maxlength="${o.en}"` : ''}${o.zorunlu ? ' required' : ''}${o.ipucu ? ` placeholder="${o.ipucu}"` : ''}`;
    const kutu = o.secenekler
      ? `<select id="rk-${t.ad}-${ad}" name="${ad}">${o.secenekler.map(([v, y]) => `<option value="${v}">${y}</option>`).join('')}</select>`
      : o.uzun ? `<textarea ${ozellik} rows="3"></textarea>` : `<input ${o.sayi ? 'type="text" inputmode="numeric" data-sayi-alan="0" ' : ''}${ozellik} />`;
    return `<div><label for="rk-${t.ad}-${ad}">${etiket}</label>${kutu}</div>`;
  };
  const isaretHtml = ([ad, etiket]) => `<div><label><input type="checkbox" name="${ad}" /> ${etiket}</label></div>`;
  const isaretler = (t) => [...t.isaretler, ['dogrulandi', 'Doğruladım (resmi kaynakla karşılaştırdım)']];

  function kartBagla(kart, t, yazabilir) {
    const ic = kart.querySelector('[data-yardim-ic]');
    let kayitlar = [];
    let istek = 0;

    async function ciz() {
      const bu = ++istek;
      const d = await Api.get(t.yol);
      if (bu !== istek || !ic.isConnected) return;
      kayitlar = d.kayitlar;
      if (!ic.querySelector('[data-yardim-liste]')) {
        ic.innerHTML = `<p class="form-ipucu">${t.aciklama}</p><div data-yardim-liste></div>
          ${yazabilir ? `<div class="toolbar"><button type="button" data-yardim-ac>+ Kayıt ekle</button></div>
          <form id="rk-${t.ad}-form" hidden><input type="hidden" name="id" /><div class="form-grid">${t.alanlar.map((a) => alanHtml(t, a)).join('')}${isaretler(t).map(isaretHtml).join('')}</div>
            <div class="toolbar"><button type="submit" data-yardim-kaydet>Kaydı ekle</button><button type="reset" class="secondary">Vazgeç</button></div></form>` : ''}`;
        formTemizle();
      }
      ic.querySelector('[data-yardim-liste]').innerHTML = kayitlar.length
        ? `<div class="tablo-kaydir"><table><thead><tr><th>${t.basliklar[0]}</th><th>Durum</th>${t.basliklar.slice(1).map((b) => `<th>${b}</th>`).join('')}${yazabilir ? '<th>İşlem</th>' : ''}</tr></thead><tbody>
          ${kayitlar.map((k) => `<tr data-yardim-id="${k.id}">${t.hucreler(k).map((h, i) => `<td>${h}</td>${i ? '' : `<td>${dogrulamaRozeti(k.dogrulandi)}</td>`}`).join('')}
            ${yazabilir ? `<td><button type="button" class="secondary" data-yardim-duzenle="${k.id}">Düzenle</button>${k.kaynak === 'eczaci' ? ` <button type="button" class="secondary" data-yardim-sil="${k.id}">Sil</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>`
        : `<div class="empty-state">${t.bos}</div>`;
    }

    // Ekleme formu yalnız "Kayıt ekle" ya da "Düzenle" ile açılır
    function formAcik(acik) {
      ic.querySelector('form').hidden = !acik;
      ic.querySelector('[data-yardim-ac]').closest('.toolbar').hidden = acik;
    }

    // Yeni kayıtta işaretlerin varsayılanı tabloya göre değişir (ör. "Açık")
    function formTemizle() {
      const f = ic.querySelector('form');
      if (!f) return;
      f.elements.id.value = '';
      for (const [ad, , varsayilan] of isaretler(t)) f.elements[ad].checked = varsayilan === true;
      f.querySelector('[data-yardim-kaydet]').textContent = 'Kaydı ekle';
      formAcik(false);
    }

    kart.addEventListener('toggle', () => {
      if (!kart.open || kart.dataset.yuklendi) return;
      kart.dataset.yuklendi = '1';
      ciz().catch((err) => {
        delete kart.dataset.yuklendi;
        uyar(err);
      });
    });
    kart.addEventListener('click', UI.kilitli(async (e) => {
      const d = e.target.closest('button');
      if (!d) return;
      if (d.dataset.yardimAc != null) {
        formAcik(true);
        ic.querySelector('form').elements[t.alanlar[0][0]].focus();
      } else if (d.dataset.yardimDuzenle) {
        const k = kayitlar.find((x) => x.id === Number(d.dataset.yardimDuzenle));
        const f = ic.querySelector('form');
        if (!k || !f) return;
        f.elements.id.value = k.id;
        for (const [ad] of t.alanlar) f.elements[ad].value = k[ad] ?? '';
        for (const [ad] of isaretler(t)) f.elements[ad].checked = !!k[ad];
        f.querySelector('[data-yardim-kaydet]').textContent = 'Değişikliği kaydet';
        formAcik(true);
        f.elements[t.alanlar[0][0]].focus();
      } else if (d.dataset.yardimSil) {
        if (!(await UI.confirmSil('Bu kayıt silinsin mi?'))) return;
        try {
          await Api.del(`${t.yol}/${d.dataset.yardimSil}`);
          ic.querySelector('form').reset();
          await ciz();
        } catch (err) {
          uyar(err);
        }
      }
    }));
    kart.addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const f = e.target;
      const govde = {};
      for (const [ad] of t.alanlar) govde[ad] = f.elements[ad].value.trim() || null;
      for (const [ad] of isaretler(t)) govde[ad] = f.elements[ad].checked;
      const id = f.elements.id.value;
      try {
        if (id) await Api.put(`${t.yol}/${id}`, govde);
        else await Api.post(t.yol, govde);
        f.reset();
        UI.toast('Kayıt kaydedildi', 'success');
        await ciz();
      } catch (err) {
        uyar(err);
      }
    }));
    // reset olayı kutular boşalmadan önce gelir; varsayılanlar sonra yazılır
    kart.addEventListener('reset', () => setTimeout(formTemizle));
  }

  function kartlarBagla(kok, yazabilir) {
    for (const t of TABLOLAR) kartBagla(kok.querySelector(`#rk-${t.ad}-kart`), t, yazabilir);
  }

  window.ReceteYardim = { araHtml, araBagla, kartlarHtml, kartlarBagla, TABLOLAR };
})();
