export type PrizeCategory = "plate" | "bowl" | "opener";

export interface PrizeStock {
  category: PrizeCategory;
  label: string;
  remaining: number | null;
}

export interface DrawResult {
  prizeName: string;
  prizeCategory: PrizeCategory | null;
  drawnAt: string | null;
}

export interface Member {
  displayName: string;
}

export interface AuthenticatedMember {
  sessionToken: string | null;
  member: Member;
  existingResult: DrawResult | null;
}
