import { ApiPropertyOptional } from '@nestjs/swagger';

import { CaseStatus, RecoveryClassification, RecoveryState } from '@on/app/case/types/index.interface';
import { QueryDto } from '@on/utils/dto/query.dto';

export class QueryTaskDto extends QueryDto {
  @ApiPropertyOptional()
  caseId?: string;

  @ApiPropertyOptional()
  merchantId?: string;

  @ApiPropertyOptional()
  customerId?: string;

  @ApiPropertyOptional()
  agentId?: string;

  @ApiPropertyOptional()
  day?: number;

  @ApiPropertyOptional({ enum: RecoveryClassification })
  caseClassification?: RecoveryClassification;

  @ApiPropertyOptional({ enum: RecoveryState })
  caseRecoveryState?: RecoveryState;

  @ApiPropertyOptional({ enum: CaseStatus })
  caseStatus?: CaseStatus;
}
