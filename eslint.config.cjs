const globals=require('globals');
module.exports=[
  require('@eslint/js').configs.recommended,
  {files:['src/app.js'], languageOptions:{globals:{Panel:'readonly'}}},
  {files:['**/*.cjs'],languageOptions:{globals:globals.node}},
  {files:['tests/browser.cjs','tests/dom.test.cjs'],languageOptions:{globals:globals.browser}},
  {files:['src/**/*.js'],languageOptions:{sourceType:'script',globals:{...globals.browser,module:'readonly'}}},
  {rules:{'no-empty':['error',{allowEmptyCatch:true}],'no-control-regex':'off'}}
];
