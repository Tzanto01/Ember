package app.ember.habits.plugin

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import app.ember.habits.MainActivity
import app.ember.habits.NoServiceWorkers
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.lang.reflect.Modifier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowWebView

/** `PrintPage.print()` through the real bridge, and how it answers when the system has no print service. */
@RunWith(RobolectricTestRunner::class)
@Config(shadows = [NoServiceWorkers::class])
class PrintPagePluginTest {

    private class Call(data: JSObject) : PluginCall(null, "PrintPage", "test", "print", data) {
        var resolved = false
        var rejected: String? = null

        override fun resolve() {
            resolved = true
        }

        override fun resolve(data: JSObject?) {
            resolved = true
        }

        override fun reject(msg: String?, code: String?, ex: Exception?, data: JSObject?) {
            rejected = msg
        }
    }

    private fun launched(): PrintPagePlugin {
        ShadowWebView.setCurrentWebViewPackage(
            PackageInfo().apply {
                packageName = "com.google.android.webview"
                versionName = "140.0.0.0"
            },
        )
        val context = RuntimeEnvironment.getApplication()
        shadowOf(context).declareActionUnbindable("android.support.customtabs.action.CustomTabsService")
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            .setComponent(ComponentName(context, MainActivity::class.java))
        val activity = Robolectric.buildActivity(MainActivity::class.java, launcher).create().get()
        return activity.bridge.getPlugin("PrintPage").instance as PrintPagePlugin
    }

    @Test
    fun theWebAppFindsThePluginAndItsOneMethod() {
        assertEquals("PrintPage", PrintPagePlugin::class.java.getAnnotation(CapacitorPlugin::class.java)?.name)
        val exposed = PrintPagePlugin::class.java.declaredMethods
            .filter { it.isAnnotationPresent(PluginMethod::class.java) && Modifier.isPublic(it.modifiers) }
            .map { it.name }
        assertEquals(listOf("print"), exposed)
    }

    @Test
    fun aBlankJobNameIsRejected() {
        val call = Call(JSObject().put("jobName", "  "))

        launched().print(call)

        assertEquals("Job name is required", call.rejected)
        assertFalse(call.resolved)
    }

    @Test
    fun aMissingPrintServiceRejectsInsteadOfCrashing() {
        val call = Call(JSObject().put("jobName", "Ember export"))

        PrintPagePlugin().submit(call, null, "Ember export") {
            throw AssertionError("no adapter without a print service")
        }

        assertEquals("Printing is not available", call.rejected)
        assertFalse(call.resolved)
    }

    @Test
    fun theSystemPrintManagerGetsTheJobNameAndTheWebViewAdapter() {
        val call = Call(JSObject().put("jobName", "Ember export 2026-11-01 to 2026-11-30"))
        val activity = Robolectric.buildActivity(Activity::class.java).create().get()
        val manager = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
        val adapter = object : PrintDocumentAdapter() {
            override fun onLayout(
                old: PrintAttributes?,
                new: PrintAttributes?,
                signal: CancellationSignal?,
                callback: LayoutResultCallback?,
                extras: Bundle?,
            ) = Unit

            override fun onWrite(
                pages: Array<out PageRange>?,
                destination: ParcelFileDescriptor?,
                signal: CancellationSignal?,
                callback: WriteResultCallback?,
            ) = Unit
        }

        PrintPagePlugin().submit(call, manager, "Ember export 2026-11-01 to 2026-11-30") { adapter }

        assertNull(call.rejected)
        assertTrue(call.resolved)
    }
}
