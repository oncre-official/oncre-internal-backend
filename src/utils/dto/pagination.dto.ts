import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

import { DEFAULT_LIMIT, DEFAULT_PAGE, MAX_LIMIT } from '@on/helpers/pagination';

// page and limit for any list. read them with paginate() from helpers/pagination
export class PageQueryDto {
  @ApiPropertyOptional({ description: 'Page number, starts at 1', default: DEFAULT_PAGE, example: DEFAULT_PAGE })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    description: `Items per page, up to ${MAX_LIMIT}`,
    default: DEFAULT_LIMIT,
    example: DEFAULT_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_LIMIT)
  limit?: number;
}

// the older staff lists. separate from PageQueryDto because they never had a top limit and the staff app
// may rely on that. skip is the old offset, still read so existing callers keep working
export class PaginationDto {
  @ApiPropertyOptional({ description: 'Page number, starts at 1', default: DEFAULT_PAGE, example: DEFAULT_PAGE })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ description: 'Items per page', default: DEFAULT_LIMIT, example: DEFAULT_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;

  @ApiPropertyOptional({ description: 'Old offset, use page instead. Ignored when page is sent', deprecated: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip?: number;
}
