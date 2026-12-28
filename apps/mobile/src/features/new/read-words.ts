/**
 * How each language says when something is and who it is with, as people type it in a hurry: what `read.ts` looks for in
 * the line "New" is written on. Several ways to say one thing are apart by "|". Accents and capitals don't matter here.
 */
export interface Says {
  today: string;
  tomorrow: string;
  /** The day after tomorrow. */
  later: string;
  /** Monday first, each day in every form it takes after a preposition. */
  days: readonly string[];
  /** What right before "tomorrow" makes it "morning". */
  morning?: string;
  /** Names of days that are other words too ("segunda versão"): a day only before what can follow one. */
  loose?: string;
  /** How a verb ends, where one may follow a day like that ("sexta enviar"). */
  verbs?: string;
  /** Before a day, with it: "até", "na"; and after it: "日までに". */
  on: string;
  after?: string;
  /** Before or after a day: the one of next week. */
  next?: string;
  nextAfter?: string;
  /** Before a number, the day of the month it is ("dia 12"); `ordinal` right after it ("12th"). */
  nth?: string;
  /** The same, of a word that is also an article ("el 12"): only before what can follow a day. */
  the?: string;
  ordinal?: string;
  /** What after a number of days or of hours makes it a count of them ("3日間"). */
  counts?: string;
  /** After a month's number, where months have no names. */
  month?: string;
  /** Before a day: each one of them. */
  every: string;
  /** Each Monday, each Tuesday… in one word of its own ("montags"). */
  weekly?: readonly string[];
  daily: string;
  business: string;
  /** Before an hour. */
  at?: string;
  /** Right after its number: more digits after it are minutes ("9h30"). */
  hour?: string;
  minute?: string;
  half?: string;
  /** Parts of the day, before the hour or after it; `mid`: one that turns no hour into another. */
  am?: string;
  pm?: string;
  mid?: string;
  noon?: string;
  /** Between an hour and the one something ends at, and before the first of the two. */
  to: string;
  from?: string;
  /** Before a name, and after it. */
  with?: string;
  withAfter?: string;
  and: string;
  /** What else says a day ended where it did ("sexta de manhã"). */
  follows?: string;
}

/** "todas as segundas|as segundas", for each day named. */
const each = (leads: string, ...names: string[]): string[] =>
  names.map((name) =>
    leads
      .split("|")
      .map((lead) => `${lead} ${name}`)
      .join("|"),
  );

export const SAYS: Record<string, Says> = {
  en: {
    today: "today|tonight",
    tomorrow: "tomorrow",
    later: "day after tomorrow|the day after tomorrow",
    days: ["monday|mon", "tuesday|tues|tue", "wednesday|wed", "thursday|thurs|thu", "friday|fri", "saturday", "sunday"],
    on: "on|by|until|till|before|due|due on|due by|this|for|the|on the|by the",
    next: "next|by next",
    ordinal: "st|nd|rd|th",
    every: "every|each",
    weekly: each("|on", "mondays", "tuesdays", "wednesdays", "thursdays", "fridays", "saturdays", "sundays"),
    daily: "every day|everyday|each day|daily",
    business: "every weekday|on weekdays|weekdays|every business day|monday to friday|monday through friday|mon-fri",
    at: "at",
    hour: "o'clock|oclock|h",
    am: "am|a.m.|in the morning",
    pm: "pm|p.m.|in the afternoon|in the evening|at night",
    noon: "noon|at noon|midday|at midday",
    to: "to|until|till|-|–",
    from: "from|between",
    with: "with|for|to",
    and: "and|&",
    follows: "morning|afternoon|evening|night",
  },
  "pt-BR": {
    today: "hoje",
    tomorrow: "amanhã",
    later: "depois de amanhã",
    days: [
      "segunda-feira|segunda feira|segunda",
      "terça-feira|terça feira|terça",
      "quarta-feira|quarta feira|quarta",
      "quinta-feira|quinta feira|quinta",
      "sexta-feira|sexta feira|sexta",
      "sábado",
      "domingo",
    ],
    loose: "segunda|terça|quarta|quinta|sexta",
    verbs: "ar|er|ir",
    on: "até|até a|até o|na|no|nesta|neste|nessa|nesse|esta|este|essa|esse|para|para a|para o|pra|pro",
    next: "próxima|próximo|na próxima|no próximo|até a próxima",
    nextAfter: "que vem",
    nth: "dia",
    every: "toda|todo|todas as|todos os|cada",
    weekly: [
      ...each("todas as|as|nas", "segundas", "terças", "quartas", "quintas", "sextas"),
      ...each("todos os|aos|nos", "sábados", "domingos"),
    ],
    daily: "todo dia|todos os dias|diariamente",
    business:
      "dias úteis|nos dias úteis|todo dia útil|todos os dias úteis|de segunda a sexta|segunda a sexta|de segunda-feira a sexta-feira",
    at: "às|à|a partir das",
    hour: "h|hs|hrs|horas|hora",
    am: "da manhã|am",
    pm: "da tarde|da noite|pm",
    noon: "meio-dia|meio dia|ao meio-dia",
    to: "às|à|a|até|até as|-|–",
    from: "das|de|entre as",
    with: "com|com o|com a|para|para o|para a|pra|pro|ao|à",
    and: "e|e o|e a",
    follows: "de manhã|à tarde|de tarde|à noite|de noite|cedo",
  },
  es: {
    today: "hoy",
    tomorrow: "mañana",
    later: "pasado mañana",
    morning: "la|esta|cada|una",
    days: ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"],
    on: "el|este|hasta|hasta el|para el|antes del|del",
    next: "próximo|el próximo",
    nextAfter: "que viene|próximo",
    nth: "día",
    the: "el|al|del|hasta el|para el|antes del",
    every: "cada|todos los",
    weekly: each("todos los|los", "lunes", "martes", "miércoles", "jueves", "viernes", "sábados", "domingos"),
    daily: "cada día|todos los días|a diario|diariamente",
    business: "días laborables|los días laborables|días hábiles|entre semana|de lunes a viernes|lunes a viernes",
    at: "a las|a la",
    hour: "h|hs|hrs|horas",
    am: "de la mañana|am|a.m.",
    pm: "de la tarde|de la noche|pm|p.m.",
    noon: "mediodía|al mediodía",
    to: "a|a las|hasta las|-|–",
    from: "de|de las|desde las|entre las",
    with: "con|para|a",
    and: "y|e",
    follows: "por la mañana|por la tarde|por la noche",
  },
  fr: {
    today: "aujourd'hui",
    tomorrow: "demain",
    later: "après-demain|après demain",
    days: ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"],
    on: "le|ce|pour|pour le|d'ici|avant|avant le|jusqu'à|au",
    nextAfter: "prochain",
    the: "le|au|avant le|pour le",
    ordinal: "er",
    every: "chaque|tous les",
    weekly: each("tous les|les", "lundis", "mardis", "mercredis", "jeudis", "vendredis", "samedis", "dimanches"),
    daily: "chaque jour|tous les jours|quotidiennement",
    business: "en semaine|jours ouvrés|les jours ouvrés|du lundi au vendredi",
    at: "à|vers|dès",
    hour: "h|heures|heure",
    am: "du matin",
    pm: "de l'après-midi|du soir",
    noon: "midi|à midi",
    to: "à|jusqu'à|-|–",
    from: "de|entre",
    with: "avec|pour|à",
    and: "et",
    follows: "matin|après-midi|soir",
  },
  de: {
    today: "heute",
    tomorrow: "morgen",
    later: "übermorgen",
    morning: "am|heute|guten|jeden|diesen|den",
    days: ["montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag|sonnabend", "sonntag"],
    on: "am|bis|bis zum|diesen|für|vor|zum",
    next: "nächsten|am nächsten|kommenden|am kommenden|bis nächsten",
    the: "am|bis zum|zum|den|vor dem",
    ordinal: ".",
    every: "jeden",
    weekly: each("", "montags", "dienstags", "mittwochs", "donnerstags", "freitags", "samstags", "sonntags"),
    daily: "jeden tag|täglich",
    business: "werktags|an werktagen|jeden werktag|montag bis freitag|von montag bis freitag",
    at: "um|gegen|ab",
    hour: "uhr|h",
    am: "morgens|vormittags|am morgen",
    pm: "nachmittags|abends|am nachmittag|am abend",
    mid: "mittags",
    to: "bis|-|–",
    from: "von|zwischen",
    with: "mit|für|an",
    and: "und",
    follows: "früh|vormittag|nachmittag|abend|mittag|morgen",
  },
  it: {
    today: "oggi",
    tomorrow: "domani",
    later: "dopodomani",
    days: ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"],
    on: "entro|entro il|per|questo|questa|il",
    next: "prossimo|prossima|il prossimo",
    nextAfter: "prossimo|prossima",
    nth: "giorno",
    the: "il|entro il|per il|al",
    every: "ogni|tutti i",
    weekly: ["", "", "", "", "", "tutti i sabati", "tutte le domeniche"],
    daily: "ogni giorno|tutti i giorni|quotidianamente",
    business: "giorni feriali|nei giorni feriali|nei giorni lavorativi|dal lunedì al venerdì",
    at: "alle|alle ore|ore|all'|all'una",
    hour: "h",
    am: "di mattina|del mattino",
    pm: "del pomeriggio|di sera|della sera",
    noon: "mezzogiorno|a mezzogiorno",
    to: "alle|fino alle|-|–",
    from: "dalle|dalle ore|tra le",
    with: "con|per|a",
    and: "e|ed",
    follows: "mattina|pomeriggio|sera",
  },
  nl: {
    today: "vandaag",
    tomorrow: "morgen",
    later: "overmorgen",
    morning: "de|goede|elke|deze|iedere",
    days: ["maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag", "zondag"],
    on: "op|voor|uiterlijk|deze|aanstaande|tot",
    next: "volgende",
    the: "de|op de|voor de|op",
    ordinal: "e|de|ste",
    every: "elke|iedere",
    daily: "elke dag|iedere dag|dagelijks",
    business: "doordeweeks|elke werkdag|op werkdagen|maandag tot en met vrijdag|maandag t/m vrijdag",
    at: "om|vanaf",
    hour: "uur|u",
    am: "'s ochtends|'s morgens",
    pm: "'s middags|'s avonds",
    to: "tot|-|–",
    from: "van|tussen",
    with: "met|voor|aan",
    and: "en",
    follows: "ochtend|middag|avond",
  },
  pl: {
    today: "dzisiaj|dziś",
    tomorrow: "jutro",
    later: "pojutrze",
    days: [
      "poniedziałek|poniedziałku",
      "wtorek|wtorku",
      "środa|środę|środy",
      "czwartek|czwartku",
      "piątek|piątku",
      "sobota|sobotę|soboty",
      "niedziela|niedzielę|niedzieli",
    ],
    on: "w|we|do|na|przed|w ten|w tę",
    next: "w przyszły|w przyszłą|przyszły|w następny|w następną",
    nth: "dnia",
    every: "co|w każdy|w każdą|każdy|każda",
    weekly: ["w poniedziałki", "we wtorki", "w środy", "w czwartki", "w piątki", "w soboty", ""],
    daily: "codziennie|każdego dnia|co dzień",
    business: "w dni robocze|dni robocze|od poniedziałku do piątku",
    at: "o|o godz.|o godzinie|godz.|od",
    hour: "h",
    am: "rano",
    pm: "po południu|wieczorem",
    noon: "w południe",
    to: "do|-|–",
    from: "od|od godz.",
    with: "z|ze|dla|do",
    and: "i",
  },
  ru: {
    today: "сегодня",
    tomorrow: "завтра",
    later: "послезавтра",
    days: [
      "понедельник|понедельника|понедельнику",
      "вторник|вторника|вторнику",
      "среду|среды|среде",
      "четверг|четверга|четвергу",
      "пятница|пятницу|пятницы|пятнице",
      "суббота|субботу|субботы|субботе",
      "воскресенье|воскресенья|воскресенью",
    ],
    loose: "среду|среды|среде",
    on: "в|во|до|к|ко|на|в эту|в этот",
    next: "в следующий|в следующую|в следующее|следующий|следующую",
    ordinal: "числа|-го",
    every: "каждый|каждую|каждое",
    weekly: each("по", "понедельникам", "вторникам", "средам", "четвергам", "пятницам", "субботам", "воскресеньям"),
    daily: "каждый день|ежедневно",
    business: "по будням|в будни|по рабочим дням|с понедельника по пятницу",
    at: "в|к",
    hour: "ч|час|часа|часов",
    am: "утра",
    pm: "дня|вечера",
    noon: "в полдень",
    to: "до|-|–",
    from: "с|со|от",
    with: "с|со|для",
    and: "и",
    follows: "утром|днём|вечером",
  },
  tr: {
    today: "bugün",
    tomorrow: "yarın",
    later: "öbür gün",
    days: [
      "pazartesi|pazartesi günü",
      "salı|salı günü",
      "çarşamba|çarşamba günü",
      "perşembe|perşembe günü",
      "cuma|cuma günü",
      "cumartesi|cumartesi günü",
      "pazar|pazar günü",
    ],
    loose: "pazar",
    on: "bu|en geç",
    next: "gelecek|önümüzdeki",
    every: "her",
    weekly: each(
      "",
      "pazartesileri",
      "salıları",
      "çarşambaları",
      "perşembeleri",
      "cumaları",
      "cumartesileri",
      "pazarları",
    ),
    daily: "her gün",
    business: "hafta içi|hafta içi her gün|her iş günü",
    at: "saat",
    am: "sabah",
    pm: "öğleden sonra|akşam",
    noon: "öğlen",
    to: "-|–",
    withAfter: "ile|için",
    and: "ve",
  },
  id: {
    today: "hari ini",
    tomorrow: "besok",
    later: "lusa",
    days: ["senin", "selasa", "rabu", "kamis", "jumat|jum'at", "sabtu", "minggu|hari minggu"],
    loose: "minggu",
    on: "hari|pada|pada hari|sebelum|sebelum hari",
    nextAfter: "depan",
    nth: "tanggal|tgl",
    every: "setiap|tiap|setiap hari|tiap hari",
    daily: "setiap hari|tiap hari",
    business: "hari kerja|setiap hari kerja|senin sampai jumat",
    at: "jam|pukul",
    am: "pagi",
    pm: "sore|malam",
    mid: "siang",
    to: "sampai|hingga|-|–",
    from: "dari|dari jam|dari pukul",
    with: "dengan|untuk|sama|ke",
    and: "dan",
    follows: "pagi|siang|sore|malam",
  },
  ja: {
    today: "今日|きょう|本日",
    tomorrow: "明日|あした",
    later: "明後日|あさって",
    days: ["月曜日|月曜", "火曜日|火曜", "水曜日|水曜", "木曜日|木曜", "金曜日|金曜", "土曜日|土曜", "日曜日|日曜"],
    on: "",
    after: "までに|まで|から|に|の|は",
    next: "来週の|来週",
    month: "月",
    ordinal: "日",
    counts: "間|後|以|目|前|回",
    every: "毎週",
    daily: "毎日",
    business: "平日|平日は|平日毎日",
    hour: "時",
    minute: "分",
    half: "半",
    am: "午前|朝",
    pm: "午後|夜|夕方",
    noon: "正午",
    to: "から|〜|~|-|–",
    withAfter: "さんと|さんに|と|に",
    and: "と|、",
  },
  ko: {
    today: "오늘",
    tomorrow: "내일",
    later: "모레",
    days: ["월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일"],
    on: "",
    after: "까지|부터|에",
    next: "다음 주|다음주",
    month: "월",
    ordinal: "일",
    counts: "간|동|째|후|전",
    every: "매주",
    daily: "매일|날마다",
    business: "평일|평일마다",
    hour: "시",
    minute: "분",
    half: "반",
    am: "오전|아침",
    pm: "오후|저녁|밤",
    noon: "정오",
    to: "부터|~|-|–",
    withAfter: "님과|님이랑|이랑|랑|와|과|에게",
    and: "와|과",
  },
  "zh-Hans": {
    today: "今天",
    tomorrow: "明天",
    later: "后天",
    days: [
      "周一|星期一|礼拜一",
      "周二|星期二|礼拜二",
      "周三|星期三|礼拜三",
      "周四|星期四|礼拜四",
      "周五|星期五|礼拜五",
      "周六|星期六|礼拜六",
      "周日|周天|星期日|星期天|礼拜天",
    ],
    on: "在|于",
    after: "之前|前",
    next: "下|下个",
    month: "月",
    ordinal: "日|号",
    counts: "建|意|要|内|次|个",
    every: "每|每个|每逢",
    daily: "每天|每日",
    business: "工作日|每个工作日|周一到周五|周一至周五",
    hour: "点|点钟|时",
    minute: "分",
    half: "半",
    am: "上午|早上|凌晨",
    pm: "下午|晚上|傍晚",
    mid: "中午",
    noon: "中午|正午",
    to: "到|至|-|–",
    with: "和|跟|与|给|找",
    and: "和|、|跟",
  },
};
