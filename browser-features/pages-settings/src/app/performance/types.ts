export interface NumberFieldProps {
  id: string;
  label: string;
  value: number;
  min: number;
  disabled: boolean;
  onCommit: (value: number) => void;
}

/** A feature the Performance page can leave out of the browser window. */
export type HeavyFeatureId =
  | "split-view"
  | "tab-stacks"
  | "mouse-gesture"
  | "pwa"
  | "qr-code-generator";

export interface HeavyFeature {
  id: HeavyFeatureId;
  /** The loader's key for the feature's module. */
  module: string;
}

/** The loader's module lists, as in `noraneko.features.enabled`. */
export interface FeatureModules {
  common: string[];
  static: string[];
}
