import type { CardSelectionMode } from "./PDF";

export interface BackCalibration {
  backOffsetXMM: number;
  backOffsetYMM: number;
  backOffsetAngleDeg: number;
}

const MM_TO_PT = 72 / 25.4;

export const getBackTransform = ({
  backOffsetXMM,
  backOffsetYMM,
  backOffsetAngleDeg,
}: BackCalibration) => {
  if (!backOffsetXMM && !backOffsetYMM && !backOffsetAngleDeg) return undefined;

  // Match SCM's offset_pdf: shift left and down, then rotate about the page centre.
  return `rotate(${backOffsetAngleDeg}deg) translateX(${
    -backOffsetXMM * MM_TO_PT
  }) translateY(${backOffsetYMM * MM_TO_PT})`;
};

export const getPageTransform = (
  props: BackCalibration & {
    cardSelectionMode: keyof typeof CardSelectionMode;
  },
  isBack: boolean
) =>
  isBack && props.cardSelectionMode === "frontsAndBacks"
    ? getBackTransform(props)
    : undefined;
