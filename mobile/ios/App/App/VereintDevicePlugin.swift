import AVFoundation
import Capacitor
import UIKit
import Vision
import VisionKit

/// Barcode-Scanner des Systems und wacher Bildschirm. Gegenstück: `native-plugins.ts` im webservice.
@objc(VereintDevicePlugin)
final class VereintDevicePlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "VereintDevicePlugin"
    let jsName = "VereintDevice"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "scannerAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "scan", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setKeepAwake", returnType: CAPPluginReturnPromise)
    ]

    /// Ältere Geräte ohne Neural Engine können es nicht; dort scannt die Seite selbst.
    @objc func scannerAvailable(_ call: CAPPluginCall) {
        Task { @MainActor in
            call.resolve(["available": DataScannerViewController.isSupported])
        }
    }

    @objc func scan(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard await AVCaptureDevice.requestAccess(for: .video) else {
                call.reject("camera access denied", "denied")
                return
            }
            guard DataScannerViewController.isAvailable, let presenter = bridge?.viewController else {
                call.reject("scanner not available", "unavailable")
                return
            }
            let scanner = BarcodeScannerViewController { code in
                if let code { call.resolve(["code": code]) } else { call.resolve() }
            }
            let navigation = UINavigationController(rootViewController: scanner)
            navigation.modalPresentationStyle = .fullScreen
            presenter.present(navigation, animated: true)
        }
    }

    @objc func setKeepAwake(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = on
            call.resolve()
        }
    }
}

/// Meldet genau einmal: den ersten erkannten Code oder `nil` nach „Abbrechen“.
@MainActor
private final class BarcodeScannerViewController: UIViewController, DataScannerViewControllerDelegate {
    private var completion: ((String?) -> Void)?
    private let scanner = DataScannerViewController(
        // iOS meldet UPC-A als EAN-13 mit führender Null.
        recognizedDataTypes: [.barcode(symbologies: [.ean13, .ean8, .upce, .code128])],
        qualityLevel: .balanced,
        isHighlightingEnabled: true
    )

    init(completion: @escaping (String?) -> Void) {
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
        title = String(localized: "scan.title")
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            systemItem: .cancel,
            primaryAction: UIAction { [weak self] _ in self?.finish(nil) }
        )
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        scanner.delegate = self
        addChild(scanner)
        scanner.view.frame = view.bounds
        scanner.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(scanner.view)
        scanner.didMove(toParent: self)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        do {
            try scanner.startScanning()
        } catch {
            finish(nil)
        }
    }

    func dataScanner(
        _ dataScanner: DataScannerViewController,
        didAdd addedItems: [RecognizedItem],
        allItems: [RecognizedItem]
    ) {
        for case .barcode(let barcode) in addedItems {
            guard let code = barcode.payloadStringValue else { continue }
            finish(code)
            return
        }
    }

    func dataScanner(
        _ dataScanner: DataScannerViewController,
        becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable
    ) {
        finish(nil)
    }

    private func finish(_ code: String?) {
        guard let completion else { return }
        self.completion = nil
        scanner.stopScanning()
        if code != nil { UINotificationFeedbackGenerator().notificationOccurred(.success) }
        dismiss(animated: true) { completion(code) }
    }
}
