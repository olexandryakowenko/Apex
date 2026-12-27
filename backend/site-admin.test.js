import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import express from 'express';
import { installAdmin } from './site-admin.js';
import { createSiteStore, defaults, publicSettings } from './site-store.js';

const random = () => randomBytes(20).toString('hex');
const credentials = prefix => ({username:prefix + random().slice(0,8), password:random()});
const initial = {settings:defaults, revision:0, updatedAt:null};
const changed = {...defaults, email:'contact@example.test', phones:['+380501234567','+380671234568']};

// Match the store interface, including optimistic writes and immutable account identities.
function memoryStore() {
  const accounts = new Map();
  let snapshot = initial;
  return {
    async read() { return structuredClone(snapshot); },
    async write(settings, revision) {
      if (revision !== snapshot.revision) return null;
      snapshot = {settings:structuredClone(settings), revision:revision+1, updatedAt:new Date().toISOString()};
      return structuredClone(snapshot);
    },
    async list() { return [...accounts.keys()].sort().map(k => ({username:accounts.get(k).username})); },
    async find(login) { return accounts.get(login); },
    async add(login, username, id, verifier) {
      if (accounts.has(login)) return false;
      accounts.set(login, {username, identity_id:id, verifier});
      return true;
    },
    async remove(login) { accounts.delete(login); }
  };
}

// Run the actual Express middleware on loopback. Never import the production server or its environment.
async function fixture(t, store=memoryStore(), owner=credentials('Owner')) {
  let time = 0;
  const app = express();
  app.use(express.json());
  const ownerOnly = installAdmin(app, store, {ADMIN_USER:owner.username, ADMIN_PASS:owner.password}, () => time);
  app.get('/api/admin/leads', ownerOnly, (req,res) => res.json([]));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  async function api(method, path, {body, token, status=200, error}={}) {
    const headers = {'Content-Type':'application/json'};
    if (token) headers.Authorization = 'Bearer ' + token;
    const res = await fetch(base + path, {method, headers, body:JSON.stringify(body), redirect:'error'});
    const result = await res.json();
    assert.equal(res.status, status, method + ' ' + path);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    if (error) assert.deepEqual(result, {error});
    return result;
  }
  const login = (body=owner) => api('POST','admin/login',{body});
  return {api, owner, login, store, advance:ms => {time += ms;}};
}

test('public settings trim addresses, accept supported themes and exclude private fields', () => {
  assert.deepEqual(publicSettings(defaults), defaults);
  for (const season of ['none','snow','summer','halloween']) {
    const settings = {...changed, phones:[...changed.phones,'+380931234569'], theme:{...changed.theme,season}};
    assert.deepEqual(publicSettings({...settings, private:random(), street:' ' + settings.street + ' ',
      rates:{...settings.rates,internal:1}, theme:{...settings.theme,internal:random()}}), settings);
  }
});

test('settings reject invalid rates, unsafe contact data, invalid coordinates and unreadable colors', () => {
  const invalid = [
    {rates:null}, ...[0,1.25,100000,'1400'].map(mechanic => ({rates:{...defaults.rates,mechanic}})),
    {phones:[]}, {phones:['0501234567']}, {phones:['+380501234567?x']},
    {phones:[...changed.phones,'+380931234569','+380991234569']},
    {phones:[changed.phones[0],changed.phones[0]]}, {email:'contact@example.test?subject=Hello'},
    {email:'missing-domain'}, {locality:' '}, {street:'<script>'}, {locality:'a'.repeat(81)},
    {street:'a'.repeat(151)}, {street:'one\ntwo'}, {lat:90.01}, {lng:-181}, {lat:'50'}, {lng:NaN},
    {theme:null}, ...[{season:'unknown'}, {accent:'#fff'}, {accent:defaults.theme.background},
      {text:defaults.theme.surface}].map(patch => ({theme:{...defaults.theme,...patch}}))
  ];
  for (const patch of invalid) assert.equal(publicSettings({...defaults,...patch}), null, JSON.stringify(patch));
});

test('settings update once per revision and reject invalid or stale writes', async t => {
  const {api, login} = await fixture(t);
  const {token} = await login();
  assert.deepEqual(await api('GET','site-settings'), initial);
  assert.deepEqual(await api('GET','admin/settings',{token}), {...initial,writable:true});
  for (const revision of [null, -1, 0.5, '0', 2147483648]) {
    await api('PUT','admin/settings',{token, body:{settings:changed,revision}, status:400, error:'INVALID'});
  }
  await api('PUT','admin/settings',{token, body:{settings:{...changed,phones:[]},revision:0}, status:400, error:'INVALID'});
  const saved = await api('PUT','admin/settings',{token,body:{settings:{...changed,private:random()},revision:0}});
  assert.ok(Date.parse(saved.updatedAt));
  const snapshot = {settings:changed, revision:1, updatedAt:saved.updatedAt};
  assert.deepEqual(saved, {...snapshot,writable:true});
  await api('PUT','admin/settings',{token,body:initial,status:409,error:'CONFLICT'});
  assert.deepEqual(await api('GET','site-settings'), snapshot);
  assert.deepEqual(await api('GET','admin/settings',{token}), saved);
});

test('public reads respect the cache lifetime and pick up writes from another instance', async t => {
  const {api, store, advance} = await fixture(t);
  assert.deepEqual(await api('GET','site-settings'), initial);
  const saved = await store.write(changed,0);
  advance(20*60000-1);
  assert.deepEqual(await api('GET','site-settings'), initial);
  advance(1);
  assert.deepEqual(await api('GET','site-settings'), saved);
});

test('invalid login, missing bearer token and unknown session cannot grant access', async t => {
  const {api, owner} = await fixture(t);
  for (const body of [{}, {...owner,password:random()}, credentials('Unknown')]) {
    await api('POST','admin/login',{body,status:401,error:'UNAUTHORIZED'});
  }
  for (const [method,path] of [['GET','settings'],['PUT','settings'],['GET','users'],['POST','users'],
    ['DELETE','users/editor'],['GET','leads']]) {
    await api(method,'admin/'+path,{status:401,error:'UNAUTHORIZED'});
  }
  await api('GET','admin/settings',{token:randomBytes(32).toString('hex'), status:401, error:'UNAUTHORIZED'});
});

test('owner manages editors, protects the bootstrap identity and never returns verifiers', async t => {
  const {api, owner, login, store} = await fixture(t);
  const editor = credentials('Майстер');
  const {token, username, owner:isOwner} = await login({...owner,username:' '+owner.username.toUpperCase()+' '});
  assert.equal(isOwner,true);
  assert.equal(username,owner.username);
  assert.deepEqual(await api('GET','admin/leads',{token}), []);
  for (const body of [{...editor,username:'bad name'}, {...editor,password:random().slice(0,11)},
    {...editor,password:' '.repeat(12)}, {...editor,password:random().repeat(4)}]) {
    await api('POST','admin/users',{token,body,status:400,error:'INVALID'});
  }
  const list = {users:[{username:editor.username}]};
  assert.deepEqual(await api('POST','admin/users',{token,body:editor}), list);
  for (const user of [editor, owner]) {
    await api('POST','admin/users',{token,body:{...user,username:user.username.toUpperCase()},status:409,error:'DUPLICATE'});
  }
  await api('DELETE','admin/users/'+owner.username.toUpperCase(),{token,status:403,error:'FORBIDDEN'});
  assert.deepEqual(await api('GET','admin/users',{token}), list);
  const record = await store.find(editor.username.toLowerCase());
  assert.ok(record.identity_id);
  assert.ok(record.verifier && !record.verifier.includes(editor.password));
});

test('editors may change settings but cannot manage accounts or read leads and deletion revokes access', async t => {
  const {api, login} = await fixture(t);
  const editor = credentials('Editor');
  const owner = await login();
  await api('POST','admin/users',{token:owner.token,body:editor});
  await api('POST','admin/login',{body:{...editor,password:random()},status:401,error:'UNAUTHORIZED'});
  const {token,owner:isOwner} = await login({...editor,username:editor.username.toLowerCase()});
  assert.equal(isOwner,false);
  for (const [method,path] of [['GET','users'],['POST','users'],['DELETE','users/'+editor.username],['GET','leads']]) {
    await api(method,'admin/'+path,{token,body:method==='POST'?credentials('Other'):undefined,status:403,error:'FORBIDDEN'});
  }
  assert.deepEqual(await api('GET','admin/settings',{token}), {...initial,writable:true});
  await api('PUT','admin/settings',{token,body:{settings:changed,revision:0}});
  assert.deepEqual((await api('GET','site-settings')).settings, changed);
  assert.deepEqual(await api('DELETE','admin/users/'+editor.username,{token:owner.token}), {users:[]});
  await api('GET','admin/settings',{token,status:401,error:'UNAUTHORIZED'});
  await api('POST','admin/login',{body:editor,status:401,error:'UNAUTHORIZED'});
});

test('recreating an editor on another instance does not restore an old session', async t => {
  const {api, store, login} = await fixture(t);
  const other = await fixture(t,store);
  const owner = await other.login();
  const editor = credentials('Editor');
  await other.api('POST','admin/users',{token:owner.token,body:editor});
  const {token} = await login(editor);
  await other.api('DELETE','admin/users/'+editor.username,{token:owner.token});
  await other.api('POST','admin/users',{token:owner.token,body:{...editor,password:random()}});
  await api('PUT','admin/settings',{token,body:initial,status:401,error:'UNAUTHORIZED'});
  assert.deepEqual(await api('GET','site-settings'),initial);
});

test('logout revokes only the selected session and other sessions expire after four hours', async t => {
  const {api, login, advance} = await fixture(t);
  const first = await login(), second = await login();
  assert.notEqual(first.token,second.token);
  await api('POST','admin/logout',{token:first.token});
  await api('GET','admin/settings',{token:first.token,status:401,error:'UNAUTHORIZED'});
  advance(4*3600000-1);
  await api('GET','admin/settings',{token:second.token});
  advance(1);
  await api('GET','admin/settings',{token:second.token,status:401,error:'UNAUTHORIZED'});
});

test('a missing settings database leaves the owner with read-only defaults and no false saves', async t => {
  const {api, login} = await fixture(t,createSiteStore(null));
  const {token} = await login();
  assert.deepEqual(await api('GET','admin/settings',{token}), {...initial,writable:false});
  for (const [method,path] of [['GET','site-settings'],['GET','admin/users'],['PUT','admin/settings']]) {
    await api(method,path,{token,body:method==='PUT'?initial:undefined,status:503,error:'UNAVAILABLE'});
  }
  await api('POST','admin/login',{body:credentials('Editor'),status:401,error:'UNAUTHORIZED'});
});

test('temporary read failures keep the last known settings and recover on the next read', async t => {
  const {api, store, login, advance} = await fixture(t);
  const {token} = await login();
  const saved = await store.write(changed,0);
  assert.deepEqual(await api('GET','site-settings'),saved);
  const {read} = store;
  store.read = async () => {throw new Error(random());};
  advance(20*60000);
  await api('GET','site-settings',{status:503,error:'UNAVAILABLE'});
  assert.deepEqual(await api('GET','admin/settings',{token}), {...saved,writable:false});
  store.read = read;
  assert.deepEqual(await api('GET','site-settings'),saved);
  assert.deepEqual(await api('GET','admin/settings',{token}), {...saved,writable:true});
});

test('without bootstrap credentials there is no admin login or public registration', async t => {
  const {api} = await fixture(t,memoryStore(),{});
  await api('POST','admin/login',{body:credentials('Owner'),status:503,error:'UNAVAILABLE'});
  await api('POST','admin/users',{body:credentials('Editor'),status:401,error:'UNAUTHORIZED'});
  assert.deepEqual(await api('GET','site-settings'),initial);
});

test('ten failed logins block further attempts from that IP until the ten-minute window ends', async t => {
  const {api, owner, advance, login} = await fixture(t);
  for (let i=0; i<10; i++) {
    await api('POST','admin/login',{body:{username:owner.username,password:''},status:401,error:'UNAUTHORIZED'});
  }
  advance(599999);
  await api('POST','admin/login',{body:owner,status:429,error:'LIMIT'});
  advance(1);
  assert.equal((await login()).owner,true);
});

test('two pending logins limit concurrent verification and release their slots on failure', async t => {
  const {api, store, login, owner} = await fixture(t);
  const gate = new EventEmitter();
  let pending = 0;
  store.find = async () => {
    if (++pending === 2) gate.emit('ready');
    await once(gate,'release');
  };
  const ready = once(gate,'ready',{signal:AbortSignal.timeout(5000)});
  const attempts = Promise.all([1,2].map(() =>
    api('POST','admin/login',{body:credentials('Unknown'),status:401,error:'UNAUTHORIZED'})));
  try {
    await ready;
    await api('POST','admin/login',{body:owner,status:429,error:'LIMIT'});
  } finally {
    gate.emit('release');
    await attempts;
  }
  assert.equal((await login()).owner,true);
});
