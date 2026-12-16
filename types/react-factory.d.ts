import type * as React from "react";
import type {AnatomyConfig, AnatomyView} from "./core.mjs";
export interface AnatomyProps {
  view: string | AnatomyView;
  config?: AnatomyConfig;
  style?: React.CSSProperties;
  className?: string;
  "aria-label"?: string;
  loading?: React.ReactNode;
  fallback?: React.ReactNode;
  onError?: (error: Error) => void;
  onMuscleHover?: (id: string | null) => void;
}
export declare function createAnatomyComponent(
  react: typeof React,
  loadView: (name: string) => AnatomyView | Promise<AnatomyView>
): React.ComponentType<AnatomyProps>;
