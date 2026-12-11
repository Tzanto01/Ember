import { describe, expect, it } from 'vitest';
import { habitTemplates, splitTemplateName } from './templates';

describe('splitTemplateName', () => {
  it('splits the leading emoji, also with a variation selector, from the words', () => {
    expect(splitTemplateName('💊 Medication')).toEqual({ emoji: '💊', text: 'Medication' });
    expect(splitTemplateName('☀️ Morning start')).toEqual({ emoji: '☀️', text: 'Morning start' });
  });

  it('leaves a name without a leading emoji whole', () => {
    expect(splitTemplateName('Medication')).toEqual({ emoji: null, text: 'Medication' });
  });

  it('finds an emoji and words in every built-in template', () => {
    for (const template of habitTemplates) {
      const { emoji, text } = splitTemplateName(template.name);
      expect(emoji, template.key).not.toBeNull();
      expect(text, template.key).not.toMatch(/^\p{Extended_Pictographic}/u);
    }
  });
});
