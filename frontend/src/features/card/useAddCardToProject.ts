import {
  ReversedCardTypePrefixes,
  SelectedImageSeparator,
} from "@/common/constants";
import {
  convertLinesIntoSlotProjectMembers,
  processLine,
} from "@/common/processing";
import { CardDocument, useAppDispatch, useAppSelector } from "@/common/types";
import { useGetDFCPairsQuery } from "@/store/api";
import { addMembers } from "@/store/slices/projectSlice";
import { selectFuzzySearch } from "@/store/slices/searchSettingsSlice";

export function useAddCardToProject() {
  const dispatch = useAppDispatch();
  const dfcPairsQuery = useGetDFCPairsQuery();
  const fuzzySearch = useAppSelector(selectFuzzySearch);

  return (cardDocument: CardDocument, quantity = 1) => {
    const prefix = ReversedCardTypePrefixes[cardDocument.cardType];
    const lineString = `${quantity} ${prefix}${cardDocument.searchq}${SelectedImageSeparator}${cardDocument.identifier}`;
    const line = processLine(lineString, dfcPairsQuery.data ?? {}, fuzzySearch);

    dispatch(
      addMembers({
        members: convertLinesIntoSlotProjectMembers([line]),
      })
    );
  };
}
