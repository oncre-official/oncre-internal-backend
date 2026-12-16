import { Injectable } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { CallLogRepository } from '@on/app/call/repository/call-log.repository';
import { CallDisposition, CallScheduleStatus, ConversationOutcome } from '@on/app/call/types/index.interface';
import { CaseRepository } from '@on/app/case/repository/case.repository';
import { NigerianZone, RecoveryClassification } from '@on/app/case/types/index.interface';
import { MerchantRepository } from '@on/app/merchant/repository/merchant.repository';
import { MerchantType } from '@on/app/merchant/types/index.interface';
import { StaffRepository } from '@on/app/staff/repository/staff.repository';
import { ServiceResponse } from '@on/utils/types';

import { CallOutcomeRepository } from '../call/repository/call-outcome.repository copy';
import { CallRepository } from '../call/repository/call.repository';
import { DisputeRepository } from '../case/repository/dispute.repository';
import { AuditLogRepository } from '../log/repository/audit-log.repository';
import { MessageRepository } from '../message/repository/message.repository';
import { TaskRepository } from '../task/repository/task.repository';

import {
  ACTIVE_CASE_STATUSES,
  DAY_IN_MS,
  DEBT_AGE_BUCKETS,
  DEFAULT_TREND_MONTHS,
  DISPUTE_REFUSAL_OUTCOMES,
  FINANCIAL_INSTITUTION_TYPE,
  OUTCOME_AMOUNT_FIELD,
  OUTCOME_CATEGORIES,
  OUTCOME_META,
  PROMISE_OUTCOMES,
  SETTLEMENT_OUTCOMES,
  STAFF_COLLECTION,
  UNANSWERED_DISPOSITIONS,
  UNASSIGNED_ZONE,
} from './constants/index';
import { AnalyticsQueryDto } from './dto/query.dto';
import { buildDateFilter, buildScopedFilter, fillCounts, percentage, round2 } from './helpers/filter';
import {
  IAnalyticsOverview,
  ICallLogOverview,
  ICallOutcomeAnalytics,
  ICallOutcomeOverview,
  ICallQueueOverview,
  ICaseAssignmentAnalytics,
  ICaseAssignmentSegment,
  IDebtAging,
  IFinancialInstitutionOverview,
  IOutcomeRow,
  IRecoveryVsOutstanding,
  IZoneDebt,
} from './type/index.interface';

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly cases: CaseRepository,
    private readonly calls: CallRepository,
    private readonly staff: StaffRepository,
    private readonly tasks: TaskRepository,
    private readonly messages: MessageRepository,
    private readonly disputes: DisputeRepository,
    private readonly merchants: MerchantRepository,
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

  async callQueueOverview(query: AnalyticsQueryDto): Promise<ServiceResponse<ICallQueueOverview>> {
    const scoped = buildScopedFilter(query);
    const merchantFilter = scoped.merchantId ? { merchantId: scoped.merchantId } : {};

    const institutionIds = await this.institutionIds();

    const [queueRows, totalScheduledCalls, totalMessages, [taskStats]] = await Promise.all([
      this.calls.aggregate([
        {
          $match: {
            ...merchantFilter,
            scheduledFor: { $lte: new Date() },
            status: { $nin: [CallScheduleStatus.COMPLETED, CallScheduleStatus.CANCELLED] },
          },
        },
        { $group: { _id: '$engine', count: { $sum: 1 } } },
      ]),
      this.calls.count(scoped),
      this.messages.count(scoped),
      this.tasks.aggregate([
        { $match: scoped },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            financialInstitution: { $sum: { $cond: [{ $in: ['$merchantId', institutionIds] }, 1, 0] } },
          },
        },
      ]),
    ]);

    const totalTasks = taskStats?.total || 0;
    const fiTasks = taskStats?.financialInstitution || 0;

    const countFor = (engine: RecoveryClassification) => queueRows.find((row: any) => row._id === engine)?.count || 0;

    return {
      data: {
        dailyQueue: {
          total: queueRows.reduce((sum: number, row: any) => sum + row.count, 0),
          merchant: countFor(RecoveryClassification.MERCHANT),
          financialInstitution: countFor(RecoveryClassification.FINANCIAL_INSTITUTION),
        },
        totalScheduledCalls,
        totalMessages,
        totalTasks,
        tasks: { total: totalTasks, merchant: totalTasks - fiTasks, financialInstitution: fiTasks },
      },
      message: 'call queue overview successfully fetched',
    };
  }

  async callLogOverview(query: AnalyticsQueryDto): Promise<ServiceResponse<ICallLogOverview>> {
    const institutionIds = await this.institutionIds();
    const match = buildScopedFilter(query);

    const [[result], totalDisputes] = await Promise.all([
      this.callLogs.aggregate([
        { $match: match },
        { $project: { agentId: 1, disposition: 1, isFI: { $in: ['$merchantId', institutionIds] } } },
        {
          $facet: {
            byDisposition: [
              {
                $group: {
                  _id: '$disposition',
                  total: { $sum: 1 },
                  financialInstitution: { $sum: { $cond: ['$isFI', 1, 0] } },
                },
              },
            ],
            callers: [{ $match: { agentId: { $ne: null } } }, { $group: { _id: '$agentId' } }, { $count: 'count' }],
          },
        },
      ]),
      this.disputes.count(match),
    ]);

    const rows = result?.byDisposition || [];
    const byKey = new Map(rows.map((row: any) => [String(row._id ?? 'unknown'), row]));
    const keys: string[] = Object.values(CallDisposition);
    const extras = [...byKey.keys()].filter((key: any) => !keys.includes(key));

    const byDisposition = [...keys, ...extras].map((key) => {
      const row: any = byKey.get(key);
      const total = row?.total || 0;
      const financialInstitution = row?.financialInstitution || 0;

      return { key, total, merchant: total - financialInstitution, financialInstitution };
    });

    const total = byDisposition.reduce((sum, row) => sum + row.total, 0);
    const financialInstitution = byDisposition.reduce((sum, row) => sum + row.financialInstitution, 0);

    return {
      data: {
        totalCallLogs: total,
        totalCallers: result?.callers?.[0]?.count || 0,
        totalDisputes,
        callLogs: { total, merchant: total - financialInstitution, financialInstitution },
        byDisposition,
      },
      message: 'call log overview successfully fetched',
    };
  }

  async callOutcomeOverview(query: AnalyticsQueryDto): Promise<ServiceResponse<ICallOutcomeOverview>> {
    const institutionIds = await this.institutionIds();
    const match = buildScopedFilter(query);

    const [[logStats], outcomeRows] = await Promise.all([
      this.callLogs.aggregate([
        { $match: match },
        {
          $group: {
            _id: null,
            totalCalls: { $sum: 1 },
            contacted: { $sum: { $cond: [{ $eq: ['$identityConfirmed', true] }, 1, 0] } },
            unanswered: { $sum: { $cond: [{ $in: ['$disposition', UNANSWERED_DISPOSITIONS] }, 1, 0] } },
          },
        },
      ]),
      this.callOutcomes.aggregate([
        { $match: match },
        {
          $project: {
            outcome: 1,
            caseId: 1,
            merchantId: 1,
            isFI: { $in: ['$merchantId', institutionIds] },
            amount: { $ifNull: [OUTCOME_AMOUNT_FIELD, 0] },
          },
        },
        // one row per (outcome, case) so a case's balance is only counted once per outcome
        {
          $group: {
            _id: { outcome: '$outcome', caseId: '$caseId' },
            calls: { $sum: 1 },
            fiCalls: { $sum: { $cond: ['$isFI', 1, 0] } },
            amount: { $sum: '$amount' },
            merchantId: { $first: '$merchantId' },
          },
        },
        {
          $lookup: {
            from: 'cases',
            let: { caseId: '$_id.caseId' },
            pipeline: [{ $match: { $expr: { $eq: ['$_id', '$$caseId'] } } }, { $project: { outstandingBalance: 1 } }],
            as: 'case',
          },
        },
        {
          $group: {
            _id: '$_id.outcome',
            totalCalls: { $sum: '$calls' },
            fiCalls: { $sum: '$fiCalls' },
            committedAmount: { $sum: '$amount' },
            cases: { $sum: 1 },
            organisations: { $addToSet: '$merchantId' },
            portfolio: { $sum: { $ifNull: [{ $arrayElemAt: ['$case.outstandingBalance', 0] }, 0] } },
          },
        },
        { $addFields: { organisations: { $size: '$organisations' } } },
      ]),
    ]);

    const totalCalls = logStats?.totalCalls || 0;
    const contacted = logStats?.contacted || 0;
    const unanswered = logStats?.unanswered || 0;
    const totalOutcomes = outcomeRows.reduce((sum: number, row: any) => sum + row.totalCalls, 0);

    const byOutcome = new Map(outcomeRows.map((row: any) => [String(row._id ?? 'unknown'), row]));
    const keys: string[] = Object.values(ConversationOutcome);
    const extras = [...byOutcome.keys()].filter((key: any) => !keys.includes(key));

    const outcomes: IOutcomeRow[] | any[] = [...keys, ...extras].map((key: any) => {
      const row: any = byOutcome.get(key);
      const meta = OUTCOME_META[key];
      const calls = row?.totalCalls || 0;
      const fiCalls = row?.fiCalls || 0;

      return {
        key,
        label: meta?.label || key,
        description: meta?.description || '',
        category: meta?.category || 'answered',
        totalCalls: calls,
        share: percentage(calls, totalOutcomes),
        merchantCalls: calls - fiCalls,
        financialInstitutionCalls: fiCalls,
        cases: row?.cases || 0,
        organisations: row?.organisations || 0,
        portfolio: round2(row?.portfolio),
        committedAmount: round2(row?.committedAmount),
      };
    });

    const sumWhere = (list: string[], field: 'totalCalls' | 'committedAmount') =>
      outcomes.filter((row) => list.includes(row.key)).reduce((sum, row) => sum + row[field], 0);

    const promised = round2(sumWhere(PROMISE_OUTCOMES, 'committedAmount'));
    const settled = round2(sumWhere(SETTLEMENT_OUTCOMES, 'committedAmount'));
    const disputeOrRefusal = sumWhere(DISPUTE_REFUSAL_OUTCOMES, 'totalCalls');

    const categoryCounts = OUTCOME_CATEGORIES.map(({ key, label }) => ({
      key,
      label,
      count:
        key === 'noAnswer'
          ? unanswered
          : outcomes.filter((row) => row.category === key).reduce((sum, row) => sum + row.totalCalls, 0),
    }));
    const distributionTotal = categoryCounts.reduce((sum, row) => sum + row.count, 0);

    return {
      data: {
        summary: {
          totalCalls,
          totalOutcomes,
          effectiveContactRate: percentage(contacted, totalCalls),
          contactedCalls: contacted,
          promiseAndSettlement: {
            promised,
            settled,
            total: round2(promised + settled),
            count: sumWhere([...PROMISE_OUTCOMES, ...SETTLEMENT_OUTCOMES], 'totalCalls'),
          },
          unansweredOrOff: { count: unanswered, rate: percentage(unanswered, totalCalls) },
          disputeOrRefusal: { count: disputeOrRefusal, rate: percentage(disputeOrRefusal, totalOutcomes) },
        },
        distribution: categoryCounts.map((row) => ({ ...row, percentage: percentage(row.count, distributionTotal) })),
        outcomes,
      },
      message: 'call outcome overview successfully fetched',
    };
  }

  /**
   * PRIVATE METHODS
   */

  private async institutionIds(): Promise<ObjectId[]> {
    return this.merchants.distinct('_id', { type: FINANCIAL_INSTITUTION_TYPE });
  }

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
