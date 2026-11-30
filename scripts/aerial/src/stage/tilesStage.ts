/**
 * **The tiles stage** (B05 §2.2), `cli/tiles.ts`' body: the preflight (`preflight.ts`' `preflightTiles`)
 * decides, under the campaign's lock; then, and only then:
 *
 * 1. writes one work unit per work tile it cuts (`<scratch>/<campaign>/units/11_<x>_<y>.json`);
 * 2. `--dry-run` stops there: the plan, no upload, no Machine, no row;
 * 3. uploads the manifest to `buildManifestKey` and the catalog snapshot to `inventoryKey`
 *    (`selectUploads`) — the assembler and verify read them from the bucket — unless the campaign is
 *    published from these inputs (nothing to cut; a drifted build manifest is put back) or its
 *    assembler is up reading exactly this selection with every work tile landed (nothing to write);
 * 4. opens the `aerial_tiles` row (scope per §2.6) and runs the rounds (`runTileRounds`): what has
 *    landed is read from the done records — each read only once none of the campaign's work-tile
 *    Machines is up (`spawn.sh drain`) — the rest spawned by `spawn.sh tiles … --drain`, three
 *    rounds. **It beats at least every `ROUND_BEAT_MS`** (core's `AERIAL_TILES_BEAT_MS`, the gap the
 *    console judges the kind by) in every phase: each tick reads what has landed and how many of the
 *    campaign's Machines Fly lists, whether or not anything landed, and says so (*Round 1 · 1,204 of
 *    1,764 landed · 23 Machines up*); a read that fails or is slow still beats, saying so; a
 *    reconcile waiting for an earlier run's Machines beats while it waits; each reconcile flushes;
 * 5. closes the row: succeeded only when every work tile landed; otherwise failed, naming them.
 *
 * Writes, in order: units → [manifest, snapshot] → row open → per round: its list file, its Machines
 * (each Machine writes its own shard) → row close. §2.8 says what an interruption between any two
 * leaves, and how a re-run recovers.
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AERIAL_COUNTS, AERIAL_FIRST_RECONCILE_ROUND } from '@skating/core';
import { withCampaignLock } from '../campaignLock';
import { buildPrefix, scratchPaths } from '../keys';
import { preflightTiles, type TilesPlan } from '../preflight';
import { parseShardDone, type ShardDone } from '../shard';
import { parseStageArgs, type StageArgs } from '../stages';
import { runTileRounds, type TilesBeat, tilesScope, unitFileName } from '../tiles';
import { closeFailed, type StageWorld } from '../world';

const n = (x: number) => x.toLocaleString('en-US');
const machines = (count: number) => `${n(count)} Machine${count === 1 ? '' : 's'}`;

/** A tick's line in the live tail (and the row's beat label), from what it read. */
export function tilesBeatLabel(beat: TilesBeat, workTiles: number): string {
  const up = beat.machinesUp === null ? '' : ` · ${machines(beat.machinesUp)} up`;
  switch (beat.phase) {
    case 'round':
      return `Round ${beat.round} · ${n(beat.landed)} of ${n(workTiles)} landed${up}`;
    case 'unread':
      return beat.why === 'failed'
        ? `Round ${beat.round} · couldn't read the bucket this time${up}`
        : `Round ${beat.round} · still reading the bucket${up}`;
    case 'waiting':
      // Before the first round the Machines waited on are an earlier run's; after a round, its own
      // (a drain that gave up with some still up).
      if (beat.round !== AERIAL_FIRST_RECONCILE_ROUND) {
        return beat.machinesUp === null
          ? `Round ${beat.round} · waiting for its Machines to finish`
          : `Round ${beat.round} · waiting for ${machines(beat.machinesUp)} still up to finish`;
      }
      return beat.machinesUp === null
        ? "Waiting for an earlier run's Machines to finish"
        : `Waiting for ${machines(beat.machinesUp)} from an earlier run to finish`;
  }
}

/** Runs the stage; resolves with the exit status (a refusal throws, having written nothing). */
export async function runTilesStage(argv: readonly string[], world: StageWorld): Promise<number> {
  const args = parseStageArgs(argv, 'tiles');
  return withCampaignLock(world, args.campaign, 'tiles', async () => {
    const plan = await preflightTiles(args, world);
    return tilesBody(args, plan, world);
  });
}

async function tilesBody(args: StageArgs, plan: TilesPlan, world: StageWorld): Promise<number> {
  const { manifest, units } = plan;
  if (plan.kind === 'published') {
    if (plan.repair !== null) {
      await world.bucket(plan.target).upload(plan.repair.local, plan.repair.key);
      world.out(
        `${args.campaign} is already published from these inputs; its build manifest had drifted and is put back (${plan.repair.key})\n`,
      );
    } else if (plan.waiting) {
      world.out(
        `${args.campaign}'s build manifest has drifted from its published one, and its assembler is still up: run the tiles stage again once it has gone, to put it back\n`,
      );
    }
    world.out(
      `${args.campaign} is already published from these inputs: nothing to cut, nothing uploaded\n`,
    );
    return 0;
  }
  const paths = scratchPaths(args.campaign, world.scratch);
  const unitsDir = join(paths.dir, 'units');
  if (plan.kind !== 'attached') {
    rmSync(unitsDir, { recursive: true, force: true });
    mkdirSync(unitsDir, { recursive: true });
    for (const unit of units) {
      writeFileSync(join(unitsDir, unitFileName(unit.workTile)), `${JSON.stringify(unit)}\n`);
    }
  }
  const frames = units.reduce((n, u) => n + u.cells.reduce((m, c) => m + c.frames.length, 0), 0);
  world.out(
    `${units.length} work tiles to cut (${manifest.workTiles.length - units.length} copied), ` +
      `${frames} cell frames; units in ${unitsDir}\n`,
  );
  if (plan.kind === 'dry') return 0;

  const bucket = world.bucket(plan.target);
  if (plan.kind === 'cut') {
    for (const up of plan.uploads) {
      await bucket.upload(up.local, up.key);
      world.out(`uploaded ${up.key}\n`);
    }
  } else {
    world.out(
      `${args.campaign}'s assembler is running from this selection and every work tile has landed: nothing to cut, nothing uploaded\n`,
    );
  }

  const logger = world.row({
    kind: 'aerial_tiles',
    label: `tiles ${args.campaign}${args.pilot ? ` (pilot ${args.pilot})` : ''}`,
    campaignId: args.campaign,
    target: plan.deployment,
    scope: tilesScope(manifest, units),
    // Every beat reaches Convex: the rounds pace their beats themselves (`runTileRounds`, at most
    // one a tick), so the logger's once-a-minute throttle could only drop one and stretch a gap.
    beatMs: 0,
  });
  logger.start();
  logger.count('workTiles', units.length);

  const pilot = args.pilot ?? undefined;
  try {
    const result = await runTileRounds(args.campaign, units, {
      async readDone(workTiles) {
        // One listing-and-copy per read: every done record under the shards prefix.
        const texts = await bucket.doneRecords(`${buildPrefix(args.campaign, pilot)}shards/`);
        const out = new Map<string, ShardDone | null>();
        for (const w of workTiles) {
          const text = texts.get(w);
          let done: ShardDone | null = null;
          if (text !== undefined) {
            try {
              done = parseShardDone(JSON.parse(text));
            } catch (e) {
              world.err(`${w}: unreadable done record (${(e as Error).message})\n`);
            }
          }
          out.set(w, done);
        }
        return out;
      },
      // **Nothing is called landed while a worker of the campaign is up** (PR #188's ninth review):
      // an earlier selection's worker, detached when the laptop lost its stage, keeps the old done
      // record until the end of its cut and then replaces the shard. Every reconcile waits for them
      // first — before the first, so the done records it reads are the ones that stay — and a wait
      // that gives up fails the stage rather than reporting success over a live worker.
      async settle() {
        const status = await world.launch.drain(args.campaign);
        if (status !== 0) {
          throw new Error(
            `spawn.sh drain exited ${status}: ${args.campaign}'s work-tile Machines are still up (or can't be listed), and a worker replaces its shard when it finishes — nothing is called landed while one runs; run the stage again once \`fly machine list --app skating-imagery\` shows none`,
          );
        }
      },
      async spawn(workTiles, round) {
        const list = join(paths.dir, `round-${round}.txt`);
        writeFileSync(list, `${workTiles.join('\n')}\n`);
        world.out(`round ${round}: spawning ${workTiles.length} work tiles\n`);
        const status = await world.launch.tiles(args.campaign, unitsDir, list);
        if (status !== 0) throw new Error(`spawn.sh exited ${status}`);
      },
      // The campaign's work-tile Machines as Fly lists them (`spawn.sh status`, read-only): this
      // build's, and any an earlier run left up. A listing that fails sets nothing.
      machinesUp: async () => (await world.fly.live(args.campaign)).workTiles.length,
      onRound(round) {
        logger.count(AERIAL_COUNTS.round, round);
      },
      onBeat(beat) {
        // The count and its own time, only from a listing that answered: a failed one leaves both
        // as they were while the beat moves the row's heartbeat on, so the page times the count by
        // `machinesUpAt`, never by the heartbeat.
        if (beat.machinesUp !== null && beat.machinesUpAt !== null) {
          logger.count(AERIAL_COUNTS.machinesUp, beat.machinesUp);
          logger.count(AERIAL_COUNTS.machinesUpAt, beat.machinesUpAt);
        }
        if (beat.phase === 'round') {
          world.out(
            `during round ${beat.round}: ${beat.landed} landed, ${beat.outstanding} outstanding\n`,
          );
          logger.count('landed', beat.landed);
          logger.count('outstanding', beat.outstanding);
        }
        logger.beat(tilesBeatLabel(beat, units.length));
      },
      onReconcile(round, landed, outstanding) {
        world.out(`after round ${round}: ${landed} landed, ${outstanding} outstanding\n`);
        logger.count('landed', landed);
        logger.count('outstanding', outstanding);
        logger.flush();
      },
    });
    logger.count('rounds', result.rounds);
    for (const w of result.failed) {
      logger.fail({
        stage: 'tiles',
        key: w,
        reason: 'no done record with the manifest’s input hash',
      });
    }
    if (result.failed.length > 0) {
      const msg = `${result.failed.length} work tiles never landed: ${result.failed.join(', ')}`;
      world.err(`${msg}\nread a Machine's log: fly logs --app skating-imagery\n`);
      logger.failed(new Error(msg));
      return 1;
    }
    logger.succeed([`${result.landed.length} work tiles landed in ${result.rounds} rounds`]);
    return 0;
  } catch (e) {
    closeFailed(logger, e);
    throw e;
  }
}
