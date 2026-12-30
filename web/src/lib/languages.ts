/** The screen of the village, in the languages of those who read it. */

export type Language = "en" | "pt" | "fr";

const LOCALES: Record<Language, string> = { en: "en-GB", pt: "pt-BR", fr: "fr-FR" };

export const LANGUAGES: { id: Language; name: string }[] = [
  { id: "en", name: "English" },
  { id: "pt", name: "Português" },
  { id: "fr", name: "Français" },
];

export interface Texts {
  /** Names of the screens, in the header. */
  back: string;
  fund: string;
  village: string;
  yourForest: string;
  hectares: string;
  photo(day: string): string;
  /** Colours of a photo that this page opened itself. */
  colours: string;
  /** The big block: a title, then a sentence. */
  standing: string;
  image(day: string): string;
  proved(kept: string): string;
  /** The village just opened a photo, and it shows a loss that the contract does not know. */
  maybe: string;
  alert: string;
  alarm(day: string, lost: string): string;
  over: string;
  kept(kept: string): string;
  /** Then two lines: what to do, and until when. */
  what: string;
  when: string;
  before: string;
  nothingToDo: string;
  nothingRobot: string;
  show: string;
  prove(first: string, last: string): string;
  /** The photo that the village just opened answers the loss. */
  found: string;
  /** Photos taken weeks apart show the loss: a single other one cannot cancel it. */
  tooLate: string;
  /** The photo proves a part of the forest that the contract did not see at the end. */
  useful: string;
  /** Title of what is still asked after a loss: the rest of the forest. */
  rest: string;
  reading: string;
  /** When something fails. Without it, the page says what, in English. */
  problem?: string;
  left(day: string, left: string): string;
  running(first: string, last: string): string;
  soon(start: string, first: string, last: string): string;
  paid(day: string): string;
  due: string;
  days(count: number): string;
  hours(count: number): string;
  minutes(count: number): string;
  received: string;
  expected: string;
  coming: string;
  dollars: string;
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
  smallLoss: string;
  noAnswer: string;
  send: string;
  sending: string;
  sent: string;
  proof: string;
  invented: string;
  credit: string;
}

export const TEXTS: Record<Language, Texts> = {
  en: {
    back: "Back",
    fund: "The fund",
    village: "The village",
    yourForest: "Your forest",
    hectares: "hectares",
    photo: (day) => `Photo of ${day}`,
    colours: "Green: trees and plants. Orange: bare land. White: clouds. Black: shadow or water",
    standing: "Your forest is standing",
    image: (day) => `Seen from space on ${day}.`,
    proved: (kept) => `${kept} of it is proved for the money.`,
    maybe: "Trees may be missing",
    alert: "Trees seem to be missing",
    alarm: (day, lost) => `On the photo of ${day}, ${lost} of your forest looks cut.`,
    over: "The agreement is over",
    kept: (kept) => `${kept} of your forest was seen standing at the end.`,
    what: "What to do",
    when: "When",
    before: "Before",
    nothingToDo: "Nothing. Just keep your forest.",
    nothingRobot: "Nothing. Just keep your forest: a robot looks at the photos for you.",
    show: "Press the button to show a photo of your forest.",
    prove: (first, last) =>
      `Are the trees still there? Press the button. It looks for a photo that proves it, taken between ${first} and ${last}.`,
    found: "This photo shows trees where they seemed to be missing. Send it.",
    tooLate:
      "Several photos show it, weeks apart. One more photo is not enough to prove the contrary. Talk to the fund.",
    useful: "This photo shows a part of your forest that still had to be seen. Send it.",
    rest: "For the rest of your forest",
    reading: "Reading the agreement on the network…",
    left: (day, left) => `${day}. You have ${left} left.`,
    running: (first, last) => `The photos taken between ${first} and ${last} decide the money.`,
    soon: (start, first, last) =>
      `The agreement starts on ${start}. The photos taken between ${first} and ${last} decide the money.`,
    paid: (day) => `The money can come from ${day}.`,
    due: "The money can come now.",
    days: (count) => `${count} days`,
    hours: (count) => `${count} hours`,
    minutes: (count) => (count === 1 ? "1 minute" : `${count} minutes`),
    received: "Received",
    expected: "Still to come if the whole forest stands",
    coming: "Still to come",
    dollars: "dollars",
    look: "Look at my forest now",
    answer: "Look for a photo that proves it",
    weight: "Uses about 10 MB for each photo.",
    searching: "Looking for recent photos…",
    opening: (day) => `Opening the photo of ${day}…`,
    cloudy: (day) => `${day}: clouds hide your forest.`,
    shown: (day, still, gone, hidden) =>
      `${day}: ${still} stands, ${gone} looks cut${hidden ? `, clouds hide ${hidden}` : ""}.`,
    nothing: (day) =>
      `No clear photo since ${day}. That is normal in the rainy season. Look again in a few days.`,
    tooEarly: (day) =>
      `Good news, and nothing to send yet: only photos from ${day} count for the money.`,
    loss: "Go and look. If the trees are there, it was haze or smoke, and you have nothing to do. If they fell, the money for these hectares goes back to the fund.",
    smallLoss: "A small part looks different. It is often haze. You have nothing to do.",
    noAnswer: "This photo does not show the missing trees. Look again in a few days.",
    send: "Send this photo",
    sending: "Sending…",
    sent: "Your photo has arrived.",
    proof: "Public proof",
    invented: "Play money, on a test network. This village is invented.",
    credit: "Contains modified Copernicus Sentinel data 2019–2026.",
  },
  pt: {
    back: "Voltar",
    fund: "O fundo",
    village: "A comunidade",
    yourForest: "Sua floresta",
    hectares: "hectares",
    photo: (day) => `Foto de ${day}`,
    colours: "Verde: árvores e plantas. Laranja: terra nua. Branco: nuvens. Preto: sombra ou água",
    standing: "Sua floresta está de pé",
    image: (day) => `Vista do espaço em ${day}.`,
    proved: (kept) => `${kept} já está provado para o dinheiro.`,
    maybe: "Talvez faltem árvores",
    alert: "Parece que faltam árvores",
    alarm: (day, lost) => `Na foto de ${day}, ${lost} da sua floresta parece cortada.`,
    over: "O acordo terminou",
    kept: (kept) => `${kept} da sua floresta foi vista de pé no final.`,
    what: "O que fazer",
    when: "Quando",
    before: "Antes de",
    nothingToDo: "Nada. É só cuidar da sua floresta.",
    nothingRobot: "Nada. É só cuidar da sua floresta: um robô olha as fotos por você.",
    show: "Aperte o botão para mostrar uma foto da sua floresta.",
    prove: (first, last) =>
      `As árvores ainda estão lá? Aperte o botão. Ele procura uma foto que prove isso, tirada entre ${first} e ${last}.`,
    found: "Esta foto mostra árvores onde pareciam faltar. Envie-a.",
    tooLate:
      "Várias fotos mostram isso, com semanas de intervalo. Mais uma foto não basta para provar o contrário. Fale com o fundo.",
    useful: "Esta foto mostra uma parte da sua floresta que ainda faltava ver. Envie-a.",
    rest: "Para o resto da sua floresta",
    reading: "Lendo o acordo na rede…",
    problem: "Isso não funcionou. Tente de novo em um minuto. Se continuar, fale com o fundo.",
    left: (day, left) => `${day}. Você ainda tem ${left}.`,
    running: (first, last) => `As fotos tiradas entre ${first} e ${last} decidem o dinheiro.`,
    soon: (start, first, last) =>
      `O acordo começa em ${start}. As fotos tiradas entre ${first} e ${last} decidem o dinheiro.`,
    paid: (day) => `O dinheiro pode chegar a partir de ${day}.`,
    due: "O dinheiro já pode chegar.",
    days: (count) => `${count} dias`,
    hours: (count) => `${count} horas`,
    minutes: (count) => (count === 1 ? "1 minuto" : `${count} minutos`),
    received: "Recebido",
    expected: "A receber se toda a floresta continuar de pé",
    coming: "Ainda a receber",
    dollars: "dólares",
    look: "Ver minha floresta agora",
    answer: "Procurar uma foto que prove isso",
    weight: "Usa cerca de 10 MB por foto.",
    searching: "Procurando fotos recentes…",
    opening: (day) => `Abrindo a foto de ${day}…`,
    cloudy: (day) => `${day}: as nuvens escondem sua floresta.`,
    shown: (day, still, gone, hidden) =>
      `${day}: ${still} de pé, ${gone} parece cortado${hidden ? `, nuvens escondem ${hidden}` : ""}.`,
    nothing: (day) =>
      `Nenhuma foto limpa desde ${day}. Isso é normal na estação das chuvas. Procure de novo em alguns dias.`,
    tooEarly: (day) =>
      `Boa notícia, e ainda não há nada para enviar: só as fotos a partir de ${day} contam para o dinheiro.`,
    loss: "Vá olhar. Se as árvores estão lá, era névoa ou fumaça, e não há nada a fazer. Se caíram, o dinheiro desses hectares volta para o fundo.",
    smallLoss: "Uma pequena parte parece diferente. Muitas vezes é névoa. Não há nada a fazer.",
    noAnswer: "Esta foto não mostra as árvores que faltam. Procure de novo em alguns dias.",
    send: "Enviar esta foto",
    sending: "Enviando…",
    sent: "Sua foto chegou.",
    proof: "Prova pública",
    invented: "Dinheiro fictício, em uma rede de teste. Esta comunidade é inventada.",
    credit: "Contém dados Copernicus Sentinel modificados 2019–2026.",
  },
  fr: {
    back: "Retour",
    fund: "Le fonds",
    village: "Le village",
    yourForest: "Votre forêt",
    hectares: "hectares",
    photo: (day) => `Photo du ${day}`,
    colours: "Vert : arbres et plantes. Orange : terre nue. Blanc : nuages. Noir : ombre ou eau",
    standing: "Votre forêt est debout",
    image: (day) => `Vue depuis l’espace le ${day}.`,
    proved: (kept) => `${kept} est déjà prouvé pour l’argent.`,
    maybe: "Il manque peut-être des arbres",
    alert: "Des arbres semblent manquer",
    alarm: (day, lost) => `Sur la photo du ${day}, ${lost} de votre forêt paraît coupée.`,
    over: "L’accord est terminé",
    kept: (kept) => `${kept} de votre forêt a été vue debout à la fin.`,
    what: "Que faire",
    when: "Quand",
    before: "Avant le",
    nothingToDo: "Rien. Gardez simplement votre forêt.",
    nothingRobot: "Rien. Gardez simplement votre forêt : un robot regarde les photos pour vous.",
    show: "Appuyez sur le bouton pour montrer une photo de votre forêt.",
    prove: (first, last) =>
      `Les arbres sont toujours là ? Appuyez sur le bouton. Il cherche une photo qui le prouve, prise entre le ${first} et le ${last}.`,
    found: "Cette photo montre des arbres là où ils semblaient manquer. Envoyez-la.",
    tooLate:
      "Plusieurs photos le montrent, à des semaines d’écart. Une photo de plus ne suffit pas à prouver le contraire. Parlez-en au fonds.",
    useful: "Cette photo montre une partie de votre forêt qu’il restait à voir. Envoyez-la.",
    rest: "Pour le reste de votre forêt",
    reading: "Lecture de l’accord sur le réseau…",
    problem:
      "Cela n’a pas marché. Réessayez dans une minute. Si cela continue, parlez-en au fonds.",
    left: (day, left) => `${day}. Il vous reste ${left}.`,
    running: (first, last) =>
      `Ce sont les photos prises entre le ${first} et le ${last} qui décident de l’argent.`,
    soon: (start, first, last) =>
      `L’accord commence le ${start}. Ce sont les photos prises entre le ${first} et le ${last} qui décident de l’argent.`,
    paid: (day) => `L’argent peut arriver à partir du ${day}.`,
    due: "L’argent peut arriver maintenant.",
    days: (count) => `${count} jours`,
    hours: (count) => `${count} heures`,
    minutes: (count) => (count === 1 ? "1 minute" : `${count} minutes`),
    received: "Reçu",
    expected: "À venir si toute la forêt reste debout",
    coming: "Encore à venir",
    dollars: "dollars",
    look: "Regarder ma forêt maintenant",
    answer: "Chercher une photo qui le prouve",
    weight: "Utilise environ 10 Mo par photo.",
    searching: "Recherche de photos récentes…",
    opening: (day) => `Ouverture de la photo du ${day}…`,
    cloudy: (day) => `${day} : des nuages cachent votre forêt.`,
    shown: (day, still, gone, hidden) =>
      `${day} : ${still} debout, ${gone} paraît coupé${hidden ? `, des nuages cachent ${hidden}` : ""}.`,
    nothing: (day) =>
      `Aucune photo claire depuis le ${day}. C’est normal en saison des pluies. Regardez encore dans quelques jours.`,
    tooEarly: (day) =>
      `Bonne nouvelle, et rien à envoyer pour l’instant : seules les photos à partir du ${day} comptent pour l’argent.`,
    loss: "Allez voir. Si les arbres sont là, c’était de la brume ou de la fumée, et vous n’avez rien à faire. S’ils sont tombés, l’argent de ces hectares revient au fonds.",
    smallLoss:
      "Une petite partie paraît différente. C’est souvent de la brume. Vous n’avez rien à faire.",
    noAnswer:
      "Cette photo ne montre pas les arbres qui manquent. Regardez encore dans quelques jours.",
    send: "Envoyer cette photo",
    sending: "Envoi…",
    sent: "Votre photo est arrivée.",
    proof: "Preuve publique",
    invented: "Argent fictif, sur un réseau de test. Ce village est inventé.",
    credit: "Contient des données Copernicus Sentinel modifiées 2019–2026.",
  },
};

export type Writer = ReturnType<typeof writer>;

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
      dates
        .format(Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8)))
        .replaceAll(" ", "\u00a0"),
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
