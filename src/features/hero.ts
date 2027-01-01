import { canAct, heroActor } from "../core/actor"
import { arcHero, enemyHeroNear, isRunning } from "../core/world"
import { ItemsCard, ItemsMore, MainCard, MainMore, State } from "../menu"
import {
	createLoadout,
	EKite,
	ETargetMode,
	finishWithDagon,
	heroCombo,
	runCombo
} from "./combo"
import { comboDodge } from "./combo-dodge"
import { isDodging } from "./omni-dodge"
import { useMidas } from "./push"

const comboKey = MainCard.AddKeybind("Arc combo key", "", "Hold to fight", 1)

/** Whether the combo key is held. The double must not leave the fight while it is. */
export function isComboHeld(): boolean {
	return comboKey.isPressed
}

/** The target the combo is aimed at: same choice as Target selection. */
export function wantedAim(): {
	mode: ETargetMode
	radius: number
	origin: Vector3
} {
	const mode = targetMode.SelectedID as ETargetMode
	const cursor = mode === ETargetMode.Cursor
	const hero = arcHero()
	return {
		mode,
		radius: cursor ? cursorRadius.value : searchRadius.value,
		origin: cursor
			? InputManager.CursorOnWorld
			: (hero?.Position ?? InputManager.CursorOnWorld)
	}
}
const targetMode = MainCard.AddDropdown(
	"Target selection",
	["Free target", "Lowest HP", "Near cursor"],
	ETargetMode.Free,
	"",
	3
)
const searchRadius = MainMore.AddSlider("Target search radius", 2000, 600, 4000)
const cursorRadius = MainMore.AddSlider("Cursor target radius", 500, 100, 1500)
const chaseSeconds = MainMore.AddSlider("Chase a lost target, seconds", 3, 0, 8)
const kite = MainMore.AddDropdown(
	"Hero kiting",
	["No kiting", "To cursor", "Keep distance"],
	EKite.Cursor
)
const loadout = createLoadout(MainCard, ItemsCard, "Hero")
const dagonKill = ItemsMore.AddToggle("Finish off with Dagon outside combo", true)
const pikeSave = ItemsMore.AddToggle(
	"Hurricane Pike to escape",
	true,
	"Pushes a close enemy away when your health is low"
)
const pikeSaveHealth = ItemsMore.AddSlider("Pike escape HP %", 30, 5, 80)
const autoMidas = ItemsMore.AddToggle("Hero auto Hand of Midas", false)

const nearby: Creep[] = []

function escapeWithPike(hero: Hero): boolean {
	if (!pikeSave.value || hero.HPPercent > pikeSaveHealth.value) {
		return false
	}
	const pike = hero.GetItemByClass(item_hurricane_pike)
	const enemy = enemyHeroNear(hero.Position, 400)
	if (pike === undefined || enemy === undefined || !pike.CanHit(enemy)) {
		return false
	}
	return heroActor.Cast(pike, enemy)
}

function midas(hero: Hero): void {
	if (!autoMidas.value || hero.IsInvisible) {
		return
	}
	nearby.length = 0
	const creeps = EntityManager.GetEntitiesByClass(Creep)
	for (let i = 0, end = creeps.length; i < end; i++) {
		const creep = creeps[i]
		if (creep.IsEnemy() && creep.IsAlive && creep.IsVisible && creep.IsSpawned) {
			nearby.push(creep)
		}
	}
	useMidas(heroActor, nearby)
}

function fight(hero: Hero): void {
	const mode = targetMode.SelectedID as ETargetMode
	const radius = mode === ETargetMode.Cursor ? cursorRadius.value : searchRadius.value
	const target = heroCombo.Update(hero.Position, mode, radius)
	if (target !== undefined) {
		heroActor.status = "Combo"
		runCombo(heroActor, target, loadout, kite.SelectedID)
		return
	}
	const chase = heroCombo.ChasePoint(chaseSeconds.value)
	if (chase !== undefined) {
		heroActor.status = "Chase"
		heroActor.Move(chase)
		return
	}
	heroActor.status = "Looking for a target"
	heroActor.Move(InputManager.CursorOnWorld)
}

EventsSDK.on("PostDataUpdate", delta => {
	if (delta === 0 || !State.value || !isRunning()) {
		return
	}
	const hero = arcHero()
	if (hero === undefined || !hero.IsAlive) {
		heroCombo.Reset()
		return
	}
	heroActor.Assign(hero)
	const fighting = comboKey.isPressed
	if (!fighting) {
		heroCombo.Reset()
		heroActor.status = hero.HasBuffByName("modifier_teleporting") ? "Teleport" : ""
	}
	// The dodge of Omnislash steers the hero alone.
	if (isDodging()) {
		heroActor.status = "Omnislash dodge"
		return
	}
	// A dodge goes ahead of whatever cast the combo waits on.
	if (fighting && comboDodge(hero)) {
		return
	}
	if (!canAct(hero) || heroActor.IsCasting) {
		return
	}
	if (
		escapeWithPike(hero) ||
		(dagonKill.value && finishWithDagon(heroActor, loadout))
	) {
		return
	}
	if (fighting) {
		fight(hero)
	} else {
		midas(hero)
	}
})
