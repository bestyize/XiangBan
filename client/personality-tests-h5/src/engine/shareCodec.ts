import type { EvaluatedResult, PeerPayload, TestDefinition, TestId } from './types.ts';

export type AuthRouteMode = 'code' | 'pwd' | 'register' | 'reset';

export type RouteView =
  | { name: 'home' }
  | { name: 'quiz'; testId: TestId; peer?: PeerPayload }
  | { name: 'result'; testId: TestId; peer?: PeerPayload }
  | { name: 'compat'; testId: TestId; peer?: PeerPayload }
  | { name: 'archive' }
  | { name: 'mine' }
  | { name: 'auth'; mode?: AuthRouteMode };

const VALID_IDS = new Set<TestId>([
  'sbti',
  'pantone',
  'animal',
  'manual',
  'checkup',
  'classic16',
  'ingredients',
  'xianxia',
  'rpg',
  'bigfive',
  'attachment',
  'darktriad'
]);

export function encodePeerShareUrl(
  baseUrl: string,
  test: TestDefinition,
  result: EvaluatedResult,
  nickname: string
): string {
  const vec = test.dimensions
    .slice(0, 4)
    .map((d) => Math.round(result.scores[d.id] ?? 50))
    .join('-');
  const params = new URLSearchParams();
  params.set('peer', result.profileCode);
  params.set('pn', nickname.trim().slice(0, 10) || '你的好友');
  params.set('v', vec);
  const cleanBase = baseUrl.split('#')[0];
  return `${cleanBase}#/t/${test.id}?${params.toString()}`;
}

export function decodePeerFromQuery(
  test: TestDefinition,
  query: URLSearchParams
): PeerPayload | undefined {
  const code = query.get('peer');
  if (!code) return undefined;
  const name = (query.get('pn') || '你的好友').slice(0, 12);
  const rawVec = (query.get('v') || '').split('-').map((s) => Number.parseInt(s, 10));
  const scores: Record<string, number> = {};
  test.dimensions.slice(0, 4).forEach((d, idx) => {
    const val = rawVec[idx];
    scores[d.id] = Number.isFinite(val) ? Math.max(5, Math.min(99, val)) : 50;
  });
  return {
    testId: test.id,
    profileCode: code,
    name,
    scores
  };
}

export function parseHashRoute(
  hash: string,
  findTest: (id: TestId) => TestDefinition | undefined
): RouteView {
  const clean = (hash || '').replace(/^#\/?/, '');
  if (!clean) return { name: 'home' };

  const [pathPart, queryPart = ''] = clean.split('?');
  const segs = pathPart.split('/').filter(Boolean);
  const query = new URLSearchParams(queryPart);

  if (segs[0] === 'archive') return { name: 'archive' };
  if (segs[0] === 'mine') return { name: 'mine' };
  if (segs[0] === 'auth') {
    const m = query.get('mode');
    const mode: AuthRouteMode | undefined =
      m === 'code' || m === 'pwd' || m === 'register' || m === 'reset' ? m : undefined;
    return mode ? { name: 'auth', mode } : { name: 'auth' };
  }

  if ((segs[0] === 't' || segs[0] === 'result' || segs[0] === 'compat') && segs[1]) {
    const id = segs[1] as TestId;
    if (!VALID_IDS.has(id)) return { name: 'home' };
    const test = findTest(id);
    const peer = test ? decodePeerFromQuery(test, query) : undefined;
    if (segs[0] === 't') return { name: 'quiz', testId: id, peer };
    if (segs[0] === 'result') return { name: 'result', testId: id, peer };
    return { name: 'compat', testId: id, peer };
  }

  return { name: 'home' };
}

export function buildHashPath(view: RouteView): string {
  if (view.name === 'home') return '#/';
  if (view.name === 'archive') return '#/archive';
  if (view.name === 'mine') return '#/mine';
  if (view.name === 'auth') return view.mode ? `#/auth?mode=${view.mode}` : '#/auth';
  const prefix =
    view.name === 'quiz' ? 't' : view.name === 'result' ? 'result' : 'compat';
  if (!view.peer) return `#/${prefix}/${view.testId}`;
  const params = new URLSearchParams();
  params.set('peer', view.peer.profileCode);
  params.set('pn', view.peer.name);
  const vals = Object.values(view.peer.scores)
    .slice(0, 4)
    .map((n) => Math.round(n))
    .join('-');
  if (vals) params.set('v', vals);
  return `#/${prefix}/${view.testId}?${params.toString()}`;
}

/**
 * 构造符合小伴 V2 规范（键值仅限字母、数字、-、_，总长 <= 1KB）的双人合盘 query 参数
 */
export function encodePeerQueryForXb(
  test: TestDefinition,
  result: EvaluatedResult
): Record<string, string> {
  const vec = test.dimensions
    .slice(0, 4)
    .map((d) => Math.round(result.scores[d.id] ?? 50))
    .join('-');
  const safeCode = result.profileCode.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'P1';
  return {
    t: test.id,
    p: safeCode,
    v: vec
  };
}

/**
 * 从小伴 V2 宿主注入的 xb.info.query 解析双人合盘落地路由
 */
export function parseXbQueryRoute(
  query: Record<string, string> | undefined,
  findTest: (id: TestId) => TestDefinition | undefined
): RouteView | null {
  if (!query || !query.t) return null;
  const id = query.t as TestId;
  if (!VALID_IDS.has(id)) return null;
  const test = findTest(id);
  if (!test) return null;
  if (!query.p) {
    return { name: 'quiz', testId: id };
  }
  const params = new URLSearchParams();
  params.set('peer', query.p);
  params.set('pn', '小伴好友');
  if (query.v) params.set('v', query.v);
  const peer = decodePeerFromQuery(test, params);
  return { name: 'quiz', testId: id, peer };
}
