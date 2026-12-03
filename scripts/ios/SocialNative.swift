// Integrazioni di Vicina Social con l'iPhone: il Liquid Glass di iOS 26 (barra delle schede, avvisi e messaggi brevi
// disegnati da iOS). Stesso codice di Vicina (scripts/ios/VicinaNative.swift), con le schede di Social.
// Aggiunto al progetto da scripts/ios-native.rb (lanciato dal workflow dopo «cap add ios»).
import UIKit
import Capacitor

class SocialViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(SocialNativePlugin())
    }
}

@objc(SocialNativePlugin)
public class SocialNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SocialNativePlugin"
    public let jsName = "SocialNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "glassInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setGlassBar", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "glassAlert", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "glassToast", returnType: CAPPluginReturnPromise)
    ]

    // ---------- Liquid Glass (iOS 26) ----------
    // Tutto con i componenti di sistema, niente imitazioni:
    //  - barra delle schede = una vera UITabBar di iOS con tutte e 5 le schede (vetro, bolla che si sposta tra le schede, badge)
    //  - avvisi e conferme = UIAlertController di iOS
    //  - messaggi brevi = capsula UIGlassEffect
    // Disponibile solo se l'app è compilata con l'SDK di iOS 26 (Xcode 26) e il telefono ha iOS 26 o successivo.
    private var tabCtl: UITabBar?
    private var tabBox: GlassPassView?
    private var tabVisible = false
    private var glassTint = UIColor(red: 0.25, green: 0.88, blue: 0.63, alpha: 1)
    private let glassTabs: [(String, String, String)] = [
        ("feed", "Feed", "house"), ("eventi", "Eventi", "calendar"), ("crea", "Crea", "plus.app"),
        ("msgs", "Messaggi", "paperplane"), ("tu", "Tu", "person")
    ]

    private func glassAvailable() -> Bool {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) { return true }
        #endif
        return false
    }

    // versione di iOS letta all'avvio: se è 26 o successiva l'app mostra l'opzione (anche su iOS 27, 28…)
    @objc func glassInfo(_ call: CAPPluginCall) {
        let v = ProcessInfo.processInfo.operatingSystemVersion
        var compiled = false
        #if compiler(>=6.2)
        compiled = true
        #endif
        call.resolve(["supported": glassAvailable(), "compiled": compiled, "major": v.majorVersion, "ios": "\(v.majorVersion).\(v.minorVersion).\(v.patchVersion)"])
    }

    private func color(_ hex: String?) -> UIColor? {
        guard var h = hex?.trimmingCharacters(in: .whitespaces), !h.isEmpty else { return nil }
        if h.hasPrefix("#") { h.removeFirst() }
        guard h.count == 6, let v = UInt32(h, radix: 16) else { return nil }
        return UIColor(red: CGFloat((v >> 16) & 0xFF) / 255, green: CGFloat((v >> 8) & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255, alpha: 1)
    }

    // Barra delle schede vera di iOS (UITabBar), da sola: una UITabBarController ne mostra al massimo 5
    // (e la gestirebbe lei); a noi serve solo la barra, sopra la pagina.
    // Sta in una vista trasparente a tutto schermo: i tocchi passano alla pagina, tranne quelli sulla barra.
    private func makeTabs(_ hostVC: UIViewController) -> UITabBar {
        let bar = UITabBar()
        bar.delegate = self
        bar.overrideUserInterfaceStyle = .dark
        bar.itemPositioning = .fill
        bar.items = glassTabs.enumerated().map { (i, t) in
            let it = UITabBarItem(title: t.1, image: UIImage(systemName: t.2), tag: i)
            it.accessibilityIdentifier = t.0
            return it
        }
        bar.selectedItem = bar.items?.first
        bar.tintColor = glassTint
        let box = GlassPassView(frame: hostVC.view.bounds)
        box.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        box.backgroundColor = .clear
        box.alpha = 0
        box.isHidden = true
        box.bar = bar
        box.addSubview(bar)
        hostVC.view.addSubview(box)
        box.setNeedsLayout()
        tabBox = box
        return bar
    }

    // { on, visible, tab, badges: { chat: 3, map: 1 }, tint: "#E8192C" }
    @objc func setGlassBar(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        let visible = call.getBool("visible") ?? false
        let tab = call.getString("tab") ?? "feed"
        let badges = call.getObject("badges") ?? [:]
        let tint = color(call.getString("tint"))
        DispatchQueue.main.async {
            guard self.glassAvailable(), let hostVC = self.bridge?.viewController else { call.resolve(["active": false]); return }
            if !on {
                self.tabBox?.removeFromSuperview(); self.tabCtl = nil; self.tabBox = nil; self.tabVisible = false
                call.resolve(["active": false]); return
            }
            if let t = tint { self.glassTint = t }
            let tc = self.tabCtl ?? self.makeTabs(hostVC)
            self.tabCtl = tc
            guard let box = self.tabBox else { call.resolve(["active": false]); return }
            hostVC.view.bringSubviewToFront(box)
            tc.tintColor = self.glassTint
            // nomi delle schede nella lingua dell'app
            if let titles = call.getObject("titles") {
                for (i, t) in self.glassTabs.enumerated() { if let s = titles[t.0] as? String, !s.isEmpty { tc.items?[i].title = s } }
            }
            // le stesse icone della barra dell'app (PNG 84×84 = 28pt @3x), colorate da iOS
            if let icons = call.getObject("icons") {
                for (i, t) in self.glassTabs.enumerated() {
                    guard let b64 = icons[t.0] as? String, let d = Data(base64Encoded: b64), let img = UIImage(data: d, scale: 3) else { continue }
                    tc.items?[i].image = img.withRenderingMode(.alwaysTemplate)
                }
            }
            if let i = self.glassTabs.firstIndex(where: { $0.0 == tab }), let it = tc.items?[i], tc.selectedItem !== it { tc.selectedItem = it }
            for (i, t) in self.glassTabs.enumerated() {
                let n = (badges[t.0] as? NSNumber)?.intValue ?? (badges[t.0] as? Int) ?? 0
                let item = tc.items?[i]
                item?.badgeValue = n > 0 ? (n > 9 ? "9+" : "\(n)") : nil
                item?.badgeColor = self.glassTint
            }
            if visible != self.tabVisible {
                self.tabVisible = visible
                if visible { box.isHidden = false }
                UIView.animate(withDuration: visible ? 0.28 : 0.15, animations: { box.alpha = visible ? 1 : 0 }) { _ in
                    if !self.tabVisible { box.isHidden = true }
                }
            }
            call.resolve(["active": true])
        }
    }

    // conferme e avvisi con l'UIAlertController di iOS (in iOS 26 è Liquid Glass)
    // { title, text, ok, cancel, danger } → { ok: true/false }
    @objc func glassAlert(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let vc = self.topVC() else { call.resolve(["ok": false]); return }
            let a = UIAlertController(title: call.getString("title"), message: call.getString("text"), preferredStyle: .alert)
            let cancel = call.getString("cancel") ?? ""
            if !cancel.isEmpty { a.addAction(UIAlertAction(title: cancel, style: .cancel) { _ in call.resolve(["ok": false]) }) }
            let danger = call.getBool("danger") ?? false
            let ok = UIAlertAction(title: call.getString("ok") ?? "OK", style: danger ? .destructive : .default) { _ in call.resolve(["ok": true]) }
            a.addAction(ok)
            a.preferredAction = ok
            a.view.tintColor = danger ? nil : self.glassTint
            vc.present(a, animated: true)
        }
    }

    // messaggio breve in una capsula di vetro in alto
    private var toastView: UIView?
    private var toastGen = 0
    @objc func glassToast(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        DispatchQueue.main.async {
            guard self.glassAvailable(), let host = self.bridge?.viewController?.view else { call.resolve(["shown": false]); return }
            #if compiler(>=6.2)
            if #available(iOS 26.0, *) {
                self.toastView?.removeFromSuperview()
                self.toastGen += 1
                let gen = self.toastGen
                let v = UIVisualEffectView(effect: UIGlassEffect())
                v.overrideUserInterfaceStyle = .dark
                v.cornerConfiguration = .capsule()
                v.translatesAutoresizingMaskIntoConstraints = false
                let l = UILabel()
                l.text = text
                l.numberOfLines = 3
                l.textAlignment = .center
                l.textColor = .label
                l.font = UIFont.systemFont(ofSize: 15, weight: .semibold)
                l.translatesAutoresizingMaskIntoConstraints = false
                v.contentView.addSubview(l)
                host.addSubview(v)
                NSLayoutConstraint.activate([
                    l.leadingAnchor.constraint(equalTo: v.contentView.leadingAnchor, constant: 20),
                    l.trailingAnchor.constraint(equalTo: v.contentView.trailingAnchor, constant: -20),
                    l.topAnchor.constraint(equalTo: v.contentView.topAnchor, constant: 13),
                    l.bottomAnchor.constraint(equalTo: v.contentView.bottomAnchor, constant: -13),
                    v.centerXAnchor.constraint(equalTo: host.centerXAnchor),
                    v.widthAnchor.constraint(lessThanOrEqualTo: host.widthAnchor, constant: -40),
                    v.topAnchor.constraint(equalTo: host.safeAreaLayoutGuide.topAnchor, constant: 8)
                ])
                v.alpha = 0
                v.transform = CGAffineTransform(translationX: 0, y: -24).scaledBy(x: 0.9, y: 0.9)
                self.toastView = v
                UIView.animate(withDuration: 0.45, delay: 0, usingSpringWithDamping: 0.75, initialSpringVelocity: 0.4) { v.alpha = 1; v.transform = .identity }
                DispatchQueue.main.asyncAfter(deadline: .now() + 2.6) {
                    guard gen == self.toastGen else { return }
                    UIView.animate(withDuration: 0.25, animations: { v.alpha = 0; v.transform = CGAffineTransform(translationX: 0, y: -16) }) { _ in v.removeFromSuperview() }
                }
                call.resolve(["shown": true]); return
            }
            #endif
            call.resolve(["shown": false])
        }
    }

    private func topVC() -> UIViewController? {
        var vc = bridge?.viewController
        while let p = vc?.presentedViewController { vc = p }
        return vc
    }

}

// tocco sulla barra delle schede di iOS → la pagina cambia scheda (la selezione di vetro si sposta da sola)
extension SocialNativePlugin: UITabBarDelegate {
    public func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
        let i = item.tag
        if i >= 0 && i < glassTabs.count {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            notifyListeners("glassTab", data: ["tab": glassTabs[i].0])
        }
    }
}

// vista trasparente che lascia passare i tocchi alla pagina, tranne quelli sulla barra delle schede
final class GlassPassView: UIView {
    weak var bar: UIView?
    // la barra in basso, alta quanto dice iOS (compreso lo spazio sopra la linea della Home)
    override func layoutSubviews() {
        super.layoutSubviews()
        guard let b = bar else { return }
        var h = b.sizeThatFits(CGSize(width: bounds.width, height: 0)).height
        if h < 40 { h = 49 + safeAreaInsets.bottom }
        b.frame = CGRect(x: 0, y: bounds.height - h, width: bounds.width, height: h)
    }
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard let v = super.hitTest(point, with: event), let b = bar, !b.isHidden, v.isDescendant(of: b) else { return nil }
        return v
    }
}
