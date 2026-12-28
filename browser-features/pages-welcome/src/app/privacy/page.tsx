import { useEffect } from "react";
import { RadioCard } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";
import { Shield, ShieldCheck } from "lucide-react";
import Navigation from "../../components/Navigation.tsx";
import { useSetupReleaseNotesChoice } from "../../components/ReleaseNotesChoice.tsx";
import { SelectionBadge, SetupInfo } from "../../components/SetupControls.tsx";
import styles from "../../setup.module.css";
import { PRIVACY_LEVELS } from "./privacy-level.ts";
import { useSetupPrivacy } from "./SetupPrivacy.tsx";

const levelIcons = { standard: Shield, strict: ShieldCheck };

export default function PrivacyPage() {
  const { t } = useTranslation();
  const { choice, setReviewed } = useSetupReleaseNotesChoice();
  const { level, ready, error, choose } = useSetupPrivacy();

  // Trome has no release-notes blog: keep automatic release notes off.
  const { ready: releaseNotesReady, setMode } = choice;
  useEffect(() => {
    if (!releaseNotesReady) return;
    setMode("disabled");
    setReviewed(true);
  }, [releaseNotesReady, setMode, setReviewed]);

  return (
    <div>
      <h2>{t("privacyStep.title")}</h2>
      {!ready && !error && <p role="status">{t("ui.loading")}</p>}
      <RadioCard.Root
        unstyled
        value={level === null || level === "custom" ? null : level}
        disabled={!ready}
        aria-label={t("privacyStep.title")}
        className={styles.radioStack}
        onValueChange={({ value }) => {
          const next = PRIVACY_LEVELS.find((item) => item === value);
          if (next) choose(next);
        }}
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
      <p className={styles.muted}>{t("privacyStep.draftNotice")}</p>
      {error && <p role="alert" className={styles.error}>{t("ui.saveError")}
      </p>}
      <Navigation />
    </div>
  );
}
