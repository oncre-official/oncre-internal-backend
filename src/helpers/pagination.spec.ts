import { paginate } from './pagination';

describe('paginate', () => {
  it('defaults to page 1, 20 a page', () => {
    expect(paginate()).toEqual({ page: 1, limit: 20, skip: 0 });
    expect(paginate({})).toEqual({ page: 1, limit: 20, skip: 0 });
  });

  it('reads page and limit from query strings', () => {
    expect(paginate({ page: '3', limit: '10' })).toEqual({ page: 3, limit: 10, skip: 20 });
  });

  it('keeps the old skip offset working', () => {
    expect(paginate({ skip: '40', limit: '20' })).toEqual({ page: 3, limit: 20, skip: 40 });
  });

  it('page wins over skip', () => {
    expect(paginate({ page: 2, skip: 100, limit: 20 })).toEqual({ page: 2, limit: 20, skip: 20 });
  });

  it('caps the limit and ignores rubbish', () => {
    expect(paginate({ limit: 500 })).toEqual({ page: 1, limit: 100, skip: 0 });
    expect(paginate({ limit: 500 }, Infinity).limit).toBe(500);
    expect(paginate({ page: 'abc', limit: '-5' })).toEqual({ page: 1, limit: 20, skip: 0 });
  });
});
