import { Injectable, NotFoundException } from '@nestjs/common';

import { requestJoinFilter } from '@on/helpers/filter';
import { joinPipelineQuery } from '@on/helpers/search';
import { ServiceResponse } from '@on/utils/types';

import { QueryTaskDto } from './dto/query.dto';
import { UpdateTaskStatusDto } from './dto/update.dto';
import { TaskRepository } from './repository/task.repository';
import { StaffTaskStatus } from './types/index.interface';

@Injectable()
export class TaskService {
  constructor(private readonly task: TaskRepository) {}

  async find(query: QueryTaskDto, skip: number = 0, limit: number = 20): Promise<ServiceResponse<any>> {
    const { search } = query;

    const { query: filter, queryAfterJoins } = requestJoinFilter(query, {
      convertToRegex: false,
      relationFields: {
        caseClassification: 'case.classification',
        caseRecoveryState: 'case.recoveryState',
        caseStatus: 'case.status',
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
          from: 'cases',
          localField: 'caseId',
          foreignField: '_id',
          as: 'case',
        },
        {
          from: 'customers',
          localField: 'customerId',
          foreignField: '_id',
          as: 'customer',
        },
      ],
    });

    const strategies = {
      search: () =>
        this.task.aggregateAndCount(pipeline, {
          aggregate: { skip, limit },
        }),

      relation: () =>
        this.task.aggregateAndCount(pipeline, {
          aggregate: { skip, limit },
        }),

      normal: () =>
        this.task.findAndCount(filter, {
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

    return { data, message: 'tasks successfully fetched' };
  }

  async queue(query: Record<string, any>, skip: number = 0, limit: number = 20): Promise<ServiceResponse<any>> {
    const { search, scheduledFor } = query;

    const now = new Date();

    const caseFilter = {
      scheduledFor: {
        ...(scheduledFor || {}),
        $lte: scheduledFor?.$lte && scheduledFor.$lte < now ? scheduledFor.$lte : now,
      },
      status: { $ne: StaffTaskStatus.COMPLETED },
    };

    let pipeline: any[] = [];

    if (search) {
      pipeline = joinPipelineQuery({
        search,
        fields: ['title'],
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

    const data = await this.task.aggregateAndCount(pipeline, {
      aggregate: { skip, limit },
    });

    return { data, message: 'tasks successfully fetched' };
  }

  async updateStatus(id: string, payload: UpdateTaskStatusDto): Promise<ServiceResponse<any>> {
    const { status } = payload;

    const task = await this.task.findById(id);
    if (!task) throw new NotFoundException('Task not found');

    const updateData: Record<string, any> = {
      status,
      completedAt: status === StaffTaskStatus.COMPLETED ? new Date() : null,
    };

    await task.updateOne(updateData);

    return { data: task, message: 'Task status successfully updated' };
  }
}
