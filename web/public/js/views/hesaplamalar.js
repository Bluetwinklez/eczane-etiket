(function () {
  const tl = (n) => UI.tl(n);
  const sayi = (form, ad) => {
    const v = form.elements[ad] ? form.elements[ad].value : '';
    return v === '' ? undefined : Number(v);
  };
  const sonucHtml = (r, satirlar) =>
    r.hata ? `<p class="form-ipucu">${UI.esc(r.hata)}</p>` : `<table><tbody>${satirlar.filter(Boolean).map(([a, d]) => `<tr><td style="color:var(--text-muted)">${a}</td><td><b>${d}</b></td></tr>`).join('')}</tbody></table>`;
  const f = (n) => Number(n).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
  const aralik = (a, birim) => (a[0] === a[1] ? `${f(a[0])} ${birim}` : `${f(a[0])} – ${f(a[1])} ${birim}`);

  const KARTLAR = [
    {
      id: 'doz',
      baslik: 'Kiloya göre doz (çocuk şurubu)',
      form: () => `
        <div style="grid-column:1/-1"><label for="hs-doz-ayar">Hazır ayar</label><select id="hs-doz-ayar" name="ayar">${Object.entries(Hesap.ON_AYARLAR).map(([k, v]) => `<option value="${k}">${UI.esc(v.ad)}</option>`).join('')}<option value="">Elle gir</option></select></div>
        <div><label for="hs-doz-kilo">Kilo (kg)</label><input id="hs-doz-kilo" name="kilo" type="text" inputmode="decimal" data-sayi-alan="3" data-kesin step="0.1" min="0" value="15" /></div>
        <div><label for="hs-doz-min">Tek doz (mg/kg) en az</label><input id="hs-doz-min" name="minMgKg" type="text" inputmode="decimal" data-sayi-alan="4" data-kesin step="0.1" /></div>
        <div><label for="hs-doz-max">Tek doz (mg/kg) en çok</label><input id="hs-doz-max" name="maxMgKg" type="text" inputmode="decimal" data-sayi-alan="4" data-kesin step="0.1" /></div>
        <div><label for="hs-doz-gunluk">Günlük en çok (mg/kg)</label><input id="hs-doz-gunluk" name="gunlukMaxMgKg" type="text" inputmode="decimal" data-sayi-alan="4" data-kesin step="0.1" /></div>
        <div><label for="hs-doz-ust">Yetişkin tek doz üst sınırı (mg)</label><input id="hs-doz-ust" name="tekDozUst" type="text" inputmode="decimal" data-sayi-alan="4" data-kesin /></div>
        <div><label for="hs-doz-mg">Şurup: … mg</label><input id="hs-doz-mg" name="mg" type="text" inputmode="decimal" data-sayi-alan="4" data-kesin step="0.1" /></div>
        <div><label for="hs-doz-ml">… ml içinde</label><input id="hs-doz-ml" name="ml" type="text" inputmode="decimal" data-sayi-alan="4" data-kesin step="0.1" /></div>`,
      bagla(form) {
        const doldur = () => {
          const a = Hesap.ON_AYARLAR[form.ayar.value];
          if (!a) return;
          for (const k of ['minMgKg', 'maxMgKg', 'gunlukMaxMgKg', 'mg', 'ml']) form.elements[k].value = a[k];
          form.tekDozUst.value = a.tekDozUst || '';
        };
        form.ayar.addEventListener('change', doldur);
        doldur();
      },
      hesapla(form) {
        const r = Hesap.kiloDozu({ kilo: sayi(form, 'kilo'), minMgKg: sayi(form, 'minMgKg'), maxMgKg: sayi(form, 'maxMgKg'), gunlukMaxMgKg: sayi(form, 'gunlukMaxMgKg'), mg: sayi(form, 'mg'), ml: sayi(form, 'ml'), tekDozUst: sayi(form, 'tekDozUst') });
        const a = Hesap.ON_AYARLAR[form.ayar.value];
        return sonucHtml(r, [
          ['Tek doz', r.tek_doz_mg && aralik(r.tek_doz_mg, 'mg')],
          r.tek_doz_ml && ['Tek doz (şurup)', aralik(r.tek_doz_ml, 'ml')],
          r.gunluk_max_mg && ['Günlük en çok', `${f(r.gunluk_max_mg)} mg`],
          a && ['Kullanım aralığı', UI.esc(a.aralik)],
          ...(r.uyarilar || []).map((u) => ['Uyarı', UI.esc(u)])
        ]);
      }
    },
    {
      id: 'kutu',
      baslik: 'Kutu ne zaman biter?',
      form: () => `
        <div><label for="hs-kutu-icerik">Kutudaki miktar (tablet / ml)</label><input id="hs-kutu-icerik" name="kutuIcerik" type="text" inputmode="decimal" data-sayi-alan="2" value="28" /></div>
        <div><label for="hs-kutu-adedi">Kutu adedi</label><input id="hs-kutu-adedi" name="kutuAdedi" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" value="1" min="1" /></div>
        <div><label for="hs-kutu-kullanim">Kullanım</label><input id="hs-kutu-kullanim" name="kullanim" value="2x1" placeholder="2x1, 3x5, günde 2 kez 1" /></div>
        <div><label for="hs-kutu-baslangic">Başlangıç</label><input id="hs-kutu-baslangic" name="baslangic" type="date" value="${UI.bugun()}" /></div>`,
      hesapla(form) {
        const r = Hesap.kutuBitis({ kutuIcerik: sayi(form, 'kutuIcerik'), kutuAdedi: sayi(form, 'kutuAdedi'), kullanim: form.kullanim.value, baslangic: form.baslangic.value || undefined });
        return sonucHtml(r, [
          ['Günlük kullanım', `${f(r.gunluk)}`],
          ['Yeter', `${r.gun} gün`],
          ['Tahmini bitiş', r.bitis && new Date(r.bitis + 'T00:00:00').toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })],
          r.artan ? ['Artan', `${f(r.artan)}`] : null
        ]);
      }
    },
    {
      id: 'sise',
      baslik: 'Şişe kaç gün yeter?',
      form: () => `
        <div><label for="hs-sise-ml">Şişe hacmi (ml)</label><input id="hs-sise-ml" name="siseMl" type="text" inputmode="decimal" data-sayi-alan="2" value="150" /></div>
        <div><label for="hs-sise-doz">Tek doz (ml)</label><input id="hs-sise-doz" name="tekDozMl" type="text" inputmode="decimal" data-sayi-alan="3" data-kesin step="0.5" value="5" /></div>
        <div><label for="hs-sise-kez">Günde kaç kez</label><input id="hs-sise-kez" name="gundeKez" type="number" value="3" /></div>
        <div><label for="hs-sise-gun">Tedavi süresi (gün, isteğe bağlı)</label><input id="hs-sise-gun" name="tedaviGun" type="number" value="10" /></div>`,
      hesapla(form) {
        const r = Hesap.siseYeter({ siseMl: sayi(form, 'siseMl'), tekDozMl: sayi(form, 'tekDozMl'), gundeKez: sayi(form, 'gundeKez'), tedaviGun: sayi(form, 'tedaviGun') });
        return sonucHtml(r, [['Günlük', `${f(r.gunluk_ml)} ml`], ['Bir şişe yeter', `${f(r.yeter_gun)} gün`], r.gereken_sise ? ['Tedavi için gereken', `${r.gereken_sise} şişe`] : null]);
      }
    },
    {
      id: 'vki',
      baslik: 'Vücut kitle indeksi ve vücut yüzey alanı',
      form: () => `
        <div><label for="hs-vki-kilo">Kilo (kg)</label><input id="hs-vki-kilo" name="kilo" type="text" inputmode="decimal" data-sayi-alan="3" data-kesin step="0.1" value="70" /></div>
        <div><label for="hs-vki-boy">Boy (cm)</label><input id="hs-vki-boy" name="boyCm" type="text" inputmode="decimal" data-sayi-alan="2" value="170" /></div>`,
      hesapla(form) {
        const r = Hesap.vki({ kilo: sayi(form, 'kilo'), boyCm: sayi(form, 'boyCm') });
        return sonucHtml(r, [['VKİ', `${f(r.vki)} kg/m² · ${r.sinif}`], ['Vücut yüzey alanı (Mosteller)', `${f(r.vya_m2)} m²`]]);
      }
    },
    {
      id: 'kkl',
      baslik: 'Kreatinin klirensi (Cockcroft-Gault)',
      form: () => `
        <div><label for="hs-kkl-yas">Yaş</label><input id="hs-kkl-yas" name="yas" type="number" value="70" /></div>
        <div><label for="hs-kkl-kilo">Kilo (kg)</label><input id="hs-kkl-kilo" name="kilo" type="text" inputmode="decimal" data-sayi-alan="3" data-kesin value="65" /></div>
        <div><label for="hs-kkl-kreatinin">Serum kreatinin (mg/dl)</label><input id="hs-kkl-kreatinin" name="kreatinin" type="text" inputmode="decimal" data-sayi-alan="3" data-kesin step="0.01" value="1.1" /></div>
        <div><label><input type="checkbox" name="kadin" /> Kadın</label></div>`,
      hesapla(form) {
        const r = Hesap.kreatininKlirensi({ yas: sayi(form, 'yas'), kilo: sayi(form, 'kilo'), kreatinin: sayi(form, 'kreatinin'), kadin: form.kadin.checked });
        return sonucHtml(r, [['Klirens', `${f(r.klirens)} ml/dk`], ['Böbrek fonksiyonu', r.evre]]) + '<p class="form-ipucu">Böbrekten atılan ilaçlarda doz ayarı için KÜB\'deki klirens tablosuna bakın.</p>';
      }
    },
    {
      id: 'kar',
      baslik: 'Mal fazlası ile maliyet ve kâr',
      form: () => `
        <div><label for="hs-kar-alis">Alış birim fiyatı</label><input id="hs-kar-alis" name="alis" type="text" inputmode="decimal" data-sayi-alan="4" step="0.01" value="110" /></div>
        <div><label for="hs-kar-adet">Adet</label><input id="hs-kar-adet" name="adet" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" value="10" /></div>
        <div><label for="hs-kar-mf">Mal fazlası (MF)</label><input id="hs-kar-mf" name="mf" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" value="1" /></div>
        <div><label for="hs-kar-satis">Satış fiyatı</label><input id="hs-kar-satis" name="satis" type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" value="150" /></div>
        <div><label for="hs-kar-kdv">KDV %</label><input id="hs-kar-kdv" name="kdvOrani" type="text" inputmode="decimal" data-sayi-alan="2" value="10" /></div>
        <div><label><input type="checkbox" name="alisKdvDahil" checked /> Alış fiyatı KDV dahil</label></div>`,
      hesapla(form) {
        const r = Hesap.maliyetKar({ alis: sayi(form, 'alis'), adet: sayi(form, 'adet'), mf: sayi(form, 'mf'), satis: sayi(form, 'satis'), kdvOrani: sayi(form, 'kdvOrani') ?? 10, alisKdvDahil: form.alisKdvDahil.checked });
        return sonucHtml(r, [
          ['Gerçek birim maliyet', tl(r.birim_maliyet)],
          ['Birim maliyet (KDV hariç)', tl(r.birim_maliyet_kdv_haric)],
          ['MF kazancı', `%${f(r.mf_kazanci_yuzde)}`],
          r.kar != null ? ['Birim kâr (KDV hariç)', tl(r.kar)] : null,
          r.kar_marji_yuzde != null ? ['Kâr marjı', `%${f(r.kar_marji_yuzde)}`] : null
        ]);
      }
    }
  ];

  const view = {
    async render(container) {
      container.innerHTML = `
        <p class="form-ipucu" style="margin-top:0">Hesaplar yardımcıdır. Doz kararında ilacın KÜB'ü ve hekim/eczacı değerlendirmesi esastır; hazır ayarlardaki değerleri kendi kaynağınıza göre değiştirebilirsiniz.</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:16px">
          ${KARTLAR.map((k) => `<div class="card"><h3 style="margin-top:0">${k.baslik}</h3><form data-kart="${k.id}"><div class="form-grid">${k.form()}</div></form><div class="hesap-sonuc" data-sonuc="${k.id}" style="margin-top:10px"></div></div>`).join('')}
        </div>`;
      for (const k of KARTLAR) {
        const form = container.querySelector(`form[data-kart="${k.id}"]`);
        const hedef = container.querySelector(`[data-sonuc="${k.id}"]`);
        // Okunamayan bir sayı varken eksik ya da varsayılan değerle sonuç gösterilmez
        const guncelle = () => {
          hedef.innerHTML = [...form.elements].some(SayiAlani.hatali) ? `<p class="form-ipucu">${UI.esc(WebDil.t('Okunamayan sayıyı düzeltin'))}</p>` : k.hesapla(form);
        };
        if (k.bagla) k.bagla(form);
        form.addEventListener('submit', (e) => e.preventDefault());
        form.addEventListener('input', guncelle);
        form.addEventListener('change', guncelle);
        guncelle();
      }
    }
  };
  Views.hesaplamalar = view;
})();
