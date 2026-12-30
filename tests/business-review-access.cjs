// Render the actual Risk page with isolated Strapi session states.
const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const {readFileSync} = require('node:fs');
const {renderToStaticMarkup} = require('react-dom/server');
const fileName = 'src/admin/finance/RiskSandbox.tsx';
const js = ts.transpileModule(readFileSync(fileName,'utf8'),{fileName,compilerOptions:{
  jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
}}).outputText;
function page(profile) {
  let exits=0;
  const deps={
    react:{useState:value=>[value,()=>{}]},
    'react/jsx-runtime':require('react/jsx-runtime'),
    '@strapi/strapi/admin':{
      useAuth:(_,select)=>select({...profile,logout:async()=>{exits++;}}),
      useFetchClient:()=>({post:()=>assert.fail('unexpected submission')}),
    },
    '../theme':{SurfPage:({children})=>children},
    './BusinessReview':{BusinessReview:()=>'review-panel'},
    './finance.css':{},
  };
  const api={};
  Function('exports','require',js)(api,id=>deps[id]);
  const tree=api.default();
  return {tree,html:renderToStaticMarkup(tree),exits:()=>exits};
}
test('loading, a missing profile and an account without the role are distinct',async()=>{
  const loading=page({isLoading:true});
  assert.match(loading.html,/Проверяем профиль/);
  assert.doesNotMatch(loading.html,/нет роли|Сменить аккаунт|review-panel/);
  assert.match(page({}).html,/Не удалось загрузить профиль/);
  const limited=page({user:{id:2,email:'limited@example.invalid',roles:[{code:'editor',name:'Editor'}]}});
  assert.match(limited.html,/limited@example.invalid · Editor/);
  assert.match(limited.html,/Сменить аккаунт Strapi/);
  assert.doesNotMatch(limited.html,/review-panel|Sandbox · USDT/);
  assert.equal(limited.exits(),0);
  const section=limited.tree.props.children.find(el=>el.type==='section');
  const actions=section.props.children.find(el=>el.type==='div');
  await actions.props.children.find(el=>el.props.children==='Сменить аккаунт Strapi').props.onClick();
  assert.equal(limited.exits(),1);
});
test('an admin sees their own profile and the server-authorized Business panel',()=>{
  const admin=page({user:{id:1,email:'admin@example.invalid',roles:[{code:'strapi-super-admin',name:'Super Admin'}]}});
  assert.match(admin.html,/admin@example.invalid · Super Admin/);
  assert.match(admin.html,/review-panel/);
  assert.doesNotMatch(admin.html,/Сменить аккаунт/);
  assert.equal(admin.exits(),0);
});
