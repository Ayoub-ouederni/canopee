/**
 * What a fund asks first, answered without any word of the trade: where is the money, what keeps it
 * there, and until when.
 */
import { ANSWER_DAYS } from "../../../sdk/rule.js";
import { daysAfter } from "../../../sdk/copernicus.js";
import { forestOf } from "./following";
import type { Agreement, Shares } from "./game";
import { alarmOf, proofDays } from "./scout";
import { date, dayOf, dollars, percent, today } from "./words";
import type { Person } from "./world";

export interface Fact {
  question: string;
  answer: string;
  more: string;
}

/** Anyone can earn the bounty, the village and the fund too. */
export function withReward(shares: Shares, informer?: Person): Shares {
  if (informer !== "village" && informer !== "fund") return shares;
  return { ...shares, [informer]: shares[informer] + shares.reporters, reporters: 0 };
}

/** @param isWatched whether the robot looks at this agreement every day */
export function factsOf(agreement: Agreement, isWatched: boolean): Fact[] {
  const { status, plots } = agreement;
  if (status === "over") return [closedMoney(agreement), closedForest(agreement)];
  const settlesAt = Math.max(
    ...plots.filter(({ settled }) => !settled).map((plot) => plot.settlesAt),
  );
  const isDue = settlesAt * 1_000 < Date.now();
  return [
    lockedMoney(agreement),
    waiting(agreement, isWatched, isDue),
    until(agreement, settlesAt),
  ];
}

function lockedMoney({ now, amount, advance, bounty }: Agreement): Fact {
  const isWhole = now.locked === amount - advance + bounty;
  const parts = `${dollars(amount - advance)} are for the village if its whole forest stands, and ${dollars(bounty)} reward whoever proves a loss. `;
  return {
    question: "Where is the money?",
    answer: `${dollars(now.locked)} dollars are locked`,
    more: `Nobody can take them, not even you. A contract holds them: a small program that nobody can change. ${isWhole ? parts : ""}Another ${dollars(now.village)} already went to the village.`,
  };
}

function waiting(agreement: Agreement, isWatched: boolean, isDue: boolean): Fact {
  const question = "What is it waiting for?";
  const { outcome, period, hasRadar } = agreement;
  const total = forestOf(agreement);
  const [first, last] = proofDays(agreement).map(date);
  const start = String(period[0]);
  if (isDue) {
    const more = isWatched
      ? "The robot sends it at its next visit, within a day."
      : "Anyone can ask the contract to send it.";
    return { question, answer: "Nothing: the money can move now", more };
  }
  const alarm = alarmOf(agreement);
  if (alarm) {
    const [from, to] = [daysAfter(alarm, 1), daysAfter(alarm, ANSWER_DAYS)].map(date);
    return {
      question,
      answer: "An answer from the village",
      more: `On the photo of ${date(alarm)}, trees look gone on ${percent(outcome.lost, total)} % of the forest. If they still stand, an image taken between ${from} and ${to} proves it.`,
    };
  }
  if (outcome.unseen === 0) {
    return {
      question,
      answer: "Only for the date",
      more: "The whole forest was seen standing at the end. Until that date, someone can still show a loss.",
    };
  }
  const robot = isWatched
    ? ` You have nothing to do: a robot looks at the new photos every day${hasRadar ? ", and asks the radar when there are clouds" : ""}.`
    : "";
  const when = `between ${first} and ${last}`;
  if (outcome.kept > 0) {
    return {
      question,
      answer: "A clear image of the rest of the forest",
      more: `${percent(outcome.kept, total)} % was already seen standing. The rest must be seen on an image taken ${when}.${robot}`,
    };
  }
  const known = today() < start ? `The agreement starts on ${date(start)}.` : "No loss is known.";
  return {
    question,
    answer: "An image that shows the forest standing",
    more: `Only the end counts: the image must be taken ${when}. ${known}${robot}`,
  };
}

function until(agreement: Agreement, settlesAt: number): Fact {
  const question = "Until when?";
  const { outcome, plots, informer } = agreement;
  const then = withReward(agreement.then, informer);
  const answer = moment(settlesAt);
  if (outcome.lost > 0) {
    const more = `Without an answer, the village will have ${dollars(then.village)} dollars in all, and ${dollars(then.fund)} come back to you.`;
    return { question, answer, more };
  }
  if (outcome.unseen === 0) {
    return {
      question,
      answer,
      more: `Then the village gets the rest: ${dollars(then.village)} in all.`,
    };
  }
  const soonest = moment(Math.max(...plots.map(({ lossesUntil }) => lossesUntil)));
  return {
    question,
    answer: `${answer} at the latest`,
    more: `The village is paid for each hectare that was seen standing, and the money for the others comes back to you. If the whole forest is seen, the village is paid sooner: ${soonest}.`,
  };
}

function closedMoney({ now, informer }: Agreement): Fact {
  const { village, fund, reporters } = withReward(now, informer);
  const reward =
    reporters > 0 ? `, and ${dollars(reporters)} rewarded the neighbour who proved the loss` : "";
  return {
    question: "Where is the money?",
    answer: `${dollars(village)} dollars went to the village`,
    more: `${dollars(fund)} came back to you${reward}. Nothing is locked any more.`,
  };
}

function closedForest(agreement: Agreement): Fact {
  const { outcome, now, advance } = agreement;
  const kept = percent(outcome.kept, forestOf(agreement));
  const more =
    now.village > advance
      ? `The village was paid for the ${kept} % of its forest that was seen standing at the end.`
      : `Only ${kept} % of the forest was seen standing at the end. The village keeps the ${dollars(advance)} that it got in advance, and nothing more.`;
  return { question: "What is it waiting for?", answer: "Nothing: this agreement is closed", more };
}

/** A date, or the time that is left if it is short. */
function moment(time: number): string {
  const minutes = Math.ceil((time - Date.now() / 1_000) / 60);
  if (minutes <= 0) return "Now";
  if (minutes < 90) return `In ${minutes} minute${minutes > 1 ? "s" : ""}`;
  if (minutes < 48 * 60) return `In ${Math.round(minutes / 60)} hours`;
  return date(dayOf(time));
}
