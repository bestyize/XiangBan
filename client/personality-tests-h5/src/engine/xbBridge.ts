export interface XbSafeArea {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface XbCapsule {
  top: number;
  right: number;
  width: number;
  height: number;
}

export interface XbInfo {
  platform?: 'android' | 'ios' | 'desktop' | 'web' | string;
  orientation?: string;
  safeArea?: XbSafeArea;
  capsule?: XbCapsule;
  theme?: 'light' | 'dark' | string;
  locale?: string;
  query?: Record<string, string>;
  legacySave?: unknown;
  sdkVersion?: string;
}

export interface XbSDK {
  info?: XbInfo;
  ready?: () => void;
  on?: (name: string, fn: (data?: unknown) => void) => void;
  off?: (name: string, fn: (data?: unknown) => void) => void;
  can?: (capability: string) => boolean;
  exit?: () => void;
  storage?: {
    get: (key: string) => Promise<unknown>;
    set: (key: string, value: unknown) => Promise<void>;
    remove: (key: string) => Promise<void>;
    keys?: () => Promise<string[]>;
  };
  haptics?: {
    impact: (style: 'light' | 'medium' | 'heavy') => Promise<void> | void;
    notify?: (type: 'success' | 'warning' | 'error') => Promise<void> | void;
  };
  share?: (payload: {
    title?: string;
    text?: string;
    image?: string;
    query?: Record<string, string>;
  }) => Promise<void>;
  clipboard?: {
    writeText: (text: string) => Promise<void>;
  };
  files?: {
    save: (payload: { name: string; mime: string; data: ArrayBuffer | Uint8Array | string }) => Promise<void>;
  };
}

declare global {
  interface Window {
    xb?: XbSDK;
  }
}

let readyNotified = false;

export function getXb(): XbSDK | null {
  if (typeof window === 'undefined') return null;
  return window.xb && typeof window.xb === 'object' ? window.xb : null;
}

export function isXiaobanHost(): boolean {
  const xb = getXb();
  return Boolean(xb && typeof xb.ready === 'function');
}

export function xbCan(capability: string): boolean {
  const xb = getXb();
  if (!xb || typeof xb.can !== 'function') return false;
  try {
    return Boolean(xb.can(capability));
  } catch {
    return false;
  }
}

export function notifyXbReady(): void {
  if (readyNotified) return;
  const xb = getXb();
  if (!xb || typeof xb.ready !== 'function') return;
  readyNotified = true;
  try {
    xb.ready();
  } catch {
    // ignore host errors
  }
}

export function getXbQuery(): Record<string, string> {
  const q = getXb()?.info?.query;
  if (!q || typeof q !== 'object') return {};
  return q;
}

export function applyXbSafeAreaVars(): void {
  if (typeof document === 'undefined') return;
  const xb = getXb();
  if (!xb?.info) return;
  const root = document.documentElement;
  const sa = xb.info.safeArea;
  if (sa) {
    root.style.setProperty('--xb-safe-top', `${Math.max(0, Number(sa.top) || 0)}px`);
    root.style.setProperty('--xb-safe-right', `${Math.max(0, Number(sa.right) || 0)}px`);
    root.style.setProperty('--xb-safe-bottom', `${Math.max(0, Number(sa.bottom) || 0)}px`);
    root.style.setProperty('--xb-safe-left', `${Math.max(0, Number(sa.left) || 0)}px`);
  }
  const cap = xb.info.capsule;
  if (cap) {
    root.style.setProperty('--xb-capsule-top', `${Math.max(0, Number(cap.top) || 0)}px`);
    root.style.setProperty('--xb-capsule-right', `${Math.max(0, Number(cap.right) || 0)}px`);
    root.style.setProperty('--xb-capsule-width', `${Math.max(0, Number(cap.width) || 0)}px`);
    root.style.setProperty('--xb-capsule-height', `${Math.max(0, Number(cap.height) || 0)}px`);
  }
}

export function xbHapticImpact(style: 'light' | 'medium' | 'heavy' = 'light'): void {
  if (!xbCan('haptics')) return;
  try {
    void getXb()?.haptics?.impact?.(style);
  } catch {
    // ignore
  }
}

export function xbHapticNotify(type: 'success' | 'warning' | 'error' = 'success'): void {
  if (!xbCan('haptics')) return;
  try {
    void getXb()?.haptics?.notify?.(type);
  } catch {
    // ignore
  }
}

export async function xbStorageGet(key: string): Promise<string | null> {
  const storage = getXb()?.storage;
  if (!storage || typeof storage.get !== 'function') return null;
  try {
    const val = await storage.get(key);
    if (val === null || val === undefined) return null;
    return typeof val === 'string' ? val : JSON.stringify(val);
  } catch {
    return null;
  }
}

export function xbStorageSet(key: string, value: string): void {
  const storage = getXb()?.storage;
  if (!storage || typeof storage.set !== 'function') return;
  try {
    void storage.set(key, value).catch(() => {});
  } catch {
    // ignore
  }
}

export function xbStorageRemove(key: string): void {
  const storage = getXb()?.storage;
  if (!storage || typeof storage.remove !== 'function') return;
  try {
    void storage.remove(key).catch(() => {});
  } catch {
    // ignore
  }
}

export async function xbCopyText(text: string): Promise<boolean> {
  if (!xbCan('clipboard')) return false;
  const clip = getXb()?.clipboard;
  if (!clip || typeof clip.writeText !== 'function') return false;
  try {
    await clip.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export async function xbSavePngDataUrl(filename: string, dataUrl: string): Promise<boolean> {
  if (!xbCan('files')) return false;
  const files = getXb()?.files;
  if (!files || typeof files.save !== 'function') return false;
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return false;
    const binary = atob(dataUrl.slice(commaIdx + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    await files.save({
      name: filename,
      mime: 'image/png',
      data: bytes
    });
    return true;
  } catch {
    return false;
  }
}

export async function xbShare(payload: {
  title: string;
  text: string;
  imageDataUrl?: string;
  query?: Record<string, string>;
}): Promise<'shared' | 'unsupported' | 'failed'> {
  if (!xbCan('share')) return 'unsupported';
  const shareFn = getXb()?.share;
  if (typeof shareFn !== 'function') return 'unsupported';
  try {
    const safeText = payload.text.trim().slice(0, 60);
    await shareFn({
      title: payload.title.trim().slice(0, 32),
      text: safeText,
      image: payload.imageDataUrl,
      query: payload.query
    });
    return 'shared';
  } catch {
    return 'failed';
  }
}
