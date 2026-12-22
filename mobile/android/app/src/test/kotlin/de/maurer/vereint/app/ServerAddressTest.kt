package de.maurer.vereint.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerAddressTest {

    @Test
    fun `reduces links to the server`() {
        assertEquals("https://app.example.org", ServerAddress.originOf("https://App.example.org/register#token"))
        assertEquals("https://app.example.org", ServerAddress.originOf("https://app.example.org:443"))
        assertEquals("https://app.example.org:8443", ServerAddress.originOf("https://app.example.org:8443/"))
    }

    @Test
    fun `rejects everything that is no secure web address`() {
        val invalid = listOf(
            null, "", "app.example.org", "http://app.example.org", "https://localhost", "javascript:alert(1)",
            "https://app.example.org@evil.test/", "https://", "capacitor://localhost"
        )
        invalid.forEach { assertNull(it, ServerAddress.originOf(it)) }
    }

    @Test
    fun `accepts only plain hosts for the login`() {
        assertTrue(ServerAddress.isHost("auth.example.org"))
        listOf(null, "", "localhost", "auth.example.org/x", "auth.example.org:1", "-a.example.org", "*.example.org")
            .forEach { assertFalse(it, ServerAddress.isHost(it)) }
    }
}
