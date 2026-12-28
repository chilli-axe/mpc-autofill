/**
 * A toggle to configure how the search engine matches queries to Cards - either precise or fuzzy (forgiving),
 * and whether or not search settings should apply to cardbacks.
 * This component forms part of the Search Settings modal.
 */

import React from "react";
import Container from "react-bootstrap/Container";

import { SearchTypeSettings as SearchTypeSettingsType } from "@/common/types";
import { Toggle } from "@/vendor/react-bootstrap-toggle";

interface SearchTypeSettingsProps {
  searchTypeSettings: SearchTypeSettingsType;
  setSearchTypeSettings: {
    (newSearchTypeSettings: SearchTypeSettingsType): void;
  };
  enableFiltersApplyToCardbacks?: boolean;
}

export function SearchTypeSettings({
  searchTypeSettings,
  setSearchTypeSettings,
  enableFiltersApplyToCardbacks = true,
}: SearchTypeSettingsProps) {
  return (
    <Container className="px-1">
      <h5>Search Type</h5>
      Configure how closely the search results should match your queries.
      <br />
      <br />
      <Toggle
        onChange={(fuzzySearch) =>
          setSearchTypeSettings({
            ...searchTypeSettings,
            fuzzySearch,
          })
        }
        on="Fuzzy (Forgiving) Search"
        off="Precise Search"
        active={searchTypeSettings.fuzzySearch}
      />
      {enableFiltersApplyToCardbacks && (
        <>
          <br />
          <br />
          <Toggle
            onChange={(filterCardbacks) =>
              setSearchTypeSettings({
                ...searchTypeSettings,
                filterCardbacks,
              })
            }
            on="Filters Apply to Cardbacks"
            off="Include All Cardbacks"
            active={searchTypeSettings.filterCardbacks}
          />
        </>
      )}
    </Container>
  );
}
