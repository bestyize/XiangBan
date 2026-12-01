export interface PublicConfig {
  account_issuer: string;
  account_client_id: string;
  portal_url: string;
  wildcard_domain: string | null;
  max_upload_mb: number;
  apk_export_enabled: boolean;
}

export interface PublishedWork {
  slug: string;
  name: string;
  url: string;
  has_password: boolean;
  expires_at: number | null;
  file_count: number;
  total_bytes: number;
}

export interface RecentWorkItem {
  slug: string;
  name: string;
  url: string;
  createdAt: number;
}

const RECENT_KEY = 'xb_works_cloud_recent_v1';

export async function fetchPublicConfig(): Promise<PublicConfig> {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) throw new Error('config failed');
    return (await res.json()) as PublicConfig;
  } catch {
    return {
      account_issuer: 'https://account.xiangban.xyz',
      account_client_id: 'xiaban-web',
      portal_url: 'https://xiaban.xyz',
      wildcard_domain: null,
      max_upload_mb: 50,
      apk_export_enabled: false,
    };
  }
}

export async function uploadWorkFile(params: {
  file: File;
  expire: '7d' | '30d' | 'forever';
  password: string;
  accessToken: string;
}): Promise<PublishedWork> {
  const form = new FormData();
  form.append('file', params.file, params.file.name);
  form.append('expire', params.expire);
  if (params.password.trim()) {
    form.append('password', params.password.trim());
  }

  const res = await fetch('/api/works', {
    method: 'POST',
    headers: { Authorization: `Bearer ${params.accessToken}` },
    body: form,
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(typeof data?.message === 'string' ? data.message : `发布失败 (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return (await res.json()) as PublishedWork;
}

export async function exportAndroidApk(params: {
  slug?: string;
  file?: File;
  appName: string;
  orientation: 'portrait' | 'landscape';
  accessToken: string;
}): Promise<{ blob: Blob; filename: string }> {
  const form = new FormData();
  if (params.slug) {
    form.append('slug', params.slug);
  } else if (params.file) {
    form.append('file', params.file, params.file.name);
  }
  form.append('app_name', params.appName.trim());
  form.append('orientation', params.orientation);

  const res = await fetch('/api/apk/export', {
    method: 'POST',
    headers: { Authorization: `Bearer ${params.accessToken}` },
    body: form,
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(typeof data?.message === 'string' ? data.message : `导出 APK 失败 (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match?.[1] || `${params.slug || 'xiaoban-work'}.apk`;
  const blob = await res.blob();
  return { blob, filename };
}

export function loadRecentWorks(): RecentWorkItem[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.slice(0, 3) : [];
  } catch {
    return [];
  }
}

export function pushRecentWork(item: RecentWorkItem): RecentWorkItem[] {
  const prev = loadRecentWorks().filter((x) => x.slug !== item.slug);
  const next = [item, ...prev].slice(0, 3);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}

export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
