import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ObjectId } from 'mongodb';
import * as XLSX from 'xlsx';

import { formatPhoneWithCode, phoneNationalDigits } from '@on/helpers/phone';
import { joinPipelineQuery } from '@on/helpers/search';
import { ServiceResponse } from '@on/utils/types';

import { CallRepository } from '../call/repository/call.repository';
import { CallScheduleStatus } from '../call/types/index.interface';
import { CustomerDocument } from '../customer/model/customer.model';
import { CustomerRepository } from '../customer/repository/customer.repository';
import { LogService } from '../log/log.service';
import { AuditAction, AuditModule, AuditStatus } from '../log/type/audit-log.interface';
import { MerchantDocument } from '../merchant/model/merchant.model';
import { MerchantRepository } from '../merchant/repository/merchant.repository';
import { MerchantType } from '../merchant/types/index.interface';
import { MessageRepository } from '../message/repository/message.repository';
import { MessageScheduleStatus, MessageType } from '../message/types/index.interface';
import { SharedService } from '../shared/shared.service';
import { StaffRepository } from '../staff/repository/staff.repository';
import { User } from '../user/model/user.model';

import { AssignCaseDto, BulkUploadDto, CreateCaseDto, UpdateCaseDto } from './dto/case.dto';
import { UpdateDisputeStatusDto } from './dto/dispute.dto';
import { QueryCaseDto, QueryDisputeDto } from './dto/query.dto';
import { RECOVERY_ENGINES, WRONG_NUMBER_PAUSE_REASON } from './helper/const';
import {
  ADMIN_ONLY_FIELDS,
  CASE_ADMIN_ROLES,
  CASE_PAID_STATUSES,
  CASE_STOP_STATUSES,
  getCaseUpdates,
} from './helper/update';
import { Case, CaseDocument } from './model/case.model';
import { Dispute } from './model/dispute.model';
import { RecoverySchedule } from './model/index.model';
import { CaseRepository } from './repository/case.repository';
import { DisputeRepository } from './repository/dispute.repository';
import { DisputeStatus } from './types/dispute.interface';
import {
  CaseSource,
  CaseStatus,
  CaseUploadResult,
  ExcelCaseRow,
  ICaseGuarantor,
  RecoveryClassification,
  RecoveryScheduleStatus,
  RecoveryState,
} from './types/index.interface';

interface UploadContext {
  merchantCache: Map<string, MerchantDocument>;
  customerCache: Map<string, CustomerDocument>;
}

@Injectable()
export class CaseService {
  constructor(
    private readonly log: LogService,
    private readonly call: CallRepository,
    private readonly cases: CaseRepository,
    private readonly shared: SharedService,
    private readonly staff: StaffRepository,
    private readonly dispute: DisputeRepository,
    private readonly message: MessageRepository,
    private readonly customer: CustomerRepository,
    private readonly merchant: MerchantRepository,
  ) {}

  async find(query: QueryCaseDto, skip: number = 0, limit: number = 20): Promise<ServiceResponse<any>> {
    const { search } = query;

    const joinPipeline = joinPipelineQuery({
      search,
      fields: ['zone', 'description', 'product', 'source'],
      query,
      joins: [
        {
          from: 'customers',
          localField: 'customerId',
          foreignField: '_id',
          as: 'customer',
          searchFields: ['name', 'businessName', 'key'],
        },
        {
          from: 'merchants',
          localField: 'merchantId',
          foreignField: '_id',
          as: 'merchant',
          searchFields: ['classification'],
        },
      ],
    });

    const strategies = {
      search: () => this.cases.aggregateAndCount(joinPipeline, { aggregate: { skip, limit } }),
      normal: () =>
        this.cases.findAndCount(query, {
          aggregate: { skip, limit },
          populate: [{ path: 'customer' }, { path: 'merchant' }],
          sort: { createdAt: -1 },
        }),
    };

    const data = search ? await strategies.search() : await strategies.normal();

    return { data, message: 'cases successfully fetched' };
  }

  async findDispute(query: QueryDisputeDto, skip: number = 0, limit: number = 20): Promise<ServiceResponse<any>> {
    const { search } = query;

    const joinPipeline = joinPipelineQuery({
      search,
      fields: ['zone', 'description', 'product', 'source'],
      query,
      joins: [
        {
          from: 'customers',
          localField: 'customerId',
          foreignField: '_id',
          as: 'customer',
          searchFields: ['name', 'businessName', 'key'],
        },
        {
          from: 'merchants',
          localField: 'merchantId',
          foreignField: '_id',
          as: 'merchant',
          searchFields: ['name', 'storeName', 'email', 'type', 'channel', 'location'],
        },
      ],
    });

    const strategies = {
      search: () => this.dispute.aggregateAndCount(joinPipeline, { aggregate: { skip, limit } }),
      normal: () =>
        this.dispute.findAndCount(query, {
          aggregate: { skip, limit },
          populate: [{ path: 'merchant' }, { path: 'customer' }, { path: 'case' }],
          sort: { createdAt: -1 },
        }),
    };

    const data = search ? await strategies.search() : await strategies.normal();

    return { data, message: 'Disputes successfully fetched' };
  }

  async create(creator: User, payload: CreateCaseDto): Promise<ServiceResponse<Case>> {
    const {
      merchantId,
      customerId,
      dueDate,
      merchantName,
      merchantPhone,
      customerPhone,
      customerName,
      classification,
    } = payload;

    if (dueDate && new Date(dueDate) > new Date()) throw new BadRequestException('Due date cannot be in the future');

    const creatorId = new ObjectId(String(creator._id));

    const type =
      String(classification) === String('financial_institution')
        ? MerchantType.FINANCIAL_INSTITUTION
        : MerchantType.STANDARD;

    const merchant: any = merchantId
      ? await this.merchant.findOne({ _id: merchantId })
      : await this.merchant.findOrCreate({ name: merchantName, phone: merchantPhone, createdBy: creatorId, type });

    if (merchantId && !merchant) throw new NotFoundException('Merchant not found');

    const customer: any = customerId
      ? await this.customer.findOne({ _id: customerId })
      : await this.customer.findOrCreate({
          name: customerName,
          phone: customerPhone,
          createdBy: creatorId,
          ...(payload.stateId && { stateId: payload.stateId }),
          ...(payload.lgaId && { lgaId: payload.lgaId }),
        });

    const caseQuery = {
      merchantId: merchant?._id,
      customerId: customer?._id,
      status: CaseStatus.NEW_IMPORTED,
    };

    const caseExist = await this.cases.findOne(caseQuery);
    if (caseExist) throw new BadRequestException('A recovery case already active for debtor and merchant');

    const caseId = await this.generateCaseId(merchant);
    const schedule = this.buildRecoverySchedule(payload.classification);

    const casePayload = {
      ...payload,
      caseId: caseId,
      merchantId: merchant?._id,
      customerId: customer?._id,
      schedule,
      debtAge: this.calculateDebtAge(dueDate),
    };

    const data = await this.cases.create(casePayload);

    await this.log.record(creator, {
      action: AuditAction.CREATE,
      module: AuditModule.CASE,
      description: `Case ${caseId} created`,
      recordId: data?._id,
      recordType: 'case',
      recordReference: caseId,
      metadata: {
        source: data.source,
        merchantId: String(merchant?._id ?? ''),
        customerId: String(customer?._id ?? ''),
      },
    });

    return { data, message: `Case successfully created` };
  }

  async update(user: User, id: string, payload: UpdateCaseDto): Promise<ServiceResponse<Case>> {
    const caze = await this.cases.findById(id, { populate: [{ path: 'customer' }] });
    if (!caze) throw new NotFoundException('Case not found');

    const isAdmin = CASE_ADMIN_ROLES.includes(user.role?.name);
    const isOwnCase = !!caze.agentId && String(caze.agentId) === String(user.staff?._id);

    if (!isAdmin && !isOwnCase) throw new ForbiddenException('You can only edit cases assigned to you');

    const reloadMessage = 'This case was updated by someone else. Please reload and try again';
    const loadedAt = new Date(payload.updatedAt);
    if (caze.updatedAt?.getTime() !== loadedAt.getTime()) throw new ConflictException(reloadMessage);

    const reason = payload.reason?.trim();

    const { caseUpdate, customerUpdate, changes, requiresReason } = getCaseUpdates(caze, payload);

    if (!changes.length) return { data: caze, message: 'No changes to save' };
    if (!isAdmin && ADMIN_ONLY_FIELDS.some((field) => field in caseUpdate))
      throw new ForbiddenException('Only an admin can change the balance or assigned officer');
    if (requiresReason && !reason) throw new BadRequestException('A reason is required for this change');

    this.validateAccounts(caze, caseUpdate);

    const customerChanged = Object.keys(customerUpdate).length > 0;
    if (customerChanged && !caze.customer) throw new NotFoundException('Customer not found');

    for (const field of ['phone', 'alternativePhone']) {
      if (customerUpdate[field]) customerUpdate[field] = formatPhoneWithCode(customerUpdate[field]);
    }

    if (customerUpdate.phone) customerUpdate.key = customerUpdate.phone;
    if (caseUpdate.agentId) {
      const staff = await this.staff.findById(caseUpdate.agentId);
      if (!staff) throw new NotFoundException('Staff member not found');

      caseUpdate.supervisorId = staff.supervisorId;
    }

    const isStopped = CASE_STOP_STATUSES.includes(caseUpdate.status);
    const isReopened = !!caseUpdate.status && !isStopped && CASE_STOP_STATUSES.includes(caze.status);

    if (caseUpdate.status) Object.assign(caseUpdate, this.getStatusUpdates(caze, caseUpdate.status, reason));

    const updated = await this.cases.findOneAndUpdate(
      { _id: caze._id, updatedAt: loadedAt },
      { $set: { ...caseUpdate, editedBy: user._id, editedAt: new Date() } },
    );

    if (!updated) throw new ConflictException(reloadMessage);
    if (customerChanged) await this.customer.updateOne({ _id: caze.customerId }, { $set: customerUpdate });

    await this.log.record(user, {
      action: AuditAction.UPDATE,
      module: AuditModule.CASE,
      description: `Case ${caze.caseId} updated`,
      recordId: caze._id,
      recordType: 'case',
      recordReference: caze.caseId,
      metadata: {
        reason,
        changes,
      },
    });

    if (isStopped) await this.cancelSchedules(caze._id);
    if (isReopened) await this.restoreCalls(caze._id);
    if (customerUpdate.phone) await this.resumeWrongNumberCases(caze.customerId);

    const duplicate = await this.findCaseWithPhone(caze, [customerUpdate.phone, customerUpdate.alternativePhone]);
    const warning = duplicate ? `. Warning: phone number is already on case ${duplicate.caseId}` : '';

    const data = await this.cases.findById(id, { populate: [{ path: 'customer' }, { path: 'merchant' }] });

    return {
      data,
      message: `Case successfully updated${warning}`,
    };
  }

  async upload(creator: User, payload: BulkUploadDto): Promise<ServiceResponse<Case | any>> {
    const { file, merchantId } = payload;

    const workbook = XLSX.read(file.buffer, { type: 'buffer', cellDates: true });

    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) throw new BadRequestException('Excel workbook contains no worksheets');

    const worksheet = workbook.Sheets[firstSheetName];

    const rows = XLSX.utils.sheet_to_json<ExcelCaseRow>(worksheet, { defval: null, raw: false, blankrows: false });
    if (!rows.length) throw new BadRequestException('Excel file contains no data rows');

    const results: CaseUploadResult[] = [];

    for (const [index, row] of rows.entries()) {
      const excelRow = index + 2;
      const hasData = Object.values(row).some(
        (value) => value !== null && value !== undefined && String(value).trim() !== '',
      );

      if (!hasData) continue;

      const casePayload = this.mapExcelRowToCreateCaseDto(row);

      try {
        this.validateExcelCaseRow(row);

        const createdCase = await this.createCaseRecord(
          creator,
          { ...casePayload, merchantId },
          CaseSource.BULK_IMPORT,
        );

        results.push({
          row: excelRow,
          status: 'success',
          message: 'Case created successfully',
          caseId: String(createdCase?._id),
          data: {
            customerName: casePayload.customerName,
            customerPhone: casePayload.customerPhone,
            merchantName: casePayload.merchantName,
            merchantPhone: casePayload.merchantPhone,
          },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to create case';

        results.push({
          row: excelRow,
          status: 'failed',
          message,
          errors: [message],
          data: casePayload ?? (row as Record<string, any>),
        });
      }
    }

    const successful = results.filter((result) => result.status === 'success');
    const failed = results.filter((result) => result.status === 'failed');

    await this.log.record(creator, {
      action: AuditAction.UPLOAD,
      module: AuditModule.CASE,
      description: 'Bulk case import completed',
      status:
        failed.length === 0 ? AuditStatus.SUCCESS : successful.length === 0 ? AuditStatus.FAILED : AuditStatus.PARTIAL,
      recordType: 'case_import',
      metadata: {
        fileName: file.originalname,
        total: results.length,
        successful,
        failed,
        results: results.map((result) => ({
          row: result.row,
          status: result.status,
          caseId: result.caseId,
          message: result.status === 'failed' ? result.message : undefined,
        })),
      },
    });

    return {
      message: 'Bulk case import completed',
      data: {
        total: results.length,
        successful: successful.length,
        failed: failed.length,
        successfulRows: successful,
        failedRows: failed,
      },
    };
  }

  async assign(payload: AssignCaseDto): Promise<ServiceResponse<Case[]>> {
    const { staffId, caseIds } = payload;

    const staff = await this.staff.findById(staffId);
    if (!staff) throw new NotFoundException('Staff member not found');

    const uniqueCaseIds = [...new Set(caseIds)];
    const cases = await Promise.all(uniqueCaseIds.map((caseId) => this.cases.findById(caseId)));

    const missingCaseIds = uniqueCaseIds.filter((_, index) => !cases[index]);
    if (missingCaseIds.length > 0)
      throw new NotFoundException(`The following cases were not found: ${missingCaseIds.join(', ')}`);

    await Promise.all(
      cases.map((existingCase) => existingCase.updateOne({ agentId: staffId, supervisorId: staff.supervisorId })),
    );

    const updatedCases = await Promise.all(uniqueCaseIds.map((caseId) => this.cases.findById(caseId)));

    return {
      message:
        uniqueCaseIds.length === 1
          ? 'Case assigned to staff member successfully'
          : `${uniqueCaseIds.length} cases assigned to staff member successfully`,
      data: updatedCases.filter(Boolean),
    };
  }

  async updateDisputeStatus(id: string, user: User, payload: UpdateDisputeStatusDto): Promise<ServiceResponse<any>> {
    const dispute = await this.dispute.findOne({ _id: id });

    if (!dispute) throw new NotFoundException('Dispute not found.');
    if (dispute.status !== DisputeStatus.OPEN) {
      throw new BadRequestException(`This dispute has already been ${dispute.status.toLowerCase()}.`);
    }

    const callCase = await this.cases.findOne({ _id: dispute.caseId });
    if (!callCase) throw new NotFoundException('Associated case not found.');

    const { disputeUpdate, caseUpdate } = this.getDisputeStatusUpdates(payload.status, dispute, callCase, user._id);

    await this.dispute.findOneAndUpdate({ _id: id, status: DisputeStatus.OPEN }, { $set: disputeUpdate });
    await this.cases.findOneAndUpdate({ _id: callCase._id }, { $set: caseUpdate });

    return {
      data: {
        disputeId: dispute._id,
        status: payload.status,
        caseId: callCase._id,
      },
      message: `Dispute successfully ${payload.status.toLowerCase()}.`,
    };
  }

  /**
   * PRIVATE METHODS
   */

  private validateAccounts(caze: Case, caseUpdate: Record<string, any>): void {
    const { paymentAccount, paymentBank } = { ...caze.toObject(), ...caseUpdate };

    const accountChanged = 'paymentAccount' in caseUpdate || 'paymentBank' in caseUpdate;
    const guarantors: ICaseGuarantor[] = caseUpdate.guarantors ?? [];

    if (
      (accountChanged && paymentAccount && !paymentBank) ||
      guarantors.some(({ accountNumber, bankName }) => accountNumber && !bankName)
    )
      throw new BadRequestException('A bank is required for every account number');
  }

  private getStatusUpdates(caze: Case, status: CaseStatus, reason?: string): Record<string, any> {
    const now = new Date();
    const isPaid = CASE_PAID_STATUSES.includes(status);

    const updates: Record<string, any> = {
      recoveredAt: isPaid ? (caze.recoveredAt ?? now) : null,
      closedAt: isPaid ? (caze.closedAt ?? now) : null,
    };

    if (CASE_STOP_STATUSES.includes(status)) return { ...updates, paused: true, pauseReason: reason, pausedAt: now };
    if (CASE_STOP_STATUSES.includes(caze.status))
      return { ...updates, paused: false, pauseReason: null, pausedAt: null };

    return updates;
  }

  private async cancelSchedules(caseId: ObjectId): Promise<void> {
    await Promise.all([
      this.call.updateMany(
        { caseId, status: { $ne: CallScheduleStatus.COMPLETED } },
        { $set: { status: CallScheduleStatus.CANCELLED } },
      ),
      this.message.updateMany(
        {
          caseId,
          type: MessageType.RECOVERY,
          status: { $in: [MessageScheduleStatus.PENDING, MessageScheduleStatus.FAILED] },
        },
        { $set: { status: MessageScheduleStatus.CANCELLED } },
      ),
    ]);
  }

  private async restoreCalls(caseId: ObjectId): Promise<void> {
    await this.call.updateMany(
      { caseId, status: CallScheduleStatus.CANCELLED },
      { $set: { status: CallScheduleStatus.PENDING } },
    );
  }

  private async resumeWrongNumberCases(customerId: ObjectId): Promise<void> {
    const now = new Date();

    const pausedCases = await this.cases.find({
      customerId,
      paused: true,
      pauseReason: WRONG_NUMBER_PAUSE_REASON,
      status: { $nin: CASE_STOP_STATUSES },
    });

    for (const { _id: caseId, recoveryState, prevRecoveryState } of pausedCases) {
      await this.cases.updateOne(
        { _id: caseId },
        {
          $set: {
            paused: false,
            pauseReason: null,
            pausedAt: null,
            ...(recoveryState === RecoveryState.CONTACT_UNVERIFIED && {
              recoveryState: prevRecoveryState ?? null,
              recoveryStateUpdatedAt: now,
            }),
          },
        },
      );

      const [lastCall] = await this.call.find(
        { caseId, status: CallScheduleStatus.COMPLETED },
        { sort: { completedAt: -1 } },
      );
      if (!lastCall) continue;

      await this.call.updateOne(
        { _id: lastCall._id },
        { $set: { status: CallScheduleStatus.PENDING, scheduledFor: now }, $unset: { completedAt: 1 } },
      );
    }
  }

  private async findCaseWithPhone(caze: Case, phones: (string | undefined)[]): Promise<Case | null> {
    const suffixes = phones.filter(Boolean).map((phone) => new RegExp(`${phoneNationalDigits(phone)}$`));
    if (!suffixes.length) return null;

    const customers = await this.customer.find({
      _id: { $ne: caze.customerId },
      $or: [{ phone: { $in: suffixes } }, { alternativePhone: { $in: suffixes } }],
    });
    if (!customers.length) return null;

    return this.cases.findOne({ customerId: { $in: customers.map(({ _id }) => _id) } });
  }

  private calculateDebtAge(dueDate: Date): number {
    const due = new Date(dueDate);

    const ageInMilliseconds = Date.now() - due.getTime();

    return Math.max(0, Math.floor(ageInMilliseconds / (1000 * 60 * 60 * 24)));
  }

  private validateExcelCaseRow(row: ExcelCaseRow): void {
    if (!row.customerName?.trim()) throw new BadRequestException('Customer name is required');
    if (!row.customerPhone?.trim()) throw new BadRequestException('Customer phone is required');

    if (
      row.outstandingBalance === null ||
      row.outstandingBalance === undefined ||
      String(row.outstandingBalance).trim() === ''
    )
      throw new BadRequestException('Outstanding balance is required');

    const outstandingBalance = Number(String(row.outstandingBalance).replace(/,/g, ''));

    if (!Number.isFinite(outstandingBalance) || outstandingBalance < 0) {
      throw new BadRequestException('Outstanding balance must be a valid non-negative number');
    }
  }

  private async createCaseRecord(
    creator: User,
    payload: any,
    source: CaseSource,
    context?: UploadContext,
  ): Promise<CaseDocument> {
    const { merchantId, dueDate, merchantName, merchantPhone, customerName, customerPhone, classification } = payload;

    if (dueDate && new Date(dueDate) > new Date()) throw new BadRequestException('Due date cannot be in the future');

    let merchant: MerchantDocument;

    if (merchantId) {
      merchant = await this.merchant.findById(merchantId);
      if (!merchant) throw new NotFoundException('Merchant not found');
    } else {
      if (!merchantName || !merchantPhone)
        throw new BadRequestException('Merchant name and phone are required when merchant ID is not provided');

      merchant = await this.findOrCreateMatch(
        this.merchant,
        merchantName,
        merchantPhone,
        creator?._id,
        classification,
        context?.merchantCache,
      );

      if (!merchant) throw new NotFoundException('Merchant not found');
    }

    const customer = await this.findOrCreateMatch(
      this.customer,
      customerName,
      customerPhone,
      creator?._id,
      RecoveryClassification.MERCHANT,
      context?.customerCache,
    );
    if (!customer) throw new NotFoundException('Customer not found');

    const caseQuery = {
      merchantId: merchant?._id,
      customerId: customer?._id,
      status: CaseStatus.NEW_IMPORTED,
    };

    const caseExist = await this.cases.findOne(caseQuery);
    if (caseExist) throw new BadRequestException('A recovery case already active for debtor and merchant');

    const caseId = await this.generateCaseId(merchant);

    const newClassification =
      merchant.type === MerchantType.FINANCIAL_INSTITUTION
        ? RecoveryClassification.FINANCIAL_INSTITUTION
        : RecoveryClassification.MERCHANT;

    const schedule = this.buildRecoverySchedule(newClassification);

    const data = await this.cases.create({
      ...payload,
      caseId,
      classification: newClassification,
      merchantId: merchant?._id,
      customerId: customer?._id,
      debtAge: this.calculateDebtAge(dueDate),
      source,
      schedule,
    });

    return data;
  }

  private mapExcelRowToCreateCaseDto(row: ExcelCaseRow) {
    const outstandingBalance = Number(this.sanitizeExcelValue(row.outstandingBalance).replace(/,/g, ''));

    return {
      ...row,
      customerName: this.sanitizeExcelValue(row.customerName),
      customerPhone: this.normalizePhone(row.customerPhone),
      outstandingBalance,
      amount: outstandingBalance,
      classification: this.sanitizeExcelValue(row.classification),
      product: this.sanitizeExcelValue(row.product),
      paymentAccount: this.sanitizeExcelValue(row.paymentAccount),
      comment: this.sanitizeExcelValue(row.comment),
      description: this.sanitizeExcelValue(row.description),
      merchantName: this.sanitizeExcelValue(row.merchantName),
      merchantPhone: this.normalizePhone(row.merchantPhone),
      dueDate: this.sanitizeExcelDate(row.dueDate),
    };
  }

  private buildRecoverySchedule(classification: RecoveryClassification): RecoverySchedule {
    const engine =
      classification === RecoveryClassification.MERCHANT
        ? RecoveryClassification.MERCHANT
        : RecoveryClassification.FINANCIAL_INSTITUTION;

    return {
      engine,
      duration: RECOVERY_ENGINES[engine].duration ?? 0,
      status: RecoveryScheduleStatus.PENDING,
      completed: false,
      attempts: 0,
      currentDay: 0,
      lastProcessedDay: 0,
      call: { scheduled: false, total: 0 },
      messaging: { scheduled: false, total: 0 },
      task: { scheduled: false, total: 0 },
    };
  }

  private sanitizeExcelValue(value: any): string {
    if (value === null || value === undefined) return '';

    let sanitized = String(value).trim();

    sanitized = sanitized.replace(/^'+/, '').trim();
    sanitized = sanitized.replace(/^["']+|["']+$/g, '').trim();

    return sanitized;
  }

  private normalizePhone(phone: unknown): string {
    return this.sanitizeExcelValue(phone).replace(/\D/g, '');
  }

  private getPhoneCandidates(phone: unknown): string[] {
    const normalized = this.normalizePhone(phone);
    if (!normalized) return [];

    const candidates = new Set<string>([normalized]);

    let localNumber = normalized;

    if (localNumber.startsWith('234')) {
      localNumber = localNumber.slice(3);
    } else if (localNumber.startsWith('0')) {
      localNumber = localNumber.slice(1);
    }

    candidates.add(localNumber);
    candidates.add(`0${localNumber}`);
    candidates.add(`234${localNumber}`);

    return [...candidates].filter(Boolean);
  }

  private async findOrCreateMatch(
    service: any,
    name: string,
    phone: string,
    creatorId: ObjectId,
    classification = RecoveryClassification.MERCHANT,
    cache?: Map<string, any>,
  ) {
    const candidates = this.getPhoneCandidates(phone);

    const cacheKey = candidates.length ? [...candidates].sort().join(':') : undefined;
    if (cacheKey && cache?.has(cacheKey)) return cache.get(cacheKey);

    if (candidates.length) {
      const existing = await service.findOne({
        $or: [{ phone: { $in: candidates } }, { alternativePhone: { $in: candidates } }],
      });
      if (existing) return existing;
    }

    const type =
      String(classification) === String('financial_institution')
        ? MerchantType.FINANCIAL_INSTITUTION
        : MerchantType.STANDARD;

    const entity = await service.findOrCreate({
      name,
      phone,
      createdBy: creatorId,
      type,
    });

    if (cacheKey && cache) cache.set(cacheKey, entity);

    return entity;
  }

  private sanitizeExcelDate(value: unknown): string | undefined {
    if (value === null || value === undefined || value === '') {
      return undefined;
    }

    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) throw new BadRequestException('Invalid due date');

      const year = value.getFullYear();
      const month = String(value.getMonth() + 1).padStart(2, '0');
      const day = String(value.getDate()).padStart(2, '0');

      return `${year}-${month}-${day}`;
    }

    const sanitized = this.sanitizeExcelValue(value);

    if (!sanitized) return undefined;
    if (/^\d{4}-\d{2}-\d{2}$/.test(sanitized)) {
      const [year, month, day] = sanitized.split('-').map(Number);
      const date = new Date(Date.UTC(year, month - 1, day));

      if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        throw new BadRequestException('Invalid due date');
      }

      return sanitized;
    }

    throw new BadRequestException('Due date must be a valid Excel date or YYYY-MM-DD');
  }

  private async generateCaseId(merchant: MerchantDocument): Promise<string> {
    const prefix = merchant.type === MerchantType.FINANCIAL_INSTITUTION ? 'CF' : 'CA';

    return this.shared.generateSequentialId('caseId', prefix, 5);
  }

  private getDisputeStatusUpdates(
    status: DisputeStatus,
    dispute: Dispute,
    callCase: Case,
    userId: ObjectId,
  ): { disputeUpdate: Record<string, any>; caseUpdate: Record<string, any> } {
    const now = new Date();

    const disputeUpdate: Record<string, any> = { status };
    const caseUpdate: Record<string, any> = { updatedAt: now };

    switch (status) {
      case DisputeStatus.APPROVED: {
        const disputedAmount = Number(dispute?.disputedAmount) || 1;

        if (!disputedAmount || disputedAmount <= 0) throw new BadRequestException('Invalid disputed amount.');
        if (disputedAmount > callCase.outstandingBalance)
          throw new BadRequestException('Amount cannot exceed the outstanding balance.');

        disputeUpdate.approvedAt = now;
        disputeUpdate.approvedBy = userId;

        caseUpdate.outstandingBalance = callCase.outstandingBalance - disputedAmount;

        caseUpdate.recoveryState = RecoveryState.ADJUSTED;
        caseUpdate.recoveryStateUpdatedAt = now;
        caseUpdate.paused = false;
        caseUpdate.hold = false;
        caseUpdate.holdUntil = null;
        caseUpdate.pauseReason = null;
        caseUpdate.pausedAt = null;
        caseUpdate.nextAction = 'Resume recovery on adjusted balance';
        caseUpdate.nextActionAt = now;

        if (caseUpdate.outstandingBalance <= 0) {
          caseUpdate.outstandingBalance = 0;
          caseUpdate.recoveryState = RecoveryState.RESOLVED;
          caseUpdate.recoveredAt = now;
          caseUpdate.closedAt = now;
          caseUpdate.status = CaseStatus.COMPLETED;
          caseUpdate.nextAction = 'Case resolved';
        }

        break;
      }

      case DisputeStatus.ESCALATED: {
        disputeUpdate.escalatedAt = now;
        disputeUpdate.escalatedBy = userId;

        caseUpdate.recoveryState = RecoveryState.REVIEW;
        caseUpdate.recoveryStateUpdatedAt = now;
        caseUpdate.paused = true;
        caseUpdate.hold = true;
        caseUpdate.pauseReason = 'Dispute escalated for further review';
        caseUpdate.pausedAt = now;
        caseUpdate.nextAction = 'Review escalated dispute';
        caseUpdate.nextActionAt = now;

        break;
      }

      case DisputeStatus.RESOLVED: {
        disputeUpdate.resolvedAt = now;
        disputeUpdate.resolvedBy = userId;

        caseUpdate.recoveryState = callCase.prevRecoveryState || RecoveryState.ENGAGED_NO_AGREEMENT;

        caseUpdate.recoveryStateUpdatedAt = now;
        caseUpdate.paused = false;
        caseUpdate.hold = false;
        caseUpdate.holdUntil = null;
        caseUpdate.pauseReason = null;
        caseUpdate.pausedAt = null;
        caseUpdate.nextAction = 'Resume recovery';
        caseUpdate.nextActionAt = now;

        break;
      }

      default:
        throw new BadRequestException('Invalid dispute status.');
    }

    return { disputeUpdate, caseUpdate };
  }
}
