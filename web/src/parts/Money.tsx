import type { Ref } from "react";
import type { Agreement, Shares } from "../lib/game";
import { dollars } from "../lib/words";
import type { Person } from "../lib/world";

interface Props {
  /** Without an agreement, the money is still with the fund. */
  agreement?: Agreement;
  ref?: Ref<HTMLDListElement>;
}

const NAMES: Record<keyof Shares, string> = {
  fund: "Fund",
  locked: "Locked in the contract",
  village: "Village",
  reporters: "Neighbour",
};

/** Where every dollar of an agreement is. */
export function Money({ agreement, ref }: Props) {
  const owned = agreement
    ? withReward(agreement.now, agreement.informer)
    : { fund: 1_050, locked: 0, village: 0, reporters: 0 };
  const isAlert = agreement?.status === "alert";
  return (
    <dl ref={ref} className={isAlert ? "money alert" : "money"}>
      {Object.entries(NAMES).map(([who, name]) => {
        const sum = owned[who as keyof Shares];
        return (
          <div key={who} className={`${who} ${sum ? "" : "empty"}`} style={{ flexGrow: sum }}>
            <dt>{name}</dt>
            <dd>{dollars(sum)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Anyone can earn the bounty, the village and the fund too. */
export function withReward(shares: Shares, informer?: Person): Shares {
  if (informer !== "village" && informer !== "fund") return shares;
  return { ...shares, [informer]: shares[informer] + shares.reporters, reporters: 0 };
}
