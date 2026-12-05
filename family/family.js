"use strict";
const $ = id => document.getElementById(id);
const say = text => { $("status").textContent = text; };
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,"0")).join("");
const hex = /^[0-9a-f]{32}$/;
const parts = location.hash.slice(1).split(".");
const invited = parts.length === 4 && parts.slice(0,3).every(x=>hex.test(x)) && /^\d{13}$/.test(parts[3]);
const landing = location.origin + location.pathname;
const TTL = 10*60*1000, STALE = 90*1000;
let peer, roomId, myName, invite, timer, endAt, watch, seq=0, own, map, ownPin, centered=false;
const links = new Map();
let guestMessage = "Connecting to the person who invited you…";
if (invited) {
  $("welcome").textContent = "Join a family map";
  $("intro").textContent = "Accept the invite to request access. Your location stays off until you turn it on.";
  $("join").textContent = "Accept invite";
} else if (location.hash) {
  $("join").disabled = true; say("This invite is incomplete. Ask for a new link.");
}
try { $("name").value = localStorage.getItem("familyDisplayName") || ""; } catch {}
$("openInvite").onclick=()=>{
  try {
    const u=new URL($("pasted").value.trim());
    if(u.origin+u.pathname!==landing || !/^#[0-9a-f]{32}(\.[0-9a-f]{32}){2}\.\d{13}$/.test(u.hash)) throw Error();
    location.replace(landing+u.hash); location.reload();
  }catch{say("Paste the full Cookie family invite link.");}
};
$("inviteApp").onclick=async()=>{
  try{ if(navigator.share) await navigator.share({title:"Cookie EDC",text:"Join me on Cookie Family map",url:landing});
       else location.href="sms:?body="+encodeURIComponent("Join me on Cookie Family map: "+landing);}
  catch(e){if(e.name!=="AbortError") say("Share this page from your browser menu.");}
};
const textNode = text => { const el=document.createElement("span"); el.textContent=text; return el; };
function button(label, action) {
  const b=document.createElement("button"); b.className="alt"; b.textContent=label; b.onclick=action; return b;
}
function send(s, data) { if(s.conn.open) s.conn.send(data); }
function dot(old, pos, name, color) {
  if (!pos) { if(old) old.remove(); return null; }
  const ll=[pos.lat,pos.lon];
  if (!old) {
    old=L.circleMarker(ll,{radius:9,color:"#fff",weight:2,fillColor:color,fillOpacity:1}).addTo(map);
    old.bindTooltip(textNode(name));
  } else old.setLatLng(ll);
  if (!centered) {map.setView(ll,13); centered=true;}
  return old;
}
function refresh() {
  if (!map) return;
  $("people").replaceChildren(); $("pending").replaceChildren();
  ownPin=dot(ownPin,own && Date.now()-own.ts<STALE ? own : null,"You","#17628f");
  for (const s of links.values()) {
    if(s.stage==="waiting" && !invited) {
      $("pending").append(textNode(s.name+" wants to join. Allow them to see your location whenever sharing is on?"),button("Allow",()=>{
        if(!invite || invite!==s.inv || Date.now()>invite.exp) return drop(s);
        clearInvite(); s.stage="live"; say("Connected. You can now share your location."); send(s,{t:"accepted",name:myName}); if(own && Date.now()-own.ts<STALE) send(s,{t:"pos",...own}); refresh();
      }),button("Decline",()=>drop(s)));
    }
    if(s.stage!=="live") continue;
    const fresh=s.pos && Date.now()-s.pos.ts<STALE;
    s.pin=dot(s.pin,fresh?s.pos:null,s.name,"#d56734");
    const item=document.createElement("li"); item.append(textNode(s.name+" · "+(fresh?"updated "+Math.max(0,Math.round((Date.now()-s.pos.ts)/1000))+"s ago":s.pos?"location expired":"location off")));
    if(fresh) item.append(button("Show",()=>map.setView([s.pos.lat,s.pos.lon],15)));
    item.append(button("Disconnect",()=>drop(s))); $("people").append(item);
  }
  const connected = [...links.values()].some(s=>s.stage==="live");
  $("share").disabled = !connected;
  $("retry").hidden = !invited || links.size>0 || Date.now()>Number(parts[3]);
  if(!connected && !$("pending").children.length) {
    const hostMessage = invite ? "Keep this map open. Tap Allow here when their name appears." : "Tap Add someone to invite a person to this map.";
    $("people").append(textNode(invited ? guestMessage : hostMessage));
  }
}
function clearInvite() {
  invite=null; for(const id of ["send","copy","inviteInfo"]) $(id).hidden=true;
}
function stopSharing() {
  seq++;
  if(watch!=null) navigator.geolocation.clearWatch(watch);
  watch=null; own=null;
  for(const s of links.values()) if(s.stage==="live") send(s,{t:"off"});
  $("share").textContent="Share my location"; $("gps").textContent="Your location is off."; refresh();
}
function drop(s) {
  if(links.get(s.conn.peer)!==s) return;
  links.delete(s.conn.peer); clearTimeout(s.timeout); if(s.pin) s.pin.remove();
  s.conn.close();
  if(![...links.values()].some(l=>l.stage==="live") && watch!=null) stopSharing();
  if(invited) {
    guestMessage = s.stage==="live" || Date.now()>Number(parts[3]) ? "Ask for a fresh invite to reconnect." : "Keep the host’s map open and retry, or ask for a fresh invite.";
    say(guestMessage);
  }
  refresh();
}
function leave() {
  stopSharing(); clearInvite(); for(const s of [...links.values()]) drop(s);
  if(peer) peer.destroy(); clearInterval(timer); location.replace(landing);
}
function connect(conn) {
  if(links.has(conn.peer) || links.size>=12) {conn.close();return;}
  const s={conn,stage:"handshake",name:"",inv:invite}; links.set(conn.peer,s);
  s.timeout=setTimeout(()=>{if(s.stage==="handshake") drop(s);},25000);
  conn.on("open",()=>{
    if(invited) send(s,{t:"join",ticket:parts[1],name:myName});
  });
  conn.on("data",msg=>{
    if(!msg || typeof msg!=="object" || links.get(conn.peer)!==s) return;
    if(s.stage==="handshake" && !invited && msg.t==="join") {
      if(!invite || invite!==s.inv || Date.now()>invite.exp || msg.ticket!==invite.ticket) return drop(s);
      s.name=String(msg.name||"Guest").slice(0,32); s.stage="waiting";
      send(s,{t:"verified",proof:invite.proof}); refresh(); return;
    }
    if(invited && s.stage==="handshake" && msg.t==="verified") {
      if(msg.proof!==parts[2]) return drop(s);
      s.stage="waiting"; guestMessage="Your request arrived. Ask the person who invited you to tap Allow on their phone.";
      say(guestMessage); refresh(); return;
    }
    if(invited && s.stage==="waiting" && msg.t==="accepted") {
      s.name=String(msg.name||"Host").slice(0,32); s.stage="live"; say("Connected. You can now share your location."); refresh(); return;
    }
    if(s.stage!=="live") return;
    if(msg.t==="off") s.pos=null;
    if(msg.t==="pos" && Number.isFinite(msg.lat) && Math.abs(msg.lat)<=90 && Number.isFinite(msg.lon) && Math.abs(msg.lon)<=180 && Number.isFinite(msg.ts) && msg.ts<=Date.now()+30000 && msg.ts>Date.now()-STALE)
      s.pos={lat:msg.lat,lon:msg.lon,ts:Math.min(Date.now(),msg.ts)};
    refresh();
  });
  conn.on("close",()=>drop(s)); conn.on("error",()=>drop(s));
}
$("join").onclick=()=>{
  if(invited && Date.now()>Number(parts[3])) return say("This invite expired. Ask for a new link.");
  myName=$("name").value.trim();
  if(!myName) {say("Enter a name that your family will recognize."); $("name").focus(); return;}
  try {localStorage.setItem("familyDisplayName",myName);}catch{}
  $("join").disabled=true; say("Connecting…");
  roomId=invited?parts[0]:token();
  peer=new Peer(invited?token():roomId,{debug:0,secure:true});
  peer.on("connection",c=>{if(invited || !invite) c.close(); else connect(c);});
  peer.on("error",()=>{say("Couldn’t connect. Check your connection and ask for a fresh invite if needed.");if($("room").hidden){peer.destroy();$("join").disabled=false;}});
  peer.on("open",()=>{
    if(map) {if(!invited && invite) say("Back online. Keep this map open for the join request.");return;}
    $("setup").hidden=true; $("room").hidden=false; $("invite").hidden=invited;
    map=L.map("map").setView([20,0],1);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
    if(invited) connect(peer.connect(roomId,{reliable:true}));
    say(invited?"Requesting access…":"Choose Add someone to invite a family member.");
    endAt=Date.now()+3600000; refresh();
    timer=setInterval(()=>{
      if(Date.now()>=endAt) return leave();
      if(invited && Date.now()>Number(parts[3])) { for(const s of links.values()) if(s.stage!=="live") drop(s); }
      if(invite && Date.now()>invite.exp) {for(const s of links.values()) if(s.stage!=="live") drop(s); clearInvite();say("Invite expired. Choose Add someone for a new link.");}
      refresh();
    },5000);
  });
  peer.on("disconnected",()=>{if(!peer.destroyed) say("Signaling disconnected. Start a new map if an invite fails.");});
};
$("invite").onclick=()=>{
  if(invite && Date.now()<invite.exp) {say("Use Send invite link for the current invitation."); return;}
  const exp=Date.now()+TTL; invite={ticket:token(),proof:token(),exp};
  invite.url=landing+"#"+[roomId,invite.ticket,invite.proof,exp].join(".");
  $("inviteInfo").textContent="One guest per link. Expires in 10 minutes. Keep the map open to approve them.";
  for(const id of ["send","copy","inviteInfo"]) $(id).hidden=false;
  say("Send the invite, then return here to approve the request."); refresh();
};
$("retry").onclick=()=>{
  if(!invited || links.size || Date.now()>Number(parts[3])) return;
  if(peer.disconnected) {peer.reconnect(); say("Reconnecting. Tap Retry connection when online."); return;}
  guestMessage="Requesting access again…"; say(guestMessage); connect(peer.connect(roomId,{reliable:true})); refresh();
};
function inviteText(){return "Join my Cookie EDC family map. Open the link, enter your name and tap Accept invite.";}
$("send").onclick=async()=>{
  if(!invite || Date.now()>invite.exp) return say("Make a fresh invite first.");
  try {if(navigator.share) await navigator.share({title:"Cookie EDC family invite",text:inviteText(),url:invite.url});
       else location.href="sms:?body="+encodeURIComponent(inviteText()+" "+invite.url);}
  catch(e){if(e.name!=="AbortError") say("Use Copy link and paste it into a message.");}
};
$("copy").onclick=async()=>{if(!invite)return;try{await navigator.clipboard.writeText(invite.url);say("Invite copied.");}catch{say("Use Send invite link to share.");}};
$("share").onclick=()=>{
  if(watch!=null) return stopSharing();
  if(![...links.values()].some(s=>s.stage==="live")) return say("Connect with a family member before sharing.");
  if(!navigator.geolocation) return say("Location is unavailable on this device.");
  const n=++seq;
  $("gps").textContent="Waiting for your location…"; $("share").textContent="Stop sharing";
  watch=navigator.geolocation.watchPosition(p=>{
    if(n!==seq || document.hidden) return;
    own={lat:p.coords.latitude,lon:p.coords.longitude,ts:p.timestamp};
    for(const s of links.values()) if(s.stage==="live") send(s,{t:"pos",...own});
    $("gps").textContent="Sharing with connected people · accuracy about "+Math.round(p.coords.accuracy)+" m";refresh();
  },()=>{if(n===seq){stopSharing();say("Location unavailable. Check location permission and try again.");}},
  {enableHighAccuracy:true,maximumAge:10000,timeout:20000});
};
$("leave").onclick=leave;
document.addEventListener("visibilitychange",()=>{if(document.hidden && watch!=null) stopSharing();
  if(!document.hidden && map && peer?.disconnected && !peer.destroyed) peer.reconnect();});
window.addEventListener("pagehide",()=>{stopSharing();if(peer)peer.destroy();});
window.addEventListener("pageshow",e=>{if(e.persisted) location.replace(landing);});
