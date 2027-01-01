import { OtherCard } from "../menu"

interface IRelease {
	readonly version: string
	readonly notes: readonly string[]
}

const news = OtherCard.AddNode("Arc what's new", Menu.Icons.Info)
const release = SharedSDK.readJSON<IRelease>("changelog.json")
for (const line of release.notes) {
	news.AddShortDescription(line)
}
