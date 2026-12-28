import { formatBytes } from "@agenteschat/client/lib/files";
import type { Known } from "./Knows";
import type { Activity, Issue } from "./protocol";

const pt = navigator.language.toLowerCase().startsWith("pt");
document.documentElement.lang = pt ? "pt-BR" : "en";

// A place in the app reads "Settings › Devices": the space before each › never ends a line.
const words = {
  pair: ["Connect this browser", "Conecte este navegador"],
  where: ["Where do you use agentes.chat?", "Onde você usa o agentes.chat?"],
  // The app's page in front is on it already, before it has a code.
  beside: ["Go on in the page beside this one.", "Continue na página ao lado."],
  cloud: ["agentes.chat Cloud", "agentes.chat Cloud"],
  ownServer: ["On my own server", "No meu servidor"],
  haveCode: ["I have a code", "Tenho um código"],
  address: ["Server address or code", "Endereço do servidor ou código"],
  either: [
    "The address you open in the browser, or the code the app showed.",
    "O endereço que você abre no navegador ou o código que o app mostrou.",
  ],
  continue: ["Continue", "Continuar"],
  manualCode: ["Use another server or code", "Usar outro servidor ou código"],
  browser: ["My browser", "Meu navegador"],
  connect: ["Connect", "Conectar"],
  server: ["App address", "Endereço do app"],
  offline: [
    "Can’t reach the app. Check your connection and try again.",
    "Não consegui acessar o app. Confira a conexão e tente de novo.",
  ],
  pause: ["Pause", "Pausar"],
  resume: ["Resume", "Retomar"],
  inControl: ["You’re in control", "Você está no controle"],
  manual: ["No tabs are shared.", "Nenhuma aba está compartilhada."],
  settings: ["Browser settings", "Configurações do navegador"],
  manage: ["Manage access", "Gerenciar acesso"],
  back: ["Back", "Voltar"],
  disconnect: ["Disconnect", "Desconectar"],
  disconnectTitle: ["Disconnect this browser?", "Desconectar este navegador?"],
  disconnectInfo: [
    "Sharing will stop. You’ll need a new code to connect again.",
    "O compartilhamento vai parar. Você vai precisar de outro código para conectar de novo.",
  ],
  cancel: ["Cancel", "Cancelar"],
  ready: ["Browser connected", "Navegador conectado"],
  pick: [
    "In the app, choose who can help you in Settings\u00a0› Devices.",
    "No app, escolha em Configurações\u00a0› Dispositivos quem vai ajudar você.",
  ],
  refresh: ["Try again", "Tentar de novo"],
  agent: ["Choose an agent", "Escolher agente"],
  chat: ["Open in the app", "Abrir no app"],
  you: ["You", "Você"],
  ask: ["Ask", "Peça a"],
  send: ["Send", "Enviar"],
  steer: ["Correct or ask for more", "Corrija ou peça mais"],
  askChange: ["Ask for a change", "Peça uma mudança"],
  sending: ["Sending", "Enviando"],
  thinking: ["Thinking", "Pensando"],
  goingOn: ["Going on", "Continuando"],
  atWork: ["Working", "Trabalhando"],
  workingHere: ["Working in this tab", "Trabalhando nesta aba"],
  paused: ["Paused", "Em pausa"],
  everyone: ["All together", "Todos juntos"],
  agents: ["Agents", "Agentes"],
  onlyOne: ["Go back to one agent", "Voltar a um agente"],
  callAgent: ["Call an agent", "Chamar um agente"],
  include: ["Add", "Adicionar"],
  without: ["Without", "Sem"],
  withoutPage: ["Without this page", "Sem esta página"],
  fresh: ["New subject", "Novo assunto"],
  before: ["Earlier messages", "Mensagens anteriores"],
  details: ["Details", "Detalhes"],
  more: ["More", "Mais"],
  leaveTab: ["Take agents off this tab", "Tirar os agentes desta aba"],
  pauseAll: ["Pause all agents", "Pausar todos os agentes"],
  stopOne: ["Stop", "Parar"],
  stopAll: ["Stop everyone", "Parar todos"],
  unsent: ["Not sent.", "Não foi enviada."],
  again: ["Send again", "Enviar de novo"],
  passedFrom: ["Forwarded from", "Encaminhada de"],
  passedGone: ["Original message deleted", "Mensagem original apagada"],
  from: ["From", "De"],
  to: ["To", "Para"],
  cc: ["Cc", "Cc"],
  bcc: ["Bcc", "Cco"],
  subject: ["Subject", "Assunto"],
  noSubject: ["(no subject)", "(sem assunto)"],
  answers: ["Answers", "Responde a"],
  forwards: ["Forwards", "Encaminha"],
  readThere: ["To approve, open the app.", "Para aprovar, abra o app."],
  refuse: ["Refuse", "Recusar"],
  approved: ["approved", "aprovado"],
  refused: ["refused", "recusado"],
  canceled: ["canceled", "cancelado"],
  hello: ["What are we doing?", "O que vamos fazer?"],
  reply: ["Reply", "Responder"],
  askThis: ["Ask", "Perguntar"],
  toTask: ["Make a task", "Virar tarefa"],
  replyThis: ["Write a reply to this", "Escreva uma resposta para isto"],
  taskThis: ["Make a task from this", "Crie uma tarefa com isto"],
  shorter: ["Shorter", "Mais curto"],
  putThere: ["Put it in the field", "Pôr no campo"],
  itsThere: ["It’s in the field. You send it.", "Coloquei no campo. Você envia."],
  whichField: ["Click where it goes on the page.", "Clique na página onde o texto entra."],
  undo: ["Undo", "Desfazer"],
  copy: ["Copy", "Copiar"],
  copied: ["Copied", "Copiado"],
  otherTabs: ["Other tabs", "Outras abas"],
  point: ["Point at the page", "Apontar na página"],
  pointing: ["Click what you want to show me", "Clique no que você quer me mostrar"],
  watchPage: ["Watch this page", "Vigiar esta página"],
  pickValue: ["Click the value you want watched", "Clique no valor que você quer vigiar"],
  thisPrice: ["This price", "Este preço"],
  thisValue: ["This one", "Este valor"],
  watchPrice: ["Watch this price", "Vigiar este preço"],
  watchValue: ["Watch this", "Vigiar isto"],
  today: ["Today", "Hoje"],
  tellWhen: ["Tell me when", "Avisar quando"],
  below: ["It falls to", "Cair para"],
  above: ["It rises to", "Subir para"],
  change: ["It changes", "Mudar"],
  lookAt: ["Look", "Olhar"],
  startWatch: ["Start watching", "Começar a vigiar"],
  watching: ["Watching", "Vigiando"],
  stopWatch: ["Stop watching", "Parar de vigiar"],
  notThere: ["not on the page anymore", "saiu da página"],
  picture: ["Picture of the page", "Captura da página"],
  file: ["File", "Arquivo"],
  tooBig: ["Up to 5 MB", "Até 5 MB"],
  remove: ["Remove", "Remover"],
  seeThis: ["Look at this", "Veja isto"],
  whatHere: ["What should I do here?", "O que eu faço aqui?"],
  marked: ["Picture with the mark", "Captura com a marca"],
  itsAddress: ["The page’s address", "Endereço da página"],
  itsCode: ["That part of the code", "O trecho do código"],
  teamKnows: ["The team already knows", "O time já sabe"],
  knowsSetting: ["Show what the team knows about the page", "Mostrar o que o time sabe da página"],
  barSetting: ["Show buttons when I select text", "Mostrar botões ao selecionar um texto"],
  inBrowser: ["In your browser now", "No seu navegador agora"],
  summarize: ["Summarize this page", "Resumir esta página"],
  fillForm: ["Fill in this form", "Preencher este formulário"],
  findTasks: ["Find what I have to do here", "Ver o que preciso fazer aqui"],
  reveal: ["View tab", "Ver aba"],
  share: ["Share this tab", "Compartilhar esta aba"],
  sharing: ["Shared tabs", "Abas compartilhadas"],
  stop: ["Stop sharing", "Parar de compartilhar"],
  noTab: ["I can open a site for you.", "Posso abrir um site para você."],
  toolbar: ["To share an open tab, click", "Para usar uma aba aberta, clique em"],
  canAct: [
    "I can read, take screenshots and make changes on this tab.",
    "Vou poder ler, fazer capturas e agir por você nesta aba.",
  ],
  working: ["Working on this tab", "Trabalhando na aba"],
  shared: ["Tab shared", "Aba compartilhada"],
  tabsShared: ["shared tabs", "abas compartilhadas"],
  approve: ["Approve", "Aprovar"],
  allowOnce: ["Allow once", "Permitir uma vez"],
  deny: ["Deny", "Negar"],
  siteAccess: ["Allow access to this site?", "Permitir acesso a este site?"],
  useSite: ["Allow access", "Permitir acesso"],
  // Only a site the person kept from the extension in the browser asks (ADR 0304, addendum of 2026-12-14).
  allSites: [
    "To stop this question, allow the extension on all sites in its details.",
    "Para não perguntar mais, permita a extensão em todos os sites nos detalhes dela.",
  ],
  payment: ["Confirm a payment?", "Confirmar uma transação?"],
  accessChange: ["Allow a change to account access?", "Permitir alteração de acesso?"],
  destruction: ["Allow a permanent change?", "Permitir uma alteração irreversível?"],
  disclosure: ["Allow sharing private data?", "Permitir o envio de dados privados?"],
  external: ["Continue to another site?", "Continuar em outro site?"],
  remaining: ["Time left", "Tempo restante"],
  recent: ["Recent activity", "Atividade recente"],
  denied: ["Denied", "Negado"],
  stopped: ["Stopped", "Interrompido"],
  failed: ["Didn’t work", "Não deu certo"],
  tabs: ["List shared tabs", "Listar abas compartilhadas"],
  open: ["Open a new tab", "Abrir uma nova aba"],
  focus: ["Bring the tab to the front", "Trazer a aba para frente"],
  navigate: ["Go to another page", "Ir para outra página"],
  read: ["Read the page", "Ler a página"],
  scroll: ["Scroll the page", "Rolar a página"],
  click: ["Click", "Clicar"],
  double_click: ["Double-click", "Clicar duas vezes"],
  drag: ["Drag", "Arrastar"],
  mark: ["Select text", "Selecionar um texto"],
  fill: ["Fill in a field", "Preencher um campo"],
  select: ["Select an option", "Selecionar uma opção"],
  set: ["Set a value", "Definir um valor"],
  add: ["Add to a text", "Acrescentar a um texto"],
  replace: ["Change words in a text", "Trocar palavras num texto"],
  say: ["Leave a note", "Deixar um recado"],
  play: ["Play an instrument", "Tocar um instrumento"],
  press: ["Press a key", "Pressionar uma tecla"],
  wait: ["Wait for the page", "Esperar a página"],
  asked: ["Waiting for you", "Esperando você"],
  screenshot: ["Capture the visible area", "Capturar a área visível"],
  close: ["Close the tab", "Fechar a aba"],
  code: [
    "Check your server’s address, or copy the code again in the app.",
    "Confira o endereço do servidor ou copie o código de novo no app.",
  ],
  // What people bring from "Open on another device", which signs them in to their account.
  signIn: [
    "This code signs you in on another device. Here, type your server’s address.",
    "Este código é para entrar na sua conta em outro dispositivo. Aqui, digite o endereço do servidor.",
  ],
  https: [
    "The extension needs your server on an https address.",
    "A extensão precisa do seu servidor num endereço https.",
  ],
  invalid: [
    "This code has expired or was already used. Generate a new one in Devices.",
    "Este código expirou ou já foi usado. Gere outro em Dispositivos.",
  ],
  access: [
    "Access was denied. Check the site and agent permissions.",
    "Acesso negado. Confira as permissões do site e do agente.",
  ],
  revoked: [
    "This browser was disconnected. Generate a new code to connect it again.",
    "Este navegador foi desconectado. Gere outro código para conectar de novo.",
  ],
  tab: [
    "The tab changed or can’t be shared. Click the extension icon on the page you want.",
    "A aba mudou ou não pode ser compartilhada. Clique no ícone da extensão na página desejada.",
  ],
  unavailable: [
    "This tab is already shared, paused or unavailable.",
    "Esta aba já está compartilhada, pausada ou indisponível.",
  ],
  expired: ["expired", "expirou"],
  capture: [
    "Open the tab and click the extension icon. Then ask for a new screenshot.",
    "Abra a aba e clique no ícone da extensão. Depois peça outra captura.",
  ],
  disconnected: [
    "Disconnected here. Remove this browser from Devices when you’re online.",
    "Desconectado aqui. Quando tiver conexão, remova este navegador em Dispositivos.",
  ],
  full: ["Up to 20 at a time. Stop one to watch another.", "Até 20 por vez. Pare um para vigiar outro."],
  slow: ["Please try again in a moment.", "Aguarde um pouco e tente de novo."],
};
/** Why something here didn't go through. */
const issues: Partial<Record<Issue, readonly [string, string]>> = {
  expired: ["This request ended. Ask me to try again.", "O pedido terminou. Peça para eu tentar de novo."],
  refused: ["Site permission was declined. The action was canceled.", "Permissão recusada. A ação foi cancelada."],
  older: ["Update your server to talk here.", "Atualize o servidor para conversar aqui."],
};
export const issueWords = (issue: Issue) => issues[issue]?.[pt ? 1 : 0] ?? t(issue as keyof typeof words);

/** Why something said or decided in a conversation didn't get there. */
const refusals: Partial<Record<Issue, readonly [string, string]>> = {
  unavailable: ["This agent isn’t allowed here anymore.", "Este agente não está mais liberado aqui."],
  access: ["The app doesn’t allow it now.", "O app não permite isso agora."],
  invalid: ["The app refused it.", "O app recusou."],
  expired: ["The app refused it.", "O app recusou."],
  slow: ["Wait a moment, that was too many at once.", "Espere um pouco, foram muitas de uma vez."],
  revoked: ["This browser was disconnected.", "Este navegador foi desconectado."],
};
export const whyNot = (issue: Issue) =>
  (refusals[issue] ?? (["Check your connection.", "Confira a conexão."] as const))[pt ? 1 : 0];
/** `240 kB`, `1,2 MB`. */
export const sizeSaid = (bytes: number) => formatBytes(pt ? "pt-BR" : "en", bytes);

/** What an agent is doing, or did, on what: `Preenchendo Preço`, then `Preenchi Preço`. */
const acts: Record<string, readonly [string, string, string, string]> = {
  read: ["Reading the page", "Read the page", "Lendo a página", "Li a página"],
  tabs: ["Looking at the tabs", "Looked at the tabs", "Vendo as abas", "Vi as abas"],
  open: ["Opening", "Opened", "Abrindo", "Abri"],
  navigate: ["Going to", "Went to", "Indo para", "Fui para"],
  focus: ["Bringing the tab forward", "Brought the tab forward", "Trazendo a aba", "Trouxe a aba"],
  scroll: ["Scrolling", "Scrolled", "Rolando a página", "Rolei a página"],
  click: ["Clicking", "Clicked", "Clicando em", "Cliquei em"],
  double_click: ["Double-clicking", "Double-clicked", "Clicando duas vezes em", "Cliquei duas vezes em"],
  drag: ["Dragging", "Dragged", "Arrastando", "Arrastei"],
  mark: ["Selecting", "Selected", "Selecionando", "Selecionei"],
  fill: ["Filling in", "Filled in", "Preenchendo", "Preenchi"],
  select: ["Choosing", "Chose", "Escolhendo", "Escolhi"],
  set: ["Setting", "Set", "Ajustando", "Ajustei"],
  add: ["Adding to", "Added to", "Escrevendo em", "Escrevi em"],
  replace: ["Changing", "Changed", "Trocando", "Troquei"],
  say: ["Telling the others", "Told the others", "Avisando os outros", "Avisei os outros"],
  // The page plays by itself what is written for its instrument.
  play: ["Writing", "Wrote", "Escrevendo", "Escrevi"],
  tempo: ["Changing the tempo to", "Changed the tempo to", "Mudando o andamento para", "Mudei o andamento para"],
  quiet: ["Stopping", "Stopped playing", "Parando", "Parei de tocar"],
  press: ["Pressing a key in", "Pressed a key in", "Apertando uma tecla em", "Apertei uma tecla em"],
  wait: ["Waiting for", "Found", "Esperando", "Encontrei"],
  screenshot: ["Capturing the page", "Captured the page", "Capturando a página", "Capturei a página"],
  close: ["Closing the tab", "Closed the tab", "Fechando a aba", "Fechei a aba"],
};
/** The agent's other tools, by a word of their names. The first that fits says it. */
const kinds: [RegExp, readonly [string, string, string, string]][] = [
  [/mail/, ["Working on the email", "Worked on the email", "Cuidando do e-mail", "Cuidei do e-mail"]],
  [/search|find|query|list/, ["Searching", "Searched", "Pesquisando", "Pesquisei"]],
  [/read|get|load|fetch|show/, ["Reading", "Read", "Lendo", "Li"]],
  [/memor|remember|learn/, ["Taking note", "Took note", "Anotando", "Anotei"]],
  [
    /ask_agent|tell_agent/,
    ["Talking to a colleague", "Talked to a colleague", "Falando com um colega", "Falei com um colega"],
  ],
  [/create|write|make|add/, ["Creating", "Created", "Criando", "Criei"]],
  [/update|edit|set/, ["Changing", "Changed", "Mudando", "Mudei"]],
];
const other = ["Working", "Done", "Trabalhando", "Feito"] as const;
/** A cell of a grid that the page draws, as an agent names it: its column, then its row. */
const CELL = /^([1-9]\d{0,2}),([1-9]\d{0,2})$/;
/** `5-8`: which bars of a piece an agent wrote. `all`: what goes on under every bar the others have. */
function barsSaid(bars: string) {
  if (bars === "all") return pt ? "o acompanhamento" : "the accompaniment";
  const many = bars.includes("-");
  return `${pt ? (many ? "os compassos" : "o compasso") : many ? "bars" : "bar"} ${bars}`;
}
/** One verb for all an agent does with an instrument: its bars, how fast they go, and the end of its part. */
const played = (state: Activity["state"], on?: string) =>
  on?.endsWith("bpm") ? "tempo" : on || state !== "done" ? "play" : "quiet";
export function doing(did: string, state: Activity["state"], on?: string) {
  const action = did === "play" ? played(state, on) : did;
  const target =
    action === "play" && on ? barsSaid(on) : on?.replace(CELL, pt ? "coluna $1, linha $2" : "column $1, row $2");
  const act = acts[action] ?? kinds.find(([word]) => word.test(action))?.[1] ?? other;
  const words = act[(pt ? 2 : 0) + (state === "done" ? 1 : 0)];
  // What it says to a colleague is a sentence of its own, and not the thing it did something to.
  const said = target
    ? `${words}${action === "say" ? ":" : ""} ${target}`
    : (words ?? "").replace(/ (em|in|para|to|for)$/, "");
  return state === "failed" || state === "denied" || state === "stopped" ? `${said} · ${t(state).toLowerCase()}` : said;
}
/** `ontem`, `sexta`, `18 de dezembro`: how a day is said, seen from today. */
export function dayName(day: Date, now = new Date()) {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const away = Math.round((start(day) - start(now)) / 86_400_000);
  const lang = pt ? "pt-BR" : "en";
  if (Math.abs(away) < 2) return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(away, "day");
  if (away > 1 && away < 7)
    return new Intl.DateTimeFormat(lang, { weekday: "long" }).format(day).replace(/-feira$/, "");
  // Early in a year, last December needs no year either.
  const year = Math.abs(away) < 180 ? undefined : "numeric";
  return new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year }).format(day);
}
/** Whose it is and when: `Rui em #comercial, ontem`, `Sua, para sexta`. */
export function byline({ kind, by, mine, channel, at, due }: Omit<Known, "id" | "title" | "path">) {
  const who = mine ? (kind === "issue" ? (pt ? "Sua" : "Yours") : pt ? "Você" : "You") : by;
  const place = channel && `${pt ? "em" : "in"} #${channel}`;
  const said = [who, place].filter(Boolean).join(" ");
  // A task's day is a date alone: at noon here, it is that same day anywhere.
  const day = due ? `${pt ? "para" : "for"} ${dayName(new Date(`${due}T12:00:00`))}` : dayName(new Date(at));
  return said ? `${said}, ${day}` : day.charAt(0).toUpperCase() + day.slice(1);
}
/** `agora`, `há 12 min`, `às 14:20`, then the day. */
export function ago(at: number, now = Date.now()) {
  const minutes = Math.round((now - at) / 60_000);
  const lang = pt ? "pt-BR" : "en";
  if (minutes < 1) return pt ? "agora" : "now";
  if (minutes < 60) return new Intl.RelativeTimeFormat(lang, { style: "short" }).format(-minutes, "minute");
  const then = new Date(at);
  if (then.toDateString() !== new Date(now).toDateString()) return dayName(then, new Date(now));
  const hour = new Intl.DateTimeFormat(lang, { hour: "numeric", minute: "2-digit" }).format(then);
  return `${pt ? (then.getHours() === 1 ? "à" : "às") : "at"} ${hour}`;
}
export function everySaid(minutes: number) {
  if (minutes < 60) return pt ? `A cada ${minutes} min` : `Every ${minutes} min`;
  if (minutes === 60) return pt ? "A cada hora" : "Every hour";
  if (minutes < 1440) return pt ? `A cada ${minutes / 60} horas` : `Every ${minutes / 60} hours`;
  return pt ? "Uma vez por dia" : "Once a day";
}
/** `Vigiando. Aviso quando cair para R$ 2,90.` */
export const watchSaid = (when: string) =>
  pt
    ? `Vigiando. Aviso quando ${when.charAt(0).toLowerCase()}${when.slice(1)}.`
    : `Watching. I’ll tell you when ${when.charAt(0).toLowerCase()}${when.slice(1)}.`;
export const letterSaid = (subject: string, from: string | null) =>
  `${subject ? `“${subject}”` : t("noSubject")}${from ? `, ${pt ? "de" : "from"} ${from}` : ""}`;
export const tabsSaid = (n: number) => `${n} ${pt ? "abas" : "tabs"}`;
/** `left`: the files past the ones a message takes. */
export const filesSaid = (max: number, left: number) =>
  pt
    ? `Até ${max} arquivos por mensagem. ${left > 1 ? `Os outros ${left} vão` : "O outro vai"} na próxima.`
    : `Up to ${max} files per message. ${left > 1 ? `The other ${left} go` : "The other one goes"} in the next one.`;
export const together = (n: number) =>
  n ? `${n} ${pt ? "trabalhando juntos" : "working together"}` : pt ? "Cada um faz a sua parte" : "Each takes a part";

export const t = (key: keyof typeof words) => words[key][pt ? 1 : 0] ?? key;
