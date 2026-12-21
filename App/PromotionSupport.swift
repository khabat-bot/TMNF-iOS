import WebKit

/// WKWebView caps `requestAnimationFrame` near 60 fps on iPhone by default
/// ("Prefer Page Rendering Updates near 60fps"). There is no public setting
/// for this. This turns that WebKit preference off so the page loop can run
/// at the ProMotion rate (up to 120 Hz) when the limit is 90, 120 or uncapped.
///
/// The selectors are private WebKit API. Every call is checked at runtime, so
/// the app keeps working (at 60 Hz) if WebKit changes or removes them.
enum PromotionSupport {
    static func enableHighRefreshRate(on preferences: WKPreferences) {
        let key = "PreferPageRenderingUpdatesNear60FPSEnabled"
        let featuresSel = NSSelectorFromString("_features")
        let experimentalSel = NSSelectorFromString("_experimentalFeatures")
        let usesFeatures = (WKPreferences.self as AnyObject).responds(to: featuresSel)
        let listSel = usesFeatures ? featuresSel : experimentalSel
        guard (WKPreferences.self as AnyObject).responds(to: listSel),
              let list = (WKPreferences.self as AnyObject).perform(listSel)?.takeUnretainedValue() as? [NSObject] else {
            return
        }
        let keySel = NSSelectorFromString("key")
        guard let feature = list.first(where: { object in
            guard object.responds(to: keySel) else { return false }
            return (object.value(forKey: "key") as? String) == key
        }) else {
            return
        }
        let setter = NSSelectorFromString(usesFeatures ? "_setEnabled:forFeature:" : "_setEnabled:forExperimentalFeature:")
        guard preferences.responds(to: setter) else { return }
        typealias Setter = @convention(c) (AnyObject, Selector, Bool, AnyObject) -> Void
        let implementation = preferences.method(for: setter)
        unsafeBitCast(implementation, to: Setter.self)(preferences, setter, false, feature)
    }
}
