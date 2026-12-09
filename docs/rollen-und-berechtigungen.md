# Rollen und Berechtigungen

Rollen gelten **je Gruppe**. Jede Gruppe hat eigene Rollen mit einzeln
zugeschnittenen Rechten; der Fachservice prüft sie bei jeder Anfrage für die
gerade gewählte Gruppe. Die Oberfläche blendet aus, was eine Rolle nicht darf;
die eigentliche Prüfung passiert immer im Backend.

## Systemrollen

Jede neue Gruppe erhält vier Systemrollen. Ihre Rechte lassen sich anpassen,
löschen lassen sie sich nicht.

| Rolle in der App | Code | Darf |
| :--- | :--- | :--- |
| **Mitglied** | `member` | Events sehen und zusagen, Chat, eigenes Guthaben und Käufe, per Barcode oder aus dem Katalog bezahlen, Getränke vorschlagen, Moments, Statistiken |
| **Vorstand** | `board` | Zusätzlich Events anlegen und verwalten, Guthaben aller Mitglieder buchen (Kasse), Kassenstand und Gewinn sehen, Geld in die Kasse zu- und abbuchen, Katalog pflegen und freigeben, Getränkebestand, Einkaufspreise, Rundbriefe und Infotafel, Einladungslinks, Personen ohne Verwaltungsrechte aus der Gruppe entfernen, Moment-Typen und Reaktionen, Kiosk-Geräte entsperren, fremde Bilder und Videos aus Moments entfernen |
| **Admin** | `admin` | Alles vom Vorstand, dazu Events vor ihrem Beginn endgültig löschen, Mitglieder und Rollen verwalten, auch Vorstand und Admins aus der Gruppe entfernen, Audit-Protokoll aller Mitglieder, Gruppe umbenennen und Bild ändern, Daten exportieren, das Thekenterminal bedienen |
| **Theke** (in der Administration „Thekenterminal“) | `tabletRecorder` | Das Thekenterminal bedienen (Striche für Mitglieder buchen), Kiosk-Modus mit PIN starten |

Zusätzlich gibt es Vorstandsfunktionen als Kennzeichnung ohne eigene Rechte:
Vorsitz (`chair`), Kassenwart (`treasurer`), Schriftwart (`secretary`) und
Beisitzer (`assessor`). Sie werden unter *Administration → Bearbeiten →
Vorstands-Unterrolle* gesetzt.

## Eigene Rollen

Wer Rollen verwalten darf (`roles.manage`), legt unter *Gruppeneinstellungen →
Rollen & Berechtigungen* eigene Rollen an und schneidet Rechte zu. Zugewiesen
werden sie wie Systemrollen unter *Administration → Bearbeiten → Rollen*; dort
stehen sie auch im Rollenfilter und in der Spalte *Rolle* der Mitgliedertabelle.
Eine Rolle „Kasse“ mit `ledger.read` sieht so die Kasse, aber nicht den
Adminbereich. Rechte für die Verwaltung:

| Recht | Wofür |
| :--- | :--- |
| `event.delete` | Events endgültig löschen, solange sie nicht begonnen haben und es keine Buchungen, Runden oder Moments gibt (sonst nur absagen) |
| `members.read` | Mitgliederliste und Rollen sehen |
| `members.invite` | Einladungslinks erstellen |
| `members.remove` | Personen aus der Gruppe entfernen; Personen mit `members.manage` oder `roles.manage` nur, wer selbst `members.manage` hat |
| `members.manage` | Mitglieder entfernen und wieder aufnehmen, Vorstandsamt setzen, Meldungen der Gruppe bearbeiten |
| `roles.manage` | Rollen anlegen, ändern, zuweisen |
| `stammtisch.manage` | Gruppe umbenennen, Bild, Daten exportieren, Statistik der Gruppe ein- und ausschalten und ihre Statistikdaten löschen |
| `moments.manage` | Moment-Typen und Reaktionen verwalten |
| `kiosk.manage` | Kiosk-Geräte entsperren |
| `notifications.broadcast` | Rundschreiben senden |
| `chat.moderate` | Chatnachrichten anderer entfernen, Meldungen der Gruppe bearbeiten (`/meldungen`) |
| `audit.read.all` | Audit-Log aller Mitglieder |

## Plattform-Admin

Die Keycloak-Realmrolle `admin` macht eine Person zum **Plattform-Admin** des
Vereint-Teams: Gruppen anlegen, umbenennen und archivieren (`/plattform`) und
Meldungen zu Direktnachrichten bearbeiten (`/plattform/meldungen`), weil
Direktnachrichten zu keiner Gruppe gehören. Außerdem dürfen Plattform-Admins in
der gewählten Gruppe Events vor ihrem Beginn löschen (wie `event.delete`). Alle anderen Realmrollen (`board`, `member` …) haben
in Produktion keine Wirkung; Rollen kommen nur aus der gewählten Gruppe. Nur in
der lokalen Entwicklung und in den E2E-Tests treten Konten ohne Gruppe mit
ihren Realmrollen der Gruppe „Meine Gruppe“ bei.

## Wichtige Regeln

- Wer über einen [Einladungslink](funktionen.md#mitglieder-per-einladungslink)
  beitritt, bekommt **nur** die Rolle Mitglied. Weitere Rollen vergibt die
  Gruppe selbst.
- Wer eine Gruppe eröffnet, wird ihr Admin.
- Die letzte Person, die Mitglieder **und** Rollen verwalten darf, kann diese
  Rechte nicht verlieren und die Gruppe nicht verlassen.
- **Aus der Gruppe entfernen** dürfen Vorstand und Admin (`members.remove`
  oder `members.manage`), aber nicht sich selbst (dafür *Gruppe verlassen*)
  und nicht die letzte Person mit Verwaltungsrechten. Wer Mitglieder oder
  Rollen verwalten kann, lässt sich nur von jemandem mit `members.manage`
  entfernen: Der Vorstand entfernt keinen Admin.
- Ihr **Konto löschen** kann jede Person nur selbst, ohne besonderes Recht.
  Wer als Letzte eine Gruppe mit weiteren Mitgliedern verwaltet, muss die
  Verwaltung vorher übergeben; ist niemand sonst in der Gruppe, wird sie
  archiviert. Administration und Plattform-Admin können fremde Konten nicht
  löschen, nur Mitgliedschaften beenden.
- Mitglieder können ihr eigenes Guthaben nicht aufladen und sehen diese Option
  auch nicht.
- Die **Art der Gruppe** geht vor die Rollen: In einer Gruppe ohne Guthaben
  wirken `balance.read.self` und `ledger.correct` nicht, die Kasse fehlt; in
  einer Light-Gruppe wirken zusätzlich Katalog-, Kauf-, Theken- und
  Kiosk-Rechte sowie `ledger.read` nicht. Die Rollen behalten die Rechte, nach
  einem Wechsel zurück gelten sie wieder. Ändern darf die Art, wer
  `stammtisch.manage` hat. Siehe [Art der Gruppe](domains/stammtische.md#art-der-gruppe).
- **Kassenstand und Gewinn** sieht, wer `ledger.read` hat (Vorstand, Kasse,
  Admin). Zu- und abbuchen sowie stornieren darf nur, wer `ledger.correct` hat
  (Vorstand, Admin); eine Rolle „Kasse“ nur mit `ledger.read` sieht den
  Kassenstand, bucht aber nicht. Jede Kassenbuchung steht im Audit-Log unter
  *Finanzen* (sichtbar für Vorsitz, Kassenwart und Admin).
- Der Vorstand darf IDs sehen, arbeitet in Formularen aber mit Namen.
- Melden und Blockieren darf jede angemeldete Person, aber nur fremde Inhalte,
  die sie selbst sehen darf, und nur Personen, die sie kennt (gemeinsame
  Gruppe, Freundschaft oder Direktchat). Siehe
  [Melden und Blockieren](domains/melden-und-blockieren.md).
- Statistik: Alle Mitglieder sehen die Gruppen-, Event- und
  Funktions-Statistik ihrer Gruppe mit Namen. Den Umsatz sehen nur Rollen mit
  `ledger.read` (Vorstand, Kasse, Admin). Die eigene und die übergreifende
  Statistik sieht nur die Person selbst; übergreifend erscheinen keine Namen
  anderer Personen und nur Events, die sie sehen darf. Den eigenen Schalter
  und das Löschen der eigenen Daten hat jede Person selbst, den Schalter eines
  Events, wer das Event verwalten darf.

Rechtematrix und technische Umsetzung:
[docs/domains/stammtische.md](domains/stammtische.md),
[docs/architecture/security-and-auth.md](architecture/security-and-auth.md),
[docs/baseservice/03-security-and-authorization.md](baseservice/03-security-and-authorization.md)
