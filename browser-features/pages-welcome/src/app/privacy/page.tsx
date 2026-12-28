import { useEffect, useState } from "react";
import { RadioCard } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";
import { Shield, ShieldCheck } from "lucide-react";
import Navigation from "../../components/Navigation.tsx";
import { useSetupReleaseNotesChoice } from "../../components/ReleaseNotesChoice.tsx";
import { SelectionBadge, SetupInfo } from "../../components/SetupControls.tsx";
import styles from "../../setup.module.css";
import { getPrivacyLevel, setPrivacyLevel } from "./dataManager.ts";
import { PRIVACY_LEVELS } from "./privacy-level.ts";
import type { CurrentPrivacyLevel } from "./types.ts";

const levelIcons = { standard: Shield, strict: ShieldCheck };

export default function PrivacyPage() {
  const { t } = useTranslation();
  const { choice, setReviewed } = useSetupReleaseNotesChoice();
  const [level, setLevel] = useState<CurrentPrivacyLevel | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);

  // Trome has no release-notes blog: keep automatic release notes off.
  const { ready, setMode } = choice;
  useEffect(() => {
    if (!ready) return;
    setMode("disabled");
    setReviewed(true);
  }, [ready, setMode, setReviewed]);

  useEffect(() => {
    let active = true;
    getPrivacyLevel().then((value) => {
      if (active) setLevel(value);
    }).catch(() => {
      if (active) setError(true);
    });
    return () => {
      active = false;
    };
  }, []);

  async function choose(value: string) {
    const next = PRIVACY_LEVELS.find((item) => item === value);
    if (!next || saving) return;
    setSaving(true);
    setError(false);
    try {
      await setPrivacyLevel(next);
      setLevel(next);
    } catch (error) {
      console.error("[Welcome] Could not save privacy level", error);
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <h2>{t("privacyStep.title")}</h2>
      {level === null && !error && <p role="status">{t("ui.loading")}</p>}
      <RadioCard.Root
        unstyled
        value={level === null || level === "custom" ? null : level}
        disabled={level === null || saving}
        aria-label={t("privacyStep.title")}
        className={styles.radioStack}
        onValueChange={({ value }) => void choose(value ?? "")}
      >
        {PRIVACY_LEVELS.map((value) => {
          const Icon = levelIcons[value];
          return (
            <RadioCard.Item
              key={value}
              value={value}
              className={styles.radioItem}
            >
              <RadioCard.ItemHiddenInput name="privacy-level" />
              <RadioCard.ItemControl className={styles.radioControl}>
                <RadioCard.ItemContent>
                  <RadioCard.ItemText>
                    <Icon size={18} aria-hidden="true" />
                    {t(`privacyStep.levels.${value}.label`)}
                    {level === value && <SelectionBadge />}
                  </RadioCard.ItemText>
                  <RadioCard.ItemDescription
                    className={styles.radioDescription}
                  >
                    {t(`privacyStep.levels.${value}.description`)}
                  </RadioCard.ItemDescription>
                </RadioCard.ItemContent>
              </RadioCard.ItemControl>
            </RadioCard.Item>
          );
        })}
      </RadioCard.Root>
      {level === "custom" && (
        <p className={styles.muted}>{t("privacyStep.custom")}</p>
      )}
      <SetupInfo>{t("privacyStep.note")}</SetupInfo>
      {error && <p role="alert" className={styles.error}>{t("ui.saveError")}
      </p>}
      <Navigation />
    </div>
  );
}
