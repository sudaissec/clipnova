'use strict';
const test=require('node:test'); const assert=require('node:assert');
const http=require('http');
const {parseAndValidate,detectPlatform,youtubeId,isPrivateIp}=require('../lib/platform');
const {createRateLimiter,createTokens,assertPublicHost}=require('../lib/security');
const {createApp}=require('../lib/app');

test('platform detection for all four platforms + direct file',()=>{
  const cases=[['https://www.youtube.com/watch?v=abc','youtube'],['https://youtu.be/abc','youtube'],
    ['https://www.instagram.com/reel/XYZ/','instagram'],['https://www.facebook.com/watch/?v=1','facebook'],
    ['https://fb.watch/abc/','facebook'],['https://www.snapchat.com/spotlight/abc','snapchat'],
    ['https://cdn.example.com/clip.mp4','direct'],['https://example.com/page','null']];
  for(const [u,exp] of cases){const p=detectPlatform(new URL(u));assert.strictEqual(p?p.id:'null',exp,u);}
});
test('youtube id extraction',()=>{
  assert.strictEqual(youtubeId(new URL('https://youtu.be/dQw4w9WgXcQ')),'dQw4w9WgXcQ');
  assert.strictEqual(youtubeId(new URL('https://www.youtube.com/shorts/abc123')),'abc123');
  assert.strictEqual(youtubeId(new URL('https://www.youtube.com/watch?v=xyz9')),'xyz9');
});
test('validation rejects bad input',()=>{
  for(const bad of ['', 'not a url','ftp://example.com/x.mp4','https://user:pass@example.com/x.mp4',
    'http://127.0.0.1/x.mp4','http://192.168.1.5/x.mp4','http://169.254.169.254/latest/meta-data','http://localhost:3000/x.mp4'])
    assert.strictEqual(parseAndValidate(bad).ok,false,bad);
  assert.strictEqual(parseAndValidate('https://www.youtube.com/watch?v=abc').ok,true);
});
test('private IP ranges',()=>{
  for(const ip of ['10.0.0.1','172.16.0.1','192.168.0.1','127.0.0.1','169.254.169.254','::1','fe80::1']) assert.strictEqual(isPrivateIp(ip),true,ip);
  assert.strictEqual(isPrivateIp('8.8.8.8'),false);
});
test('DNS SSRF check blocks private resolution',async()=>{
  const lookup=async()=>[{address:'10.1.2.3',family:4}];
  assert.strictEqual((await assertPublicHost('evil.example.com',{lookup})).ok,false);
  const okLookup=async()=>[{address:'93.184.216.34',family:4}];
  assert.strictEqual((await assertPublicHost('example.com',{lookup:okLookup})).ok,true);
});
test('rate limiter',()=>{
  const check=createRateLimiter({limit:3,windowMs:60000});
  assert.ok(check('1.1.1.1').ok&&check('1.1.1.1').ok&&check('1.1.1.1').ok);
  assert.strictEqual(check('1.1.1.1').ok,false);
  assert.ok(check('2.2.2.2').ok);
});
test('signed tokens expire and reject tampering',()=>{
  const t=createTokens('test-secret');
  const tok=t.issue({url:'https://example.com/a.mp4',filename:'a.mp4'},1000,1000);
  assert.strictEqual(t.verify(tok,1500).filename,'a.mp4');
  assert.strictEqual(t.verify(tok,3000),null);
  assert.strictEqual(t.verify(tok+'x',1500),null);
});
test('YouTube oEmbed metadata, no download button (mocked fetch)',async()=>{
  const fetchMock=async(url)=>{assert.ok(String(url).includes('youtube.com/oembed'));
    return {ok:true,status:200,json:async()=>({title:'Real Title',author_name:'Channel',thumbnail_url:'https://i.ytimg.com/vi/x/hq.jpg'})};};
  const app=createApp({fetch:fetchMock,secret:'s'});
  const out=await app.processUrl('https://youtu.be/dQw4w9WgXcQ');
  assert.strictEqual(out.status,200);
  assert.strictEqual(out.body.result.title,'Real Title');
  assert.strictEqual(out.body.result.downloadable,false);
  assert.strictEqual(out.body.result.formats.length,0);
  assert.ok(out.body.result.notice.includes('does not permit'));
});
test('YouTube unavailable video gives honest error',async()=>{
  const app=createApp({fetch:async()=>({ok:false,status:404}),secret:'s'});
  const out=await app.processUrl('https://www.youtube.com/watch?v=private1');
  assert.strictEqual(out.status,404); assert.strictEqual(out.body.error.code,'video_unavailable');
});
test('Instagram/Facebook/Snapchat: honest limitation, no fake download',async()=>{
  const app=createApp({secret:'s'});
  for(const u of ['https://www.instagram.com/reel/ABC/','https://www.facebook.com/watch/?v=1','https://www.snapchat.com/spotlight/abc']){
    const out=await app.processUrl(u);
    assert.strictEqual(out.body.result.downloadable,false,u);
    assert.strictEqual(out.body.result.formats.length,0,u);
    assert.ok(out.body.result.notice.length>80,u);
  }
});
test('unsupported URL rejected (extensionless page is not media)',async()=>{
  const fetchMock=async()=>({ok:true,status:200,headers:new Headers({'content-type':'text/html','content-length':'100'}),body:null});
  const app=createApp({fetch:fetchMock,secret:'s',lookup:async()=>[{address:'93.184.216.34',family:4}]});
  const out=await app.processUrl('https://example.com/some/page');
  assert.strictEqual(out.status,422);
  assert.strictEqual(out.body.error.code,'unsupported_url');
});
test('new direct formats detected: mkv, avi, 3gp, flac, aac, opus',()=>{
  for(const ext of ['mkv','avi','3gp','flac','aac','opus']){
    const p=detectPlatform(new URL(`https://cdn.example.com/file.${ext}`));
    assert.strictEqual(p.id,'direct',ext);
    assert.strictEqual(p.ext,ext,ext);
    assert.ok(p.format.length>3,ext);
  }
});
test('extensionless link accepted only when server returns video/audio',async()=>{
  const fetchMock=async()=>({ok:true,status:200,headers:new Headers({'content-type':'video/x-matroska','content-length':'12345'}),body:null});
  const app=createApp({fetch:fetchMock,secret:'s',lookup:async()=>[{address:'93.184.216.34',family:4}]});
  const out=await app.processUrl('https://cdn.example.com/watch/abc123');
  assert.strictEqual(out.status,200,JSON.stringify(out.body));
  assert.strictEqual(out.body.result.downloadable,true);
  assert.strictEqual(out.body.result.formats[0].ext,'mkv');
  assert.strictEqual(out.body.result.formats[0].label,'MKV video');
  assert.strictEqual(out.body.result.title,'abc123.mkv');
  assert.strictEqual(out.body.result.formats[0].sizeBytes,12345);
});
test('extensionless link rejected for octet-stream and html',async()=>{
  for(const type of ['application/octet-stream','text/html','application/zip']){
    const fetchMock=async()=>({ok:true,status:200,headers:new Headers({'content-type':type,'content-length':'10'}),body:null});
    const app=createApp({fetch:fetchMock,secret:'s',lookup:async()=>[{address:'93.184.216.34',family:4}]});
    const out=await app.processUrl('https://cdn.example.com/download?id=9');
    assert.strictEqual(out.status,422,type);
    assert.strictEqual(out.body.error.code,'unsupported_url',type);
  }
});
test('known platform URLs are never probed as direct media',async()=>{
  let probed=false;
  const fetchMock=async()=>{probed=true;return {ok:true,status:200,headers:new Headers({'content-type':'video/mp4'}),body:null};};
  const app=createApp({fetch:fetchMock,secret:'s',lookup:async()=>[{address:'93.184.216.34',family:4}]});
  const out=await app.processUrl('https://www.instagram.com/reel/ABC/');
  assert.strictEqual(out.body.result.downloadable,false);
  assert.strictEqual(probed,false);
});
test('direct media: probe + signed streaming download via local test server',async()=>{
  const payload=Buffer.from('fake-but-real-bytes-for-streaming-test');
  const upstream=http.createServer((req,res)=>{
    res.writeHead(200,{'content-type':'video/mp4','content-length':payload.length});
    res.end(req.method==='HEAD'?undefined:payload);
  });
  await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
  const upPort=upstream.address().port;
  // allowPrivate only for this local test; production default blocks loopback (tested above)
  const app=createApp({secret:'s',allowPrivate:true});
  const server=http.createServer(app.handler);
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const port=server.address().port;
  try{
    const res=await fetch(`http://127.0.0.1:${port}/api/process`,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({url:`http://127.0.0.1:${upPort}/my-clip.mp4`})});
    const data=await res.json();
    assert.strictEqual(data.ok,true,JSON.stringify(data));
    assert.strictEqual(data.result.downloadable,true);
    assert.strictEqual(data.result.formats[0].sizeBytes,payload.length);
    const dl=await fetch(`http://127.0.0.1:${port}${data.result.formats[0].downloadUrl}`);
    assert.strictEqual(dl.status,200);
    assert.ok((dl.headers.get('content-disposition')||'').includes('my-clip.mp4'));
    assert.strictEqual(Buffer.from(await dl.arrayBuffer()).toString(),payload.toString());
    const bad=await fetch(`http://127.0.0.1:${port}/api/download?token=invalid`);
    assert.strictEqual(bad.status,401);
  }finally{server.close();upstream.close();}
});
test('download resume: Range forwarded, 206 + content-range, 416 handled, rename keeps extension',async()=>{
  const payload=Buffer.from('0123456789ABCDEFGHIJ');
  const upstream=http.createServer((req,res)=>{
    const range=req.headers.range;
    if(req.method==='GET'&&range){
      const m=range.match(/^bytes=(\d*)-(\d*)$/);
      let start=m[1]?Number(m[1]):payload.length-Number(m[2]);
      let end=m[1]&&m[2]?Math.min(Number(m[2]),payload.length-1):payload.length-1;
      if(start>=payload.length){res.writeHead(416,{'content-range':`bytes */${payload.length}`});return res.end();}
      const slice=payload.subarray(start,end+1);
      res.writeHead(206,{'content-type':'video/mp4','content-length':slice.length,'content-range':`bytes ${start}-${end}/${payload.length}`,'accept-ranges':'bytes'});
      return res.end(slice);
    }
    res.writeHead(200,{'content-type':'video/mp4','content-length':payload.length,'accept-ranges':'bytes'});
    res.end(req.method==='HEAD'?undefined:payload);
  });
  await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
  const app=createApp({secret:'s',allowPrivate:true});
  const server=http.createServer(app.handler);
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const port=server.address().port;
  try{
    const data=await (await fetch(`http://127.0.0.1:${port}/api/process`,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({url:`http://127.0.0.1:${upstream.address().port}/clip.mp4`})})).json();
    assert.strictEqual(data.ok,true,JSON.stringify(data));
    const dlUrl=`http://127.0.0.1:${port}${data.result.formats[0].downloadUrl}`;
    const part=await fetch(dlUrl,{headers:{range:'bytes=5-9'}});
    assert.strictEqual(part.status,206);
    assert.strictEqual(part.headers.get('content-range'),`bytes 5-9/${payload.length}`);
    assert.strictEqual(part.headers.get('accept-ranges'),'bytes');
    assert.strictEqual(await part.text(),'56789');
    const suffix=await fetch(dlUrl,{headers:{range:'bytes=-4'}});
    assert.strictEqual(suffix.status,206);
    assert.strictEqual(await suffix.text(),'GHIJ');
    const bad=await fetch(dlUrl,{headers:{range:'bytes=999-1000'}});
    assert.strictEqual(bad.status,416);
    assert.strictEqual(bad.headers.get('content-range'),`bytes */${payload.length}`);
    const renamed=await fetch(`${dlUrl}&filename=${encodeURIComponent('my holiday.mkv')}`);
    assert.strictEqual(renamed.status,200);
    assert.ok((renamed.headers.get('content-disposition')||'').includes('my holiday.mp4'));
    await renamed.arrayBuffer();
  }finally{server.close();upstream.close();}
});
test('frontend download UI elements exist in app.js',async()=>{
  const fs=require('fs');const path=require('path');
  const js=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
  for(const needle of ['dlName','dlProgress','dlCancel','dlFallback','processAgainBtn','startDownload','cleanDownloadName','expires in','LARGE_BYTES'])
    assert.ok(js.includes(needle),needle);
});
test('direct media: non-media content-type rejected',async()=>{
  const fetchMock=async()=>({ok:true,status:200,headers:new Headers({'content-type':'text/html','content-length':'10'})});
  const app=createApp({fetch:fetchMock,secret:'s',lookup:async()=>[{address:'93.184.216.34',family:4}]});
  const out=await app.processUrl('https://cdn.example.com/fake.mp4');
  assert.strictEqual(out.status,422); assert.strictEqual(out.body.error.code,'not_media');
});
test('redirect to private host is re-validated and blocked',async()=>{
  const fetchMock=async()=>({ok:false,status:302,headers:new Headers({location:'http://127.0.0.1/admin.mp4'})});
  const app=createApp({fetch:fetchMock,secret:'s',lookup:async()=>[{address:'93.184.216.34',family:4}]});
  const out=await app.processUrl('https://cdn.example.com/clip.mp4');
  assert.strictEqual(out.body.ok,false);
  assert.strictEqual(out.body.error.code,'private_host');
});
test('HTTP routes: health, homepage elements, traversal blocked, security headers',async()=>{
  const app=createApp({secret:'s'});
  const server=http.createServer(app.handler);
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const port=server.address().port;
  try{
    const health=await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
    assert.strictEqual(health.ok,true);
    const homeRes=await fetch(`http://127.0.0.1:${port}/`);
    const home=await homeRes.text();
    assert.strictEqual(homeRes.headers.get('x-frame-options'),'DENY');
    for(const needle of ['Your Favorite Videos','id="urlInput"','id="pasteBtn"','id="processBtn"','Supported Platforms','How It','Frequently Asked','Privacy Policy','Terms of Service','Copyright Policy','width=device-width'])
      assert.ok(home.includes(needle),needle);
    const trav=await fetch(`http://127.0.0.1:${port}/..%2fserver.js`);
    assert.ok([403,404].includes(trav.status));
    const css=await fetch(`http://127.0.0.1:${port}/styles.css`); assert.strictEqual(css.status,200);
    const js=await fetch(`http://127.0.0.1:${port}/app.js`); assert.strictEqual(js.status,200);
  }finally{server.close();}
});
