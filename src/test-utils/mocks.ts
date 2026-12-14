import { HttpException } from '@nestjs/common';
import { ObjectId } from 'mongodb';

// fake repository, every BaseRepository method is a jest.fn
export function mockRepo(overrides: Record<string, jest.Mock> = {}): Record<string, jest.Mock> & any {
  const methods = [
    'find',
    'findOne',
    'findById',
    'findAndCount',
    'findOneAndUpdate',
    'count',
    'create',
    'updateOne',
    'updateMany',
    'updateById',
    'deleteOne',
    'deleteMany',
    'deleteById',
  ];
  const repo: Record<string, jest.Mock> = {};
  for (const method of methods) repo[method] = jest.fn().mockResolvedValue(null);
  repo.count.mockResolvedValue(0);
  repo.find.mockResolvedValue([]);
  repo.create.mockImplementation((payload: any) => Promise.resolve({ _id: new ObjectId(), ...payload }));

  return Object.assign(repo, overrides);
}

// fake mongoose query so things like find().sort().limit().exec() work
export function chain(result: unknown): any {
  const query: any = {};
  for (const method of ['sort', 'limit', 'lean', 'select', 'skip']) query[method] = jest.fn(() => query);
  query.exec = jest.fn().mockResolvedValue(result);

  return query;
}

// returns the error a call throws so the test can look at it
export async function errorOf(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (error) {
    return error;
  }

  throw new Error('expected the call to fail');
}

export function bodyOf(error: unknown): any {
  return error instanceof HttpException ? error.getResponse() : undefined;
}

export const id = () => new ObjectId();
