export type Sex = "male" | "female";
export type Region = "full_body" | "upper_body" | "lower_body" | "head" | "torso" | "hips" |
  "arms" | "legs" | "feet" | "arm_left" | "arm_right" | "leg_left" | "leg_right" | "foot_left" | "foot_right";
export declare const REGION_LABELS: Readonly<Record<Region, string>>;
export type Tier = "primary" | "secondary" | "stabilizer";
export type Intensity = Tier | number;
export type Highlight = Intensity | {intensity: Intensity; color?: string};
export type DepthMode = "ghost" | "cutaway" | "none";
export interface DepthOptions {
  mode?: DepthMode;
  /** Opacity of unselected muscle layers over a deeper highlight, 0..1. Default 0.28. */
  ghost_opacity?: number;
  /** Opacity of selected covering muscles, 0..1. Defaults to ghost_opacity. */
  highlighted_opacity?: number;
  /** Per-selector overrides take priority over both global settings. */
  opacity_by_id?: Readonly<Record<string, number>>;
}
export interface AnatomyConfig {
  highlights?: Readonly<Record<string, Highlight>>;
  anatomy_grouping?: Readonly<Record<string, "united" | "separated">>;
  internal_muscles?: DepthMode | DepthOptions;
  camera?: {
    framing?: "full_body" | "upper_body" | "torso" | "arm_left" | "arm_right" | "legs";
    auto_frame?: boolean;
    zoom?: number;
    isolate?: false | "auto" | Region;
    hide_regions?: readonly Region[];
    single_symmetric_limb?: boolean;
  };
  styling?: {
    width?: number;
    height?: number;
    silhouette_fill?: string;
    inactive_fill?: string;
    highlight_fill?: string;
    inactive_detail?: "major" | "all";
    palette?: Partial<Record<Tier, string>>;
    gap_px?: number;
    rounding?: number;
    path_precision?: number;
    expose_rectus?: boolean;
    expose_pectoral_origin?: boolean;
    optimize?: boolean;
  };
}
export interface Muscle {
  readonly id: string;
  readonly label: string;
  readonly side: "left" | "right" | "midline";
  readonly layer: "superficial" | "deep";
  readonly part: Region;
  readonly cutaway?: string;
}
export interface Catalog {
  readonly leaves: readonly Muscle[];
  readonly groups: Readonly<Record<string, readonly string[]>>;
  readonly selectors: Readonly<Record<string, readonly string[]>>;
  readonly covers: Readonly<Record<string, readonly string[]>>;
  readonly default_united: readonly string[];
}
export interface ViewMetadata {
  readonly sex: Sex;
  readonly yaw: number;
  readonly pitch: number;
  readonly credit: string;
  readonly license: string;
  readonly source: string;
  readonly cutaway?: string;
  readonly [key: string]: unknown;
}
export interface Precision {
  readonly method: string;
  readonly encoding: string;
  readonly samples_per_unit: number;
  readonly metres_per_sample: number;
  readonly grid_size: readonly [number, number];
  readonly [key: string]: unknown;
}
export interface Projection {
  readonly version: 1 | 2;
  readonly about: ViewMetadata;
  readonly ids: readonly string[];
  readonly taxonomy: Catalog;
  readonly precision?: Precision;
  readonly [key: string]: unknown;
}
export interface SvgNode {
  name: "svg" | "title" | "desc" | "defs" | "path" | "clipPath" | "use" | "g";
  attrs: Record<string, string | number>;
  children?: string | SvgNode[];
}
export interface DrawingOptions {
  prefix?: string;
  react?: boolean;
}
// Server-only TypeScript configurations may exclude lib.dom.
type BrowserElement = typeof globalThis extends {Element: {prototype: infer E}} ? E : never;
type SvgElement = typeof globalThis extends {SVGSVGElement: {prototype: infer E}} ? E : never;
export interface MountedView {
  readonly svg: SvgElement;
  update(config?: AnatomyConfig): SvgElement;
  toSVG(): string;
  destroy(): void;
}
export interface AnatomyView {
  readonly about: ViewMetadata;
  readonly precision?: Precision;
  readonly catalog: Catalog;
  /** Leaf IDs with geometry at any depth in this projection, before styling and framing. */
  readonly drawableIds: readonly string[];
  readonly ids: readonly string[];
  readonly groups: readonly string[];
  readonly leaves: readonly Muscle[];
  readonly supportsIsolation: boolean;
  render(config?: AnatomyConfig): string;
  drawing(config?: AnatomyConfig, options?: DrawingOptions): SvgNode;
  mount(container: BrowserElement, config?: AnatomyConfig): MountedView;
}
export declare function createView(data: unknown): AnatomyView;
export declare function parseView(text: string): AnatomyView;
export type Contour = [number, number, number, number, number, number, number, number[][]];
export declare function decodeContours(data: unknown, options?: {grid?: boolean}): Contour[];
