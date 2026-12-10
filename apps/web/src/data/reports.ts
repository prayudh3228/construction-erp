import { type DashboardOverview } from '@erp/shared';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';
const data = z.custom<DashboardOverview>((v) => typeof v === 'object' && v !== null);
export const useDashboardOverview = (projectId?: string) =>
  useQuery({
    queryKey: ['reports', 'overview', projectId],
    queryFn: () =>
      apiFetch(`/reports/overview${projectId ? `?projectId=${projectId}` : ''}`, { schema: data }),
  });
