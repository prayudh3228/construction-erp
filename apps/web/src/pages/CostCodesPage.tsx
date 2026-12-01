import { ShieldAlert } from 'lucide-react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState } from '@/components/states';
import { CostCodesPanel } from './projects/CostCodesPanel';

const TITLE = 'Cost codes';

/** The company standard cost code list (cost_codes:view). Projects add their own on their page. */
export function CostCodesPage() {
  usePageTitle(TITLE);
  const session = useSession();
  if (!session) return null;
  if (!session.can('cost_codes', 'view')) {
    return (
      <div className="space-y-6">
        <PageHeader title={TITLE} />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="You do not have access to Cost codes"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <PageHeader
        title={TITLE}
        description="The company standard list every project starts from."
      />
      <CostCodesPanel projectId={null} />
    </div>
  );
}
