import { type Actor, doubleActor, heroActor } from "../core/actor"
import { pointToward } from "../core/world"
import { MainCard } from "../menu"
import { isDodging, isDomeReserved } from "./omni-dodge"

const enum EFieldMode {
	Auto,
	Alternate,
	Overlap
}

/** A field with less than this left, seconds, counts as gone: the next one is laid over it. */
const REFRESH = 0.4
/** How long after a field cast no other is ordered, ms. */
const PENDING = 600
/** How long the hero stands still for the first dome of a pair to appear, ms. */
const HOLD = 700
/** How much farther apart than two radii the two centres of a double dome are put. */
const GAP = 8
/** How far inside the second dome's edge the hero is left at least. */
const MARGIN = 4
/** An enemy this close that attacks in melee asks for an offset dome even with no partner. */
const MELEE_THREAT = 450
/** How close to the threat the original is for the double to guard it rather than itself. */
const GUARD_RANGE = 900

const mode = MainCard.AddDropdown(
	"Magnetic Field mode",
	["Auto", "Alternate", "Overlap"],
	EFieldMode.Auto,
	"Auto lays a double dome in a fight when the Tempest Double can add the second one; Alternate refreshes one field after another; Overlap always builds the double dome",
	4
)

const pending = new GameSleeper()
const spot = new Vector3()
const center = new Vector3()

function fieldOf(unit: Nullable<Unit>): Nullable<arc_warden_magnetic_field> {
	return unit?.GetAbilityByClass(arc_warden_magnetic_field)
}

/**
 * Whether `actor`'s field stands with more than `minRemaining` seconds left and takes `unit` in;
 * its centre goes to `center`.
 */
function standsOver(actor: Actor, unit: Unit, minRemaining: number): boolean {
	const field = fieldOf(actor.unit)
	const thinker = field?.Field
	const parent = thinker?.Parent
	if (
		field === undefined ||
		thinker === undefined ||
		parent === undefined ||
		thinker.DieTime - GameState.RawGameTime <= minRemaining ||
		unit.Position.Distance2D(parent.Position) > field.TakesWithin(unit)
	) {
		return false
	}
	center.CopyFrom(parent.Position)
	return true
}

function covering(unit: Unit, minRemaining: number): number {
	return (
		Number(standsOver(heroActor, unit, minRemaining)) +
		Number(standsOver(doubleActor, unit, minRemaining))
	)
}

/** Whether `actor` can lay a field on `unit` now. */
function canCover(actor: Actor, unit: Unit): boolean {
	const field = fieldOf(actor.unit)
	return (
		actor.unit !== undefined &&
		!(actor === heroActor && isDomeReserved()) &&
		actor.Ready(field) &&
		actor.unit.Position.Distance2D(unit.Position) <= field.CastRange
	)
}

/**
 * Whether `unit` should not walk: two domes overlap over it, or one does and the second is about
 * to be laid - walking off would leave nothing to overlap with.
 */
export function isSheltered(unit: Unit): boolean {
	if (unit === heroActor.unit && pending.Sleeping("hold")) {
		return true
	}
	const count = covering(unit, 0)
	if (count >= 2) {
		return true
	}
	return (
		count === 1 &&
		mode.SelectedID !== EFieldMode.Alternate &&
		(canCover(heroActor, unit) || canCover(doubleActor, unit))
	)
}

/**
 * Lays `actor`'s field if the chosen mode asks for one now. `threat` is the enemy it protects
 * against; none while farming.
 *
 * A double dome: the hero stands at the edge of two fields whose centres are just over two radii
 * apart, so no attacker is within a radius of both and every attack is evaded by one of them.
 */
export function useField(actor: Actor, threat?: Unit): boolean {
	const unit = actor.unit
	const field = fieldOf(unit)
	if (
		isDodging() ||
		(actor === heroActor && isDomeReserved()) ||
		unit === undefined ||
		!actor.Ready(field) ||
		pending.Sleeping("field")
	) {
		return false
	}
	// The original is guarded when it is in the same fight; while farming a unit guards itself.
	const original = heroActor.unit
	const guardOriginal =
		threat !== undefined &&
		original !== undefined &&
		original.IsAlive &&
		original.Position.Distance2D(threat.Position) <= GUARD_RANGE &&
		unit.Position.Distance2D(original.Position) <= field.CastRange
	const protectee = guardOriginal ? original : unit

	const partner = actor === heroActor ? doubleActor : heroActor
	const hasFirst = standsOver(partner, protectee, REFRESH)
	const wanted = mode.SelectedID as EFieldMode
	const paired =
		threat !== undefined &&
		(wanted === EFieldMode.Overlap ||
			(wanted === EFieldMode.Auto &&
				(hasFirst ||
					canCover(partner, protectee) ||
					(!threat.IsRanged &&
						protectee.Position.Distance2D(threat.Position) <= MELEE_THREAT))))

	spot.CopyFrom(protectee.Position)
	if (!paired) {
		if (covering(protectee, REFRESH) > 0) {
			return false
		}
	} else if (standsOver(partner, protectee, REFRESH)) {
		// The second dome goes across the hero from the first, as far as two radii ask.
		const first = protectee.Position.Distance2D(center)
		const reach = field.AOERadius + protectee.HullRadius - MARGIN
		const offset = Math.min(Math.max(field.AOERadius * 2 - first + GAP, 0), reach)
		if (first > protectee.HullRadius) {
			pointToward(spot, protectee.Position, center, -offset)
		} else {
			pointToward(spot, protectee.Position, threat.Position, offset)
		}
	} else {
		if (covering(protectee, REFRESH) > 0) {
			return false
		}
		// The first goes away from the threat, which is then outside it even on its own.
		const offset = field.AOERadius + protectee.HullRadius / 2
		pointToward(spot, protectee.Position, threat.Position, -offset)
	}
	if (unit.Position.Distance2D(spot) > field.CastRange || !actor.Cast(field, spot)) {
		return false
	}
	pending.Sleep(PENDING, "field")
	if (paired && protectee === original) {
		pending.Sleep(HOLD, "hold")
	}
	return true
}

EventsSDK.on("GameEnded", () => pending.FullReset())
