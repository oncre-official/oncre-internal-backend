import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsMongoId } from 'class-validator';
import { ObjectId } from 'mongodb';

export class UserDto {
  @ApiProperty({ description: 'User Country Code' })
  @IsString()
  countryCode: string;

  @ApiProperty({ description: 'User Phone Number' })
  @IsString()
  phone: string;

  @ApiProperty({ description: 'User Email' })
  @IsOptional()
  @IsString()
  email?: string;

  // ignored, an admin changes roles (PATCH /admin/user/:id/role). still accepted so older clients don't get a 400
  @ApiPropertyOptional({ description: 'Ignored' })
  @IsOptional()
  @IsMongoId()
  roleId?: ObjectId;

  // ignored, use PATCH /users/update-password
  @ApiPropertyOptional({ description: 'Ignored' })
  @IsOptional()
  @IsString()
  password?: string;
}
