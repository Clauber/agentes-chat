import { describe, expect, test } from "bun:test";
import { type Facet, type Named, READS, readLine, titleOf } from "../../src/features/new/read";

/** A Wednesday. */
const TODAY = new Date(2026, 9, 14);
const NAMES: Named[] = [
  { actor: { type: "agent", id: "otto" }, says: ["Otto", "otto"] },
  { actor: { type: "agent", id: "clara" }, says: ["Clara", "clara"] },
  { actor: { type: "person", id: "ana" }, says: ["Ana Lima", "Ana", "ana.lima"] },
  { actor: { type: "person", id: "bia" }, says: ["Bia Reis", "Bia"] },
];

const read = (kind: keyof typeof READS, locale: string, text: string, without: Facet[] = []) => {
  const { facets, calls, keeps } = READS[kind];
  const as = { locale, today: TODAY, names: NAMES, calls, facets: facets.filter((facet) => !without.includes(facet)) };
  const { marks, day, at, until, every, who } = readLine(text, as);
  return {
    title: titleOf(text, marks, keeps),
    ...(day ? { day } : {}),
    ...(at ? { at: until ? `${at}-${until}` : at } : {}),
    ...(every
      ? { every: every.kind === "weekly" ? every.days.join(" ") : every.kind === "monthly" ? every.day : every.kind }
      : {}),
    ...(who.length > 0 ? { who: who.map((one) => one.id).join(" ") } : {}),
  };
};

type Read = ReturnType<typeof read>;

const FRI = "2026-10-16";
const MON = "2026-10-19";
const TOMORROW = "2026-10-15";

describe("an event's line", () => {
  const lines: [string, string, Read][] = [
    ["pt-BR", "Café com Ana sexta 15h", { title: "Café com Ana", day: FRI, at: "15:00", who: "ana" }],
    [
      "pt-BR",
      "Reunião de vendas amanhã às 9h30 com a Bia e o Otto",
      { title: "Reunião de vendas com a Bia e o Otto", day: TOMORROW, at: "09:30", who: "bia otto" },
    ],
    ["pt-BR", "Almoço 12/11 ao meio-dia", { title: "Almoço", day: "2026-11-12", at: "12:00" }],
    ["pt-BR", "Oficina dia 3 de março das 14h às 16h", { title: "Oficina", day: "2027-03-03", at: "14:00-16:00" }],
    ["pt-BR", "Alinhamento toda segunda e quinta às 10", { title: "Alinhamento", every: "MO TH", at: "10:00" }],
    [
      "pt-BR",
      "Reunião 1h com Ana segunda às 3 da tarde",
      { title: "Reunião 1h com Ana", day: MON, at: "15:00", who: "ana" },
    ],
    ["en", "Lunch with Ana Friday at 1", { title: "Lunch with Ana", day: FRI, at: "13:00", who: "ana" }],
    ["en", "Design review next Monday 3-4pm", { title: "Design review", day: MON, at: "15:00-16:00" }],
    ["en", "Standup every weekday at 9:15am", { title: "Standup", every: "business", at: "09:15" }],
    ["en", "Board meeting March 3rd at noon", { title: "Board meeting", day: "2027-03-03", at: "12:00" }],
    [
      "es",
      "Comida con Ana el viernes a las 2 de la tarde",
      { title: "Comida con Ana", day: FRI, at: "14:00", who: "ana" },
    ],
    ["es", "Revisión mañana de 10 a 11h", { title: "Revisión", day: TOMORROW, at: "10:00-11:00" }],
    ["fr", "Déjeuner avec Ana vendredi à 12h30", { title: "Déjeuner avec Ana", day: FRI, at: "12:30", who: "ana" }],
    ["fr", "Point d'équipe tous les lundis à 9h", { title: "Point d'équipe", every: "MO", at: "09:00" }],
    [
      "de",
      "Mittagessen mit Ana am Freitag um 12:30 Uhr",
      { title: "Mittagessen mit Ana", day: FRI, at: "12:30", who: "ana" },
    ],
    ["de", "Planung am 3. März von 14 bis 16 Uhr", { title: "Planung", day: "2027-03-03", at: "14:00-16:00" }],
    ["it", "Pranzo con Ana venerdì alle 13", { title: "Pranzo con Ana", day: FRI, at: "13:00", who: "ana" }],
    ["nl", "Lunch met Ana vrijdag om 12.30 uur", { title: "Lunch met Ana", day: FRI, at: "12:30", who: "ana" }],
    ["pl", "Obiad w piątek o 13", { title: "Obiad", day: FRI, at: "13:00" }],
    ["ru", "Обед в пятницу в 13:00", { title: "Обед", day: FRI, at: "13:00" }],
    ["ru", "Встреча завтра в 3 часа дня", { title: "Встреча", day: TOMORROW, at: "15:00" }],
    ["tr", "Ana ile öğle yemeği cuma günü saat 13:00", { title: "Öğle yemeği", day: FRI, at: "13:00", who: "ana" }],
    [
      "id",
      "Makan siang dengan Ana Jumat jam 1 siang",
      { title: "Makan siang dengan Ana", day: FRI, at: "13:00", who: "ana" },
    ],
    ["ja", "金曜日の15時半にAnaと会議", { title: "会議", day: FRI, at: "15:30", who: "ana" }],
    ["ja", "3月3日 午後3時 打ち合わせ", { title: "打ち合わせ", day: "2027-03-03", at: "15:00" }],
    ["ko", "금요일 오후 3시에 Ana와 회의", { title: "회의", day: FRI, at: "15:00", who: "ana" }],
    ["zh-Hans", "周五下午3点和Ana开会", { title: "开会", day: FRI, at: "15:00", who: "ana" }],
    ["zh-Hans", "明天上午10点到11点 设计评审", { title: "设计评审", day: TOMORROW, at: "10:00-11:00" }],
  ];
  for (const [locale, line, said] of lines)
    test(`${locale}: ${line}`, () => expect(read("event", locale, line)).toEqual(said));
});

describe("a task's line", () => {
  const lines: [string, string, Read][] = [
    ["pt-BR", "Revisar o contrato até sexta com Otto", { title: "Revisar o contrato", day: FRI, who: "otto" }],
    ["pt-BR", "Otto, revisar o contrato amanhã", { title: "Revisar o contrato", day: TOMORROW, who: "otto" }],
    ["pt-BR", "Pedir para o Otto ligar para a Ana", { title: "Pedir para o Otto ligar para a Ana", who: "otto" }],
    ["en", "Send the invoice by Monday", { title: "Send the invoice", day: MON }],
    ["en", "Fix the login for @ana.lima", { title: "Fix the login for", who: "ana" }],
    ["es", "Enviar la factura antes del lunes", { title: "Enviar la factura", day: MON }],
    ["fr", "Envoyer la facture avant lundi", { title: "Envoyer la facture", day: MON }],
    ["de", "Rechnung bis Montag schicken", { title: "Rechnung bis Montag schicken", day: MON }],
    ["it", "Inviare la fattura entro lunedì", { title: "Inviare la fattura", day: MON }],
    ["nl", "Factuur versturen voor maandag", { title: "Factuur versturen", day: MON }],
    ["pl", "Wysłać fakturę do poniedziałku", { title: "Wysłać fakturę", day: MON }],
    ["ru", "Отправить счёт до понедельника", { title: "Отправить счёт", day: MON }],
    ["tr", "Faturayı gönder yarın", { title: "Faturayı gönder", day: TOMORROW }],
    ["id", "Kirim faktur sebelum Senin", { title: "Kirim faktur", day: MON }],
    ["ja", "月曜日までに請求書を送る", { title: "請求書を送る", day: MON }],
    ["ko", "월요일까지 청구서 보내기", { title: "청구서 보내기", day: MON }],
    ["zh-Hans", "周一之前发送发票", { title: "发送发票", day: MON }],
  ];
  for (const [locale, line, said] of lines)
    test(`${locale}: ${line}`, () => expect(read("task", locale, line)).toEqual(said));
});

describe("a routine's line", () => {
  const lines: [string, string, Read][] = [
    [
      "pt-BR",
      "Toda sexta às 9h resumir as vendas com Otto",
      { title: "Resumir as vendas", every: "FR", at: "09:00", who: "otto" },
    ],
    ["pt-BR", "Todo dia útil às 8h ler os e-mails", { title: "Ler os e-mails", every: "business", at: "08:00" }],
    ["pt-BR", "Todo dia 5 conferir as faturas", { title: "Conferir as faturas", every: 5 }],
    ["en", "Every Friday at 9 summarize the sales", { title: "Summarize the sales", every: "FR", at: "09:00" }],
    ["en", "Summarize the sales every Friday at 9am", { title: "Summarize the sales", every: "FR", at: "09:00" }],
    ["es", "Resumir las ventas todos los viernes a las 9", { title: "Resumir las ventas", every: "FR", at: "09:00" }],
    ["fr", "Résumer les ventes chaque vendredi à 9h", { title: "Résumer les ventes", every: "FR", at: "09:00" }],
    [
      "de",
      "Jeden Freitag um 9 Uhr die Verkäufe zusammenfassen",
      { title: "Die Verkäufe zusammenfassen", every: "FR", at: "09:00" },
    ],
    ["it", "Ogni venerdì alle 9 riassumi le vendite", { title: "Riassumi le vendite", every: "FR", at: "09:00" }],
    [
      "nl",
      "Elke vrijdag om 9 uur de verkoop samenvatten",
      { title: "De verkoop samenvatten", every: "FR", at: "09:00" },
    ],
    ["pl", "Podsumuj sprzedaż w każdy piątek o 9:00", { title: "Podsumuj sprzedaż", every: "FR", at: "09:00" }],
    [
      "ru",
      "Каждую пятницу в 9:00 подводить итоги продаж",
      { title: "Подводить итоги продаж", every: "FR", at: "09:00" },
    ],
    ["tr", "Her cuma saat 9:00 satışları özetle", { title: "Satışları özetle", every: "FR", at: "09:00" }],
    ["id", "Ringkas penjualan setiap hari Jumat jam 9 pagi", { title: "Ringkas penjualan", every: "FR", at: "09:00" }],
    ["ja", "毎週金曜日の9時に売上をまとめる", { title: "売上をまとめる", every: "FR", at: "09:00" }],
    ["ko", "매주 금요일 오전 9시에 매출 요약", { title: "매출 요약", every: "FR", at: "09:00" }],
    ["zh-Hans", "每周五上午9点汇总销售", { title: "汇总销售", every: "FR", at: "09:00" }],
  ];
  for (const [locale, line, said] of lines)
    test(`${locale}: ${line}`, () => expect(read("routine", locale, line)).toEqual(said));
});

describe("what it leaves alone", () => {
  const lines: [string, string][] = [
    ["pt-BR", "Revisar a segunda versão do texto"],
    ["pt-BR", "Corrigir o erro na quarta tela"],
    ["pt-BR", "Segunda via do boleto"],
    ["pt-BR", "Pagar R$ 15,50 na quinta da esquina"],
    ["pt-BR", "Trocar 2/3 das lâmpadas"],
    ["en", "Update the v2 API to 3.12"],
    ["en", "May 5 people try the beta"],
    ["es", "Estudiar por la mañana los 12 casos"],
    ["de", "Guten Morgen sagen"],
    ["nl", "Koffie in de morgen zetten"],
    ["ru", "Настройка среды разработки"],
    ["tr", "Pazar araştırması hazırla"],
    ["ja", "3日間のセミナー資料"],
    ["ko", "3일간 세미나 자료"],
  ];
  for (const [locale, line] of lines)
    test(`${locale}: ${line}`, () => expect(read("task", locale, line)).toEqual({ title: line }));

  const hours: [string, string][] = [
    ["pt-BR", "Falar das 9 etapas do projeto"],
    ["en", "Look at 9 reports"],
    ["it", "Scrivere alle 9 persone in lista"],
    ["zh-Hans", "提3点建议"],
    ["ja", "9時間の作業を記録"],
  ];
  for (const [locale, line] of hours)
    test(`${locale}: ${line}`, () => expect(read("event", locale, line)).toEqual({ title: line }));

  test("what was picked by hand on a chip is read no more: its words stay where they were written", () => {
    expect(read("event", "pt-BR", "Café sexta 15h", ["day"])).toEqual({ title: "Café sexta", at: "15:00" });
  });

  test("somebody else's whole name isn't who is known here", () => {
    expect(read("event", "pt-BR", "Café com Ana Paula")).toEqual({ title: "Café com Ana Paula" });
  });
});
