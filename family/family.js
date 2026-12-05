"use strict";
const $ = id => document.getElementById(id);
const say = text => { $("status").textContent = text; };
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,"0")).join("");
const hex = /^[0-9a-f]{32}$/;
const parts = location.hash.slice(1).split(".");
const invited = parts.length === 4 && parts.slice(0,3).every(x=>hex.test(x)) && /^\d{13}$/.test(parts[3]);
const landing = location.origin + location.pathname;
const mapUrl = landing + "?v=3.1";
const TTL = 10*60*1000, STALE = 90*1000;
let peer, roomId, myName, invite, timer, endAt, watch, seq=0, own, map, ownPin, centered=false;
const links = new Map();
let returning = null, previewSeq = 0, sharing = false;
const live = () => [...links.values()].some(s=>s.stage==="live");
let guestMessage = "Connecting to the person who invited you…";
if (invited) {
  $("welcome").textContent = "Join a family map";
  $("intro").textContent = "Enter your name and accept. Once the other person approves, choose whether to share your location.";
  $("join").textContent = "Accept invite";
} else if (location.hash) {
  $("join").disabled = true; say("This invite is incomplete. Ask for a new link.");
}
try { $("name").value = localStorage.getItem("familyDisplayName") || ""; } catch {}
$("openInvite").onclick=()=>{
  try {
    const u=new URL($("pasted").value.trim());
    if(u.origin+u.pathname!==landing || !/^#[0-9a-f]{32}(\.[0-9a-f]{32}){2}\.\d{13}$/.test(u.hash)) throw Error();
    location.replace(mapUrl+u.hash); location.reload();
  }catch{say("Paste the full Cookie family invite link.");}
};
$("inviteApp").onclick=async()=>{
  try{ if(navigator.share) await navigator.share({title:"Cookie EDC",text:"Join me on Cookie Family map",url:mapUrl});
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
  if(own && !sharing && Date.now()-own.ts>=STALE) {
    own=null; $("gps").textContent="Tap Find me to refresh your private pin.";
  }
  ownPin=dot(ownPin,own && Date.now()-own.ts<STALE ? own : null,"You","#17628f");
  for (const s of links.values()) {
    if(s.stage==="waiting" && !invited) {
      $("pending").append(textNode(s.name+" wants to join. Allow them to see your location whenever sharing is on?"),button("Allow",()=>{
        if(!invite || invite!==s.inv || Date.now()>invite.exp) return drop(s);
        clearInvite(); s.stage="live"; say("Connected. You can now share your location."); send(s,{t:"accepted",name:myName,save:true}); if(sharing && own && Date.now()-own.ts<STALE) send(s,{t:"pos",...own}); refresh();
      }),button("Decline",()=>drop(s)));
    }
    if(s.stage!=="live") continue;
    const fresh=s.pos && Date.now()-s.pos.ts<STALE;
    s.pin=dot(s.pin,fresh?s.pos:null,s.name,"#d56734");
    const item=document.createElement("li"); item.append(textNode(s.name+" · "+(fresh?"updated "+Math.max(0,Math.round((Date.now()-s.pos.ts)/1000))+"s ago":s.pos?"location expired":"connected · hasn’t shared a location")));
    if(fresh) item.append(button("Show",()=>map.setView([s.pos.lat,s.pos.lon],15)));
    if(s.canSave && !returning && !s.saved) {
      if(!invited && !s.offer) item.append(button("Save person",()=>{
        s.offer={hostId:token(),guestId:token(),secret:token()};
        send(s,{t:"saveOffer",...s.offer}); refresh();
      }));
      if(invited && s.offer) item.append(button("Save each other",()=>{
        const ok=savedPeople.save({...s.offer,name:s.name,host:false});
        if(!ok) return say("This browser could not save the connection.");
        s.saved=true; send(s,{t:"saved"}); refresh();
      }));
      if(invited && s.offer) item.append(textNode("Save this person to reopen a map together later."));
      if(!invited && s.offer) item.append(textNode("Waiting for them to tap Save each other."));
    }
    if(s.saved) item.append(textNode("Saved in Your people"));
    item.append(button("Disconnect",()=>returning ? leave() : drop(s))); $("people").append(item);
  }
  const connected = live();
  $("share").disabled = !connected;
  $("retry").hidden = !invited || links.size>0 || Date.now()>Number(parts[3]);
  if(!connected && !$("pending").children.length) {
    const hostMessage = invite ? "Keep this map open. Tap Allow here when their name appears." : "Tap Add someone to invite a person to this map.";
    $("people").append(textNode(returning ? "Waiting for "+returning.name+" to open your name in Your people." : invited ? guestMessage : hostMessage));
  }
}
function clearInvite() {
  invite=null; for(const id of ["send","copy","inviteInfo"]) $(id).hidden=true;
}
function stopSharing(message="You stopped sharing.") {
  previewSeq++;
  $("locate").disabled=false;
  const wasSharing=sharing;
  sharing=false;
  seq++;
  if(watch!=null) navigator.geolocation.clearWatch(watch);
  watch=null; own=null;
  if(wasSharing) for(const s of links.values()) if(s.stage==="live") send(s,{t:"off"});
  $("share").textContent="Share my location"; $("gps").textContent=message; refresh();
}
function drop(s) {
  if(links.get(s.conn.peer)!==s) return;
  links.delete(s.conn.peer); clearTimeout(s.timeout); if(s.pin) s.pin.remove();
  s.conn.close();
  if(![...links.values()].some(l=>l.stage==="live") && sharing) stopSharing("Sharing stopped because the other phone disconnected.");
  if(invited) {
    guestMessage = s.stage==="live" || Date.now()>Number(parts[3]) ? "Ask for a fresh invite to reconnect." : "Keep the host’s map open and retry, or ask for a fresh invite.";
    say(guestMessage);
  }
  refresh();
}
function leave() {
  stopSharing(); clearInvite(); for(const s of [...links.values()]) drop(s);
  if(peer) peer.destroy(); clearInterval(timer); location.replace(mapUrl);
}
function connect(conn) {
  if(links.has(conn.peer) || links.size>=12) {conn.close();return;}
  if(returning && conn.peer!==(returning.host?returning.guestId:returning.hostId)) {conn.close();return;}
  const s={nonce:token(),conn,stage:"handshake",name:"",inv:invite}; links.set(conn.peer,s);
  s.timeout=setTimeout(()=>{if(s.stage==="handshake") drop(s);},25000);
  conn.on("open",()=>{
    if(returning) send(s,{t:"challenge",nonce:s.nonce});
    else if(invited) send(s,{t:"join",ticket:parts[1],name:myName,save:true});
  });
  conn.on("data",async msg=>{
    if(!msg || typeof msg!=="object" || links.get(conn.peer)!==s) return;
    if(returning && s.stage!=="live") {
      try {
        if(msg.t==="challenge" && !s.theirNonce && typeof msg.nonce==="string" && hex.test(msg.nonce)) {
          s.theirNonce=msg.nonce;
          const mac=await savedPeople.proof(returning,returning.host,s.nonce,s.theirNonce);
          if(links.get(conn.peer)===s) send(s,{t:"proof",mac});
        } else if(msg.t==="proof" && s.theirNonce) {
          const expected=await savedPeople.proof(returning,!returning.host,s.theirNonce,s.nonce);
          if(links.get(conn.peer)!==s) return;
          if(msg.mac!==expected) return drop(s);
          s.stage="live"; s.name=returning.name; s.saved=true; say("Connected. You can now share your location."); refresh();
        }
      } catch { drop(s); }
      return;
    }
    if(s.stage==="handshake" && !invited && msg.t==="join") {
      if(!invite || invite!==s.inv || Date.now()>invite.exp || msg.ticket!==invite.ticket) return drop(s);
      s.canSave=msg.save===true; s.name=String(msg.name||"Guest").slice(0,32); s.stage="waiting";
      send(s,{t:"verified",proof:invite.proof}); refresh(); return;
    }
    if(invited && s.stage==="handshake" && msg.t==="verified") {
      if(msg.proof!==parts[2]) return drop(s);
      s.stage="waiting"; guestMessage="Your request arrived. Ask the person who invited you to tap Allow on their phone.";
      say(guestMessage); refresh(); return;
    }
    if(invited && s.stage==="waiting" && msg.t==="accepted") {
      s.canSave=msg.save===true; s.name=String(msg.name||"Host").slice(0,32); s.stage="live"; say("Connected. You can now share your location."); refresh(); return;
    }
    if(s.stage!=="live") return;
    if(s.canSave && !returning && !s.saved) {
      if(invited && msg.t==="saveOffer" && !s.offer) {
        const offer={hostId:msg.hostId,guestId:msg.guestId,secret:msg.secret};
        if(savedPeople.valid({...offer,name:s.name,host:false})) s.offer=offer;
      }
      if(!invited && msg.t==="saved" && s.offer) {
        s.saved=savedPeople.save({...s.offer,name:s.name,host:true});
        if(!s.saved) say("This browser could not save the connection.");
      }
    }
    if(msg.t==="off") s.pos=null;
    if(msg.t==="pos" && Number.isFinite(msg.lat) && Math.abs(msg.lat)<=90 && Number.isFinite(msg.lon) && Math.abs(msg.lon)<=180 && Number.isFinite(msg.ts) && msg.ts<=Date.now()+30000 && msg.ts>Date.now()-STALE)
      s.pos={lat:msg.lat,lon:msg.lon,ts:Math.min(Date.now(),msg.ts)};
    refresh();
  });
  conn.on("close",()=>drop(s)); conn.on("error",()=>drop(s));
}
function callSaved() {
  if(returning && !returning.host && !links.size && peer.open && !document.hidden)
    connect(peer.connect(returning.hostId,{reliable:true}));
}
function showSaved() {
  const people=savedPeople.read();
  $("saved").hidden=invited || !!location.hash || !people.length;
  $("savedList").replaceChildren();
  for(const person of people) {
    const li=document.createElement("li");
    li.append(textNode(person.name),button("Open map",()=>start(person)),button("Forget",()=>{
      try { savedPeople.remove(person.hostId); showSaved(); } catch { say("Could not update saved people."); }
    }));
    $("savedList").append(li);
  }
}
$("join").onclick=()=>start(null);
function start(person) {
  if($("join").disabled) return;
  returning=person;
  if(invited && Date.now()>Number(parts[3])) return say("This invite expired. Ask for a new link.");
  myName=$("name").value.trim();
  if(!myName) {say("Enter a name that your family will recognize."); $("name").focus(); return;}
  try {localStorage.setItem("familyDisplayName",myName);}catch{}
  $("join").disabled=true; say("Connecting…");
  roomId=invited?parts[0]:token();
  peer=new Peer(returning?(returning.host?returning.hostId:returning.guestId):invited?token():roomId,{debug:0,secure:true});
  peer.on("connection",c=>{if(returning ? !returning.host : invited || !invite) c.close(); else connect(c);});
  peer.on("error",err=>{
    if(returning && err.type==="peer-unavailable") {
      for(const s of links.values()) if(s.stage==="handshake") drop(s);
      return;
    }
    say("Couldn’t connect. Check your connection and ask for a fresh invite if needed.");if($("room").hidden){peer.destroy();$("join").disabled=false;}});
  peer.on("open",()=>{
    if(map) {if(!invited && invite) say("Back online. Keep this map open for the join request.");return;}
    $("setup").hidden=true; $("room").hidden=false; $("invite").hidden=invited || !!returning;
    map=L.map("map").setView([20,0],1);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
    if(returning) callSaved(); else if(invited) connect(peer.connect(roomId,{reliable:true}));
    say(returning?"Opening your saved map…":invited?"Requesting access…":"Choose Add someone to invite a family member.");
    endAt=Date.now()+3600000; refresh();
    timer=setInterval(()=>{
      callSaved();
      if(Date.now()>=endAt) return leave();
      if(invited && Date.now()>Number(parts[3])) { for(const s of links.values()) if(s.stage!=="live") drop(s); }
      if(invite && Date.now()>invite.exp) {for(const s of links.values()) if(s.stage!=="live") drop(s); clearInvite();say("Invite expired. Choose Add someone for a new link.");}
      refresh();
    },5000);
  });
  peer.on("disconnected",()=>{if(!peer.destroyed) say("Signaling disconnected. Start a new map if an invite fails.");});
}
showSaved();
$("invite").onclick=()=>{
  if(invite && Date.now()<invite.exp) {say("Use Send invite link for the current invitation."); return;}
  const exp=Date.now()+TTL; invite={ticket:token(),proof:token(),exp};
  invite.url=mapUrl+"#"+[roomId,invite.ticket,invite.proof,exp].join(".");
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
const gpsOptions={enableHighAccuracy:true,maximumAge:10000,timeout:20000};
function gpsIssue(e) {
  if(e.code===1) return "Location permission is blocked. Allow location for this site in your browser’s settings and check that phone location is on.";
  if(e.code===3) return "The phone is taking longer to find your location.";
  return "The phone could not get a location fix. Check phone location or move closer to a window.";
}
function fromFix(p) {
  return {lat:p.coords.latitude,lon:p.coords.longitude,ts:p.timestamp};
}
$("locate").onclick=()=>{
  if(sharing && own) {map.setView([own.lat,own.lon],15);return;}
  if(!navigator.geolocation) { $("gps").textContent="This browser cannot access phone location.";return; }
  const n=++previewSeq;
  $("locate").disabled=true; $("gps").textContent="Finding you on this phone…";
  navigator.geolocation.getCurrentPosition(p=>{
    if(n!==previewSeq) return;
    $("locate").disabled=false;
    if(document.hidden || sharing) return;
    own=fromFix(p); map.setView([own.lat,own.lon],15); centered=true;
    $("gps").textContent="Found you. Only you can see this pin."; refresh();
  },e=>{
    if(n!==previewSeq) return;
    $("locate").disabled=false; $("gps").textContent=gpsIssue(e)+" Tap Find me to try again.";
  },gpsOptions);
};
$("share").onclick=()=>{
  if(sharing) return stopSharing();
  if(!live()) return;
  if(!navigator.geolocation) { $("gps").textContent="This browser cannot access phone location.";return; }
  const n=++seq;
  previewSeq++; own=null; sharing=true; $("locate").disabled=true;
  $("gps").textContent="Waiting for this phone’s location…"; $("share").textContent="Stop sharing"; refresh();
  watch=navigator.geolocation.watchPosition(p=>{
    if(n!==seq || document.hidden) return;
    own=fromFix(p); $("locate").disabled=false;
    for(const s of links.values()) if(s.stage==="live") send(s,{t:"pos",...own});
    $("gps").textContent="Sharing live · accuracy about "+Math.round(p.coords.accuracy)+" m"; refresh();
  },e=>{
    if(n!==seq) return;
    if(e.code===1) stopSharing(gpsIssue(e));
    else $("gps").textContent=gpsIssue(e)+" Still trying while the map is open.";
  },gpsOptions);
};
$("leave").onclick=leave;
document.addEventListener("visibilitychange",()=>{if(document.hidden && sharing) stopSharing("Sharing paused when you left this screen. Tap Share my location to resume.");
  if(!document.hidden && map && peer?.disconnected && !peer.destroyed) peer.reconnect();});
window.addEventListener("pagehide",()=>{stopSharing();if(peer)peer.destroy();});
window.addEventListener("pageshow",e=>{if(e.persisted) location.replace(mapUrl);});
