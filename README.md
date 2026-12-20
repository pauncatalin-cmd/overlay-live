# Overlay live KIP ZONE

Pagini statice pentru OBS: `index.html` (bara live, sursa „Web - Overlay”), `alerts.html` (alerte cu sunet, sursa „Web - Alerte KipZone”) și `getting-over-it.html` (lista de cadouri Troll Zone pentru Getting Over It).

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
