import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const source = (await readFile(new URL('../public/analytics.mjs', import.meta.url), 'utf8')).replace(/^import .*;\n/, '');
function setup(t, url) {
  const dom = new JSDOM('', { url, runScripts: 'outside-only' });
  const injections = [], views = [], w = dom.window;
  w.inject = options => injections.push(JSON.parse(JSON.stringify(options)));
  w.pageview = view => views.push(JSON.parse(JSON.stringify(view)));
  w.eval(source);
  t.after(() => w.close());
  return { injections, views, navigate(hash, event = 'hashchange') {
    w.history.replaceState(null, '', hash);
    w.dispatchEvent(new w.Event(event));
  } };
}

test('统计初次访问和哈希导航，同页不重复上报，返回页面重新计数', t => {
  const { injections, views, navigate } = setup(t, 'https://studio.test/');
  navigate('#create'); navigate('#library'); navigate('#library'); navigate('#create');
  assert.deepEqual(injections, [{ disableAutoTrack: true }]);
  assert.deepEqual(views, ['create', 'library', 'create'].map(route => ({ route: '/' + route, path: '/' + route })));
});

test('提示词工厂用 replaceState 返回工作台时也记录页面', t => {
  const { views, navigate } = setup(t, 'https://studio.test/#factory');
  navigate('#create', 'studio:navigate');
  navigate('#create');
  assert.deepEqual(views, ['factory', 'create'].map(route => ({ route: '/' + route, path: '/' + route })));
});

test('只上报白名单页面，不携带查询参数或未知哈希中的用户输入', t => {
  const { views, navigate } = setup(t, 'https://studio.test/?token=secret#factory?prompt=private');
  navigate('#admin-optimizer'); navigate('#agent?project=private'); navigate('#admin-agent'); navigate('#private-prompt');
  assert.deepEqual(views, ['factory', 'admin-optimizer', 'agent', 'admin-agent', 'create'].map(route => ({ route: '/' + route, path: '/' + route })));
});

test('本地预览不加载统计脚本或上报页面', t => {
  for (const url of ['http://127.0.0.1:4174/', 'https://localhost/', 'https://127.0.0.1/', 'https://[::1]/', 'file:///index.html']) {
    const { injections, views } = setup(t, url);
    assert.deepEqual(injections, []); assert.deepEqual(views, []);
  }
});
