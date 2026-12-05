"use strict";
const savedPeople = (() => {
  const storageKey = "cookieFamilyPeople1";
  function read() {
    try {
      const list = JSON.parse(localStorage.getItem(storageKey) || "[]");
      return Array.isArray(list) ? list.filter(valid) : [];
    } catch { return []; }
  }
  function valid(p) {
    return p && typeof p.name === "string" && typeof p.host === "boolean" &&
      [p.hostId,p.guestId,p.secret].every(v=>typeof v==="string" && /^[0-9a-f]{32}$/.test(v)) &&
      new Set([p.hostId,p.guestId,p.secret]).size===3;
  }
  function save(p) {
    if (!valid(p)) return false;
    try {
      localStorage.setItem(storageKey, JSON.stringify([...read().filter(x=>x.hostId!==p.hostId),p]));
      return true;
    } catch { return false; }
  }
  function remove(id) {
    localStorage.setItem(storageKey,JSON.stringify(read().filter(p=>p.hostId!==id)));
  }
  // Bind each proof to the sender's role and both fresh connection challenges.
  async function proof(p, host, from, to) {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey("raw",enc.encode(p.secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    const message = JSON.stringify([p.hostId,p.guestId,host,from,to]);
    const bytes = new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode(message)));
    return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
  }
  return {read, valid, save, remove, proof};
})();
