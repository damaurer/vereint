package de.maurer.vereint.app

import android.app.Application

class VereintApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // Auch für den Start im Hintergrund, wenn eine Mitteilung ankommt.
        PushDevice.initialize(this)
    }
}
