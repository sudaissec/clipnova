'use strict';
/** Platform detection + strict URL validation (allowlist based). */

const PLATFORMS = {
  youtube: { id:'youtube', name:'YouTube', hosts:['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','youtu.be','www.youtu.be','youtube-nocookie.com','www.youtube-nocookie.com'] },
  instagram: { id:'instagram', name:'Instagram', hosts:['instagram.com','www.instagram.com'] },
  facebook: { id:'facebook', name:'Facebook', hosts:['facebook.com','www.facebook.com','m.facebook.com','fb.watch','www.fb.watch'] },
  snapchat: { id:'snapchat', name:'Snapchat', hosts:['snapchat.com','www.snapchat.com','story.snapchat.com'] },
};
const MEDIA_EXT = { mp4:'MP4 video', webm:'WebM video', mov:'MOV video', m4v:'M4V video', mkv:'MKV video', avi:'AVI video', '3gp':'3GP video', mp3:'MP3 audio', m4a:'M4A audio', ogg:'OGG media', wav:'WAV audio', flac:'FLAC audio', aac:'AAC audio', opus:'Opus audio' };
/** Content-type -> extension, for extensionless direct media links. */
const CONTENT_TYPE_EXT = {
  'video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov','video/x-m4v':'m4v',
  'video/x-matroska':'mkv','video/x-msvideo':'avi','video/3gpp':'3gp','video/ogg':'ogg','video/mp2t':'ts',
  'audio/mpeg':'mp3','audio/mp4':'m4a','audio/x-m4a':'m4a','audio/ogg':'ogg','audio/wav':'wav',
  'audio/x-wav':'wav','audio/flac':'flac','audio/x-flac':'flac','audio/aac':'aac','audio/opus':'opus','audio/webm':'webm'
};
/** Derive {ext,label} from a video/* or audio/* content-type, or null. */
function mediaFromContentType(type) {
  const t=String(type||'').split(';')[0].trim().toLowerCase();
  if (!t.startsWith('video/') && !t.startsWith('audio/')) return null;
  const ext=CONTENT_TYPE_EXT[t] || t.split('/')[1].replace(/^x-/,'').replace(/[^a-z0-9]/g,'').slice(0,5);
  if (!ext) return null;
  return { ext, label: MEDIA_EXT[ext] || (t.startsWith('video/') ? 'Video file' : 'Audio file') };
}

function isPrivateHostname(host) {
  const h = String(host||'').toLowerCase().replace(/^\[|\]$/g,'');
  if (h==='localhost' || h.endsWith('.local') || h.endsWith('.internal')) return true;
  // IPv4 literal
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) return isPrivateIp(h);
  if (h.includes(':')) return isPrivateIp(h); // IPv6 literal
  return false;
}
function isPrivateIp(ip) {
  const s = String(ip).toLowerCase();
  if (s==='::1' || s==='::' || s.startsWith('fe80:') || s.startsWith('fc') || s.startsWith('fd')) {
    // fc/fd unique-local (only when IPv6)
    if (s.includes(':')) return true;
  }
  const p = s.split('.').map(Number);
  if (p.length===4 && p.every(n=>Number.isInteger(n)&&n>=0&&n<=255)) {
    const [a,b]=p;
    if (a===10||a===127||a===0) return true;
    if (a===172&&b>=16&&b<=31) return true;
    if (a===192&&b===168) return true;
    if (a===169&&b===254) return true; // link-local / cloud metadata
    if (a===100&&b>=64&&b<=127) return true; // CGNAT
    if (a>=224) return true; // multicast/reserved
  }
  return false;
}

function parseAndValidate(raw, opts={}) {
  if (typeof raw!=='string' || !raw.trim()) return { ok:false, code:'empty_url', message:'Please paste a video or media link first.' };
  const input = raw.trim();
  if (input.length>2048) return { ok:false, code:'url_too_long', message:'That link is too long. Please paste a standard video link.' };
  let url;
  try { url = new URL(input); } catch { return { ok:false, code:'invalid_url', message:'That does not look like a valid URL. Check the link and try again.' }; }
  if (!['http:','https:'].includes(url.protocol)) return { ok:false, code:'unsupported_protocol', message:'Only http and https links are supported.' };
  if (url.username || url.password) return { ok:false, code:'credentials_in_url', message:'Links containing a username or password are not accepted. Never share your social media password.' };
  const host = url.hostname.toLowerCase();
  if (!host || !host.includes('.') && host!=='localhost') return { ok:false, code:'invalid_host', message:'That link has no valid website host.' };
  if (!opts.allowPrivate && isPrivateHostname(host)) return { ok:false, code:'private_host', message:'Links to private or local network addresses are blocked for security.' };
  return { ok:true, url, host };
}

function detectPlatform(url) {
  const host = url.hostname.toLowerCase();
  for (const p of Object.values(PLATFORMS)) if (p.hosts.includes(host)) return p;
  const ext = (url.pathname.split('.').pop()||'').toLowerCase();
  if (MEDIA_EXT[ext]) return { id:'direct', name:'Direct media file', ext, format:MEDIA_EXT[ext] };
  return null;
}
function youtubeId(url) {
  const host=url.hostname.toLowerCase();
  if (host.includes('youtu.be')) return url.pathname.split('/').filter(Boolean)[0]||null;
  if (url.searchParams.get('v')) return url.searchParams.get('v');
  const parts=url.pathname.split('/').filter(Boolean);
  if (['shorts','embed','live','v'].includes(parts[0])&&parts[1]) return parts[1];
  return null;
}
module.exports={PLATFORMS,MEDIA_EXT,CONTENT_TYPE_EXT,mediaFromContentType,isPrivateHostname,isPrivateIp,parseAndValidate,detectPlatform,youtubeId};
