import { describe, expect, it } from 'vitest';
import { csvCell } from '../shared/csv.js';

describe('csvCell', () => {
  it('quotes and escapes double quotes', () => {
    expect(csvCell('Dinner "Chokhi Dhani", Jaipur')).toBe('"Dinner ""Chokhi Dhani"", Jaipur"');
  });
  it('neutralises spreadsheet formula injection', () => {
    for (const evil of ['=HYPERLINK("x")', '+1', '-2+3', '@SUM(A1)']) {
      expect(csvCell(evil).startsWith(`"'`)).toBe(true);
    }
  });
  it('leaves numbers (including negatives) untouched', () => {
    expect(csvCell(-12)).toBe('"-12"');
    expect(csvCell('12.50')).toBe('"12.50"');
  });
});
