/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * "Trome": the first settings page. Six groups of switches and shortcuts
 * over the existing settings, then "Claude điều khiển Trome" (claude-section.tsx);
 * the full Floorp pages stay under "Nâng cao".
 */

import styles from "@/components/common/settings-sections.module.css";
import tromeStyles from "./trome.module.css";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ChevronRight, ExternalLink } from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/common/card.tsx";
import { Switch } from "@/components/common/switch.tsx";
import { TROME_GROUPS, visibleItems } from "./groups.ts";
import { TROME_SWITCHES } from "./switches.ts";
import { ClaudeSection } from "./claude-section.tsx";
import type { TromeItem, TromeSwitchId } from "./types.ts";

type SwitchValues = ReadonlyMap<TromeSwitchId, boolean | null>;

/** Reads every switch once; a failed read hides nothing and shows "off". */
async function readAll(): Promise<Map<TromeSwitchId, boolean | null>> {
  const ids = Object.keys(TROME_SWITCHES) as TromeSwitchId[];
  const values = await Promise.all(ids.map(async (id) => {
    try {
      return await TROME_SWITCHES[id].read();
    } catch (error) {
      console.error(`[Settings:trome] Failed to read ${id}:`, error);
      return null;
    }
  }));
  return new Map(ids.map((id, index) => [id, values[index]]));
}

function openBrowserPage(url: string): void {
  (globalThis as unknown as Window & { NRAddTab?: (url: string) => void })
    .NRAddTab?.(url);
}

export default function Page() {
  const { t } = useTranslation();
  const [values, setValues] = useState<SwitchValues>(new Map());
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState<TromeSwitchId | null>(null);

  useEffect(() => {
    let active = true;
    readAll().then((next) => {
      if (active) {
        setValues(next);
        setLoaded(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const toggle = useCallback(async (id: TromeSwitchId, value: boolean) => {
    setValues((current) => new Map(current).set(id, value));
    try {
      await TROME_SWITCHES[id].write(value);
      setFailed(null);
    } catch (error) {
      console.error(`[Settings:trome] Failed to save ${id}:`, error);
      setFailed(id);
      const actual = await TROME_SWITCHES[id].read().catch(() => null);
      setValues((current) => new Map(current).set(id, actual));
    }
  }, []);

  const renderItem = (item: TromeItem) => {
    const label = t(`trome.items.${item.id}.label`);
    const description = t(`trome.items.${item.id}.description`);
    if (item.kind === "switch") {
      const inputId = `trome-switch-${item.id}`;
      const descriptionId = `${inputId}-description`;
      return (
        <div key={item.id} className={styles.row}>
          <div>
            <label htmlFor={inputId} className={tromeStyles.label}>
              {label}
            </label>
            <p id={descriptionId} className={tromeStyles.hint}>
              {description}
            </p>
            {failed === item.id && (
              <p className="text-sm text-destructive" role="alert">
                {t("trome.saveFailed")}
              </p>
            )}
          </div>
          <Switch
            id={inputId}
            aria-describedby={descriptionId}
            checked={values.get(item.id) === true}
            disabled={!loaded}
            onChange={(event) => toggle(item.id, event.currentTarget.checked)}
          />
        </div>
      );
    }
    const content = (
      <>
        <span>
          <span className={tromeStyles.label}>{label}</span>
          <span className={tromeStyles.hint}>{description}</span>
        </span>
        {item.to.startsWith("/")
          ? <ChevronRight className="size-4" aria-hidden="true" />
          : <ExternalLink className="size-4" aria-hidden="true" />}
      </>
    );
    return item.to.startsWith("/")
      ? (
        <Link key={item.id} to={item.to} className={tromeStyles.shortcut}>
          {content}
        </Link>
      )
      : (
        <button
          key={item.id}
          type="button"
          className={tromeStyles.shortcut}
          onClick={() => openBrowserPage(item.to)}
        >
          {content}
        </button>
      );
  };

  return (
    <div className={`floorp-settings-page ${styles.page}`}>
      <div className="floorp-page-header">
        <h1 className="floorp-page-heading">{t("trome.title")}</h1>
        <p className="floorp-page-description">{t("trome.description")}</p>
      </div>
      <div className={styles.sections}>
        {TROME_GROUPS.map((group) => (
          <Card
            key={group.id}
            className={styles.section}
            aria-labelledby={`trome-group-${group.id}`}
          >
            <CardHeader>
              <CardTitle id={`trome-group-${group.id}`}>
                {t(`trome.groups.${group.id}.title`)}
              </CardTitle>
            </CardHeader>
            <CardContent className={tromeStyles.items}>
              {visibleItems(group, values).map(renderItem)}
            </CardContent>
          </Card>
        ))}
        <ClaudeSection />
      </div>
    </div>
  );
}
