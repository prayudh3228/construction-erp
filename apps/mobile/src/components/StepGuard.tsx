import { Redirect } from 'expo-router';
import { type ReactNode } from 'react';
import { type SignInStep, pendingStep, useSession, useSessionStatus } from '@/state/session';
import { CheckingSignIn } from './AuthScreen';

/**
 * Shows a sign-in step screen only while that step is the one due. Signed out: back to sign-in.
 * Another step due, or none: go there. The API enforces the same order; this keeps the UI honest.
 */
export function StepGuard({ step, children }: { step: SignInStep; children: ReactNode }) {
  const session = useSession();
  const status = useSessionStatus();
  if (!session && status === 'checking') return <CheckingSignIn />;
  if (!session) return <Redirect href="/login" />;
  const due = pendingStep(session);
  if (due !== step) return <Redirect href={due ?? '/'} />;
  return children;
}
