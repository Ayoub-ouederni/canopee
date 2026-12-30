/** The screen of the village, in the languages of those who read it. */

export type Language = "en" | "pt" | "fr";

const LOCALES: Record<Language, string> = { en: "en-GB", pt: "pt-BR", fr: "fr-FR" };

export const LANGUAGES: { id: Language; name: string }[] = [
  { id: "en", name: "English" },
  { id: "pt", name: "Português" },
  { id: "fr", name: "Français" },
];

export interface Texts {
  yourForest: string;
  hectares: string;
  /** What the big block says: a title, then a sentence. */
  over(kept: string): [string, string];
  alert(day: string, lost: string, first: string, last: string, left: string): [string, string];
  proved(kept: string, day: string): [string, string];
  soon(start: string, end: string): [string, string];
  running(first: string, last: string): [string, string];
  days(count: number): string;
  hours(count: number): string;
  minutes(count: number): string;
  received: string;
  expected: string;
  dollars: string;
  robot: string;
  look: string;
  /** Same button, after a loss. */
  answer: string;
  weight: string;
  searching: string;
  opening(day: string): string;
  cloudy(day: string): string;
  /** The last part is what the clouds hide, if they hide something. */
  shown(day: string, still: string, gone: string, hidden?: string): string;
  nothing(day: string): string;
  tooEarly(day: string): string;
  loss: string;
  send: string;
  sending: string;
  sent: string;
  proof: string;
  invented: string;
}

export const TEXTS: Record<Language, Texts> = {
  en: {
    yourForest: "Your forest",
    hectares: "hectares",
    over: (kept) => ["The agreement is over", `${kept} of your forest was still standing.`],
    alert: (day, lost, first, last, left) => [
      "A photo shows a loss",
      `On the photo of ${day}, ${lost} of your forest looks cut. If the trees are still there, an image taken between ${first} and ${last} proves it. You have ${left} left.`,
    ],
    proved: (kept, day) => [
      "Your forest was seen",
      `${kept} of it is proved. The money arrives after ${day} if no photo shows a loss.`,
    ],
    soon: (start, end) => ["All is ready", `The agreement runs from ${start} to ${end}.`],
    running: (first, last) => [
      "No loss known",
      `Your forest must be seen standing between ${first} and ${last}. Until then, just keep it.`,
    ],
    days: (count) => `${count} days`,
    hours: (count) => `${count} hours`,
    minutes: (count) => (count === 1 ? "1 minute" : `${count} minutes`),
    received: "Received",
    expected: "Still to come if the whole forest stands",
    dollars: "dollars",
    robot:
      "You have nothing to send. A robot looks at the new photos every day, and asks the radar when there are clouds.",
    look: "Look at my forest now",
    answer: "Look for a photo that answers",
    weight: "Uses about 10 MB for each photo.",
    searching: "Looking for recent photos…",
    opening: (day) => `Opening the photo of ${day}…`,
    cloudy: (day) => `${day}: clouds hide your forest.`,
    shown: (day, still, gone, hidden) =>
      `${day}: ${still} stands, ${gone} looks cut${hidden ? `, clouds hide ${hidden}` : ""}.`,
    nothing: (day) => `No clear photo since ${day}. That is normal in the rainy season.`,
    tooEarly: (day) =>
      `Good news, and nothing to send yet: only photos from ${day} prove that the forest was kept.`,
    loss: "This photo shows a loss. It may be haze or smoke: the next photos will tell. If trees fell, the money for these hectares goes back to the fund.",
    send: "Send this photo to the contract",
    sending: "Sending…",
    sent: "The contract has your photo.",
    proof: "Public proof",
    invented: "Play money, on a test network. This village is invented.",
  },
  pt: {
    yourForest: "Sua floresta",
    hectares: "hectares",
    over: (kept) => ["O acordo terminou", `${kept} da sua floresta ainda estava de pé.`],
    alert: (day, lost, first, last, left) => [
      "Uma foto mostra uma perda",
      `Na foto de ${day}, ${lost} da sua floresta parece cortada. Se as árvores ainda estão lá, uma imagem tirada entre ${first} e ${last} prova isso. Você ainda tem ${left}.`,
    ],
    proved: (kept, day) => [
      "Sua floresta foi vista",
      `${kept} está provado. O dinheiro chega depois de ${day}, se nenhuma foto mostrar uma perda.`,
    ],
    soon: (start, end) => ["Tudo está pronto", `O acordo vai de ${start} a ${end}.`],
    running: (first, last) => [
      "Nenhuma perda conhecida",
      `Sua floresta precisa ser vista de pé entre ${first} e ${last}. Até lá, é só cuidar dela.`,
    ],
    days: (count) => `${count} dias`,
    hours: (count) => `${count} horas`,
    minutes: (count) => (count === 1 ? "1 minuto" : `${count} minutos`),
    received: "Recebido",
    expected: "A receber se toda a floresta continuar de pé",
    dollars: "dólares",
    robot:
      "Você não precisa enviar nada. Um robô olha as novas fotos todos os dias e consulta o radar quando há nuvens.",
    look: "Ver minha floresta agora",
    answer: "Procurar uma foto que responda",
    weight: "Usa cerca de 10 MB por foto.",
    searching: "Procurando fotos recentes…",
    opening: (day) => `Abrindo a foto de ${day}…`,
    cloudy: (day) => `${day}: as nuvens escondem sua floresta.`,
    shown: (day, still, gone, hidden) =>
      `${day}: ${still} de pé, ${gone} parece cortado${hidden ? `, nuvens escondem ${hidden}` : ""}.`,
    nothing: (day) => `Nenhuma foto limpa desde ${day}. Isso é normal na estação das chuvas.`,
    tooEarly: (day) =>
      `Boa notícia, e ainda não há nada para enviar: só as fotos a partir de ${day} provam que a floresta foi mantida.`,
    loss: "Esta foto mostra uma perda. Pode ser névoa ou fumaça: as próximas fotos vão dizer. Se árvores caíram, o dinheiro desses hectares volta para o fundo.",
    send: "Enviar esta foto ao contrato",
    sending: "Enviando…",
    sent: "O contrato recebeu sua foto.",
    proof: "Prova pública",
    invented: "Dinheiro fictício, em uma rede de teste. Esta comunidade é inventada.",
  },
  fr: {
    yourForest: "Votre forêt",
    hectares: "hectares",
    over: (kept) => ["L’accord est terminé", `${kept} de votre forêt était encore debout.`],
    alert: (day, lost, first, last, left) => [
      "Une photo montre une perte",
      `Sur la photo du ${day}, ${lost} de votre forêt paraît coupée. Si les arbres sont toujours là, une image prise entre le ${first} et le ${last} le prouve. Il vous reste ${left}.`,
    ],
    proved: (kept, day) => [
      "Votre forêt a été vue",
      `${kept} est prouvé. L’argent arrive après le ${day} si aucune photo ne montre une perte.`,
    ],
    soon: (start, end) => ["Tout est prêt", `L’accord va du ${start} au ${end}.`],
    running: (first, last) => [
      "Aucune perte connue",
      `Votre forêt doit être vue debout entre le ${first} et le ${last}. D’ici là, il suffit de la garder.`,
    ],
    days: (count) => `${count} jours`,
    hours: (count) => `${count} heures`,
    minutes: (count) => (count === 1 ? "1 minute" : `${count} minutes`),
    received: "Reçu",
    expected: "À venir si toute la forêt reste debout",
    dollars: "dollars",
    robot:
      "Vous n’avez rien à envoyer. Un robot regarde les nouvelles photos chaque jour, et interroge le radar quand il y a des nuages.",
    look: "Regarder ma forêt maintenant",
    answer: "Chercher une photo qui répond",
    weight: "Utilise environ 10 Mo par photo.",
    searching: "Recherche de photos récentes…",
    opening: (day) => `Ouverture de la photo du ${day}…`,
    cloudy: (day) => `${day} : des nuages cachent votre forêt.`,
    shown: (day, still, gone, hidden) =>
      `${day} : ${still} debout, ${gone} paraît coupé${hidden ? `, des nuages cachent ${hidden}` : ""}.`,
    nothing: (day) => `Aucune photo claire depuis le ${day}. C’est normal en saison des pluies.`,
    tooEarly: (day) =>
      `Bonne nouvelle, et rien à envoyer pour l’instant : seules les photos à partir du ${day} prouvent que la forêt a été gardée.`,
    loss: "Cette photo montre une perte. C’est peut-être de la brume ou de la fumée : les prochaines photos le diront. Si des arbres sont tombés, l’argent de ces hectares revient au fonds.",
    send: "Envoyer cette photo au contrat",
    sending: "Envoi…",
    sent: "Le contrat a reçu votre photo.",
    proof: "Preuve publique",
    invented: "Argent fictif, sur un réseau de test. Ce village est inventé.",
  },
};

/** Dates, sums and shares, written as people do in a language. */
export function writer(language: Language) {
  const locale = LOCALES[language];
  const dates = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return {
    /** `20260822` in words. */
    day: (day: string) =>
      dates.format(Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8))),
    number: (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 0 }),
    /** A share of a whole. A part that is not nothing is never written as 0 %. */
    share: (part: number, total: number) => {
      const percent = total ? (100 * part) / total : 0;
      const rounded = part > 0 && percent < 1 ? 1 : Math.round(percent);
      return language === "fr" ? `${rounded} %` : `${rounded}%`;
    },
  };
}

/** The language of the phone, if this page speaks it. */
export function preferred(): Language {
  const spoken = navigator.languages.map((name) => name.slice(0, 2));
  return (spoken.find((name) => name in LOCALES) as Language | undefined) ?? "en";
}
