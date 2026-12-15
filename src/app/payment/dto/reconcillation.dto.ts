import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class ReconcilePaymentDto {
  @ApiProperty({ enum: ['confirmed', 'partially_confirmed', 'rejected'] })
  @IsEnum(['confirmed', 'partially_confirmed', 'rejected'])
  status: 'confirmed' | 'partially_confirmed' | 'rejected';

  @ApiPropertyOptional({ description: 'Actual amount verified by the institution' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  verifiedAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
