import { PartialType } from '@nestjs/swagger';
import { CreateAttributeDefinitionDto } from './create-attribute-definition.dto.js';

export class UpdateAttributeDefinitionDto extends PartialType(CreateAttributeDefinitionDto) {}