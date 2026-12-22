import { inject } from '@angular/core';
import { RedirectFunction, Router, Routes } from '@angular/router';
import { AppShellComponent } from './shell/app-shell.component';
import {
  authGuard,
  contextGuard,
  groupFeatureGuard,
  guestGuard,
  homeGuard,
  permissionGuard,
  platformGuard,
  signedInGuard,
  termsConsentGuard,
} from './auth/auth.guards';
import { TERMS_CONSENT_PATH } from './legal/terms-status.service';
import { kioskGuard } from './kiosk/kiosk.guard';

/** Sichtbare Adressen der Gruppen-Seiten (im Code weiterhin „Stammtisch“). */
export const GROUP_CHOICE_PATH = 'gruppen';
export const GROUP_SETTINGS_PATH = 'gruppe';
export const GROUP_OPEN_PATH = 'gruppe-eroeffnen';

/**
 * Frühere Adressen (`/stammtische`, `/stammtisch`, `/eroeffnen`) führen auf die
 * neuen; Query-Parameter (etwa `returnTo`) und Fragment bleiben erhalten.
 */
export function legacyRedirect(target: string): RedirectFunction {
  return ({ queryParams, fragment }) =>
    inject(Router).createUrlTree([`/${target}`], { queryParams, fragment: fragment ?? undefined });
}

/**
 * `data.title`, `data.description` und `data.access` sind Übersetzungsschlüssel
 * (Namensraum `routes`); Shell und Platzhalterseite übersetzen sie beim Anzeigen.
 */
export const routes: Routes = [
  { path: '', pathMatch: 'full', canActivate: [kioskGuard, homeGuard], children: [] },
  {
    path: 'auth/error',
    data: { mode: 'error', title: 'routes.authError.title', description: 'routes.authError.description', access: 'routes.access.public' },
    loadComponent: () => import('./auth/auth-status.component').then((m) => m.AuthStatusComponent),
  },
  {
    path: 'auth/logged-out',
    data: { mode: 'loggedOut', title: 'routes.loggedOut.title', description: 'routes.loggedOut.description', access: 'routes.access.public' },
    loadComponent: () => import('./auth/auth-status.component').then((m) => m.AuthStatusComponent),
  },
  {
    path: 'invite/accept',
    canActivate: [kioskGuard],
    data: { title: 'routes.inviteAccept.title', description: 'routes.inviteAccept.description', access: 'routes.access.invite' },
    loadComponent: () => import('./guest/invite-accept.component').then((m) => m.InviteAcceptComponent),
  },
  {
    path: 'register',
    canActivate: [kioskGuard],
    data: { title: 'Registrieren', description: 'Mit einem Einladungslink als Mitglied registrieren.', access: 'Gültiger Einladungslink erforderlich' },
    loadComponent: () => import('./auth/register.component').then((m) => m.RegisterComponent),
  },
  {
    // Eigene Gruppe eröffnen: ohne Konto samt Registrierung, angemeldet nur mit Namen.
    path: GROUP_OPEN_PATH,
    canActivate: [kioskGuard],
    data: { title: 'routes.stammtischOpen.title', description: 'routes.stammtischOpen.description', access: 'routes.access.public' },
    loadComponent: () => import('./stammtisch/stammtisch-open.component').then((m) => m.StammtischOpenComponent),
  },
  {
    // Anderen Vereint-Server wählen, von der Anmeldeseite aus.
    path: 'server',
    canActivate: [kioskGuard],
    data: { title: 'routes.serverChoice.title', description: 'routes.serverChoice.description', access: 'routes.access.public' },
    loadComponent: () => import('./server-choice/server-choice.component').then((m) => m.ServerChoiceComponent),
  },
  {
    // Ohne gewählte Gruppe: auswählen, beitreten oder (Plattform-Admin) anlegen.
    path: GROUP_CHOICE_PATH,
    canActivate: [kioskGuard, signedInGuard],
    data: { title: 'routes.stammtische.title', description: 'routes.stammtische.description', access: 'routes.access.protected' },
    loadComponent: () => import('./stammtisch/stammtisch-choice.component').then((m) => m.StammtischChoiceComponent),
  },
  { path: 'eroeffnen', pathMatch: 'full', redirectTo: legacyRedirect(GROUP_OPEN_PATH) },
  { path: 'stammtische', pathMatch: 'full', redirectTo: legacyRedirect(GROUP_CHOICE_PATH) },
  { path: 'stammtisch', pathMatch: 'full', redirectTo: legacyRedirect(GROUP_SETTINGS_PATH) },
  {
    path: 'plattform',
    canActivate: [kioskGuard, platformGuard],
    data: { title: 'routes.platform.title', description: 'routes.platform.description', access: 'routes.access.platform' },
    loadComponent: () => import('./stammtisch/platform.component').then((m) => m.PlatformComponent),
  },
  {
    // Meldungen zu Direktnachrichten (#153), nur Anwendungs-Administration.
    path: 'plattform/meldungen',
    canActivate: [kioskGuard, platformGuard],
    data: {
      scope: 'platform',
      title: 'routes.platformReports.title',
      description: 'routes.platformReports.description',
      access: 'routes.access.platform',
    },
    loadComponent: () => import('./moderation/reports.component').then((m) => m.ReportsComponent),
  },
  {
    // Rechtstexte: ohne Anmeldung und auch im Kiosk-Modus erreichbar.
    path: 'impressum',
    data: { title: 'routes.imprint.title', description: 'routes.imprint.description', access: 'routes.access.public' },
    loadComponent: () => import('./legal/impressum.component').then((m) => m.ImpressumComponent),
  },
  {
    path: 'agb',
    data: { title: 'routes.terms.title', description: 'routes.terms.description', access: 'routes.access.public' },
    loadComponent: () => import('./legal/agb.component').then((m) => m.AgbComponent),
  },
  {
    // AGB-Sperre nach dem Login: der aktuellen Fassung zustimmen oder abmelden.
    path: TERMS_CONSENT_PATH,
    canActivate: [kioskGuard, termsConsentGuard],
    data: { title: 'routes.termsConsent.title', description: 'routes.termsConsent.description', access: 'routes.access.protected' },
    loadComponent: () => import('./legal/terms-gate.component').then((m) => m.TermsGateComponent),
  },
  {
    path: '403',
    data: { title: 'routes.forbidden.title', description: 'routes.forbidden.description', access: 'routes.access.denied' },
    loadComponent: () => import('./errors/forbidden.component').then((m) => m.ForbiddenComponent),
  },
  {
    path: '404',
    data: { title: 'routes.notFound.title', description: 'routes.notFound.description', access: 'routes.access.public' },
    loadComponent: () => import('./errors/not-found.component').then((m) => m.NotFoundComponent),
  },
  {
    // Layout-Route: genau eine AppShell umschließt alle geschützten Routen
    // (TICKET-032). Die Kindrouten behalten ihre Guards und `route.data`.
    // Im Kiosk-Modus führt jede Kindroute außer `/tablet` zurück aufs Terminal.
    path: '',
    component: AppShellComponent,
    canActivateChild: [kioskGuard],
    children: [
      { path: 'app', redirectTo: 'dashboard', pathMatch: 'full' },
      {
        path: 'dashboard',
    canActivate: [authGuard],
    data: { title: 'routes.dashboard.title', description: 'routes.dashboard.description', access: 'routes.access.protected' },
    loadComponent: () => import('./member/dashboard.component').then((m) => m.DashboardComponent),
  },
  {
    path: 'profile',
    canActivate: [authGuard],
    data: { title: 'routes.profile.title', description: 'routes.profile.description', access: 'routes.access.protected' },
    loadComponent: () => import('./member/profile.component').then((m) => m.ProfileComponent),
  },
  {
    path: 'wallet',
    canActivate: [authGuard, groupFeatureGuard],
    data: { groupFeature: 'credit', title: 'routes.wallet.title', description: 'routes.wallet.description', access: 'routes.access.protected' },
    loadComponent: () => import('./member/wallet.component').then((m) => m.WalletComponent),
  },
  {
    path: 'purchases',
    canActivate: [authGuard, groupFeatureGuard],
    data: { groupFeature: 'credit', title: 'routes.purchases.title', description: 'routes.purchases.description', access: 'routes.access.protected' },
    loadComponent: () => import('./member/purchases.component').then((m) => m.PurchasesComponent),
  },
  {
    path: 'scan',
    canActivate: [authGuard, groupFeatureGuard],
    data: { groupFeature: 'drinks', back: '/wallet', title: 'routes.scan.title', description: 'routes.scan.description', access: 'routes.access.protected' },
    loadComponent: () => import('./scan/scan.component').then((m) => m.ScanComponent),
  },
  {
    path: 'events',
    canActivate: [authGuard],
    data: { title: 'routes.events.title', description: 'routes.events.description', access: 'routes.access.protected' },
    loadComponent: () => import('./member/events.component').then((m) => m.EventsComponent),
  },
  {
    // Muss vor `events/:eventId` stehen, sonst gilt `new` als Event-ID.
    path: 'events/new',
    canActivate: [authGuard],
    data: { back: '/events', title: 'routes.eventCreate.title', description: 'routes.eventCreate.description', access: 'routes.access.protected' },
    loadComponent: () => import('./events/event-create.component').then((m) => m.EventCreateComponent),
  },
  {
    path: 'events/:eventId',
    canActivate: [authGuard],
    data: { back: '/events', title: 'routes.eventDetail.title', description: 'routes.eventDetail.description', access: 'routes.access.protected' },
    loadComponent: () => import('./member/event-detail.component').then((m) => m.EventDetailComponent),
  },
  {
    path: 'events/:eventId/manage',
    canActivate: [authGuard],
    data: { back: '/events/:eventId', title: 'routes.eventManage.title', description: 'routes.eventManage.description', access: 'routes.access.protected' },
    loadComponent: () => import('./events/event-manage.component').then((m) => m.EventManageComponent),
  },
  {
    // Runde am eigenen Handy ausgeben (Issue #81).
    path: 'events/:eventId/runde',
    canActivate: [authGuard, groupFeatureGuard],
    data: { groupFeature: 'credit', back: '/events/:eventId', title: 'routes.roundGive.title', description: 'routes.roundGive.description', access: 'routes.access.protected' },
    loadComponent: () => import('./rounds/round-give.component').then((m) => m.RoundGiveComponent),
  },
  {
    path: 'guest/:eventId',
    canActivate: [guestGuard],
    data: { title: 'routes.guestEvent.title', description: 'routes.guestEvent.description', access: 'routes.access.guestToken' },
    loadComponent: () => import('./guest/guest-event.component').then((m) => m.GuestEventComponent),
  },
  {
    path: 'catalog',
    canActivate: [authGuard, groupFeatureGuard],
    data: { groupFeature: 'drinks', title: 'routes.catalog.title', description: 'routes.catalog.description', access: 'routes.access.protected' },
    loadComponent: () => import('./catalog/catalog.component').then((m) => m.CatalogComponent),
  },
  {
    path: 'sublists',
    canActivate: [authGuard, groupFeatureGuard],
    data: { groupFeature: 'drinks', title: 'routes.sublists.title', description: 'routes.sublists.description', access: 'routes.access.protected' },
    loadComponent: () => import('./sublists/sublists.component').then((m) => m.SublistsComponent),
  },
  {
    path: 'chat',
    canActivate: [authGuard],
    data: { title: 'routes.chat.title', description: 'routes.chat.description', access: 'routes.access.protected' },
    loadComponent: () => import('./chat/chat.component').then((m) => m.ChatComponent),
  },
  {
    // Früher eigene Seite; Direktnachrichten stehen jetzt in der gemeinsamen Chat-Liste.
    // Alte Links und Mitteilungen (`/direktnachrichten?id=…`) landen dort, `?id` bleibt erhalten.
    path: 'direktnachrichten',
    redirectTo: 'chat',
  },
  {
    // Persönlicher Kalender über alle eigenen Gruppen.
    path: 'kalender',
    canActivate: [authGuard],
    data: { title: 'routes.calendar.title', description: 'routes.calendar.description', access: 'routes.access.protected' },
    loadComponent: () => import('./personal/calendar.component').then((m) => m.CalendarComponent),
  },
  {
    // Freundesliste über alle Gruppen.
    path: 'freunde',
    canActivate: [authGuard],
    data: { title: 'routes.friends.title', description: 'routes.friends.description', access: 'routes.access.protected' },
    loadComponent: () => import('./personal/friends.component').then((m) => m.FriendsComponent),
  },
  {
    // Hilfe: Suche im Benutzerhandbuch, läuft ganz auf dem Gerät.
    path: 'hilfe',
    canActivate: [authGuard],
    data: { title: 'routes.help.title', description: 'routes.help.description', access: 'routes.access.protected' },
    loadComponent: () => import('./help/help.component').then((m) => m.HelpComponent),
  },
  {
    path: 'notifications',
    canActivate: [authGuard],
    data: { title: 'routes.notifications.title', description: 'routes.notifications.description', access: 'routes.access.protected' },
    loadComponent: () => import('./notifications/notifications.component').then((m) => m.NotificationsComponent),
  },
  {
    path: 'moments',
    canActivate: [authGuard],
    data: {
      title: 'routes.moments.title',
      description: 'routes.moments.description',
      access: 'routes.access.protected',
    },
    loadComponent: () => import('./moments/moments.component').then((m) => m.MomentsComponent),
  },
  {
    path: 'events/:eventId/moments',
    canActivate: [authGuard],
    data: {
      back: '/events/:eventId',
      title: 'routes.eventMoments.title',
      description: 'routes.eventMoments.description',
      access: 'routes.access.protected',
    },
    loadComponent: () => import('./moments/moments.component').then((m) => m.MomentsComponent),
  },
  {
    path: 'board',
    canActivate: [authGuard, contextGuard],
    data: {
      appContext: 'boardGeneral',
      title: 'routes.board.title',
      description: 'routes.board.description',
      access: 'routes.access.boardOrAdmin',
      roles: ['board', 'admin'],
    },
    loadComponent: () => import('./board/board.component').then((m) => m.BoardComponent),
  },
  {
    path: 'board/treasury',
    canActivate: [authGuard, contextGuard, groupFeatureGuard],
    data: {
      groupFeature: 'credit',
      back: '/board',
      appContext: 'boardTreasury',
      title: 'routes.treasury.title',
      description: 'routes.treasury.description',
      access: 'routes.access.boardOrAdmin',
      roles: ['board', 'admin'],
    },
    loadComponent: () => import('./board/treasury.component').then((m) => m.TreasuryComponent),
  },
  {
    path: 'board/communications',
    canActivate: [authGuard, contextGuard],
    data: {
      back: '/board',
      appContext: 'boardCommunications',
      title: 'routes.communications.title',
      description: 'routes.communications.description',
      access: 'routes.access.boardOrAdmin',
      roles: ['board', 'admin'],
    },
    loadComponent: () =>
      import('./board/communications.component').then((m) => m.CommunicationsComponent),
  },
  {
    path: 'board/moments',
    canActivate: [authGuard, contextGuard],
    data: {
      back: '/board',
      appContext: 'boardGeneral',
      title: 'routes.boardMoments.title',
      description: 'routes.boardMoments.description',
      access: 'routes.access.boardOrAdmin',
      roles: ['board', 'admin'],
    },
    loadComponent: () =>
      import('./board/moment-config.component').then((m) => m.MomentConfigComponent),
  },
  {
    // Meldungen der Gruppe (#153): wer Chats moderiert oder Mitglieder verwaltet.
    path: 'meldungen',
    canActivate: [authGuard, permissionGuard],
    data: {
      back: '/board',
      scope: 'group',
      title: 'routes.reports.title',
      description: 'routes.reports.description',
      access: 'routes.access.protected',
      permissions: ['chat.moderate', 'members.manage'],
    },
    loadComponent: () => import('./moderation/reports.component').then((m) => m.ReportsComponent),
  },
  {
    path: 'admin',
    canActivate: [authGuard, contextGuard],
    data: {
      appContext: 'admin',
      title: 'routes.admin.title',
      description: 'routes.admin.description',
      access: 'routes.access.admin',
      roles: ['admin'],
    },
    loadComponent: () => import('./admin/admin.component').then((m) => m.AdminComponent),
  },
  {
    path: 'tablet',
    canActivate: [authGuard, permissionGuard, groupFeatureGuard],
    data: {
      groupFeature: 'drinks',
      title: 'routes.tablet.title',
      description: 'routes.tablet.description',
      access: 'routes.access.drinkRecorder',
      permissions: ['purchase.tablet'],
    },
    loadComponent: () => import('./tablet/tablet.component').then((m) => m.TabletComponent),
  },
  {
    // Name, Bild, Datenexport, Rollen und Austritt der gewählten Gruppe.
    path: GROUP_SETTINGS_PATH,
    canActivate: [authGuard],
    data: { title: 'routes.stammtisch.title', description: 'routes.stammtisch.description', access: 'routes.access.protected' },
    loadComponent: () => import('./stammtisch/stammtisch-settings.component').then((m) => m.StammtischSettingsComponent),
  },
  {
    // Strich-Kategorien: Spalten der Strichliste mit Preis je Strich (Katalogpflege).
    path: 'catalog/categories',
    canActivate: [authGuard, permissionGuard, groupFeatureGuard],
    data: {
      groupFeature: 'drinks',
      back: '/catalog',
      title: 'routes.tallyCategories.title',
      description: 'routes.tallyCategories.description',
      access: 'routes.access.protected',
      permissions: ['catalog.approve'],
    },
    loadComponent: () => import('./catalog/tally-categories.component').then((m) => m.TallyCategoriesComponent),
  },
  {
    // Getränkebestand: wie viele Flaschen je Getränk noch da sind (Katalogpflege).
    path: 'catalog/stock',
    canActivate: [authGuard, permissionGuard, groupFeatureGuard],
    data: {
      groupFeature: 'drinks',
      back: '/catalog',
      title: 'routes.drinkStock.title',
      description: 'routes.drinkStock.description',
      access: 'routes.access.protected',
      permissions: ['catalog.approve'],
    },
    loadComponent: () => import('./catalog/drink-stock.component').then((m) => m.DrinkStockComponent),
  },
  {
    // Übergreifende Getränkedatenbank: Getränke in den eigenen Katalog übernehmen.
    path: 'catalog/library',
    canActivate: [authGuard, groupFeatureGuard],
    data: { groupFeature: 'drinks', back: '/catalog', title: 'routes.drinkLibrary.title', description: 'routes.drinkLibrary.description', access: 'routes.access.protected' },
    loadComponent: () => import('./catalog/drink-library.component').then((m) => m.DrinkLibraryComponent),
  },
  {
    // Statistik sehen alle Angemeldeten (eigene Werte und Vereinsranking).
    path: 'statistik',
    canActivate: [authGuard, groupFeatureGuard],
    data: {
      groupFeature: 'statistics',
      title: 'routes.statistics.title',
      description: 'routes.statistics.description',
      access: 'routes.access.statistics',
    },
    loadComponent: () =>
      import('./statistics/statistics.component').then((m) => m.StatisticsComponent),
  },
  {
    path: 'statistik/getraenke',
    canActivate: [authGuard, groupFeatureGuard],
    data: {
      groupFeature: 'statistics',
      back: '/statistik',
      title: 'routes.drinkStatistics.title',
      description: 'routes.drinkStatistics.description',
      access: 'routes.access.statistics',
    },
    loadComponent: () =>
      import('./statistics/drink-statistics.component').then((m) => m.DrinkStatisticsComponent),
  },
  {
    path: 'statistik/uebersicht',
    canActivate: [authGuard, groupFeatureGuard],
    data: {
      groupFeature: 'statistics',
      back: '/statistik',
      title: 'routes.statisticsOverview.title',
      description: 'routes.statisticsOverview.description',
      access: 'routes.access.statistics',
    },
    loadComponent: () =>
      import('./statistics/statistics-overview.component').then((m) => m.StatisticsOverviewComponent),
  },
  {
    path: 'statistik/ich',
    canActivate: [authGuard],
    data: {
      back: '/profile',
      title: 'routes.myStatistics.title',
      description: 'routes.myStatistics.description',
      access: 'routes.access.statistics',
    },
    loadComponent: () =>
      import('./statistics/my-statistics.component').then((m) => m.MyStatisticsComponent),
  },
  {
    path: 'statistik/events',
    canActivate: [authGuard],
    data: {
      back: '/statistik',
      title: 'routes.crossEventStatistics.title',
      description: 'routes.crossEventStatistics.description',
      access: 'routes.access.statistics',
    },
    loadComponent: () =>
      import('./statistics/event-level-statistics.component').then((m) => m.CrossEventStatisticsComponent),
  },
  {
    path: 'statistik/gruppe/events',
    canActivate: [authGuard, groupFeatureGuard],
    data: {
      groupFeature: 'statistics',
      back: '/statistik',
      title: 'routes.groupEventStatistics.title',
      description: 'routes.groupEventStatistics.description',
      access: 'routes.access.statistics',
    },
    loadComponent: () =>
      import('./statistics/event-level-statistics.component').then((m) => m.GroupEventStatisticsComponent),
  },
  {
    path: 'statistik/funktionen',
    canActivate: [authGuard, groupFeatureGuard],
    data: {
      groupFeature: 'statistics',
      back: '/statistik',
      title: 'routes.featureStatistics.title',
      description: 'routes.featureStatistics.description',
      access: 'routes.access.statistics',
    },
    loadComponent: () =>
      import('./statistics/feature-statistics.component').then((m) => m.FeatureStatisticsComponent),
  },
  {
    path: 'events/:eventId/statistik',
    canActivate: [authGuard, groupFeatureGuard],
    data: {
      groupFeature: 'statistics',
      back: '/events/:eventId',
      title: 'routes.eventStatistics.title',
      description: 'routes.eventStatistics.description',
      access: 'routes.access.statistics',
    },
    loadComponent: () =>
      import('./statistics/feature-statistics.component').then((m) => m.EventStatisticsComponent),
  },
    ],
  },
  { path: '**', redirectTo: '404' },
];
