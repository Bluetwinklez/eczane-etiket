import UIKit
import Capacitor
import WebKit
import OSLog

private enum Acilis {
    static let gunluk = Logger(subsystem: Bundle.main.bundleIdentifier ?? "Eczam", category: "Acilis")
    static var nativeBaslangic = ProcessInfo.processInfo.systemUptime

    static func sure(_ asama: String, baslangic: TimeInterval) {
        let ms = Int((ProcessInfo.processInfo.systemUptime - baslangic) * 1000)
        gunluk.info("\(asama, privacy: .public) \(ms, privacy: .public) ms")
    }
}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, willFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        Acilis.nativeBaslangic = ProcessInfo.processInfo.systemUptime
        return true
    }

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        Acilis.sure("native_baslatma", baslangic: Acilis.nativeBaslangic)
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}

@objc(EczamBridgeViewController)
final class EczamBridgeViewController: CAPBridgeViewController {
    private var capacitorBaslangic = ProcessInfo.processInfo.systemUptime
    private var webViewBaslangic = ProcessInfo.processInfo.systemUptime
    private var zamanAsimi: DispatchWorkItem?
    private weak var kurtarma: UIAlertController?
    private var ilkGorunum = true

    override func instanceDescriptor() -> InstanceDescriptor {
        capacitorBaslangic = ProcessInfo.processInfo.systemUptime
        return super.instanceDescriptor()
    }

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        Acilis.sure("capacitor_baslatma", baslangic: capacitorBaslangic)
        webView?.backgroundColor = .systemBackground
        webView?.underPageBackgroundColor = .systemBackground
        webView?.scrollView.backgroundColor = .systemBackground
        guard let icerik = webView?.configuration.userContentController else { return }
        icerik.add(AcilisMesajlari(self), name: "eczamAcilis")
        icerik.addUserScript(WKUserScript(
            source: Self.olcumKodu, injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))
    }

    override func viewDidLoad() {
        webViewBekle()
        super.viewDidLoad()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard ilkGorunum else { return }
        ilkGorunum = false
        // Sistem görselinin çizim süresi yerine UIKit'in ilk görünümü kaydedilir.
        Acilis.sure("splash_ilk_native_gorunum", baslangic: Acilis.nativeBaslangic)
    }

    private func webViewBekle(uzakGecis: Bool = false) {
        zamanAsimi?.cancel()
        webViewBaslangic = ProcessInfo.processInfo.systemUptime
        let istek = DispatchWorkItem { [weak self] in self?.kurtarmaGoster(uzakGecis: uzakGecis) }
        zamanAsimi = istek
        DispatchQueue.main.asyncAfter(deadline: .now() + 18, execute: istek)
    }

    private func kurtarmaGoster(uzakGecis: Bool) {
        guard kurtarma == nil else { return }
        Acilis.sure("webview_zaman_asimi", baslangic: webViewBaslangic)
        webView?.stopLoading()
        if uzakGecis {
            kabuguAc(sorgu: "kurtarma=1")
            return
        }
        let uyari = UIAlertController(title: "Eczam açılamadı",
                                      message: "Bağlantıyı yeniden deneyebilir veya sunucu seçebilirsiniz.",
                                      preferredStyle: .alert)
        for (baslik, sorgu) in [("Yeniden dene", "yeniden=1"),
                               ("Sunucu seç", "degistir=1"),
                               ("Bağlantı seçenekleri", "kurtarma=1")] {
            uyari.addAction(UIAlertAction(title: baslik, style: .default) { [weak self] _ in
                self?.kabuguAc(sorgu: sorgu)
            })
        }
        kurtarma = uyari
        present(uyari, animated: true)
    }

    private func kabuguAc(sorgu: String) {
        guard let adres = URL(string: "capacitor://localhost/index.html?\(sorgu)") else { return }
        kurtarma = nil
        webViewBekle()
        webView?.load(URLRequest(url: adres))
    }

    fileprivate func acilisMesaji(_ mesaj: WKScriptMessage) {
        guard mesaj.frameInfo.isMainFrame,
              let veri = mesaj.body as? [String: Any],
              let asama = veri["asama"] as? String,
              let ms = veri["ms"] as? Double, ms.isFinite, ms >= 0, ms <= 86_400_000 else { return }
        let yerel = mesaj.frameInfo.request.url?.scheme == "capacitor"
        switch asama {
        case "webview_gecisi" where yerel:
            webViewBekle(uzakGecis: true)
        case "kabuk_ilk_kullanilabilir" where yerel, "mobil_ilk_kullanilabilir" where !yerel:
            guard let zamanAsimi else { return }
            zamanAsimi.cancel()
            self.zamanAsimi = nil
            kurtarma?.dismiss(animated: true)
            kurtarma = nil
            Acilis.sure("webview_istekten_ilk_ekrana", baslangic: webViewBaslangic)
        case "webview_belge_baslangici", "webview_yukleme", "dns", "https",
             "kabuk_js_baslangici", "kabuk_js_hazir", "mobil_js_baslangici",
             "yerel_ag_kesfi", "sunucu_baglantisi", "yoklama_dns", "yoklama_https":
            break
        default:
            return
        }
        Acilis.gunluk.info("\(asama, privacy: .public) \(ms, privacy: .public) ms")
    }

    private static let olcumKodu = """
    (() => {
      const olc = (asama, ms) => window.webkit.messageHandlers.eczamAcilis.postMessage({ asama, ms });
      olc('webview_belge_baslangici', performance.now());
      addEventListener('load', () => {
        const n = performance.getEntriesByType('navigation')[0];
        if (!n) return;
        olc('webview_yukleme', n.domComplete);
        if (n.domainLookupStart > 0) olc('dns', n.domainLookupEnd - n.domainLookupStart);
        if (n.secureConnectionStart > 0) olc('https', n.connectEnd - n.secureConnectionStart);
      }, { once: true });
      if (!/^[/]mobil[/]|^[/]login[.]html$/.test(location.pathname)) return;
      const gozlemci = new MutationObserver(() => {
        if (!document.querySelector('#uygulama main:not(:has(> .yukleniyor:only-child)), #uygulama .giris, form input[type=password]')) return;
        gozlemci.disconnect();
        requestAnimationFrame(() => requestAnimationFrame(() => olc('mobil_ilk_kullanilabilir', performance.now())));
      });
      gozlemci.observe(document, { childList: true, subtree: true });
    })();
    """
}

private final class AcilisMesajlari: NSObject, WKScriptMessageHandler {
    private weak var controller: EczamBridgeViewController?

    init(_ controller: EczamBridgeViewController) {
        self.controller = controller
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        controller?.acilisMesaji(message)
    }
}
