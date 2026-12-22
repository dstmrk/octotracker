// `npm run lint` parte dalla radice del repository, così copre anche webapp/.
import js from '@eslint/js';

const globals = (...names) => ({
  languageOptions: { globals: Object.fromEntries(names.map((name) => [name, 'readonly'])) },
});

export default [
  { ignores: ['serverless/dist/', 'serverless/.tgcloud/'] },
  js.configs.recommended,
  // `const { daTogliere, ...resto } = oggetto` è il modo di togliere un campo.
  { rules: { 'no-unused-vars': ['error', { ignoreRestSiblings: true }] } },
  // Il runtime di Telegram non è Node: qui solo i nomi già provati là, così
  // process, Buffer o setTimeout vengono segnalati prima di pubblicare.
  { files: ['serverless/tgcloud/**/*.js'], ...globals('console', 'TextDecoder', 'TextEncoder') },
  {
    files: ['serverless/scripts/**', 'serverless/test/**'],
    ...globals('AbortController', 'Buffer', 'TextDecoder', 'URL', 'URLSearchParams', 'clearTimeout', 'console',
      'process', 'setTimeout', 'structuredClone'),
    // I test escludono apposta alcuni caratteri di controllo dalle golden.
    rules: { 'no-control-regex': 'off' },
  },
  // Chart arriva da un <script> di index.html.
  {
    files: ['webapp/js/**/*.js'],
    ...globals('AbortController', 'Chart', 'URL', 'clearTimeout', 'console', 'document', 'fetch', 'setTimeout', 'window'),
  },
];
