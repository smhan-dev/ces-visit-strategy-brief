// Read a public company page. Pin each HTTPS connection to its validated IPv4 address.
import {resolve4} from 'node:dns/promises';
import {request} from 'node:https';
import {isIPv4} from 'node:net';
import { Problem, only } from './database.mjs';

const unavailable = () => new Problem(422,'website','공개 홈페이지 설명을 확인할 수 없습니다.');
export function homepage(value) {
  if (typeof value!=='string' || value.length>300 || !URL.canParse(value)) throw unavailable();
  const u=new URL(value);
  if (u.protocol!=='https:' || u.port || u.username || u.password || u.search || u.hash ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(u.hostname) ||
      !/^\/(?:(?:[a-z]{2}(?:-[a-z]{2})?)(?:\/(?:about|company))?\/?|(?:about|company)\/?)?$/i.test(u.pathname)) throw unavailable();
  return u;
}
export function isPublicIPv4(ip) {
  if (!isIPv4(ip)) return false;
  const [a,b,c]=ip.split('.').map(Number);
  return !([0,10,127].includes(a) || a>=224 || (a===100 && b>=64 && b<=127) ||
    (a===169 && b===254) || (a===172 && b>=16 && b<=31) ||
    (a===192 && (b===168 || b===0 || (b===88 && c===99))) ||
    (a===198 && (b===18 || b===19 || (b===51 && c===100))) ||
    (a===203 && b===0 && c===113));
}
export function publicSummary(html) {
  const plain=html.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|noscript|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,' ');
  const meta=(plain.match(/<meta\b[^>]{1,3000}>/gi)??[]).filter(s=>/\b(?:name|property)\s*=\s*["'](?:og:)?description["']/i.test(s))
    .map(s=>s.match(/\bcontent\s*=\s*(["'])(.*?)\1/i)?.[2]);
  const paragraphs=Array.from(plain.matchAll(/<(h1|h2|p)\b[^>]*>([\s\S]{1,1800}?)<\/\1>/gi),m=>m[2]);
  const fragments=[...meta,...paragraphs].filter(Boolean).map(s=>s.replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|quot|#39);/g,' ').replace(/\s+/g,' ').trim())
    .filter(s=>s.length>=10 && !/https?:|@|token|secret|cookie|[<>{}]|\d{8,}/i.test(s));
  const summary=[...new Set(fragments)].join(' ').slice(0,500);
  if (!summary) throw unavailable();
  return summary;
}
function readPage(u,address,signal) {
  return new Promise((resolve,reject)=>{
    const req=request(u,{agent:false,signal,family:4,lookup:(_host,_options,done)=>done(null,address,4),
      headers:{Accept:'text/html','Accept-Encoding':'identity','User-Agent':'BNP-Profile-Preview/1.0'}},res=>{
      if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
        resolve({ location: res.headers.location });
        res.destroy();
        return;
      }
      if(res.statusCode!==200 || !/^text\/html\b/i.test(res.headers['content-type']??'')){
        res.destroy();reject(unavailable());return;
      }
      // Large landing pages often include fonts and inline scripts after the
      // metadata. Keep the bounded prefix and stop the stream at the limit.
      const chunks=[];
      let room=512*1024;
      res.on('error',reject);
      res.on('data',b=>{
        const part=b.subarray(0,room);
        chunks.push(part);
        room-=part.length;
        if(!room){resolve(Buffer.concat(chunks).toString('utf8'));res.destroy();}
      });
      res.on('end',()=>resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error',reject);req.end();
  });
}
export function websiteLookup(resolveAddresses = resolve4, read = readPage){
  const recent=new Map();
  return async (user,body)=>{
    only(body,['url']);
    const original = homepage(body.url);
    const now=Date.now();
    for (const [id,at] of recent) if(now-at>6000)recent.delete(id);
    if(recent.has(user.id)||recent.size>=12)throw unavailable();
    recent.set(user.id,now);
    const signal=AbortSignal.timeout(6500);
    try{
      let current = original;
      const timeout = new Promise((_,reject) =>
        signal.addEventListener('abort', () => reject(unavailable()), {once:true}));
      for (let hop = 0; hop <= 1; hop++) {
        const addresses = await Promise.race([resolveAddresses(current.hostname), timeout]);
        if (!addresses.length || !addresses.every(isPublicIPv4)) throw unavailable();
        const page = await read(current, addresses[0], signal);
        if (typeof page === 'string') return {summary:publicSummary(page)};
        if (hop || !page.location) throw unavailable();
        const next = homepage(new URL(page.location, current).href);
        if (next.hostname.replace(/^www\./, '') !== original.hostname.replace(/^www\./, ''))
          throw unavailable();
        current = next;
      }
      throw unavailable();
    }catch{throw unavailable();}
  };
}
