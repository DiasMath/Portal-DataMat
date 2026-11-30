/** Text representation that preserves structured API values when copied or exported. */
export function formatTabularCell(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') return JSON.stringify(value) ?? String(value);
  return String(value);
}

/** Keep the full value available while making API tag lists readable in the grid. */
export function previewTabularCell(value: unknown, column: string): string {
  if (column.toLowerCase() !== 'tags') return formatTabularCell(value);

  let tags = value;
  if (typeof value === 'string' && value.startsWith('[') && value.endsWith(']')) {
    try {
      tags = JSON.parse(value);
    } catch {
      return value;
    }
  }

  if (Array.isArray(tags) && tags.length > 0 &&
      tags.every((tag) => tag !== null && typeof tag === 'object' && !Array.isArray(tag) &&
        typeof (tag as Record<string, unknown>).name === 'string')) {
    return tags.map((tag) => (tag as { name: string }).name).join(', ');
  }
  return formatTabularCell(value);
}
