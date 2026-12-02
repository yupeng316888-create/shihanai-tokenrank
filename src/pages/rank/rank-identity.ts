import type { CreateMemberResponse } from '@shared/api.interface';

export type StoredRankIdentity = CreateMemberResponse;

export const IDENTITY_STORAGE_KEY = 'wenzhou-token-rank-identity';

const isRankIdentity = (value: unknown): value is StoredRankIdentity => {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<StoredRankIdentity>;
  return (
    typeof candidate.memberId === 'string'
    && candidate.memberId.length > 0
    && typeof candidate.displayName === 'string'
    && typeof candidate.manifesto === 'string'
    && typeof candidate.apiKey === 'string'
    && candidate.apiKey.length > 0
  );
};

export const readRankIdentity = (): StoredRankIdentity | null => {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(IDENTITY_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRankIdentity(parsed)) return parsed;
  } catch {
    // remove corrupt storage entry
  }
  window.localStorage.removeItem(IDENTITY_STORAGE_KEY);
  return null;
};

export const writeRankIdentity = (identity: StoredRankIdentity): void => {
  window.localStorage.setItem(IDENTITY_STORAGE_KEY, JSON.stringify(identity));
};

export const clearRankIdentity = (): void => {
  window.localStorage.removeItem(IDENTITY_STORAGE_KEY);
};
