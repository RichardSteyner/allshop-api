import { BadRequestException, Injectable } from '@nestjs/common';
import { AttributeType } from '../generated/prisma/client.js';

export type AttributeRule = {
  key: string;
  label: string;
  type: AttributeType;
  options: unknown;
  isRequired: boolean;
};

@Injectable()
export class ProductAttributesValidator {
  validate(rules: AttributeRule[], values: Record<string, unknown>, subject = 'atributo'): void {
    const rulesByKey = new Map(rules.map((rule) => [rule.key, rule]));
    const errors: string[] = [];

    for (const key of Object.keys(values)) {
      if (!rulesByKey.has(key)) {
        errors.push(\`Clave \${subject} desconocida: \${key}\`);
      }
    }

    for (const rule of rules) {
      const value = values[rule.key];
      if (value === undefined || value === null || value === '') {
        if (rule.isRequired) {
          errors.push(\`\${subject} \${rule.label} es obligatorio\`);
        }
        continue;
      }
      if (!this.matchesType(rule, value)) {
        errors.push(\`\${subject} \${rule.label} no cumple el tipo u opciones permitidas\`);
      }
    }

    if (errors.length) {
      throw new BadRequestException(errors);
    }
  }

  private matchesType(rule: AttributeRule, value: unknown): boolean {
    switch (rule.type) {
      case AttributeType.TEXT:
        return typeof value === 'string';
      case AttributeType.NUMBER:
        return typeof value === 'number' && Number.isFinite(value);
      case AttributeType.BOOLEAN:
        return typeof value === 'boolean';
      case AttributeType.SELECT:
        return typeof value === 'string' && this.allowedOptions(rule).includes(value);
      case AttributeType.MULTISELECT:
        return (
          Array.isArray(value) &&
          value.every((item) => typeof item === 'string' && this.allowedOptions(rule).includes(item)) &&
          new Set(value).size === value.length
        );
    }
  }

  private allowedOptions(rule: AttributeRule): string[] {
    return Array.isArray(rule.options)
      ? rule.options.filter((option): option is string => typeof option === 'string')
      : [];
  }
}