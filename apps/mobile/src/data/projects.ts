import { type ProjectSummary, accessibleProjectsResponseSchema } from '@erp/shared';
import { DEMO_PROJECTS } from '@erp/shared/demo';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { isDemoMode } from '@/lib/demo';
import { useStore } from '@/lib/store';
import { sessionStore, sessionToken } from '@/state/session';

/**
 * Where the app gets the user's sites. A real sign-in asks the API, which answers with only the
 * projects assigned to the user (all of them for Admin and Director). The local demo session has
 * no server, so it uses the demo list. Phase 28 caches the list on the phone for offline use.
 */
export interface ProjectsSource {
  list(): Promise<ProjectSummary[]>;
}

export const demoProjectsSource: ProjectsSource = {
  list: () => Promise.resolve(isDemoMode() ? [...DEMO_PROJECTS] : []),
};

export const sessionProjectsSource: ProjectsSource = {
  list: () =>
    sessionStore.get()?.demo
      ? demoProjectsSource.list()
      : apiFetch('/access/projects', {
          token: sessionToken(),
          schema: accessibleProjectsResponseSchema,
        }),
};

let activeSource: ProjectsSource = sessionProjectsSource;

/** Tests use this to simulate slow, failing or empty sources. */
export function setProjectsSource(source: ProjectsSource): void {
  activeSource = source;
}

export type ProjectsResult =
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'success'; data: ProjectSummary[] };

export function useProjects(): ProjectsResult {
  // Ask again when someone else signs in on this phone.
  const who = useStore(sessionStore)?.me?.user.id ?? 'demo';
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<
    | { attempt: number; who: string; data: ProjectSummary[] }
    | { attempt: number; who: string; error: true }
    | null
  >(null);
  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  useEffect(() => {
    let live = true;
    activeSource.list().then(
      (data) => live && setResult({ attempt, who, data }),
      () => live && setResult({ attempt, who, error: true }),
    );
    return () => {
      live = false;
    };
  }, [attempt, who]);

  // A result from an earlier attempt means a retry is in flight: show loading again.
  // (or the list of someone who signed in before).
  if (!result || result.attempt !== attempt || result.who !== who) return { status: 'loading' };
  if ('error' in result) return { status: 'error', retry };
  return { status: 'success', data: result.data };
}
