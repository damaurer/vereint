package de.maurer.vereint.app

import android.view.WindowManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.gms.common.moduleinstall.ModuleInstall
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning

/** Barcode-Scanner des Systems und wacher Bildschirm. Gegenstück: `native-plugins.ts` im webservice. */
@CapacitorPlugin(name = "VereintDevice")
class VereintDevicePlugin : Plugin() {

    private val scanner by lazy {
        GmsBarcodeScanning.getClient(
            activity,
            GmsBarcodeScannerOptions.Builder()
                .setBarcodeFormats(
                    Barcode.FORMAT_EAN_13,
                    Barcode.FORMAT_EAN_8,
                    Barcode.FORMAT_UPC_A,
                    Barcode.FORMAT_UPC_E,
                    Barcode.FORMAT_CODE_128
                )
                .enableAutoZoom()
                .build()
        )
    }

    /** Der Scanner ist ein nachladbarer Teil der Google-Play-Dienste und fehlt auf manchen Geräten. */
    @PluginMethod
    fun scannerAvailable(call: PluginCall) {
        val modules = ModuleInstall.getClient(context)
        modules.areModulesAvailable(scanner)
            .addOnSuccessListener {
                val available = it.areModulesAvailable()
                // Fürs nächste Mal laden; bis dahin scannt die Seite selbst mit der Kamera.
                if (!available) modules.deferredInstall(scanner)
                call.resolve(JSObject().put("available", available))
            }
            .addOnFailureListener { call.resolve(JSObject().put("available", false)) }
    }

    @PluginMethod
    fun scan(call: PluginCall) {
        scanner.startScan()
            .addOnSuccessListener { call.resolve(JSObject().put("code", it.rawValue)) }
            .addOnCanceledListener { call.resolve() }
            .addOnFailureListener { call.reject("scan failed", it) }
    }

    @PluginMethod
    fun setKeepAwake(call: PluginCall) {
        val on = call.getBoolean("on", false) == true
        activity.runOnUiThread {
            if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            call.resolve()
        }
    }
}
