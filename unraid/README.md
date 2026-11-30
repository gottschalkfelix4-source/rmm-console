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
den Agenten-Installer herunterladen. Vorher `https://192.168.1.10:4430` einmal im Browser öffnen und das
selbstsignierte Zertifikat bestätigen, sonst bleiben die eingebetteten Remote-Fenster leer.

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

Nach dem Start die Weboberfläche über das Container-Symbol → **WebUI** öffnen. Unter
„Kunden & Standorte“ einen Standort anlegen und dort den Agenten-Installer herunterladen.

**Zertifikat:** Solange MeshCentral ein selbstsigniertes Zertifikat nutzt, `https://192.168.1.10:4430`
einmal im Browser öffnen und die Warnung bestätigen, sonst bleiben die eingebetteten Remote-Fenster leer.
Für den Betrieb außerhalb des LANs gehören Konsole und MeshCentral hinter einen Reverse-Proxy mit gültigem
Zertifikat (z. B. Nginx Proxy Manager); dann die URLs entsprechend anpassen und `MESH_TLS_INSECURE` auf `false` setzen.

**Zeitzone:** Wartungsfenster des Patch-Managements gelten in der Zeitzone des Containers. Unraid übergibt
seine Zeitzone automatisch (`TZ`).

## Zugriff über einen Reverse-Proxy (eigene Domain)

Konsole und MeshCentral brauchen **zwei getrennte Adressen**. Die eingebetteten Remote-Fenster, der Linux-Befehl
und der Einladungslink rufen MeshCentral direkt im Browser auf – unter der Domain der Konsole antwortet aber die
Konsole selbst (sie zeigt dann einen Hinweis statt des Remote-Fensters).

Beispiel mit Nginx Proxy Manager:

| Domain | Weiterleitung an | Hinweise |
|---|---|---|
| `rmm.example.com` | `http://192.168.1.10:4100` | Konsole |
| `mesh.example.com` | `https://192.168.1.10:4430` | MeshCentral, **WebSockets aktivieren** |

Im Template unter „Erweitert“ dann eintragen:

- **Konsolen-URL** (`WEB_ORIGIN`): `https://rmm.example.com`
- **MeshCentral-URL (Browser)** (`MESH_PUBLIC_URL`): `https://mesh.example.com`

Ohne eigene MeshCentral-Domain bleibt das Feld leer; dann gilt `https://<Server-Adresse>:4430`, was nur im LAN
erreichbar ist. Agenten verbinden sich unabhängig davon über die Server-Adresse (`SERVER_NAME`).

## Aktualisieren

Beide Images (`rmm-console` und `rmm-console-aio`) werden bei jedem Push auf `master` neu gebaut. In Unraid unter **Docker** auf „Nach Updates suchen“
klicken und den Container aktualisieren; Datenbank-Migrationen laufen beim Start automatisch.
