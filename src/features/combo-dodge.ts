// What the hero avoids while the combo key is held: skills by walking out of them or with an item,
// attacks with a Magnetic Field that leaves the attacker outside.
import { type Actor, canAct, doubleActor, heroActor } from "../core/actor"
import { ComboDodgeCard } from "../menu"
import { isDomeReserved } from "./omni-dodge"

/** How far ahead skills are looked for, seconds. */
const HORIZON = 1.5
/** An item is used when its effect would come at most this long before the skill lands. */
const JUST_IN_TIME = 0.2
/** A skill that lays no disable is worth an item only past this share of the health left. */
const HURTS = 0.15
/** A swing older than this, seconds, is no longer an attack on us. */
const SWING_MEMORY = 1.5
/** How long the combo leaves a dodge alone to happen, seconds. */
const HOLD = 0.25

const enabled = ComboDodgeCard.AddToggle("Dodge while holding combo", true, "", 1)
const domes = ComboDodgeCard.AddToggle(
	"Dome against attacks",
	true,
	"Lays Magnetic Field so that the enemy attacking you is left outside it",
	2
)
const steps = ComboDodgeCard.AddToggle(
	"Step out of skills",
	true,
	"Walks out of a skill that is flying at you or about to land",
	3
)
const items = ComboDodgeCard.AddImageSelector(
	"Dodge items",
	["item_manta", "item_cyclone", "item_wind_waker", "item_black_king_bar"],
	[["item_black_king_bar", false]],
	undefined,
	true,
	4
)

const sleeper = new GameSleeper()
const spot = new Vector3()

function send(
	unit: Unit,
	orderType: dotaunitorder_t,
	extra: { position?: Vector3; ability?: Ability; target?: Entity }
): void {
	ExecuteOrder.PrepareOrder({
		orderType,
		issuers: [unit],
		isPlayerInput: false,
		priority: EOrderPriority.Escape,
		...extra
	})
}

/** Uses an item that takes the hero out of `threat`, at the last moment it still can. */
function useItem(hero: Hero, threat: Threat, lands: number): boolean {
	for (const name of [
		"item_manta",
		"item_cyclone",
		"item_wind_waker",
		"item_black_king_bar"
	]) {
		const item = items.IsEnabled(name) ? hero.GetItemByName(name) : undefined
		if (item === undefined || !heroActor.Ready(item)) {
			continue
		}
		// Manta only shakes off what can be disjointed, spell immunity only what it stops.
		if (name === "item_manta" && !threat.Disjointable) {
			continue
		}
		const immunity = name === "item_black_king_bar"
		if (immunity && threat.Ability.CanHitSpellImmuneEnemy) {
			continue
		}
		if (
			!hero.CanResolve(threat, item) ||
			(!immunity && hero.ResponseTime(item) < lands - JUST_IN_TIME)
		) {
			continue
		}
		if (name === "item_cyclone" || name === "item_wind_waker") {
			send(hero, dotaunitorder_t.DOTA_UNIT_ORDER_CAST_TARGET, {
				ability: item,
				target: hero
			})
		} else {
			send(hero, dotaunitorder_t.DOTA_UNIT_ORDER_CAST_NO_TARGET, { ability: item })
		}
		return true
	}
	return false
}

/** Walks out of the skills on their way, or answers one that cannot be walked out of. */
function dodgeSkills(hero: Hero, now: number): boolean {
	const threats = hero.Threats
	if (threats.length === 0) {
		return false
	}
	const escape = steps.value ? hero.Escape(threats) : undefined
	if (escape?.Due === true) {
		send(hero, dotaunitorder_t.DOTA_UNIT_ORDER_MOVE_TO_POSITION, {
			position: escape.Position
		})
		return true
	}
	for (const threat of threats) {
		// What can be walked out of is left to the walk; a skill homing on us cannot be.
		if (escape !== undefined && !threat.BoundTo(hero)) {
			continue
		}
		const lands = threat.ImpactTime(hero, HORIZON)
		if (
			lands - now <= HORIZON &&
			(threat.Ability.HitUnitState !== 0n || threat.Damage(hero) > hero.HP * HURTS)
		) {
			return useItem(hero, threat, lands)
		}
	}
	return false
}

/** The enemy hero whose attacks are on us now. */
function attackerOf(hero: Hero, now: number): Nullable<Hero> {
	return EntityManager.GetEntitiesByClass(Hero).find(
		enemy =>
			enemy.IsEnemy(hero) &&
			enemy.IsAlive &&
			enemy.IsVisible &&
			enemy.LastSwingTarget === hero.Index &&
			now - enemy.LastSwingStart <= SWING_MEMORY
	)
}

/** Whether a dome of ours already makes `attacker` miss the hero. */
function isCovered(hero: Hero, attacker: Unit): boolean {
	return [heroActor, doubleActor].some(actor => {
		const field = actor.unit?.GetAbilityByClass(arc_warden_magnetic_field)
		const centre = field?.Field?.Parent?.Position
		return (
			field !== undefined &&
			centre !== undefined &&
			hero.Position.Distance2D(centre) <= field.TakesWithin(hero) &&
			attacker.Position.Distance2D(centre) > field.AOERadius
		)
	})
}

/** Lays `actor`'s dome on the far side of the hero from `attacker`. */
function layDome(actor: Actor, hero: Hero, attacker: Unit): boolean {
	const unit = actor.unit
	const field = unit?.GetAbilityByClass(arc_warden_magnetic_field)
	if (
		unit === undefined ||
		!canAct(unit) ||
		!actor.Ready(field) ||
		(actor === heroActor && isDomeReserved())
	) {
		return false
	}
	const offset = field.AOERadius + hero.HullRadius / 2
	const x = hero.Position.x - attacker.Position.x
	const y = hero.Position.y - attacker.Position.y
	const length = Math.hypot(x, y) || 1
	spot.SetVector(
		hero.Position.x + (x / length) * offset,
		hero.Position.y + (y / length) * offset,
		hero.Position.z
	)
	if (unit.Position.Distance2D(spot) > field.CastRange) {
		return false
	}
	send(unit, dotaunitorder_t.DOTA_UNIT_ORDER_CAST_POSITION, {
		ability: field,
		position: spot
	})
	return true
}

function dodgeAttacks(hero: Hero, now: number): boolean {
	const attacker = domes.value ? attackerOf(hero, now) : undefined
	if (attacker === undefined || isCovered(hero, attacker) || sleeper.Sleeping("dome")) {
		return false
	}
	if (!layDome(heroActor, hero, attacker) && !layDome(doubleActor, hero, attacker)) {
		return false
	}
	sleeper.Sleep(800, "dome")
	return true
}

/** One step of dodging during the combo; true while the combo has to leave the hero be. */
export function comboDodge(hero: Hero): boolean {
	if (!enabled.value || !canAct(hero)) {
		return false
	}
	if (sleeper.Sleeping("hold")) {
		return true
	}
	const now = GameState.RawGameTime
	if (!dodgeSkills(hero, now) && !dodgeAttacks(hero, now)) {
		return false
	}
	sleeper.Sleep(HOLD * 1000, "hold")
	heroActor.Forget()
	return true
}

EventsSDK.on("GameEnded", () => sleeper.FullReset())
