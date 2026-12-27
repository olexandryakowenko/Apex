import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { publicSettings, defaults } from './site-store.js';

const derive = promisify(scrypt);
const key = name => name.trim().normalize('NFC').toLowerCase();
const digest = value => createHash('sha256').update(value).digest();
const equal = (a,b) => timingSafeEqual(digest(a), digest(b));
const random = () => randomBytes(32).toString('hex');
const validName = name => typeof name==='string' && /^[a-zA-Zа-яА-ЯіІїЇєЄґҐ0-9_.-]{3,32}$/u.test(name);
const error = (res,status,code) => res.status(status).json({error:code});
const offline = res => error(res,503,'UNAVAILABLE');
const unauthorized = res => error(res,401,'UNAUTHORIZED');
const forbidden = res => error(res,403,'FORBIDDEN');
const route = fn => (req,res,next) => Promise.resolve().then(()=>fn(req,res,next)).catch(() => {
  if (!res.headersSent) offline(res);
});
const tokenOf = req => /^Bearer ([a-f0-9]{64})$/.exec(req.get('Authorization')||'')?.[1];
const SCRYPT_OPTIONS = {N:32768,r:8,p:3,maxmem:64*1024*1024};
async function verifier(password,salt=random()) {
  const derived = await derive(password,salt,64,SCRYPT_OPTIONS);
  return salt + '.' + derived.toString('hex');
}

// Mount separately to keep failure of the settings store independent of lead delivery.
export function installAdmin(app, store, env=process.env, clock=Date.now) {
  const owner=env.ADMIN_USER, ownerPass=env.ADMIN_PASS;
  const sessions=new Map(), attempts=new Map();
  const dummySalt=random();
  let busy=0, cache, pending;
  const validSession = session => session && session.until > clock();
  function sweep() {
    for (const [id,s] of sessions) if (!validSession(s)) sessions.delete(id);
    for (const [ip,a] of attempts) if (a.until<=clock()) attempts.delete(ip);
  }
  const protect = route(async (req,res,next)=>{
    const token=tokenOf(req);
    const session=sessions.get(token);
    if (!validSession(session)) return unauthorized(res);
    if (!session.owner && (await store.find(session.login))?.identity_id !== session.id) {
      sessions.delete(token);
      return unauthorized(res);
    }
    req.siteAdmin=session;
    next();
  });
  const ownerOnly=(req,res,next)=>req.siteAdmin.owner ? next() : forbidden(res);
  const requireOwner=(req,res,next)=>protect(req,res,()=>ownerOnly(req,res,next));
  app.use(['/api/admin','/api/site-settings'],(req,res,next)=>{
    res.set('Cache-Control','no-store');
    res.set('X-Content-Type-Options','nosniff');
    next();
  });

  // Keep public page loads cheap and collapse simultaneous reads on cold start.
  function remember(snapshot) {
    if (!cache || snapshot.revision >= cache.snapshot.revision)
      cache={snapshot,until:clock()+20*60000};
    return cache.snapshot;
  }
  app.get('/api/site-settings',route(async (req,res)=>{
    if (!cache || cache.until<=clock()) {
      pending ??= store.read().then(remember).finally(()=>{pending=undefined});
      await pending;
    }
    res.json(cache.snapshot);
  }));

  app.post('/api/admin/login',route(async(req,res)=>{
    if (!owner || !ownerPass) return offline(res);
    sweep();
    const ip=req.ip;
    const a=attempts.get(ip) || {count:0,until:clock()+600000};
    if (a.count>=10 || busy>=2 || attempts.size>=10000) return error(res,429,'LIMIT');
    a.count++; attempts.set(ip,a);
    const {username,password}=req.body||{};
    if (typeof username!=='string' || !username.trim() || username.length>128 ||
        typeof password!=='string' || !password || password.length>256) return unauthorized(res);
    const login=key(username), isOwner=login===key(owner);
    let account;
    busy++;
    try {
      // The existing Render owner is the sole bootstrap. There is no public registration.
      if (!isOwner) account=await store.find(login).catch(()=>undefined);
      const candidate=await verifier(password,account?.verifier.split('.')[0]||dummySalt);
      if (isOwner ? !equal(password,ownerPass) : !account || !equal(candidate,account.verifier))
        return unauthorized(res);
    } finally {busy--}
    attempts.delete(ip);
    const token=random(), name=isOwner ? owner : account.username;
    sessions.set(token,{login,id:account?.identity_id,owner:isOwner,until:clock()+4*3600000});
    res.json({token,username:name,owner:isOwner});
  }));
  app.post('/api/admin/logout',(req,res)=>{
    sessions.delete(tokenOf(req));
    res.json({ok:true});
  });
  app.get('/api/admin/settings',protect,route(async(req,res)=>{
    try {res.json({...remember(await store.read()),writable:true})}
    catch {
      res.json({...cache?.snapshot || {settings:defaults,revision:0,updatedAt:null},writable:false});
    }
  }));
  app.put('/api/admin/settings',protect,route(async(req,res)=>{
    const settings=publicSettings(req.body?.settings), revision=req.body?.revision;
    if (!settings || !Number.isSafeInteger(revision) || revision<0 || revision>2147483647)
      return error(res,400,'INVALID');
    const saved=await store.write(settings,revision);
    if (!saved) return error(res,409,'CONFLICT');
    remember(saved);
    res.json({...saved,writable:true});
  }));

  const users = async res => res.json({users:await store.list()});
  app.get('/api/admin/users',requireOwner,route((req,res)=>users(res)));
  app.post('/api/admin/users',requireOwner,route(async(req,res)=>{
    const {username,password}=req.body||{};
    if (!validName(username) || typeof password!=='string' || password.length<12 ||
        !password.trim() || password.length>128) return error(res,400,'INVALID');
    const login=key(username);
    if (busy>=2) return error(res,429,'LIMIT');
    if (login===key(owner)) return error(res,409,'DUPLICATE');
    busy++;
    try {
      if (!await store.add(login,username,randomUUID(),await verifier(password)))
        return error(res,409,'DUPLICATE');
    } finally {busy--}
    return users(res);
  }));
  app.delete('/api/admin/users/:username',requireOwner,route(async(req,res)=>{
    const name=req.params.username;
    if (!validName(name) || key(name)===key(owner)) return forbidden(res);
    const login=key(name);
    await store.remove(login);
    for (const [id,s] of sessions) if (s.login===login) sessions.delete(id);
    return users(res);
  }));
  return requireOwner;
}
