'use strict';
const fs=require('fs'); const path=require('path');
const {parseAndValidate,detectPlatform,youtubeId,MEDIA_EXT,mediaFromContentType}=require('./platform');
const {assertPublicHost,createRateLimiter,createTokens,safeFilename}=require('./security');

const MAX_BYTES=500*1024*1024;
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.xml':'application/xml','.txt':'text/plain; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon'};
const LIMITATIONS={
  instagram:'Instagram does not provide an authorized public download API for arbitrary post or reel links. Meta oEmbed requires an approved app and access token, and it returns embed data, not a downloadable file. ClipNova will not bypass login or private-account protections. If this is your own content, download the original from your Instagram account settings or paste a direct creator-provided media file link.',
  facebook:'Facebook does not provide an authorized public download API for arbitrary video links. Meta oEmbed requires an approved app and access token, and it returns embed data, not a downloadable file. ClipNova will not bypass login or privacy protections. If this is your own content, use Facebook\u2019s own download option for your videos or paste a direct creator-provided media file link.',
  snapchat:'Snapchat does not provide a public API to download Spotlight or Story media from a link. ClipNova will not bypass login or privacy protections. If this is your own content, save the original from Snapchat Memories or paste a direct creator-provided media file link.'
};

const UNSUPPORTED_MSG='This link is not from a supported platform and did not return a direct media file. Supported: YouTube, Instagram, Facebook, Snapchat, or a direct media file link (.mp4, .webm, .mkv, .mp3, .flac and similar, including extensionless links whose server returns a real video or audio file) that you have rights to.';

async function fetchWithTimeout(fetchFn,url,opts={},timeoutMs=8000){
  const ctrl=new AbortController(); const t=setTimeout(()=>ctrl.abort(),timeoutMs);
  try{return await fetchFn(url,{...opts,signal:ctrl.signal,redirect:'manual'});}finally{clearTimeout(t);}
}
/** Follow redirects manually, re-validating every hop against SSRF rules. */
async function safeFetch(fetchFn,startUrl,opts={},cfg={}){
  let current=startUrl;
  for(let hop=0;hop<=3;hop++){
    const v=parseAndValidate(current,{allowPrivate:cfg.allowPrivate});
    if(!v.ok) return {error:v};
    const pub=await assertPublicHost(v.host,{allowPrivate:cfg.allowPrivate,lookup:cfg.lookup});
    if(!pub.ok) return {error:pub};
    let res;
    try{res=await fetchWithTimeout(fetchFn,current,opts,cfg.timeoutMs||8000);}
    catch{return {error:{code:'fetch_failed',message:'We could not reach that media source in time. Try again.'}};}
    if([301,302,303,307,308].includes(res.status)){
      const loc=res.headers.get('location');
      if(!loc) return {error:{code:'bad_redirect',message:'That link redirected without a destination.'}};
      current=new URL(loc,current).toString(); continue;
    }
    return {res,finalUrl:current};
  }
  return {error:{code:'too_many_redirects',message:'That link redirected too many times.'}};
}

/** Return a normalized single-range header, or null if absent/invalid/multi-range. */
function parseSingleRange(header){
  if(typeof header!=='string') return null;
  const m=header.trim().match(/^bytes=(\d*)-(\d*)$/);
  if(!m||(!m[1]&&!m[2])) return null;
  if(m[1]&&m[2]&&Number(m[1])>Number(m[2])) return null;
  return `bytes=${m[1]}-${m[2]}`;
}
/** User-chosen download name: sanitized, original extension always preserved. */
function downloadFilename(tokenFilename,requested){
  const original=safeFilename(tokenFilename,'clipnova-download');
  if(!requested) return original;
  const ext=(original.match(/\.([a-z0-9]{2,5})$/i)||[])[1];
  let base=safeFilename(String(requested).slice(0,120),'').replace(/\.[a-z0-9]{2,5}$/i,'').trim();
  if(!base) return original;
  return ext?`${base}.${ext.toLowerCase()}`:base;
}
function contentDisposition(filename){
  const ascii=filename.replace(/[^\x20-\x7e]/g,'_').replace(/"/g,'')||'clipnova-download';
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

function createApp(cfg={}){
  const fetchFn=cfg.fetch||globalThis.fetch;
  const tokens=createTokens(cfg.secret||process.env.DOWNLOAD_TOKEN_SECRET);
  const limiter=createRateLimiter({limit:cfg.rateLimit||30,windowMs:60_000});
  const publicDir=cfg.publicDir||path.join(__dirname,'..','public');

  async function processUrl(raw){
    const v=parseAndValidate(raw,{allowPrivate:cfg.allowPrivate});
    if(!v.ok) return {status:400,body:{ok:false,error:{code:v.code,message:v.message}}};
    // Unknown host with no known media extension: still a candidate direct
    // media link. It is probed below and accepted ONLY if the source really
    // returns a video/* or audio/* content-type. Known platforms never reach
    // the probe/download path.
    const platform=detectPlatform(v.url)||{id:'direct',name:'Direct media file',ext:null,format:null,extensionless:true};

    if(platform.id==='youtube'){
      const id=youtubeId(v.url);
      if(!id) return {status:422,body:{ok:false,error:{code:'youtube_no_video',message:'That YouTube link does not point to a specific video. Paste a watch, Shorts, or youtu.be link.'}}};
      const canonical=`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
      const oembed=`https://www.youtube.com/oembed?url=${encodeURIComponent(canonical)}&format=json`;
      let res;
      try{res=await fetchWithTimeout(fetchFn,oembed,{headers:{accept:'application/json'}},8000);}
      catch{return {status:502,body:{ok:false,error:{code:'oembed_failed',message:'YouTube metadata could not be loaded right now. Try again in a moment.'}}};}
      if(!res.ok) return {status:404,body:{ok:false,error:{code:'video_unavailable',message:'YouTube says this video is unavailable, private, or embedding is disabled. ClipNova cannot access private videos.'}}};
      let data; try{data=await res.json();}catch{return {status:502,body:{ok:false,error:{code:'oembed_bad',message:'YouTube returned unexpected metadata.'}}};}
      return {status:200,body:{ok:true,result:{
        platform:'youtube',platformName:'YouTube',title:data.title||'YouTube video',
        author:data.author_name||null,thumbnail:data.thumbnail_url||null,duration:null,
        downloadable:false,watchUrl:canonical,
        notice:'Real metadata loaded through YouTube\u2019s official oEmbed endpoint. YouTube does not permit direct downloading through an authorized public API here, so ClipNova does not offer a download button for YouTube. Use YouTube\u2019s own offline/download features where available, or download your own uploads from YouTube Studio.',
        formats:[]
      }}};
    }

    if(LIMITATIONS[platform.id]){
      return {status:200,body:{ok:true,result:{
        platform:platform.id,platformName:platform.name,title:`${platform.name} link detected`,
        author:null,thumbnail:null,duration:null,downloadable:false,watchUrl:v.url.toString(),
        notice:LIMITATIONS[platform.id],formats:[]
      }}};
    }

    // Direct creator-provided media file: the real download path.
    let probe=await safeFetch(fetchFn,v.url.toString(),{method:'HEAD'},cfg);
    if(probe.error) return {status:400,body:{ok:false,error:probe.error}};
    let res=probe.res;
    if(res.status===405||res.status===501){
      probe=await safeFetch(fetchFn,v.url.toString(),{method:'GET',headers:{range:'bytes=0-0'}},cfg);
      if(probe.error) return {status:400,body:{ok:false,error:probe.error}};
      res=probe.res;
      try{await res.body?.cancel();}catch{}
    }
    if(!res.ok&&res.status!==206){
      try{await res.body?.cancel();}catch{}
      if(platform.extensionless) return {status:422,body:{ok:false,error:{code:'unsupported_url',message:UNSUPPORTED_MSG}}};
      return {status:404,body:{ok:false,error:{code:'media_unavailable',message:`That media file could not be accessed (source returned ${res.status}).`}}};
    }
    const type=(res.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
    let ext=platform.ext, formatLabel=platform.format;
    if(platform.extensionless){
      // Strict: extensionless links must prove they are media. Octet-stream
      // is NOT accepted here, so arbitrary files cannot be fetched this way.
      const derived=mediaFromContentType(type);
      if(!derived){try{await res.body?.cancel();}catch{}return {status:422,body:{ok:false,error:{code:'unsupported_url',message:UNSUPPORTED_MSG}}};}
      ext=derived.ext; formatLabel=derived.label;
    }else{
      const typeOk=type.startsWith('video/')||type.startsWith('audio/')||type==='application/octet-stream';
      if(!typeOk) return {status:422,body:{ok:false,error:{code:'not_media',message:'That link did not return a video or audio file, so it cannot be downloaded as media.'}}};
    }
    let size=Number(res.headers.get('content-length'))||null;
    const range=res.headers.get('content-range');
    if(range&&range.includes('/')) size=Number(range.split('/')[1])||size;
    if(size&&size>MAX_BYTES) return {status:413,body:{ok:false,error:{code:'too_large',message:'That file is larger than the 500 MB limit.'}}};
    let rawName='clipnova';
    try{rawName=decodeURIComponent(v.url.pathname.split('/').filter(Boolean).pop()||'clipnova');}catch{}
    if(!new RegExp(`\\.${ext}$`,'i').test(rawName)) rawName=`${rawName.replace(/\.[a-z0-9]{2,5}$/i,'')||'clipnova'}.${ext}`;
    const filename=safeFilename(rawName,`clipnova.${ext}`);
    const token=tokens.issue({url:probe.finalUrl,filename});
    return {status:200,body:{ok:true,result:{
      platform:'direct',platformName:'Direct media file',title:filename,author:v.host,
      thumbnail:null,duration:null,downloadable:true,watchUrl:v.url.toString(),
      notice:'Direct creator-provided media file verified. Only download content you own or have permission to download.',
      formats:[{label:formatLabel,ext,contentType:type||'application/octet-stream',sizeBytes:size,downloadUrl:`/api/download?token=${encodeURIComponent(token)}`,expiresInMinutes:10}]
    }}};
  }

  function sendJson(res,status,obj){
    const body=JSON.stringify(obj);
    res.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':Buffer.byteLength(body)});res.end(body);
  }
  function securityHeaders(res){
    res.setHeader('x-content-type-options','nosniff');
    res.setHeader('x-frame-options','DENY');
    res.setHeader('referrer-policy','strict-origin-when-cross-origin');
    res.setHeader('permissions-policy','camera=(), microphone=(), geolocation=()');
    res.setHeader('content-security-policy',"default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'");
  }

  async function handler(req,res){
    securityHeaders(res);
    const url=new URL(req.url||'/', 'http://localhost');
    const ip=(req.headers['x-forwarded-for']||'').split(',')[0].trim()||req.socket?.remoteAddress||'unknown';
    try{
      if(url.pathname==='/api/health') return sendJson(res,200,{ok:true,service:'clipnova',time:new Date().toISOString()});
      if(url.pathname==='/api/process'){
        if(req.method!=='POST') return sendJson(res,405,{ok:false,error:{code:'method',message:'Use POST.'}});
        const rl=limiter('process:'+ip);
        if(!rl.ok){res.setHeader('retry-after',String(rl.retryAfterSec));return sendJson(res,429,{ok:false,error:{code:'rate_limited',message:'Too many requests. Please wait a moment and try again.'}});}
        let body=''; let tooBig=false;
        for await(const chunk of req){body+=chunk;if(body.length>8192){tooBig=true;break;}}
        if(tooBig) return sendJson(res,413,{ok:false,error:{code:'too_large',message:'Request too large.'}});
        let parsed; try{parsed=JSON.parse(body||'{}');}catch{return sendJson(res,400,{ok:false,error:{code:'bad_json',message:'Invalid request.'}});}
        const out=await processUrl(parsed.url);
        return sendJson(res,out.status,out.body);
      }
      if(url.pathname==='/api/download'){
        const rl=limiter('download:'+ip);
        if(!rl.ok){res.setHeader('retry-after',String(rl.retryAfterSec));return sendJson(res,429,{ok:false,error:{code:'rate_limited',message:'Too many downloads. Please wait a moment.'}});}
        const payload=tokens.verify(url.searchParams.get('token')||'');
        if(!payload) return sendJson(res,401,{ok:false,error:{code:'expired_token',message:'This download link expired or is invalid. Process the URL again to get a fresh link.'}});
        // Resume support: forward a valid single Range header upstream.
        const rangeHeader=parseSingleRange(req.headers.range);
        const got=await safeFetch(fetchFn,payload.url,{method:'GET',...(rangeHeader?{headers:{range:rangeHeader}}:{})},cfg);
        if(got.error) return sendJson(res,400,{ok:false,error:got.error});
        const upstream=got.res;
        if(upstream.status===416){
          const cr=upstream.headers.get('content-range');
          try{await upstream.body?.cancel();}catch{}
          if(cr) res.setHeader('content-range',cr);
          return sendJson(res,416,{ok:false,error:{code:'range_not_satisfiable',message:'That part of the file is not available. Start the download again.'}});
        }
        if(!upstream.ok&&upstream.status!==206) return sendJson(res,502,{ok:false,error:{code:'upstream_failed',message:'The media source could not be downloaded right now.'}});
        const len=Number(upstream.headers.get('content-length'))||null;
        const contentRange=upstream.headers.get('content-range');
        const total=contentRange&&contentRange.includes('/')?Number(contentRange.split('/')[1])||null:len;
        if((total&&total>MAX_BYTES)||(len&&len>MAX_BYTES)) return sendJson(res,413,{ok:false,error:{code:'too_large',message:'That file is larger than the 500 MB limit.'}});
        const isPartial=upstream.status===206&&!!contentRange;
        const acceptRanges=upstream.headers.get('accept-ranges')||(isPartial?'bytes':null);
        res.writeHead(isPartial?206:200,{
          'content-type':upstream.headers.get('content-type')||'application/octet-stream',
          'content-disposition':contentDisposition(downloadFilename(payload.filename,url.searchParams.get('filename'))),
          ...(len?{'content-length':len}:{}),
          ...(isPartial?{'content-range':contentRange}:{}),
          ...(acceptRanges?{'accept-ranges':acceptRanges}:{}),
          'cache-control':'private, no-store'
        });
        let sent=0;
        for await(const chunk of (upstream.body||[])){
          sent+=chunk.length;
          if(sent>MAX_BYTES){res.destroy();return;}
          if(!res.write(chunk)) await new Promise(r=>res.once('drain',r));
        }
        return res.end();
      }
      if(url.pathname.startsWith('/api/')) return sendJson(res,404,{ok:false,error:{code:'not_found',message:'Not found.'}});
      // Static files (no directory traversal: resolve + prefix check)
      const rel=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).replace(/^\/+/,'');
      const file=path.resolve(publicDir,rel);
      if(!file.startsWith(path.resolve(publicDir)+path.sep)&&file!==path.join(publicDir,'index.html')) return sendJson(res,403,{ok:false,error:{code:'forbidden',message:'Forbidden.'}});
      fs.readFile(file,(err,data)=>{
        if(err){res.writeHead(404,{'content-type':'text/plain'});return res.end('Not found');}
        res.writeHead(200,{'content-type':MIME[path.extname(file)]||'application/octet-stream','cache-control':path.extname(file)==='.html'?'no-cache':'public, max-age=3600'});
        res.end(data);
      });
    }catch(err){
      console.error(JSON.stringify({level:'error',msg:'handler_failed',error:String(err&&err.message||err)}));
      if(!res.headersSent) sendJson(res,500,{ok:false,error:{code:'server_error',message:'Something went wrong. Please try again.'}});
      else res.end();
    }
  }
  return {handler,processUrl};
}
module.exports={createApp,MAX_BYTES,LIMITATIONS,parseSingleRange,downloadFilename};
