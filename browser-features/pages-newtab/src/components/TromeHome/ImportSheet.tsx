// SPDX-License-Identifier: MPL-2.0

import { useEffect, useReducer, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  CheckIcon,
  InfoIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import {
  anyImported,
  canStart,
  hasFailures,
  importSheetReducer,
  initialSheet,
  offeredTypes,
  profileKey,
  selectedProfiles,
  typesFor,
} from "./importData.ts";
import {
  openSyncSettings,
  runProfileImport,
  saveImportCardState,
} from "./importBridge.ts";
import type { ImportProfile, ImportTypeResult, ProfileRun } from "./types.ts";
import "./importSheet.css";

type Props = {
  profiles: ImportProfile[];
  /** `imported`: something came over, so the Home card can go. */
  onClose: (imported: boolean) => void;
};

function profileTitle(p: ImportProfile): string {
  return p.profile && p.profile !== p.browser
    ? `${p.browser} — ${p.profile}`
    : p.browser;
}

function Results({ results }: { results: ImportTypeResult[] }) {
  const { t } = useTranslation();
  if (!results.length) return null;
  return (
    <p className="trome-import-results">
      {results.map((r) => {
        const type = t(`home.import.types.${r.type}`);
        const text = !r.ok
          ? t("home.import.result.failed", { type })
          : r.count === null
          ? t("home.import.result.done", { type })
          : t("home.import.result.count", { type, count: r.count });
        return (
          <span key={r.type} className={r.ok ? "" : "trome-import-bad"}>
            {text}
          </span>
        );
      })}
    </p>
  );
}

function RunStatus(
  { run, browser }: { run: ProfileRun | undefined; browser: string },
) {
  const { t } = useTranslation();
  if (!run) return null;
  if (run.phase === "waiting") {
    return (
      <span className="trome-import-status trome-muted">
        {t("home.import.status.waiting")}
      </span>
    );
  }
  if (run.phase === "running") {
    return (
      <span className="trome-import-status trome-accent-text">
        <LoaderCircleIcon className="w-3.5 h-3.5" aria-hidden="true" />
        {t("home.import.status.running")}
      </span>
    );
  }
  const good = run.outcome === "ok";
  return (
    <span
      className={`trome-import-status ${
        good ? "trome-accent-text" : "trome-import-bad"
      }`}
    >
      {good
        ? <CheckIcon className="w-3.5 h-3.5" aria-hidden="true" />
        : <TriangleAlertIcon className="w-3.5 h-3.5" aria-hidden="true" />}
      {t(`home.import.status.${run.outcome}`, { browser })}
    </span>
  );
}

/** Choose profiles and data types, then import them one after another. */
export default function ImportSheet({ profiles, onClose }: Props) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, dispatch] = useReducer(
    importSheetReducer,
    profiles,
    initialSheet,
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    // Start on the main action rather than the close button.
    el?.querySelector<HTMLButtonElement>(".trome-import-primary:enabled")
      ?.focus();
  }, []);

  const close = () => {
    if (stateRef.current.phase === "running") return;
    dialog.current?.close();
    onClose(anyImported(stateRef.current));
  };

  const start = async () => {
    const current = stateRef.current;
    if (!canStart(current)) return;
    const plan = selectedProfiles(current)
      .map((p) => ({ p, types: typesFor(p, current.types) }))
      .filter(({ types }) => types.length > 0);
    const otherFolderLabel = t("home.import.otherFolder");
    dispatch({ kind: "start" });
    let imported = false;
    for (const { p, types } of plan) {
      const key = profileKey(p);
      dispatch({ kind: "profileStarted", key });
      const reply = await runProfileImport({
        source: p.source,
        profileId: p.profileId,
        types,
        otherFolderLabel,
      });
      if (reply?.results?.some((r) => r.ok)) imported = true;
      dispatch({ kind: "profileFinished", key, reply });
    }
    dispatch({ kind: "finish" });
    if (imported) void saveImportCardState("done");
  };

  const picking = state.phase === "pick";
  const offered = offeredTypes(state.profiles);
  const selected = new Set(state.selected);
  const runningBrowsers = [
    ...new Set(
      selectedProfiles(state).filter((p) => p.running).map((p) => p.browser),
    ),
  ];
  const chosenCount = selectedProfiles(state).length;

  return (
    <dialog
      ref={dialog}
      className="trome-import-sheet"
      aria-labelledby="trome-import-sheet-title"
      data-testid="trome-import-sheet"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header className="trome-import-head">
        <h2 id="trome-import-sheet-title">{t("home.import.sheet.title")}</h2>
        <button
          type="button"
          className="trome-import-dismiss"
          aria-label={t("home.import.sheet.close")}
          disabled={state.phase === "running"}
          onClick={close}
        >
          <XIcon className="w-4 h-4" aria-hidden="true" />
        </button>
      </header>

      <div className="trome-import-body">
        {state.profiles.length === 0
          ? <p className="trome-muted">{t("home.import.sheet.empty")}</p>
          : (
            <>
              <fieldset className="trome-import-group">
                <legend className="trome-import-legend">
                  {t("home.import.sheet.profiles")}
                  {picking && state.profiles.length > 1 && (
                    <button
                      type="button"
                      className="trome-card-link"
                      onClick={() =>
                        dispatch({
                          kind: "selectAll",
                          on: selected.size < state.profiles.length,
                        })}
                    >
                      {selected.size < state.profiles.length
                        ? t("home.import.sheet.selectAll")
                        : t("home.import.sheet.selectNone")}
                    </button>
                  )}
                </legend>
                {state.profiles.map((p) => {
                  const key = profileKey(p);
                  const run = state.runs[key];
                  if (!picking && !run) return null;
                  return (
                    <div key={key} className="trome-import-profile">
                      <label className="trome-import-check">
                        {picking && (
                          <input
                            type="checkbox"
                            checked={selected.has(key)}
                            onChange={() =>
                              dispatch({ kind: "toggleProfile", key })}
                          />
                        )}
                        <span className="min-w-0">
                          <span className="block truncate font-medium">
                            {profileTitle(p)}
                          </span>
                          {picking && p.running && (
                            <span className="block text-[11.5px] trome-import-warn">
                              {t("home.import.sheet.isOpen", {
                                browser: p.browser,
                              })}
                            </span>
                          )}
                          {run?.phase === "finished" && (
                            <Results results={run.results} />
                          )}
                        </span>
                      </label>
                      <RunStatus run={run} browser={p.browser} />
                    </div>
                  );
                })}
              </fieldset>

              {picking && (
                <fieldset className="trome-import-group">
                  <legend className="trome-import-legend">
                    {t("home.import.sheet.data")}
                  </legend>
                  <div className="trome-import-types">
                    {offered.map((type) => (
                      <label key={type} className="trome-import-chip">
                        <input
                          type="checkbox"
                          checked={state.types.includes(type)}
                          onChange={() =>
                            dispatch({ kind: "toggleType", type })}
                        />
                        {t(`home.import.types.${type}`)}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              {picking && runningBrowsers.length > 0 && (
                <p className="trome-import-note trome-import-warn">
                  <TriangleAlertIcon
                    className="w-4 h-4 flex-none"
                    aria-hidden="true"
                  />
                  {t("home.import.sheet.closeFirst", {
                    browser: runningBrowsers.join(", "),
                  })}
                </p>
              )}

              <p className="trome-import-note">
                <InfoIcon className="w-4 h-4 flex-none" aria-hidden="true" />
                <span>
                  {t("home.import.sheet.cookies")}{" "}
                  {t("home.import.sheet.folders")}
                </span>
              </p>
            </>
          )}
      </div>

      <footer className="trome-import-foot">
        <button
          type="button"
          className="trome-card-link"
          onClick={openSyncSettings}
        >
          {t("home.import.card.sync")}
        </button>
        {state.phase === "done" && hasFailures(state) && (
          <button
            type="button"
            className="trome-import-secondary"
            onClick={() => dispatch({ kind: "retryFailed" })}
          >
            {t("home.import.sheet.retry")}
          </button>
        )}
        {picking && (
          <>
            <button
              type="button"
              className="trome-import-secondary"
              onClick={close}
            >
              {t("home.import.sheet.cancel")}
            </button>
            <button
              type="button"
              className="trome-import-primary"
              disabled={!canStart(state)}
              onClick={() => void start()}
            >
              {chosenCount > 1
                ? t("home.import.sheet.startCount", { count: chosenCount })
                : t("home.import.sheet.start")}
            </button>
          </>
        )}
        {state.phase === "running" && (
          <button type="button" className="trome-import-primary" disabled>
            {t("home.import.status.running")}
          </button>
        )}
        {state.phase === "done" && (
          <button
            type="button"
            className="trome-import-primary"
            onClick={close}
          >
            {t("home.import.sheet.done")}
          </button>
        )}
      </footer>
    </dialog>
  );
}
