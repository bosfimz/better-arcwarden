# Arc Warden Pro

переработаное комбо на арк вардена

An Octarine script for Dota 2: Arc Warden and the Tempest Double, each controlled on its own.

The keys are unbound at first: bind **Arc combo key**, **Auto push key** and **Smart teleport key** on
the script's page (Heroes → Arc Warden Pro). The script does nothing while your hero is not Arc
Warden.

## Working on it

- The launcher builds this folder whenever a file changes: save, then reload scripts in the client.
  A build that fails keeps the previous one running and shows a notification in the client.
- `Dota2SDK/` holds the SDK's declarations (`.d.ts` only). Everything in them is global: nothing is
  imported from the SDK. `npm run update-sdk` brings them up to date.
- Node.js 20.19 or newer. `npm install` once, then `npm run check`: types,
  lint, circular imports, and that every file is reachable from `index.ts` (an unreachable file is left
  out of the build without a word).

## Layout

- `index.ts` → `src/index.ts`: the entry; every feature is imported there.
- `src/menu.ts`: the script's page in the menu, its tabs and cards and its master switch.
- `src/core/`: what the features share — ordering a unit, neutral camps, queries of the world.
- `src/features/combo.ts`: target selection, items and spells, attacks and kiting.
- `src/features/hero.ts`: the hero's combo key, Pike escape, Dagon finisher, Midas.
- `src/features/tempest-double.ts`: summoning the double, its fights, farming and following.
- `src/features/magnetic-field.ts`: the three modes of Magnetic Field.
- `src/features/omni-dodge.ts`: Magnetic Field against Juggernaut's Omnislash.
- `src/features/combo-dodge.ts`: dodging attacks and skills while the combo key is held.
- `src/features/push.ts`: auto push and farm.
- `src/features/teleport.ts`: smart teleport.
- `src/features/replace-original.ts`: lists the page only on Arc Warden and replaces the built-in one.
- `src/features/overlay.ts`: the labels above units, the target marker and line.
- `scripts_files/translations/`: the menu's words in Russian and Chinese (the key is the English text).
