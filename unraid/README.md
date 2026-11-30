# Installation auf Unraid

Es gibt zwei Varianten:

- **All-in-One (empfohlen für den Einstieg):** ein Container mit Konsole, MeshCentral und PostgreSQL.
  Schlüssel, Passwörter, Datenbank und das MeshCentral-Service-Konto entstehen beim ersten Start automatisch.
- **Getrennte Container:** Konsole, MeshCentral und PostgreSQL einzeln, z. B. um eine vorhandene Datenbank oder
  einen vorhandenen MeshCentral-Server zu nutzen (ab Abschnitt „Getrennte Container“).

## All-in-One

Template installieren (im Unraid-Terminal, oben rechts `>_`):

```bash
wget -O /boot/config/plugins/dockerMan/templates-user/my-rmm-console-aio.xml   https://raw.githubusercontent.com/gottschalkfelix4-source/rmm-console/master/unraid/rmm-console-aio.xml
```

Dann **Docker → Container hinzufügen → Vorlage → rmm-console-aio** und ausfüllen:

| Feld | Wert |
|---|---|
| Server-Adresse | IP-Adresse oder Domain des Unraid-Servers, z. B. `192.168.1.10` |
| Admin-E-Mail / -Passwort | Anmeldung für die Weboberfläche |
| Web-Port / MeshCentral-Port | `4100` / `4430` (der MeshCentral-Port muss innen und außen gleich sein) |

Der erste Start dauert einige Minuten: MeshCentral erzeugt Zertifikate und lädt die Agenten herunter (ca. 100 MB).
Danach über das Container-Symbol → **WebUI** anmelden, unter „Kunden & Standorte“ einen Standort anlegen und dort
den Agenten-Installer herunterladen.

Alle Daten liegen unter `/mnt/user/appdata/rmm-console-aio` (Datenbank, MeshCentral, `secrets.env` mit den
erzeugten Schlüsseln). Diese Datei nicht löschen: Ohne sie passen Datenbank-Passwort und MeshCentral-Schlüssel nicht mehr.

Den MeshCentral-Port nur zusammen ändern: Port-Zuordnung **und** die Variable `MESH_PORT` (erweiterte Ansicht).

## Getrennte Container

Die RMM-Konsole besteht dann aus drei Containern:

| Container | Image | Zweck |
|---|---|---|
| `rmm-console` | `ghcr.io/gottschalkfelix4-source/rmm-console` | Web-Oberfläche und Backend (Port 4100) |
| `MeshCentral-RMM` | `ghcr.io/ylianst/meshcentral` | Agenten und Remote-Zugriff (Port 4430) |
| PostgreSQL | `postgres` (z. B. aus den Community Apps) | Datenbank der Konsole |

In den Beispielen steht `192.168.1.10` für die IP-Adresse des Unraid-Servers.

### 1. Templates installieren

Im Unraid-Terminal (oben rechts `>_`):

```bash
wget -O /boot/config/plugins/dockerMan/templates-user/my-rmm-console.xml \
  https://raw.githubusercontent.com/gottschalkfelix4-source/rmm-console/master/unraid/rmm-console.xml
wget -O /boot/config/plugins/dockerMan/templates-user/my-MeshCentral-RMM.xml \
  https://raw.githubusercontent.com/gottschalkfelix4-source/rmm-console/master/unraid/meshcentral-rmm.xml
```

Danach erscheinen beide unter **Docker → Container hinzufügen → Vorlage**.

### 2. PostgreSQL

Einen PostgreSQL-Container installieren (Community Apps, Suche „PostgreSQL“, z. B. Version 17) mit
Datenbank `rmm`, Benutzer `rmm` und eigenem Passwort. Die Verbindung lautet dann
`postgres://rmm:PASSWORT@192.168.1.10:5432/rmm`. Die Tabellen legt die Konsole beim Start selbst an.

### 3. MeshCentral

Schlüssel erzeugen (wird gleich zweimal gebraucht):

```bash
openssl rand -hex 80
```

Konfiguration anlegen:

```bash
mkdir -p /mnt/user/appdata/meshcentral-rmm/meshcentral-data
wget -O /mnt/user/appdata/meshcentral-rmm/meshcentral-data/config.json \
  https://raw.githubusercontent.com/gottschalkfelix4-source/rmm-console/master/unraid/meshcentral-config.example.json
nano /mnt/user/appdata/meshcentral-rmm/meshcentral-data/config.json
```

In der Datei `cert` auf die IP-Adresse oder Domain des Servers setzen (sie muss einen Punkt enthalten, sonst
arbeitet MeshCentral nur im lokalen Netzsegment) und bei `LoginCookieEncryptionKey` den erzeugten Schlüssel eintragen.
Dann den Container **MeshCentral-RMM** aus der Vorlage anlegen und starten.

Service-Konto für die Konsole anlegen (MeshCentral dafür kurz anhalten, `PASSWORT` ersetzen):

```bash
docker stop MeshCentral-RMM
for args in "--createaccount rmm-service --pass PASSWORT --email rmm-service@rmm.local" "--adminaccount rmm-service"; do
  docker run --rm -v /mnt/user/appdata/meshcentral-rmm/meshcentral-data:/opt/meshcentral/meshcentral-data \
    --entrypoint node ghcr.io/ylianst/meshcentral:latest /opt/meshcentral/meshcentral/meshcentral \
    --configfile /opt/meshcentral/meshcentral-data/config.json $args
done
docker start MeshCentral-RMM
```

### 4. RMM-Konsole

Container **rmm-console** aus der Vorlage anlegen und ausfüllen:

| Feld | Wert |
|---|---|
| Konsolen-URL | `http://192.168.1.10:4100` |
| Datenbank | `postgres://rmm:PASSWORT@192.168.1.10:5432/rmm` |
| Admin-E-Mail / -Passwort | Anmeldung für die Weboberfläche |
| MeshCentral-URL (intern und Browser) | `https://192.168.1.10:4430` |
| MeshCentral-Benutzer / -Passwort | `rmm-service` und das Passwort aus Schritt 3 |
| MeshCentral-Schlüssel | derselbe Schlüssel wie in der `config.json` |
| Selbstsigniertes Zertifikat akzeptieren | `true` |

Remote-Fenster laufen über die Konsole und funktionieren damit auch hinter einem Reverse-Proxy. Sollen Agenten
sich ebenfalls über die öffentliche Domain der Konsole verbinden, in der MeshCentral-`config.json` ergänzen
(Beispiel für `https://rmm.example.com`):
`"agentAliasDNS": "rmm.example.com"`, `"agentAliasPort": 443` und `"trustedProxy": ["<IP der Konsole>"]` unter
`settings` sowie `"certUrl": "https://rmm.example.com/"` in der Domain `""`. Im Konsolen-Container dann
`MESH_PUBLIC_URL` auf `https://rmm.example.com` setzen.

Nach dem Start die Weboberfläche über das Container-Symbol → **WebUI** öffnen. Unter
„Kunden & Standorte“ einen Standort anlegen und dort den Agenten-Installer herunterladen.

Für den Zugriff von außen siehe „Zugriff von überall (Reverse-Proxy)“ weiter unten.

**Zeitzone:** Wartungsfenster des Patch-Managements gelten in der Zeitzone des Containers. Unraid übergibt
seine Zeitzone automatisch (`TZ`).

## Zugriff von überall (Reverse-Proxy)

Die Konsole leitet MeshCentral selbst weiter: Remote Desktop, Terminal, Dateien und Ereignisse laufen immer über
die Adresse der Konsole – im LAN wie von unterwegs, ohne Zertifikatsbestätigung. Für Zugriff von außen genügt
**eine** Domain, die dein Reverse-Proxy an die Konsole weiterleitet.

Beispiel mit Nginx Proxy Manager:

| Domain | Weiterleitung an | Einstellungen |
|---|---|---|
| `rmm.example.com` | `http://192.168.1.10:4100` | **Websockets Support** aktivieren, SSL-Zertifikat (z. B. Let's Encrypt) |

Im Template **Öffentliche Adresse** auf `https://rmm.example.com` setzen. Damit:

- verbinden sich Agenten über `wss://rmm.example.com/agent.ashx` – Geräte bei Kunden brauchen nur Internetzugang
  (Port 443 ausgehend), keine Portfreigabe für 4430,
- zeigen Linux-Befehl und Einladungslink auf diese Adresse,
- lädt MeshCentral das Zertifikat des Reverse-Proxys (für die Anmeldung der Agenten) und erneuert es bei Bedarf
  selbst, z. B. nach einer Let's-Encrypt-Verlängerung.

Hinweise:

- Agenten, die vor dem Setzen der öffentlichen Adresse installiert wurden, verbinden sich weiter direkt mit Port 4430
  und müssen einmal neu installiert werden.
- Geräte im eigenen LAN erreichen die öffentliche Domain nur, wenn der Router Anfragen an die eigene öffentliche
  IP zurück ins LAN leitet (NAT-Loopback) oder ein lokaler DNS-Eintrag auf den Reverse-Proxy zeigt.

## Aktualisieren

Beide Images (`rmm-console` und `rmm-console-aio`) werden bei jedem Push auf `master` neu gebaut. In Unraid unter **Docker** auf „Nach Updates suchen“
klicken und den Container aktualisieren; Datenbank-Migrationen laufen beim Start automatisch.
