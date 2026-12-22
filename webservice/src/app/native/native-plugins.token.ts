import { InjectionToken } from '@angular/core';
import type * as NativePlugins from './native-plugins';

/** Lädt die Plugins der nativen App erst bei Bedarf; in Tests austauschbar. */
export const NATIVE_PLUGINS = new InjectionToken<
  () => Promise<Pick<typeof NativePlugins, 'VereintDevice' | 'VereintPush' | 'VereintServer'>>
>('NATIVE_PLUGINS', {
  providedIn: 'root',
  factory: () => () => import('./native-plugins'),
});
