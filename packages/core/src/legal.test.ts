import { describe, expect, it } from 'vitest';
import { FEATURES, LEGAL_DOCUMENTS, legalDraftNotice, legalMissing, legalParts } from './index.js';

describe('pages légales', () => {
  it('ont des adresses et des ancres uniques, distinctes des modules', () => {
    const paths = [...LEGAL_DOCUMENTS.map((d) => d.path), ...FEATURES.map((f) => f.path)];
    expect(new Set(paths).size).toBe(paths.length);
    for (const d of LEGAL_DOCUMENTS) {
      expect(new Set(d.sections.map((s) => s.id)).size).toBe(d.sections.length);
    }
  });

  it('repèrent les passages à compléter, sans crochet oublié', () => {
    expect(legalParts('Adresse : [À COMPLÉTER : rue].')).toEqual([
      { text: 'Adresse : ', missing: false },
      { text: '[À COMPLÉTER : rue]', missing: true },
      { text: '.', missing: false },
    ]);
    for (const d of LEGAL_DOCUMENTS) {
      const found = JSON.stringify(d).split('[À COMPLÉTER').length - 1;
      expect(legalMissing(d)).toBe(found);
    }
    expect(legalDraftNotice(1)).toContain('1 passage reste');
  });
});
