import { ApiPropertyOptional } from '@nestjs/swagger';

import { RecoveryClassification } from '@on/app/case/types/index.interface';
import { QueryDto } from '@on/utils/dto/query.dto';

import { CallDisposition, ConversationOutcome } from '../types/index.interface';

export class QueryCallDto extends QueryDto {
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
}

export class QueryCallLogDto extends QueryDto {
  @ApiPropertyOptional()
  caseId?: string;

  @ApiPropertyOptional()
  callId?: string;

  @ApiPropertyOptional()
  merchantId?: string;

  @ApiPropertyOptional()
  customerId?: string;

  @ApiPropertyOptional()
  agentId?: string;

  @ApiPropertyOptional()
  day?: number;

  @ApiPropertyOptional({ enum: CallDisposition })
  disposition?: CallDisposition;

  @ApiPropertyOptional({ enum: RecoveryClassification })
  engine?: RecoveryClassification;

  @ApiPropertyOptional({ enum: ConversationOutcome })
  outcome?: ConversationOutcome;
}
