/** How far from a camp's centre its creeps are looked for. */
const CAMP_RADIUS = 600
/** A unit this close to the centre sees whether the camp is empty. */
const CHECK_RADIUS = 350
const RESPAWN = 60

const emptyUntil = new Map<NeutralSpawner, number>()
const found: Creep[] = []

export function campCenter(camp: NeutralSpawner): Vector3 {
	return camp.SpawnBox?.Center ?? camp.Position
}

/** The visible living neutral creeps within `radius` of `position`; the list is reused. */
export function neutralsAt(position: Vector3, radius = CAMP_RADIUS): Creep[] {
	found.length = 0
	const creeps = EntityManager.GetEntitiesByClass(Creep)
	for (let i = 0, end = creeps.length; i < end; i++) {
		const creep = creeps[i]
		if (
			creep.IsNeutral &&
			creep.IsAlive &&
			creep.IsSpawned &&
			creep.IsVisible &&
			!creep.IsInvulnerable &&
			position.Distance2D(creep.Position) <= radius
		) {
			found.push(creep)
		}
	}
	return found
}

/** The camp nearest to `unit`, within `radius` of `anchor`, not known to be empty. */
export function nextCamp(
	unit: Unit,
	anchor: Vector3,
	radius: number,
	ancients: boolean
): Nullable<NeutralSpawner> {
	const time = GameRules?.GameTime ?? 0
	if (time < RESPAWN) {
		return undefined
	}
	const camps = EntityManager.GetEntitiesByClass(NeutralSpawner)
	let best: Nullable<NeutralSpawner>
	let bestDistance = Number.MAX_VALUE
	for (let i = 0, end = camps.length; i < end; i++) {
		const camp = camps[i]
		if (!ancients && camp.Type === NeutralSpawnerType.Ancient) {
			continue
		}
		const center = campCenter(camp)
		if (anchor.Distance2D(center) > radius || (emptyUntil.get(camp) ?? 0) > time) {
			continue
		}
		const distance = unit.Position.Distance2D(center)
		if (distance < bestDistance) {
			best = camp
			bestDistance = distance
		}
	}
	return best
}

/** Remembers a camp `unit` stands in and finds no creeps at as empty until the next spawn. */
export function checkCamp(unit: Unit, camp: NeutralSpawner): void {
	const center = campCenter(camp)
	if (
		unit.Position.Distance2D(center) <= CHECK_RADIUS &&
		neutralsAt(center).length === 0
	) {
		const time = GameRules?.GameTime ?? 0
		emptyUntil.set(camp, (Math.floor(time / RESPAWN) + 1) * RESPAWN)
	}
}

EventsSDK.on("GameEnded", () => emptyUntil.clear())
