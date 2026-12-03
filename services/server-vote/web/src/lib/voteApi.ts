import { ensureFreshToken, persistSession, type AuthSession } from './accountApi';
import { getVisitorId } from './analytics';

export type PollType = 'single' | 'pk' | 'multi' | 'rating';
export type FeedView = 'all' | 'official' | 'community' | 'voted';
export type FeedSort = 'featured' | 'hot' | 'discussed' | 'closing';
export type CommentSort = 'likes' | 'latest';

export interface PollRules {
  blindUntilVote: boolean;
  editable: boolean;
  anonymous: boolean;
  allowCustomOption: boolean;
  requireAuth: boolean;
}

export interface PollSummary {
  id: string;
  issueNo: string | null;
  pinned: boolean;
  source: 'official' | 'community';
  author: string;
  type: PollType;
  maxSelect: number;
  status: 'open' | 'closed';
  closesAt: number | null;
  createdAt: number;
  title: string;
  desc: string;
  rules: PollRules;
  optionCount: number;
  totalVotes: number;
  commentCount: number;
  likes: number;
  liked: boolean;
  userVoted: boolean;
  pkRatio: [number, number] | null;
}

export interface PollOption {
  id: string;
  label: string;
  votes: number | null;
  avg: number | null;
  ratingCount: number | null;
}

export interface CommentItem {
  id: string;
  author: string;
  quote: string | null;
  text: string;
  likes: number;
  liked: boolean;
  createdAt: number;
}

export interface PollDetail {
  id: string;
  issueNo: string | null;
  pinned: boolean;
  source: 'official' | 'community';
  author: string;
  type: PollType;
  maxSelect: number;
  status: 'open' | 'closed';
  closesAt: number | null;
  createdAt: number;
  title: string;
  desc: string;
  rules: PollRules;
  totalVotes: number;
  likes: number;
  liked: boolean;
  userVoted: boolean;
  userVote: string | string[] | Record<string, number> | null;
  changedCount: number;
  resultsVisible: boolean;
  options: PollOption[];
  comments: CommentItem[];
}

export interface ProposalItem {
  id: string;
  title: string;
  desc: string;
  author: string;
  votes: number;
  upvoted: boolean;
  createdAt: number;
}

export interface AppRuntimeConfig {
  public_base_url: string;
  account_api_base: string;
  account_client_id: string;
}

export interface ApiError extends Error {
  status?: number;
  code?: string;
}

async function buildHeaders(
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Visitor-Id': getVisitorId(),
  };
  if (session) {
    try {
      const fresh = await ensureFreshToken(session);
      if (fresh !== session) onSessionUpdate?.(fresh);
      headers.Authorization = `Bearer ${fresh.accessToken}`;
      if (fresh.user?.username) {
        headers['X-User-Name'] = encodeURIComponent(fresh.user.username);
      }
    } catch {
      persistSession(null);
      onSessionUpdate?.(null);
    }
  }
  return headers;
}

async function req<T>(
  path: string,
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
  init: RequestInit = {},
): Promise<T> {
  const headers = await buildHeaders(session, onSessionUpdate);
  const res = await fetch(path, {
    ...init,
    headers: { ...headers, ...(init.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(
      typeof data?.message === 'string' ? data.message : `请求失败 (${res.status})`,
    ) as ApiError;
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }
  return data as T;
}

export async function fetchRuntimeConfig(): Promise<AppRuntimeConfig> {
  const res = await fetch('/api/config');
  if (!res.ok) {
    return {
      public_base_url: location.origin,
      account_api_base: '/account-api',
      account_client_id: 'xiaban-web',
    };
  }
  return (await res.json()) as AppRuntimeConfig;
}

export async function listPolls(
  params: { view: FeedView; q: string; sort: FeedSort },
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
): Promise<PollSummary[]> {
  const sp = new URLSearchParams({
    view: params.view,
    q: params.q,
    sort: params.sort,
  });
  const data = await req<{ items: PollSummary[] }>(`/api/polls?${sp}`, session, onSessionUpdate);
  return data.items;
}

export async function getPollDetail(
  id: string,
  commentSort: CommentSort,
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
): Promise<PollDetail> {
  const data = await req<{ poll: PollDetail }>(
    `/api/polls/${encodeURIComponent(id)}?comment_sort=${commentSort}`,
    session,
    onSessionUpdate,
  );
  return data.poll;
}

export async function createPoll(
  payload: {
    type: PollType;
    title: string;
    desc: string;
    deadlineHours: number;
    maxSelect?: number;
    options: string[];
    rules: PollRules;
  },
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
): Promise<PollDetail> {
  const data = await req<{ poll: PollDetail }>('/api/polls', session, onSessionUpdate, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.poll;
}

export async function castVote(
  id: string,
  choice: string | string[] | Record<string, number>,
  commentSort: CommentSort,
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
): Promise<PollDetail> {
  const data = await req<{ poll: PollDetail }>(
    `/api/polls/${encodeURIComponent(id)}/vote?comment_sort=${commentSort}`,
    session,
    onSessionUpdate,
    {
      method: 'POST',
      body: JSON.stringify({ choice }),
    },
  );
  return data.poll;
}

export async function addCustomOption(
  id: string,
  label: string,
  commentSort: CommentSort,
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
): Promise<PollDetail> {
  const data = await req<{ poll: PollDetail }>(
    `/api/polls/${encodeURIComponent(id)}/options?comment_sort=${commentSort}`,
    session,
    onSessionUpdate,
    {
      method: 'POST',
      body: JSON.stringify({ label }),
    },
  );
  return data.poll;
}

export async function togglePollLike(
  id: string,
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
): Promise<{ likes: number; liked: boolean }> {
  return req(`/api/polls/${encodeURIComponent(id)}/like`, session, onSessionUpdate, {
    method: 'POST',
  });
}

export async function postComment(
  id: string,
  text: string,
  quote: string | null,
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
): Promise<CommentItem> {
  const data = await req<{ comment: CommentItem }>(
    `/api/polls/${encodeURIComponent(id)}/comments`,
    session,
    onSessionUpdate,
    {
      method: 'POST',
      body: JSON.stringify({ text, quote }),
    },
  );
  return data.comment;
}

export async function toggleCommentLike(
  commentId: string,
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
): Promise<{ likes: number; liked: boolean }> {
  return req(`/api/comments/${encodeURIComponent(commentId)}/like`, session, onSessionUpdate, {
    method: 'POST',
  });
}

export async function listProposals(
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
): Promise<ProposalItem[]> {
  const data = await req<{ items: ProposalItem[] }>('/api/proposals', session, onSessionUpdate);
  return data.items;
}

export async function createProposal(
  title: string,
  desc: string,
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
): Promise<ProposalItem> {
  const data = await req<{ proposal: ProposalItem }>('/api/proposals', session, onSessionUpdate, {
    method: 'POST',
    body: JSON.stringify({ title, desc }),
  });
  return data.proposal;
}

export async function toggleProposalUpvote(
  id: string,
  session: AuthSession | null,
  onSessionUpdate?: (next: AuthSession | null) => void,
): Promise<{ votes: number; upvoted: boolean }> {
  return req(`/api/proposals/${encodeURIComponent(id)}/upvote`, session, onSessionUpdate, {
    method: 'POST',
  });
}
