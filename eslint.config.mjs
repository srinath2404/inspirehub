import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: './tsconfig.eslint.json',
      },
    },
    rules: {
      // Ban style.display - use classList instead
      'no-restricted-syntax': [
        'error',
        {
          selector: 'AssignmentExpression[left.property.name="display"][left.object.property.name="style"]',
          message: 'Do not use style.display. Use classList.add/remove("hidden") instead. See CLAUDE.md CSS/JavaScript Patterns.',
        },
      ],

      // Reasonable defaults
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    ignores: ['dist/**', 'node_modules/**', '*.js'],
  }
);
