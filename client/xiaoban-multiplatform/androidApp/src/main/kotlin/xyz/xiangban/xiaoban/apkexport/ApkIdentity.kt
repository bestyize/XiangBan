package xyz.xiangban.xiaoban.apkexport

import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import javax.security.auth.x500.X500Principal

internal data class ApkIdentity(
    val workId: String, val packageName: String, val code: Int,
    val key: PrivateKey, val cert: X509Certificate,
) {
    val fingerprint: String get() = MessageDigest.getInstance("SHA-256").digest(cert.encoded).joinToString("") { "%02x".format(it) }

    fun encode(): ByteArray = ByteArrayOutputStream().also { bytes ->
        DataOutputStream(bytes).use {
            it.writeUTF(workId); it.writeUTF(packageName); it.writeInt(code)
            for (part in listOf(key.encoded, cert.encoded)) { it.writeInt(part.size); it.write(part) }
        }
    }.toByteArray()

    companion object {
        fun newPackageName() = "xyz.xiangban.app.w" + UUID.randomUUID().toString().replace("-", "")

        fun create(workId: String, packageName: String = newPackageName()): ApkIdentity {
            val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
            // A self-issued X.509 certificate for this exportable software key, using JCA for all cryptography.
            val name = X500Principal("CN=Xiaoban offline work").encoded
            val sha256WithRsa = byteArrayOf(48, 13, 6, 9, 42, -122, 72, -122, -9, 13, 1, 1, 11, 5, 0)
            val serial = BigInteger(128, SecureRandom()).setBit(0)
            val validity = der(48, der(23, "200101000000Z".toByteArray()), der(24, "21200101000000Z".toByteArray()))
            val tbs = der(48, der(2, serial.toByteArray()), sha256WithRsa, name, validity, name, pair.public.encoded)
            val sig = Signature.getInstance("SHA256withRSA").run { initSign(pair.private); update(tbs); sign() }
            val cert = certificate(der(48, tbs, sha256WithRsa, der(3, byteArrayOf(0), sig)))
            return ApkIdentity(workId, packageName, 0, pair.private, cert)
        }

        private fun der(tag: Int, vararg values: ByteArray): ByteArray {
            val size = values.sumOf { it.size }
            val length = if (size < 128) byteArrayOf(size.toByte()) else {
                val bytes = BigInteger.valueOf(size.toLong()).toByteArray().dropWhile { it == 0.toByte() }.toByteArray()
                byteArrayOf((128 + bytes.size).toByte()) + bytes
            }
            return ByteArrayOutputStream().apply { write(tag); write(length); values.forEach { write(it) } }.toByteArray()
        }

        private fun certificate(bytes: ByteArray) =
            CertificateFactory.getInstance("X.509").generateCertificate(bytes.inputStream()) as X509Certificate

        fun decode(bytes: ByteArray, expectedWork: String): ApkIdentity = DataInputStream(bytes.inputStream()).use { input ->
            val work = input.readUTF()
            val pkg = input.readUTF()
            val code = input.readInt()
            require(work == expectedWork && pkg.matches(Regex("xyz\\.xiangban\\.app\\.w[0-9a-f]{32}")) && code in 1..2_100_000_000) { "发布身份与这件作品不匹配" }
            fun readPart(): ByteArray {
                val size = input.readInt()
                require(size in 1..8192 && size <= input.available()) { "发布身份文件损坏" }
                return ByteArray(size).also(input::readFully)
            }
            val key = KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(readPart()))
            val cert = certificate(readPart())
            require(input.read() == -1)
            // Check possession as well as the public certificate before adopting a restored identity.
            val challenge = ByteArray(32).also(SecureRandom()::nextBytes)
            val verifier = Signature.getInstance("SHA256withRSA")
            verifier.initSign(key); verifier.update(challenge)
            val signed = verifier.sign()
            verifier.initVerify(cert); verifier.update(challenge)
            require(verifier.verify(signed)) { "备份的签名密钥与证书不匹配" }
            ApkIdentity(work, pkg, code, key, cert)
        }
    }
}

internal object IdentityEncryption {
    private val magic = "XBKEY1".toByteArray()
    const val MAX_BACKUP = 32 * 1024

    fun seal(key: SecretKey, bytes: ByteArray): ByteArray = Cipher.getInstance("AES/GCM/NoPadding").run {
        init(Cipher.ENCRYPT_MODE, key)
        check(iv.size == 12)
        iv + doFinal(bytes)
    }
    fun open(key: SecretKey, bytes: ByteArray): ByteArray = Cipher.getInstance("AES/GCM/NoPadding").run {
        require(bytes.size in 28..MAX_BACKUP)
        init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, 12))
        doFinal(bytes, 12, bytes.size - 12)
    }

    // HMAC-SHA1 as a PBKDF2 PRF is available on the full host range (Android 7+).
    private fun passwordKey(password: String, salt: ByteArray): SecretKey {
        require(password.length >= 6) { "备份口令至少 6 位" }
        val spec = PBEKeySpec(password.toCharArray(), salt, 600_000, 256)
        return try { SecretKeySpec(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA1").generateSecret(spec).encoded, "AES") }
        finally { spec.clearPassword() }
    }
    fun backup(identity: ApkIdentity, password: String): ByteArray {
        val salt = ByteArray(16).also(SecureRandom()::nextBytes)
        val encoded = identity.encode()
        return try { magic + salt + seal(passwordKey(password, salt), encoded) } finally { encoded.fill(0) }
    }
    fun restore(bytes: ByteArray, password: String, work: String): ApkIdentity {
        val offset = magic.size + 16
        require(bytes.size in offset + 28..MAX_BACKUP && bytes.take(magic.size).toByteArray().contentEquals(magic)) { "请选择有效的 .xbkey 备份" }
        val plaintext = try { open(passwordKey(password, bytes.copyOfRange(magic.size, offset)), bytes.copyOfRange(offset, bytes.size)) }
        catch (_: java.security.GeneralSecurityException) { throw IllegalArgumentException("备份口令错误或文件已损坏") }
        return try { ApkIdentity.decode(plaintext, work) } finally { plaintext.fill(0) }
    }
}
