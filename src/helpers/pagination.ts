export const DEFAULT_PAGE = 1;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;

export interface IPageQuery {
  page?: number | string;
  limit?: number | string;
  // old lists sent an offset instead of a page. still read so the staff app keeps working
  skip?: number | string;
}

export interface IPage {
  page: number;
  limit: number;
  skip: number;
}

function wholeNumber(value: number | string | undefined, min: number): number | undefined {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed >= min ? parsed : undefined;
}

/**
 * page 1 and 20 a page unless the query says otherwise. query values come in as strings.
 * page wins over skip when both are sent.
 */
export function paginate(query: IPageQuery = {}, maxLimit = MAX_LIMIT): IPage {
  const limit = Math.min(wholeNumber(query.limit, 1) ?? DEFAULT_LIMIT, maxLimit);
  const page = wholeNumber(query.page, 1);
  if (page) return { page, limit, skip: (page - 1) * limit };

  const skip = wholeNumber(query.skip, 0);
  if (skip !== undefined) return { page: Math.floor(skip / limit) + 1, limit, skip };

  return { page: DEFAULT_PAGE, limit, skip: 0 };
}
