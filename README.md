# RMM Console

Remote Monitoring & Management mit eigener Web-Oberfläche. Die eigene UI orientiert sich am Aufbau
klassischer MSP-Konsolen: Service-Organisation → Kunde → Standort → Gerät, Ansicht „Aktive Probleme“,
dichte Gerätelisten. Als Engine für Agenten und Remote-Zugriff dient [MeshCentral](https://meshcentral.com).

```
Browser ──► Web-UI (React, :5180) ──/api──► Backend (Fastify, :4100) ──► Postgres (:5433)
   │                                            │  Kunden, Standorte, Benutzer, Monitoring, Alarme
   │                                            └─ WebSocket /control.ashx ──► MeshCentral (:9443)
   └── iframe: Remote Desktop / Terminal / Dateien (Login-Token) ─────────────►     ▲
                                                                       Agenten ─────┘
```

## Aufbau

| Pfad | Inhalt |
|---|---|
| `apps/server` | Backend: Auth, Kunden/Standorte (Postgres via Drizzle), MeshCentral-Client, REST-API, Live-Events (SSE) |
| `apps/web` | Web-UI: React + Vite + TypeScript + Tailwind |
| `docker-compose.yml` | MeshCentral, Postgres und optional ein Demo-Agent |
| `scripts/setup.mjs` | Einmaliges Setup: `.env`, MeshCentral-Konfiguration, Service-Account |
| `scripts/demo-agent.mjs` | Startet einen Linux-Agenten im Container als Testgerät |
| `Dockerfile` | Produktions-Image: Backend liefert die gebaute Web-UI selbst aus |
| `docker/aio/` | All-in-One-Image (Konsole, MeshCentral, PostgreSQL) mit Startskript |
| `unraid/` | Unraid-Templates (All-in-One sowie Konsole und MeshCentral einzeln), Installationsanleitung |

### Zusammenspiel mit MeshCentral

- **Standort = Gerätegruppe.** Wird ein Standort angelegt, erzeugt das Backend in MeshCentral die
  Gruppe „Kunde / Standort“. Agenten-Installer sind deshalb standortbezogen, neue Geräte landen automatisch richtig.
- **Gerätestatus live.** Das Backend hält eine dauerhafte Verbindung zu `/control.ashx` (Service-Account
  `rmm-service`) und spiegelt Gruppen und Geräte im Speicher. Statusänderungen gehen per SSE an die UI.
- **Remote-Zugriff.** Für Desktop, Terminal, Dateien und Ereignisse erzeugt das Backend ein Login-Token
  (AES-256-GCM mit dem gemeinsamen `LoginCookieEncryptionKey`) und bettet die passende MeshCentral-Ansicht
  ohne deren Navigation ein (`node`, `viewmode`, `hide`). Das Token gilt 60 Minuten.
- **Weiterleitung.** Die Konsole leitet MeshCentral selbst weiter (HTTP und WebSocket, `apps/server/src/mesh/proxy.ts`):
  `/mesh/…` für die eingebetteten Ansichten, dazu MeshCentrals eigene Pfade wie `*.ashx`, `meshagents`, `agentinvite`.
  Remote-Fenster laufen dadurch immer unter der Adresse der Konsole – im LAN wie hinter einem Reverse-Proxy.
  Die Konsole prüft die Herkunft (Origin) selbst und gibt die echte Client-Adresse per `X-Forwarded-For` weiter.

### Monitoring & Alarme

- **Messwerte:** CPU und RAM jede Minute über die Agent-Nachricht `cpuinfo` (erzeugt keine Einträge im
  MeshCentral-Ereignisprotokoll). Laufwerke alle 15 Minuten per `runcommands` (`df` bzw. PowerShell) –
  MeshCentral protokolliert jeden dieser Aufrufe, deshalb seltener. Messwerte liegen 7 Tage in Postgres.
- **Regeln** (Konfiguration → Monitoring) gelten für die ganze Service-Organisation, einen Kunden oder einen
  Standort: Agent offline (Minuten), CPU, RAM (Prozent über ein Zeitfenster), Laufwerksbelegung (vollstes Laufwerk).
  Beim ersten Start werden Standardregeln angelegt.
- **Alarme** entstehen beim Überschreiten der Warn- bzw. Fehlerschwelle, verschärfen sich, schließen sich
  automatisch und lassen sich bestätigen. Sie erscheinen unter „Aktive Probleme“, im Dashboard und am Gerät.
- **Benachrichtigungen** per Webhook (JSON mit `text`/`content` für Slack, Teams-Workflows, Discord …) oder
  E-Mail. Für E-Mail `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` in `.env` setzen.
- Intervalle: `MONITOR_INTERVAL_SEC` (60), `MONITOR_DISK_INTERVAL_MIN` (15), `MONITOR_RETENTION_DAYS` (7).

### Patch-Management

- **Scan** über den Agenten (`runcommands`): Windows über den Windows Update Agent (COM, `Microsoft.Update.Session`),
  Linux mit `apt` (Debian/Ubuntu) oder `dnf` (RHEL/Fedora). Die Skripte werden Base64-kodiert übertragen und liefern ein
  einfaches Zeilenformat (`PKG|…`, `RES|…`, `REBOOT|…`, `ERR|…`). macOS wird nicht unterstützt.
  Ein Scan, bei dem Paketquellen nicht erreichbar sind, gilt als fehlgeschlagen und markiert nichts als installiert.
- **Kategorien:** Windows-Klassifizierungen (Sicherheitsupdate, Kritisches Update, Definitionsupdate …); Linux-Pakete aus
  `*-security`-Quellen (apt) bzw. mit Security-Advisory (dnf) zählen als Sicherheitsupdate, alle anderen als Update.
- **Richtlinien** (Patch-Management → Richtlinien): Je Gerät gilt die spezifischste aktive Richtlinie (Standort vor Kunde vor
  Service-Organisation). Sie legt fest, welche Kategorien automatisch genehmigt sind, wie oft gescannt wird, an welchen
  Wochentagen und zu welcher Uhrzeit (Serverzeit) das Wartungsfenster liegt und ob danach bei Bedarf neu gestartet wird.
  Die Standardrichtlinie sucht alle 12 Stunden und genehmigt Sicherheits-, kritische und Definitionsupdates, installiert aber
  nicht automatisch, solange kein Wartungstag gewählt ist.
- **Freigaben:** Manuelle Genehmigung oder Ablehnung je Patch (für alle Geräte) hat Vorrang vor der Richtlinie.
  Unter Linux kann ein abgelehntes Paket trotzdem aktualisiert werden, wenn ein genehmigtes Paket es als Abhängigkeit verlangt.
- **Aufträge:** Scans und Installationen laufen als Aufträge in einer Warteschlange (höchstens 8 gleichzeitig, einer je Gerät).
  Offline-Geräte werden bis zu 24 Stunden später bedient. Nach jeder Installation wird erneut gescannt, um das Ergebnis zu bestätigen.
  Jeder Auftrag erscheint im MeshCentral-Ereignisprotokoll des Geräts.

## Betrieb mit Docker / Unraid

Zwei Images werden bei jedem Push auf `master` per GitHub Actions gebaut:

| Image | Inhalt |
|---|---|
| `ghcr.io/gottschalkfelix4-source/rmm-console-aio` | **All-in-One:** Konsole, MeshCentral und PostgreSQL in einem Container (`docker/aio/`) |
| `ghcr.io/gottschalkfelix4-source/rmm-console` | Nur Konsole (Backend + Web-UI); MeshCentral und PostgreSQL als eigene Container |

All-in-One-Template für Unraid installieren (im Unraid-Terminal):

```bash
wget -O /boot/config/plugins/dockerMan/templates-user/my-rmm-console-aio.xml   https://raw.githubusercontent.com/gottschalkfelix4-source/rmm-console/master/unraid/rmm-console-aio.xml
```

Ohne Unraid entspricht das:

```bash
docker run -d --name rmm-console-aio --restart unless-stopped --stop-timeout 60   -p 4100:4100 -p 4430:4430 -v rmm-data:/data   -e SERVER_NAME=192.168.1.10 -e ADMIN_EMAIL=admin@rmm.local -e ADMIN_PASSWORD=bitte-aendern   ghcr.io/gottschalkfelix4-source/rmm-console-aio:latest
```

Anleitungen für beide Varianten stehen in [unraid/README.md](unraid/README.md).

## Lokale Entwicklung

Voraussetzungen: Node.js 22+, Docker Desktop.

```powershell
npm install
npm run setup          # erzeugt .env, startet MeshCentral + Postgres, legt den Service-Account an
npm run dev            # Backend (:4100) und Web-UI (:5180)
```

Danach <http://localhost:5180> öffnen. Die Zugangsdaten stehen in `.env` (`ADMIN_EMAIL` / `ADMIN_PASSWORD`).

`npm run setup` nimmt als Servernamen automatisch die LAN-IP dieses Rechners, damit Agenten auf anderen Geräten
im Netz den Server finden. Ein anderer Name oder Port: `node scripts/setup.mjs <hostname> <port>` (nur bevor `.env` existiert).

**Zertifikat:** MeshCentral nutzt in der Entwicklung ein selbstsigniertes Zertifikat. Die eingebetteten
Remote-Fenster laufen über die Weiterleitung der Konsole und sind davon nicht betroffen.

### Testgerät

```powershell
npm run demo-agent                 # erster Standort
npm run demo-agent -- "Hauptsitz"  # bestimmter Standort
```

Startet einen Linux-MeshAgent im Container (`demo-linux-01`). Stoppen: `docker compose --profile demo stop demo-agent`.

## Stand

Umgesetzt (MVP):
- Anmeldung für Techniker (eigene Benutzerverwaltung, JWT-Cookie)
- Kunden und Standorte, Übernahme vorhandener MeshCentral-Gruppen
- Arbeitsbereich-Auswahl (Service-Organisation / Kunde / Standort) für alle Ansichten
- Dashboard, Geräteliste mit Filtern und Sortierung
- Monitoring: Regeln mit Schwellwerten, Alarme mit Bestätigen/Verlauf, CPU/RAM-Diagramm, Laufwerke, Webhook-/E-Mail-Benachrichtigung
- Patch-Management: Scan (Windows Update, apt, dnf), Richtlinien mit automatischer Genehmigung und Wartungsfenstern, Freigaben, Installation mit Neustart-Option, Auftragsverlauf
- Geräte-Detailseite: Übersicht mit Hardware, Betriebssystem, Sicherheit, Laufwerken
- Remote Desktop, Terminal, Dateien und Ereignisse eingebettet; Energieaktionen
- Agent-Installation pro Standort (Windows-Downloads, Linux-Befehl, Einladungslink)

Geplant:
- Weitere Prüfungen: Windows-Dienste, Ereignisprotokoll, Ping/Port, eigene Skript-Checks
- Wartungsfenster (Alarme unterdrücken) und Eskalationsstufen
- Skripte und geplante Aufgaben, Automatisierungs-Policies
- Patch-Management: Alarm bei fehlenden Sicherheitsupdates, Updates von Drittanbieter-Software, Berichte zur Patch-Konformität
- Berichte
- Rollen und Rechte je Kunde; eigene MeshCentral-Benutzer je Techniker (statt Service-Account für Remote-Sitzungen)
