/**
 * The leaves of a table's validator (`schema.tables[t].validator.json`), each with its field path:
 * `a.b` for a nested field, `a[]` for an array's items, `a{}` for a record's values. A union's members
 * share their path. The ruling's tests and the seed filter read the schema through this one walk.
 */

export type ValidatorJson =
  | { type: 'id'; tableName: string }
  | { type: 'object'; value: Record<string, { fieldType: ValidatorJson; optional: boolean }> }
  | { type: 'array'; value: ValidatorJson }
  | { type: 'union'; value: ValidatorJson[] }
  | { type: 'record'; keys: ValidatorJson; values: { fieldType: ValidatorJson } }
  | { type: 'literal'; value: unknown }
  | { type: 'any' }
  | { type: string };

export type FieldPath =
  | { path: string; kind: 'id'; table: string }
  | { path: string; kind: 'literal'; value: unknown }
  | { path: string; kind: 'any' }
  | { path: string; kind: 'other'; type: string };

export function fieldPaths(
  validator: ValidatorJson,
  path = '',
  out: FieldPath[] = [],
): FieldPath[] {
  const v = validator as { type: string; tableName?: string; value?: unknown; values?: unknown };
  switch (v.type) {
    case 'id':
      out.push({ path, kind: 'id', table: v.tableName as string });
      break;
    case 'object':
      for (const [key, field] of Object.entries(
        v.value as Record<string, { fieldType: ValidatorJson }>,
      )) {
        fieldPaths(field.fieldType, path ? `${path}.${key}` : key, out);
      }
      break;
    case 'array':
      fieldPaths(v.value as ValidatorJson, `${path}[]`, out);
      break;
    case 'union':
      for (const member of v.value as ValidatorJson[]) fieldPaths(member, path, out);
      break;
    case 'record':
      fieldPaths((v.values as { fieldType: ValidatorJson }).fieldType, `${path}{}`, out);
      break;
    case 'literal':
      out.push({ path, kind: 'literal', value: v.value });
      break;
    case 'any':
      out.push({ path, kind: 'any' });
      break;
    default:
      out.push({ path, kind: 'other', type: v.type });
  }
  return out;
}
