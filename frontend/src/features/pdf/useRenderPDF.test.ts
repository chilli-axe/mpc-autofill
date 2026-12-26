import { renderHook, waitFor } from "@testing-library/react";

import { PDFProps } from "@/features/pdf/PDF";
import { pdfRenderService } from "@/features/pdf/pdfRenderService";
import { useRenderPDF } from "@/features/pdf/useRenderPDF";

jest.mock("./pdfRenderService", () => ({
  pdfRenderService: { renderPDFInWorker: jest.fn() },
}));

jest.mock("../clientSearch/clientSearchContext", () => ({
  useClientSearchContext: () => ({
    clientSearchService: { getFileHandlesByIdentifier: async () => ({}) },
  }),
}));

const renderPDFInWorker = jest.mocked(pdfRenderService.renderPDFInWorker);

const pdfProps: Omit<PDFProps, "fileHandles"> = {
  cardSelectionMode: "frontsAndDistinctBacks",
  cutLinePlacement: "Inside",
  cutLineShape: "InsideOnly",
  pageSize: "A4",
  pageWidth: undefined,
  pageHeight: undefined,
  bleedEdgeMM: 0,
  roundCorners: false,
  drawCardCutLines: true,
  drawPageCutLines: true,
  cutLineLengthMM: 2,
  cutLineOffsetMM: 0,
  cutLineThicknessMM: 0.2,
  cutLineColor: "#FF0000",
  cardSpacingRowMM: 0,
  cardSpacingColMM: 0,
  pageMarginTopMM: 5,
  pageMarginBottomMM: 5,
  pageMarginLeftMM: 5,
  pageMarginRightMM: 5,
  cardDocumentsByIdentifier: {},
  projectMembers: [],
  projectCardback: undefined,
  imageQuality: "small-thumbnail",
  imageDPI: undefined,
  jpgQuality: 100,
  scmMode: false,
  scmPaperSize: "letter",
  scmVariant: "default",
  scmRegistration: 3,
  scmDuplex: true,
  backOffsetXMM: 0,
  backOffsetYMM: 0,
  backOffsetAngleDeg: 0,
};

beforeEach(() => {
  renderPDFInWorker.mockReset();
  renderPDFInWorker.mockResolvedValue("blob:preview");
  URL.revokeObjectURL = jest.fn();
});

test("the PDF is rendered while the preview is visible", async () => {
  const { result } = renderHook(() => useRenderPDF(pdfProps, true));
  await waitFor(() => expect(result.current.url).toBe("blob:preview"));
  expect(renderPDFInWorker).toHaveBeenCalledTimes(1);
});

test("the PDF is not rendered while the preview is hidden", async () => {
  const { result, rerender } = renderHook(
    ({ props }) => useRenderPDF(props, false),
    { initialProps: { props: pdfProps } }
  );
  rerender({ props: { ...pdfProps, projectCardback: "new-cardback" } });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.url).toBeUndefined();
  expect(renderPDFInWorker).not.toHaveBeenCalled();
});

test("the PDF is rendered once the preview becomes visible", async () => {
  const { result, rerender } = renderHook(
    ({ isVisible }) => useRenderPDF(pdfProps, isVisible),
    { initialProps: { isVisible: false } }
  );
  rerender({ isVisible: true });
  await waitFor(() => expect(result.current.url).toBe("blob:preview"));
  expect(renderPDFInWorker).toHaveBeenCalledTimes(1);
});
