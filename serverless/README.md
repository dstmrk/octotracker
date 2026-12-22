# OctoTracker su Telegram Serverless

Il bot in JavaScript, eseguito dai server di Telegram
([documentazione](https://core.telegram.org/bots/serverless)). Testi, tastiere,
flussi e colonne del database sono quelli della versione Go: i test li
confrontano con le stesse golden (`../internal/**/testdata/`).

## Struttura

| Percorso | Contenuto |
|---|---|
| `tgcloud.jsonc` | schedule e cartella della Mini App |
| `tgcloud/schema.js` | tabelle SQLite |
| `tgcloud/handlers/` | ingresso di messaggi e pulsanti; il resto è in `lib/dispatcher.js` |
| `tgcloud/endpoints/` | dati per la Mini App |
| `tgcloud/tasks/` | lavori programmati e comandi manuali |
| `tgcloud/lib/` | logica |
| `scripts/` | copia della Mini App in `dist/`, importazione del database |
| `test/sdk/` | sostituto del modulo `sdk` di Telegram, basato su `node:sqlite` |

## Sviluppo

Serve Node 22.13 o successivo.

```bash
npm ci
npm test
npm run lint       # ESLint, anche su ../webapp/js
npm run coverage   # come in CI: righe coperte ≥ 90%
```

Vincoli del runtime di cui il codice tiene conto:

- niente pacchetti npm, timer, filesystem o variabili d'ambiente: la
  configurazione sta in `kv` (task `configure`);
- ogni esecuzione dura poco, quindi notifiche e broadcast partono a blocchi di
  20 utenti e il task accoda sé stesso finché non ha finito;
- il cron è in UTC: ogni task parte a due ore diverse e prosegue solo in quella
  che corrisponde all'ora italiana (`tgcloud/lib/schedule.js`);
- un oggetto con chiavi numeriche (`{ 2: … }`) non può essere il valore
  restituito da un modulo.

## Pubblicazione

**Si pubblica solo creando una release su GitHub** (tag `vX.Y.Z`): il workflow
`release-serverless.yml` esegue i test, carica il codice e applica allo schema
le sole modifiche che non toccano i dati esistenti. Un merge su `main` esegue
solo i test. Senza il secret `TGCLOUD_TOKEN` il workflow si ferma con un avviso
e non pubblica.

Per tornare a una versione precedente, pubblica una nuova release da quel codice.

Per provare una modifica su un bot di test:

```bash
export TGCLOUD_TOKEN='token-della-cli'
npm run deploy
```

Il token è quello della CLI, diverso dal token del bot: @BotFather → il bot →
Serverless → CLI Access.

## Comandi

Richiedono `TGCLOUD_TOKEN` nell'ambiente. `run` agisce sui dati veri del bot.

```bash
npx tgcloud run tasks/configure                          # mostra la configurazione
npx tgcloud run tasks/scrape                             # legge le tariffe di oggi
npx tgcloud run tasks/check                              # confronta e notifica
npx tgcloud run tasks/remind                             # promemoria delle scadenze
npx tgcloud run tasks/backfill '{ days: 30, dryRun: true }'
npx tgcloud run tasks/broadcast '{ text: "Ciao" }'       # anteprima; invia con confirm: true
npx tgcloud run tasks/backup                             # tutti i dati in chat all'admin
npx tgcloud tasks                                        # coda e prossime esecuzioni
npx tgcloud webhook                                      # stato del webhook
```

## Controlli

`/health` non esiste più. Al suo posto l'admin riceve un messaggio se un
handler o un task fallisce, se le tariffe hanno più di 3 giorni e se i file
ARERA superano i 40 MB. Se gli schedule non partono affatto non arriva nessun
avviso: `npx tgcloud tasks` mostra le prossime esecuzioni.

## Passaggio dalla versione Docker

I passi 1-6 si fanno una volta sola da una macchina con Node, con
`TGCLOUD_TOKEN` impostato al token della CLI del bot di produzione e il codice del tag che
si vuole pubblicare. Il bot non risponde dal passo 1 al passo 6; gli update
arrivati nel frattempo restano in coda su Telegram fino a 24 ore.

1. **Ferma il container**: `docker compose down`. Se riparte si riprende il
   webhook, quindi va tolto anche da eventuali avvii automatici. Copia la
   cartella `data/` in un posto sicuro: è anche il modo per tornare indietro.
2. **Attiva Serverless** in @BotFather → il bot → Serverless e copia da CLI
   Access il token da usare come `TGCLOUD_TOKEN`.
3. **Carica il codice senza gli handler**, così nessuno scrive nel database
   prima dell'importazione:

   ```bash
   npm ci && npm run build
   npx tgcloud fetch
   npx tgcloud push tgcloud/schema.js tgcloud/lib tgcloud/tasks
   npx tgcloud migrate
   ```

4. **Importa i dati**. Accanto a `octotracker.db` devono esserci anche
   `octotracker.db-wal` e `octotracker.db-shm`, se esistono. Lo script non
   sovrascrive righe già presenti e si può ripetere.

   ```bash
   node scripts/import-db.mjs /percorso/data/octotracker.db
   ```

5. **Configura** admin e canale. `adminReachable: true` conferma che l'admin
   ha ricevuto il messaggio di prova.

   ```bash
   npx tgcloud run tasks/configure '{ adminUserId: 123456789, telegramChannel: "@canale" }'
   ```

6. **Pubblica tutto**: `npm run deploy`. Da qui il bot risponde da Telegram.
   Prova `/status` e `/history`. Se in @BotFather hai impostato la Mini App
   (pulsante del menu o app principale), metti il nuovo indirizzo, quello che
   `push` stampa alla voce `Static`.
7. **Abilita le release**: aggiungi il secret `TGCLOUD_TOKEN` in GitHub →
   Settings → Secrets and variables → Actions. Fallo per ultimo: con il secret
   presente, una release attiverebbe il bot serverless prima dell'importazione.
8. **Aggiorna l'informativa sulla privacy**: i dati degli utenti ora stanno sui
   server di Telegram.

Per tornare indietro togli il secret e riavvia il container con
`docker compose up -d`: registra di nuovo il proprio webhook. Le modifiche
fatte dagli utenti nel frattempo restano solo nel database di Telegram.
