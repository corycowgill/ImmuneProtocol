// Versions of rebuilt art that keeps its file path. The offline cache (sw.js) serves models and
// pictures from its own copy first and rechecks them only once a day, so a rebuilt file at the same
// path would keep showing the old one; a new `?v=` query is a new file to the cache. Bump an entry
// whenever that asset is rebuilt. (The co-op suits have their own, SUIT_ASSET_VERSION in suits.mjs.)
export const ASSET_VERSIONS = Object.freeze({
  // The enemy soldier, regenerated with Meshy (tools/suits/build_soldier.sh): model and portrait.
  nanonaut: 'meshy-2',
  // The weapon bodies and their weathering atlases (tools/weapons/build_weapons.py), rebaked with
  // the grime channel the weathering shader reads (weapon-skins.mjs).
  weapons: 'chamfer-1',
  // The Thrombus Titan, sculpted again as a packed clot in fibrin (tools/enemies/build_bosses.py).
  'boss-thrombus': 'clot-1',
});

// '?v=<version>' for an enemy type's model or portrait, or '' when it has never been rebuilt.
export const versionQuery = id => ASSET_VERSIONS[id] ? '?v=' + ASSET_VERSIONS[id] : '';
