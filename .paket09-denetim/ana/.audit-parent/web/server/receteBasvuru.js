// Recete Kontrol basvuru sayfalarinin hazir kayitlari.
// Genel bilgiden, sade Turkceyle yazildi; resmi SGK metni DEGILDIR ve DOGRULANMAMISTIR.
// Medula uyari kodlari kasten bos birakildi: eczaci kendi ekraninda gordugu kodu ve mesaji yazar.
// "kod" sabittir: guncellemede yalnizca eksik olanlar eklenir, eczacinin duzeltmeleri korunur.
const { BASLANGIC_KURALLARI } = require('./receteKontrol');

const MEDULA_UYARILARI = [
  { kod: 'm-recete-suresi', baslik: 'Reçetenin karşılanma süresi geçmiş', metin: 'Reçete tarihini ve bugünü karşılaştırın. Hafta sonu ve resmi tatilleri sayın; SUT’taki istisnaları (ör. raporlu, uzun süreli tedavi) kontrol edin. Süre geçmişse hastayı hekime yönlendirin.' },
  { kod: 'm-rapor-yok', baslik: 'Rapor bulunamadı ya da süresi bitmiş', metin: 'Hastanın e-raporunu Medula’dan sorgulayın: rapor numarası, bitiş tarihi ve raporda yazan etken madde reçetedekiyle aynı mı? Rapor bitmişse yenilenmesi gerekir.' },
  { kod: 'm-rapor-doz', baslik: 'Reçetedeki doz rapordaki dozdan fazla', metin: 'Kullanım şeklini (ör. 2x1) rapordaki dozla karşılaştırın. Fark varsa hekimden düzeltme isteyin; kutu sayısının tedavi süresine uyduğuna bakın.' },
  { kod: 'm-tani-uyum', baslik: 'Tanı ile ilaç uyuşmuyor', metin: 'Reçetedeki ICD-10 tanısının ilacın endikasyonuna ve ilgili SUT maddesine uyduğunu kontrol edin. Reçete Kontrol’de tanıyı girip SUT listeleriyle yeniden kontrol edebilirsiniz.' },
  { kod: 'm-odeme-listesi', baslik: 'İlaç ödeme listesinde yok ya da pasif', metin: 'İlacın SGK ödeme listesinde (EK-4/A) aktif olup olmadığına Sistem → SUT / ICD-10 ekranından bakın. Pasifse eşdeğerini önerin.' },
  { kod: 'm-provizyon', baslik: 'Hasta provizyonu alınamadı', metin: 'Hastanın kimlik numarasını, sigortalılık (müstehaklık) durumunu ve kurum bilgisini kontrol edin. Sorun sürerse hastayı kurumuna yönlendirin.' },
  { kod: 'm-erken-alim', baslik: 'İlaç erken alınıyor (önceki kutu bitmemiş)', metin: 'Hastanın aynı ilacı en son ne zaman aldığına ve önceki kutunun kaç gün yettiğine bakın (ilaç bitiş hatırlatmaları). Doz artmışsa yeni reçete/rapor gerekebilir.' },
  { kod: 'm-fiyat-farki', baslik: 'Eşdeğer fiyat farkı var', metin: 'Hastaya fiyat farkını söyleyin ve eşdeğer ilaçları SUT ekranından gösterin. Hasta farkı ödemek istemezse eşdeğer verin.' }
];

// Branş listesi hazir recete kurallarindaki branslardan uretilir; kurallar degisince elle guncellenir
const BRANS_RAPOR = BASLANGIC_KURALLARI.filter((k) => k.branslar).map((k) => ({
  kod: 'b-' + k.kod,
  baslik: k.ad.replace(/ raporu$/, ''),
  metin: `Raporu yazabilecek branşlar (hazır kuraldaki liste): ${k.branslar}.${k.icd ? ` İlgili tanılar: ${k.icd}.` : ''} Geçerli SUT maddesini kontrol edip düzeltin.`
}));

const BASLANGIC = [...MEDULA_UYARILARI.map((x) => ({ ...x, tur: 'medula_uyari' })), ...BRANS_RAPOR.map((x) => ({ ...x, tur: 'brans_rapor' }))];

const TURLER = { medula_uyari: 'Medula uyarıları', brans_rapor: 'Hangi branş hangi raporu yazar' };

module.exports = { BASLANGIC, TURLER };
