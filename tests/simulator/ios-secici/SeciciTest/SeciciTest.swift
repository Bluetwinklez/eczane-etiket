import XCTest

/// Yüklü Eczam uygulamasında "Galeriden" düğmesine dokunur ve iPhone'un kendi fotoğraf seçicisinde fotoğraf seçer.
/// Uygulama yeniden başlatılmaz; açık ekran sürdürülür.
final class SeciciTest: XCTestCase {
    private func ilk(_ sorgu: XCUIElementQuery, _ desen: String, sure: TimeInterval = 15) -> XCUIElement? {
        let oge = sorgu.matching(NSPredicate(format: "label MATCHES[c] %@", desen)).firstMatch
        return oge.waitForExistence(timeout: sure) ? oge : nil
    }

    /// SDK 27 yaşam döngüsü için boş bir kurulumda gerçek arayüzü ve aynı çalışan uygulamanın geri dönüşünü denetler.
    /// Bu test QR eşleştirme, fiziksel kamera veya TestFlight yüklemesi değildir.
    func testSdk27ColdLaunchAndResume() throws {
        continueAfterFailure = false
        let uygulama = XCUIApplication(bundleIdentifier: "com.bluetwinklez.eczam")
        uygulama.launchArguments = ["-AppleLanguages", "(tr)", "-AppleLocale", "tr_TR"]
        uygulama.launch()
        XCTAssertTrue(uygulama.wait(for: .runningForeground, timeout: 30), "Uygulama ilk açılışta ön plana gelmedi")
        let web = uygulama.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 40), "Uygulamanın WebView'ı açılmadı")
        let qr = web.descendants(matching: .any).matching(NSPredicate(format: "label MATCHES[c] %@", ".*Bağlantı QR kodunu okut.*")).firstMatch
        XCTAssertTrue(qr.waitForExistence(timeout: 40), "Yerel bağlantı ekranı boş veya QR düğmesi görünmüyor")

        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        print("SDK27 before Home: app=\(uygulama.state.rawValue), springboard=\(springboard.state.rawValue)")
        XCUIDevice.shared.press(.home)
        print("SDK27 after Home: app=\(uygulama.state.rawValue), springboard=\(springboard.state.rawValue)")
        let arkaPlan = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let state = uygulama.state
            print("SDK27 background poll: app=\(state.rawValue)")
            return state == .runningBackground || state == .runningBackgroundSuspended
        }, object: nil)
        let backgroundResult = XCTWaiter.wait(for: [arkaPlan], timeout: 20)
        print("SDK27 background result=\(backgroundResult.rawValue), app=\(uygulama.state.rawValue), springboard=\(springboard.state.rawValue)")
        if backgroundResult != .completed {
            let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            attachment.name = "SDK27-background-failure"
            attachment.lifetime = .keepAlways
            add(attachment)
        }
        XCTAssertEqual(backgroundResult, .completed, "Uygulama arka plana geçmedi veya kapandı")
        uygulama.activate()
        XCTAssertTrue(uygulama.wait(for: .runningForeground, timeout: 30), "Uygulama arka plandan dönmedi")
        XCTAssertTrue(qr.waitForExistence(timeout: 30), "Dönüşte bağlantı ekranı kayboldu")
    }

    func testGaleridenSec() throws {
        continueAfterFailure = false
        let uygulama = XCUIApplication(bundleIdentifier: "com.bluetwinklez.eczam")
        uygulama.activate()
        guard let galeri = ilk(uygulama.webViews.descendants(matching: .any), ".*(Galeriden|from gallery).*") else {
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
