package app.ember.habits.plugin

import android.content.Context
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Opens Android's print dialog for the web view, where "Save as PDF" is one of the printers: `print` takes the job
 * name, which becomes the PDF's file name. A web view's `window.print()` does nothing here. Capacitor calls plugin
 * methods on its own thread, but the print adapter and the print manager need the main thread.
 */
@CapacitorPlugin(name = "PrintPage")
class PrintPagePlugin : Plugin() {

    @PluginMethod
    fun print(call: PluginCall) {
        val jobName = call.getString("jobName")
        if (jobName.isNullOrBlank()) {
            call.reject("Job name is required")
            return
        }
        bridge.executeOnMainThread {
            val manager = activity?.getSystemService(Context.PRINT_SERVICE) as? PrintManager
            submit(call, manager, jobName) { bridge.webView.createPrintDocumentAdapter(jobName) }
        }
    }

    internal fun submit(call: PluginCall, manager: PrintManager?, jobName: String, adapter: () -> PrintDocumentAdapter) {
        if (manager == null) {
            call.reject("Printing is not available")
            return
        }
        try {
            manager.print(jobName, adapter(), PrintAttributes.Builder().build())
        } catch (e: RuntimeException) {
            call.reject("Could not start printing")
            return
        }
        call.resolve()
    }
}
