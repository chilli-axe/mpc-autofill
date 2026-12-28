/**
 * This component is the URL-based entrypoint for cards into the project editor.
 * The backend returns a list of domains that it claims to know how to talk to,
 * displayed to the user. A freeform text box is exposed and the backend is asked
 * to process the URL when the user hits Submit.
 */

import React, {
  FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import Button from "react-bootstrap/Button";
import Form from "react-bootstrap/Form";
import Stack from "react-bootstrap/Stack";

import {
  convertLinesIntoSlotProjectMembers,
  processStringAsMultipleLines,
} from "@/common/processing";
import { useAppDispatch, useAppSelector } from "@/common/types";
import { Spinner } from "@/components/Spinner";
import { useGetDFCPairsQuery, useGetImportSitesQuery } from "@/store/api";
import { api } from "@/store/api";
import { useProjectName } from "@/store/slices/backendSlice";
import { addMembers } from "@/store/slices/projectSlice";
import { selectFuzzySearch } from "@/store/slices/searchSettingsSlice";
import { setNotification } from "@/store/slices/toastsSlice";

interface ImportURLProps {
  onImportComplete?: () => void;
  autoFocus?: boolean;
}

export function ImportURL({ onImportComplete, autoFocus }: ImportURLProps) {
  const dispatch = useAppDispatch();
  const dfcPairsQuery = useGetDFCPairsQuery();
  const importSitesQuery = useGetImportSitesQuery();
  const [triggerFn] = api.endpoints.queryImportSite.useLazyQuery();
  const projectName = useProjectName();
  const fuzzySearch = useAppSelector(selectFuzzySearch);

  const [urlValue, setUrlValue] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const ref = useRef<HTMLInputElement>(null);
  const hasImportSites = !!importSitesQuery.data?.length;

  useEffect(() => {
    if (autoFocus && hasImportSites) ref.current?.focus();
  }, [autoFocus, hasImportSites]);

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const trimmedURL = urlValue.trim();
      if (trimmedURL.length > 0) {
        setLoading(true);
        try {
          const query = await triggerFn(urlValue);
          const processedLines = processStringAsMultipleLines(
            query.data ?? "",
            dfcPairsQuery.data ?? {},
            fuzzySearch
          );
          dispatch(
            addMembers({
              members: convertLinesIntoSlotProjectMembers(processedLines),
            })
          );
          setUrlValue("");
          onImportComplete?.();
        } catch (error: any) {
          dispatch(
            setNotification([
              "url-import-error",
              {
                name: "URL Import Error",
                message: `An unexpected error occurred while processing your decklist: ${error.message}`,
                level: "error",
              },
            ])
          );
        } finally {
          setLoading(false);
        }
      }
    },
    [
      dispatch,
      urlValue,
      dfcPairsQuery.data,
      triggerFn,
      fuzzySearch,
      onImportComplete,
    ]
  );

  const disabled =
    loading || importSitesQuery.isFetching || dfcPairsQuery.isFetching;

  if (!importSitesQuery.isFetching && !hasImportSites) {
    return null;
  }

  return (
    <>
      Paste a link to a card list hosted on one of the below sites (not
      affiliated) to import the list into {projectName}:
      <br />
      {importSitesQuery.data != null ? (
        <ul>
          {importSitesQuery.data.map((importSite) => (
            <li key={`${importSite.name}-row`}>
              <a key={importSite.name} href={importSite.url} target="_blank">
                {importSite.name}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <>
          <br />
          <Spinner />
          <br />
        </>
      )}
      <Form onSubmit={handleSubmit}>
        <Form.Group className="mb-3">
          <Form.Control
            ref={ref}
            type="url"
            required={true}
            placeholder="https://"
            onChange={(event) => setUrlValue(event.target.value.trim())}
            value={urlValue}
            disabled={loading || importSitesQuery.data == null}
            aria-label="import-url"
          />
        </Form.Group>
        <Stack direction="horizontal" gap={1}>
          <div className="ms-auto">
            <Button
              type="submit"
              variant="primary"
              disabled={disabled}
              style={{ width: 4.75 + "em" }}
            >
              {loading ? <Spinner size={1.5} /> : "Submit"}
            </Button>
          </div>
        </Stack>
      </Form>
    </>
  );
}
