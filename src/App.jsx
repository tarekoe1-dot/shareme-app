import React, { useState, useEffect, useRef, useCallback } from "react";
import { supabase } from "./supabaseClient";

// Privacy-first error monitoring: message only, no content, location or identity.
let __errCount=0; const __errSeen=new Set();
function logClientError(raw){
  try{
    if(!supabase||__errCount>=5) return;
    const message=String(raw||"unknown").replace(/https?:\/\/\S+/g,"[url]").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g,"[email]").slice(0,300);
    if(__errSeen.has(message)) return; __errSeen.add(message); __errCount++;
    supabase.from("client_errors").insert({message,path:location.pathname.slice(0,200),user_agent:navigator.userAgent.slice(0,200)}).then(()=>{},()=>{});
  }catch(e){}
}
if(typeof window!=="undefined"){
  window.addEventListener("error",e=>logClientError(e.message));
  window.addEventListener("unhandledrejection",e=>logClientError(e.reason&&e.reason.message||e.reason));
}

// ─── THEME ───────────────────────────────────────────────────
const C = {
  bg:"#030712", surface:"rgba(10,18,36,.72)", card:"rgba(13,24,48,.62)", border:"rgba(94,234,212,.18)",
  accent:"#2dd4bf", aS:"rgba(45,212,191,.14)", aG:"rgba(45,212,191,.35)",
  gold:"#f5c842", gS:"rgba(245,200,66,.12)",
  text:"#eeeef8", muted:"#6868a0", green:"#3ddc84",
  purple:"#7b2fff", blue:"#4d9fff", teal:"#2dd4bf", orange:"#ff8c42",
};

// ─── TIERS ───────────────────────────────────────────────────
// radius in km, ds = daily shares, cl = char limit, maxDur = max post duration in hours
// burstMins = minimum minutes between posts (burst protection)
const TIERS = [
  { id:"free",      name:"Free",       price:"$0",     pn:"forever", r:50,      rl:"Choose per post", scope:"50 km",      scopeDesc:"Choose reach per post",        ds:10,   cl:500,  maxDur:720,   burstMins:5,  color:"#3ddc84", cs:"rgba(61,220,132,.12)",  icon:"◎", zoom:12, tagline:"Free for everyone",     features:["10 shares/day","500 chars/post","Reach slider per post","World 1/day"] },
];
const TI = Object.fromEntries(TIERS.map((t,i)=>[t.id,i]));
// Free reach slider steps (13 Dec 2026): poster chooses per post.
const REACH_STEPS=[{km:1,label:"1 km",desc:"People within 1 km see this in Nearby"},{km:5,label:"5 km",desc:"People within 5 km see this in Nearby"},{km:50,label:"50 km",desc:"People within 50 km see this in Nearby"},{km:500,label:"500 km",desc:"People within 500 km see this in Nearby"},{km:20000,label:"World",desc:"Everyone can see this. Maximum 1 World post per day."}];
const gT = id => TIERS.find(t=>t.id===id)||TIERS[0];

// ─── POST DURATION SYSTEM ─────────────────────────────────────
// Duration options in hours — each tier sees options up to its maxDur
const DUR_OPTIONS = [
  { h:24,    label:"24 hours",  desc:"Today only",              icon:"⏱️" },
  { h:72,    label:"3 days",    desc:"Short campaign",          icon:"📅" },
  { h:168,   label:"7 days",    desc:"Weekly promotion",        icon:"📆" },
  { h:720,   label:"30 days",   desc:"Monthly listing",         icon:"🗓️" },
  { h:Infinity, label:"Permanent", desc:"Stays until you remove it", icon:"♾️" },
];

// Category hard caps (hours) — some categories should never run stale
const CAT_MAX_DUR = {general:720,travel:720,family:720,help:720,music:720,movies:720,food:720,jobs:720,events:720,promo:720,sports:720,retail:720,social:720,community:720};

// Category-suggested default duration (hours)
const CAT_DEFAULT_DUR = {
  general: 72,
  travel: 168,
  family: 72,
  help:   72,
  music:  72,
  movies: 72,
  food:   24,
  jobs:   168,
  events: 72,
  promo:  24,
  sports: 24,
  retail: 72,
  social: 72,
  community: 24,
};

// Get available duration options for a tier+category combo.
// The cap is the smaller of the category cap and the tier cap, and
// Permanent is only offered when the cap itself is unlimited — it
// used to be offered to every World user whatever the category, so
// a food special (capped at 24h, "never run stale") could be made
// permanent. No category cap is unlimited, so Permanent no longer
// appears in the picker; older permanent posts still display as such.
const availDurations = (tierId, catId) => {
  const t = gT(tierId);
  const catMax = CAT_MAX_DUR[catId] || 24;
  const tierMax = t.maxDur;
  const cap = Math.min(catMax, tierMax === Infinity ? Infinity : tierMax);
  return DUR_OPTIONS.filter(d => d.h === Infinity ? cap === Infinity : d.h <= cap);
};
// Human label for a duration in hours, for upgrade nudges.
const durLabel = h => h === Infinity ? "permanently" : (DUR_OPTIONS.find(d=>d.h===h)?.label || `${h} hours`);

// Get smart default duration for a tier+category
const defaultDuration = (tierId, catId) => {
  const t = gT(tierId);
  const catDef = CAT_DEFAULT_DUR[catId] || 24;
  if (t.maxDur === Infinity) return catDef;
  return Math.min(catDef, t.maxDur);
};

// Format remaining time nicely
const fmtExpiry = (expiresAt) => {
  if (!expiresAt) return null;
  const diff = expiresAt - Date.now();
  if (diff <= 0) return { label:"Expired", color:C.muted, urgent:false, expired:true };
  const h = Math.floor(diff / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  if (h >= 48)  return { label:`${Math.floor(h/24)}d left`, color:C.muted,   urgent:false, expired:false };
  if (h >= 2)   return { label:`${h}h left`,                color:C.gold,    urgent:false, expired:false };
  if (h >= 1)   return { label:`${h}h ${m}m left`,          color:C.orange,  urgent:true,  expired:false };
  return              { label:`${m}m left`,                  color:C.accent,  urgent:true,  expired:false };
};

// Stable per-post approximate location: the pin offset is derived from the
// post id, so each post has ONE fixed approximate spot (never the exact
// position, and it never jumps around between renders).
const hashStr = s => { let h=0; const str=String(s||""); for(let i=0;i<str.length;i++){ h=((h*31)+str.charCodeAt(i))|0; } return Math.abs(h); };
// Stable colour per person in group chats, so the same member is
// always the same colour and members are easy to tell apart.
const MEMBER_COLORS=[["#ff4d6d","#7b2fff"],["#4d9fff","#2dd4bf"],["#f5c842","#ff8c42"],["#3ddc84","#4d9fff"],["#ff42d4","#ff4d6d"],["#2dd4bf","#3ddc84"],["#ff8c42","#f5c842"],["#7b2fff","#4d9fff"],["#ff6b9d","#ffa06b"],["#38bdf8","#818cf8"],["#a3e635","#2dd4bf"],["#f472b6","#a78bfa"]];
const memberGradient=key=>{const c=MEMBER_COLORS[hashStr(String(key||"user"))%MEMBER_COLORS.length];return `linear-gradient(135deg,${c[0]},${c[1]})`;};
const escH = v => String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const blurCoords = (lat,lng,km=0.5) => { if(lat==null||lng==null) return {lat:null,lng:null}; const step=km/111; const lngStep=step/Math.max(0.2,Math.cos(lat*Math.PI/180)); return {lat:Math.round(lat/step)*step,lng:Math.round(lng/lngStep)*lngStep}; };
const pinOffset = id => { const h=hashStr(id); const a=(h%1000)/1000*Math.PI*2; const r=0.0007+((h>>10)%1000)/1000*0.0011; return {dLat:Math.sin(a)*r, dLng:Math.cos(a)*r}; };
const pinDistKm = id => { const o=pinOffset(id); return Math.max(0.1, Math.round(Math.hypot(o.dLat,o.dLng)*111*10)/10); };
const haversineKm=(lat1,lng1,lat2,lng2)=>{
  const R=6371, dLa=(lat2-lat1)*Math.PI/180, dLn=(lng2-lng1)*Math.PI/180;
  const a=Math.sin(dLa/2)**2+Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLn/2)**2;
  return 2*R*Math.asin(Math.sqrt(a));
};

// Is a post a personal (non-advertiser) post?
const isPersonal = (post) => !post.isAd;

// ─── LOCATION ZONES ──────────────────────────────────────────
// A zone is only how precise the pin looks — it no longer decides how
// far a post travels (Dec 2026 rebuild: reach is the poster's tier).
// Only two pin choices are offered when posting: a blurred area pin
// (everyone) or an exact pin (your Exact pin switch on).
const LOC_ZONES = [
  { id:"area",   label:"Area (~500m)", desc:"Pin is blurred to your neighbourhood", icon:"◎", minTier:"free" },
  { id:"area1",  label:"Area (~1 km)", desc:"Pin is blurred to about 1 km", icon:"◎", minTier:"free" },
  { id:"area2",  label:"Area (~2 km)", desc:"Pin is blurred to about 2 km", icon:"◎", minTier:"free" },
  { id:"exact",  label:"Exact spot",   desc:"Pin drops precisely here",             icon:"📍", minTier:"free" },
  // Per-post choice (12 Dec 2026): post with no location even when
  // location sharing is on. No coordinates, no pin, World only.
  { id:"none",   label:"No location",  desc:"No pin, no distance. Shows in World only", icon:"🚫", minTier:"free" },
];
// Reach (km) of the zones posts could be made with before the rebuild —
// only a fallback for old posts with no stored reach_km. Exact is 0.5,
// not 0: exact is pin precision, not reach, and 0 made an old exact
// post invisible in the feed and on the map (matches the SQL backfill).
const OLD_ZONE_KM = { exact:0.5, area:0.5, local:5, city:50, region:500, global:Infinity };
const zoneKm = id => OLD_ZONE_KM[id] ?? 0.5;
const gZ = id => LOC_ZONES.find(z=>z.id===id) || LOC_ZONES[0]; // default = area

// Distance band helper — returns human label instead of exact km.
// Unknown distance is null, never 0: null used to read as "Very close"
// because null coerces to 0, so it must be handled before the bands.
const distBand = km => {
  if (km==null) return { label:"Nearby", color:C.muted };
  if (km <= 5)  return { label:"Within 5 km", color:C.green };
  if (km <= 15) return { label:"5–15 km", color:C.gold };
  if (km <= 50) return { label:"15–50 km", color:C.blue };
  return               { label:`${Math.round(km).toLocaleString()} km away`, color:C.muted };
};
const BAND_KM = { within_5:5, "5_15":15, "15_50":50 };

// A DM is really active only when the other person has Free to Chat on,
// the distance is known, and they are within the viewer's tier radius.
// Unknown distance (null) can never read as in range.
const isOnlineRecent=lastSeen=>!!lastSeen&&Date.now()-Date.parse(lastSeen)<=5*60*1000;
const dmIsActive=(person,viewerRadius)=>person?.status===true&&person?.online===true&&person?.dist!=null&&person.dist<=viewerRadius;

// ─── CATEGORIES ──────────────────────────────────────────────
// Categories (12 Dec 2026, Tareq's set): General, Travel, Family,
// Help, Music, Movies & Cinema, Food, Jobs, Events. Community, Retail, Sports, Promos and Social
// were removed from the filter and composer, legacy definitions stay
// below so old posts still show their original badge in All.
const CATS = [
  {id:"all",   l:"All",     icon:"◉",  color:C.muted},
  {id:"general",l:"General", icon:"💬", color:"#9d8cff"},
  {id:"travel",l:"Travel",  icon:"✈️", color:"#38bdf8"},
  {id:"family",l:"Family",  icon:"👨‍👩‍👧", color:"#f472b6"},
  {id:"help",  l:"Help",    icon:"🤝", color:"#2dd4bf"},
  {id:"music", l:"Music",   icon:"🎵", color:"#7b2fff"},
  {id:"movies",l:"Movies & Cinema", icon:"🎬", color:"#e50914"},
  {id:"food",  l:"Food",    icon:"🍽️", color:"#ff8c42"},
  {id:"jobs",  l:"Jobs",    icon:"💼", color:"#4d9fff"},
  {id:"events",l:"Events",  icon:"🎉", color:"#ff4d6d"},
];
const LEGACY_CATS = [
  {id:"community", l:"Community", icon:"👥", color:"#9d8cff"},
  {id:"retail",l:"Retail",  icon:"🛍️", color:"#f5c842"},
  {id:"sports",l:"Sports",  icon:"⚽", color:"#3ddc84"},
  {id:"promo", l:"Promos",  icon:"🏷️", color:"#ff42d4"},
  {id:"social",l:"Social",  icon:"📱", color:"#2dd4bf"},
];
const gC = id => CATS.find(c=>c.id===id)||LEGACY_CATS.find(c=>c.id===id)||CATS[0];

// ─── POSTS ───────────────────────────────────────────────────
const NOW = Date.now();
const hrs = h => h === Infinity ? null : NOW + h * 3600000;
const INIT_POSTS = []; // Real data comes from Supabase in step 2 — no demo data.

// ─── WORLD FEED POSTS (mock — global, randomised) ────────────
const WORLD_POSTS = []; // Real data comes from Supabase in step 2 — no demo data.

// Weighted random shuffle — higher engagement = slightly higher chance of appearing
// Takes the list to shuffle (real posts for the World feed); defaults to the
// old demo list, which is empty now.
const worldFeedShuffle = (list) => {
  const arr = list || WORLD_POSTS;
  const scored = arr.map(p => ({
    ...p,
    // weight: base random + small engagement bonus (capped so it doesn't dominate)
    _w: Math.random() + Math.min((p.likes || 0) / 5000, 0.3)
  }));
  return scored.sort((a,b) => b._w - a._w).map(({_w,...p}) => p);
};

// Burst protection: check if user can post (15min cooldown default)
const canPost = (lastPostTime, burstMins) => {
  if (!lastPostTime) return { ok:true, waitMins:0 };
  const elapsed = (Date.now() - lastPostTime) / 60000; // minutes
  if (elapsed >= burstMins) return { ok:true, waitMins:0 };
  const waitSecs=Math.ceil((burstMins-elapsed)*60); return { ok:false, waitMins:Math.ceil(waitSecs/60), waitSecs };
};

// Per-user feed cap: max posts from same user visible in one session
const FEED_CAP_PER_USER = 3;
const NEARBY_PEOPLE = []; // Real data comes from Supabase in step 2 — no demo data.

// ─── MOCK CONVERSATIONS ───────────────────────────────────────
const INIT_CONVOS = []; // Real data comes from Supabase in step 2 — no demo data.

// ─── MOCK GROUPS ─────────────────────────────────────────────
// Proximity groups — auto-expire when 0 active members for 24h
// maxMembers is tier-based: Free=10, Local=30, City=100, Region=300, Continent=1000, World=∞
const TIER_GROUP_MAX = {free:100,local:100,city:100,country:100,continent:100,world:100};

const INIT_GROUPS = []; // Real data comes from Supabase in step 2 — no demo data.

// ─── MOCK CHANNELS ────────────────────────────────────────────
// Channels — persistent, business/advertiser broadcast, followers receive updates
const INIT_CHANNELS = []; // Real data comes from Supabase in step 2 — no demo data.
const MY_METRICS = []; // Real data comes from Supabase in step 2 — no demo data.

const NOTIFS = []; // Real data comes from Supabase in step 2 — no demo data.

// ─── BROADCAST PREFS DEFAULTS ────────────────────────────────
const BCAST_CATS = [
  {id:"food",   l:"Food & Drink",  icon:"🍽️", desc:"Restaurants, cafés, daily specials, offers"},
  {id:"jobs",   l:"Jobs",          icon:"💼", desc:"Hiring, freelance, local positions"},
  {id:"events", l:"Events",        icon:"🎉", desc:"Exhibitions, meetups, shows, markets"},
  {id:"music",  l:"Music & Nightlife",icon:"🎵",desc:"Concerts, DJ nights, live acts, venues"},
  {id:"retail", l:"Retail & Shops",icon:"🛍️", desc:"Sales, new arrivals, discounts"},
  {id:"sports", l:"Sports",        icon:"⚽", desc:"Match days, scores, ticket links"},
  {id:"promo",  l:"Promotions",    icon:"🏷️", desc:"Time-limited deals and special offers"},
];
const DEFAULT_BPREFS = {
  enabled: {},        // category id → true/false — ALL off by default
  dailyCap: 3,        // 1–5 per day
  quietStart: "23:00",
  quietEnd:   "08:00",
  onboarded:  false,  // has user completed onboarding
};

// Mock broadcast notifications (simulated incoming)
const MOCK_BROADCASTS = []; // Real data comes from Supabase in step 2 — no demo data.

function GS() {
  return (
    <style>{`
      /* Fonts and Leaflet CSS are bundled locally. No Google Fonts or unpkg request, so visitor IP is not sent to those services. */
      * { box-sizing:border-box; margin:0; padding:0; }
      body { background:radial-gradient(ellipse at 20% -10%,rgba(45,212,191,.22),transparent 55%),radial-gradient(ellipse at 90% 10%,rgba(217,70,239,.16),transparent 50%),${C.bg}; background-attachment:fixed; color:${C.text}; font-family:'DM Sans',sans-serif; overflow-x:hidden; touch-action:manipulation; }
      ::-webkit-scrollbar { width:3px; }
      ::-webkit-scrollbar-thumb { background:${C.border}; border-radius:2px; }
      @keyframes fU { from{opacity:0;transform:translateY(12px)} to{opacity:1;transform:translateY(0)} }
      @keyframes fI { from{opacity:0} to{opacity:1} }
      @keyframes sU { from{transform:translateY(100%);opacity:0} to{transform:translateY(0);opacity:1} }
      @keyframes fl { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-7px)} }
      @keyframes sp { to{transform:rotate(360deg)} }
      .ce{animation:fU .3s ease both} .mb{animation:fI .2s ease both} .ms{animation:sU .28s cubic-bezier(.34,1.4,.64,1) both}
      .pc{transition:border-color .18s,transform .15s;cursor:pointer} button:focus-visible,[role="button"]:focus-visible,a:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{outline:3px solid ${C.teal};outline-offset:2px} @media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;scroll-behavior:auto!important}} .pc:hover{border-color:rgba(255,77,109,.4)!important;transform:translateY(-1px)}
      .sb{transition:all .2s} .sb:hover{transform:translateY(-2px);border-color:rgba(255,255,255,.2)!important;box-shadow:0 8px 24px rgba(0,0,0,.4)}
      .nb{transition:color .2s}
      .leaflet-container{background:${C.bg}!important}
      .leaflet-tile-pane{filter:brightness(.8) saturate(.6) hue-rotate(195deg)}
      .leaflet-control-zoom{border:1px solid ${C.border}!important;border-radius:9px!important;overflow:hidden}
      .leaflet-control-zoom a{background:${C.card}!important;color:${C.text}!important;border-color:${C.border}!important;width:26px!important;height:26px!important;line-height:26px!important}
      .leaflet-control-zoom a:hover{background:${C.surface}!important}
      .leaflet-control-attribution{background:rgba(8,8,14,.7)!important;color:${C.muted}!important;font-size:8px!important;opacity:.55;padding:0 3px!important}
      .leaflet-control-attribution a{color:${C.muted}!important}
      .leaflet-popup-content-wrapper{background:${C.card}!important;border:1px solid ${C.border}!important;border-radius:12px!important;padding:0!important;box-shadow:0 8px 24px rgba(0,0,0,.6)!important}
      .leaflet-popup-content{margin:0!important}
      .leaflet-popup-tip{background:${C.card}!important}
      .leaflet-popup-close-button{color:${C.muted}!important;font-size:15px!important;top:7px!important;right:9px!important}
    `}</style>
  );
}

async function processImageFile(file,maxDim=1600){
  if(!file||!file.type?.startsWith("image/")) throw new Error("not image");
  const url=URL.createObjectURL(file);
  try{
    const img=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=reject;i.src=url;});
    const scale=Math.min(1,maxDim/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);
    // Re-encoding strips EXIF, including embedded GPS location.
    return canvas.toDataURL("image/jpeg",0.82);
  }finally{URL.revokeObjectURL(url);}
}
// ─── MINI COMPONENTS ─────────────────────────────────────────
const Spin = ({color="#fff",size=16}) => <div style={{width:size,height:size,border:`2px solid transparent`,borderTop:`2px solid ${color}`,borderRadius:"50%",animation:"sp .7s linear infinite",flexShrink:0}}/>;

const Btn = ({children,onClick,style={},disabled,ghost}) => (
  <button onClick={onClick} disabled={disabled} style={{
    background:ghost?"transparent":C.accent, color:ghost?C.muted:"#fff",
    border:ghost?`1px solid ${C.border}`:"none", borderRadius:999, padding:"10px 18px",
    fontFamily:"Syne,sans-serif", fontWeight:700, fontSize:13, cursor:disabled?"not-allowed":"pointer",
    transition:"all .2s", boxShadow:ghost?"none":`0 4px 14px ${C.aG}`, opacity:disabled?.5:1, ...style
  }}>{children}</button>
);

const Inp = ({style={}, textarea, rows=3, ...p}) => {
  const base = {background:C.surface,border:`1px solid ${C.border}`,borderRadius:16,padding:"10px 12px",color:C.text,fontFamily:"DM Sans,sans-serif",fontSize:13,width:"100%",outline:"none",resize:"none",...style};
  return textarea ? <textarea style={base} rows={rows} {...p}/> : <input style={base} {...p}/>;
};

const TBadge = ({id,lg}) => { const t=gT(id); return <span style={{background:t.cs,color:t.color,border:`1px solid ${t.color}44`,borderRadius:6,padding:lg?"5px 11px":"2px 7px",fontSize:lg?12:10,fontWeight:700,fontFamily:"Syne,sans-serif",display:"inline-flex",alignItems:"center",gap:4,whiteSpace:"nowrap"}}>{t.icon} {id==="free"?"FREE":id.toUpperCase()}</span>; };

const CatBadge = ({id}) => { const c=gC(id); if(!id||id==="all") return null; return <span style={{background:`${c.color}18`,color:c.color,border:`1px solid ${c.color}33`,borderRadius:5,padding:"2px 6px",fontSize:10,fontWeight:600,whiteSpace:"nowrap"}}>{c.icon} {c.l}</span>; };

// ─── AUTH ─────────────────────────────────────────────────────
const GIcon=()=><svg width="19" height="19" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>;

function AuthScreen({onAuth, initialMode, onBack}) {
  // initialMode: null (social chooser), "login" or "signup" (straight to
  // the email form). A shared-post visitor lands here from the public
  // preview, so the ?post= link is preserved through sign-in: the
  // redirect URLs below keep window.location.search, and the app opens
  // the linked post once the session exists.
  const [mode,setMode]=useState(initialMode==="login"||initialMode==="signup"||initialMode==="recovery"?"email":"social");
  const [legal,setLegal]=useState(null);
  const [loading,setLoading]=useState(null);
  const [authError,setAuthError]=useState("");
  const [em,setEm]=useState(""); const [pw,setPw]=useState(""); const [nm,setNm]=useState(""); const [md,setMd]=useState(initialMode==="signup"?"signup":initialMode==="recovery"?"recovery":"login"); const [pw2,setPw2]=useState(""); const [authNotice,setAuthNotice]=useState("");
  const [ageConfirmed,setAgeConfirmed]=useState(false);
  const [captchaToken,setCaptchaToken]=useState(""); const captchaRef=useRef(null); const captchaWidgetRef=useRef(null);
  useEffect(()=>{ if(mode!=="email") return; let alive=true; const render=()=>{ if(!alive||!captchaRef.current||!window.turnstile||captchaWidgetRef.current!==null) return; captchaWidgetRef.current=window.turnstile.render(captchaRef.current,{sitekey:import.meta.env.VITE_TURNSTILE_SITE_KEY||"0x4AAAAAAGtXUBztXBToHEGC",theme:"dark",callback:t=>setCaptchaToken(t),"expired-callback":()=>setCaptchaToken(""),"error-callback":()=>setCaptchaToken("")}); }; if(window.turnstile) render(); else { const sc=document.createElement("script"); sc.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; sc.async=true; sc.onload=render; document.head.appendChild(sc); } return()=>{alive=false; if(window.turnstile&&captchaWidgetRef.current!==null){window.turnstile.remove(captchaWidgetRef.current);captchaWidgetRef.current=null;}}; },[mode]);
  const rememberAgeConfirmation=()=>{try{localStorage.setItem("shareme_age_confirmation_pending",JSON.stringify({age_confirmed_at:new Date().toISOString(),terms_version:"2026-12-12"}));}catch{}};
  const ageCheckbox=(
    <label style={{display:"flex",alignItems:"flex-start",gap:10,padding:"12px 13px",border:`1px solid ${ageConfirmed?C.accent:C.border}`,borderRadius:12,background:ageConfirmed?C.aS:C.surface,cursor:"pointer",marginBottom:12,textAlign:"left"}}>
      <input type="checkbox" checked={ageConfirmed} onChange={e=>setAgeConfirmed(e.target.checked)} style={{width:18,height:18,marginTop:1,accentColor:C.accent,flexShrink:0}}/>
      <span style={{color:C.text,fontSize:12,lineHeight:1.55}}>I confirm that I am at least <strong>16 years old</strong> and I agree to the <span onClick={e=>{e.preventDefault();setLegal("terms");}} style={{color:C.accent}}>Terms of Service</span> and <span onClick={e=>{e.preventDefault();setLegal("privacy");}} style={{color:C.accent}}>Privacy Policy</span>.</span>
    </label>
  );
  const doSocial=async p=>{
    if(!ageConfirmed){setAuthError("Please confirm that you are at least 16 years old.");return;}
    rememberAgeConfirmation();
    setAuthError("");
    setLoading(p);
    if(!supabase){
      setAuthError("Supabase is not configured yet.");
      setLoading(null);
      return;
    }
    // Only Google and email sign-in are offered: Apple, Facebook and phone
    // were removed from the sign-in screen (never configured).
    const providerMap={google:"google"};
    const redirectTo=`${window.location.origin}${window.location.pathname}${window.location.search}`;
    const {error}=await supabase.auth.signInWithOAuth({provider:providerMap[p],options:{redirectTo}});
    if(error){setAuthError(error.message);setLoading(null);}
  };
  const doEmail=async()=>{
    if(loading)return;
    setAuthError(""); setAuthNotice("");
    if(md==="reset"){
      if(!em){setAuthError("Enter your email.");return;}
      if(!captchaToken){setAuthError("Please complete the security check.");return;}
      if(!supabase){setAuthError("Supabase is not configured yet.");return;}
      setLoading("email");
      try{
        const {error}=await supabase.auth.resetPasswordForEmail(em,{redirectTo:`${window.location.origin}${window.location.pathname}`,captchaToken});
        if(error){setAuthError(error.message);return;}
        setAuthNotice("If an account exists for that email, a password reset link is on its way. Check your inbox and spam folder.");
      }catch(error){setAuthError(error instanceof Error?error.message:"Unable to send reset email. Please try again.");}
      finally{setLoading(null);setCaptchaToken("");if(window.turnstile&&captchaWidgetRef.current!==null)window.turnstile.reset(captchaWidgetRef.current);}
      return;
    }
    if(md==="recovery"){
      if(!pw||pw.length<10){setAuthError("Use a password of at least 10 characters.");return;}
      if(pw!==pw2){setAuthError("Passwords do not match.");return;}
      if(!supabase){setAuthError("Supabase is not configured yet.");return;}
      setLoading("email");
      try{
        const {error}=await supabase.auth.updateUser({password:pw});
        if(error){setAuthError(error.message);return;}
        setAuthNotice("Password updated. You are signed in.");
        if(onAuth)onAuth(null);
      }catch(error){setAuthError(error instanceof Error?error.message:"Unable to update password. Please try again.");}
      finally{setLoading(null);}
      return;
    }
    if(md==="signup"&&!ageConfirmed){setAuthError("Please confirm that you are at least 16 years old.");return;}
    if(md==="signup") rememberAgeConfirmation();
    if(!em||!pw){setAuthError("Enter your email and password.");return;}
    if(!captchaToken){setAuthError("Please complete the security check.");return;}
    if(!supabase){setAuthError("Supabase is not configured yet.");return;}
    setLoading("email");
    try {
      const result=md==="login"
        ?await supabase.auth.signInWithPassword({email:em,password:pw,options:{captchaToken}})
        :await supabase.auth.signUp({email:em,password:pw,options:{captchaToken,emailRedirectTo:`${window.location.origin}${window.location.pathname}${window.location.search}`,data:{full_name:nm||em.split("@")[0],age_16_confirmed_at:new Date().toISOString(),terms_version:"2026-12-12"}}});
      if(result.error){setAuthError(result.error.message);return;}
      if(md==="signup"){
        if(result.data.session){
          // Sign-up created a session straight away (email confirmation
          // is off for this account/project): this is a new account, so
          // go through the designed first-run path instead of the form
          // silently vanishing into the feed. The auth listener also
          // fires SIGNED_IN, which only sets the user/authed state.
          if(onAuth) onAuth(result.data.user);
        } else {
          // No session yet: the account needs email confirmation. Stay
          // on this form with the message — do not leave the screen.
          setAuthError("Check your email to confirm your account.");
        }
      }
    } catch(error) {
      setAuthError(error instanceof Error ? error.message : "Unable to contact the sign-in service. Please try again.");
    } finally {
      setLoading(null); setCaptchaToken(""); if(window.turnstile&&captchaWidgetRef.current!==null) window.turnstile.reset(captchaWidgetRef.current);
    }
  };
  const socialRow=(id,label,icon,bg,col,bc)=>(
    <button key={id} className="sb" onClick={()=>doSocial(id)} disabled={!!loading||!ageConfirmed}
      style={{width:"100%",display:"flex",alignItems:"center",gap:12,padding:"13px 16px",borderRadius:13,border:`1px solid ${bc}`,background:bg,cursor:"pointer",fontFamily:"DM Sans,sans-serif",fontSize:14,fontWeight:500,color:col,opacity:!ageConfirmed?.45:(loading&&loading!==id?.5:1),marginBottom:8}}>
      <span style={{display:"flex",width:20,justifyContent:"center"}}>{icon}</span>
      <span style={{flex:1}}>{label}</span>
      {loading===id&&<Spin color={col}/>}
    </button>
  );
  if(legal) return <LegalScreen doc={legal} onBack={()=>setLegal(null)}/>;
  return (
    <div style={{minHeight:"100dvh",display:"flex",alignItems:"center",justifyContent:"center",padding:24,background:`radial-gradient(ellipse at 50% -20%,rgba(255,77,109,.18) 0%,${C.bg} 60%)`}}>
      <div style={{width:"100%",maxWidth:380}}>
        {onBack&&<button onClick={onBack} style={{background:"none",border:`1px solid ${C.border}`,borderRadius:9,padding:"7px 12px",cursor:"pointer",color:C.muted,fontSize:12,marginBottom:18,fontFamily:"DM Sans,sans-serif"}}>← Back to post</button>}
        <div style={{textAlign:"center",marginBottom:30}}>
          <div style={{width:72,height:72,borderRadius:22,background:`linear-gradient(135deg,${C.accent},#c1121f)`,boxShadow:`0 10px 32px ${C.aG}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:32,margin:"0 auto 14px",animation:"fl 3s ease-in-out infinite"}}>◎</div>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:32,letterSpacing:-1.5}}>share<span style={{color:C.accent}}>me</span></div>
          <div style={{color:C.muted,fontSize:13,marginTop:6}}>You choose how far each post travels: 1 km, 5 km, 50 km, 500 km or World.</div>
        </div>
        {mode==="social"?(
          <>
            {ageCheckbox}
            {socialRow("google","Continue with Google",<GIcon/>,"#fff","#1f1f1f","#e0e0e0")}
            <div style={{display:"flex",alignItems:"center",gap:10,margin:"12px 0"}}>
              <div style={{flex:1,height:1,background:C.border}}/><span style={{color:C.muted,fontSize:12}}>or</span><div style={{flex:1,height:1,background:C.border}}/>
            </div>
            <button className="sb" onClick={()=>setMode("email")} style={{width:"100%",padding:"12px",display:"flex",alignItems:"center",justifyContent:"center",gap:8,borderRadius:13,border:`1px solid ${C.border}`,background:C.card,cursor:"pointer",color:C.text,fontFamily:"DM Sans,sans-serif",fontSize:13}}>✉️ Email</button>
            {authError&&<div role="status" style={{marginTop:12,color:"#ff9aab",fontSize:12}}>{authError}</div>}
            <div style={{textAlign:"center",color:C.muted,fontSize:11,marginTop:18,lineHeight:1.7}}>ShareMe is for people aged 16 and over. By continuing you agree to our <span onClick={()=>setLegal("terms")} style={{color:C.accent,cursor:"pointer"}}>Terms</span> & <span onClick={()=>setLegal("privacy")} style={{color:C.accent,cursor:"pointer"}}>Privacy Policy</span>. We use your location 📍</div>
          </>
        ):(
          <div style={{animation:"fU .3s ease both"}}>
            <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:18}}>
              <button onClick={()=>setMode("social")} style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:9,width:32,height:32,cursor:"pointer",color:C.muted,fontSize:16,display:"flex",alignItems:"center",justifyContent:"center"}}>←</button>
              <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:17}}>{md==="login"?"Sign In":md==="signup"?"Create Account":md==="reset"?"Reset password":"Set new password"}</div>
            </div>
            <div style={{display:"flex",background:C.surface,borderRadius:10,padding:3,marginBottom:14,border:`1px solid ${C.border}`}}>
              {(md==="reset"||md==="recovery"?[]:["login","signup"]).map(m=><button key={m} onClick={()=>setMd(m)} style={{flex:1,padding:"8px 0",border:"none",cursor:"pointer",borderRadius:8,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:12,background:md===m?C.accent:"transparent",color:md===m?"white":C.muted}}>{m==="login"?"Sign In":"Sign Up"}</button>)}
            </div>
            <div style={{display:"flex",flexDirection:"column",gap:9,marginBottom:12}}>
              {md==="signup"&&<Inp placeholder="Full name" value={nm} onChange={e=>setNm(e.target.value)}/>}
              {md!=="recovery"&&<Inp type="email" placeholder="Email" value={em} onChange={e=>setEm(e.target.value)}/>}
              {md!=="reset"&&<Inp type="password" placeholder={md==="recovery"?"New password (at least 10 characters)":"Password"} value={pw} onChange={e=>setPw(e.target.value)} onKeyDown={e=>e.key==="Enter"&&doEmail()}/>}
              {md==="recovery"&&<Inp type="password" placeholder="Repeat new password" value={pw2} onChange={e=>setPw2(e.target.value)} onKeyDown={e=>e.key==="Enter"&&doEmail()}/>}
            </div>
            {md==="signup"&&ageCheckbox}
            {md!=="recovery"&&<div ref={captchaRef} style={{display:"flex",justifyContent:"center",marginBottom:12,minHeight:65}}/>}
            {md==="login"&&<div style={{textAlign:"right",marginBottom:12}}><button type="button" onClick={()=>{setMd("reset");setAuthError("");setAuthNotice("");}} style={{background:"none",border:"none",color:C.accent,fontSize:12,cursor:"pointer",padding:0}}>Forgot password?</button></div>}
            {(md==="reset"||md==="recovery")&&<div style={{marginBottom:12}}><button type="button" onClick={()=>{setMd("login");setAuthError("");setAuthNotice("");}} style={{background:"none",border:"none",color:C.accent,fontSize:12,cursor:"pointer",padding:0}}>Back to sign in</button></div>}
            {authError&&<div role="status" style={{marginBottom:12,color:"#ff9aab",fontSize:12}}>{authError}</div>}
            {authNotice&&<div role="status" style={{marginBottom:12,color:C.green,fontSize:12,lineHeight:1.5}}>{authNotice}</div>}
            <Btn onClick={doEmail} disabled={!!loading||(md==="signup"&&!ageConfirmed)} style={{width:"100%",padding:12,opacity:(md==="signup"&&!ageConfirmed)?.45:1}}>{loading==="email"?(md==="login"?"Signing in…":md==="signup"?"Creating account…":md==="reset"?"Sending reset link…":"Updating password…"):(md==="login"?"Sign In":md==="signup"?"Create Account":md==="reset"?"Send reset link":"Set new password")}</Btn>
          </div>
        )}
      </div>
    </div>
  );
}


// Server safety errors (0037/0038): plain wording, never confirm who blocked whom.
const TERMS_VERSION="2026-12-12";
function friendlyWriteError(error,fallback="Please try again."){
  const m=String(error?.message||error||"");
  if(m.includes("age_confirmation_required")) return "Please confirm you are at least 16 and agree to the Terms to continue.";
  if(m.includes("blocked")) return "You can't do that with this person.";
  if(m.includes("admin_only")) return "Admins only.";
  return fallback;
}
function ReportButton({targetType,targetId,label="⚑ Report",style}){
  const [open,setOpen]=useState(false);
  if(!targetId||typeof targetId!=="string"||targetId.length<36) return null;
  return <><button type="button" onClick={e=>{e.stopPropagation();setOpen(true);}} style={style||{background:"none",border:`1px solid ${C.border}`,borderRadius:8,padding:"4px 8px",cursor:"pointer",color:C.muted,fontSize:10}}>{label}</button>{open&&<ReportModal targetType={targetType} targetId={targetId} onClose={()=>setOpen(false)}/>}</>;
}
function AgeConfirmationScreen({onConfirmed,onSignOut}){
  const [checked,setChecked]=useState(false); const [busy,setBusy]=useState(false); const [error,setError]=useState("");
  const confirm=async()=>{ if(!checked||busy)return; setBusy(true); setError("");
    const {data,error}=await supabase.rpc("confirm_age_and_terms",{p_terms_version:TERMS_VERSION});
    setBusy(false);
    if(error){ setError(friendlyWriteError(error,"Could not save your confirmation. Please try again.")); return; }
    try{localStorage.removeItem("shareme_age_confirmation_pending");}catch{}
    onConfirmed(data);
  };
  return <div style={{minHeight:"100dvh",background:C.bg,display:"flex",alignItems:"center",justifyContent:"center",padding:24}}><div style={{width:"100%",maxWidth:420,background:C.card,border:`1px solid ${C.border}`,borderRadius:18,padding:24}}>
    <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:22,marginBottom:8}}>Confirm your age</div>
    <p style={{color:C.muted,fontSize:14,lineHeight:1.6}}>ShareMe is for people aged 16 or over. Please confirm to continue using your account.</p>
    <label style={{display:"flex",gap:10,alignItems:"flex-start",fontSize:14,lineHeight:1.5,margin:"18px 0",cursor:"pointer"}}><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)} style={{marginTop:3}}/><span>I confirm I am at least 16 and agree to the Terms and Privacy Policy.</span></label>
    {error&&<div role="status" style={{color:"#ff9aab",fontSize:13,marginBottom:12}}>{error}</div>}
    <Btn onClick={confirm} disabled={!checked||busy} style={{width:"100%",padding:13,opacity:checked&&!busy?1:.45}}>{busy?"Saving…":"Confirm and continue"}</Btn>
    <button onClick={onSignOut} style={{width:"100%",marginTop:10,background:"none",border:"none",color:C.muted,cursor:"pointer",padding:8}}>Sign out</button>
  </div></div>;
}

// ─── REPORT MODAL ─────────────────────────────────────────────
function ReportModal({postId,targetType="post",targetId,onClose}) {
  const [r,setR]=useState("");
  const [done,setDone]=useState(false);
  const [failed,setFailed]=useState(false); const [details,setDetails]=useState("");
  const opts=["Spam or advertising","Inappropriate content","Misleading info","Harassment","Other"];
  const submit=async()=>{
    if(!r||done)return;
    try{
      const {error}=await supabase.rpc("submit_report",{p_target_type:targetType,p_target_id:targetId||postId,p_reason:r,p_details:details.trim()||null});
      if(error){
        // Old database without 0038: legacy post report path only.
        if(targetType!=="post") throw error;
        const {data:{user}}=await supabase.auth.getUser();
        const legacy=await supabase.from("reports").insert({reporter_id:user?.id||null,post_id:postId,reason:r});
        if(legacy.error) throw legacy.error;
      }
      setDone(true);
    }catch(e){ console.error("Report failed:",e); setFailed(true); }
  };
  return (
    <div className="mb" onClick={onClose} style={{position:"fixed",inset:0,zIndex:1200,background:"rgba(0,0,0,.88)",backdropFilter:"blur(8px)",display:"flex",alignItems:"center",justifyContent:"center",padding:24}}>
      <div className="ms" onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:360,background:C.card,borderRadius:18,border:`1px solid ${C.border}`,padding:22}}>
        <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:17,marginBottom:5}}>Report Content</div>
        <div style={{color:C.muted,fontSize:13,marginBottom:16}}>{done?"Thanks, we will review this report.":"Help us keep ShareMe safe."}</div>
        {!done&&<div style={{display:"flex",flexDirection:"column",gap:7,marginBottom:16}}>
          {opts.map(o=><button key={o} onClick={()=>setR(o)} style={{background:r===o?C.aS:C.surface,border:`1px solid ${r===o?C.accent:C.border}`,borderRadius:10,padding:"11px 14px",cursor:"pointer",color:r===o?C.accent:C.text,fontFamily:"DM Sans,sans-serif",fontSize:13,textAlign:"left",transition:"all .15s"}}>{o}</button>)}
        </div>}
        {!done&&<textarea value={details} onChange={e=>setDetails(e.target.value.slice(0,1000))} placeholder="Details (optional)" style={{width:"100%",boxSizing:"border-box",background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,padding:10,color:C.text,fontFamily:"DM Sans,sans-serif",fontSize:13,marginBottom:12,minHeight:64}}/>}{failed&&<div style={{color:C.accent,fontSize:12,marginBottom:10}}>Could not send the report. Please try again.</div>}
        <div style={{display:"flex",gap:9}}>
          <Btn ghost onClick={onClose} style={{flex:1,padding:11}}>{done?"Close":"Cancel"}</Btn>
          {!done&&<Btn onClick={submit} style={{flex:1,padding:11,opacity:r?1:.4}}>Submit</Btn>}
        </div>
      </div>
    </div>
  );
}

// ─── POST DETAIL ──────────────────────────────────────────────
// ─── WHO LIKED A POST ───────────────────────────────────────────
// Tapping the likes count opens this sheet: the total plus the name of
// every person who liked the post, read from post_likes + profiles.
function LikersModal({post,onClose,userId}) {
  const [likers,setLikers]=useState(null); // null = still loading
  useEffect(()=>{
    let cancelled=false;
    (async()=>{
      if(!supabase){ setLikers([]); return; }
      const {data:rows,error}=await supabase.from("post_likes").select("user_id").eq("post_id",post.id);
      if(error||cancelled){ if(error) console.error("likers",error); if(!cancelled) setLikers([]); return; }
      const ids=[...new Set((rows||[]).map(r=>r.user_id))];
      if(ids.length===0){ if(!cancelled) setLikers([]); return; }
      const {data:profs}=await supabase.from("profiles").select("id,username,display_name,avatar_url").in("id",ids);
      const byId={}; (profs||[]).forEach(pr=>byId[pr.id]=pr);
      if(!cancelled) setLikers(ids.map(id=>{
        const pr=byId[id]||{};
        const name=pr.display_name||pr.username||"user";
        return {id,name,uname:pr.username||name,avatar:pr.avatar_url||null};
      }));
    })();
    return ()=>{cancelled=true;};
  },[post.id]);
  const count=post.likes||0;
  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,zIndex:1200,background:"rgba(0,0,0,.85)",backdropFilter:"blur(6px)",display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:480,background:C.card,borderRadius:"22px 22px 0 0",border:`1px solid ${C.border}`,maxHeight:"70vh",overflowY:"auto",padding:"14px 18px 28px"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:15}}>❤️ {count} {count===1?"like":"likes"}</div>
          <button onClick={onClose} style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,width:32,height:32,cursor:"pointer",color:C.muted,fontSize:16}}>×</button>
        </div>
        {likers===null
          ?<div style={{color:C.muted,fontSize:13,padding:"12px 0"}}>Loading…</div>
          :likers.length===0
            ?<div style={{color:C.muted,fontSize:13,padding:"12px 0"}}>No likes yet.</div>
            :likers.map(l=>(
              <div key={l.id} style={{display:"flex",alignItems:"center",gap:10,padding:"9px 0",borderTop:`1px solid ${C.border}`}}>
                <Av av={(l.name||"U").slice(0,2).toUpperCase()} avatar={l.avatar} style={{width:34,height:34,borderRadius:10,background:`linear-gradient(135deg,${C.accent},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,fontWeight:700}}/>
                <div style={{flex:1}}>
                  <div style={{fontSize:13,fontWeight:600}}>{l.name}{l.id===userId&&" (you)"}</div>
                  <div style={{fontSize:11,color:C.muted}}>@{l.uname}</div>
                </div>
              </div>
            ))}
      </div>
    </div>
  );
}

// ─── WHO VIEWED MY POST ─────────────────────────────────────────
// Only the person who posted can see this (12 Dec 2026). Everyone
// else sees the view count only. The database policy enforces it:
// post authors can read post_views for their own posts, nobody else.
function ViewersModal({post,onClose,userId}) {
  const [viewers,setViewers]=useState(null);
  useEffect(()=>{
    let cancelled=false;
    (async()=>{
      if(!supabase){ setViewers([]); return; }
      const {data:rows,error}=await supabase.from("post_views").select("user_id,viewed_at").eq("post_id",post.id).order("viewed_at",{ascending:false});
      if(error||cancelled){ if(error) console.error("viewers",error); if(!cancelled) setViewers([]); return; }
      const ids=[...new Set((rows||[]).map(r=>r.user_id).filter(id=>id!==post.uid))];
      if(ids.length===0){ if(!cancelled) setViewers([]); return; }
      const {data:profs}=await supabase.from("profiles").select("id,username,display_name,avatar_url").in("id",ids);
      const byId={}; (profs||[]).forEach(pr=>byId[pr.id]=pr);
      const whenById={}; (rows||[]).forEach(r=>{ if(!whenById[r.user_id]) whenById[r.user_id]=r.viewed_at; });
      if(!cancelled) setViewers(ids.map(id=>{
        const pr=byId[id]||{};
        const name=pr.display_name||pr.username||"user";
        return {id,name,uname:pr.username||name,avatar:pr.avatar_url||null,when:whenById[id]?timeAgo(whenById[id]):""};
      }));
    })();
    return ()=>{cancelled=true;};
  },[post.id]);
  const count=post.views||0;
  return (
    <div onClick={onClose} style={{position:"fixed",inset:0,zIndex:1300,background:"rgba(0,0,0,.85)",backdropFilter:"blur(6px)",display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:480,background:C.card,borderRadius:"22px 22px 0 0",border:`1px solid ${C.border}`,maxHeight:"70vh",overflowY:"auto",padding:"14px 18px 28px"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:15}}>👁 {count} {count===1?"view":"views"}</div>
          <button onClick={onClose} style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,width:32,height:32,cursor:"pointer",color:C.muted,fontSize:16}}>×</button>
        </div>
        <div style={{color:C.muted,fontSize:11,marginBottom:8}}>Only you can see who viewed your post.</div>
        {viewers===null
          ?<div style={{color:C.muted,fontSize:13,padding:"12px 0"}}>Loading…</div>
          :viewers.length===0
            ?<div style={{color:C.muted,fontSize:13,padding:"12px 0"}}>No viewers yet, apart from you.</div>
            :viewers.map(v=>(
              <div key={v.id} style={{display:"flex",alignItems:"center",gap:10,padding:"9px 0",borderTop:`1px solid ${C.border}`}}>
                <Av av={(v.name||"U").slice(0,2).toUpperCase()} avatar={v.avatar} style={{width:34,height:34,borderRadius:10,background:`linear-gradient(135deg,${C.blue},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,fontWeight:700}}/>
                <div style={{flex:1}}>
                  <div style={{fontSize:13,fontWeight:600}}>{v.name}</div>
                  <div style={{fontSize:11,color:C.muted}}>@{v.uname}{v.when?" · "+v.when:""}</div>
                </div>
              </div>
            ))}
      </div>
    </div>
  );
}

function DetailModal({p,onClose,onLike,onComment,onViewProfile,isMine,onDelete,onDeleteComment,userId,onShowLikers,onLikeComment,onShowViewers}) {
  const [liked,setLiked]=useState(p.likedByMe||false);
  const [txt,setTxt]=useState("");
  const [report,setReport]=useState(false);
  const [confirmDelete,setConfirmDelete]=useState(false);
  const [confirmCommentDelete,setConfirmCommentDelete]=useState(null); // comment id awaiting delete confirm, or null
  const [shared,setShared]=useState(false);
  const sharePost=async()=>{
    const r=await doShare(p);
    if(r){ setShared(r); setTimeout(()=>setShared(false),2000); }
  };
  const cat=gC(p.cat);
  const toggle=()=>{setLiked(l=>!l);onLike(p.id,!liked);};
  const submit=()=>{if(!txt.trim())return;onComment(p.id,txt.trim());setTxt("");};

  // ── Swipe-down-to-dismiss ─────────────────────────────────
  const sheetRef=useRef(null);
  const dragY=useRef(0);
  const startY=useRef(0);
  const [translateY,setTranslateY]=useState(0);

  const onTouchStart=e=>{
    // Only start drag if the sheet is scrolled to top
    if(sheetRef.current?.scrollTop>0) return;
    startY.current=e.touches[0].clientY;
    dragY.current=0;
  };
  const onTouchMove=e=>{
    if(sheetRef.current?.scrollTop>0) return;
    const dy=e.touches[0].clientY-startY.current;
    if(dy<0) return; // don't allow dragging up
    dragY.current=dy;
    setTranslateY(dy);
  };
  const onTouchEnd=()=>{
    if(dragY.current>100) { onClose(); return; }
    setTranslateY(0); // snap back
    dragY.current=0;
  };

  // ── Browser back button ───────────────────────────────────
  useEffect(()=>{
    window.history.pushState({modal:"detail"},"");
    const onPop=()=>onClose();
    window.addEventListener("popstate",onPop);
    return()=>{
      window.removeEventListener("popstate",onPop);
      // Only go back if we pushed a state (avoid double-pop)
      if(window.history.state?.modal==="detail") window.history.back();
    };
  },[]);

  return (
    <div className="mb" onClick={onClose} style={{position:"fixed",inset:0,zIndex:1200,background:"rgba(0,0,0,.85)",backdropFilter:"blur(6px)",display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div
        className="ms"
        ref={sheetRef}
        onClick={e=>e.stopPropagation()}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        style={{width:"100%",maxWidth:480,background:C.card,borderRadius:"22px 22px 0 0",border:`1px solid ${C.border}`,maxHeight:"92vh",overflowY:"auto",
          transform:`translateY(${translateY}px)`,
          transition:translateY===0?"transform .3s cubic-bezier(.34,1.4,.64,1)":"none",
          willChange:"transform"}}>

        {/* ── Pull handle + close button row ──
            Sticky (12 Dec 2026): when a post is open and you scroll,
            Back and X must always stay visible. Before, this row
            scrolled away with the content. */}
        <div style={{position:"sticky",top:0,zIndex:20,background:C.card,display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,padding:"calc(10px + env(safe-area-inset-top, 0px)) 14px 8px",flexShrink:0,borderBottom:`1px solid ${C.border}`,borderRadius:"22px 22px 0 0"}}>
          <button onClick={onClose} aria-label="Back" style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,height:36,padding:"0 12px",display:"flex",alignItems:"center",gap:6,cursor:"pointer",color:C.text,fontSize:13,fontWeight:700,fontFamily:"DM Sans,sans-serif",flexShrink:0}}>← Back</button>
          <div style={{width:36,height:4,borderRadius:2,background:C.border,flexShrink:0}}/>
          <div style={{display:"flex",alignItems:"center",gap:8,flexShrink:0}}>
            <button onClick={e=>{e.stopPropagation();setReport(true);}} style={{background:"none",border:`1px solid ${C.border}`,borderRadius:10,padding:"8px 10px",cursor:"pointer",color:C.muted,fontSize:11,display:"flex",alignItems:"center",gap:4}}>⚑ Report</button>
            <button onClick={onClose} aria-label="Close" style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,width:36,height:36,display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",color:C.text,fontSize:16,fontWeight:700,flexShrink:0}}>✕</button>
          </div>
        </div>

        {/* Header */}
        <div style={{padding:"8px 18px 12px",display:"flex",alignItems:"center",gap:11}}>
          <Av av={p.av} avatar={p.avatar} onClick={()=>onViewProfile&&onViewProfile({user:p.user,av:p.av,avatar:p.avatar,tier:"free",dist:p.dist,status:false,bio:"",verified:false})}
            style={{width:44,height:44,borderRadius:13,flexShrink:0,background:`linear-gradient(135deg,${cat.color||C.accent},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:14,fontWeight:700,fontFamily:"Syne,sans-serif",cursor:"pointer"}}/>
          <div style={{flex:1}}>
            <div style={{display:"flex",alignItems:"center",gap:6}}>
              <span onClick={()=>onViewProfile&&onViewProfile({user:p.user,av:p.av,tier:"free",dist:p.dist,status:false,bio:"",verified:false})}
                style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:15,cursor:"pointer"}}>@{p.user}</span>
              {p.isAd&&<span style={{background:C.gS,color:C.gold,border:`1px solid rgba(245,200,66,.3)`,borderRadius:4,padding:"1px 5px",fontSize:9,fontWeight:700}}>AD</span>}
            </div>
            <div style={{display:"flex",gap:6,alignItems:"center",marginTop:2,flexWrap:"wrap"}}><span style={{color:C.muted,fontSize:11}}>{p.time}</span><CatBadge id={p.cat}/></div>
          </div>
          <span onClick={e=>{e.stopPropagation();if(p.lat!=null)window.dispatchEvent(new CustomEvent("shareme-map",{detail:{lat:p.lat,lng:p.lng,exact:p.locZone==="exact"}}))}} style={{background:"rgba(104,104,160,.15)",color:C.muted,border:`1px solid ${C.muted}44`,borderRadius:6,padding:"2px 6px",fontSize:9,fontWeight:600,whiteSpace:"nowrap",flexShrink:0,cursor:p.lat!=null?"pointer":"default"}}>📍 {p.dist!=null?"Post "+distBand(p.dist).label.toLowerCase():(p.locZone==="none"?"No location":p.locZone==="global"?"Global":"Unknown")}</span>
          <WeatherBadge post={p}/>
        </div>

        {/* Image */}
        {p.img&&<div style={{margin:"0 14px 12px",borderRadius:14,overflow:"hidden"}}><img src={p.img} alt={`Photo shared by ${p.user||"ShareMe user"}`} loading="lazy" decoding="async" style={{width:"100%",display:"block",maxHeight:300,objectFit:"cover"}}/></div>}

        {/* Content */}
        <div style={{padding:"0 18px 12px"}}>
          <p style={{fontSize:15,lineHeight:1.65,marginBottom:8}}>{p.content}</p>
          {p.tags?.map(t=><span key={t} style={{display:"inline-block",background:"rgba(255,255,255,.05)",border:`1px solid ${C.border}`,borderRadius:5,padding:"3px 9px",fontSize:12,color:C.accent,fontWeight:700,marginRight:4,marginBottom:4}}>#{t}</span>)}
          {p.link?<PostLink link={p.link}/>:<ContentLinks text={p.content}/>}
          {/* Stats + expiry */}
          <div style={{display:"flex",gap:16,marginTop:12,padding:"10px 0",borderTop:`1px solid ${C.border}`,flexWrap:"wrap",alignItems:"center"}}>
            {isMine
              ?<span onClick={e=>{e.stopPropagation();onShowViewers&&onShowViewers(p);}} title="See who viewed your post" style={{fontSize:12,color:C.blue,cursor:"pointer",fontWeight:600}}>👁 {p.views} ›</span>
               :null}
            <span onClick={()=>onShowLikers&&onShowLikers(p)} style={{fontSize:12,color:C.muted,cursor:"pointer"}}>❤️ {p.likes}</span>
            <span style={{fontSize:12,color:C.muted}}>💬 {p.comments?.length||0}</span>
            <WeatherBadge post={p}/>
            {(()=>{
              const exp=p.expiresAt?fmtExpiry(p.expiresAt):null;
              if(!exp) return <span style={{fontSize:12,color:C.teal}}>♾️ Permanent</span>;
              if(exp.expired) return <span style={{fontSize:12,color:C.muted}}>⏹ Expired</span>;
              return <span style={{fontSize:12,color:exp.color,fontWeight:600}}>⏱ {exp.label}</span>;
            })()}
          </div>
          {/* Bump action */}
          {p.isAd&&p.expiresAt&&(()=>{
            const exp=fmtExpiry(p.expiresAt);
            if(!exp||exp.expired) return null;
            const hoursLeft=(p.expiresAt-Date.now())/3600000;
            if(hoursLeft>48) return null;
            return(
              <div style={{background:"rgba(245,200,66,.08)",border:"1px solid rgba(245,200,66,.25)",borderRadius:10,padding:"10px 13px",display:"flex",alignItems:"center",gap:10,marginTop:8}}>
                <span style={{fontSize:16}}>🔄</span>
                <div style={{flex:1}}>
                  <div style={{fontSize:12,fontWeight:600,color:C.gold}}>Expiring soon</div>
                  <div style={{fontSize:11,color:C.muted,marginTop:2}}>Bump to push back to the top and reset duration.</div>
                </div>
                <button style={{background:C.gold,border:"none",borderRadius:8,padding:"7px 12px",cursor:"pointer",color:"#08080e",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:12,flexShrink:0}}>Bump ↑</button>
              </div>
            );
          })()}
        </div>

        {/* Delete — only on your own posts */}
        {isMine&&<div style={{padding:"0 18px 14px"}}>
          {!confirmDelete
            ?<button onClick={()=>setConfirmDelete(true)} style={{width:"100%",background:"none",border:"1px solid rgba(255,77,109,.4)",borderRadius:10,padding:"10px 0",cursor:"pointer",color:"#ff8fa0",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}>🗑 Delete this post</button>
            :<div style={{display:"flex",gap:9}}>
              <button onClick={()=>onDelete&&onDelete(p)} style={{flex:1,background:"#ff4d6d",border:"none",borderRadius:10,padding:"10px 0",cursor:"pointer",color:"#fff",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}>Yes, delete it</button>
              <button onClick={()=>setConfirmDelete(false)} style={{flex:1,background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 0",cursor:"pointer",color:C.muted,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}>Keep it</button>
            </div>}
        </div>}

        {/* Actions */}
        <div style={{padding:"10px 18px 14px",borderTop:`1px solid ${C.border}`,display:"flex",gap:9}}>
          <button onClick={toggle} style={{flex:1,background:liked?C.aS:C.surface,border:`1px solid ${liked?C.accent:C.border}`,borderRadius:10,padding:"10px 0",cursor:"pointer",color:liked?C.accent:C.muted,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13,transition:"all .2s",display:"flex",alignItems:"center",justifyContent:"center",gap:7}}>{liked?"❤️":"🤍"} <span onClick={e=>{e.stopPropagation();onShowLikers&&onShowLikers(p);}} style={{fontWeight:700}}>{p.likes}</span></button>
          <button onClick={sharePost} style={{flex:1,background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 0",cursor:"pointer",color:C.muted,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13,display:"flex",alignItems:"center",justifyContent:"center",gap:7}}>{shared==="copied"?"✓ Link copied":shared==="shared"?"✓ Shared":"↗ Share"}</button>
        </div>

        {/* Comments */}
        <div style={{padding:"0 18px 36px",borderTop:`1px solid ${C.border}`}}>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13,margin:"12px 0 10px"}}>💬 {p.comments?.length||0} Comments</div>
          {p.comments?.map(c=>(
            <div key={c.id} style={{display:"flex",gap:9,marginBottom:12,padding:"8px 10px",background:"rgba(255,255,255,.02)",borderRadius:9}}>
              <Av av={c.av} avatar={c.avatar} onClick={()=>onViewProfile&&onViewProfile({user:c.user,av:c.av,avatar:c.avatar,tier:"free",dist:0,status:false,bio:"",verified:false})}
                style={{width:30,height:30,borderRadius:9,flexShrink:0,background:`linear-gradient(135deg,${C.purple},${C.blue})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:10,fontWeight:700,cursor:"pointer"}}/>
              <div style={{flex:1}}>
                <div style={{fontSize:12,fontWeight:600,marginBottom:2}}>
                  <span onClick={()=>onViewProfile&&onViewProfile({user:c.user,av:c.av,tier:"free",dist:0,status:false,bio:"",verified:false})} style={{cursor:"pointer"}}>@{c.user}</span>
                  {" "}<span style={{color:C.muted,fontWeight:400}}>{c.time}</span>
                </div>
                <p style={{fontSize:13,lineHeight:1.5}}>{c.text}</p>
                <button onClick={e=>{e.stopPropagation();onLikeComment&&onLikeComment(p.id,c.id,!c.likedByMe);}} aria-label={c.likedByMe?"Unlike comment":"Like comment"} style={{background:"none",border:"none",cursor:"pointer",color:c.likedByMe?C.accent:C.muted,fontSize:12,padding:"4px 0 0",fontFamily:"DM Sans,sans-serif",display:"flex",alignItems:"center",gap:4}}>{c.likedByMe?"❤️":"🤍"} <span style={{fontWeight:600}}>{c.likes||0}</span></button>
                {/* Delete — only on your own comments, two taps like post delete */}
                {c.uid&&userId&&c.uid===userId&&(
                  confirmCommentDelete===c.id
                    ?<div style={{display:"flex",gap:7,marginTop:6}}>
                      <button onClick={()=>{setConfirmCommentDelete(null);onDeleteComment&&onDeleteComment(p.id,c.id);}} style={{background:"#ff4d6d",border:"none",borderRadius:7,padding:"5px 10px",cursor:"pointer",color:"#fff",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:11}}>Yes, delete it</button>
                      <button onClick={()=>setConfirmCommentDelete(null)} style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:7,padding:"5px 10px",cursor:"pointer",color:C.muted,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:11}}>Keep it</button>
                    </div>
                    :<button onClick={()=>setConfirmCommentDelete(c.id)} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:11,padding:"4px 0 0",fontFamily:"DM Sans,sans-serif"}}>🗑 Delete</button>
                )}
              </div>
            </div>
          ))}
          <div style={{display:"flex",gap:8,marginTop:6}}>
            <Inp placeholder="Add a comment…" value={txt} onChange={e=>setTxt(e.target.value)} onKeyDown={e=>e.key==="Enter"&&submit()} style={{fontSize:13}}/>
            <button onClick={submit} style={{background:C.accent,border:"none",borderRadius:9,padding:"0 14px",color:"white",cursor:"pointer",fontSize:14,fontWeight:700,flexShrink:0,boxShadow:`0 2px 8px ${C.aG}`}}>↑</button>
          </div>
        </div>
      </div>
      {report&&<ReportModal postId={p.id} onClose={()=>setReport(false)}/>}
    </div>
  );
}

// ─── AVATAR ───────────────────────────────────────────────────
// Shows the user's profile photo when they have one, otherwise their
// initials on the gradient. `style` carries the size, radius and
// gradient (the same box the initials div used); the photo fills it.
function Av({av, avatar, style, onClick}) {
  const keyProps=onClick?{role:"button",tabIndex:0,"aria-label":"Open profile",onKeyDown:e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();onClick(e);}}}:{};
  if (avatar) return <img src={avatar} alt="Profile photo" loading="lazy" decoding="async" onClick={onClick} {...keyProps} style={{...style, objectFit:"cover", display:"block"}}/>;
  return <div onClick={onClick} {...keyProps} style={style}>{av}</div>;
}

// ─── LINK HELPERS: YouTube embeds + safe external links ───────
// A post link is either a YouTube video (plays inside ShareMe) or an
// ordinary web link (opens out, after a warning). Raw user HTML is never
// rendered anywhere, and only the YouTube hosts below are ever embedded.
const YT_HOSTS=new Set(["youtube.com","www.youtube.com","m.youtube.com","youtu.be","www.youtu.be"]);
const YT_ID_RE=/^[A-Za-z0-9_-]{11}$/;
function youTubeId(raw){
  try{
    const u=new URL(String(raw||"").trim());
    const host=u.hostname.toLowerCase();
    if(!YT_HOSTS.has(host)) return null;
    let id=null;
    if(host==="youtu.be"||host==="www.youtu.be") id=u.pathname.split("/").filter(Boolean)[0]||null;
    else if(u.pathname==="/watch") id=u.searchParams.get("v");
    else { const seg=u.pathname.split("/").filter(Boolean); if(["shorts","embed","live"].includes(seg[0])) id=seg[1]||null; }
    return id&&YT_ID_RE.test(id)?id:null;
  }catch(e){ return null; }
}
// Only http(s) URLs with a real host are ever openable. Everything else
// (javascript:, data:, file:, vbscript:, bare text) is rejected at submit
// and never rendered as a tappable link.
function safeHttpUrl(raw){
  try{
    const u=new URL(String(raw||"").trim());
    if((u.protocol!=="http:"&&u.protocol!=="https:")||!u.hostname) return null;
    return u;
  }catch(e){ return null; }
}
const SHORT_HOSTS=new Set(["bit.ly","t.co","tinyurl.com","goo.gl","cutt.ly","is.gd","rb.gy","shorturl.at","ow.ly","buff.ly","shorte.st","adf.ly","bitly.is"]);
function isShortLink(raw){
  const u=safeHttpUrl(raw);
  return u?SHORT_HOSTS.has(u.hostname.replace(/^www\./,"").toLowerCase()):false;
}

// Google Maps links (12 Dec 2026): a Maps link becomes a map preview
// with a pin on the exact place and the store name, like YouTube links
// become a player. A full place link already contains the name and
// coordinates, so the app reads them itself. A short share link
// (maps.app.goo.gl) hides the place behind a redirect the browser
// cannot follow, so the app asks the moderate-post function to resolve
// it once (resolve_url) and then parses the final Maps URL the same way.
const MAPS_HOSTS=new Set(["google.com","www.google.com","maps.google.com","google.gr","www.google.gr","maps.google.gr"]);
const MAPS_SHORT_HOSTS=new Set(["maps.app.goo.gl","goo.gl","g.co"]);
function googleMapsPlace(raw){
  const u=safeHttpUrl(raw);
  if(!u) return null;
  const host=u.hostname.toLowerCase();
  if(MAPS_SHORT_HOSTS.has(host)) return {short:true,name:null,lat:null,lng:null,query:null};
  if(!MAPS_HOSTS.has(host)) return null;
  if(host!=="maps.google.com"&&host!=="maps.google.gr"&&!u.pathname.startsWith("/maps")) return null;
  const seg=u.pathname.split("/").filter(Boolean).map(s=>{try{return decodeURIComponent(s.replace(/\+/g," "));}catch(e){return s;}});
  let name=null,lat=null,lng=null,query=null;
  // Exact place coordinates hide in the data segment as !3d<lat>!4d<lng>,
  // which is more precise than the @ viewport centre.
  const dataMatch=String(raw).match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if(dataMatch){ lat=parseFloat(dataMatch[1]); lng=parseFloat(dataMatch[2]); }
  const atMatch=u.pathname.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if(atMatch&&lat===null){ lat=parseFloat(atMatch[1]); lng=parseFloat(atMatch[2]); }
  const placeIdx=seg.indexOf("place");
  if(placeIdx>=0&&seg[placeIdx+1]&&!seg[placeIdx+1].startsWith("@")) name=seg[placeIdx+1];
  const searchIdx=seg.indexOf("search");
  if(!name&&searchIdx>=0&&seg[searchIdx+1]&&!seg[searchIdx+1].startsWith("@")) name=seg[searchIdx+1];
  const q=u.searchParams.get("q")||u.searchParams.get("query")||u.searchParams.get("destination");
  if(q){
    const qm=q.match(/^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/);
    if(qm){ if(lat===null){ lat=parseFloat(qm[1]); lng=parseFloat(qm[2]); } }
    else if(!name) name=q;
  }
  const ll=u.searchParams.get("ll");
  if(ll&&lat===null){ const lm=ll.match(/(-?\d+\.\d+),(-?\d+\.\d+)/); if(lm){ lat=parseFloat(lm[1]); lng=parseFloat(lm[2]); } }
  if(lat!==null&&(lat<-90||lat>90||lng<-180||lng>180)){ lat=null; lng=null; }
  if(lat!==null) query=lat+","+lng;
  else if(name) query=name;
  if(!query&&!name) return null;
  return {short:false,name,lat,lng,query};
}

// Spotify links (12 Dec 2026): a Spotify track, album, playlist,
// episode or show becomes an embedded player, like YouTube. A short
// spotify.link share link hides the item behind a redirect, so it is
// resolved server-side the same way as a Maps short link.
const SPOTIFY_TYPES=new Set(["track","album","playlist","episode","show","artist"]);
const SPOTIFY_SHORT_HOSTS=new Set(["spotify.link","spoti.fi"]);
function spotifyEmbed(raw){
  const u=safeHttpUrl(raw);
  if(!u) return null;
  const host=u.hostname.toLowerCase();
  if(SPOTIFY_SHORT_HOSTS.has(host)) return {short:true,type:null,id:null};
  if(host!=="open.spotify.com"&&host!=="play.spotify.com") return null;
  const seg=u.pathname.split("/").filter(Boolean);
  const start=seg[0]&&seg[0].startsWith("intl-")?1:0;
  const type=seg[start], id=seg[start+1];
  if(!SPOTIFY_TYPES.has(type)||!id||!/^[A-Za-z0-9]{10,30}$/.test(id)) return null;
  return {short:false,type,id};
}

// SoundCloud links (12 Dec 2026): track and set links become an
// embedded player, short on.soundcloud.com links resolve server-side.
function soundcloudEmbed(raw){
  const u=safeHttpUrl(raw);
  if(!u) return null;
  const host=u.hostname.toLowerCase();
  if(host==="on.soundcloud.com") return {short:true,url:null};
  if(host!=="soundcloud.com"&&host!=="m.soundcloud.com") return null;
  const seg=u.pathname.split("/").filter(Boolean);
  if(seg.length<2||["discover","stream","search","upload","you","settings"].includes(seg[0])) return null;
  return {short:false,url:"https://soundcloud.com"+u.pathname};
}
// Instagram links (12 Dec 2026): public posts, reels and TV videos
// play inside ShareMe with Instagram's embed. Private posts cannot
// embed; Instagram shows its own unavailable/login message and the
// header still opens the original link.
function instagramEmbed(raw){
  const u=safeHttpUrl(raw);
  if(!u) return null;
  const host=u.hostname.toLowerCase();
  if(host!=="instagram.com"&&host!=="www.instagram.com"&&host!=="m.instagram.com") return null;
  const seg=u.pathname.split("/").filter(Boolean);
  let type=null,id=null;
  if(["p","reel","reels","tv"].includes(seg[0])){type=seg[0];id=seg[1];}
  else if(seg.length>=3&&["p","reel","reels","tv"].includes(seg[1])){type=seg[1];id=seg[2];}
  if(!type||!id||!/^[A-Za-z0-9_-]{5,30}$/.test(id)) return null;
  const embedType=type==="reels"?"reel":type;
  return {type:embedType,id,url:`https://www.instagram.com/${embedType}/${id}/embed/`};
}
// Netflix links (12 Dec 2026): Netflix does not allow playback in
// other apps, so a Netflix link becomes a poster card with title and
// description. Tapping it opens Netflix, which opens the Netflix app
// on phones that have it. The card renders immediately, even before
// the preview image arrives, so it never looks blank.
function netflixLink(raw){
  const u=safeHttpUrl(raw);
  if(!u) return null;
  const host=u.hostname.toLowerCase();
  if(host!=="netflix.com"&&host!=="www.netflix.com") return null;
  const seg=u.pathname.split("/").filter(Boolean);
  const idx=seg.findIndex(x=>x==="title"||x==="watch");
  return {id:idx>=0?seg[idx+1]||null:null};
}
// Dropbox / direct audio links (12 Dec 2026): a shared music file
// plays inside ShareMe. Dropbox share links stream with raw=1.
const AUDIO_EXT=/\.(mp3|wav|m4a|ogg|oga|flac|aac)$/i;
function audioLink(raw){
  const u=safeHttpUrl(raw);
  if(!u) return null;
  const host=u.hostname.toLowerCase();
  const isDropbox=host==="dropbox.com"||host==="www.dropbox.com"||host==="dl.dropboxusercontent.com";
  if(!AUDIO_EXT.test(u.pathname)) return null;
  let stream=u.href;
  if(host==="dropbox.com"||host==="www.dropbox.com"){
    const v=new URL(u.href);
    v.searchParams.delete("dl");
    v.searchParams.set("raw","1");
    stream=v.href;
  }
  const name=decodeURIComponent(u.pathname.split("/").filter(Boolean).pop()||"Audio file");
  return {stream,name,isDropbox};
}

// Generic link preview cache, so scrolling the feed does not refetch
// the same preview again and again.
const linkPreviewCache=new Map();

// Cookies and storage (14 Dec 2026): ShareMe itself uses essential
// local storage only (sign-in session, last known location on device,
// temporary age-confirmation pending item, and this choice). No
// advertising, analytics or partner-credit cookies. Third-party
// embedded players/maps can set their own cookies, so they do not
// load until the user allows embeds or taps that one embed to load.
const EMBED_CHOICE_KEY="shareme_embed_choice";
function getEmbedChoice(){ try{ const v=localStorage.getItem(EMBED_CHOICE_KEY); return v==="allow"||v==="essential"?v:null; }catch(e){ return null; } }
function setEmbedChoice(v){ try{ localStorage.setItem(EMBED_CHOICE_KEY,v); }catch(e){} try{ window.dispatchEvent(new CustomEvent("shareme-embed-choice",{detail:v})); }catch(e){} }
function useEmbedChoice(){
  const [choice,setChoice]=useState(getEmbedChoice);
  useEffect(()=>{ const on=e=>setChoice(e.detail); window.addEventListener("shareme-embed-choice",on); return()=>window.removeEventListener("shareme-embed-choice",on); },[]);
  return choice;
}
function EmbedPlaceholder({name,height=170,onLoad}){
  return (
    <button onClick={e=>{e.stopPropagation();onLoad();}} style={{display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:6,width:"100%",height,padding:16,background:C.surface,border:"none",cursor:"pointer",color:C.text,fontFamily:"DM Sans,sans-serif",textAlign:"center"}}>
      <span style={{fontSize:22}}>▶️</span>
      <span style={{fontSize:13,fontWeight:700}}>Tap to load {name}</span>
      <span style={{fontSize:11,color:C.muted,lineHeight:1.5,maxWidth:320}}>This lets {name} load here and use its own cookies or storage under its own policy.</span>
    </button>
  );
}
function CookieNotice(){
  const choice=useEmbedChoice();
  if(choice) return null;
  const btn={flex:1,padding:"11px 10px",borderRadius:10,cursor:"pointer",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:12};
  return (
    <div role="dialog" aria-label="Cookies and storage choices" style={{position:"fixed",left:"50%",transform:"translateX(-50%)",bottom:12,width:"calc(100% - 24px)",maxWidth:456,zIndex:1500,background:C.card,border:`1px solid ${C.border}`,borderRadius:16,padding:16,boxShadow:"0 18px 50px rgba(0,0,0,.55)",color:C.text,fontFamily:"DM Sans,sans-serif"}}>
      <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:15,marginBottom:6}}>Cookies and storage</div>
      <div style={{fontSize:12,color:C.muted,lineHeight:1.6,marginBottom:12}}>
        ShareMe uses essential storage only to keep you signed in, remember your last known location on this device, and keep you safe. No advertising, analytics or partner cookies.
        Embedded players and maps from YouTube, Instagram, Spotify, SoundCloud and Google Maps can set their own cookies, so they stay unloaded unless you allow them. <a href="privacy.html" target="_blank" rel="noreferrer" style={{color:C.accent}}>Privacy Policy</a>
      </div>
      <div style={{display:"flex",gap:9}}>
        <button onClick={()=>setEmbedChoice("essential")} style={{...btn,background:C.surface,border:`1px solid ${C.border}`,color:C.text}}>Essential only</button>
        <button onClick={()=>setEmbedChoice("allow")} style={{...btn,background:C.accent,border:`1px solid ${C.accent}`,color:"white"}}>Allow embeds</button>
      </div>
    </div>
  );
}
// Renders a post link, thumb rule (12 Dec 2026): whoever shares a
// link, there is a preview. YouTube and Spotify become embedded
// players, Google Maps becomes a map preview, and every other link
// gets a preview card with its image, title and description fetched
// server-side, falling back to a hostname row if the site gives no
// preview. Tapping a generic link still asks first, so a misleading
// link never opens by accident. Owns its own confirmation state, so
// the feed cards, the detail view and the public preview all share
// the same behaviour.
function openExternal(url){
  const w=window.open(url,"_blank");
  if(!w)return;
  try{w.opener=null;}catch(e){}
  const closeIfBlank=()=>{try{if(!w.closed&&(!w.location.href||w.location.href==="about:blank"))w.close();}catch(e){}};
  [1500,3500,7000].forEach(ms=>setTimeout(closeIfBlank,ms));
  const onReturn=()=>{if(document.visibilityState==="visible")setTimeout(closeIfBlank,400);};
  document.addEventListener("visibilitychange",onReturn);
  window.addEventListener("focus",onReturn);
  setTimeout(()=>{document.removeEventListener("visibilitychange",onReturn);window.removeEventListener("focus",onReturn);},120000);
}
function PostLink({link}){
  const embedChoice=useEmbedChoice();
  const [embedLoaded,setEmbedLoaded]=useState(false);
  const canEmbed=embedChoice==="allow"||embedLoaded;
  const [confirm,setConfirm]=useState(false);
  const [resolvedUrl,setResolvedUrl]=useState(null);
  const [preview,setPreview]=useState(()=>linkPreviewCache.get(link)||null);
  const maps=googleMapsPlace(link);
  const spotify=spotifyEmbed(link);
  const soundcloud=soundcloudEmbed(link);
  const audio=audioLink(link);
  const instagram=instagramEmbed(link);
  const netflix=netflixLink(link);
  const ytId=youTubeId(link);
  const needsResolve=!!(maps?.short||spotify?.short||soundcloud?.short);
  const isGeneric=!!(link&&!maps&&!spotify&&!soundcloud&&!audio&&!instagram&&!ytId&&safeHttpUrl(link)); // Netflix included: preview supplies poster/title
  useEffect(()=>{
    if(!needsResolve||!supabase) return;
    let cancelled=false;
    supabase.functions.invoke("moderate-post",{body:{resolve_url:link}})
      .then(({data})=>{ if(!cancelled&&data?.final_url) setResolvedUrl(data.final_url); })
      .catch(e=>console.error("resolve short link",e));
    return ()=>{cancelled=true;};
  },[link]);
  useEffect(()=>{
    if(!isGeneric||!supabase||linkPreviewCache.get(link)) return;
    let cancelled=false;
    supabase.functions.invoke("moderate-post",{body:{preview_url:link}})
      .then(({data})=>{
        const p=data?.preview||null;
        if(p) linkPreviewCache.set(link,p);
        if(!cancelled&&p) setPreview(p);
      })
      .catch(e=>console.error("link preview",e));
    return ()=>{cancelled=true;};
  },[link]);
  if(!link) return null;
  const place=maps?.short?(resolvedUrl?googleMapsPlace(resolvedUrl):null):maps;
  const spot=spotify?.short?(resolvedUrl?spotifyEmbed(resolvedUrl):null):spotify;
  const sc=soundcloud?.short?(resolvedUrl?soundcloudEmbed(resolvedUrl):null):soundcloud;
  if(soundcloud&&(sc?.url||soundcloud.short)){
    return (
      <div style={{marginTop:7,borderRadius:11,overflow:"hidden",border:`1px solid ${C.border}`,background:"#1a1a1a"}}>
        <button onClick={e=>{e.stopPropagation();openExternal(link);}} style={{display:"flex",alignItems:"center",gap:8,width:"100%",padding:"8px 10px",background:"none",border:"none",cursor:"pointer",color:C.text,fontSize:13,fontFamily:"DM Sans,sans-serif",textAlign:"left"}}>
          <span style={{flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",fontWeight:600}}>☁️ SoundCloud</span>
          <span style={{color:"#ff5500",fontSize:11,fontWeight:700,flexShrink:0}}>Open in SoundCloud ↗</span>
        </button>
        {sc?.url
          ? (canEmbed
            ? <iframe src={"https://w.soundcloud.com/player/?url="+encodeURIComponent(sc.url)+"&color=%23ff5500&auto_play=false&hide_related=true&show_comments=false&show_user=true&show_reposts=false&show_teaser=false&visual=false"} title="SoundCloud player" loading="lazy" allow="autoplay" style={{display:"block",width:"100%",height:166,border:"none"}}/>
            : <EmbedPlaceholder name="SoundCloud" height={166} onLoad={()=>setEmbedLoaded(true)}/>)
          : <div style={{padding:"14px 10px",fontSize:12,color:C.muted}}>Loading SoundCloud player…</div>}
      </div>
    );
  }
  if(netflix){
    const cleanTitle=(preview?.title||"Netflix").replace(/^(Watch|\u0394\u03b5\u03af\u03c4\u03b5\s+\u03c4\u03bf)\s+/i,"").replace(/\s*\|\s*Netflix.*$/i,"").replace(/^[^\p{L}\p{N}]+/u,"").replace(/[^\p{L}\p{N}]+$/u,"").trim()||"Netflix";
    return (
      <button onClick={e=>{e.stopPropagation();openExternal(link);}} style={{display:"block",width:"100%",marginTop:7,padding:0,background:"#141414",border:`1px solid ${C.border}`,borderRadius:11,overflow:"hidden",cursor:"pointer",color:C.text,fontFamily:"DM Sans,sans-serif",textAlign:"left"}}>
        {(preview?.image_data||preview?.image)
          ? <img src={preview.image_data||preview.image} alt={cleanTitle} loading="lazy" referrerPolicy="no-referrer" style={{display:"block",width:"100%",maxHeight:220,objectFit:"cover"}} onError={e=>{e.currentTarget.style.display="none";}}/>
          : <span style={{display:"flex",alignItems:"center",justifyContent:"center",height:150,background:"linear-gradient(135deg,#1a0505,#141414)",color:"#e50914",fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:64}}>N</span>}
        <span style={{display:"block",padding:"10px 12px 12px"}}>
          <span style={{display:"flex",alignItems:"center",gap:8}}>
            <span style={{color:"#e50914",fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:18,lineHeight:1}}>N</span>
            <span style={{flex:1,fontSize:14,fontWeight:700,lineHeight:1.35}}>{cleanTitle}</span>
            <span style={{color:"#ff6b74",fontSize:11,fontWeight:700,flexShrink:0}}>Watch on Netflix ↗</span>
          </span>
          {preview?.description&&<span style={{display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical",overflow:"hidden",fontSize:12,color:C.muted,lineHeight:1.5,marginTop:5}}>{preview.description}</span>}
          {!preview&&<span style={{display:"block",fontSize:12,color:C.muted,marginTop:5}}>Loading Netflix poster…</span>}
        </span>
      </button>
    );
  }
  if(instagram){
    const isReel=instagram.type==="reel";
    return (
      <div style={{marginTop:7,borderRadius:11,overflow:"hidden",border:`1px solid ${C.border}`,background:"#000"}}>
        <button onClick={e=>{e.stopPropagation();openExternal(link);}} style={{display:"flex",alignItems:"center",gap:8,width:"100%",padding:"8px 10px",background:"#111",border:"none",cursor:"pointer",color:C.text,fontSize:13,fontFamily:"DM Sans,sans-serif",textAlign:"left"}}>
          <span style={{flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",fontWeight:600}}>📸 Instagram {isReel?"reel":instagram.type==="tv"?"video":"post"}</span>
          <span style={{color:"#ff7ab6",fontSize:11,fontWeight:700,flexShrink:0}}>Open in Instagram ↗</span>
        </button>
        {canEmbed
          ? <iframe src={instagram.url} title="Instagram video" loading="lazy" allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share" allowFullScreen scrolling="no" style={{display:"block",width:"100%",height:isReel?560:520,maxHeight:"78dvh",border:"none",background:"#fff"}}/>
          : <EmbedPlaceholder name="Instagram" height={220} onLoad={()=>setEmbedLoaded(true)}/>}
        <div style={{padding:"7px 10px",fontSize:11,color:C.muted,background:"#111"}}>Public Instagram videos play here. Private posts need Instagram.</div>
      </div>
    );
  }
  if(audio){
    return (
      <div onClick={e=>e.stopPropagation()} style={{marginTop:7,borderRadius:11,border:`1px solid ${C.border}`,background:C.surface,padding:"10px 12px"}}>
        <div style={{display:"flex",alignItems:"center",gap:8,fontSize:13,fontWeight:600,marginBottom:8}}>
          <span style={{flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>🎵 {audio.name}</span>
          <span style={{color:C.muted,fontSize:11,flexShrink:0}}>{audio.isDropbox?"Dropbox":"Audio"}</span>
        </div>
        <audio controls preload="metadata" src={audio.stream} style={{display:"block",width:"100%"}}/>
      </div>
    );
  }
  if(spotify&&(spot?.id||spotify.short)){
    return (
      <div style={{marginTop:7,borderRadius:11,overflow:"hidden",border:`1px solid ${C.border}`,background:"#121212"}}>
        <button onClick={e=>{e.stopPropagation();openExternal(link);}} style={{display:"flex",alignItems:"center",gap:8,width:"100%",padding:"8px 10px",background:"none",border:"none",cursor:"pointer",color:C.text,fontSize:13,fontFamily:"DM Sans,sans-serif",textAlign:"left"}}>
          <span style={{flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",fontWeight:600}}>🎵 Spotify{spot?.type?" "+spot.type:""}</span>
          <span style={{color:"#1ed760",fontSize:11,fontWeight:700,flexShrink:0}}>Open in Spotify ↗</span>
        </button>
        {spot?.id
          ? (canEmbed
            ? <iframe src={"https://open.spotify.com/embed/"+spot.type+"/"+spot.id} title="Spotify player" loading="lazy" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" style={{display:"block",width:"100%",height:spot.type==="track"||spot.type==="episode"?152:352,border:"none"}}/>
            : <EmbedPlaceholder name="Spotify" height={spot.type==="track"||spot.type==="episode"?152:220} onLoad={()=>setEmbedLoaded(true)}/>)
          : <div style={{padding:"14px 10px",fontSize:12,color:C.muted}}>Loading Spotify player…</div>}
      </div>
    );
  }
  if(maps&&(place?.query||maps.short)){
    const label=place?.name||"Google Maps place";
    return (
      <div style={{marginTop:7,borderRadius:11,overflow:"hidden",border:`1px solid ${C.border}`,background:C.surface}}>
        <button onClick={e=>{e.stopPropagation();openExternal(link);}} style={{display:"flex",alignItems:"center",gap:8,width:"100%",padding:"8px 10px",background:"none",border:"none",cursor:"pointer",color:C.text,fontSize:13,fontFamily:"DM Sans,sans-serif",textAlign:"left"}}>
          <span style={{flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",fontWeight:600}}>📍 {label}</span>
          <span style={{color:C.accent,fontSize:11,fontWeight:700,flexShrink:0}}>Open in Maps ↗</span>
        </button>
        {place?.query
          ? (canEmbed
            ? <iframe src={"https://maps.google.com/maps?q="+encodeURIComponent(place.query)+"&z=16&output=embed"} title={"Map: "+label} loading="lazy" style={{display:"block",width:"100%",height:190,border:"none"}}/>
            : <EmbedPlaceholder name="Google Maps" height={190} onLoad={()=>setEmbedLoaded(true)}/>)
          : <div style={{padding:"14px 10px",fontSize:12,color:C.muted}}>Loading map…</div>}
      </div>
    );
  }
  if(ytId) return (
    <div style={{marginTop:7,borderRadius:11,overflow:"hidden",border:`1px solid ${C.border}`,background:"#000"}}>
      {canEmbed
        ? <div style={{position:"relative",paddingTop:"56.25%"}}>
            <iframe src={"https://www.youtube-nocookie.com/embed/"+ytId} title="YouTube video" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowFullScreen style={{position:"absolute",inset:0,width:"100%",height:"100%",border:"none"}}/>
          </div>
        : <EmbedPlaceholder name="YouTube" height={210} onLoad={()=>setEmbedLoaded(true)}/>}
    </div>
  );
  const url=safeHttpUrl(link);
  if(!url) return null; // unsafe or malformed links are never tappable
  const host=url.hostname;
  const slugParts=url.pathname.split("/").map(x=>{try{return decodeURIComponent(x);}catch(e){return x;}}).filter(Boolean);
  const genericSeg=new Set(["gr-el","en","tickets","ticket","music","events","event","products","product","index","home"]);
  const slug=[...slugParts].reverse().find(x=>!genericSeg.has(x.toLowerCase())&&/[a-zA-Z]/.test(x))||"";
  const fallbackTitle=slug.replace(/[-_]+/g," ").replace(/\s+/g," ").trim().replace(/\b\w/g,c=>c.toUpperCase())||host;
  const short=isShortLink(link);
  return (<>
    {preview&&(preview.title||preview.image||preview.image_data||preview.description)
      ? <button onClick={e=>{e.stopPropagation();setConfirm(true);}} style={{display:"block",width:"100%",marginTop:7,padding:0,background:C.surface,border:`1px solid ${C.border}`,borderRadius:11,overflow:"hidden",cursor:"pointer",color:C.text,fontFamily:"DM Sans,sans-serif",textAlign:"left"}}>
          {(preview.image_data||preview.image)&&<img src={preview.image_data||preview.image} alt="Link preview image" loading="lazy" decoding="async" referrerPolicy="no-referrer" style={{display:"block",width:"100%",maxHeight:180,objectFit:"cover"}} onError={e=>{e.currentTarget.style.display="none";}}/>}
          <span style={{display:"block",padding:"9px 11px"}}>
            {preview.title&&<span style={{display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical",overflow:"hidden",fontSize:13,fontWeight:700,lineHeight:1.4}}>{preview.title}</span>}
            {preview.description&&<span style={{display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical",overflow:"hidden",fontSize:12,color:C.muted,lineHeight:1.5,marginTop:3}}>{preview.description}</span>}
            <span style={{display:"block",fontSize:11,color:C.accent,marginTop:5}}>🔗 {preview.host||host} ↗</span>
          </span>
        </button>
      : <button onClick={e=>{e.stopPropagation();setConfirm(true);}} style={{display:"block",width:"100%",marginTop:7,padding:0,background:C.surface,border:`1px solid ${C.border}`,borderRadius:11,overflow:"hidden",cursor:"pointer",color:C.text,fontFamily:"DM Sans,sans-serif",textAlign:"left"}}>
          <span style={{display:"block",padding:"9px 11px"}}>
            <span style={{display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical",overflow:"hidden",fontSize:13,fontWeight:700,lineHeight:1.4}}>🎟️ {fallbackTitle}</span>
            <span style={{display:"block",fontSize:11,color:C.accent,marginTop:5}}>🔗 {host} ↗</span>
          </span>
        </button>}
    {confirm&&(
      <div className="mb" onClick={e=>{e.stopPropagation();setConfirm(false);}} style={{position:"fixed",inset:0,zIndex:1300,background:"rgba(0,0,0,.75)",backdropFilter:"blur(4px)",display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
        <div className="ms" onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:480,margin:"0 auto",background:C.card,borderRadius:"20px 20px 0 0",border:`1px solid ${C.border}`,padding:20,paddingBottom:28}}>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:17,marginBottom:6}}>You are leaving ShareMe</div>
          <div style={{fontSize:12,color:C.muted,lineHeight:1.6,marginBottom:4}}>This link goes to:</div>
          <div style={{fontSize:14,fontWeight:700,marginBottom:4,wordBreak:"break-all"}}>{host}</div>
          <div style={{fontSize:12,color:C.muted,wordBreak:"break-all",marginBottom:12}}>{link}</div>
          {short&&<div style={{background:"rgba(245,200,66,.08)",border:"1px solid rgba(245,200,66,.35)",borderRadius:9,padding:"10px 12px",fontSize:12,color:C.gold,lineHeight:1.5,marginBottom:12}}>⚠️ This is a shortened link, so the real destination is hidden. Only continue if you trust who shared it.</div>}
          <div style={{display:"flex",gap:9}}>
            <button onClick={()=>setConfirm(false)} style={{flex:1,background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,padding:"11px 0",cursor:"pointer",color:C.muted,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}>Cancel</button>
            <button onClick={()=>{setConfirm(false);openExternal(url.href);}} style={{flex:1,background:C.accent,border:"none",borderRadius:10,padding:"11px 0",cursor:"pointer",color:"#fff",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}>Open link</button>
          </div>
        </div>
      </div>
    )}
  </>);
}

function ContentLinks({text}){ const urls=String(text||"").match(/https?:\/\/[^\s]+/g)||[]; return <>{urls.map((u,i)=><PostLink key={i} link={u.replace(/[),.]$/,"")}/>)}</>; }
// ─── WEATHER BADGE ────────────────────────────────────────────
// Weather where the post was made (12 Dec 2026): a tiny icon and
// temperature next to the distance. New posts save a snapshot at
// posting time, old posts fall back to current weather there.
// Open-Meteo is free with no key, cached by area and hour so a feed
// full of Athens posts makes one request, not twenty. Area level
// only, exact position is never shown. Failure means no badge.
const weatherCache=new Map();
function weatherIcon(code,isDay){
  if(code===0) return isDay===false?"🌙":"☀️";
  if(code===1) return isDay===false?"🌙":"🌤️";
  if(code===2) return "⛅";
  if(code===3) return "☁️";
  if(code===45||code===48) return "🌫️";
  if([51,53,55,56,57].includes(code)) return "🌦️";
  if([61,63,65,66,67,80,81,82].includes(code)) return "🌧️";
  if([71,73,75,77,85,86].includes(code)) return "❄️";
  if([95,96,99].includes(code)) return "⛈️";
  return "🌡️";
}
async function fetchWeather(lat,lng){
  if(lat==null||lng==null) return null;
  const key=Math.round(lat*10)/10+","+Math.round(lng*10)/10+","+new Date().toISOString().slice(0,13);
  if(weatherCache.has(key)) return weatherCache.get(key);
  const promise=(async()=>{
    try{
      const ctrl=new AbortController();
      const timer=setTimeout(()=>ctrl.abort(),4000);
      const res=await fetch("https://api.open-meteo.com/v1/forecast?latitude="+lat+"&longitude="+lng+"&current=temperature_2m,weather_code,is_day",{signal:ctrl.signal});
      clearTimeout(timer);
      if(!res.ok) return null;
      const data=await res.json();
      const cur=data?.current;
      if(!cur||typeof cur.temperature_2m!=="number") return null;
      return {temp:Math.round(cur.temperature_2m),code:cur.weather_code,isDay:cur.is_day!==0};
    }catch(e){ return null; }
  })();
  weatherCache.set(key,promise);
  return promise;
}
// Comment likes (12 Dec 2026): people can like comments, shown on the
// comment itself, not in profile counters. Loads likes for a set of
// comments as a map by comment id, empty if the table is not there yet.
async function fetchCommentLikes(commentIds){
  const byComment={};
  if(!supabase||!commentIds?.length) return byComment;
  const {data,error}=await supabase.from("comment_likes").select("comment_id,user_id").in("comment_id",commentIds);
  if(error){ console.error("load comment likes",error); return byComment; }
  (data||[]).forEach(l=>{ (byComment[l.comment_id]=byComment[l.comment_id]||[]).push(l); });
  return byComment;
}
function WeatherBadge({post}){
  // Stable weather (12 Dec 2026): snapshot at posting only. Older
  // posts without a snapshot show no badge, never live weather that
  // changes through the day.
  const w=(post.weatherTemp!=null&&post.weatherCode!=null)
    ? {temp:Math.round(post.weatherTemp),code:post.weatherCode,isDay:post.weatherIsDay!==false}
    : null;
  if(!w) return null;
  return <span title="Weather when this was posted" style={{background:"rgba(96,165,250,.12)",color:C.blue,border:"1px solid rgba(96,165,250,.3)",borderRadius:6,padding:"2px 6px",fontSize:9,fontWeight:600,whiteSpace:"nowrap"}}>{weatherIcon(w.code,w.isDay)} {w.temp}°</span>;
}

// ─── POST CARD ────────────────────────────────────────────────
function PostCard({post,onOpen,onLike,tier,isNextLocked,onViewProfile,onShare,onShowLikers,userId,onShowViewers}) {
  const [liked,setLiked]=useState(post.likedByMe||false);
  const handleLike=e=>{e.stopPropagation();setLiked(l=>!l);onLike(post.id,!liked);};
  const cat=gC(post.cat);

  return (
    <div className="pc" role="button" tabIndex={0} aria-label={`Open post by ${post.user}: ${post.content||"shared link"}`} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();onOpen(post);}}} onClick={()=>onOpen(post)} style={{background:C.card,border:post.mod==="pending"?`1px solid ${C.gold}`:`1px solid ${C.border}`,borderRadius:16,overflow:"hidden"}}>
      {post.isAd&&<div style={{background:`linear-gradient(90deg,${C.gS},transparent)`,borderBottom:`1px solid rgba(245,200,66,.1)`,padding:"3px 13px",display:"flex",alignItems:"center",gap:6}}><span style={{fontSize:9,color:C.gold,fontWeight:700,fontFamily:"Syne,sans-serif"}}>✦ SPONSORED</span><CatBadge id={post.cat}/>{post.boosted&&<span style={{marginLeft:"auto",fontSize:9,color:C.orange,fontWeight:700}}>🚀 BOOSTED</span>}</div>}
      {/* Header */}
      <div style={{padding:"11px 13px 9px",display:"flex",alignItems:"center",gap:9}}>
        <Av av={post.av} avatar={post.avatar} onClick={e=>{e.stopPropagation();onViewProfile&&onViewProfile({user:post.user,av:post.av,avatar:post.avatar,tier:"free",dist:post.dist,status:false,bio:"",verified:false});}}
          style={{width:36,height:36,borderRadius:11,flexShrink:0,background:`linear-gradient(135deg,${cat.color||C.accent},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,cursor:"pointer"}}/>
        <div style={{flex:1,minWidth:0}}>
          <div onClick={e=>{e.stopPropagation();onViewProfile&&onViewProfile({user:post.user,av:post.av,tier:"free",dist:post.dist,status:false,bio:"",verified:false});}}
            style={{fontSize:13,fontWeight:600,cursor:"pointer",display:"inline-block"}}>@{post.user}</div>
          <div style={{fontSize:11,color:C.muted,display:"flex",alignItems:"center",gap:6,flexWrap:"wrap"}}><span>{post.time}</span><CatBadge id={post.cat}/></div>
        </div>
        <span onClick={e=>{e.stopPropagation();if(post.lat!=null)window.dispatchEvent(new CustomEvent("shareme-map",{detail:{lat:post.lat,lng:post.lng,exact:post.locZone==="exact"}}))}} style={{background:`rgba(${post.dist==null?"104,104,160":post.dist<.3?"61,220,132":post.dist<.7?"255,77,109":"104,104,160"},.15)`,color:post.dist==null?C.muted:post.dist<.3?C.green:post.dist<.7?C.accent:C.muted,border:`1px solid ${post.dist==null?C.muted:post.dist<.3?C.green:post.dist<.7?C.accent:C.muted}44`,borderRadius:6,padding:"2px 6px",fontSize:9,fontWeight:600,whiteSpace:"nowrap"}}>📍 {post.dist!=null?"Post "+distBand(post.dist).label.toLowerCase():(post.locZone==="none"?"No location":post.locZone==="global"?"Global":"Unknown")}</span>
        <WeatherBadge post={post}/>
      </div>
      {post.img&&<div style={{margin:"0 12px 10px",borderRadius:11,overflow:"hidden"}}><img src={post.img} alt={`Photo shared by ${post.user||"ShareMe user"}`} loading="lazy" decoding="async" style={{width:"100%",display:"block",height:170,objectFit:"cover"}}/></div>}
      <div style={{padding:"0 13px 10px"}}>
        <p style={{fontSize:14,lineHeight:1.5,overflow:"hidden",display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical"}}>{post.content}</p>
        {post.tags?.length>0&&<div style={{marginTop:6}}>{post.tags.map(t=><span key={t} style={{display:"inline-block",background:"rgba(255,255,255,.05)",border:`1px solid ${C.border}`,borderRadius:5,padding:"3px 9px",fontSize:12,color:C.accent,fontWeight:700,marginRight:4,marginBottom:4}}>#{t}</span>)}</div>}
        {post.link?<PostLink link={post.link}/>:<ContentLinks text={post.content}/>}
      </div>
      <div style={{padding:"7px 13px 11px",borderTop:`1px solid ${C.border}`,display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
        {userId&&post.uid===userId
          ?<button onClick={e=>{e.stopPropagation();onShowViewers&&onShowViewers(post);}} title="See who viewed your post" style={{background:"none",border:"none",cursor:"pointer",color:C.blue,fontSize:11,fontWeight:600,padding:0,fontFamily:"DM Sans,sans-serif"}}>👁 {post.views} ›</button>
           :null} <button onClick={handleLike} style={{background:"none",border:"none",cursor:"pointer",color:liked?C.accent:C.muted,fontSize:12,display:"flex",alignItems:"center",gap:4,fontFamily:"DM Sans,sans-serif"}}>{liked?"❤️":"🤍"} <span onClick={e=>{e.stopPropagation();onShowLikers&&onShowLikers(post);}} style={{fontWeight:600}}>{post.likes}</span></button> <span style={{color:C.muted,fontSize:12}}>💬 {post.comments?.length||0}</span>
        <button onClick={e=>{e.stopPropagation();onShare&&onShare(post);}} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:12,display:"flex",alignItems:"center",gap:4,fontFamily:"DM Sans,sans-serif"}}>↗ Share</button>
        {(()=>{
          const exp=post.expiresAt?fmtExpiry(post.expiresAt):null;
          if(!exp) return <span style={{marginLeft:"auto",fontSize:10,color:C.teal,background:"rgba(45,212,191,.1)",border:"1px solid rgba(45,212,191,.2)",borderRadius:5,padding:"2px 6px",fontWeight:600,whiteSpace:"nowrap"}}>♾️ Permanent</span>;
          if(exp.expired) return <span style={{marginLeft:"auto",fontSize:10,color:C.muted,background:`${C.border}`,border:`1px solid ${C.border}`,borderRadius:5,padding:"2px 6px",whiteSpace:"nowrap"}}>⏹ Expired</span>;
          return <span style={{marginLeft:"auto",fontSize:10,color:exp.color,background:`${exp.color}12`,border:`1px solid ${exp.color}33`,borderRadius:5,padding:"2px 6px",fontWeight:600,whiteSpace:"nowrap"}}>⏱ {exp.label}</span>;
        })()}
      </div>
    </div>
  );
}

// ─── FEED SCREEN ──────────────────────────────────────────────
function FeedScreen({focusPost,posts,onOpen,onLike,tier,lastPostTime,onViewProfile,loading,loadError,onRetryLoad,userId,onShare,onShowLikers,locationError,locIsLastKnown,onRetryLocation,blockedIds,onShowViewers,onLoadMore,hasMore,loadingMore}) { useEffect(()=>{const f=()=>{if(hasMore&&!loadingMore&&window.innerHeight+window.scrollY>document.body.scrollHeight-800)onLoadMore()};window.addEventListener("scroll",f);f();return ()=>window.removeEventListener("scroll",f)},[hasMore,loadingMore,posts.length]);
  const [feedTab,setFeedTab]=useState("nearby"); useEffect(()=>{ if(!focusPost) return; setFeedTab(focusPost.reachKm>=20000||focusPost.locZone==="none"?"world":"nearby"); setCat("all"); setSearch(""); setTimeout(()=>{ document.getElementById("post-"+focusPost.id)?.scrollIntoView({behavior:"smooth",block:"start"}); },350); },[focusPost]);
  const [cat,setCat]=useState("all");
  const [search,setSearch]=useState("");
  const t=gT(tier);
  // ── Nearby feed logic ──────────────────────────────────────
  // ONE RULE (Dec 2026 rebuild): a post travels as far as its poster
  // paid for. Reach is stored on the post at creation as reachKm (the
  // poster's tier radius: Free 1 km, Local 5, City 50, Region 500,
  // Continent 5000, World everywhere = 20000). Your own tier never
  // decides what you see — a Free user next to a World user sees the
  // same posts. Old posts with no stored reach fall back to the reach
  // of the zone they were posted with. A post with no measurable
  // distance counts as right here, so it still shows.
  const postReach=p=>p.reachKm ?? zoneKm(p.locZone);
  const inReach=p=>(p.dist||0)<=postReach(p);
  const isExp=p=>p.expiresAt&&fmtExpiry(p.expiresAt)?.expired===true;
  const live=posts.filter(p=>!isExp(p));
  const expiredPosts=posts.filter(isExp).filter(p=>!(blockedIds&&blockedIds.has(p.uid)));

  // Automatic moderation: only approved posts are shown, plus your own
  // posts that are still under review (shown with a yellow card outline).
  // Blocked users' posts never show here.
  const visible=live.filter(p=>p.locZone!=="none"&&inReach(p)&&p.mod!=="rejected"&&(p.mod==="approved"||p.mod==null||p.uid===userId)&&!(blockedIds&&blockedIds.has(p.uid)));

  // No per-user feed cap (12 Dec 2026, Tareq's decision): the old cap
  // of 3 posts per user hid his Spotify post in All while it showed
  // under Music. Everyone should see all available posts, so the feed
  // is not capped per user any more.
  const applyUserCap = (arr) => arr;

  // Search matches post text and EVERY tag, not people. People search
  // is a different search and does not belong in the feed search bar
  // (12 Dec 2026, Tareq). Search matches post text and EVERY tag on the post, not
  // just the first one (tags were never checked before, so only a tag
  // word that also appeared in the text would ever match). A leading
  // "#" in the query is ignored, so "#food" and "food" both work.
  const searchQ=search.trim().toLowerCase().replace(/^#/,"");
  const matchesSearch=p=>{
    if(!searchQ) return true;
    if((p.content||"").toLowerCase().includes(searchQ)) return true;
    return (p.tags||[]).some(t=>(t||"").toLowerCase().replace(/^#/,"").includes(searchQ));
  };

  // Chronological feed (12 Dec 2026, Tareq's decision): newest first,
  // in Nearby and World. Nearby used to sort by distance and World
  // used to shuffle, which made the feed look scattered. Distance is
  // still shown on every post, it just no longer decides the order.
  const byNewest=(a,b)=>(b.createdAt||0)-(a.createdAt||0);
  const nearbyFiltered = applyUserCap(
    visible.filter(p=>{
      if(cat!=="all"&&p.cat!==cat) return false;
      if(!matchesSearch(p)) return false;
      return true;
    }).sort(byNewest)
  );

  // ── World feed logic ───────────────────────────────────────
  // World shows ALL posts (12 Dec 2026, Tareq's decision): a friend
  // who just joined on Local reach posted 913 km away and was
  // invisible in both feeds, which feels broken. Nearby keeps the
  // paid reach rule, World is discovery and friends, newest first,
  // with distance and weather badges on every post.
  const worldLive = live.filter(p=>p.mod!=="rejected"&&(p.mod==="approved"||p.mod==null||p.uid===userId)&&!(blockedIds&&blockedIds.has(p.uid)));
  const worldFiltered = applyUserCap(worldLive.filter(p=>{
    if(cat!=="all"&&p.cat!==cat) return false;
    if(!matchesSearch(p)) return false;
    return true;
  }).sort(byNewest));

  const burst=canPost(lastPostTime, t.burstMins);

  return (
    <div style={{padding:"12px 0 100px"}}>
      {loadError&&<div role="alert" style={{margin:"0 13px 12px",background:"rgba(255,77,109,.1)",border:"1px solid rgba(255,77,109,.45)",borderRadius:11,padding:"10px 13px",display:"flex",alignItems:"center",gap:10}}><span style={{flex:1,fontSize:12,color:C.text,lineHeight:1.5}}>Posts could not load. Your posts are not deleted. Check connection and retry.</span><button onClick={onRetryLoad} style={{background:C.pink,border:"none",color:"#fff",borderRadius:8,padding:"7px 10px",fontWeight:700,cursor:"pointer"}}>Retry</button></div>}
      {/* No location: explain why distances show as Unknown, so the user knows what to enable */}
      {locationError&&<div style={{margin:"0 13px 12px",background:"rgba(245,200,66,.08)",border:"1px solid rgba(245,200,66,.35)",borderRadius:11,padding:"10px 13px",display:"flex",alignItems:"center",gap:10}}>
        <span style={{fontSize:15}}>📍</span>
        <span style={{flex:1,fontSize:12,color:C.muted,lineHeight:1.5}}>{locationError==="denied"
          ? (locIsLastKnown
            ? "Location is off for ShareMe in this browser, so distances are from your last known place. In Safari: page settings, Website Settings, Location, Allow, then tap Retry. Your exact position is never shown to other people, only the distance."
            : "Location is off for ShareMe in this browser, so distances can only show Unknown. In Safari: page settings, Website Settings, Location, Allow, then tap Retry. Your exact position is never shown to other people, only the distance.")
          : (locIsLastKnown
            ? "Could not get a fresh location, so distances are from your last known place. Tap Retry to try again."
            : "Distances need your location. ShareMe works out how far a post is from you, so without it, it can only show Unknown. Tap Retry, and allow location if your browser asks. Your exact position is never shown to other people, only the distance.")}</span>
        <button onClick={onRetryLocation} style={{background:C.aS,border:`1px solid ${C.accent}`,borderRadius:8,color:C.text,padding:"7px 12px",fontWeight:700,fontSize:12,cursor:"pointer",flexShrink:0}}>Retry</button>
      </div>}
      {/* Feed tab switcher */}
      <div style={{padding:"0 13px 12px"}}>
        <div style={{display:"flex",background:C.surface,borderRadius:12,padding:3,border:`1px solid ${C.border}`}}>
          {[["nearby","📍 Nearby"],["world","🌍 World"]].map(([id,label])=>(
            <button key={id} onClick={()=>setFeedTab(id)}
              style={{flex:1,padding:"9px 0",border:"none",cursor:"pointer",borderRadius:10,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13,transition:"all .2s",
                background:feedTab===id?C.accent:"transparent",color:feedTab===id?"white":C.muted,
                boxShadow:feedTab===id?`0 2px 10px ${C.aG}`:"none"}}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Search + category filters */}
      <div style={{padding:"0 13px 10px"}}>
        <Inp placeholder="🔍 Search posts, #tags…" value={search} onChange={e=>setSearch(e.target.value)} style={{marginBottom:10}}/>
        <div style={{display:"flex",gap:6,overflowX:"auto",paddingBottom:4}}>
          {CATS.map(c=><button key={c.id} onClick={()=>setCat(c.id)} style={{background:cat===c.id?`${c.color}20`:C.surface,border:`1px solid ${cat===c.id?c.color:C.border}`,borderRadius:20,padding:"5px 11px",color:cat===c.id?c.color:C.muted,fontSize:11,fontWeight:600,cursor:"pointer",whiteSpace:"nowrap",flexShrink:0,transition:"all .2s"}}>{c.icon} {c.l}</button>)}
        </div>
      </div>

      {/* Burst protection warning */}
      {!burst.ok&&(
        <div style={{margin:"0 13px 10px",background:"rgba(255,140,66,.08)",border:"1px solid rgba(255,140,66,.25)",borderRadius:10,padding:"9px 13px",display:"flex",alignItems:"center",gap:9}}>
          <span style={{fontSize:15}}>⏱</span>
          <span style={{fontSize:12,color:C.orange}}>Next share available in <b>{burst.waitSecs&&burst.waitSecs<=60?Math.floor(burst.waitSecs/60)+":"+String(burst.waitSecs%60).padStart(2,"0"):burst.waitMins+" mins"}</b> · keeps the feed fresh for everyone</span>
        </div>
      )}

      {/* ── NEARBY FEED ─────────────────────────────────────── */}
      {feedTab==="nearby"&&(
        <>
          {/* Info bar */}
          <div style={{margin:"0 13px 10px",background:C.surface,border:`1px solid ${C.border}`,borderRadius:9,padding:"8px 12px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span style={{color:C.muted,fontSize:12}}>
              <span style={{color:C.green,fontWeight:600}}>{loading?"Loading…":nearbyFiltered.length+" posts"}</span>
            </span>
            <div style={{display:"flex",gap:10}}></div>
          </div>
          <div style={{display:"flex",flexDirection:"column",gap:10,padding:"0 13px"}}>
            {loading&&nearbyFiltered.length===0&&(
              <div style={{textAlign:"center",padding:"40px 20px"}}>
                <div style={{fontSize:36,marginBottom:12}}>◌</div>
                <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:16,color:C.text}}>Loading posts…</div>
              </div>
            )}
            {!loading&&nearbyFiltered.length===0&&(
              <div style={{textAlign:"center",padding:"40px 20px"}}>
                <div style={{fontSize:36,marginBottom:12}}>📍</div>
                <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:16,color:C.text,marginBottom:8}}>Nothing nearby yet</div>
                <div style={{color:C.muted,fontSize:13,lineHeight:1.7,marginBottom:16}}>No posts reaching you right now. Check the 🌍 World feed to stay engaged, or be the first to share something here!</div>
                <button onClick={()=>setFeedTab("world")} style={{background:C.aS,border:`1px solid ${C.accent}`,borderRadius:11,padding:"10px 22px",cursor:"pointer",color:C.accent,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}>Explore World Feed →</button>
              </div>
            )}
            {nearbyFiltered.map(p=><div key={p.id} id={"post-"+p.id}><PostCard key={p.id} post={p} onOpen={onOpen} onLike={onLike} tier={tier} onViewProfile={onViewProfile} onShare={onShare} onShowLikers={onShowLikers} userId={userId} onShowViewers={onShowViewers}/></div>)}
            {loadingMore&&<div style={{textAlign:"center",color:C.muted,fontSize:12,padding:8}}>Loading older posts…</div>}
            {/* Expired posts leave the feed for everyone. The author
                keeps them forever in their profile history, so they
                are not shown dimmed and unclickable here any more. */}
          </div>
        </>
      )}

      {/* ── WORLD FEED ──────────────────────────────────────── */}
      {feedTab==="world"&&(
        <>
          {/* World feed header */}
          <div style={{margin:"0 13px 10px",background:C.surface,border:`1px solid ${C.border}`,borderRadius:9,padding:"8px 12px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span style={{color:C.muted,fontSize:12}}><span style={{color:C.teal,fontWeight:600}}>🌍 Everyone</span> · all posts, newest first</span>
          </div>
          <div style={{display:"flex",flexDirection:"column",gap:10,padding:"0 13px"}}>
            {worldFiltered.map(p=>(
              <div key={p.id} id={"post-"+p.id}><WorldPostCard key={p.id} post={p} onOpen={onOpen} onLike={onLike} onShare={onShare} onShowLikers={onShowLikers} userId={userId} onShowViewers={onShowViewers}/></div>
            ))}
            {worldFiltered.length===0&&<div style={{textAlign:"center",padding:"40px 20px",color:C.muted}}><div style={{fontSize:32,marginBottom:10}}>🔍</div>No world posts match this filter</div>}
            {loadingMore&&<div style={{textAlign:"center",color:C.muted,fontSize:12,padding:8}}>Loading older posts…</div>}
          </div>
        </>
      )}
    </div>
  );
}

// ─── WORLD POST CARD ──────────────────────────────────────────
// Like PostCard but shows country flag instead of distance
function WorldPostCard({post,onOpen,onLike,onShare,onShowLikers,userId,onShowViewers}) {
  const [liked,setLiked]=useState(post.likedByMe||false);
  const handleLike=e=>{e.stopPropagation();setLiked(l=>!l);onLike&&onLike(post.id,!liked);};
  const cat=gC(post.cat);
  return(
    <div className="pc" role="button" tabIndex={0} aria-label={`Open post by ${post.user}: ${post.content||"shared link"}`} onKeyDown={e=>{if((e.key==="Enter"||e.key===" ")&&onOpen){e.preventDefault();onOpen(post);}}} onClick={()=>onOpen&&onOpen(post)} style={{background:C.card,border:post.mod==="pending"?`1px solid ${C.gold}`:`1px solid ${C.border}`,borderRadius:16,overflow:"hidden"}}>
      {post.isAd&&<div style={{background:`linear-gradient(90deg,${C.gS},transparent)`,borderBottom:`1px solid rgba(245,200,66,.1)`,padding:"3px 13px",display:"flex",alignItems:"center",gap:6}}><span style={{fontSize:9,color:C.gold,fontWeight:700,fontFamily:"Syne,sans-serif"}}>✦ SPONSORED</span><CatBadge id={post.cat}/></div>}
      <div style={{padding:"11px 13px 9px",display:"flex",alignItems:"center",gap:9}}>
        <Av av={post.av} avatar={post.avatar} style={{width:36,height:36,borderRadius:11,flexShrink:0,background:`linear-gradient(135deg,${cat.color||C.accent},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700}}/>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontSize:13,fontWeight:600}}>@{post.user}</div>
          <div style={{fontSize:11,color:C.muted,display:"flex",alignItems:"center",gap:6,flexWrap:"wrap"}}><span>{post.time}</span><CatBadge id={post.cat}/></div>
        </div>
        {post.country&&<span style={{fontSize:11,color:C.muted,background:C.surface,border:`1px solid ${C.border}`,borderRadius:6,padding:"2px 7px",whiteSpace:"nowrap"}}>{post.country}</span>}
        <span onClick={e=>{e.stopPropagation();if(post.lat!=null)window.dispatchEvent(new CustomEvent("shareme-map",{detail:{lat:post.lat,lng:post.lng,exact:post.locZone==="exact"}}))}} style={{background:"rgba(104,104,160,.15)",color:C.muted,border:`1px solid ${C.muted}44`,borderRadius:6,padding:"2px 6px",fontSize:9,fontWeight:600,whiteSpace:"nowrap",cursor:post.lat!=null?"pointer":"default"}}>📍 {post.dist!=null?"Post "+distBand(post.dist).label.toLowerCase():post.locZone==="none"?"No location":"Unknown"}</span>
        <WeatherBadge post={post}/>
      </div>
      {post.img&&<div style={{margin:"0 12px 10px",borderRadius:11,overflow:"hidden"}}><img src={post.img} alt={`Photo shared by ${post.user||"ShareMe user"}`} loading="lazy" decoding="async" style={{width:"100%",display:"block",height:170,objectFit:"cover"}}/></div>}
      <div style={{padding:"0 13px 10px"}}>
        <p style={{fontSize:14,lineHeight:1.5,overflow:"hidden",display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical"}}>{post.content}</p>
        {post.tags?.length>0&&<div style={{marginTop:6}}>{post.tags.map(t=><span key={t} style={{display:"inline-block",background:"rgba(255,255,255,.05)",border:`1px solid ${C.border}`,borderRadius:5,padding:"3px 9px",fontSize:12,color:C.accent,fontWeight:700,marginRight:4,marginBottom:4}}>#{t}</span>)}</div>}
        {post.link?<PostLink link={post.link}/>:<ContentLinks text={post.content}/>}
      </div>
      <div style={{padding:"7px 13px 11px",borderTop:`1px solid ${C.border}`,display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
        {userId&&post.uid===userId
          ?<button onClick={e=>{e.stopPropagation();onShowViewers&&onShowViewers(post);}} title="See who viewed your post" style={{background:"none",border:"none",cursor:"pointer",color:C.blue,fontSize:11,fontWeight:600,padding:0,fontFamily:"DM Sans,sans-serif"}}>👁 {post.views?.toLocaleString()} ›</button>
           :null} <button onClick={handleLike} style={{background:"none",border:"none",cursor:"pointer",color:liked?C.accent:C.muted,fontSize:12,display:"flex",alignItems:"center",gap:4,fontFamily:"DM Sans,sans-serif"}}>{liked?"❤️":"🤍"} <span onClick={e=>{e.stopPropagation();onShowLikers&&onShowLikers(post);}} style={{fontWeight:600}}>{post.likes}</span></button> <span style={{color:C.muted,fontSize:12}}>💬 {post.comments?.length||0}</span>
        <button onClick={e=>{e.stopPropagation();onShare&&onShare(post);}} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:12,display:"flex",alignItems:"center",gap:4,fontFamily:"DM Sans,sans-serif"}}>↗ Share</button>
        {(()=>{
          const exp=post.expiresAt?fmtExpiry(post.expiresAt):null;
          if(!exp) return <span style={{marginLeft:"auto",fontSize:10,color:C.teal,background:"rgba(45,212,191,.1)",border:"1px solid rgba(45,212,191,.2)",borderRadius:5,padding:"2px 6px",whiteSpace:"nowrap"}}>♾️</span>;
          if(exp.expired) return null;
          return <span style={{marginLeft:"auto",fontSize:10,color:exp.color,background:`${exp.color}12`,border:`1px solid ${exp.color}33`,borderRadius:5,padding:"2px 6px",fontWeight:600,whiteSpace:"nowrap"}}>⏱ {exp.label}</span>;
        })()}
      </div>
    </div>
  );
}

// ─── CREATE MODAL ─────────────────────────────────────────────
function CreateModal({onPost,onClose,onViewPost,tier,sharesUsed,lastPostTime,privacy,worldUsed}) {
  const t=gT(tier);
  // Burst protection, same as the feed banner: while the user is still
  // inside the wait window the Share button stays disabled and shows
  // when the next share is available, so a post is never silently
  // dropped (the modal used to close and the text was lost).
  const burst=canPost(lastPostTime, t.burstMins);
  const [type,setType]=useState("text");
  const [cat,setCat]=useState("general");
  const [text,setText]=useState("");
  const [link,setLink]=useState("");
  const [linkErr,setLinkErr]=useState("");
  const [tags,setTags]=useState("");
  const [imgSrc,setImgSrc]=useState(null);
  const fileRef=useRef(null);
  const limitReached=t.ds!==Infinity&&sharesUsed>=t.ds;
  const charsLeft=t.cl-text.length;

  // Which zones can be picked, and which one the composer starts on.
  // Exact spot needs the City tier AND the "Exact pin" switch on in
  // Privacy settings — the switch used to do nothing, so exact was
  // offered to every City+ user whether they had allowed it or not.
  // Starting zone: the user's Default post location anchor. Falls back
  // to Area whenever the preferred zone is not available (e.g. exact
  // switched off).
  const exactAllowed=privacy?.allowExactPin===true;
  const zoneAvailable=z=>TI[z.minTier]<=TI[tier]&&(z.id!=="exact"||exactAllowed);
  const availableZones=LOC_ZONES.filter(zoneAvailable);
  const preferredZone=privacy?.defaultZone||"area";
  const [locZone,setLocZone]=useState(availableZones.some(z=>z.id===preferredZone)?preferredZone:(availableZones[0]?.id||"area"));
  const [showZonePicker,setShowZonePicker]=useState(false);
  const [notifyNearby,setNotifyNearby]=useState(false);
  const [reachIdx,setReachIdx]=useState(1); // default 5 km
  const [phase,setPhase]=useState("form"); const [createdPost,setCreatedPost]=useState(null); // form | posting | shared
  const zone=gZ(locZone);

  // Duration
  const [durH,setDurH]=useState(()=>defaultDuration(tier,cat));
  const durOptions=availDurations(tier,cat);
  const catMaxDur=CAT_MAX_DUR[cat]||24;
  // Upgrade nudge, for every category that can outlive this tier (the
  // old showNudge helper was dead — `!x===Infinity` is always false —
  // and the old banner only covered Jobs/Retail/Music for Free users).
  // Names the next tier up and what it unlocks.
  const tierMax=gT(tier).maxDur;
  const nextTier=TIERS[TI[tier]+1];
  const showDurNudge=catMaxDur>tierMax&&tierMax!==Infinity&&nextTier&&nextTier.maxDur>tierMax;

  const handleFile=async e=>{
    const f=e.target.files[0];
    if(!f)return;
    try{ setImgSrc(await processImageFile(f,1600)); }catch(err){ setLinkErr("That photo could not be read. Please choose another image."); }
  };

  const canSubmit=!limitReached&&charsLeft>=0&&burst.ok&&(type==="photo"?!!imgSrc:!!text.trim());
  const submit=async()=>{
    if(!canSubmit)return;
    // No separate YouTube type any more: a Link post with a YouTube URL
    // embeds and plays inside ShareMe, any other link must be a real
    // http(s) URL and asks before opening.
    if(type==="link"&&link.trim()){
      if(!safeHttpUrl(link)){ setLinkErr("Enter a valid link starting with http:// or https://"); return; }
    }
    const tagArr=tags.split(",").map(t=>t.trim().replace(/^#/,"")).filter(Boolean);
    setPhase("posting"); setLinkErr("");
    // Wait for the real save result. The old flow showed "Post shared"
    // after 700ms whatever happened, so a failed photo post looked
    // posted and then never appeared (13 Dec 2026).
    try{
      const result=await onPost({type,cat,content:text.trim(),link:type==="link"?(link.trim()||undefined):undefined,img:imgSrc||undefined,tags:tagArr,isAd:false,reach:0,views:0,dist:0,locZone,durH,notifyNearby:notifyNearby&&(cat==="help"||cat==="events"),reachKm:locZone==="none"?20000:REACH_STEPS[Math.min(reachIdx,worldUsed?REACH_STEPS.length-2:REACH_STEPS.length-1)].km,expiresAt:durH===Infinity?null:Date.now()+durH*3600000});
      if(result&&result.ok===false){ setPhase("form"); setLinkErr(result.error||"Your post could not be saved. Please try again."); return; }
      setCreatedPost(result?.post||{reachKm:locZone==="none"?20000:REACH_STEPS[Math.min(reachIdx,REACH_STEPS.length-1)].km,locZone}); setPhase("shared");
    }catch(err){ setPhase("form"); setLinkErr("Your post could not be saved: "+(err?.message||"please check your connection and try again.")); }
  };

  const types=[["text","✍️","Text"],["photo","📷","Photo"],["link","🔗","Link"]];

  return (
    <div className="mb" onClick={onClose} style={{position:"fixed",inset:0,zIndex:1200,background:"rgba(0,0,0,.75)",backdropFilter:"blur(4px)",display:"flex",alignItems:"flex-end"}}>
      <div className="ms" onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:480,margin:"0 auto",background:C.card,borderRadius:"20px 20px 0 0",border:`1px solid ${C.border}`,padding:20,paddingBottom:28,maxHeight:"90vh",overflowY:"auto"}}>
        {phase!=="form" ? (
          <div style={{textAlign:"center",padding:"34px 10px 22px"}}>
            <div style={{width:72,height:72,margin:"0 auto 16px",borderRadius:"50%",background:phase==="shared"?"rgba(61,220,132,.15)":"rgba(255,77,109,.12)",border:`2px solid ${phase==="shared"?C.green:C.accent}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:34}}>{phase==="shared"?"✓":"◎"}</div>
            <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:21,marginBottom:8}}>{phase==="shared"?"Post shared":"Posting..."}</div>
            <div style={{fontSize:13,color:C.muted,lineHeight:1.6,marginBottom:20}}>{phase==="shared"?"Your post was posted. It may take a few seconds to pass the safety check before everyone can see it.":"Sending your post and checking it is safe to share."}</div>
            {phase==="shared"&&<Btn onClick={()=>{ if(onViewPost) onViewPost(createdPost); else onClose(); }} style={{width:"100%",padding:12}}>View my post</Btn>}
          </div>
        ) : (<>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:18}}>New Post</div>
          <button onClick={onClose} style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:8,width:28,height:28,cursor:"pointer",color:C.muted,fontSize:16}}>×</button>
        </div>
        {/* Daily limit bar */}
        <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:9,padding:"9px 12px",marginBottom:12}}>
          <div style={{display:"flex",justifyContent:"space-between",marginBottom:5}}><span style={{fontSize:11,color:C.muted}}>Daily shares</span><span style={{fontSize:11,color:t.ds===Infinity||sharesUsed<t.ds*0.8?C.green:C.accent,fontWeight:600}}>{t.ds===Infinity?"∞ Unlimited":`${sharesUsed} / ${t.ds}`}</span></div>
          {t.ds!==Infinity&&<div style={{height:3,background:C.border,borderRadius:2,overflow:"hidden"}}><div style={{height:"100%",borderRadius:2,background:sharesUsed/t.ds>.8?C.accent:C.green,width:`${Math.min(100,(sharesUsed/t.ds)*100)}%`,transition:"width .3s"}}/></div>}
        </div>
        {!burst.ok&&<div style={{background:"rgba(255,140,66,.08)",border:"1px solid rgba(255,140,66,.25)",borderRadius:9,padding:"10px 13px",marginBottom:12,fontSize:12,color:C.orange}}>⏱ Next share available in <b>{burst.waitSecs&&burst.waitSecs<=60?Math.floor(burst.waitSecs/60)+":"+String(burst.waitSecs%60).padStart(2,"0"):burst.waitMins+" mins"}</b> · keeps the feed fresh for everyone</div>}
        {limitReached&&<div style={{background:`${C.accent}15`,border:`1px solid ${C.accent}44`,borderRadius:9,padding:"10px 13px",marginBottom:12,fontSize:12,color:C.accent}}>⚠️ Daily limit reached. You can share again tomorrow.</div>}
        {/* Type selector */}
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:7,marginBottom:12}}>
          {types.map(([id,ico,lbl])=><button key={id} onClick={()=>{setType(id);setImgSrc(null);setLinkErr("");}} style={{padding:"8px 4px",borderRadius:9,cursor:"pointer",border:`1px solid ${type===id?C.accent:C.border}`,background:type===id?C.aS:C.surface,color:type===id?C.accent:C.muted,fontSize:10,fontWeight:600,fontFamily:"Syne,sans-serif",display:"flex",flexDirection:"column",alignItems:"center",gap:2}}><span style={{fontSize:14}}>{ico}</span>{lbl}</button>)}
        </div>
        {/* Category */}
        <div style={{marginBottom:12}}>
          <div style={{fontSize:11,color:C.muted,marginBottom:6,fontWeight:600}}>CATEGORY</div>
          <div style={{display:"flex",gap:5,flexWrap:"wrap"}}>
            {CATS.filter(c=>c.id!=="all").map(c=><button key={c.id} onClick={()=>{setCat(c.id);setDurH(prev=>{const opts=availDurations(tier,c.id).map(d=>d.h);return opts.includes(prev)?prev:defaultDuration(tier,c.id);});}} style={{padding:"4px 9px",borderRadius:16,cursor:"pointer",border:`1px solid ${cat===c.id?c.color:C.border}`,background:cat===c.id?`${c.color}18`:C.surface,color:cat===c.id?c.color:C.muted,fontSize:10,fontWeight:600,transition:"all .15s"}}>{c.icon} {c.l}</button>)}
          </div>
        </div>
        {/* Photo upload */}
        {type==="photo"&&(
          <div style={{marginBottom:12}}>
            <input ref={fileRef} type="file" accept="image/*" onChange={handleFile} style={{display:"none"}}/>
            {imgSrc?(
              <div style={{position:"relative",borderRadius:11,overflow:"hidden",marginBottom:8}}>
                <img src={imgSrc} alt="preview" style={{width:"100%",display:"block",maxHeight:200,objectFit:"cover"}}/>
                <button onClick={()=>{setImgSrc(null);setLinkErr("");}} style={{position:"absolute",top:8,right:8,background:"rgba(0,0,0,.6)",border:"none",borderRadius:"50%",width:26,height:26,cursor:"pointer",color:"white",fontSize:14}}>×</button>
              </div>
            ):(
              <button onClick={()=>fileRef.current?.click()} style={{width:"100%",padding:"18px 0",borderRadius:11,border:`2px dashed ${C.border}`,background:C.surface,cursor:"pointer",color:C.muted,fontSize:13,display:"flex",flexDirection:"column",alignItems:"center",gap:6}}>
                <span style={{fontSize:24}}>📷</span>
                <span>Tap to upload photo from device</span>
                <span style={{fontSize:11,color:C.muted}}>JPG, PNG, HEIC supported</span>
              </button>
            )}
          </div>
        )}
        {/* Text area with char counter */}
        <div style={{position:"relative",marginBottom:10}}>
          <Inp textarea rows={3} placeholder="What do you want to share?" value={text} onChange={e=>setText(e.target.value.slice(0,t.cl))} style={{paddingBottom:22}}/>
          <span style={{position:"absolute",bottom:8,right:10,fontSize:10,color:charsLeft<20?C.accent:C.muted}}>{charsLeft} left</span>
        </div>
        {type==="photo"&&!imgSrc&&<div style={{fontSize:11,color:C.muted,margin:"-4px 0 10px"}}>Choose a photo first. A caption is optional.</div>}
        {type==="link"&&<Inp placeholder="URL / Link…" value={link} onChange={e=>{setLink(e.target.value);setLinkErr("");}} style={{marginBottom:10}}/>}
        {type==="link"&&<div style={{fontSize:11,color:C.muted,margin:"-4px 0 10px",lineHeight:1.5}}>Every link gets a preview: YouTube, Instagram, Spotify, SoundCloud and Dropbox music play inside ShareMe, Google Maps shows a map, Netflix shows its poster, other links show their title and image.</div>}
        {linkErr&&<div style={{background:"rgba(255,77,109,.08)",border:"1px solid rgba(255,77,109,.35)",borderRadius:9,padding:"9px 12px",fontSize:12,color:"#ff8fa0",marginBottom:10}}>{linkErr}</div>}
        <Inp placeholder="Tags (comma separated)" value={tags} onChange={e=>setTags(e.target.value)} style={{marginBottom:12}}/>
        {/* ── REACH SLIDER (free) ─────────────────────────────── */}
        {locZone==="none"&&<div style={{background:"rgba(255,140,66,.08)",border:"1px solid rgba(255,140,66,.25)",borderRadius:10,padding:"10px 13px",marginBottom:14,fontSize:12,color:C.orange,lineHeight:1.5}}>No location chosen, so this posts as World only. Choose a location anchor below to pick 1 km to 500 km reach.</div>}
        {locZone!=="none"&&(
          <div style={{marginBottom:14}}>
            <div style={{fontSize:11,color:C.muted,marginBottom:7,fontWeight:600}}>📡 HOW FAR SHOULD THIS POST TRAVEL?</div>
            <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:11,padding:"12px 14px"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:8}}>
                <span style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:17,color:C.teal}}>{REACH_STEPS[reachIdx].label}</span>
                <span style={{fontSize:11,color:C.muted}}>Reach</span>
              </div>
              <input type="range" min={0} max={worldUsed?REACH_STEPS.length-2:REACH_STEPS.length-1} step={1} value={Math.min(reachIdx,worldUsed?REACH_STEPS.length-2:REACH_STEPS.length-1)} onChange={e=>setReachIdx(Number(e.target.value))} aria-label="Post reach" style={{width:"100%",accentColor:C.teal,height:28,cursor:"pointer"}}/>
              <div style={{display:"flex",justifyContent:"space-between",fontSize:10,color:C.muted,marginTop:2}}>
                {REACH_STEPS.map((r,i)=><span key={r.label} style={{color:worldUsed&&i===REACH_STEPS.length-1?C.border:i===reachIdx?C.teal:C.muted,fontWeight:i===reachIdx?700:400,textDecoration:worldUsed&&i===REACH_STEPS.length-1?"line-through":"none"}}>{r.label}</span>)}
              </div>
              <div style={{fontSize:11,color:C.muted,marginTop:8,lineHeight:1.5}}>{REACH_STEPS[Math.min(reachIdx,worldUsed?REACH_STEPS.length-2:REACH_STEPS.length-1)].desc}{worldUsed?" World is already used in the last 24 hours, so it is locked until tomorrow.":""}</div>
            </div>
          </div>
        )}

        {/* ── LOCATION ZONE PICKER ─────────────────────────── */}
        <div style={{marginBottom:14}}>
          <div style={{fontSize:11,color:C.muted,marginBottom:7,fontWeight:600,display:"flex",alignItems:"center",gap:6}}>
            📍 POST LOCATION ANCHOR
            <span style={{color:C.green,fontSize:10,fontWeight:400}}>· your real-time position is never shared</span>
          </div>
          {/* Selected zone button */}
          <button onClick={()=>setShowZonePicker(s=>!s)} style={{width:"100%",background:C.surface,border:`1px solid ${C.teal}55`,borderRadius:11,padding:"11px 14px",cursor:"pointer",display:"flex",alignItems:"center",gap:11,transition:"all .2s"}}>
            <div style={{width:36,height:36,borderRadius:10,background:"rgba(45,212,191,.12)",border:`1px solid ${C.teal}44`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,flexShrink:0}}>{zone.icon}</div>
            <div style={{flex:1,textAlign:"left"}}>
              <div style={{fontSize:13,fontWeight:600,color:C.text}}>{zone.label}</div>
              <div style={{fontSize:11,color:C.muted,marginTop:2}}>{zone.desc}</div>
            </div>
            <span style={{color:C.teal,fontSize:13}}>{showZonePicker?"▲":"▼"}</span>
          </button>

          {/* Zone picker dropdown */}
          {showZonePicker&&(
            <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:12,marginTop:6,overflow:"hidden"}}>
              {LOC_ZONES.map(z=>{
                const tierOk=TI[z.minTier]<=TI[tier];
                const blockedByPrivacy=z.id==="exact"&&!exactAllowed;
                const available=tierOk&&!blockedByPrivacy;
                const tierNeeded=gT(z.minTier);
                const isSelected=locZone===z.id;
                return(
                  <div key={z.id} onClick={()=>{if(!available)return;setLocZone(z.id);setShowZonePicker(false);}}
                    style={{padding:"11px 14px",display:"flex",alignItems:"center",gap:11,cursor:available?"pointer":"not-allowed",
                      background:isSelected?"rgba(45,212,191,.08)":available?"transparent":"rgba(0,0,0,.1)",
                      borderBottom:`1px solid ${C.border}`,opacity:available?1:.45,transition:"background .15s"}}>
                    <span style={{fontSize:18,width:24,textAlign:"center",flexShrink:0}}>{z.icon}</span>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:13,fontWeight:600,color:isSelected?C.teal:C.text}}>{z.label}</div>
                      <div style={{fontSize:11,color:C.muted}}>{blockedByPrivacy?"Turn on Exact pin in Privacy settings to use this.":z.desc}</div>
                    </div>
                    {!available&&(
                      <span style={{fontSize:10,color:tierNeeded.color,background:tierNeeded.cs,border:`1px solid ${tierNeeded.color}44`,borderRadius:5,padding:"1px 7px",fontWeight:700,fontFamily:"Syne,sans-serif",flexShrink:0}}>
                        {blockedByPrivacy?"Privacy off":`${tierNeeded.icon} ${tierNeeded.name}+`}
                      </span>
                    )}
                    {isSelected&&available&&<span style={{color:C.teal,fontSize:14,flexShrink:0}}>✓</span>}
                  </div>
                );
              })}
              {/* Privacy reminder */}
              <div style={{padding:"9px 14px",background:"rgba(61,220,132,.04)",display:"flex",gap:8,alignItems:"flex-start"}}>
                <span style={{fontSize:13,flexShrink:0}}>🔒</span>
                <span style={{fontSize:11,color:C.muted,lineHeight:1.5}}>
                  Your <b style={{color:C.text}}>real-time GPS position</b> is never sent to anyone. Only this anchor zone is used — and only when you choose to share.
                </span>
              </div>
            </div>
          )}
        </div>
        {/* ── POST DURATION ──────────────────────────────────── */}
        <div style={{marginBottom:14}}>
          <div style={{fontSize:11,color:C.muted,marginBottom:7,fontWeight:600}}>⏱ POST DURATION</div>
          {/* Upgrade nudge when this category can outlive the tier */}
          <div style={{display:"flex",gap:7,flexWrap:"wrap"}}>
            {durOptions.map(d=>{
              const selected=durH===d.h;
              return(
                <button key={d.h} onClick={()=>setDurH(d.h)}
                  style={{padding:"8px 12px",borderRadius:10,cursor:"pointer",border:`1px solid ${selected?C.teal:C.border}`,background:selected?"rgba(45,212,191,.12)":C.surface,color:selected?C.teal:C.muted,fontSize:12,fontWeight:selected?700:400,transition:"all .2s",display:"flex",flexDirection:"column",alignItems:"center",gap:2}}>
                  <span style={{fontSize:14}}>{d.icon}</span>
                  <span style={{fontWeight:600,fontSize:11}}>{d.label}</span>
                  <span style={{fontSize:10,color:C.muted}}>{d.desc}</span>
                </button>
              );
            })}
          </div>
        </div>
        {/* Notify nearby people: Help and Events only */}
        {locZone!=="none"&&(cat==="help"||cat==="events")&&(
          <div style={{background:notifyNearby?"rgba(245,200,66,.08)":C.surface,border:`1px solid ${notifyNearby?"rgba(245,200,66,.3)":C.border}`,borderRadius:11,padding:"11px 14px",marginBottom:14,display:"flex",alignItems:"center",gap:12,transition:"all .2s"}}>
            <span style={{fontSize:18,flexShrink:0}}>📡</span>
            <div style={{flex:1}}>
              <div style={{fontSize:13,fontWeight:600,color:notifyNearby?C.gold:C.text}}>Notify nearby people</div>
              <div style={{fontSize:11,color:C.muted,marginTop:2,lineHeight:1.5}}>Alert people near this post, within about 2 km of the blurred post area, so they see it even if they are not scrolling. Max once per person per 24h.</div>
            </div>
            <div onClick={()=>setNotifyNearby(n=>!n)} style={{width:44,height:26,borderRadius:13,background:notifyNearby?C.gold:C.border,cursor:"pointer",position:"relative",transition:"background .25s",flexShrink:0}}>
              <div style={{position:"absolute",top:3,left:notifyNearby?20:3,width:20,height:20,borderRadius:"50%",background:"white",transition:"left .25s",boxShadow:"0 1px 4px rgba(0,0,0,.3)"}}/>
            </div>
          </div>
        )}
        <Btn onClick={submit} disabled={!canSubmit} style={{width:"100%",padding:12}}>Share Now ◎</Btn>
        </>)}
      </div>
    </div>
  );
}

// ─── MAP VIEW ─────────────────────────────────────────────────
function MapView({posts,loc,tier,locationError,onRetryLocation,onOpen}) {
  const mapRef=useRef(null);
  const mapInst=useRef(null);
  const markersRef=useRef([]);
  const youRef=useRef(null);
  const markerSigRef=useRef("");
  const [ready,setReady]=useState(!!window.L);

  useEffect(()=>{
    if(window.L){setReady(true);return;}
    let alive=true;
    import("leaflet").then(mod=>{window.L=mod.default||mod;if(alive)setReady(true);}).catch(()=>{if(alive)setReady(false);});
    return()=>{alive=false;};
  },[]);

  // Create the map once. The old effect depended on posts and loc, and
  // posts poll every 15 seconds, so the whole map was removed and
  // recreated constantly: zoom reset, pan jumped, open popups closed.
  // That was the map glitch while zooming or tapping a post.
  useEffect(()=>{
    if(!ready||!mapRef.current||!loc||mapInst.current)return;
    const L=window.L;
    const t=gT(tier);
    const map=L.map(mapRef.current,{center:window.__sharemeMapTarget?[window.__sharemeMapTarget.lat,window.__sharemeMapTarget.lng]:[loc.lat,loc.lng],zoom:window.__sharemeMapTarget?(window.__sharemeMapTarget.exact?17:15):t.zoom,zoomControl:true,attributionControl:true,minZoom:2,maxBounds:[[-85,-180],[85,180]],maxBoundsViscosity:1,worldCopyJump:true});
    mapInst.current=map;
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{attribution:'© <a href="https://openstreetmap.org">OSM</a>',maxZoom:19,noWrap:false,bounds:[[-85,-180],[85,180]]}).addTo(map);
    const youEl=document.createElement("div");
    youEl.style.cssText=`width:14px;height:14px;border-radius:50%;background:${C.green};border:3px solid ${C.bg};box-shadow:0 0 0 3px rgba(61,220,132,.3),0 0 12px ${C.green}`;
    youRef.current=L.marker([loc.lat,loc.lng],{icon:L.divIcon({html:youEl,className:"",iconSize:[14,14],iconAnchor:[7,7]}),zIndexOffset:1000}).addTo(map);
    setTimeout(()=>map.invalidateSize(),50);
  },[ready,loc]);

  // Location updates move only the You dot, never the view.
  useEffect(()=>{
    if(loc&&youRef.current) youRef.current.setLatLng([loc.lat,loc.lng]);
  },[loc]);

  // Unmount only.
  useEffect(()=>()=>{if(mapInst.current){mapInst.current.remove();mapInst.current=null;youRef.current=null;markerSigRef.current="";}},[]);

  // Rebuild pins only when the set of pins actually changes, not on
  // every 15 second poll, so zoom, pan and open popups survive.
  useEffect(()=>{
    const map=mapInst.current;
    if(!ready||!map||!loc)return;
    const L=window.L;
    const visible=posts.filter(post=>!(post.mod==="rejected"||post.locZone==="none"||post.lat==null||post.lng==null||(post.expiresAt&&post.expiresAt<=Date.now())));
    const sig=visible.map(post=>[post.id,post.lat,post.lng,post.locZone,post.mod].join(":")).join("|");
    if(sig===markerSigRef.current) return;
    markerSigRef.current=sig;
    markersRef.current.forEach(m=>m.remove());markersRef.current=[];
    visible.forEach(post=>{
      const isExact=post.locZone==="exact";
      const fullOff=pinOffset(post.id);
      const zoneScale=post.locZone==="area2"?4:post.locZone==="area1"?2:1; const off=isExact?{dLat:fullOff.dLat*0.05,dLng:fullOff.dLng*0.05}:{dLat:fullOff.dLat*zoneScale,dLng:fullOff.dLng*zoneScale};
      const lat=post.lat+off.dLat;
      const lng=post.lng+off.dLng;
      const cat=gC(post.cat);
      const color=cat.color||C.accent;
      const size=isExact?22:13;
      const el=document.createElement("div");
      el.style.cssText=isExact?`width:${size}px;height:${size}px;font-size:20px;line-height:22px;text-align:center;cursor:pointer;filter:drop-shadow(0 2px 4px rgba(0,0,0,.5))`:`width:${size}px;height:${size}px;border-radius:50%;background:${color};border:2px solid ${C.bg};opacity:.95;box-shadow:0 0 0 2px ${color}44,0 2px 6px rgba(0,0,0,.4);cursor:pointer;transition:transform .15s;`; if(isExact) el.textContent="📍";
      el.addEventListener("mouseenter",()=>{el.style.transform="scale(1.4)";});
      el.addEventListener("mouseleave",()=>{el.style.transform="scale(1)";});
      const pop=L.popup({closeButton:true,maxWidth:300,minWidth:260,offset:[0,-4],autoPan:true}).setContent(`
        <div style="padding:16px 18px;font-family:'DM Sans',sans-serif">
          <div style="font-weight:700;font-size:15px;color:${C.text};margin-bottom:6px">@${escH(post.user)}</div>
          <div style="color:${C.muted};font-size:11px;margin-bottom:12px">${post.dist!=null?"Post "+distBand(post.dist).label.toLowerCase():(post.locZone==="global"?"Global post":"No location")} · ${post.time}</div>
          <div style="font-size:14px;color:${C.text};line-height:1.65;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">${escH(post.content)}</div>
          <div style="margin-top:12px;font-size:11px;color:${C.teal}">${post.locZone==="exact"?"📍 exact spot":"◉ approx. location"}</div>
          <button data-view-post style="margin-top:14px;width:100%;padding:11px 0;border-radius:8px;border:none;background:${C.accent};color:#fff;font-weight:700;font-size:12px;cursor:pointer;font-family:'DM Sans',sans-serif">View post →</button>
        </div>`);
      const m=L.marker([lat,lng],{icon:L.divIcon({html:el,className:"",iconSize:[size,size],iconAnchor:isExact?[size/2,size]:[size/2,size/2]}),zIndexOffset:1100}).bindPopup(pop).addTo(map);
      m.on("popupopen",e=>{const b=e.popup.getElement()?.querySelector("[data-view-post]"); if(b) b.onclick=()=>{ if(onOpen) onOpen(post); };});
      markersRef.current.push(m);
    });
  },[ready,loc,posts,onOpen]);

  const t=gT(tier);
  const isReady=ready&&!!loc;
  const seeAllPins=()=>{
    const map=mapInst.current;
    if(!map||!window.L) return;
    const points=[[loc.lat,loc.lng],...markersRef.current.map(m=>{const ll=m.getLatLng();return [ll.lat,ll.lng];})];
    if(points.length>1) map.fitBounds(window.L.latLngBounds(points),{padding:[40,40]});
  };
  return (
    <div style={{position:"relative",height:"calc(100dvh - 125px)"}}>
      {!isReady&&<div style={{position:"absolute",inset:0,zIndex:20,background:C.bg,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:14}}>
        {locationError?(
          <>
            <div style={{fontSize:28}}>📍</div>
            <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:15}}>The map needs your location.</div>
            <div style={{color:C.muted,fontSize:12,lineHeight:1.6,maxWidth:280,textAlign:"center"}}>{locationError==="denied"?"Location is off for ShareMe in this browser. In Safari: page settings, Website Settings, Location, Allow, then tap Retry.":"ShareMe cannot place you, or the posts around you, without it. Tap Retry, and allow location if your browser asks."}</div>
            <button type="button" onClick={onRetryLocation} style={{border:`1px solid ${C.accent}`,borderRadius:8,background:C.aS,color:C.text,padding:"9px 16px",fontWeight:700,cursor:"pointer"}}>Retry</button>
          </>
        ):(
          <>
            <div style={{position:"relative",width:50,height:50}}><div style={{position:"absolute",inset:0,borderRadius:"50%",border:`3px solid ${C.border}`,borderTop:`3px solid ${C.accent}`,animation:"sp .8s linear infinite"}}/><div style={{position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20}}>📍</div></div>
            <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:15}}>{!ready?"Loading map…":"Getting your location…"}</div>
            <div style={{color:C.muted,fontSize:12}}>Allow location access to continue</div>
          </>
        )}
      </div>}
      <div ref={mapRef} style={{width:"100%",height:"100%"}}/>
      {isReady&&<button type="button" onClick={seeAllPins} style={{position:"absolute",top:12,right:12,zIndex:500,background:"rgba(8,8,14,.93)",backdropFilter:"blur(10px)",border:`1px solid ${C.border}`,borderRadius:10,padding:"8px 12px",cursor:"pointer",color:C.text,fontSize:12,fontWeight:700,fontFamily:"DM Sans,sans-serif"}}>🌍 See all pins</button>}
                  {isReady&&<div style={{position:"absolute",bottom:14,left:12,zIndex:500,background:"rgba(8,8,14,.93)",backdropFilter:"blur(8px)",border:`1px solid ${C.border}`,borderRadius:10,padding:"9px 12px"}}>
        {[[C.green,"You"],[C.accent,"Post"]].map(([col,l])=><div key={l} style={{display:"flex",alignItems:"center",gap:7,fontSize:11,color:C.muted,marginBottom:4}}><span style={{width:7,height:7,borderRadius:"50%",background:col,display:"inline-block",flexShrink:0}}/>{l}</div>)}
        <div style={{borderTop:`1px solid ${C.border}`,marginTop:3,paddingTop:5,fontSize:10,color:C.gold}}>📍 Exact pins when chosen</div>
      </div>}
    </div>
  );
}

// ─── NOTIFICATIONS SCREEN ────────────────────────────────────
function NotifsScreen({bprefs,onOpenBroadcastSettings,notifs=[],onOpenNotif,onMarkAllRead,onClearAlerts}) {
  const unreadActivity=notifs.filter(n=>n.unread).length;
  const [confirmClear,setConfirmClear]=useState(false);

  return(
    <div style={{padding:"0 0 100px"}}>
      <div style={{padding:"14px 14px 0"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
            <span style={{color:C.muted,fontSize:12}}>{unreadActivity} unread</span>
            <span style={{display:"flex",gap:7}}>
              {unreadActivity>0&&<button onClick={onMarkAllRead} style={{background:"none",border:`1px solid ${C.border}`,borderRadius:7,padding:"4px 10px",color:C.muted,cursor:"pointer",fontSize:11}}>Mark all read</button>}
              {notifs.length>0&&(confirmClear
                ?<button onClick={()=>{setConfirmClear(false);onClearAlerts&&onClearAlerts();}} style={{background:"#ff4d6d",border:"none",borderRadius:7,padding:"4px 10px",color:"white",cursor:"pointer",fontSize:11,fontWeight:700}}>Tap again to clear all</button>
                :<button onClick={()=>setConfirmClear(true)} style={{background:"none",border:`1px solid ${C.border}`,borderRadius:7,padding:"4px 10px",color:C.muted,cursor:"pointer",fontSize:11}}>Clear all</button>)}
            </span>
          </div>
          <div style={{display:"flex",flexDirection:"column",gap:7}}>
            {notifs.length===0&&<div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:12,padding:"20px 15px",textAlign:"center"}}>
              <div style={{fontSize:24,marginBottom:8}}>🔔</div>
              <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,marginBottom:4}}>No alerts yet</div>
              <div style={{color:C.muted,fontSize:12,lineHeight:1.6}}>When someone likes or comments on your posts, or sends you a message, it will show up here.</div>
            </div>}
            {notifs.map(n=>(
              <div key={n.id} onClick={()=>onOpenNotif&&onOpenNotif(n)}
                style={{background:(n.unread||n.isNew)?C.aS:C.card,border:`1px solid ${(n.unread||n.isNew)?C.aG:C.border}`,borderRadius:12,padding:"11px 14px",display:"flex",alignItems:"flex-start",gap:11,cursor:"pointer",transition:"all .2s"}}>
                <div style={{width:34,height:34,borderRadius:9,background:C.surface,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,flexShrink:0}}>{n.icon}</div>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:13,lineHeight:1.5,color:(n.unread||n.isNew)?C.text:C.muted}}>{n.text}</div>
                  <div style={{fontSize:11,color:C.muted,marginTop:3}}>{n.time}</div>
                </div>
                {(n.unread||n.isNew)&&<div style={{width:7,height:7,borderRadius:"50%",background:C.accent,flexShrink:0,marginTop:5}}/>}
              </div>
            ))}
          </div>
      </div>

    </div>
  );
}

// ─── PROFILE SCREEN ───────────────────────────────────────────

// ─── LEGAL PAGES ──────────────────────────────────────────────
// Terms of Service and Privacy Policy. Wording reflects what the app
// actually does today; update it whenever behaviour changes.
const LEGAL = {
  terms: {title:"Terms of Service", updated:"14 December 2026", sections:[
    ["1. What ShareMe is","ShareMe is a location-based sharing app. People share posts, photos, events and offers that others can discover nearby, on a map, or around the world, depending on the reach the poster chooses.\n\nShareMe is operated by Tareq Helayil, based in Athens, Greece. Contact: tarekhelayil@hotmail.com."],
    ["2. Who can use ShareMe","You must be at least 16 years old to create an account. When you sign up, you must tick the confirmation that you are at least 16 and agree to these Terms and the Privacy Policy. We record the date and Terms version of that confirmation. If we learn that an account belongs to someone under 16 or that the confirmation was false, we may close the account."],
    ["3. Your account","You are responsible for keeping your sign-in details safe and for everything done through your account. Tell us straight away if you believe your account has been used without your permission. We may suspend or close accounts that break these terms."],
    ["4. What you share","You are responsible for what you post. You must not share anything illegal, misleading, or harmful, including hate speech, harassment, threats, explicit sexual content involving anyone under 18, spam, scams, or content that infringes someone else's rights.\n\nYou keep ownership of what you post. By posting, you give ShareMe a licence to display it to other users as the app is designed to do, for as long as the post is live."],
    ["5. Location and safety","ShareMe uses your location only to show you what is nearby and, when you post, to attach the location zone you choose. Your exact position is never shown to other users unless you choose an exact pin when you choose it.\n\nMeeting people you find through ShareMe is your own choice. Meet in public places, tell someone where you are going, and never share your home address, live location, or financial details with strangers."],
    ["6. Free service","ShareMe is free to use. There are no subscriptions or payments in the app. Fair-use limits apply, including daily post limits and one World-reach post per day, to stop spam and abuse."],
    ["7. Copyright complaints","If you believe content on ShareMe infringes your copyright, email tarekhelayil@hotmail.com with your contact details, a description and location of the work, the ShareMe post or account involved, and a statement that you believe in good faith that the use is not authorised. We will review promptly and may remove content or restrict repeat infringers. If your content was removed and you believe this was a mistake, contact us with the details."],
    ["8. Content moderation","Before a post goes live it is automatically checked for explicit, violent or drug-related content. Posts the check cannot decide on are held for a human review. We may also remove content or restrict accounts that break these terms, or where we receive a valid complaint or legal request. Anyone can report content they believe is illegal using the in-app report option or by emailing tarekhelayil@hotmail.com with the post link, why it is illegal, their name and email, and a good-faith statement. We acknowledge notices with contact details, decide diligently, and tell the notifier and affected user the decision and how to appeal by email. Automated checks may hold or reject content; a human reviews held posts and appeals."],
    ["9. Availability and liability","ShareMe is provided as it is. We work to keep it running, but we do not guarantee it will always be available or error free. Nothing in these terms limits rights you have under EU or Greek consumer law that cannot be limited."],
    ["10. Changes to these terms","We may update these terms when the app or the law changes. We will show the new version in the app and update the date above. Continuing to use ShareMe after a change means you accept the updated terms."],
    ["11. Governing law","These terms are governed by the laws of Greece and the European Union. If you are a consumer, you keep the protection of the mandatory laws of the country where you live."],
  ]},
  privacy: {title:"Privacy Policy", updated:"14 December 2026", sections:[
    ["1. Who we are","ShareMe is operated by Tareq Helayil, based in Athens, Greece. Contact: tarekhelayil@hotmail.com. We are the data controller for your personal data under the EU General Data Protection Regulation (GDPR)."],
    ["2. Data we collect","Account: your email address and the name you choose, plus your sign-in provider (Google or email).\n\nProfile: your bio, links and settings you choose to add.\n\nContent: posts, photos, comments, likes and messages you create, including the location zone and duration you choose for each post.\n\nLocation: your device location is used to find what is nearby and, when Free to Chat is on, to show you to people nearby. Your most recent location is stored on our server for this, but other users only ever see a distance band (such as Very close or Nearby), never your coordinates or exact position. When you post, we also store the approximate location where the post was made, so its pin stays in the same place on the map; other users see that pin slightly offset for Area posts; if you deliberately choose Exact spot when you choose it, the pin is placed at the post location.\n\nTechnical: error messages needed to run and secure the service, with URLs and email addresses stripped, kept only as long as needed to fix problems and reviewed for deletion, and the sign-in session that keeps you logged in."],
    ["3. How we use your data","We use your data to run ShareMe: to create and secure your account, show you nearby content, store and display your posts, and let you message other users. The legal basis is performing our contract with you and, where relevant, your consent. We also use it to keep the service safe, fix problems, and meet legal duties. We do not sell your personal data and we do not show you advertising based on profiling."],
    ["4. Who we share it with","Your posts are visible to other ShareMe users as the app is designed to show them.\n\nWe use Supabase to host the app's database, authentication and photo storage, Sightengine to automatically check post text and photos for explicit, violent or drug-related content before they go live; Sightengine only receives the post text and photo for that check. When you view embedded or linked content, services such as YouTube, Instagram, Spotify, SoundCloud, OpenStreetMap, Google Maps, Netflix and Open-Meteo may receive your IP address and browser information under their own privacy policies. Link preview checks may send the shared public link to our preview and safety providers. Fonts and map software are bundled with ShareMe and are not loaded from Google Fonts or unpkg. These providers process data only on our instructions and under contracts that meet GDPR requirements. We do not share your data with anyone else except where the law requires it."],
    ["5. Where your data is stored","Your data is stored by Supabase on servers in the European Union. If a provider ever transfers data outside the EU, it must do so under safeguards required by EU law."],
    ["6. How long we keep it","Posts are kept until they expire or you delete them. Your account data is kept while your account exists and deleted after you ask us to close it, except where the law requires us to keep something longer, for example for tax or fraud records."],
    ["7. Your rights","Under GDPR you can ask us to give you a copy of your data, correct it, delete it, limit how we use it, or send it to another service. You can also object to how we use it and withdraw consent at any time. You can download a copy of your data yourself from your Profile (Download my data).\n\nTo use any of these rights, email tarekhelayil@hotmail.com. We will answer within one month. You can also complain to the Hellenic Data Protection Authority (www.dpa.gr) or to the authority in your own country."],
    ["8. Deleting your account","To delete your account and your data, go to your Profile, tap Delete my account and confirm. This permanently removes your account, posts, comments and likes. If that does not work for any reason, email tarekhelayil@hotmail.com from the address you signed up with and ask for deletion. We will confirm once it is done."],
    ["9. Children","ShareMe is for people aged 16 and over. At sign-up we ask you to confirm your age and record the date and Terms version of that confirmation; we do not ask for identity documents. We do not knowingly collect data from anyone younger. If you believe a child under 16 has created an account, contact us and we will close it."],
    ["10. Cookies and local storage","ShareMe itself uses essential browser or device storage only: the sign-in session that keeps you logged in, your last known location on this device so distances can show while GPS loads, a temporary pending age-confirmation item during sign-up, security checks such as Turnstile, and your cookie choice. We do not use advertising, analytics or partner-credit cookies, and we do not count visits with cookies.\n\nEmbedded players and maps from services such as YouTube, Instagram, Spotify, SoundCloud and Google Maps can set their own cookies or storage. They do not load until you choose Allow embeds or tap that one embed to load. You can change this choice any time in Profile, Privacy settings, Embedded players and maps. Choosing Essential only still lets you use ShareMe; embedded content then loads only when you tap it."],
    ["11. Changes to this policy","We may update this policy when the app or the law changes. We will show the new version in the app and update the date above."],
  ]},
};
function LegalScreen({doc,onBack}) {
  const d=LEGAL[doc];
  return (
    <div style={{padding:"18px 14px 100px"}}>
      <div style={{display:"flex",alignItems:"center",gap:11,marginBottom:4}}>
        <button onClick={onBack} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:20,padding:"0 4px",display:"flex",alignItems:"center"}}>←</button>
        <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:20}}>{d.title}</div>
      </div>
      <div style={{color:C.muted,fontSize:12,marginBottom:18,paddingLeft:35}}>Last updated: {d.updated}</div>
      {d.sections.map(([h,b])=>(
        <div key={h} style={{marginBottom:16}}>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,marginBottom:5}}>{h}</div>
          <div style={{fontSize:13,color:C.muted,lineHeight:1.7,whiteSpace:"pre-line"}}>{b}</div>
        </div>
      ))}
    </div>
  );
}


function socialUrl(kind,v){ if(!v) return null; const s=String(v).trim(); if(!s) return null; if(/^https?:\/\//i.test(s)) return s; const h=s.replace(/^@/,"").replace(/^\/+/, ""); if(kind==="instagram") return "https://instagram.com/"+h; if(kind==="twitter") return "https://x.com/"+h; if(kind==="facebook") return "https://facebook.com/"+h; return "https://"+h; }
function SocialChip({href,label,color}){ if(!href) return null; return <a href={href} target="_blank" rel="noopener noreferrer" style={{display:"inline-flex",alignItems:"center",gap:4,padding:"6px 10px",borderRadius:999,border:`1px solid ${color}55`,background:`${color}18`,color:color,fontSize:12,fontWeight:700,textDecoration:"none"}}>{label} ↗</a>; }

function ProfileScreen({user,tier,onTab,sharesUsed,myStatus,onStatusToggle,privacySettings,onPrivacyUpdate,posts=[],history,onOpenPost,profile,onProfileSaved,isAdmin,openReportCount,onOpenModeration,onExportData,exportState,launchUntil,isLaunchOffer,onSignOut}) {
  // Real stats, computed from the user's own posts — matched by user id,
  // not by display name (names have spaces and capitals; ids do not lie).
  // History is every post ever made, including expired ones: a post
  // expires from the public feed, never from its author's profile.
  // Every counter below is tappable and lists what it counts.
  const myPosts = (history?.posts?.length ? history.posts : posts.filter(p=>p.uid===user?.id));
  const myComments = history?.comments || [];
  const likesReceived = history?.likesReceived || [];
  const activePosts = myPosts.filter(p=>(!p.expiresAt || p.expiresAt > Date.now()) && p.mod!=="rejected");
  const [showList,setShowList]=useState(null); // posts | likes | comments | views | reach | active
  const statPosts = myPosts.length;
  const statLikes = myPosts.reduce((a,p)=>a+(p.likes||0),0);
  const statComments = myPosts.reduce((a,p)=>a+((p.comments||[]).length||0),0);
  const statViews = myPosts.reduce((a,p)=>a+(p.views||0),0);
  const t=gT(tier);
  const [editing,setEditing]=useState(false);
  const [showPrivacy,setShowPrivacy]=useState(false);
  const [legal,setLegal]=useState(null);
  const [nickname,setNickname]=useState(profile?.username||"");
  const [bio,setBio]=useState(profile?.bio||"");
  const [website,setWebsite]=useState(profile?.website||"");
  const [instagram,setInstagram]=useState(profile?.instagram||"");
  const [twitter,setTwitter]=useState(profile?.twitter||"");
  const [facebook,setFacebook]=useState(profile?.facebook||"");
  const [savingProfile,setSavingProfile]=useState(false);
  const [profileSaved,setProfileSaved]=useState(false);
  const [profileError,setProfileError]=useState(null);
  const [confirmDeleteAccount,setConfirmDeleteAccount]=useState(false);
  const [deletingAccount,setDeletingAccount]=useState(false);
  const [deleteError,setDeleteError]=useState(null);
  const [avatarUrl,setAvatarUrl]=useState(null);
  const [uploadingAvatar,setUploadingAvatar]=useState(false);
  const [avatarError,setAvatarError]=useState(null);
  const avatarInput=useRef(null);
  useEffect(()=>{ if(!profile) return; setNickname(profile.username||""); setBio(profile.bio||""); setWebsite(profile.website||""); setInstagram(profile.instagram||""); setTwitter(profile.twitter||""); setFacebook(profile.facebook||""); setAvatarUrl(profile.avatar_url||null); },[profile]);
  // Profile photo: upload to the avatars bucket, save the public URL on
  // the profile, and remove the previous photo so old files do not pile up.
  const changeAvatar=async(e)=>{
    const file=e.target.files?.[0]; e.target.value="";
    if(!file||!supabase||!user?.id) return;
    setUploadingAvatar(true); setAvatarError(null);
    try{
      const path=user.id+"/"+Date.now()+".jpg";
      const processed=await processImageFile(file,512);
      const blob=await (await fetch(processed)).blob();
      const {error:upErr}=await supabase.storage.from("avatars").upload(path,blob,{contentType:"image/jpeg"});
      if(upErr) throw upErr;
      const url=supabase.storage.from("avatars").getPublicUrl(path).data.publicUrl;
      const {data:mod,error:modErr}=await supabase.functions.invoke("moderate-post",{body:{avatar_url:url}});
      if(modErr||mod?.decision!=="approved"){ await supabase.storage.from("avatars").remove([path]); throw new Error("avatar moderation"); }
      const {error:dbErr}=await supabase.from("profiles").update({avatar_url:url}).eq("id",user.id);
      if(dbErr) throw dbErr;
      if(avatarUrl&&avatarUrl.includes("/avatars/")){
        const oldPath=avatarUrl.split("/avatars/")[1];
        if(oldPath) await supabase.storage.from("avatars").remove([decodeURIComponent(oldPath)]);
      }
      setAvatarUrl(url);
      if(onProfileSaved) onProfileSaved({avatar_url:url});
    }catch(err){ console.error("avatar upload",err); setAvatarError("That photo could not be approved. Please choose another photo."); }
    setUploadingAvatar(false);
  };
  const removeAvatar=async()=>{
    if(!supabase||!user?.id) return;
    setUploadingAvatar(true); setAvatarError(null);
    const oldUrl=avatarUrl;
    const {error}=await supabase.from("profiles").update({avatar_url:null}).eq("id",user.id);
    if(!error){
      if(oldUrl&&oldUrl.includes("/avatars/")){
        const oldPath=oldUrl.split("/avatars/")[1];
        if(oldPath) await supabase.storage.from("avatars").remove([decodeURIComponent(oldPath)]);
      }
      setAvatarUrl(null);
      if(onProfileSaved) onProfileSaved({avatar_url:null});
    } else setAvatarError("Could not remove your photo. Please try again.");
    setUploadingAvatar(false);
  };
  // Nickname change, allowed two times (12 Dec 2026). The count lives
  // on the profile, unchanged nickname does not use a change, and a
  // taken nickname is refused before anything is saved.
  const nameChangesUsed=profile?.name_changes||0;
  const nameChangesLeft=Math.max(0,2-nameChangesUsed);
  const saveProfile=async()=>{
    if(!supabase||!user?.id) return;
    setSavingProfile(true); setProfileError(null);
    const newNick=nickname.trim().replace(/^@/,"").replace(/\s+/g,"_");
    const oldNick=profile?.username||"";
    const nickChanged=newNick.toLowerCase()!==oldNick.toLowerCase();
    const updates={bio:bio||null,website:website||null,instagram:instagram||null,twitter:twitter||null,facebook:facebook||null};
    if(nickChanged){
      if(!/^[A-Za-z0-9_.]{3,30}$/.test(newNick)){ setSavingProfile(false); setProfileError("Nickname must be 3 to 30 characters, letters, numbers, dot or underscore."); return; }
      if(nameChangesLeft<=0){ setSavingProfile(false); setProfileError("You have used both nickname changes."); return; }
      const {data:taken}=await supabase.from("profiles").select("id").ilike("username",newNick).neq("id",user.id).maybeSingle();
      if(taken){ setSavingProfile(false); setProfileError("That nickname is already taken."); return; }
      updates.username=newNick;
      updates.name_changes=nameChangesUsed+1;
    }
    const {error}=await supabase.from("profiles").update(updates).eq("id",user.id);
    setSavingProfile(false);
    if(error){ console.error("save profile",error); setProfileError("Could not save your profile: "+(error.message||"please try again.")); return; }
    setEditing(false); setProfileSaved(true); setTimeout(()=>setProfileSaved(false),2500);
    if(onProfileSaved) onProfileSaved({bio,website,instagram,twitter,facebook,...(nickChanged?{username:newNick,name_changes:nameChangesUsed+1}:{})});
  };
  const deleteAccount=async()=>{
    if(!supabase) return;
    setDeletingAccount(true); setDeleteError(null);
    try{
      const {data,error:fnErr}=await supabase.functions.invoke("delete-account",{body:{}});
      if(fnErr||data?.deleted!==true) throw new Error("delete failed");
      // Sign out after deletion. The default (global) sign-out keeps the
      // local session if the server revoke fails, so fall back to a
      // local sign-out, which always clears this device. The auth
      // listener then clears the signed-in UI.
      const {error:soErr}=await supabase.auth.signOut();
      if(soErr) await supabase.auth.signOut({scope:"local"});
    }catch(e){ console.error("delete account",e); setDeleteError("Could not delete your account. Please try again."); }
    setDeletingAccount(false);
  };
  // Verification is email-based only — ShareMe never asks for ID documents.
  const [resent,setResent]=useState(false);
  const resendEmail=async()=>{
    if(!supabase||!user.email)return;
    await supabase.auth.resend({type:"signup",email:user.email});
    setResent(true);
  };
  const pi={google:"🔵",twitter:"✖",email:"✉️"};
  const pl={google:"Google",twitter:"X",email:"Email"};
  // Tappable counters: each list shows exactly what its counter counts.
  const postStatus=p=>p.mod==="rejected"?"Removed":p.mod==="pending"?"Under review":(p.expiresAt&&p.expiresAt<=Date.now())?"Expired":"Active";
  const postSnippet=p=>(p?.content||p?.link||(p?.img?"Photo post":"Post")).slice(0,90);
  const openHistoryPost=p=>{ if(p&&onOpenPost) onOpenPost(p); };
  const renderPostRow=(p,extra)=>(
    <button key={p.id} onClick={()=>openHistoryPost(p)} style={{display:"flex",gap:10,width:"100%",textAlign:"left",background:C.surface,border:`1px solid ${C.border}`,borderRadius:11,padding:"10px 12px",cursor:"pointer",color:C.text,fontFamily:"DM Sans,sans-serif"}}>
      {p.img&&<img src={p.img} alt="Post photo" loading="lazy" decoding="async" style={{width:42,height:42,borderRadius:9,objectFit:"cover",flexShrink:0}}/>}
      <span style={{flex:1,minWidth:0}}>
        <span style={{display:"block",fontSize:13,fontWeight:600,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{postSnippet(p)}</span>
        <span style={{display:"block",fontSize:11,color:C.muted,marginTop:3}}>{p.time} · {postStatus(p)} · ❤️ {p.likes||0} · 💬 {p.comments?.length||0} · 👁 {p.views||0}{extra?" · "+extra:""}</span>
      </span>
      <span style={{color:C.muted,flexShrink:0}}>›</span>
    </button>
  );
  const emptyList=msg=><div style={{fontSize:12,color:C.muted,padding:"10px 2px"}}>{msg}</div>;
  const renderCounterList=()=>{
    if(!showList) return null;
    if(showList==="reach") return (
      <div style={{fontSize:13,color:C.muted,lineHeight:1.6,padding:"4px 2px"}}>
        Choose how far each post travels with the reach slider when you post: 1 km, 5 km, 50 km, 500 km or World.
      </div>
    );
    if(showList==="comments") return (
      <div style={{display:"flex",flexDirection:"column",gap:8}}>
        <div style={{fontSize:11,color:C.muted,fontWeight:700}}>COMMENTS YOU MADE ({myComments.length})</div>
        {myComments.length===0?emptyList("You have not commented yet."):myComments.map(c=>(
          <button key={c.id} onClick={()=>c.post&&openHistoryPost(c.post)} style={{display:"block",width:"100%",textAlign:"left",background:C.surface,border:`1px solid ${C.border}`,borderRadius:11,padding:"10px 12px",cursor:c.post?"pointer":"default",color:C.text,fontFamily:"DM Sans,sans-serif"}}>
            <span style={{display:"block",fontSize:13}}>{c.text}</span>
            <span style={{display:"block",fontSize:11,color:C.muted,marginTop:3}}>{c.time} · on {c.post?postSnippet(c.post):"a post that has expired"}</span>
          </button>
        ))}
        <div style={{fontSize:11,color:C.muted,fontWeight:700,marginTop:6}}>COMMENTS ON YOUR POSTS ({statComments})</div>
        {statComments===0?emptyList("No comments on your posts yet."):myPosts.flatMap(p=>(p.comments||[]).map(c=>(
          <button key={p.id+"-"+c.id} onClick={()=>openHistoryPost(p)} style={{display:"block",width:"100%",textAlign:"left",background:C.surface,border:`1px solid ${C.border}`,borderRadius:11,padding:"10px 12px",cursor:"pointer",color:C.text,fontFamily:"DM Sans,sans-serif"}}>
            <span style={{display:"block",fontSize:13}}><b>@{c.user}</b> {c.text}</span>
            <span style={{display:"block",fontSize:11,color:C.muted,marginTop:3}}>{c.time} · on {postSnippet(p)}</span>
          </button>
        )))}
      </div>
    );
    const list = showList==="active" ? activePosts
      : showList==="likes" ? [...myPosts].sort((a,b)=>(b.likes||0)-(a.likes||0))
      : showList==="views" ? [...myPosts].sort((a,b)=>(b.views||0)-(a.views||0))
      : myPosts;
    if(list.length===0) return emptyList(showList==="active"?"No active posts right now. Your expired posts are still under Posts shared.":"You have not posted yet.");
    return (
      <div style={{display:"flex",flexDirection:"column",gap:8}}>
        {list.map(p=>renderPostRow(p,showList==="likes"&&likesReceived.filter(l=>l.postId===p.id).length?("liked by "+likesReceived.filter(l=>l.postId===p.id).map(l=>"@"+l.user).join(", ")):null))}
      </div>
    );
  };
  // The privacy screen was never rendered — the button set showPrivacy but nothing opened.
  if(showPrivacy) return <PrivacySettingsScreen tier={tier} privacySettings={privacySettings} onUpdate={onPrivacyUpdate} onBack={()=>setShowPrivacy(false)}/>;
  if(legal) return <LegalScreen doc={legal} onBack={()=>setLegal(null)}/>;
  return (
    <div style={{padding:"18px 14px 100px"}}>
      {/* Card */}
      <div style={{background:C.card,border:`1px solid ${t.color}44`,borderRadius:18,padding:20,marginBottom:14,boxShadow:`0 0 28px ${t.color}22`}}>
        <div style={{display:"flex",alignItems:"flex-start",gap:14,marginBottom:14}}>
          <div style={{flexShrink:0,display:"flex",flexDirection:"column",alignItems:"center",gap:5}}>
            <div style={{position:"relative",width:66,height:66}}>
              <Av av={user.name.slice(0,2).toUpperCase()} avatar={avatarUrl} style={{width:66,height:66,borderRadius:18,background:`linear-gradient(135deg,${t.color},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:24,fontWeight:700,fontFamily:"Syne,sans-serif",boxShadow:`0 4px 18px ${t.color}55`}}/>
              <button onClick={()=>avatarInput.current?.click()} disabled={uploadingAvatar} title="Change photo" style={{position:"absolute",bottom:-4,right:-4,width:24,height:24,borderRadius:"50%",background:C.surface,border:`1px solid ${C.border}`,cursor:"pointer",fontSize:11,display:"flex",alignItems:"center",justifyContent:"center",padding:0}}>📷</button>
              <input ref={avatarInput} type="file" accept="image/*" onChange={changeAvatar} style={{display:"none"}}/>
            </div>
            {uploadingAvatar
              ?<span style={{fontSize:10,color:C.muted}}>Uploading…</span>
              :avatarUrl
                ?<button onClick={removeAvatar} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:10,padding:0}}>Remove photo</button>
                :<button onClick={()=>avatarInput.current?.click()} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:10,padding:0}}>Add photo</button>}
            {avatarError&&<div style={{fontSize:10,color:"#ff8fa0",maxWidth:66,textAlign:"center"}}>{avatarError}</div>}
          </div>
          <div style={{flex:1}}>
            <div style={{display:"flex",alignItems:"center",gap:7,flexWrap:"wrap"}}>
              <span style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:18}}>{user.name}</span>
              {user.emailConfirmed&&<span style={{background:"rgba(61,220,132,.15)",color:C.green,border:"1px solid rgba(61,220,132,.3)",borderRadius:5,padding:"1px 7px",fontSize:10,fontWeight:700}}>✓ Verified</span>}
            </div>
            <div style={{color:C.muted,fontSize:12,marginTop:2,display:"flex",alignItems:"center",gap:5}}><span>{pi[user.provider]||"👤"}</span><span>via {pl[user.provider]||"Social"}</span></div>
          </div>
          <div style={{display:"flex",gap:6,flexShrink:0}}>
            {editing&&<button onClick={()=>{setNickname(profile?.username||"");setBio(profile?.bio||"");setWebsite(profile?.website||"");setInstagram(profile?.instagram||"");setTwitter(profile?.twitter||"");setFacebook(profile?.facebook||"");setProfileError(null);setEditing(false);}} disabled={savingProfile} style={{background:"none",border:`1px solid ${C.border}`,borderRadius:8,padding:"5px 10px",cursor:"pointer",color:C.muted,fontSize:11,fontFamily:"Syne,sans-serif",fontWeight:600}}>Cancel</button>}
            <button onClick={()=>{editing?saveProfile():setEditing(true);}} disabled={savingProfile} style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:8,padding:"5px 10px",cursor:"pointer",color:C.muted,fontSize:11,fontFamily:"Syne,sans-serif",fontWeight:600}}>{editing?(savingProfile?"Saving…":"Save"):"Edit"}</button>
          </div>
        </div>
        {editing?(
          <div style={{display:"flex",flexDirection:"column",gap:9}}>
            <Inp placeholder="@nickname" value={nickname} onChange={e=>setNickname(e.target.value)} disabled={nameChangesLeft<=0}/>
            <div style={{fontSize:11,color:C.muted,marginTop:-4}}>{nameChangesLeft>0?`Letters, numbers, dot or underscore, 3 to 30 characters. Spaces become underscores. Nickname can be changed ${nameChangesLeft} more ${nameChangesLeft===1?"time":"times"} (2 total).`:"Both nickname changes used."}</div>
            <Inp textarea rows={2} placeholder="Bio…" value={bio} onChange={e=>setBio(e.target.value)}/>
            <label style={{fontSize:11,color:C.muted,fontWeight:700}}>🌐 Website</label><Inp placeholder="🌐 Website, e.g. example.com" value={website} onChange={e=>setWebsite(e.target.value)}/>
            <label style={{fontSize:11,color:C.muted,fontWeight:700}}>📸 Instagram username only</label><Inp placeholder="📸 Instagram username only, e.g. @yourname" value={instagram} onChange={e=>setInstagram(e.target.value)}/>
            <label style={{fontSize:11,color:C.muted,fontWeight:700}}>✖ X username only</label><Inp placeholder="✖ X username only, e.g. @yourname" value={twitter} onChange={e=>setTwitter(e.target.value)}/>
            <label style={{fontSize:11,color:C.muted,fontWeight:700}}>🔷 Facebook username or profile link</label><Inp placeholder="🔷 Facebook username or profile link" value={facebook} onChange={e=>setFacebook(e.target.value)}/>
            {profileSaved&&<div style={{fontSize:11,color:C.green,marginTop:4}}>Saved ✓</div>}
            {profileError&&<div style={{fontSize:11,color:"#ff8fa0",marginTop:4}}>{profileError}</div>}
          </div>
        ):(
          <div>
            {bio&&<p style={{fontSize:13,color:C.muted,lineHeight:1.6,marginBottom:8}}>{bio}</p>}
            <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
              <SocialChip href={socialUrl("website",website)} label="🌐 Website" color={C.blue}/>
              <SocialChip href={socialUrl("instagram",instagram)} label={`📸 @${String(instagram).replace(/^@/,"")}`} color="#e1306c"/>
              <SocialChip href={socialUrl("twitter",twitter)} label={`✖ @${String(twitter).replace(/^@/,"")}`} color={C.text}/>
              <SocialChip href={socialUrl("facebook",facebook)} label="🔷 Facebook" color="#1877F2"/>
            </div>
          </div>
        )}
      </div>

      {/* Stats grid — every counter is tappable and lists what it counts.
          Posts shared is all-time, including expired posts. */}
      <div style={{marginBottom:14}}>
        <div style={{fontSize:11,color:C.muted,fontWeight:600,marginBottom:8}}>YOUR STATS · TAP A COUNTER TO SEE IT</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:9}}>
          {[
            {key:"posts",   icon:"📝",label:"Posts shared",   value:String(statPosts),   color:t.color},
            {key:"likes",   icon:"❤️",label:"Total likes",    value:String(statLikes),   color:C.accent},
            {key:"comments",icon:"💬",label:"Comments",        value:String(statComments),color:C.purple},
            {key:"views",   icon:"👁", label:"Total views",    value:String(statViews),   color:C.blue},
            {key:"reach",   icon:"◉", label:"Max reach (slider)",      value:"World", color:C.green},
            {key:"active",  icon:"⚡",label:"Active posts",   value:String(activePosts.length), color:C.orange},
          ].map(s=>(
            <button key={s.key} onClick={()=>setShowList(showList===s.key?null:s.key)} style={{background:C.card,border:`1px solid ${showList===s.key?s.color:C.border}`,borderRadius:13,padding:"13px 14px",display:"flex",alignItems:"center",gap:11,cursor:"pointer",textAlign:"left",fontFamily:"DM Sans,sans-serif"}}>
              <div style={{width:36,height:36,borderRadius:10,background:`${s.color}15`,border:`1px solid ${s.color}33`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,flexShrink:0}}>{s.icon}</div>
              <div style={{minWidth:0,flex:1}}>
                <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:16,color:s.color,lineHeight:1}}>{s.value}</div>
                <div style={{color:C.muted,fontSize:11,marginTop:3}}>{s.label}</div>
              </div>
              <span style={{color:C.muted,fontSize:12,flexShrink:0}}>{showList===s.key?"▾":"›"}</span>
            </button>
          ))}
        </div>
        {showList&&<div style={{marginTop:10,background:C.card,border:`1px solid ${C.border}`,borderRadius:13,padding:"12px"}}>{renderCounterList()}</div>}
      </div>

      {/* Daily share counter */}
      <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:12,padding:"12px 14px",marginBottom:14}}>
        <div style={{display:"flex",justifyContent:"space-between",marginBottom:6}}><span style={{fontSize:12,color:C.muted}}>Daily shares used</span><span style={{fontSize:12,color:t.ds===Infinity||sharesUsed<t.ds*0.8?C.green:C.accent,fontWeight:600}}>{t.ds===Infinity?"∞ Unlimited":`${sharesUsed} / ${t.ds}`}</span></div>
        {t.ds!==Infinity&&<div style={{height:4,background:C.border,borderRadius:2,overflow:"hidden"}}><div style={{height:"100%",borderRadius:2,background:sharesUsed/t.ds>.8?C.accent:C.green,width:`${Math.min(100,(sharesUsed/t.ds)*100)}%`,transition:"width .3s"}}/></div>}
        <div style={{fontSize:11,color:C.muted,marginTop:6}}>Char limit per post: <span style={{color:t.color,fontWeight:600}}>{t.cl.toLocaleString()} chars</span></div>
      </div>

      {/* Verification — email only, no ID documents */}
      <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:12,padding:"14px",marginBottom:14}}>
        <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,marginBottom:4,display:"flex",alignItems:"center",gap:7}}>
          Account Verification {user.emailConfirmed&&<span style={{color:C.green,fontSize:12}}>✓ Verified</span>}
        </div>
        {user.emailConfirmed?(
          <div style={{color:C.muted,fontSize:12,lineHeight:1.6}}>Your email is confirmed, so your account is verified. ShareMe never asks for ID documents or photos of them.</div>
        ):(
          <>
            <div style={{color:C.muted,fontSize:12,marginBottom:12,lineHeight:1.6}}>Your email is not confirmed yet. Confirm it from the email we sent you to get the verified checkmark. We never ask for ID documents.</div>
            <Btn onClick={resendEmail} style={{width:"100%",padding:10,fontSize:12}}>{resent?"Confirmation email sent ✓":"Resend confirmation email"}</Btn>
          </>
        )}
      </div>

      <button onClick={()=>setShowPrivacy(true)} style={{width:"100%",padding:13,borderRadius:11,background:C.card,border:`1px solid ${C.teal}`,color:C.teal,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",gap:8,marginBottom:10}}>
        👻 Location Privacy Settings
      </button>
      {isAdmin&&<button onClick={onOpenModeration} style={{width:"100%",padding:13,borderRadius:11,background:C.card,border:`1px solid ${C.accent}`,color:C.accent,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",gap:8,marginBottom:10}}>
        🛡 Moderation {openReportCount>0?`· ${openReportCount} open`:""}
      </button>}
      <button onClick={onExportData} style={{width:"100%",padding:13,borderRadius:11,background:C.card,border:`1px solid ${C.border}`,color:C.text,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",gap:8,marginBottom:10}}>
        ⬇ Download my data
      </button>
      {exportState&&<div style={{fontSize:11,color:C.muted,textAlign:"center",marginBottom:10}}>{exportState}</div>}
      <div style={{display:"flex",gap:9,marginBottom:10}}>
        <button onClick={()=>setLegal("terms")} style={{flex:1,padding:12,borderRadius:11,background:C.card,border:`1px solid ${C.border}`,color:C.text,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13,cursor:"pointer"}}>📄 Terms of Service</button>
        <button onClick={()=>setLegal("privacy")} style={{flex:1,padding:12,borderRadius:11,background:C.card,border:`1px solid ${C.border}`,color:C.text,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13,cursor:"pointer"}}>🔒 Privacy Policy</button>
      </div>
      <div style={{display:"flex",gap:9,marginTop:10}}>
        <button onClick={async()=>{ if(onSignOut) await onSignOut(); else if(supabase) await supabase.auth.signOut({scope:"local"}); }} style={{flex:1,padding:12,borderRadius:11,background:C.card,border:`1px solid ${C.border}`,color:C.text,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13,cursor:"pointer"}}>🚪 Sign out</button>
      </div>
      <div style={{marginTop:10}}>
        {!confirmDeleteAccount
          ?<button onClick={()=>setConfirmDeleteAccount(true)} style={{width:"100%",padding:12,borderRadius:11,background:"none",border:"1px solid rgba(255,77,109,.4)",color:"#ff8fa0",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13,cursor:"pointer"}}>Delete my account</button>
          :<div style={{background:"rgba(255,77,109,.08)",border:"1px solid rgba(255,77,109,.4)",borderRadius:11,padding:14}}>
            <div style={{fontSize:13,fontWeight:700,marginBottom:4}}>Delete your account?</div>
            <div style={{fontSize:12,color:C.muted,lineHeight:1.6,marginBottom:12}}>This permanently removes your account, your posts, comments and likes. This cannot be undone.</div>
            <div style={{display:"flex",gap:9}}>
              <button onClick={deleteAccount} disabled={deletingAccount} style={{flex:1,background:"#ff4d6d",border:"none",borderRadius:10,padding:"10px 0",cursor:"pointer",color:"#fff",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}>{deletingAccount?"Deleting…":"Yes, delete it"}</button>
              <button onClick={()=>setConfirmDeleteAccount(false)} style={{flex:1,background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 0",cursor:"pointer",color:C.muted,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}>Cancel</button>
            </div>
            {deleteError&&<div style={{fontSize:11,color:"#ff8fa0",marginTop:10,lineHeight:1.5}}>{deleteError}</div>}
          </div>}
      </div>
    </div>
  );
}

// Time formatting, at module level so every screen can use it (including
// ModerationScreen, which lives outside App). It used to be defined inside
// App, which crashed the moderation list the moment a report rendered.
const timeAgo = ts => {
  if(!ts) return "just now";
  const s = Math.floor((Date.now() - new Date(ts).getTime()) / 1000);
  if(s < 60) return "just now";
  if(s < 3600) return Math.floor(s / 60) + "m ago";
  if(s < 86400) return Math.floor(s / 3600) + "h ago";
  return Math.floor(s / 86400) + "d ago";
};

// Share a post from anywhere (feed card, world card, detail): the system
// share sheet when available, otherwise copy the link to the clipboard.
// The share always carries a direct link to the post:
// https://tarekoe1-dot.github.io/shareme-app/?post=<post id>
// Returns "shared", "copied" or null (dismissed / unavailable).
const postShareUrl=post=>`${window.location.origin}${window.location.pathname}?post=${post.id}`;
const doShare=async post=>{
  const url=postShareUrl(post);
  const text=((post.content||"").slice(0,120)+(post.link?" "+post.link:"")+" — via ShareMe").trim();
  try{
    if(navigator.share){ await navigator.share({title:"ShareMe",text,url}); return "shared"; }
    if(navigator.clipboard){ await navigator.clipboard.writeText(url); return "copied"; }
  }catch(e){ /* share sheet dismissed */ }
  return null;
};

// ─── PUBLIC POST PREVIEW ──────────────────────────────────────
// What a visitor who is NOT signed in sees when they open a shared
// post link (?post=<id>). Read-only: just this one post — photo, text,
// author, category and time — plus Sign in / Create an account.
// No feed, map, chat, other posts, likes or comments, and no way to
// interact with the post. A missing, expired, removed or still-pending
// post shows "This post is no longer available" with the same sign-in
// buttons. Anon reads work because the posts/profiles policies allow
// everyone to read approved, unexpired posts and all profiles.
function PublicPostPreview({state, post, onSignIn}) {
  const cat=post?gC(post.cat):null;
  const cta=(
    <div style={{marginTop:22}}>
      <button onClick={()=>onSignIn&&onSignIn("login")} style={{width:"100%",padding:13,border:"none",borderRadius:12,background:C.accent,cursor:"pointer",color:"#fff",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,marginBottom:9}}>Sign in</button>
      <button onClick={()=>onSignIn&&onSignIn("signup")} style={{width:"100%",padding:13,border:`1px solid ${C.border}`,borderRadius:12,background:C.card,cursor:"pointer",color:C.text,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14}}>Create an account</button>
      <div style={{textAlign:"center",color:C.muted,fontSize:12,marginTop:14,lineHeight:1.6}}>Sign in to like, comment and see more on ShareMe.</div>
    </div>
  );
  return (
    <div style={{minHeight:"100dvh",background:C.bg,display:"flex",justifyContent:"center"}}>
      <div style={{width:"100%",maxWidth:480,padding:"18px 16px 40px"}}>
        <div style={{textAlign:"center",padding:"10px 0 20px"}}>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:24,letterSpacing:-1}}>share<span style={{color:C.accent}}>me</span></div>
          <div style={{color:C.muted,fontSize:12,marginTop:4}}>Someone shared a post with you</div>
        </div>
        {state==="loading"&&<div style={{textAlign:"center",color:C.muted,fontSize:13,padding:"40px 0"}}>Loading post…</div>}
        {state==="gone"&&(
          <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:16,padding:"34px 20px",textAlign:"center"}}>
            <div style={{fontSize:40,marginBottom:12}}>◎</div>
            <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:18,marginBottom:6}}>This post is no longer available</div>
            <div style={{color:C.muted,fontSize:13,lineHeight:1.6}}>It may have expired or been removed.</div>
            {cta}
          </div>
        )}
        {state==="ready"&&post&&(
          <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:16,overflow:"hidden"}}>
            <div style={{padding:"13px 14px 10px",display:"flex",alignItems:"center",gap:10}}>
              <Av av={post.av} avatar={post.avatar} style={{width:40,height:40,borderRadius:12,flexShrink:0,background:`linear-gradient(135deg,${cat?.color||C.accent},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:13,fontWeight:700}}/>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:14,fontWeight:600}}>@{post.user}</div>
                <div style={{display:"flex",gap:6,alignItems:"center",marginTop:2}}><span style={{color:C.muted,fontSize:11}}>{post.time}</span><CatBadge id={post.cat}/></div>
              </div>
            </div>
            {post.img&&<div style={{margin:"0 14px 12px",borderRadius:14,overflow:"hidden"}}><img src={post.img} alt={`Photo shared by ${post.user||"ShareMe user"}`} loading="lazy" decoding="async" style={{width:"100%",display:"block",maxHeight:300,objectFit:"cover"}}/></div>}
            <div style={{padding:"0 16px 14px"}}>
              <p style={{fontSize:15,lineHeight:1.65,marginBottom:8}}>{post.content}</p>
              {post.tags?.map(t=><span key={t} style={{display:"inline-block",background:"rgba(255,255,255,.05)",border:`1px solid ${C.border}`,borderRadius:5,padding:"3px 9px",fontSize:12,color:C.accent,fontWeight:700,marginRight:4,marginBottom:4}}>#{t}</span>)}
              {post.link?<PostLink link={post.link}/>:<ContentLinks text={post.content}/>}
              <div style={{display:"flex",gap:16,marginTop:12,padding:"10px 0 2px",borderTop:`1px solid ${C.border}`}}>
                <span style={{fontSize:12,color:C.muted}}>👁 {post.views||0}</span>
                <span style={{fontSize:12,color:C.muted}}>❤️ {post.likes||0}</span>
                <span style={{fontSize:12,color:C.muted}}>💬 {post.comments?.length||0}</span>
              </div>
            </div>
          </div>
        )}
        {state==="ready"&&post&&cta}
      </div>
    </div>
  );
}

// ─── MODERATION SCREEN ────────────────────────────────────────
// Admin-only: review reported posts, dismiss the report or remove the post.
// Only the app owner has is_admin=true (set in the database), so ordinary
// users never see this screen and cannot read other people's reports.
function ModerationScreen({onBack,onPostRemoved,onCountChange}) {
  const [reports,setReports]=useState([]);
  const [held,setHeld]=useState([]); // posts waiting on the automatic check
  const [loading,setLoading]=useState(true);
  const [filter,setFilter]=useState("open"); // open | resolved | held
  const [error,setError]=useState(null);
  const [confirmRemove,setConfirmRemove]=useState(null);
  const load=async()=>{
    setLoading(true); setError(null);
    const {data:heldRows}=await supabase.from("posts").select("id,user_id,content,image_url,category,created_at,moderation_reason").eq("moderation_status","pending").order("created_at",{ascending:false}).limit(100);
    const heldList=heldRows||[];
    const heldAuthors=[...new Set(heldList.map(p=>p.user_id))];
    let heldNames={};
    if(heldAuthors.length){
      const {data:profs}=await supabase.from("profiles").select("id,username,display_name").in("id",heldAuthors);
      heldNames=Object.fromEntries((profs||[]).map(p=>[p.id,p.username||p.display_name||"Someone"]));
    }
    setHeld(heldList.map(p=>({...p,authorName:heldNames[p.user_id]||"Someone"})));
    let {data,error}=await supabase.rpc("admin_report_queue",{p_status:null,p_limit:100});
    if(error){ const legacy=await supabase.from("reports").select("id,reporter_id,post_id,reason,status,created_at").order("created_at",{ascending:false}).limit(100); data=legacy.data; error=legacy.error; }
    if(error){ console.error("load reports",error); setError("Could not load reports: "+(error.message||"please try again.")); setLoading(false); return; }
    const rows=data||[];
    const postIds=[...new Set(rows.map(r=>r.post_id).filter(Boolean))];
    let postsById={};
    if(postIds.length){
      const {data:posts}=await supabase.from("posts").select("id,user_id,content,image_url,category,created_at").in("id",postIds);
      postsById=Object.fromEntries((posts||[]).map(p=>[p.id,p]));
    }
    const personIds=[...new Set([...rows.map(r=>r.reporter_id),...rows.map(r=>r.reported_user_id),...Object.values(postsById).map(p=>p.user_id)].filter(Boolean))];
    let names={};
    if(personIds.length){
      const {data:profs}=await supabase.from("profiles").select("id,username,display_name").in("id",personIds);
      names=Object.fromEntries((profs||[]).map(p=>[p.id,p.username||p.display_name||"Someone"]));
    }
    setReports(rows.map(r=>({...r,post:postsById[r.post_id]||null,reporterName:names[r.reporter_id]||"Someone",authorName:names[r.reported_user_id]||(postsById[r.post_id]?names[postsById[r.post_id].user_id]||"Someone":"(removed)")})));
    setLoading(false);
    if(onCountChange) onCountChange(rows.filter(r=>r.status==="open").length);
  };
  useEffect(()=>{ load(); },[]);
  const setStatus=async(r,status)=>{
    let {error}=await supabase.rpc("admin_review_report",{p_report_id:r.id,p_status:status,p_note:null});
    if(error){ const legacy=await supabase.from("reports").update({status}).eq("id",r.id); error=legacy.error; }
    if(error){ setError("Could not update the report: "+(error.message||"please try again.")); return; }
    load();
  };
  const removePost=async(r)=>{
    if(!r.post_id) return;
    // Resolve every open report on this post first, so the moderation record
    // survives the removal instead of being deleted with the post.
    await supabase.from("reports").update({status:"resolved"}).eq("post_id",r.post_id).eq("status","open");
    const {error}=await supabase.from("posts").delete().eq("id",r.post_id);
    if(error){ setError("Could not remove the post: "+(error.message||"please try again.")); return; }
    if(onPostRemoved) onPostRemoved(r.post_id);
    await supabase.from("reports").update({status:"resolved"}).eq("id",r.id);
    setConfirmRemove(null);
    load();
  };
  const setModStatus=async(postId,status)=>{
    const {error}=await supabase.from("posts").update({moderation_status:status}).eq("id",postId);
    if(error){ setError("Could not update the post: "+(error.message||"please try again.")); return; }
    if(status==="rejected"&&onPostRemoved) onPostRemoved(postId);
    load();
  };
  const shown=reports.filter(r=>filter==="open"?r.status==="open":r.status!=="open");
  const openCount=reports.filter(r=>r.status==="open").length;
  return(
    <div style={{padding:"18px 14px 100px"}}>
      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:6}}>
        <button onClick={onBack} style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:9,width:32,height:32,cursor:"pointer",color:C.text,fontSize:15}}>←</button>
        <div style={{flex:1}}>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:20}}>Moderation</div>
          <div style={{color:C.muted,fontSize:12}}>Reports · {openCount} open · {held.length} held</div>
        </div>
      </div>
      <div style={{display:"flex",background:C.surface,borderRadius:11,padding:3,border:`1px solid ${C.border}`,margin:"14px 0"}}>
        {[["open",`Open (${openCount})`],["resolved","Resolved"],["held",`Held (${held.length})`]].map(([id,label])=>(
          <button key={id} onClick={()=>setFilter(id)} style={{flex:1,padding:"9px 0",border:"none",cursor:"pointer",borderRadius:9,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:12,background:filter===id?C.accent:"transparent",color:filter===id?"white":C.muted}}>{label}</button>
        ))}
      </div>
      {error&&<div onClick={()=>setError(null)} style={{background:"rgba(255,77,109,.12)",border:"1px solid rgba(255,77,109,.4)",borderRadius:11,padding:"11px 13px",fontSize:12,color:"#ff9aab",cursor:"pointer",lineHeight:1.5,marginBottom:12}}>⚠️ {error} Tap to dismiss.</div>}
      {filter==="held"&&(loading?<div style={{textAlign:"center",color:C.muted,padding:"30px 0",fontSize:13}}>Loading held posts…</div>
      :held.length===0?<div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:12,padding:"20px 15px",textAlign:"center"}}>
        <div style={{fontSize:24,marginBottom:8}}>⏳</div>
        <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,marginBottom:4}}>Nothing held</div>
        <div style={{color:C.muted,fontSize:12,lineHeight:1.6}}>Posts the automatic check could not decide on will wait here for your call.</div>
      </div>
      :<div style={{display:"flex",flexDirection:"column",gap:10}}>
        {held.map(p=>(
          <div key={p.id} style={{background:C.card,border:`1px solid ${C.gold}`,borderRadius:13,padding:"13px 14px"}}>
            <div style={{fontSize:13,lineHeight:1.55,marginBottom:8}}>{p.content}</div>
            {p.image_url&&<img src={p.image_url} alt="Post photo for moderation" loading="lazy" decoding="async" style={{width:"100%",borderRadius:9,marginBottom:8,display:"block"}}/>}
            <div style={{fontSize:11,color:C.muted,lineHeight:1.7,marginBottom:10}}>
              By @{p.authorName} · {p.category||""} · {timeAgo(p.created_at)}<br/>
              {p.moderation_reason?<>Held because: <span style={{color:C.text}}>{p.moderation_reason}</span><br/></>:null}
              Status: <span style={{color:C.gold}}>held for review</span>
            </div>
            <div style={{display:"flex",gap:9}}>
              <button onClick={()=>setModStatus(p.id,"approved")} style={{flex:1,background:"rgba(61,220,132,.12)",border:"1px solid rgba(61,220,132,.4)",borderRadius:9,padding:"9px 0",cursor:"pointer",color:C.green,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:12}}>Approve — publish it</button>
              <button onClick={()=>setModStatus(p.id,"rejected")} style={{flex:1,background:"rgba(255,77,109,.12)",border:"1px solid rgba(255,77,109,.4)",borderRadius:9,padding:"9px 0",cursor:"pointer",color:"#ff8fa0",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:12}}>Reject — remove it</button>
            </div>
          </div>
        ))}
      </div>)}
      {filter!=="held"&&(loading?<div style={{textAlign:"center",color:C.muted,padding:"30px 0",fontSize:13}}>Loading reports…</div>
      :shown.length===0?<div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:12,padding:"20px 15px",textAlign:"center"}}>
        <div style={{fontSize:24,marginBottom:8}}>🛡</div>
        <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,marginBottom:4}}>{filter==="open"?"No open reports":"Nothing resolved yet"}</div>
        <div style={{color:C.muted,fontSize:12,lineHeight:1.6}}>{filter==="open"?"When someone reports a post, it will show up here for review.":"Dismissed reports and removed posts will show up here."}</div>
      </div>
      :<div style={{display:"flex",flexDirection:"column",gap:10}}>
        {shown.map(r=>(
          <div key={r.id} style={{background:C.card,border:`1px solid ${r.status==="open"?C.aG:C.border}`,borderRadius:13,padding:"13px 14px"}}>
            <div style={{fontSize:11,color:C.accent,fontWeight:700,marginBottom:5,textTransform:"uppercase"}}>{(r.target_type||"post").replace(/_/g," ")}</div><div style={{fontSize:13,lineHeight:1.55,marginBottom:8}}>{r.snapshot_text||r.post?.content||"(content removed)"}</div>{r.details&&<div style={{fontSize:12,color:C.muted,marginBottom:8}}>Details: {r.details}</div>}
            {r.post?.image_url&&<img src={r.post.image_url} alt="Reported post photo" loading="lazy" decoding="async" style={{width:"100%",borderRadius:9,marginBottom:8,display:"block"}}/>}
            <div style={{fontSize:11,color:C.muted,lineHeight:1.7,marginBottom:10}}>
              By @{r.authorName} · {r.post?.category||""} · {timeAgo(r.post?.created_at||r.created_at)}<br/>
              Reported by @{r.reporterName} · {timeAgo(r.created_at)}<br/>
              Reason: <span style={{color:C.text}}>{r.reason}</span> · Status: <span style={{color:r.status==="open"?C.accent:C.muted}}>{r.status}</span>
            </div>
            {r.status==="open"&&<div style={{display:"flex",gap:9}}>
              <button onClick={()=>setStatus(r,"dismissed")} style={{flex:1,background:C.surface,border:`1px solid ${C.border}`,borderRadius:9,padding:"9px 0",cursor:"pointer",color:C.muted,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:12}}>Dismiss</button>
              {r.post_id&&(confirmRemove===r.id
                ?<button onClick={()=>removePost(r)} style={{flex:1,background:"#ff4d6d",border:"none",borderRadius:9,padding:"9px 0",cursor:"pointer",color:"#fff",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:12}}>Tap again to remove post</button>
                :<button onClick={()=>setConfirmRemove(r.id)} style={{flex:1,background:"rgba(255,77,109,.12)",border:"1px solid rgba(255,77,109,.4)",borderRadius:9,padding:"9px 0",cursor:"pointer",color:"#ff8fa0",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:12}}>Remove post</button>)}
              {!r.post_id&&<button onClick={()=>setStatus(r,"resolved")} style={{flex:1,background:"rgba(61,220,132,.12)",border:"1px solid rgba(61,220,132,.4)",borderRadius:9,padding:"9px 0",cursor:"pointer",color:C.green,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:12}}>Resolve</button>}
            </div>}
          </div>
        ))}
      </div>)}
    </div>
  );
}

// ─── METRICS SCREEN ───────────────────────────────────────────
function MetricsScreen({tier}) {
  const t=gT(tier);
  const tv=MY_METRICS.reduce((a,p)=>a+p.views,0),tl=MY_METRICS.reduce((a,p)=>a+p.likes,0),tc=MY_METRICS.reduce((a,p)=>a+p.comments,0),tk=MY_METRICS.reduce((a,p)=>a+p.clicks,0);
  const stats=[{l:"Views",v:tv,i:"👁",c:C.blue},{l:"Likes",v:tl,i:"❤️",c:C.accent},{l:"Comments",v:tc,i:"💬",c:C.purple},{l:"Clicks",v:tk,i:"🔗",c:C.teal}];
  return (
    <div style={{padding:"18px 14px 100px"}}>
      <div style={{marginBottom:18}}><div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:20,marginBottom:3}}>Analytics</div><div style={{color:C.muted,fontSize:12,display:"flex",alignItems:"center",gap:7}}>Content performance · <TBadge id={tier}/></div></div>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:18}}>
        {stats.map(s=><div key={s.l} style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:14,padding:"14px 13px",position:"relative",overflow:"hidden"}}><div style={{position:"absolute",top:-7,right:-7,fontSize:34,opacity:.06}}>{s.i}</div><div style={{fontSize:18,marginBottom:5}}>{s.i}</div><div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:22,color:s.c}}>{s.v}</div><div style={{color:C.muted,fontSize:11,marginTop:2}}>{s.l}</div></div>)}
      </div>
      <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:16,padding:16,marginBottom:14}}>
        <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,marginBottom:14,display:"flex",alignItems:"center",gap:7}}><span style={{color:C.teal}}>◉</span> Reach per Post</div>
        {MY_METRICS.map((p,i)=>{const pct=t.r===Infinity?90:Math.min(98,(p.reach/t.r)*100);const col=pct>80?C.accent:pct>50?C.gold:C.teal;return(
          <div key={p.id} style={{marginBottom:i<MY_METRICS.length-1?16:0}}>
            <div style={{display:"flex",justifyContent:"space-between",marginBottom:5}}><span style={{fontSize:12,maxWidth:"65%",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{p.content}</span><span style={{fontSize:11,color:col,fontWeight:700,fontFamily:"Syne,sans-serif"}}>{p.reach}km</span></div>
            <div style={{height:4,background:C.border,borderRadius:2,overflow:"hidden"}}><div style={{height:"100%",borderRadius:2,background:`linear-gradient(90deg,${col},${col}88)`,width:`${pct}%`,transition:"width 1.2s cubic-bezier(.4,0,.2,1)"}}/></div>
            <div style={{display:"flex",gap:12,marginTop:4}}><span style={{fontSize:10,color:C.muted}}>👁 {p.views}</span><span style={{fontSize:10,color:C.muted}}>❤️ {p.likes}</span><span style={{fontSize:10,color:C.muted}}>🔗 {p.clicks} clicks</span><span style={{fontSize:10,color:C.muted,marginLeft:"auto"}}>{p.time}</span></div>
          </div>
        );})}
      </div>
    </div>
  );
}

// ─── PRIVACY SETTINGS SCREEN ─────────────────────────────────
function PrivacySettingsScreen({tier,privacySettings,onUpdate,onBack}) {
  const t=gT(tier);
  const embedChoice=useEmbedChoice();
  const [settings,setSettings]=useState(privacySettings);
  const save=key=>val=>{
    const updated={...settings,[key]:val};
    setSettings(updated);
    onUpdate(updated);
  };

  const Toggle=({value,onChange})=>(
    <div onClick={()=>onChange(!value)} style={{width:44,height:26,borderRadius:13,background:value?C.green:C.border,cursor:"pointer",position:"relative",transition:"background .25s",flexShrink:0}}>
      <div style={{position:"absolute",top:3,left:value?22:3,width:20,height:20,borderRadius:"50%",background:"white",transition:"left .25s",boxShadow:"0 1px 4px rgba(0,0,0,.3)"}}/>
    </div>
  );

  const Row=({icon,title,desc,value,onChange,warn})=>(
    <div style={{background:C.card,border:`1px solid ${warn&&value?C.accent:C.border}`,borderRadius:13,padding:"14px 15px",marginBottom:10,transition:"border-color .2s"}}>
      <div style={{display:"flex",alignItems:"center",gap:12}}>
        <div style={{width:38,height:38,borderRadius:11,background:warn&&value?C.aS:C.surface,border:`1px solid ${warn&&value?C.accent:C.border}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:17,flexShrink:0,transition:"all .2s"}}>{icon}</div>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontSize:13,fontWeight:600,marginBottom:2}}>{title}</div>
          <div style={{fontSize:11,color:C.muted,lineHeight:1.5}}>{desc}</div>
        </div>
        <Toggle value={value} onChange={onChange}/>
      </div>
      {warn&&value&&(
        <div style={{marginTop:10,paddingTop:10,borderTop:`1px solid ${C.accent}22`,fontSize:11,color:C.accent,display:"flex",gap:7,alignItems:"flex-start"}}>
          <span style={{flexShrink:0}}>⚠️</span>
          <span>{warn}</span>
        </div>
      )}
    </div>
  );

  return(
    <div style={{padding:"18px 14px 100px"}}>
      {/* Header */}
      <div style={{display:"flex",alignItems:"center",gap:11,marginBottom:20}}>
        <button onClick={onBack} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:20,padding:"0 4px",display:"flex",alignItems:"center"}}>←</button>
        <div>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:20}}>Location Privacy</div>
          <div style={{color:C.muted,fontSize:12,marginTop:2}}>You are invisible by default · control what you share</div>
        </div>
      </div>

      {/* Ghost mode explainer */}
      <div style={{background:`linear-gradient(135deg,rgba(61,220,132,.08),rgba(61,220,132,.03))`,border:"1px solid rgba(61,220,132,.2)",borderRadius:14,padding:"13px 15px",marginBottom:20,display:"flex",gap:11,alignItems:"flex-start"}}>
        <span style={{fontSize:22,flexShrink:0}}>👻</span>
        <div>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13,color:C.green,marginBottom:4}}>Ghost Mode is always on by default</div>
          <div style={{fontSize:12,color:C.muted,lineHeight:1.6}}>
            Browsing the feed and map <b style={{color:C.text}}>never reveals your position</b> to anyone. Your GPS is used only on your device to determine what's nearby. You become visible only when you choose to share a post or turn on Free to Chat.
          </div>
        </div>
      </div>

      {/* Default post location */}
      <div style={{fontSize:11,color:C.muted,fontWeight:600,marginBottom:8}}>DEFAULT POST LOCATION ANCHOR</div>
      <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:13,overflow:"hidden",marginBottom:16}}>
        {LOC_ZONES.map((z,i)=>{
          const available=TI[z.minTier]<=TI[tier];
          const isSelected=settings.defaultZone===z.id;
          const tierNeeded=gT(z.minTier);
          return(
            <div key={z.id} onClick={()=>{if(!available)return;save("defaultZone")(z.id);}}
              style={{padding:"12px 15px",display:"flex",alignItems:"center",gap:11,cursor:available?"pointer":"not-allowed",
                background:isSelected?"rgba(45,212,191,.08)":"transparent",
                borderBottom:i<LOC_ZONES.length-1?`1px solid ${C.border}`:"none",
                opacity:available?1:.4,transition:"background .15s"}}>
              <span style={{fontSize:18,width:24,textAlign:"center",flexShrink:0}}>{z.icon}</span>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:13,fontWeight:600,color:isSelected?C.teal:C.text}}>{z.label}</div>
                <div style={{fontSize:11,color:C.muted}}>{z.desc}</div>
              </div>
              {!available&&<span style={{fontSize:10,color:tierNeeded.color,background:tierNeeded.cs,border:`1px solid ${tierNeeded.color}44`,borderRadius:5,padding:"1px 7px",fontWeight:700,fontFamily:"Syne,sans-serif",flexShrink:0}}>{tierNeeded.icon} {tierNeeded.name}+</span>}
              {isSelected&&available&&<div style={{width:18,height:18,borderRadius:"50%",background:C.teal,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}><span style={{fontSize:10,color:"#08080e",fontWeight:700}}>✓</span></div>}
            </div>
          );
        })}
      </div>

      {/* Privacy toggles */}
      <div style={{fontSize:11,color:C.muted,fontWeight:600,marginBottom:8}}>SHARING CONTROLS</div>

      <Row icon="💬" title="Free to Chat visibility"
        desc="When on, you appear in nearby people's Chat tab. Turn off to be completely invisible while still browsing."
        value={settings.freeToChat} onChange={save("freeToChat")}/>

      <Row icon="📍" title="Nearby visibility"
        desc="Off by default, including existing accounts. When on, verified accounts older than 24 hours can see only a coarse distance band: within 5 km, 5–15 km, or 15–50 km. Switching off removes you immediately."
        value={!!settings.nearbyVisible} onChange={v=>save("nearbyVisible")(v)}/>

      <Row icon="⚠️" title="Exact pin"
        desc="Lets you choose Exact spot when posting, so the pin drops precisely where you post instead of being blurred to the area. Needs this switch on."
        value={!!settings.allowExactPin}
        onChange={v=>save("allowExactPin")(v)}
        warn="Exact pins reveal a specific location. Consider whether this is safe for personal posts."/>

      <Row icon="🍪" title="Embedded players and maps"
        desc="When on, YouTube, Instagram, Spotify, SoundCloud and Google Maps embeds load automatically and can use their own cookies. When off, ShareMe uses essential storage only and each embed loads only if you tap it."
        value={embedChoice==="allow"}
        onChange={v=>setEmbedChoice(v?"allow":"essential")}/>

      {/* Data note */}
      <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:12,padding:"12px 14px",marginTop:6,display:"flex",gap:9,alignItems:"flex-start"}}>
        <span style={{fontSize:15,flexShrink:0}}>🔒</span>
        <div style={{fontSize:11,color:C.muted,lineHeight:1.6}}>
          Your real-time GPS coordinates are <b style={{color:C.text}}>processed locally on your device</b> and are never transmitted to ShareMe servers or other users. Only the zone you select when posting is stored.
        </div>
      </div>
    </div>
  );
}

// ─── PUBLIC PROFILE SCREEN ────────────────────────────────────
// Shown when any @username is tapped anywhere in the app
function PublicProfileScreen({profileUser, onBack, myStatus, onOpenDM, posts, currentUser, blocked, onBlock, onUnblock, onOpenPost}) {
  const [confirmBlock,setConfirmBlock]=useState(false);
  const [sortBy,setSortBy]=useState("posts"); // counters sort the post list below, like the own profile
  // Build a mock public profile from what we know about this user
  // In a real app this would be fetched from the server
  const isMe = profileUser.user === currentUser?.name?.toLowerCase().replace(/ /g,"_");
  const t = gT(profileUser.tier||"free");
  const userPosts = posts.filter(p=>p.user===profileUser.user&&(!p.expiresAt||!fmtExpiry(p.expiresAt)?.expired));
  const totalLikes = userPosts.reduce((a,p)=>a+p.likes,0);
  const totalComments = userPosts.reduce((a,p)=>a+(p.comments?.length||0),0);
  const totalViews = userPosts.reduce((a,p)=>a+p.views,0);

  const band = profileUser.dist!=null ? distBand(profileUser.dist) : null;
  const canMsg = !isMe && myStatus && profileUser.status;
  const inRange = (profileUser.dist||0) < (gT(profileUser.tier||"free").r||1);

  return(
    <div style={{minHeight:"100%",background:C.bg,paddingBottom:100}}>
      {/* Header bar */}
      <div style={{padding:"10px 14px",borderBottom:`1px solid ${C.border}`,display:"flex",alignItems:"center",gap:11,background:C.bg,position:"sticky",top:0,zIndex:10}}>
        <button onClick={onBack} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:20,padding:"0 4px",display:"flex",alignItems:"center"}}>←</button>
        <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:16}}>@{profileUser.user}</div>
      </div>

      <div style={{padding:"20px 16px 0"}}>
        {/* Profile card */}
        <div style={{background:C.card,border:`1px solid ${t.color}33`,borderRadius:18,padding:20,marginBottom:16,boxShadow:`0 0 24px ${t.color}11`}}>
          <div style={{display:"flex",alignItems:"flex-start",gap:14,marginBottom:14}}>
            {/* Avatar */}
            <div style={{width:64,height:64,borderRadius:18,flexShrink:0,background:`linear-gradient(135deg,${t.color},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,fontWeight:700,fontFamily:"Syne,sans-serif",boxShadow:`0 4px 16px ${t.color}44`,position:"relative",overflow:"hidden"}}>
              <Av av={profileUser.av} avatar={profileUser.avatar} style={{width:"100%",height:"100%",display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,fontWeight:700,fontFamily:"Syne,sans-serif"}}/>
              {/* Online dot */}
              {profileUser.status&&<div style={{position:"absolute",bottom:-2,right:-2,width:14,height:14,borderRadius:"50%",background:C.green,border:`2px solid ${C.bg}`,boxShadow:`0 0 6px ${C.green}`}}/>}
            </div>
            <div style={{flex:1,minWidth:0}}>
              <div style={{display:"flex",alignItems:"center",gap:7,flexWrap:"wrap",marginBottom:4}}>
                <span style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:17}}>@{profileUser.user}</span>
                {profileUser.verified&&<span style={{background:"rgba(61,220,132,.15)",color:C.green,border:"1px solid rgba(61,220,132,.3)",borderRadius:5,padding:"1px 7px",fontSize:10,fontWeight:700}}>✓ Verified</span>}
                {isMe&&<span style={{background:C.aS,color:C.accent,borderRadius:5,padding:"1px 7px",fontSize:10,fontWeight:700}}>You</span>}
              </div>
              {profileUser.bio&&<p style={{fontSize:13,color:C.muted,lineHeight:1.6}}>{profileUser.bio}</p>}
            </div>
          </div>

          {/* Social links */}
          {(profileUser.website||profileUser.instagram||profileUser.twitter||profileUser.facebook)&&(
            <div style={{display:"flex",gap:10,flexWrap:"wrap",marginBottom:12,paddingTop:10,borderTop:`1px solid ${C.border}`}}>
              <SocialChip href={socialUrl("website",profileUser.website)} label="🌐 Website" color={C.blue}/>
              <SocialChip href={socialUrl("instagram",profileUser.instagram)} label={`📸 @${String(profileUser.instagram).replace(/^@/,"")}`} color="#e1306c"/>
              <SocialChip href={socialUrl("twitter",profileUser.twitter)} label={`✖ @${String(profileUser.twitter).replace(/^@/,"")}`} color={C.text}/>
              <SocialChip href={socialUrl("facebook",profileUser.facebook)} label="🔷 Facebook" color="#1877F2"/>
            </div>
          )}

          {/* Public stats — totals only. Other people see the numbers,
              never who liked or commented. */}
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:9,marginBottom:14,paddingTop:10,borderTop:`1px solid ${C.border}`}}>
            {[
              {key:"posts",    icon:"📝", label:"Posts",    value:userPosts.length, color:t.color},
              {key:"likes",    icon:"❤️", label:"Likes",    value:totalLikes,       color:C.accent},
              {key:"comments", icon:"💬", label:"Comments", value:totalComments,    color:C.purple},
            ].map(s=>(
              <div key={s.key} style={{background:C.surface,border:"1px solid transparent",borderRadius:11,padding:"10px 8px",textAlign:"center",fontFamily:"DM Sans,sans-serif"}}>
                <div style={{fontSize:16,marginBottom:3}}>{s.icon}</div>
                <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:16,color:s.color}}>{s.value}</div>
                <div style={{color:C.muted,fontSize:10,marginTop:2}}>{s.label}</div>
              </div>
            ))}
          </div>

          {/* Distance + status */}
          {!isMe&&(
            <div style={{display:"flex",alignItems:"center",gap:9,padding:"10px 0",borderTop:`1px solid ${C.border}`}}>
              <span style={{fontSize:12,color:band?band.color:C.muted,fontWeight:600}}>{band?band.label:"Distance unknown"}</span>
              <span style={{color:C.border}}>·</span>
              {profileUser.status
                ?<span style={{fontSize:12,color:C.green}}>● Free to Chat</span>
                :<span style={{fontSize:12,color:C.muted}}>Status off</span>
              }
              <span style={{color:C.border}}>·</span>
              {/* The Free tier's reach is called a "block", but a bare
                  "Block" here looked like a block-user button and users
                  tapped it. Say "Block radius" so it reads as a reach. */}
              <span style={{fontSize:12,color:C.muted}}>Chat range 50 km</span>
            </div>
          )}
        </div>

        {/* Action button */}
        {!isMe&&(
          <div style={{marginBottom:20}}>
            {blocked?(
              <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:13,padding:"13px 16px",marginBottom:10}}>
                <div style={{fontSize:13,fontWeight:600,marginBottom:3}}>You blocked this person</div>
                <div style={{fontSize:12,color:C.muted,lineHeight:1.6}}>Their posts are hidden from your feed and you can't message each other.</div>
              </div>
            ):canMsg?(
              <button onClick={()=>onOpenDM(profileUser)} style={{width:"100%",padding:13,borderRadius:13,background:`linear-gradient(135deg,${C.green},rgba(61,220,132,.7))`,border:"none",color:"#08080e",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:15,cursor:"pointer",boxShadow:`0 4px 16px rgba(61,220,132,.35)`,display:"flex",alignItems:"center",justifyContent:"center",gap:9}}>
                <span>💬</span> Message @{profileUser.user}
              </button>
            ):(
              <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:13,padding:"13px 16px",display:"flex",gap:11,alignItems:"flex-start"}}>
                <span style={{fontSize:16,flexShrink:0}}>🔒</span>
                <div>
                  <div style={{fontSize:13,fontWeight:600,marginBottom:3}}>Can't message right now</div>
                  <div style={{fontSize:12,color:C.muted,lineHeight:1.6}}>
                    {!myStatus&&!profileUser.status?"Both statuses need to be on and you need to be in range."
                      :!myStatus?"Turn on your Free to Chat status to message people."
                      :!profileUser.status?`@${profileUser.user} has their status off.`
                      :!inRange?`You're not in ${profileUser.user}'s range right now.`
                      :"Both need Free to Chat on and be in range."}
                  </div>
                </div>
              </div>
            )}
            {/* Real block control: a clearly labelled button in the
                action area, under Message. Two-tap confirm to block;
                unblock is one tap. Only shown when we know this
                person's id (onBlock/onUnblock are only passed then). */}
            {onBlock&&onUnblock&&(
              confirmBlock?(
                <div style={{display:"flex",gap:8,marginTop:10}}>
                  <button onClick={()=>{setConfirmBlock(false);onBlock();}} style={{flex:1,background:"#ff4d6d",border:"none",borderRadius:10,padding:"10px 0",cursor:"pointer",color:"#fff",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}>Yes, block @{profileUser.user}</button>
                  <button onClick={()=>setConfirmBlock(false)} style={{flex:1,background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 0",cursor:"pointer",color:C.text,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}>Cancel</button>
                </div>
              ):blocked?(
                <button onClick={()=>onUnblock()} style={{width:"100%",marginTop:10,background:"none",border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 0",cursor:"pointer",color:C.muted,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}>Unblock @{profileUser.user}</button>
              ):(
                <button onClick={()=>setConfirmBlock(true)} style={{width:"100%",marginTop:10,background:"none",border:"1px solid rgba(255,77,109,.4)",borderRadius:10,padding:"10px 0",cursor:"pointer",color:"#ff8fa0",fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}>🚫 Block @{profileUser.user}</button>
              )
            )}
          </div>
        )}

        {!isMe&&profileUser.id&&<div style={{marginBottom:16}}><ReportButton targetType="user" targetId={profileUser.id} label="⚑ Report this person" style={{width:"100%",background:"none",border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 0",cursor:"pointer",color:C.muted,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:13}}/></div>}
        {/* Their posts: only the poster sees their own post list on
            their profile. Other people see totals only. */}
        {isMe&&<div style={{marginBottom:12}}>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:15,marginBottom:12,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span>Posts</span>
            <span style={{fontSize:12,color:C.muted,fontWeight:400}}>{userPosts.length} active</span>
          </div>
          {userPosts.length===0?(
            <div style={{textAlign:"center",padding:"30px 20px",color:C.muted,background:C.card,borderRadius:14,border:`1px solid ${C.border}`}}>
              <div style={{fontSize:28,marginBottom:8}}>📭</div>
              <div style={{fontSize:13}}>No active posts right now</div>
            </div>
          ):(
            <div style={{display:"flex",flexDirection:"column",gap:10}}>
              {[...userPosts].sort((a,b)=>(b.createdAt||0)-(a.createdAt||0)).map(p=>(
                <div key={p.id} onClick={()=>onOpenPost&&onOpenPost(p)} style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:13,overflow:"hidden",cursor:onOpenPost?"pointer":"default"}}>
                  {p.img&&<img src={p.img} alt={`Photo shared by ${p.user||"ShareMe user"}`} loading="lazy" decoding="async" style={{width:"100%",display:"block",height:140,objectFit:"cover"}}/>}
                  <div style={{padding:"11px 13px"}}>
                    <p style={{fontSize:13,lineHeight:1.5,marginBottom:8,overflow:"hidden",display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical"}}>{p.content}</p>
                    <div style={{display:"flex",gap:12,alignItems:"center"}}>
                      <span style={{fontSize:11,color:C.muted}}>❤️ {p.likes}</span>
                      <span style={{fontSize:11,color:C.muted}}>💬 {p.comments?.length||0}</span>
                      {isMe&&<span style={{fontSize:11,color:C.muted}}>👁 {p.views}</span>}
                      <CatBadge id={p.cat}/>
                      {(()=>{const exp=p.expiresAt?fmtExpiry(p.expiresAt):null;if(!exp||exp.expired)return null;return <span style={{marginLeft:"auto",fontSize:10,color:exp.color,fontWeight:600}}>⏱ {exp.label}</span>;})()}
                    </div>
                  </div>
                </div>
              ))}
              {/* All active posts are listed, not only the first five. */}
            </div>
          )}
        </div>}
      </div>
    </div>
  );
}

// ─── UNIFIED CHAT TAB ─────────────────────────────────────────
function ChatTab({myStatus,nearbyVisible,onStatusToggle,convos,onOpenDM,onOpenGroup,onOpenChannel,groups,channels,tier,user,onCreateGroup,onDeleteGroup,onCreateChannel,onDeleteChannel,onViewProfile,nearby=[],loc,locationError,onRetryLocation}) {
  const [section,setSection]=useState("people"); // people | groups | channels | dms
  // Land on DMs when there are unread messages, so the sender is visible at once.
  useEffect(()=>{ if((convos||[]).some(c=>c.unread>0)) setSection("dms"); },[]);
  const t=gT(tier);
  const myGroup=groups.find(g=>g.ownerId?g.ownerId===user?.id:g.owner===user?.name?.toLowerCase().replace(/ /g,"_"));
  const myChannel=channels.find(ch=>ch.ownerId===user?.id);
  const totalUnread=convos.reduce((a,c)=>a+(c.unread||0),0);
  const unreadGroups=groups.reduce((a,g)=>a+(g.unread||0),0);

  // Check if convo is expired (grace ended) vs just out of range.
  // Active is computed from live data at render time, never trusted
  // from a stored flag: the other person must have Free to Chat on,
  // the distance must be known, and they must be within the viewer's
  // tier radius. Unknown distance or Free to Chat off means inactive.
  const convoState=(c)=>{
    if(c.graceUntil&&Date.now()>c.graceUntil) return "history"; // read-only history
    if(c.graceUntil&&Date.now()<c.graceUntil) return "grace";
    if(!dmIsActive(c.with,t.r)) return "inactive";
    return "active";
  };

  return(
    <div style={{display:"flex",flexDirection:"column",height:"calc(100dvh - 125px)"}}>
      {/* My status strip */}
      <div onClick={onStatusToggle} style={{background:myStatus?"rgba(61,220,132,.08)":C.surface,borderBottom:`1px solid ${myStatus?"rgba(61,220,132,.2)":C.border}`,padding:"10px 14px",display:"flex",alignItems:"center",gap:11,cursor:"pointer",transition:"all .2s",flexShrink:0}}>
        <div style={{width:36,height:36,borderRadius:11,background:myStatus?"rgba(61,220,132,.15)":C.card,border:`1px solid ${myStatus?C.green:C.border}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,transition:"all .2s"}}>💬</div>
        <div style={{flex:1}}>
          <div style={{fontSize:13,fontWeight:600,color:myStatus?C.green:C.text,fontFamily:"Syne,sans-serif"}}>Free to Chat {myStatus&&<span style={{fontSize:9,background:"rgba(61,220,132,.2)",color:C.green,borderRadius:4,padding:"1px 5px",fontWeight:700}}>● ON</span>}</div>
          <div style={{fontSize:11,color:C.muted,marginTop:1}}>{myStatus?"Free to Chat on · Nearby visibility is separate in Privacy settings":"Off — Nearby visibility is separate in Privacy settings"}</div>
        </div>
        <div style={{width:40,height:24,borderRadius:12,background:myStatus?C.green:C.border,position:"relative",flexShrink:0,transition:"background .25s"}}>
          <div style={{position:"absolute",top:2,left:myStatus?18:2,width:20,height:20,borderRadius:"50%",background:"white",transition:"left .25s",boxShadow:"0 1px 3px rgba(0,0,0,.3)"}}/>
        </div>
      </div>

      {/* Section tabs */}
      <div style={{display:"flex",borderBottom:`1px solid ${C.border}`,flexShrink:0,background:C.bg}}>
        {[
          ["people","👥 People"],
          ["groups","🏠 Groups",unreadGroups],
          ["channels","📢 Channels"],
          ["dms","💬 DMs",totalUnread],
        ].map(([id,label,badge])=>(
          <button key={id} onClick={()=>setSection(id)} style={{flex:1,padding:"10px 0",border:"none",background:"none",cursor:"pointer",fontSize:11,fontWeight:section===id?700:400,fontFamily:"Syne,sans-serif",color:section===id?C.accent:C.muted,borderBottom:section===id?`2px solid ${C.accent}`:"2px solid transparent",transition:"all .2s",position:"relative"}}>
            {label}
            {badge>0&&<span style={{marginLeft:4,background:C.accent,color:"white",borderRadius:5,padding:"0 4px",fontSize:9,fontWeight:700}}>{badge}</span>}
          </button>
        ))}
      </div>

      <div style={{flex:1,overflowY:"auto",padding:"12px 14px 100px"}}>

        {/* ── PEOPLE ── */}
        {section==="people"&&(
          <div style={{display:"flex",flexDirection:"column",gap:9}}>
            {!myStatus&&<div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:12,padding:"13px 15px",textAlign:"center"}}>
              <div style={{fontSize:24,marginBottom:8}}>👻</div>
              <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,marginBottom:4}}>You're in ghost mode</div>
              <div style={{color:C.muted,fontSize:12,lineHeight:1.6}}>Turn on Free to Chat above to see and be seen by people nearby.</div>
            </div>}
            {/* Location is the one thing nearby matching needs. Say so plainly
                instead of pretending nobody is around when we simply have no
                position to match against. */}
            {myStatus&&!loc&&<div style={{background:"rgba(255,77,109,.08)",border:"1px solid rgba(255,77,109,.35)",borderRadius:12,padding:"13px 15px",textAlign:"center"}}>
              <div style={{fontSize:24,marginBottom:8}}>📍</div>
              <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,marginBottom:4}}>Location is off</div>
              <div style={{color:C.muted,fontSize:12,lineHeight:1.6,marginBottom:10}}>ShareMe needs your location to show people near you. Turn location on for ShareMe, then tap Retry.</div>
              <button onClick={onRetryLocation} style={{background:C.accent,border:"none",borderRadius:8,padding:"8px 16px",color:"white",fontSize:12,fontWeight:700,cursor:"pointer"}}>Retry location</button>
            </div>}
            {myStatus&&!nearbyVisible&&<div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:12,padding:"13px 15px",textAlign:"center"}}>
              <div style={{fontSize:24,marginBottom:8}}>📍</div>
              <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,marginBottom:4}}>Nearby visibility is off</div>
              <div style={{color:C.muted,fontSize:12,lineHeight:1.6}}>Nearby is opt-in for everyone. Turn it on in Profile, Privacy settings. Verified accounts can use Nearby after 24 hours, and people see only a coarse distance band.</div>
            </div>}
            {myStatus&&nearbyVisible&&loc&&nearby.length===0&&<div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:12,padding:"13px 15px",textAlign:"center"}}>
              <div style={{fontSize:24,marginBottom:8}}>👥</div>
              <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,marginBottom:4}}>No one is free to chat nearby — yet</div>
              <div style={{color:C.muted,fontSize:12,lineHeight:1.6}}>Your location is on. When someone nearby turns Free to Chat on, they'll appear here.</div>
            </div>}
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <span style={{fontSize:11,color:C.muted,fontWeight:600}}>NEARBY · 50 km</span>
              <span style={{fontSize:11,color:C.green}}>{nearby.length} free to chat</span>
            </div>
            {nearby.map(person=>{
              const canMsg=myStatus&&person.status;
              const band=distBand(person.dist);
              return(
                <div key={person.id} onClick={()=>onViewProfile&&onViewProfile(person)}
                  style={{background:C.card,border:`1px solid ${canMsg?"rgba(61,220,132,.25)":C.border}`,borderRadius:13,padding:"12px 13px",display:"flex",alignItems:"center",gap:11,cursor:"pointer",transition:"all .2s",opacity:!myStatus&&!person.status?.5:1}}>
                  <div style={{position:"relative",flexShrink:0}}>
                    <Av av={person.av} avatar={person.avatar} style={{width:42,height:42,borderRadius:12,background:`linear-gradient(135deg,${person.status?C.green:C.muted},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:13,fontWeight:700,opacity:person.status?1:.6}}/>
                    <div style={{position:"absolute",bottom:-2,right:-2,width:10,height:10,borderRadius:"50%",background:person.status?C.green:C.border,border:`2px solid ${C.bg}`,boxShadow:person.status?`0 0 5px ${C.green}`:""}}/> 
                  </div>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:2}}>
                      <span style={{fontWeight:600,fontSize:13}}>@{person.user}</span>
                      {person.status&&<span style={{background:"rgba(61,220,132,.1)",color:C.green,fontSize:9,fontWeight:700,borderRadius:4,padding:"1px 5px"}}>Free to chat</span>}
                    </div>
                    <div style={{fontSize:11,color:C.muted,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{person.bio}</div>
                    <span style={{fontSize:10,color:band.color}}>{band.label}</span>
                  </div>
                  {canMsg?(
                    <button onClick={e=>{e.stopPropagation();onOpenDM(person);}} style={{background:"rgba(61,220,132,.12)",border:"1px solid rgba(61,220,132,.25)",borderRadius:7,padding:"5px 9px",color:C.green,fontSize:11,fontWeight:700,flexShrink:0,cursor:"pointer"}}>DM</button>
                  ):(
                    <span style={{color:C.muted,fontSize:18,flexShrink:0}}>›</span>
                  )}
                </div>
              );
            })}
            <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 13px",display:"flex",gap:8,alignItems:"flex-start",marginTop:4}}>
              <span style={{fontSize:13,flexShrink:0}}>📍</span>
              <span style={{fontSize:11,color:C.muted,lineHeight:1.5}}>Both must have Free to Chat on · Messages stay as read-only history when out of range · New replies need proximity again</span>
            </div>
          </div>
        )}

        {/* ── GROUPS ── */}
        {section==="groups"&&(
          <div style={{display:"flex",flexDirection:"column",gap:10}}>
            {/* Create / manage group */}
            {myGroup?(
              <div style={{background:"rgba(61,220,132,.06)",border:"1px solid rgba(61,220,132,.2)",borderRadius:13,padding:"12px 14px",display:"flex",alignItems:"center",gap:11}}>
                <div style={{width:38,height:38,borderRadius:11,background:"rgba(61,220,132,.15)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:18}}>{myGroup.emoji}</div>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:13,fontWeight:700,color:C.green}}>Your group: {myGroup.name}</div>
                  <div style={{fontSize:11,color:C.muted,marginTop:1}}>{myGroup.members} members · active</div>
                </div>
                <button onClick={()=>onDeleteGroup(myGroup.id)} style={{background:"none",border:`1px solid ${C.border}`,borderRadius:8,padding:"5px 9px",cursor:"pointer",color:C.muted,fontSize:11}}>Delete</button>
              </div>
            ):(
              <button onClick={onCreateGroup} style={{background:C.aS,border:`1px solid ${C.accent}44`,borderRadius:13,padding:"13px 15px",cursor:"pointer",display:"flex",alignItems:"center",gap:11,width:"100%",transition:"all .2s"}}>
                <div style={{width:38,height:38,borderRadius:11,background:C.aS,border:`1px solid ${C.accent}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20}}>+</div>
                <div style={{textAlign:"left"}}>
                  <div style={{fontSize:13,fontWeight:700,color:C.accent}}>Create a Group</div>
                  <div style={{fontSize:11,color:C.muted,marginTop:1}}>One group per user · auto-expires when empty 24h</div>
                </div>
              </button>
            )}

            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <span style={{fontSize:11,color:C.muted,fontWeight:600}}>NEARBY GROUPS</span>
              <span style={{fontSize:11,color:C.muted}}>{groups.length} active</span>
            </div>

            {groups.map(g=>(
              <div key={g.id} onClick={()=>onOpenGroup(g)}
                style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:13,overflow:"hidden",cursor:"pointer",transition:"all .2s"}}>
                <div style={{padding:"12px 13px",display:"flex",alignItems:"center",gap:11}}>
                  <div style={{width:42,height:42,borderRadius:12,background:`linear-gradient(135deg,${C.purple},${C.blue})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,flexShrink:0}}>{g.emoji}</div>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontWeight:600,fontSize:13,marginBottom:2}}>{g.name}</div>
                    <div style={{fontSize:11,color:C.muted,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{g.desc}</div>
                  </div>
                  <div style={{textAlign:"right",flexShrink:0}}>
                    <div style={{fontSize:11,color:C.green,fontWeight:600}}>{g.members}/{g.maxMembers===Infinity?"∞":g.maxMembers}</div>
                    <div style={{fontSize:10,color:C.muted}}>members</div>
                    {(()=>{const band=distBand(g.dist);return <div style={{fontSize:9,color:band.color,marginTop:2}}>{band.label}</div>})()}
                  </div>
                </div>
                {g.msgs?.length>0&&<div style={{padding:"8px 13px 11px",borderTop:`1px solid ${C.border}`,fontSize:12,color:C.muted,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                  <b style={{color:C.text}}>@{g.msgs[g.msgs.length-1].user}:</b> {g.msgs[g.msgs.length-1].text}
                </div>}
              </div>
            ))}
            {groups.length===0&&<div style={{textAlign:"center",padding:"30px 20px",color:C.muted}}><div style={{fontSize:32,marginBottom:10}}>🏠</div><div>No groups near you yet — create one!</div></div>}
          </div>
        )}

        {/* ── CHANNELS ── */}
        {section==="channels"&&(
          <div style={{display:"flex",flexDirection:"column",gap:10}}>
            <div style={{fontSize:11,color:C.muted,marginBottom:4,lineHeight:1.6}}>
              Channels are one-way broadcasts from local businesses. Follow to receive their updates.
            </div>
            {/* Create / manage channel */}
            {myChannel?(
              <div style={{background:"rgba(245,200,66,.06)",border:"1px solid rgba(245,200,66,.25)",borderRadius:13,padding:"12px 14px",display:"flex",alignItems:"center",gap:11}}>
                <div style={{width:38,height:38,borderRadius:11,background:"rgba(245,200,66,.15)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:18}}>{myChannel.emoji}</div>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:13,fontWeight:700,color:C.gold}}>Your channel: {myChannel.name}</div>
                  <div style={{fontSize:11,color:C.muted,marginTop:1}}>{myChannel.followers} followers · active</div>
                </div>
                <button onClick={()=>onDeleteChannel(myChannel.id)} style={{background:"none",border:`1px solid ${C.border}`,borderRadius:8,padding:"5px 9px",cursor:"pointer",color:C.muted,fontSize:11}}>Delete</button>
              </div>
            ):(
              <button onClick={onCreateChannel} style={{background:C.aS,border:`1px solid ${C.accent}44`,borderRadius:13,padding:"13px 15px",cursor:"pointer",display:"flex",alignItems:"center",gap:11,width:"100%",transition:"all .2s"}}>
                <div style={{width:38,height:38,borderRadius:11,background:C.aS,border:`1px solid ${C.accent}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20}}>+</div>
                <div style={{textAlign:"left"}}>
                  <div style={{fontSize:13,fontWeight:700,color:C.accent}}>Create a Channel</div>
                  <div style={{fontSize:11,color:C.muted,marginTop:1}}>One channel per user · one-way broadcast</div>
                </div>
              </button>
            )}

            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <span style={{fontSize:11,color:C.muted,fontWeight:600}}>CHANNELS</span>
              <span style={{fontSize:11,color:C.muted}}>{channels.length} active</span>
            </div>

            {channels.map(ch=>(
              <div key={ch.id} onClick={()=>onOpenChannel(ch)} style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:13,padding:"13px 14px",display:"flex",alignItems:"center",gap:11,transition:"all .2s",cursor:"pointer"}}>
                <div style={{width:44,height:44,borderRadius:13,background:`linear-gradient(135deg,${C.accent},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,flexShrink:0}}>{ch.emoji}</div>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:2}}>
                    <span style={{fontWeight:600,fontSize:13}}>{ch.name}</span>
                    {ch.verified&&<span style={{color:C.green,fontSize:11}}>✓</span>}
                    <span style={{fontSize:9,color:C.gold,background:C.gS,borderRadius:4,padding:"1px 5px",fontWeight:700}}>AD</span>
                  </div>
                  <div style={{fontSize:11,color:C.muted,marginBottom:4,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ch.lastPost?.text||"No broadcasts yet"}</div>
                  <div style={{display:"flex",gap:10}}>
                    <span style={{fontSize:10,color:C.muted}}>👥 {ch.followers.toLocaleString()}</span>
                    <span style={{fontSize:10,color:C.muted}}>{ch.lastPost?.time||""}</span>
                    {(()=>{const b=distBand(ch.dist);return <span style={{fontSize:10,color:b.color}}>{b.label}</span>})()}
                  </div>
                </div>
                <button onClick={e=>{e.stopPropagation();onOpenChannel(ch);}} style={{background:ch.following?C.surface:C.aS,border:`1px solid ${ch.following?C.border:C.accent}`,borderRadius:8,padding:"6px 11px",cursor:"pointer",color:ch.following?C.muted:C.accent,fontSize:11,fontWeight:700,fontFamily:"Syne,sans-serif",flexShrink:0,whiteSpace:"nowrap"}}>
                  {ch.following?"Following":"Follow"}
                </button>
              </div>
            ))}
            {channels.length===0&&<div style={{textAlign:"center",padding:"30px 20px",color:C.muted}}><div style={{fontSize:32,marginBottom:10}}>📢</div><div>No channels yet — create one!</div></div>}
          </div>
        )}

        {/* ── DMs ── */}
        {section==="dms"&&(
          <div style={{display:"flex",flexDirection:"column",gap:8}}>
            {convos.length===0&&<div style={{textAlign:"center",padding:"40px 20px",color:C.muted}}><div style={{fontSize:32,marginBottom:10}}>💬</div><div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:15,marginBottom:5}}>No messages yet</div><div style={{fontSize:12,lineHeight:1.6}}>Go to People, turn on Free to Chat, and tap DM on someone nearby.</div></div>}
            {convos.map(c=>{
              const state=convoState(c);
              const last=c.msgs[c.msgs.length-1];
              return(
                <div key={c.id} onClick={()=>onOpenDM(c.with,c)}
                  style={{background:c.unread>0?C.aS:C.card,border:`1px solid ${c.unread>0?C.aG:C.border}`,borderRadius:13,padding:"11px 13px",display:"flex",alignItems:"center",gap:11,cursor:"pointer",opacity:state==="history"?.6:1,transition:"all .2s"}}>
                  <div style={{position:"relative",flexShrink:0}}>
                    <Av av={c.with.av} avatar={c.with.avatar} style={{width:42,height:42,borderRadius:12,background:`linear-gradient(135deg,${state==="active"?C.green:C.muted},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:13,fontWeight:700}}/>
                    <div style={{position:"absolute",bottom:-2,right:-2,width:10,height:10,borderRadius:"50%",background:state==="active"?C.green:C.muted,border:`2px solid ${C.bg}`}}/>
                  </div>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{display:"flex",justifyContent:"space-between",marginBottom:2,alignItems:"center"}}>
                      <span style={{fontWeight:600,fontSize:13,display:"flex",alignItems:"center",gap:6,minWidth:0,overflow:"hidden"}}><span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>@{c.with.user}</span>{c.unread>0&&<span style={{background:C.accent,color:"white",borderRadius:9,padding:"1px 7px",fontSize:10,fontWeight:700,flexShrink:0}}>{c.unread} new</span>}</span>
                      <span style={{fontSize:10,color:C.muted}}>{last?.time}</span>
                    </div>
                    <div style={{fontSize:12,color:c.unread>0?C.text:C.muted,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{last?.mine?"You: ":""}{last?.text}</div>
                    <div style={{fontSize:10,marginTop:3,color:state==="active"?C.green:state==="grace"?C.gold:state==="history"?C.muted:C.muted}}>
                      {state==="active"&&"● Active now · in range"}
                      {state==="grace"&&"⏳ Grace period · replying soon"}
                      {state==="history"&&"📖 Read-only history · meet again to continue"}
                      {state==="inactive"&&(c.with.online?"⚫ Out of range":"⚫ Not active recently")}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── GROUP CHAT SCREEN ────────────────────────────────────────
function GroupChatScreen({group,onBack,user,onLeave,onSend,onViewProfile}) {
  const msgs=group.msgs||[];
  const [txt,setTxt]=useState("");
  const [showMembers,setShowMembers]=useState(false);
  const bottomRef=useRef(null);
  useEffect(()=>{bottomRef.current?.scrollIntoView({behavior:"smooth"});},[msgs]);
  const send=()=>{
    if(!txt.trim())return;
    const m={id:Date.now(),user:user.name.toLowerCase().replace(/ /g,"_"),av:user.name.slice(0,2).toUpperCase(),text:txt.trim(),time:"just now",mine:true};
    onSend(group.id,m);setTxt("");
  };
  return(
    <div style={{display:"flex",flexDirection:"column",height:"calc(100dvh - 125px)"}}>
      <div style={{padding:"10px 14px",borderBottom:`1px solid ${C.border}`,display:"flex",alignItems:"center",gap:11,background:C.bg,flexShrink:0}}>
        <button onClick={onBack} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:20,padding:"0 4px"}}>←</button>
        <div style={{width:36,height:36,borderRadius:11,background:`linear-gradient(135deg,${C.purple},${C.blue})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,flexShrink:0}}>{group.emoji}</div>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontWeight:700,fontSize:14,fontFamily:"Syne,sans-serif",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{group.name}</div>
          <button type="button" onClick={()=>setShowMembers(true)} style={{background:"none",border:"none",padding:0,cursor:"pointer",fontSize:11,color:C.green,fontFamily:"DM Sans,sans-serif",textAlign:"left"}}>● {group.members} members · proximity group ›</button>
        </div>
        <ReportButton targetType="group" targetId={group.id} label="⚑"/><button onClick={onLeave} style={{background:"none",border:`1px solid ${C.border}`,borderRadius:8,padding:"5px 9px",cursor:"pointer",color:C.muted,fontSize:11}}>Leave</button>
      </div>
      <div style={{background:"rgba(104,104,160,.06)",borderBottom:`1px solid ${C.border}`,padding:"7px 14px",fontSize:11,color:C.muted,display:"flex",gap:7,alignItems:"center",flexShrink:0}}>
        <span>📍</span><span>Group disappears when everyone leaves · 24h grace period after last member exits</span>
      </div>
      <div style={{flex:1,overflowY:"auto",padding:"12px 14px 8px",display:"flex",flexDirection:"column",gap:7}}>
        <div style={{textAlign:"center",marginBottom:6}}><span style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:7,padding:"5px 11px",fontSize:11,color:C.muted}}>You joined · {group.members} people here</span></div>
        {msgs.map(m=>(
          <div key={m.id} style={{display:"flex",justifyContent:m.mine?"flex-end":"flex-start",gap:7,alignItems:"flex-end"}}>
            {!m.mine&&<div style={{width:26,height:26,borderRadius:8,background:memberGradient(m.user),display:"flex",alignItems:"center",justifyContent:"center",fontSize:10,fontWeight:700,color:"white",flexShrink:0}}>{m.av}</div>}
            <div style={{maxWidth:"72%"}}>
              {!m.mine&&<div style={{fontSize:10,color:C.muted,marginBottom:2}}>@{m.user}</div>}
              <div style={{background:m.mine?C.accent:C.card,border:m.mine?"none":`1px solid ${C.border}`,borderRadius:m.mine?"13px 13px 3px 13px":"13px 13px 13px 3px",padding:"8px 12px",boxShadow:m.mine?`0 2px 8px ${C.aG}`:""}}>
                <div style={{fontSize:13,lineHeight:1.5,color:m.mine?"white":C.text}}>{m.text}</div>
                <div style={{fontSize:9,color:m.mine?"rgba(255,255,255,.55)":C.muted,marginTop:3,textAlign:m.mine?"right":"left"}}>{m.time} {!m.mine&&<ReportButton targetType="group_message" targetId={m.id} label="⚑" style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:10,padding:0}}/>}</div>
              </div>
            </div>
          </div>
        ))}
        <div ref={bottomRef}/>
      </div>
      {showMembers&&(
        <div className="mb" onClick={()=>setShowMembers(false)} style={{position:"fixed",inset:0,zIndex:1200,background:"rgba(0,0,0,.8)",backdropFilter:"blur(5px)",display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
          <div className="ms" onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:480,maxHeight:"80vh",overflowY:"auto",background:C.card,borderRadius:"20px 20px 0 0",border:`1px solid ${C.border}`,padding:20,paddingBottom:28}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
              <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:17}}>{group.name} · {group.members} members</div>
              <button onClick={()=>setShowMembers(false)} style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:8,width:28,height:28,cursor:"pointer",color:C.muted,fontSize:16}}>×</button>
            </div>
            {(group.memberList||[]).length===0&&<div style={{color:C.muted,fontSize:13}}>Members are loading…</div>}
            {(group.memberList||[]).map(m=>(
              <button key={m.id} type="button" onClick={()=>{setShowMembers(false); if(onViewProfile) onViewProfile({id:m.id,user:m.user,av:m.av,avatar:m.avatar,tier:"free",dist:null,status:false,bio:"",verified:false});}}
                style={{width:"100%",display:"flex",alignItems:"center",gap:11,padding:"10px 4px",background:"none",border:"none",borderBottom:`1px solid ${C.border}`,cursor:"pointer",textAlign:"left"}}>
                {m.avatar?<img src={m.avatar} alt="" loading="lazy" style={{width:38,height:38,borderRadius:12,objectFit:"cover",flexShrink:0}}/>:<div style={{width:38,height:38,borderRadius:12,background:memberGradient(m.id||m.user),display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,color:"white",flexShrink:0}}>{m.av}</div>}
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:13,fontWeight:700,color:C.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>@{m.user}</div>
                </div>
                {m.isOwner&&<span style={{fontSize:10,fontWeight:700,color:C.gold,border:`1px solid ${C.gold}55`,borderRadius:6,padding:"2px 7px"}}>Owner</span>}
                {m.isMe&&<span style={{fontSize:10,fontWeight:700,color:C.green,border:`1px solid ${C.green}55`,borderRadius:6,padding:"2px 7px"}}>You</span>}
              </button>
            ))}
          </div>
        </div>
      )}
      <div style={{padding:"10px 14px",borderTop:`1px solid ${C.border}`,display:"flex",gap:8,background:C.bg,flexShrink:0}}>
        <input value={txt} onChange={e=>setTxt(e.target.value)} onKeyDown={e=>e.key==="Enter"&&send()} placeholder={`Message ${group.name}…`}
          style={{flex:1,background:C.surface,border:`1px solid ${C.border}`,borderRadius:22,padding:"10px 16px",color:C.text,fontFamily:"DM Sans,sans-serif",fontSize:13,outline:"none"}}/>
        <button onClick={send} disabled={!txt.trim()} style={{background:C.accent,border:"none",borderRadius:"50%",width:40,height:40,cursor:"pointer",fontSize:16,color:"white",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,boxShadow:`0 2px 9px ${C.aG}`,opacity:txt.trim()?1:.4}}>↑</button>
      </div>
    </div>
  );
}

// ─── CREATE GROUP MODAL ───────────────────────────────────────
function CreateGroupModal({onClose,onCreate,tier}) {
  const t=gT(tier);
  const maxM=TIER_GROUP_MAX[tier]||10;
  const [name,setName]=useState("");
  const [emoji,setEmoji]=useState("💬");
  const [desc,setDesc]=useState("");
  const emojis=["💬","🎵","🍽️","⚽","🎉","☕","🎸","🏃","📚","🎮","🌿","✨"];
  return(
    <div className="mb" onClick={onClose} style={{position:"fixed",inset:0,zIndex:1200,background:"rgba(0,0,0,.8)",backdropFilter:"blur(5px)",display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div className="ms" onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:480,background:C.card,borderRadius:"20px 20px 0 0",border:`1px solid ${C.border}`,padding:22,paddingBottom:32}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:18}}>Create Group</div>
          <button onClick={onClose} style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:8,width:28,height:28,cursor:"pointer",color:C.muted,fontSize:16}}>×</button>
        </div>
        <div style={{background:"rgba(104,104,160,.08)",border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 13px",marginBottom:14,fontSize:12,color:C.muted,display:"flex",gap:8}}>
          <span>💡</span><span>You can only have <b style={{color:C.text}}>one active group</b> at a time. Delete it to create a new one. Max <b style={{color:t.color}}>{maxM=== Infinity?"unlimited":maxM} members</b>.</span>
        </div>
        {/* Emoji picker */}
        <div style={{marginBottom:12}}>
          <div style={{fontSize:11,color:C.muted,marginBottom:7,fontWeight:600}}>GROUP ICON</div>
          <div style={{display:"flex",gap:7,flexWrap:"wrap"}}>
            {emojis.map(e=><button key={e} onClick={()=>setEmoji(e)} style={{width:38,height:38,borderRadius:10,border:`1px solid ${emoji===e?C.accent:C.border}`,background:emoji===e?C.aS:C.surface,cursor:"pointer",fontSize:18}}>{e}</button>)}
          </div>
        </div>
        <Inp placeholder="Group name (e.g. 🎸 Tonight's Show)" value={name} onChange={e=>setName(e.target.value)} style={{marginBottom:10}}/>
        <Inp placeholder="Short description (optional)" value={desc} onChange={e=>setDesc(e.target.value)} style={{marginBottom:16}}/>
        <Btn onClick={()=>{if(!name.trim())return;onCreate({name:name.trim(),emoji,desc:desc.trim()});onClose();}} disabled={!name.trim()} style={{width:"100%",padding:13}}>Create Group</Btn>
      </div>
    </div>
  );
}

// ─── CHANNEL SCREEN ───────────────────────────────────────────
// Real broadcasts from Supabase (channel.msgs): the three hardcoded
// fake posts with fake like counts are gone. Only the channel owner
// can post a broadcast (one-way channel); followers read only.
function ChannelScreen({channel,onBack,onToggleFollow,user,onSend}) {
  const [following,setFollowing]=useState(channel.following);
  const msgs=channel.msgs||[];
  const [txt,setTxt]=useState("");
  const bottomRef=useRef(null);
  useEffect(()=>{bottomRef.current?.scrollIntoView({behavior:"smooth"});},[msgs]);
  const isOwner=channel.ownerId===user?.id;
  const send=()=>{
    if(!txt.trim()||!isOwner)return;
    const m={id:Date.now(),user:user.name.toLowerCase().replace(/ /g,"_"),av:user.name.slice(0,2).toUpperCase(),text:txt.trim(),time:"just now",mine:true};
    onSend(channel.id,m);setTxt("");
  };
  return(
    <div style={{display:"flex",flexDirection:"column",height:"calc(100dvh - 125px)"}}>
      <div style={{padding:"10px 14px",borderBottom:`1px solid ${C.border}`,display:"flex",alignItems:"center",gap:11,background:C.bg,flexShrink:0}}>
        <button onClick={onBack} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:20,padding:"0 4px"}}>←</button>
        <div style={{width:38,height:38,borderRadius:11,background:`linear-gradient(135deg,${C.accent},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,flexShrink:0}}>{channel.emoji}</div>
        <div style={{flex:1}}>
          <div style={{fontWeight:700,fontSize:14,fontFamily:"Syne,sans-serif",display:"flex",alignItems:"center",gap:6}}>{channel.name}{channel.verified&&<span style={{color:C.green,fontSize:12}}>✓</span>}</div>
          <div style={{fontSize:11,color:C.muted}}>👥 {channel.followers.toLocaleString()} followers · {(()=>{const b=distBand(channel.dist);return <span style={{color:b.color}}>{b.label}</span>})()}</div>
        </div>
        <ReportButton targetType="channel" targetId={channel.id} label="⚑"/><button onClick={()=>{setFollowing(f=>!f);onToggleFollow(channel.id);}}
          style={{background:following?C.surface:C.aS,border:`1px solid ${following?C.border:C.accent}`,borderRadius:9,padding:"7px 13px",cursor:"pointer",color:following?C.muted:C.accent,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:12,flexShrink:0}}>
          {following?"Following ✓":"Follow"}
        </button>
      </div>
      <div style={{background:"rgba(245,200,66,.04)",borderBottom:"1px solid rgba(245,200,66,.1)",padding:"7px 14px",fontSize:11,color:C.muted,display:"flex",gap:7,flexShrink:0}}>
        <span>📢</span><span>Channel — one-way broadcast. Follow to receive updates when nearby.</span>
      </div>
      <div style={{flex:1,overflowY:"auto",padding:"12px 14px 8px",display:"flex",flexDirection:"column",gap:10}}>
        {msgs.length===0&&<div style={{textAlign:"center",padding:"30px 20px",color:C.muted}}><div style={{fontSize:32,marginBottom:10}}>📢</div><div>{isOwner?"No broadcasts yet — post the first one below.":"No broadcasts yet."}</div></div>}
        {msgs.map(p=>(
          <div key={p.id} style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:12,padding:"13px 14px"}}>
            <div style={{fontSize:11,color:C.muted,marginBottom:5}}>@{p.user} · {p.time}</div>
            <p style={{fontSize:14,lineHeight:1.6,marginBottom:8}}>{p.text}</p>
            <div style={{display:"flex",gap:12,alignItems:"center"}}>
              <span style={{marginLeft:"auto",display:"flex",gap:8,alignItems:"center"}}>{!isOwner&&<ReportButton targetType="channel_message" targetId={p.id}/>}<span style={{fontSize:9,color:C.gold,background:C.gS,borderRadius:4,padding:"1px 6px",fontWeight:700}}>BROADCAST</span></span>
            </div>
          </div>
        ))}
        <div ref={bottomRef}/>
      </div>
      {isOwner?(
        <div style={{padding:"10px 14px",borderTop:`1px solid ${C.border}`,display:"flex",gap:8,background:C.bg,flexShrink:0}}>
          <input value={txt} onChange={e=>setTxt(e.target.value)} onKeyDown={e=>e.key==="Enter"&&send()} placeholder={`Broadcast to ${channel.name}…`}
            style={{flex:1,background:C.surface,border:`1px solid ${C.border}`,borderRadius:22,padding:"10px 16px",color:C.text,fontFamily:"DM Sans,sans-serif",fontSize:13,outline:"none"}}/>
          <button onClick={send} disabled={!txt.trim()} style={{background:C.accent,border:"none",borderRadius:"50%",width:40,height:40,cursor:"pointer",fontSize:16,color:"white",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,boxShadow:`0 2px 9px ${C.aG}`,opacity:txt.trim()?1:.4}}>↑</button>
        </div>
      ):(
        <div style={{padding:"10px 14px",borderTop:`1px solid ${C.border}`,background:C.bg,flexShrink:0,fontSize:11,color:C.muted,textAlign:"center"}}>Only the channel owner can post broadcasts.</div>
      )}
    </div>
  );
}

// ─── CREATE CHANNEL MODAL ─────────────────────────────────────
// Mirrors CreateGroupModal: one channel per user, followers unlimited
// (broadcasts, so no tier-based member cap and no Infinity to send).
function CreateChannelModal({onClose,onCreate}) {
  const [name,setName]=useState("");
  const [emoji,setEmoji]=useState("📢");
  const [desc,setDesc]=useState("");
  const emojis=["📢","🍽️","☕","🛍️","🎵","🎉","⚽","💼","🌿","✨","🏪","🎸"];
  return(
    <div className="mb" onClick={onClose} style={{position:"fixed",inset:0,zIndex:1200,background:"rgba(0,0,0,.8)",backdropFilter:"blur(5px)",display:"flex",alignItems:"flex-end",justifyContent:"center"}}>
      <div className="ms" onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:480,background:C.card,borderRadius:"20px 20px 0 0",border:`1px solid ${C.border}`,padding:22,paddingBottom:32}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:18}}>Create Channel</div>
          <button onClick={onClose} style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:8,width:28,height:28,cursor:"pointer",color:C.muted,fontSize:16}}>×</button>
        </div>
        <div style={{background:"rgba(245,200,66,.06)",border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 13px",marginBottom:14,fontSize:12,color:C.muted,display:"flex",gap:8}}>
          <span>💡</span><span>You can only have <b style={{color:C.text}}>one active channel</b> at a time. Delete it to create a new one. A channel is a <b style={{color:C.text}}>one-way broadcast</b>: only you can post, followers just read. Followers are unlimited.</span>
        </div>
        {/* Emoji picker */}
        <div style={{marginBottom:12}}>
          <div style={{fontSize:11,color:C.muted,marginBottom:7,fontWeight:600}}>CHANNEL ICON</div>
          <div style={{display:"flex",gap:7,flexWrap:"wrap"}}>
            {emojis.map(e=><button key={e} onClick={()=>setEmoji(e)} style={{width:38,height:38,borderRadius:10,border:`1px solid ${emoji===e?C.accent:C.border}`,background:emoji===e?C.aS:C.surface,cursor:"pointer",fontSize:18}}>{e}</button>)}
          </div>
        </div>
        <Inp placeholder="Channel name (e.g. 📢 Joe's Café)" value={name} onChange={e=>setName(e.target.value)} style={{marginBottom:10}}/>
        <Inp placeholder="Short description (optional)" value={desc} onChange={e=>setDesc(e.target.value)} style={{marginBottom:16}}/>
        <Btn onClick={()=>{if(!name.trim())return;onCreate({name:name.trim(),emoji,desc:desc.trim()});onClose();}} disabled={!name.trim()} style={{width:"100%",padding:13}}>Create Channel</Btn>
      </div>
    </div>
  );
}

// ─── DM CHAT SCREEN ───────────────────────────────────────────
function ChatScreen({convo,onBack,onSend,myStatus,tier,onViewProfile}) {
  const [txt,setTxt]=useState("");
  const [msgs,setMsgs]=useState(convo.msgs);
  useEffect(()=>{ setMsgs(convo.msgs); },[convo]);
  const bottomRef=useRef(null);
  useEffect(()=>{bottomRef.current?.scrollIntoView({behavior:"smooth"});},[msgs]);

  const isHistory=convo.graceUntil&&Date.now()>convo.graceUntil;
  const inGrace=convo.graceUntil&&Date.now()<convo.graceUntil;
  // canSend follows the same live state as the DM list: the other person
  // must have Free to Chat on, the distance must be known, and they must
  // be within the viewer's tier radius. A stored active flag is never used.
  const canSend=!isHistory&&myStatus&&dmIsActive(convo.with,gT(tier).r);

  const send=()=>{
    if(!txt.trim()||!canSend)return;
    const m={id:Date.now(),from:"me",text:txt.trim(),time:"just now",mine:true};
    setMsgs(prev=>[...prev,m]);
    onSend(convo.id,m);
    setTxt("");
  };

  const person=convo.with;
  return (
    <div style={{display:"flex",flexDirection:"column",height:"calc(100dvh - 125px)"}}>
      {/* Header */}
      <div style={{padding:"10px 14px",borderBottom:`1px solid ${C.border}`,display:"flex",alignItems:"center",gap:11,background:C.bg,flexShrink:0}}>
        <button onClick={onBack} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:20,padding:"0 4px"}}>←</button>
        <button onClick={()=>onViewProfile&&onViewProfile(person)} aria-label={"View @"+person.user+" profile"} style={{position:"relative",flexShrink:0,background:"none",border:"none",padding:0,cursor:"pointer"}}>
          <Av av={person.av} avatar={person.avatar} style={{width:38,height:38,borderRadius:11,background:`linear-gradient(135deg,${isHistory?C.muted:person.status?C.green:C.muted},${C.purple})`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:13,fontWeight:700}}/>
          <div style={{position:"absolute",bottom:-2,right:-2,width:10,height:10,borderRadius:"50%",background:isHistory?C.muted:canSend?C.green:C.muted,border:`2px solid ${C.bg}`}}/>
        </button>
        <button onClick={()=>onViewProfile&&onViewProfile(person)} style={{flex:1,background:"none",border:"none",padding:0,cursor:"pointer",color:C.text,textAlign:"left",fontFamily:"DM Sans,sans-serif"}}>
          <div style={{fontWeight:600,fontSize:14,fontFamily:"Syne,sans-serif"}}>@{person.user}</div>
          <div style={{fontSize:11,color:isHistory?C.muted:canSend?C.green:C.gold}}>
            {isHistory?"📖 Read-only history":inGrace?"⏳ Grace period active":canSend?(()=>{const b=distBand(person.dist);return `● ${b.label}`;})():"Out of range"}
          </div>
        </button>
        {person.id&&<ReportButton targetType="user" targetId={person.id} label="⚑"/>}{!isHistory&&person.dist!=null&&(()=>{const b=distBand(person.dist);return(
          <div style={{background:`${b.color}18`,border:`1px solid ${b.color}33`,borderRadius:8,padding:"5px 10px",textAlign:"center",flexShrink:0}}>
            <div style={{fontSize:10,color:b.color,fontWeight:700,whiteSpace:"nowrap"}}>{b.label}</div>
          </div>
        );})()}
      </div>

      {/* Status banners */}
      {isHistory&&(
        <div style={{background:"rgba(104,104,160,.06)",borderBottom:`1px solid ${C.border}`,padding:"9px 14px",display:"flex",gap:8,alignItems:"center",flexShrink:0}}>
          <span>📖</span>
          <span style={{fontSize:12,color:C.muted}}>This conversation is <b style={{color:C.text}}>read-only history</b>. Get back in range together to continue chatting.</span>
        </div>
      )}
      {inGrace&&!isHistory&&(
        <div style={{background:"rgba(245,200,66,.06)",borderBottom:"1px solid rgba(245,200,66,.2)",padding:"8px 14px",display:"flex",gap:8,alignItems:"center",flexShrink:0}}>
          <span>⏳</span><span style={{fontSize:12,color:C.gold}}>Grace period active — chat stays open 24h after leaving range</span>
        </div>
      )}
      {!canSend&&!inGrace&&!isHistory&&(
        <div style={{background:"rgba(104,104,160,.06)",borderBottom:`1px solid ${C.border}`,padding:"8px 14px",display:"flex",gap:8,alignItems:"center",flexShrink:0}}>
          <span>🔒</span>
          <span style={{fontSize:12,color:C.muted}}>
            {!myStatus?"Turn on Free to Chat to reply":!person.status?"@"+person.user+" has their status off":!person.online?"@"+person.user+" is not active recently":person.dist==null?"Distance unknown · turn location on to check range":"Out of range · get back in range together to continue"}
          </span>
        </div>
      )}

      {/* Messages */}
      <div style={{flex:1,overflowY:"auto",padding:"12px 14px 8px",display:"flex",flexDirection:"column",gap:8}}>
        <div style={{textAlign:"center",marginBottom:6}}>
          <span style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:7,padding:"5px 11px",fontSize:11,color:C.muted}}>
            {isHistory?"📖 Chat history — you were in range":"💬 You matched in range · both had Free to Chat on"}
          </span>
        </div>
        {msgs.map(m=>(
          <div key={m.id} style={{display:"flex",justifyContent:m.mine?"flex-end":"flex-start"}}>
            <div style={{maxWidth:"75%",background:m.mine?C.accent:C.card,border:m.mine?"none":`1px solid ${C.border}`,borderRadius:m.mine?"14px 14px 3px 14px":"14px 14px 14px 3px",padding:"9px 13px",boxShadow:m.mine?`0 2px 10px ${C.aG}`:"",opacity:isHistory?.75:1}}>
              <div style={{fontSize:14,lineHeight:1.5,color:m.mine?"white":C.text}}>{m.text}</div>
              <div style={{fontSize:10,color:m.mine?"rgba(255,255,255,.55)":C.muted,marginTop:4,textAlign:m.mine?"right":"left"}}>{m.time} {!m.mine&&<ReportButton targetType="message" targetId={m.id} label="⚑" style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:10,padding:0}}/>}</div>
            </div>
          </div>
        ))}
        <div ref={bottomRef}/>
      </div>

      {/* Input */}
      <div style={{padding:"10px 14px",borderTop:`1px solid ${C.border}`,display:"flex",gap:8,background:C.bg,flexShrink:0}}>
        {isHistory?(
          <div style={{flex:1,background:C.surface,border:`1px solid ${C.border}`,borderRadius:22,padding:"10px 16px",fontSize:13,color:C.muted,display:"flex",alignItems:"center",gap:8}}>
            <span>📖</span><span>Read-only · get back in range to continue</span>
          </div>
        ):(
          <>
            <input value={txt} onChange={e=>setTxt(e.target.value)} onKeyDown={e=>e.key==="Enter"&&send()}
              disabled={!canSend&&!inGrace}
              placeholder={canSend||inGrace?"Message @"+person.user+"…":"Messaging unavailable"}
              style={{flex:1,background:C.surface,border:`1px solid ${C.border}`,borderRadius:22,padding:"10px 16px",color:C.text,fontFamily:"DM Sans,sans-serif",fontSize:13,outline:"none",opacity:canSend||inGrace?1:.5}}/>
            <button onClick={send} disabled={(!canSend&&!inGrace)||!txt.trim()}
              style={{background:C.accent,border:"none",borderRadius:"50%",width:40,height:40,cursor:"pointer",fontSize:16,color:"white",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,boxShadow:`0 2px 9px ${C.aG}`,opacity:(canSend||inGrace)&&txt.trim()?1:.4}}>↑</button>
          </>
        )}
      </div>
    </div>
  );
}

// ─── ONBOARDING SCREEN ───────────────────────────────────────
function OnboardingScreen({onDone}) {
  const [step,setStep]=useState(0); // 0=welcome 1=categories 2=quiethours 3=cap
  const [prefs,setPrefs]=useState({...DEFAULT_BPREFS});
  const toggleCat=id=>setPrefs(p=>({...p,enabled:{...p.enabled,[id]:!p.enabled[id]}}));
  const selCount=Object.values(prefs.enabled).filter(Boolean).length;

  const steps=[
    // ── Step 0: Welcome ──────────────────────────────────────
    <div key="welcome" style={{display:"flex",flexDirection:"column",alignItems:"center",textAlign:"center",padding:"0 8px"}}>
      <div style={{fontSize:56,marginBottom:20}}>📡</div>
      <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:24,marginBottom:10,letterSpacing:-.5}}>
        Nearby <span style={{color:C.accent}}>Broadcasts</span>
      </div>
      <div style={{color:C.muted,fontSize:14,lineHeight:1.7,marginBottom:28,maxWidth:300}}>
        Businesses and advertisers near you can send you one-tap previews of their offers, events and job listings — even if they're beyond your current radius.
      </div>
      <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:14,padding:"14px 16px",marginBottom:24,textAlign:"left",width:"100%"}}>
        {[
          ["🔒","You're invisible by default — browsing never reveals your location"],
          ["🎛️","You choose exactly which categories you want"],
          ["📊","Maximum 3 per day — we filter for relevance, not volume"],
          ["🔕","Quiet hours respected — nothing during sleep"],
        ].map(([ico,txt])=>(
          <div key={txt} style={{display:"flex",gap:11,alignItems:"flex-start",marginBottom:10}}>
            <span style={{fontSize:16,flexShrink:0}}>{ico}</span>
            <span style={{fontSize:13,color:C.muted,lineHeight:1.5}}>{txt}</span>
          </div>
        ))}
      </div>
      <Btn onClick={()=>onDone({...DEFAULT_BPREFS,onboarded:true})} style={{width:"100%",padding:14,fontSize:15}}>Get Started →</Btn>
      <button onClick={()=>onDone({...DEFAULT_BPREFS,onboarded:true})} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:13,marginTop:14}}>Skip for now</button>
    </div>,

    // ── Step 1: Category picker ───────────────────────────────
    <div key="cats" style={{width:"100%"}}>
      <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:22,marginBottom:6}}>What interests you?</div>
      <div style={{color:C.muted,fontSize:13,marginBottom:20,lineHeight:1.6}}>
        Only receive broadcasts in categories you care about. You can change this anytime in settings.
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:8,marginBottom:24}}>
        {BCAST_CATS.map(cat=>{
          const on=!!prefs.enabled[cat.id];
          return(
            <div key={cat.id} onClick={()=>toggleCat(cat.id)}
              style={{background:on?`${C.accent}12`:C.card,border:`1px solid ${on?C.accent:C.border}`,borderRadius:13,padding:"13px 15px",cursor:"pointer",display:"flex",alignItems:"center",gap:12,transition:"all .2s"}}>
              <div style={{width:40,height:40,borderRadius:11,background:on?C.aS:C.surface,border:`1px solid ${on?C.accent:C.border}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:18,transition:"all .2s",flexShrink:0}}>{cat.icon}</div>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:14,fontWeight:600,color:on?C.text:C.muted,marginBottom:2}}>{cat.l}</div>
                <div style={{fontSize:11,color:C.muted}}>{cat.desc}</div>
              </div>
              <div style={{width:22,height:22,borderRadius:"50%",border:`2px solid ${on?C.accent:C.border}`,background:on?C.accent:"transparent",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,transition:"all .2s"}}>
                {on&&<span style={{color:"white",fontSize:12,fontWeight:700}}>✓</span>}
              </div>
            </div>
          );
        })}
      </div>
      <div style={{display:"flex",gap:10}}>
        <Btn ghost onClick={()=>setStep(0)} style={{flex:1,padding:12}}>← Back</Btn>
        <Btn onClick={()=>setStep(2)} style={{flex:2,padding:12}}>{selCount===0?"Skip categories →":`Next → (${selCount} selected)`}</Btn>
      </div>
    </div>,

    // ── Step 2: Quiet hours ──────────────────────────────────
    <div key="quiet" style={{width:"100%"}}>
      <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:22,marginBottom:6}}>Quiet Hours</div>
      <div style={{color:C.muted,fontSize:13,marginBottom:20,lineHeight:1.6}}>
        No broadcasts during these hours. Posts sent in quiet hours expire — they don't stack up and hit you in the morning.
      </div>
      <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:14,padding:18,marginBottom:20}}>
        <div style={{display:"flex",alignItems:"center",gap:14,marginBottom:16}}>
          <div style={{flex:1}}>
            <div style={{fontSize:11,color:C.muted,marginBottom:6,fontWeight:600}}>QUIET FROM</div>
            <select value={prefs.quietStart} onChange={e=>setPrefs(p=>({...p,quietStart:e.target.value}))}
              style={{width:"100%",background:C.surface,border:`1px solid ${C.border}`,borderRadius:9,padding:"10px 12px",color:C.text,fontFamily:"DM Sans,sans-serif",fontSize:14,outline:"none"}}>
              {["20:00","21:00","22:00","23:00","00:00"].map(h=><option key={h} value={h}>{h}</option>)}
            </select>
          </div>
          <div style={{color:C.muted,fontSize:14,paddingTop:20}}>→</div>
          <div style={{flex:1}}>
            <div style={{fontSize:11,color:C.muted,marginBottom:6,fontWeight:600}}>QUIET UNTIL</div>
            <select value={prefs.quietEnd} onChange={e=>setPrefs(p=>({...p,quietEnd:e.target.value}))}
              style={{width:"100%",background:C.surface,border:`1px solid ${C.border}`,borderRadius:9,padding:"10px 12px",color:C.text,fontFamily:"DM Sans,sans-serif",fontSize:14,outline:"none"}}>
              {["06:00","07:00","08:00","09:00","10:00"].map(h=><option key={h} value={h}>{h}</option>)}
            </select>
          </div>
        </div>
        <div style={{background:C.surface,borderRadius:9,padding:"10px 13px",display:"flex",gap:8,alignItems:"center"}}>
          <span style={{fontSize:14}}>🔕</span>
          <span style={{fontSize:12,color:C.muted}}>Quiet {prefs.quietStart} → {prefs.quietEnd} · broadcasts during this window are silently dropped</span>
        </div>
      </div>
      <div style={{display:"flex",gap:10}}>
        <Btn ghost onClick={()=>setStep(1)} style={{flex:1,padding:12}}>← Back</Btn>
        <Btn onClick={()=>setStep(3)} style={{flex:2,padding:12}}>Next →</Btn>
      </div>
    </div>,

    // ── Step 3: Daily cap ────────────────────────────────────
    <div key="cap" style={{width:"100%"}}>
      <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:22,marginBottom:6}}>Daily Limit</div>
      <div style={{color:C.muted,fontSize:13,marginBottom:24,lineHeight:1.6}}>
        How many broadcast notifications do you want per day? We always pick the most relevant ones for you.
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:9,marginBottom:24}}>
        {[
          [1,"Minimal","Just the single most relevant thing near you today"],
          [2,"Low","A couple of the best picks"],
          [3,"Default","Balanced — our recommended setting"],
          [5,"Open","Up to 5 — for people who love local discovery"],
        ].map(([val,label,desc])=>(
          <div key={val} onClick={()=>setPrefs(p=>({...p,dailyCap:val}))}
            style={{background:prefs.dailyCap===val?C.aS:C.card,border:`1px solid ${prefs.dailyCap===val?C.accent:C.border}`,borderRadius:13,padding:"13px 15px",cursor:"pointer",display:"flex",alignItems:"center",gap:12,transition:"all .2s"}}>
            <div style={{width:36,height:36,borderRadius:"50%",border:`2px solid ${prefs.dailyCap===val?C.accent:C.border}`,background:prefs.dailyCap===val?C.accent:"transparent",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:15,color:prefs.dailyCap===val?"white":C.muted,flexShrink:0,transition:"all .2s"}}>{val}</div>
            <div style={{flex:1}}>
              <div style={{fontSize:14,fontWeight:600,color:prefs.dailyCap===val?C.text:C.muted}}>{label} {val===3&&<span style={{fontSize:10,color:C.accent,fontWeight:700,fontFamily:"Syne,sans-serif"}}>RECOMMENDED</span>}</div>
              <div style={{fontSize:11,color:C.muted,marginTop:2}}>{desc}</div>
            </div>
          </div>
        ))}
      </div>
      <div style={{display:"flex",gap:10}}>
        <Btn ghost onClick={()=>setStep(2)} style={{flex:1,padding:12}}>← Back</Btn>
        <Btn onClick={()=>onDone({...prefs,onboarded:true})} style={{flex:2,padding:14,fontSize:15}}>All done ✓</Btn>
      </div>
    </div>,
  ];

  return(
    <div style={{minHeight:"100dvh",background:C.bg,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:24,
      background:`radial-gradient(ellipse at 50% -10%,rgba(255,77,109,.12) 0%,${C.bg} 60%)`}}>
      <div style={{width:"100%",maxWidth:400}}>
        {/* Progress dots */}
        <div style={{display:"flex",justifyContent:"center",gap:7,marginBottom:32}}>
          {[0,1,2,3].map(i=>(
            <div key={i} style={{height:4,borderRadius:2,background:i<=step?C.accent:C.border,width:i===step?28:14,transition:"all .3s"}}/>
          ))}
        </div>
        {steps[step]}
      </div>
    </div>
  );
}

// ─── BROADCAST SETTINGS SCREEN ────────────────────────────────
function BroadcastSettingsScreen({bprefs,onUpdate,onBack,tier}) {
  const [prefs,setPrefs]=useState(bprefs);
  const save=updates=>{const n={...prefs,...updates};setPrefs(n);onUpdate(n);};
  const toggleCat=id=>save({enabled:{...prefs.enabled,[id]:!prefs.enabled[id]}});
  const selCount=Object.values(prefs.enabled).filter(Boolean).length;
  const masterOn=selCount>0;

  return(
    <div style={{padding:"18px 14px 100px"}}>
      {/* Header */}
      <div style={{display:"flex",alignItems:"center",gap:11,marginBottom:20}}>
        <button onClick={onBack} style={{background:"none",border:"none",cursor:"pointer",color:C.muted,fontSize:20,padding:"0 4px"}}>←</button>
        <div>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:20}}>Broadcast Preferences</div>
          <div style={{color:C.muted,fontSize:12,marginTop:2}}>Control what businesses can notify you about</div>
        </div>
      </div>

      {/* Master toggle */}
      <div style={{background:masterOn?`linear-gradient(135deg,rgba(255,77,109,.1),rgba(255,77,109,.04))`:C.card,border:`1px solid ${masterOn?C.accent:C.border}`,borderRadius:14,padding:"14px 16px",marginBottom:18,display:"flex",alignItems:"center",gap:12,transition:"all .3s"}}>
        <div style={{width:40,height:40,borderRadius:12,background:masterOn?C.aS:C.surface,border:`1px solid ${masterOn?C.accent:C.border}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:18}}>📡</div>
        <div style={{flex:1}}>
          <div style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14}}>Nearby Broadcasts</div>
          <div style={{color:C.muted,fontSize:12,marginTop:2}}>{masterOn?`${selCount} categor${selCount===1?"y":"ies"} active · max ${prefs.dailyCap}/day`:"All broadcasts off"}</div>
        </div>
        <div onClick={()=>{
          if(masterOn) save({enabled:{}});
          else save({enabled:Object.fromEntries(BCAST_CATS.map(c=>[c.id,true]))});
        }} style={{width:46,height:26,borderRadius:13,background:masterOn?C.accent:C.border,cursor:"pointer",position:"relative",transition:"background .25s",flexShrink:0}}>
          <div style={{position:"absolute",top:3,left:masterOn?22:3,width:20,height:20,borderRadius:"50%",background:"white",transition:"left .25s",boxShadow:"0 1px 4px rgba(0,0,0,.3)"}}/>
        </div>
      </div>

      {/* Categories */}
      <div style={{fontSize:11,color:C.muted,fontWeight:600,marginBottom:8}}>CATEGORIES</div>
      <div style={{display:"flex",flexDirection:"column",gap:7,marginBottom:20}}>
        {BCAST_CATS.map(cat=>{
          const on=!!prefs.enabled[cat.id];
          return(
            <div key={cat.id} onClick={()=>toggleCat(cat.id)}
              style={{background:on?`${C.accent}08`:C.card,border:`1px solid ${on?C.accent+"44":C.border}`,borderRadius:12,padding:"12px 14px",cursor:"pointer",display:"flex",alignItems:"center",gap:11,transition:"all .2s"}}>
              <span style={{fontSize:20,width:28,textAlign:"center",flexShrink:0}}>{cat.icon}</span>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:13,fontWeight:600,color:on?C.text:C.muted}}>{cat.l}</div>
                <div style={{fontSize:11,color:C.muted,marginTop:1}}>{cat.desc}</div>
              </div>
              <div style={{width:20,height:20,borderRadius:"50%",border:`2px solid ${on?C.accent:C.border}`,background:on?C.accent:"transparent",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,transition:"all .2s"}}>
                {on&&<span style={{color:"white",fontSize:10,fontWeight:700}}>✓</span>}
              </div>
            </div>
          );
        })}
      </div>

      {/* Daily cap */}
      <div style={{fontSize:11,color:C.muted,fontWeight:600,marginBottom:8}}>DAILY LIMIT</div>
      <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:13,padding:"14px 16px",marginBottom:18}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
          <span style={{fontSize:13,color:C.text}}>Max broadcasts per day</span>
          <span style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:18,color:C.accent}}>{prefs.dailyCap}</span>
        </div>
        <div style={{display:"flex",gap:8}}>
          {[1,2,3,5].map(v=>(
            <button key={v} onClick={()=>save({dailyCap:v})} style={{flex:1,padding:"8px 0",borderRadius:9,border:`1px solid ${prefs.dailyCap===v?C.accent:C.border}`,background:prefs.dailyCap===v?C.aS:"transparent",color:prefs.dailyCap===v?C.accent:C.muted,fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:14,cursor:"pointer",transition:"all .2s"}}>{v}</button>
          ))}
        </div>
        <div style={{fontSize:11,color:C.muted,marginTop:10,lineHeight:1.5}}>
          We always pick the most relevant {prefs.dailyCap} for you — closest, freshest, best matched to your categories. Same sender max once per 24h.
        </div>
      </div>

      {/* Quiet hours */}
      <div style={{fontSize:11,color:C.muted,fontWeight:600,marginBottom:8}}>QUIET HOURS</div>
      <div style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:13,padding:"14px 16px",marginBottom:6}}>
        <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:12}}>
          <div style={{flex:1}}>
            <div style={{fontSize:11,color:C.muted,marginBottom:6}}>FROM</div>
            <select value={prefs.quietStart} onChange={e=>save({quietStart:e.target.value})}
              style={{width:"100%",background:C.surface,border:`1px solid ${C.border}`,borderRadius:8,padding:"9px 11px",color:C.text,fontFamily:"DM Sans,sans-serif",fontSize:13,outline:"none"}}>
              {["19:00","20:00","21:00","22:00","23:00","00:00"].map(h=><option key={h} value={h}>{h}</option>)}
            </select>
          </div>
          <div style={{color:C.muted,fontSize:14,paddingTop:18}}>→</div>
          <div style={{flex:1}}>
            <div style={{fontSize:11,color:C.muted,marginBottom:6}}>UNTIL</div>
            <select value={prefs.quietEnd} onChange={e=>save({quietEnd:e.target.value})}
              style={{width:"100%",background:C.surface,border:`1px solid ${C.border}`,borderRadius:8,padding:"9px 11px",color:C.text,fontFamily:"DM Sans,sans-serif",fontSize:13,outline:"none"}}>
              {["06:00","07:00","08:00","09:00","10:00"].map(h=><option key={h} value={h}>{h}</option>)}
            </select>
          </div>
        </div>
        <div style={{background:C.surface,borderRadius:8,padding:"9px 12px",display:"flex",gap:8,alignItems:"center"}}>
          <span style={{fontSize:13}}>🔕</span>
          <span style={{fontSize:11,color:C.muted}}>No broadcasts {prefs.quietStart}–{prefs.quietEnd}. Posts sent during quiet hours expire silently.</span>
        </div>
      </div>

      {/* Sender cooldown note */}
      <div style={{background:C.surface,border:`1px solid ${C.border}`,borderRadius:11,padding:"11px 14px",display:"flex",gap:9,alignItems:"flex-start",marginTop:6}}>
        <span style={{fontSize:14,flexShrink:0}}>⏱️</span>
        <span style={{fontSize:11,color:C.muted,lineHeight:1.6}}>The same business can only notify you <b style={{color:C.text}}>once every 24 hours</b>, regardless of how many posts they make.</span>
      </div>
    </div>
  );
}

// ─── APP ──────────────────────────────────────────────────────
export default function App() {
  const [authed,setAuthed]=useState(false);
  const [online,setOnline]=useState(()=>typeof navigator==="undefined"?true:navigator.onLine);
  useEffect(()=>{const on=()=>setOnline(true),off=()=>setOnline(false);window.addEventListener("online",on);window.addEventListener("offline",off);return()=>{window.removeEventListener("online",on);window.removeEventListener("offline",off);};},[]);
  const [authReady,setAuthReady]=useState(false); // true once the stored session (if any) has been checked
  const [user,setUser]=useState(null);
  const [tab,setTab]=useState("feed"); useEffect(()=>{const f=e=>{window.__sharemeMapTarget=e.detail;setTab("map")};window.addEventListener("shareme-map",f);return ()=>window.removeEventListener("shareme-map",f)},[]); const [focusPost,setFocusPost]=useState(null);
  const [tier,setTier]=useState("free");
  // Launch offer expiry for this account (profiles.launch_until), or null.
  const [launchUntil,setLaunchUntil]=useState(null);
  // The offer only applies while it is running and no paid tier is held.
  const isLaunchOffer=false;
  const [posts,setPosts]=useState(INIT_POSTS);
  const [postsLoading,setPostsLoading]=useState(true);
  const [postsLoadError,setPostsLoadError]=useState(false); const [postsHasMore,setPostsHasMore]=useState(false); const [postsLoadingMore,setPostsLoadingMore]=useState(false); const postsCursorRef=useRef(null);
  // Profile history (12 Dec 2026): every post and comment the user ever
  // made, including expired posts. Posts expire from the public feed,
  // never from the author's own profile. Loaded separately from the
  // feed, whose 50-post limit would otherwise drop older own posts.
  const [myHistory,setMyHistory]=useState({posts:[],comments:[],likesReceived:[]});
  const [showCreate,setSC]=useState(false);
  const [detail,setDetail]=useState(null);
  // Deep link (?post=<id>) from a shared link. The id is read once at
  // load and kept in the URL, so a refresh re-opens the same post and
  // the param survives the sign-in redirect (see AuthScreen).
  const [deepPostId]=useState(()=>{ try{ return new URLSearchParams(window.location.search).get("post"); }catch(e){ return null; } });
  const [deepPost,setDeepPost]=useState(null); // mapped post object for the deep link, or null
  const [deepPostState,setDeepPostState]=useState(deepPostId?"loading":"none"); // "none" | "loading" | "ready" | "gone"
  const [previewAuth,setPreviewAuth]=useState(null); const [passwordRecovery,setPasswordRecovery]=useState(false); // null | "login" | "signup" — AuthScreen opened from the public preview
  const deepOpenedRef=useRef(false); // auto-open the linked post once per load, so closing it does not re-open it
  const [likersFor,setLikersFor]=useState(null);
  const [viewersFor,setViewersFor]=useState(null);
  // Last known location on this device (12 Dec 2026): restored at once
  // so distances are not all Unknown while GPS loads, or when location
  // permission is off in this browser. A fresh fix replaces it, and
  // the banner says when distances are from the last known place.
  const [loc,setLoc]=useState(()=>{
    try{
      const saved=JSON.parse(localStorage.getItem("shareme_last_loc")||"null");
      if(saved&&typeof saved.lat==="number"&&typeof saved.lng==="number"&&Date.now()-(saved.at||0)<7*24*3600000) return {lat:saved.lat,lng:saved.lng};
    }catch(e){}
    return null;
  });
  const [locIsLastKnown,setLocIsLastKnown]=useState(()=>!!loc);
  const locRef=useRef(loc);
  useEffect(()=>{ locRef.current=loc; },[loc]);
  const [locationError,setLocationError]=useState(null); // null | "denied" | "unavailable"
  const [locationAttempt,setLocationAttempt]=useState(0);
  const [upConf,setUpConf]=useState(null);
  const [toast,setToast]=useState(null); // short info toast (post published / under review)
  const showToast=msg=>{ setToast(msg); setTimeout(()=>setToast(null),4500); };
  const [postError,setPostError]=useState(null); // shown when saving a post fails — never pretend it saved
  // Daily shares are derived from the user's own posts, so they survive
  // a refresh instead of resetting to zero.
  const _todayStart=new Date(); _todayStart.setHours(0,0,0,0);
  const _storedShares=(()=>{try{const r=JSON.parse(localStorage.getItem("shareme_post_count_"+(user?.id||""))||"{}");return r.day===_todayStart.toDateString()?r.count||0:0}catch{return 0}})(); const [limitTick,setLimitTick]=useState(0); useEffect(()=>{const i=setInterval(()=>setLimitTick(x=>x+1),1000);return ()=>clearInterval(i)},[]); const sharesUsed=Math.max(user?.id?posts.filter(p=>p.uid===user.id&&p.mod==="approved"&&p.createdAt&&p.createdAt>=_todayStart.getTime()).length:0,_storedShares);
  const worldUsed=!!(user?.id&&posts.some(p=>p.uid===user.id&&p.createdAt&&p.createdAt>Math.max(Date.now()-24*3600*1000,Date.parse('2026-12-13T21:29:00Z'))&&(p.reachKm||0)>=20000&&p.locZone!=="none"));
  const [unread,setUnread]=useState(0); // unread alerts badge
  const seenNotifIdsRef=useRef(new Set()); // alerts seen this visit, stay highlighted
  // Real alerts live in public.notifications. Unread DMs are messages that
  // arrived after this session started, or after the thread was last opened.
  const [notifs,setNotifs]=useState([]);
  // Moderation (admin only) and GDPR export.
  const [showModeration,setShowModeration]=useState(false);
  const [openReportCount,setOpenReportCount]=useState(0);
  const [exportState,setExportState]=useState(null);
  const _storedLast=(()=>{try{return Number(localStorage.getItem("shareme_last_post_"+(user?.id||"")))||0}catch{return 0}})(); const lastPostTime=(limitTick,Math.max(user?.id?(posts.filter(p=>p.uid===user.id&&p.mod==="approved"&&p.createdAt).reduce((m,p)=>Math.max(m,p.createdAt),0)||0):0,_storedLast))||null; // burst protection
  useEffect(()=>{ if(!user?.id) return; try{ if(lastPostTime) localStorage.setItem("shareme_last_post_"+user.id,String(Math.max(lastPostTime,Number(localStorage.getItem("shareme_last_post_"+user.id))||0))); const _r=JSON.parse(localStorage.getItem("shareme_post_count_"+user.id)||"{}"); const _c=_r.day===_todayStart.toDateString()?(_r.count||0):0; localStorage.setItem("shareme_post_count_"+user.id,JSON.stringify({day:_todayStart.toDateString(),count:Math.max(_c,sharesUsed)})); }catch{} },[user?.id,lastPostTime,sharesUsed]); // seed post limits
  const [viewingProfile,setViewingProfile]=useState(null); // public profile overlay
  // Messaging + groups state
  const [myStatus,setMyStatus]=useState(false);
  const [convos,setConvos]=useState(INIT_CONVOS);
  const [groups,setGroups]=useState(INIT_GROUPS);
  const [channels,setChannels]=useState(INIT_CHANNELS);
  const [blockedIds,setBlockedIds]=useState(new Set());
  const nearbyBandCacheRef=useRef({at:0,byId:{}}); // ids of users this account blocked (public.blocks)
  const [activeChat,setActiveChat]=useState(null); // {type:"dm"|"group"|"channel", data}
  const [showCreateGroup,setShowCreateGroup]=useState(false);
  const [showCreateChannel,setShowCreateChannel]=useState(false);
  const [msgUnread,setMsgUnread]=useState(0);
  // Privacy — ghost by default
  const [privacySettings,setPrivacySettings]=useState({
    defaultZone:"area", freeToChat:false, nearbyVisible:false,
    allowExactPin:false,
  });
  const [bprefs,setBprefs]=useState({...DEFAULT_BPREFS});
  const [showOnboarding,setShowOnboarding]=useState(false);

  useEffect(()=>{
    if(typeof window!=="undefined"&&new URLSearchParams(window.location.search).get("upgraded")==="1"){
      window.history.replaceState({},"",window.location.pathname);
      setReturnedFromCheckout(true);
    }
  },[]);
  // Clear every piece of per-user state when the session ends, so the
  // previous account's profile, posts, chats, alerts and settings can
  // never survive a sign-out and leak into the next sign-in. (This only
  // runs from auth callbacks / sign-out taps, i.e. after first render,
  // so referencing setters declared below it is safe — the same pattern
  // the auth effect below already uses for refreshTier/loadProfile.)
  const resetLocalSession=()=>{
    setUser(null); setAuthed(false); setTier("free"); setLaunchUntil(null);
    setProfile(null);
    setPosts(INIT_POSTS); setPostsLoading(true);
    setConvos(INIT_CONVOS); setGroups(INIT_GROUPS); setChannels(INIT_CHANNELS); setBlockedIds(new Set());
    setNotifs([]); setUnread(0); setMsgUnread(0);
    setNearby([]); setLoc(null); setLocIsLastKnown(false); setLocationError(null);
    setDetail(null); setLikersFor(null); setViewingProfile(null);
    deepOpenedRef.current=false; // a later sign-in may land on the linked post again
    setShowOnboarding(false); setShowModeration(false); setSC(false); setShowCreateGroup(false); setShowCreateChannel(false);
    setActiveChat(null); setTab("feed");
    setMyStatus(false);
    setPrivacySettings({defaultZone:"area",freeToChat:false,nearbyVisible:false,allowExactPin:false});
    setBprefs({...DEFAULT_BPREFS});
    setOpenReportCount(0); setExportState(null); setUpConf(null); setToast(null); setPostError(null); setReturnedFromCheckout(false);
  };
  // Sign out, and make sure this device actually ends up signed out.
  // supabase.auth.signOut() defaults to global scope: it revokes the
  // session on the server first, and if that request fails (offline,
  // expired/invalid token, server error) it returns an error and KEEPS
  // the local session, so no SIGNED_OUT event fires and the app stays
  // signed in — which is why sign-out sometimes did nothing. A
  // local-scope sign-out removes the session from this device first, so
  // it always clears this device; try the global revoke first so other
  // devices are signed out too when possible. Either way, clear the
  // local UI state: once the user asked to sign out, the app must never
  // stay on their account.
  const handleSignOut=async()=>{
    if(supabase){
      try{
        const {error}=await supabase.auth.signOut();
        if(error){ const r2=await supabase.auth.signOut({scope:"local"}); if(r2.error) console.error("sign out",r2.error); }
      }catch(e){ console.error("sign out",e); }
    }
    resetLocalSession();
  };

  useEffect(()=>{
    if(!supabase){ setAuthReady(true); return; }
    supabase.auth.getSession().then(({data})=>{
      const session=data.session;
      if(session?.user){
        setUser({
          id:session.user.id,
          name:session.user.user_metadata?.full_name||session.user.email?.split("@")[0]||"You",
          email:session.user.email,
          emailConfirmed:!!session.user.email_confirmed_at,
          createdAt:session.user.created_at,
          provider:session.user.app_metadata?.provider||"email",
        });
        setAuthed(true);
        refreshTier(session.user.id);
        loadProfile(session.user.id);
      }
    }).catch(e=>console.error("get session",e)).finally(()=>setAuthReady(true));
    // Only a session-carrying event signs the user in, and only
    // SIGNED_OUT (or the initial check finding no session) signs them
    // out. Any other event without a session must not clear the UI: the
    // listener can fire while the user is mid-sign-up, and clearing
    // authed there unmounted the form from under them.
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
      if(event==="PASSWORD_RECOVERY") setPasswordRecovery(true);
      if(session?.user){
        setUser({
          id:session.user.id,
          name:session.user.user_metadata?.full_name||session.user.email?.split("@")[0]||"You",
          email:session.user.email,
          emailConfirmed:!!session.user.email_confirmed_at,
          createdAt:session.user.created_at,
          provider:session.user.app_metadata?.provider||"email",
        });
        setAuthed(true);
        refreshTier(session.user.id);
        loadProfile(session.user.id);
      }else if(event==="SIGNED_OUT"||event==="INITIAL_SESSION"){
        resetLocalSession();
      }
    });
    return()=>subscription.unsubscribe();
  },[]);

  // ── Step 3: real posts from Supabase ────────────────────────
  const initials = name => (name || "U").slice(0, 2).toUpperCase();
  const mapDbPost = (row, profilesById, commentsByPost, likesByPost, commentLikesById={}) => {
    const prof = profilesById[row.user_id];
    const uname = prof?.username || prof?.display_name || "user";
    // Where the post sits: its own coordinates, else where its author was
    // last seen, so the one visibility rule still works for posts made
    // without a location. If neither exists the post has no place.
    // No-location posts must never fall back to the author's last
    // seen place, that would leak the location they chose to hide.
    const plat = row.loc_zone==="none" ? null : (row.lat ?? null);
    const plng = row.loc_zone==="none" ? null : (row.lng ?? null);
    return {
      id: row.id, uid: row.user_id, user: uname, av: initials(uname), avatar: prof?.avatar_url || null,
      type: row.type || "text", cat: row.category || "general",
      content: row.content, link: row.link || undefined,
      img: row.image_url || undefined, tags: row.tags || [],
      isAd: !!row.is_ad, durH: row.duration_hours ?? 24,
      expiresAt: row.expires_at ? Date.parse(row.expires_at) : null,
      createdAt: row.created_at ? Date.parse(row.created_at) : Date.now(),
      lat: plat, lng: plng,
      locZone: row.loc_zone || "area", // pin precision only now (area/exact); old zones still resolve
      reachKm: row.reach_km ?? zoneKm(row.loc_zone || "area"), // how far this post travels (stored at creation)
      weatherTemp: row.weather_temp ?? null, weatherCode: row.weather_code ?? null, weatherIsDay: row.weather_is_day ?? null, // snapshot at posting time, null on old posts
      dist: (plat!=null&&plng!=null&&loc) ? Math.max(0.1,Math.round(haversineKm(loc.lat,loc.lng,plat,plng)*10)/10) : null, // no stored location (or no viewer location): show unknown, never a fake 0.1 km
      time: timeAgo(row.created_at),
      likes: (likesByPost[row.id] || []).length,
      likedByMe: (likesByPost[row.id] || []).some(l => l.user_id === user?.id),
      reach: 0, views: row.views || 0, isDemo: false,
      mod: row.moderation_status || "approved", // approved | pending | rejected
      comments: (commentsByPost[row.id] || []).map(c => {
        const cp = profilesById[c.user_id];
        const cn = cp?.username || cp?.display_name || "user";
        return {id: c.id, uid: c.user_id, user: cn, av: initials(cn), avatar: cp?.avatar_url || null, text: c.content, time: timeAgo(c.created_at), likes: (commentLikesById[c.id]||[]).length, likedByMe: (commentLikesById[c.id]||[]).some(l=>l.user_id===user?.id)};
      }),
    };
  };
  // Live feed (12 Dec 2026): posts, comments and likes reload in
  // place on a poll, nobody should refresh the page to see new posts.
  const POSTS_PAGE=30;
  const loadPosts=async(cursor=null)=>{
    if(!supabase) return;
    {
      let q=supabase.from("posts").select("*").order("created_at",{ascending:false}).order("id",{ascending:false}).limit(POSTS_PAGE);
      if(cursor) q=q.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`);
      const {data: rows, error} = await q;
      if(error) { console.error("load posts", error); setPostsLoadError(true); setPostsLoading(false); return; }
      const userIds = [...new Set((rows || []).map(r=>r.user_id))];
      const {data: profs} = await supabase.from("profiles").select("id,username,display_name,avatar_url").in("id", userIds.length ? userIds : ["00000000-0000-0000-0000-000000000000"]);
      const profilesById = Object.fromEntries((profs || []).map(pr=>[pr.id, pr]));
      const postIds = (rows || []).map(r=>r.id);
      const {data: cmts} = postIds.length
        ? await supabase.from("comments").select("*").in("post_id", postIds).order("created_at", {ascending:true})
        : {data: []};
      const {data: likes} = postIds.length
        ? await supabase.from("post_likes").select("post_id,user_id").in("post_id", postIds)
        : {data: []};
      const commentsByPost = {};
      (cmts || []).forEach(c=>{ (commentsByPost[c.post_id] = commentsByPost[c.post_id] || []).push(c); });
      const likesByPost = {};
      (likes || []).forEach(l=>{ (likesByPost[l.post_id] = likesByPost[l.post_id] || []).push(l); });
      const commentLikesById = await fetchCommentLikes((cmts||[]).map(c=>c.id));
      const mapped=(rows || []).map(r=>mapDbPost(r, profilesById, commentsByPost, likesByPost, commentLikesById)).map(p=>{
        const l=locRef.current;
        if(!l||p.lat==null||p.lng==null||p.locZone==="none") return p;
        return {...p,dist:Math.max(0.1,Math.round(haversineKm(l.lat,l.lng,p.lat,p.lng)*10)/10)};
      });
      if(rows&&rows.length) postsCursorRef.current={created_at:rows[rows.length-1].created_at,id:rows[rows.length-1].id};
      setPostsHasMore((rows||[]).length===POSTS_PAGE);
      setPosts(prev=>{
        const freshIds=new Set(mapped.map(x=>x.id));
        if(cursor){
          const older=mapped.filter(x=>!prev.some(y=>y.id===x.id));
          return [...prev,...older].sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
        }
        // Poll refresh: replace first page, keep older paged posts and optimistic own posts.
        const optimistic=prev.filter(x=>x.uid===user?.id&&!freshIds.has(x.id)&&(Date.now()-(x.createdAt||0)<120000));
        const oldestFresh=mapped.length?Math.min(...mapped.map(x=>x.createdAt||0)):Infinity;
        const older=prev.filter(x=>!freshIds.has(x.id)&&(x.createdAt||0)<oldestFresh&&!(x.uid===user?.id&&Date.now()-(x.createdAt||0)<120000));
        return [...optimistic,...mapped,...older];
      });
      setPostsLoadError(false);
      setPostsLoading(false);
      // Open post stays current too, comments arrive while viewing.
      setDetail(d=>{
        if(!d) return d;
        const fresh=mapped.find(x=>x.id===d.id);
        return fresh?{...d,comments:fresh.comments,likes:fresh.likes,likedByMe:fresh.likedByMe,views:Math.max(fresh.views||0,d.views||0)}:d;
      });
    }
  };
  useEffect(()=>{ if(authed) loadPosts(); },[authed]);
  const loadMorePosts=async()=>{ if(postsLoadingMore||!postsHasMore||!postsCursorRef.current)return; setPostsLoadingMore(true); try{await loadPosts(postsCursorRef.current);}finally{setPostsLoadingMore(false);} };

  // ── Profile history: all my posts and comments, forever ─────
  // The posts policy lets an author read their own posts even after
  // they expire (supabase-profile-history.sql), so this query returns
  // the full history, not only active posts. Comments I made on other
  // people's posts are kept too, even if that post later expires and
  // is no longer readable, the comment itself still shows.
  const loadMyHistory=async()=>{
    if(!supabase || !user?.id) return;
    {
      const uid=user.id;
      const {data:myRows} = await supabase.from("posts").select("*").eq("user_id",uid).order("created_at",{ascending:false}).limit(200);
      const myIds=(myRows||[]).map(r=>r.id);
      const {data:myCmts} = await supabase.from("comments").select("*").eq("user_id",uid).order("created_at",{ascending:false}).limit(200);
      const {data:cmtsOnMine} = myIds.length ? await supabase.from("comments").select("*").in("post_id",myIds).order("created_at",{ascending:true}) : {data:[]};
      const {data:likesOnMine} = myIds.length ? await supabase.from("post_likes").select("post_id,user_id").in("post_id",myIds) : {data:[]};
      const commentPostIds=[...new Set((myCmts||[]).map(c=>c.post_id))];
      const {data:commentPosts} = commentPostIds.length ? await supabase.from("posts").select("id,content,link,type,user_id,expires_at,moderation_status").in("id",commentPostIds) : {data:[]};
      const profileIds=[...new Set([uid,...(cmtsOnMine||[]).map(c=>c.user_id),...(likesOnMine||[]).map(l=>l.user_id),...(commentPosts||[]).map(p=>p.user_id)])];
      const {data:profs} = await supabase.from("profiles").select("id,username,display_name,avatar_url").in("id",profileIds.length?profileIds:["00000000-0000-0000-0000-000000000000"]);
      const profilesById=Object.fromEntries((profs||[]).map(pr=>[pr.id,pr]));
      const commentsByPost={};
      (cmtsOnMine||[]).forEach(c=>{ (commentsByPost[c.post_id]=commentsByPost[c.post_id]||[]).push(c); });
      const likesByPost={};
      (likesOnMine||[]).forEach(l=>{ (likesByPost[l.post_id]=likesByPost[l.post_id]||[]).push(l); });
      const commentLikesById=await fetchCommentLikes((cmtsOnMine||[]).map(c=>c.id));
      const myPostsMapped=(myRows||[]).map(r=>mapDbPost(r,profilesById,commentsByPost,likesByPost,commentLikesById));
      const postById=Object.fromEntries(myPostsMapped.map(p=>[p.id,p]));
      (commentPosts||[]).forEach(r=>{ if(!postById[r.id]) postById[r.id]={id:r.id,uid:r.user_id,content:r.content,link:r.link||undefined,type:r.type||"text",expiresAt:r.expires_at?Date.parse(r.expires_at):null,mod:r.moderation_status||"approved"}; });
      const myCommentsMapped=(myCmts||[]).map(c=>({id:c.id,postId:c.post_id,text:c.content,time:timeAgo(c.created_at),createdAt:c.created_at?Date.parse(c.created_at):Date.now(),post:postById[c.post_id]||null}));
      const likesReceived=(likesOnMine||[]).map(l=>{ const lp=profilesById[l.user_id]; const ln=lp?.username||lp?.display_name||"user"; return {postId:l.post_id,uid:l.user_id,user:ln,av:initials(ln),avatar:lp?.avatar_url||null,post:postById[l.post_id]||null}; });
      setMyHistory({posts:myPostsMapped,comments:myCommentsMapped,likesReceived});
    }
  };
  useEffect(()=>{ if(authed) loadMyHistory(); },[authed,user?.id]);

  // ── Deep link (?post=<id>) ────────────────────────────────────
  // Fetch that one post directly, with no sign-in required: the posts
  // policy lets everyone read approved, unexpired posts, and profiles
  // are readable by everyone, so this works for a logged-out visitor
  // too. A post that is not found, expired, removed or still pending
  // (invisible to anyone but its author) comes back as "gone".
  const loadDeepPost=async()=>{
    if(!deepPostId||!supabase){ setDeepPost(null); setDeepPostState("gone"); return; }
    setDeepPostState("loading");
    const {data:row,error}=await supabase.from("posts").select("*").eq("id",deepPostId).maybeSingle();
    if(error||!row){ if(error) console.error("load shared post",error); setDeepPost(null); setDeepPostState("gone"); return; }
    const isMine=user?.id&&row.user_id===user.id;
    const expired=row.expires_at&&Date.parse(row.expires_at)<=Date.now();
    if((row.moderation_status!=="approved"&&!isMine)||expired){ setDeepPost(null); setDeepPostState("gone"); return; }
    const {data:prof}=await supabase.from("profiles").select("id,username,display_name,avatar_url").eq("id",row.user_id).maybeSingle();
    const profilesById=prof?{[prof.id]:prof}:{};
    const {data:cmts}=await supabase.from("comments").select("*").eq("post_id",row.id).order("created_at",{ascending:true});
    const {data:likes}=await supabase.from("post_likes").select("post_id,user_id").eq("post_id",row.id);
    const commentsByPost={[row.id]:cmts||[]};
    const likesByPost={[row.id]:likes||[]};
    const commentLikesById=await fetchCommentLikes((cmts||[]).map(c=>c.id));
    setDeepPost(mapDbPost(row,profilesById,commentsByPost,likesByPost,commentLikesById));
    setDeepPostState("ready");
  };
  useEffect(()=>{ if(deepPostId) loadDeepPost(); },[deepPostId]);
  // Signing in can make a post visible that the anonymous read could
  // not see (your own still-pending post): re-check once signed in.
  useEffect(()=>{ if(deepPostId&&authed&&deepPostState==="gone") loadDeepPost(); },[authed]);

  // Distances are baked into posts when they load, but posts load before
  // the GPS fix arrives, so every dist is null ("Unknown") and never
  // updates — even after the location comes in. Recompute them from the
  // stored coordinates whenever the viewer's location arrives or changes.
  // Groups carry their own coordinates too, so recompute theirs as well.
  useEffect(()=>{
    if(!loc) return;
    setPosts(ps=>ps.map(p=>{
      if(p.lat==null||p.lng==null) return p;
      const d=Math.max(0.1,Math.round(haversineKm(loc.lat,loc.lng,p.lat,p.lng)*10)/10);
      return d===p.dist ? p : {...p,dist:d};
    }));
    setGroups(gs=>gs.map(g=>{
      if(g.lat==null||g.lng==null) return g;
      const d=Math.max(0.1,Math.round(haversineKm(loc.lat,loc.lng,g.lat,g.lng)*10)/10);
      return d===g.dist ? g : {...g,dist:d};
    }));
    setMyHistory(h=>({...h,posts:h.posts.map(p=>{
      if(p.lat==null||p.lng==null) return p;
      const d=Math.max(0.1,Math.round(haversineKm(loc.lat,loc.lng,p.lat,p.lng)*10)/10);
      return d===p.dist ? p : {...p,dist:d};
    })}));
    setDetail(d=>{
      if(!d||d.lat==null||d.lng==null) return d;
      const dist=Math.max(0.1,Math.round(haversineKm(loc.lat,loc.lng,d.lat,d.lng)*10)/10);
      return dist===d.dist ? d : {...d,dist};
    });
  // posts.length too (12 Dec 2026): if the last known location arrives
  // before the posts finish loading, the recompute runs on an empty
  // feed and distances stay Unknown even though the banner says they
  // are from your last known place. Rerun when posts arrive.
  },[loc,posts.length]);


  // Ask for the device location on sign-in, and re-ask every 5 minutes
  // while signed in, so last_seen stays fresh and a permission granted
  // later is picked up. Without a location, nearby people can never match.
  useEffect(()=>{
    if(!authed) return;
    const onFix=p=>{
      const fresh={lat:p.coords.latitude,lng:p.coords.longitude};
      setLoc(fresh); setLocIsLastKnown(false); setLocationError(null);
      try{ localStorage.setItem("shareme_last_loc",JSON.stringify({...fresh,at:Date.now()})); }catch(e){}
    };
    const ask=()=>{
      if(!navigator.geolocation){ setLocationError("unavailable"); return; }
      // High-accuracy GPS first; indoors that fix often takes longer
      // than the timeout, so fall back to a fast low-accuracy fix
      // (wifi/cell) instead of leaving the user with no location and
      // every distance "Unknown". A rough fix is plenty for kilometre
      // distances. Permission denied (code 1) is different from a
      // timeout: retrying cannot fix it, the banner must say how to
      // allow location in this browser, and the last known location
      // is kept so distances still show from there.
      navigator.geolocation.getCurrentPosition(
        onFix,
        err=>{
          if(err&&err.code===1){ setLocationError("denied"); return; }
          navigator.geolocation.getCurrentPosition(
            onFix,
            err2=>{ setLocationError(err2&&err2.code===1?"denied":"unavailable"); },
            {enableHighAccuracy:false,timeout:15000,maximumAge:60000}
          );
        },
        {enableHighAccuracy:true,timeout:8000}
      );
    };
    ask();
    const iv=setInterval(ask, 5*60*1000);
    return ()=>clearInterval(iv);
  },[authed,locationAttempt]);

  const retryLocation=()=>{
    // Keep the last known location while retrying, so distances do
    // not all flip back to Unknown during the retry.
    setLocationError(null);
    setLocationAttempt(attempt=>attempt+1);
  };

  // Publish my recent location so nearby people can find me. Only a
  // distance is ever returned to other users, never my coordinates.
  const [nearby,setNearby]=useState([]);
  useEffect(()=>{
    if(!supabase||!user?.id||!loc||locIsLastKnown) return; // never publish a stale place as fresh
    supabase.rpc("update_presence",{p_lat:loc.lat,p_lng:loc.lng})
      .then(({error})=>{ if(error) console.error("publish location",error); });
  },[loc,locIsLastKnown,user?.id]);
  useEffect(()=>{
    if(!supabase||!user?.id) return;
    const beat=()=>{ if(document.visibilityState==="visible") supabase.rpc("presence_heartbeat").then(({error})=>{if(error)console.error("presence heartbeat",error);}); };
    beat();
    const iv=setInterval(beat,60000);
    document.addEventListener("visibilitychange",beat);
    return ()=>{clearInterval(iv);document.removeEventListener("visibilitychange",beat);};
  },[user?.id]);
  useEffect(()=>{
    if(!authed||!supabase||!user?.id||!loc||locIsLastKnown||!myStatus||!privacySettings.nearbyVisible){ setNearby([]); return; } // nearby people need a fresh location, not the last known place
    let cancelled=false;
    (async()=>{
      const {data,error}=await supabase.rpc("nearby_people");
      if(error||cancelled){ if(error) console.error("load nearby",error); return; }
      const list=(data||[]).map(r=>{
        const name=r.username||r.display_name||"user";
        return {id:r.id,user:name,av:name.slice(0,2).toUpperCase(),avatar:r.avatar_url||null,bio:r.bio||"",status:true,online:!!r.is_active,lastSeen:null,dist:BAND_KM[r.band]??null};
      });
      if(!cancelled) setNearby(list);
    })();
    return ()=>{cancelled=true;};
  },[authed,loc,myStatus,privacySettings.nearbyVisible]);

  const like=async(id,l)=>{
    setPosts(ps=>ps.map(p=>p.id===id?{...p,likes:p.likes+(l?1:-1),likedByMe:l}:p));
    // The open post detail is a snapshot: update its count too, or the
    // number in the detail view never moves when you tap like there.
    setDetail(prev=>prev?.id===id?{...prev,likes:prev.likes+(l?1:-1),likedByMe:l}:prev);
    if(!supabase || !user?.id) return;
    if(l) { const {error} = await supabase.from("post_likes").insert({post_id:id, user_id:user.id}); if(error) console.error("like", error);
      else { const post=posts.find(p=>p.id===id); if(post?.uid) notifyUser(post.uid,"like",id,`${user.name} liked your post`); } }
    else { const {error} = await supabase.from("post_likes").delete().eq("post_id", id).eq("user_id", user.id); if(error) console.error("unlike", error); }
  };
  // Like a comment: shown on the comment, not in profile counters.
  const likeComment=async(postId,commentId,liked)=>{
    if(!user?.id){ showToast("Sign in to like comments."); return; }
    const apply=(post)=>post?.id===postId?{...post,comments:(post.comments||[]).map(c=>c.id===commentId?{...c,likes:Math.max(0,(c.likes||0)+(liked?1:-1)),likedByMe:liked}:c)}:post;
    setPosts(ps=>ps.map(apply));
    setDetail(prev=>prev?apply(prev):prev);
    setDeepPost(prev=>prev?apply(prev):prev);
    setMyHistory(h=>({...h,posts:h.posts.map(apply)}));
    if(!supabase) return;
    const {error}=liked
      ? await supabase.from("comment_likes").insert({comment_id:commentId,user_id:user.id})
      : await supabase.from("comment_likes").delete().eq("comment_id",commentId).eq("user_id",user.id);
    if(error){ console.error("comment like",error); showToast(friendlyWriteError(error,"Could not save your comment like. Please try again.")); }
  };
  const comment=async(pid,txt)=>{
    const uname = user.name.toLowerCase().replace(/ /g,"_");
    let cid = Date.now();
    if(supabase && user?.id){
      // Automatic text check: block comments that are not approved before
      // saving. moderate-post returns "pending" (held) for flagged text
      // such as profanity, not only "rejected" for severe content, and
      // comments have no held-for-review queue like posts do, so a held
      // comment used to be saved live anyway. That is why "fuck you"
      // appeared live on 11 December 2026. Block rejected and held.
      // Masking with asterisks was considered the same day and rejected
      // by Tareq: blocking is simpler and safer.
      try{
        const {data:mod} = await supabase.functions.invoke("moderate-post",{body:{text:txt}});
        if(mod?.decision && mod.decision!=="approved"){ showToast("This comment couldn't be posted — it goes against the community rules."); return; }
      }catch(e){ console.error("moderate comment",e); }
      const {data, error} = await supabase.from("comments").insert({post_id:pid, user_id:user.id, content:txt}).select("id").single();
      // Never show a comment that did not save (12 Dec 2026): the old
      // code added it to the screen even when the insert failed, so it
      // looked live and then vanished on reload, as if it was deleted.
      if(error){ console.error("comment", error); showToast(friendlyWriteError(error,"Could not save your comment. Please try again.")); return; }
      if(data?.id) { cid = data.id;
        const post=posts.find(p=>p.id===pid); if(post?.uid) notifyUser(post.uid,"comment",pid,`${user.name} commented on your post: ${txt.slice(0,80)}`); }
    }
    const c={id:cid,uid:user?.id,user:uname,av:user.name.slice(0,2).toUpperCase(),avatar:profile?.avatar_url||null,text:txt,time:"just now",likes:0};
    setPosts(ps=>ps.map(p=>p.id===pid?{...p,comments:p.comments.some(x=>x.id===c.id)?p.comments:[...p.comments,c]}:p));
    setDetail(prev=>prev?.id===pid?{...prev,comments:prev.comments.some(x=>x.id===c.id)?prev.comments:[...prev.comments,c]}:prev);
    setMyHistory(h=>({...h,comments:[{id:c.id,postId:pid,text:txt,time:"just now",createdAt:Date.now(),post:posts.find(p=>p.id===pid)||null},...h.comments.filter(x=>x.id!==c.id)]}));
  };
  const newPost=async p=>{
    const t=gT(tier);
    if(!supabase||!user?.id){ const error="You are not signed in on this site. Sign in, then post again."; setPostError(error); return {ok:false,error}; }
    const burst=canPost(lastPostTime,t.burstMins);
    if(!burst.ok){ const error=`Please wait ${burst.waitMins} minute${burst.waitMins!==1?"s":""} before sharing again.`; setPostError(error); return {ok:false,error}; }
    // One rule: a post travels as far as its poster paid for — the
    // poster's tier radius. The zone no longer affects reach; it only
    // decides how precise the pin looks. World is stored as 20000 km —
    // JSON has no Infinity, same trap as the People list.
    const reachKm = p.reachKm || 5;
    const uname = user.name.toLowerCase().replace(/ /g,"_");
    let imageUrl;
    // Upload a photo to Supabase Storage instead of keeping it in memory.
    if(p.img && typeof p.img === "string" && p.img.startsWith("data:") && supabase && user?.id){
      try{
        // Convert the data URL to a Blob directly. fetch(data:...) is
        // blocked by our CSP connect-src, which made every photo upload
        // throw before it reached Supabase (13 Dec 2026).
        const comma=p.img.indexOf(",");
        const mime=(p.img.slice(5,comma).split(";")[0])||"image/jpeg";
        const bin=atob(p.img.slice(comma+1));
        const bytes=new Uint8Array(bin.length);
        for(let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
        const blob=new Blob([bytes],{type:mime});
        const path = user.id + "/" + Date.now() + ".jpg";
        const {error: upErr} = await supabase.storage.from("post-images").upload(path, blob, {contentType: blob.type || "image/jpeg"});
        if(upErr){ console.error("photo upload", upErr); const error="Your photo could not be uploaded: "+(upErr.message||"please try again."); setPostError(error); return {ok:false,error}; }
        imageUrl = supabase.storage.from("post-images").getPublicUrl(path).data.publicUrl;
      }catch(e){ console.error("photo upload", e); const error="Your photo could not be uploaded. Please check your connection and try again."; setPostError(error); return {ok:false,error}; }
    } else if(p.img){ imageUrl = p.img; }
    // Weather snapshot at posting time, never blocks the post: if the
    // fetch fails or there is no location, the post saves without it.
    const noLocation = p.locZone==="none";
    const storedCoords = noLocation||!loc ? {lat:null,lng:null} : (p.locZone==="exact" ? {lat:loc.lat,lng:loc.lng} : blurCoords(loc.lat,loc.lng,p.locZone==="area2"?2:p.locZone==="area1"?1:0.5));
    const weather = (!noLocation&&loc) ? await fetchWeather(loc.lat,loc.lng) : null;
    let dbId = Date.now();
    if(supabase && user?.id){
      const {data, error} = await supabase.from("posts").insert({
        user_id: user.id, type: p.type || "text", category: p.cat || "general",
        content: p.content, link: p.link || null, image_url: imageUrl || null,
        tags: p.tags || [], loc_zone: p.locZone || "area",
        reach_km: reachKm,
        lat: storedCoords.lat, lng: storedCoords.lng,
        weather_temp: weather?.temp ?? null, weather_code: weather?.code ?? null, weather_is_day: weather?.isDay ?? null,
        duration_hours: (p.durH===Infinity?null:p.durH) ?? null,
        expires_at: p.expiresAt ? new Date(p.expiresAt).toISOString() : null,
      }).select("id").single();
      if(error){ console.error("create post", error); const msg="Could not save your post: "+(error.message||"please try again."); setPostError(msg); return {ok:false,error:msg}; }
      if(data?.id) dbId = data.id; 
    }
    const savedInDb = !!(supabase && user?.id && typeof dbId === "string");
    setPosts(ps=>[{id:dbId,uid:user.id,user:uname,av:user.name.slice(0,2).toUpperCase(),avatar:profile?.avatar_url||null,lat:storedCoords.lat,lng:storedCoords.lng,dist:pinDistKm(dbId),time:"just now",createdAt:Date.now(),likes:0,reach:0,views:0,comments:[],img:imageUrl,...p,img:imageUrl,dist: (!noLocation&&loc) ? 0 : null,reachKm,weatherTemp:weather?.temp??null,weatherCode:weather?.code??null,weatherIsDay:weather?.isDay??null,isDemo:false,mod:savedInDb?"pending":"approved"},...ps]);
    // Automatic content check (server-side, Sightengine): the post starts
    // hidden (pending) and only goes live when the check clears it.
    if(savedInDb){
      try{
        const {data:mod} = await supabase.functions.invoke("moderate-post",{body:{post_id:dbId}});
        const decision=mod?.decision;
        if(decision==="approved"){ try{localStorage.setItem("shareme_last_post_"+user.id,String(Date.now()));const _d=new Date();_d.setHours(0,0,0,0);const _r=JSON.parse(localStorage.getItem("shareme_post_count_"+user.id)||"{}");localStorage.setItem("shareme_post_count_"+user.id,JSON.stringify({day:_d.toDateString(),count:(_r.day===_d.toDateString()?(_r.count||0):0)+1}))}catch{} setPosts(ps=>ps.map(x=>x.id===dbId?{...x,mod:"approved"}:x)); showToast("Your post is live ✓"); if(p.notifyNearby&&!noLocation) notifyNearbyUsers({postId:dbId}); }
        else if(decision==="rejected"){
          setPosts(ps=>ps.filter(x=>x.id!==dbId));
          await supabase.from("posts").delete().eq("id",dbId);
          if(imageUrl&&imageUrl.includes("/post-images/")){ const path=imageUrl.split("/post-images/")[1]; if(path) await supabase.storage.from("post-images").remove([decodeURIComponent(path)]); }
          showToast("This post couldn't be published — it goes against the community rules.");
          return {ok:false,error:"This post couldn't be published — it goes against the community rules."};
        } else { showToast("Your post is under review — we'll check it shortly."); }
      }catch(e){ console.error("moderate post",e); showToast("Your post is under review — we'll check it shortly."); }
    }
    return {ok:true,post:{id:dbId,reachKm,locZone:p.locZone}};
  };
  // ── Step 4: the paid tier comes from profiles.tier, which only the
  // Stripe webhook changes after a confirmed payment. The app never
  // grants a paid tier itself.
  const [returnedFromCheckout,setReturnedFromCheckout]=useState(false);
  const [profile,setProfile]=useState(null);
  // Open-report count for the admin Moderation button. This effect must live
  // after the profile state above: it reads profile.is_admin, and reading
  // it any earlier in this component crashes the first render (blank page).
  useEffect(()=>{
    if(!authed||!profile?.is_admin||!supabase) return;
    supabase.from("reports").select("id",{count:"exact",head:true}).eq("status","open").then(({count})=>setOpenReportCount(count||0));
  },[authed,profile?.is_admin]);
  // ── Settings: the profile row is the source of truth for bio, links
  // and privacy choices — they now save to the database, not local state.
  const loadProfile=async(uid)=>{
    const id=uid||user?.id;
    if(!supabase||!id)return;
    let {data}=await supabase.rpc("my_profile");
    if(!data){ const fallback=await supabase.from("profiles").select("username,display_name,bio,website,instagram,twitter,facebook,free_to_chat,avatar_url").eq("id",id).maybeSingle(); data=fallback.data; }
    if(data){
      try{
        const pending=JSON.parse(localStorage.getItem("shareme_age_confirmation_pending")||"null");
        if(pending?.age_confirmed_at&&!data.age_confirmed_at){
          const {data:ageData,error:ageErr}=await supabase.rpc("confirm_age_and_terms",{p_terms_version:pending.terms_version||TERMS_VERSION});
          if(!ageErr){data.age_confirmed_at=ageData?.age_confirmed_at||new Date().toISOString();data.terms_version=ageData?.terms_version||TERMS_VERSION;localStorage.removeItem("shareme_age_confirmation_pending");}
        }else if(data.age_confirmed_at){localStorage.removeItem("shareme_age_confirmation_pending");}
      }catch{}
      setProfile(data);
      setPrivacySettings({
        defaultZone:data.default_zone||"area",
        freeToChat:!!data.free_to_chat,
        nearbyVisible:!!data.nearby_visible,
        allowExactPin:!!data.allow_exact_pin,
      });
      setMyStatus(!!data.free_to_chat);
    }
  };
  // Last known place from my own profile (12 Dec 2026): if this
  // browser has no stored location and permission is off, distances
  // can still show from where I was last seen, instead of all
  // Unknown. A fresh GPS fix replaces it as soon as it arrives.
  useEffect(()=>{
    if(loc||!profile||profile.last_lat==null||profile.last_lng==null) return;
    setLoc({lat:profile.last_lat,lng:profile.last_lng});
    setLocIsLastKnown(true);
  },[profile,loc]);
  const savePrivacySettings=async(next)=>{
    setPrivacySettings(next); setMyStatus(next.freeToChat);
    if(!supabase||!user?.id)return;
    const {error}=await supabase.from("profiles").update({default_zone:next.defaultZone,free_to_chat:next.freeToChat,nearby_visible:!!next.nearbyVisible,allow_exact_pin:next.allowExactPin}).eq("id",user.id);
    if(error) console.error("save privacy",error);
  };
  const refreshTier=async(uid)=>{
    const id=uid||user?.id;
    if(!supabase||!id)return;
    // Free app: tier/launch columns are no longer public profile fields.
    // Launch offer: a running offer lifts a Free account to Local. A paid
    // tier always wins over the offer, and once the offer ends the account
    // falls back to its paid tier (Free if none) — no write is needed.
    setLaunchUntil(null);
    const effective="free"; // free app: everyone same rules, reach chosen per post
    if(effective!==tier){
      setTier(effective);
      if(effective!=="free"&&returnedFromCheckout){setUpConf(effective);setTimeout(()=>setUpConf(null),4000);}
    }
  };

  // ── Delete your own post ──────────────────────────────────────
  // The database only lets you delete your own posts, and deleting the
  // post row also removes its comments, likes and reports.
  const deletePost=async(post)=>{ setLimitTick(t=>t+1);
    if(!supabase||!post?.id)return;
    const {error}=await supabase.from("posts").delete().eq("id",post.id);
    if(error){ console.error("delete post",error); setPostError("Could not delete your post: "+(error.message||"please try again.")); return; }
    if(post.img&&post.img.includes("/post-images/")){
      const path=post.img.split("/post-images/")[1];
      if(path) await supabase.storage.from("post-images").remove([decodeURIComponent(path)]);
    }
    setPosts(ps=>ps.filter(p=>p.id!==post.id));
    setDetail(null);
  };

  // Delete your own comment — mirrors deletePost. The database policy
  // "Users can delete their own comments" (delete using auth.uid() =
  // user_id) already allows this; no SQL change was needed.
  const deleteComment=async(postId,commentId)=>{
    if(!supabase||!postId||!commentId) return;
    const {error}=await supabase.from("comments").delete().eq("id",commentId);
    if(error){ console.error("delete comment",error); setPostError("Could not delete your comment: "+(error.message||"please try again.")); return; }
    setPosts(ps=>ps.map(p=>p.id===postId?{...p,comments:(p.comments||[]).filter(c=>c.id!==commentId)}:p));
    setDetail(prev=>prev?.id===postId?{...prev,comments:(prev.comments||[]).filter(c=>c.id!==commentId)}:prev);
  };

  // Share from a feed card: same share sheet / clipboard as the detail view.
  const sharePost=async post=>{
    const r=await doShare(post);
    if(r==="copied") showToast("Link copied ✓");
    else if(r==="shared") showToast("Link shared ✓");
  };

  // Fresh post fetch: feed posts are a snapshot from sign-in, so a
  // comment alert opened later showed the picture with 0 comments,
  // the comment arrived after the snapshot (12 Dec 2026). Opening a
  // post now refetches it with its comments, likes and comment likes.
  const fetchFreshPost=async(postId)=>{
    if(!supabase||!postId) return null;
    const {data:row,error}=await supabase.from("posts").select("*").eq("id",postId).maybeSingle();
    if(error||!row){ if(error) console.error("fetch fresh post",error); return null; }
    const {data:cmts}=await supabase.from("comments").select("*").eq("post_id",row.id).order("created_at",{ascending:true});
    const profileIds=[...new Set([row.user_id,...(cmts||[]).map(c=>c.user_id)])];
    const {data:profs}=await supabase.from("profiles").select("id,username,display_name,avatar_url").in("id",profileIds);
    const profilesById=Object.fromEntries((profs||[]).map(pr=>[pr.id,pr]));
    const {data:likes}=await supabase.from("post_likes").select("post_id,user_id").eq("post_id",row.id);
    const commentLikesById=await fetchCommentLikes((cmts||[]).map(c=>c.id));
    return mapDbPost(row,profilesById,{[row.id]:cmts||[]},{[row.id]:likes||[]},commentLikesById);
  };
  // Opening a post counts as a view (server-side increment, one per open).
  const openDetail=async(post)=>{
    setDetail(post);
    fetchFreshPost(post?.id).then(fresh=>{
      if(!fresh) return;
      setDetail(d=>d&&d.id===fresh.id?{...fresh,views:Math.max(fresh.views||0,d.views||0)}:d);
      setPosts(ps=>ps.map(p=>p.id===fresh.id?{...p,comments:fresh.comments,likes:fresh.likes,likedByMe:fresh.likedByMe}:p));
      setMyHistory(h=>({...h,posts:h.posts.map(p=>p.id===fresh.id?{...p,comments:fresh.comments,likes:fresh.likes}:p)}));
    });
    if(!supabase||!post?.id) return;
    const {data:counted,error}=await supabase.rpc("bump_post_views",{p_post_id:post.id});
    if(error){ console.error("bump views",error); return; }
    if(!counted) return; // already counted this person once — opening it again is not a new view
    setPosts(ps=>ps.map(p=>p.id===post.id?{...p,views:(p.views||0)+1}:p));
    setDetail(d=>d&&d.id===post.id?{...d,views:(d.views||0)+1}:d);
  };

  // Deep link: once signed in (and past first-run onboarding), land on
  // the linked post's detail. Once per load only — closing the detail
  // must not re-open it, and the ?post= param stays in the URL so a
  // refresh still lands on the post.
  useEffect(()=>{
    if(!deepPostId||deepPostState!=="ready"||!deepPost||!authed||showOnboarding||deepOpenedRef.current) return;
    deepOpenedRef.current=true;
    openDetail(deepPost);
  },[deepPostState,authed,showOnboarding]);

  // Real alerts: a like, comment or DM writes a row for the recipient, so
  // the Alerts tab shows it. Never notify yourself.
  const notifyUser=async(recipientId,type,postId,content)=>{
    if(!supabase||!user?.id||!recipientId||recipientId===user.id) return;
    const {error}=await supabase.from("notifications").insert({user_id:recipientId,actor_id:user.id,type,post_id:postId||null,content});
    if(error) console.error("notify",error);
  };
  // "Notify nearby people" (composer toggle, your Exact pin switch on). Only
  // runs once the post is approved live, so a held or rejected post
  // never alerts anyone. Recipients: people whose last known location
  // is within about 500 m of where the post was made, seen in the last
  // 24h, not the poster, not blocked by the poster, and not already
  // alerted by this poster in the last 24h (max once per person per
  // day). There is no per-category opt-in setting in the app, so the
  // alert goes to people nearby regardless of category, and the toggle
  // text says so. Tapping the alert opens the post (openNotif handles
  // any notification type that carries a post_id).
  const notifyNearbyUsers=async({postId})=>{
    if(!supabase||!user?.id||!postId) return;
    // Server measures only from the blurred public post location and
    // returns no count or recipient information.
    const {error}=await supabase.rpc("notify_nearby_post",{p_post_id:postId});
    if(error) console.error("notify nearby",error);
  };
  const loadNotifs=async()=>{
    if(!supabase||!user?.id) return;
    const {data,error}=await supabase.from("notifications").select("id,actor_id,type,post_id,content,is_read,created_at").eq("user_id",user.id).order("created_at",{ascending:false}).limit(50);
    if(error){ console.error("load notifs",error); return; }
    const actorIds=[...new Set((data||[]).map(n=>n.actor_id))];
    let names={};
    if(actorIds.length){
      const {data:profs}=await supabase.from("profiles").select("id,username,display_name").in("id",actorIds);
      names=Object.fromEntries((profs||[]).map(p=>[p.id,p.username||p.display_name||"Someone"]));
    }
    const icons={like:"❤️",comment:"💬",message:"✉️",nearby_post:"📢"};
    const list=(data||[]).map(n=>({id:n.id,icon:icons[n.type]||"🔔",
      text:n.content||`${names[n.actor_id]||"Someone"} ${n.type==="like"?"liked your post":n.type==="comment"?"commented on your post":"sent you a message"}`,
      time:timeAgo(n.created_at),unread:!n.is_read,isNew:seenNotifIdsRef.current.has(n.id),type:n.type,postId:n.post_id,actorId:n.actor_id}));
    setNotifs(list);
    setUnread(list.filter(n=>n.unread).length);
  };
  useEffect(()=>{ if(authed) loadNotifs(); },[authed]);
  const openNotif=async(n)=>{
    setNotifs(ns=>ns.map(x=>x.id===n.id?{...x,unread:false}:x));
    setUnread(u=>Math.max(0,u-1));
    // Await the save: a fire-and-forget write that never lands is why
    // read alerts came back after a refresh.
    if(supabase){ const {error}=await supabase.from("notifications").update({is_read:true}).eq("id",n.id); if(error) console.error("mark notif read",error); }
    if(n.type==="message"&&n.actorId){
      const existing=convos.find(c=>c.with.id===n.actorId);
      if(existing) openDM(null,existing);
      else openDM({id:n.actorId,user:"",av:"?",bio:"",status:true,dist:null});
    } else if(n.postId){
      const post=posts.find(p=>p.id===n.postId)||myHistory.posts.find(p=>p.id===n.postId);
      if(post) openDetail(post);
      else { const fresh=await fetchFreshPost(n.postId); if(fresh) openDetail(fresh); else showToast("That post is no longer available."); }
    }
  };
  // Opening Alerts clears the badge (12 Dec 2026): seen means read.
  // The alerts that were new stay highlighted for this visit, so the
  // user can tell which ones were new, then normal next visit.
  const markAllNotifsRead=async()=>{
    setNotifs(ns=>{ ns.filter(x=>x.unread).forEach(x=>seenNotifIdsRef.current.add(x.id)); return ns.map(x=>({...x,unread:false,isNew:x.isNew||x.unread})); });
    setUnread(0);
    if(supabase&&user?.id){ const {error}=await supabase.from("notifications").update({is_read:true}).eq("user_id",user.id).eq("is_read",false); if(error) console.error("mark all read",error); }
  };
  const clearAlerts=async()=>{
    if(!supabase||!user?.id) return;
    const {error}=await supabase.from("notifications").delete().eq("user_id",user.id);
    if(error){ showToast("Alerts could not be cleared. Please try again."); return; }
    setNotifs([]); setUnread(0); seenNotifIdsRef.current.clear();
    showToast("Alerts cleared");
  };
  // GDPR export: download everything the service holds about this account
  // as one JSON file. Reads only the user's own rows (RLS enforces this).
  const exportMyData=async()=>{
    if(!supabase||!user?.id) return;
    setExportState("Preparing your download…");
    try{
      const [prof,myPosts,myComments,myLikes,myMessages,myNotifs,myReports,mySubs]=await Promise.all([
        supabase.rpc("my_profile").then(async r=>r.data?{data:r.data}:await supabase.from("profiles").select("id,username,display_name,bio,avatar_url,website,instagram,twitter,facebook,free_to_chat,nearby_visible,created_at").eq("id",user.id).maybeSingle()),
        supabase.from("posts").select("*").eq("user_id",user.id).order("created_at",{ascending:false}),
        supabase.from("comments").select("*").eq("user_id",user.id).order("created_at",{ascending:false}),
        supabase.from("post_likes").select("*").eq("user_id",user.id),
        supabase.from("messages").select("*").gte("created_at",new Date(Date.now()-30*864e5).toISOString()).or(`sender_id.eq.${user.id},receiver_id.eq.${user.id}`).order("created_at",{ascending:false}),
        supabase.from("notifications").select("*").eq("user_id",user.id).order("created_at",{ascending:false}),
        supabase.from("reports").select("*").eq("reporter_id",user.id).order("created_at",{ascending:false}),
        supabase.from("stripe_subscriptions").select("*").eq("user_id",user.id).order("created_at",{ascending:false}),
      ]);
      const data={exported_at:new Date().toISOString(),account:{id:user.id,email:user.email},profile:prof.data||null,posts:myPosts.data||[],comments:myComments.data||[],likes_given:myLikes.data||[],messages:myMessages.data||[],notifications:myNotifs.data||[],reports_filed:myReports.data||[],subscriptions:mySubs.data||[]};
      const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json"});
      const url=URL.createObjectURL(blob);
      const a=document.createElement("a");
      a.href=url; a.download="shareme-my-data.json"; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),5000);
      setExportState("Downloaded ✓");
    }catch(e){ console.error("export data",e); setExportState("Could not prepare your download, please try again."); }
  };

  // DM handlers — messages live in the public.messages table now.
  const loadMessagesFor=async(otherId)=>{
    if(!supabase||!user?.id) return [];
    const {data,error}=await supabase.from("messages").select("id,sender_id,receiver_id,content,created_at").gte("created_at",new Date(Date.now()-30*864e5).toISOString())
      .or(`and(sender_id.eq.${user.id},receiver_id.eq.${otherId}),and(sender_id.eq.${otherId},receiver_id.eq.${user.id})`)
      .order("created_at",{ascending:true}).limit(200);
    if(error){ console.error("load messages",error); return []; }
    return (data||[]).map(m=>({id:m.id,from:m.sender_id===user.id?"me":"them",text:m.content,time:timeAgo(m.created_at),mine:m.sender_id===user.id}));
  };
  const loadConvos=async()=>{
    if(!supabase||!user?.id) return;
    const {data,error}=await supabase.from("messages").select("id,sender_id,receiver_id,content,created_at").gte("created_at",new Date(Date.now()-30*864e5).toISOString())
      .or(`sender_id.eq.${user.id},receiver_id.eq.${user.id}`).order("created_at",{ascending:false}).limit(200);
    if(error){ console.error("load convos",error); return; }
    const byOther={};
    (data||[]).forEach(m=>{ const other=m.sender_id===user.id?m.receiver_id:m.sender_id; (byOther[other]=byOther[other]||[]).push(m); });
    const otherIds=Object.keys(byOther);
    if(!otherIds.length){ setConvos([]); return; }
    const {data:profs}=await supabase.from("profiles").select("id,username,display_name,bio,free_to_chat,avatar_url").in("id",otherIds);
    let nearbyById=nearbyBandCacheRef.current.byId;
    if(privacySettings.nearbyVisible&&Date.now()-nearbyBandCacheRef.current.at>30000){
      const {data:nearby,error:nearbyError}=await supabase.rpc("nearby_people");
      if(!nearbyError){ nearbyById=Object.fromEntries((nearby||[]).map(r=>[r.id,r])); nearbyBandCacheRef.current={at:Date.now(),byId:nearbyById}; }
    }
    const byId=Object.fromEntries((profs||[]).map(pr=>[pr.id,pr]));
    // Per-chat read times from the database, so unread survives a reload.
    // No row for a chat means it was never opened: every incoming message counts.
    const {data:reads}=await supabase.from("dm_reads").select("other_id,last_read_at").eq("user_id",user.id);
    const readByOther=Object.fromEntries((reads||[]).map(r=>[r.other_id,new Date(r.last_read_at).getTime()]));
    const list=otherIds.map(oid=>{
      const pr=byId[oid];
      const name=pr?.username||pr?.display_name||"user";
      const msgs=byOther[oid].slice().reverse().map(m=>({id:m.id,from:m.sender_id===user.id?"me":"them",text:m.content,time:timeAgo(m.created_at),mine:m.sender_id===user.id}));
      // Unknown distance is null, never 0: a missing location on either
      // side used to default to 0 km, which read as in range.
      let dist=null;
      if(nearbyById[oid]?.band) dist=BAND_KM[nearbyById[oid].band]??null; else {const np=nearby.find(n=>n.id===oid); if(np) dist=np.dist;}
      const lr=readByOther[oid];
      const unreadCount=byOther[oid].filter(m=>m.sender_id!==user.id&&(lr===undefined||new Date(m.created_at).getTime()>lr)).length;
      const withPerson={id:oid,user:name,av:name.slice(0,2).toUpperCase(),avatar:pr?.avatar_url||null,bio:pr?.bio||"",status:!!pr?.free_to_chat,online:!!nearbyById[oid]?.is_active,lastSeen:null,dist};
      return {id:"c-"+oid,with:withPerson,msgs,unread:unreadCount,graceUntil:null,active:dmIsActive(withPerson,gT(tier).r)};
    });
    setConvos(list);
  };
  useEffect(()=>{ if(authed) loadConvos(); },[authed]);
  // Poll for new messages and alerts so they appear without a refresh.
  useEffect(()=>{
    if(!authed) return;
    const iv=setInterval(()=>{ if(document.visibilityState!=="visible") return; loadPosts(); loadMyHistory(); loadConvos(); loadNotifs(); loadGroups(); loadChannels(); },30000);
    return ()=>clearInterval(iv);
  },[authed]);
  // Poll the open DM thread so incoming messages appear without refresh.
  useEffect(()=>{
    if(!activeChat||activeChat.type!=="dm"||!authed) return;
    const otherId=activeChat.data.with.id;
    const convoId=activeChat.data.id;
    const iv=setInterval(async()=>{
      if(document.visibilityState!=="visible") return;
      const msgs=await loadMessagesFor(otherId);
      if(!msgs.length) return;
      setConvos(cs=>cs.map(c=>c.id===convoId?{...c,msgs}:c));
      setActiveChat(prev=>prev?.data?.id===convoId?{...prev,data:{...prev.data,msgs}}:prev);
    },5000);
    return ()=>clearInterval(iv);
  },[activeChat,authed]);
  const openDM=async(person,existingConvo)=>{
    // A blocked person cannot be messaged, even from an old thread.
    const otherId=existingConvo?.with?.id||person?.id;
    if(otherId&&blockedIds.has(otherId)){ showToast("You blocked this person. Unblock them to message."); return; }
    if(existingConvo){
      // Await the read save: if it never lands, the chat badge comes back.
      const {error:readErr}=await supabase.from("dm_reads").upsert({user_id:user.id,other_id:existingConvo.with.id,last_read_at:new Date().toISOString()},{onConflict:"user_id,other_id"}); if(readErr) console.error("dm_reads",readErr);
      const msgs=await loadMessagesFor(existingConvo.with.id);
      const full={...existingConvo,msgs};
      setActiveChat({type:"dm",data:full});
      setConvos(cs=>cs.map(c=>c.id===existingConvo.id?{...c,msgs,unread:0}:c));
      setMsgUnread(0);
    } else {
      if(!myStatus||!person.status)return;
      const {error:readErr2}=await supabase.from("dm_reads").upsert({user_id:user.id,other_id:person.id,last_read_at:new Date().toISOString()},{onConflict:"user_id,other_id"}); if(readErr2) console.error("dm_reads",readErr2);
      const existing=convos.find(c=>c.with.id===person.id);
      if(existing){
        const msgs=await loadMessagesFor(person.id);
        const full={...existing,msgs};
        setActiveChat({type:"dm",data:full});
        setConvos(cs=>cs.map(c=>c.id===existing.id?{...c,msgs,unread:0}:c));
      } else {
        const nc={id:"c-"+person.id,with:person,msgs:[],unread:0,graceUntil:null,active:dmIsActive(person,gT(tier).r)};
        setConvos(cs=>[nc,...cs]);
        setActiveChat({type:"dm",data:nc});
      }
    }
    setTab("chat");
  };
  const sendMsg=async(convoId,msg)=>{
    setConvos(cs=>cs.map(c=>c.id===convoId?{...c,msgs:[...c.msgs,msg]}:c));
    setActiveChat(prev=>prev?.data?.id===convoId?{...prev,data:{...prev.data,msgs:[...prev.data.msgs,msg]}}:prev);
    if(!supabase||!user?.id) return;
    const otherId=activeChat?.data?.with?.id||convos.find(c=>c.id===convoId)?.with?.id;
    if(!otherId) return;
    const {error}=await supabase.from("messages").insert({sender_id:user.id,receiver_id:otherId,content:msg.text});
    if(error){console.error("send message",error);showToast(friendlyWriteError(error,"Message could not be sent."));}
    else notifyUser(otherId,"message",null,`${user.name} sent you a message`);
  };

  // Group handlers — groups are real Supabase rows (groups, group_members,
  // group_messages), so a group survives a reload and other people can see
  // it. Creating one only touched local state before, which is why a
  // created group was never visible to anyone else.
  const loadGroupMessagesFor=async gid=>{
    if(!supabase) return [];
    const {data,error}=await supabase.from("group_messages").select("id,group_id,user_id,content,created_at").gte("created_at",new Date(Date.now()-14*864e5).toISOString()).eq("group_id",gid).order("created_at",{ascending:false}).limit(200);
    if(error||!data) { if(error) console.error("load group messages",error); return []; }
    const uids=[...new Set(data.map(m=>m.user_id))];
    const {data:profs}=uids.length?await supabase.from("profiles").select("id,username,display_name,avatar_url").in("id",uids):{data:[]};
    const byId=Object.fromEntries((profs||[]).map(p=>[p.id,p]));
    return data.slice().reverse().map(m=>{
      const u=byId[m.user_id];
      const uname=u?.username||u?.display_name||"user";
      return {id:m.id,user:uname,av:initials(uname),avatar:u?.avatar_url||null,text:m.content,time:timeAgo(m.created_at),mine:m.user_id===user?.id};
    });
  };
  const loadGroups=async()=>{
    if(!supabase) return;
    const {data:rows,error}=await supabase.from("groups").select("*").order("created_at",{ascending:false}).limit(100);
    if(error){ console.error("load groups",error); return; }
    const ids=(rows||[]).map(r=>r.id);
    const {data:members}=ids.length?await supabase.from("group_members").select("group_id,user_id").in("group_id",ids):{data:[]};
    const {data:msgs}=ids.length?await supabase.from("group_messages").select("id,group_id,user_id,content,created_at").gte("created_at",new Date(Date.now()-14*864e5).toISOString()).in("group_id",ids).order("created_at",{ascending:false}).limit(500):{data:[]};
    const memberIds=[...new Set((members||[]).map(m=>m.user_id))];
    const {data:memberProfiles}=memberIds.length?await supabase.from("profiles").select("id,username,display_name,avatar_url").in("id",memberIds):{data:[]};
    const memberById=Object.fromEntries((memberProfiles||[]).map(u=>[u.id,u]));
    const ownerIds=[...new Set((rows||[]).map(r=>r.owner_id))];
    const {data:owners}=ownerIds.length?await supabase.from("profiles").select("id,username,display_name,avatar_url").in("id",ownerIds):{data:[]};
    const ownersById=Object.fromEntries((owners||[]).map(o=>[o.id,o]));
    const msgUids=[...new Set((msgs||[]).map(m=>m.user_id))];
    const {data:musers}=msgUids.length?await supabase.from("profiles").select("id,username,display_name,avatar_url").in("id",msgUids):{data:[]};
    const musersById=Object.fromEntries((musers||[]).map(u=>[u.id,u]));
    const list=(rows||[]).map(r=>{
      const mems=(members||[]).filter(m=>m.group_id===r.id);
      const gmsgs=(msgs||[]).filter(m=>m.group_id===r.id).slice().reverse().map(m=>{
        const u=musersById[m.user_id];
        const uname=u?.username||u?.display_name||"user";
        return {id:m.id,user:uname,av:initials(uname),avatar:u?.avatar_url||null,text:m.content,time:timeAgo(m.created_at),mine:m.user_id===user?.id};
      });
      const o=ownersById[r.owner_id];
      const oname=o?.username||o?.display_name||"user";
      return {id:r.id,name:r.name,emoji:r.emoji||"💬",desc:r.description||"",owner:oname.toLowerCase().replace(/ /g,"_"),ownerAv:initials(oname),ownerId:r.owner_id,
        lat:r.lat??null,lng:r.lng??null,
        dist:(r.lat!=null&&r.lng!=null&&loc)?Math.max(0.1,Math.round(haversineKm(loc.lat,loc.lng,r.lat,r.lng)*10)/10):null,
        members:mems.length,
        memberList:mems.map(m=>{const u=memberById[m.user_id];const uname=u?.username||u?.display_name||"user";return {id:m.user_id,user:uname,display:u?.display_name||uname,av:initials(uname),avatar:u?.avatar_url||null,isOwner:m.user_id===r.owner_id,isMe:m.user_id===user?.id};}).sort((a,b)=>(b.isOwner-a.isOwner)||a.user.localeCompare(b.user)),
        maxMembers:r.max_members==null?Infinity:(r.max_members||10),msgs:gmsgs,active:true,createdAt:Date.parse(r.created_at),graceUntil:null,
        isMember:mems.some(m=>m.user_id===user?.id)};
    });
    setGroups(list);
  };
  useEffect(()=>{ if(authed) loadGroups(); },[authed]);
  // Poll the open group thread so incoming messages appear without refresh.
  useEffect(()=>{
    if(!activeChat||activeChat.type!=="group"||!authed) return;
    const gid=activeChat.data.id;
    const iv=setInterval(async()=>{
      const msgs=await loadGroupMessagesFor(gid);
      if(!msgs.length && !activeChat.data.msgs?.length) return;
      setGroups(gs=>gs.map(g=>g.id===gid?{...g,msgs}:g));
      setActiveChat(prev=>prev?.data?.id===gid?{...prev,data:{...prev.data,msgs}}:prev);
    },5000);
    return ()=>clearInterval(iv);
  },[activeChat,authed]);
  const openGroup=async g=>{
    if(supabase&&user?.id&&!g.isMember){
      const {error}=await supabase.from("group_members").insert({group_id:g.id,user_id:user.id});
      if(error) console.error("join group",error);
      else setGroups(gs=>gs.map(x=>x.id===g.id?{...x,members:x.members+1,isMember:true}:x));
    }
    setActiveChat({type:"group",data:{...g,isMember:true}});setTab("chat");
  };
  const createGroup=async({name,emoji,desc})=>{
    const myName=user.name.toLowerCase().replace(/ /g,"_");
    const maxM=TIER_GROUP_MAX[tier]||10;
    // Optimistic: show it at once, then save it and swap in the real id.
    const tmpId="g"+Date.now();
    const g={id:tmpId,name,emoji,desc,owner:myName,ownerAv:user.name.slice(0,2).toUpperCase(),ownerId:user?.id,
      ...blurCoords(loc?.lat??null,loc?.lng??null),dist:null,members:1,maxMembers:maxM,msgs:[],active:true,createdAt:Date.now(),graceUntil:null,isMember:true};
    setGroups(gs=>[g,...gs]);
    if(!supabase||!user?.id) return;
    const {data,error}=await supabase.from("groups").insert({name,emoji,description:desc,owner_id:user.id,...blurCoords(loc?.lat??null,loc?.lng??null),max_members:maxM===Infinity?null:maxM}).select("id").single();
    if(error||!data){ console.error("create group",error); setGroups(gs=>gs.filter(x=>x.id!==tmpId)); return; }
    await supabase.from("group_members").insert({group_id:data.id,user_id:user.id});
    setGroups(gs=>gs.map(x=>x.id===tmpId?{...x,id:data.id}:x));
  };
  const deleteGroup=async id=>{
    if(supabase){ const {error}=await supabase.from("groups").delete().eq("id",id); if(error) console.error("delete group",error); }
    setGroups(gs=>gs.filter(g=>g.id!==id));
  };
  const leaveGroup=async g=>{
    if(supabase&&user?.id){
      const {error}=await supabase.from("group_members").delete().eq("group_id",g.id).eq("user_id",user.id);
      if(error) console.error("leave group",error);
      else {
        const {count}=await supabase.from("group_members").select("user_id",{count:"exact",head:true}).eq("group_id",g.id);
        if(count===0) await supabase.from("groups").delete().eq("id",g.id);
      }
    }
    setGroups(gs=>gs.map(x=>x.id===g.id?{...x,members:Math.max(0,x.members-1),isMember:false}:x).filter(x=>!(x.id===g.id&&x.members===0)));
    setActiveChat(null);
  };
  const sendGroupMsg=async(gid,msg)=>{
    setGroups(gs=>gs.map(g=>g.id===gid?{...g,msgs:[...g.msgs,msg]}:g));
    setActiveChat(prev=>prev?.data?.id===gid?{...prev,data:{...prev.data,msgs:[...prev.data.msgs,msg]}}:prev);
    if(!supabase||!user?.id) return;
    const {error}=await supabase.from("group_messages").insert({group_id:gid,user_id:user.id,content:msg.text});
    if(error){console.error("send group message",error);showToast(friendlyWriteError(error,"Message could not be sent."));}
  };

  // Channel handlers — channels are real Supabase rows (channels,
  // channel_followers, channel_messages), mirroring groups. Before this,
  // INIT_CHANNELS was always empty and the ChannelScreen showed three
  // hardcoded fake broadcasts, so a channel could never be created,
  // followed, or seen by anyone else. One difference from groups: a
  // channel is one-way, so only the owner can post broadcasts (enforced
  // by RLS in supabase-channels.sql). Followers are unlimited, so there
  // is no tier-based member cap and no Infinity value to send.
  const loadChannelMessagesFor=async cid=>{
    if(!supabase) return [];
    const {data,error}=await supabase.from("channel_messages").select("id,channel_id,user_id,content,created_at").gte("created_at",new Date(Date.now()-14*864e5).toISOString()).eq("channel_id",cid).order("created_at",{ascending:false}).limit(200);
    if(error||!data) { if(error) console.error("load channel messages",error); return []; }
    const uids=[...new Set(data.map(m=>m.user_id))];
    const {data:profs}=uids.length?await supabase.from("profiles").select("id,username,display_name,avatar_url").in("id",uids):{data:[]};
    const byId=Object.fromEntries((profs||[]).map(p=>[p.id,p]));
    return data.slice().reverse().map(m=>{
      const u=byId[m.user_id];
      const uname=u?.username||u?.display_name||"user";
      return {id:m.id,user:uname,av:initials(uname),avatar:u?.avatar_url||null,text:m.content,time:timeAgo(m.created_at),mine:m.user_id===user?.id};
    });
  };
  const loadChannels=async()=>{
    if(!supabase) return;
    const {data:rows,error}=await supabase.from("channels").select("*").order("created_at",{ascending:false}).limit(100);
    if(error){ console.error("load channels",error); return; }
    const ids=(rows||[]).map(r=>r.id);
    const {data:followers}=ids.length?await supabase.from("channel_followers").select("channel_id,user_id").in("channel_id",ids):{data:[]};
    const {data:msgs}=ids.length?await supabase.from("channel_messages").select("id,channel_id,user_id,content,created_at").gte("created_at",new Date(Date.now()-14*864e5).toISOString()).in("channel_id",ids).order("created_at",{ascending:false}).limit(500):{data:[]};
    const ownerIds=[...new Set((rows||[]).map(r=>r.owner_id))];
    const {data:owners}=ownerIds.length?await supabase.from("profiles").select("id,username,display_name,avatar_url").in("id",ownerIds):{data:[]};
    const ownersById=Object.fromEntries((owners||[]).map(o=>[o.id,o]));
    const msgUids=[...new Set((msgs||[]).map(m=>m.user_id))];
    const {data:musers}=msgUids.length?await supabase.from("profiles").select("id,username,display_name,avatar_url").in("id",msgUids):{data:[]};
    const musersById=Object.fromEntries((musers||[]).map(u=>[u.id,u]));
    const list=(rows||[]).map(r=>{
      const follows=(followers||[]).filter(f=>f.channel_id===r.id);
      const cmsgs=(msgs||[]).filter(m=>m.channel_id===r.id).slice().reverse().map(m=>{
        const u=musersById[m.user_id];
        const uname=u?.username||u?.display_name||"user";
        return {id:m.id,user:uname,av:initials(uname),avatar:u?.avatar_url||null,text:m.content,time:timeAgo(m.created_at),mine:m.user_id===user?.id};
      });
      const o=ownersById[r.owner_id];
      const oname=o?.username||o?.display_name||"user";
      const last=cmsgs[cmsgs.length-1];
      return {id:r.id,name:r.name,emoji:r.emoji||"📢",desc:r.description||"",owner:oname.toLowerCase().replace(/ /g,"_"),ownerAv:initials(oname),ownerId:r.owner_id,
        lat:r.lat??null,lng:r.lng??null,
        dist:(r.lat!=null&&r.lng!=null&&loc)?Math.max(0.1,Math.round(haversineKm(loc.lat,loc.lng,r.lat,r.lng)*10)/10):null,
        followers:follows.length,following:follows.some(f=>f.user_id===user?.id),verified:!!r.verified,
        lastPost:last?{text:last.text,time:last.time}:{text:"No broadcasts yet",time:""},
        msgs:cmsgs,active:true,createdAt:Date.parse(r.created_at),isOwner:r.owner_id===user?.id};
    });
    setChannels(list);
  };
  useEffect(()=>{ if(authed) loadChannels(); },[authed]);

  // ── Blocking ───────────────────────────────────────────────
  // The signed-in user's block list (public.blocks). Loaded at sign-in
  // and cleared on sign-out like the other per-user state. Blocked
  // users' posts are hidden from the feed and World tab, and DMs with
  // them are refused in openDM.
  const loadBlocked=async()=>{
    if(!supabase||!user?.id) return;
    const {data,error}=await supabase.from("blocks").select("blocked_id").eq("blocker_id",user.id);
    if(error){ console.error("load blocks",error); return; }
    setBlockedIds(new Set((data||[]).map(r=>r.blocked_id)));
  };
  useEffect(()=>{ if(authed) loadBlocked(); },[authed]);
  const blockUser=async userId=>{
    if(!supabase||!user?.id||!userId||userId===user.id) return;
    const {error}=await supabase.from("blocks").insert({blocker_id:user.id,blocked_id:userId});
    if(error){ console.error("block user",error); showToast(friendlyWriteError(error,"Could not block this person. Please try again.")); return; }
    setBlockedIds(prev=>new Set(prev).add(userId));
    showToast("Blocked");
  };
  const unblockUser=async userId=>{
    if(!supabase||!user?.id||!userId) return;
    const {error}=await supabase.from("blocks").delete().eq("blocker_id",user.id).eq("blocked_id",userId);
    if(error){ console.error("unblock user",error); showToast("Could not unblock this person. Please try again."); return; }
    setBlockedIds(prev=>{ const n=new Set(prev); n.delete(userId); return n; });
    showToast("Unblocked");
  };
  // Open a public profile. Feed cards, comments and the detail view pass
  // a profile object with no id (only the username), so look the id up in
  // profiles by username before showing it — the Block button needs a
  // real id, and profiles opened from the People list already carry one.
  // If the id cannot be resolved (demo data), the profile still opens
  // but no Block button is shown.
  const viewProfile=async person=>{
    if(!person) return;
    if(person.id){ setViewingProfile(person); return; }
    let pid=null;
    if(supabase&&person.user){
      const {data}=await supabase.from("profiles").select("id").eq("username",person.user).maybeSingle();
      pid=data?.id||null;
    }
    setViewingProfile({...person,id:pid});
  };
  // Poll the open channel thread so new broadcasts appear without refresh.
  useEffect(()=>{
    if(!activeChat||activeChat.type!=="channel"||!authed) return;
    const cid=activeChat.data.id;
    const iv=setInterval(async()=>{
      const msgs=await loadChannelMessagesFor(cid);
      if(!msgs.length && !activeChat.data.msgs?.length) return;
      setChannels(cs=>cs.map(c=>c.id===cid?{...c,msgs,lastPost:msgs.length?{text:msgs[msgs.length-1].text,time:msgs[msgs.length-1].time}:{text:"No broadcasts yet",time:""}}:c));
      setActiveChat(prev=>prev?.data?.id===cid?{...prev,data:{...prev.data,msgs,lastPost:msgs.length?{text:msgs[msgs.length-1].text,time:msgs[msgs.length-1].time}:{text:"No broadcasts yet",time:""}}}:prev);
    },5000);
    return ()=>clearInterval(iv);
  },[activeChat,authed]);
  const openChannel=ch=>{setActiveChat({type:"channel",data:ch});setTab("chat");};
  const toggleFollow=async id=>{
    const ch=channels.find(c=>c.id===id);
    const nowFollowing=!(ch?.following);
    setChannels(cs=>cs.map(c=>c.id===id?{...c,following:nowFollowing,followers:Math.max(0,c.followers+(nowFollowing?1:-1))}:c));
    setActiveChat(prev=>prev?.data?.id===id?{...prev,data:{...prev.data,following:nowFollowing,followers:Math.max(0,prev.data.followers+(nowFollowing?1:-1))}}:prev);
    if(!supabase||!user?.id) return;
    const {error}=nowFollowing
      ?await supabase.from("channel_followers").insert({channel_id:id,user_id:user.id})
      :await supabase.from("channel_followers").delete().eq("channel_id",id).eq("user_id",user.id);
    if(error){ console.error("toggle follow",error); loadChannels(); }
  };
  const createChannel=async({name,emoji,desc})=>{
    const myName=user.name.toLowerCase().replace(/ /g,"_");
    // Optimistic: show it at once, then save it and swap in the real id.
    const tmpId="ch"+Date.now();
    const ch={id:tmpId,name,emoji,desc,owner:myName,ownerAv:user.name.slice(0,2).toUpperCase(),ownerId:user?.id,
      ...blurCoords(loc?.lat??null,loc?.lng??null),dist:null,followers:1,following:true,verified:false,
      lastPost:{text:"No broadcasts yet",time:""},msgs:[],active:true,createdAt:Date.now(),isOwner:true};
    setChannels(cs=>[ch,...cs]);
    if(!supabase||!user?.id) return;
    const {data,error}=await supabase.from("channels").insert({name,emoji,description:desc,owner_id:user.id,...blurCoords(loc?.lat??null,loc?.lng??null)}).select("id").single();
    // Surface the real save error instead of failing silently: the channel
    // was disappearing with no message, so the cause was invisible.
    if(error||!data){ console.error("create channel",error); setChannels(cs=>cs.filter(x=>x.id!==tmpId)); showToast("Could not create the channel: "+(error?.message||"please try again.")); return; }
    await supabase.from("channel_followers").insert({channel_id:data.id,user_id:user.id});
    setChannels(cs=>cs.map(x=>x.id===tmpId?{...x,id:data.id}:x));
  };
  const deleteChannel=async id=>{
    if(supabase){ const {error}=await supabase.from("channels").delete().eq("id",id); if(error) console.error("delete channel",error); }
    setChannels(cs=>cs.filter(c=>c.id!==id));
    setActiveChat(prev=>prev?.data?.id===id?null:prev);
  };
  const sendChannelMsg=async(cid,msg)=>{
    setChannels(cs=>cs.map(c=>c.id===cid?{...c,msgs:[...c.msgs,msg],lastPost:{text:msg.text,time:msg.time}}:c));
    setActiveChat(prev=>prev?.data?.id===cid?{...prev,data:{...prev.data,msgs:[...prev.data.msgs,msg],lastPost:{text:msg.text,time:msg.time}}}:prev);
    if(!supabase||!user?.id) return;
    const {error}=await supabase.from("channel_messages").insert({channel_id:cid,user_id:user.id,content:msg.text});
    if(error){console.error("send channel broadcast",error);showToast(friendlyWriteError(error,"Broadcast could not be sent."));}
  };

  const t=gT(tier);
  const totalChatUnread=convos.reduce((a,c)=>a+(c.unread||0),0)+groups.reduce((a,g)=>a+(g.unread||0),0);

  const tabs=[
    {id:"feed",    icon:"◉",  label:"Feed"},
    {id:"map",     icon:"◎",  label:"Map"},
    {id:"chat",    icon:"💬", label:"Chat",   badge:totalChatUnread, badgeColor:C.green},
    {id:"notifs",  icon:"🔔", label:"Alerts", badge:unread},
    {id:"profile", icon:"○",  label:"Profile"},
  ];

  // Do not show the sign-in form until the stored session has been
  // checked: without this the form renders first (authed starts false),
  // then vanishes on its own a moment later when a stored session is
  // recovered/refreshed — which reads as the form closing by itself.
  if(!authReady) return <><GS/><div style={{minHeight:"100dvh",display:"flex",alignItems:"center",justifyContent:"center",background:C.bg,color:C.muted,fontSize:13}}>Loading…</div></>;
  // Not signed in: a shared-post link (?post=<id>) shows just that one
  // post as a public preview — never the feed, map, chat or other posts.
  // Signing in from the preview keeps ?post= in the URL, so the
  // deep-link effect above opens the post once the session exists.
  if(passwordRecovery) return <><GS/><AuthScreen initialMode="recovery" onAuth={()=>setPasswordRecovery(false)}/><CookieNotice/></>;
  if(!authed){
    if(deepPostId){
      if(previewAuth) return <><GS/><AuthScreen initialMode={previewAuth} onBack={()=>setPreviewAuth(null)} onAuth={u=>{setUser(u);setAuthed(true);setShowOnboarding(true);}}/><CookieNotice/></>;
      return <><GS/><PublicPostPreview state={deepPostState} post={deepPost} onSignIn={m=>setPreviewAuth(m)}/><CookieNotice/></>;
    }
    return <><GS/><AuthScreen onAuth={u=>{setUser(u);setAuthed(true);setShowOnboarding(true);}}/><CookieNotice/></>;
  }
  if(profile&&!profile.age_confirmed_at&&!localStorage.getItem("shareme_age_confirmed_"+(user?.id||""))) return <><GS/><AgeConfirmationScreen onSignOut={handleSignOut} onConfirmed={d=>{try{localStorage.setItem("shareme_age_confirmed_"+(user?.id||""),"1")}catch{} setProfile(pr=>({...pr,age_confirmed_at:d?.age_confirmed_at||new Date().toISOString(),terms_version:d?.terms_version||TERMS_VERSION}))}}/><CookieNotice/></>;
  if(showOnboarding) return <><GS/><OnboardingScreen onDone={p=>{setBprefs(p);setShowOnboarding(false);}}/><CookieNotice/></>;

  // Determine if we're showing an active chat/group/channel thread
  const showThread=activeChat&&tab==="chat";

  return (
    <>
      <GS/>
      {!online&&<div role="status" style={{position:"fixed",top:0,left:0,right:0,zIndex:400,background:"#7a2d12",color:"#fff",textAlign:"center",padding:"8px 12px",fontSize:12,fontWeight:700}}>You are offline. ShareMe will reconnect when your connection returns.</div>}
      <div style={{minHeight:"100dvh",background:C.bg,maxWidth:480,margin:"0 auto",display:"flex",flexDirection:"column"}}>
        {upConf&&<div style={{position:"fixed",top:14,left:"50%",transform:"translateX(-50%)",zIndex:300,background:gT(upConf).cs,border:`1px solid ${gT(upConf).color}`,borderRadius:10,padding:"8px 14px",display:"flex",alignItems:"center",gap:7,boxShadow:`0 8px 22px ${gT(upConf).color}44`,animation:"fU .4s ease both",whiteSpace:"nowrap"}}>
          <span style={{fontSize:14}}>{gT(upConf).icon}</span>
          <span style={{fontFamily:"Syne,sans-serif",fontWeight:700,fontSize:12,color:gT(upConf).color}}>Upgraded to {gT(upConf).name}!</span>
          <span style={{color:C.muted,fontSize:10}}>{gT(upConf).icon} {gT(upConf).scope}</span>
        </div>}
        {toast&&<div style={{position:"fixed",top:14,left:"50%",transform:"translateX(-50%)",zIndex:300,background:C.surface,border:`1px solid ${C.border}`,borderRadius:10,padding:"9px 14px",boxShadow:"0 8px 22px rgba(0,0,0,.4)",animation:"fU .4s ease both",whiteSpace:"nowrap",maxWidth:"92vw",overflow:"hidden",textOverflow:"ellipsis",fontSize:12,color:C.text}}>{toast}</div>}

        {/* Header — hidden when thread is open */}
        {!showThread&&<div style={{padding:"10px 13px 8px",borderBottom:`1px solid ${C.border}`,display:"flex",alignItems:"center",justifyContent:"space-between",background:C.bg,position:"sticky",top:0,zIndex:50}}>
          <div style={{display:"flex",alignItems:"center",gap:9}}>
            <div style={{fontFamily:"Syne,sans-serif",fontWeight:800,fontSize:20,letterSpacing:-1}}>share<span style={{color:C.accent}}>me</span></div>
            {myStatus&&<div style={{background:"rgba(61,220,132,.12)",border:"1px solid rgba(61,220,132,.3)",borderRadius:6,padding:"2px 8px",display:"flex",alignItems:"center",gap:4}}>
              <div style={{width:6,height:6,borderRadius:"50%",background:C.green,boxShadow:`0 0 4px ${C.green}`}}/>
              <span style={{fontSize:9,color:C.green,fontWeight:700,fontFamily:"Syne,sans-serif"}}>FREE TO CHAT</span>
            </div>}
          </div>
          <div style={{display:"flex",alignItems:"center",gap:7}}>
            <button onClick={()=>setSC(true)} style={{background:C.accent,border:"none",borderRadius:9,width:44,height:44,cursor:"pointer",fontSize:22,color:"white",display:"flex",alignItems:"center",justifyContent:"center",boxShadow:`0 2px 9px ${C.aG}`}}>+</button>
          </div>
        </div>}

        {/* Content */}
        <div style={{flex:1,overflowY:tab==="map"||showThread?"hidden":"auto"}}>
          {/* Active thread screens */}
          {showThread&&activeChat.type==="dm"&&(
            <ChatScreen convo={convos.find(c=>c.id===activeChat.data.id)||activeChat.data} onBack={()=>setActiveChat(null)} onSend={sendMsg} myStatus={myStatus} tier={tier} onViewProfile={viewProfile}/>
          )}
          {showThread&&activeChat.type==="group"&&(
            <GroupChatScreen group={activeChat.data} onBack={()=>setActiveChat(null)} user={user} onLeave={()=>leaveGroup(activeChat.data)} onSend={sendGroupMsg} onViewProfile={viewProfile}/>
          )}
          {showThread&&activeChat.type==="channel"&&(
            <ChannelScreen channel={activeChat.data} onBack={()=>setActiveChat(null)} onToggleFollow={toggleFollow} user={user} onSend={sendChannelMsg}/>
          )}
          {/* Main screens */}
          {!showThread&&<>
            {postError&&<div onClick={()=>setPostError(null)} style={{margin:"12px 14px 0",background:"rgba(255,77,109,.12)",border:"1px solid rgba(255,77,109,.4)",borderRadius:11,padding:"11px 13px",fontSize:12,color:"#ff9aab",cursor:"pointer",lineHeight:1.5}}>⚠️ {postError} Tap to dismiss.</div>}
            {tab==="feed"    &&<FeedScreen    focusPost={focusPost} posts={posts} onOpen={openDetail} onLike={like} tier={tier} lastPostTime={lastPostTime} onViewProfile={viewProfile} loading={postsLoading} loadError={postsLoadError} onRetryLoad={loadPosts} userId={user?.id} onShare={sharePost} onShowLikers={post=>{if(post.uid===user?.id)setLikersFor(post);}} locationError={locationError} locIsLastKnown={locIsLastKnown} onRetryLocation={retryLocation} blockedIds={blockedIds} onShowViewers={setViewersFor} onLoadMore={loadMorePosts} hasMore={postsHasMore} loadingMore={postsLoadingMore}/>}

            {tab==="map"     &&<MapView       posts={posts} loc={loc} tier={tier} locationError={locationError} onRetryLocation={retryLocation} onOpen={openDetail}/>}
            {tab==="chat"    &&<ChatTab
              nearby={nearby} loc={loc} locationError={locationError} onRetryLocation={retryLocation}
              myStatus={myStatus} nearbyVisible={privacySettings.nearbyVisible} onStatusToggle={()=>savePrivacySettings({...privacySettings,freeToChat:!privacySettings.freeToChat})}
              convos={convos} onOpenDM={openDM}
              groups={groups} onOpenGroup={openGroup} onCreateGroup={()=>setShowCreateGroup(true)} onDeleteGroup={deleteGroup}
              channels={channels} onOpenChannel={openChannel} onCreateChannel={()=>setShowCreateChannel(true)} onDeleteChannel={deleteChannel}
              tier={tier} user={user} onViewProfile={viewProfile}
            />}
            {tab==="notifs"  &&<NotifsScreen bprefs={bprefs} notifs={notifs} onOpenNotif={openNotif} onMarkAllRead={markAllNotifsRead} onClearAlerts={clearAlerts}/>}
            {tab==="profile" &&<ProfileScreen user={user} tier={tier} onTab={setTab} sharesUsed={sharesUsed} posts={posts} history={myHistory} onOpenPost={openDetail} myStatus={myStatus}
              onStatusToggle={()=>savePrivacySettings({...privacySettings,freeToChat:!privacySettings.freeToChat})}
              privacySettings={privacySettings} onPrivacyUpdate={savePrivacySettings} profile={profile} onProfileSaved={p=>{setProfile(pr=>({...pr,...p})); if(p.avatar_url!==undefined) setPosts(ps=>ps.map(po=>po.uid===user.id?{...po,avatar:p.avatar_url}:po));}}
              isAdmin={!!profile?.is_admin} openReportCount={openReportCount} onOpenModeration={()=>setShowModeration(true)} onExportData={exportMyData} exportState={exportState} launchUntil={launchUntil} isLaunchOffer={isLaunchOffer} onSignOut={handleSignOut}/>} 
          </>}
        </div>

        {/* Nav — hidden when thread open */}
        {!showThread&&<div style={{position:"fixed",bottom:0,left:"50%",transform:"translateX(-50%)",width:"100%",maxWidth:480,background:"rgba(8,8,14,.97)",borderTop:`1px solid ${C.border}`,display:"flex",padding:"5px 0 13px",backdropFilter:"blur(16px)",zIndex:49}}>
          {tabs.map(tb=>{
            const active=tab===tb.id;
            const col=tb.id==="chat"?C.green:C.accent;
            const bc=tb.badgeColor||C.accent;
            return(
              <button key={tb.id} className="nb" onClick={()=>{setTab(tb.id);if(tb.id!=="chat")setActiveChat(null);if(tb.id==="notifs")markAllNotifsRead(); else seenNotifIdsRef.current.clear();}} style={{flex:1,background:"none",border:"none",cursor:"pointer",display:"flex",flexDirection:"column",alignItems:"center",gap:2,padding:"4px 0",color:active?col:C.muted,position:"relative"}}>
                <span style={{fontSize:14}}>{tb.icon}</span>
                <span style={{fontSize:9,fontFamily:"Syne,sans-serif",fontWeight:600}}>{tb.label}</span>
                {tb.badge>0&&!active&&<div style={{position:"absolute",top:0,right:"10%",minWidth:14,height:14,borderRadius:7,background:bc,display:"flex",alignItems:"center",justifyContent:"center",fontSize:8,color:"white",fontWeight:700,padding:"0 3px"}}>{tb.badge}</div>}
              </button>
            );
          })}
        </div>}
      </div>
      {showCreate&&<CreateModal onPost={p=>newPost(p)} onClose={()=>setSC(false)} onViewPost={post=>{setSC(false);setActiveChat(null);setTab("feed");setFocusPost(post);}} tier={tier} sharesUsed={sharesUsed} lastPostTime={lastPostTime} privacy={privacySettings} worldUsed={worldUsed}/>}
      {showCreateGroup&&<CreateGroupModal onClose={()=>setShowCreateGroup(false)} onCreate={createGroup} tier={tier}/>}
      {showCreateChannel&&<CreateChannelModal onClose={()=>setShowCreateChannel(false)} onCreate={createChannel}/>}
      {detail&&<DetailModal p={detail} onClose={()=>setDetail(null)} onLike={like} onComment={comment} onViewProfile={viewProfile} isMine={detail.uid===user?.id} onDelete={deletePost} onDeleteComment={deleteComment} userId={user?.id} onShowLikers={post=>{if(post.uid===user?.id)setLikersFor(post);}} onLikeComment={likeComment} onShowViewers={setViewersFor}/>}
      {likersFor&&<LikersModal post={likersFor} userId={user?.id} onClose={()=>setLikersFor(null)}/>}
      {viewersFor&&<ViewersModal post={viewersFor} userId={user?.id} onClose={()=>setViewersFor(null)}/>}
      {showModeration&&(
        <div className="mb" style={{position:"fixed",inset:0,zIndex:1200,background:C.bg,overflowY:"auto"}}>
          <ModerationScreen onBack={()=>setShowModeration(false)} onPostRemoved={id=>setPosts(ps=>ps.filter(p=>p.id!==id))} onCountChange={setOpenReportCount}/>
        </div>
      )}
      {/* Public profile overlay — slides over everything */}
      {viewingProfile&&(
        <div className="mb" style={{position:"fixed",inset:0,zIndex:1200,background:C.bg,overflowY:"auto"}}>
          <PublicProfileScreen
            profileUser={viewingProfile}
            onBack={()=>setViewingProfile(null)}
            myStatus={myStatus}
            onOpenDM={person=>{setViewingProfile(null);openDM(person);}}
            posts={posts}
            onOpenPost={p=>{setViewingProfile(null);openDetail(p);}}
            currentUser={user}
            blocked={!!(viewingProfile.id&&blockedIds.has(viewingProfile.id))}
            onBlock={viewingProfile.id?()=>blockUser(viewingProfile.id):undefined}
            onUnblock={viewingProfile.id?()=>unblockUser(viewingProfile.id):undefined}
          />
        </div>
      )}
      <CookieNotice/>
    </>
  );
}
