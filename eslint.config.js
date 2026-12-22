import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['node_modules/**', 'dist/**', 'data/**', '.worktrees/**', 'coverage/**', 'playwright-report/**', 'test-results/**'] },
  { files: ['**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { languageOptions: { globals: { ...globals.node, ...globals.browser } }, rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }] } },
  {
    files: ['client/**/*.{ts,tsx,js,jsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ regex: '(^|[/@])(server|content)(/|$)|shared/.*/?testing|shared/testing', message: 'Client code must never import server data, the question bank, or fixture banks.' }] }],
      'no-restricted-syntax': [
        'error',
        { selector: 'ImportExpression[source.type!=Literal]', message: 'Dynamic imports must have a literal path so the data boundary can be checked.' },
        { selector: 'ImportExpression[source.value=/(server|content|testing)/]', message: 'Client lazy imports cannot access server, content or fixture data.' },
        { selector: "CallExpression[callee.type='MemberExpression'][callee.property.name=/^(glob|globEager)$/]", message: 'Glob imports can bypass the client data boundary; use explicit imports.' },
        { selector: "CallExpression[callee.name='require']", message: 'Use ES imports so the client data boundary can be checked.' },
      ],
    },
  },
);
