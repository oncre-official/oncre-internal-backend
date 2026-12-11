import { Injectable } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { CallLogRepository } from '@on/app/call/repository/call-log.repository';
import { CallDisposition, ConversationOutcome } from '@on/app/call/types/index.interface';
import { CaseRepository } from '@on/app/case/repository/case.repository';
import { NigerianZone } from '@on/app/case/types/index.interface';
import { MerchantRepository } from '@on/app/merchant/repository/merchant.repository';
import { MerchantType } from '@on/app/merchant/types/index.interface';
import { StaffRepository } from '@on/app/staff/repository/staff.repository';
import { ServiceResponse } from '@on/utils/types';

import { CallOutcomeRepository } from '../call/repository/call-outcome.repository copy';
import { AuditLogRepository } from '../log/repository/audit-log.repository';

import {
  ACTIVE_CASE_STATUSES,
  DAY_IN_MS,
  DEBT_AGE_BUCKETS,
  DEFAULT_TREND_MONTHS,
  FINANCIAL_INSTITUTION_TYPE,
  STAFF_COLLECTION,
  UNASSIGNED_ZONE,
} from './constants/index';
import { AnalyticsQueryDto } from './dto/query.dto';
import { buildDateFilter, buildScopedFilter, fillCounts, percentage, round2 } from './helpers/filter';
import {
  IAnalyticsOverview,
  ICallOutcomeAnalytics,
  ICaseAssignmentAnalytics,
  ICaseAssignmentSegment,
  IDebtAging,
  IFinancialInstitutionOverview,
  IRecoveryVsOutstanding,
  IZoneDebt,
} from './type/index.interface';

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly cases: CaseRepository,
    private readonly merchants: MerchantRepository,
    private readonly staff: StaffRepository,
    private readonly auditLogs: AuditLogRepository,
    private readonly callLogs: CallLogRepository,
    private readonly callOutcomes: CallOutcomeRepository,
  ) {}

  async overview(query: AnalyticsQueryDto): Promise<ServiceResponse<IAnalyticsOverview>> {
    const dateFilter = buildDateFilter(query);

    const [merchantRows, activeRecoveryCases, totalStaff, totalEvents] = await Promise.all([
      this.merchants.aggregate([{ $match: dateFilter }, { $group: { _id: '$type', count: { $sum: 1 } } }]),
      this.cases.count({ ...buildScopedFilter(query), status: { $in: ACTIVE_CASE_STATUSES } }),
      this.staff.count(dateFilter),
      this.auditLogs.count(dateFilter),
    ]);

    const type = fillCounts(merchantRows, Object.values(MerchantType));

    const total = type.reduce((sum, row) => sum + row.count, 0);
    const financialInstitutions = type.find((row: any) => row.key === FINANCIAL_INSTITUTION_TYPE)?.count || 0;

    return {
      data: {
        merchants: { total, financialInstitutions, others: total - financialInstitutions, type },
        activeRecoveryCases,
        totalStaff,
        totalEvents,
      },
      message: 'analytics overview successfully fetched',
    };
  }

  async recoveryVsOutstanding(query: AnalyticsQueryDto): Promise<ServiceResponse<IRecoveryVsOutstanding>> {
    const now = new Date();
    const defaultStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (DEFAULT_TREND_MONTHS - 1), 1));
    const scopedQuery = { ...query, startDate: query.startDate || defaultStart.toISOString() };
    const match = buildScopedFilter(scopedQuery);

    const rows = await this.cases.aggregate([
      { $match: match },
      {
        $group: {
          _id: { year: { $year: '$createdAt' }, month: { $month: '$createdAt' } },
          recovered: { $sum: { $ifNull: ['$amountPaid', 0] } },
          outstanding: { $sum: { $ifNull: ['$outstandingBalance', 0] } },
          cases: { $sum: 1 },
        },
      },
    ]);

    const byPeriod = new Map(rows.map((row: any) => [`${row._id.year}-${row._id.month}`, row]));
    const end = match.createdAt?.$lte || now;

    const series = this.monthsBetween(match.createdAt.$gte, end).map(({ year, month }) => {
      const row: any = byPeriod.get(`${year}-${month}`);

      return {
        period: `${year}-${String(month).padStart(2, '0')}`,
        year,
        month,
        recovered: round2(row?.recovered),
        outstanding: round2(row?.outstanding),
        cases: row?.cases || 0,
      };
    });

    const recovered = round2(series.reduce((sum, point) => sum + point.recovered, 0));
    const outstanding = round2(series.reduce((sum, point) => sum + point.outstanding, 0));

    return {
      data: {
        totals: { recovered, outstanding, recoveryRate: percentage(recovered, recovered + outstanding) },
        series,
      },
      message: 'recovery vs outstanding successfully fetched',
    };
  }

  async debtAging(query: AnalyticsQueryDto): Promise<ServiceResponse<IDebtAging>> {
    const boundaries = DEBT_AGE_BUCKETS.map((bucket) => bucket.min);
    const openBucket = DEBT_AGE_BUCKETS[DEBT_AGE_BUCKETS.length - 1];

    const rows = await this.cases.aggregate([
      { $match: { ...buildScopedFilter(query), outstandingBalance: { $gt: 0 } } },
      {
        $project: {
          outstandingBalance: 1,
          days: {
            $cond: [
              { $ifNull: ['$dueDate', false] },
              { $max: [0, { $floor: { $divide: [{ $subtract: ['$$NOW', '$dueDate'] }, DAY_IN_MS] } }] },
              { $max: [0, { $ifNull: ['$debtAge', 0] }] },
            ],
          },
        },
      },
      {
        $bucket: {
          groupBy: '$days',
          boundaries,
          default: openBucket.key,
          output: { count: { $sum: 1 }, amount: { $sum: '$outstandingBalance' } },
        },
      },
    ]);

    const byBucket = new Map(
      rows.map((row: any) => {
        const bucket = DEBT_AGE_BUCKETS.find((b) => b.min === row._id || b.key === row._id) || openBucket;
        return [bucket.key, row];
      }),
    );

    const totalOutstanding = round2(rows.reduce((sum: number, row: any) => sum + row.amount, 0));
    const totalCases = rows.reduce((sum: number, row: any) => sum + row.count, 0);

    const buckets = DEBT_AGE_BUCKETS.map(({ key, label }) => {
      const row: any = byBucket.get(key);
      const amount = round2(row?.amount);

      return { key, label, count: row?.count || 0, amount, percentage: percentage(amount, totalOutstanding) };
    });

    return { data: { totalOutstanding, totalCases, buckets }, message: 'debt aging successfully fetched' };
  }

  async debtByZone(query: AnalyticsQueryDto): Promise<ServiceResponse<IZoneDebt[]>> {
    const rows = await this.cases.aggregate([
      { $match: buildScopedFilter(query) },
      {
        $group: {
          _id: '$zone',
          outstanding: { $sum: { $ifNull: ['$outstandingBalance', 0] } },
          recovered: { $sum: { $ifNull: ['$amountPaid', 0] } },
          cases: { $sum: 1 },
        },
      },
    ]);

    const byZone = new Map(rows.map((row: any) => [row._id ?? UNASSIGNED_ZONE, row]));
    const zones: string[] = Object.values(NigerianZone);
    const extras = [...byZone.keys()].filter((zone: any) => !zones.includes(zone));

    const data: any = [...zones, ...extras].map((zone) => {
      const row: any = byZone.get(zone);
      return {
        zone,
        outstanding: round2(row?.outstanding),
        recovered: round2(row?.recovered),
        cases: row?.cases || 0,
      };
    });

    return { data, message: 'debt by zone successfully fetched' };
  }

  async callOutcomeBreakdown(query: AnalyticsQueryDto): Promise<ServiceResponse<ICallOutcomeAnalytics>> {
    const match = buildScopedFilter(query);

    const [outcomeRows, dispositionRows] = await Promise.all([
      this.callOutcomes.aggregate([{ $match: match }, { $group: { _id: '$outcome', count: { $sum: 1 } } }]),
      this.callLogs.aggregate([{ $match: match }, { $group: { _id: '$disposition', count: { $sum: 1 } } }]),
    ]);

    const outcomes = fillCounts(outcomeRows, Object.values(ConversationOutcome));
    const dispositions = fillCounts(dispositionRows, Object.values(CallDisposition));

    return {
      data: {
        totalOutcomes: outcomes.reduce((sum, row) => sum + row.count, 0),
        outcomes,
        totalCallLogs: dispositions.reduce((sum, row) => sum + row.count, 0),
        dispositions,
      },
      message: 'call outcomes successfully fetched',
    };
  }

  async financialInstitutionOverview(
    query: AnalyticsQueryDto,
  ): Promise<ServiceResponse<IFinancialInstitutionOverview>> {
    const institutionIds: ObjectId[] = await this.merchants.distinct('_id', { type: FINANCIAL_INSTITUTION_TYPE });

    const scopedIds = query.merchantId
      ? institutionIds.filter((id) => String(id) === String(query.merchantId))
      : institutionIds;

    const [stats] = await this.cases.aggregate([
      { $match: { ...buildDateFilter(query), merchantId: { $in: scopedIds } } },
      {
        $group: {
          _id: null,
          totalAccounts: { $sum: 1 },
          recoveredAccounts: { $sum: { $cond: [{ $ifNull: ['$recoveredAt', false] }, 1, 0] } },
          totalDebt: { $sum: { $ifNull: ['$amount', 0] } },
          amountRecovered: { $sum: { $ifNull: ['$amountPaid', 0] } },
          amountOutstanding: { $sum: { $ifNull: ['$outstandingBalance', 0] } },
          assignedCases: { $sum: { $cond: [{ $ifNull: ['$agentId', false] }, 1, 0] } },
        },
      },
    ]);

    const totalAccounts = stats?.totalAccounts || 0;
    const assignedCases = stats?.assignedCases || 0;
    const amountRecovered = round2(stats?.amountRecovered);
    const amountOutstanding = round2(stats?.amountOutstanding);

    return {
      data: {
        totalInstitutions: scopedIds.length,
        totalAccounts,
        recoveredAccounts: stats?.recoveredAccounts || 0,
        totalDebt: round2(stats?.totalDebt),
        amountRecovered,
        amountOutstanding,
        recoveryRate: percentage(amountRecovered, amountRecovered + amountOutstanding),
        assignedCases,
        unassignedCases: totalAccounts - assignedCases,
      },
      message: 'financial institution overview successfully fetched',
    };
  }

  async caseAssignment(query: AnalyticsQueryDto): Promise<ServiceResponse<ICaseAssignmentAnalytics>> {
    const institutionIds: ObjectId[] = await this.merchants.distinct('_id', { type: FINANCIAL_INSTITUTION_TYPE });

    const [result] = await this.cases.aggregate([
      { $match: buildScopedFilter(query) },
      {
        $project: { agentId: 1, isFI: { $in: ['$merchantId', institutionIds] } },
      },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: '$isFI',
                intakeCases: { $sum: 1 },
                assignedCases: { $sum: { $cond: [{ $ifNull: ['$agentId', false] }, 1, 0] } },
              },
            },
          ],
          officers: [
            { $match: { agentId: { $ne: null } } },
            { $group: { _id: { isFI: '$isFI', agentId: '$agentId' }, assignedCases: { $sum: 1 } } },
            {
              $lookup: {
                from: STAFF_COLLECTION,
                let: { agentId: '$_id.agentId' },
                pipeline: [
                  { $match: { $expr: { $or: [{ $eq: ['$_id', '$$agentId'] }, { $eq: ['$userId', '$$agentId'] }] } } },
                  { $project: { firstName: 1, lastName: 1, code: 1 } },
                  { $limit: 1 },
                ],
                as: 'staff',
              },
            },
            { $unwind: { path: '$staff', preserveNullAndEmptyArrays: true } },
            { $sort: { assignedCases: -1 } },
          ],
        },
      },
    ]);

    const buildSegment = (isFI: boolean): ICaseAssignmentSegment => {
      const summary = result?.summary?.find((row: any) => row._id === isFI);
      const intakeCases = summary?.intakeCases || 0;
      const assignedCases = summary?.assignedCases || 0;

      const officers = (result?.officers || [])
        .filter((row: any) => row._id.isFI === isFI)
        .map((row: any) => ({
          agentId: String(row._id.agentId),
          staffId: row.staff?._id ? String(row.staff._id) : null,
          name: row.staff ? `${row.staff.firstName ?? ''} ${row.staff.lastName ?? ''}`.trim() : 'Unknown officer',
          code: row.staff?.code ?? null,
          assignedCases: row.assignedCases,
        }));

      return { intakeCases, assignedCases, unassignedCases: intakeCases - assignedCases, officers };
    };

    return {
      data: {
        standard: buildSegment(false),
        financialInstitution: buildSegment(true),
      },
      message: 'case assignment analytics successfully fetched',
    };
  }

  /**
   * PRIVATE METHODS
   */

  private monthsBetween(start: Date, end: Date): { year: number; month: number }[] {
    const months: { year: number; month: number }[] = [];
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));

    while (cursor <= end) {
      months.push({ year: cursor.getUTCFullYear(), month: cursor.getUTCMonth() + 1 });
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }

    return months;
  }
}
