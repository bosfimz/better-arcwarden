import { type Actor, canAct, heroActor } from "../core/actor"
import { enemyHeroNear, isEnemyHero, pointToward } from "../core/world"
import { ItemsMore, type MainCard } from "../menu"
import { isSheltered, useField } from "./magnetic-field"

export const enum ETargetMode {
	Free,
	LowestHP,
	Cursor
}
export const enum EKite {
	Off,
	Cursor,
	Distance
}
const enum EBladeMail {
	Attack,
	Stop,
	StopLow
}

type Selector = ReturnType<typeof MainCard.AddImageSelector>

export interface Loadout {
	readonly abilities: Selector
	readonly items: Selector
}

const ABILITIES = [
	"arc_warden_flux",
	"arc_warden_magnetic_field",
	"arc_warden_spark_wraith"
]
const ITEMS = [
	"item_sheepstick",
	"item_bloodthorn",
	"item_orchid",
	"item_nullifier",
	"item_rod_of_atos",
	"item_gungir",
	"item_abyssal_blade",
	"item_diffusal_blade",
	"item_disperser",
	"item_ethereal_blade",
	"item_dagon",
	"item_black_king_bar",
	"item_hurricane_pike",
	"item_shivas_guard",
	"item_mjollnir",
	"item_manta",
	"item_mask_of_madness",
	"item_satanic"
]
const DAGON = /^item_dagon(_\d)?$/
/** A target shut away: the wraith is placed so it arms as they come out. */
const BANISH = [
	"modifier_eul_cyclone",
	"modifier_wind_waker",
	"modifier_obsidian_destroyer_astral_imprisonment_prison",
	"modifier_shadow_demon_disruption"
]
/** Illusion index to the target it was last sent at. */
const illusionOrder = new Map<number, number>()

/** Modifiers of the two Soul Burns: while one runs, the other waits for its damage to land. */
const SILENCES = ["modifier_orchid_malevolence_debuff", "modifier_bloodthorn_debuff"]
const REFLECT = "modifier_item_blade_mail_reflect"
const HEX = "modifier_sheepstick_debuff"

/** A disable with less than this left, seconds, may be followed by the next one. */
const CHAIN = 0.3
/** How close an enemy makes a fight near, for the self buffs. */
const FIGHT_RANGE = 900
const ATTACK_LEAD = 0.1

export function createLoadout(
	abilitiesCard: typeof MainCard,
	itemsCard: typeof MainCard,
	prefix: string
): Loadout {
	return {
		abilities: abilitiesCard.AddImageSelector(
			`${prefix} combo abilities`,
			ABILITIES,
			undefined,
			undefined,
			true,
			2
		),
		items: itemsCard.AddImageSelector(
			`${prefix} combo items`,
			ITEMS,
			[["item_black_king_bar", false]],
			undefined,
			true,
			3
		)
	}
}

const bladeMail = ItemsMore.AddDropdown(
	"Attacking into Blade Mail",
	["Keep attacking", "Stop attacking", "Stop below HP"],
	EBladeMail.StopLow
)
const bladeMailHealth = ItemsMore.AddSlider("Blade Mail stop HP %", 40, 5, 95)
const noOverlap = ItemsMore.AddToggle(
	"Do not overlap Hex and silence",
	true,
	"Orchid and Bloodthorn wait until the Hex is about to end"
)
const dagonFinishOnly = ItemsMore.AddToggle("Dagon only to finish off", false)
const pikeAttack = ItemsMore.AddToggle(
	"Hurricane Pike to attack",
	true,
	"Pushes away a melee enemy that got close and shoots it from any range"
)
const pikeChase = ItemsMore.AddToggle(
	"Hurricane Pike to chase",
	true,
	"Pushes yourself forward after an enemy just out of attack range"
)

/** Shared by the hero and the double, so that they do not spend two disables at once. */
const pending = new GameSleeper()
const kitePoint = new Vector3()

/** Keeps the combo's target and remembers where it was last seen. */
export class TargetTracker {
	public target: Nullable<Hero>
	private seenAt = 0
	private readonly lastSeen = new Vector3()
	private readonly heading = new Vector3()
	private readonly chase = new Vector3()

	public Update(from: Vector3, mode: ETargetMode, radius: number): Nullable<Hero> {
		const candidate = selectTarget(from, mode, radius)
		if (candidate !== undefined) {
			this.target = candidate
			this.seenAt = GameState.RawGameTime
			this.lastSeen.CopyFrom(candidate.Position)
			this.heading.CopyFrom(candidate.Forward)
		}
		return candidate
	}
	/** Where to run after a target that left sight up to `seconds` ago. */
	public ChasePoint(seconds: number): Nullable<Vector3> {
		const target = this.target
		if (target === undefined || !target.IsAlive || target.IsVisible) {
			return undefined
		}
		const elapsed = GameState.RawGameTime - this.seenAt
		if (elapsed > seconds) {
			return undefined
		}
		const way = Math.min(target.MoveSpeed * elapsed + 150, 700)
		return this.chase.SetVector(
			this.lastSeen.x + this.heading.x * way,
			this.lastSeen.y + this.heading.y * way,
			this.lastSeen.z
		)
	}
	public Reset(): void {
		this.target = undefined
		this.seenAt = 0
	}
}

/** The target of the hero's combo while its key is held. */
export const heroCombo = new TargetTracker()

/**
 * The enemy hero to fight. `LowestHP` and `Free` look within `radius` of `from` (`Free` takes the
 * one nearest the cursor), `Cursor` looks within `radius` of the cursor.
 */
function selectTarget(from: Vector3, mode: ETargetMode, radius: number): Nullable<Hero> {
	const cursor = InputManager.CursorOnWorld
	const origin = mode === ETargetMode.Cursor ? cursor : from
	const heroes = EntityManager.GetEntitiesByClass(Hero)
	let best: Nullable<Hero>
	let bestScore = Number.MAX_VALUE
	for (let i = 0, end = heroes.length; i < end; i++) {
		const hero = heroes[i]
		if (
			!isEnemyHero(hero) ||
			hero.IsInvulnerable ||
			origin.Distance2D(hero.Position) > radius
		) {
			continue
		}
		const score =
			mode === ETargetMode.LowestHP ? hero.HP : cursor.Distance2D(hero.Position)
		if (score < bestScore) {
			best = hero
			bestScore = score
		}
	}
	return best
}

function itemOf(actor: Actor, loadout: Loadout, name: string): Nullable<Item> {
	if (!loadout.items.IsEnabled(name)) {
		return undefined
	}
	const item = actor.unit?.GetItemByName(name === "item_dagon" ? DAGON : name)
	return actor.Ready(item) ? item : undefined
}

function castAt(actor: Actor, ability: Nullable<Ability>, target: Unit): boolean {
	if (ability === undefined || !ability.CanTarget(target) || !ability.CanHit(target)) {
		return false
	}
	return actor.Cast(ability, target)
}

function castFlux(actor: Actor, loadout: Loadout, target: Unit): boolean {
	return (
		loadout.abilities.IsEnabled("arc_warden_flux") &&
		castAt(actor, actor.unit?.GetAbilityByClass(arc_warden_flux), target)
	)
}

/** Casts a disable and keeps both units from following it up before the game shows it. */
function disable(
	actor: Actor,
	ability: Nullable<Ability>,
	target: Unit,
	kind: string
): boolean {
	const key = `${kind}:${target.Index}`
	if (pending.Sleeping(key) || !castAt(actor, ability, target)) {
		return false
	}
	pending.Sleep(600, key)
	return true
}

function useDisables(actor: Actor, unit: Unit, target: Unit, loadout: Loadout): boolean {
	const bar = itemOf(actor, loadout, "item_black_king_bar")
	if (
		bar !== undefined &&
		enemyHeroNear(unit.Position, FIGHT_RANGE) !== undefined &&
		actor.Cast(bar)
	) {
		return true
	}
	// Linken's Sphere takes one targeted spell: Flux is the cheap one to spend on it.
	if (target.IsLinkensProtected) {
		return castFlux(actor, loadout, target)
	}
	const hexLeft = target.GetBuffByName(HEX)?.RemainingTime ?? 0
	const disabled = target.IsHexed || target.IsStunned
	if (!disabled || (hexLeft > 0 && hexLeft <= CHAIN)) {
		const stun =
			itemOf(actor, loadout, "item_sheepstick") ??
			itemOf(actor, loadout, "item_abyssal_blade")
		if (disable(actor, stun, target, "stun")) {
			return true
		}
	}

	const overlaps =
		noOverlap.value && (hexLeft > CHAIN || pending.Sleeping(`stun:${target.Index}`))
	if (!target.HasAnyBuffByNames(SILENCES) && !overlaps) {
		const silence =
			itemOf(actor, loadout, "item_bloodthorn") ??
			itemOf(actor, loadout, "item_orchid")
		if (disable(actor, silence, target, "silence")) {
			return true
		}
	}

	if (castAt(actor, itemOf(actor, loadout, "item_nullifier"), target)) {
		return true
	}
	if (!disabled && !target.IsRooted) {
		const root =
			itemOf(actor, loadout, "item_rod_of_atos") ??
			itemOf(actor, loadout, "item_gungir")
		if (disable(actor, root, target, "root")) {
			return true
		}
	}
	return (
		castAt(actor, itemOf(actor, loadout, "item_diffusal_blade"), target) ||
		castAt(actor, itemOf(actor, loadout, "item_disperser"), target)
	)
}

function useDamage(actor: Actor, unit: Unit, target: Unit, loadout: Loadout): boolean {
	if (target.IsLinkensProtected) {
		return false
	}
	if (castAt(actor, itemOf(actor, loadout, "item_ethereal_blade"), target)) {
		return true
	}
	const dagon = itemOf(actor, loadout, "item_dagon")
	if (
		dagon !== undefined &&
		(!dagonFinishOnly.value || dagon.GetDamage(target) >= target.HP) &&
		castAt(actor, dagon, target)
	) {
		return true
	}
	if (castFlux(actor, loadout, target)) {
		return true
	}
	const spark = unit.GetAbilityByClass(arc_warden_spark_wraith)
	if (!loadout.abilities.IsEnabled("arc_warden_spark_wraith") || !actor.Ready(spark)) {
		return false
	}
	const away = banishLeft(target)
	if (away > 0) {
		const arm = spark.GetBaseActivationDelayForLevel(Math.max(spark.Level, 1))
		// Too soon, and the wraith arms before they land.
		if (away > arm + 0.35) {
			return false
		}
		return (
			unit.Position.Distance2D(target.Position) <= spark.CastRange &&
			actor.Cast(spark, target.Position)
		)
	}
	// Leads the target by the cast, the flight and the activation delay of the wraith.
	const prediction = spark.Predict(target)
	return (
		prediction.HitChance > EHitChance.Impossible &&
		unit.Position.Distance2D(prediction.CastPosition) <= spark.CastRange &&
		actor.Cast(spark, prediction.CastPosition)
	)
}

function useSelfBuffs(actor: Actor, unit: Unit, target: Unit, loadout: Loadout): boolean {
	const distance = unit.Position.Distance2D(target.Position)
	if (distance > FIGHT_RANGE) {
		return false
	}
	if (
		actor.Cast(itemOf(actor, loadout, "item_mjollnir"), unit) ||
		actor.Cast(itemOf(actor, loadout, "item_shivas_guard"))
	) {
		return true
	}
	if (distance > unit.GetAttackRange(target)) {
		return false
	}
	if (actor.Cast(itemOf(actor, loadout, "item_manta"))) {
		return true
	}
	if (unit.HPPercent < 40 && actor.Cast(itemOf(actor, loadout, "item_satanic"))) {
		return true
	}
	// Mask of Madness silences its user, so it goes only when no spell is left to cast.
	const spellLeft = ABILITIES.some(
		name =>
			loadout.abilities.IsEnabled(name) && actor.Ready(unit.GetAbilityByName(name))
	)
	return !spellLeft && actor.Cast(itemOf(actor, loadout, "item_mask_of_madness"))
}

function usePike(actor: Actor, unit: Unit, target: Unit, loadout: Loadout): boolean {
	const pike = itemOf(actor, loadout, "item_hurricane_pike")
	if (pike === undefined) {
		return false
	}
	const distance = unit.Position.Distance2D(target.Position)
	if (pikeAttack.value && !target.IsRanged && distance < 350) {
		return castAt(actor, pike, target)
	}
	const range = unit.GetAttackRange(target)
	const push = pike.GetSpecialValue("push_length")
	if (!pikeChase.value || distance <= range || distance > range + push) {
		return false
	}
	const forward = unit.Forward
	const facing =
		(forward.x * (target.Position.x - unit.Position.x) +
			forward.y * (target.Position.y - unit.Position.y)) /
		Math.max(distance, 1)
	return facing > 0.93 && actor.Cast(pike, unit)
}

/** Attacks `target`, walking where the kite mode says between two attacks. */
function attack(actor: Actor, unit: Unit, target: Unit, kite: EKite): void {
	const range = unit.GetAttackRange(target)
	const distance = unit.Position.Distance2D(target.Position)
	const sheltered = isSheltered(unit)
	if (distance > range + 50) {
		if (distance > range + 250) {
			actor.Move(target.PredictPosition(0.35).Position)
		} else {
			actor.Attack(target)
		}
		return
	}
	const time = GameState.RawGameTime
	if (kite === EKite.Off || sheltered || time >= unit.NextAttackTime - ATTACK_LEAD) {
		actor.Attack(target)
		return
	}
	if (time < unit.CanMoveAfterAttackAt) {
		return
	}
	if (kite === EKite.Cursor) {
		actor.Move(InputManager.CursorOnWorld)
	} else if (distance < range * 0.75) {
		actor.Move(pointToward(kitePoint, unit.Position, target.Position, -250))
	}
}

function banishLeft(target: Unit): number {
	let left = 0
	for (let i = 0; i < BANISH.length; i++) {
		const buff = target.GetBuffByName(BANISH[i])
		if (buff !== undefined && buff.RemainingTime > left) {
			left = buff.RemainingTime
		}
	}
	return left
}

/** Manta illusions of `owner` hit the combo target. One order per target. */
function driveIllusions(owner: Unit, target: Unit): void {
	const heroes = EntityManager.GetEntitiesByClass(Hero)
	for (let i = 0, end = heroes.length; i < end; i++) {
		const illu = heroes[i]
		if (
			!illu.IsIllusion ||
			!illu.IsAlive ||
			!illu.IsControllable ||
			illu.OwnerNPC !== owner
		) {
			continue
		}
		if (illusionOrder.get(illu.Index) === target.Index) {
			continue
		}
		illu.AttackTarget(target)
		illusionOrder.set(illu.Index, target.Index)
	}
}

/** One step of the combo of `actor`'s unit on a visible `target`. */
export function runCombo(
	actor: Actor,
	target: Unit,
	loadout: Loadout,
	kite: EKite
): void {
	const unit = actor.unit
	if (unit !== undefined) {
		driveIllusions(unit, target)
	}
	if (unit === undefined || !canAct(unit) || actor.IsCasting) {
		return
	}
	const blade = bladeMail.SelectedID as EBladeMail
	const holdFire =
		target.HasBuffByName(REFLECT) &&
		(blade === EBladeMail.Stop ||
			(blade === EBladeMail.StopLow && unit.HPPercent < bladeMailHealth.value))
	if (
		usePike(actor, unit, target, loadout) ||
		useDisables(actor, unit, target, loadout)
	) {
		return
	}
	// The domes go up before the damage: the double's also when only the hero is in the fight.
	const original = heroActor.unit
	const nearFight =
		unit.Position.Distance2D(target.Position) <= FIGHT_RANGE + 200 ||
		(original !== undefined &&
			original.Position.Distance2D(target.Position) <= FIGHT_RANGE)
	if (
		nearFight &&
		loadout.abilities.IsEnabled("arc_warden_magnetic_field") &&
		useField(actor, target)
	) {
		return
	}
	if (!holdFire && useDamage(actor, unit, target, loadout)) {
		return
	}
	if (useSelfBuffs(actor, unit, target, loadout)) {
		return
	}
	if (!holdFire) {
		attack(actor, unit, target, kite)
	} else if (kite === EKite.Cursor) {
		actor.Move(InputManager.CursorOnWorld)
	} else {
		actor.Stop()
	}
}

/** Kills with Dagon any enemy it is enough for, combo or not. */
export function finishWithDagon(actor: Actor, loadout: Loadout): boolean {
	const unit = actor.unit
	if (unit === undefined || unit.IsInvisible) {
		return false
	}
	const dagon = itemOf(actor, loadout, "item_dagon")
	if (dagon === undefined) {
		return false
	}
	const heroes = EntityManager.GetEntitiesByClass(Hero)
	for (let i = 0, end = heroes.length; i < end; i++) {
		const hero = heroes[i]
		if (
			isEnemyHero(hero) &&
			!hero.IsLinkensProtected &&
			dagon.GetDamage(hero) >= hero.HP &&
			castAt(actor, dagon, hero)
		) {
			return true
		}
	}
	return false
}

EventsSDK.on("GameEnded", () => {
	pending.FullReset()
	illusionOrder.clear()
})
