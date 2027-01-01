import { doubleActor } from "../core/actor"
import { arcHero } from "../core/world"
import { OtherCard, State } from "../menu"
import { heroCombo } from "./combo"
import { dodgeReport } from "./omni-dodge"
import { isPushKeyOn } from "./push"
import { cloneFocusTexture } from "./tempest-double"

const marker = OtherCard.AddToggle("Mark the combo target", true, "", 2)
const targetLine = OtherCard.AddToggle("Red line to the combo target", true, "", 2)
const clonePanel = OtherCard.AddToggle(
	"Clone panel",
	true,
	"Shows what the Tempest Double is doing and the items it carries. Drag the panel to move it",
	1
)

const markerCanvas = new MenuSDK.Canvas("better-arcwarden:marker")
const labelCanvas = new MenuSDK.Canvas("better-arcwarden:labels")
const center = new Vector2()
const box = new Rectangle(new Vector2(), new Vector2())
const lineColor = new Color(255, 40, 40, 230)
const glowColor = new Color(255, 40, 40, 110)
const path = [new Vector3(), new Vector3()]

const PANEL_ITEMS = 8
const PAD = 10
const ICON = 28
const TITLE = 16
const DETAIL = 14
const itemPath: string[] = []
const itemCd: string[] = []
for (let i = 0; i < PANEL_ITEMS; i++) {
	itemPath.push("")
	itemCd.push("")
}
let itemShown = 0
let panelTitle = ""
let panelDetail = ""
let focusIcon = ""

const cloneHud = new MenuSDK.OverlayPanel(
	new MenuSDK.OverlayMenu(OtherCard, 16, 148, 0, 100),
	"better-arcwarden:clone-panel"
)
cloneHud.Dockable = false
cloneHud.SetupHint = false
const panelSize = new Vector2()
const panelBox = new Rectangle(new Vector2(), new Vector2())
const iconAt = new Vector2()
const iconSize = new Vector2()
const dimmed = new Color(150, 150, 150)

function doubleLine(status: string): string {
	if (status.startsWith("Push ")) {
		return `${Menu.Localization.Localize("Double pushes")} ${status.slice(5)}`
	}
	return status === "" ? "" : Menu.Localization.Localize(status)
}

function rememberDouble(): void {
	itemShown = 0
	panelTitle = ""
	panelDetail = ""
	focusIcon = ""
	const hero = arcHero()
	if (!clonePanel.value || hero === undefined) {
		return
	}
	panelTitle = Menu.Localization.Localize("Tempest Double")
	focusIcon = cloneFocusTexture()
	const double = doubleActor.unit
	if (double === undefined || !double.IsAlive) {
		const left = hero.GetAbilityByClass(arc_warden_tempest_double)?.Cooldown ?? 0
		panelDetail =
			left > 0.2
				? `${Menu.Localization.Localize("Double returns in")} ${Math.ceil(left)}`
				: Menu.Localization.Localize("Double is ready")
		return
	}
	const life = double.LifetimeModifier?.RemainingTime
	const lifeText = life !== undefined && life < 1000 ? `${Math.ceil(life)}s` : ""
	const doing = doubleLine(doubleActor.status)
	panelDetail =
		doing === "" ? lifeText : lifeText === "" ? doing : `${doing}  ${lifeText}`
	const items = double.Items
	for (let i = 0, end = items.length; i < end && itemShown < PANEL_ITEMS; i++) {
		const pathName = items[i].TexturePath
		if (pathName === "") {
			continue
		}
		itemPath[itemShown] = pathName
		const cd = items[i].Cooldown
		itemCd[itemShown] =
			cd >= 1 ? String(Math.ceil(cd)) : cd > 0.05 ? cd.toFixed(1) : ""
		itemShown++
	}
}

/** A line of text centred above the health bar of `unit`. */
function label(unit: Unit, text: string): void {
	const position = unit.Position
	labelCanvas.AnchorWorld(position.x, position.y, position.z + unit.HealthBarOffset)
	box.pos1.SetVector(-GUIInfo.ScaleWidth(200), -GUIInfo.ScaleHeight(58))
	box.pos2.SetVector(GUIInfo.ScaleWidth(200), -GUIInfo.ScaleHeight(36))
	labelCanvas.TextIn(text, box, {
		color: MenuSDK.HudColors.accent,
		size: GUIInfo.ScaleHeight(18),
		weight: 700
	})
	labelCanvas.Anchor()
}

EventsSDK.on("PostDataUpdate", delta => {
	if (delta === 0 || !State.value) {
		return
	}
	rememberDouble()
})

EventsSDK.on("GameEnded", () => {
	panelTitle = ""
	itemShown = 0
	cloneHud.Reset()
})

function drawClone(origin: Vector2, scale: number): void {
	const pad = PAD * scale
	const icon = ICON * scale
	const gap = 4 * scale
	const width = panelSize.x
	const colors = MenuSDK.HudColors
	panelBox.pos1.CopyFrom(origin)
	panelBox.pos2.SetVector(origin.x + width, origin.y + panelSize.y)
	MenuSDK.HudCard.Frame(panelBox, MenuSDK.hudAlpha(), 8)
	const face = focusIcon === "" ? 0 : icon
	MenuSDK.HudText.Left(
		origin.x + pad,
		origin.y + pad + (TITLE * scale) / 2,
		panelTitle,
		13,
		colors.title,
		MenuSDK.HudBold
	)
	if (focusIcon !== "") {
		iconAt.SetVector(origin.x + width - pad - face, origin.y + pad)
		iconSize.SetVector(face, face)
		MenuSDK.HudCard.Image(
			focusIcon,
			iconAt,
			iconSize,
			Color.White,
			MenuSDK.hudAlpha(),
			4
		)
	}
	MenuSDK.HudText.Left(
		origin.x + pad,
		origin.y + pad + TITLE * scale + (DETAIL * scale) / 2,
		panelDetail,
		12,
		colors.sub,
		MenuSDK.HudRegular
	)
	iconSize.SetVector(icon, icon)
	const iconsY = origin.y + pad + (TITLE + DETAIL) * scale + gap
	for (let i = 0; i < itemShown; i++) {
		iconAt.SetVector(origin.x + pad + i * (icon + gap), iconsY)
		MenuSDK.HudCard.Image(
			itemPath[i],
			iconAt,
			iconSize,
			itemCd[i] === "" ? Color.White : dimmed,
			MenuSDK.hudAlpha(),
			4 * scale
		)
		if (itemCd[i] === "") {
			continue
		}
		MenuSDK.HudText.Center(
			iconAt.x,
			iconAt.y + icon / 2,
			icon,
			itemCd[i],
			11,
			colors.title,
			MenuSDK.HudBold
		)
	}
}

EventsSDK.on("Draw", () => {
	if (!State.value || !clonePanel.value || panelTitle === "") {
		cloneHud.Reset()
		return
	}
	MenuSDK.setHudScale(cloneHud.Scale)
	const scale = MenuSDK.hudH(100) / 100
	const pad = PAD * scale
	const icon = ICON * scale
	const gap = 4 * scale
	const iconsW = itemShown > 0 ? itemShown * icon + (itemShown - 1) * gap : 0
	const face = focusIcon === "" ? 0 : icon + gap
	const width = Math.max(168 * scale, iconsW + pad * 2 + face)
	const height = pad + (TITLE + DETAIL) * scale + (itemShown > 0 ? gap + icon : 0) + pad
	panelSize.SetVector(width, height)
	cloneHud.Draw(panelSize, origin => drawClone(origin, scale))
})

MenuSDK.OnPanelPress(key =>
	!State.value || panelTitle === "" || !clonePanel.value
		? true
		: cloneHud.MouseKeyDown(key)
)
EventsSDK.on("MouseKeyUp", () => {
	cloneHud.MouseKeyUp()
	return true
})

EventsSDK.on("Draw", () => {
	const hero = arcHero()
	if (!State.value || !GameState.CanDrawOverlays || hero === undefined) {
		return
	}
	const double = doubleActor.unit
	if (isPushKeyOn() && double !== undefined && double.IsAlive) {
		label(double, Menu.Localization.Localize("Auto push"))
	}
	// While the dome key is held, says above the hero what the dodge does or why it cannot.
	const report = dodgeReport()
	if (report !== "" && hero.IsAlive) {
		label(hero, report)
	}
})

EventsSDK.on("Draw", () => {
	const target = heroCombo.target
	if (
		!State.value ||
		!marker.value ||
		!GameState.CanDrawOverlays ||
		target === undefined ||
		!target.IsAlive ||
		!target.IsVisible
	) {
		return
	}
	const position = target.Position
	markerCanvas.AnchorWorld(position.x, position.y, position.z + target.HealthBarOffset)
	markerCanvas.Arc(
		center,
		GUIInfo.ScaleHeight(16),
		GUIInfo.ScaleHeight(3),
		-90,
		360,
		MenuSDK.HudColors.accent
	)
	markerCanvas.Anchor()
})

EventsSDK.on("WorldDraw", () => {
	const hero = arcHero()
	const target = heroCombo.target
	if (
		!State.value ||
		!targetLine.value ||
		!GameState.CanDrawOverlays ||
		hero === undefined ||
		!hero.IsAlive ||
		target === undefined ||
		!target.IsAlive ||
		!target.IsVisible
	) {
		return
	}
	path[0].CopyFrom(hero.Position)
	path[1].CopyFrom(target.Position)
	if (WorldDraw.HasGlow) {
		WorldDraw.Glow(path, glowColor, 10)
	}
	WorldDraw.Line(path[0], path[1], lineColor, 3)
})
