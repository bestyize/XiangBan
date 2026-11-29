package xyz.xiangban.xiaoban.apkexport

import com.android.apksig.apk.ApkUtils
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import xyz.xiangban.xiaoban.common.community.MobileGame
import xyz.xiangban.xiaoban.common.community.MobileGameFile
import java.io.File
import java.nio.ByteBuffer
import java.util.zip.ZipFile

class OfflineApkExportTest {
    @get:Rule val temp = TemporaryFolder()
    private val work = MobileGame("my-farm", "晴日农场", "离线种花")
    private val template get() = File(checkNotNull(System.getProperty("xiaoban.apkTemplate")))

    @Test fun producesTwoIndependentlyVerifiedReleasesWithTheSameIdentity() {
        val first = ApkIdentity.create(work.id).copy(code = 1)
        val second = ApkIdentity.decode(first.encode(), work.id).copy(code = 2)
        for (identity in listOf(first, second)) {
            val input = temp.newFile()
            val output = temp.newFile()
            val html = "<html><script>xb.ready()</script></html>"
            val icon = ZipFile(template).use { it.getInputStream(it.getEntry("assets/work_icon.png")).readBytes() }
            StandaloneApk.pack(template, input, listOf(MobileGameFile("index.html", html)), identity,
                "晴日🌻农场", "landscape", icon)
            StandaloneApk.sign(input, output, identity)
            StandaloneApk.verify(output, first)
            ZipFile(output).use { apk ->
                fun manifest() = ByteBuffer.wrap(apk.getInputStream(apk.getEntry("AndroidManifest.xml")).readBytes())
                assertEquals(first.packageName, ApkUtils.getPackageNameFromBinaryAndroidManifest(manifest()))
                assertEquals(identity.code, ApkUtils.getVersionCodeFromBinaryAndroidManifest(manifest()))
                assertEquals(24, ApkUtils.getMinSdkVersionFromBinaryAndroidManifest(manifest()))
                assertEquals(html, apk.getInputStream(apk.getEntry("assets/work/index.html")).bufferedReader().readText())
                assertNotNull(apk.getEntry("classes.dex"))
                assertNotNull(apk.getEntry("assets/bridge.js"))
                assertNull(apk.getEntry("assets/work_icon.png"))
            }
            assertTrue(runCatching { StandaloneApk.verify(input, first) }.isFailure)
        }
    }

    @Test fun encryptedIdentityRequiresPasswordAndMatchingWork() {
        val key = ApkIdentity.create(work.id).copy(code = 3)
        val backup = IdentityEncryption.backup(key, "farm secret")
        val recovered = IdentityEncryption.restore(backup, "farm secret", work.id)
        assertEquals(key.fingerprint, recovered.fingerprint)
        assertEquals(key.packageName, recovered.packageName)
        assertEquals(3, recovered.code)
        assertTrue(runCatching { IdentityEncryption.restore(backup, "wrong password", work.id) }.isFailure)
        assertTrue(runCatching { IdentityEncryption.restore(backup, "farm secret", "another-work") }.isFailure)
        backup[backup.lastIndex] = (backup.last().toInt() xor 1).toByte()
        assertTrue(runCatching { IdentityEncryption.restore(backup, "farm secret", work.id) }.isFailure)
    }

    @Test fun identifiesLocalAssetsOptionalFontsAndBlockingDependencies() {
        fun inspect(html: String) = OfflineCompatibility.check(work, listOf(MobileGameFile("index.html", html),
            MobileGameFile("lib/play.js", "xb.ready()")))
        assertTrue(inspect("<script src='./lib/play.js?v=2'></script>").blockers.isEmpty())
        val fonts = inspect("<link rel='stylesheet' href='https://fonts.googleapis.com/css2?family=Example'>")
        assertTrue(fonts.blockers.isEmpty()); assertEquals(1, fonts.warnings.size)
        assertTrue(inspect("<img src='missing.png'>").blockers.isNotEmpty())
        assertTrue(inspect("<script>fetch('/api/weather')</script>").blockers.isNotEmpty())
        val fallback = inspect("<script>fetch('/api/weather').catch(() => localWeather)</script>")
        assertTrue(fallback.blockers.isEmpty()); assertEquals(1, fallback.warnings.size)
        assertTrue(inspect("<script type='module'>import { farm } from 'https://example.org/farm.js'</script>").blockers.isNotEmpty())
        assertTrue(OfflineCompatibility.check(work, listOf(MobileGameFile("styles/ui.css", "body{background:url(../missing.png)}"))).blockers.isNotEmpty())
        assertTrue(inspect("<script>xiaoban.community.leaderboard()</script>").blockers.isNotEmpty())
        assertTrue(OfflineCompatibility.check(work.copy(capabilities = listOf("camera")), emptyList()).blockers.isNotEmpty())
    }
}
