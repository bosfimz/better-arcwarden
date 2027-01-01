import { Heroes, OtherCard, Page, State, TITLE } from "../menu"

const TAG = "[arc-warden-pro]"
const HERO = "npc_dota_hero_arc_warden"
/** The name the built-in script's page may go by. */
const ORIGINAL = /^(npc_dota_hero_)?arc[ _]?warden$/i
/** How deep under the heroes' tab the built-in page is looked for. */
const DEPTH = 4
/** How often the menu is looked at, ms. */
const PERIOD = 500

const replace = OtherCard.AddToggle(
	"Replace the original Arc Warden script",
	true,
	"Hides the built-in Arc Warden page and switches that script off, so the two do not fight over your hero",
	3
)
/** Kept in the config: the built-in script was on before this one took its place. */
const wasOn = OtherCard.AddToggle("Arc original was on", false)
wasOn.IsHidden = true
/** Says whether the built-in page was found, so a miss is seen in the menu. */
const report = OtherCard.AddShortDescription("Arc built-in page")

const sleeper = new Sleeper()
const hidden = new Set<MenuSDK.Entry>()
let logged = ""

function isNode(handle: MenuSDK.AnyHandle): handle is MenuSDK.Node {
	return "AddNode" in handle
}

/** The switch that runs a page: its gate or its header's, else its row named `State`. */
function switchOf(page: MenuSDK.Node): Nullable<MenuSDK.Toggle> {
	const found =
		page.Gate ?? page.HeaderControl ?? page.entries.find(row => row.Name === "State")
	return found instanceof MenuSDK.Toggle ? found : undefined
}

function isOriginal(page: MenuSDK.Node): boolean {
	if (page.entry === Page.entry || page.Name === TITLE) {
		return false
	}
	return (
		(ORIGINAL.test(page.Name) ||
			ORIGINAL.test(page.InternalName) ||
			page.IconPath.includes(HERO)) &&
		(page.TabbedChildren || switchOf(page) !== undefined)
	)
}

/** Every Arc Warden page under `node` that is not ours. */
function find(node: MenuSDK.Node, depth: number, out: MenuSDK.Node[]): void {
	for (const child of node.entries) {
		if (!isNode(child) || child.entry === Page.entry) {
			continue
		}
		if (isOriginal(child)) {
			out.push(child)
		} else if (depth > 0 && !child.TabbedChildren) {
			find(child, depth - 1, out)
		}
	}
}

function takeOver(page: MenuSDK.Node): void {
	if (!page.IsHidden) {
		page.IsHidden = true
		hidden.add(page.entry)
	}
	const control = switchOf(page)
	if (control?.value === true) {
		control.value = false
		wasOn.value = true
	}
}

function giveBack(page: MenuSDK.Node): void {
	if (hidden.delete(page.entry)) {
		page.IsHidden = false
	}
	const control = switchOf(page)
	if (wasOn.value && control !== undefined) {
		control.value = true
		wasOn.value = false
	}
}

function tell(pages: MenuSDK.Node[], replacing: boolean): void {
	const found = pages.length !== 0
	const state = !found ? "Arc not found" : replacing ? "Arc replaced" : "Arc left as is"
	report.Status = {
		text: Menu.Localization.Localize(state),
		tone: found ? "good" : "bad"
	}
	const names = (found ? pages : Heroes.entries.filter(isNode))
		.map(page => page.InternalName)
		.slice(0, 12)
		.join(", ")
	const line = `${state}: ${names}`
	if (line !== logged) {
		logged = line
		console.log(TAG, line)
	}
}

/** The unit name of the hero in play, or picked and not yet spawned; none outside a match. */
function pickedHero(): Nullable<string> {
	if (GameRules === undefined) {
		return undefined
	}
	const hero = LocalPlayer?.Hero
	if (hero !== undefined) {
		return hero.Name
	}
	const player = LocalPlayer?.PlayerCustomData
	return (player?.PlayerTeamData?.SelectedHeroID ?? 0) > 0
		? player?.HeroName || undefined
		: undefined
}

function apply(): void {
	// The page stays in the heroes list. The built-in one is hidden, and ours is pinned once Arc Warden is picked.
	const played = pickedHero() === HERO
	if (Page.IsHidden) {
		Page.IsHidden = false
	}
	const pages: MenuSDK.Node[] = []
	find(Heroes, DEPTH, pages)
	const replacing = State.value && replace.value
	for (const page of pages) {
		if (replacing) {
			takeOver(page)
		} else {
			giveBack(page)
		}
	}
	tell(pages, replacing)
	if (played && replacing) {
		if (Heroes.PinnedName !== TITLE) {
			Heroes.PinnedName = TITLE
		}
	} else if (Heroes.PinnedName === TITLE) {
		Heroes.PinnedName = ""
	}
}

EventsSDK.on("Draw", () => {
	if (!sleeper.Sleeping("menu") && MenuSDK.ConfigSettled()) {
		sleeper.Sleep(PERIOD, "menu")
		apply()
	}
})
EventsSDK.on("GameEnded", () => {
	sleeper.FullReset()
	if (Heroes.PinnedName === TITLE) {
		Heroes.PinnedName = ""
	}
})
