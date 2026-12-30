/** Dates, amounts, and what each refusal means. */

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "June",
  "July",
  "Aug",
  "Sept",
  "Oct",
  "Nov",
  "Dec",
];

/** `20260822` becomes `22 Aug 2026`, which never breaks at the end of a line. */
export function date(day: string | number): string {
  const text = String(day);
  return `${Number(text.slice(6))}\u00a0${MONTHS[Number(text.slice(4, 6)) - 1]}\u00a0${text.slice(0, 4)}`;
}

/** Days from one date to another, such as 20260716 to 20260731. */
export function daysBetween(first: string | number, last: string | number): number {
  const time = (day: string | number) => {
    const text = String(day);
    return Date.UTC(+text.slice(0, 4), +text.slice(4, 6) - 1, +text.slice(6, 8));
  };
  return (time(last) - time(first)) / 86_400_000;
}

/** `10.6235° S, 64.8383° W` */
export function coordinates({ latitude, longitude }: { latitude: number; longitude: number }) {
  const side = (value: number, [plus, minus]: string) =>
    `${Math.abs(value).toFixed(4)}° ${value < 0 ? minus : plus}`;
  return `${side(latitude, "NS")}, ${side(longitude, "EW")}`;
}

export function percent(part: number, total: number): number {
  return total ? Math.round((100 * part) / total) : 0;
}

/** A share that is not nothing is never written as 0 %. */
export function share(part: number, total: number): number {
  return part > 0 ? Math.max(1, percent(part, total)) : 0;
}

/** Percentages of some parts, which always add up to 100. A part that is not nothing gets 1 at least. */
export function shares(parts: number[]): number[] {
  const total = parts.reduce((sum, part) => sum + part, 0);
  const percents = parts.map((part) => share(part, total));
  const largest = percents.indexOf(Math.max(...percents));
  const others = percents.reduce((sum, value, i) => (i === largest ? sum : sum + value), 0);
  if (total) percents[largest] = 100 - others;
  return percents;
}

export function short(name: string): string {
  return `${name.slice(0, 4)}…${name.slice(-4)}`;
}

const DOLLAR = 10_000_000n;

export function toUnits(dollars: number): bigint {
  return BigInt(dollars) * DOLLAR;
}

export function toDollars(units: bigint): number {
  return Number(units) / Number(DOLLAR);
}

/** `1,000` or `37.65`: cents only if there are some. */
export function dollars(sum: number): string {
  const digits = Math.abs(sum - Math.round(sum)) < 0.005 ? 0 : 2;
  const options = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  return sum.toLocaleString("en", options);
}

/** Hectares of a number of 60 m pixels. */
export function hectares(pixels: number): number {
  return Math.round(pixels * 0.36);
}

/** The day of a Unix time, as `yyyymmdd`. */
export function dayOf(time: number): string {
  return new Date(1_000 * time).toISOString().slice(0, 10).replaceAll("-", "");
}

export function today(): string {
  return dayOf(Date.now() / 1_000);
}

const EXPLORER = "https://stellar.expert/explorer/testnet";

export const explorer = {
  transaction: (hash: string) => `${EXPLORER}/tx/${hash}`,
  contract: (address: string) => `${EXPLORER}/contract/${address}`,
};

/** What a refusal of the contracts means, in plain words. */
const REFUSALS: Record<string, string> = {
  ImageModified: "The pieces of the image do not match the fingerprint that Copernicus signed.",
  ReceiptModified: "This is not the text that Copernicus signed.",
  WrongImageTile: "These pieces show another place.",
  MissingPiece: "A piece of the image that covers the parcel was left out.",
  ReceiptNeeded: "The contract does not know this image yet and needs its receipt.",
  UnknownKey: "Copernicus signed this image with a key that the contract does not know yet.",
  ParcelOnEdge: "This land is on the edge of two blocks of the photo. Move it by a few pixels.",
  LevelMissing: "Nobody showed these radar images of this land to the contract in the last weeks.",
  PictureNotRead: "Nobody showed this photo of this land to the contract in the last weeks.",
  NothingToSee: "Clouds hide the land. The contract does not guess.",
  OutsidePeriod: "This image was not taken during the period of the agreement.",
  NotAForest: "Less than 90 % of this land was forest on all three reference photos.",
  ReferencesTooOld:
    "The latest reference photo is too old: it does not show that the forest is still there.",
  NotAnAnswer: "This photo answers no known loss.",
  EndsOutOfSeason:
    "The period must end in the season of a reference: at most 30 days from its date. Otherwise nobody could show a loss at the end.",
  OutOfSeason:
    "Trees can be bare at this time of the year. A loss only counts in the season of the references: at most 30 days from the date of one of them.",
  TooLateForLosses: "The time to show a loss is over. Only photos of the forest can still count.",
  TooLate: "The time to bring images is over.",
  TooEarly: "The time to answer is not over yet.",
  AlreadySettled: "The money of this parcel has already moved.",
  NoRadar: "The fund and the village did not choose the radar for this agreement.",
  ChangedOnRadar:
    "This land changed on the radar, so the radar does not vouch for it. It does not accuse anyone either.",
};

/** The name given to everything that is not an answer of a contract. */
export const NO_ANSWER = "No answer";

/** The name of a refusal and its meaning, or the message of any other error. */
export function explain(error: unknown): { name: string; text: string } {
  const { reason, message } = error as { reason?: string; message?: string };
  if (reason) return { name: reason, text: REFUSALS[reason] ?? "The contract refused." };
  // Browsers throw a TypeError when a request does not reach its server.
  if (error instanceof TypeError)
    return { name: NO_ANSWER, text: "A server does not answer. Try again in a minute." };
  return { name: NO_ANSWER, text: `${message ?? error}.`.replace(/([.!?])\.$/, "$1") };
}

/** Classes of the map that Copernicus delivers with each picture. */
export const CLASSES = [
  "no data",
  "saturated",
  "dark",
  "cloud shadow",
  "vegetation",
  "bare soil",
  "water",
  "unclassified",
  "cloud",
  "cloud",
  "thin cloud",
  "snow",
];

const VEGETATION = 4;

export function vegetation(classes: number[]): number {
  return percent(classes.filter((value) => value === VEGETATION).length, classes.length);
}
