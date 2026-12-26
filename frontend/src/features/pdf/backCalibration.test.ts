import { getPageTransform } from "./backCalibration";

const calibration = {
  backOffsetXMM: 25.4,
  backOffsetYMM: -12.7,
  backOffsetAngleDeg: 0.5,
};

test("Fronts + Backs calibrates only the back pages", () => {
  const props = {
    ...calibration,
    cardSelectionMode: "frontsAndBacks",
  } as const;
  expect(getPageTransform(props, false)).toBeUndefined();
  expect(getPageTransform(props, true)).toBe(
    "rotate(0.5deg) translateX(-72) translateY(-36)"
  );
});

test.each(["frontsOnly", "backsOnly", "frontsAndDistinctBacks"] as const)(
  "%s ignores saved calibration",
  (cardSelectionMode) => {
    const props = { ...calibration, cardSelectionMode };
    expect(getPageTransform(props, false)).toBeUndefined();
    expect(getPageTransform(props, true)).toBeUndefined();
  }
);

test("zero offsets leave back pages unchanged", () => {
  expect(
    getPageTransform(
      {
        cardSelectionMode: "frontsAndBacks",
        backOffsetXMM: 0,
        backOffsetYMM: 0,
        backOffsetAngleDeg: 0,
      },
      true
    )
  ).toBeUndefined();
});
