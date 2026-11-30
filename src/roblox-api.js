'use strict';
/* Public, sign-in-free Roblox web APIs: user lookup, game details and thumbnails. */
const net = require('./net');

const cache = new Map();
const cached = async (key, ttl, fn) => {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
};

async function user(username) {
  const name = String(username || '').trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) throw new Error('That isn\'t a valid Roblox username.');
  const r = await net.postJson('https://users.roblox.com/v1/usernames/users', { usernames: [name], excludeBannedUsers: true });
  const u = r && r.data && r.data[0];
  if (!u) throw new Error(`No Roblox user called ${name}.`);
  return { id: u.id, name: u.name, displayName: u.displayName || u.name, headshot: await headshot(u.id).catch(() => '') };
}

async function headshot(userId) {
  return cached('hs' + userId, 30 * 60e3, async () => {
    const r = await net.getJson(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${userId}&size=150x150&format=Png&isCircular=false`);
    return (r.data && r.data[0] && r.data[0].imageUrl) || '';
  });
}

/** Everything needed to show a game: name, creator, icon, live player count. */
async function game(placeId) {
  const id = String(placeId).replace(/\D/g, '');
  if (!id) throw new Error('Not a place ID.');
  return cached('g' + id, 5 * 60e3, async () => {
    const { universeId } = await net.getJson(`https://apis.roblox.com/universes/v1/places/${id}/universe`);
    if (!universeId) throw new Error('That game doesn\'t exist or is private.');
    const [info, icon] = await Promise.all([
      net.getJson(`https://games.roblox.com/v1/games?universeIds=${universeId}`),
      net.getJson(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${universeId}&size=256x256&format=Png&isCircular=false`).catch(() => ({ data: [] })),
    ]);
    const g = (info.data && info.data[0]) || {};
    return {
      placeId: Number(id),
      universeId,
      name: g.name || `Place ${id}`,
      creator: (g.creator && g.creator.name) || '',
      playing: g.playing || 0,
      icon: (icon.data && icon.data[0] && icon.data[0].imageUrl) || '',
    };
  });
}

/** Accepts a game URL, a share link's placeId, or a bare number. */
function parsePlace(input) {
  const s = String(input || '').trim();
  if (/^\d{3,20}$/.test(s)) return s;
  const m = /roblox\.com\/(?:[a-z]{2}\/)?games\/(\d+)/i.exec(s) || /[?&]placeId=(\d+)/i.exec(s);
  return m ? m[1] : null;
}

module.exports = { user, headshot, game, parsePlace };
