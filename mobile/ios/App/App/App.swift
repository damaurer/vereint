import Capacitor
import SwiftUI

@main
struct VereintApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @ObservedObject private var servers = ServerStore.shared

    var body: some Scene {
        WindowGroup {
            WebAppView()
                .id(servers.generation)
                .ignoresSafeArea()
                .onOpenURL { url in
                    guard !servers.openChoiceIfForeign(url) else { return }
                    SceneDelegateProxy.shared.handle(openURL: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    guard !servers.openChoiceIfForeign(activity.webpageURL) else { return }
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}

private struct WebAppView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> WebAppViewController {
        WebAppViewController()
    }

    func updateUIViewController(_ controller: WebAppViewController, context: Context) {}

    static func dismantleUIViewController(_ controller: WebAppViewController, coordinator: ()) {
        controller.stop()
    }
}
