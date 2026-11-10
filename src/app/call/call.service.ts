import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { joinSearchQuery } from '@on/helpers/search';
import { ServiceResponse } from '@on/utils/types';

import { User } from '../user/model/user.model';

import { LogCallDto } from './dto/log.dto';
import { QueryCallDto } from './dto/query.dto';
import { CallLog } from './model/call-log.model';
import { CallLogRepository } from './repository/call-log.repository';
import { CallRepository } from './repository/call.repository';
import { OutcomeService } from './service/outcome.service';
import { CallScheduleStatus } from './types/index.interface';

@Injectable()
export class CallService {
  constructor(
    private readonly call: CallRepository,
    private readonly outcome: OutcomeService,
    private readonly callLog: CallLogRepository,
  ) {}

  async find(query: QueryCallDto, skip: number = 0, limit: number = 20): Promise<ServiceResponse<any>> {
    const { search } = query;

    const joinQuery = joinSearchQuery({
      search,
      fields: [],
      query,
      joins: [],
    });

    const strategies = {
      search: () => this.call.aggregateAndCount(joinQuery, { aggregate: { skip, limit } }),
      normal: () =>
        this.call.findAndCount(query, {
          aggregate: { skip, limit },
          populate: [{ path: 'case' }],
          sort: { createdAt: -1 },
        }),
    };

    const data = search ? await strategies.search() : await strategies.normal();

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
      status: { $ne: CallScheduleStatus.COMPLETED },
    };

    let pipeline: any[] = [];

    if (search) {
      pipeline = joinSearchQuery({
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
    const { callId, outcome, note } = payload;

    const call = await this.call.findById(callId, { populate: [{ path: 'case', populate: { path: 'merchant' } }] });
    if (!call) throw new NotFoundException('Call with id not found');

    if (call.status === CallScheduleStatus.COMPLETED) throw new BadRequestException('Call has already been logged');

    const agentId = user && user?.staff ? user?.staff?._id : null;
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
      outcome,
      note,
      attemptedAt: new Date(),
    };

    const log = await this.callLog.create(logPayload);

    await this.outcome.handleOutcome({ call, outcome, case: call.case });

    const completedCall = await this.call.findOneAndUpdate(
      { _id: call._id, status: { $ne: CallScheduleStatus.COMPLETED }, attempts: call.attempts ?? 0 },
      {
        $set: {
          status: CallScheduleStatus.COMPLETED,
          completedAt: logPayload.attemptedAt,
          outcome,
          note,
        },
        $inc: { attempts: 1 },
      },
    );

    if (!completedCall) throw new BadRequestException('Call was updated by another request. Refresh and try again.');

    return { data: log, message: `Call logged successfully` };
  }
}
