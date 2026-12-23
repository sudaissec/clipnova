'use strict';
const $=(s)=>document.querySelector(s);
const input=$('#urlInput'),badge=$('#platformBadge'),resultArea=$('#resultArea'),toast=$('#toast');
let toastTimer;
function showToast(msg,isError){toast.textContent=msg;toast.className='toast show'+(isError?' error':'');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.className='toast',3600);}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function fmtSize(n){if(!n)return 'Size unknown';const u=['B','KB','MB','GB'];let i=0;while(n>=1024&&i<3){n/=1024;i++;}return n.toFixed(n>=10?0:1)+' '+u[i];}
function detectLabel(v){
  try{const u=new URL(v.trim());const h=u.hostname.toLowerCase();
    if(h.includes('youtube')||h.includes('youtu.be'))return'▶ YouTube';
    if(h.includes('instagram'))return'◎ Instagram';
    if(h.includes('facebook')||h.includes('fb.watch'))return'f Facebook';
    if(h.includes('snapchat'))return'👻 Snapchat';
    if(/\.(mp4|webm|mov|m4v|mkv|avi|3gp|mp3|m4a|ogg|wav|flac|aac|opus)$/i.test(u.pathname))return'⬇ Direct file';
    return'Link';
  }catch{return'Link';}
}
input.addEventListener('input',()=>{badge.textContent=detectLabel(input.value);});
$('#clearBtn').addEventListener('click',()=>{input.value='';badge.textContent='Link';input.focus();});
$('#sampleBtn').addEventListener('click',()=>{input.value='https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4';badge.textContent=detectLabel(input.value);$('#processForm').requestSubmit();});
$('#pasteBtn').addEventListener('click',async()=>{
  try{const t=await navigator.clipboard.readText();if(t){input.value=t.trim();badge.textContent=detectLabel(input.value);showToast('Link pasted');}else showToast('Clipboard is empty',true);}
  catch{showToast('Clipboard access blocked. Long-press and paste manually.',true);input.focus();}
});

// Theme (persisted)
const savedTheme=localStorage.getItem('clipnova-theme');
if(savedTheme)document.documentElement.dataset.theme=savedTheme;
$('#themeToggle').addEventListener('click',()=>{
  const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
  document.documentElement.dataset.theme=next;localStorage.setItem('clipnova-theme',next);
});
// Mobile nav
const navToggle=$('#navToggle'),navLinks=$('#navLinks');
navToggle.addEventListener('click',()=>{const open=navLinks.classList.toggle('open');navToggle.setAttribute('aria-expanded',String(open));});
navLinks.addEventListener('click',e=>{if(e.target.tagName==='A')navLinks.classList.remove('open');});

// History (local only, optional, clearable)
function getHistory(){try{return JSON.parse(localStorage.getItem('clipnova-history')||'[]');}catch{return[];}}
function renderHistory(){
  const items=getHistory();$('#historyBox').hidden=!items.length;
  $('#historyList').innerHTML=items.map((h,i)=>`<li><span><strong>${esc(h.platformName)}</strong> · ${esc(h.title)}</span><button class="btn ghost small" data-copy="${i}">Copy URL</button></li>`).join('');
}
$('#historyList').addEventListener('click',async e=>{
  const i=e.target.dataset&&e.target.dataset.copy;if(i===undefined)return;
  try{await navigator.clipboard.writeText(getHistory()[Number(i)].url);showToast('URL copied');}catch{showToast('Copy blocked by browser',true);}
});
$('#clearHistory').addEventListener('click',()=>{localStorage.removeItem('clipnova-history');renderHistory();showToast('History cleared');});
function saveHistory(url,r){
  const items=[{url,platformName:r.platformName,title:r.title,at:Date.now()},...getHistory().filter(h=>h.url!==url)].slice(0,10);
  localStorage.setItem('clipnova-history',JSON.stringify(items));renderHistory();
}
renderHistory();

function skeleton(){resultArea.innerHTML=`<div class="glass skeleton" role="status" aria-label="Processing your link"><div class="progress"><i></i></div><div class="sk" style="width:60%"></div><div class="sk"></div><div class="sk" style="width:80%"></div><p class="hint">Checking platform and authorized options…</p></div>`;}
function errorBox(message){resultArea.innerHTML=`<div class="glass error-box"><h2>Could not process that link</h2><p>${esc(message)}</p></div>`;}
const LARGE_BYTES=200*1024*1024;
function cleanDownloadName(name,ext){
  let base=String(name||'').replace(/[\\/:\*\?"<>\|\u0000-\u001f]/g,'').trim().slice(0,120);
  base=base.replace(/\.[a-z0-9]{2,5}$/i,'').trim()||'clipnova-download';
  return ext?`${base}.${ext}`:base;
}
function formatBlock(r,f,i){
  const large=f.sizeBytes&&f.sizeBytes>LARGE_BYTES;
  return `<div class="format">
    <div class="format-info"><strong>${esc(f.label)}</strong>
      <div class="meta">${esc(f.contentType)} · ${fmtSize(f.sizeBytes)}</div>
      <label class="dl-name-label" for="dlName${i}">File name</label>
      <input class="dl-name" id="dlName${i}" type="text" value="${esc(r.title)}" maxlength="120" autocomplete="off" spellcheck="false">
      <p class="hint">⏳ This download link expires in ${f.expiresInMinutes||10} minutes. If it expires, use “Process again” below for a fresh link.</p>
      ${large?'<p class="hint">Large file (over 200 MB): your browser will download it directly, and resume is supported if the source allows it.</p>':''}
      <div class="dl-progress" id="dlProgress${i}" hidden>
        <div class="dl-bar" role="progressbar" aria-label="Download progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="dlBar${i}"><i id="dlBarFill${i}"></i></div>
        <p class="meta" id="dlStatus${i}" aria-live="polite"></p>
      </div>
    </div>
    <div class="dl-actions">
      ${large
        ?`<a class="btn primary" id="dlBtn${i}" href="${esc(f.downloadUrl)}" download="${esc(cleanDownloadName(r.title,f.ext))}">⬇ Download</a>`
        :`<button class="btn primary" id="dlBtn${i}" type="button">⬇ Download</button>
          <button class="btn ghost" id="dlCancel${i}" type="button" hidden>Cancel</button>
          <a class="btn ghost" id="dlFallback${i}" href="${esc(f.downloadUrl)}" download hidden>Try direct download</a>`}
    </div>
  </div>`;
}
async function startDownload(r,f,i){
  const btn=$(`#dlBtn${i}`),cancelBtn=$(`#dlCancel${i}`),fallback=$(`#dlFallback${i}`);
  const box=$(`#dlProgress${i}`),bar=$(`#dlBar${i}`),fill=$(`#dlBarFill${i}`),status=$(`#dlStatus${i}`);
  const filename=cleanDownloadName($(`#dlName${i}`).value,f.ext);
  const ctrl=new AbortController();
  btn.disabled=true;btn.textContent='Downloading…';cancelBtn.hidden=false;fallback.hidden=true;box.hidden=false;
  const onCancel=()=>ctrl.abort();
  cancelBtn.addEventListener('click',onCancel,{once:true});
  try{
    const res=await fetch(f.downloadUrl,{signal:ctrl.signal});
    if(!res.ok){
      let msg='Download failed. The link may have expired, process the URL again.';
      try{const d=await res.json();if(d?.error?.message)msg=d.error.message;}catch{}
      throw new Error(msg);
    }
    const total=Number(res.headers.get('content-length'))||f.sizeBytes||0;
    const reader=res.body.getReader();const chunks=[];let received=0;
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      chunks.push(value);received+=value.length;
      const pct=total?Math.min(100,Math.round(received/total*100)):null;
      fill.style.width=(pct??40)+'%';bar.setAttribute('aria-valuenow',String(pct??0));
      status.textContent=total?`${fmtSize(received)} / ${fmtSize(total)} · ${pct}%`:`${fmtSize(received)} downloaded`;
    }
    const blob=new Blob(chunks,{type:res.headers.get('content-type')||f.contentType||'application/octet-stream'});
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=filename;
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),4000);
    fill.style.width='100%';bar.setAttribute('aria-valuenow','100');
    status.textContent=`Saved ${filename} (${fmtSize(received)})`;
    showToast('Download complete');
  }catch(err){
    if(err&&err.name==='AbortError'){status.textContent='Download cancelled.';showToast('Download cancelled',true);}
    else{
      status.textContent='In-page download failed. Use the direct download button instead.';
      fallback.href=`${f.downloadUrl}&filename=${encodeURIComponent(filename)}`;
      fallback.setAttribute('download',filename);fallback.hidden=false;
      showToast(err?.message||'Download failed',true);
    }
  }finally{
    cancelBtn.removeEventListener('click',onCancel);
    cancelBtn.hidden=true;btn.disabled=false;btn.textContent='⬇ Download';
  }
}
function resultBox(r,url){
  const formats=(r.formats||[]).map((f,i)=>formatBlock(r,f,i)).join('');
  resultArea.innerHTML=`<article class="glass result">
    ${r.thumbnail?`<img src="${esc(r.thumbnail)}" alt="Thumbnail for ${esc(r.title)}" loading="lazy">`:''}
    <div class="result-body">
      <span class="platform-badge">${esc(r.platformName)}</span>
      <h2>${esc(r.title)}</h2>
      ${r.author?`<p class="meta">By ${esc(r.author)}</p>`:''}
      ${r.duration?`<p class="meta">Duration: ${esc(r.duration)}</p>`:''}
      <div class="notice">${esc(r.notice)}</div>
      ${formats}
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
        ${r.watchUrl?`<a class="btn ${r.downloadable?'ghost':'primary'}" href="${esc(r.watchUrl)}" target="_blank" rel="noopener noreferrer">${r.platform==='youtube'?'▶ Watch on YouTube':'Open original link'}</a>`:''}
        <button class="btn ghost" id="copyUrlBtn" type="button">Copy URL</button>
        ${r.downloadable?'<button class="btn ghost" id="processAgainBtn" type="button">↻ Process again</button>':''}
      </div>
    </div></article>`;
  $('#copyUrlBtn').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(url);showToast('URL copied');}catch{showToast('Copy blocked by browser',true);}});
  const again=$('#processAgainBtn');
  if(again)again.addEventListener('click',()=>{input.value=url;badge.textContent=detectLabel(url);$('#processForm').requestSubmit();});
  (r.formats||[]).forEach((f,i)=>{
    const btn=$(`#dlBtn${i}`);
    if(!btn)return;
    if(f.sizeBytes&&f.sizeBytes>LARGE_BYTES){
      // Plain anchor download; keep its filename in sync with the name field.
      $(`#dlName${i}`).addEventListener('input',e=>{
        const name=cleanDownloadName(e.target.value,f.ext);
        btn.setAttribute('download',name);
        btn.href=`${f.downloadUrl}&filename=${encodeURIComponent(name)}`;
      });
    }else{
      btn.addEventListener('click',()=>startDownload(r,f,i));
    }
  });
  resultArea.scrollIntoView({behavior:'smooth',block:'nearest'});
}

$('#processForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const url=input.value.trim();
  if(!url){showToast('Paste a link first',true);input.focus();return;}
  const btn=$('#processBtn');btn.disabled=true;btn.textContent='Processing…';skeleton();
  try{
    const res=await fetch('/api/process',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url})});
    const data=await res.json().catch(()=>null);
    if(!data||!data.ok){errorBox(data?.error?.message||'Something went wrong. Please try again.');showToast('Processing failed',true);return;}
    resultBox(data.result,url);saveHistory(url,data.result);
    showToast(data.result.downloadable?'Download ready':'Link processed');
  }catch{errorBox('Network error. Check your connection and try again.');showToast('Network error',true);}
  finally{btn.disabled=false;btn.textContent='Process';}
});

// Scroll reveal (respecting reduced motion via CSS + this guard)
const revealEls=document.querySelectorAll('.reveal');
if('IntersectionObserver' in window&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches){
  const io=new IntersectionObserver(es=>es.forEach(en=>{if(en.isIntersecting){en.target.classList.add('visible');io.unobserve(en.target);}}),{threshold:.12});
  revealEls.forEach(el=>io.observe(el));
}else revealEls.forEach(el=>el.classList.add('visible'));
