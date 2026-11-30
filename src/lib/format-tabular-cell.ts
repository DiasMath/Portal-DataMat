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
  if (column.toLowerCase() === 'tags' && Array.isArray(value) && value.length > 0 &&
      value.every((tag) => tag !== null && typeof tag === 'object' && !Array.isArray(tag) &&
        typeof (tag as Record<string, unknown>).name === 'string')) {
    return value.map((tag) => (tag as { name: string }).name).join(', ');
  }
  return formatTabularCell(value);
}
