/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * "Claude điều khiển Trome": the local server switch and its status, the
 * text to connect Claude Code or Claude Desktop, a new token, and the two
 * switches of what Claude may do (privileged JavaScript, page overlay).
 */

import styles from "@/components/common/settings-sections.module.css";
import tromeStyles from "./trome.module.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/common/card.tsx";
import { Switch } from "@/components/common/switch.tsx";
import { Button } from "@/components/common/button.tsx";
import {
  claudeCodeCommand,
  claudeDesktopConfig,
  type ClaudeSwitchId,
  copyText,
  readClaudeSettings,
  readServerStatus,
  rotateToken,
  tromeControl,
  writeClaudeSwitch,
} from "./claude.ts";
import type { ClaudeServerStatus, ClaudeSettings } from "./types.ts";

type Notice =
  | "copiedCode"
  | "copiedDesktop"
  | "tokenChanged"
  | "copyFailed"
  | "saveFailed"
  | "windowFailed";

/**
 * A server turned on (or restarted with a new token) needs a moment before
 * it answers: read the status again up to RECHECKS times, RECHECK_EVERY_MS
 * apart, stopping once it reads "running" or "off".
 */
const RECHECKS = 5;
const RECHECK_EVERY_MS = 1000;

export function ClaudeSection() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<ClaudeSettings | null>(null);
  const [status, setStatus] = useState<ClaudeServerStatus | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const recheck = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async (): Promise<ClaudeServerStatus> => {
    const next = await readClaudeSettings();
    setSettings(next);
    const nextStatus = await readServerStatus(next);
    setStatus(nextStatus);
    return nextStatus;
  }, []);

  useEffect(() => {
    refresh().catch((error) =>
      console.error("[Settings:trome] Failed to read Claude settings:", error)
    );
    return () => {
      if (recheck.current !== null) clearTimeout(recheck.current);
    };
  }, [refresh]);

  const refreshSoon = useCallback(() => {
    if (recheck.current !== null) clearTimeout(recheck.current);
    let left = RECHECKS;
    const next = () => {
      recheck.current = setTimeout(async () => {
        recheck.current = null;
        left--;
        const read = await refresh().catch(() => null);
        const settled = read?.kind === "running" || read?.kind === "off";
        if (!settled && left > 0) next();
      }, RECHECK_EVERY_MS);
    };
    next();
  }, [refresh]);

  const toggle = useCallback(async (id: ClaudeSwitchId, value: boolean) => {
    setSettings((current) => current && { ...current, [id]: value });
    try {
      await writeClaudeSwitch(id, value);
      setNotice(null);
    } catch (error) {
      console.error(`[Settings:trome] Failed to save ${id}:`, error);
      setNotice("saveFailed");
    }
    if (id === "osEnabled") refreshSoon();
    else refresh().catch(() => {});
  }, [refresh, refreshSoon]);

  const copy = useCallback(async (text: string, done: Notice) => {
    try {
      await copyText(text);
      setNotice(done);
    } catch (error) {
      console.error("[Settings:trome] Copy failed:", error);
      setNotice("copyFailed");
    }
  }, []);

  const changeToken = useCallback(async () => {
    try {
      await rotateToken();
      setNotice("tokenChanged");
      refreshSoon();
    } catch (error) {
      console.error("[Settings:trome] Token change failed:", error);
      setNotice("saveFailed");
    }
  }, [refreshSoon]);

  const openWindow = useCallback(async () => {
    const opened = await tromeControl()?.openClaudeWindow().catch(() => false);
    setNotice(opened ? null : "windowFailed");
  }, []);

  const loaded = settings !== null;
  const switchRow = (id: ClaudeSwitchId, warning?: string) => {
    const inputId = `trome-claude-${id}`;
    const descriptionId = `${inputId}-description`;
    return (
      <div className={`${styles.row} ${tromeStyles.claudeRow}`}>
        <div>
          <label htmlFor={inputId} className={tromeStyles.label}>
            {t(`trome.claude.${id}.label`)}
          </label>
          <p id={descriptionId} className={tromeStyles.hint}>
            {t(`trome.claude.${id}.description`)}
          </p>
          {warning && <p className={tromeStyles.warning}>{warning}</p>}
        </div>
        <Switch
          id={inputId}
          aria-describedby={descriptionId}
          checked={settings?.[id] === true}
          disabled={!loaded}
          onChange={(event) => toggle(id, event.currentTarget.checked)}
        />
      </div>
    );
  };

  const statusText = status
    ? t(`trome.claude.status.${status.kind}`, { port: status.port })
    : t("trome.claude.status.checking");
  const codeCommand = settings
    ? claudeCodeCommand(settings.denoPath, settings.serverEntry, settings.port)
    : "";

  return (
    <Card className={styles.section} aria-labelledby="trome-group-claude">
      <CardHeader>
        <CardTitle id="trome-group-claude">
          {t("trome.claude.title")}
        </CardTitle>
      </CardHeader>
      <CardContent className={tromeStyles.items}>
        {switchRow("osEnabled")}
        <div className={`${styles.row} ${tromeStyles.claudeRow}`}>
          <div>
            <span className={tromeStyles.label}>
              {t("trome.claude.status.label")}
            </span>
            <span className={tromeStyles.hint}>
              {t("trome.claude.status.hint")}
            </span>
          </div>
          <span
            className={tromeStyles.status}
            data-kind={status?.kind ?? "checking"}
            role="status"
          >
            {statusText}
          </span>
        </div>
        <div className={tromeStyles.block}>
          <span className={tromeStyles.label}>
            {t("trome.claude.connect.label")}
          </span>
          <span className={tromeStyles.hint}>
            {t("trome.claude.connect.description")}
          </span>
          {settings && (
            <code className={tromeStyles.command}>{codeCommand}</code>
          )}
          <div className={styles.actions}>
            <Button
              variant="secondary"
              size="sm"
              disabled={!loaded}
              onClick={() => copy(codeCommand, "copiedCode")}
            >
              {t("trome.claude.connect.copyCode")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!loaded}
              onClick={() =>
                settings &&
                copy(
                  claudeDesktopConfig(
                    settings.denoPath,
                    settings.serverEntry,
                    settings.port,
                  ),
                  "copiedDesktop",
                )}
            >
              {t("trome.claude.connect.copyDesktop")}
            </Button>
            {status?.claudeWindow && (
              <Button variant="secondary" size="sm" onClick={openWindow}>
                {t("trome.claude.openWindow")}
              </Button>
            )}
          </div>
        </div>
        <div className={`${styles.row} ${tromeStyles.claudeRow}`}>
          <div>
            <span className={tromeStyles.label}>
              {t("trome.claude.token.label")}
            </span>
            <span className={tromeStyles.hint}>
              {t("trome.claude.token.description")}
            </span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={!loaded}
            onClick={changeToken}
          >
            {t("trome.claude.token.button")}
          </Button>
        </div>
        {switchRow("chromeEval", t("trome.claude.chromeEval.warning"))}
        {switchRow("overlay")}
        {notice && (
          <p
            className={notice.endsWith("Failed")
              ? "text-sm text-destructive"
              : tromeStyles.hint}
            role={notice.endsWith("Failed") ? "alert" : "status"}
          >
            {t(`trome.claude.notice.${notice}`)}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
