import {
  ApiErrorBody,
  BlueprintDto,
  Capabilities,
  Progress,
  Me,
  ReportState,
  ResumeDto,
  ResumeSummary,
  SessionDto,
  SessionSummary,
  type BlueprintConfig,
  type Credentials,
  type NewPassword,
  type PasswordReset,
  type ResumeProfile,
  type SessionMode,
} from '@prepvox/shared';
import { z } from 'zod';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const OFFLINE = 'We could not reach PrepVox. Check your connection, then try again.';

export async function rawRequest(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new ApiError(0, 'OFFLINE', OFFLINE);
  }
  if (res.ok) return res;
  const body = ApiErrorBody.safeParse(await res.json().catch(() => null));
  if (body.success) throw new ApiError(res.status, body.data.error.code, body.data.error.message);
  throw new ApiError(res.status, 'OFFLINE', OFFLINE);
}

async function request<T extends z.ZodType>(path: string, schema: T, init?: RequestInit): Promise<z.output<T>> {
  return schema.parse(await (await rawRequest(path, init)).json());
}

export const json = (method: string, body: unknown = {}): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export const api = {
  capabilities: () => request('/capabilities', Capabilities),
  uploadResume: (file: File) => {
    const body = new FormData();
    body.append('file', file);
    return request('/resumes', ResumeDto, { method: 'POST', body });
  },
  pasteResume: (text: string) => request('/resumes', ResumeDto, json('POST', { text })),
  resumes: () => request('/resumes', z.array(ResumeSummary)),
  deleteResume: async (id: string) => void (await rawRequest(`/resumes/${id}`, { method: 'DELETE' })),
  me: () => request('/me', Me),
  register: (body: Credentials) => request('/auth/register', Me, json('POST', body)),
  login: (body: Credentials) => request('/auth/login', Me, json('POST', body)),
  logout: async (everywhere = false) => void (await rawRequest('/auth/logout', json('POST', { everywhere }))),
  changePassword: async (body: NewPassword) => void (await rawRequest('/auth/password', json('POST', body))),
  forgotPassword: async (email: string) => void (await rawRequest('/auth/forgot', json('POST', { email }))),
  verifyEmail: (token: string) => request('/auth/verify', Me, json('POST', { token })),
  resendVerification: async () => void (await rawRequest('/auth/verify/resend', json('POST'))),
  resetPassword: (body: PasswordReset) => request('/auth/reset', Me, json('POST', body)),
  deleteMe: async (password?: string) => void (await rawRequest('/me', json('DELETE', { password }))),
  resume: (id: string) => request(`/resumes/${id}`, ResumeDto),
  saveProfile: (id: string, profile: ResumeProfile) => request(`/resumes/${id}/profile`, ResumeDto, json('PUT', profile)),
  createBlueprint: (resumeId: string, config: BlueprintConfig) =>
    request(`/resumes/${resumeId}/blueprints`, BlueprintDto, json('POST', config)),
  blueprint: (id: string) => request(`/blueprints/${id}`, BlueprintDto),
  createSession: (blueprintId: string, mode: SessionMode) =>
    request(`/blueprints/${blueprintId}/sessions`, SessionDto, json('POST', { mode })),
  session: (id: string) => request(`/sessions/${id}`, SessionDto),
  deleteSession: async (id: string) => void (await rawRequest(`/sessions/${id}`, { method: 'DELETE' })),
  sessions: (after?: string) => request(`/sessions${after ? `?after=${after}` : ''}`, z.array(SessionSummary)),
  progress: () => request('/progress', Progress),
  practice: () => request('/progress/practice', SessionDto, json('POST')),
  ticket: (id: string) => request(`/sessions/${id}/ticket`, z.object({ ticket: z.string() }), json('POST')),
  endSession: (id: string) => request(`/sessions/${id}/end`, SessionDto, json('POST')),
  report: (id: string) => request(`/sessions/${id}/report`, ReportState),
  rescore: async (id: string) => void (await rawRequest(`/sessions/${id}/report/rescore`, json('POST'))),
  createDrill: (id: string, questionNodeId: string) =>
    request(`/sessions/${id}/drills`, SessionDto, json('POST', { questionNodeId })),
};

export function messageOf(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong. Reload the page and try again.';
}
