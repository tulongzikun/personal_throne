/** P8 终局：结算评级、三种结局、继承预览与第一封家书。 */

export type EndingKind = 'dynasty' | 'curtain' | 'finale';

export const ENDING_KINDS: readonly { kind: EndingKind; label: string; note: string }[] = [
  { kind: 'dynasty', label: '王朝延续', note: '家业交给下一位，你退到帘后看它长。' },
  { kind: 'curtain', label: '就此落幕', note: '这一生到此为止，世界继续转。' },
  { kind: 'finale', label: '王朝终结', note: '血脉断绝，家族史在此收尾。' },
];

export type Grade = 'S' | 'A' | 'B' | 'C' | 'D';

export interface RatingPart {
  readonly key: 'wealth' | 'ambition' | 'renown' | 'legacy';
  readonly label: string;
  readonly weight: number;
  /** 0–1。 */
  readonly score: number;
  readonly detail: string;
}

export interface RunRating {
  /** 0–1 的加权总分。 */
  readonly total: number;
  readonly grade: Grade;
  readonly parts: readonly RatingPart[];
}

export interface EndgameReport {
  readonly playerName: string;
  readonly day: number;
  readonly rating: RunRating;
  /** 一句话总括：他这一生做了什么。 */
  readonly headline: string;
  /** 五件可以被复述的事。 */
  readonly deeds: readonly string[];
  /** 可按「以 X 继续」的继承人；空表示只能落幕。 */
  readonly heirs: readonly string[];
  /** 继承条款预览：每行「项目：给多少」。 */
  readonly inheritance: readonly string[];
  /** 继承之后（或落幕时）的第一封家书。 */
  readonly letter: string;
  readonly endings: readonly { kind: EndingKind; label: string; note: string }[];
  readonly heirLegitimacy: number;
  readonly collateral: boolean;
}

/** 评级分段：S ≥0.85、A ≥0.70、B ≥0.55、C ≥0.40，其余 D。 */
export function gradeOf(total: number): Grade {
  if (total >= 0.85) return 'S';
  if (total >= 0.7) return 'A';
  if (total >= 0.55) return 'B';
  if (total >= 0.4) return 'C';
  return 'D';
}
