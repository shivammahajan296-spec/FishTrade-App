const encoder = new TextEncoder();
const DEV_SESSION_SECONDS = 60 * 60 * 2;
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}
});
const cookies = request => Object.fromEntries((request.headers.get('cookie') || '').split(';').map(x=>x.trim()).filter(Boolean).map(x=>{const i=x.indexOf('=');return i<0?[x,'']:[x.slice(0,i),x.slice(i+1)]}));

async function signature(message, secret) {
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const bits=await crypto.subtle.sign('HMAC',key,encoder.encode(message));
  return [...new Uint8Array(bits)].map(x=>x.toString(16).padStart(2,'0')).join('');
}

async function secureEqual(left, right) {
  const [a,b]=await Promise.all([left,right].map(async value=>new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(String(value))))));
  let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];return diff===0;
}

async function developerAuthenticated(request, env) {
  const token=cookies(request).fishtrade_dev_session;if(!token||!env.SESSION_SECRET)return false;
  const i=token.indexOf('.');if(i<0)return false;
  const exp=token.slice(0,i),mac=token.slice(i+1);
  if(!/^\d{10,}$/.test(exp)||Number(exp)<Date.now()/1000)return false;
  const expected=await signature('fishtrade.dev.'+exp,env.SESSION_SECRET);
  if(expected.length!==mac.length)return false;
  let diff=0;for(let j=0;j<mac.length;j++)diff|=expected.charCodeAt(j)^mac.charCodeAt(j);return diff===0;
}

export function deviceInfo(userAgent) {
  const ua=String(userAgent||''),ipad=/ipad/i.test(ua)||(/macintosh/i.test(ua)&&/mobile/i.test(ua));
  let device='Other device';
  if(/bot|crawler|spider|slurp|facebookexternalhit/i.test(ua))device='Bot / crawler';
  else if(/iphone/i.test(ua))device='iPhone';
  else if(ipad)device='iPad';
  else if(/ipod/i.test(ua))device='iPod touch';
  else if(/android/i.test(ua)&&/mobile/i.test(ua))device='Android phone';
  else if(/android/i.test(ua))device='Android tablet';
  else if(/kindle|silk/i.test(ua))device='Kindle tablet';
  else if(/cros/i.test(ua))device='Chromebook';
  else if(/windows/i.test(ua))device='Windows PC';
  else if(/macintosh|mac os x/i.test(ua))device='Mac';
  else if(/smart-tv|smarttv|hbbtv|appletv|googletv/i.test(ua))device='Smart TV';
  else if(/linux/i.test(ua))device='Linux computer';

  const browser=/edgios|edga|edg\//i.test(ua)?'Edge':/samsungbrowser/i.test(ua)?'Samsung Internet':/crios|chrome\//i.test(ua)?'Chrome':/fxios|firefox\//i.test(ua)?'Firefox':/opios|opr\//i.test(ua)?'Opera':/safari\//i.test(ua)?'Safari':'Other';
  const ios=ua.match(/(?:cpu (?:iphone )?os|iphone os) ([\d_]+)/i),android=ua.match(/android\s([\d.]+)/i),mac=ua.match(/mac os x\s([\d_]+)/i);
  let os='Other';
  if(/iphone|ipod/i.test(ua)||ipad)os='iOS'+(ios?' '+ios[1].replaceAll('_','.'):'');
  else if(/android/i.test(ua))os='Android'+(android?' '+android[1]:'');
  else if(/cros/i.test(ua))os='ChromeOS';
  else if(/windows/i.test(ua))os='Windows';
  else if(/macintosh|mac os x/i.test(ua))os='macOS'+(mac?' '+mac[1].replaceAll('_','.'):'');
  else if(/linux/i.test(ua))os='Linux';
  return {device,browser,os};
}

export function shouldLogRequest(url) {
  return (url.pathname==='/api/dev/login'||!url.pathname.startsWith('/api/dev/'))&&!['/dev','/dev/','/dev.html'].includes(url.pathname)&&url.pathname!=='/favicon.ico';
}

export async function logRequest(request, env, response, durationMs) {
  if(!env.DB||!shouldLogRequest(new URL(request.url)))return;
  const url=new URL(request.url),ua=(request.headers.get('User-Agent')||'').slice(0,500),info=deviceInfo(ua),cf=request.cf||{};
  const ip=(request.headers.get('CF-Connecting-IP')||'unknown').slice(0,80);
  try{
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO request_logs
        (ip_address,method,path,status_code,duration_ms,device_type,browser,operating_system,user_agent,country,region,city,request_id)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(ip,request.method.slice(0,12),url.pathname.slice(0,300),response.status,Math.max(0,Math.round(durationMs)),info.device,info.browser,info.os,ua,String(cf.country||'').slice(0,80),String(cf.region||'').slice(0,120),String(cf.city||'').slice(0,120),(request.headers.get('CF-Ray')||crypto.randomUUID()).slice(0,120)),
      env.DB.prepare("DELETE FROM request_logs WHERE requested_at < datetime('now','-30 days')")
    ]);
  }catch(e){if(!/no such table:\s*request_logs/i.test(String(e)))console.error('Request logging failed',e)}
}

async function overview(env) {
  const [summary,statuses,paths,devices,recent]=await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) requests_today,COUNT(DISTINCT ip_address) unique_ips_today,
      SUM(CASE WHEN status_code>=400 THEN 1 ELSE 0 END) errors_today,
      COALESCE(ROUND(AVG(duration_ms)),0) avg_response_ms
      FROM request_logs WHERE requested_at>=datetime('now','+5 hours','+30 minutes','start of day','-5 hours','-30 minutes')`).first(),
    env.DB.prepare(`SELECT CASE WHEN status_code>=500 THEN '5xx' WHEN status_code>=400 THEN '4xx' WHEN status_code>=300 THEN '3xx' ELSE '2xx' END status_group,COUNT(*) count FROM request_logs WHERE requested_at>=datetime('now','-24 hours') GROUP BY status_group ORDER BY status_group`).all(),
    env.DB.prepare(`SELECT path,COUNT(*) count FROM request_logs WHERE requested_at>=datetime('now','-24 hours') GROUP BY path ORDER BY count DESC LIMIT 8`).all(),
    env.DB.prepare(`SELECT device_type,COUNT(*) count FROM request_logs WHERE requested_at>=datetime('now','-24 hours') GROUP BY device_type ORDER BY count DESC`).all(),
    env.DB.prepare('SELECT * FROM request_logs ORDER BY id DESC LIMIT 25').all()
  ]);
  return {summary,statuses:statuses.results||[],top_paths:paths.results||[],devices:devices.results||[],recent:recent.results||[],retention_days:30};
}

async function logs(url, env) {
  const limit=Math.min(200,Math.max(10,Number(url.searchParams.get('limit')||100))),offset=Math.max(0,Number(url.searchParams.get('offset')||0));
  const search=String(url.searchParams.get('search')||'').trim().slice(0,100),kind=url.searchParams.get('kind')||'all';
  const clauses=[],bindings=[];
  if(search){clauses.push('(path LIKE ? OR ip_address LIKE ? OR device_type LIKE ? OR browser LIKE ? OR operating_system LIKE ?)');const q='%'+search+'%';bindings.push(q,q,q,q,q)}
  if(kind==='errors')clauses.push('status_code>=400');
  if(kind==='security')clauses.push("(path IN ('/api/login','/api/logout','/api/dev/login') OR status_code IN (401,403,429))");
  const where=clauses.length?' WHERE '+clauses.join(' AND '):'';
  const result=await env.DB.prepare(`SELECT * FROM request_logs${where} ORDER BY id DESC LIMIT ? OFFSET ?`).bind(...bindings,limit,offset).all();
  return {logs:result.results||[],limit,offset};
}

export async function handleDevApi(request, env, url) {
  const method=request.method,path=url.pathname;
  if(path==='/api/dev/login'&&method==='POST'){
    if(!env.DEV_PASSWORD)return json({error:'Developer password is not configured. Set the DEV_PASSWORD Cloudflare secret.'},503);
    const ip=(request.headers.get('CF-Connecting-IP')||'unknown').slice(0,80),windowStart=Date.now()-15*60*1000;
    const attempt=await env.DB.prepare('SELECT attempts,first_at FROM dev_login_attempts WHERE ip=?').bind(ip).first();
    if(attempt&&attempt.first_at>windowStart&&attempt.attempts>=5)return json({error:'Too many attempts. Try again in 15 minutes.'},429);
    const body=await request.json().catch(()=>({})),valid=await secureEqual(String(body.password||''),env.DEV_PASSWORD);
    if(!valid){await env.DB.prepare(`INSERT INTO dev_login_attempts (ip,attempts,first_at) VALUES (?,1,?)
      ON CONFLICT(ip) DO UPDATE SET attempts=CASE WHEN first_at<? THEN 1 ELSE attempts+1 END,first_at=CASE WHEN first_at<? THEN ? ELSE first_at END`).bind(ip,Date.now(),windowStart,windowStart,Date.now()).run();return json({error:'Incorrect developer password'},401)}
    await env.DB.prepare('DELETE FROM dev_login_attempts WHERE ip=?').bind(ip).run();
    const expiry=String(Math.floor(Date.now()/1000)+DEV_SESSION_SECONDS),token=expiry+'.'+await signature('fishtrade.dev.'+expiry,env.SESSION_SECRET);
    return json({ok:true,expires_in:DEV_SESSION_SECONDS},200,{'Set-Cookie':`fishtrade_dev_session=${token}; Path=/; Max-Age=${DEV_SESSION_SECONDS}; HttpOnly; Secure; SameSite=Strict`});
  }
  if(path==='/api/dev/logout'&&method==='POST')return json({ok:true},200,{'Set-Cookie':'fishtrade_dev_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict'});
  if(!await developerAuthenticated(request,env))return json({error:'Developer sign-in required'},401);
  if(path==='/api/dev/overview'&&method==='GET')return json(await overview(env));
  if(path==='/api/dev/logs'&&method==='GET')return json(await logs(url,env));
  return json({error:'Developer route not found'},404);
}
