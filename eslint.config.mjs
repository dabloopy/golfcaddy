import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.expo/**',
      '**/migrations/**',
      '**/*.config.js',
      '**/*.config.mjs',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,

  // Underscore prefix = deliberately unused. Near-universal TS convention, and
  // the scoring code uses it (e.g. recommend.ts's `_drop`). Without this the
  // default rule flags intentional discards as errors.
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
        },
      ],
    },
  },

  // Rule 2 in CLAUDE.md, enforced at lint level as well as by
  // the import-boundary test suite. Belt and braces: this is the
  // single most important constraint in the repo.
  {
    files: ['packages/scoring/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'react', message: 'packages/scoring must stay pure TypeScript (CLAUDE.md rule 2).' },
            { name: 'react-native', message: 'packages/scoring must stay pure TypeScript (CLAUDE.md rule 2).' },
          ],
          patterns: [
            {
              group: ['expo', 'expo-*', 'react-native/*', '@expo/*'],
              message: 'packages/scoring must stay pure TypeScript (CLAUDE.md rule 2).',
            },
          ],
        },
      ],
    },
  },
);
