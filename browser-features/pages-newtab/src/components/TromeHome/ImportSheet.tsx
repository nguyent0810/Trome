// SPDX-License-Identifier: MPL-2.0

import { useEffect, useReducer, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  CheckIcon,
  FileUpIcon,
  InfoIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import {
  canStart,
  cardFinished,
  hasFailures,
  importSheetReducer,
  initialSheet,
  offeredTypes,
  passwordsUndecryptable,
  profileKey,
  profileOf,
  selectedProfiles,
  startRequest,
} from "./importData.ts";
import {
  fetchImportJob,
  importPasswordsCsv,
  openSyncSettings,
  startImport,
} from "./importBridge.ts";
import type {
  ImportJob,
  ImportJobEntry,
  ImportProfile,
  ImportSheetState,
  ImportTypeResult,
} from "./types.ts";
import "./importSheet.css";

type Props = {
  profiles: ImportProfile[];
  /** A run in progress, or a finished one not shown yet. */
  job: ImportJob | null;
  /** `finished`: the Home card can go. */
  onClose: (finished: boolean) => void;
};

/** How often the sheet asks the browser how the run is going. */
const POLL_MS = 700;

function profileTitle(p: Pick<ImportProfile, "browser" | "profile">): string {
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
        const text = r.reason === "undecryptable"
          ? t("home.import.result.undecryptable", { type })
          : !r.ok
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
  { entry, browser }: { entry: ImportJobEntry | undefined; browser: string },
) {
  const { t } = useTranslation();
  if (!entry) return null;
  if (entry.phase === "waiting") {
    return (
      <span className="trome-import-status trome-muted">
        {t("home.import.status.waiting")}
      </span>
    );
  }
  if (entry.phase === "running") {
    return (
      <span className="trome-import-status trome-accent-text">
        <LoaderCircleIcon className="w-3.5 h-3.5" aria-hidden="true" />
        {t("home.import.status.running")}
      </span>
    );
  }
  const outcome = entry.outcome ?? "error";
  const good = outcome === "ok";
  return (
    <span
      className={`trome-import-status ${
        good ? "trome-accent-text" : "trome-import-bad"
      }`}
    >
      {good
        ? <CheckIcon className="w-3.5 h-3.5" aria-hidden="true" />
        : <TriangleAlertIcon className="w-3.5 h-3.5" aria-hidden="true" />}
      {t(`home.import.status.${outcome}`, { browser })}
    </span>
  );
}

/** Follow the browser's run while it is going; acknowledge it once done. */
function useFollowJob(
  state: ImportSheetState,
  dispatch: (job: ImportJob | null) => void,
) {
  const jobId = state.job?.id ?? null;
  const running = state.phase === "running";
  const done = state.phase === "done";
  useEffect(() => {
    if (jobId === null || !(running || done)) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      const job = await fetchImportJob(done);
      if (stopped) return;
      if (job && job.id === jobId) dispatch(job);
      if (!done && job?.id === jobId && !job.done) {
        timer = setTimeout(tick, POLL_MS);
      }
    };
    if (done) void tick();
    else timer = setTimeout(tick, POLL_MS);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [jobId, running, done]);
}

function CsvFallback(
  { state, onPick }: { state: ImportSheetState; onPick: () => void },
) {
  const { t } = useTranslation();
  const csv = state.csv;
  return (
    <div className="trome-import-note trome-import-warn">
      <TriangleAlertIcon className="w-4 h-4 flex-none" aria-hidden="true" />
      <div className="flex flex-col gap-2 min-w-0">
        <span>{t("home.import.csv.text")}</span>
        <span className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="trome-import-secondary"
            disabled={csv.phase === "running"}
            onClick={onPick}
          >
            <FileUpIcon
              className="w-4 h-4 inline mr-1 align-[-3px]"
              aria-hidden="true"
            />
            {csv.phase === "running"
              ? t("home.import.csv.running")
              : t("home.import.csv.button")}
          </button>
          {csv.phase === "finished" && (
            <span
              className={csv.result.status === "done"
                ? "trome-accent-text"
                : ""}
            >
              {t(`home.import.csv.${csv.result.status}`, {
                added: csv.result.added,
                modified: csv.result.modified,
                failed: csv.result.failed,
              })}
            </span>
          )}
        </span>
      </div>
    </div>
  );
}

/** Choose profiles and data types; the browser imports them one by one. */
export default function ImportSheet({ profiles, job, onClose }: Props) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, dispatch] = useReducer(
    importSheetReducer,
    undefined,
    () => initialSheet(profiles, job),
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  useFollowJob(state, (next) => dispatch({ kind: "job", job: next }));

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    // Start on the main action rather than the close button.
    el?.querySelector<HTMLButtonElement>(".trome-import-primary:enabled")
      ?.focus();
  }, []);

  /** Closing never stops a run: the browser carries on with it. */
  const close = () => {
    dialog.current?.close();
    onClose(cardFinished(stateRef.current.job, stateRef.current.csv));
  };

  const start = async () => {
    const current = stateRef.current;
    if (!canStart(current)) return;
    const reply = await startImport(
      startRequest(current, t("home.import.otherFolder")),
    );
    dispatch({ kind: "started", reply });
  };

  const pickCsv = async () => {
    dispatch({ kind: "csvStarted" });
    dispatch({ kind: "csvFinished", result: await importPasswordsCsv() });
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
  const entries = new Map(
    (state.job?.entries ?? []).map((e) => [profileKey(e), e]),
  );
  const rows: {
    key: string;
    title: string;
    browser: string;
    p?: ImportProfile;
  }[] = picking
    ? state.profiles.map((p) => ({
      key: profileKey(p),
      title: profileTitle(p),
      browser: p.browser,
      p,
    }))
    : (state.job?.entries ?? []).map((e) => {
      const p = profileOf(state, e);
      return {
        key: profileKey(e),
        title: p ? profileTitle(p) : e.profileId,
        browser: p?.browser ?? e.source,
        p: p ?? undefined,
      };
    });
  const empty = picking && state.profiles.length === 0;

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
          onClick={close}
        >
          <XIcon className="w-4 h-4" aria-hidden="true" />
        </button>
      </header>

      <div className="trome-import-body">
        {empty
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
                {rows.map(({ key, title, browser, p }) => {
                  const entry = entries.get(key);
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
                            {title}
                          </span>
                          {picking && p?.running && (
                            <span className="block text-[11.5px] trome-import-warn">
                              {t("home.import.sheet.isOpen", { browser })}
                            </span>
                          )}
                          {entry?.phase === "finished" && (
                            <Results results={entry.results} />
                          )}
                        </span>
                      </label>
                      {!picking && (
                        <RunStatus entry={entry} browser={browser} />
                      )}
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

              {state.refused && (
                <p className="trome-import-note trome-import-warn" role="alert">
                  {t(`home.import.sheet.refused.${state.refused}`)}
                </p>
              )}

              {state.phase === "done" && passwordsUndecryptable(state.job) && (
                <CsvFallback state={state} onPick={() => void pickCsv()} />
              )}

              {state.phase === "running" && (
                <p className="trome-import-note">
                  <InfoIcon className="w-4 h-4 flex-none" aria-hidden="true" />
                  {t("home.import.sheet.keepsRunning")}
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
        {hasFailures(state) && (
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
