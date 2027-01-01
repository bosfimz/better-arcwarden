// The names stay on one line however long they are: prettier-ignore keeps the formatter off them.
const TAB = "Heroes"
// prettier-ignore
export const TITLE = "Arc Warden Pro"
// prettier-ignore
const TOOLTIP = "переработаное комбо на арк вардена"

/** The menu's tab of heroes, where the built-in hero scripts stand too. */
export const Heroes = Menu.AddEntry(TAB)

/** The script's page among the heroes. Each feature adds its own rows to it. */
export const Page = Heroes.AddNode(
	TITLE,
	ImageData.GetHeroTexture("npc_dota_hero_arc_warden", true),
	TOOLTIP
)
Page.SortNodes = false
Page.TabbedChildren = true
Page.IconTint = false
Page.DisabledNotice = {
	title: "Arc Warden Pro is off",
	description: "Turn the script on for it to play Arc Warden",
	enableText: "Turn on"
}

/** The master switch on the page's header. Every feature returns early while it is off. */
export const State = Page.AddToggle("State", true)
Page.HeaderControl = State
Page.Gate = State
Page.AddShortDescription("Git update test")

// The tabs and cards are made here so that their order does not depend on the import order. A card
// sorts its rows by their priority; a popover keeps them as they are added.
function tab(name: string, icon: string) {
	const node = Page.AddNode(name, icon)
	node.SortNodes = false
	return node
}

/** The "more" button at the foot of a card, for the settings rarely touched. */
function more(card: typeof Page) {
	const node = card.AddSettings("Arc more settings")
	node.SortNodes = false
	node.Priority = 100
	return node
}

const comboTab = tab("Arc combo", Menu.Icons.Zap)
export const MainCard = comboTab.AddNode("Arc main", Menu.Icons.IconHome)
export const ItemsCard = comboTab.AddNode("Arc items", Menu.Icons.Puzzle)
export const DodgeCard = comboTab.AddNode(
	"Arc omni dodge",
	ImageData.GetSpellTexture("juggernaut_omni_slash")
)
export const ComboDodgeCard = comboTab.AddNode(
	"Arc combo dodge",
	ImageData.GetItemTexture("item_manta")
)
export const MainMore = more(MainCard)
export const ItemsMore = more(ItemsCard)

const cloneTab = tab("Arc clone", Menu.Icons.SquareStack)
export const CloneCard = cloneTab.AddNode("Arc clone behaviour", Menu.Icons.IconHome)
export const CloneLoadoutCard = cloneTab.AddNode("Arc clone loadout", Menu.Icons.Puzzle)
export const CloneMore = more(CloneCard)
/** Farther than this, the hero's combo key leaves the double on its push or farm. */
export const CloneComboDistance = CloneCard.AddSlider(
	"Double combo distance",
	2000,
	400,
	6000,
	0,
	"Past this distance from you the double keeps pushing or farming when you hold your combo",
	4
)
/** Combo for the Tempest Double alone. It fights where it stands. */
export const CloneComboKey = CloneCard.AddKeybind(
	"Double combo key",
	"",
	"Hold in Smart mode to send the double at the enemy under your cursor. It stays free to push and farm when the key is up",
	5
)

const pushTab = tab("Arc push and teleport", Menu.Icons.IconCreeps)
export const PushCard = pushTab.AddNode("Arc pushing", Menu.Icons.IconCreeps)
export const TeleportCard = pushTab.AddNode("Arc teleporting", Menu.Icons.Zap)
export const PushMore = more(PushCard)
export const TeleportMore = more(TeleportCard)

const otherTab = tab("Arc other", Menu.Icons.Settings)
export const OtherCard = otherTab.AddNode("Arc script", Menu.Icons.Settings)
