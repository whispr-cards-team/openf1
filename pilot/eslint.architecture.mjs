export default {
  subsystems: [
    { name: 'pilot-model', pattern: 'web/timing.js', mode: 'file' },
    { name: 'pilot-demo', pattern: 'web/demo.js', mode: 'file' },
    { name: 'pilot-ui', pattern: 'web/app.js', mode: 'file' },
    { name: 'pilot-worker', pattern: 'web/sw.js', mode: 'file' },
    { name: 'pilot-web-other', pattern: 'web/**' },
    { name: 'pilot-tests', pattern: 'tests/**' },
    { name: 'pilot-config', pattern: '*.mjs', mode: 'file' },
  ],
  forbidden: [
    { from: 'pilot-model', to: '*', except_to: ['pilot-model'], why: 'Timing calculations must remain pure and independent of UI, transport and demo.' },
    { from: 'pilot-demo', to: '*', except_to: ['pilot-demo'], why: 'Synthetic demo generation has no production dependencies.' },
    { from: 'pilot-web*', to: 'pilot-tests', why: 'Production cannot depend on tests.' },
    { from: ['pilot-ui', 'pilot-model', 'pilot-demo', 'pilot-worker'], to: 'pilot-tests', why: 'Production cannot depend on tests.' },
  ],
};
