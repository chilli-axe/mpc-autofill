/**
 * A modal which allows users to control how the backend searches the database in various ways:
 *   a) Select precise or fuzzy (forgiving) search type
 *   b) Configure the allowable range for DPI and maximum file size
 *   c) Re-order the Sources to search and choose which Sources are active.
 * A button is exposed in the right-hand panel of the main GUI to show this modal.
 */

import { useCallback, useState } from "react";
import Badge from "react-bootstrap/Badge";
import Button from "react-bootstrap/Button";
import Modal from "react-bootstrap/Modal";

import { setLocalStorageSearchSettings } from "@/common/cookies";
import {
  FilterSettings,
  SearchTypeSettings,
  SourceSettings,
  useAppDispatch,
  useAppSelector,
} from "@/common/types";
import { RightPaddedIcon } from "@/components/icon";
import { useCountSearchSettingsVaryingFromDefault } from "@/features/searchSettings/comparison";
import { FilterSettings as FilterSettingsElement } from "@/features/searchSettings/FilterSettings";
import { SearchTypeSettings as SearchTypeSettingsElement } from "@/features/searchSettings/SearchTypeSettings";
import { SourceSettings as SourceSettingsElement } from "@/features/searchSettings/SourceSettings";
import { selectRemoteBackendConfigured } from "@/store/slices/backendSlice";
import {
  selectSearchSettings,
  setSearchSettings,
} from "@/store/slices/searchSettingsSlice";

export function SearchSettings() {
  const dispatch = useAppDispatch();
  const [show, setShow] = useState<boolean>(false);
  const remoteBackendConfigured = useAppSelector(selectRemoteBackendConfigured);

  const loadingSources = useAppSelector(
    (state) => state.sourceDocuments.status === "loading"
  );

  // global state managed in redux
  const globalSearchSettings = useAppSelector(selectSearchSettings);

  // component-level copies of redux state
  const [localSearchTypeSettings, setLocalSearchTypeSettings] =
    useState<SearchTypeSettings>(globalSearchSettings.searchTypeSettings);
  const [localSourceSettings, setLocalSourceSettings] =
    useState<SourceSettings>(globalSearchSettings.sourceSettings);
  const [localFilterSettings, setLocalFilterSettings] =
    useState<FilterSettings>(globalSearchSettings.filterSettings);

  const countSearchSettingsVaryingFromDefault =
    useCountSearchSettingsVaryingFromDefault();

  // modal management functions
  const handleClose = () => setShow(false);

  const handleShow = useCallback(() => {
    // set up the component-level state with the current redux state
    setLocalSearchTypeSettings(globalSearchSettings.searchTypeSettings);
    setLocalFilterSettings(globalSearchSettings.filterSettings);
    setLocalSourceSettings(globalSearchSettings.sourceSettings);

    setShow(true);
  }, [globalSearchSettings]);
  const handleSave = () => {
    // copy component-level state into redux state and into local storage
    const settings = {
      searchTypeSettings: localSearchTypeSettings,
      sourceSettings: localSourceSettings,
      filterSettings: localFilterSettings,
    };
    setLocalStorageSearchSettings(settings);
    dispatch(setSearchSettings(settings));

    handleClose();
  };

  return (
    <div className="d-grid gap-0">
      <Button
        variant="primary"
        onClick={handleShow}
        disabled={remoteBackendConfigured && loadingSources}
      >
        <RightPaddedIcon bootstrapIconName="sliders" />
        Global Filters
        {countSearchSettingsVaryingFromDefault !== 0 && (
          <>
            {" "}
            <Badge bg="success" pill>
              {countSearchSettingsVaryingFromDefault}
            </Badge>
          </>
        )}
      </Button>

      <Modal
        scrollable
        show={show}
        onHide={handleSave}
        data-testid="search-settings"
      >
        <Modal.Header closeButton>
          <Modal.Title>Global Filters</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <p>
            Global filters control what cards are available for your whole
            project.
          </p>
          <hr />
          <SearchTypeSettingsElement
            searchTypeSettings={localSearchTypeSettings}
            setSearchTypeSettings={setLocalSearchTypeSettings}
          />
          <hr />
          <FilterSettingsElement
            filterSettings={localFilterSettings}
            setFilterSettings={setLocalFilterSettings}
          />
          {remoteBackendConfigured && (
            <>
              <hr />
              <SourceSettingsElement
                sourceSettings={localSourceSettings}
                setSourceSettings={setLocalSourceSettings}
              />
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={handleClose}>
            Close Without Saving
          </Button>
          <Button variant="primary" onClick={handleSave}>
            Save Changes
          </Button>
        </Modal.Footer>
      </Modal>
    </div>
  );
}
