package de.maurer.vereint.app

import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Empfängerseite von RFC 8291 (`aes128gcm`). Der Absender ist
 * `WebPushEncryption` im baseservice; dort steht auch, wie die Schlüssel entstehen.
 */
object PushCrypto {

    private const val POINT_LENGTH = 65
    private const val HEADER_LENGTH = 16 + 4 + 1

    fun newKeyPair(): KeyPair =
        KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()

    /** Unkomprimierter Punkt (65 Byte), wie ihn der Server als `p256dh` erwartet. */
    fun encodePoint(key: ECPublicKey): ByteArray =
        byteArrayOf(4) + fixed(key.w.affineX) + fixed(key.w.affineY)

    /** Wirft, wenn die Nachricht nicht für diesen Schlüssel bestimmt oder verändert ist. */
    fun decrypt(message: ByteArray, privateKey: PrivateKey, publicPoint: ByteArray, auth: ByteArray): ByteArray {
        require(message.size > HEADER_LENGTH + POINT_LENGTH) { "message too short" }
        val buffer = ByteBuffer.wrap(message)
        val salt = ByteArray(16).also(buffer::get)
        buffer.int // Datensatzgröße; der Server schickt immer genau einen Datensatz.
        require(buffer.get().toInt() == POINT_LENGTH) { "unexpected key length" }
        val senderPoint = ByteArray(POINT_LENGTH).also(buffer::get)
        val ciphertext = ByteArray(buffer.remaining()).also(buffer::get)

        val secret = KeyAgreement.getInstance("ECDH").run {
            init(privateKey)
            doPhase(decodePoint(senderPoint), true)
            generateSecret()
        }
        val one = byteArrayOf(1)
        val ikm = hmac(hmac(auth, secret), "WebPush: info\u0000".toByteArray() + publicPoint + senderPoint + one)
        val prk = hmac(salt, ikm)
        val key = hmac(prk, "Content-Encoding: aes128gcm\u0000".toByteArray() + one).copyOf(16)
        val nonce = hmac(prk, "Content-Encoding: nonce\u0000".toByteArray() + one).copyOf(12)

        val padded = Cipher.getInstance("AES/GCM/NoPadding").run {
            init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
            doFinal(ciphertext)
        }
        // Auffüllung: Nullbytes hinter dem Trennzeichen 0x02 (letzter Datensatz).
        val end = padded.indexOfLast { it.toInt() != 0 }
        require(end >= 0 && padded[end].toInt() == 2) { "missing delimiter" }
        return padded.copyOf(end)
    }

    private fun decodePoint(point: ByteArray): ECPublicKey {
        require(point[0].toInt() == 4) { "compressed point" }
        val curve = AlgorithmParameters.getInstance("EC").run {
            init(ECGenParameterSpec("secp256r1"))
            getParameterSpec(ECParameterSpec::class.java)
        }
        val w = ECPoint(BigInteger(1, point.copyOfRange(1, 33)), BigInteger(1, point.copyOfRange(33, 65)))
        return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(w, curve)) as ECPublicKey
    }

    private fun hmac(key: ByteArray, data: ByteArray): ByteArray =
        Mac.getInstance("HmacSHA256").run {
            init(SecretKeySpec(key, "HmacSHA256"))
            doFinal(data)
        }

    private fun fixed(value: BigInteger): ByteArray {
        val bytes = value.toByteArray().dropWhile { it.toInt() == 0 }.toByteArray()
        return ByteArray(32 - bytes.size) + bytes
    }
}
