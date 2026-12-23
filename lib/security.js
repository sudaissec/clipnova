'use strict';
const crypto=require('crypto');
const dns=require('dns').promises;
const {isPrivateIp,isPrivateHostname}=require('./platform');

/** DNS-aware SSRF check: resolve host and reject if ANY address is private. */
async function assertPublicHost(hostname, opts={}) {
  if (opts.allowPrivate) return {ok:true};
  if (isPrivateHostname(hostname)) return {ok:false,code:'private_host',message:'Links to private or local network addresses are blocked for security.'};
  // IP literal already checked above
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)||hostname.includes(':')) return {ok:true};
  let records;
  try { records=await (opts.lookup||dns.lookup)(hostname,{all:true}); }
  catch { return {ok:false,code:'dns_failed',message:'We could not reach that website. Check the link and try again.'}; }
  if (!records||!records.length) return {ok:false,code:'dns_failed',message:'We could not reach that website.'};
  for (const r of records) if (isPrivateIp(r.address)) return {ok:false,code:'private_host',message:'That link resolves to a private network address and was blocked for security.'};
  return {ok:true};
}

/** Sliding-window rate limiter, per key (IP). */
function createRateLimiter({limit=30,windowMs=60_000}={}) {
  const hits=new Map();
  return function check(key,now=Date.now()){
    const arr=(hits.get(key)||[]).filter(t=>now-t<windowMs);
    if (arr.length>=limit){hits.set(key,arr);return {ok:false,retryAfterSec:Math.max(1,Math.ceil((windowMs-(now-arr[0]))/1000))};}
    arr.push(now);hits.set(key,arr);
    if (hits.size>5000){for(const [k,v] of hits) if(!v.some(t=>now-t<windowMs)) hits.delete(k);}
    return {ok:true,remaining:limit-arr.length};
  };
}

/** Signed, expiring download tokens (HMAC-SHA256). No file paths inside. */
function createTokens(secret){
  const key=secret||crypto.randomBytes(32).toString('hex');
  const sign=(data)=>crypto.createHmac('sha256',key).update(data).digest('base64url');
  return {
    issue(payload,ttlMs=10*60_000,now=Date.now()){
      const body=Buffer.from(JSON.stringify({...payload,exp:now+ttlMs})).toString('base64url');
      return `${body}.${sign(body)}`;
    },
    verify(token,now=Date.now()){
      if(typeof token!=='string'||token.length>4096) return null;
      const [body,sig]=token.split('.');
      if(!body||!sig) return null;
      const expected=sign(body);
      const a=Buffer.from(sig),b=Buffer.from(expected);
      if(a.length!==b.length||!crypto.timingSafeEqual(a,b)) return null;
      try{const p=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));
        if(!p.exp||p.exp<now||typeof p.url!=='string') return null; return p;}catch{return null;}
    }
  };
}
function safeFilename(name,fallback='clipnova-download'){
  const clean=String(name||'').replace(/[\/\\:*?"<>|\u0000-\u001f]/g,'').trim().slice(0,120);
  return clean||fallback;
}
module.exports={assertPublicHost,createRateLimiter,createTokens,safeFilename};
