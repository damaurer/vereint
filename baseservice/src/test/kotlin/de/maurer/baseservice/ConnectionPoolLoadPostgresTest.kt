package de.maurer.baseservice

import de.maurer.baseservice.dto.CreateMemberInviteRequest
import de.maurer.baseservice.dto.CreateStammtischRequest
import de.maurer.baseservice.dto.SendMessageRequest
import de.maurer.baseservice.security.UserPrincipal
import de.maurer.baseservice.security.UserRole
import de.maurer.baseservice.service.DirectMessageService
import de.maurer.baseservice.service.MemberInviteService
import de.maurer.baseservice.service.PlatformService
import de.maurer.baseservice.service.UserService
import de.maurer.baseservice.support.DefaultStammtischExtension.Companion.DEFAULT_STAMMTISCH_ID
import de.maurer.baseservice.tenancy.TenantContext
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.http.MediaType
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt
import org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity
import org.springframework.test.context.ActiveProfiles
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post
import org.springframework.test.web.servlet.setup.DefaultMockMvcBuilder
import org.springframework.test.web.servlet.setup.MockMvcBuilders
import org.springframework.web.context.WebApplicationContext
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import org.testcontainers.postgresql.PostgreSQLContainer
import org.testcontainers.utility.DockerImageName
import java.util.UUID
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Der Verbindungspool darf unter gleichzeitigen Anfragen nicht hängen.
 *
 * Früher hielten Anfragen wie die Chat-Liste, ihr Ungelesen-Zähler,
 * Direktnachrichten, Freunde und die persönlichen Mitteilungen eine
 * Verbindung in ihrer Transaktion und holten sich für die Mitgliedschaften
 * (System-Kontext) eine zweite. Kamen so viele davon gleichzeitig, wie der
 * Pool Verbindungen hat, wartete jede auf eine zweite, die nie frei wurde: Der
 * Fachservice antwortete nicht mehr, bis der Pool aufgab (lokal: zehn
 * Verbindungen, „Fachservice nicht erreichbar“ im BFF).
 *
 * Der Test lässt einen Pool mit nur zwei Verbindungen von acht Threads
 * gleichzeitig mit genau diesen Anfragen belasten, auf PostgreSQL mit Row
 * Level Security wie in Produktion. Jede Anfrage muss mit 2xx antworten.
 * Die Prüfung auf verschachtelte Transaktionen ist hier aus, damit der Test
 * das Verhalten des Pools selbst prüft.
 */
@SpringBootTest(
    properties = [
        "vereint.tenancy.row-level-security=true",
        "vereint.tenancy.fail-on-nested-transactions=false",
        "spring.datasource.hikari.maximum-pool-size=2",
        "spring.datasource.hikari.minimum-idle=2",
        "spring.datasource.hikari.connection-timeout=3000"
    ]
)
@ActiveProfiles("test")
@Testcontainers(disabledWithoutDocker = true)
class ConnectionPoolLoadPostgresTest @Autowired constructor(
    private val context: WebApplicationContext,
    private val platformService: PlatformService,
    private val memberInviteService: MemberInviteService,
    private val userService: UserService,
    private val directMessageService: DirectMessageService
) {

    private lateinit var mockMvc: MockMvc
    private lateinit var alice: UserPrincipal
    private lateinit var conversationId: UUID

    @BeforeEach
    fun setup() {
        mockMvc = MockMvcBuilders.webAppContextSetup(context)
            .apply<DefaultMockMvcBuilder>(springSecurity())
            .build()

        val platform = UserPrincipal(
            subject = "kc-pool-platform-${UUID.randomUUID()}",
            displayName = "Plattform",
            roles = setOf(UserRole.ADMIN),
            platformAdmin = true
        )
        val groupB = UUID.fromString(platformService.create(CreateStammtischRequest(name = "Pool B"), platform).id)
        val adminB = platform.copy(roles = setOf(UserRole.ADMIN, UserRole.MEMBER), stammtischId = groupB.toString())

        alice = person("Alice")
        val bob = person("Bob")
        // Alice ist in zwei Gruppen: Die Chat-Liste liest dann je Gruppe.
        val token = TenantContext.runIn(groupB) { memberInviteService.createInvite(CreateMemberInviteRequest(), adminB).token }
        TenantContext.runWithoutTenant { memberInviteService.join(token, alice) }

        conversationId = UUID.fromString(directMessageService.start(idOf(alice).toString(), bob).id)
        directMessageService.send(conversationId, SendMessageRequest(message = "Hallo Alice"), bob)
    }

    private fun person(name: String) =
        UserPrincipal(subject = "kc-pool-$name-${UUID.randomUUID()}", displayName = name, roles = setOf(UserRole.MEMBER))
            .also { idOf(it) }

    private fun idOf(principal: UserPrincipal) = TenantContext.runWithoutTenant { userService.getOrCreateUser(principal) }.id

    private fun asAlice(request: MockHttpServletRequestBuilder) =
        request.header("X-Stammtisch-Id", DEFAULT_STAMMTISCH_ID.toString()).with(jwt().jwt { it.subject(alice.subject) })

    @Test
    fun `parallel chat polling and personal requests do not exhaust a small pool`() {
        val requests: List<() -> MockHttpServletRequestBuilder> = listOf(
            { get("/api/v1/chats/unread-count") },
            { get("/api/v1/chats") },
            { get("/api/v1/direct-conversations") },
            { get("/api/v1/direct-conversations/unread-count") },
            { get("/api/v1/friends") },
            { get("/api/v1/friends/contacts") },
            { get("/api/v1/personal-notifications") },
            { get("/api/v1/stammtische") },
            { get("/api/v1/auth/access") },
            { get("/api/v1/calendar") },
            {
                post("/api/v1/direct-conversations/$conversationId/messages")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("""{"message":"Hallo Bob"}""")
            }
        )
        val calls = (1..4).flatMap { round -> requests.mapIndexed { index, request -> "$round/$index" to request } }

        val executor = Executors.newFixedThreadPool(8)
        try {
            val results = executor.invokeAll(
                calls.map { (name, request) ->
                    Callable {
                        val response = mockMvc.perform(asAlice(request())).andReturn().response
                        "$name ${request().buildRequest(context.servletContext!!).requestURI} -> ${response.status}"
                    }
                },
                2,
                TimeUnit.MINUTES
            ).map { it.get() }

            val failed = results.filterNot { it.substringAfterLast("-> ").toInt() in 200..299 }
            assertEquals(emptyList<String>(), failed, "Anfragen ohne Erfolg unter Last")
        } finally {
            executor.shutdownNow()
        }
    }

    companion object {
        @Container
        @JvmStatic
        val postgres: PostgreSQLContainer =
            PostgreSQLContainer(DockerImageName.parse("postgres:18-alpine")).withInitScript("db/rls-init.sql")

        @DynamicPropertySource
        @JvmStatic
        fun datasourceProperties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url") {
                "jdbc:postgresql://${postgres.host}:${postgres.getMappedPort(PostgreSQLContainer.POSTGRESQL_PORT)}/vereint_app"
            }
            registry.add("spring.datasource.username") { "vereint_app" }
            registry.add("spring.datasource.password") { "vereint_app" }
            registry.add("spring.datasource.driver-class-name") { "org.postgresql.Driver" }
            registry.add("spring.jpa.properties.hibernate.dialect") { "org.hibernate.dialect.PostgreSQLDialect" }
        }
    }
}
