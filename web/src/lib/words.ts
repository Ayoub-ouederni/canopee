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

/** `20260822` becomes `22 Aug 2026`. */
export function date(day: string | number): string {
  const text = String(day);
  return `${Number(text.slice(6))} ${MONTHS[Number(text.slice(4, 6)) - 1]} ${text.slice(0, 4)}`;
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

export function short(name: string): string {
  return `${name.slice(0, 4)}…${name.slice(-4)}`;
}

const DOLLAR = 10_000_000n;

export function toUnits(dollars: number): bigint {
  return BigInt(dollars) * DOLLAR;
}

export function toDollars(units: bigint): number {
  return Number(units / DOLLAR);
}

const EXPLORER = "https://stellar.expert/explorer/testnet";

export const explorer = {
  transaction: (hash: string) => `${EXPLORER}/tx/${hash}`,
  contract: (address: string) => `${EXPLORER}/contract/${address}`,
};

/** What a refusal of the contracts means, in plain words. */
const REFUSALS: Record<string, string> = {
  ImageModified: "The pieces of the picture do not match the fingerprint that Copernicus signed.",
  ReceiptModified: "This is not the text that Copernicus signed.",
  WrongImageTile: "These pieces show another place.",
  MissingPiece: "A piece of the picture that covers the parcel was left out.",
  ReceiptNeeded: "The contract does not know this picture yet and needs its receipt.",
  UnknownKey: "Copernicus signed this picture with a key that the contract does not know yet.",
  ParcelOnEdge: "This land is on the edge of two blocks of the picture. Move it by a few pixels.",
  NoDecision: "Clouds hide too much of the parcel. The contract does not guess.",
  OutsidePeriod: "This picture was not taken during the period of the agreement.",
  NotAForest: "Less than 90 % of this land was forest on all three reference pictures.",
  AlreadyUsed: "This picture was already brought.",
  AlreadyReported: "This picture shows no forest either. Only a picture of the forest can answer.",
  AlreadyAnswered: "A later picture already showed that the forest was still there.",
  NotAnAnswer: "To answer, a picture must be taken in the 30 days that follow the loss.",
  EndsOutOfSeason:
    "The period must end in the season of a reference: at most 30 days from its date. Otherwise nobody could show a loss at the end.",
  OutOfSeason:
    "Trees can be bare at this time of the year. A loss only counts in the season of the references: at most 30 days from the date of one of them.",
  TooLate: "The time to bring pictures is over.",
  TooEarly: "The time to answer is not over yet.",
  AlreadySettled: "This agreement is closed.",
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
