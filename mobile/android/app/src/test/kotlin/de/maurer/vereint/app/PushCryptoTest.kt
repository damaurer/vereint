package de.maurer.vereint.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.PrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPrivateKeySpec
import java.util.Base64

class PushCryptoTest {

    // Beispiel aus RFC 8291, Anhang A.
    private val privateKey = privateKeyOf("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94")
    private val publicPoint =
        decode("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4")
    private val auth = decode("BTBZMqHH6r4Tts7J_aSIgg")
    private val message = decode(
        "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95" +
            "bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
    )

    @Test
    fun decryptsTheExampleOfTheStandard() {
        val plain = PushCrypto.decrypt(message, privateKey, publicPoint, auth)
        assertEquals("When I grow up, I want to be a watermelon", String(plain))
    }

    @Test
    fun rejectsChangedMessages() {
        val changed = message.copyOf().also { it[it.size - 1] = (it.last() + 1).toByte() }
        assertThrows(Exception::class.java) { PushCrypto.decrypt(changed, privateKey, publicPoint, auth) }
        assertThrows(IllegalArgumentException::class.java) {
            PushCrypto.decrypt(message.copyOf(40), privateKey, publicPoint, auth)
        }
    }

    @Test
    fun createsUncompressedPoints() {
        repeat(50) {
            val point = PushCrypto.encodePoint(PushCrypto.newKeyPair().public as ECPublicKey)
            assertEquals(65, point.size)
            assertArrayEquals(byteArrayOf(4), point.copyOf(1))
        }
    }

    private fun decode(value: String): ByteArray = Base64.getUrlDecoder().decode(value)

    private fun privateKeyOf(value: String): PrivateKey {
        val curve = AlgorithmParameters.getInstance("EC").run {
            init(ECGenParameterSpec("secp256r1"))
            getParameterSpec(ECParameterSpec::class.java)
        }
        return KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(BigInteger(1, decode(value)), curve))
    }
}
