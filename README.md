# Overlay live KIP ZONE

Pagini statice pentru OBS: `index.html` (bara live, sursa „Web - Overlay”), `alerts.html` (alerte cu sunet, sursa „Web - Alerte KipZone”), `getting-over-it.html` (lista de cadouri Troll Zone pentru Getting Over It) și `snow.html` (ninsoare transparentă peste cameră, pornită de like-urile TikTok).

## Ninsoare (`snow.html`)

Sursă Browser OBS, fundal transparent. Pune-o peste cameră, cu marginea de jos pe muchia de sus a barei KipZone. Mărime recomandată: **1080 × 1150**. Like-urile vin din același TikStage `events-feed` ca alertele (`cid=146403`). Fără like-uri rămâne o ninsoare foarte rară (`idle`, `0` o oprește). Grămada crește cu like-urile; la înălțimea maximă (implicit 25% din pagină, `max` în pixeli) se topește în ~1,5 s și pornește din nou.

Parametri: `max`, `density`, `speed`, `wind`, `idle`, `test=1` (rafale simulate), `cid`, `text` (implicit `kipzone.ro` când grămada e aproape plină; `text=0` îl oprește).

Exemplu: `https://pauncatalin-cmd.github.io/overlay-live/snow.html`

## Panou de control în OBS

`panel.html` este panoul de teste și setări pentru alerte și pentru bară. Nu se pune ca sursă pe stream. Parola de obs-websocket se scrie în panou și, dacă bifezi „ține minte”, rămâne doar în acest browser (localStorage).

### Dock în OBS

1. Pornește în OBS serverul WebSocket (Tools → WebSocket Server Settings), de obicei `localhost`, port `4455`.
2. Deschide **Docks → Custom Browser Docks**.
3. La **Dock Name** pune un nume, de exemplu `KipZone`.
4. La **URL** pune adresa paginii `panel.html`, de exemplu `https://pauncatalin-cmd.github.io/overlay-live/panel.html`.
5. Apasă **Apply**, apoi închide fereastra. Dock-ul poate fi andocat lângă celelalte panouri. Lățimea de aproximativ 400px este suficientă.
6. În panou apasă **Conectează**. Numele surselor folosite la setări sunt „Web - Alerte KipZone” și „Web - Overlay”.
7. **Gata de live** oprește `demo` / `tsdemo`, reîncarcă cele două surse și arată dacă sunt vizibile. Scenele orizontale vin din OBS; canvas-ul vertical Aitum se caută după UUID (câmpul „Scene verticale”), nu după nume. Verifică și dacă TikStage vede live-ul de TikTok.
8. **Istoric live** ține follow, cadouri, like-uri și share-uri în acest browser. „Arată din nou” retrimite evenimentul în OBS și în previzualizare.
