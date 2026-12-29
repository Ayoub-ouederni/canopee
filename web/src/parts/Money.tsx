import type { Ref } from "react";
import type { Person, Status } from "../lib/game";

interface Props {
  status?: Status;
  amount?: number;
  advance?: number;
  bounty?: number;
  /** Who proved the loss. */
  informer?: Person;
  ref?: Ref<HTMLDListElement>;
}

const NAMES = {
  fund: "Fund",
  contract: "Locked in the contract",
  village: "Village",
  neighbour: "Neighbour",
};

/** Where every dollar of an agreement is. Without a status, the agreement does not exist yet. */
export function Money(props: Props) {
  const { status, amount = 1_000, advance = 200, bounty = 50, informer = "neighbour" } = props;
  const total = amount + bounty;
  const rest = amount - advance;
  const shares = (): Partial<Record<keyof typeof NAMES, number>> => {
    const lost = { fund: rest, village: advance, neighbour: 0 };
    switch (status) {
      case undefined:
        return { fund: total };
      case "Paid":
        return { fund: bounty, village: amount };
      case "Lost":
        return { ...lost, [informer]: lost[informer] + bounty };
      case "Refunded":
        return { fund: rest + bounty, village: advance };
      default:
        return { contract: rest + bounty, village: advance };
    }
  };
  const owned = shares();
  return (
    <dl ref={props.ref} className={`money ${status === "Alert" ? "frozen" : ""}`}>
      {Object.entries(NAMES).map(([who, name]) => {
        const dollars = owned[who as keyof typeof NAMES] ?? 0;
        return (
          <div
            key={who}
            className={`${who} ${dollars ? "" : "empty"}`}
            style={{ flexGrow: dollars }}
          >
            <dt>{who === "contract" && status === "Alert" ? "Frozen in the contract" : name}</dt>
            <dd>{dollars.toLocaleString("en")}</dd>
          </div>
        );
      })}
    </dl>
  );
}
