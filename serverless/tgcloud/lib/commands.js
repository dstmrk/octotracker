// Comandi fuori dalle conversazioni (port di internal/handlers/commands).
import { HTML, reply } from './telegram.js';
import { END } from './conversation.js';
import { channelInfo, typeDisplay } from './format.js';
import { getConfig, webAppUrl } from './config.js';
import { loadUser, removeUser, userExists } from './store.js';
import { utilityLines } from './registration.js';
import { HOURS } from './schedule.js';

const GUIDE = '🐙 Ti guiderò passo passo: ci vogliono meno di 60 secondi!';
const NOT_REGISTERED = 'ℹ️ Non hai ancora registrato le tue tariffe.\n\n'
  + `Per iniziare a usare OctoTracker, inserisci i tuoi dati con il comando /start.\n\n${GUIDE}`;

export async function history(c) {
  c.clearData();
  if (!await userExists(c.userId)) {
    await reply(c.message, 'ℹ️ Non hai ancora registrato le tue tariffe.\n\n'
      + 'Per visualizzare i grafici dello storico tariffe, '
      + `devi prima inserire i tuoi dati con il comando /start.\n\n${GUIDE}`);
    return END;
  }
  await reply(c.message, '📈 <b>Storico Tariffe</b>\n\n'
    + 'Clicca il pulsante qui sotto per aprire i grafici interattivi '
    + "con l'andamento delle tariffe Octopus Energy.\n\n"
    + 'Puoi filtrare per:\n'
    + '• Servizio (Luce/Gas)\n'
    + '• Tipo tariffa (Fissa/Variabile)\n'
    + '• Fascia oraria\n'
    + '• Periodo (7, 30, 90, 365 giorni)', HTML,
  { inline_keyboard: [[{ text: '📊 Apri Grafici Tariffe', web_app: { url: await webAppUrl() } }]] });
  return END;
}

export function statusMessage({ luce, gas }) {
  return '📊 <b>I tuoi dati:</b>\n\n'
    + `💡 <b>Luce (${typeDisplay(luce.tipo, luce.fascia)}):</b>\n${utilityLines('luce', luce, '  - ')}`
    + (gas ? `\n🔥 <b>Gas (${typeDisplay(gas.tipo, gas.fascia)}):</b>\n${utilityLines('gas', gas, '  - ')}` : '')
    + '\nPer modificarli usa /update';
}

export async function status(c) {
  c.clearData();
  const user = await loadUser(c.userId);
  await (user ? reply(c.message, statusMessage(user), HTML) : reply(c.message, NOT_REGISTERED));
  return END;
}

export async function remove(c) {
  c.clearData();
  if (!await removeUser(c.userId)) {
    await reply(c.message, NOT_REGISTERED);
    return END;
  }
  await reply(c.message, '✅ <b>Dati cancellati con successo</b>\n\n'
    + 'Tutte le informazioni che avevi registrato (tariffe e preferenze) sono state rimosse.\n'
    + 'Da questo momento non riceverai più notifiche da OctoTracker.\n\n'
    + '🐙 Ti ringrazio per averlo provato!\n\n'
    + 'Se in futuro vuoi ricominciare a monitorare le tariffe, ti basta usare il comando /start.', HTML);
  return END;
}

export const helpMessage = (channel, hour = HOURS.check) => '👋 <b>Benvenuto su OctoTracker!</b>\n\n'
  + 'Questo bot ti aiuta a monitorare le tariffe luce e gas di Octopus Energy '
  + 'e ti avvisa quando ci sono offerte più convenienti rispetto alle tue.\n\n'
  + '<b>Comandi disponibili:</b>\n'
  + '• /start – Inizia e registra le tue tariffe attuali\n'
  + '• /update – Aggiorna le tariffe che hai impostato\n'
  + '• /status – Mostra le tariffe e lo stato attuale\n'
  + '• /history – Visualizza i grafici dello storico tariffe\n'
  + '• /remove – Cancella i tuoi dati e disattiva il servizio\n'
  + '• /feedback – Invia un feedback per migliorare il bot\n'
  + '• /cancel – Annulla la registrazione in corso\n'
  + '• /help – Mostra questo messaggio di aiuto\n\n'
  + `💡 Il bot controlla le tariffe ogni giorno alle ${hour}:00.\n\n`
  + "📅 Se hai un'offerta a prezzo fisso e registri la data di attivazione, ti avviso "
  + 'un mese prima della scadenza dei 12 mesi.\n\n'
  + '⚠️ OctoTracker non è affiliato né collegato in alcun modo a Octopus Energy.\n\n'
  + channelInfo(channel);

export async function help(c) {
  c.clearData();
  await reply(c.message, helpMessage((await getConfig()).telegramChannel), HTML);
  return END;
}

export async function cancel(c) {
  await reply(c.message, '❌ <b>Registrazione annullata</b>\n\n'
    + 'Nessun problema! Hai annullato la procedura di registrazione.\n\n'
    + 'Quando vuoi riprovarci, usa il comando /start.\n'
    + 'Se hai bisogno di aiuto, puoi usare /help.', HTML);
  c.clearData();
  return END;
}

export async function unknown(c) {
  await reply(c.message, 'Comando non riconosciuto 🤷‍♂️\n'
    + "Dai un'occhiata a /help per vedere cosa puoi fare con OctoTracker.");
  return END;
}
