# Armory navigation review

## What the shooter menus teach

| Reference | How setup works | Decision for Immune Protocol |
| --- | --- | --- |
| [Black Ops 6 weapons and loadouts](https://www.callofduty.com/guides/blackops6/pre-game/call-of-duty-guides-black-ops-6-multiplayer-pre-game-weapons-and-loadouts) | Preset loadouts let players start quickly. Custom loadouts organize primary and secondary weapons alongside other equipment. Gunsmith groups attachments by the part they change. | Start with the player's saved kit already selected. Show both guns, the companion and the sealer before asking which barrel to change. |
| [Modern Warfare III weapons and loadouts](https://www.callofduty.com/guides/multiplayer-pre-game/call-of-duty-modern-warfare-III-campaign-play-guides-weapons-loadouts) | Select a weapon in a custom loadout, then open Gunsmith. Stat bars communicate direction, detailed values quantify the tradeoff, and the firing range lets players try a build. | Carry the selected slot into Gunsmith. Keep pictures, gains and losses next to the part. Bring changed values to the front and offer the entire stat sheet on one button. Practice remains accessible through deployment. |
| [Battlefield 2042 tips, Leveraging your Loadouts](https://www.ea.com/games/battlefield/battlefield-2042/tips-and-tricks) | Saved loadouts group equipment for different situations. Swapping a loadout during a round makes the current kit important at a glance. | Keep each weapon's saved parts when switching slots. Label a weapon already carried in the other slot and explain the swap. Retain the game's between-mission editing rule. |
| [Halo Infinite multiplayer reveal](https://www.halowaypoint.com/news/halo-infinite-multiplayer-reveal) | The Armor Hall organizes appearance by individual pieces. Weapons also have their own customization. | Keep finishes and decals separate from mechanical attachments. Show how to earn locked rewards. Keep stat comparisons for charms because some affect handling. |

## Interaction plan and checks

1. Open on Primary in Loadout. Switch slots without exiting the current mode. Changing mode or category focuses the equipped option and reveals it in the list.
2. Browse up and down. Left and right cycle categories, or slots in Loadout. Focus previews a candidate. Select equips it immediately. The check stays on the equipped item until then.
3. Inspect the model by dragging or using the right stick. Open Stats to compare all values. Back closes Stats, then returns from editing to Loadout, then exits. Done exits directly.
4. Reset applies only to the selected item's parts and finishes. The default confirmation action is Cancel.
5. During play, show the mapped switch button on the other weapon and a reload hint on low or empty magazines. Keep companion status clear of ammo warnings.

Exercise the layout and input rules with `node server/ui-core.test.mjs`. For a visual check, run `node tools/performance/serve.mjs` and use `/__ui?screen=armory`. Check wide, portrait and short landscape screens. Verify that changing a part survives reopening and that canceling Reset preserves it.
