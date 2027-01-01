// Magnetic Field against Juggernaut's Omnislash, ported from the Lua script "fielddodge". The hero
// is put at the edge of a dome with Juggernaut outside it, so his attacks are evaded.
import { arcHero, findDouble, isRunning } from "../core/world"
import { DodgeCard, State } from "../menu"

const ENEMY = "npc_dota_hero_juggernaut"
const OMNI = "juggernaut_omni_slash"
const SLASH = "modifier_juggernaut_omnislash"
const EVASION = "modifier_arc_warden_magnetic_field_evasion"
/** How far inside the dome's edge the hero stands. */
const INSET = 1
const SEARCH_RADIUS = 1200
/** How far outside a dome the hero may be and still walk into it. */
const REACH = 150
/** How far from the point we cast at our dome may land: the humanizer spreads casts. */
const SPREAD = 100
/** How long we stay the target without another sign of it, seconds: the cast turns into slashes. */
const MEMORY = 0.6
/** A Juggernaut this close with his Omnislash ready has the hero keep the dome for it. */
const RESERVE_RADIUS = 2000
const PERIOD = 0.05
/** How far Omnislash jumps to its next target, for when the game's data has not told. */
const BOUNCE = 425
/** Past its cast range, how far a Juggernaut winding up may still be meant for the hero. */
const CAST_SLACK = 150
/** How far off the hero, radians, a Juggernaut casting at him may face. */
const FACING = 0.35
/** How long after an Omnislash nearby the label keeps saying what came of it, seconds. */
const REPORT = 3
const TAG = "[arc-warden-pro]"
/** How long a cast of the dodge is left alone to go off, seconds. */
const CASTING = 0.6
/** Fields of the game's `entity_hurt` event. */
const ATTACKER = "entindex_attacker"
const VICTIM = "entindex_killed"

const key = DodgeCard.AddKeybind(
	"Omnislash dome key",
	"",
	"Casts the dome only while Omnislash is meant for you",
	1
)
const auto = DodgeCard.AddToggle(
	"Auto dome against Omnislash",
	true,
	"Casts the dome by itself when Omnislash is meant for you",
	2
)
const reserve = DodgeCard.AddToggle(
	"Keep the dome for Omnislash",
	true,
	"Your combo does not spend Magnetic Field while a Juggernaut nearby has Omnislash ready",
	3
)
const clone = DodgeCard.AddToggle(
	"Dome from the clone if yours is not ready",
	true,
	"Only when your own Magnetic Field is on cooldown or out of cast range",
	4
)
const cloneSettings = DodgeCard.AddSubSettings(clone)
const useClone = cloneSettings.AddToggle("Use the existing clone", true)
const spawnClone = cloneSettings.AddToggle("Summon a clone to dodge", false)

/** The Juggernaut whose Omnislash is meant for us, and until when without another sign. */
let hunter: Nullable<Unit>
let huntedUntil = 0
let dodging = false
let nextRun = 0
let castingUntil = 0
let spawned = false
let center: Nullable<Vector3>
let walkedTo: Nullable<Vector3>
let walkedAt = 0
/** What the dodge did on its last run, or why it did nothing: for the label and the console. */
let note = ""
let lastOrder: Nullable<ExecuteOrder>
let reportUntil = 0

const castSpot = new Vector3()
const goal = new Vector3()
const fieldCenter = new Vector3()

/** Whether the dodge is steering the hero now: the combo and the double stay out of its way. */
export function isDodging(): boolean {
	return dodging
}

/** What the dodge says while its key is held and after an Omnislash nearby; empty otherwise. */
export function dodgeReport(): string {
	return key.isPressed || GameState.RawGameTime < reportUntil ? note : ""
}

function tell(text: string): void {
	if (note !== text) {
		note = text
		console.log(TAG, `Omnislash dodge: ${text}`)
	}
}

/** Why `caster` cannot lay `field` now, or nothing when it can. */
function refusal(caster: Unit, field: Ability): Nullable<string> {
	if (field.Level === 0) {
		return "купол не изучен"
	}
	if (field.Cooldown > 0) {
		return "купол на перезарядке"
	}
	if (caster.IsSilenced) {
		return "молчанка"
	}
	if (!field.CanBeCasted()) {
		return "на купол не хватает маны"
	}
	return available(caster) ? undefined : "стан или идёт другой каст"
}

function reset(): void {
	dodging = false
	castingUntil = 0
	spawned = false
	center = undefined
	walkedTo = undefined
}

/** A sign from the game that Omnislash of `enemy` is on `target`. */
function remember(enemy: Unit, target: Entity): void {
	const hero = arcHero()
	if (hero !== undefined && target === hero && isJuggernaut(enemy, hero)) {
		hunter = enemy
		huntedUntil = GameState.RawGameTime + MEMORY
	}
}

function isJuggernaut(unit: Unit, hero: Hero): boolean {
	return unit.Name === ENEMY && unit.IsEnemy(hero) && !unit.IsIllusion
}

/** Whether Omnislash of `enemy`, being cast or running, is meant for `hero`. */
function isTargeted(hero: Hero, enemy: Unit, now: number): boolean {
	const omni = enemy.GetAbilityByName(OMNI)
	const casting = omni?.IsInAbilityPhase === true
	const slashing = enemy.HasBuffByName(SLASH)
	const known = hunter === enemy && now < huntedUntil
	if (!casting && !slashing) {
		return known
	}
	reportUntil = now + REPORT
	const distance = hero.Position.Distance2D(enemy.Position)
	// Once ours, the whole ult is: the slashes keep jumping about. Else a slash this close jumps
	// onto the hero, a wind-up facing him is for him, and the game may name him itself.
	const ours =
		known ||
		(slashing && distance <= (omni?.AOERadius || BOUNCE)) ||
		(casting &&
			distance <= omni.CastRange + CAST_SLACK &&
			enemy.GetAngle(hero) <= FACING) ||
		(slashing && enemy.LastSwingTarget === hero.Index) ||
		hero.Threats.some(threat => threat.Ability.Name === OMNI)
	if (ours) {
		hunter = enemy
		huntedUntil = now + MEMORY
	}
	return ours
}

/** The nearest Juggernaut whose Omnislash is meant for us. */
function findEnemy(hero: Hero, now: number): Nullable<Hero> {
	const heroes = EntityManager.GetEntitiesByClass(Hero)
	let closest: Nullable<Hero>
	let limit = SEARCH_RADIUS
	for (let i = 0, end = heroes.length; i < end; i++) {
		const enemy = heroes[i]
		if (!isJuggernaut(enemy, hero) || !enemy.IsAlive || !enemy.IsVisible) {
			continue
		}
		const distance = hero.Position.Distance2D(enemy.Position)
		if (distance < limit && isTargeted(hero, enemy, now)) {
			closest = enemy
			limit = distance
		}
	}
	return closest
}

/** Whether the hero's dome is being kept for a Juggernaut about to have a use for it. */
export function isDomeReserved(): boolean {
	const hero = arcHero()
	if (hero === undefined || !reserve.value || (!auto.value && key.assignedKey === 0)) {
		return false
	}
	return EntityManager.GetEntitiesByClass(Hero).some(enemy => {
		const omni = enemy.GetAbilityByName(OMNI)
		return (
			isJuggernaut(enemy, hero) &&
			enemy.IsAlive &&
			enemy.IsVisible &&
			omni !== undefined &&
			omni.Level > 0 &&
			omni.Cooldown <= 1 &&
			hero.Position.Distance2D(enemy.Position) <= RESERVE_RADIUS
		)
	})
}

/**
 * The dome of ours for the hero to use: the one covering him, else the one whose edge is nearest.
 * Its centre goes to `fieldCenter`; returns its radius.
 */
function findField(hero: Hero): Nullable<number> {
	const covered = hero.HasBuffByName(EVASION)
	let radius: Nullable<number>
	let best = Number.MAX_VALUE
	for (const caster of [hero, findDouble(hero)]) {
		const field = caster?.GetAbilityByClass(arc_warden_magnetic_field)
		const origin = field?.Field?.Parent?.Position
		if (
			field === undefined ||
			origin === undefined ||
			(center !== undefined && origin.Distance2D(center) > SPREAD)
		) {
			continue
		}
		const gap = hero.Position.Distance2D(origin) - field.AOERadius
		if (covered && gap <= 0) {
			fieldCenter.CopyFrom(origin)
			return field.AOERadius
		}
		if (gap <= REACH && Math.abs(gap) < best) {
			best = Math.abs(gap)
			radius = field.AOERadius
			fieldCenter.CopyFrom(origin)
		}
	}
	return radius
}

function grounded(out: Vector3, x: number, y: number): Vector3 {
	out.SetVector(x, y, 0)
	return out.SetZ(Dota2SDK.GetPositionHeight(out))
}

function walkable(position: Vector3): boolean {
	return GridNav?.IsTraversable(position) ?? true
}

/**
 * Where to cast a dome into `castSpot`: beside the hero, at right angles to the line to
 * Juggernaut, on the side the caster faces or the one nearer to it.
 */
function castPoint(caster: Unit, pos: Vector3, jug: Vector3, offset: number): Vector3 {
	const distance = pos.Distance2D(jug)
	let x = ((pos.y - jug.y) / distance) * offset
	let y = ((jug.x - pos.x) / distance) * offset
	const forward = caster.Forward
	if (x * forward.x + y * forward.y < 0) {
		x = -x
		y = -y
	}
	const from = caster.Position
	const near = Math.hypot(from.x - pos.x - x, from.y - pos.y - y)
	const far = Math.hypot(from.x - pos.x + x, from.y - pos.y + y)
	if (far + 0.001 < near) {
		x = -x
		y = -y
	}
	return grounded(castSpot, pos.x + x, pos.y + y)
}

/** Writes into `goal` where in the dome the hero should stand; false when no ground fits. */
function standPoint(pos: Vector3, jug: Vector3, c: Vector3, radius: number): boolean {
	const r = radius - INSET
	const x = jug.x - c.x
	const y = jug.y - c.y
	const d = jug.Distance2D(c)
	const at = (dx: number, dy: number) => walkable(grounded(goal, c.x + dx, c.y + dy))

	// Juggernaut outside: a point where the line from him only touches the dome, the nearer one.
	if (d > radius) {
		const k = (r * r) / (d * d)
		const b = (r * Math.sqrt(d * d - r * r)) / (d * d)
		const first = [k * x - b * y, k * y + b * x]
		const second = [k * x + b * y, k * y - b * x]
		const toFirst = Math.hypot(pos.x - c.x - first[0], pos.y - c.y - first[1])
		const toSecond = Math.hypot(pos.x - c.x - second[0], pos.y - c.y - second[1])
		const [nearer, other] = toFirst <= toSecond ? [first, second] : [second, first]
		return at(nearer[0], nearer[1]) || at(other[0], other[1])
	}
	const h = pos.Distance2D(c)
	if (h > 1 && at(((pos.x - c.x) * r) / h, ((pos.y - c.y) * r) / h)) {
		return true
	}
	if (d > 1) {
		return at((-y * r) / d, (x * r) / d) || at((y * r) / d, (-x * r) / d)
	}
	return at(r, 0) || at(-r, 0)
}

/** An order that goes ahead of everything else waiting. */
function order(
	unit: Unit,
	orderType: dotaunitorder_t,
	position: Vector3,
	ability?: Ability
): ExecuteOrder {
	return ExecuteOrder.PrepareOrder({
		orderType,
		issuers: [unit],
		position,
		ability,
		isPlayerInput: false,
		priority: EOrderPriority.Escape
	})
}

function available(unit: Unit): boolean {
	return unit.IsAlive && !unit.IsStunned && !unit.IsChanneling && !unit.IsInAbilityPhase
}

function canCast(unit: Unit, ability: Ability): boolean {
	return ability.CanBeCasted() && !unit.IsSilenced
}

/** Walks the hero to his spot in the dome and holds him there. */
function takePosition(hero: Hero, enemy: Unit, radius: number, now: number): void {
	const pos = hero.Position
	const jug = enemy.Position
	if (!available(hero) || hero.IsRooted || !standPoint(pos, jug, fieldCenter, radius)) {
		return
	}
	// Already with the dome between: Juggernaut and his next spot across the hero are both outside.
	const aligned =
		enemy.HasBuffByName(SLASH) &&
		pos.Distance2D(jug) <= 150 &&
		jug.Distance2D(fieldCenter) > radius &&
		Math.hypot(
			fieldCenter.x - (2 * pos.x - jug.x),
			fieldCenter.y - (2 * pos.y - jug.y)
		) > radius

	if (
		pos.Distance2D(fieldCenter) < radius &&
		(aligned || pos.Distance2D(goal) <= 0.8)
	) {
		if (walkedTo !== undefined || hero.IsMoving) {
			order(hero, dotaunitorder_t.DOTA_UNIT_ORDER_HOLD_POSITION, pos)
			walkedTo = undefined
		}
		return
	}
	if (
		walkedTo === undefined ||
		walkedTo.Distance2D(goal) > 2 ||
		now - walkedAt >= 0.25
	) {
		order(hero, dotaunitorder_t.DOTA_UNIT_ORDER_MOVE_TO_POSITION, goal)
		walkedTo = goal.Clone()
		walkedAt = now
	}
}

function summon(
	hero: Hero,
	ult: Ability,
	pos: Vector3,
	jug: Vector3,
	now: number
): boolean {
	if (!spawnClone.value || spawned || !available(hero) || !canCast(hero, ult)) {
		return false
	}
	const point = castPoint(hero, pos, jug, ult.CastRange)
	if (!walkable(point)) {
		grounded(point, 2 * pos.x - point.x, 2 * pos.y - point.y)
		if (!walkable(point)) {
			return false
		}
	}
	order(hero, dotaunitorder_t.DOTA_UNIT_ORDER_CAST_POSITION, point, ult)
	spawned = true
	nextRun = now + 0.15
	return true
}

/** Lays a dome against `enemy`: the hero's own, else the double's. */
function castField(hero: Hero, enemy: Unit, now: number): boolean {
	const pos = hero.Position
	const jug = enemy.Position
	let field = hero.GetAbilityByClass(arc_warden_magnetic_field)
	if (field === undefined || pos.Distance2D(jug) < 1) {
		tell("Джаггернаут стоит прямо в герое")
		return false
	}
	let caster: Unit = hero
	let offset = field.AOERadius - INSET
	if (field.Cooldown > 0 || field.CastRange < offset) {
		const ult = hero.GetAbilityByClass(arc_warden_tempest_double)
		if (!clone.value || ult === undefined) {
			tell(refusal(hero, field) ?? "купол не достаёт")
			return false
		}
		const double = findDouble(hero)
		if (double === undefined) {
			const summoned = summon(hero, ult, pos, jug, now)
			tell(summoned ? "призываю клона" : (refusal(hero, field) ?? "клона нет"))
			return summoned
		}
		if (!useClone.value && !spawned) {
			tell("клон есть, но «Использовать клона» выключено")
			return false
		}
		field = double.GetAbilityByClass(arc_warden_magnetic_field)
		if (field === undefined) {
			return false
		}
		caster = double
		offset = field.AOERadius - INSET
	}
	const reason = refusal(caster, field)
	if (reason !== undefined) {
		tell(reason)
		return false
	}
	const point = castPoint(caster, pos, jug, offset)
	if (caster.Position.Distance2D(point) > field.CastRange) {
		tell("точка купола дальше каста")
		return false
	}
	lastOrder = order(caster, dotaunitorder_t.DOTA_UNIT_ORDER_CAST_POSITION, point, field)
	center = point.Clone()
	tell("ставлю купол")
	return true
}

function run(): void {
	const manual = key.isPressed
	if (!manual && !auto.value) {
		reset()
		return
	}
	const now = GameState.RawGameTime
	if (GameState.IsInputCaptured) {
		tell("открыт чат или консоль")
		return
	}
	if (now < nextRun) {
		return
	}
	nextRun = now + PERIOD
	if (lastOrder?.Stage === EOrderStage.Dropped) {
		tell(`игра не получила приказ, причина ${lastOrder.DropReason}`)
		lastOrder = undefined
		center = undefined
	}

	const hero = arcHero()
	if (hero === undefined || !hero.IsAlive) {
		reset()
		return
	}
	// The key and the switch ask the same thing: nothing happens unless the slash is for us.
	const enemy = findEnemy(hero, now)
	if (enemy === undefined) {
		tell("жду Omnislash по вам")
		reset()
		return
	}
	if (center === undefined && castField(hero, enemy, now)) {
		castingUntil = now + CASTING
		dodging = true
		return
	}
	const radius = findField(hero)
	if (radius !== undefined) {
		takePosition(hero, enemy, radius, now)
		tell("веду героя по куполу")
	} else if (now >= castingUntil) {
		// The cast never showed: it is tried again.
		center = undefined
	}
	// With no dome to use and none on its way there is nothing to hold the combo back for.
	dodging = radius !== undefined || now < castingUntil
}

EventsSDK.on("PostDataUpdate", delta => {
	if (delta === 0) {
		return
	}
	if (!State.value || !isRunning()) {
		dodging = false
		return
	}
	run()
})

// Signs of whom the slash is on. An order is seen only for a Juggernaut the player controls, as in
// the hero demo.
EventsSDK.on("PrepareUnitOrders", given => {
	const issuer = given.Issuers[0]
	const target = given.Target
	if (
		issuer !== undefined &&
		given.Ability?.Name === OMNI &&
		target instanceof Entity
	) {
		remember(issuer, target)
	}
})

EventsSDK.on("ModifierCreated", modifier => {
	const victim = modifier.Parent
	const caster = modifier.Caster
	if (
		victim !== undefined &&
		caster !== undefined &&
		caster !== victim &&
		modifier.Ability?.Name === OMNI
	) {
		remember(caster, victim)
	}
})

EventsSDK.on("GameEvent", (name, data) => {
	if (name !== "entity_hurt") {
		return
	}
	const hurt = data as Record<string, number>
	const source = EntityManager.EntityByIndex(hurt[ATTACKER])
	const target = EntityManager.EntityByIndex(hurt[VICTIM])
	if (source instanceof Hero && target !== undefined && source.HasBuffByName(SLASH)) {
		remember(source, target)
	}
})

EventsSDK.on("GameEnded", () => {
	hunter = undefined
	huntedUntil = 0
	nextRun = 0
	note = ""
	lastOrder = undefined
	reportUntil = 0
	reset()
})
