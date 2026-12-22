# studio

Il programma di studio nel browser, pensato per il telefono, che si installa nella schermata Home come un'app (tema chiaro e scuro). Le pagine:

- **Oggi**: il prossimo passo (da 15, 30 o 60 minuti), le ore della settimana contro l'obiettivo, la serie di giorni di studio, le schede da rileggere e gli avvisi (parte pronta per la verifica, file del tutor fermi).
- **Programma per area**: parti e settimane con i passi; ogni passo ha le stesse azioni (risorsa, «Fatto» con i minuti e, se vuoi, facile, giusto o difficile, nota in Obsidian, domanda al tutor).
- **Ripasso e Schede**: le lacune da ripassare e le schede di ripasso, con «Mettiti alla prova».
- **Andamento e Statistiche**: sessioni, verifiche, record di serie e di settimana, tempo reale contro stimato.
- **Calendario**: la settimana, con le precedenti e la prossima.
- **Obiettivi**: il perché dello studio, da `obiettivi.md`.
- **Cerca**: passi, lacune, note, schede e storico di sessioni e verifiche.
- **Segnalazioni**: quelle aperte, i «fatto» in attesa del tutor e il modulo «Segnala un problema».
- **Altro**: le risorse e «Come funziona».

Il dettaglio di ogni funzione e il formato dei file sono in `docs/formato.md`.

    STUDIO_DIR=/percorso/dati AUTH_PASSWORD_FILE=/percorso/password PORT=8080 node server.js

Variabili: `STUDIO_DIR` (cartella dei dati, obbligatoria), `AUTH_PASSWORD` o `AUTH_PASSWORD_FILE`, `AUTH_USER` (default `studio`), `STATE_DIR` (facoltativa: cartella dove salvare le sessioni di accesso in `sessions.json`, solo l'hash SHA-256 dei token, permessi 0600, così restano valide dopo un riavvio, e in `riletta.json`, permessi 0600, le schede segnate «Riletta», uguali su tutti i dispositivi; mettila fuori da `STUDIO_DIR`, che può essere scritta da altri; senza, le sessioni stanno solo in memoria), `STUDIO_SESSION_URL` e `STUDIO_SESSION_NAME` (facoltative: dove aprire la sessione del tutor, o solo il suo nome), `STUDIO_SESSION_URL_FILE` (facoltativa, per un indirizzo che cambia a ogni riavvio: un file con una sola riga, l'indirizzo `https://` attuale, scritto da chi ospita l'app e riletto a ogni richiesta; se manca, è vuoto o non valido vale `STUDIO_SESSION_URL`; mettilo fuori da `STUDIO_DIR`, che può essere scritta da altri), `STUDIO_NOTICES_FILE` (facoltativa: avvisi di chi ospita l'app, in cima a «Oggi»; vedi sotto), `STUDIO_GOAL_HOURS` (obiettivo di ore a settimana, intero o mezze ore da 1 a 40, default 7; un valore non valido dà il default), `LISTEN_HOST` (default `127.0.0.1`), `PORT` (default 8080). Formato dei file: `docs/formato.md`.

### Avvisi di chi ospita l'app

`STUDIO_NOTICES_FILE` è un file JSON scritto da chi ospita l'app per ciò che l'app non può calcolare da sola. Mettilo fuori da `STUDIO_DIR`, che può essere scritta da altri.

    {"notices":[{"id":"sync","text":"La sincronizzazione è ferma","since":"2026-12-22T14:30Z"}]}

`since` è in UTC (`AAAA-MM-GGTHH:MMZ`). Si mostrano al massimo 5 avvisi, il testo come solo testo e tagliato a 300 caratteri; una voce incompleta o non valida (`id` da 1 a 100 caratteri) è scartata. Se il file manca, non si legge, non è JSON o supera 64 KiB non c'è nessun avviso. Il server lo rilegge al più ogni 5 secondi: per toglierne uno, toglilo dal file. `/api/overview` li espone in `notices`.

## App Android

`android/` contiene un guscio Android (Kotlin, solo AndroidX): l'APK mostra l'app web di studio a schermo intero, senza rifarla.

- **Scaricare l'APK**: dalla pagina Release del repo su GitHub, file `studio.apk` del tag `android-v*` più recente. Per pubblicarne uno: `git tag android-vX.Y && git push origin android-vX.Y`. Il workflow `android-release` firma l'APK con la chiave nei segreti del repo `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` (mai nel repo; creare la chiave con `keytool -genkeypair -keystore release.jks -alias studio -keyalg RSA -keysize 2048 -validity 10000` e il segreto con `base64 -w0 release.jks`). Nelle PR che toccano `android/` si costruisce l'APK di debug.
- **Primo avvio**: l'app chiede l'indirizzo del server (solo `https://`), lo controlla con una richiesta e lo salva. L'accesso si fa con la pagina di accesso web e resta dopo il riavvio.
- **Cambiare indirizzo**: menu dell'app, «Cambia indirizzo».
- I link alle pagine dello stesso indirizzo restano nell'app; gli altri (`obsidian://`, `mailto:`, siti esterni) si aprono con l'app di sistema. Senza rete compare una pagina con «Riprova».
- **Widget della serie**: dopo aver aperto l'app e fatto l'accesso almeno una volta, tieni premuto sulla Home, scegli «Widget», cerca «Studio» e trascina «Serie di studio». È ridimensionabile: piccolo (2x1, fiamma e numero dei giorni di fila) e medio (4x2, con i 7 giorni della settimana: studio, riposo, vuoto, oggi evidenziato). La fiamma è accesa se oggi c'è già una sessione. Legge `/api/overview` con il cookie di sessione dell'app (nessun nuovo segreto) ogni 30 minuti, quando apri l'app e poco dopo un «Fatto». Senza rete o sessione mostra l'ultimo valore in grigio con l'ora; senza mai un dato, «Apri studio per accedere». Un tocco apre l'app su «Oggi».
- **Promemoria**: spento di default. Menu dell'app, «Promemoria»: alla prima attivazione Android chiede il permesso per le notifiche (con l'opzione spenta l'app non chiede permessi e non programma nulla). Acceso, all'ora di una voce di `calendario.md` di oggi arriva «Studio: Area, 30 min» e un tocco apre l'app su «Oggi». Non arriva se oggi è riposo, se manca la voce o se i minuti fatti hanno già raggiunto quelli in calendario («Fatto per oggi»). Usa WorkManager (nessuna sveglia esatta, nessun permesso speciale): l'ora può slittare di qualche minuto, e fino a 20 minuti se il telefono è in risparmio energetico. Legge `todayPlan` di `/api/overview`, lo stesso dato del widget (una sola richiesta, ripetuta al massimo ogni 5 minuti), senza servizi esterni né nuovi segreti. Si spegne dallo stesso menu.
- **Barre di sistema (Android 15)**: la pagina sta sotto la barra di stato e sopra la barra dei gesti o dei tasti, e la tastiera non copre i campi. Il job `insets` di `android.yml` lo prova su un emulatore API 35 (gesti e tre tasti, tema chiaro e scuro) e salva gli screenshot negli artefatti. Chi installa non deve fare nulla: basta la nuova Release `android-v*`.
`./ci` salta la parte Android se manca l'SDK (lo scrive); la build gira in GitHub Actions e `ci-ok` la richiede solo se la PR tocca `android/` o i suoi workflow.
