# Eigen webinar-app

Een eigen "Zoom" voor webinars, zonder abonnement. Gebouwd op LiveKit (open source videoserver).

## Wat zit er nu in (stap 1)
- Video, geluid en scherm delen door de host
- **Wachtkamer**: deelnemers wachten tot jij ze toelaat (of zet hem uit)
- **Chat** met twee standen, te kiezen door de host:
  - *Iedereen ziet alles*
  - *Alleen naar mij*: deelnemers zien elkaars berichten niet. Jij kunt iemand privé antwoorden.
- **Vragen (Q&A)** met stemmen: populairste vragen bovenaan, markeren als beantwoord
- **Hand opsteken** en **het woord geven** (microfoon/camera aan voor die persoon) en weer terugnemen
- Deelnemer verwijderen
- Eigen naam, kleur en logo per site
- **Achtergrond**: vervagen of een standaardafbeelding (paars, licht, groen)
- **Camera's van deelnemers**: alleen host en co-hosts zien ze, tenzij iemand het woord heeft
- **Co-host**: kan alles behalve opnemen en co-hosts aanwijzen
- **Peilingen**: maken, starten, sluiten, uitslag wel/niet delen
- **Breakout rooms (Groepen)**: verdelen (automatisch of zelf), tijdslimiet, bericht aan alle groepen, langsgaan, iedereen terughalen
- **Opname**: neemt het tabblad op (beeld + geluid) en slaat het als video op je computer op (Chrome/Edge). Deelnemers zien "● Opname loopt".

## Adressen
- Deelnemers: `https://webinar.jouwsite.nl`
- Jij (host): `https://webinar.jouwsite.nl/host`

## Op een server zetten (Hetzner)
1. Maak een server aan: Ubuntu, type CX22 (of groter bij veel deelnemers).
2. Laat bij je domeinbeheer (Mijndomein) een **A-record** `webinar` wijzen naar het IP-adres van de server.
3. Log in op de server en voer uit:
   ```
   git clone <jouw-github-repo> webinar && cd webinar
   bash deploy/installeer.sh
   ```
4. Klaar: ga naar `https://webinar.jouwsite.nl/host`.

Huisstijl aanpassen: wijzig `BRAND_NAME`, `BRAND_COLOR`, `BRAND_LOGO` in `.env` en voer `docker compose up -d` uit.

## Bijwerken na een nieuwe versie
```
cd webinar-app && git pull && docker compose up -d --build
```
Maak daarna een nieuwe snapshot als je de server wegzet.

## Lokaal ontwikkelen
```
docker run --rm --network host livekit/livekit-server --dev
cd server && npm i && node index.js
cd web && npm i && npm run dev     # of: npm run build (dan via http://localhost:3000)
```
Host-wachtwoord lokaal: `welkom`.

## Nog te bouwen (volgende stappen)
Whiteboard, registratiepagina, bevestigings- en herinneringsmails (Brevo),
betaalde tickets (Mollie/iDEAL), agenda, opname/terugkijken, bedankmail met opname, aanwezigheidsoverzicht.
