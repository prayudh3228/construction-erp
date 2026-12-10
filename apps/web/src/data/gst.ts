import { type GstCreditReviewInput, type GstRegisterView } from '@erp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from '@/api/client';

const object = z.custom<GstRegisterView>((v) => typeof v === 'object' && v !== null);
export const gstClient = {
  register: (period: string) =>
    apiFetch(`/gst/credit-register?period=${encodeURIComponent(period)}`, { schema: object }),
  review: (billId: string, input: GstCreditReviewInput) =>
    apiFetch(`/gst/credit-register/${encodeURIComponent(billId)}`, {
      method: 'PATCH',
      body: input,
      schema: z.custom<{ id: string; updatedAt: string; status: string; statementMatch: string }>(
        (v) => typeof v === 'object' && v !== null,
      ),
    }),
};
export function useGstRegister(period: string, enabled = true) {
  return useQuery({
    queryKey: ['gst-credit-register', period],
    queryFn: () => gstClient.register(period),
    enabled,
  });
}
export function useReviewGstCredit() {
  const q = useQueryClient();
  return useMutation({
    mutationFn: ({ billId, values }: { billId: string; values: GstCreditReviewInput }) =>
      gstClient.review(billId, values),
    onSuccess: () => q.invalidateQueries({ queryKey: ['gst-credit-register'] }),
  });
}
