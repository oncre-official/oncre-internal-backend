import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { requestJoinFilter } from '@on/helpers/filter';
import { joinPipelineQuery } from '@on/helpers/search';
import { ServiceResponse } from '@on/utils/types';

import { User } from '../user/model/user.model';

import { LogCallDto } from './dto/log.dto';
import { QueryCallDto, QueryCallLogDto } from './dto/query.dto';
import { CallLog } from './model/call-log.model';
import { CallLogRepository } from './repository/call-log.repository';
import { CallRepository } from './repository/call.repository';
import { OutcomeService } from './service/outcome.service';
import { CallDisposition, CallScheduleStatus, IHandleOutcome } from './types/index.interface';

@Injectable()
export class CallService {
  constructor(
    private readonly call: CallRepository,
    private readonly outcome: OutcomeService,
    private readonly callLog: CallLogRepository,
  ) {}

  async find(query: QueryCallDto, skip: number = 0, limit: number = 20): Promise<ServiceResponse<any>> {
    const { search } = query;

    const { query: filter, queryAfterJoins } = requestJoinFilter(query, {
      convertToRegex: false,
      relationFields: {
        engine: 'call.engine',
        outcome: 'outcome.outcome',
      },
    });

    const hasJoinFilters = Object.keys(queryAfterJoins).length > 0;

    const pipeline = joinPipelineQuery({
      search,
      fields: [],
      query: filter,
      queryAfterJoins,
      joins: [
        {
          from: 'customers',
          localField: 'customerId',
          foreignField: '_id',
          as: 'customer',
          searchFields: ['name', 'phone', 'address'],
        },
        {
          from: 'cases',
          localField: 'caseId',
          foreignField: '_id',
          as: 'case',
          searchFields: ['classification', 'caseId'],
        },
      ],
    });

    const strategies = {
      search: () => this.call.aggregateAndCount(pipeline, { aggregate: { skip, limit } }),
      relation: () =>
        this.callLog.aggregateAndCount(pipeline, {
          aggregate: { skip, limit },
        }),
      normal: () =>
        this.call.findAndCount(query, {
          aggregate: { skip, limit },
          populate: [{ path: 'case' }, { path: 'customer' }],
          sort: { createdAt: -1 },
        }),
    };

    const data = search
      ? await strategies.search()
      : hasJoinFilters
        ? await strategies.relation()
        : await strategies.normal();

    return { data, message: 'calls successfully fetched' };
  }

  async findLog(query: QueryCallLogDto, skip: number = 0, limit: number = 20): Promise<ServiceResponse<any>> {
    const { search } = query;

    const { query: filter, queryAfterJoins } = requestJoinFilter(query, {
      convertToRegex: false,
      relationFields: {
        engine: 'call.engine',
        outcome: 'outcome.outcome',
      },
    });

    const hasJoinFilters = Object.keys(queryAfterJoins).length > 0;

    const pipeline = joinPipelineQuery({
      search,
      fields: [],
      query: filter,
      queryAfterJoins,
      joins: [
        {
          from: 'call_outcomes',
          localField: '_id',
          foreignField: 'callLogId',
          as: 'outcome',
          searchFields: ['outcome'],
        },
        {
          from: 'customers',
          localField: 'customerId',
          foreignField: '_id',
          as: 'customer',
          searchFields: ['name', 'phone', 'address'],
        },
        {
          from: 'cases',
          localField: 'caseId',
          foreignField: '_id',
          as: 'case',
          searchFields: ['classification', 'caseId'],
        },
        {
          from: 'calls',
          localField: 'callId',
          foreignField: '_id',
          as: 'call',
        },
      ],
    });

    const strategies = {
      search: () => this.callLog.aggregateAndCount(pipeline, { aggregate: { skip, limit } }),
      relation: () =>
        this.callLog.aggregateAndCount(pipeline, {
          aggregate: { skip, limit },
        }),
      normal: () =>
        this.callLog.findAndCount(query, {
          aggregate: { skip, limit },
          populate: [{ path: 'outcome' }, { path: 'customer' }, { path: 'case' }],
          sort: { createdAt: -1 },
        }),
    };

    const data = search
      ? await strategies.search()
      : hasJoinFilters
        ? await strategies.relation()
        : await strategies.normal();

    return { data, message: 'calls successfully fetched' };
  }

  async queue(query: Record<string, any>, skip: number = 0, limit: number = 20): Promise<ServiceResponse<any>> {
    const { search, scheduledFor } = query;

    const now = new Date();

    const caseFilter = {
      scheduledFor: {
        ...(scheduledFor || {}),
        $lte: scheduledFor?.$lte && scheduledFor.$lte < now ? scheduledFor.$lte : now,
      },
      status: { $nin: [CallScheduleStatus.COMPLETED, CallScheduleStatus.CANCELLED] },
    };

    let pipeline: any[] = [];

    if (search) {
      pipeline = joinPipelineQuery({
        search,
        fields: ['note'],
        query,
        joins: [
          {
            from: 'cases',
            localField: 'caseId',
            foreignField: '_id',
            as: 'case',
            searchFields: ['product', 'description'],
          },
          {
            from: 'customers',
            localField: 'customerId',
            foreignField: '_id',
            as: 'customer',
            searchFields: ['name', 'phone', 'address'],
          },
        ],
      });
    } else {
      pipeline = [
        { $lookup: { from: 'cases', localField: 'caseId', foreignField: '_id', as: 'case' } },
        { $unwind: '$case' },
        { $lookup: { from: 'customers', localField: 'customerId', foreignField: '_id', as: 'customer' } },
        { $unwind: '$customer' },
      ];
    }

    if (search) pipeline.push({ $unwind: '$customer' });
    pipeline.push({ $match: { ...caseFilter, ...query } });

    const data = await this.call.aggregateAndCount(pipeline, {
      aggregate: { skip, limit },
    });

    return { data, message: 'calls successfully fetched' };
  }

  async log(user: User, payload: LogCallDto): Promise<ServiceResponse<CallLog>> {
    const { callId, disposition, outcome, note, identityConfirmed } = payload;

    this.validateLogPayload(payload);

    const call = await this.call.findById(callId, { populate: [{ path: 'case', populate: { path: 'merchant' } }] });
    if (!call) throw new NotFoundException('Call with id not found');

    if (call.status === CallScheduleStatus.COMPLETED) throw new BadRequestException('Call has already been logged');
    if (call.status === CallScheduleStatus.CANCELLED) throw new BadRequestException('Call has been cancelled');

    const agentId = user && user?.staff ? user?.staff?._id : call.case?.agentId;
    if (!agentId) throw new BadRequestException('Agent id can not be null');

    const attemptNumber = (call.attempts ?? 0) + 1;

    const logPayload = {
      callId: call._id,
      caseId: call.caseId,
      agentId,
      merchantId: call.merchantId,
      customerId: call.customerId,
      day: call.day,
      attemptNumber,
      disposition,
      identityConfirmed,
      reasonNothingAgreed: payload.reasonNothingAgreed,
      switchedOffDetails: payload.switchedOffDetails,
      wrongNumberDetails: payload.wrongNumberDetails,
      note,
      attemptedAt: new Date(),
    };

    const log = await this.callLog.create(logPayload);

    const outcomePayload: IHandleOutcome = {
      call,
      case: call.case,
      log,
      disposition,
      outcome: outcome?.conversationOutcome,
      payload: outcome?.data,
    };

    await this.outcome.handleOutcome(outcomePayload);

    const completedCall = await this.call.findOneAndUpdate(
      { _id: call._id, status: { $ne: CallScheduleStatus.COMPLETED }, attempts: call.attempts ?? 0 },
      {
        $set: {
          status: CallScheduleStatus.COMPLETED,
          completedAt: logPayload.attemptedAt,
        },
        $inc: { attempts: 1 },
      },
    );

    if (!completedCall) throw new BadRequestException('Call was updated by another request. Refresh and try again.');

    return { data: log, message: `Call logged successfully` };
  }

  /**
   * PRIVATE METHODS
   */
  private validateLogPayload(payload: LogCallDto): void {
    const { disposition, outcome, identityConfirmed, reasonNothingAgreed, switchedOffDetails, wrongNumberDetails } =
      payload;

    if (disposition === CallDisposition.ANSWERED) {
      if (identityConfirmed === undefined)
        throw new BadRequestException('Identity confirmation is required for answered calls.');

      if (!outcome && !reasonNothingAgreed)
        throw new BadRequestException('Provide a reason when no conversation outcome is selected.');

      if (switchedOffDetails || wrongNumberDetails)
        throw new BadRequestException('Switched-off and wrong-number details are not valid for answered calls.');
    }

    if (disposition === CallDisposition.NO_ANSWER) {
      if (outcome || identityConfirmed !== undefined || reasonNothingAgreed || switchedOffDetails || wrongNumberDetails)
        throw new BadRequestException('No-answer calls cannot contain conversation outcome or contact details.');
    }

    if (disposition === CallDisposition.SWITCHED_OFF) {
      if (outcome || identityConfirmed !== undefined || reasonNothingAgreed || wrongNumberDetails) {
        throw new BadRequestException(
          'Switched-off calls cannot contain conversation outcomes or wrong-number details.',
        );
      }
    }

    if (disposition === CallDisposition.WRONG_NUMBER) {
      if (!wrongNumberDetails) throw new BadRequestException('Wrong-number details are required.');
      if (outcome || identityConfirmed !== undefined || reasonNothingAgreed || switchedOffDetails) {
        throw new BadRequestException(
          'Wrong-number calls cannot contain conversation outcomes or other disposition details.',
        );
      }
    }
  }
}
