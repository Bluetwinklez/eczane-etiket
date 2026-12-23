import XCTest

/// Yüklü Eczam uygulamasında "Galeriden" düğmesine dokunur ve iPhone'un kendi fotoğraf seçicisinde fotoğraf seçer.
/// Uygulama yeniden başlatılmaz; açık ekran sürdürülür.
final class SeciciTest: XCTestCase {
    private func ilk(_ sorgu: XCUIElementQuery, _ desen: String, sure: TimeInterval = 15) -> XCUIElement? {
        let oge = sorgu.matching(NSPredicate(format: "label MATCHES[c] %@", desen)).firstMatch
        return oge.waitForExistence(timeout: sure) ? oge : nil
    }

    func testGaleridenSec() throws {
        continueAfterFailure = false
        let uygulama = XCUIApplication(bundleIdentifier: "com.bluetwinklez.eczam")
        uygulama.activate()
        guard let galeri = ilk(uygulama.webViews.descendants(matching: .any), ".*(Galeriden|From gallery|Gallery).*") else {
            print(uygulama.debugDescription)
            return XCTFail("Galeriden düğmesi bulunamadı")
        }
        galeri.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        if let arsiv = ilk(uygulama.descendants(matching: .any), "(Photo Library|Fotoğraf Arşivi|Fotoğraf Kitaplığı|Fotoğraflar)", sure: 8) {
            arsiv.tap()
        }
        let fotolar = uygulama.images.matching(NSPredicate(format: "label MATCHES[c] %@", "^(Photo|Fotoğraf|Screenshot|Ekran).*[0-9].*"))
        guard fotolar.firstMatch.waitForExistence(timeout: 30) else {
            print(uygulama.debugDescription)
            return XCTFail("Fotoğraf seçici açılmadı")
        }
        let liste = fotolar.allElementsBoundByIndex
        print("Seçicideki fotoğraflar: " + liste.map(\.label).joined(separator: " | "))
        // Simülatörün hazır fotoğrafları eski tarihlidir; az önce eklenen fatura bu yılın kaydıdır.
        let yil = String(Calendar(identifier: .gregorian).component(.year, from: Date()))
        let secilen = liste.first { $0.label.contains(yil) } ?? liste[0]
        secilen.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        if let ekle = ilk(uygulama.buttons, "(Add|Ekle|Done|Bitti|Bitir).*", sure: 10) {
            ekle.tap()
        }
        let kapandi = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: fotolar.firstMatch)
        if XCTWaiter.wait(for: [kapandi], timeout: 15) != .completed {
            print(uygulama.debugDescription)
            XCTFail("Fotoğraf seçici kapanmadı")
        }
    }
}
