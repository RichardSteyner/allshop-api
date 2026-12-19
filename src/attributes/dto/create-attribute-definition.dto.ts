import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AttributeType } from '../../generated/prisma/client.js';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Min,
  MinLength,
} from 'class-validator';

export class CreateAttributeDefinitionDto {
  @ApiProperty({ example: 'etapa_vida' })
  @IsString()
  @Matches(/^[a-z][a-z0-9_]*$/)
  key!: string;

  @ApiProperty({ example: 'Etapa de vida' })
  @IsString()
  @MinLength(1)
  label!: string;

  @ApiProperty({ enum: AttributeType })
  @IsEnum(AttributeType)
  type!: AttributeType;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  options?: unknown[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  unit?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isFilterable?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  showInCard?: boolean;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;
}