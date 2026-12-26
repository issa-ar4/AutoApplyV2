/** The rubric's parts and their weights. The relevance % is the weighted sum. */
export const RANK_WEIGHTS = {
  mustHave: 40,
  niceToHave: 15,
  seniority: 15,
  domain: 15,
  location: 15,
} as const;

export type RubricPart = keyof typeof RANK_WEIGHTS;
export const RUBRIC_PARTS = Object.keys(RANK_WEIGHTS) as RubricPart[];

/** Evidence lines longer than this are cut on the review card. */
export const MAX_EVIDENCE_CHARS = 200;
