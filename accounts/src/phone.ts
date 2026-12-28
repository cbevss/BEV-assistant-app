import { ICON_180, ICON_192, ICON_512 } from "./icons";

/**
 * The phone page: talk to BEV on your PC from your phone, watch what it's
 * doing, approve actions (with a second confirmation) and see your screen.
 *
 * Everything between the phone and the PC is encrypted in the browser with a
 * key derived from the account's data key, unlocked with the passphrase. This
 * service only relays ciphertext. The derived key is kept in this browser as
 * a non-extractable CryptoKey (IndexedDB), so the passphrase isn't stored.
 *
 * Text from BEV is only ever put on the page with textContent.
 */

// String.raw keeps the script's backslashes; nothing is interpolated.
const HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="#0d0f12">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="BEV">
<meta name="referrer" content="no-referrer">
<link rel="icon" type="image/png" sizes="192x192" href="/phone/icon-192.png">
<link rel="apple-touch-icon" sizes="180x180" href="/phone/icon-180.png">
<link rel="manifest" href="/phone/manifest.webmanifest">
<title>BEV</title>
<style nonce="__NONCE__">
:root{--bg:#0d0f12;--s1:#15181d;--s2:#1c2026;--s3:#262b32;--line:#23282f;--line2:#323841;--ink:#eef1f4;--ink2:#aab2bc;--ink3:#76808b;--acc:#4fb8c4;--acc2:#24707a;--accink:#061518;--ok:#5cc28a;--bad:#e5656a;--warn:#e0b252;--fs:15px;--mono:ui-monospace,"SF Mono",SFMono-Regular,Menlo,Consolas,monospace;--r:18px}
[data-theme=black]{--bg:#000;--s1:#0f1114;--s2:#16191d;--s3:#1f2328;--line:#1c2025;--line2:#2b3037}
[data-theme=light]{--bg:#f2f3f5;--s1:#fff;--s2:#e8ebee;--s3:#dce0e5;--line:#e2e5e9;--line2:#cbd1d8;--ink:#101418;--ink2:#46505b;--ink3:#78818b;--warn:#a5760f;--ok:#2f9a62}
[data-text=s]{--fs:14px}[data-text=l]{--fs:17px}
[data-motion=off] *{animation:none!important;transition:none!important}
[hidden]{display:none!important}
*{box-sizing:border-box}html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:var(--fs)/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
button,input,textarea{font:inherit;color:inherit}
button{-webkit-tap-highlight-color:transparent}
html,body{touch-action:manipulation;-webkit-text-size-adjust:100%;text-size-adjust:100%}
/* The page itself never scrolls or bounces: only the chat, the settings and the key row do. */
html,body{overflow:hidden;overscroll-behavior:none}
body{position:fixed;inset:0;width:100%}
/* 16px stops iPhones zooming in when a box is tapped. */
input,textarea{font-size:16px}
.ic{width:20px;height:20px;flex:none;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.ic.sm{width:16px;height:16px}
.app{display:flex;flex-direction:column;height:100%;height:100dvh;max-width:640px;margin:0 auto;overflow:hidden}
/* header: the BEV mark lights up while the PC is online */
header{flex:none;display:flex;align-items:center;gap:12px;padding:calc(env(safe-area-inset-top) + 12px) 14px 12px 16px;border-bottom:1px solid var(--line);background:var(--bg);z-index:2;touch-action:none}
.mark{position:relative;width:36px;height:36px;border-radius:50%;border:2px solid var(--acc);display:grid;place-items:center;flex:none;transition:border-color .3s}
.mark::before{content:"";position:absolute;inset:4px;border-radius:50%;border:1.5px dashed var(--acc);opacity:.5}
.mark i{width:10px;height:10px;border-radius:50%;background:var(--acc);transition:background .3s}
header .mark:not(.spin){border-color:var(--line2)}header .mark:not(.spin)::before{border-color:var(--ink3);opacity:.4}header .mark:not(.spin) i{background:var(--ink3)}
.mark.big{width:76px;height:76px;border-width:2.5px}.mark.big::before{inset:8px;border-width:2px}.mark.big i{width:18px;height:18px}
@media (prefers-reduced-motion:no-preference){.mark.spin::before{animation:spin 14s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}}
.who{flex:1;min-width:0}.who b{display:block;font-weight:750;letter-spacing:.22em;font-size:16px;line-height:1.25}
.pc{font-size:12.5px;color:var(--ink3);display:flex;align-items:center;gap:6px;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dot{width:8px;height:8px;border-radius:50%;background:var(--ink3);flex:none}.dot.on{background:var(--ok)}.dot.cloud{background:var(--acc)}
.dot.on+span,.dot.cloud+span{color:var(--ink2)}
.iconbtn{display:grid;place-items:center;width:42px;height:42px;border-radius:14px;border:0;background:var(--s1);color:var(--ink2);cursor:pointer;flex:none}
.iconbtn:active{background:var(--s2);color:var(--ink)}
/* The chat only scrolls up and down: nothing in it may push it wider than the screen. */
main{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;touch-action:pan-y;overscroll-behavior:contain;padding:16px 14px 10px;-webkit-overflow-scrolling:touch}
.nudge{flex:none;display:flex;align-items:center;gap:10px;margin:10px 14px 0;padding:10px 10px 10px 14px;background:var(--s1);border-radius:16px;font-size:13px;color:var(--ink2)}
.nudge>.ic{color:var(--acc)}.nudge span{flex:1}.nudge .mini{flex:none}
/* live screen */
.live{flex:none;position:relative;height:40vh;height:40dvh;background:#000;border-bottom:1px solid var(--line);overflow:hidden;touch-action:none}
.live[hidden]{display:none}
.live img:not([src]){visibility:hidden}
.zoom video{max-width:100%;max-height:100%;transform-origin:0 0;will-change:transform;pointer-events:none;background:#000}
.zoom video[hidden],.zoom img[hidden]{display:none}
.zoom{position:absolute;inset:0;display:grid;place-items:center;overflow:hidden;touch-action:none}
.zoom img{max-width:100%;max-height:100%;transform-origin:0 0;will-change:transform;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;pointer-events:none}
.livebar{position:absolute;left:8px;right:8px;top:8px;display:flex;gap:6px;align-items:center;pointer-events:none}
.livebar>*{pointer-events:auto}
.pill{background:#000c;border:1px solid #ffffff26;border-radius:999px;padding:6px 12px;font-size:12px;font-weight:550;color:#eef1f4;display:flex;align-items:center;gap:6px}
.pill .dot.on{background:var(--bad)}
.pill.btn2{cursor:pointer}.grow{flex:1}
.livemsg{position:absolute;inset:0;display:grid;place-items:center;color:#8b949e;font-size:13px;text-align:center;padding:24px;pointer-events:none}
/* empty chat */
.empty{text-align:center;margin-top:8vh;padding:0 10px;display:flex;flex-direction:column;align-items:center}
.empty h2{font-weight:720;font-size:23px;letter-spacing:-.015em;margin:22px 0 6px}.empty p{color:var(--ink3);margin:0 0 22px;font-size:14px;max-width:300px}
.ideas{display:flex;flex-direction:column;width:100%;max-width:380px;background:var(--s1);border-radius:var(--r);overflow:hidden}
.idea{display:flex;align-items:center;gap:12px;text-align:left;border:0;background:none;padding:14px 16px;color:var(--ink);cursor:pointer;font-size:15px}
.idea+.idea{border-top:1px solid var(--line)}
.idea .ic{color:var(--acc)}.idea:active{background:var(--s2)}
/* chat */
.row{display:flex;margin:8px 0}.row.user{justify-content:flex-end}
.bubble{padding:10px 14px;border-radius:20px;white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere;min-width:0}
.user .bubble{background:var(--acc);color:var(--accink);border-bottom-right-radius:6px;font-weight:520}
.assistant .bubble{background:var(--s1);border-bottom-left-radius:6px}
.pending .bubble{opacity:.6}
.meta{font-size:11.5px;color:var(--ink3);margin:4px 8px 0}.user .meta{text-align:right}
.meta:empty{display:none}
.col{display:flex;flex-direction:column;max-width:86%}.user .col{align-items:flex-end}
.step{display:flex;gap:10px;align-items:flex-start;font-size:13px;color:var(--ink2);margin:6px 4px}
.step .s{width:18px;height:18px;border-radius:50%;background:var(--s2);display:grid;place-items:center;font-size:10px;font-weight:700;flex:none;margin-top:1px}.step.ok .s{color:var(--ok)}.step.bad .s{color:var(--bad)}
.step small{color:var(--ink3);display:block;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere}
.step>div{flex:1;min-width:0;overflow-wrap:anywhere}
.row,.step,.card,.shot{max-width:100%;min-width:0}
.card p,.meta{overflow-wrap:anywhere}
.card{background:var(--s1);border:1px solid var(--line2);border-radius:var(--r);padding:14px;margin:12px 0}
.card h3{margin:0 0 6px;font-size:13px;font-weight:650;color:var(--warn);display:flex;align-items:center;gap:8px}
.card h3::before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor;flex:none}
.card p{margin:0 0 12px;white-space:pre-wrap}
.card.confirm{border-color:var(--bad)}.card.confirm h3{color:var(--bad)}
.card.done{background:none;border-color:var(--line)}.card.done h3{color:var(--ink3)}.card.done p{color:var(--ink2);margin-bottom:4px}
.btns{display:flex;gap:8px}.btn{flex:1;height:46px;border-radius:14px;border:0;background:var(--s2);cursor:pointer;font-weight:600;display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:0 14px;transition:transform .12s}
.btn:active{transform:scale(.98);background:var(--s3)}
.btn.go{background:var(--acc);color:var(--accink)}.btn.danger{background:var(--bad);color:#1c0708}
.btn.ghost{background:none;color:var(--ink2)}
.btn:disabled{opacity:.5}
.shot{margin:12px 0}.shot img{width:100%;border-radius:16px;display:block;background:var(--s1)}.shot .meta{text-align:left}
/* bottom: the keys and the message box */
footer{flex:none;border-top:1px solid var(--line);padding:10px 12px calc(env(safe-area-inset-bottom) + 10px);background:var(--bg)}
.tools{display:flex;gap:8px;margin:0 -12px 10px;padding:0 12px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}.tools::-webkit-scrollbar{display:none}
.tools:empty{display:none}
.chip{flex:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;width:76px;height:64px;padding:0 4px;border:0;border-radius:16px;background:var(--s1);font-size:11.5px;font-weight:560;line-height:1.15;text-align:center;color:var(--ink2);cursor:pointer;overflow:hidden;transition:transform .12s,background .12s}
.chip .ic{width:21px;height:21px;color:var(--acc)}
.chip:active{transform:scale(.95);background:var(--s2);color:var(--ink)}
.chip.on{background:var(--s2);color:var(--ink);box-shadow:inset 0 0 0 1.5px var(--bad)}.chip.on .ic{color:var(--bad)}
.compose{display:flex;gap:6px;align-items:flex-end;border:1px solid var(--line2);background:var(--s1);border-radius:24px;padding:5px}
.compose:focus-within{border-color:var(--ink3)}
textarea{flex:1;resize:none;max-height:120px;min-height:38px;border:0;background:none;padding:8px 6px;outline:none}
/* Text boxes show focus with their own border, not the focus ring. */
textarea:focus-visible,input:focus-visible{outline:none}
.attach{height:38px;width:38px;flex:none;border-radius:50%;border:0;background:var(--s2);color:var(--ink2);display:grid;place-items:center;cursor:pointer}
.attach:disabled{opacity:.4}
.atts{display:flex;gap:8px;margin-bottom:8px;overflow-x:auto;scrollbar-width:none}.atts::-webkit-scrollbar{display:none}
.att{flex:none;position:relative;display:flex;align-items:center;gap:6px;max-width:180px;background:var(--s1);border-radius:12px;padding:4px 26px 4px 4px;font-size:12px;color:var(--ink2)}
.att img{width:40px;height:40px;border-radius:8px;object-fit:cover;display:block}
.att span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.att .fi{width:40px;height:40px;border-radius:8px;background:var(--s2);display:grid;place-items:center;font-size:18px}
.att button{position:absolute;top:2px;right:2px;width:22px;height:22px;border-radius:50%;border:0;background:var(--s2);color:var(--ink2);cursor:pointer;font-size:12px}
.files{font-size:12px;color:var(--ink2);margin-top:2px}
.send{height:38px;width:38px;flex:none;border-radius:50%;border:0;background:var(--acc);color:var(--accink);display:grid;place-items:center;cursor:pointer;transition:opacity .15s}
.send:disabled{background:var(--s2);color:var(--ink3)}
/* sign-in and unlock */
.gate{flex:1;display:flex;flex-direction:column;justify-content:center;padding:28px 24px calc(env(safe-area-inset-bottom) + 24px)}
.gate h1{font-size:27px;font-weight:750;margin:24px 0 8px;letter-spacing:-.02em;line-height:1.15}.gate p{color:var(--ink2);margin:0 0 22px}
.gate input{width:100%;height:50px;border-radius:14px;border:1px solid var(--line2);background:var(--s1);padding:0 14px;margin-bottom:10px;outline:none}
.gate input:focus{border-color:var(--ink3)}
.gate .btn{width:100%;flex:none}
.mt{margin-top:10px}.err{color:var(--bad);font-size:13px;min-height:18px;margin:6px 0}
.btn.discord{background:#5865f2;color:#fff}
.or{display:flex;align-items:center;gap:10px;color:var(--ink3);font-size:12px;margin:14px 0}.or::before,.or::after{content:"";flex:1;height:1px;background:var(--line)}
.hint{font-size:12.5px;color:var(--ink3);margin-top:16px}
.viewer{position:fixed;inset:0;background:#000;display:none;z-index:9;touch-action:none}.viewer.open{display:block}
.viewer .close{position:absolute;top:calc(env(safe-area-inset-top) + 10px);right:12px;z-index:2}
/* settings */
.sheet{position:fixed;inset:0;z-index:5;background:var(--bg);display:flex;flex-direction:column;transform:translateX(100%);visibility:hidden;transition:transform .26s cubic-bezier(.2,.8,.2,1),visibility 0s linear .26s}
.sheet.open{transform:none;visibility:visible;transition:transform .26s cubic-bezier(.2,.8,.2,1)}
.sheet>header{padding-left:10px}
.sheet h1{flex:1;margin:0;font-size:18px;font-weight:700}
.sbody{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:8px 16px calc(env(safe-area-inset-bottom) + 28px)}
.sbody>*{max-width:608px;margin-left:auto;margin-right:auto}
.profile{display:flex;align-items:center;gap:14px;padding:16px 4px 6px}
.avatar{width:52px;height:52px;border-radius:50%;background:var(--s2);display:grid;place-items:center;font-weight:700;font-size:20px;color:var(--acc);flex:none}
.profile b{display:block;font-size:18px;font-weight:700}.profile small{color:var(--ink3);font-size:12.5px}
.cap{font-size:13px;font-weight:650;color:var(--ink2);margin:26px 6px 8px}
.group{background:var(--s1);border-radius:var(--r);overflow:hidden}
.item{display:flex;align-items:center;gap:12px;padding:13px 16px;min-height:54px}
.item+.item{border-top:1px solid var(--line)}
.item>.ic{color:var(--ink3)}
.item .txt{flex:1;min-width:0}.item .txt b{display:block;font-weight:520}.item .txt small{display:block;color:var(--ink3);font-size:12.5px;line-height:1.35;margin-top:1px}
.item.tap{cursor:pointer}.item.tap:active{background:var(--s2)}
.item.stack{flex-direction:column;align-items:stretch;gap:10px}
.item.red b{color:var(--bad)}.item.red>.ic{color:var(--bad)}
.tag{font-size:11px;font-weight:650;color:var(--acc);background:var(--s2);border-radius:6px;padding:1px 6px;margin-left:6px;vertical-align:1px}
.tag.mute{color:var(--ink3)}
.switch{position:relative;width:48px;height:29px;flex:none;border-radius:999px;border:0;background:var(--s3);cursor:pointer;padding:0;transition:background .18s}
.switch::after{content:"";position:absolute;top:3px;left:3px;width:23px;height:23px;border-radius:50%;background:var(--ink2);transition:transform .18s,background .18s}
.switch[aria-checked=true]{background:var(--acc)}
.switch[aria-checked=true]::after{transform:translateX(19px);background:#fff}
.switch:disabled{opacity:.4}
.seg{display:flex;background:var(--s2);border-radius:12px;padding:3px;gap:3px}
.seg button{flex:1;height:34px;border:0;border-radius:9px;background:none;color:var(--ink2);font-size:13px;cursor:pointer;white-space:nowrap}
.seg button[aria-pressed=true]{background:var(--s1);color:var(--ink);font-weight:600}
[data-theme=light] .seg button[aria-pressed=true]{box-shadow:0 0 0 1px var(--line2)}
.swatches{display:flex;gap:10px;flex-wrap:wrap}
.sw{width:36px;height:36px;border-radius:50%;border:2px solid transparent;background:none;cursor:pointer;padding:0;display:grid;place-items:center}
.sw[aria-pressed=true]{border-color:var(--ink)}
.sw i{width:26px;height:26px;border-radius:50%;display:block}
.mini{height:34px;border-radius:10px;border:0;background:var(--s2);padding:0 12px;font-size:13px;font-weight:550;cursor:pointer;color:var(--ink);display:inline-flex;align-items:center;gap:6px;flex:none}
.mini.icon{width:34px;padding:0;justify-content:center;color:var(--ink3)}
.mini.go{background:var(--acc);color:var(--accink);font-weight:650}
.mini:disabled{opacity:.5}
.field{width:100%;height:44px;border-radius:12px;border:1px solid var(--line2);background:var(--s2);padding:0 12px;outline:none}
.field:focus{border-color:var(--ink3)}
.note{font-size:12.5px;color:var(--ink3);margin:8px 6px 0;line-height:1.4}
.lock{position:fixed;inset:0;z-index:8;background:var(--bg);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;text-align:center}
.lock h1{font-size:23px;font-weight:720;margin:22px 0 4px}.lock p{color:var(--ink3);margin:0 0 22px}
.lock .btn{width:100%;max-width:320px;flex:none}
:focus-visible{outline:2px solid var(--ink2);outline-offset:2px}
textarea:focus-visible,input:focus-visible{outline:none}
@media (prefers-reduced-motion:no-preference){.row,.card,.step{animation:in .18s ease-out}@keyframes in{from{opacity:0;transform:translateY(4px)}}}
</style>
</head>
<body>
<div class="app" id="app"></div>
<div class="viewer" id="viewer" role="dialog" aria-label="Screenshot"><div class="zoom"><img alt="Your screen"></div><button class="pill btn2 close" type="button" aria-label="Close">Close</button></div>
<script nonce="__NONCE__">
"use strict";
// No pinch or double-tap zoom (iOS ignores user-scalable=no for pinches).
["gesturestart","gesturechange","gestureend"].forEach(function(t){document.addEventListener(t,function(e){e.preventDefault();},{passive:false});});
// Pinches only zoom the live screen and pictures (handled there); one finger
// only scrolls the chat, the chip row and the message box.
document.addEventListener("touchmove",function(e){if(e.touches&&e.touches.length>1){e.preventDefault();return;}var t=e.target;if(!(t&&t.closest&&t.closest("main,.tools,.atts,textarea")))e.preventDefault();},{passive:false});
var lastTouch=0;document.addEventListener("touchend",function(e){var n=Date.now();if(n-lastTouch<300&&!(e.target&&e.target.closest&&e.target.closest("textarea,input")))e.preventDefault();lastTouch=n;},{passive:false});
var te = new TextEncoder(), td = new TextDecoder();
function b64(u8){var s="";for(var i=0;i<u8.length;i+=0x8000)s+=String.fromCharCode.apply(null,u8.subarray(i,i+0x8000));return btoa(s);}
function unb64(s){return Uint8Array.from(atob(s),function(c){return c.charCodeAt(0);});}
function b64url(u8){return b64(u8).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");}
function rand(n){return crypto.getRandomValues(new Uint8Array(n));}
function newId(){return b64url(rand(12));}

// ---- tiny IndexedDB store (holds the non-extractable key)
// Some browsers (private modes) block or stall storage: then the key just
// lives in memory and you unlock again next time.
var noStorage=false;
function soon(p,fallback){if(noStorage)return Promise.resolve(fallback);return Promise.race([p,new Promise(function(res){setTimeout(function(){noStorage=true;res(fallback);},2500);})]).catch(function(){noStorage=true;return fallback;});}
var dbp=null;
function idb(){return dbp=dbp||new Promise(function(res,rej){var r=indexedDB.open("bev-phone",1);r.onupgradeneeded=function(){r.result.createObjectStore("kv");};r.onsuccess=function(){res(r.result);};r.onerror=function(){rej(r.error);};});}
function kvGet(k){if(noStorage)return Promise.resolve(undefined);return soon(idb().then(function(db){return new Promise(function(res,rej){var q=db.transaction("kv").objectStore("kv").get(k);q.onsuccess=function(){res(q.result);};q.onerror=function(){rej(q.error);};});}),undefined);}
function kvSet(k,v){if(noStorage)return Promise.resolve();return soon(idb().then(function(db){return new Promise(function(res,rej){var t=db.transaction("kv","readwrite");if(v===undefined)t.objectStore("kv").delete(k);else t.objectStore("kv").put(v,k);t.oncomplete=function(){res();};t.onerror=function(){rej(t.error);};});}),undefined);}

// ---- DOM helper: text only, never HTML
function h(tag,attrs,kids){var e=document.createElement(tag);attrs=attrs||{};for(var k in attrs){if(k==="text")e.textContent=attrs[k];else if(k==="on")for(var ev in attrs.on)e.addEventListener(ev,attrs.on[ev]);else if(attrs[k]!==false&&attrs[k]!=null)e.setAttribute(k,attrs[k]===true?"":attrs[k]);}(kids||[]).forEach(function(c){if(c)e.appendChild(typeof c==="string"?document.createTextNode(c):c);});return e;}
var app=document.getElementById("app");
function show(nodes){app.textContent="";nodes.forEach(function(n){app.appendChild(n);});}

var token=localStorage.getItem("bev_token");
var key=null, userId=null, userName="";

function api(path,opts){opts=opts||{};return fetch(path,{method:opts.method||"GET",headers:Object.assign({authorization:"Bearer "+token},opts.body?{"content-type":"application/json"}:{}),body:opts.body?JSON.stringify(opts.body):undefined,cache:"no-store"}).then(function(r){return r.json().catch(function(){return {};}).then(function(j){if(r.status===401){signOut();throw new Error("You were signed out. Sign in again.");}if(!r.ok)throw new Error(j.error||("Error "+r.status));return j;});});}

// ---- encryption (same scheme as the app)
function kek(secret,salt,it){return crypto.subtle.importKey("raw",te.encode(secret),"PBKDF2",false,["deriveKey"]).then(function(base){return crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt:salt,iterations:it},base,{name:"AES-GCM",length:256},false,["decrypt"]);});}
function unwrapW(w,secret){return kek(secret,unb64(w.salt),w.iterations).then(function(k){return crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(w.iv),additionalData:te.encode("bev-vault-v1")},k,unb64(w.ct));}).then(function(b){return new Uint8Array(b);});}
function normRecovery(s){return s.toUpperCase().replace(/[\s-]+/g,"").replace(/O/g,"0").replace(/[IL]/g,"1").replace(/U/g,"V");}
function unlockVault(vault,secret){var n=normRecovery(secret);var tryPass=function(){return unwrapW(vault.passphrase,secret);};if(/^[0-9A-HJKMNP-TV-Z]{32}$/.test(n))return unwrapW(vault.recovery,n).catch(tryPass);return tryPass();}
// The phone key's raw bits only exist briefly: to make it, or to seal it to a passkey.
function phoneKeyBits(dek){return crypto.subtle.importKey("raw",dek,"HKDF",false,["deriveBits"]).then(function(base){return crypto.subtle.deriveBits({name:"HKDF",hash:"SHA-256",salt:new Uint8Array(0),info:te.encode("bev-phone-v1")},base,256);}).then(function(b){return new Uint8Array(b);});}
function rawPhoneKey(raw){return crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt","decrypt"]);}
function phoneKey(dek){return phoneKeyBits(dek).then(rawPhoneKey);}
function aad(dir){return te.encode("bev-phone:"+dir+":"+userId);}
function seal(obj){var iv=rand(12);return crypto.subtle.encrypt({name:"AES-GCM",iv:iv,additionalData:aad("to_pc")},key,te.encode(JSON.stringify(obj))).then(function(ct){return {iv:b64(iv),ct:b64(new Uint8Array(ct))};});}
function openMsg(m){return crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(m.iv),additionalData:aad("to_phone")},key,unb64(m.ct)).then(function(pt){return JSON.parse(td.decode(pt));});}
// "Trust my requests" lives on the PC: null until the PC has said whether it's on.
var pcTrust=null,trustBusy=false,trustAsked=0;
function askTrust(){if(!key||Date.now()-trustAsked<10000)return;trustAsked=Date.now();sendToPc({type:"trust",id:newId()}).catch(function(){});}
function setTrust(v){
  if(v&&!confirm("Trust your requests?\n\nBEV will do what you ask without checking with you first, from the PC and from this phone. Risky things after it has read a web page or your screen still ask."))return renderSettings();
  trustBusy=true;renderSettings();
  sendToPc({type:"trust",id:newId(),on:v}).catch(function(){trustBusy=false;renderSettings();});
  setTimeout(function(){if(trustBusy){trustBusy=false;renderSettings();}},15000);}
function sendToPc(obj){obj.t=Date.now();return seal(obj).then(function(e){return api("/phone/messages",{method:"POST",body:{dir:"to_pc",iv:e.iv,ct:e.ct}});});}

function signOut(){if(push.sub&&token){var ep=push.sub.endpoint;api("/push/subscribe",{method:"DELETE",body:{endpoint:ep}}).catch(function(){});push.sub.unsubscribe().catch(function(){});push.sub=null;}closeSettings();hideLock();if(live.on&&live.panel)stopLive();passkeys=[];key=null;userId=null;try{localStorage.removeItem("bev_cloud");}catch(e){}var t=token;token=null;localStorage.removeItem("bev_token");kvSet("key",undefined);kvSet("user",undefined);if(t)fetch("/auth/logout",{method:"POST",headers:{authorization:"Bearer "+t}}).catch(function(){});stopPolling();gateSignIn();}


// ---- icons (drawn, never HTML)
var NS="http://www.w3.org/2000/svg";
var ICONS={
  gear:["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z","M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"],
  back:["M15 18l-6-6 6-6"],
  x:["M6 6l12 12","M18 6L6 18"],
  monitor:["M3 4h18v12H3z","M8 20h8","M12 16v4"],
  camera:["M4 7h3l2-3h6l2 3h3v12H4z","M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"],
  playpause:["M4 5l9 7-9 7z","M16 5v14","M20 5v14"],
  next:["M5 5l10 7-10 7z","M19 5v14"],
  mute:["M11 5L6 9H2v6h4l5 4z","M22 9l-6 6","M16 9l6 6"],
  lock:["M5 11h14v10H5z","M8 11V7a4 4 0 0 1 8 0v4"],
  unlock:["M5 11h14v10H5z","M8 11V7a4 4 0 0 1 7.6-1.8"],
  clock:["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z","M12 7v5l3 2"],
  plus:["M12 5v14","M5 12h14"],
  send:["M5 12h14","M13 6l6 6-6 6"],
  bolt:["M13 2L4 14h7l-1 8 9-12h-7z"],
  key:["M8 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z","M12 12h9","M18 12v3","M21 12v2"],
  trash:["M4 7h16","M9 7V4h6v3","M6 7l1 13h10l1-13"],
  phone:["M7 2h10v20H7z","M11 18h2"],
  logout:["M15 4h4v16h-4","M10 8l-4 4 4 4","M6 12h10"],
  shield:["M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"],
  info:["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z","M12 11v5","M12 8h.01"],
  home:["M3 11l9-7 9 7","M5 10v10h14V10"],
  search:["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z","M20 20l-4-4"],
  music:["M9 18V5l11-2v13","M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z","M17 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
  download:["M12 4v11","M7 10l5 5 5-5","M5 20h14"]
};
function ic(n,cls){var s=document.createElementNS(NS,"svg");s.setAttribute("viewBox","0 0 24 24");s.setAttribute("class","ic"+(cls?" "+cls:""));s.setAttribute("aria-hidden","true");(ICONS[n]||[]).forEach(function(d){var p=document.createElementNS(NS,"path");p.setAttribute("d",d);s.appendChild(p);});return s;}

// ---- pc unlock words
// "Unlock my PC" and "my PC password is ...": handled by BEV itself, never by the AI,
// and a password never goes to BEV Cloud. Same rules as src/account/pcUnlock.ts
// in the app (its tests check the two agree).
function pcIntent(text){
  var DEVICE="(?:pc|computer|laptop|desktop|windows|machine|screen)";
  var UNLOCK=new RegExp("^(?:(?:hey|ok|okay)\\s+)?(?:bev[,:]?\\s+)?(?:please\\s+)?(?:(?:can|could|would|will)\\s+you\\s+)?(?:go\\s+(?:and\\s+)?)?"+
    "(?:unlock|(?:log|sign)\\s+(?:me\\s+)?(?:in|on|back\\s+in)(?:\\s*to)?)"+
    "(?:\\s+(?:(?:my|the|this)\\s+)?(?:"+DEVICE+"|it))?"+
    "(?:\\s+(?:for\\s+me|please|now|again))*"+
    "\\s*[.!?]*"+
    "(?:\\s*,?\\s*(?:and|then|and\\s+then|&)\\s+(.+?))?\\s*[.!?]*$","i");
  var PASSWORD_A=new RegExp("^(?:bev[,:]?\\s+)?(?:(please\\s+)?(remember|save|store|note|set)(?:\\s+that)?\\s+)?(?:my\\s+|the\\s+)?"+
    "(?:pc|computer|laptop|desktop|windows|log-?in|sign-?in|lock\\s*screen|unlock)\\s+(?:password|passcode|pin|code)"+
    "(?:\\s+(?:is|to)\\b|\\s*[:=]|(?=\\s))\\s*[:=]?\\s*(.+?)\\s*$","i");
  var PASSWORD_B=new RegExp("^(?:bev[,:]?\\s+)?(?:my\\s+)?(?:password|passcode|pin)\\s+(?:for|to|on)\\s+(?:my\\s+|the\\s+|this\\s+)?"+DEVICE+"\\s+(?:is\\b|[:=])\\s*(.+?)\\s*$","i");
  var FORGET=new RegExp("^(?:bev[,:]?\\s+)?(?:please\\s+)?(?:forget|delete|remove|clear|erase)\\s+(?:my\\s+|the\\s+)?(?:saved\\s+)?(?:"+DEVICE+"|log-?in)\\s+(?:password|passcode|pin)\\s*[.!]*$","i");
  var NOT_A_PASSWORD=/^(?:wrong|incorrect|right|correct|changed|expired|different|new|old|same|what|unknown|forgotten|saved|set|weird|broken|not)\W*$/i;
  function clean(raw){var v=raw.trim();var q=v.match(/^(["'\`\u201c\u201d\u2018\u2019])(.*)(["'\`\u201c\u201d\u2018\u2019])$/);if(q)v=q[2];
    if(/^\d+\.$/.test(v))v=v.slice(0,-1);
    if(!v||v.length>256||/[\u0000-\u001f\u007f]/.test(v))return null;
    if(/\s/.test(v)||NOT_A_PASSWORD.test(v))return null;return v;}
  var t=String(text||"").trim();
  if(!t||t.length>300)return null;
  if(FORGET.test(t))return {kind:"forget"};
  var pa=t.match(PASSWORD_A);
  if(pa){var explicit=/\b(?:is|to)\b|[:=]/i.test(t.slice(0,t.length-pa[3].length))||!!pa[2];var v=explicit?clean(pa[3]):null;if(v)return {kind:"password",value:v};}
  var pb=t.match(PASSWORD_B);
  if(pb){var v2=clean(pb[1]);if(v2)return {kind:"password",value:v2};}
  var u=t.match(UNLOCK);
  if(u)return {kind:"unlock",then:(u[1]||"").trim()};
  return null;
}
// ---- end pc unlock words

// ---- settings for this phone (kept in this browser only)
var unl={err:"",msg:""};
var DEFAULT_QUICK=[["playpause","Play / pause","Play or pause the music"],["next","Next track","Skip to the next track"],["mute","Mute","Mute the PC's sound"],["lock","Lock PC","Lock my PC"],["unlock","Unlock PC","Unlock my PC"],["clock","Today","What did I do today?"]];
var ACCENTS={cyan:["#4fb8c4","#24707a"],blue:["#6aa6f5","#2d5e9c"],green:["#5cc28a","#2b7550"],amber:["#e0b252","#86671f"],red:["#ec6f74","#8f3238"],violet:["#a990f2","#5a4796"]};
var THEME_BG={dark:"#0d0f12",black:"#000000",light:"#f3f5f7"};
var PREF_DEFAULTS={theme:"dark",accent:"cyan",text:"m",motion:true,steps:true,times:true,enterSend:false,lock:false,lockAfter:60,display:"primary",lastDisplay:"",video:true,awake:true,sound:true,replySound:false,vibrate:true,hidden:[],custom:[],clearedAt:0,noNudge:false,cloudMode:"cloud",cloudSeen:false,pushKinds:["approval","reply","alert"]};
function loadPrefs(){var p={};try{p=JSON.parse(localStorage.getItem("bev_prefs")||"{}")||{};}catch(e){}var out={};for(var k in PREF_DEFAULTS)out[k]=(k in p&&typeof p[k]===typeof PREF_DEFAULTS[k]&&Array.isArray(p[k])===Array.isArray(PREF_DEFAULTS[k]))?p[k]:PREF_DEFAULTS[k];if(!ACCENTS[out.accent])out.accent="cyan";if(!THEME_BG[out.theme])out.theme="dark";if(out.display!=="last")out.display="primary";if(!/^display:\d{1,2}$/.test(out.lastDisplay))out.lastDisplay="";return out;}
var prefs=loadPrefs();
function applyPrefs(){var d=document.documentElement,a=ACCENTS[prefs.accent];d.setAttribute("data-theme",prefs.theme);d.setAttribute("data-text",prefs.text);d.setAttribute("data-motion",prefs.motion?"on":"off");d.style.setProperty("--acc",a[0]);d.style.setProperty("--acc2",a[1]);var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",THEME_BG[prefs.theme]);}
function savePrefs(){try{localStorage.setItem("bev_prefs",JSON.stringify(prefs));}catch(e){}applyPrefs();if(typeof renderTools==="function")renderTools();render();}
applyPrefs();
function deviceName(){var u=navigator.userAgent;return /iPhone/.test(u)?"iPhone":/iPad/.test(u)?"iPad":/Android/.test(u)?"Android phone":"Phone (browser)";}

// ---- alerts: a short tone and a buzz while BEV is open on the phone
var actx=null;
function wakeAudio(){try{if(!actx&&(window.AudioContext||window.webkitAudioContext))actx=new (window.AudioContext||window.webkitAudioContext)();else if(actx&&actx.state==="suspended")actx.resume();}catch(e){}}
document.addEventListener("touchend",wakeAudio,{passive:true});document.addEventListener("click",wakeAudio);
function tone(f,at,len,vol){var o=actx.createOscillator(),g=actx.createGain();o.type="sine";o.frequency.value=f;g.gain.setValueAtTime(0,at);g.gain.linearRampToValueAtTime(vol,at+0.015);g.gain.exponentialRampToValueAtTime(0.0001,at+len);o.connect(g);g.connect(actx.destination);o.start(at);o.stop(at+len+0.02);}
function alertMe(kind){
  var loud=kind==="approval"?prefs.sound:prefs.replySound;
  if(loud&&actx&&actx.state==="running"){var t=actx.currentTime;if(kind==="approval"){tone(880,t,0.16,0.18);tone(660,t+0.18,0.22,0.18);}else tone(740,t,0.12,0.08);}
  if(prefs.vibrate&&navigator.vibrate&&!document.hidden){try{navigator.vibrate(kind==="approval"?[80,60,80]:25);}catch(e){}}
}

// ---- keep the phone awake while watching the live screen
var wake=null;
function wakeOn(){if(!prefs.awake||!navigator.wakeLock||wake||document.hidden)return;navigator.wakeLock.request("screen").then(function(l){wake=l;l.addEventListener("release",function(){if(wake===l)wake=null;});}).catch(function(){});}
function wakeOff(){if(wake){var w=wake;wake=null;w.release().catch(function(){});}}

// ---- passkeys (Face ID, fingerprint, phone passcode)
var PK=!!(window.PublicKeyCredential&&navigator.credentials&&navigator.credentials.create);
var PRF_SALT=te.encode("bev-phone-unlock-v1");
var passkeys=[];
function unb64url(s){s=String(s).replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";return unb64(s);}
function u8(b){return new Uint8Array(b);}
function assertionOut(c){var r=c.response;return {id:c.id,clientDataJSON:b64url(u8(r.clientDataJSON)),authenticatorData:b64url(u8(r.authenticatorData)),signature:b64url(u8(r.signature)),userHandle:r.userHandle&&r.userHandle.byteLength?b64url(u8(r.userHandle)):null};}
function prfOut(c){try{var x=c.getClientExtensionResults();return x&&x.prf&&x.prf.results&&x.prf.results.first?u8(x.prf.results.first):null;}catch(e){return null;}}
function prfWrapKey(out){return crypto.subtle.importKey("raw",out,"HKDF",false,["deriveKey"]).then(function(b){return crypto.subtle.deriveKey({name:"HKDF",hash:"SHA-256",salt:new Uint8Array(0),info:te.encode("bev-phone-prf-v1")},b,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);});}
function sealUnlock(raw,out){var iv=rand(12);return prfWrapKey(out).then(function(k){return crypto.subtle.encrypt({name:"AES-GCM",iv:iv,additionalData:te.encode("bev-prf:"+userId)},k,raw);}).then(function(ct){return {v:1,iv:b64url(iv),ct:b64url(u8(ct))};});}
function openUnlock(blob,out,uid){return prfWrapKey(out).then(function(k){return crypto.subtle.decrypt({name:"AES-GCM",iv:unb64url(blob.iv),additionalData:te.encode("bev-prf:"+uid)},k,unb64url(blob.ct));}).then(function(raw){return rawPhoneKey(u8(raw));});}
function pkErr(e){var n=e&&e.name;if(n==="NotAllowedError"||n==="AbortError")return "Cancelled. Tap to try again.";if(n==="InvalidStateError")return "This phone already has a passkey for BEV.";if(n==="SecurityError")return "Passkeys don't work on this address.";return (e&&e.message)||"That didn't work.";}
// Naming the passkey and saying it's on this phone lets iOS go straight to Face ID instead of showing its picker.
function pkGet(o,allow){return navigator.credentials.get({publicKey:{challenge:unb64url(o.challenge),rpId:o.rpId,timeout:60000,userVerification:"required",hints:["client-device"],allowCredentials:(allow||[]).map(function(id){return {type:"public-key",id:unb64url(id),transports:["internal"]};}),extensions:{prf:{eval:{first:PRF_SALT}}}}}).then(function(c){try{localStorage.setItem("bev_pk",c.id);}catch(e){}return c;});}
function myPasskey(){try{return localStorage.getItem("bev_pk")||"";}catch(e){return "";}}
/** For the app lock and unlocking: a challenge made here, so Face ID starts from the tap itself
    (iPhones show an extra "allow" popup when it starts after waiting for the network). The lock
    only guards this phone's screen; signing in still goes through the server. */
function localGet(ids){var mine=myPasskey();var allow=mine&&ids.indexOf(mine)>=0?[mine]:ids;return pkGet({challenge:b64url(rand(32)),rpId:location.hostname},allow);}
function unlockFrom(c){var p=passkeys.filter(function(x){return x.id===c.id;})[0],out=prfOut(c);if(!p||!p.unlock||!out)return Promise.reject(new Error("This passkey can't unlock BEV on this phone. Use your passphrase."));return openUnlock(p.unlock,out,userId);}
// iPhones only show the passkey sheet straight after a tap, so each challenge is
// fetched before the button is pressed and used at once when it is.
function prep(path,signedIn){var x={o:null,at:0,path:path,signedIn:signedIn};x.p=(signedIn?api(path,{method:"POST"}):fetch(path,{method:"POST"}).then(function(r){return r.json();})).then(function(o){if(o&&o.challenge){x.o=o;x.at=Date.now();}return o;}).catch(function(e){x.e=e;return null;});return x;}
function take(x){if(x&&x.o&&Date.now()-x.at<240000){var o=x.o;x.o=null;return o;}return null;}
function later(x){return (x&&x.p?x.p:Promise.resolve(null)).then(function(o){if(!o||!o.challenge)throw (x&&x.e)||new Error("Couldn't reach BEV. Check your connection.");x.o=null;return o;});}
function phoneKeyFromPassphrase(pass){return api("/vault").then(function(r){return unlockVault(r.vault,pass).catch(function(){throw new Error("That passphrase or recovery key didn't work.");});}).then(phoneKeyBits);}
function loadPasskeys(){if(!token)return Promise.resolve(passkeys);return api("/passkeys").then(function(j){passkeys=j.passkeys||[];return passkeys;}).catch(function(){return passkeys;});}

var signPrep=null;
function signInPasskey(btn,err){
  err.textContent="";
  var o=take(signPrep);
  var mine=myPasskey(),allow=mine&&!signInPasskey.any?[mine]:[];
  var p=o?pkGet(o,allow):later(signPrep).then(function(o2){return pkGet(o2,allow);});
  btn.disabled=true;
  p.then(function(c){var out=prfOut(c);return fetch("/auth/passkey",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({assertion:assertionOut(c),device:deviceName()+" (passkey)"})}).then(function(r){return r.json().then(function(j){if(!r.ok||!j.token)throw new Error(j.error||"Sign-in failed");return {j:j,out:out};});});})
  .then(function(x){token=x.j.token;localStorage.setItem("bev_token",token);var uid=x.j.user&&x.j.user.id;
    if(!x.j.unlock||!x.out||!uid)return;
    return openUnlock(x.j.unlock,x.out,uid).then(function(k){key=k;return kvSet("user",uid).then(function(){return kvSet("key",k);});},function(){});})
  .then(function(){return boot();})
  .catch(function(e){btn.disabled=false;err.textContent=pkErr(e);signInPasskey.any=true;signPrep=prep("/auth/passkey/options",false);});
}

var regPrep=null;
function addPasskey(done){
  var o=take(regPrep),made;
  function create(o){return navigator.credentials.create({publicKey:{challenge:unb64url(o.challenge),rp:o.rp,user:{id:unb64url(o.user.id),name:o.user.name,displayName:o.user.displayName},
    pubKeyCredParams:[{type:"public-key",alg:-7},{type:"public-key",alg:-257}],timeout:60000,attestation:"none",
    authenticatorSelection:{residentKey:"required",requireResidentKey:true,userVerification:"required"},
    excludeCredentials:(o.exclude||[]).map(function(id){return {type:"public-key",id:unb64url(id)};}),
    extensions:{prf:{eval:{first:PRF_SALT}}}}});}
  (o?create(o):later(regPrep).then(create)).then(function(c){made=c;var r=c.response;
    if(!r.getPublicKey||!r.getAuthenticatorData)throw new Error("This browser can't add passkeys for BEV yet. Update it and try again.");
    var pub=r.getPublicKey();if(!pub)throw new Error("This passkey uses a kind of key BEV doesn't support.");
    return api("/passkeys",{method:"POST",body:{id:c.id,clientDataJSON:b64url(u8(r.clientDataJSON)),authenticatorData:b64url(u8(r.getAuthenticatorData())),publicKey:b64url(u8(pub)),alg:r.getPublicKeyAlgorithm(),name:deviceName()}});
  }).then(function(j){passkeys=j.passkeys||passkeys;try{localStorage.setItem("bev_pk",made.id);}catch(e){}var x={};try{x=made.getClientExtensionResults().prf||{};}catch(e){}
    done(null,{id:made.id,prf:!!(x.enabled||x.results),out:x.results&&x.results.first?u8(x.results.first):null});
  }).catch(function(e){done(pkErr(e));}).then(function(){regPrep=prep("/passkeys/options",true);});
}
/** Seal this phone's encryption key so that passkey can unlock BEV too. */
function enableUnlock(id,pass,out){
  var got=out?Promise.resolve(out):pkGet({challenge:b64url(rand(32)),rpId:location.hostname},[id]).then(function(c){var o=prfOut(c);if(!o)throw new Error("This passkey can't unlock BEV on this phone, but it still signs you in.");return o;});
  return got.then(function(o){return phoneKeyFromPassphrase(pass).then(function(raw){return sealUnlock(raw,o);});})
    .then(function(blob){return api("/passkeys/"+encodeURIComponent(id),{method:"PATCH",body:{unlock:blob}});}).then(function(j){passkeys=j.passkeys||passkeys;});
}

// ---- app lock: ask for the passkey when BEV is opened
var lockEl=null,hiddenAt=0;
function lockOn(){return prefs.lock&&PK&&!!token;}
function showLock(){
  if(lockEl||!lockOn())return;
  if(!passkeys.length)loadPasskeys().then(function(l){if(!l.length&&lockEl){prefs.lock=false;savePrefs();hideLock();}});
  var err=h("div",{class:"err",role:"alert"});
  var b=h("button",{class:"btn go",type:"button"},[ic("key"),"Unlock with Face ID"]);
  b.addEventListener("click",function(){unlockApp(b,err);});
  lockEl=h("div",{class:"lock",role:"dialog","aria-modal":"true","aria-label":"BEV is locked"},[logo(true),h("h1",{text:"BEV is locked"}),h("p",{text:"Use Face ID, your fingerprint or your phone's passcode."}),err,b,h("button",{class:"btn ghost mt",type:"button",on:{click:function(){if(confirm("Sign out of BEV on this phone?"))signOut();}}},["Sign out"])]);
  document.body.appendChild(lockEl);
}
function hideLock(){if(lockEl){lockEl.remove();lockEl=null;}hiddenAt=0;}
function unlockApp(b,err){
  err.textContent="";
  var ids=passkeys.map(function(p){return p.id;});
  var p=localGet(ids);
  b.disabled=true;
  p.then(function(c){if(!key)return unlockFrom(c).then(function(k){key=k;return kvSet("key",k);}).catch(function(){});})
  .then(hideLock)
  .catch(function(e){b.disabled=false;err.textContent=pkErr(e);});
}
document.addEventListener("visibilitychange",function(){if(document.hidden){if(!hiddenAt)hiddenAt=Date.now();wakeOff();}else{if(lockOn()&&key&&hiddenAt&&Date.now()-hiddenAt>=prefs.lockAfter*1000)showLock();if(!lockEl)hiddenAt=0;if(live.on)wakeOn();}});

// ---- push notifications (Android, and iPhone once BEV is on the home screen)
var PUSH=!!("serviceWorker" in navigator&&"PushManager" in window&&"Notification" in window);
var IOS=/iPhone|iPad/.test(navigator.userAgent);
function standalone(){return window.matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;}
var push={sub:null,key:null,busy:false,err:"",msg:""};
function swReg(){return navigator.serviceWorker.register("/phone-sw.js",{scope:"/"}).then(function(){return navigator.serviceWorker.ready;});}
function pushLoad(){if(!PUSH)return Promise.resolve();
  if(!push.key)api("/push/key").then(function(j){push.key=j.key;}).catch(function(){});
  return navigator.serviceWorker.getRegistration("/").then(function(r){return r?r.pushManager.getSubscription():null;}).then(function(sub){push.sub=sub;}).catch(function(){});}
function pushSave(sub){var j=sub.toJSON();return api("/push/subscribe",{method:"POST",body:{endpoint:j.endpoint,keys:j.keys,kinds:prefs.pushKinds}});}
function pushOn(){
  push.busy=true;push.err="";push.msg="";renderSettings();
  // Asked straight from the tap: iPhones only show the question then.
  Notification.requestPermission().then(function(p){
    if(p!=="granted")throw new Error(p==="denied"?"Notifications are blocked for BEV. Allow them in your phone's Settings, then try again.":"Notifications weren't allowed.");
    return Promise.all([swReg(),push.key?push.key:api("/push/key").then(function(j){return push.key=j.key;})]);
  }).then(function(x){return x[0].pushManager.getSubscription().then(function(old){return old||x[0].pushManager.subscribe({userVisibleOnly:true,applicationServerKey:unb64url(x[1])});});})
  .then(function(sub){push.sub=sub;return pushSave(sub);})
  .then(function(){push.msg="Notifications are on. Send a test to check.";})
  .catch(function(e){push.err=e.message||"That didn't work.";})
  .then(function(){push.busy=false;renderSettings();});
}
function pushOff(){var sub=push.sub;push.sub=null;renderSettings();if(!sub)return Promise.resolve();
  return api("/push/subscribe",{method:"DELETE",body:{endpoint:sub.endpoint}}).catch(function(){}).then(function(){return sub.unsubscribe();}).catch(function(){});}

// ---- settings
var sheet=null,sbody=null,devices=[],pk={busy:false,err:"",offer:null,out:null,msg:""};
function sw(on,fn,dis,label){var b=h("button",{class:"switch",type:"button",role:"switch","aria-checked":on?"true":"false","aria-label":label||"",disabled:!!dis});b.addEventListener("click",function(){fn(!on);});return b;}
function tag(t,mute){return h("span",{class:"tag"+(mute?" mute":""),text:t});}
function item(icon,title,sub,right,opts){opts=opts||{};var el=h("div",{class:"item"+(opts.cls?" "+opts.cls:"")},[icon?ic(icon):null,h("div",{class:"txt"},[h("b",{},Array.isArray(title)?title:[title]),sub?h("small",{text:sub}):null]),right||null]);
  if(opts.tap){el.classList.add("tap");el.setAttribute("role","button");el.tabIndex=0;el.addEventListener("click",opts.tap);el.addEventListener("keydown",function(e){if(e.key==="Enter"||e.key===" "){e.preventDefault();opts.tap();}});}return el;}
function stack(title,sub,ctl){return h("div",{class:"item stack"},[h("div",{class:"txt"},[h("b",{text:title}),sub?h("small",{text:sub}):null]),ctl]);}
function seg(opts,val,fn,label){return h("div",{class:"seg",role:"group","aria-label":label||""},opts.map(function(o){return h("button",{type:"button","aria-pressed":String(o[0])===String(val)?"true":"false",on:{click:function(){fn(o[0]);}}},[o[1]]);}));}
function cap(t){return h("div",{class:"cap",text:t});}
function group(kids){return h("div",{class:"group"},kids);}
function set(k){return function(v){prefs[k]=v;savePrefs();renderSettings();};}
function when(t){return new Date(t).toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"});}

function openSettings(){
  askTrust();
  if(!sheet){
    sbody=h("div",{class:"sbody"});
    sheet=h("section",{class:"sheet",role:"dialog","aria-modal":"true","aria-label":"Settings"},[
      h("header",{},[h("button",{class:"iconbtn",type:"button","aria-label":"Back",on:{click:function(){history.back();}}},[ic("back")]),h("h1",{text:"Settings"})]),sbody]);
    document.body.appendChild(sheet);
    sbody.addEventListener("touchmove",function(e){e.stopPropagation();},{passive:true});
  }
  pk.err="";pk.msg="";unl.err="";unl.msg="";
  renderSettings();
  if(!sheet.classList.contains("open")){history.pushState({bevSettings:1},"");sheet.classList.add("open");}
  if(PK)regPrep=prep("/passkeys/options",true);
  Promise.all([loadPasskeys(),pushLoad(),api("/me").then(function(m){devices=m.devices||[];userName=m.user.name||userName;}).catch(function(){})]).then(renderSettings);
}
function closeSettings(){if(sheet)sheet.classList.remove("open");}
window.addEventListener("popstate",function(){if(sheet&&sheet.classList.contains("open"))closeSettings();});

function renderSettings(){
  if(!sbody)return;
  var y=sbody.scrollTop;sbody.textContent="";
  var add=function(n){sbody.appendChild(n);};
  add(h("div",{class:"profile"},[h("div",{class:"avatar",text:(userName||"B").trim().charAt(0).toUpperCase()}),h("div",{},[h("b",{text:userName||"Signed in"}),h("small",{text:statusText?statusText.textContent+(statusText.title?". "+statusText.title:""):""})])]));

  // Passkeys
  add(cap("Passkeys"));
  var pkRows=[];
  if(!PK)pkRows.push(item("key","Not available here","This browser can't use passkeys. Open BEV in Safari or Chrome."));
  else{
    passkeys.forEach(function(p){
      var rm=h("button",{class:"mini icon",type:"button","aria-label":"Remove "+p.name,on:{click:function(){
        if(!confirm("Remove the passkey “"+p.name+"”? You can still sign in with Discord."))return;
        api("/passkeys/"+encodeURIComponent(p.id),{method:"DELETE"}).then(function(j){passkeys=j.passkeys||[];if(!passkeys.length&&prefs.lock){prefs.lock=false;savePrefs();}renderSettings();}).catch(function(e){pk.err=e.message;renderSettings();});}}},[ic("trash","sm")]);
      var also=!p.unlocks?h("button",{class:"mini",type:"button",on:{click:function(){pk.offer=p.id;pk.out=null;pk.err="";renderSettings();}}},["Unlock too"]):null;
      pkRows.push(item("key",[p.name,p.unlocks?tag("Unlocks"):null],"Added "+when(p.created_at)+(p.last_used?" · used "+ago(p.last_used):""),h("div",{class:"btns"},[also,rm].filter(Boolean))));
      if(pk.offer===p.id)pkRows.push(unlockForm(p.id));
    });
    pkRows.push(item("plus",pk.busy?"Waiting for your passkey…":"Add a passkey","Sign in with Face ID or your fingerprint instead of Discord.",null,{tap:function(){
      if(pk.busy)return;pk.busy=true;pk.err="";pk.msg="";renderSettings();
      addPasskey(function(err,r){pk.busy=false;if(err){pk.err=err;}else{pk.msg="Passkey added. Next time, tap “Sign in with a passkey”.";if(r.prf){pk.offer=r.id;pk.out=r.out;}}renderSettings();});}}));
  }
  add(group(pkRows));
  if(pk.err)add(h("div",{class:"err note",role:"alert",text:pk.err}));
  if(pk.msg)add(h("p",{class:"note",text:pk.msg}));
  add(h("p",{class:"note",text:"Your phone keeps the passkey (in iCloud Keychain or Google Password Manager). BEV only stores a public key, which can't sign anyone in by itself. Accounts are still made with Discord."}));

  // Security
  add(cap("Security"));
  var trustSub=pcTrust===null?"Waiting for your PC to say whether it's on…":pcTrust?"On: BEV does what you ask without checking first, here and at the PC. Risky things after reading a web page or your screen still ask.":"Off: BEV asks before sensitive actions (and asks here when you message from your phone).";
  add(cap("Approvals"));
  add(group([item("shield","Trust my requests",trustBusy?"Changing it on your PC…":trustSub,sw(pcTrust===true,setTrust,pcTrust===null||trustBusy,"Trust my requests"))]));
  var sec=[item("shield","Lock BEV with your passkey",passkeys.length?"Ask for Face ID or your fingerprint when you open BEV.":"Add a passkey first.",sw(prefs.lock&&passkeys.length>0,function(v){prefs.lock=v;savePrefs();renderSettings();},!passkeys.length||!PK,"Lock BEV with your passkey"))];
  if(prefs.lock&&passkeys.length)sec.push(stack("Lock after leaving BEV",null,seg([[0,"Right away"],[60,"1 min"],[300,"5 min"],[900,"15 min"]],prefs.lockAfter,set("lockAfter"),"Lock after")));
  sec.push(item("lock","Forget the key on this phone","Next time you'll need your passphrase, or a passkey that unlocks BEV.",null,{tap:function(){
    if(!confirm("Forget the encryption key on this phone?"))return;key=null;kvSet("key",undefined);closeSettings();stopPolling();if(live.on&&live.panel)stopLive();boot();}}));
  add(group(sec));

  // Devices
  add(cap("Signed-in devices"));
  var dv=devices.map(function(d){
    var out=d.current?null:h("button",{class:"mini",type:"button",on:{click:function(){if(!confirm("Sign out “"+d.device+"”?"))return;api("/sessions/"+d.id,{method:"DELETE"}).then(function(){devices=devices.filter(function(x){return x!==d;});renderSettings();}).catch(function(){});}}},["Sign out"]);
    return item(/phone|iphone|ipad|android/i.test(d.device)?"phone":"monitor",[d.device,d.current?tag("This one"):null],"Active "+ago(d.last_used)+" · since "+when(d.created_at),out);});
  if(!dv.length)dv.push(item("monitor","Loading…"));
  if(devices.length>1)dv.push(item("logout","Sign out everywhere else","Every other phone and PC will need to sign in again.",null,{cls:"red",tap:function(){if(!confirm("Sign out every other device?"))return;api("/sessions",{method:"DELETE"}).then(function(){devices=devices.filter(function(d){return d.current;});renderSettings();}).catch(function(){});}}));
  add(group(dv));

  // PC off
  // Unlocking the PC
  add(cap("Unlock your PC"));
  var pcpw=h("input",{class:"field",type:"password",autocomplete:"off",maxlength:"256",placeholder:"Password or PIN","aria-label":"PC password or PIN",enterkeyhint:"done"});
  var pcsave=h("button",{class:"mini go",type:"button"},["Save on my PC"]);
  function pcSend(msg,shown,done){if(!pcOn){unl.err="Your PC isn't connected. Open BEV on the PC and try again.";unl.msg="";renderSettings();return;}
    sendToPc(msg).then(function(){unl.err="";unl.msg=done;feed.set(msg.id,{id:msg.id,role:"user",text:shown,at:Date.now(),source:"phone"});renderSettings();poll();}).catch(function(e){unl.err=e.message;unl.msg="";renderSettings();});}
  pcsave.addEventListener("click",function(){var v=pcpw.value;if(!v){pcpw.focus();return;}
    if(/[\u0000-\u001f\u007f]/.test(v)){unl.err="The password can't contain Enter, Tab or other control keys.";renderSettings();return;}
    pcsave.disabled=true;pcSend({type:"pc_password",id:newId(),value:v},"My PC password is "+DOTS,"Sent to your PC. BEV confirms in the chat.");pcpw.value="";});
  pcpw.addEventListener("keydown",function(e){if(e.key==="Enter")pcsave.click();});
  add(group([
    h("div",{class:"item stack"},[h("div",{class:"txt"},[h("b",{text:"PC password or PIN"}),h("small",{text:"What you type on your PC's lock screen. It goes encrypted to BEV on your PC, which keeps it in Windows Credential Manager. It's never shown in the chat or sent to the AI."})]),pcpw,h("div",{},[pcsave])]),
    item("trash","Forget the saved password",null,null,{tap:function(){if(!confirm("Forget your PC password? BEV won't be able to unlock the PC until you save it again."))return;pcSend({type:"pc_password",id:newId()},"Forget my PC password","Sent. BEV confirms in the chat.");}})
  ]));
  if(unl.err)add(h("div",{class:"err note",role:"alert",text:unl.err}));
  if(unl.msg)add(h("p",{class:"note",text:unl.msg}));
  add(h("p",{class:"note",text:"Then tap Unlock PC or say \u201cunlock my PC\u201d. It also needs \u201cUnlock from my phone\u201d turned on in BEV on the PC (Settings \u2192 Account), which asks for admin once."}));

  add(cap("When your PC is off"));
  add(group([
    stack("Messages go to",cloudOn?null:"Answering from the cloud needs BEV Cloud: turn on \u201cAnswer from the cloud when the PC is off\u201d in BEV on your PC (Settings \u2192 Account).",seg([["cloud","Cloud BEV"],["wait","Wait for the PC"]],prefs.cloudMode,function(v){prefs.cloudMode=v;savePrefs();checkStatus();renderSettings();},"When your PC is off, messages go to")),
    item(null,"Show the cloud notice again",null,null,{tap:function(){prefs.cloudSeen=false;savePrefs();showCloudNote();renderSettings();}})
  ]));
  add(h("p",{class:"note",text:"Cloud BEV can check GitHub, search the web, check your bot and the weather, and set reminders (they arrive on Telegram). Anything that needs the PC waits for it, for up to a day. Messages to cloud BEV aren't end-to-end encrypted: your BEV Cloud reads them to answer."}));

  // Chat
  add(cap("Chat"));
  add(group([
    stack("Text size",null,seg([["s","Small"],["m","Normal"],["l","Large"]],prefs.text,set("text"),"Text size")),
    item(null,"Show what BEV is doing","Each step BEV takes on your PC, like opening an app.",sw(prefs.steps,set("steps"),false,"Show what BEV is doing")),
    item(null,"Show times",null,sw(prefs.times,set("times"),false,"Show times")),
    item(null,"Return key sends","Off: Return starts a new line and you tap the arrow to send.",sw(prefs.enterSend,set("enterSend"),false,"Return key sends")),
    item("trash","Clear the chat on this phone","Hides what's here now. BEV on your PC keeps its history.",null,{tap:function(){if(!confirm("Clear the chat on this phone?"))return;prefs.clearedAt=Date.now();try{localStorage.removeItem("bev_cloud");}catch(e){}savePrefs();renderSettings();}})
  ]));

  // Quick buttons
  add(cap("Quick buttons"));
  var qb=DEFAULT_QUICK.map(function(q){var on=prefs.hidden.indexOf(q[1])<0;return item(q[0],q[1],"“"+q[2]+"”",sw(on,function(v){prefs.hidden=prefs.hidden.filter(function(x){return x!==q[1];});if(!v)prefs.hidden.push(q[1]);savePrefs();renderSettings();},false,q[1]));});
  prefs.custom.forEach(function(c){qb.push(item("bolt",c.label,"“"+c.text+"”",h("button",{class:"mini icon",type:"button","aria-label":"Remove "+c.label,on:{click:function(){prefs.custom=prefs.custom.filter(function(x){return x!==c;});savePrefs();renderSettings();}}},[ic("trash","sm")])));});
  if(prefs.custom.length<8){
    var lab=h("input",{class:"field",maxlength:"24",placeholder:"Button name, e.g. Open Spotify","aria-label":"Button name"});
    var txt=h("input",{class:"field",maxlength:"300",placeholder:"What to ask BEV","aria-label":"What to ask BEV",enterkeyhint:"done"});
    var addb=h("button",{class:"mini go",type:"button"},[ic("plus","sm"),"Add button"]);
    addb.addEventListener("click",function(){var l=lab.value.trim(),t=txt.value.trim();if(!l||!t){(l?txt:lab).focus();return;}prefs.custom.push({id:newId(),label:l.slice(0,24),text:t.slice(0,300)});savePrefs();renderSettings();});
    qb.push(h("div",{class:"item stack"},[h("div",{class:"txt"},[h("b",{text:"Add your own"}),h("small",{text:"A one-tap button for anything you ask BEV often."})]),lab,txt,h("div",{},[addb])]));
  }
  add(group(qb));

  // Live screen
  add(cap("Live screen"));
  var lv=[stack("Start on",null,seg([["primary","Main screen"],["last","Last one watched"]],prefs.display,function(v){prefs.display=v;if(!live.on)live.display=startDisplay();savePrefs();renderSettings();},"Start the live screen on")),
    item(null,"Live video","Smooth video when it can connect. Off sends a picture every second instead, which uses less data.",sw(prefs.video,function(v){prefs.video=v;savePrefs();if(live.on){if(v)rtcStart();else{rtcStop(true);pollFrame();}}renderSettings();},false,"Live video"))];
  if(navigator.wakeLock)lv.push(item(null,"Keep the phone awake","Stops the screen dimming while you watch.",sw(prefs.awake,function(v){prefs.awake=v;savePrefs();if(live.on){if(v)wakeOn();else wakeOff();}renderSettings();},false,"Keep the phone awake")));
  add(group(lv));

  // Notifications
  add(cap("Notifications"));
  var nt=[];
  if(!PUSH&&IOS&&!standalone())nt.push(item("home","Add BEV to your home screen first","iPhones only send notifications to apps on the home screen. In Safari tap Share, then \u201cAdd to Home Screen\u201d, open BEV from there and come back here."));
  else if(!PUSH)nt.push(item("info","Not available in this browser","Open BEV in Chrome, or on iPhone add it to your home screen."));
  else{
    var on=!!push.sub;
    nt.push(item("bolt",push.busy?"Turning on\u2026":"Notifications on this phone","Even when BEV is closed. They don't buzz while you're looking at BEV.",sw(on,function(v){if(v)pushOn();else pushOff();},push.busy,"Notifications on this phone")));
    if(on){
      [["approval","When BEV needs your OK"],["reply","When BEV replies"],["alert","Alerts from your PC","Watches, timers, reminders and things BEV notices."]].forEach(function(k){
        var has=prefs.pushKinds.indexOf(k[0])>=0;
        nt.push(item(null,k[1],k[2]||null,sw(has,function(v){prefs.pushKinds=prefs.pushKinds.filter(function(x){return x!==k[0];});if(v)prefs.pushKinds.push(k[0]);savePrefs();if(push.sub)pushSave(push.sub).catch(function(e){push.err=e.message;renderSettings();});renderSettings();},false,k[1])));});
      nt.push(item("send","Send a test notification",null,null,{tap:function(){push.err="";push.msg="Sent. Lock your phone or switch apps to see it.";renderSettings();
        api("/push/test",{method:"POST",body:{endpoint:push.sub.endpoint}}).catch(function(e){push.err=e.message;push.msg="";renderSettings();});}}));
    }
  }
  add(group(nt));
  if(push.err)add(h("div",{class:"err note",role:"alert",text:push.err}));
  if(push.msg)add(h("p",{class:"note",text:push.msg}));
  add(h("p",{class:"note",text:"What a notification says is encrypted by your PC for this phone, so the BEV service can't read it."}));

  // In-app sounds
  add(cap("While BEV is open"));
  var al=[item(null,"Sound when BEV needs your OK",null,sw(prefs.sound,function(v){prefs.sound=v;savePrefs();wakeAudio();if(v)setTimeout(function(){alertMe("approval");},60);renderSettings();},false,"Sound when BEV needs your OK")),
    item(null,"Sound when BEV replies",null,sw(prefs.replySound,function(v){prefs.replySound=v;savePrefs();wakeAudio();if(v)setTimeout(function(){alertMe("reply");},60);renderSettings();},false,"Sound when BEV replies"))];
  if(navigator.vibrate)al.push(item(null,"Vibrate",null,sw(prefs.vibrate,set("vibrate"),false,"Vibrate")));
  add(group(al));

  // Appearance
  add(cap("Appearance"));
  add(group([
    stack("Theme",null,seg([["dark","Dark"],["black","Black"],["light","Light"]],prefs.theme,set("theme"),"Theme")),
    stack("Accent colour",null,h("div",{class:"swatches",role:"group","aria-label":"Accent colour"},Object.keys(ACCENTS).map(function(k){var s=h("button",{class:"sw",type:"button","aria-label":k,"aria-pressed":prefs.accent===k?"true":"false",on:{click:function(){prefs.accent=k;savePrefs();renderSettings();}}},[h("i")]);s.firstChild.style.background=ACCENTS[k][0];return s;}))),
    item(null,"Animations",null,sw(prefs.motion,set("motion"),false,"Animations"))
  ]));

  // About
  add(cap("About"));
  var ab=[];
  var standalone=window.matchMedia("(display-mode: standalone)").matches||navigator.standalone;
  if(!standalone)ab.push(item("home","Add BEV to your home screen",/iPhone|iPad/.test(navigator.userAgent)?"In Safari, tap Share, then “Add to Home Screen”. It opens full screen like an app.":"In Chrome, open the ⋮ menu, then “Add to Home screen”."));
  ab.push(item("shield","End-to-end encrypted","Messages, pictures and the live screen are locked on your phone and PC. The BEV service only passes them along."));
  ab.push(item("logout","Sign out of this phone",null,null,{cls:"red",tap:function(){if(confirm("Sign out of BEV on this phone?")){closeSettings();signOut();}}}));
  add(group(ab));
  sbody.scrollTop=y;
}
function unlockForm(id){
  var input=h("input",{class:"field",type:"password",autocomplete:"current-password",placeholder:"Passphrase or recovery key","aria-label":"Passphrase or recovery key"});
  var go=h("button",{class:"mini go",type:"button"},["Turn on"]);
  var no=h("button",{class:"mini",type:"button",on:{click:function(){pk.offer=null;pk.out=null;renderSettings();}}},["Not now"]);
  go.addEventListener("click",function(){if(!input.value){input.focus();return;}go.disabled=true;go.textContent="Working…";pk.err="";
    enableUnlock(id,input.value,pk.out).then(function(){input.value="";pk.offer=null;pk.out=null;pk.msg="Done. This passkey now signs you in and unlocks BEV.";renderSettings();})
    .catch(function(e){go.disabled=false;go.textContent="Turn on";pk.err=pkErr(e);renderSettings();});});
  return h("div",{class:"item stack"},[h("div",{class:"txt"},[h("b",{text:"Let this passkey unlock BEV too?"}),h("small",{text:"Enter your passphrase once. It's used here to seal the key to this passkey, and isn't saved or sent."})]),input,h("div",{class:"btns"},[no,go])]);
}

// ---- pinch-to-zoom for one picture (the live screen or a screenshot)
function zoomable(box,img){
  var z={s:1,x:0,y:0},start=null,lastTap=0;
  function apply(){img.style.transform="translate("+z.x+"px,"+z.y+"px) scale("+z.s+")";}
  function clamp(){var bw=box.clientWidth,bh=box.clientHeight,iw=img.offsetWidth*z.s,ih=img.offsetHeight*z.s,ox=img.offsetLeft,oy=img.offsetTop;
    if(z.s<=1){z.s=1;z.x=0;z.y=0;return;}
    var minX=bw-iw-ox,maxX=-ox,minY=bh-ih-oy,maxY=-oy;
    if(iw<=bw)z.x=(bw-iw)/2-ox;else z.x=Math.min(maxX,Math.max(minX,z.x));
    if(ih<=bh)z.y=(bh-ih)/2-oy;else z.y=Math.min(maxY,Math.max(minY,z.y));}
  function pt(t){var r=box.getBoundingClientRect();return {x:t.clientX-r.left-img.offsetLeft,y:t.clientY-r.top-img.offsetTop};}
  box.addEventListener("touchstart",function(e){var t=e.touches;
    if(t.length===2){var a=pt(t[0]),b=pt(t[1]);start={d:Math.hypot(a.x-b.x,a.y-b.y),mx:(a.x+b.x)/2,my:(a.y+b.y)/2,s:z.s,x:z.x,y:z.y};}
    else if(t.length===1){var p=pt(t[0]),n=Date.now();
      if(n-lastTap<300){/* double tap: zoom in to 2.5x there, or back out */var ns=z.s>1?1:2.5;z.x=p.x-(p.x-z.x)*ns/z.s;z.y=p.y-(p.y-z.y)*ns/z.s;z.s=ns;clamp();apply();lastTap=0;start=null;return;}
      lastTap=n;start={px:p.x,py:p.y,x:z.x,y:z.y};}},{passive:true});
  box.addEventListener("touchmove",function(e){if(!start)return;e.preventDefault();var t=e.touches;
    if(t.length===2&&start.d){var a=pt(t[0]),b=pt(t[1]),d=Math.hypot(a.x-b.x,a.y-b.y),mx=(a.x+b.x)/2,my=(a.y+b.y)/2;
      var ns=Math.min(6,Math.max(1,start.s*d/start.d));
      // keep the point between the fingers under the fingers
      z.x=mx-(start.mx-start.x)*ns/start.s;z.y=my-(start.my-start.y)*ns/start.s;z.s=ns;clamp();apply();}
    else if(t.length===1&&start.px!==undefined&&z.s>1){var p=pt(t[0]);z.x=start.x+(p.x-start.px);z.y=start.y+(p.y-start.py);clamp();apply();}},{passive:false});
  box.addEventListener("touchend",function(e){if(e.touches.length===0)start=null;else if(e.touches.length===1){var p=pt(e.touches[0]);start={px:p.x,py:p.y,x:z.x,y:z.y};}});
  return {reset:function(){z={s:1,x:0,y:0};apply();},zoomed:function(){return z.s>1;},target:function(el){img.style.transform="";img=el;z={s:1,x:0,y:0};apply();}};
}

// ---- attachments: pictures are shrunk on the phone; other files go as they are
var pend=[], attsEl=null, attachBtn=null, fileInput=null;
var MAX_FILES=4, BUDGET=1000*1024, FILE_MAX=900*1024;
function readB64(file){return new Promise(function(res,rej){var r=new FileReader();r.onload=function(){res(String(r.result).split(",")[1]||"");};r.onerror=function(){rej(r.error);};r.readAsDataURL(file);});}
function shrinkPic(file,edge,q){return new Promise(function(res,rej){var url=URL.createObjectURL(file),img=new Image();img.onload=function(){var s=Math.min(1,edge/Math.max(img.width,img.height)),c=document.createElement("canvas");c.width=Math.max(1,Math.round(img.width*s));c.height=Math.max(1,Math.round(img.height*s));var g=c.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,c.width,c.height);g.drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);res(c.toDataURL("image/jpeg",q).split(",")[1]);};img.onerror=function(){URL.revokeObjectURL(url);rej(new Error("That picture couldn't be opened."));};img.src=url;});}
function pendBytes(){return pend.reduce(function(n,p){return n+p.data.length*0.75;},0);}
function addFiles(list){
  var files=Array.prototype.slice.call(list||[]);
  files.reduce(function(p,f){return p.then(function(){
    if(pend.length>=MAX_FILES){toast("You can send up to "+MAX_FILES+" at once.");return;}
    var isPic=/^image\//.test(f.type);
    var make=isPic?shrinkPic(f,1600,0.8).then(function(d){return d.length*0.75>350*1024?shrinkPic(f,1280,0.65):d;}):(f.size>FILE_MAX?Promise.reject(new Error(f.name+" is too big to send from your phone (up to 900 KB).")):readB64(f));
    return make.then(function(data){
      if(pendBytes()+data.length*0.75>BUDGET)throw new Error("That's too much for one message. Send it on its own.");
      pend.push({id:newId(),name:f.name||(isPic?"Photo.jpg":"File"),mime:isPic?"image/jpeg":(f.type||"application/octet-stream"),data:data,thumb:isPic?"data:image/jpeg;base64,"+data:null});
    });
  }).catch(function(e){toast(e.message||String(e));});},Promise.resolve()).then(renderAtts);
}
function renderAtts(){
  if(!attsEl)return;attsEl.textContent="";attsEl.hidden=!pend.length;
  pend.forEach(function(p){attsEl.appendChild(h("div",{class:"att",title:p.name},[p.thumb?h("img",{src:p.thumb,alt:""}):h("div",{class:"fi","aria-hidden":"true",text:"📄"}),h("span",{text:p.name}),h("button",{type:"button","aria-label":"Remove "+p.name,on:{click:function(){pend=pend.filter(function(x){return x!==p;});renderAtts();}}},["✕"])]));});
  attachBtn.disabled=pend.length>=MAX_FILES;
  sendBtn.disabled=!input.value.trim()&&!pend.length;
}

function toast(msg){var id=newId();feed.set(id,{id:id,role:"tool",label:"Couldn't attach",text:msg,ok:false,at:Date.now(),local:true});stickToBottom=true;render();}

// ---- live screen
var live={on:false,seq:0,display:"primary",displays:[],which:null,lastAt:0,frameTimer:null,beatTimer:null,panel:null,img:null,video:null,msg:null,state:null,zoom:null,chip:null};

// ---- live video (WebRTC): the real stream, up to 60 fps. The picture-every-second
// feed keeps going underneath until the video is playing, and takes over if it drops.
var rtc={pc:null,sid:"",cursor:-1,timer:null,playing:false,pending:[],gotOffer:false,hello:null,watch:null,note:"",label:"Your screen"};
function showState(){if(!live.state)return;live.state.textContent=rtc.playing?displayName(live.display):(rtc.label||displayName(live.display))+(rtc.note?" · "+rtc.note:"");}
function rtcAad(side){return te.encode("bev-phone:rtc_"+side+":"+userId);}
function rtcSend(obj){var iv=rand(12);return crypto.subtle.encrypt({name:"AES-GCM",iv:iv,additionalData:rtcAad("pc")},key,te.encode(JSON.stringify(obj))).then(function(ct){return api("/phone/rtc",{method:"POST",body:{to:"pc",iv:b64(iv),ct:b64(new Uint8Array(ct))}});});}
function rtcOpen(m){return crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(m.iv),additionalData:rtcAad("phone")},key,unb64(m.ct)).then(function(pt){return JSON.parse(td.decode(pt));});}
function rtcStart(){
  if(!window.RTCPeerConnection||!key)return;
  rtcStop(false);
  rtc.sid=b64url(rand(9));rtc.cursor=-1;rtc.playing=false;rtc.pending=[];rtc.gotOffer=false;rtc.note="connecting video…";showState();
  var sid=rtc.sid;
  function hello(){if(!live.on||rtc.sid!==sid||rtc.gotOffer)return;rtcSend({type:"hello",sid:sid,display:live.display}).catch(function(){});rtc.hello=setTimeout(hello,6000);}
  api("/phone/rtc?for=phone&after=999999999999").then(function(r){rtc.cursor=r.latest||0;}).catch(function(){rtc.cursor=0;}).then(function(){
    hello();rtcPoll();});
  // No video 25s after asking: say why (usually a mobile network that needs a relay).
  clearTimeout(rtc.watch);rtc.watch=setTimeout(function(){if(live.on&&rtc.sid===sid&&!rtc.playing){
    rtc.note=rtc.gotOffer?(rtc.relay?"video couldn't connect, showing pictures":"video needs a relay on this network, showing pictures"):"your PC didn't answer for video (is BEV updated?), showing pictures";showState();}},25000);
}
function rtcPoll(){
  clearTimeout(rtc.timer);
  if(!live.on||!rtc.sid)return;
  api("/phone/rtc?for=phone&after="+Math.max(0,rtc.cursor)).then(function(r){
    var chain=Promise.resolve();
    (r.messages||[]).forEach(function(m){rtc.cursor=Math.max(rtc.cursor,m.id);chain=chain.then(function(){return rtcOpen(m).then(rtcOn,function(){});});});
    return chain;
  }).catch(function(){}).then(function(){rtc.timer=setTimeout(rtcPoll,rtc.playing?2000:350);});
}
function rtcOn(s){
  if(!s||s.sid!==rtc.sid)return;
  if(s.type==="offer"){
    if(rtc.gotOffer)return;rtc.gotOffer=true;rtc.relay=!!s.relay;clearTimeout(rtc.hello);
    return api("/phone/ice").catch(function(){return {iceServers:[{urls:"stun:stun.cloudflare.com:3478"}]};}).then(function(ice){
      var pc=new RTCPeerConnection({iceServers:ice.iceServers});rtc.pc=pc;
      pc.onicecandidate=function(e){if(e.candidate)rtcSend({type:"ice",sid:rtc.sid,c:e.candidate.toJSON()}).catch(function(){});};
      pc.ontrack=function(e){var v=live.video;v.srcObject=e.streams[0]||new MediaStream([e.track]);v.play().catch(function(){});};
      pc.onconnectionstatechange=function(){if(pc!==rtc.pc)return;var st=pc.connectionState;
        if(st==="connected"){if(live.video.readyState>=2)rtcPlaying();}
        else if(st==="failed"){rtc.note=rtc.relay?"video connection failed, showing pictures":"video needs a relay on this network, showing pictures";rtcFallback();showState();}
        else if(st==="disconnected"){setTimeout(function(){if(rtc.pc===pc&&pc.connectionState!=="connected"){rtc.note="video dropped, showing pictures";rtcFallback();showState();}},5000);}};
      return pc.setRemoteDescription({type:"offer",sdp:s.sdp}).then(function(){var p=rtc.pending.splice(0);return Promise.all(p.map(function(c){return pc.addIceCandidate(c).catch(function(){});}));})
        .then(function(){return pc.createAnswer();}).then(function(a){return pc.setLocalDescription(a).then(function(){return rtcSend({type:"answer",sid:rtc.sid,sdp:a.sdp});});});
    });
  }
  if(s.type==="ice"){if(rtc.pc&&rtc.pc.remoteDescription)return rtc.pc.addIceCandidate(s.c).catch(function(){});rtc.pending.push(s.c);}
}
function rtcPlaying(){
  if(!live.on)return;
  rtc.playing=true;clearTimeout(live.frameTimer);
  live.img.hidden=true;live.video.hidden=false;live.zoom.target(live.video);
  live.msg.textContent="";rtc.note="";showState();
}
function rtcFallback(){
  if(!rtc.playing)return;
  rtc.playing=false;live.video.hidden=true;live.img.hidden=false;live.zoom.target(live.img);
  showState();if(live.on)pollFrame();
}
function rtcStop(tell){
  clearTimeout(rtc.timer);clearTimeout(rtc.hello);clearTimeout(rtc.watch);rtc.note="";
  if(tell&&rtc.sid)rtcSend({type:"bye",sid:rtc.sid}).catch(function(){});
  if(rtc.pc){rtc.pc.onconnectionstatechange=null;rtc.pc.close();rtc.pc=null;}
  rtc.sid="";rtc.playing=false;
  if(live.video){live.video.srcObject=null;live.video.hidden=true;}
  if(live.img)live.img.hidden=false;
  if(live.zoom)live.zoom.target(live.img);
}
// The PC's monitors (sent by the PC when the live screen starts): switch between them by name.
function startDisplay(){return prefs.display==="last"&&prefs.lastDisplay?prefs.lastDisplay:"primary";}
function primaryId(){var p=live.displays.filter(function(d){return d.primary;})[0]||live.displays[0];return p?p.id:"primary";}
function displayName(id){var want=id==="primary"?primaryId():id;var d=live.displays.filter(function(x){return x.id===want;})[0];return d?d.name:(id==="primary"?"Main screen":"Your screen");}
function nextDisplay(){if(live.displays.length<2)return;var cur=live.display==="primary"?primaryId():live.display;var i=live.displays.map(function(d){return d.id;}).indexOf(cur);live.display=live.displays[(i+1)%live.displays.length].id;
  prefs.lastDisplay=live.display;try{localStorage.setItem("bev_prefs",JSON.stringify(prefs));}catch(e){}
  updateWhich();live.zoom.reset();rtc.label=displayName(live.display);showState();liveBeat();if(live.on&&prefs.video)rtcStart();}
function updateWhich(){if(!live.which)return;live.which.hidden=live.displays.length<2;live.which.textContent="";live.which.appendChild(document.createTextNode(displayName(live.display)));live.which.setAttribute("aria-label","Watching "+displayName(live.display)+". Tap to switch monitor.");}
function gotDisplays(list){
  if(!Array.isArray(list))return;
  live.displays=list.filter(function(d){return d&&/^display:\d{1,2}$/.test(d.id)&&typeof d.name==="string";}).slice(0,12).map(function(d){return {id:d.id,name:d.name.slice(0,60),primary:!!d.primary};});
  // A monitor that's gone: back to the main one.
  if(live.display!=="primary"&&!live.displays.some(function(d){return d.id===live.display;})){live.display="primary";if(live.on){liveBeat();if(prefs.video)rtcStart();}}
  updateWhich();if(!rtc.playing&&!live.lastAt)rtc.label=displayName(live.display);showState();}
function liveBeat(){if(!live.on||document.hidden)return;api("/phone/live",{method:"POST",body:{on:true,display:live.display}}).catch(function(){});}
function liveChip(on){live.chip.textContent="";live.chip.classList.toggle("on",on);live.chip.appendChild(ic("monitor"));live.chip.appendChild(document.createTextNode(on?"Stop live screen":"Live screen"));}
function startLive(){live.on=true;live.seq=0;live.lastAt=0;live.waitSince=0;live.panel.hidden=false;liveChip(true);live.msg.textContent="Connecting to your PC…";live.img.removeAttribute("src");live.zoom.reset();
  liveBeat();clearInterval(live.beatTimer);live.beatTimer=setInterval(liveBeat,15000);pollFrame();if(prefs.video)rtcStart();else rtc.label="Pictures";wakeOn();keepChatAtBottom();}
function stopLive(){rtcStop(true);live.on=false;clearInterval(live.beatTimer);clearTimeout(live.frameTimer);live.panel.hidden=true;liveChip(false);wakeOff();
  api("/phone/live",{method:"POST",body:{on:false}}).catch(function(){});keepChatAtBottom();}
// The chat gets shorter or taller when the live panel opens or closes: stay at the newest message.
function keepChatAtBottom(){if(stickToBottom&&mainEl)requestAnimationFrame(function(){mainEl.scrollTop=mainEl.scrollHeight;});}
function openFrame(f){return crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(f.iv),additionalData:aad("frame")},key,unb64(f.ct)).then(function(pt){return JSON.parse(td.decode(pt));});}
function pollFrame(){
  clearTimeout(live.frameTimer);
  if(!live.on||document.hidden||!key||rtc.playing)return;
  var got=false;
  api("/phone/frame?after="+live.seq).then(function(f){
    if(f.ct){got=true;live.seq=f.seq;return openFrame(f).then(function(p){if(p&&p.type==="frame"&&p.data){live.img.src="data:image/jpeg;base64,"+p.data;live.lastAt=Date.now();live.msg.textContent="";rtc.label=String(p.label||"Your screen");showState();}},function(){});}
    if(!live.lastAt){var on=f.pc_last_seen&&f.now-f.pc_last_seen<45000;live.waitSince=live.waitSince||Date.now();
      live.msg.textContent=!on?"Your PC isn't connected. Is BEV open with Phone control on?":Date.now()-live.waitSince>20000?"Still no picture. Check the chat below for a message from your PC, or stop and start the live screen.":"Waiting for the first picture…";}
  }).catch(function(){}).then(function(){
    if(live.lastAt&&Date.now()-live.lastAt>8000)live.state.textContent="Paused (no new picture)";
    live.frameTimer=setTimeout(pollFrame,got?250:700);});
}
function liveNode(){
  live.img=h("img",{alt:"Your PC's screen, live",draggable:"false"});
  live.video=h("video",{muted:"",playsinline:"",autoplay:"",hidden:true,"aria-label":"Your PC's screen, live video"});
  live.video.muted=true;
  live.video.addEventListener("playing",rtcPlaying);
  var box=h("div",{class:"zoom"},[live.img,live.video]);
  live.zoom=zoomable(box,live.img);
  live.msg=h("div",{class:"livemsg",role:"status"});
  live.state=h("span",{text:"Live"});
  var which=live.which=h("button",{class:"pill btn2",type:"button",hidden:true,on:{click:nextDisplay}},[displayName(live.display)]);
  var close=h("button",{class:"pill btn2",type:"button","aria-label":"Stop live screen",on:{click:stopLive}},["✕"]);
  live.panel=h("section",{class:"live",hidden:true,"aria-label":"Live screen"},[box,live.msg,h("div",{class:"livebar"},[h("span",{class:"pill"},[h("span",{class:"dot on"}),live.state]),h("span",{class:"grow"}),which,close])]);
  return live.panel;
}
document.addEventListener("visibilitychange",function(){if(!live.on)return;if(document.hidden)clearTimeout(live.frameTimer);else{liveBeat();pollFrame();if(!rtc.playing&&prefs.video)rtcStart();}});

// ---- screens
function logo(big){return h("div",{class:"mark"+(big?" big spin":""),"aria-hidden":"true"},[h("i")]);}
function gateSignIn(msg){
  var err=h("div",{class:"err",role:"alert",text:msg||""});
  var kids=[logo(true),h("h1",{text:"BEV on your phone"}),h("p",{text:"Ask BEV to do things on your PC, watch what it's doing and approve actions while you're away."}),err];
  if(PK){
    signPrep=prep("/auth/passkey/options",false);
    var pkb=h("button",{class:"btn go",type:"button"},[ic("key"),"Sign in with a passkey"]);
    pkb.addEventListener("click",function(){signInPasskey(pkb,err);});
    kids.push(pkb,h("div",{class:"or",text:"OR"}),h("button",{class:"btn discord",type:"button",on:{click:startSignIn}},["Sign in with Discord"]),
      h("p",{class:"hint",text:"First time? Sign in with Discord, then add a passkey in Settings so next time it's just Face ID."}));
  }else kids.push(h("button",{class:"btn discord",type:"button",on:{click:startSignIn}},["Sign in with Discord"]));
  kids.push(h("p",{class:"hint",text:"Messages between your phone and PC are end-to-end encrypted. The BEV service only passes them along."}));
  show([h("div",{class:"gate"},kids)]);
}
function startSignIn(){var verifier=b64url(rand(32)),state=b64url(rand(18));sessionStorage.setItem("bev_pkce",JSON.stringify({verifier:verifier,state:state}));crypto.subtle.digest("SHA-256",te.encode(verifier)).then(function(d){location.href="/auth/discord?"+new URLSearchParams({redirect:location.origin+"/phone",state:state,challenge:b64url(new Uint8Array(d))});});}
function finishSignIn(q){
  var saved={};try{saved=JSON.parse(sessionStorage.getItem("bev_pkce")||"{}");}catch(e){}
  sessionStorage.removeItem("bev_pkce");history.replaceState(null,"","/phone");
  if(q.get("error"))return gateSignIn(q.get("error")==="cancelled"?"Sign-in was cancelled.":"Discord sign-in didn't work. Try again.");
  if(!saved.state||q.get("state")!==saved.state)return gateSignIn("That sign-in didn't match. Try again.");
  return fetch("/auth/token",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({code:q.get("code"),verifier:saved.verifier,device:deviceName()})}).then(function(r){return r.json().then(function(j){if(!r.ok||!j.token)throw new Error(j.error||"Sign-in failed");token=j.token;localStorage.setItem("bev_token",token);return boot();});}).catch(function(e){gateSignIn(e.message);});
}
function gateUnlock(vault){
  var input=h("input",{type:"password",autocomplete:"current-password",placeholder:"Passphrase or recovery key","aria-label":"Passphrase or recovery key"});
  var err=h("div",{class:"err",role:"alert"});
  var btn=h("button",{class:"btn go",type:"button"},["Unlock"]);
  var pkSlot=h("div",{});
  function go(){if(!input.value)return;btn.disabled=true;btn.textContent="Unlocking…";err.textContent="";
    Promise.resolve().then(function(){return unlockVault(vault,input.value);}).then(phoneKey).then(function(k){key=k;return kvSet("key",k);}).then(function(){input.value="";startMain();})
    .catch(function(){btn.disabled=false;btn.textContent="Unlock";err.textContent="That passphrase or recovery key didn't work.";});}
  btn.addEventListener("click",go);input.addEventListener("keydown",function(e){if(e.key==="Enter")go();});
  show([h("div",{class:"gate"},[logo(true),h("h1",{text:"Unlock BEV"}),h("p",{text:"Enter the passphrase you chose in the BEV app. It unlocks the encryption key here and isn't saved or sent anywhere."}),pkSlot,input,err,btn,
    h("button",{class:"btn ghost mt",type:"button",on:{click:signOut}},["Sign out"])])]);
  // A passkey that can unlock BEV skips the passphrase.
  if(PK)loadPasskeys().then(function(list){
    if(!list.some(function(p){return p.unlocks;}))return;
    var b=h("button",{class:"btn go",type:"button"},[ic("key"),"Unlock with Face ID"]);
    b.addEventListener("click",function(){err.textContent="";var p=localGet(list.filter(function(x){return x.unlocks;}).map(function(x){return x.id;}));b.disabled=true;
      p.then(unlockFrom).then(function(k){key=k;hiddenAt=0;return kvSet("key",k);}).then(startMain)
      .catch(function(e){b.disabled=false;err.textContent=pkErr(e);});});
    btn.className="btn";
    pkSlot.appendChild(b);pkSlot.appendChild(h("div",{class:"or",text:"OR"}));
  });
}

// ---- main
var feed=new Map(), approvals=new Map(), shots=[], cursor=0, pollTimer=null, statusTimer=null, pcSeen=null, now0=Date.now();
var mainEl, statusDot, statusText, input, sendBtn, stickToBottom=true;

var toolsEl=null,screenBtn=null,nudgeEl=null,headMark=null;
function startMain(){
  statusDot=h("span",{class:"dot"});statusText=h("span",{text:"Checking your PC…"});
  mainEl=h("main",{"aria-live":"polite"});
  mainEl.addEventListener("scroll",function(){stickToBottom=mainEl.scrollHeight-mainEl.scrollTop-mainEl.clientHeight<80;});
  input=h("textarea",{rows:"1",placeholder:"Ask BEV…","aria-label":"Message BEV",enterkeyhint:"send"});
  input.addEventListener("input",function(){input.style.height="auto";input.style.height=Math.min(120,input.scrollHeight)+"px";sendBtn.disabled=!input.value.trim()&&!pend.length;});
  fileInput=h("input",{type:"file",multiple:true,hidden:true,"aria-hidden":"true"});
  fileInput.addEventListener("change",function(){addFiles(fileInput.files);fileInput.value="";});
  attachBtn=h("button",{class:"attach",type:"button","aria-label":"Attach pictures or files",on:{click:function(){fileInput.click();}}},[ic("plus")]);
  attsEl=h("div",{class:"atts",hidden:true});
  input.addEventListener("keydown",function(e){if(e.key==="Enter"&&!e.shiftKey&&(prefs.enterSend||window.matchMedia("(pointer:fine)").matches)){e.preventDefault();send();}});
  sendBtn=h("button",{class:"send",type:"button",disabled:true,"aria-label":"Send",on:{click:send}},[ic("send")]);
  screenBtn=h("button",{class:"chip",type:"button",on:{click:askScreen}},[ic("camera"),"Screenshot"]);
  live.display=startDisplay();
  live.chip=h("button",{class:"chip",type:"button",on:{click:function(){if(live.on)stopLive();else startLive();}}});liveChip(false);
  toolsEl=h("div",{class:"tools"});renderTools();
  nudgeEl=h("div",{class:"nudge",hidden:true});
  cloudNote=h("div",{class:"nudge",hidden:true});
  cloudLoad();
  headMark=logo();
  show([
    h("header",{},[headMark,h("div",{class:"who"},[h("b",{text:"BEV"}),h("div",{class:"pc"},[statusDot,statusText])]),h("button",{class:"iconbtn",type:"button","aria-label":"Settings",on:{click:openSettings}},[ic("gear")])]),
    nudgeEl,
    cloudNote,
    liveNode(),
    mainEl,
    h("footer",{},[toolsEl,attsEl,h("div",{class:"compose"},[attachBtn,input,sendBtn,fileInput])])
  ]);
  render();
  poll(true);
  checkStatus();
  if(PUSH)pushLoad().then(function(){if(push.sub)pushSave(push.sub).catch(function(){});});
  statusTimer=setInterval(checkStatus,10000);
  if(PK)loadPasskeys().then(function(list){
    if(list.length||prefs.noNudge||!nudgeEl)return;
    nudgeEl.textContent="";
    nudgeEl.appendChild(ic("key"));nudgeEl.appendChild(h("span",{text:"Sign in with Face ID next time: add a passkey."}));
    nudgeEl.appendChild(h("button",{class:"mini go",type:"button",on:{click:function(){nudgeEl.hidden=true;openSettings();}}},["Set up"]));
    nudgeEl.appendChild(h("button",{class:"mini icon",type:"button","aria-label":"Dismiss",on:{click:function(){nudgeEl.hidden=true;prefs.noNudge=true;savePrefs();}}},[ic("x","sm")]));
    nudgeEl.hidden=false;
  });
}
function renderTools(){
  if(!toolsEl)return;toolsEl.textContent="";
  toolsEl.appendChild(live.chip);toolsEl.appendChild(screenBtn);
  DEFAULT_QUICK.filter(function(q){return prefs.hidden.indexOf(q[1])<0;}).map(function(q){return {icon:q[0],label:q[1],text:q[2]};})
    .concat(prefs.custom.map(function(c){return {icon:"bolt",label:c.label,text:c.text};}))
    .forEach(function(q){toolsEl.appendChild(h("button",{class:"chip",type:"button",on:{click:function(){input.value=q.text;send();}}},[ic(q.icon),q.label]));});
}
function stopPolling(){clearTimeout(pollTimer);clearInterval(statusTimer);pollTimer=null;}

function ago(t){var s=Math.round((Date.now()-t)/1000);if(s<60)return "just now";var m=Math.round(s/60);if(m<60)return m+" min ago";var hr=Math.round(m/60);return hr<24?hr+" h ago":Math.round(hr/24)+" d ago";}
function clock(t){return new Date(t).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"});}
var pcOn=false,cloudOn=false;
function cloudActive(){return !pcOn&&cloudOn&&prefs.cloudMode==="cloud";}
function checkStatus(){api("/phone/status").then(function(s){pcSeen=s.pc_last_seen;var on=!!(pcSeen&&s.now-pcSeen<45000);var was=cloudActive();pcOn=on;cloudOn=!!s.cloud;
  statusDot.className="dot"+(on?" on":cloudActive()?" cloud":"");if(headMark)headMark.classList.toggle("spin",on);
  statusText.textContent=on?"Your PC is online":cloudActive()?"PC off \u00b7 answering from the cloud":pcSeen?"PC last seen "+ago(Date.now()-(s.now-pcSeen)):"PC not connected yet";
  statusText.title=on||cloudActive()?"":"Open BEV on your PC and turn on Phone control.";
  if(input)input.placeholder=cloudActive()?"Ask BEV (PC is off)\u2026":"Ask BEV\u2026";
  showCloudNote();if(was!==cloudActive())render();}).catch(function(){});}
var cloudNote=null;
function showCloudNote(){if(!cloudNote)return;var show=cloudActive()&&!prefs.cloudSeen;cloudNote.hidden=!show;if(!show||cloudNote.firstChild)return;
  cloudNote.appendChild(ic("info"));cloudNote.appendChild(h("span",{text:"Your PC is off, so BEV is answering from the cloud: GitHub, the web, weather, your bot and reminders. PC jobs wait for the PC. Cloud messages aren't end-to-end encrypted."}));
  cloudNote.appendChild(h("button",{class:"mini go",type:"button",on:{click:function(){prefs.cloudSeen=true;savePrefs();showCloudNote();}}},["OK"]));}

// ---- PC-off mode: chats with the cloud are kept on this phone (the PC gets a copy when it's back)
var CLOUD_KEEP=80;
function cloudLoad(){try{var j=JSON.parse(localStorage.getItem("bev_cloud")||"{}");if(j.u===userId&&Array.isArray(j.items))j.items.forEach(function(it){if(it&&it.id&&!feed.has(it.id)){it.pending=false;feed.set(it.id,it);}});}catch(e){}}
function cloudSave(){var items=[];feed.forEach(function(it){if(it.source==="cloud"||it.cloud)items.push(it);});items.sort(function(a,b){return a.at-b.at;});try{localStorage.setItem("bev_cloud",JSON.stringify({u:userId,items:items.slice(-CLOUD_KEEP)}));}catch(e){}}
function cloudHistory(){var l=[];feed.forEach(function(it){if((it.role==="user"||it.role==="assistant")&&it.text&&!it.pending)l.push(it);});l.sort(function(a,b){return a.at-b.at;});return l.slice(-12).map(function(it){return {role:it.role,content:String(it.text)};});}
function cloudSend(id,text){
  var history=cloudHistory();
  feed.set(id,{id:id,role:"user",text:text,at:Date.now(),source:"cloud",pending:true});cloudSave();render();
  api("/phone/cloud",{method:"POST",body:{text:text,history:history}}).then(function(r){
    var u=feed.get(id);if(u)u.pending=false;
    var rep={id:id+"-r",role:"assistant",text:r.reply,at:Date.now(),source:"cloud"};feed.set(rep.id,rep);
    var log=[u,rep];
    (r.for_pc||[]).forEach(function(x,i){var t={id:id+"-p"+i,role:"tool",label:"Passed to your PC for when it's on",text:x,ok:true,at:Date.now()+i+1,source:"cloud"};feed.set(t.id,t);log.push(t);
      sendToPc({type:"later",id:newId(),text:x}).catch(function(e){t.ok=false;t.label="Couldn't pass this to your PC";t.text=x+" ("+e.message+")";render();});});
    sendToPc({type:"cloud_log",id:newId(),items:log.filter(Boolean).map(function(it){return {id:it.id,role:it.role,text:it.text,label:it.label,at:it.at};})}).catch(function(){});
    cloudSave();alertMe("reply");stickToBottom=true;render();
  }).catch(function(e){var it=feed.get(id);if(it&&it.pending){it.failed=e.message;render();}});
}

var primed=false;
function poll(first){
  clearTimeout(pollTimer);
  if(!token||!key)return;
  api("/phone/messages?dir=to_phone&since="+cursor+(document.hidden?"":"&visible=1")).then(function(r){
    var ms=r.messages||[];
    return ms.reduce(function(p,m){return p.then(function(){cursor=Math.max(cursor,m.id);return openMsg(m).then(handle,function(){});});},Promise.resolve()).then(function(){if(ms.length||first)render();primed=true;});
  }).catch(function(){}).then(function(){pollTimer=setTimeout(poll,document.hidden?15000:2500);});
}
document.addEventListener("visibilitychange",function(){if(!document.hidden&&key&&token){poll();checkStatus();}});

function handle(p){
  if(!p||typeof p!=="object")return;
  if(p.type==="feed"){var replied=false;(p.items||[]).forEach(function(it){if(it&&it.id){if(primed&&it.role==="assistant"&&!feed.has(it.id))replied=true;feed.set(it.id,it);}});if(replied)alertMe("reply");}
  else if(p.type==="approval"&&p.id&&!approvals.has(p.id)&&primed){approvals.set(p.id,{id:p.id,text:String(p.text||""),expires:p.expires||0,at:p.t||Date.now(),stage:"ask"});alertMe("approval");}
  else if(p.type==="approval"&&p.id)approvals.set(p.id,{id:p.id,text:String(p.text||""),expires:p.expires||0,at:p.t||Date.now(),stage:approvals.has(p.id)?approvals.get(p.id).stage:"ask"});
  else if(p.type==="approval_done"&&approvals.has(p.re)){var a=approvals.get(p.re);a.stage="done";a.outcome=p.outcome;}
  else if(p.type==="displays")gotDisplays(p.list);
  else if(p.type==="trust"&&typeof p.on==="boolean"){pcTrust=p.on;trustBusy=false;if(sheet&&sheet.classList.contains("open"))renderSettings();}
  else if(p.type==="screen"&&p.data){shots.push({id:p.id||newId(),data:p.data,label:String(p.label||"Your screen"),at:p.t||Date.now()});if(shots.length>3)shots.shift();}
}

function send(){
  var text=input.value.trim();if(!text&&!pend.length)return;
  // "Unlock my PC" and "my PC password is ...": straight to the PC, never to the AI or BEV Cloud.
  var pi=pend.length?null:pcIntent(text);
  if(pi){input.value="";input.style.height="auto";sendBtn.disabled=true;stickToBottom=true;pcCommand(pi,text);return;}
  var files=pend.map(function(p){return {name:p.name,mime:p.mime,data:p.data};});
  var id=newId();
  input.value="";input.style.height="auto";sendBtn.disabled=true;stickToBottom=true;
  if(cloudActive()&&!files.length&&text){pend=[];renderAtts();cloudSend(id,text);return;}
  feed.set(id,{id:id,role:"user",text:text,files:files.map(function(f){return f.name;}),at:Date.now(),source:"phone",pending:true,later:!pcOn});
  pend=[];renderAtts();render();
  // While the PC is off, a request waits (up to a day) and runs when it's back.
  var msg={type:pcOn?"ask":"later",id:id,text:text};if(files.length)msg.files=files;
  sendToPc(msg).then(function(){if(!pcOn){var it=feed.get(id);if(it){it.pending=false;it.queued=true;render();}}poll();}).catch(function(e){var it=feed.get(id);if(it&&it.pending){it.failed=e.message;render();}});
}
var DOTS="\u2022\u2022\u2022\u2022\u2022\u2022";
function pcCommand(pi,text){
  var id=newId(),shown=pi.kind==="password"?"My PC password is "+DOTS:pi.kind==="forget"?"Forget my PC password":text;
  feed.set(id,{id:id,role:"user",text:shown,at:Date.now(),source:"phone",pending:pcOn});
  if(!pcOn){feed.set(id+"-r",{id:id+"-r",role:"assistant",text:pi.kind==="unlock"?"Your PC isn't connected, so I can't unlock it. BEV needs to be open on the PC with Phone control on.":"Your PC isn't connected. Tell me again once BEV is open on the PC.",at:Date.now()+1,local:true});render();return;}
  render();
  var msg=pi.kind==="unlock"?(pi.then?{type:"ask",id:id,text:text}:{type:"unlock",id:id}):pi.kind==="password"?{type:"pc_password",id:id,value:pi.value}:{type:"pc_password",id:id};
  sendToPc(msg).then(function(){poll();}).catch(function(e){var it=feed.get(id);if(it&&it.pending){it.failed=e.message;render();}});
}
function askScreen(){var id=newId();feed.set(id,{id:id,role:"tool",label:"Asked your PC for a screenshot",text:"",ok:true,at:Date.now(),local:true});stickToBottom=true;render();sendToPc({type:"screen",id:id}).then(function(){poll();}).catch(function(e){var it=feed.get(id);it.ok=false;it.text=e.message;render();});}
function answer(a,allow){a.stage=allow?"sent-allow":"sent-deny";render();sendToPc({type:"approve",id:newId(),re:a.id,allow:allow}).then(function(){poll();}).catch(function(e){a.stage="ask";a.err=e.message;render();});}

function render(){
  if(!mainEl)return;
  var items=[];
  var cut=prefs.clearedAt||0;
  feed.forEach(function(it){if((it.at||0)>=cut&&(prefs.steps||it.role!=="tool"))items.push({at:it.at||0,kind:"feed",it:it});});
  approvals.forEach(function(a){if(a.at>=cut||a.stage!=="done")items.push({at:a.at,kind:"approval",a:a});});
  shots.forEach(function(s){if(s.at>=cut)items.push({at:s.at,kind:"shot",s:s});});
  items.sort(function(x,y){return x.at-y.at;});
  mainEl.textContent="";
  if(!items.length)mainEl.appendChild(h("div",{class:"empty"},[logo(true),h("h2",{text:"What can I do for you?"}),h("p",{text:cloudActive()?"Your PC is off. Ask about GitHub, the web, the weather or your bot, or queue something for the PC.":"What BEV does on your PC shows up here, whether you ask from here or at the PC."}),
    h("div",{class:"ideas"},(cloudActive()?[["bolt","Any GitHub notifications?"],["info","Is my Discord bot OK?"],["clock","What's the weather tomorrow?"]]:[["download","Is my download finished?"],["music","Pause the music"],["search","What's on my screen right now?"]]).map(function(x){return h("button",{class:"idea",type:"button",on:{click:function(){input.value=x[1];send();}}},[ic(x[0]),x[1]]);}))]));
  items.forEach(function(x){mainEl.appendChild(x.kind==="feed"?feedNode(x.it):x.kind==="approval"?approvalNode(x.a):shotNode(x.s));});
  if(stickToBottom)mainEl.scrollTop=mainEl.scrollHeight;
}
function feedNode(it){
  if(it.role==="tool"){var ok=it.ok!==false;if(it.source==="cloud"&&ok)return h("div",{class:"step ok"},[h("span",{class:"s","aria-hidden":"true",text:"\u21aa"}),h("div",{},[h("span",{text:it.label||"Passed to your PC"}),it.text?h("small",{text:it.text}):null])]);return h("div",{class:"step "+(ok?"ok":"bad")},[h("span",{class:"s","aria-hidden":"true",text:ok?"✓":"✕"}),h("div",{},[h("span",{text:it.label||"Did something"}),it.text?h("small",{text:it.text}):null])]);}
  var who=it.role==="user"?(it.source==="cloud"?"You, to cloud BEV":it.source==="phone"?"You, from your phone":"You, at the PC"):it.source==="cloud"?"BEV, from the cloud":"BEV";
  var meta=who+(prefs.times?" · "+clock(it.at||Date.now()):"")+(it.pending?(it.failed?" · didn't send: "+it.failed:it.source==="cloud"?" · thinking…":" · sending…"):it.queued?" · waiting for your PC":"");
  var files=Array.isArray(it.files)&&it.files.length?h("div",{class:"files",text:"📎 "+it.files.map(String).join(", ")}):null;
  return h("div",{class:"row "+it.role+(it.pending?" pending":"")},[h("div",{class:"col"},[it.text?h("div",{class:"bubble",text:it.text}):null,files,h("div",{class:"meta",text:meta})])]);
}
function approvalNode(a){
  var expired=a.stage!=="done"&&a.expires&&Date.now()>a.expires;
  if(a.stage==="done"||expired){var out=expired?"Not answered in time, so BEV didn't do it.":a.outcome==="allowed"?"You allowed this.":a.outcome==="expired"?"Not answered in time, so BEV didn't do it.":"You said no, so BEV didn't do it.";
    return h("div",{class:"card done"},[h("h3",{text:"Approval"}),h("p",{text:a.text}),h("div",{class:"meta",text:out})]);}
  if(a.stage==="confirm")return h("div",{class:"card confirm",role:"alertdialog","aria-label":"Confirm"},[h("h3",{text:"Are you sure?"}),h("p",{text:a.text}),
    h("div",{class:"btns"},[h("button",{class:"btn",on:{click:function(){a.stage="ask";render();}}},["Cancel"]),h("button",{class:"btn danger",on:{click:function(){answer(a,true);}}},["Yes, do it"])])]);
  if(a.stage==="sent-allow"||a.stage==="sent-deny")return h("div",{class:"card"},[h("h3",{text:"Approval"}),h("p",{text:a.text}),h("div",{class:"meta",text:a.stage==="sent-allow"?"Allowed. Waiting for BEV…":"Declined. Waiting for BEV…"})]);
  return h("div",{class:"card",role:"alertdialog","aria-label":"BEV needs your OK"},[h("h3",{text:"BEV needs your OK"}),h("p",{text:a.text}),a.err?h("div",{class:"err",text:a.err}):null,
    h("div",{class:"btns"},[h("button",{class:"btn",on:{click:function(){answer(a,false);}}},["Don't"]),h("button",{class:"btn go",on:{click:function(){a.stage="confirm";render();}}},["Allow"])])]);
}
var viewer=document.getElementById("viewer"),viewerImg=viewer.querySelector("img"),viewerZoom=zoomable(viewer.querySelector(".zoom"),viewerImg);
function shotNode(s){var img=h("img",{src:"data:image/jpeg;base64,"+s.data,alt:s.label,loading:"lazy"});img.addEventListener("click",function(){viewerImg.src=img.src;viewerZoom.reset();viewer.classList.add("open");});return h("div",{class:"shot"},[img,h("div",{class:"meta",text:s.label+(prefs.times?" · "+clock(s.at):"")})]);}
viewer.querySelector(".close").addEventListener("click",function(){viewer.classList.remove("open");});
setInterval(function(){if(approvals.size)render();},15000);

function boot(){
  return api("/me").then(function(me){userId=me.user.id;userName=me.user.name;
    return kvGet("user").then(function(u){if(u&&u!==userId){key=null;return kvSet("key",undefined);}return kvGet("key").then(function(k){key=k||key||null;});}).then(function(){return kvSet("user",userId);});
  }).then(function(){
    if(key){startMain();if(lockOn())showLock();return;}
    return api("/vault").then(function(r){gateUnlock(r.vault);},function(e){show([h("div",{class:"gate"},[logo(),h("h1",{text:"Finish setting up in BEV"}),h("p",{text:"Open BEV on your PC and finish setting up your account (choose a passphrase), then come back here."}),h("button",{class:"btn",on:{click:boot}},["Try again"]),h("button",{class:"btn mt",on:{click:signOut}},["Sign out"])])]);});
  }).catch(function(e){if(token)show([h("div",{class:"gate"},[logo(),h("h1",{text:"Can't reach BEV"}),h("p",{text:e.message||"Check your connection."}),h("button",{class:"btn go",on:{click:boot}},["Try again"])])]);});
}

var q=new URLSearchParams(location.search);
if(q.get("code")||q.get("error"))finishSignIn(q);
else if(token)boot();
else gateSignIn();
</script>
</body>
</html>`;

/** Home-screen icons and the web app manifest for the phone page. */
export function phoneAsset(path: string): Response | null {
  const png = (b64: string) =>
    new Response(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
  if (path === "/phone/icon-180.png") return png(ICON_180);
  if (path === "/phone/icon-192.png") return png(ICON_192);
  if (path === "/phone/icon-512.png") return png(ICON_512);
  if (path === "/phone/manifest.webmanifest")
    return new Response(
      JSON.stringify({
        name: "BEV",
        short_name: "BEV",
        start_url: "/phone",
        scope: "/phone",
        display: "standalone",
        background_color: "#0d0f12",
        theme_color: "#0d0f12",
        icons: [
          { src: "/phone/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
          { src: "/phone/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
        ],
      }),
      { headers: { "content-type": "application/manifest+json", "cache-control": "public, max-age=86400" } },
    );
  return null;
}

export function phonePage(): Response {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  return new Response(HTML.replaceAll("__NONCE__", nonce), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data: 'self'; media-src blob: mediastream:; manifest-src 'self'; worker-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}

/**
 * The phone page's service worker: shows push notifications. The PC seals the
 * text with the phone key, which this reads from the page's own storage, so
 * the BEV service never sees what a notification says.
 */
const SERVICE_WORKER = `"use strict";
var TITLES={approval:"BEV needs your OK",reply:"BEV",alert:"BEV",test:"BEV"};
var FALLBACK={approval:"BEV needs your OK on something. Open BEV to answer.",reply:"BEV replied.",alert:"Something you asked BEV to watch for just happened.",test:"Notifications are working."};
self.addEventListener("install",function(){self.skipWaiting();});
self.addEventListener("activate",function(e){e.waitUntil(self.clients.claim());});
function idb(){return new Promise(function(res,rej){var r=indexedDB.open("bev-phone",1);r.onupgradeneeded=function(){r.result.createObjectStore("kv");};r.onsuccess=function(){res(r.result);};r.onerror=function(){rej(r.error);};});}
function get(k){return idb().then(function(db){return new Promise(function(res){var q=db.transaction("kv").objectStore("kv").get(k);q.onsuccess=function(){res(q.result);};q.onerror=function(){res(undefined);};});});}
function unb64(s){s=String(s).replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";return Uint8Array.from(atob(s),function(c){return c.charCodeAt(0);});}
function open(d){
  if(!d.iv||!d.ct)return Promise.resolve(null);
  return Promise.all([get("key"),get("user")]).then(function(x){
    if(!x[0]||!x[1])return null;
    return crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(d.iv),additionalData:new TextEncoder().encode("bev-phone:notify:"+x[1])},x[0],unb64(d.ct)).then(function(pt){return JSON.parse(new TextDecoder().decode(pt));});
  }).catch(function(){return null;});
}
self.addEventListener("push",function(e){
  var d={};try{d=e.data?e.data.json():{};}catch(x){}
  var k=TITLES[d.k]?d.k:"reply";
  e.waitUntil(open(d).then(function(m){
    var title=(m&&m.title)||d.title||TITLES[k],body=(m&&m.body)||d.body||FALLBACK[k];
    return self.registration.showNotification(String(title).slice(0,80),{body:String(body).slice(0,300),icon:"/phone/icon-192.png",badge:"/phone/icon-192.png",
      tag:k==="approval"?"bev-approval":k==="reply"?"bev-reply":undefined,renotify:k!=="reply",requireInteraction:k==="approval",data:{url:"/phone"}});
  }));
});
self.addEventListener("notificationclick",function(e){
  e.notification.close();
  e.waitUntil(self.clients.matchAll({type:"window",includeUncontrolled:true}).then(function(list){
    for(var i=0;i<list.length;i++){if(/\\/phone/.test(list[i].url)&&"focus" in list[i])return list[i].focus();}
    return self.clients.openWindow("/phone");
  }));
});
`;

export function phoneServiceWorker(): Response {
  return new Response(SERVICE_WORKER, {
    headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", "service-worker-allowed": "/", "x-content-type-options": "nosniff" },
  });
}
