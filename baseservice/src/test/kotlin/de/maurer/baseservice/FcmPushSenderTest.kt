package de.maurer.baseservice

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.sun.net.httpserver.HttpServer
import de.maurer.baseservice.controller.PushRelayController
import de.maurer.baseservice.controller.PushRelayRequest
import de.maurer.baseservice.push.DevicePushTarget
import de.maurer.baseservice.push.EncryptedPush
import de.maurer.baseservice.push.FcmProperties
import de.maurer.baseservice.push.FcmPushSender
import de.maurer.baseservice.push.NoOpDevicePushSender
import de.maurer.baseservice.push.PushMessage
import de.maurer.baseservice.push.RelayPushSender
import de.maurer.baseservice.push.WebPushEncryption
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.URLDecoder
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.concurrent.Executors

/** Versand an native Apps gegen einen lokalen Ersatz für Google. */
class FcmPushSenderTest {

    private val objectMapper = ObjectMapper()
    private val urlEncoder = Base64.getUrlEncoder().withoutPadding()
    private val urlDecoder = Base64.getUrlDecoder()
    private val serviceKeys: KeyPair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
    private val device: KeyPair =
        KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
    private val authSecret = ByteArray(16) { it.toByte() }

    private lateinit var server: HttpServer
    private val tokenRequests = mutableListOf<String>()
    private val messages = mutableListOf<Pair<String, JsonNode>>()
    private val answers = ArrayDeque<Pair<Int, String>>()

    private val message = PushMessage(
        title = "Anna in Stammtisch",
        body = "Bin gleich da 🍻",
        type = "chat_message",
        link = "/chat?id=42",
        stammtischId = "group-1",
        tag = "/chat?id=42"
    )

    @BeforeEach
    fun start() {
        server = HttpServer.create(InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0)
        // Die Weiterleitung ruft aus einer Anfrage heraus eine zweite auf.
        server.executor = Executors.newCachedThreadPool { Thread(it).apply { isDaemon = true } }
        server.createContext("/token") { exchange ->
            tokenRequests += String(exchange.requestBody.readAllBytes())
            val body = """{"access_token":"access-${tokenRequests.size}","expires_in":3599}""".toByteArray()
            exchange.sendResponseHeaders(200, body.size.toLong())
            exchange.responseBody.use { it.write(body) }
        }
        server.createContext("/v1/projects/demo/messages:send") { exchange ->
            messages += exchange.requestHeaders.getFirst("Authorization") to
                objectMapper.readTree(exchange.requestBody.readAllBytes())
            val (status, text) = answers.removeFirstOrNull() ?: (200 to "{}")
            exchange.sendResponseHeaders(status, text.length.toLong())
            exchange.responseBody.use { it.write(text.toByteArray()) }
        }
        server.start()
    }

    @AfterEach
    fun stop() = server.stop(0)

    private fun url() = "http://127.0.0.1:${server.address.port}"

    private fun serviceAccount(): String {
        val mime = Base64.getMimeEncoder(64, "\n".toByteArray())
        return objectMapper.writeValueAsString(
            mapOf(
                "project_id" to "demo",
                "client_email" to "push@demo.example",
                "private_key_id" to "key-1",
                "private_key" to
                    "-----BEGIN PRIVATE KEY-----\n${mime.encodeToString(serviceKeys.private.encoded)}\n-----END PRIVATE KEY-----\n",
                "token_uri" to "${url()}/token"
            )
        )
    }

    private fun sender(account: String = serviceAccount()) =
        FcmPushSender(FcmProperties(true, "", account), objectMapper, 60, messagingUrl = url())

    private fun target() = DevicePushTarget(
        deviceId = "d1",
        token = "fcm-token",
        p256dh = urlEncoder.encodeToString(WebPushEncryption.encodePoint(device.public as ECPublicKey)),
        auth = urlEncoder.encodeToString(authSecret)
    )

    @Test
    fun `sends encrypted content with a signed and reused access token`() {
        val sender = sender()
        assertTrue(sender.send(target(), message).success)
        assertTrue(sender.send(target(), message).success)

        assertEquals(1, tokenRequests.size)
        val assertion = URLDecoder.decode(tokenRequests.single().substringAfter("assertion="), Charsets.UTF_8)
        val (header, claims, signature) = assertion.split(".")
        assertTrue(
            Signature.getInstance("SHA256withRSA").apply {
                initVerify(serviceKeys.public)
                update("$header.$claims".toByteArray())
            }.verify(urlDecoder.decode(signature))
        )
        val claimsJson = objectMapper.readTree(urlDecoder.decode(claims))
        assertEquals("push@demo.example", claimsJson["iss"].asText())
        assertEquals("${url()}/token", claimsJson["aud"].asText())

        val (authorization, json) = messages.first()
        assertEquals("Bearer access-1", authorization)
        val sent = json["message"]
        assertEquals("fcm-token", sent["fid"].asText())
        assertEquals("HIGH", sent["android"]["priority"].asText())
        assertEquals("60s", sent["android"]["ttl"].asText())
        assertEquals("Neue Mitteilung", sent["apns"]["payload"]["aps"]["alert"]["body"].asText())
        assertEquals(1, sent["apns"]["payload"]["aps"]["mutable-content"].asInt())

        // Google und Apple sehen weder Text noch Ziel.
        assertFalse(json.toString().contains("Anna") || json.toString().contains("/chat"))
        val encrypted = Base64.getDecoder().decode(sent["data"]["enc"].asText())
        val content = objectMapper.readTree(WebPushTestDecryption.decrypt(encrypted, device, authSecret))
        assertEquals("Anna in Stammtisch", content["title"].asText())
        assertEquals("/chat?id=42", content["url"].asText())
        assertEquals("group-1", content["stammtischId"].asText())
    }

    @Test
    fun `stays below the size limit of Google and Apple`() {
        val long = PushMessage("Ü".repeat(500), "€".repeat(4000), "x".repeat(64), "/" + "p".repeat(500), "g".repeat(36), "/" + "p".repeat(500))
        val push = EncryptedPush.of(target(), long, 60, objectMapper)
        assertTrue(objectMapper.writeValueAsBytes(sender().messageOf(push)).size < 4096 + 512)
        val enc = ((sender().messageOf(push)["message"] as Map<*, *>)["data"] as Map<*, *>)["enc"] as String
        assertTrue(enc.length < 3800, "enc: ${enc.length}")
    }

    @Test
    fun `only an unregistered token counts as gone`() {
        val sender = sender()
        answers += 404 to """{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}"""
        answers += 404 to """{"error":{"message":"Requested entity was not found."}}"""
        answers += 503 to "{}"
        assertTrue(sender.send(target(), message).gone)
        assertFalse(sender.send(target(), message).gone)
        assertFalse(sender.send(target(), message).gone)
    }

    @Test
    fun `fetches a new access token once after a 401`() {
        answers += 401 to "{}"
        assertTrue(sender().send(target(), message).success)
        assertEquals(listOf("Bearer access-1", "Bearer access-2"), messages.map { it.first })
    }

    @Test
    fun `accepts a base64 encoded key and rejects others without leaking them`() {
        assertTrue(sender(Base64.getEncoder().encodeToString(serviceAccount().toByteArray())).send(target(), message).success)
        val error = assertThrows(IllegalArgumentException::class.java) { sender("{\"private_key\":\"geheim\"}") }
        assertFalse(error.message!!.contains("geheim"))
    }

    @Test
    fun `another server delivers through the relay without revealing the content`() {
        val relay = PushRelayController(sender())
        val requests = mutableListOf<String>()
        server.createContext(RelayPushSender.PATH) { exchange ->
            val body = String(exchange.requestBody.readAllBytes()).also { requests += it }
            val json = objectMapper.readTree(body)
            val status = relay.relay(
                PushRelayRequest(json["fid"].asText(), json["enc"].asText(), json["topic"].asText(), json["ttlSeconds"].asLong())
            ).statusCode.value()
            exchange.sendResponseHeaders(status, -1)
            exchange.close()
        }
        val foreign = RelayPushSender("${url()}/", objectMapper, 60)
        assertTrue(foreign.send(target(), message).success)

        assertFalse(requests.single().contains("Anna") || requests.single().contains("/chat"))
        val sent = messages.single().second["message"]
        assertEquals("fcm-token", sent["fid"].asText())
        assertEquals("60s", sent["android"]["ttl"].asText())
        val content = WebPushTestDecryption.decrypt(Base64.getDecoder().decode(sent["data"]["enc"].asText()), device, authSecret)
        assertEquals("Anna in Stammtisch", objectMapper.readTree(content)["title"].asText())

        answers += 404 to """{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}"""
        answers += 503 to "{}"
        assertTrue(foreign.send(target(), message).gone)
        val failed = foreign.send(target(), message)
        assertFalse(failed.success || failed.gone)
    }

    @Test
    fun `the relay needs its own access to Firebase`() {
        assertThrows(IllegalArgumentException::class.java) { PushRelayController(NoOpDevicePushSender) }
    }
}
