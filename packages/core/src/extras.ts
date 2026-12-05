// @foliage/core/extras: the add-on kinds and features, kept out of the base runtime so a page that shows a tree does
// not download them. Rocks, logs and mushrooms (rock.ts, log.ts, fungus.ts), leaf litter (litter.ts), palms, bamboo
// and cacti (palm.ts, bamboo.ts, succulent.ts), and epiphytes (vine.ts: moss cushions, hanging moss, climbers).
// Importing this module registers them all with the base's grow() and schema (a side effect, done once however often
// it is imported); useExtras() does the same on purpose, for bundlers that drop side-effect imports and for tests.
import { registerEpiphytes, registerGrower, registerSchema, mossAmount, type Grower, type Kind } from './index';
import { EXTRA_STRUCTURE, EXTRA_SURFACE } from './recipe-extras';
import { growPalm } from './palm';
import { growBamboo } from './bamboo';
import { growSucculent } from './succulent';
import { growLitter } from './litter';
import { growRock } from './rock';
import { growLog } from './log';
import { growFungus } from './fungus';
import { growEpiphytes } from './vine';
import { growVine } from './vine-kind';
import { growAquatic } from './aquatic';
import { treeAddOn } from './tree';
import { collarCreases, netMains, netPocket, rootNet, rosettes, smokePlume, stilts } from './tree-extras';
import { fallen } from './fallen';
import type { AquaticStructure, BambooStructure, FungusStructure, LitterStructure, LogStructure, PalmStructure, RockStructure, SucculentStructure, VineStructure } from './recipe';

export { surfacePoints, type SurfacePoint } from './attach';
export { bracketsOn } from './fungus';
export { catenary, hostSurface } from './vine';
export { EXTRA_STRUCTURE, EXTRA_SURFACE } from './recipe-extras';
// (sea life placed on a rock by its tide bands, T-981)
export { tideBand, dressRock, tideBelt, BELT_GROUPS, WALL_SHARE, curl, patchOf, TIDE_PLANTS, type TideGroup, type DressPlant, type DressOptions, type Placement } from './tide';

// Each add-on kind's generator, with the season and age handling grow() used to do inline (a recipe's structure is
// typed per kind; the casts say which kind each one is).
const GROWERS: Record<string, Grower> = {
  // (rocks, logs and mushrooms: no season, and age only shrinks a mushroom)
  rock: (r, detail, rng) => growRock(r.structure as RockStructure, detail, rng),
  log: (r, detail, rng) => growLog(r.structure as LogStructure, detail, rng, mossAmount(r)),
  fungus: (r, detail, rng, _s, young) => { const s = r.structure as FungusStructure; return growFungus({ ...s, capSize: s.capSize * young(0.3, 1) }, detail, rng); },
  // (fallen leaves: the season browns them; litter has no age)
  litter: (r, detail, rng, season) => growLitter(r.structure as LitterStructure, r.foliage, detail, rng, season),
  // (palms, bamboo and cacti: evergreen, so no season; a young one is smaller)
  palm: (r, detail, rng, _s, young) => { const s = r.structure as PalmStructure; return growPalm({ ...s, height: s.height * young(0.1, 1), frondLength: s.frondLength * young(0.3, 1) }, r.foliage, detail, rng); },
  bamboo: (r, detail, rng, _s, young) => { const s = r.structure as BambooStructure; return growBamboo({ ...s, height: s.height * young(0.1, 1) }, r.foliage, detail, rng); },
  succulent: (r, detail, rng, _s, young) => { const s = r.structure as SucculentStructure; return growSucculent({ ...s, height: s.height * young(0.2, 1) }, r.foliage, detail, rng); },
  // (vines: climbers on an invisible support of their own; the season turns a creeper's leaves, a young one is shorter)
  vine: (r, detail, rng, season, young) => growVine(r.structure as VineStructure, r, detail, rng, season, young(0.25, 1)),
  // (underwater plants and coral: no season; a young one is shorter)
  aquatic: (r, detail, rng, _s, young) => { const s = r.structure as AquaticStructure; return growAquatic({ ...s, height: s.height * young(0.2, 1) }, r.foliage, detail, rng); },
};

/** Registers every add-on kind and the epiphytes with the base runtime. Harmless to call more than once. */
export function useExtras() {
  for (const kind of Object.keys(EXTRA_STRUCTURE) as Kind[]) {
    registerSchema(kind, EXTRA_STRUCTURE[kind]!, EXTRA_SURFACE[kind]);
    registerGrower(kind, GROWERS[kind]);
  }
  registerEpiphytes(growEpiphytes);
  // (the tree features few plants use: root net, stilt roots, rosettes, smoke plumes; T-922)
  Object.assign(treeAddOn, { net: rootNet, netMains, collarCreases, netPocket, stilts, rosettes, smokePlume });
  // (a windthrown tree, structure.fallen; T-933)
  treeAddOn.fallen = fallen;
}

useExtras();
