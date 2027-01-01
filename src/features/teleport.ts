import { type Actor, canAct, doubleActor, heroActor } from "../core/actor"
import { arcHero, enemyHeroNear, isRunning, pointToward, walkTime } from "../core/world"
import {
	CloneComboDistance,
	CloneComboKey,
	CloneMore,
	State,
	TeleportCard,
	TeleportMore
} from "../menu"
import { isComboHeld } from "./hero"
import { laneFront, pushObjective } from "./push"

const enum ETeleportMode {
	Auto,
	Cursor,
	Top,
	Mid,
	Bot
}

const TELEPORT = "modifier_teleporting"
/** A teleport has to save this many seconds over walking to be worth it. */
const WORTH = 2

const key = TeleportCard.AddKeybind(
	"Smart teleport key",
	"",
	"Teleports the selected unit: your hero or the Tempest Double",
	1
)
const mode = TeleportCard.AddDropdown(
	"Teleport destination",
	["Auto", "At cursor", "Top", "Mid", "Bot"],
	ETeleportMode.Auto,
	"",
	2
)
const safeRadius = TeleportMore.AddSlider(
	"Teleport enemy check radius",
	900,
	0,
	2000,
	0,
	"Does not teleport to a spot with a visible enemy hero this close"
)
/** A visible enemy hero this close keeps the double from starting a teleport. */
const ENEMY_NEAR = 1200

const noTpBefore = CloneMore.AddSlider(
	"No double teleport before minute",
	15,
	0,
	40,
	0,
	"The Tempest Double does not teleport on its own until the match clock reaches this minute"
)
const leaveSeconds = CloneMore.AddSlider(
	"Teleport the double in its last seconds",
	10,
	1,
	30,
	0,
	"After that minute, the double teleports to a lane when at most this many seconds of it remain, and not while an enemy hero is within 1200 range"
)
const autoUse = TeleportMore.AddToggle(
	"Teleport while auto pushing",
	true,
	"The double teleports to a lane on its own after the set minute, in its last seconds, when that is much faster than walking, and not while an enemy hero is close"
)

const cancel = TeleportMore.AddToggle(
	"Cancel teleport into danger",
	true,
	"Breaks the channel when its destination dies or enemies come to it, and casts again if the scroll is ready"
)

/** A teleport of ours under way: where it lands and where it was headed. */
interface Journey {
	destination: Nullable<Unit>
	readonly goal: Vector3
}

/**
 * Game time until which a double's teleport still counts as the player's key.
 * The channel buff is not on yet for a moment after the cast.
 */
const manualUntil = new Map<Actor, number>()

const journeys = new Map<Actor, Journey>()
/** Goals of broken teleports, waiting for their unit to be free. */
const replan = new Map<Actor, Vector3>()
const landing = new Vector3()
const bestLanding = new Vector3()
const goalPoint = new Vector3()

let requested = false
key.OnPressed(() => {
	requested = State.value && arcHero() !== undefined
})

function findScroll(unit: Unit): Nullable<item_tpscroll> {
	const slots = unit.TotalItems
	for (let i = 0, end = slots.length; i < end; i++) {
		const item = slots[i]
		if (item instanceof item_tpscroll) {
			return item
		}
	}
	return undefined
}

function isThreatened(position: Vector3): boolean {
	return safeRadius.value > 0 && enemyHeroNear(position, safeRadius.value) !== undefined
}

/** Seconds the Tempest Double still has. Undefined when the game shows no lifetime on it. */
function secondsLeft(unit: Unit): number | undefined {
	const life = unit.LifetimeModifier
	if (life !== undefined && life.RemainingTime > 0) {
		return life.RemainingTime
	}
	let best = Number.POSITIVE_INFINITY
	const buffs = unit.Buffs
	for (let i = 0, end = buffs.length; i < end; i++) {
		const buff = buffs[i]
		if (!buff.GivesLifetime) {
			continue
		}
		const left = buff.RemainingTime
		if (left > 0 && left < best) {
			best = left
		}
	}
	return best === Number.POSITIVE_INFINITY ? undefined : best
}

/**
 * The double may teleport on its own only past the set minute, in its last seconds, and with no
 * enemy hero close to it.
 */
export function doubleMayTeleport(unit: Unit): boolean {
	if ((GameRules?.GameTime ?? 0) < noTpBefore.value * 60) {
		return false
	}
	const left = secondsLeft(unit)
	if (left === undefined || left > leaveSeconds.value) {
		return false
	}
	return enemyHeroNear(unit.Position, ENEMY_NEAR) === undefined
}

/**
 * Teleports to the allied building or creep that lands nearest `goal`. With `onlyIfWorth`, not
 * when walking is about as fast or the unit would not live long enough after it.
 * `manual` marks a teleport the player asked for with the key.
 */
export function teleportToward(
	actor: Actor,
	goal: Vector3,
	onlyIfWorth: boolean,
	lifetime = Number.MAX_VALUE,
	manual = false
): boolean {
	const unit = actor.unit
	if (unit === undefined) {
		return false
	}
	const scroll = findScroll(unit)
	if (scroll === undefined || !actor.Ready(scroll)) {
		return false
	}
	// A walk no longer than the channel itself is never worth it: no landing spot is looked for.
	if (onlyIfWorth && walkTime(unit, goal) <= scroll.ChannelTimeFor(unit) + WORTH) {
		return false
	}
	let destination: Nullable<Unit>
	let best = Number.MAX_VALUE
	const units = EntityManager.GetEntitiesByClass(Unit)
	for (let i = 0, end = units.length; i < end; i++) {
		const other = units[i]
		if (
			(!other.IsBuilding && !other.IsCreep) ||
			other.IsEnemy() ||
			!other.IsAlive ||
			!scroll.LandsOn(other, unit) ||
			isThreatened(other.Position)
		) {
			continue
		}
		const reach = Math.min(scroll.MaxLanding, other.Position.Distance2D(goal))
		pointToward(landing, other.Position, goal, reach)
		const distance = landing.Distance2D(goal)
		if (distance < best) {
			best = distance
			destination = other
			bestLanding.CopyFrom(landing)
		}
	}
	if (destination === undefined) {
		return false
	}
	if (onlyIfWorth) {
		const channel = scroll.ChannelTimeFor(unit)
		const total = channel + best / Math.max(unit.MoveSpeed, 1)
		if (total + WORTH > walkTime(unit, goal) || channel + 2 > lifetime) {
			return false
		}
	}
	if (!actor.Cast(scroll, bestLanding)) {
		return false
	}
	if (manual) {
		manualUntil.set(actor, GameState.RawGameTime + 2)
	} else {
		manualUntil.delete(actor)
	}
	let journey = journeys.get(actor)
	if (journey === undefined) {
		journey = { destination: undefined, goal: new Vector3() }
		journeys.set(actor, journey)
	}
	journey.destination = destination
	journey.goal.CopyFrom(goal)
	actor.status = "Teleport"
	return true
}

export function autoTeleport(actor: Actor, goal: Vector3, lifetime: number): boolean {
	const unit = actor.unit
	if (
		!autoUse.value ||
		(actor === doubleActor && (unit === undefined || !doubleMayTeleport(unit)))
	) {
		return false
	}
	return teleportToward(actor, goal, true, lifetime)
}

/** Breaks a channel whose destination died or filled with enemies, and picks another. */
function watch(actor: Actor): void {
	const unit = actor.unit
	const journey = journeys.get(actor)
	const destination = journey?.destination
	if (
		!cancel.value ||
		unit === undefined ||
		journey === undefined ||
		destination === undefined ||
		!unit.HasBuffByName(TELEPORT)
	) {
		return
	}
	if (destination.IsAlive && !isThreatened(destination.Position)) {
		return
	}
	journey.destination = undefined
	actor.Stop()
	// The same goal is planned anew, once the unit is free and if the scroll can be cast again.
	replan.set(actor, journey.goal)
}

function goalFor(unit: Unit, out: Vector3): boolean {
	switch (mode.SelectedID as ETeleportMode) {
		case ETeleportMode.Cursor:
			out.CopyFrom(InputManager.CursorOnWorld)
			return out.IsValid
		case ETeleportMode.Top:
			return laneFront(MapArea.Top, out)
		case ETeleportMode.Mid:
			return laneFront(MapArea.Middle, out)
		case ETeleportMode.Bot:
			return laneFront(MapArea.Bottom, out)
		default:
			return pushObjective(unit, out)
	}
}

function answerKey(): void {
	const double = doubleActor.unit
	const actor =
		double !== undefined && InputManager.SelectedUnit === double
			? doubleActor
			: heroActor
	const unit = actor.unit
	if (unit === undefined || !unit.IsAlive) {
		requested = false
		return
	}
	// Waits out a cast or a stun, then orders once.
	if (!canAct(unit) || actor.IsCasting) {
		return
	}
	requested = false
	if (goalFor(unit, goalPoint)) {
		teleportToward(actor, goalPoint, false, Number.MAX_VALUE, true)
	}
}

/** A teleport from the key, including the moment before its channel buff is on. */
function isManual(actor: Actor): boolean {
	const until = manualUntil.get(actor)
	if (until === undefined) {
		return false
	}
	if (actor.unit?.HasBuffByName(TELEPORT) === true) {
		return true
	}
	if (GameState.RawGameTime <= until) {
		return true
	}
	manualUntil.delete(actor)
	return false
}

/**
 * Stops an automatic teleport of the double once it is too early, an enemy is close, or more than
 * the last seconds of the double remain. A teleport from the key is left alone.
 */
function holdDouble(): void {
	if (isManual(doubleActor)) {
		return
	}
	const unit = doubleActor.unit
	if (unit === undefined || doubleMayTeleport(unit)) {
		return
	}
	replan.delete(doubleActor)
	// Only a teleport this script started. A teleport the player cast by hand is left alone.
	if (journeys.has(doubleActor) && unit.HasBuffByName(TELEPORT)) {
		journeys.delete(doubleActor)
		doubleActor.Stop()
	}
}

/** Drops a teleport the double already started, so the combo can have it. */
function stayForCombo(): void {
	const unit = doubleActor.unit
	const hero = arcHero()
	const withHero =
		isComboHeld() &&
		hero !== undefined &&
		unit !== undefined &&
		hero.IsAlive &&
		unit.Position.Distance2D(hero.Position) <= CloneComboDistance.value
	// The double's own key calls it off a teleport. The hero's key does not, once it is far.
	if (!CloneComboKey.isPressed && !withHero) {
		return
	}
	replan.delete(doubleActor)
	if (unit !== undefined && unit.HasBuffByName(TELEPORT)) {
		journeys.delete(doubleActor)
		doubleActor.Stop()
	}
}

EventsSDK.on("PostDataUpdate", delta => {
	if (delta === 0 || !State.value || !isRunning() || arcHero() === undefined) {
		return
	}
	stayForCombo()
	holdDouble()
	watch(heroActor)
	watch(doubleActor)
	for (const [actor, goal] of replan) {
		const unit = actor.unit
		const manual = isManual(actor)
		if (
			actor === doubleActor &&
			!manual &&
			(unit === undefined || !doubleMayTeleport(unit))
		) {
			replan.delete(actor)
			continue
		}
		if (unit !== undefined && canAct(unit) && !actor.IsCasting) {
			replan.delete(actor)
			teleportToward(actor, goal, false, Number.MAX_VALUE, manual)
		}
	}
	if (requested) {
		answerKey()
	}
})

EventsSDK.on("GameEnded", () => {
	journeys.clear()
	replan.clear()
	manualUntil.clear()
	requested = false
})
