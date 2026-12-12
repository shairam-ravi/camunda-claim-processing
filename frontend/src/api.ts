// Typed client for the claims backend. Every call sends the acting user as X-User (U-1, DEC-5).

export type Role = 'ADMIN' | 'HANDLER';
export interface User { username: string; displayName: string; role: Role }

export interface Task {
  key: number;
  elementId: string;
  name: string;
  assignee: string | null;
  candidateGroups: string[];
  processInstanceKey: number;
  createdAt: string | null;
  requestId: string | null;
  claimId: string | null;
}

export interface RequestView {
  referenceNo: string; channel: string; sender: string; subject: string | null; status: string;
  needsReview: boolean; triagedBy: string | null; approvedCount: number | null; rejectedCount: number | null;
}

export interface ClaimView {
  id: number; claimNumber: string; claimType: string; claimantName: string; claimantRef: string | null;
  amount: number; currency: string; incidentDate: string | null; description: string | null; status: string;
  duplicateOf: number | null; routingMode: string | null; assignee: string | null; slaBreached: boolean;
  decision: string | null; decisionReason: string | null; decidedBy: string | null; defaultSla: string;
}

export interface TaskDetail { task: Task; request: RequestView; claims: ClaimView[] }

export interface RequestSummary {
  referenceNo: string; channel: string; sender: string; subject: string | null; status: string;
  needsReview: boolean; receivedAt: string; claimCount: number; triagedBy: string | null;
  approvedCount: number | null; rejectedCount: number | null;
}

export interface Notification {
  id: number; recipient: string; type: string; ref: string; taskKey: number | null; message: string;
  createdAt: string; readAt: string | null;
}

export interface RouteInput { claimId: number; mode: 'AUTO' | 'MANUAL'; assignee?: string; slaDuration?: string }

export interface IntakeResult { referenceNo: string; duplicate: boolean; claimCount: number }

export const TASK = {
  TRIAGE: 'Task_triageClaims',
  VERIFY: 'Task_verifyClaim',
  REVIEW: 'Task_reviewClaim',
  APPROVE_OUTCOME: 'Task_approveOutcome',
} as const;

const USER_KEY = 'claims.actingUser';
export const actingUser = {
  get: (): string | null => localStorage.getItem(USER_KEY),
  set: (username: string) => localStorage.setItem(USER_KEY, username),
};

/** A failed call, with the backend's problem detail as the message. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const user = actingUser.get();
  if (user) headers.set('X-User', user);
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const problem = await res.json();
      detail = problem.detail ?? problem.title ?? detail;
    } catch {
      // not a problem response
    }
    throw new ApiError(res.status, detail || `HTTP ${res.status}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const post = <T = void>(path: string, body?: unknown) =>
  call<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

export const api = {
  users: () => call<User[]>('/api/users'),
  requests: () => call<RequestSummary[]>('/api/requests'),
  upload: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return call<IntakeResult>('/api/requests', { method: 'POST', body: form });
  },
  simulateEmail: (messageId: string, csv: string) => {
    const form = new FormData();
    form.append('from', 'claims@partner.example.com');
    form.append('messageId', messageId);
    form.append('subject', 'Claims batch');
    form.append('body', 'Please process the attached claims.');
    form.append('attachments', new Blob([csv], { type: 'text/csv' }), 'claims.csv');
    return call<IntakeResult>('/api/dev/simulated-email', { method: 'POST', body: form });
  },
  cancelRequest: (ref: string) => post(`/api/requests/${encodeURIComponent(ref)}/cancel`),
  tasks: (scope: 'mine' | 'all') => call<Task[]>(`/api/tasks?scope=${scope}`),
  task: (key: number) => call<TaskDetail>(`/api/tasks/${key}`),
  claimTask: (key: number) => post(`/api/tasks/${key}/claim`),
  assignTask: (key: number, assignee: string) => post(`/api/tasks/${key}/assign`, { assignee }),
  completeTask: (key: number, body: { routes?: RouteInput[]; decision?: string; reason?: string }) =>
    post(`/api/tasks/${key}/complete`, body),
  notifications: (afterId: number) => call<Notification[]>(`/api/notifications?afterId=${afterId}`),
};
