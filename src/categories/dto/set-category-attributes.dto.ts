import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayUnique, IsArray, IsEnum, IsUUID, ValidateNested } from 'class-validator';
import { AttributeScope } from '../../generated/prisma/client.js';

export class CategoryAttributeAssignmentDto {
  @ApiProperty()
  @IsUUID('4')
  attributeDefinitionId!: string;

  @ApiProperty({ enum: AttributeScope, default: AttributeScope.PRODUCT })
  @IsEnum(AttributeScope)
  scope!: AttributeScope;
}

export class SetCategoryAttributesDto {
  @ApiProperty({ type: [CategoryAttributeAssignmentDto] })
  @IsArray()
  @ArrayUnique((item: CategoryAttributeAssignmentDto) => item.attributeDefinitionId)
  @ValidateNested({ each: true })
  @Type(() => CategoryAttributeAssignmentDto)
  attributes!: CategoryAttributeAssignmentDto[];
}