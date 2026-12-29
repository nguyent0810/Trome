/* -*- indent-tabs-mode: nil; js-indent-level: 2 -*-
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import styles from "@/components/common/settings-sections.module.css";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/common/card.tsx";
import { Button } from "@/components/common/button.tsx";
import { Switch } from "@/components/common/switch.tsx";
import { RestartModal } from "@/components/common/restart-modal.tsx";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Feather } from "lucide-react";
import {
  getDisabledHeavyFeatures,
  setHeavyFeatureEnabled,
} from "@/app/performance/dataManager.ts";
import { HEAVY_FEATURES } from "@/app/performance/heavyFeatures.ts";
import type { HeavyFeatureId } from "@/app/performance/types.ts";

/** Translation keys of each feature's name and explanation. */
const FEATURE_LABELS: Record<
  HeavyFeatureId,
  { title: string; description: string; offWarning?: string }
> = {
  "split-view": {
    title: "performance.heavyFeatures.splitView",
    description: "performance.heavyFeatures.splitViewDescription",
    offWarning: "performance.heavyFeatures.splitViewOffWarning",
  },
  "tab-stacks": {
    title: "performance.heavyFeatures.tabStacks",
    description: "performance.heavyFeatures.tabStacksDescription",
  },
  "mouse-gesture": {
    title: "performance.heavyFeatures.mouseGesture",
    description: "performance.heavyFeatures.mouseGestureDescription",
  },
  pwa: {
    title: "performance.heavyFeatures.pwa",
    description: "performance.heavyFeatures.pwaDescription",
    offWarning: "performance.heavyFeatures.pwaOffWarning",
  },
  "qr-code-generator": {
    title: "performance.heavyFeatures.qrCodeGenerator",
    description: "performance.heavyFeatures.qrCodeGeneratorDescription",
  },
};

/**
 * Performance card that leaves heavy features out of new windows. The loader
 * reads the list once at startup, so every change asks for a restart.
 */
export function HeavyFeatures() {
  const { t } = useTranslation();
  const [disabled, setDisabled] = useState<HeavyFeatureId[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [changed, setChanged] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [showRestart, setShowRestart] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const value = await getDisabledHeavyFeatures();
      if (!cancelled) {
        setDisabled(value);
        setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /** Saves one switch and asks for a restart. */
  const toggle = async (id: HeavyFeatureId, on: boolean) => {
    setSaving(true);
    try {
      setDisabled(await setHeavyFeatureEnabled(id, on));
      setChanged(true);
      setSaveFailed(false);
    } catch (error) {
      console.error("[Performance] Failed to save heavy features:", error);
      setSaveFailed(true);
      setDisabled(await getDisabledHeavyFeatures());
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className={styles.section} id="heavy-features">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Feather className="size-5" />
          {t("performance.heavyFeatures.title")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-sm text-muted-foreground leading-relaxed">
          {t("performance.heavyFeatures.description")}
        </p>

        {loaded && disabled === null && (
          <p className="text-sm text-destructive">
            {t("performance.heavyFeatures.unavailable")}
          </p>
        )}

        {disabled !== null &&
          HEAVY_FEATURES.map(({ id }) => (
            <div key={id} className={styles.row}>
              <label htmlFor={`heavy-feature-${id}`} className="space-y-0.5">
                <span className="block">{t(FEATURE_LABELS[id].title)}</span>
                <span className="block text-sm text-muted-foreground">
                  {t(FEATURE_LABELS[id].description)}
                </span>
                {disabled.includes(id) && FEATURE_LABELS[id].offWarning && (
                  <span className="block text-sm text-warning">
                    {t(FEATURE_LABELS[id].offWarning)}
                  </span>
                )}
              </label>
              <Switch
                id={`heavy-feature-${id}`}
                checked={!disabled.includes(id)}
                disabled={saving}
                onChange={(e) => {
                  const on = e.currentTarget.checked;
                  void toggle(id, on);
                }}
              />
            </div>
          ))}

        <p className="text-xs text-muted-foreground">
          {t("performance.heavyFeatures.workspacesNote")}
        </p>

        {changed && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-primary/40 bg-primary/10 px-3 py-2"
          >
            <span className="text-sm">
              {t("performance.heavyFeatures.restartNeeded")}
            </span>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowRestart(true)}
            >
              {t("performance.heavyFeatures.restart")}
            </Button>
          </div>
        )}

        {saveFailed && (
          <p className="text-sm text-destructive">
            {t("performance.heavyFeatures.saveFailed")}
          </p>
        )}

        {showRestart && (
          <RestartModal
            onClose={() => setShowRestart(false)}
            label={t("performance.heavyFeatures.restartLabel")}
          />
        )}
      </CardContent>
    </Card>
  );
}
