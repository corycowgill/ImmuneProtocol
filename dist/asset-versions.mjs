// Versions of rebuilt art that keeps its file path. The offline cache (sw.js) serves models and
// pictures from its own copy first and rechecks them only once a day, so a rebuilt file at the same
// path would keep showing the old one; a new `?v=` query is a new file to the cache. Give an entry
// a new version whenever that asset is rebuilt, then run `node tools/assets/versions.mjs`:
// server/asset-versions.test.mjs fails when a file changed and its address did not.
export const ASSET_VERSIONS = Object.freeze({
  // The enemy soldier, regenerated with Meshy (tools/suits/build_soldier.sh): model and portrait.
  // meshy-3: repacked (tools/assets/repack.mjs), as are all others that say so.
  nanonaut: 'meshy-3',
  // The co-op suits (tools/suits/build_v2.sh), with their 4K copies.
  suits: 'meshy-2',
  // The weapon bodies (tools/weapons/build_weapons.py)...
  weapons: 'chamfer-2',
  // ...and their weathering atlases, rebaked with the grime channel the weathering shader reads
  // (weapon-skins.mjs).
  weathering: 'chamfer-1',
  // The Thrombus Titan, sculpted again as a packed clot in fibrin (tools/enemies/build_bosses.py).
  'boss-thrombus': 'clot-1',
  'boss-nanobot': 'packed-1',
  'rogue-bot': 'packed-1',
  crawler: 'packed-1',
  drone: 'packed-1',
});

// '?v=<version>' for an enemy type's model or portrait, or '' when it has never been rebuilt.
export const versionQuery = id => ASSET_VERSIONS[id] ? '?v=' + ASSET_VERSIONS[id] : '';
