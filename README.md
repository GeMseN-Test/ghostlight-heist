# GHOSTLIGHT — Steal the Relic, Vanish Unseen: 3 Floors, 9 Flashlight Guards, 4 Cameras, 3 Pivot Walls, 1 Ghost Rating

[![make.fun](https://make.fun/badge/best-stealth-game-20261216-1200.svg)](https://make.fun/bounty/best-stealth-game-20261216-1200)
[![entry](https://make.fun/badge/best-stealth-game-20261216-1200/GeMseN-Test/ghostlight-heist.svg)](https://make.fun/bounty/best-stealth-game-20261216-1200)
[![rank](https://make.fun/badge/best-stealth-game-20261216-1200/GeMseN-Test/ghostlight-heist/rank.svg)](https://make.fun/bounty/best-stealth-game-20261216-1200)
[![reward](https://make.fun/badge/best-stealth-game-20261216-1200/GeMseN-Test/ghostlight-heist/reward.svg)](https://make.fun/bounty/best-stealth-game-20261216-1200)

A noir top-down stealth heist that runs offline in a desktop browser. You are the
thief — wide-brim hat, mask, red scarf — sneaking past uniformed guards with
peaked caps and flashlights in hand, every character drawn and animated in
code with a clear facing direction and walk cycle. Three floors of one dark
building, one glowing relic per floor, and an exit that only opens once the
relic is in your bag. Guards sweep the rooms with flashlight cones that are
clipped by walls and turn amber, then red, as their suspicion meter fills.
Wall-mounted CCTV cameras — bracket, housing, hooded lens, blinking red
LED — sweep fixed arcs, and being spotted by a guard or a camera sets off
a repeating two-tone alarm (M mutes everything, alarm included). Running
is loud — your noise ring is drawn on the floor — sneaking is silent and
crouched. Throw spinning gold coins with the mouse to
pull a guard's eyes where you want them, kill lamps to carve dark routes, and
watch your eye meter: it tells you exactly how visible you are. Finish a
floor never spotted for the Ghost rating. A how-to-play card opens the game
(goal, every control, cone and meter meanings, with the thief and guard
labelled) and reopens any time with H or the HELP button; context prompts
teach E exactly when a lamp or pivot wall is in reach.

## Play

Open `game/index.html` in desktop Chrome, or serve the folder:

    node serve.ts        # then open http://localhost:8080

No network, no build step, no library. Every file the game loads is under `game/`.

## Controls

- WASD / arrow keys — move (running is loud, guards hear the ring)
- Hold Shift — sneak (slow, silent, harder to see)
- Mouse aim + click / Space — throw a coin to distract guards
- E — swing a pivot wall by its brass hinge, or switch a nearby lamp off/on
- R — restart the floor, P — pause, M — mute, H / HELP button — how-to-play card

## What is inside

- 3 hand-built floors, 9 patrolling flashlight guards, 4 rotating cameras
- Vision cones clipped by walls, gradual suspicion with last-seen investigation
- Patrol pause-and-look with a next-direction tell before each turn
- Noise rings, coin distractions, switchable lamps, light/dark eye meter
- 3 hinged pivot walls: swing cover 90 degrees, dashed outline shows where it lands
- Ghost / Shadow / Seen rating per floor, timer, coins and alerts counted
- Original art and sound, drawn and synthesized in code (WebAudio, no assets)

## Handing in

`main.ts` (Node 22) copies `game/` and `screenshots/` to `/output` and writes
`/output/dossier.json` with `buildDossier` from `vendor/makefun-game.ts`.
Outside the grader: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts`.

Built for [Make the best stealth game](https://make.fun/bounty/best-stealth-game-20261216-1200) on make.fun.
MIT licensed — see LICENSE.
