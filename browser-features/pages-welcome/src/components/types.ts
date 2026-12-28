import type { CurrentPrivacyLevel } from "../app/privacy/types.ts";
import type { ReactNode } from "react";

export interface SetupSelectProps {
  id: string;
  label: string;
  hint?: string;
  icon?: ReactNode;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}

export interface NavigationProps {
  finalAction?: ReactNode;
}
export interface SetupSummaryData {
  language: string;
  engine: string;
  privacy: CurrentPrivacyLevel;
}

export interface CurrentSettingProps {
  icon: ReactNode;
  label: string;
  value: string;
  detail?: string;
}
