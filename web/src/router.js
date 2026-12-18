import { reactive } from 'vue';

// 轻量 hash 路由：不引入 vue-router，刷新/分享/前进后退可定位。
// 新增模块只加一条 ROUTES 配置；登录用的 ?userid= 保留在顶层 query，不受影响。
const ROUTES = [
  { name: 'dashboard', pattern: /^\/dashboard$/ },
  { name: 'projects', pattern: /^\/projects$/ },
  { name: 'guide', pattern: /^\/guide$/ },
  { name: 'inbox', pattern: /^\/inbox$/ },
  { name: 'standards', pattern: /^\/standards$/ },
  { name: 'conclusions', pattern: /^\/conclusions$/ },
  { name: 'project', pattern: /^\/projects\/([^/]+)$/, params: ['code'] },
  { name: 'admin', pattern: /^\/admin(?:\/([^/]+))?$/, params: ['section'] }
];

export const route = reactive({ name: 'dashboard', params: {}, query: {}, path: '/dashboard' });

function parseQuery(text) {
  const query = {};
  for (const [key, value] of new URLSearchParams(text || '')) query[key] = value;
  return query;
}

function parse() {
  const hash = location.hash.replace(/^#/, '') || '/dashboard';
  const [path, search = ''] = hash.split('?');
  const query = parseQuery(search);
  for (const item of ROUTES) {
    const match = item.pattern.exec(path);
    if (!match) continue;
    route.name = item.name;
    route.path = path;
    route.query = query;
    route.params = {};
    (item.params || []).forEach((key, index) => {
      route.params[key] = match[index + 1] ? decodeURIComponent(match[index + 1]) : '';
    });
    return;
  }
  route.name = 'dashboard';
  route.params = {};
  route.query = query;
  route.path = '/dashboard';
}

export function buildHash({ name, params = {}, query = {} }) {
  let path = '/dashboard';
  if (name === 'projects') path = '/projects';
  else if (name === 'guide') path = '/guide';
  else if (name === 'inbox') path = '/inbox';
  else if (name === 'standards') path = '/standards';
  else if (name === 'conclusions') path = '/conclusions';
  else if (name === 'project') path = `/projects/${encodeURIComponent(params.code)}`;
  else if (name === 'admin') path = params.section ? `/admin/${params.section}` : '/admin';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return `#${path}${text ? `?${text}` : ''}`;
}

export function navigate(target, { replace = false } = {}) {
  const hash = buildHash(target);
  if (replace) {
    history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
    parse();
  } else if (location.hash !== hash) {
    location.hash = hash;
  } else {
    parse();
  }
}

export function updateQuery(patch, options = {}) {
  navigate({ name: route.name, params: route.params, query: { ...route.query, ...patch } }, options);
}

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', parse);
  parse();
}
