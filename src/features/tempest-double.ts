import { type Actor, canAct, doubleActor, heroActor } from "../core/actor"
import { campCenter, checkCamp, neutralsAt, nextCamp } from "../core/camps"
import { arcHero, enemyHeroNear, findDouble, isRunning, pointToward } from "../core/world"
import {
	CloneCard,
	CloneComboDistance,
	CloneComboKey,
	CloneLoadoutCard,
	CloneMore,
	MainCard,
	State
} from "../menu"
import {
	createLoadout,
	EKite,
	ETargetMode,
	finishWithDagon,
	heroCombo,
	runCombo,
	TargetTracker
} from "./combo"
import { isComboHeld, wantedAim } from "./hero"
import { isDodging } from "./omni-dodge"
import { farm, isPushKeyOn, pushObjective, pushStep } from "./push"
import { autoTeleport, doubleMayTeleport } from "./teleport"

const enum ESummonPlace {
	Enemy,
	Me
}
const enum EBehaviour {
	Smart,
	Follow,
	Farm,
	Push,
	Hold,
	Combo
}

/** How far the double may be from the hero's target to join the hero's combo. */
const JOIN_RANGE = 2500
const FOLLOW_DISTANCE = 350
/** How close to the enemy the double is put, and how far from the hero next to it. */
const SUMMON_GAP = 250
const SUMMON_BESIDE = 150
/** An enemy this close to the hero keeps the double at hand rather than off to a lane. */
const STAY_RADIUS = 2000

const loadout = createLoadout(CloneLoadoutCard, CloneLoadoutCard, "Double")
const comboSummon = MainCard.AddToggle(
	"Summon the double in combo",
	true,
	"Summons the Tempest Double when you hold the combo key on an enemy",
	5,
	ImageData.GetSpellTexture("arc_warden_tempest_double")
)
const summonPlace = MainCard.AddDropdown(
	"Where to summon the double",
	["Near the enemy", "Next to me"],
	ESummonPlace.Enemy,
	"",
	6
)
const idleSummon = CloneCard.AddToggle(
	"Auto summon to farm and push",
	false,
	"Summons the Tempest Double on its own, without your key, whenever it is ready and no enemy is near",
	2
)
const behaviour = CloneCard.AddDropdown(
	"Double behaviour",
	[
		"Smart mode",
		"Follow hero",
		"Farm camps",
		"Auto push",
		"Do nothing",
		"Combo the target"
	],
	EBehaviour.Smart,
	"Smart mode follows your hero and farms camps. The double teleports to a lane on its own only after the minute you set, in its last seconds, and not while an enemy hero is close. Combo the target sends the double at whoever Target selection picks",
	1
)
const joinCombo = CloneCard.AddToggle("Double joins your combo", true, "", 3)
const autoCombo = CloneCard.AddToggle("Double attacks enemies on its own", true, "", 6)
const autoRadius = CloneMore.AddSlider("Double fight radius", 1200, 400, 2500)
const kite = CloneMore.AddDropdown("Double kiting", ["No kiting", "Keep distance"], 1)
const campRadius = CloneMore.AddSlider("Double farm radius", 2000, 500, 5000)
const ancients = CloneMore.AddToggle("Double farms ancients", false)

const idleDelay = CloneMore.AddSlider("Double idle seconds before teleport", 5, 1, 15)

const tracker = new TargetTracker()
const cloneCombo = new TargetTracker()
const spot = new Vector3()

/** Game time of the last fight the double had or could have joined. */
let busyAt = 0
/** Game time the player last had the double selected or ordered it. */
let orderedAt = -Number.MAX_VALUE
let knownDouble: Nullable<Unit>

function idleSince(time: number): boolean {
	return GameState.RawGameTime - time >= idleDelay.value
}

/** The double is off on a lane, not in the hero's fight. */
function awayFromHero(hero: Hero, double: Unit): boolean {
	return (
		!hero.IsAlive ||
		double.Position.Distance2D(hero.Position) > CloneComboDistance.value
	)
}

/** The hero's combo reaches this double, or the double's own key is held. */
function comboWants(hero: Hero, double: Unit): boolean {
	if (CloneComboKey.isPressed) {
		return true
	}
	return isComboHeld() && !awayFromHero(hero, double)
}

/** Auto push's teleport. The minute, the last seconds and a nearby enemy are checked inside. */
function travel(actor: Actor, goal: Vector3, lifetime: number): boolean {
	const unit = actor.unit
	const hero = arcHero()
	// A teleport here takes the double out of a combo it is actually in.
	if (unit !== undefined && hero !== undefined && comboWants(hero, unit)) {
		return false
	}
	if (unit === undefined || !doubleMayTeleport(unit)) {
		return false
	}
	return autoTeleport(actor, goal, lifetime)
}

function heroTarget(): Nullable<Hero> {
	const target = heroCombo.target
	return target !== undefined && target.IsAlive && target.IsVisible ? target : undefined
}

function behaviourNow(): EBehaviour {
	return isPushKeyOn() ? EBehaviour.Push : behaviour.SelectedID
}

/** Whether to summon the double now with no fight on, to farm or push. */
function idleSummonDue(hero: Hero): boolean {
	const now = behaviourNow()
	return (
		idleSummon.value &&
		heroCombo.target === undefined &&
		now !== EBehaviour.Hold &&
		now !== EBehaviour.Follow &&
		enemyHeroNear(hero.Position, 1500) === undefined
	)
}

function summon(hero: Hero): void {
	const ultimate = hero.GetAbilityByClass(arc_warden_tempest_double)
	if (!heroActor.Ready(ultimate) || !canAct(hero) || hero.IsInvisible) {
		return
	}
	// An enemy merely coming close summons nothing: when to spend the ultimate is the player's call.
	const target = heroTarget()
	if (comboSummon.value && target !== undefined) {
		const distance = hero.Position.Distance2D(target.Position)
		const reach =
			summonPlace.SelectedID === ESummonPlace.Enemy
				? Math.min(Math.max(distance - SUMMON_GAP, 0), ultimate.CastRange)
				: SUMMON_BESIDE
		pointToward(spot, hero.Position, target.Position, reach)
	} else if (CloneComboKey.isPressed || idleSummonDue(hero)) {
		spot.CopyFrom(hero.InFront(SUMMON_BESIDE))
	} else {
		return
	}
	heroActor.Cast(ultimate, spot)
}

function follow(hero: Hero, double: Unit): void {
	doubleActor.status = "Double follows"
	if (double.Position.Distance2D(hero.Position) > FOLLOW_DISTANCE) {
		doubleActor.Move(pointToward(spot, hero.Position, double.Position, 200))
	}
}

/** Farms the camp nearest the double within the radius of the hero; false when none is left. */
function farmCamps(hero: Hero, double: Unit): boolean {
	const anchor = hero.IsAlive ? hero.Position : double.Position
	const camp = nextCamp(double, anchor, campRadius.value, ancients.value)
	if (camp === undefined) {
		return false
	}
	doubleActor.status = "Double farms"
	checkCamp(double, camp)
	const center = campCenter(camp)
	if (
		double.Position.Distance2D(center) > 700 ||
		!farm(doubleActor, neutralsAt(center))
	) {
		doubleActor.Move(center)
	}
	return true
}

function fight(double: Hero, away: boolean): boolean {
	let target = !away && joinCombo.value ? heroTarget() : undefined
	if (
		target !== undefined &&
		double.Position.Distance2D(target.Position) > JOIN_RANGE
	) {
		target = undefined
	}
	if (target === undefined && autoCombo.value) {
		target = tracker.Update(double.Position, ETargetMode.LowestHP, autoRadius.value)
	}
	if (target === undefined) {
		return false
	}
	doubleActor.status = "Double in your combo"
	runCombo(
		doubleActor,
		target,
		loadout,
		kite.SelectedID === 1 ? EKite.Distance : EKite.Off
	)
	return true
}

/** Smart mode with nothing to fight: stay by the hero, or leave for a lane once idle. */
function smart(hero: Hero, double: Hero, lifetime: number): void {
	// A double already away on a lane is not called back.
	if (
		hero.IsAlive &&
		double.Position.Distance2D(hero.Position) <= STAY_RADIUS &&
		enemyHeroNear(hero.Position, STAY_RADIUS) !== undefined
	) {
		busyAt = GameState.RawGameTime
		follow(hero, double)
		return
	}
	if (double.GetItemByClass(item_travel_boots) === undefined) {
		// A hero on the move takes its double along; a standing one lets it farm.
		if (
			(hero.IsMoving && double.Position.Distance2D(hero.Position) > 900) ||
			!farmCamps(hero, double)
		) {
			follow(hero, double)
		}
		return
	}
	if (
		!idleSince(busyAt) ||
		(!pushStep(doubleActor, lifetime, travel) && !farmCamps(hero, double))
	) {
		follow(hero, double)
	}
}

/** The enemy the double was sent at with its combo key. Cleared when the key is up. */
let focus: Nullable<Hero>

/** Portrait path for the panel, empty when the double is not on a chosen target. */
export function cloneFocusTexture(): string {
	if (focus === undefined || !focus.IsAlive) {
		return ""
	}
	return ImageData.GetHeroTexture(focus.Name, true)
}

function enemyUnderCursor(): Nullable<Hero> {
	const hero = arcHero()
	if (hero === undefined) {
		return undefined
	}
	const cursor = InputManager.CursorOnWorld
	const heroes = EntityManager.GetEntitiesByClass(Hero)
	let best: Nullable<Hero>
	let bestDist = 700
	for (let i = 0, end = heroes.length; i < end; i++) {
		const enemy = heroes[i]
		if (
			!enemy.IsAlive ||
			!enemy.IsVisible ||
			enemy.IsIllusion ||
			!enemy.IsEnemy(hero)
		) {
			continue
		}
		const distance = cursor.Distance2D(enemy.Position)
		if (distance < bestDist) {
			best = enemy
			bestDist = distance
		}
	}
	return best
}

/** Smart mode stays free until this key picks an enemy under the cursor. */
function ownCombo(): void {
	const picked = enemyUnderCursor()
	if (picked !== undefined) {
		focus = picked
	}
	const target = focus
	doubleActor.status = "Double combo"
	if (target !== undefined && target.IsAlive && target.IsVisible) {
		runCombo(
			doubleActor,
			target,
			loadout,
			kite.SelectedID === 1 ? EKite.Distance : EKite.Off
		)
		return
	}
	doubleActor.Move(InputManager.CursorOnWorld)
}

/** Combo behaviour: the double fights the target Target selection picked. */
function comboTheTarget(): void {
	const aim = wantedAim()
	const target = cloneCombo.Update(aim.origin, aim.mode, aim.radius)
	doubleActor.status = "Double combo"
	if (target !== undefined) {
		runCombo(
			doubleActor,
			target,
			loadout,
			kite.SelectedID === 1 ? EKite.Distance : EKite.Off
		)
		return
	}
	const chase = cloneCombo.ChasePoint(3)
	if (chase !== undefined) {
		doubleActor.Move(chase)
		return
	}
	doubleActor.Move(aim.origin)
}

function control(hero: Hero, double: Hero): void {
	const away = awayFromHero(hero, double)
	if (CloneComboKey.isPressed) {
		busyAt = GameState.RawGameTime
		ownCombo()
		return
	}
	focus = undefined
	if (behaviourNow() === EBehaviour.Combo) {
		const lifeLeft = double.LifetimeModifier?.RemainingTime ?? Number.MAX_VALUE
		if (
			doubleMayTeleport(double) &&
			pushObjective(double, spot, lifeLeft) &&
			travel(doubleActor, spot, lifeLeft)
		) {
			return
		}
		busyAt = GameState.RawGameTime
		if (!finishWithDagon(doubleActor, loadout)) {
			comboTheTarget()
		}
		return
	}
	if (!away && (heroCombo.target !== undefined || isComboHeld())) {
		busyAt = GameState.RawGameTime
	}
	if (finishWithDagon(doubleActor, loadout) || fight(double, away)) {
		busyAt = GameState.RawGameTime
		return
	}
	// Held combo with the target out of reach or out of sight: walk in. Never teleport.
	// A double already out on a lane is left there.
	if (!away && isComboHeld()) {
		const target = heroCombo.target
		if (target !== undefined && target.IsAlive) {
			doubleActor.status = "Double in your combo"
			const chase = heroCombo.ChasePoint(8)
			const point = target.IsVisible ? target.Position : (chase ?? target.Position)
			doubleActor.Move(point)
		} else {
			follow(hero, double)
		}
		return
	}
	// A selected double is the player's, and so is one they ordered or held selected a moment ago:
	// it is neither walked nor teleported until it has been let alone long enough.
	if (InputManager.SelectedEntities.includes(double)) {
		busyAt = GameState.RawGameTime
		orderedAt = busyAt
	}
	if (!idleSince(orderedAt)) {
		doubleActor.status = "Double on your orders"
		return
	}
	const lifetime = double.LifetimeModifier?.RemainingTime ?? Number.MAX_VALUE
	// The last seconds go to a lane by teleport. No walk is forced when the scroll cannot.
	if (
		behaviourNow() !== EBehaviour.Hold &&
		doubleMayTeleport(double) &&
		pushObjective(double, spot, lifetime) &&
		travel(doubleActor, spot, lifetime)
	) {
		return
	}
	switch (behaviourNow()) {
		case EBehaviour.Follow:
			follow(hero, double)
			break
		case EBehaviour.Farm:
			if (!farmCamps(hero, double)) {
				follow(hero, double)
			}
			break
		case EBehaviour.Push:
			pushStep(doubleActor, lifetime, travel)
			break
		case EBehaviour.Smart:
			smart(hero, double, lifetime)
			break
		default:
			doubleActor.status = "Double idle"
	}
}

EventsSDK.on("PostDataUpdate", delta => {
	if (delta === 0 || !State.value || !isRunning()) {
		return
	}
	const hero = arcHero()
	// While Omnislash is dodged, no order of ours may replace the dodge's casts.
	if (hero === undefined || isDodging()) {
		return
	}
	heroActor.Assign(hero)
	const double = findDouble(hero)
	doubleActor.Assign(double)
	if (double !== knownDouble) {
		// A double just summoned has not been idle yet.
		knownDouble = double
		busyAt = GameState.RawGameTime
		orderedAt = -Number.MAX_VALUE
	}
	if (!CloneComboKey.isPressed) {
		cloneCombo.Reset()
		focus = undefined
	}
	if (double === undefined) {
		if (hero.IsAlive) {
			summon(hero)
		}
		return
	}
	if (canAct(double) && !doubleActor.IsCasting) {
		control(hero, double)
	}
})

EventsSDK.on("PrepareUnitOrders", order => {
	const double = doubleActor.unit
	if (order.IsPlayerInput && double !== undefined && order.Issuers.includes(double)) {
		orderedAt = GameState.RawGameTime
		busyAt = orderedAt
	}
})

EventsSDK.on("GameEnded", () => {
	busyAt = 0
	orderedAt = -Number.MAX_VALUE
	knownDouble = undefined
	heroCombo.Reset()
	tracker.Reset()
	cloneCombo.Reset()
	focus = undefined
})
