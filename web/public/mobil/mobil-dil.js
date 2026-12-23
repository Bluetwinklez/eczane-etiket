// Eczam Mobil — arayuz dili (Turkce / Ingilizce).
// Ekranlar Turkce yazilmistir; Ingilizce secildiginde DOM'a eklenen metinler sozluk ve kurallarla cevrilir.
// Sunucudan gelen icerik (urun adlari, musteri adlari) cevrilmez. Dil degisince sayfa yeniden yuklenir.
(() => {
  'use strict';
  const ANAHTAR = 'eczam:web:dil';
  const DILLER = ['tr', 'en'];
  const oku = () => {
    try {
      const v = localStorage.getItem(ANAHTAR);
      if (DILLER.includes(v)) return v;
      if (localStorage.getItem('eczanem:dil') === 'en') return 'en';
    } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
    return 'tr';
  };
  const dil = oku();
  document.documentElement.lang = dil;

  const SOZLUK = {
    'Bu parti geri çağrıldı. Satılamaz, kutuyu ayırın!': 'This batch has been recalled. It cannot be sold; set the box aside!',
    'Geri çağrılan kutu satılmış': 'A recalled box has been sold',
    'Açık geri çağırma satışı durduruyor': 'An open recall is blocking sales',
    'Görevler ekranına da yazıldı.': 'It has also been added to Tasks.',
    'Müşteriye ulaşıp kutuyu geri alın; bitince görevi tamamlayın': 'Contact the customer and take the box back, then complete the task',
    'Sabah İTS stok kontrolünde yeni fark': 'New difference in the morning ITS stock check',
    'Kaydedilmiş İTS listesi eski': 'The saved ITS list is outdated',
    'Kronik ilaç takvimi': 'Chronic medicine calendar',
    'Düzenli hastalar': 'Regular patients', 'Bütün tahminler': 'All estimates',
    'Bugün neye bakalım?': 'What would you like to check?', 'Miadı yaklaşanlar': 'Expiring soon',
    'Bir rapor seçin veya “Parol stokta var mı?” gibi bir soru sorun.': 'Choose a report or ask a question about stock.',
    'Raporlar Eczam’da hazırlanır. Dış yorum için yalnızca özet paylaşılır. Hasta bilgisi yazmayın.': 'Reports are prepared in Eczam. Only summaries are shared for external analysis. Do not enter patient details.',
    'Satış özeti': 'Sales summary', 'Fatura özeti': 'Invoice summary', 'Yeni sohbet': 'New chat',
    'Bir soru yazın…': 'Ask a question…', 'Sesli sor': 'Voice input', 'Faturaları aç': 'Open invoices',
    'Eczam · Salt okunur': 'Eczam · Read only', 'Sohbet': 'Chat', 'Yanıt hazırlanıyor': 'Preparing a response',
    'Tema': 'Theme', 'Cihaz teması': 'Device theme', 'Aydınlık': 'Light', 'Karanlık': 'Dark',
    'Tema tercihi kaydedilemedi': 'Could not save the theme preference',
    'Sunucu seçim ekranı açılsın mı? Bu iPhone’daki sunucu bildirimleri kapatılır.': 'Open server selection? Server notifications on this iPhone will be turned off.',
    'Satış tamamlanıyor…': 'Completing sale…',
    'İndirim (%)': 'Discount (%)', 'İndirimli satış için sunucu bağlantısı gerekir.': 'Discounted sales require a server connection.',
    'Kör kasa kapanışı': 'Blind till close', 'Web kasa kapanışını aç': 'Open till close in the web panel',
    'Bekleyen fatura gönderildi': 'Pending invoice sent',
    'Fatura onaylandı': 'Invoice approved',
    'Fatura stoğa alındı': 'Invoice added to stock',
    'Cihazdaki kalem taslağı silinemedi.': 'Could not delete the line draft on this device.',
    'Cihazdaki kalem taslağı okunamadı.': 'Could not read the line draft on this device.',
    'Ürün adı gerekli': 'Product name is required',
    'Sayfa döndürülemedi': 'Could not rotate the page',
    'PDF sayfaları hazırlanıyor…': 'Preparing PDF pages…',
    'Özgün PDF saklanamayacak (en çok 3 dosya, toplam 10 MB); yalnız sayfa görüntüleri gönderilecek': 'The original PDF cannot be stored (up to 3 files, 10 MB total); only the page images will be sent',
    'Gönderildi; PDF metin katmanından okunan kalemleri web panelinde kontrol edin': 'Sent; check the lines read from the PDF text layer in the web panel',
    'Gönderildi; yerel OCR ile okunan kalemleri web panelinde kontrol edin': 'Sent; check the lines read with local OCR in the web panel',
    'Gönderildi; belge yapay zekâya gönderilmedi. Web panelde yerel OCR ile okuyun ya da onay verin': 'Sent; the document was not sent to AI. Read it with local OCR in the web panel or give consent',
    'Cariye işle': 'Post to supplier account',
    'Fatura tutarı tedarikçinin hesabına borç olarak yazılır.': 'The invoice total is recorded as a debt on the supplier\'s account.',
    'Cariye işlendi': 'Posted to supplier account',
    'Stok girişini geri al': 'Reverse stock entry',
    'Faturayla girilen stok ve bağlı tedarikçi borcu ters kayıtla geri alınır.': 'The stock entered with the invoice and the linked supplier debt are reversed with an opposite entry.',
    'Stok girişi geri alındı': 'Stock entry reversed',
    'İptal et': 'Cancel',
    'Faturayı iptal et': 'Cancel the invoice',
    'Fatura iptal edilir; belge silinmez, iptal gerekçesiyle saklanır.': 'The invoice is cancelled; it is not deleted and is kept with the cancellation reason.',
    'Fatura iptal edildi': 'Invoice cancelled',
    'Yeniden kontrol et': 'Check again',
    'Çevrimdışına hazırla': 'Prepare for offline use',
    'Raf sayımı': 'Shelf count',
    'Okutmaya başla': 'Start scanning',
    'Raf veya bölüm adı': 'Shelf or section name',
    'Sayımı başlat': 'Start count',
    'Bitir ve kaydet': 'Finish and save',
    'Duraklat': 'Pause',
    'Zaten okundu': 'Already scanned',
    'Seri numarasız': 'No serial number',
    'Sistemde yok': 'Not in system',
    'SKT geçmiş': 'Expired',
    'SKT belirsiz': 'Unknown expiry',
    'Karekoddaki tarih eksik veya geçersiz': 'Barcode date is missing or invalid',
    'İncelenecek karekod': 'Code to review',
    'Kontrol kayıtları': 'Readings to review',
    'Stok onayından önce SKT uyarılarını inceleyin.': 'Review expiry warnings before approving stock.',
    'SKT uyarılarını ve kullanılabilir adetleri kontrol ederek stok farklarını onaylayın.': 'Review expiry warnings and usable quantities before approving stock adjustments.',
    'Sayılan kutu': 'Boxes counted',
    'Taslaklara dön': 'Back to drafts',
    'Bu telefondaki taslaklar': 'Drafts on this phone',
    'Farkları onayla ve stoğu güncelle': 'Approve differences and update stock',
    'Adedi düzelt': 'Correct quantity',
    'Doğru adet': 'Correct quantity',
    'Gerekçe': 'Reason',
    'Okunan kutular': 'Scanned boxes',
    'Sayım sonucu': 'Count result',
    'Kamera izni verilmedi.': 'Camera permission denied.',
    'Tekrar dene': 'Try again',
    'Kaydedildi': 'Saved',
    'Gönderiliyor': 'Sending',
    'Sayılmayan': 'Not counted',
    'Katalogda yok': 'Not in catalogue',
    'Onaylı': 'Confirmed', 'Bekleyen': 'Pending', 'Tekrar': 'Duplicate', 'Kontrol': 'Review', 'Onaylı kutu': 'Confirmed boxes',
    'Telefona kayıt bekliyor': 'Waiting to be saved on this phone', 'Telefona kaydedildi': 'Saved on this phone',
    'onay bekliyor': 'awaiting confirmation', 'Sayıldı': 'Counted',
    'Başka telefonda sayılmış': 'Counted on another phone', 'Karekod okunamadı': 'Data Matrix could not be read',
    'Sayım kapsamı dışında': 'Outside the count scope', 'Kutu onayı doğrulanamadı': 'Box confirmation could not be verified',
    'Telefona kaydedilemedi': 'Could not save on this phone', 'Telefona kalıcı kayıt yok': 'Persistent phone storage is unavailable',
    'Telefona kaydediliyor': 'Saving on this phone', 'Sunucu onayı bekleniyor': 'Awaiting server confirmation', 'Bekleyen kutu yok': 'No pending boxes',
    'Sunucu yanıt vermiyor · telefonda': 'Server not responding · saved on phone',
    'Sunucu yanıt vermiyor': 'Server not responding',
    'Sunucu yanıtı bekleniyor': 'Waiting for server response',
    'Sunucu yanıtı doğrulanmadı': 'Server response not yet verified',
    'Bu tarayıcıda kalıcı telefon depolaması kapalı. Veri kaybını önlemek için tarama durduruldu.': 'Persistent phone storage is unavailable in this browser. Scanning stopped to prevent data loss.',
    'bu rafta sayım yapıyor.': 'is currently counting this shelf.',
    'Başka bir çalışan': 'Another staff member',
    'Telefon depolama alanı dolu. Yer açıp Tekrar dene düğmesine basın.': 'Phone storage is full. Free up space and tap Try again.',
    'Okuma telefona kalıcı kaydedilemedi. Veri kaybını önlemek için tarama durduruldu.': 'Could not permanently save the scan on this phone. Scanning stopped to prevent data loss.',
    'Gönderilmemiş kayıtlar var': 'Unsent records pending',
    'Şimdi gönder ve çık': 'Send now and sign out',
    'Kayıtları telefonda saklayarak çık': 'Keep records on this phone and sign out',
    'Raf taslaklarını incele': 'Review shelf drafts',
    'Bekleyen raf taslaklarını incele': 'Review pending shelf drafts',
    'Bu hesabın ve şubenin kaydı': 'Belongs to this account and branch',
    'Bazı kayıtlar sunucuya gönderilemedi; telefonda saklanıyor': 'Some records could not be sent; kept safely on this phone',
    'Odakla': 'Focus',
    'Fener': 'Torch',
    'Yeni raf / bölüm': 'New shelf / section',
    'Bu kutu zaten sayıldı': 'This box was already counted',
    'Seri numaralı sayım': 'Serial number count',
    "Telefon bildirimi kaydedilemedi.": "Could not register for phone notifications.",
    "Bildirim iznini iPhone Ayarları’ndan açın.": "Allow notifications in iPhone Settings.",
    "Bu iPhone’da bildirimleri aç": "Enable notifications on this iPhone",
    "Bu iPhone’da bildirimleri kapat": "Disable notifications on this iPhone",
    "Bu telefonda bildirimleri aç": "Enable notifications on this phone",
    "Bu telefonda bildirimleri kapat": "Disable notifications on this phone",
    "Bildirim iznini telefonun Ayarlar bölümünden açın.": "Allow notifications in the phone Settings.",
    "Bu bilgisayarda Android telefon bildirimi henüz kurulmamış.": "Android phone notifications are not set up on this computer yet.",
    "Bu uygulama sürümünde telefon bildirimi yok.": "This app version does not include phone notifications.",
    "Telefon bildirimi için uygulamayı güncelleyin ve bilgisayarın QR koduyla bağlanın.": "For phone notifications, update the app and connect with the computer’s QR code.",
    "Sunucu seçim ekranı açılsın mı? Bu telefondaki sunucu bildirimleri kapatılır.": "Open server selection? This server’s notifications on this phone will be turned off.",
    "Bildirim tercihleri kaydedildi": "Notification preferences saved",
    "Bildirim tercihlerini kaydet": "Save notification preferences",
    "İlaç hatırlatmaları": "Medication reminders",
    "Toplu ürün bilgisi": "Bulk product information",
    "Fatura okuma": "Invoice scanning",
    "Telefon bildirimleri": "Phone notifications",
    'Bağlantı açılamadı': 'Could not open the link',
    'Kamera açılamadı. Barkodu elle yazabilirsiniz.': 'Could not open the camera. Enter the barcode manually.',
    // Gezinme ve basliklar
    'Özet': 'Summary', 'Satış': 'Sales', 'Tara': 'Scan', 'Ürünler': 'Products', 'Bildirim': 'Alerts', 'Bildirimler': 'Notifications',
    'Profil': 'Profile', 'Eczane Özeti': 'Pharmacy Summary', 'Stok & Satış': 'Stock & Sales', 'Ana gezinme': 'Main navigation',
    'Geri': 'Back', 'Eczam ana sayfa': 'Eczam home', 'Yükleniyor…': 'Loading…', 'Eczam Mobil': 'Eczam Mobile', 'Eczam Mobil 1.0': 'Eczam Mobile 1.0',
    'Eczam Mobil için JavaScript gerekir.': 'Eczam Mobile needs JavaScript.',
    // Giris
    'Eczanenizi cebinizden izleyin.': 'Keep an eye on your pharmacy from your pocket.', 'Kullanıcı adı': 'Username', 'Şifre': 'Password', 'Giriş Yap': 'Sign in', 'Demo hesabıyla gir': 'Sign in with the demo account',
    'Yeni şifre belirleyin': 'Set a new password', 'Mevcut şifre': 'Current password', 'Yeni şifre': 'New password', 'Şifreyi Değiştir': 'Change password',
    'Güvenliğiniz için devam etmeden şifrenizi değiştirmelisiniz (en az 8 karakter, harf ve rakam).': 'For your security you must change your password before continuing (at least 8 characters, letters and digits).',
    'Şifre değiştirildi': 'Password changed', 'Şifre değiştir': 'Change password', 'Şifremi değiştir': 'Change my password',
    'Kullanıcı adı veya şifre hatalı': 'Wrong username or password', 'Kullanıcı adı ve şifre gerekli': 'Username and password are required',
    'Mevcut şifre hatalı': 'Current password is wrong', 'Şifre hatalı': 'Wrong password', 'Yeni şifre mevcut şifreyle aynı olamaz': 'The new password cannot be the same as the current one',
    'Oturum sona erdi': 'Session expired', 'Sunucuya ulaşılamıyor': 'Cannot reach the server', 'Bir hata oluştu': 'Something went wrong',
    // Yeni ana sayfa ve yapay zeka asistani
    'Günaydın': 'Good morning', 'İyi günler': 'Good afternoon', 'İyi akşamlar': 'Good evening', 'İyi geceler': 'Good night',
    'İlaç, barkod veya etken madde ara': 'Search medicine, barcode or ingredient', 'Barkod tara': 'Scan barcode',
    'Bugünün satışı': "Today's sales", 'Bu haftanın satışı': "This week's sales", 'Bu ayın satışı': "This month's sales", 'Satışa git': 'Go to sales',
    'Reçeteli ilaçlar': 'Prescription medicines', 'Reçetesiz ürünler': 'OTC products', 'Popüler ürünler': 'Popular products', 'Tümünü gör': 'See all',
    'Son 30 günde satış yok': 'No sales in the last 30 days', 'Öneriler': 'Suggestions', 'Asistan': 'Assistant',
    'Eczam Asistan': 'Eczam Assistant', 'Stok, satış ve ilaçlar hakkında yapay zekaya sorun': 'Ask the AI about stock, sales and medicines',
    'Yapay zeka asistanı': 'AI assistant', 'Stok, satış, SKT ve ilaçlar hakkında sorun.': 'Ask about stock, sales, expiry dates and medicines.',
    'Eczanenizin verisiyle yanıtlar': "Answers with your pharmacy's data", 'Claude ile': 'Powered by Claude', 'Bir şey sorun…': 'Ask anything…',
    'Asistana soru': 'Question for the assistant', 'Gönder': 'Send', 'Yazıyor': 'Typing',
    'Bugünün satış özeti': "Today's sales summary", 'Stoğu bitmek üzere olanlar': 'Running out of stock', "SKT'si yaklaşan ürünler": 'Expiring soon',
    'Bu hafta en çok satanlar': 'Best sellers this week', 'Parol stokta var mı?': 'Is Parol in stock?',
    'Asistan için internet bağlantısı gerekiyor.': 'The assistant needs an internet connection.',
    'Yapay zeka asistanı henüz bağlanmadı. Yönetici, web panelinde Sistem → Yapay Zeka Bağlantısı bölümünden bağlayınca açılır.': 'The AI assistant is not connected yet. It turns on once an admin connects it in the web panel under System → AI Connection.',
    'Toplam fiyat': 'Total price', 'Stokta': 'In stock', 'Arttır': 'Increase', 'Adet': 'Quantity',
    "Sorularınız ve yanıt için gereken stok/satış özetleri Anthropic'e (Claude) gönderilir. Müşteri adı, telefon, TC veya reçete bilgisi yazmayın.": 'Your questions and the stock/sales summaries needed to answer them are sent to Anthropic (Claude). Do not type customer names, phone numbers, national ID or prescription details.',
    "Sorularınız ve yanıt için gereken stok/satış özetleri OpenAI'a (ChatGPT) gönderilir. Müşteri adı, telefon, TC veya reçete bilgisi yazmayın.": 'Your questions and the stock/sales summaries needed to answer them are sent to OpenAI (ChatGPT). Do not type customer names, phone numbers, national ID or prescription details.',
    'ChatGPT ile': 'Powered by ChatGPT',
    'Fotoğraf ekle': 'Add photo', 'Fotoğraf çek veya yükle': 'Take or upload a photo', 'Fotoğraf yükleniyor…': 'Uploading photo…',
    'Ürün bilgisi': 'Product info', 'Ürün bilgisi yükleniyor…': 'Loading product info…', 'Ne için kullanılır?': 'What is it used for?', 'Nasıl kullanılır?': 'How to use', 'Nasıl etki eder?': 'How does it work?',
    'Dikkat edilecekler': 'Precautions', 'Yan etkiler': 'Side effects', 'Kimler kullanmamalı?': 'Who should not use it?', 'Etkileşimler': 'Interactions', 'Gebelik, çocuk ve yaşlılar': 'Pregnancy, children and elderly',
    'Saklama': 'Storage', 'Eczacı önerileri': 'Pharmacist tips', 'Satıştan önce hastaya sorun': 'Ask the patient before selling', 'Birlikte önerilebilir': 'Recommend together', 'Sık sorulan sorular': 'FAQ',
    'Sık görülen': 'Common', 'Hemen doktora başvurun': 'See a doctor immediately', 'Gebelik ve emzirme': 'Pregnancy and breastfeeding', 'Çocuk ve yaşlılar': 'Children and elderly',
    '📤 Hastaya gönder': '📤 Send to patient', '📄 Kullanma talimatı': '📄 Patient leaflet', '↻ Yeniden oluştur': '↻ Regenerate', '✨ Ürün bilgisini oluştur': '✨ Create product info', '✨ Yeniden dene': '✨ Try again',
    'Yaşlılarda dikkat': 'Caution in elderly', 'Yok': 'None',
    'Yapay zeka ile hazırlandı': 'Prepared with AI', 'Eczacı tarafından düzenlendi': 'Edited by pharmacist', 'Örnek içerik': 'Sample content', 'Kopyalandı; mesaja yapıştırabilirsiniz': 'Copied; paste it into a message', 'Paylaşılamadı': 'Could not share',
    'Bu ürün için ne işe yaradığı, nasıl kullanılacağı, yan etkileri ve satış önerileri henüz hazırlanmadı.': 'Usage, side effects and sales tips have not been prepared for this product yet.',
    '💡 Satış önerileri': '💡 Sales tips', 'Hastaya sorun': 'Ask the patient', 'Birlikte önerin': 'Also recommend', '📲 Hastaya kullanım notu gönder': '📲 Send usage note to patient',
    '+ Ekle': '+ Add',
    'Doğrulama kodu': 'Verification code', '6 haneli kod': '6-digit code', 'Doğrulama kodu hatalı': 'Wrong verification code', 'Doğrulama uygulamasındaki 6 haneli kodu girin': 'Enter the 6-digit code from your authenticator app',
    'Hatırlatma': 'Reminders', 'İlaç Hatırlatmaları': 'Refill Reminders', 'Hatırlatıldı': 'Reminded', 'Bu hafta biten ilaç yok 🎉': 'No refills due this week 🎉',
    'Gün sonu': 'End of day', 'Gün Sonu': 'End of Day', 'Bugünkü ciro': "Today's revenue", 'Kâr': 'Profit', 'Kasa': 'Till', 'En çok satanlar': 'Best sellers', 'Dikkat': 'Attention', '📤 Özeti paylaş (WhatsApp vb.)': '📤 Share summary (WhatsApp etc.)',
    'Fatura tara': 'Scan invoice', 'Fatura Tara': 'Scan Invoice', 'Sayfa çek': 'Take page photo', 'Galeriden': 'From gallery', 'Web panele gönder': 'Send to web panel',
    '📷 Sayfa çek': '📷 Take photo', '🖼 Galeriden': '🖼 From gallery', '▦ Karekodu ayrıca okut (önerilir)': '▦ Also scan the QR code (recommended)',
    "Faturanın her sayfasını düz ve aydınlık bir yerde, kenarları görünecek şekilde çekin. Web panele gönderince yapay zeka tüm kalemleri okuyup tabloya döker; Excel'e oradan aktarılır.": 'Photograph each page flat, in good light, with the edges visible. Once sent to the web panel, AI reads every line into a table you can export to Excel.',
    '✓ Fatura karekodu okundu: fatura no, tarih ve toplamlar kesin olarak alınacak.': '✓ Invoice QR code read: number, date and totals will be taken from it.',
    'Ödeme şekli': 'Payment type', 'Peşin': 'Cash', 'Vadeli': 'On credit', 'Haftalık': 'Weekly', 'Belirsiz': 'Unknown', 'Ödeme şekli kaydedildi': 'Payment type saved', 'Yaklaşan ödemeler': 'Upcoming payments', 'Gecikmiş': 'Overdue', 'Vadesi geçti': 'Past due', 'Vade': 'Due',
    'Son faturalar': 'Recent invoices', 'Henüz fatura yok': 'No invoices yet', 'Okunuyor…': 'Reading…', 'Okundu': 'Read', 'Kontrol et': 'Check', 'Okunamadı': 'Unreadable', 'Fiyat farkı': 'Price difference', 'Onaylandı': 'Approved', 'Elle girilecek': 'Enter manually',
    'Karekodu ayrıca okut (önerilir)': 'Also scan the QR code (recommended)', 'Karekod okundu': 'QR code read', 'Bu bir e-Fatura karekodu değil': 'This is not an e-invoice QR code', 'En fazla 6 sayfa': 'At most 6 pages',
    'Gönderildi; yapay zeka okuyor': 'Sent; AI is reading it', 'Gönderildi; kalemleri web panelde girin': 'Sent; enter the lines on the web panel', 'Gönderilemedi: bağlantıyı kontrol edin': 'Could not send: check your connection', 'Gönderiliyor…': 'Sending…',
    'Fotoğraf kaydedildi': 'Photo saved', 'Fotoğraf okunamadı': 'Could not read the photo', 'Fotoğraf yüklenemedi': 'Photo could not be uploaded',
    // Ozet
    'Bugün satışları hızlandıralım.': "Let's speed up today's sales.", 'Bugün': 'Today', 'Hafta': 'Week', 'Ay': 'Month',
    'Reçeteli': 'Prescription', 'İlaçlar': 'Medicines', 'Reçetesiz': 'Over-the-counter', 'Kritik stok': 'Low stock', 'ürün azaldı': 'products running low',
    'SKT uyarısı': 'Expiry alert', 'parti 30 gün içinde': 'batches within 30 days', 'Henüz satış yok': 'No sales yet', 'Hızlı işlemler': 'Quick actions',
    'Hızlı satış': 'Quick sale', 'Hızlı Satış': 'Quick Sale', 'Sepete ekle, sat': 'Add to cart, sell', 'Müşteriler': 'Customers', 'Veresiye, tahsilat': 'Credit & collections',
    'Mal kabul': 'Goods receipt', 'Mal Kabul': 'Goods Receipt', 'Gelen malı okut': 'Scan incoming goods', 'Siparişler': 'Orders', 'Durumları gör': 'See statuses',
    'Akıllı öneriler': 'Smart suggestions', 'Akıllı Öneriler': 'Smart Suggestions', 'Stok bitiş tahmini, SKT indirimi, gün sonu özeti': 'Stock-out forecast, expiry discounts, end-of-day summary',
    // Satis grafigi
    'Toplam satış': 'Total sales', 'Satış grafiği': 'Sales chart', 'Şubeler': 'Branches', 'Gün': 'Day',
    'Pzt': 'Mon', 'Sal': 'Tue', 'Çar': 'Wed', 'Per': 'Thu', 'Cum': 'Fri', 'Cmt': 'Sat', 'Paz': 'Sun',
    // Urunler / kart
    'Ürün, barkod veya etken madde ara': 'Search product, barcode or active ingredient', 'Ürün ara': 'Search products', 'Tümü': 'All', 'Kritik': 'Low', 'SKT yakın': 'Expiring', 'Stok': 'Stock', 'Fiyat': 'Price',
    'Raf': 'Shelf', 'Belirtilmemiş': 'Not set', 'Barkod': 'Barcode', 'Yeterli': 'OK', 'Stok yok': 'Out of stock', 'Reçete': 'Rx', 'Reçeteli ilaç': 'Prescription drug',
    'Gebelik/emzirme': 'Pregnancy/breastfeeding', 'Kontrendike': 'Contraindicated', 'Dikkatli kullanılmalı': 'Use with caution', 'Uyarı': 'Warning', 'Partiler': 'Batches', 'Partisiz': 'No batch',
    'Muadiller': 'Alternatives', 'İstek defterine ekle': 'Add to request book', 'Kapat': 'Close', 'Müşteri adı (istek defteri için):': 'Customer name (for the request book):', 'İstek defterine eklendi': 'Added to the request book',
    'Sayıma +1 ekle': 'Add +1 to count', 'Ürün bulunamadı': 'Product not found', 'Eşleşenler': 'Matches',
    // Tara
    'Karekod': 'Scan codes', 'Karekod menüsü': 'Barcode menu',
    'Karekod menüsü tercihi kaydedilemedi': 'Could not save the barcode menu preference',
    'Karekod yardımı': 'Barcode menu help', 'Yardım': 'Help',
    'Sayım için bir raf açın veya kaydedilen taslağa dönün. Ürün sorgusu ve Notlar’a aktarma ayrı işlemlerdir.': 'Open a shelf or resume a saved draft. Product lookup and sending codes to Notes are separate actions.',
    'Bağlı': 'Connected', 'Bağlantı kontrol ediliyor': 'Checking connection',
    'DEVAM EDEN SAYIM': 'COUNT IN PROGRESS', 'RAF TAMAMLANDI': 'SHELF COMPLETED', 'RAF SAYIMI': 'SHELF COUNT',
    'N onaylı · M bekliyor': 'N confirmed · M pending', 'N açık raf · M tamamlandı': 'N open · M completed',
    'Taramaya devam et': 'Resume scanning',
    'Yeni sayım başlat': 'Start new count', 'Açık sayıma katıl': 'Join open count', 'Yeni raf': 'New shelf', 'Raf özeti': 'Shelf summary',
    'Açık sayım yok': 'No open count', 'Sayım bilgisi alınamadı': 'Count information is unavailable',
    'Taramak için bir raf seçin.': 'Choose a shelf to scan.', 'Kutuları raflara göre sayın.': 'Count boxes by shelf.',
    'Sayımı eczacı başlatır.': 'The pharmacist starts the count.', 'Diğer işlemler': 'Other actions',
    'Ürün sorgula': 'Look up product', 'Stok, parti ve son kullanma tarihi': 'Stock, batch and expiry date',
    'Notlar’a aktar': 'Send to Notes', 'Kodları sayım dışında topla': 'Collect codes outside the count',
    'Raflarım': 'My shelves', 'Daha fazla işlem': 'More actions', 'Sayım geçmişi': 'Count history',
    'Yaklaşan SKT listesi': 'Upcoming expiries', 'Kontrol bekleyen ürünler': 'Products awaiting review',
    'Tarama ayarları': 'Scan settings', 'Tarama sesi': 'Scan sound', 'Tarama titreşimi': 'Scan vibration',
    'Ek özellikler': 'Optional features', 'Raf tarama geçmişi': 'Shelf scan history',
    'Son okutulan 10 kutu': 'Last 10 scanned boxes', 'Yanlış raf uyarısı': 'Wrong shelf warning',
    'Raf bazlı eksik ürün listesi': 'Missing products by shelf', 'Raf bazlı SKT raporu': 'Shelf expiry report',
    'Kalan raf sayısı': 'Remaining shelves', 'Tamamlanan raf yüzdesi': 'Shelves completed',
    'Tahmini kalan süre': 'Estimated time remaining', 'Çalışan bazlı ilerleme': 'Progress by employee',
    'Günlük sayım raporu': 'Daily stocktake report', 'Excel çıktısı': 'Excel export', 'PDF çıktısı': 'PDF export',
    'Yarım kalan sayımı kurtarma': 'Recover unfinished counts', 'Kurtarılacak taslak yok.': 'No drafts to recover.',
    'Otomatik ek taslak kaydı': 'Additional draft autosave', 'Uyarlanır kamera analizi': 'Adaptive camera analysis',
    'Ses ve titreşim özelleştirme': 'Customize sound and vibration', 'Sol elle kullanım': 'Left-handed controls',
    'Yüksek kontrastlı kamera': 'High-contrast camera', 'Bağlantı ve cihaz sağlığı': 'Connection and device health',
    'Okunamayan kutular için kontrol listesi': 'Checklist for unreadable boxes',
    'Sayım öncesi ve sonrası stok': 'Stock before and after the count', 'Hızlı yeniden sayım': 'Quick recount',
    'Sayım ilerlemesi': 'Stocktake progress', 'Bu görünüm kullanılamıyor.': 'This view is unavailable.',
    'Rapor günü': 'Report date', 'Raporu göster': 'Show report', 'Tamamlanan raf': 'Completed shelves',
    'Bu gün için sayım kaydı yok.': 'No count records for this date.', 'Henüz ilerleme kaydı yok.': 'No progress recorded yet.',
    'Kamera analiz hızı': 'Camera analysis speed', 'Pil tasarrufu': 'Battery saver', 'Ses düzeyi': 'Sound level',
    'Titreşim deseni': 'Vibration pattern', 'Duruma göre': 'By status', 'Tek kısa titreşim': 'One short vibration',
    'Açık manuel kontroller': 'Open manual checks', 'Kutu açıklaması': 'Box description',
    'Kontrol ekle': 'Add check', 'Henüz manuel kontrol yok.': 'No manual checks yet.',
    'Bir rafta en fazla 100 manuel kontrol olabilir.': 'A shelf can have up to 100 manual checks.',
    'Bu rafta tarama kaydı yok.': 'No scans for this shelf.', 'Sunucu yanıt verdi': 'Server responded',
    'Sunucu bağlantısı doğrulanmadı': 'Server connection unverified', 'Kamera hazır': 'Camera ready',
    'Kamera hazır değil': 'Camera unavailable', 'Yerel kayıt hatası': 'Local storage error',
    'Sayım başındaki stok': 'Opening stock', 'Sayılan adet': 'Counted quantity', 'Onaydan sonraki stok': 'Stock after approval',
    'İkinci sayım adedi': 'Recount quantity', 'İkinci sayımı kaydet': 'Save recount',
    'İkinci sayım incelemeye hazır.': 'The recount is ready for review.',
    'Otomatik': 'Auto', 'Hızlı': 'Fast', 'Hafif': 'Quiet', 'Normal': 'Medium', 'Güçlü': 'Loud', 'dakika': 'min',
    'Sessiz mod': 'Silent mode', 'Sesi aç': 'Unmute', 'Sessiz mod açık': 'Silent mode on', 'Ses ve titreşim açık': 'Sound and vibration on',
    'Varsayılan tarama modu': 'Default scan mode', 'Çoklu tarama': 'Multi-scan', 'Tekli tarama': 'Single scan', 'Manuel tarama': 'Manual scan',
    'Şimdi tara': 'Scan now', 'Tarama hazır': 'Ready to scan', 'Yakınlaştırma': 'Zoom',
    'Yakınlaştırma bu kamerada kullanılamıyor': 'Zoom is not supported on this camera',
    'Rafta N onaylı': 'N confirmed on shelf', 'Bu raftaki onaylı adet': 'Confirmed on this shelf',
    'Son okunan ürün ayrıntısı': 'Last scanned product details', 'Son işlemi geri al': 'Undo last scan',
    'Bu okumayı gerekçeli geri al': 'Undo this scan with reason', 'Geri al': 'Undo',
    'Geri alınacak okuma yok': 'No scan to undo', 'Onaylanmış kutuyu yalnızca yetkili geri alabilir': 'Only an authorised user can undo a confirmed box',
    'Geri alma gerekçesi en az 3 karakter olmalı': 'Reason must be at least 3 characters',
    'Onaylanmış kutu bilgisi eksik': 'Confirmed box details are missing', 'Okuma geri alınamadı': 'Could not undo scan',
    'İşlem geri alındı': 'Scan undone', 'ör. Yanlış raftan okutuldu': 'e.g. Scanned from wrong shelf',
    'Liste': 'List', 'Rafı bitir': 'Finish shelf', 'Devam et': 'Resume', 'Duraklatıldı': 'Paused',
    'Durum': 'Status', 'Ekle': 'Add', 'Elle kod': 'Manual code', 'Karekod veya barkodu elle girin': 'Enter QR or barcode manually',
    'Karekod veya barkodu yapıştırın ya da yazın.': 'Paste or type the Data Matrix or barcode.',
    'Bu arada kodları elle girebilirsiniz.': 'Meanwhile, you can enter codes manually.',
    'Işık düşük; feneri açın veya aydınlatın': 'Low light; turn on torch or brighten',
    'Parlama algılandı; açıyı hafifçe değiştirin': 'Glare detected; tilt slightly',
    'Görüntü bulanık; odaklamak için dokunun': 'Blurry image; tap to focus',
    'Çok hızlı hareket; telefonu yavaşlatın': 'Moving too fast; slow down',
    'Kod çok küçük; kutuya biraz yaklaşın': 'Code too small; move closer',
    'Raf sayımı kamerası': 'Shelf count camera', 'Kodları çerçeveye getirin': 'Point at the codes',
    'Raftaki kutuları birlikte gösterebilirsiniz; her kutu bir kez sayılır.': 'You can show multiple boxes together; each box is counted once.',
    'Henüz kayıtlı raf yok.': 'No saved shelves yet.', 'Henüz sayım geçmişi yok.': 'No previous counts.',
    'Son kayıt': 'Last saved', 'Tamamlandı': 'Completed', 'Sayım kapanmış': 'Count closed',
    'Gönderim bekliyor': 'Awaiting upload', 'Yarım kalan taslak': 'Unfinished draft',
    'Raf bulunamadı.': 'Shelf not found.', 'Gönderimi incele': 'Review upload', 'Rafı aç': 'Open shelf',
    'Sayım sonuçları': 'Count results', 'Açıklama': 'Description', 'Yeniden dene': 'Try again',
    'Ürün, barkod, seri veya parti ara': 'Search product, barcode, serial or batch',
    'Sayılan ürünler': 'Counted products', 'Filtre': 'Filter', 'Onaylanan': 'Confirmed',
    'Sistemde olmayan': 'Missing from catalog', 'SKT yaklaşan': 'Expiring soon', 'Serisiz': 'Without serial',
    'Kontrol bekleyen': 'Awaiting review', 'Kutu': 'Box', 'Parti': 'Batch', 'Seri': 'Serial',
    'N kutu gönderilmeyi bekliyor · Şimdi gönder': 'N boxes awaiting upload · Send now',
    'N onaylı kutu': 'N confirmed boxes', 'Kapanış kontrolü': 'Before finishing',
    'Bekleyen kutu': 'Pending boxes', 'Sayıma eklenmeyen tekrar': 'Duplicates excluded', 'İncelenecek kod': 'Codes to review',
    'Bekleyenleri gönder. Sunucu onayı gelince rafı kontrol et.': 'Send pending boxes and review the shelf after confirmation.',
    'Rafı bitirmeden önce açık kontrolleri inceleyin.': 'Review open issues before finishing the shelf.',
    'Raf bitince stok değişmez.': 'Finishing the shelf does not change stock.',
    'Rafı bitirmek için sunucuya bağlanın.': 'Connect to the server to finish this shelf.',
    'Bekleyenleri gönder': 'Send pending boxes', 'Sayımda kal': 'Keep counting', 'Raf tamamlandı': 'Shelf completed',
    'Raf kapanışı için sunucu onayı bekleniyor': 'Waiting for server confirmation to finish the shelf',
    'Bağlantı doğrulanamadı': 'Connection not verified', 'Raf kayıtları alınamadı': 'Could not load shelf records',
    'Bu filtreye uygun okuma yok.': 'No scans match this filter.',
    'Yeniden okut': 'Scan again', 'Gerekçeli inceleme': 'Review with reason', 'Karar': 'Decision',
    'Yetkiliye bırak': 'Send for authorised review', 'Yetkiliye iletildi': 'Sent for authorised review',
    'Yeniden sayıldı': 'Recounted', 'Sayıma alma': 'Exclude from count', 'İncelendi': 'Reviewed',
    'Kontrol kaydı bulunamadı': 'Review record not found', 'Raf işlemi sürüyor': 'Shelf operation in progress',
    'Gerekçe en az 3 karakter olmalı': 'Reason must be at least 3 characters',
    'Serisiz kutu adedini doğrula': 'Verify quantity for a barcode without a serial',
    'Adedi azalt': 'Decrease quantity', 'Adedi artır': 'Increase quantity', 'Adedi onayla': 'Confirm quantity',
    'Geri almadan önce bekleyen kutuları gönderin': 'Send pending boxes before undoing this scan',
    'İşlem geçmişi': 'Activity history', 'Bu rafta işlem geçmişi yok.': 'No activity history for this shelf.',
    'Geri alındı': 'Undone', 'Elle düzeltildi': 'Manually corrected', 'İşlem kimliği': 'Operation ID',
    'Şube': 'Branch', 'Kullanıcı': 'User', 'Cihaz': 'Device', 'Zaman': 'Time', 'Okuma zamanı': 'Scanned at',
    'Sunucuya ulaşma zamanı': 'Received by server at',
    'Sayım toplamını düzelt': 'Correct count total', 'Sayım toplamı': 'Count total',
    'Adet düzeltildi': 'Quantity corrected', 'Geçerli bir adet girin': 'Enter a valid quantity',
    'Raf adı veya etiket kodu': 'Shelf name or label code', 'Raf etiketini okut': 'Scan shelf label', 'Rafı aç ve tara': 'Open shelf and scan',
    'Raf etiketi okunamadı. Raf adını elle girebilirsiniz.': 'Could not read the shelf label. Type the shelf name instead.',
    'Raf etiketi bulunamadı.': 'Shelf label not found.',
    'Bir seferde yalnız bir raf etiketi okutun.': 'Scan one shelf label at a time.',
    'Yanlış raftaki ürün': 'Product on the wrong shelf',
    'Beklenen raf': 'Expected shelf',
    'Geçerli bir raf adı veya etiket kodu girin.': 'Enter a valid shelf name or label code.',
    'Bu raf başka bir telefonda açık veya o telefona atanmış.': 'This shelf is open or assigned on another phone.',
    'Bu raf sayımda zaten var.': 'This shelf already exists in the count.',
    'Bu raf sayımda zaten var. Raflarım ekranından açın.': 'This shelf already exists in the count. Open it from My shelves.',
    'Telefon kimliği kaydedilemedi.': 'Could not save the device ID.', 'Bu listede ürün yok': 'No products in this list', 'kutu': 'boxes',
    'Rafın yeniden sayılması gerekiyor': 'This shelf needs to be recounted',
    'Sorgu': 'Lookup', 'Sayım': 'Count', 'Kamera hazırlanıyor…': 'Starting camera…', 'Barkodu çerçeveye getirin': 'Place the barcode in the frame',
    'Barkod yazın veya karekod yapıştırın': 'Type a barcode or paste a QR code', 'Ara': 'Search',
    'Bu cihazda kamera kullanılamıyor. Barkodu elle yazabilirsiniz.': 'The camera is not available on this device. You can type the barcode.',
    'Açık sayım yok. Yeni bir sayım başlatılsın mı?': 'There is no open stock count. Start a new one?', 'Mobil sayım': 'Mobile count',
    // Bildirim
    '❄️ Soğuk zincir ölçümü gir': '❄️ Log cold-chain temperature', 'Soğuk zincir ölçümü': 'Cold-chain reading', 'Dolap': 'Fridge', 'Buzdolabı': 'Refrigerator', 'Sıcaklık (°C)': 'Temperature (°C)',
    'Kabul edilen aralık 2–8 °C.': 'Accepted range is 2–8 °C.', 'Kaydet': 'Save', 'Her şey yolunda! Bekleyen uyarı yok.': 'All good! No pending alerts.',
    'Bu hafta yeni stok uyarısı': 'New stock alerts this week', "SKT'si geçmiş parti": 'Expired batch', 'Elde stoğu olan, son kullanma tarihi geçmiş partiler; imha veya iade edin': 'Batches past their expiry date that are still in stock; destroy or return them',
    'Stoğu kritik sınırın altına düşen ürünler': 'Products below their critical stock level', '30 gün içinde SKT': 'Expires within 30 days',
    'Son kullanma tarihi yaklaşan partiler; önce bunları satın (FEFO)': 'Batches nearing expiry; sell these first (FEFO)', 'Soğuk zincir aralık dışı': 'Cold chain out of range',
    'Son 24 saatte 2-8 °C dışında ölçülen dolap sıcaklığı': 'Fridge temperature measured outside 2–8 °C in the last 24 hours', 'Bugün sıcaklık ölçülmedi': 'No temperature reading today',
    'Soğuk zincir dolabı için bugün kayıt girilmedi': 'No reading was entered today for the cold-chain fridge', 'Bugün doğum günü olan müşteri': 'Customer birthday today',
    'Kutlama mesajı gönderebilirsiniz (ileti izni olanlara)': 'You can send a greeting (to customers who opted in)', 'İlacı biten müşteri': 'Customer running out of medicine',
    '3 gün içinde bitecek/bitmiş kronik ilaçlar, henüz hatırlatılmadı': 'Chronic medicines ending within 3 days or already finished, not yet reminded', 'İstenen ürün geldi': 'Requested product arrived',
    'İstek defterindeki ürün stokta; müşteriye haber verin': 'A product from the request book is in stock; notify the customer', '30 günü geçen veresiye': 'Credit overdue by 30+ days', 'Taksiti geciken müşteri': 'Customers with overdue instalments', 'Okunamayan alış faturası': 'Unreadable purchase invoice', 'Fotoğraf ya da dosya okunamadı; yeniden okutun ya da elle girin': 'The photo or file could not be read; scan it again or enter it manually', 'Onay bekleyen alış faturası': 'Purchase invoice awaiting approval', 'Okunan ya da girilen, henüz kontrol edilip onaylanmamış faturalar': 'Invoices read or entered but not yet checked and approved', 'Stoğa alınmamış fatura': 'Invoice not received into stock', '2 günden uzun süredir onaylı ama stoğa alınmamış alış faturaları': 'Purchase invoices approved more than 2 days ago but not received into stock', 'Ödeme planında vadesi geçmiş, ödenmemiş taksiti olan müşteriler': 'Customers whose payment plan has an unpaid instalment past its due date',
    'Son tahsilattan (yoksa ilk borçtan) bu yana 30 günü geçen açık hesaplar': 'Open accounts more than 30 days past the last payment (or first debt)', 'Dünün kasası kapatılmadı': "Yesterday's till was not closed",
    'Dün satış yapıldı ama gün sonu kasa kapanışı yapılmadı': 'Sales were made yesterday but the end-of-day closing was not done', 'Açık devir notu': 'Open handover note',
    'Vardiya devir notlarında tamamlanmamış işler': 'Unfinished tasks in shift handover notes', 'Bugün nöbetçisiniz': 'You are on duty today', 'Nöbet takviminde bugün işaretli': 'Marked on the duty calendar for today',
    'Vadesi geçmiş fatura': 'Overdue invoice', 'Tedarikçi faturası ödeme günü geçti': 'Supplier invoice is past due', '7 gün içinde vadesi dolan fatura': 'Invoice due within 7 days', 'Yaklaşan tedarikçi ödemeleri': 'Upcoming supplier payments',
    'Teslim bekleyen transfer': 'Transfer awaiting delivery', 'Başka şubeden gönderilen, teslim alınmamış transferler': 'Transfers sent from another branch that were not received', 'Geciken sipariş': 'Late order',
    'Günü geçen SGK ödemesi': 'Overdue SGK payment', 'Beklenen ödeme günü geçti, para faturaya işlenmedi': 'The expected payment date has passed and no money was recorded on the invoice', 'Yeni SGK kesintisi': 'New SGK deduction', 'Son 7 günde kaydedilen, itiraz durumu işaretlenmemiş kesintiler': 'Deductions recorded in the last 7 days with no dispute status set', 'İtiraz süresi doluyor': 'Dispute period is ending', 'Ayarladığınız itiraz süresinin bitmesine 7 gün ya da daha az kalan kesintiler': 'Deductions with 7 days or less left of the dispute period you set', 'Kesilmemiş ek fatura': 'Supplementary invoice not issued', 'SGK ek fatura alacağı var, faturası henüz kesilmedi': 'There is a supplementary SGK receivable that has not been invoiced yet',
    'Medula reçetesi karar bekliyor': 'Medula prescription needs a decision', 'Reçete kasadaki satışla birebir eşleşmedi; satışa bağlayın ya da yeni satış yazın': 'The prescription does not exactly match the sale at the till; link it to the sale or record a new sale', '3 gündür teslim alınmamış bekleyen/gönderilmiş siparişler': 'Pending/sent orders not received for 3 days', "İTS bildirimi gönderilemedi": "ITS notification could not be sent", "5 kez denendi; hatayı okuyup düzeltin ve yeniden deneyin": "Tried 5 times; read the error, fix it and retry", "İTS reddetti": "Rejected by ITS", "Son 7 günde İTS'nin kabul etmediği kutular; karekodu ve ürünü kontrol edin": "Boxes ITS did not accept in the last 7 days; check the data matrix and the product", "Medula reçeteleri alınamadı": "Medula prescriptions could not be fetched", "Kendiliğinden alma başarısız oldu; bağlantı ekranından hatayı okuyun": "Automatic fetch failed; read the error on the connection screen", 'Açık emanet': 'Open deposit', 'Kapanmamış emanet ilaç kayıtları': 'Deposited-medicine records not yet closed',
    'Açık stok sayımı': 'Open stock count', 'Başlatılmış ama tamamlanmamış sayım': 'A count that was started but not completed',
    'Raporu bitmek üzere olan hasta': 'Patient whose prescription report is ending',
    'Fiyat listesiyle uyuşmayan ürün': 'Product not matching the price list',
    'Yüklenen fiyat listesindeki PSF satış fiyatından farklı; uygulayıp etiketleri yeniden basın': 'Retail price in the uploaded list differs from the selling price; apply it and reprint shelf labels',
    '15 gün içinde biten ilaç raporları; hastaya yenileme için haber verin': 'Drug reports ending within 15 days; remind the patient to renew',
    // Fatura bildirimleri (sunucu: faturaBildirimleri.js)
    'Fatura bildirimleri': 'Invoice notifications', 'Tümünü okundu say': 'Mark all as read', 'Vade hatırlatması': 'Due date reminder',
    'Telefon bildirimi kapalı olsa da fatura bildirimleri burada listelenir.': 'Invoice notifications are listed here even when phone notifications are off.',
    '15 gün önce': '15 days before', '7 gün önce': '7 days before', '3 gün önce': '3 days before', '1 gün önce': '1 day before', 'Vade günü': 'Due date',
    'Bildirim bulunamadı': 'Notification not found', 'Geçersiz bildirim tercihi': 'Invalid notification preference',
    'Yeni fatura yüklendi': 'New invoice uploaded', 'Fatura başarıyla okundu': 'Invoice read successfully', 'Fatura kontrol bekliyor': 'Invoice awaiting review',
    'Hatalı fatura': 'Faulty invoice', 'Mükerrer fatura': 'Duplicate invoice', 'Eksik teslimat': 'Short delivery', 'Fiyat artışı': 'Price increase',
    'Eksik iskonto': 'Missing discount', 'Eksik bedelsiz ürün': 'Missing free goods', 'Vade yaklaşıyor': 'Payment due soon', 'Vade geçti': 'Payment overdue',
    'Depo ekstresi uyuşmazlığı': 'Wholesaler statement mismatch', 'Stok fazlası': 'Excess stock', 'Yaklaşan son kullanma tarihi': 'Upcoming expiry date',
    'Ay sonu raporu hazırlandı': 'Month-end report ready',
    'E-postadan fatura alınamıyor': 'Cannot fetch invoices from email',
    'Çözüldü: e-posta kutusu yeniden okunuyor ya da ayar kapatıldı': 'Resolved: the mailbox is being read again or the setting was turned off',
    'E-posta kutusu art arda okunamadı; Ayarlar, Bağlantılar bölümünü kontrol edin': 'The mailbox could not be read several times in a row; check Settings, Connections',
    'Çözüldü: fatura artık kontrol beklemiyor': 'Resolved: the invoice no longer awaits review',
    'Çözüldü: fatura yeniden okundu, elle girildi ya da iptal edildi': 'Resolved: the invoice was re-read, entered manually or cancelled',
    'Çözüldü: aynı numaralı belgelerden biri iptal edildi ya da düzeltildi': 'Resolved: one of the documents with the same number was cancelled or corrected',
    'Çözüldü: eksik ürünler teslim alındı ya da fatura değişti': 'Resolved: the missing items were received or the invoice changed',
    'Çözüldü: alış maliyeti artık eşiğin altında ya da fatura değişti': 'Resolved: the purchase cost is below the threshold or the invoice changed',
    'Çözüldü: kampanya farkı artık görünmüyor': 'Resolved: the campaign difference no longer appears',
    'Çözüldü: fatura ödendi ya da vadesi değişti': 'Resolved: the invoice was paid or its due date changed',
    'Çözüldü: uyuşmazlık çözüldü olarak işaretlendi': 'Resolved: the mismatch was marked as resolved',
    'Çözüldü: stok satış hızına göre olağan düzeyde': 'Resolved: stock is at a normal level for the sales pace',
    'Vade günü: bugün': 'Due today', 'Vade yarın': 'Due tomorrow', 'Vade yaklaşıyor (3 gün içinde)': 'Payment due within 3 days',
    'Vade yaklaşıyor (7 gün içinde)': 'Payment due within 7 days', 'Vade yaklaşıyor (15 gün içinde)': 'Payment due within 15 days',
    'Tutar farkı': 'Amount difference', 'İşlem yönü farkı': 'Transaction direction differs', 'Yalnız depo ekstresinde var': 'Only on the wholesaler statement',
    'Yalnız bizim kayıtlarımızda var': 'Only in our records', 'Ödeme kaydı eksik': 'Payment record missing', 'İade kaydı eksik': 'Return record missing',
    'Ekstrede mükerrer satır': 'Duplicate line on the statement', 'Kayıtlarımızda mükerrer belge': 'Duplicate document in our records',
    'Birden çok aday; kontrol gerekli': 'Several candidates; review needed', 'İncelenecek': 'To review', 'Depoya bildirilecek': 'To report to wholesaler',
    'Yanıt bekleniyor': 'Awaiting reply', 'Düzeltme bekleniyor': 'Awaiting correction', 'Fotoğraf': 'Photo', 'e-Fatura XML': 'e-invoice XML', 'Elle giriş': 'Manual entry',
    'Tedarikçi okunamadı': 'Supplier unreadable', 'Belge no okunamadı': 'Document no. unreadable',
    'Okunan alanlar kontrol edilmeden onaylanmamalı': 'Do not approve before checking the fields that were read', 'Yeniden okutun ya da elle girin': 'Scan it again or enter it manually',
    'Aynı vergi no ve fatura no ile ikinci belge': 'Second document with the same tax no. and invoice no.',
    'Olası mükerrer: vergi no eksik; kontrol gerekli': 'Possible duplicate: tax no. missing; review needed',
    'Fatura henüz onaylanmadı; okunan değerleri kontrol edin': 'Invoice not approved yet; check the values that were read',
    'Kampanya koşulu ya da fatura doğrulanmadı; kontrol gerekli': 'Campaign terms or invoice not verified; review needed',
    'Bedelsiz adet okunamadı; kontrol gerekli': 'Free-goods quantity unreadable; review needed',
    'Vade tarihi girilmemiş; belge günü esas alındı, kontrol gerekli': 'No due date entered; the document date was used, review needed',
    'Rapor kesin': 'Report final', 'Rapor kontrol bekliyor; eksik ya da onaysız belge var': 'Report awaiting review; missing or unapproved documents',
    'Ürün stokta': 'Item in stock', 'İskonto kampanyaya göre eksik görünüyor': 'Discount appears short of the campaign', 'Olası iskonto farkı': 'Possible discount difference',
    // Profil
    'Sunucuya bağlı': 'Connected to server', 'Sürüm': 'Version', 'Bekleyen kayıtlar': 'Pending entries', 'Bağlantı gelince gönderilir': 'Sent when back online', 'Bağlantı': 'Connection',
    'Bekleyenleri şimdi gönder': 'Send pending entries now', 'Gizlilik politikası': 'Privacy policy', 'Gizlilik politikasını oku': 'Read the privacy policy', 'Sunucuyu değiştir': 'Change server',
    'Bu cihazdaki sunucu bağlantısı kaldırılsın ve farklı bir eczane sunucusu seçilsin mi?': 'Remove the server connection on this device and choose a different pharmacy server?',
    'Çıkış yap': 'Sign out', 'Hesabım ve veri silme': 'My account & data deletion', 'Hesap ve veri silme': 'Account & data deletion', 'Dil': 'Language', 'Türkçe': 'Türkçe', 'English': 'English',
    'Eczam Mobil, hesabınızı eczanenizin yöneticisi yönetir. Hesabınızın ve kişisel verilerinizin silinmesi için eczane yöneticinize başvurun (Web uygulaması → Kullanıcılar). Yönetici hesabı siler; satış kayıtları yasal saklama süresi boyunca anonim biçimde tutulur.':
      "Your account is managed by your pharmacy administrator. To have your account and personal data deleted, contact your pharmacy administrator (web app → Users). The administrator deletes the account; sales records are kept anonymously for the legally required period.",
    // Kuyruk / toast
    'Bağlantı yok: kayıt sıraya alındı': 'No connection: entry queued', 'Sıraya alındı': 'Queued', 'Çevrimdışı': 'Offline',
    // Hizli satis
    'Ürün adı veya barkod': 'Product name or barcode', 'Kamerayı aç/kapat': 'Toggle camera', 'Azalt': 'Decrease', 'Artır': 'Increase',
    'Sepet boş. Ürün arayın ya da barkod okutun.': 'The cart is empty. Search for a product or scan a barcode.', 'Nakit': 'Cash', 'Kart': 'Card', 'Veresiye': 'On credit', 'Müşteri': 'Customer',
    'Perakende': 'Walk-in', 'Veresiye için müşteri seçin': 'Pick a customer for credit sales', 'Seç': 'Pick', 'Değiştir': 'Change', 'Tahmini toplam': 'Estimated total',
    'Kampanya ve indirimler satışta uygulanır': 'Campaigns and discounts are applied at checkout', 'Satışı tamamla': 'Complete sale', 'Sepeti boşalt': 'Empty cart',
    'Satış tamamlandı ✓': 'Sale completed ✓', 'Toplam': 'Total', 'Yeni satış': 'New sale', 'Bugünün kasası kapatıldı; bu işlem kapanışa girmedi': "Today's till is closed; this entry is not in the closing", 'Reçeteli ürünler için bilgisayardaki satış ekranını kullanın.': 'For prescription items use the sales screen on the computer.',
    'Bu işlem için internet bağlantısı gerekir.': 'This action needs an internet connection.',
    // Musteriler
    'Müşteri ara': 'Search customers', 'Ad veya telefon ara': 'Search by name or phone', 'Ad veya telefon': 'Name or phone', 'Müşteri seç': 'Pick a customer', 'Müşteri bulunamadı': 'Customer not found',
    'Veresiye borcu': 'Credit balance', 'Toplam alacak': 'Total receivable', 'Puan': 'Points', 'Son hareketler': 'Recent activity', 'Borç': 'Debt', 'Tahsilat': 'Payment', 'Tahsilat al': 'Collect payment', 'Tahsilat ödeme şekli': 'Payment method', 'Havale/EFT': 'Bank transfer', 'Tahsilat geri alma': 'Payment reversal', 'Çek/senet': 'Cheque/note', 'Çek/senet geri alma': 'Cheque/note reversal', 'Çek/senet tahsilat': 'Cheque/note payments', 'Kasaya ve karta girmez': 'Not counted as cash or card', 'Yalnız nakit ve kartla alınan kısım kasa toplamına dahil': 'Only the cash and card part is included in the till total', 'Tahsilatın çek/senet kısmı': 'Cheque/note part of payments', 'Havale/EFT tahsilat': 'Bank transfer payments', 'Bankaya gelir, kasaya girmez': 'Goes to the bank, not the till', 'Havale/EFT dışındaki kısım nakit/kart toplamına dahil': 'The part other than bank transfer is included in cash/card', 'Tahsilatın havale/EFT kısmı': 'Bank transfer part of payments',
    'Bu müşteriye satış yap': 'Sell to this customer', 'Veresiye borcu olan müşteri yok 🎉': 'No customers with an outstanding balance 🎉', 'Geçerli bir tutar girin': 'Enter a valid amount', 'Telefon yok': 'No phone',
    // Siparisler
    'Açık': 'Open', 'Beklemede': 'Pending', 'Gönderildi': 'Sent', 'Teslim alındı': 'Received', 'İptal': 'Cancelled', 'Kısmi': 'Partial', 'Sipariş yok': 'No orders',
    'Mal kabul yap (teslim al)': 'Receive goods', 'Gönderildi olarak işaretle': 'Mark as sent', 'Gönderildi olarak işaretlendi': 'Marked as sent', 'Siparişlere git': 'Go to orders',
    'Bu ekran eczacı ve yöneticiler içindir.': 'This screen is for pharmacists and administrators.',
    // Mal kabul
    'Gelen ürünü barkodla okutun ya da arayın; adet, SKT ve parti girin.': 'Scan or search the incoming product; enter quantity, expiry and batch.', 'Henüz ürün eklenmedi.': 'No products added yet.',
    'Kampanya, SKT’den 7 gün önce veya parti stoğu bitince sona erer. Oluşturulsun mu?': 'The campaign ends seven days before expiry or when the batch sells out. Create it?',
    'Kampanya oluşturuldu': 'Campaign created', 'Raf etiketini önizle': 'Preview shelf label',
    'Soğuk zincir uyarısı': 'Cold chain alert',
    'Çevrimdışı katalog': 'Offline catalog',
    'Satış kuyruğa alındı. Bağlantı gelene kadar satış tamamlanmış sayılmaz.': 'Sale queued. It is pending until you reconnect.',
    'Çevrimdışı satış yalnızca reçetesiz ürünlerle, müşteri seçilmeden ve nakit olarak kuyruğa alınabilir.': 'Offline sales are limited to cash and non-prescription products without a selected customer.',
    'Parti no': 'Batch no.', 'Son kullanma tarihi': 'Expiry date', 'Fatura no (isteğe bağlı)': 'Invoice no. (optional)', 'Vazgeç': 'Cancel', 'Stoğa girildi ✓': 'Added to stock ✓', 'Tamam': 'OK',
    'Sipariş': 'Order',
    'Bugünün özeti': "Today's summary", 'Stoğu bitiyor': 'Running out', 'SKT için öneri': 'Expiry suggestions', 'Ölü stok': 'Dead stock', 'Stoklar rahat görünüyor 👍': 'Stock levels look comfortable 👍',
    'Yaklaşan riskli parti yok': 'No risky batches coming up', 'Kampanya aktif': 'Campaign active', 'Kampanya başlatıldı': 'Campaign started', 'Bitti': 'Sold out', 'Yarın biter': 'Ends tomorrow', 'Süresi geçti': 'Expired', 'En çok satan:': 'Top seller:',
    // Gorevler, kasa, hedef
    '+ Yeni': '+ New', '+ Yeni müşteri': '+ New customer', 'Yeni müşteri': 'New customer', 'Ad soyad': 'Full name', 'Telefon': 'Phone', 'Müşteri eklendi': 'Customer added',
    'Kampanya ve hatırlatma iletileri gönderilebilir': 'Campaign and reminder messages may be sent', 'Müşteri onay verdiyse işaretleyin': 'Tick if the customer has given consent',
    'Sipariş taslağı': 'Draft order', 'Önce bir tedarikçi tanımlayın (bilgisayardan)': 'Add a supplier first (from the computer)', 'Akıllı öneriden oluşturuldu': 'Created from smart suggestions',
    'Satış hızı': 'Sales pace', 'Haftalık satış': 'Weekly sales', 'Son 4 hafta (eskiden yeniye)': 'Last 4 weeks (oldest to newest)', 'Sepete ekle': 'Add to cart',
    'İade': 'Refund', 'Satıştan iade al': 'Refund a sale', 'Son 7 günün satışları. İade edilecek satışı seçin.': "Sales from the last 7 days. Pick the sale to refund.", 'Son 7 günde satış yok': 'No sales in the last 7 days',
    'Karma': 'Mixed', 'Tamamı iade edilmiş': 'Fully refunded', 'Ürünleri stoğa geri al': 'Return items to stock', 'İade nedeni (isteğe bağlı)': 'Reason for refund (optional)', 'İade nedeni': 'Reason for refund',
    'İade tutarı': 'Refund amount', 'İadeyi tamamla': 'Complete refund',
    'Görevler': 'Tasks', 'Yapılacaklar listesi': 'To-do list', 'Günün kasası': "Today's till", 'Günün Kasası': "Today's Till", 'Nakit, kart, veresiye': 'Cash, card, credit',
    '+ Yeni görev': '+ New task', 'Yeni görev': 'New task', 'Başlık': 'Title', 'Not (isteğe bağlı)': 'Note (optional)', 'Öncelik': 'Priority', 'Yüksek': 'High', 'Orta': 'Medium', 'Düşük': 'Low',
    'Bekleyen görev yok 🎉': 'No pending tasks 🎉', 'Son tamamlananlar': 'Recently completed', 'Herkes': 'Everyone', 'Görev eklendi': 'Task added', 'Tamamla': 'Complete',
    'Günün cirosu': "Today's revenue", 'Kasa kapatıldı ✓': 'Till closed ✓', 'Kasa henüz kapatılmadı': 'Till not closed yet', 'SGK': 'SGK (insurance)', 'Veresiye tahsilatı': 'Credit collections',
    'Nakit/kart toplamına dahil': 'Included in cash/card totals', 'İadeler': 'Refunds', 'Kasa kapanışı bilgisayardan yapılır.': 'Till closing is done from the computer.', 'Aylık hedef': 'Monthly target',
    'Muhasebe': 'Accounting', 'Hasılat, kâr, borç': 'Revenue, profit, debt', 'Bu hafta': 'This week', 'Bu ay': 'This month', 'Net hasılat': 'Net revenue', 'Net kâr': 'Net profit',
    'Brüt hasılat': 'Gross revenue', 'Müşteri iadeleri': 'Customer refunds', 'Satılan malın maliyeti': 'Cost of goods sold', 'İşletme giderleri': 'Operating expenses',
    'Alış ve borç': 'Purchases and debt', 'Alış faturaları': 'Purchase invoices', 'Alış iadeleri': 'Purchase returns', 'Tedarikçi borcu': 'Supplier debt',
    'Vadesi geçmiş borç': 'Overdue debt', 'Veresiye alacağı': 'Credit receivable', 'Ayrıntılı rapor, CSV ve PDF bilgisayardan alınır.': 'Detailed reports, CSV and PDF are available on the computer.',
    // Fatura satırı eşleştirme ve fatura bilgileri
    'Ürünle eşleştir': 'Match to product', 'Ürünü değiştir': 'Change product', 'Eşleşmeyi kaldır': 'Remove match', 'Bağlı ürün:': 'Linked product:',
    'Katalogdaki bir ürüne bağlı değil': 'Not linked to a catalog product', 'Barkodla bağlandı. Yanlışsa satırın barkodunu düzeltin.': 'Linked by barcode. If it is wrong, correct the barcode on the line.',
    'Öneriler yükleniyor…': 'Loading suggestions…', 'Barkodu aynı': 'Same barcode',
    'Öneri yok. Ürünü arayın ya da barkodunu okutun.': 'No suggestions. Search for the product or scan its barcode.',
    'Öneriler yüklenemedi. Ürünü arayın ya da barkodunu okutun.': 'Suggestions could not be loaded. Search for the product or scan its barcode.',
    'Bu barkod katalogda yok, TİTCK listesinde var:': 'This barcode is not in the catalog but is in the TİTCK list:', 'Satış fiyatı (TL)': 'Sale price (TL)', 'Alış fiyatı:': 'Purchase price:',
    'Kataloğa ekle ve bağla': 'Add to catalog and link', 'Kataloğa eklendi': 'Added to catalog', 'Stoğa alınacak satır yok': 'There are no lines to add to stock',
    'Eşleşme kaldırıldı; bu tedarikçi için unutuldu.': 'Match removed and forgotten for this supplier.', 'Bütün satırlar bir ürüne bağlı.': 'All lines are linked to a product.',
    'Fatura bilgilerini değiştir': 'Edit invoice details', 'Fatura bilgileri': 'Invoice details', 'Tedarikçi adı': 'Supplier name', 'VKN / TCKN': 'Tax / ID no.',
    'Tarih': 'Date', 'Fatura no': 'Invoice no.', 'Not': 'Note', 'Kontrol edin': 'Please check',
    'Vade tarihi': 'Due date', 'KDV hariç toplam': 'Total excl. VAT', 'KDV toplamı': 'VAT total', 'Ödenecek toplam': 'Total payable', 'Para birimi': 'Currency',
    'Bu fatura onaylı. Değişiklik kaydedilince yeniden onaylamanız gerekir.': 'This invoice is approved. Saving a change means you must approve it again.',
    'Değişiklik yapmadınız.': 'You made no changes.', 'Sayı okunamadı': 'Could not read the number',
    'Tahsilatı onayla': 'Confirm collection', 'Tahsilatı onaylayın': 'Confirm collection', 'Okunan tutar': 'Amount read', 'Şimdiki borç': 'Debt now', 'Kalacak borç': 'Debt left', 'Borçtan fazla (müşteri alacaklı kalır)': 'More than the debt (the customer will be in credit)', 'Tahsilatı geri al': 'Reverse payment', 'Ortak hesap tahsilatı': 'Shared account payment', 'Bu tahsilat geri alınsın mı?': 'Reverse this payment?', 'Bu ödeme ortak hesaptan alındı; bütün üyelerdeki payları birlikte geri alınır.': 'This payment was taken on a shared account; the shares of all members are reversed together.', 'Üye sayısı': 'Members', 'Tutar': 'Amount', 'Borç yeniden açılır; iki satır da hesapta görünür.': 'The debt is reopened; both lines stay on the account.', 'Bu tahsilat zaten geri alınmış. Müşterinin güncel borcunu hesap ekranından kontrol edin.': "This payment has already been reversed. Check the customer's current balance on the account screen.", 'Müşteri kartı anonimleştirilmiş; tahsilatı geri alınamaz.': 'The customer record has been anonymised; the payment cannot be reversed.', 'Kısmi teslim': 'Partially received', 'Fiş numarası': 'Receipt number', 'Satışı aç': 'Open sale', 'Bir günün satışları': 'Sales on one day', 'Seçilen günün satışları. İade edilecek satışı seçin.': 'Sales on the chosen day. Pick the sale to refund.', 'Bu günde satış yok': 'No sales on this day', 'Fiş numarasını rakamla yazın': 'Type the receipt number in digits', 'Satış bulunamadı': 'Sale not found', 'En yeni 500 satış gösteriliyor. Daha eskisi için gün seçin ya da fiş numarası yazın.': 'The newest 500 sales are shown. For older ones pick a day or type the receipt number.', 'Daha fazla göster': 'Show more', 'Fatura bilgileri kaydedildi.': 'Invoice details saved.'
  };

  // Birlesik / degiskenli metinler icin kurallar: [desen, uretici]
  const KURALLAR = [
    [/^Tahsilat geri alındı\. Güncel borç: (.+)$/, (m) => `Payment reversed. Current balance: ${m[1]}`],
    [/^(\d+) alındı$/, (m) => `${m[1]} received`],
    [/^(\d+) kaldı$/, (m) => `${m[1]} left`],
    [/^(\d{2}\.\d{2}\.\d{4}) tarihine kadarki dönem kilitli \(muhasebeye kapatıldı\); (\d{2}\.\d{2}\.\d{4}) günlü tahsilat geri alınamaz\. Muhasebecinize danışın; gerekiyorsa yönetici önce dönem kilidini geri alsın\.$/, (m) => `The period up to ${m[1]} is locked (closed for accounting); the payment dated ${m[2]} cannot be reversed. Ask your accountant; if needed, an administrator must lift the period lock first.`],
    [/^(\d{2}\.\d{2}\.\d{4}) gününün kasası kapatılmış; tahsilat geri alınamaz\. Kapanış kaydı sonradan değişmez\. Yanlışlığı not alıp düzeltmeyi muhasebecinizle birlikte yapın\.$/, (m) => `The till for ${m[1]} has been closed; the payment cannot be reversed. A closing record does not change afterwards. Note the mistake and correct it together with your accountant.`],
    [/^Okunan: (.+)$/, (m) => `Read as: ${m[1]}`],
    [/^Sayı okunamadı: (.+)$/, (m) => `Could not read the number: ${SOZLUK[m[1]] || m[1]}`],
    [/^Kaydedilmiş İTS listesi (\d+) gün önce kaydedildi\. Güncel karşılaştırma için listeyi yenileyin\.$/, (m) => `The saved ITS list was saved ${m[1]} days ago. Refresh the list for an up-to-date comparison.`],
    [/^(.+)\. Bu partiler artık satılamaz; işi biten kaydı kapatın$/, (m) => `${m[1].replace(/ \(parti (.+?), (\d+) kutu\)/g, (_, p, n) => ` (batch ${p}, ${n} ${n === '1' ? 'box' : 'boxes'})`).replace(/ ve (\d+) kayıt daha$/, ' and $1 more records')}. These batches can no longer be sold; close the records that are finished`],
    [/^(\d{4}-\d{2}-\d{2}): (\d+) yeni fark\. Kaydedilmiş listeyle yerel karşılaştırma; canlı İTS sorgusu değildir\.(.*)$/, (m) => `${m[1]}: ${m[2]} new differences. Local comparison with the saved list; this is not a live ITS query.${m[3] ? ' ' + cevirMetin(m[3].trim()) : ''}`],
    [/^Merhaba (.+)!$/, (m) => `Hello ${m[1]}!`],
    [/^(\d+) satış · (\d+) iade$/, (m) => `${m[1]} sales · ${m[2]} refunds`],
    [/^Brüt kâr (.+) · marj %(.+)$/, (m) => `Gross profit ${m[1]} · margin ${m[2]}%`],
    [/^(.+) satış · toplam (.+)$/, (m) => `${m[1]} sales · total ${m[2]}`],
    [/^(.+) satış · tahmini kâr (.+?)(?: · (.+))?$/, (m) => `${m[1]} sales · est. profit ${m[2]}${m[3] ? ' · ' + m[3] : ''}`],
    [/^([+−])(.+) fazla, (dünden|önceki 7 günden|geçen ayın aynı gününden)$/, (m) => `${m[1]}${m[2]} more than ${KARSI[m[3]]}`],
    [/^([+−])(.+) az, (dünden|önceki 7 günden|geçen ayın aynı gününden)$/, (m) => `${m[1]}${m[2]} less than ${KARSI[m[3]]}`],
    [/^(▲|▼) %(\d+) dünden$/, (m) => `${m[1]} ${m[2]}% vs yesterday`],
    [/^(.+) (müşteri)$/, (m) => (/^\d+$/.test(m[1]) ? `${m[1]} ${m[1] === '1' ? 'customer' : 'customers'}` : null)],
    [/^(\d+) adet$/, (m) => `${m[1]} pcs`],
    [/^(\d+) kalem$/, (m) => `${m[1]} ${m[1] === '1' ? 'item' : 'items'}`],
    [/^(\d+) fatura$/, (m) => `${m[1]} ${m[1] === '1' ? 'invoice' : 'invoices'}`],
    [/^(\d+) gün içinde$/, (m) => `Within ${m[1]} days`],
    [/^Vade (\d{2}\.\d{2}\.\d{4})$/, (m) => `Due ${m[1]}`],
    [/^Vadesi geçti (\d{2}\.\d{2}\.\d{4})$/, (m) => `Past due ${m[1]}`],
    [/^(\d+) puan$/, (m) => `${m[1]} pts`],
    [/^Stok (\d+)$/, (m) => `Stock ${m[1]}`],
    [/^stok (\d+)$/, (m) => `stock ${m[1]}`],
    [/^günde ~([\d.,]+)$/, (m) => `~${m[1]}/day`],
    [/^önerilen sipariş (\d+)$/, (m) => `suggested order ${m[1]}`],
    [/^Stoğu bitiyor \((\d+)\)$/, (m) => `Running out (${m[1]})`],
    [/^Yakında · (\d+) gün$/, (m) => `Soon · ${m[1]} days`],
    [/^Parti ([^·]+?)$/, (m) => `Batch ${m[1]}`],
    [/^SKT ([^·]+?)$/, (m) => `Exp ${m[1]}`],
    [/^SKT'ye \((\d+) gün\) kadar satılamayabilir$/, (m) => `may not sell within ${m[1]} days of expiry`],
    [/^(\d+) adet (\d+) gün içinde satılamayabilir$/, (m) => `${m[1]} pcs may not sell within ${m[2]} days`],
    [/^olası zarar (.+)$/, (m) => `possible loss ${m[1]}`],
    [/^Kampanya başlat · %(\d+)$/, (m) => `Start campaign · ${m[1]}% off`],
    [/^Kampanya oluştur · %(\d+)$/, (m) => `Create campaign · ${m[1]}% off`],
    [/^%(\d+) indirim$/, (m) => `${m[1]}% off`],
    [/^(\d+) ürün (\d+) gündür satılmadı\. Bağlı sermaye: (.+)$/, (m) => `${m[1]} products have not sold for ${m[2]} days. Capital tied up: ${m[3]}`],
    [/^(\d+) gündür bekliyor$/, (m) => `waiting ${m[1]} days`],
    [/^Sipariş #(\d+)$/, (m) => `Order #${m[1]}`],
    [/^Sipariş #(\d+) teslim alınıyor\. Gelen adetleri kontrol edin\.$/, (m) => `Receiving order #${m[1]}. Check the quantities that arrived.`],
    [/^Mal kabul #(\d+) kaydedildi\. (\d+) adet stoğa eklendi\.$/, (m) => `Goods receipt #${m[1]} saved. ${m[2]} pcs added to stock.`],
    [/^Stoğa gir \((\d+) ürün · (\d+) adet\)$/, (m) => `Add to stock (${m[1]} ${m[1] === '1' ? 'product' : 'products'} · ${m[2]} pcs)`],
    [/^Fiş no #(\d+)$/, (m) => `Receipt #${m[1]}`],
    [/^Son 30 günde (\d+) adet$/, (m) => `${m[1]} pcs in the last 30 days`],
    [/^günde ~([\d.,]+) adet(?: · stok ~(\d+) gün yeter| · satış yok)?$/, (m) => `~${m[1]}/day${m[2] ? ` · stock lasts ~${m[2]} days` : ' · no sales'}`],
    [/^(.+) eklendi · sepette (\d+) ürün$/, (m) => `${m[1]} added · ${m[2]} in cart`],
    [/^Siparişe çevir \((\d+) ürün\)$/, (m) => `Turn into an order (${m[1]} ${m[1] === '1' ? 'product' : 'products'})`],
    [/^(\d+) ürün önerilen adetlerle siparişe eklenecek\. Tedarikçiyi seçin:$/, (m) => `${m[1]} products will be added to the order with the suggested quantities. Pick the supplier:`],
    [/^Sipariş #(\d+) oluşturuldu$/, (m) => `Order #${m[1]} created`],
    [/^Satış #(\d+) iadesi$/, (m) => `Refund for sale #${m[1]}`],
    [/^(.+) × (\d+) iade edilebilir$/, (m) => `${m[1]} × ${m[2]} refundable`],
    [/^İade tamamlandı: (.+)$/, (m) => `Refund completed: ${m[1]}`],
    [/^Satış #(\d+)$/, (m) => `Sale #${m[1]}`],
    [/^(.+) eklendi$/, (m) => `${m[1]} added`],
    [/^(.+): stokta yok görünüyor$/, (m) => `${m[1]}: appears to be out of stock`],
    [/^Tahsil edildi\. Kalan borç: (.+)$/, (m) => `Collected. Remaining balance: ${m[1]}`],
    [/^Tahsil edilen tutar \(borç: (.+)\):$/, (m) => `Amount collected (balance: ${m[1]}):`],
    [/^(\d+) bekleyen kayıt gönderildi$/, (m) => `${m[1]} pending entries sent`],
    [/^Sayım #(\d+) açık\. Okuttuğunuz her ürün \+1 sayılır\. Bitirmek için bilgisayardan "Sayımı tamamla"\.$/, (m) => `Count #${m[1]} is open. Each product you scan adds +1. Finish it from the computer with "Complete count".`],
    [/^(.+): sayılan (.+)$/, (m) => `${m[1]}: counted ${m[2]}`],
    [/^Çevrimdışı: (.+) tarihli kayıt gösteriliyor\.$/, (m) => `Offline: showing the record from ${m[1]}.`],
    [/^Çok fazla başarısız deneme\. (\d+) dakika sonra tekrar deneyin\.$/, (m) => `Too many failed attempts. Try again in ${m[1]} minutes.`],
    [/^Kronik: (.+)$/, (m) => `Chronic: ${m[1]}`],
    [/^Alerji: (.+)$/, (m) => `Allergy: ${m[1]}`],
    [/^Kamera açılamadı \((izin verilmedi|.+)\)\. Barkodu elle yazabilirsiniz\.$/, (m) => `Could not open the camera (${m[1] === 'izin verilmedi' ? 'permission denied' : m[1]}). You can type the barcode.`],
    [/^(.+) \/ (.+?)(?: · günde (.+) gerekli)?$/, (m) => (/₺/.test(m[1]) ? `${m[1]} / ${m[2]}${m[3] ? ` · ${m[3]}/day needed` : ''}` : null)],
    [/^\((\d+) adet\)$/, (m) => `(${m[1]} pcs)`],
    // Fatura bildirimleri: değişkenli parçalar (" · " ile ayrılır)
    [/^No (.+)$/, (m) => `No. ${m[1]}`],
    [/^(\d+) belge$/, (m) => `${m[1]} documents`],
    [/^(\d+) satırda ([\d.,]+) adet eksik$/, (m) => `${m[2]} pcs short on ${m[1]} ${m[1] === '1' ? 'line' : 'lines'}`],
    [/^(\d+) üründe alış maliyeti %([\d.,]+) eşiğini aştı$/, (m) => `purchase cost above the ${m[2]}% threshold for ${m[1]} ${m[1] === '1' ? 'product' : 'products'}`],
    [/^en yüksek artış %([\d.,]+)$/, (m) => `highest increase ${m[1]}%`],
    [/^([\d.,]+) adet bedelsiz ürün eksik görünüyor$/, (m) => `${m[1]} free ${m[1] === '1' ? 'item appears' : 'items appear'} to be missing`],
    [/^Olası bedelsiz ürün farkı: ([\d.,]+) adet$/, (m) => `Possible free-goods difference: ${m[1]} pcs`],
    [/^vade (\d\d\.\d\d\.\d{4})$/, (m) => `due ${m[1]}`],
    [/^stok mevcut satış hızıyla yaklaşık (\d+) gün yeter$/, (m) => `stock lasts about ${m[1]} days at the current sales pace`],
    [/^(\d+) ürünün SKT'si 30 gün içinde$/, (m) => `${m[1]} ${m[1] === '1' ? 'item expires' : 'items expire'} within 30 days`],
    [/^en yakın SKT (.+)$/, (m) => `earliest expiry ${m[1]}`],
    [/^Dönem (\d{4}-\d\d)$/, (m) => `Period ${m[1]}`],
    [/^sürüm (\d+)$/, (m) => `version ${m[1]}`],
    [/^(\d+) satır katalogla eşleşmedi \((.+)\)\. Bu satırlarda “Ürünle eşleştir” düğmesine basıp ürünü seçin, sonra stoğa alın\.$/, (m) => `${m[1]} ${m[1] === '1' ? 'line is' : 'lines are'} not matched to the catalog (${m[2]}). Tap “Match to product” on these lines and pick the product, then add to stock.`],
    [/^Ürün bağlandı\. (\d+) satır daha eşleşmeyi bekliyor\.$/, (m) => `Product linked. ${m[1]} more ${m[1] === '1' ? 'line needs' : 'lines need'} matching.`],
    [/^(.+) Fatura değiştiği için yeniden onay bekliyor\.$/, (m) => `${cevirMetin(m[1])} The invoice changed and needs approval again.`],
    [/^(Pzt|Sal|Çar|Per|Cum|Cmt|Paz): (.+)$/, (m) => `${SOZLUK[m[1]]}: ${m[2]}`]
  ];
  const KARSI = { dünden: 'yesterday', 'önceki 7 günden': 'the previous 7 days', 'geçen ayın aynı gününden': 'the same day last month' };

  function cevirParca(parca) {
    const duz = parca.trim();
    if (!duz) return parca;
    let sonuc = SOZLUK[duz];
    if (sonuc === undefined) {
      for (const [desen, uret] of KURALLAR) {
        const m = duz.match(desen);
        if (m) {
          const r = uret(m);
          if (r) {
            sonuc = r;
            break;
          }
        }
      }
    }
    if (sonuc === undefined) return parca;
    return parca.replace(duz, sonuc);
  }

  // " · " ile ayrilan birlesik metinleri parca parca cevirir; tam eslesme once denenir
  function cevirMetin(metin) {
    if (dil === 'tr' || !metin) return metin;
    const tam = cevirParca(metin);
    if (tam !== metin) return tam;
    if (metin.includes(' · ')) {
      const parcalar = metin.split(' · ');
      const cevrilen = parcalar.map(cevirParca);
      if (cevrilen.some((p, i) => p !== parcalar[i])) return cevrilen.join(' · ');
    }
    return metin;
  }

  const ATTR = ['placeholder', 'aria-label', 'title', 'alt'];
  function dugumCevir(n) {
    if (n.nodeType === 3) {
      const y = cevirMetin(n.nodeValue);
      if (y !== n.nodeValue) n.nodeValue = y;
    } else if (n.nodeType === 1) {
      if (n.tagName === 'SCRIPT' || n.tagName === 'STYLE') return;
      for (const a of ATTR) {
        const v = n.getAttribute(a);
        if (v) {
          const y = cevirMetin(v);
          if (y !== v) n.setAttribute(a, y);
        }
      }
      n.childNodes.forEach(dugumCevir);
    }
  }

  const dilApi = {
    dil,
    yerel: dil === 'tr' ? 'tr-TR' : 'en-US',
    t: cevirMetin,
    ayarla(yeni) {
      if (!DILLER.includes(yeni)) return;
      try {
        localStorage.setItem(ANAHTAR, yeni);
      } catch { /* İsteğe bağlı işlem başarısız olduğunda akış devam eder. */ }
      location.reload();
    },
    // Testler icin
    _sozluk: SOZLUK,
    _kurallar: KURALLAR
  };
  window.EczamDil = dilApi;
  if (typeof module !== 'undefined') module.exports = dilApi;

  if (dil !== 'tr') {
    // JS penceresi metinleri (confirm/prompt/alert) de cevrilir
    for (const ad of ['confirm', 'prompt', 'alert']) {
      const asil = window[ad].bind(window);
      window[ad] = (m, ...r) => asil(cevirMetin(String(m)), ...r);
    }
    const gozlemci = new MutationObserver((kayitlar) => {
      for (const k of kayitlar) {
        if (k.type === 'characterData') dugumCevir(k.target);
        else if (k.type === 'attributes') dugumCevir(k.target);
        else k.addedNodes.forEach(dugumCevir);
      }
    });
    const baslat = () => {
      dugumCevir(document.body);
      gozlemci.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTR });
    };
    if (document.body) baslat();
    else document.addEventListener('DOMContentLoaded', baslat);
  }
})();
