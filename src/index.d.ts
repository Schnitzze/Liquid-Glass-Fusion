export type PresetName = 'auto' | 'default' | 'regular' | 'clear' | 'thick' | 'prism' | 'liquid' | 'apple' | 'subtle' | 'tinted' | 'crystal';
export type Role = 'auto' | 'button' | 'toggle' | 'badge' | 'navbar' | 'tabbar' | 'toolbar' | 'card' | 'panel' | 'sheet' | 'menu' | 'lens';

export interface GlassParams {
  ior: number; thickness: number; bezel: number; base: number; refr: number; profile: 0 | 1 | 2;
  disp: number; dispN: number; frost: number; sat: number; bright: number;
  tint: string; tintA: number; lightAngle: number;
  rimI: number; rimW: number; rimFar: number;
  glareI: number; glareR: number; glareConv: number; glareFar: number; fresnel: number;
  shadowA: number; shadowR: number; shadowY: number; contact: number;
  noInvert: boolean; mergeK: number; cornerN: number; adapt: number; veil: number; zoom: number;
  interactive: boolean; maxDpr: number;
}

/** `opacity` (0 clear … 1 frosted) is accepted by params/set() and sets frost + veil together. */
export type ParamsInput = Partial<GlassParams> & { opacity?: number };

export interface DragOptions {
  bounds?: 'container' | 'parent' | 'window' | string | Element | false;
  inertia?: boolean; snapBack?: boolean; axis?: 'x' | 'y' | null;
  snap?: Array<{ x: number; y: number }> | null;
}

export interface AddOptions extends Partial<GlassParams> {
  /** Start dematerialized; reveal with show() or morph(). */
  hidden?: boolean;
  /** Solid at rest, glass while pressed (slider / switch knobs). CSS gets --lg-lift (0..1). */
  lift?: boolean;
  /** Scale thickness, lensing and shadow with element size (default true). */
  sizeAdapt?: boolean;
  role?: Role;
  surface?: 'photo' | 'video' | 'gradient' | 'map' | '3d' | 'text' | 'ui' | 'list' | 'solid';
  busyness?: number;
  emphasis?: 'subtle' | 'normal' | 'showcase';
  tone?: 'light' | 'dark';
  radius?: number;
  group?: number;
  draggable?: boolean | DragOptions;
  jelly?: number;
  pressScale?: number;
}

export interface CreateOptions {
  background?: string | HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | { colors: string[] };
  container?: string | HTMLElement;
  engine?: 'webgl' | 'dom';
  preset?: PresetName;
  params?: ParamsInput;
  /** 'firm' (default): no jelly, no press zoom, critically damped tab bar. 'liquid': springy jelly. */
  motion?: 'firm' | 'liquid';
  liveBackground?: boolean; adaptiveQuality?: boolean;
  respectReducedTransparency?: boolean;
  respectContrast?: boolean;
}

export interface TabBarController { select(index: number, animate?: boolean): void; destroy(): void; }

export interface LiquidGlassInstance {
  readonly engine: 'webgl' | 'dom' | 'dom-fallback';
  readonly params: GlassParams;
  add(target: string | Element | Iterable<Element>, options?: AddOptions): this;
  remove(target: string | Element | Iterable<Element>): this;
  set(params: ParamsInput): this;
  opacity(v: number): this;
  /** Materialize in / out (lensing ramps, no plain fade). */
  show(target: string | Element | Iterable<Element>): this;
  hide(target: string | Element | Iterable<Element>): this;
  /** Morph one glass element into another (button to menu). */
  morph(from: string | Element, to: string | Element, options?: { open?: boolean; duration?: number }): Promise<void>;
  tabbar(target: string | Element, options?: Record<string, unknown>): TabBarController | null;
  moveTo(target: string | Element, x: number, y: number, animate?: boolean): this;
  destroy(): void;
}

export interface LiquidGlassAPI {
  version: string;
  create(options?: CreateOptions): LiquidGlassInstance;
  recommend(scene: Record<string, unknown>): { preset: PresetName; params: Partial<GlassParams>; [k: string]: unknown };
  presets: Record<Exclude<PresetName, 'auto'>, Partial<GlassParams>>;
  defaults: GlassParams;
  supports: { webgl2: boolean; svgBackdrop: boolean };
  useWasm(baker: ((w: number, h: number, r: number, params: Float32Array) => { W: number; H: number; scale: number; disp: Uint8ClampedArray; spec: Uint8ClampedArray; shade: Uint8ClampedArray }) | null): boolean;
  readonly wasm: boolean;
  bake(w: number, h: number, r: number, params?: Partial<GlassParams>): { W: number; H: number; dispURL: string; specURL: string; shadeURL: string; scale: number };
}

declare const LiquidGlass: LiquidGlassAPI;
export default LiquidGlass;
export declare const create: LiquidGlassAPI['create'];
export declare const recommend: LiquidGlassAPI['recommend'];
export declare const presets: LiquidGlassAPI['presets'];
export declare const defaults: LiquidGlassAPI['defaults'];
export declare const supports: LiquidGlassAPI['supports'];
export declare const version: string;
