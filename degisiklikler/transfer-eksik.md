<!-- bolum: Stok -->
- Şubeler arası transferde artık **eksik teslim** alınabiliyor: alıcı şube gelen adedi yazar, yalnız gelen kutular stoğa girer. Gelmeyen kutu hiçbir şubenin satılabilir stoğunda görünmez; transferde "eksik" olarak bekler ve Şube Transferleri sayfasındaki listede iki şubeye de görünür.
- Eksik kutu bir kez çözülür: "Alıcıda bulundu" alıcının, "Gönderende kaldı" gönderenin çıktığı partinin stoğuna döner; "Kayıp" neden yazılarak düşülür ve gönderen şubenin aylık yönetici raporunda maliyetiyle gösterilir.
- Transfer gönderirken kutuların karekodları isteğe bağlı okutulabilir. O zaman alıcı da okutarak teslim alır, eksik kutu seri numarasıyla bilinir ve çözülene kadar satılamaz. Program İTS'ye bir şey göndermez.
- Geri çağrılan partiden okutulan kutu başka şubeye gönderilmez. Teslimde geri çağırma onayı yalnız gerçekten gelen kutular için sorulur; "Alıcıda bulundu" da kutuyu stoğa eklediği için aynı onayı ister.
