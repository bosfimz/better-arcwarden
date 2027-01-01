import { type Actor } from "../core/actor"
import { neutralsAt } from "../core/camps"
import { arcHero, enemyHeroNear, fountain, walkTime } from "../core/world"
import { PushCard, PushMore, State } from "../menu"
import { useField } from "./magnetic-field"

const LANES = [MapArea.Top, MapArea.Middle, MapArea.Bottom]
const LANE_NAMES = ["Auto", "Top", "Mid", "Bot"]

const WAVE_RADIUS = 1000
const CAMP_ON_WAY = 600
/** Another lane has to score this much better for the unit to turn to it. */
const STICK = 3
/** How long a look over the lanes and the base is kept, seconds. */
const SCAN_PERIOD = 0.25

const toggleKey = PushCard.AddKeybind(
	"Auto push key",
	"",
	"Turns auto push of the Tempest Double on and off",
	1
)
const laneChoice = PushCard.AddDropdown("Push lane", LANE_NAMES, 0, "", 2)
const defend = PushMore.AddToggle("Defend the base first", true)
const abilities = PushCard.AddImageSelector(
	"Farm abilities",
	["arc_warden_magnetic_field", "arc_warden_spark_wraith", "arc_warden_flux"],
	undefined,
	undefined,
	true,
	3
)
const items = PushCard.AddImageSelector(
	"Farm items",
	["item_hand_of_midas", "item_mjollnir", "item_manta", "item_mask_of_madness"],
	undefined,
	undefined,
	true,
	4
)

let pushing = false
let currentLane = MapArea.Unknown
let scannedAt = -1
let lookedAt = -1
let intruded = false
const intruderSpot = new Vector3()

toggleKey.OnPressed(() => {
	if (State.value && arcHero() !== undefined) {
		pushing = !pushing
	}
})

export function isPushKeyOn(): boolean {
	return pushing
}

export function laneName(): string {
	const index = LANES.indexOf(currentLane)
	return index === -1 ? "Base" : LANE_NAMES[index + 1]
}

/** What stands on one lane, gathered anew on each call of `scanLanes`. */
interface LaneScan {
	readonly enemyFront: Vector3
	readonly allyFront: Vector3
	readonly structure: Vector3
	enemies: number
	enemyDistance: number
	allyDistance: number
	structureDistance: number
}

const scans: LaneScan[] = LANES.map(() => ({
	enemyFront: new Vector3(),
	allyFront: new Vector3(),
	structure: new Vector3(),
	enemies: 0,
	enemyDistance: 0,
	allyDistance: 0,
	structureDistance: 0
}))
const buildingLanes = new Map<Building, MapArea>()

function isStructure(building: Building): boolean {
	return building instanceof Tower || building.IsBarrack || building instanceof Fort
}

function canSiege(building: Building): boolean {
	return (
		isStructure(building) &&
		building.IsEnemy() &&
		building.IsAlive &&
		!building.IsInvulnerable &&
		!building.IsAttackImmune &&
		!building.HasBuffByName("modifier_backdoor_protection_active")
	)
}

function scanLanes(home: Vector3): void {
	if (Math.abs(GameState.RawGameTime - scannedAt) < SCAN_PERIOD) {
		return
	}
	scannedAt = GameState.RawGameTime
	for (const scan of scans) {
		scan.enemies = 0
		scan.enemyDistance = Number.MAX_VALUE
		scan.allyDistance = 0
		scan.structureDistance = Number.MAX_VALUE
	}
	const creeps = EntityManager.GetEntitiesByClass(Creep)
	for (let i = 0, end = creeps.length; i < end; i++) {
		const creep = creeps[i]
		if (!creep.IsLaneCreep || !creep.IsAlive || !creep.IsSpawned) {
			continue
		}
		const scan = scans[LANES.indexOf(creep.Lane)]
		if (scan === undefined) {
			continue
		}
		const distance = home.Distance2D(creep.Position)
		if (!creep.IsEnemy()) {
			if (distance > scan.allyDistance) {
				scan.allyDistance = distance
				scan.allyFront.CopyFrom(creep.Position)
			}
		} else if (creep.IsVisible) {
			scan.enemies++
			if (distance < scan.enemyDistance) {
				scan.enemyDistance = distance
				scan.enemyFront.CopyFrom(creep.Position)
			}
		}
	}
	const buildings = EntityManager.GetEntitiesByClass(Building)
	for (let i = 0, end = buildings.length; i < end; i++) {
		const building = buildings[i]
		if (!isStructure(building) || !building.IsAlive || !building.IsEnemy()) {
			continue
		}
		let lane = buildingLanes.get(building)
		if (lane === undefined) {
			lane = DotaMap.GetMapArea(building.Position, true)[0]
			buildingLanes.set(building, lane)
		}
		const scan = scans[LANES.indexOf(lane)]
		const distance = home.Distance2D(building.Position)
		if (scan !== undefined && distance < scan.structureDistance) {
			scan.structureDistance = distance
			scan.structure.CopyFrom(building.Position)
		}
	}
}

/** The front of a lane: our farthest creep on it, else our farthest tower of it. */
export function laneFront(lane: MapArea, out: Vector3): boolean {
	const home = fountain(false)?.Position
	const index = LANES.indexOf(lane)
	if (home === undefined || index === -1) {
		return false
	}
	scanLanes(home)
	if (scans[index].allyDistance > 0) {
		out.CopyFrom(scans[index].allyFront)
		return true
	}
	let farthest = 0
	const towers = EntityManager.GetEntitiesByClass(Tower)
	for (let i = 0, end = towers.length; i < end; i++) {
		const tower = towers[i]
		if (tower.IsEnemy() || !tower.IsAlive) {
			continue
		}
		const distance = home.Distance2D(tower.Position)
		if (distance > farthest && DotaMap.GetMapArea(tower.Position, true)[0] === lane) {
			farthest = distance
			out.CopyFrom(tower.Position)
		}
	}
	return farthest > 0
}

/** An enemy creep or hero in our base. */
function findIntruder(team: Team, out: Vector3): boolean {
	const units = EntityManager.GetEntitiesByClass(Unit)
	for (let i = 0, end = units.length; i < end; i++) {
		const unit = units[i]
		if (
			(unit.IsCreep || unit.IsHero) &&
			unit.IsAlive &&
			unit.IsVisible &&
			unit.IsSpawned &&
			unit.IsEnemy() &&
			!unit.IsNeutral &&
			DotaMap.IsInBase(unit.Position, team)
		) {
			out.CopyFrom(unit.Position)
			return true
		}
	}
	return false
}

/** `findIntruder`, looked for a few times a second rather than every tick. */
function intruder(team: Team, out: Vector3): boolean {
	if (Math.abs(GameState.RawGameTime - lookedAt) >= SCAN_PERIOD) {
		lookedAt = GameState.RawGameTime
		intruded = findIntruder(team, intruderSpot)
	}
	if (intruded) {
		out.CopyFrom(intruderSpot)
	}
	return intruded
}

/**
 * Writes into `out` where `unit` should push now; false when there is nowhere. `lifetime` is the
 * seconds the unit has left: a lane it cannot reach in them loses.
 */
export function pushObjective(
	unit: Unit,
	out: Vector3,
	lifetime = Number.MAX_VALUE
): boolean {
	const home = fountain(false)?.Position
	if (home === undefined) {
		return false
	}
	if (defend.value && intruder(unit.Team, out)) {
		currentLane = MapArea.Base
		return true
	}
	scanLanes(home)
	let bestScore = -Number.MAX_VALUE
	let bestLane = MapArea.Unknown
	for (let i = 0; i < LANES.length; i++) {
		if (laneChoice.SelectedID !== 0 && laneChoice.SelectedID !== i + 1) {
			continue
		}
		const scan = scans[i]
		let point: Vector3
		if (scan.enemies > 0) {
			point = scan.enemyFront
		} else if (scan.allyDistance > 0) {
			point = scan.allyFront
		} else if (scan.structureDistance < Number.MAX_VALUE) {
			point = scan.structure
		} else {
			continue
		}
		const travel = walkTime(unit, point)
		let score = scan.enemies - travel / 4
		if (scan.enemies > 0 && scan.enemyDistance < 6000) {
			score += 4
		}
		if (
			scan.allyDistance > 0 &&
			scan.structureDistance < Number.MAX_VALUE &&
			scan.allyFront.Distance2D(scan.structure) < 1200
		) {
			score += 4
		}
		if (enemyHeroNear(point, 1200) !== undefined) {
			score -= 3
		}
		if (travel > lifetime) {
			score -= 20
		}
		if (LANES[i] === currentLane) {
			score += STICK
		}
		if (score > bestScore) {
			bestScore = score
			bestLane = LANES[i]
			out.CopyFrom(point)
		}
	}
	currentLane = bestLane
	return bestLane !== MapArea.Unknown
}

const targets: Creep[] = []
const centroid = new Vector3()
const objective = new Vector3()

function farmAbility<T extends Ability>(
	actor: Actor,
	class_: Constructor<T>,
	name: string
): Nullable<T> {
	if (!abilities.IsEnabled(name)) {
		return undefined
	}
	const ability = actor.unit?.GetAbilityByClass(class_)
	return actor.Ready(ability) ? ability : undefined
}

function farmItem(actor: Actor, name: string): Nullable<Item> {
	if (!items.IsEnabled(name)) {
		return undefined
	}
	const item = actor.unit?.GetItemByName(name)
	return actor.Ready(item) ? item : undefined
}

/** Hand of Midas on the creep worth the most experience within its range. */
export function useMidas(actor: Actor, creeps: readonly Creep[]): boolean {
	const midas = actor.unit?.GetItemByName("item_hand_of_midas")
	if (!actor.Ready(midas)) {
		return false
	}
	let best: Nullable<Creep>
	for (const creep of creeps) {
		if (
			!creep.IsAncient &&
			midas.CanTarget(creep) &&
			midas.CanHit(creep) &&
			(best === undefined || creep.XPBounty > best.XPBounty)
		) {
			best = creep
		}
	}
	return best !== undefined && actor.Cast(midas, best)
}

/**
 * Spends a spell or an item on the creeps or the building. A unit about to expire stops waiting
 * for a wave worth it.
 */
function castFarm(
	actor: Actor,
	unit: Unit,
	creeps: readonly Creep[],
	sieging: boolean,
	expiring: boolean
): boolean {
	if (items.IsEnabled("item_hand_of_midas") && useMidas(actor, creeps)) {
		return true
	}
	const spark = farmAbility(actor, arc_warden_spark_wraith, "arc_warden_spark_wraith")
	if (spark !== undefined && creeps.length >= (expiring ? 1 : 2)) {
		centroid.toZero()
		for (const creep of creeps) {
			centroid.AddForThis(creep.Position)
		}
		centroid.DivideScalarForThis(creeps.length)
		if (
			unit.Position.Distance2D(centroid) <= spark.CastRange &&
			actor.Cast(spark, centroid)
		) {
			return true
		}
	}
	const flux = farmAbility(actor, arc_warden_flux, "arc_warden_flux")
	if (flux !== undefined) {
		for (const creep of creeps) {
			if (
				creep.HP > 400 &&
				flux.IsAlone(creep) &&
				flux.CanTarget(creep) &&
				flux.CanHit(creep)
			) {
				return actor.Cast(flux, creep)
			}
		}
	}
	if (
		abilities.IsEnabled("arc_warden_magnetic_field") &&
		(sieging || creeps.length >= (expiring ? 1 : 3)) &&
		useField(actor)
	) {
		return true
	}
	if (creeps.length < 2) {
		return false
	}
	return (
		actor.Cast(farmItem(actor, "item_mjollnir"), unit) ||
		actor.Cast(farmItem(actor, "item_manta")) ||
		actor.Cast(farmItem(actor, "item_mask_of_madness"))
	)
}

/** Fights `creeps` and `structure`; false when there is neither. */
export function farm(
	actor: Actor,
	creeps: readonly Creep[],
	structure?: Building,
	expiring = false
): boolean {
	const unit = actor.unit
	if (unit === undefined || (creeps.length === 0 && structure === undefined)) {
		return false
	}
	if (castFarm(actor, unit, creeps, structure !== undefined, expiring)) {
		return true
	}
	// The creep in attack range with the least health, else the nearest one.
	let target: Nullable<Unit>
	let bestScore = Number.MAX_VALUE
	for (const creep of creeps) {
		const distance = unit.Position.Distance2D(creep.Position)
		const score =
			distance <= unit.GetAttackRange(creep) ? creep.HP : 100_000 + distance
		if (score < bestScore) {
			target = creep
			bestScore = score
		}
	}
	if (
		structure !== undefined &&
		(target === undefined || unit.Position.Distance2D(target.Position) > 500)
	) {
		target = structure
	}
	if (target !== undefined) {
		actor.Attack(target)
	}
	return true
}

/**
 * One step of auto push: clears what is around, else goes to the objective - by `travel` when it
 * takes the unit there, else on foot. False when there is nothing to do anywhere.
 */
export function pushStep(
	actor: Actor,
	lifetime: number,
	travel: (actor: Actor, goal: Vector3, lifetime: number) => boolean
): boolean {
	const unit = actor.unit
	if (unit === undefined) {
		return false
	}
	targets.length = 0
	const creeps = EntityManager.GetEntitiesByClass(Creep)
	for (let i = 0, end = creeps.length; i < end; i++) {
		const creep = creeps[i]
		if (
			creep.IsEnemy() &&
			!creep.IsNeutral &&
			creep.IsAlive &&
			creep.IsVisible &&
			creep.IsSpawned &&
			!creep.IsInvulnerable &&
			unit.Position.Distance2D(creep.Position) <= WAVE_RADIUS
		) {
			targets.push(creep)
		}
	}
	const structure = EntityManager.GetEntitiesByClass(Building).find(
		building =>
			canSiege(building) &&
			unit.Position.Distance2D(building.Position) <= WAVE_RADIUS
	)
	// With nothing of the lane around, a camp passed on the way is cleared.
	const found =
		targets.length === 0 && structure === undefined
			? neutralsAt(unit.Position, CAMP_ON_WAY)
			: targets
	if (farm(actor, found, structure, lifetime < 5)) {
		actor.status = `Push ${laneName()}`
		return true
	}
	if (!pushObjective(unit, objective, lifetime)) {
		return false
	}
	if (!travel(actor, objective, lifetime)) {
		actor.status = `Push ${laneName()}`
		actor.Move(objective)
	}
	return true
}

EventsSDK.on("GameEnded", () => {
	pushing = false
	currentLane = MapArea.Unknown
	scannedAt = -1
	lookedAt = -1
	intruded = false
	buildingLanes.clear()
})
