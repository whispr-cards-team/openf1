import boundaries from 'eslint-plugin-boundaries';
import globals from 'globals';
import architecture from './eslint.architecture.mjs';
const names = architecture.subsystems.map(s => s.name);
function expand(spec, except = []) {
  const resolve = v => (Array.isArray(v) ? v : [v]).flatMap(n => n === '*' ? names : n.endsWith('*') ? names.filter(x => x.startsWith(n.slice(0, -1))) : [n]);
  return resolve(spec).filter(n => !resolve(except).includes(n));
}
export default [
  { ignores: ['node_modules/**'] },
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.browser, ...globals.node, ...globals.serviceworker } },
    plugins: { boundaries },
    settings: { 'boundaries/elements': architecture.subsystems.map(({name, ...s}) => ({type: name, ...s})), 'boundaries/include': ['**/*.{js,mjs}'] },
    rules: {
      'boundaries/no-unknown-files': 'error',
      'boundaries/dependencies': ['error', {default: 'allow', policies: architecture.forbidden.map(e => ({from: {element: {type: expand(e.from, e.except)}}, disallow: {to: {element: {type: expand(e.to, e.except_to)}}}, message: e.why}))}],
      'no-undef': 'error',
      'no-unused-vars': ['error', {argsIgnorePattern: '^_'}],
      'no-restricted-syntax': ['error', {selector: 'ImportExpression[source.type!="Literal"]', message: 'Use literal import paths so boundaries can be checked.'}],
    },
  },
  { files: ['web/timing.js'], rules: {'no-restricted-globals': ['error', 'fetch', 'window', 'document', 'localStorage', 'navigator']} },
];
