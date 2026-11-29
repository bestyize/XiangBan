/** Public protocol 2 API. Optional capabilities vary by host; check xb.can() before using them. */
type XbJson = null | boolean | number | string | XbJson[] | { [key: string]: XbJson };
type XbEvent = 'show' | 'hide' | 'safearea' | 'orientation' | 'theme';
type XbCapability = 'haptics' | 'share' | 'clipboard' | 'screen' | 'notify' | 'profile'
  | 'camera' | 'microphone' | 'contacts' | 'files' | 'windows' | 'pointer';
type XbErrorCode = 'unsupported' | 'not-declared' | 'denied' | 'gesture' | 'invalid'
  | 'quota' | 'busy' | 'login';
type XbSafeArea = { top: number; right: number; bottom: number; left: number };
type XbCapsule = { top: number; right: number; width: number; height: number };
type XbInfo = {
  readonly platform: 'android' | 'ios' | 'desktop' | 'web';
  readonly orientation: 'portrait' | 'landscape';
  readonly safeArea: Readonly<XbSafeArea>;
  readonly capsule: Readonly<XbCapsule>;
  readonly theme: 'light' | 'dark';
  readonly locale: string;
  readonly query: Readonly<Record<string, string>>;
  readonly legacySave: XbJson;
  readonly sdkVersion: string;
};
type XbListener = (payload?: unknown) => void;
interface Xb {
  readonly info: XbInfo;
  ready(): void;
  on(name: XbEvent, listener: XbListener): void;
  off(name: XbEvent, listener: XbListener): void;
  can(name: XbCapability): boolean;
  exit(): Promise<unknown>;
  storage: {
    get<T extends XbJson = XbJson>(key: string): Promise<T | null>;
    set(key: string, value: XbJson): Promise<unknown>;
    remove(key: string): Promise<unknown>;
    keys(): Promise<string[]>;
  };
  game?: {
    start(): Promise<unknown>;
    progress(value: { score: number }): Promise<unknown>;
    result(value: { score: number }): Promise<unknown>;
  };
  haptics?: {
    impact(kind: 'light' | 'medium' | 'heavy'): Promise<unknown>;
    notify(kind: 'success' | 'warning' | 'error'): Promise<unknown>;
  };
  share?(value: { title: string; text?: string; image?: string; query?: Record<string, string> }): Promise<unknown>;
  clipboard?: { writeText(value: string): Promise<unknown> };
  screen?: { keepOn(active: boolean): Promise<unknown> };
  notify?: {
    schedule(value: { id: string; at: number; title: string; body: string; repeat?: 'daily' }): Promise<unknown>;
    cancel(id: string): Promise<unknown>;
    list(): Promise<unknown[]>;
  };
  user?: { profile(): Promise<{ openId: string; nickname?: string; avatar?: string }> };
  contacts?: {
    pick(value: { multiple?: boolean; fields: Array<'name' | 'phone' | 'email'> }): Promise<unknown>;
  };
  files?: { save(value: { name: string; mime: string; data: unknown }): Promise<unknown> };
}
declare const xb: Xb;
interface Window { readonly xb: Xb; }
