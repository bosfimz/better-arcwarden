export function isRunning(): boolean {
	return GameRules?.IsPaused === false
}

/** The local player's hero when it is Arc Warden. */
export function arcHero(): Nullable<Hero> {
	const hero = LocalPlayer?.Hero
	return hero instanceof npc_dota_hero_arc_warden ? hero : undefined
}

/** The living Tempest Double of `hero` that the local player controls. */
export function findDouble(hero: Hero): Nullable<Hero> {
	const named = hero.GetAbilityByClass(arc_warden_tempest_double)?.TempestDoubles
	if (named !== undefined && named !== hero && named.IsAlive && named.IsControllable) {
		return named
	}
	const heroes = EntityManager.GetEntitiesByClass(Hero)
	for (let i = 0, end = heroes.length; i < end; i++) {
		const other = heroes[i]
		if (
			other !== hero &&
			other.IsTempestDouble &&
			other.IsAlive &&
			other.IsControllable &&
			other.PlayerOwnerID === hero.PlayerOwnerID
		) {
			return other
		}
	}
	return undefined
}

export function isEnemyHero(hero: Hero): boolean {
	return hero.IsEnemy() && hero.IsAlive && hero.IsVisible && !hero.IsIllusion
}

/** The visible enemy hero nearest to `position` within `radius`. */
export function enemyHeroNear(position: Vector3, radius: number): Nullable<Hero> {
	const heroes = EntityManager.GetEntitiesByClass(Hero)
	let best: Nullable<Hero>
	let bestDistance = radius
	for (let i = 0, end = heroes.length; i < end; i++) {
		const hero = heroes[i]
		if (!isEnemyHero(hero)) {
			continue
		}
		const distance = position.Distance2D(hero.Position)
		if (distance <= bestDistance) {
			best = hero
			bestDistance = distance
		}
	}
	return best
}

export function fountain(enemy: boolean): Nullable<Fountain> {
	const list = EntityManager.GetEntitiesByClass(Fountain)
	for (let i = 0, end = list.length; i < end; i++) {
		if (list[i].IsEnemy() === enemy) {
			return list[i]
		}
	}
	return undefined
}

/** Seconds `unit` walks to `position` in a straight line. */
export function walkTime(unit: Unit, position: Vector3): number {
	return unit.Position.Distance2D(position) / Math.max(unit.MoveSpeed, 1)
}

/** Writes into `out` the point `distance` away from `from` toward `toward`. */
export function pointToward(
	out: Vector3,
	from: Vector3,
	toward: Vector3,
	distance: number
): Vector3 {
	const x = toward.x - from.x
	const y = toward.y - from.y
	const length = Math.hypot(x, y) || 1
	return out.SetVector(
		from.x + (x / length) * distance,
		from.y + (y / length) * distance,
		from.z
	)
}
