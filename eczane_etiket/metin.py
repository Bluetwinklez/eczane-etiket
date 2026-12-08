"""Türkçe'ye uygun büyük/küçük harf yardımcıları.

Python'un `.upper()` ve `.lower()` işlevleri Türkçe bilmez:
- "ile".upper() "ILE" verir ("İLE" olmalı); etikette "GÜNDE IKI KEZ" basılıyordu.
- "IŞIK".lower() "işik" verir ("ışık" olmalı); "İ".lower() ise "i" + birleşen nokta verir.
Bu yüzden ekrana ve kâğıda basılan yazı `tr_upper` ile büyütülür, aramalarda `tr_fold` kullanılır.
"""

_BUYUK = str.maketrans({"i": "İ", "ı": "I"})
_SADE = str.maketrans("İIıŞşĞğÜüÖöÇç", "iiissgguuoocc")


# Etiket dili İngilizce ya da Almanca'ya çevrilmişse Türkçe kuralı uygulanmaz ("with" -> "WİTH" olmasın).
_YABANCI = frozenset(
    "the take with without food meal meals times daily once twice every hours hour before after morning evening "
    "night day days and for use tablet tablets täglich taglich einnehmen mal nach vor dem essen mit nüchtern und".split()
)
_TURKCE_HARF = frozenset("çğışİÇĞŞ")
_TURKCE_KELIME = frozenset(
    "günde gunde kez defa tok aç ac karnına karnina yemek yemekten sabah akşam aksam gece öğle ogle ile için icin "
    "bir iki üç uc saatte adet ölçek olcek damla yutulacak kullanılacak içilecek sürülecek eczanesi eczane".split()
)


def turkce_mi(text) -> bool:
    """Yazı Türkçe mi? Türkçe'ye özgü harf ya da sözcük varsa evet; yalnızca yabancı sözcük varsa hayır."""
    text = str(text or "")
    if any(ch in _TURKCE_HARF for ch in text):
        return True
    kelimeler = {k.strip(".,;:!?()").lower() for k in text.split()}
    if kelimeler & _TURKCE_KELIME:
        return True
    return not (kelimeler & _YABANCI)


def tr_upper(text) -> str:
    """Türkçe kurallarıyla büyük harfe çevirir: "ile" -> "İLE", "ılık" -> "ILIK".

    Yazı başka bir dile çevrilmişse (İngilizce, Almanca) olağan büyük harf kullanılır.
    """
    text = str(text or "")
    return text.translate(_BUYUK).upper() if turkce_mi(text) else text.upper()


def tr_fold(text) -> str:
    """Arama için sadeleştirir: büyük/küçük ve Türkçe harf farkı gözetilmez.

    "IŞIK", "ışık", "Isik" ve "İŞİK" aynı anahtara ("isik") iner.
    """
    return " ".join(str(text or "").translate(_SADE).lower().split())
