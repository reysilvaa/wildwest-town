/**
 * Lightweight Frontier Bounty & Reputation gameplay loop.
 */
export interface BountyState {
  bounty: number;
  reputation: number;
  rank: string;
}

function computeRank(rep: number): string {
  if (rep >= 500) return "Frontier Legend";
  if (rep >= 250) return "Town Marshal";
  if (rep >= 100) return "Bounty Hunter";
  if (rep >= 30) return "Gunslinger";
  return "Drifter";
}

export function createBountySystem(onChange?: (state: BountyState, toast?: string) => void) {
  let bounty = 0;
  let reputation = 0;

  const getState = (): BountyState => ({
    bounty,
    reputation,
    rank: computeRank(reputation),
  });

  const emit = (toast?: string) => onChange?.(getState(), toast);

  return {
    getState,
    recordShotHit(): void {
      bounty += 25;
      reputation += 15;
      emit("+$25 Bounty · +15 Rep");
    },
    recordArrival(vehicle: "stagecoach" | "train"): void {
      reputation += 5;
      emit(vehicle === "train" ? "Steam Train Arrived · +5 Rep" : "Stagecoach Arrived · +5 Rep");
    },
  };
}
