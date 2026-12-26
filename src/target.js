'use strict';
/*
 * Understands everything you can paste into the Game box and turns it into what the Roblox Player
 * accepts. Shared by the main process and the interface.
 *
 *   920587237                                        place ID
 *   roblox.com/games/920587237/Name                  game page
 *   roblox.com/games/920587237/x?privateServerLinkCode=…   private server
 *   roblox.com/games/start?placeId=…&launchData=…    deep link
 *   roblox.com/share?code=…&type=Server              share link
 *   roblox://…  /  roblox-player:…                   passed through untouched
 */
(function (root) {
  const KEEP = ['gameInstanceId', 'accessCode', 'linkCode', 'launchData', 'reservedServerAccessCode'];

  /** → { kind: 'app'|'place'|'private'|'share'|'uri'|'bad', placeId?, arg } */
  function parseTarget(input) {
    const s = String(input == null ? '' : input).trim();
    if (!s) return { kind: 'app', arg: null };
    if (/^roblox(-player)?:/i.test(s)) {
      const m = /placeId(?:=|%3D)(\d+)/i.exec(s);
      return { kind: 'uri', placeId: m ? m[1] : null, arg: s };
    }
    if (/^\d{3,20}$/.test(s)) return place(s, new URLSearchParams());
    let url;
    try { url = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { return { kind: 'bad' }; }
    if (!/(^|\.)roblox\.com$/i.test(url.hostname)) return { kind: 'bad' };
    const q = url.searchParams;
    if (/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?share(-links)?\/?$/i.test(url.pathname)) {
      const code = q.get('code'), type = q.get('type') || 'Server';
      if (!code || !/^[\w-]+$/.test(code) || !/^\w+$/.test(type)) return { kind: 'bad' };
      return { kind: 'share', arg: `roblox://navigation/share_links?code=${code}&type=${type}` };
    }
    const m = /\/games\/(\d+)/i.exec(url.pathname);
    const id = m ? m[1] : q.get('placeId');
    return id && /^\d+$/.test(id) ? place(id, q) : { kind: 'bad' };
  }

  function place(id, q) {
    const out = new URLSearchParams({ placeId: id });
    const priv = q.get('privateServerLinkCode');
    if (priv) out.set('linkCode', priv);
    for (const k of KEEP) if (q.get(k)) out.set(k, q.get(k));
    const kind = out.get('linkCode') || out.get('accessCode') ? 'private' : 'place';
    return { kind, placeId: id, arg: 'roblox://experiences/start?' + out.toString().replace(/\+/g, '%20') };
  }

  const api = { parseTarget };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlowerTarget = api;
})(typeof window === 'undefined' ? globalThis : window);
