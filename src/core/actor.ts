/** How long one ability is not ordered again, ms: the server has to show the cast. */
const CAST_LOCK = 400
const ATTACK_LOCK = 400
const MOVE_LOCK = 150
/** A new walk point closer than this to the last one is the same walk. */
const MOVE_STEP = 120
/** How far off its target a unit may face, radians, and still cast on it without turning. */
const FACING = 0.2

/** Whether `unit` can be given a cast, a walk or an attack right now. */
export function canAct(unit: Unit): boolean {
	return (
		unit.IsAlive &&
		!unit.IsStunned &&
		!unit.IsHexed &&
		!unit.IsChanneling &&
		!unit.IsInAbilityPhase &&
		!unit.IsCommandRestricted
	)
}

/**
 * One unit the script drives (the hero or the Tempest Double): it keeps the last order and does not
 * repeat it every tick.
 */
export class Actor {
	public unit: Nullable<Unit>
	/** What the unit is doing, for the panel. */
	public status = ""
	private order: Nullable<ExecuteOrder>
	private casting = false
	/** The last cast goes off as the game takes it: the next order cannot cut it short. */
	private instant = false
	private lastAttack = -1
	private readonly lastMove = new Vector3()
	private readonly sleeper = new GameSleeper()

	public Assign(unit: Nullable<Unit>): void {
		if (this.unit !== unit) {
			this.Reset()
			this.unit = unit
		}
	}
	public Reset(): void {
		this.unit = undefined
		this.order = undefined
		this.casting = false
		this.lastAttack = -1
		this.status = ""
		this.sleeper.FullReset()
	}
	/**
	 * A cast is queued or on its way and another order would replace it. An instant one is only
	 * waited for while queued: once sent it has nothing left to interrupt, so the next goes at once.
	 */
	public get IsCasting(): boolean {
		if (!this.casting) {
			return false
		}
		const stage = this.order?.Stage
		return (
			stage === EOrderStage.Queued || (stage === EOrderStage.Sent && !this.instant)
		)
	}
	public Ready(ability: Nullable<Ability>): ability is Ability {
		const unit = this.unit
		if (unit === undefined || ability === undefined || !ability.CanBeCasted()) {
			return false
		}
		if (ability.IsItem ? unit.IsMuted : unit.IsSilenced) {
			return false
		}
		return !this.sleeper.Sleeping(ability.Index)
	}
	/** Casts the way the ability asks: at nothing, at a point or at a unit. */
	public Cast(ability: Nullable<Ability>, target?: Unit | Vector3): boolean {
		const unit = this.unit
		if (
			unit === undefined ||
			this.IsCasting ||
			!canAct(unit) ||
			!this.Ready(ability)
		) {
			return false
		}
		const instant =
			ability.CastPoint === 0 &&
			ability.MaxChannelTime === 0 &&
			(target === undefined || target === unit || unit.GetAngle(target) <= FACING)
		const order = unit.UseSmartAbility(ability, target)
		if (order === undefined) {
			return false
		}
		this.instant = instant
		this.order = order
		this.casting = true
		this.lastAttack = -1
		this.sleeper.Sleep(CAST_LOCK, ability.Index)
		return true
	}
	public Attack(target: Unit): void {
		const unit = this.unit
		if (unit === undefined || this.IsCasting || !canAct(unit)) {
			return
		}
		if (this.lastAttack === target.Index && this.sleeper.Sleeping("attack")) {
			return
		}
		this.order = unit.AttackTarget(target)
		this.casting = false
		this.lastAttack = target.Index
		this.sleeper.Sleep(ATTACK_LOCK, "attack")
		this.sleeper.ResetKey("move")
	}
	public Move(position: Vector3): void {
		const unit = this.unit
		if (unit === undefined || this.IsCasting || !canAct(unit) || !position.IsValid) {
			return
		}
		if (
			this.sleeper.Sleeping("move") &&
			position.Distance2D(this.lastMove) < MOVE_STEP
		) {
			return
		}
		this.order = unit.MoveTo(position)
		this.casting = false
		this.lastAttack = -1
		this.lastMove.CopyFrom(position)
		this.sleeper.Sleep(MOVE_LOCK, "move")
	}
	/** An order went past the actor: it gives its next one without taking the last for running. */
	public Forget(): void {
		this.casting = false
		this.lastAttack = -1
		this.sleeper.ResetKey("move")
		this.sleeper.ResetKey("attack")
	}
	public Stop(): void {
		const unit = this.unit
		if (unit === undefined || this.sleeper.Sleeping("stop")) {
			return
		}
		this.order = unit.OrderStop()
		this.casting = false
		this.lastAttack = -1
		this.sleeper.Sleep(ATTACK_LOCK, "stop")
	}
}

export const heroActor = new Actor()
export const doubleActor = new Actor()

EventsSDK.on("GameEnded", () => {
	heroActor.Reset()
	doubleActor.Reset()
})
