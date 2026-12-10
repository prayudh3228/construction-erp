import { ShieldAlert } from 'lucide-react';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { PageHeader } from '@/components/page-header';
import { EmptyState } from '@/components/states';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApprovalsTab } from './settings/ApprovalsTab';
import { BrandingTab } from './settings/BrandingTab';
import { CompanyTab } from './settings/CompanyTab';
import { DocumentsTab } from './settings/DocumentsTab';
import { NumberingTab } from './settings/NumberingTab';
import { PurchaseSettingsTab } from './settings/PurchaseSettingsTab';
import { ScheduleSettingsTab } from './settings/ScheduleSettingsTab';
import { SecurityTab } from './settings/SecurityTab';
import { JournalAccountsTab } from './settings/JournalAccountsTab';
import { InvoiceScanSettingsTab } from './settings/InvoiceScanSettingsTab';
import { TdsSettingsTab } from './settings/TdsSettingsTab';
import { PayrollSettingsTab } from './settings/PayrollSettingsTab';
import { SalesSettingsTab } from './settings/SalesSettingsTab';
import { ProjectClosureSettingsTab } from './settings/ProjectClosureSettingsTab';

/** Company settings (settings:view to open, settings:edit to change). The API enforces both. */
export function SettingsPage() {
  usePageTitle('Company settings');
  const session = useSession();
  if (!session) return null;
  if (!session.can('settings', 'view')) {
    return (
      <div className="space-y-6">
        <PageHeader title="Company settings" />
        <EmptyState
          icon={<ShieldAlert aria-hidden />}
          title="You do not have access to Company settings"
          description="Ask an Admin if you need it."
        />
      </div>
    );
  }
  const canEdit = session.can('settings', 'edit');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Company settings"
        description="Company details, branding, document numbering, approval limits, documents, schedule alerts, purchase rules and sign-in rules."
      />
      <Tabs defaultValue="company">
        <TabsList aria-label="Settings sections">
          <TabsTrigger value="company">Company profile</TabsTrigger>
          <TabsTrigger value="branding">Branding</TabsTrigger>
          <TabsTrigger value="numbering">Numbering</TabsTrigger>
          <TabsTrigger value="approvals">Approval limits</TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
          <TabsTrigger value="schedule">Schedule</TabsTrigger>
          <TabsTrigger value="purchase">Purchase</TabsTrigger>
          <TabsTrigger value="journals">Accounts</TabsTrigger>
          <TabsTrigger value="invoice-scan">Invoice scan</TabsTrigger>
          <TabsTrigger value="tds">TDS</TabsTrigger>
          <TabsTrigger value="payroll">Payroll policy</TabsTrigger>
          <TabsTrigger value="sales">Sales defaults</TabsTrigger>
          <TabsTrigger value="project-closure">Project closure</TabsTrigger>
          <TabsTrigger value="signin">Sign-in</TabsTrigger>
        </TabsList>
        <TabsContent value="company">
          <CompanyTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="branding">
          <BrandingTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="numbering">
          <NumberingTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="approvals">
          <ApprovalsTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="documents">
          <DocumentsTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="schedule">
          <ScheduleSettingsTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="purchase">
          <PurchaseSettingsTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="journals">
          <JournalAccountsTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="invoice-scan">
          <InvoiceScanSettingsTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="tds">
          <TdsSettingsTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="payroll">
          <PayrollSettingsTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="sales">
          <SalesSettingsTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="project-closure">
          <ProjectClosureSettingsTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="signin">
          <SecurityTab canEdit={canEdit} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
