export type ProjectDashboardRow = {
  id: string;
  code: string;
  name: string;
  status: string;
  overdueTasks: number;
  openCompliance: number;
  pendingOrders: number;
  pendingBills: number;
  closeoutReview: boolean;
};
export type DashboardOverview = {
  projectCount: number;
  activeProjects: number;
  overdueTasks: number;
  openCompliance: number;
  pendingOrders: number;
  pendingBills: number;
  closeoutsAwaitingReview: number;
  projects: ProjectDashboardRow[];
};
