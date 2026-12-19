import { BadRequestException } from '@nestjs/common';
import { AttributeType } from '../generated/prisma/client.js';
import { ProductAttributesValidator } from './product-attributes.validator.js';

describe('ProductAttributesValidator', () => {
  const validator = new ProductAttributesValidator();
  const rules = [
    {
      key: 'material',
      label: 'Material',
      type: AttributeType.TEXT,
      options: [],
      isRequired: true,
    },
    {
      key: 'talla',
      label: 'Talla',
      type: AttributeType.SELECT,
      options: ['S', 'M', 'L'],
      isRequired: true,
    },
    {
      key: 'colores',
      label: 'Colores',
      type: AttributeType.MULTISELECT,
      options: ['Azul', 'Rojo'],
      isRequired: false,
    },
  ];

  it('accepts values that match the category schema', () => {
    expect(() =>
      validator.validate(rules, { material: 'algodón', talla: 'M', colores: ['Azul'] }),
    ).not.toThrow();
  });

  it('rejects unknown keys, missing required values, and invalid options', () => {
    expect(() =>
      validator.validate(rules, { talla: 'XXL', color: 'Negro', colores: ['Verde'] }),
    ).toThrow(BadRequestException);
  });

  it('checks scalar types for number and boolean attributes', () => {
    const scalarRules = [
      {
        key: 'peso',
        label: 'Peso',
        type: AttributeType.NUMBER,
        options: [],
        isRequired: true,
      },
      {
        key: 'reciclable',
        label: 'Reciclable',
        type: AttributeType.BOOLEAN,
        options: [],
        isRequired: false,
      },
    ];
    expect(() => validator.validate(scalarRules, { peso: '10' })).toThrow(BadRequestException);
    expect(() => validator.validate(scalarRules, { peso: 10, reciclable: true })).not.toThrow();
  });
});