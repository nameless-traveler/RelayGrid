import js from '@eslint/js';
import nextPlugin from '@next/eslint-plugin-next';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

// The web app must be keyboard and screen-reader friendly (WCAG 2.2 AA), so its
// source gets the strict accessibility rules, the React hooks rules, and the
// Next.js rules. `pnpm lint` must reject a deliberately bad component; see
// docs/agent-context/DEFINITION_OF_DONE.md.
const webFiles = ['apps/web/**/*.{ts,tsx}'];

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/.turbo/**',
      '**/node_modules/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  { ...jsxA11y.flatConfigs.strict, files: webFiles },
  { ...reactHooks.configs.flat.recommended, files: webFiles },
  {
    files: webFiles,
    plugins: { '@next/next': nextPlugin },
    rules: nextPlugin.configs['core-web-vitals'].rules,
  },
);
