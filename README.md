# Vicina Social

La terza app del pacchetto Vicina: post, storie (24 ore) con editor (filtri, testo, disegno, musica), storie in evidenza, mi piace, commenti, follower (seguirsi a vicenda = amici), eventi, mappa degli amici in tempo reale e messaggi con richieste.
Schema del database: `supabase/social.sql` poi `supabase/social-2-follow.sql`. Ricerca musica: funzione `supabase/functions/social-music`.
Account unico con Vicina e Vicina Extra (stesso progetto Supabase).

## Regole di sicurezza (nel database, `supabase/social.sql`)
- Iscrizione dai 14 anni: l'età viene da `profiles.dob` di Vicina ed è copiata al momento dell'iscrizione (non modificabile dall'app).
- 14–17 anni: post e storie solo per gli amici; non compaiono nella ricerca degli adulti che non sono amici.
- Un adulto può scrivere o chiedere l'amicizia a un minorenne solo se ha verificato il volto, e il messaggio arriva come **richiesta**: il minorenne accetta, rifiuta o blocca. Nelle richieste un solo messaggio, con link, numeri, email e @nomi nascosti.
- Tra non amici il primo messaggio è sempre una richiesta.
- Creare un evento richiede la verifica del volto (scansione 3D sul telefono, MediaPipe Face Landmarker; al server arriva solo l'esito).
- Posizione: solo agli amici, solo se attivata, scade dopo 2 ore; spegnendola si cancella.
- Blocchi (tolgono amicizia, chiudono la chat, nascondono tutto) e segnalazioni su ogni contenuto.

## Liquid Glass
Su iPhone con iOS 26+ la barra delle schede, gli avvisi e i messaggi brevi sono quelli di sistema in vetro (`scripts/ios/SocialNative.swift`, aggiunto al progetto da `scripts/ios-native.rb`). Si compila con Xcode 26 su `macos-26`.

## Compilare
Actions → «Compila app» → Run workflow. Produce l'APK Android e l'IPA iPhone (non firmato, per SideStore/AltStore) e li pubblica nelle Releases.

**Firma Android**: per installare gli aggiornamenti sopra la versione precedente serve sempre la stessa chiave. Usa gli stessi secrets di Vicina:
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` (facoltativi `ANDROID_KEY_ALIAS`, predefinito `vicina`, e `ANDROID_KEY_PASSWORD`).
Senza secrets il workflow pubblica l'APK di debug.
