import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

describe('client import boundary', () => {
  it.each([
    "import '../../server/src/domain/room-state';", "import '../../content/bank.json';",
    "export * from '../../server/src/domain/room-state';", "void import('../../content/bank.json');",
    "import '../../shared/src/testing/bank';", "const path = '/content/bank.json'; void import(path);",
    "import.meta.glob('../../content/**');",
  ])('rejects %s', async source => {
    const [result] = await new ESLint().lintText(source, { filePath: 'client/src/boundary-probe.ts' });
    expect(result?.messages.some(message => message.ruleId === 'no-restricted-imports' || message.ruleId === 'no-restricted-syntax')).toBe(true);
  });
});
