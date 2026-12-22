import { nativePlatform } from '../pwa/platform';
import { VereintPush } from './native-plugins';

/**
 * Meldet dieses Gerät vor dem Abmelden am Server ab, damit es keine
 * Mitteilungen des Kontos mehr bekommt. Der Schalter am Gerät bleibt an; die
 * nächste Anmeldung registriert es für das dann angemeldete Konto.
 *
 * Schlägt das fehl (kein Netz), meldet sich die Person trotzdem ab.
 */
export async function removeNativePushDevice(): Promise<void> {
  try {
    const { token } = await VereintPush.currentToken();
    if (!token) return;
    const signal = AbortSignal.timeout(3_000);
    if (nativePlatform() === 'android') {
      const response = await fetch('/api/v1/notifications/subscriptions', { signal });
      const subscriptions = (await response.json()) as { id: string; endpoint: string }[];
      const match = subscriptions.find((item) => item.endpoint === token);
      if (match) await fetch(`/api/v1/notifications/subscriptions/${match.id}`, { method: 'DELETE', signal });
      return;
    }
    await fetch('/api/v1/notifications/devices/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
      signal,
    });
  } catch {
    // Siehe oben.
  }
}
