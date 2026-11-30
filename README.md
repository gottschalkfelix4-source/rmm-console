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

### Zusammenspiel mit MeshCentral

- **Standort = Gerätegruppe.** Wird ein Standort angelegt, erzeugt das Backend in MeshCentral die
  Gruppe „Kunde / Standort“. Agenten-Installer sind deshalb standortbezogen, neue Geräte landen automatisch richtig.
- **Gerätestatus live.** Das Backend hält eine dauerhafte Verbindung zu `/control.ashx` (Service-Account
  `rmm-service`) und spiegelt Gruppen und Geräte im Speicher. Statusänderungen gehen per SSE an die UI.
- **Remote-Zugriff.** Für Desktop, Terminal, Dateien und Ereignisse erzeugt das Backend ein Login-Token
  (AES-256-GCM mit dem gemeinsamen `LoginCookieEncryptionKey`) und bettet die passende MeshCentral-Ansicht
  ohne deren Navigation ein (`gotonode`, `viewmode`, `hide`). Das Token gilt 60 Minuten.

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

**Zertifikat:** MeshCentral nutzt in der Entwicklung ein selbstsigniertes Zertifikat. Öffne die MeshCentral-URL
(`MESH_PUBLIC_URL`) einmal im Browser und akzeptiere es, sonst bleiben die eingebetteten Remote-Fenster leer.
Im Betrieb gehört MeshCentral hinter einen Reverse-Proxy mit gültigem Zertifikat.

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
- Geräte-Detailseite: Übersicht mit Hardware, Betriebssystem, Sicherheit, Laufwerken
- Remote Desktop, Terminal, Dateien und Ereignisse eingebettet; Energieaktionen
- Agent-Installation pro Standort (Windows-Downloads, Linux-Befehl, Einladungslink)

Geplant:
- Weitere Prüfungen: Windows-Dienste, Ereignisprotokoll, Ping/Port, eigene Skript-Checks
- Wartungsfenster (Alarme unterdrücken) und Eskalationsstufen
- Skripte und geplante Aufgaben, Automatisierungs-Policies
- Patch-Management
- Berichte
- Rollen und Rechte je Kunde; eigene MeshCentral-Benutzer je Techniker (statt Service-Account für Remote-Sitzungen)
