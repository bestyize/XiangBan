package xyz.xiangban.xiaoban.apkexport

import com.android.apksig.ApkSigner
import com.android.apksig.ApkVerifier
import xyz.xiangban.xiaoban.common.community.MobileGameFile
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

internal fun apkVersion(code: Int) = "1.0.${code - 1}"

/** Only patches the trusted AAPT template. Resource IDs and references keep their original indices. */
private fun workManifest(xml: ByteArray, identity: ApkIdentity, name: String, orientation: String): ByteArray {
    val data = ByteBuffer.wrap(xml).order(ByteOrder.LITTLE_ENDIAN)
    fun u16(at: Int) = data.getShort(at).toInt() and 65535
    val pool = u16(2)
    val header = u16(pool + 2)
    val poolSize = data.getInt(pool + 4)
    val count = data.getInt(pool + 8)
    val start = data.getInt(pool + 20)
    check(u16(0) == 3 && u16(pool) == 1 && data.getInt(pool + 12) == 0)
    val utf8 = data.getInt(pool + 16) and 256 != 0
    val replacements = mapOf("xyz.xiangban.offline.template" to identity.packageName,
        "XB_EXPORT_VERSION" to apkVersion(identity.code), "XB_EXPORT_LABEL" to name)
    val extra = ByteArrayOutputStream()
    val strings = ArrayList<String>(count)
    val replaced = mutableSetOf<String>()
    for (i in 0 until count) {
        val slot = pool + header + i * 4
        val offset = pool + start + data.getInt(slot)
        // The private shell's manifest uses only short identifiers. Reject a different template format.
        val value = if (utf8) {
            val length = xml[offset + 1].toInt() and 255
            check(length < 128 && xml[offset] >= 0)
            String(xml, offset + 2, length, Charsets.UTF_8)
        } else {
            val length = u16(offset)
            check(length < 32768)
            String(xml, offset + 2, length * 2, Charsets.UTF_16LE)
        }
        strings.add(value)
        val next = replacements[value] ?: continue
        replaced += value
        data.putInt(slot, poolSize - start + extra.size())
        if (utf8) {
            val bytes = next.toByteArray()
            check(next.length < 128 && bytes.size < 128)
            extra.write(next.length); extra.write(bytes.size); extra.write(bytes); extra.write(0)
        } else {
            extra.write(next.length and 255); extra.write(next.length ushr 8)
            extra.write(next.toByteArray(Charsets.UTF_16LE)); extra.write(0); extra.write(0)
        }
    }
    check(replaced == replacements.keys)
    while (extra.size() % 4 != 0) extra.write(0)
    data.putInt(pool + 16, data.getInt(pool + 16) and 1.inv()) // Replaced strings need not be sorted.
    data.putInt(pool + 4, poolSize + extra.size())
    data.putInt(4, xml.size + extra.size())
    var chunk = pool + poolSize
    val patched = mutableSetOf<String>()
    while (chunk < xml.size) {
        val size = data.getInt(chunk + 4)
        check(size >= 8 && size <= xml.size - chunk)
        if (u16(chunk) == 0x0102) { // ResXMLTree_attrExt of a start element.
            val ext = chunk + u16(chunk + 2)
            val element = strings[data.getInt(ext + 4)]
            for (i in 0 until u16(ext + 12)) {
                val attr = ext + u16(ext + 8) + i * u16(ext + 10)
                val key = strings[data.getInt(attr + 4)]
                val next = when {
                    element == "manifest" && key == "versionCode" -> identity.code
                    element == "activity" && key == "screenOrientation" -> if (orientation == "landscape") 0 else 1
                    else -> continue
                }
                check(xml[attr + 15].toInt() == 16)
                data.putInt(attr + 16, next)
                patched += key
            }
        }
        chunk += size
    }
    check(patched == setOf("versionCode", "screenOrientation"))
    return xml.copyOfRange(0, pool + poolSize) + extra.toByteArray() + xml.copyOfRange(pool + poolSize, xml.size)
}

internal object StandaloneApk {
    fun pack(template: File, output: File, work: List<MobileGameFile>, identity: ApkIdentity, name: String,
             orientation: String, icon: ByteArray, checkpoint: () -> Unit = {}) {
        require(name.isNotBlank() && name.codePointCount(0, name.length) <= 24 && name.none(Char::isISOControl))
        require(orientation == "portrait" || orientation == "landscape")
        ZipFile(template).use { shell ->
            val marker = checkNotNull(shell.getEntry("assets/work_icon.png"))
            val iconResource = shell.entries().asSequence().single { it.name.startsWith("res/") && it.size == marker.size && it.crc == marker.crc }.name
            ZipOutputStream(output.outputStream().buffered()).use { zip ->
                fun add(path: String, bytes: ByteArray, stored: Boolean = false) {
                    checkpoint()
                    val entry = ZipEntry(path)
                    if (stored) {
                        entry.method = ZipEntry.STORED
                        entry.size = bytes.size.toLong()
                        entry.crc = CRC32().apply { update(bytes) }.value
                    }
                    zip.putNextEntry(entry); zip.write(bytes); zip.closeEntry()
                }
                for (entry in shell.entries()) {
                    if (entry.isDirectory || entry.name == marker.name) continue
                    val bytes = when (entry.name) {
                        "AndroidManifest.xml" -> workManifest(shell.getInputStream(entry).use { it.readBytes() }, identity, name, orientation)
                        iconResource -> icon
                        else -> shell.getInputStream(entry).use { it.readBytes() }
                    }
                    add(entry.name, bytes, entry.method == ZipEntry.STORED)
                }
                work.forEach { add("assets/work/${it.path}", it.bytes) }
            }
        }
    }

    fun sign(unsigned: File, signed: File, identity: ApkIdentity) {
        val signer = ApkSigner.SignerConfig.Builder("WORK", identity.key, listOf(identity.cert)).build()
        ApkSigner.Builder(listOf(signer)).setInputApk(unsigned).setOutputApk(signed)
            .setMinSdkVersion(24).setV1SigningEnabled(false).setV2SigningEnabled(true)
            .setV3SigningEnabled(false).setV4SigningEnabled(false).setAlignmentPreserved(false).build().sign()
    }

    fun verify(signed: File, identity: ApkIdentity) {
        val result = ApkVerifier.Builder(signed).setMinCheckedPlatformVersion(24).build().verify()
        check(result.isVerified && result.isVerifiedUsingV2Scheme &&
            result.signerCertificates.singleOrNull()?.encoded?.contentEquals(identity.cert.encoded) == true) { "安装包验签失败，请重试" }
    }
}
