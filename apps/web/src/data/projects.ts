import {
  type ProjectSummary,
  accessibleProjectsResponseSchema,
  projectSummarySchema,
} from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { DEMO_PROJECTS } from '@erp/shared/demo';
import { apiFetch } from '@/api/client';
import { meQuery } from '@/app/auth';
import { isDemoMode } from '@/lib/env';

/**
 * Where the shells get their project list: the API, which answers with only the projects the
 * signed-in user may see (Admin and Director: all; everyone else: their assignments).
 */
export interface ProjectsSource {
  list(signal?: AbortSignal): Promise<ProjectSummary[]>;
}

export const httpProjectsSource: ProjectsSource = {
  list: (signal) =>
    apiFetch('/access/projects', { schema: accessibleProjectsResponseSchema, signal }),
};

/**
 * Tests only: fake projects in demo mode, nothing otherwise. (The real demo projects are seeded
 * into the database and come from the API like any others.)
 */
export const demoProjectsSource: ProjectsSource = {
  list: () =>
    Promise.resolve(isDemoMode() ? DEMO_PROJECTS.map((p) => projectSummarySchema.parse(p)) : []),
};

let activeSource: ProjectsSource = httpProjectsSource;

/** Tests use this to simulate slow, failing or empty sources. */
export function setProjectsSource(source: ProjectsSource): void {
  activeSource = source;
}

export const projectsQueryKey = ['projects', 'summary'] as const;

/** Keyed by user too, so one person's project list is never shown to the next. */
export function useProjects() {
  const { data: me } = useQuery(meQuery);
  return useQuery({
    queryKey: [...projectsQueryKey, me?.user.id ?? 'signed-out'],
    queryFn: ({ signal }) => activeSource.list(signal),
    staleTime: 60_000,
  });
}
