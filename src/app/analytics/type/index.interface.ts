export interface ICountBucket {
  key: string;
  count: number;
}

export interface IAnalyticsOverview {
  merchants: {
    total: number;
    financialInstitutions: number;
    others: number;
    type: ICountBucket[];
  };
  activeRecoveryCases: number;
  totalStaff: number;
  totalEvents: number;
}

export interface IRecoveryTrendPoint {
  period: string; // e.g. "2026-03"
  year: number;
  month: number;
  recovered: number;
  outstanding: number;
  cases: number;
}

export interface IRecoveryVsOutstanding {
  totals: {
    recovered: number;
    outstanding: number;
    recoveryRate: number; // percentage, 0 - 100
  };
  series: IRecoveryTrendPoint[];
}

export interface IDebtAgeBucket {
  key: string;
  label: string;
  count: number;
  amount: number;
  percentage: number; // share of total outstanding amount, 0 - 100
}

export interface IDebtAging {
  totalOutstanding: number;
  totalCases: number;
  buckets: IDebtAgeBucket[];
}

export interface IZoneDebt {
  zone: string;
  outstanding: number;
  recovered: number;
  cases: number;
}

export interface ICallOutcomeAnalytics {
  totalOutcomes: number;
  outcomes: ICountBucket[];
  totalCallLogs: number;
  dispositions: ICountBucket[];
}

export interface IOfficerAssignment {
  agentId: string;
  staffId: string | null;
  name: string;
  code: string | null;
  assignedCases: number;
}

export interface ICaseAssignmentSegment {
  intakeCases: number;
  assignedCases: number;
  unassignedCases: number;
  officers: IOfficerAssignment[];
}

export interface ICaseAssignmentAnalytics {
  standard: ICaseAssignmentSegment;
  financialInstitution: ICaseAssignmentSegment;
}

export interface ISegmentCount {
  total: number;
  merchant: number;
  financialInstitution: number;
}

export interface ICallQueueOverview {
  dailyQueue: ISegmentCount;
  totalScheduledCalls: number;
  totalMessages: number;
  totalTasks: number;
  tasks: ISegmentCount;
}

export interface IDispositionCount extends ISegmentCount {
  key: string;
}

export interface ICallLogOverview {
  totalCallLogs: number;
  totalCallers: number;
  totalDisputes: number;
  callLogs: ISegmentCount;
  byDisposition: IDispositionCount[] | any[];
}

export interface IOutcomeRow {
  key: string;
  label: string;
  description: string;
  category: string;
  totalCalls: number;
  share: number; // % of all outcomes
  merchantCalls: number;
  financialInstitutionCalls: number;
  cases: number; // distinct cases with this outcome
  organisations: number; // distinct merchants with this outcome
  portfolio: number; // outstanding balance of those cases
  committedAmount: number; // sum of the amount captured on the outcome (promise / part payment / paid)
}

export interface ICallOutcomeOverview {
  summary: {
    totalCalls: number;
    totalOutcomes: number;
    effectiveContactRate: number;
    contactedCalls: number;
    promiseAndSettlement: { promised: number; settled: number; total: number; count: number };
    unansweredOrOff: { count: number; rate: number };
    disputeOrRefusal: { count: number; rate: number };
  };
  distribution: { key: string; label: string; count: number; percentage: number }[];
  outcomes: IOutcomeRow[];
}

export interface IFinancialInstitutionOverview {
  totalInstitutions: number;
  totalAccounts: number;
  recoveredAccounts: number;
  totalDebt: number;
  amountRecovered: number;
  amountOutstanding: number;
  recoveryRate: number; // percentage, 0 - 100
  assignedCases: number;
  unassignedCases: number;
}
