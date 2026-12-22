package de.maurer.baseservice.push

import de.maurer.baseservice.live.LiveEvent
import de.maurer.baseservice.live.LiveUpdateHub
import de.maurer.baseservice.repository.DevicePushTokenRepository
import de.maurer.baseservice.repository.PushSubscriptionRepository
import de.maurer.baseservice.tenancy.TenantContext
import jakarta.annotation.PreDestroy
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.stereotype.Component
import org.springframework.transaction.support.TransactionSynchronization
import org.springframework.transaction.support.TransactionSynchronizationManager
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Stellt Push-Nachrichten an Browser und native Apps im Hintergrund zu (TICKET-020).
 *
 * Der Versand startet erst nach dem Commit der auslösenden Transaktion. So hält
 * ein langsamer Push-Dienst keine Datenbanktransaktion offen, und der Service
 * Worker findet die Benachrichtigung bereits vor, wenn er sie nach dem Push
 * nachlädt. Dauerhaft ungültige Abonnements und Geräte werden entfernt.
 */
@Component
class PushDispatcher internal constructor(
    private val pushSubscriptionRepository: PushSubscriptionRepository,
    private val pushSender: PushSender,
    private val devicePushTokenRepository: DevicePushTokenRepository,
    private val devicePushSender: DevicePushSender,
    private val liveUpdateHub: LiveUpdateHub?,
    private val executor: ExecutorService
) {

    @Autowired
    constructor(
        pushSubscriptionRepository: PushSubscriptionRepository,
        pushSender: PushSender,
        devicePushTokenRepository: DevicePushTokenRepository,
        devicePushSender: DevicePushSender,
        liveUpdateHub: LiveUpdateHub
    ) : this(
        pushSubscriptionRepository,
        pushSender,
        devicePushTokenRepository,
        devicePushSender,
        liveUpdateHub,
        Executors.newFixedThreadPool(2) { runnable ->
            Thread(runnable, "push-dispatch").apply { isDaemon = true }
        }
    )

    private val log = LoggerFactory.getLogger(PushDispatcher::class.java)

    /**
     * Plant die Zustellung von [message] an alle Abonnements und Geräte der [userIds]. Mit
     * [live] bekommen offene Geräte zusätzlich sofort ein Live-Signal
     * `notification`, damit Zähler und Listen nicht auf die nächste Abfrage warten.
     */
    fun dispatch(userIds: Collection<UUID>, message: PushMessage, live: Boolean = true) {
        if (userIds.isEmpty()) return
        if (live) {
            liveUpdateHub?.publish(
                userIds,
                LiveEvent(type = LiveEvent.NOTIFICATION, stammtischId = TenantContext.stammtischId()?.toString())
            )
        }
        val recipients = userIds.toList()
        val task = Runnable { recipients.forEach { deliverSafely(it, message) } }

        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(object : TransactionSynchronization {
                override fun afterCommit() = executor.execute(task)
            })
        } else {
            executor.execute(task)
        }
    }

    private fun deliverSafely(userId: UUID, message: PushMessage) {
        try {
            deliver(userId, message)
        } catch (ex: Exception) {
            log.warn("push dispatch failed user={}: {}", userId, ex.javaClass.simpleName)
        }
    }

    /** Liefert die Anzahl erfolgreicher Zustellungen an [userId]. */
    internal fun deliver(userId: UUID, message: PushMessage): Int {
        var delivered = 0
        pushSubscriptionRepository.findByUserId(userId).forEach { subscription ->
            val result = pushSender.send(
                PushTarget(
                    subscriptionId = subscription.id.toString(),
                    endpoint = subscription.endpoint,
                    p256dh = subscription.p256dh,
                    auth = subscription.auth
                ),
                message
            )
            when {
                result.success -> delivered++
                result.gone -> {
                    pushSubscriptionRepository.delete(subscription)
                    log.info("removed gone push subscription={} user={}", subscription.id, userId)
                }
                else -> log.warn(
                    "push not delivered subscription={} status={} error={}",
                    subscription.id,
                    result.statusCode,
                    result.error
                )
            }
        }
        return delivered + deliverToDevices(userId, message)
    }

    private fun deliverToDevices(userId: UUID, message: PushMessage): Int {
        if (!devicePushSender.isEnabled()) return 0
        var delivered = 0
        devicePushTokenRepository.findByUserId(userId).forEach { device ->
            val result = devicePushSender.send(
                DevicePushTarget(device.id.toString(), device.token, device.p256dh, device.auth),
                message
            )
            when {
                result.success -> delivered++
                result.gone -> {
                    devicePushTokenRepository.delete(device)
                    log.info("removed gone push device={} user={}", device.id, userId)
                }
                else -> log.warn(
                    "push not delivered device={} status={} error={}",
                    device.id,
                    result.statusCode,
                    result.error
                )
            }
        }
        return delivered
    }

    @PreDestroy
    fun shutdown() {
        executor.shutdown()
        executor.awaitTermination(10, TimeUnit.SECONDS)
    }
}
